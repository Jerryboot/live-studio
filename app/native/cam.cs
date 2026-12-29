// Adds and removes "Live Studio Camera" for this Windows user (no administrator needed), and passes it pictures.
//   cam add <livecam.dll>   cam remove   cam send
// send reads pictures from stdin: width and height (4 bytes each), then the NV12 picture.
using System;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using Microsoft.Win32;

static unsafe class Cam {
  const string Id = "{6B1D3B0E-5C0B-4F57-9C41-7A5B0E2F4C11}", Cameras = "{860BB310-5D01-11d0-BD3B-00A0C911CE86}";
  static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LiveStudioCamera");
  static readonly RegistryView[] Views = { RegistryView.Registry64, RegistryView.Registry32 };
  const string Root = @"Software\Classes\CLSID\";

  static int Main(string[] a) {
    try {
      if (a.Length == 2 && a[0] == "add") Add(a[1]);
      else if (a.Length == 1 && a[0] == "remove") Remove();
      else if (a.Length == 1 && a[0] == "send") Send();
      else return 2;
      return 0;
    } catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
  }

  static void Add(string dll) {
    // Kept in one fixed place, so the camera still works after Live Studio is moved or updated. A program that is using
    // the camera keeps its file open, so each version has its own name.
    byte[] b = File.ReadAllBytes(dll); string hash;
    using (var s = SHA256.Create()) hash = BitConverter.ToString(s.ComputeHash(b)).Replace("-", "").Substring(0, 12).ToLowerInvariant();
    string dir = Path.Combine(Dir, hash), to = Path.Combine(dir, "livecam.dll");
    Directory.CreateDirectory(dir);
    if (!File.Exists(to) || new FileInfo(to).Length != b.Length) File.WriteAllBytes(to, b);
    foreach (var old in Directory.GetDirectories(Dir)) if (old != dir) try { Directory.Delete(old, true); } catch (Exception) { /* still in use */ }
    string name = AssemblyName.GetAssemblyName(to).FullName;
    foreach (var v in Views) using (var u = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, v)) {
      using (var k = u.CreateSubKey(Root + Id)) k.SetValue("", "Live Studio Camera");
      using (var k = u.CreateSubKey(Root + Id + @"\InprocServer32")) {
        k.SetValue("", "mscoree.dll"); k.SetValue("ThreadingModel", "Both"); k.SetValue("Class", "LiveStudio.Camera");
        k.SetValue("Assembly", name); k.SetValue("RuntimeVersion", "v4.0.30319"); k.SetValue("CodeBase", new Uri(to).AbsoluteUri);
      }
      using (var k = u.CreateSubKey(Root + Cameras + @"\Instance\" + Id)) {
        k.SetValue("CLSID", Id); k.SetValue("FriendlyName", "Live Studio Camera");
        k.SetValue("FilterData", new byte[] { 2, 0, 0, 0, 0, 0, 32, 0, 0, 0, 0, 0, 0, 0, 0, 0 }, RegistryValueKind.Binary);
      }
    }
  }
  static void Remove() {
    foreach (var v in Views) using (var u = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, v)) {
      u.DeleteSubKeyTree(Root + Cameras + @"\Instance\" + Id, false); u.DeleteSubKeyTree(Root + Id, false);
    }
    if (Directory.Exists(Dir)) foreach (var d in Directory.GetDirectories(Dir)) try { Directory.Delete(d, true); } catch (Exception) { /* still in use */ }
  }

  static bool Fill(Stream s, byte[] b, int n) { for (int at = 0; at < n;) { int k = s.Read(b, at, n - at); if (k <= 0) return false; at += k; } return true; }
  static void Send() {
    const int Head = 64, Max = 1920 * 1080 * 3 / 2, Slots = 3;
    using (var map = MemoryMappedFile.CreateOrOpen("Local\\LiveStudioCamera" + Environment.GetEnvironmentVariable("LIVESTUDIO_CAMERA"), Head + (long)Max * Slots)) using (var view = map.CreateViewAccessor()) using (var s = Console.OpenStandardInput(1 << 20)) {
      byte* m = null; view.SafeMemoryMappedViewHandle.AcquirePointer(ref m);
      byte[] h = new byte[8], b = new byte[Max];
      int n = Math.Max(0, *(int*)(m + 12));
      while (Fill(s, h, 8)) {
        int W = BitConverter.ToInt32(h, 0), H = BitConverter.ToInt32(h, 4), len = W * H * 3 / 2;
        if (W < 2 || H < 2 || len > Max || !Fill(s, b, len)) break;
        n = n > 1000000000 ? 1 + (n + 1) % Slots + Slots : n + 1;
        fixed (byte* p = b) Buffer.MemoryCopy(p, m + Head + (n % Slots) * Max, Max, len);
        *(int*)(m + 4) = W; *(int*)(m + 8) = H; *(int*)(m + 16) = Environment.TickCount; *(int*)m = 0x4d43534c;
        Volatile.Write(ref *(int*)(m + 12), n);
      }
      *(int*)(m + 16) = Environment.TickCount - 60000; // off at once, instead of after a moment
      view.SafeMemoryMappedViewHandle.ReleasePointer();
    }
  }
}
