#!/usr/bin/env bash
# Draws every file of the Mac, mobile, and web icons from resources/desktop/AppIcon.icon,
# the P board in the website's light and dark colors. Run it after changing the mark, then
# commit what it wrote.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

# The Dock's icon. macOS picks the light, dark or tinted look from it.
xcrun actool resources/desktop/AppIcon.icon --compile "$OUT" --app-icon AppIcon --platform macosx --target-device mac \
  --minimum-deployment-target 13.0 --output-partial-info-plist "$OUT/icon.plist" --errors --warnings >/dev/null
cp "$OUT/Assets.car" resources/desktop/Assets.car

# Flat app icons (macOS, iOS, PWA, apple-touch-icon), favicon.ico, and the launch screen lockup.
cat > "$OUT/draw.swift" <<'SWIFT'
import AppKit

func canvas(_ width: Int, _ height: Int, opaque: Bool, _ draw: (CGContext) -> Void) -> Data {
  let info = opaque ? CGImageAlphaInfo.noneSkipLast : .premultipliedLast
  let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: info.rawValue)!
  draw(context)
  return NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
}
/// The two shapes of the mark, on the website's 64 point grid.
func mark(_ context: CGContext, in tile: CGRect, factor: CGFloat = 17.92 / 1024) {
  let scale = tile.width * factor, center = CGPoint(x: tile.midX, y: tile.midY)
  context.setFillColor(CGColor(srgbRed: 18 / 255, green: 19 / 255, blue: 23 / 255, alpha: 1))
  for (x, y, width, height, radius) in [(17.5, 15.0, 9.0, 34.0, 4.5), (29.5, 15.0, 18.0, 20.0, 6.5)] {
    let rect = CGRect(x: center.x + (x - 32.5) * scale, y: center.y + (32 - y - height) * scale, width: width * scale, height: height * scale)
    context.addPath(CGPath(roundedRect: rect, cornerWidth: radius * scale, cornerHeight: radius * scale, transform: nil))
  }
  context.fillPath()
}
let white = CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)
let border = CGColor(srgbRed: 228 / 255, green: 229 / 255, blue: 234 / 255, alpha: 1)

func writeFlatIcon(_ path: String, size: Int) throws {
  try canvas(size, size, opaque: true) { context in
    let tile = CGRect(x: 0, y: 0, width: size, height: size)
    context.setFillColor(white)
    context.fill(tile)
    mark(context, in: tile)
  }.write(to: URL(fileURLWithPath: path))
}

try writeFlatIcon("resources/desktop/icon.png", size: 1024)
try writeFlatIcon("public/apple-touch-icon.png", size: 180)
try writeFlatIcon("public/app-icon-192.png", size: 192)
try writeFlatIcon("public/app-icon-512.png", size: 512)

// Multi-size PNG-in-ICO matching public/favicon.svg's light tile and the Mac/iOS app icon.
func faviconFrame(_ size: Int) -> Data {
  canvas(size, size, opaque: false) { context in
    let s = CGFloat(size)
    let inset = max(0.75, s * 1.5 / 64)
    let tile = CGRect(x: inset, y: inset, width: s - inset * 2, height: s - inset * 2)
    let radius = s * 16 / 64
    let path = CGPath(roundedRect: tile, cornerWidth: radius, cornerHeight: radius, transform: nil)
    context.setFillColor(white)
    context.addPath(path)
    context.fillPath()
    context.setStrokeColor(border)
    context.setLineWidth(max(1, s * 1.5 / 64))
    context.addPath(path)
    context.strokePath()
    // Match public/favicon.svg (1.3x on the 64pt grid) so 16px tabs stay sharp.
    mark(context, in: CGRect(x: 0, y: 0, width: s, height: s), factor: 1.3 / 64)
  }
}

func writeIco(_ path: String, sizes: [Int]) throws {
  let frames = sizes.map { ($0, faviconFrame($0)) }
  var out = Data()
  func appendU16(_ v: UInt16) { var le = v.littleEndian; out.append(Data(bytes: &le, count: 2)) }
  func appendU32(_ v: UInt32) { var le = v.littleEndian; out.append(Data(bytes: &le, count: 4)) }
  appendU16(0)
  appendU16(1)
  appendU16(UInt16(frames.count))
  var offset = UInt32(6 + frames.count * 16)
  for (size, png) in frames {
    out.append(UInt8(size >= 256 ? 0 : size))
    out.append(UInt8(size >= 256 ? 0 : size))
    out.append(0)
    out.append(0)
    appendU16(1)
    appendU16(32)
    appendU32(UInt32(png.count))
    appendU32(offset)
    offset += UInt32(png.count)
  }
  for (_, png) in frames {
    out.append(png)
  }
  try out.write(to: URL(fileURLWithPath: path))
}

try writeIco("public/favicon.ico", sizes: [16, 32, 48])

// The wordmark stays as it is, letter for letter: the launch animation lines up with it.
let path = "resources/desktop/launch-lockup.png"
let lockup = NSBitmapImageRep(data: try Data(contentsOf: URL(fileURLWithPath: path)))!.cgImage!
try canvas(lockup.width, lockup.height, opaque: false) { context in
  context.draw(lockup, in: CGRect(x: 0, y: 0, width: lockup.width, height: lockup.height))
  context.clear(CGRect(x: 0, y: 0, width: 160, height: lockup.height))
  let tile = CGRect(x: 0, y: 12, width: 144, height: 144)
  context.setFillColor(white)
  context.addPath(CGPath(roundedRect: tile, cornerWidth: 32, cornerHeight: 32, transform: nil))
  context.fillPath()
  mark(context, in: tile)
}.write(to: URL(fileURLWithPath: path))
SWIFT
xcrun swift "$OUT/draw.swift"
echo "Wrote resources/desktop/{Assets.car,icon.png,launch-lockup.png} and public/{apple-touch-icon.png,app-icon-192.png,app-icon-512.png,favicon.ico}"
