// NDI bridge for Live Studio. Loads the NDI runtime installed on the PC.
//   ndi.exe find <dll>                      prints the list of sources (JSON) whenever it changes
//   ndi.exe recv <dll> <low|full> <token>   source name is the first line on stdin; prints "port N"
// Frames go to the studio over a loopback-only connection. The process ends when stdin closes.
// Build: csc /unsafe /optimize+ /platform:x64 /out:..\bin\ndi.exe ndi.cs
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

unsafe static class Ndi
{
    [StructLayout(LayoutKind.Sequential)] public struct Source { public IntPtr name, url; }
    [StructLayout(LayoutKind.Sequential)] public struct FindCreate { public byte local; public IntPtr groups, ips; }
    [StructLayout(LayoutKind.Sequential)] public struct RecvCreate { public Source source; public int color, bandwidth; public byte fields; public IntPtr name; }
    [StructLayout(LayoutKind.Sequential)] public struct Video { public int w, h, fourcc, fpsN, fpsD; public float aspect; public int format; public long timecode; public byte* data; public int stride; public IntPtr meta; public long timestamp; }
    [StructLayout(LayoutKind.Sequential)] public struct Audio { public int rate, channels, samples; public long timecode; public int fourcc; public byte* data; public int stride; public IntPtr meta; public long timestamp; }

    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr LoadLibraryEx(string f, IntPtr r, uint flags);
    [DllImport("kernel32", CharSet = CharSet.Ansi)] static extern IntPtr GetProcAddress(IntPtr m, string n);

    public delegate byte InitFn();
    public delegate IntPtr FindCreateFn(ref FindCreate c);
    public delegate byte FindWaitFn(IntPtr f, uint ms);
    public delegate Source* FindGetFn(IntPtr f, out uint n);
    public delegate IntPtr RecvCreateFn(ref RecvCreate c);
    public delegate int CaptureFn(IntPtr r, ref Video v, ref Audio a, IntPtr meta, uint ms);
    public delegate void FreeVideoFn(IntPtr r, ref Video v);
    public delegate void FreeAudioFn(IntPtr r, ref Audio a);
    public delegate void DestroyFn(IntPtr r);

    static IntPtr lib;
    static Delegate Fn(string n, Type t)
    {
        IntPtr p = GetProcAddress(lib, n);
        if (p == IntPtr.Zero) throw new Exception("This NDI version is too old");
        return Marshal.GetDelegateForFunctionPointer(p, t);
    }
    public static IntPtr Utf8(string s) { byte[] b = Encoding.UTF8.GetBytes(s + "\0"); IntPtr p = Marshal.AllocHGlobal(b.Length); Marshal.Copy(b, 0, p, b.Length); return p; }
    static string Str(IntPtr p) { if (p == IntPtr.Zero) return ""; int n = 0; while (((byte*)p)[n] != 0) n++; byte[] b = new byte[n]; Marshal.Copy(p, b, 0, n); return Encoding.UTF8.GetString(b); }
    static string Json(string s)
    {
        StringBuilder o = new StringBuilder("\"");
        foreach (char c in s) if (c == '"' || c == '\\') o.Append('\\').Append(c); else if (c < 32 || c > 126) o.Append("\\u" + ((int)c).ToString("x4")); else o.Append(c);
        return o.Append('"').ToString();
    }

    const int UYVY = 0x59565955, UYVA = 0x41565955, BGRA = 0x41524742, BGRX = 0x58524742;

    static int Main(string[] a)
    {
        try
        {
            TextReader input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            string wanted = a[0] == "recv" ? input.ReadLine() : null;
            Thread watch = new Thread(delegate () { try { while (input.ReadLine() != null) { } } catch { } Environment.Exit(0); });
            watch.IsBackground = true; watch.Start();
            lib = LoadLibraryEx(a[1], IntPtr.Zero, 8); // also look beside the DLL for its dependencies
            if (lib == IntPtr.Zero) throw new Exception("The NDI runtime could not be loaded");
            if (((InitFn)Fn("NDIlib_initialize", typeof(InitFn)))() == 0) throw new Exception("NDI cannot run on this processor");
            if (a[0] == "find") Find(); else Recv(wanted, a[2] == "low", a[3]);
            return 0;
        }
        catch (Exception e) { Console.WriteLine("error " + e.Message); return 1; }
    }

    static IntPtr finder; static FindWaitFn findWait; static FindGetFn findGet;
    static void OpenFinder()
    {
        FindCreate c = new FindCreate(); c.local = 1;
        finder = ((FindCreateFn)Fn("NDIlib_find_create_v2", typeof(FindCreateFn)))(ref c);
        findWait = (FindWaitFn)Fn("NDIlib_find_wait_for_sources", typeof(FindWaitFn));
        findGet = (FindGetFn)Fn("NDIlib_find_get_current_sources", typeof(FindGetFn));
    }
    static void Find()
    {
        OpenFinder(); string last = null;
        for (;;)
        {
            uint n; Source* s = findGet(finder, out n);
            List<string> names = new List<string>();
            for (uint i = 0; i < n; i++) names.Add(Json(Str(s[i].name)));
            string line = "[" + string.Join(",", names) + "]";
            if (line != last) { Console.WriteLine(last = line); Console.Out.Flush(); }
            findWait(finder, 1000); Thread.Sleep(50);
        }
    }

    // ---------- receiving ----------
    class Msg { public byte[] head = new byte[32]; public byte[] body = new byte[0]; public int len; }
    static readonly object gate = new object();
    static Msg fresh = new Msg(), spare = new Msg(), back = new Msg(); static bool ready;
    static readonly Queue<Msg> audio = new Queue<Msg>();

    static void Head(Msg m, int type, int len, int a, int b, int c, int d, int e)
    {
        m.len = len; if (m.body.Length < len) m.body = new byte[len];
        fixed (byte* p = m.head) { int* i = (int*)p; i[0] = 0x3149444E; i[1] = type; i[2] = len; i[3] = a; i[4] = b; i[5] = c; i[6] = d; i[7] = e; }
    }

    static void Recv(string wanted, bool low, string token)
    {
        TcpListener l = new TcpListener(IPAddress.Loopback, 0); l.Start(1);
        Console.WriteLine("port " + ((IPEndPoint)l.LocalEndpoint).Port); Console.Out.Flush();
        Thread t = new Thread(delegate () { Serve(l, token); }); t.IsBackground = true; t.Start();

        OpenFinder();
        CaptureFn capture = (CaptureFn)Fn("NDIlib_recv_capture_v3", typeof(CaptureFn));
        FreeVideoFn freeV = (FreeVideoFn)Fn("NDIlib_recv_free_video_v2", typeof(FreeVideoFn));
        FreeAudioFn freeA = (FreeAudioFn)Fn("NDIlib_recv_free_audio_v3", typeof(FreeAudioFn));
        DestroyFn destroy = (DestroyFn)Fn("NDIlib_recv_destroy", typeof(DestroyFn));
        RecvCreateFn create = (RecvCreateFn)Fn("NDIlib_recv_create_v3", typeof(RecvCreateFn));
        for (;;)
        {
            RecvCreate c = new RecvCreate(); bool found = false;
            while (!found)
            {
                uint n; Source* s = findGet(finder, out n);
                for (uint i = 0; i < n; i++) if (Str(s[i].name) == wanted) { c.source.name = Utf8(wanted); c.source.url = Utf8(Str(s[i].url)); found = true; break; }
                if (!found) { findWait(finder, 500); Thread.Sleep(20); }
            }
            c.color = 1; c.bandwidth = low ? 0 : 100; c.fields = 0; c.name = Utf8("Live Studio"); // UYVY, or BGRA when there is transparency
            IntPtr r = create(ref c); if (r == IntPtr.Zero) throw new Exception("NDI could not open this source");
            int last = Environment.TickCount;
            // After five silent seconds, look the source up again: it may be back at another address.
            while (Environment.TickCount - last < 5000)
            {
                Video v = new Video(); Audio a = new Audio();
                int k = capture(r, ref v, ref a, IntPtr.Zero, 500);
                if (k == 1) { last = Environment.TickCount; TakeVideo(ref v); freeV(r, ref v); }
                else if (k == 2) { last = Environment.TickCount; TakeAudio(ref a); freeA(r, ref a); }
            }
            destroy(r); Marshal.FreeHGlobal(c.source.name); Marshal.FreeHGlobal(c.source.url); Marshal.FreeHGlobal(c.name);
        }
    }

    static void TakeVideo(ref Video v)
    {
        int w = v.w & ~1, h = v.h & ~1, stride = v.stride; byte* src = v.data; Msg m = back;
        if (src == null || w < 2 || h < 2) return;
        if (v.fourcc == UYVY || v.fourcc == UYVA)
        {
            Head(m, 1, w * h * 3 / 2, w, h, 0, v.fpsN, v.fpsD);
            fixed (byte* d0 = m.body)
            {
                byte* dst = d0;
                Parallel.For(0, 16, delegate (int part) // 16 bands
                {
                    int pairs = h / 2;
                    for (int y = pairs * part / 16; y < pairs * (part + 1) / 16; y++) Rows(src + (long)y * 2 * stride, stride, dst + (long)y * 2 * w, w, dst + (long)w * h + (long)y * w);
                });
            }
        }
        else if (v.fourcc == BGRA || v.fourcc == BGRX)
        {
            Head(m, 1, w * h * 4, w, h, v.fourcc == BGRA ? 1 : 2, v.fpsN, v.fpsD);
            for (int y = 0; y < h; y++) Marshal.Copy((IntPtr)(src + (long)y * stride), m.body, y * w * 4, w * 4);
        }
        else return;
        lock (gate) { back = fresh; fresh = m; ready = true; Monitor.Pulse(gate); } // only the newest picture is kept
    }

    /// Two UYVY rows to two rows of Y and one shared row of UV (NV12).
    static void Rows(byte* s, int stride, byte* y, int w, byte* uv)
    {
        const ulong M = 0x00FF00FF00FF00FF; byte* s2 = s + stride, y2 = y + w; int x = 0;
        for (; x + 4 <= w; x += 4, s += 8, s2 += 8)
        {
            ulong a = *(ulong*)s, b = *(ulong*)s2;
            *(uint*)(y + x) = Pack((a >> 8) & M); *(uint*)(y2 + x) = Pack((b >> 8) & M);
            *(uint*)(uv + x) = Pack((((a & M) + (b & M) + 0x0001000100010001) >> 1) & M);
        }
        for (; x < w; x += 2, s += 4, s2 += 4) { y[x] = s[1]; y[x + 1] = s[3]; y2[x] = s2[1]; y2[x + 1] = s2[3]; uv[x] = (byte)((s[0] + s2[0] + 1) >> 1); uv[x + 1] = (byte)((s[2] + s2[2] + 1) >> 1); }
    }
    static uint Pack(ulong v) { v = (v | (v >> 8)) & 0x0000FFFF0000FFFF; return (uint)(v | (v >> 16)); }

    static void TakeAudio(ref Audio a)
    {
        if (a.data == null || a.samples <= 0) return;
        int ch = Math.Min(2, a.channels), n = a.samples * 4; Msg m = new Msg();
        Head(m, 2, n * ch, a.rate, ch, a.samples, 0, 0);
        for (int i = 0; i < ch; i++) Marshal.Copy((IntPtr)(a.data + (long)i * a.stride), m.body, i * n, n);
        lock (gate) { audio.Enqueue(m); while (audio.Count > 50) audio.Dequeue(); Monitor.Pulse(gate); }
    }

    static void Serve(TcpListener l, string token)
    {
        for (;;)
        {
            try
            {
                using (TcpClient c = l.AcceptTcpClient())
                {
                    c.NoDelay = true; c.SendBufferSize = 1 << 22; c.ReceiveTimeout = 3000;
                    NetworkStream s = c.GetStream(); StringBuilder q = new StringBuilder(); int b;
                    while (q.Length < 8192 && !q.ToString().EndsWith("\r\n\r\n") && (b = s.ReadByte()) >= 0) q.Append((char)b);
                    if (!q.ToString().StartsWith("GET /" + token + " ")) { Write(s, "HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); continue; }
                    Write(s, "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n");
                    lock (gate) audio.Clear();
                    for (;;)
                    {
                        Msg[] sound; Msg pic = null; bool idle = false;
                        lock (gate)
                        {
                            if (!ready && audio.Count == 0) idle = !Monitor.Wait(gate, 1000);
                            sound = audio.ToArray(); audio.Clear();
                            if (ready) { pic = fresh; fresh = spare; ready = false; }
                        }
                        if (idle) { Msg m = new Msg(); Head(m, 3, 0, 0, 0, 0, 0, 0); Send(s, m); }
                        foreach (Msg m in sound) Send(s, m);
                        if (pic != null) { try { Send(s, pic); } finally { lock (gate) spare = pic; } }
                    }
                }
            }
            catch (IOException) { } catch (SocketException) { }
        }
    }
    static void Write(Stream s, string t) { byte[] b = Encoding.ASCII.GetBytes(t); s.Write(b, 0, b.Length); }
    static void Send(Stream s, Msg m) { s.Write(m.head, 0, 32); if (m.len > 0) s.Write(m.body, 0, m.len); }
}
