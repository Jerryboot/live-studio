// "Live Studio Camera": a DirectShow camera that Chrome, Edge, Zoom and others load. It shows the pictures that
// cam.exe puts in shared memory, or a quiet card when Live Studio is not sending any.
// Calls to other DirectShow objects go straight through their function tables. The usual .NET wrappers belong to the
// thread that made them, and would block when the camera's own thread delivers a picture.
// Nothing here may throw while running, not even caught: Chrome's protections close a program that does.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;

[assembly: ComVisible(false)]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

namespace LiveStudio {

[ComImport, Guid("0000010c-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPersist { [PreserveSig] int GetClassID(out Guid id); }

[ComImport, Guid("56a86899-0ad4-11ce-b03a-0020af0ba770"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMediaFilter {
  [PreserveSig] int GetClassID(out Guid id);
  [PreserveSig] int Stop(); [PreserveSig] int Pause(); [PreserveSig] int Run(long start);
  [PreserveSig] int GetState(uint ms, out int state);
  [PreserveSig] int SetSyncSource(IntPtr clock); [PreserveSig] int GetSyncSource(out IntPtr clock);
}

[ComImport, Guid("56a86895-0ad4-11ce-b03a-0020af0ba770"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IBaseFilter {
  [PreserveSig] int GetClassID(out Guid id);
  [PreserveSig] int Stop(); [PreserveSig] int Pause(); [PreserveSig] int Run(long start);
  [PreserveSig] int GetState(uint ms, out int state);
  [PreserveSig] int SetSyncSource(IntPtr clock); [PreserveSig] int GetSyncSource(out IntPtr clock);
  [PreserveSig] int EnumPins(out IntPtr e); [PreserveSig] int FindPin(IntPtr id, out IntPtr pin);
  [PreserveSig] int QueryFilterInfo(IntPtr info); [PreserveSig] int JoinFilterGraph(IntPtr graph, IntPtr name);
  [PreserveSig] int QueryVendorInfo(out IntPtr s);
}

[ComImport, Guid("56a86892-0ad4-11ce-b03a-0020af0ba770"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IEnumPins { [PreserveSig] int Next(int n, IntPtr pins, IntPtr got); [PreserveSig] int Skip(int n); [PreserveSig] int Reset(); [PreserveSig] int Clone(out IntPtr e); }

[ComImport, Guid("89c31040-846b-11ce-97d3-00aa0055595a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IEnumMediaTypes { [PreserveSig] int Next(int n, IntPtr types, IntPtr got); [PreserveSig] int Skip(int n); [PreserveSig] int Reset(); [PreserveSig] int Clone(out IntPtr e); }

[ComImport, Guid("56a86891-0ad4-11ce-b03a-0020af0ba770"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPin {
  [PreserveSig] int Connect(IntPtr to, IntPtr mt); [PreserveSig] int ReceiveConnection(IntPtr from, IntPtr mt); [PreserveSig] int Disconnect();
  [PreserveSig] int ConnectedTo(out IntPtr pin); [PreserveSig] int ConnectionMediaType(IntPtr mt); [PreserveSig] int QueryPinInfo(IntPtr info);
  [PreserveSig] int QueryDirection(out int dir); [PreserveSig] int QueryId(out IntPtr id); [PreserveSig] int QueryAccept(IntPtr mt);
  [PreserveSig] int EnumMediaTypes(out IntPtr e); [PreserveSig] int QueryInternalConnections(IntPtr pins, IntPtr n);
  [PreserveSig] int EndOfStream(); [PreserveSig] int BeginFlush(); [PreserveSig] int EndFlush(); [PreserveSig] int NewSegment(long a, long b, double rate);
}

[ComImport, Guid("C6E13340-30AC-11d0-A18C-00A0C9118956"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAMStreamConfig {
  [PreserveSig] int SetFormat(IntPtr mt); [PreserveSig] int GetFormat(out IntPtr mt);
  [PreserveSig] int GetNumberOfCapabilities(IntPtr count, IntPtr size); [PreserveSig] int GetStreamCaps(int n, IntPtr mt, IntPtr caps);
}

[ComImport, Guid("31EFAC30-515C-11d0-A9AA-00AA0061BE93"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IKsPropertySet {
  [PreserveSig] int Set(ref Guid set, uint id, IntPtr inst, uint instLen, IntPtr data, uint len);
  [PreserveSig] int Get(ref Guid set, uint id, IntPtr inst, uint instLen, IntPtr data, uint len, IntPtr got);
  [PreserveSig] int QuerySupported(ref Guid set, uint id, IntPtr support);
}

/// <summary>Calls method n of a native object.</summary>
static class V {
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int F0(IntPtr self);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int F1(IntPtr self, IntPtr a);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int F2(IntPtr self, IntPtr a, IntPtr b);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FI(IntPtr self, int a);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FPI(IntPtr self, IntPtr a, int b);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FO(IntPtr self, out IntPtr a);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FL(IntPtr self, out long a);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FT(IntPtr self, ref long a, ref long b);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int FB(IntPtr self, out IntPtr a, IntPtr b, IntPtr c, int flags);
  public static T Get<T>(IntPtr o, int n) where T : class {
    return (T)(object)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(Marshal.ReadIntPtr(o), n * IntPtr.Size), typeof(T));
  }
  public static IntPtr Com(object o, Type t) { return Marshal.GetComInterfaceForObject(o, t); }
  [DllImport("ole32.dll")] public static extern int CoCreateInstance(ref Guid cls, IntPtr outer, int ctx, ref Guid iid, out IntPtr o);
}

/// <summary>One picture format, and its AM_MEDIA_TYPE.</summary>
sealed class Fmt {
  public int W, H; public bool Nv12;
  public int Size { get { return Nv12 ? W * H * 3 / 2 : W * H * 2; } }
  static readonly Guid Video = new Guid("73646976-0000-0010-8000-00aa00389b71"), VideoInfo = new Guid("05589f80-c356-11ce-bf01-00aa0055595a");
  static readonly Guid SubNv12 = new Guid("3231564e-0000-0010-8000-00aa00389b71"), SubYuy2 = new Guid("32595559-0000-0010-8000-00aa00389b71");
  public static readonly int MtSize = IntPtr.Size == 8 ? 88 : 72;
  static readonly int AtUnk = IntPtr.Size == 8 ? 64 : 60, AtLen = AtUnk + IntPtr.Size, AtFmt = IntPtr.Size == 8 ? 80 : 68;
  public static readonly Fmt[] All = Make();
  static Fmt[] Make() {
    var l = new List<Fmt>(); int[] s = { 1920, 1080, 1280, 720, 960, 540, 640, 360 };
    foreach (bool nv in new[] { true, false }) for (int k = 0; k < s.Length; k += 2) l.Add(new Fmt { W = s[k], H = s[k + 1], Nv12 = nv });
    return l.ToArray();
  }
  static void Put(IntPtr p, Guid g) { Marshal.Copy(g.ToByteArray(), 0, p, 16); }
  static Guid Take(IntPtr p) { var b = new byte[16]; Marshal.Copy(p, b, 0, 16); return new Guid(b); }
  public void Fill(IntPtr mt) {
    Marshal.Copy(new byte[MtSize], 0, mt, MtSize);
    Put(mt, Video); Put(mt + 16, Nv12 ? SubNv12 : SubYuy2);
    Marshal.WriteInt32(mt, 32, 1); Marshal.WriteInt32(mt, 40, Size); Put(mt + 44, VideoInfo);
    IntPtr f = Marshal.AllocCoTaskMem(88); Marshal.Copy(new byte[88], 0, f, 88);
    Marshal.WriteInt32(f, 32, Size * 8 * 30); Marshal.WriteInt64(f, 40, 333333);
    Marshal.WriteInt32(f, 48, 40); Marshal.WriteInt32(f, 52, W); Marshal.WriteInt32(f, 56, H);
    Marshal.WriteInt16(f, 60, 1); Marshal.WriteInt16(f, 62, (short)(Nv12 ? 12 : 16));
    Marshal.WriteInt32(f, 64, Nv12 ? 0x3231564e : 0x32595559); Marshal.WriteInt32(f, 68, Size);
    Marshal.WriteInt32(mt, AtLen, 88); Marshal.WriteIntPtr(mt, AtFmt, f);
  }
  public IntPtr New() { IntPtr p = Marshal.AllocCoTaskMem(MtSize); Fill(p); return p; }
  public static void Free(IntPtr mt) { Clear(mt); Marshal.FreeCoTaskMem(mt); }
  public static void Clear(IntPtr mt) { IntPtr f = Marshal.ReadIntPtr(mt, AtFmt); if (f != IntPtr.Zero) Marshal.FreeCoTaskMem(f); Marshal.WriteIntPtr(mt, AtFmt, IntPtr.Zero); Marshal.WriteInt32(mt, AtLen, 0); }
  /// <summary>The format this describes, or null if the camera does not have it.</summary>
  public static Fmt Find(IntPtr mt) {
    if (mt == IntPtr.Zero || Take(mt) != Video || Take(mt + 44) != VideoInfo || Marshal.ReadInt32(mt, AtLen) < 88) return null;
    Guid sub = Take(mt + 16); IntPtr f = Marshal.ReadIntPtr(mt, AtFmt); if (f == IntPtr.Zero) return null;
    int w = Marshal.ReadInt32(f, 52), h = Math.Abs(Marshal.ReadInt32(f, 56));
    foreach (var x in All) if (x.W == w && x.H == h && (x.Nv12 ? SubNv12 : SubYuy2) == sub) return x;
    return null;
  }
  /// <summary>True when a caller's media type leaves the choice to the camera.</summary>
  public static bool Open(IntPtr mt) { return mt == IntPtr.Zero || Take(mt) == Guid.Empty || Take(mt + 16) == Guid.Empty; }
}

[ComVisible(true), ClassInterface(ClassInterfaceType.None)]
public sealed class PinList : IEnumPins {
  readonly Camera cam; int at;
  internal PinList(Camera c, int n) { cam = c; at = n; }
  public int Next(int n, IntPtr pins, IntPtr got) {
    int k = 0;
    if (n > 0 && at == 0) { Marshal.WriteIntPtr(pins, V.Com(cam.Out, typeof(IPin))); at = 1; k = 1; }
    if (got != IntPtr.Zero) Marshal.WriteInt32(got, k);
    return k == n ? 0 : 1;
  }
  public int Skip(int n) { at += n; return at > 1 ? 1 : 0; }
  public int Reset() { at = 0; return 0; }
  public int Clone(out IntPtr e) { e = V.Com(new PinList(cam, at), typeof(IEnumPins)); return 0; }
}

[ComVisible(true), ClassInterface(ClassInterfaceType.None)]
public sealed class TypeList : IEnumMediaTypes {
  readonly Fmt[] list; int at;
  internal TypeList(Fmt[] l, int n) { list = l; at = n; }
  public int Next(int n, IntPtr types, IntPtr got) {
    int k = 0;
    for (; k < n && at < list.Length; k++, at++) Marshal.WriteIntPtr(types, k * IntPtr.Size, list[at].New());
    if (got != IntPtr.Zero) Marshal.WriteInt32(got, k);
    return k == n ? 0 : 1;
  }
  public int Skip(int n) { at += n; return at > list.Length ? 1 : 0; }
  public int Reset() { at = 0; return 0; }
  public int Clone(out IntPtr e) { e = V.Com(new TypeList(list, at), typeof(IEnumMediaTypes)); return 0; }
}

[ComVisible(true), ClassInterface(ClassInterfaceType.None)]
public sealed class CameraPin : IPin, IAMStreamConfig, IKsPropertySet {
  const int E_POINTER = unchecked((int)0x80004003), E_NOTIMPL = unchecked((int)0x80004001), E_FAIL = unchecked((int)0x80004005), E_INVALIDARG = unchecked((int)0x80070057),
    NOT_CONNECTED = unchecked((int)0x80040209), ALREADY = unchecked((int)0x80040204), NOT_STOPPED = unchecked((int)0x80040224), NO_TYPES = unchecked((int)0x80040207), BAD_TYPE = unchecked((int)0x8004022A);
  static readonly Guid IidMemInput = new Guid("56a8689d-0ad4-11ce-b03a-0020af0ba770"), IidAlloc = new Guid("56a8689c-0ad4-11ce-b03a-0020af0ba770"), ClsAlloc = new Guid("1e651cc0-b199-11d0-8212-00c04fc32c45"),
    PropPin = new Guid("9b00f101-1567-11d1-b3f1-00aa003761c5"), Capture = new Guid("fb6c4281-0353-11d1-905f-0000c0cc16ba");
  readonly Camera cam; Fmt chosen, now; IntPtr peer, input, alloc;
  Thread th; volatile bool stop; volatile bool flushing;
  internal CameraPin(Camera c) { cam = c; }
  internal bool Connected { get { return peer != IntPtr.Zero; } }

  public int Connect(IntPtr to, IntPtr mt) {
    if (to == IntPtr.Zero) return E_POINTER;
    if (Connected) return ALREADY;
    if (cam.State != 0) return NOT_STOPPED;
    Fmt[] tries;
    if (!Fmt.Open(mt)) { var f = Fmt.Find(mt); if (f == null) return BAD_TYPE; tries = new[] { f }; }
    else tries = chosen != null ? new[] { chosen } : Fmt.All;
    IntPtr me = V.Com(this, typeof(IPin));
    try {
      foreach (var f in tries) {
        IntPtr t = f.New(); int hr;
        try { hr = V.Get<V.F2>(to, 4)(to, me, t); } finally { Fmt.Free(t); }
        if (hr < 0) continue;
        hr = Agree(to, f);
        if (hr >= 0) { Marshal.AddRef(to); peer = to; now = f; return 0; }
        V.Get<V.F0>(to, 5)(to); Drop();
      }
      return NO_TYPES;
    } finally { Marshal.Release(me); }
  }
  /// <summary>Settles which memory the pictures travel in.</summary>
  int Agree(IntPtr to, Fmt f) {
    Guid iid = IidMemInput; int hr = Marshal.QueryInterface(to, ref iid, out input); if (hr < 0) return hr;
    if (V.Get<V.FO>(input, 3)(input, out alloc) < 0 || alloc == IntPtr.Zero || Props(f) < 0) {
      if (alloc != IntPtr.Zero) { Marshal.Release(alloc); alloc = IntPtr.Zero; }
      Guid c = ClsAlloc, a = IidAlloc; hr = V.CoCreateInstance(ref c, IntPtr.Zero, 1, ref a, out alloc); if (hr < 0) return hr;
      hr = Props(f); if (hr < 0) return hr;
    }
    return V.Get<V.FPI>(input, 4)(input, alloc, 0);
  }
  int Props(Fmt f) {
    IntPtr want = Marshal.AllocCoTaskMem(32), got = want + 16;
    try {
      Marshal.WriteInt32(want, 0, 3); Marshal.WriteInt32(want, 4, f.Size); Marshal.WriteInt32(want, 8, 1); Marshal.WriteInt32(want, 12, 0);
      int hr = V.Get<V.F2>(alloc, 3)(alloc, want, got);
      return hr < 0 ? hr : Marshal.ReadInt32(got, 4) < f.Size ? E_FAIL : 0;
    } finally { Marshal.FreeCoTaskMem(want); }
  }
  void Drop() {
    if (input != IntPtr.Zero) { Marshal.Release(input); input = IntPtr.Zero; }
    if (alloc != IntPtr.Zero) { Marshal.Release(alloc); alloc = IntPtr.Zero; }
    if (peer != IntPtr.Zero) { Marshal.Release(peer); peer = IntPtr.Zero; }
    now = null;
  }
  public int ReceiveConnection(IntPtr from, IntPtr mt) { return E_NOTIMPL; }
  public int Disconnect() { if (cam.State != 0) return NOT_STOPPED; if (!Connected) return 1; Drop(); return 0; }
  public int ConnectedTo(out IntPtr pin) { pin = peer; if (!Connected) return NOT_CONNECTED; Marshal.AddRef(peer); return 0; }
  public int ConnectionMediaType(IntPtr mt) { if (mt == IntPtr.Zero) return E_POINTER; if (!Connected) { Marshal.Copy(new byte[Fmt.MtSize], 0, mt, Fmt.MtSize); return NOT_CONNECTED; } now.Fill(mt); return 0; }
  public int QueryPinInfo(IntPtr info) {
    if (info == IntPtr.Zero) return E_POINTER;
    Marshal.WriteIntPtr(info, V.Com(cam, typeof(IBaseFilter))); Marshal.WriteInt32(info, IntPtr.Size, 1);
    Camera.Text(info + IntPtr.Size + 4, "Capture"); return 0;
  }
  public int QueryDirection(out int dir) { dir = 1; return 0; }
  public int QueryId(out IntPtr id) { id = Marshal.StringToCoTaskMemUni("Capture"); return 0; }
  public int QueryAccept(IntPtr mt) { return Fmt.Find(mt) == null ? 1 : 0; }
  public int EnumMediaTypes(out IntPtr e) { e = V.Com(new TypeList(chosen != null ? new[] { chosen } : Fmt.All, 0), typeof(IEnumMediaTypes)); return 0; }
  public int QueryInternalConnections(IntPtr pins, IntPtr n) { return E_NOTIMPL; }
  public int EndOfStream() { return unchecked((int)0x8000FFFF); }
  public int BeginFlush() { flushing = true; return 0; }
  public int EndFlush() { flushing = false; return 0; }
  public int NewSegment(long a, long b, double rate) { return 0; }

  public int SetFormat(IntPtr mt) {
    if (mt == IntPtr.Zero) { chosen = null; return 0; }
    var f = Fmt.Find(mt); if (f == null) return BAD_TYPE;
    if (Connected && f != now) return ALREADY;
    chosen = f; return 0;
  }
  public int GetFormat(out IntPtr mt) { mt = (now ?? chosen ?? Fmt.All[0]).New(); return 0; }
  public int GetNumberOfCapabilities(IntPtr count, IntPtr size) { if (count == IntPtr.Zero || size == IntPtr.Zero) return E_POINTER; Marshal.WriteInt32(count, Fmt.All.Length); Marshal.WriteInt32(size, 128); return 0; }
  public int GetStreamCaps(int n, IntPtr mt, IntPtr caps) {
    if (n < 0) return E_INVALIDARG; if (n >= Fmt.All.Length) return 1;
    var f = Fmt.All[n];
    if (mt != IntPtr.Zero) Marshal.WriteIntPtr(mt, f.New());
    if (caps != IntPtr.Zero) {
      Marshal.Copy(new byte[128], 0, caps, 128); Marshal.Copy(new Guid("05589f80-c356-11ce-bf01-00aa0055595a").ToByteArray(), 0, caps, 16);
      foreach (int at in new[] { 20, 28, 36, 60, 68 }) { Marshal.WriteInt32(caps, at, f.W); Marshal.WriteInt32(caps, at + 4, f.H); }
      foreach (int at in new[] { 44, 48, 52, 56, 76, 80 }) Marshal.WriteInt32(caps, at, 1);
      Marshal.WriteInt64(caps, 104, 333333); Marshal.WriteInt64(caps, 112, 333333);
      Marshal.WriteInt32(caps, 120, f.Size * 240); Marshal.WriteInt32(caps, 124, f.Size * 240);
    }
    return 0;
  }
  public int Set(ref Guid set, uint id, IntPtr inst, uint instLen, IntPtr data, uint len) { return E_NOTIMPL; }
  public int Get(ref Guid set, uint id, IntPtr inst, uint instLen, IntPtr data, uint len, IntPtr got) {
    if (set != PropPin) return unchecked((int)0x80070492); if (id != 0) return unchecked((int)0x80070490);
    if (got != IntPtr.Zero) Marshal.WriteInt32(got, 16);
    if (data == IntPtr.Zero) return 0; if (len < 16) return unchecked((int)0x8000FFFF);
    Marshal.Copy(Capture.ToByteArray(), 0, data, 16); return 0;
  }
  public int QuerySupported(ref Guid set, uint id, IntPtr support) { if (set != PropPin) return unchecked((int)0x80070492); if (id != 0) return unchecked((int)0x80070490); if (support != IntPtr.Zero) Marshal.WriteInt32(support, 1); return 0; }

  // ---------- delivering ----------
  internal void Start() {
    if (!Connected || th != null) return;
    V.Get<V.F0>(alloc, 5)(alloc);
    stop = false; th = new Thread(Loop) { IsBackground = true, Name = "Live Studio Camera", Priority = ThreadPriority.AboveNormal }; th.SetApartmentState(ApartmentState.MTA); th.Start();
  }
  internal void Halt() {
    if (th == null) return;
    stop = true; V.Get<V.F0>(alloc, 6)(alloc); // also wakes a wait for free memory
    th.Join(3000); th = null;
  }
  void Loop() {
    IntPtr al = alloc, inp = input; var f = now; Marshal.AddRef(al); Marshal.AddRef(inp);
    var src = new Source(f); bool first = true;
    try {
      var getBuffer = V.Get<V.FB>(al, 7); var receive = V.Get<V.F1>(inp, 6);
      while (!stop) {
        if (cam.State != 2 || flushing) { Thread.Sleep(5); continue; }
        src.Wait();
        if (stop) break;
        IntPtr s, p; if (getBuffer(al, out s, IntPtr.Zero, IntPtr.Zero, 0) < 0) { Thread.Sleep(5); continue; }
        int hr = 0;
        try {
          if (V.Get<V.FO>(s, 3)(s, out p) >= 0 && V.Get<V.F0>(s, 4)(s) >= f.Size) {
            src.Draw(p);
            long a = Math.Max(0, cam.Time()), b = a + 333333;
            V.Get<V.FT>(s, 6)(s, ref a, ref b); V.Get<V.FI>(s, 8)(s, 1); V.Get<V.FI>(s, 12)(s, f.Size); V.Get<V.FI>(s, 16)(s, first ? 1 : 0); first = false;
            hr = receive(inp, s);
          }
        } finally { Marshal.Release(s); }
        if (hr != 0) Thread.Sleep(20); // the program is stopping or flushing
      }
    } catch (Exception) { /* a camera must never take the program using it down */ }
    finally { src.Dispose(); Marshal.Release(al); Marshal.Release(inp); }
  }
}

/// <summary>Takes the newest picture from Live Studio, in the size and format wanted.</summary>
sealed unsafe class Source : IDisposable {
  static readonly string Name = "Local\\LiveStudioCamera" + Environment.GetEnvironmentVariable("LIVESTUDIO_CAMERA"); /* tests use a name of their own */ public const int Head = 64, MaxPic = 1920 * 1080 * 3 / 2, Slots = 3;
  readonly Fmt f; readonly byte[] card; IntPtr map; byte* mem; int seen; long nextTry; readonly System.Diagnostics.Stopwatch sw = System.Diagnostics.Stopwatch.StartNew(); double due;
  public Source(Fmt fmt) { f = fmt; card = Card(); }
  void Open() {
    if (mem != null || sw.ElapsedMilliseconds < nextTry) return;
    nextTry = sw.ElapsedMilliseconds + 500;
    map = OpenFileMappingW(4, false, Name); if (map == IntPtr.Zero) return;
    mem = MapViewOfFile(map, 4, 0, 0, UIntPtr.Zero); if (mem == null || *(int*)mem != 0x4d43534c) Close();
  }
  void Close() { if (mem != null) { UnmapViewOfFile(mem); mem = null; } if (map != IntPtr.Zero) { CloseHandle(map); map = IntPtr.Zero; } }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr OpenFileMappingW(uint access, bool inherit, string name);
  [DllImport("kernel32.dll")] static extern byte* MapViewOfFile(IntPtr map, uint access, uint hi, uint lo, UIntPtr n);
  [DllImport("kernel32.dll")] static extern bool UnmapViewOfFile(byte* p);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  bool Fresh { get { return mem != null && unchecked((uint)Environment.TickCount - (uint)Volatile.Read(ref *(int*)(mem + 16))) < 1500; } }
  /// <summary>Waits for the next picture, but never much longer than one takes, so the camera keeps running.</summary>
  public void Wait() {
    Open();
    due = Math.Max(due + 1000 / 30.0, sw.Elapsed.TotalMilliseconds - 5);
    // Follows Live Studio's own rhythm when it is sending.
    double limit = Fresh ? due + 25 : due;
    while (sw.Elapsed.TotalMilliseconds < limit) {
      if (Fresh && Volatile.Read(ref *(int*)(mem + 12)) != seen && sw.Elapsed.TotalMilliseconds >= due - 25) { due = sw.Elapsed.TotalMilliseconds; break; }
      Thread.Sleep(1);
    }
  }
  public void Draw(IntPtr to) {
    if (mem != null && !Fresh) Close();
    byte* d = (byte*)to;
    if (mem == null) { Marshal.Copy(card, 0, to, card.Length); return; }
    int n = seen = Volatile.Read(ref *(int*)(mem + 12)), w = *(int*)(mem + 4), h = *(int*)(mem + 8);
    if (n <= 0 || w < 2 || h < 2 || w * h * 3 / 2 > MaxPic) { Marshal.Copy(card, 0, to, card.Length); return; }
    Scale(mem + Head + (n % Slots) * MaxPic, w, h, d);
  }
  void Scale(byte* s, int w, int h, byte* d) {
    int W = f.W, H = f.H; byte* suv = s + w * h;
    if (W == w && H == h) { Hd(s, suv, d); return; }
    if (f.Nv12) { Plane(s, w, h, w, 1, d, W, H, W, 1); byte* duv = d + W * H; Plane(suv, w / 2, h / 2, w, 2, duv, W / 2, H / 2, W, 2); Plane(suv + 1, w / 2, h / 2, w, 2, duv + 1, W / 2, H / 2, W, 2); }
    else { Plane(s, w, h, w, 1, d, W, H, W * 2, 2); Plane(suv, w / 2, h / 2, w, 2, d + 1, W / 2, H, W * 2, 4); Plane(suv + 1, w / 2, h / 2, w, 2, d + 3, W / 2, H, W * 2, 4); }
  }
  /// <summary>Programs read 1080p with the HD colour rules (BT.709) and smaller pictures with the older ones (BT.601), which is how the picture arrives.</summary>
  void Hd(byte* s, byte* suv, byte* d) {
    int W = f.W, H = f.H; bool nv = f.Nv12;
    for (int y = 0; y < H; y += 2) {
      byte* a = s + y * W, b = a + W, c = suv + y / 2 * W, p = d + y * W * (nv ? 1 : 2), q = p + W * (nv ? 1 : 2), o = d + W * H + y / 2 * W;
      for (int x = 0; x < W; x += 2) {
        int u = c[x] - 128, v = c[x + 1] - 128, k = -7576 * u - 13599 * v + 32768 >> 16;
        byte U = Clip((66755 * u + 7512 * v + 32768 >> 16) + 128), Q = Clip((4918 * u + 67190 * v + 32768 >> 16) + 128);
        if (nv) { p[x] = Clip(a[x] + k); p[x + 1] = Clip(a[x + 1] + k); q[x] = Clip(b[x] + k); q[x + 1] = Clip(b[x + 1] + k); o[x] = U; o[x + 1] = Q; }
        else { int z = x * 2; p[z] = Clip(a[x] + k); p[z + 2] = Clip(a[x + 1] + k); q[z] = Clip(b[x] + k); q[z + 2] = Clip(b[x + 1] + k); p[z + 1] = q[z + 1] = U; p[z + 3] = q[z + 3] = Q; }
      }
    }
  }
  static byte Clip(int v) { return (byte)(v < 0 ? 0 : v > 255 ? 255 : v); }
  /// <summary>Resizes one colour plane, blending the four nearest points.</summary>
  static void Plane(byte* s, int w, int h, int stride, int step, byte* d, int W, int H, int dstride, int dstep) {
    if (w == W && h == H) { for (int y = 0; y < H; y++) { byte* a = s + y * stride, o = d + y * dstride; for (int x = 0; x < W; x++, a += step, o += dstep) *o = *a; } return; }
    int kx = (w << 16) / W, ky = (h << 16) / H;
    for (int y = 0; y < H; y++) {
      int fy = Math.Max(0, y * ky + (ky >> 1) - 32768), y0 = Math.Min(fy >> 16, h - 1), y1 = Math.Min(y0 + 1, h - 1), v = (fy >> 8) & 255;
      byte* a = s + y0 * stride, b = s + y1 * stride, o = d + y * dstride; int fx = Math.Max(0, (kx >> 1) - 32768);
      for (int x = 0; x < W; x++, fx += kx, o += dstep) {
        int x0 = Math.Min(fx >> 16, w - 1), x1 = Math.Min(x0 + 1, w - 1) * step, u = (fx >> 8) & 255; x0 *= step;
        *o = (byte)(((a[x0] * (256 - u) + a[x1] * u) * (256 - v) + (b[x0] * (256 - u) + b[x1] * u) * v) >> 16);
      }
    }
  }
  /// <summary>What people see while Live Studio is closed or its camera is off.</summary>
  byte[] Card() {
    var o = new byte[f.Size]; int W = f.W, H = f.H;
    try {
      using (var b = new Bitmap(W, H, PixelFormat.Format32bppRgb)) {
        using (var g = Graphics.FromImage(b)) using (var big = new Font("Segoe UI", H / 16f, FontStyle.Bold, GraphicsUnit.Pixel)) using (var small = new Font("Segoe UI", H / 30f, GraphicsUnit.Pixel)) using (var c = new StringFormat { Alignment = StringAlignment.Center }) {
          g.Clear(Color.FromArgb(20, 22, 26)); g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAlias;
          g.DrawString("Live Studio Camera", big, Brushes.White, new RectangleF(0, H * 0.4f, W, H * 0.12f), c);
          g.DrawString("Turn it on in Live Studio, under Outputs", small, Brushes.Silver, new RectangleF(0, H * 0.52f, W, H * 0.1f), c);
        }
        var bits = b.LockBits(new Rectangle(0, 0, W, H), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        fixed (byte* d = o) for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
          byte* p = (byte*)bits.Scan0 + y * bits.Stride + x * 4; int B = p[0], G = p[1], R = p[2];
          byte Y = (byte)(16 + (66 * R + 129 * G + 25 * B + 128 >> 8)), U = (byte)(128 + (-38 * R - 74 * G + 112 * B + 128 >> 8)), Q = (byte)(128 + (112 * R - 94 * G - 18 * B + 128 >> 8));
          if (f.Nv12) { d[y * W + x] = Y; if (y % 2 == 0 && x % 2 == 0) { d[W * H + y / 2 * W + x] = U; d[W * H + y / 2 * W + x + 1] = Q; } }
          else { d[(y * W + x) * 2] = Y; if (x % 2 == 0) { d[(y * W + x) * 2 + 1] = U; d[(y * W + x) * 2 + 3] = Q; } }
        }
        b.UnlockBits(bits);
      }
    } catch (Exception) { for (int k = 0; k < o.Length; k++) o[k] = (byte)(f.Nv12 ? (k < W * H ? 16 : 128) : (k % 2 == 0 ? 16 : 128)); }
    return o;
  }
  public void Dispose() { Close(); }
}

[ComVisible(true), ClassInterface(ClassInterfaceType.None), Guid("6B1D3B0E-5C0B-4F57-9C41-7A5B0E2F4C11"), ProgId("LiveStudio.Camera")]
public sealed class Camera : IBaseFilter, IMediaFilter, IPersist {
  internal readonly CameraPin Out; internal volatile int State; // 0 stopped, 1 paused, 2 running
  IntPtr clock, graph; string name = "Live Studio Camera"; long start; readonly object gate = new object();
  readonly System.Diagnostics.Stopwatch sw = System.Diagnostics.Stopwatch.StartNew();
  public Camera() { Out = new CameraPin(this); }
  ~Camera() { if (clock != IntPtr.Zero) Marshal.Release(clock); }
  internal static void Text(IntPtr p, string s) { if (s.Length > 127) s = s.Substring(0, 127); Marshal.Copy((s + "\0").ToCharArray(), 0, p, s.Length + 1); }
  /// <summary>Time since the program pressed start, in 100 ns units.</summary>
  internal long Time() { long t; lock (gate) { if (clock != IntPtr.Zero && V.Get<V.FL>(clock, 3)(clock, out t) >= 0) return t - start; } return sw.ElapsedTicks * 10000000 / System.Diagnostics.Stopwatch.Frequency; }
  public int GetClassID(out Guid id) { id = typeof(Camera).GUID; return 0; }
  public int Stop() { State = 0; Out.Halt(); return 0; }
  public int Pause() { if (State == 0) Out.Start(); State = 1; return 0; }
  public int Run(long s) { lock (gate) start = s; sw.Restart(); if (State == 0) Out.Start(); State = 2; return 0; }
  public int GetState(uint ms, out int state) { state = State; return State == 1 ? 0x00040268 : 0; } // paused live cameras have no picture to show
  public int SetSyncSource(IntPtr c) { lock (gate) { if (c != IntPtr.Zero) Marshal.AddRef(c); if (clock != IntPtr.Zero) Marshal.Release(clock); clock = c; } return 0; }
  public int GetSyncSource(out IntPtr c) { lock (gate) { c = clock; if (c != IntPtr.Zero) Marshal.AddRef(c); } return 0; }
  public int EnumPins(out IntPtr e) { e = V.Com(new PinList(this, 0), typeof(IEnumPins)); return 0; }
  public int FindPin(IntPtr id, out IntPtr pin) { pin = IntPtr.Zero; if (Marshal.PtrToStringUni(id) != "Capture") return unchecked((int)0x80040216); pin = V.Com(Out, typeof(IPin)); return 0; }
  public int QueryFilterInfo(IntPtr info) { if (info == IntPtr.Zero) return unchecked((int)0x80004003); Text(info, name); Marshal.WriteIntPtr(info, 256, graph); if (graph != IntPtr.Zero) Marshal.AddRef(graph); return 0; }
  public int JoinFilterGraph(IntPtr g, IntPtr n) { graph = g; if (n != IntPtr.Zero) name = Marshal.PtrToStringUni(n); return 0; } // the graph owns the camera, so it is not held here
  public int QueryVendorInfo(out IntPtr s) { s = Marshal.StringToCoTaskMemUni("Live Studio"); return 0; }
}
}
