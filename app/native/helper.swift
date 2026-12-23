// Mac helper for Live Studio.
//   helper faces    finds faces with Apple's Vision. Pictures never leave this Mac.
//                   Reads: int32 id, int32 width, int32 height, then width*height grey bytes.
//                   Writes one line per picture: the id, then x,y,w,h for each face.
//   helper extend   makes other screens extend the desktop instead of copying it.
import CoreGraphics
import Foundation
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

switch CommandLine.arguments.dropFirst().first {
case "faces": exit(faces())
case "extend": exit(extend())
default: exit(64)
}
