#!/usr/bin/env bash
# Draws every file of the Mac app icon from resources/desktop/AppIcon.icon, the P board in the
# website's light and dark colors. Run it after changing the mark, then commit what it wrote.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

# The Dock's icon. macOS picks the light, dark or tinted look from it.
xcrun actool resources/desktop/AppIcon.icon --compile "$OUT" --app-icon AppIcon --platform macosx --target-device mac \
  --minimum-deployment-target 13.0 --output-partial-info-plist "$OUT/icon.plist" --errors --warnings >/dev/null
cp "$OUT/Assets.car" resources/desktop/Assets.car

# The flat icon for the screens of the app and for older systems, and the same tile on the launch screen.
cat > "$OUT/draw.swift" <<'SWIFT'
import AppKit

func canvas(_ width: Int, _ height: Int, opaque: Bool, _ draw: (CGContext) -> Void) -> Data {
  let info = opaque ? CGImageAlphaInfo.noneSkipLast : .premultipliedLast
  let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: info.rawValue)!
  draw(context)
  return NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
}
/// The two shapes of the mark, on the website's 64 point grid.
func mark(_ context: CGContext, in tile: CGRect) {
  let scale = tile.width * 17.92 / 1024, center = CGPoint(x: tile.midX, y: tile.midY)
  context.setFillColor(CGColor(srgbRed: 18 / 255, green: 19 / 255, blue: 23 / 255, alpha: 1))
  for (x, y, width, height, radius) in [(17.5, 15.0, 9.0, 34.0, 4.5), (29.5, 15.0, 18.0, 20.0, 6.5)] {
    let rect = CGRect(x: center.x + (x - 32.5) * scale, y: center.y + (32 - y - height) * scale, width: width * scale, height: height * scale)
    context.addPath(CGPath(roundedRect: rect, cornerWidth: radius * scale, cornerHeight: radius * scale, transform: nil))
  }
  context.fillPath()
}
let white = CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)
try canvas(1024, 1024, opaque: true) { context in
  let tile = CGRect(x: 0, y: 0, width: 1024, height: 1024)
  context.setFillColor(white)
  context.fill(tile)
  mark(context, in: tile)
}.write(to: URL(fileURLWithPath: "resources/desktop/icon.png"))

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
echo "Wrote resources/desktop/{Assets.car,icon.png,launch-lockup.png}"
