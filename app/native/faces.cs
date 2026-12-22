using System;using System.IO;using System.Text;using System.Threading;
using Windows.Graphics.Imaging;using Windows.Media.FaceAnalysis;using Windows.Foundation;using Windows.Storage.Streams;
// Reads: int32 id, int32 width, int32 height, then width*height grey bytes. Writes one line per picture: id followed by x,y,w,h for each face.
static class Faces {
  static T Wait<T>(IAsyncOperation<T> op){ while(op.Status==AsyncStatus.Started) Thread.Sleep(1); return op.GetResults(); }
  static bool Fill(Stream s, byte[] b){ int n=0; while(n<b.Length){ int r=s.Read(b,n,b.Length-n); if(r<=0) return false; n+=r; } return true; }
  static int Main(){
    var o=new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)); o.AutoFlush=true;
    try{
      if(!FaceDetector.IsSupported){ o.WriteLine("unsupported"); return 1; }
      var det=Wait(FaceDetector.CreateAsync()); o.WriteLine("ready");
      var i=Console.OpenStandardInput(); var h=new byte[12];
      while(Fill(i,h)){
        int id=BitConverter.ToInt32(h,0),w=BitConverter.ToInt32(h,4),t=BitConverter.ToInt32(h,8);
        if(w<16||t<16||w>4096||t>4096) return 2;
        var px=new byte[w*t]; if(!Fill(i,px)) break;
        var sb=new StringBuilder().Append(id);
        using(var bmp=new SoftwareBitmap(BitmapPixelFormat.Gray8,w,t)){
          using(var dw=new DataWriter()){ dw.WriteBytes(px); bmp.CopyFromBuffer(dw.DetachBuffer()); }
          foreach(var f in Wait(det.DetectFacesAsync(bmp))){ var b=f.FaceBox; sb.Append(' ').Append(b.X).Append(',').Append(b.Y).Append(',').Append(b.Width).Append(',').Append(b.Height); }
        }
        o.WriteLine(sb.ToString());
      }
      return 0;
    }catch(Exception e){ o.WriteLine("error "+e.Message.Replace("\r"," ").Replace("\n"," ")); return 3; }
  }
}
