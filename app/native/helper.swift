// Mac helper for Live Studio.
//   helper faces    finds faces with Apple's Vision. Pictures never leave this Mac.
//                   Reads: int32 id, int32 width, int32 height, then width*height grey bytes.
//                   Writes one line per picture: the id, then x,y,w,h for each face.
//   helper slides   info <file> writes the number of PDF pages; page <file> <n> <w> <h> writes one as a PNG that fits inside w x h.
//   helper extend   makes other screens extend the desktop instead of copying it.
import CoreGraphics
import Foundation
import ImageIO
import Vision

func say(_ s: String) { FileHandle.standardOutput.write((s + "\n").data(using: .utf8)!) }

func fill(_ n: Int) -> Data? {
    var d = Data(count: n), at = 0
    while at < n {
        let r = d.withUnsafeMutableBytes { read(0, $0.baseAddress! + at, n - at) }
        if r <= 0 { return nil }
        at += r
    }
    return d
}

func faces() -> Int32 {
    say("ready")
    while let h = fill(12) {
        let n = h.withUnsafeBytes { p in (0..<3).map { Int(Int32(littleEndian: p.loadUnaligned(fromByteOffset: $0 * 4, as: Int32.self))) } }
        let (id, w, t) = (n[0], n[1], n[2])
        if w < 16 || t < 16 || w > 4096 || t > 4096 { return 2 }
        guard let px = fill(w * t) else { break }
        var line = String(id)
        autoreleasepool {
            guard let from = CGDataProvider(data: px as CFData),
                  let img = CGImage(width: w, height: t, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(),
                                    bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue), provider: from, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
            else { return }
            let ask = VNDetectFaceRectanglesRequest()
            do { try VNImageRequestHandler(cgImage: img, options: [:]).perform([ask]) } catch {
                FileHandle.standardError.write("\(error)\n".data(using: .utf8)!)
                return
            }
            for f in ask.results ?? [] {
                // Vision counts from the bottom of the picture, in parts of its size.
                let b = f.boundingBox
                line += " \(Int(b.minX * Double(w))),\(Int((1 - b.maxY) * Double(t))),\(Int(b.width * Double(w))),\(Int(b.height * Double(t)))"
            }
        }
        say(line)
    }
    return 0
}

func extend() -> Int32 {
    var ids = [CGDirectDisplayID](repeating: 0, count: 16), n: UInt32 = 0
    guard CGGetOnlineDisplayList(16, &ids, &n) == .success, n > 1 else { return 31 }
    var c: CGDisplayConfigRef?
    guard CGBeginDisplayConfiguration(&c) == .success else { return 1 }
    for d in ids.prefix(Int(n)) where CGDisplayMirrorsDisplay(d) != 0 { CGConfigureDisplayMirrorOfDisplay(c, d, 0) }
    return CGCompleteDisplayConfiguration(c, .forSession) == .success ? 0 : 1
}

func slides(_ a: [String]) -> Int32 {
    func bad(_ s: String) -> Int32 { FileHandle.standardError.write(s.data(using: .utf8)!); return 1 }
    guard a.count > 1, let doc = CGPDFDocument(URL(fileURLWithPath: a[1]) as CFURL) else { return bad("error") }
    if !doc.isUnlocked && !doc.unlockWithPassword("") { return bad("locked") }
    if a[0] == "info" { say(String(doc.numberOfPages)); return 0 }
    guard a.count > 4, let n = Int(a[2]), let mw = Double(a[3]), let mh = Double(a[4]), let page = doc.page(at: n) else { return bad("error") }
    let box = page.getBoxRect(.cropBox), turn = ((Int(page.rotationAngle) % 360) + 360) % 360
    let size = turn % 180 == 0 ? box.size : CGSize(width: box.height, height: box.width)
    guard size.width > 0, size.height > 0 else { return bad("error") }
    let k = min(mw / size.width, mh / size.height), w = max(1, Int((size.width * k).rounded())), h = max(1, Int((size.height * k).rounded()))
    guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return bad("error") }
    c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h))
    c.interpolationQuality = .high
    c.scaleBy(x: k, y: k)
    switch turn {
    case 90: c.translateBy(x: 0, y: box.width); c.rotate(by: -.pi / 2)
    case 180: c.translateBy(x: box.width, y: box.height); c.rotate(by: .pi)
    case 270: c.translateBy(x: box.height, y: 0); c.rotate(by: .pi / 2)
    default: break
    }
    c.translateBy(x: -box.minX, y: -box.minY); c.clip(to: box); c.drawPDFPage(page)
    let out = NSMutableData()
    guard let img = c.makeImage(), let to = CGImageDestinationCreateWithData(out, "public.png" as CFString, 1, nil) else { return bad("error") }
    CGImageDestinationAddImage(to, img, nil)
    guard CGImageDestinationFinalize(to) else { return bad("error") }
    FileHandle.standardOutput.write(out as Data)
    return 0
}

switch CommandLine.arguments.dropFirst().first {
case "slides": exit(slides(Array(CommandLine.arguments.dropFirst(2))))
case "faces": exit(faces())
case "extend": exit(extend())
default: exit(64)
}
