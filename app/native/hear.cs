// Turns speech into words on this computer. Sound comes in on standard input (16 kHz, one channel, 32-bit float);
// words go out one line at a time: "ready", then "p <words so far>" while someone speaks and "f <words>" when they pause.
// Uses sherpa-onnx (Apache 2.0) from the same folder. Nothing is sent anywhere.
using System; using System.IO; using System.Runtime.InteropServices; using System.Text;

static class Hear {
  const string LIB = "sherpa-onnx-c-api.dll";
  // The same order and sizes as SherpaOnnxOnlineRecognizerConfig in c-api.h, version 2.0.4.
  [StructLayout(LayoutKind.Sequential)] struct Config {
    public int rate, dim;
    public IntPtr encoder, decoder, joiner, paraEncoder, paraDecoder, zipformer, tokens; public int threads; public IntPtr provider; public int debug;
    public IntPtr modelType, unit, bpe, tokensBuf; public int tokensBufSize; public IntPtr nemoCtc, toneCtc, kaldi;
    public IntPtr method; public int paths, endpoint; public float rule1, rule2, rule3; public IntPtr hotwords; public float hotScore;
    public IntPtr graph; public int maxActive; public IntPtr ruleFsts, ruleFars; public float blank; public IntPtr hotBuf; public int hotBufSize;
    public IntPtr hrDict, hrLexicon, hrRules;
  }
  [DllImport(LIB, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SherpaOnnxCreateOnlineRecognizer(ref Config c);
  [DllImport(LIB, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SherpaOnnxCreateOnlineStream(IntPtr r);
  [DllImport(LIB, CallingConvention = CallingConvention.Cdecl)] static extern void SherpaOnnxOnlineStreamAcceptWaveform(IntPtr s, int rate, float[] x, int n);
  [DllImport(LIB, CallingConvention = CallingConvention.Cdecl)] static extern int SherpaOnnxIsOnlineStreamReady(IntPtr r, IntPtr s);
  [DllImport(LIB, CallingConvention = CallingConvention.Cdecl)] static extern void SherpaOnnxDecodeOnlineStream(IntPtr r, IntPtr s);
  [DllImport(LIB, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SherpaOnnxGetOnlineStreamResult(IntPtr r, IntPtr s);
  [DllImport(LIB, CallingConvention = CallingConvention.Cdecl)] static extern void SherpaOnnxDestroyOnlineRecognizerResult(IntPtr x);
  [DllImport(LIB, CallingConvention = CallingConvention.Cdecl)] static extern int SherpaOnnxOnlineStreamIsEndpoint(IntPtr r, IntPtr s);

  [DllImport(LIB, CallingConvention = CallingConvention.Cdecl)] static extern void SherpaOnnxDestroyOnlineStream(IntPtr s);

  static IntPtr Text(string s) { var b = Encoding.UTF8.GetBytes(s + "\0"); var p = Marshal.AllocHGlobal(b.Length); Marshal.Copy(b, 0, p, b.Length); return p; }
  static string Read(IntPtr p) { int n = 0; while (Marshal.ReadByte(p, n) != 0) n++; var b = new byte[n]; Marshal.Copy(p, b, 0, n); return Encoding.UTF8.GetString(b).Trim().Replace('\n', ' '); }

  static int Main(string[] a) {
    var o = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
    try {
      string d = a.Length > 0 ? a[0] : AppDomain.CurrentDomain.BaseDirectory;
      foreach (var f in new[] { "encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt" }) if (!File.Exists(Path.Combine(d, f))) { o.WriteLine("error The speech files are missing. Extract the whole Live Studio folder again."); return 1; }
      var c = new Config { rate = 16000, dim = 80, encoder = Text(Path.Combine(d, "encoder.int8.onnx")), decoder = Text(Path.Combine(d, "decoder.int8.onnx")), joiner = Text(Path.Combine(d, "joiner.int8.onnx")), tokens = Text(Path.Combine(d, "tokens.txt")),
        threads = 1 /* more would keep a processor busy between words */, provider = Text("cpu"), method = Text("greedy_search"), paths = 4, endpoint = 1, rule1 = 2.4f, rule2 = 1.6f, rule3 = 1e9f };
      IntPtr r = SherpaOnnxCreateOnlineRecognizer(ref c); if (r == IntPtr.Zero) { o.WriteLine("error The speech engine could not start"); return 1; }
      IntPtr s = SherpaOnnxCreateOnlineStream(r); o.WriteLine("ready");
      var i = Console.OpenStandardInput(); var buf = new byte[12800]; int have = 0; string last = ""; var tail = new float[20800]; // the last 1.3 seconds
      for (int n; (n = i.Read(buf, have, buf.Length - have)) > 0;) {
        have += n; int k = have / 4; if (k < 800) continue;
        var x = new float[k]; Buffer.BlockCopy(buf, 0, x, 0, k * 4); Buffer.BlockCopy(buf, k * 4, buf, 0, have - k * 4); have -= k * 4;
        SherpaOnnxOnlineStreamAcceptWaveform(s, 16000, x, k); Array.Copy(tail, k, tail, 0, tail.Length - k); Array.Copy(x, 0, tail, tail.Length - k, k);
        while (SherpaOnnxIsOnlineStreamReady(r, s) != 0) SherpaOnnxDecodeOnlineStream(r, s);
        IntPtr q = SherpaOnnxGetOnlineStreamResult(r, s); string t = Read(Marshal.ReadIntPtr(q)); SherpaOnnxDestroyOnlineRecognizerResult(q);
        bool end = SherpaOnnxOnlineStreamIsEndpoint(r, s) != 0;
        if (end) { if (t != "") o.WriteLine("f " + t); last = "";
          // A new sentence starts with the sound just heard. It holds no finished word (the pause is longer), but may hold the start of the next one, which would otherwise be lost.
          SherpaOnnxDestroyOnlineStream(s); s = SherpaOnnxCreateOnlineStream(r); SherpaOnnxOnlineStreamAcceptWaveform(s, 16000, tail, tail.Length); } else if (t != last) { o.WriteLine("p " + t); last = t; }
      }
      return 0;
    } catch (DllNotFoundException) { o.WriteLine("error The speech engine needs the Microsoft Visual C++ Redistributable (x64)"); return 1; }
    catch (Exception e) { o.WriteLine("error " + e.Message.Replace('\n', ' ')); return 1; }
  }
}
