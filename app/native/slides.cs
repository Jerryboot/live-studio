using System;using System.IO;using System.Threading;
using Windows.Data.Pdf;using Windows.Foundation;using Windows.Storage;using Windows.Storage.Streams;
// Reads PDF pages with the PDF reader built into Windows.
//   slides info <file>              writes the number of pages
//   slides page <file> <n> <w> <h>  writes page n as a PNG that fits inside w x h
static class Slides {
  static T Wait<T>(IAsyncOperation<T> op){ while(op.Status==AsyncStatus.Started) Thread.Sleep(1); return op.GetResults(); }
  static void Wait(IAsyncAction op){ while(op.Status==AsyncStatus.Started) Thread.Sleep(1); op.GetResults(); }
  static int Main(string[] a){
    try{
      var d=Wait(PdfDocument.LoadFromFileAsync(Wait(StorageFile.GetFileFromPathAsync(Path.GetFullPath(a[1])))));
      if(a[0]=="info"){ Console.Write(d.PageCount); return 0; }
      using(var p=d.GetPage(uint.Parse(a[2])-1)) using(var s=new InMemoryRandomAccessStream()){
        double k=Math.Min(double.Parse(a[3])/p.Size.Width,double.Parse(a[4])/p.Size.Height);
        var o=new PdfPageRenderOptions(); o.DestinationWidth=(uint)Math.Max(1,Math.Round(p.Size.Width*k)); o.DestinationHeight=(uint)Math.Max(1,Math.Round(p.Size.Height*k));
        Wait(p.RenderToStreamAsync(s,o));
        var b=new byte[s.Size]; using(var r=new DataReader(s.GetInputStreamAt(0))){ var op=r.LoadAsync((uint)s.Size); while(op.Status==AsyncStatus.Started) Thread.Sleep(1); op.GetResults(); r.ReadBytes(b); }
        using(var q=Console.OpenStandardOutput()) q.Write(b,0,b.Length);
      }
      return 0;
    }catch(Exception e){ Console.Error.Write(e.HResult==unchecked((int)0x8007052B)?"locked":"error "+e.Message.Trim()); return 1; }
  }
}