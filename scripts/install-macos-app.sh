#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR" || exit 1

MAKE_DMG=0
SKIP_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --dmg) MAKE_DMG=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
  esac
done

export MACOS_APP_VERSION="${MACOS_APP_VERSION:-1.0.0}"
export MACOS_APP_PRERELEASE="${MACOS_APP_PRERELEASE:-rc.2}"
export APPLE_BUILD_NUMBER="${APPLE_BUILD_NUMBER:-93}"

if [[ -z "${STX_NATIVE_SRC:-}" && -f "/Users/chris/Code/Tools/stx/packages/stx/src/native/index.ts" && -d "/Users/chris/Code/Tools/stx/node_modules/@stacksjs/ts-css" ]]; then
  export STX_NATIVE_SRC="/Users/chris/Code/Tools/stx/packages/stx/src/native/index.ts"
fi
if [[ -z "${CRAFT_MACOS_SRC:-}" && -f "/Users/chris/Code/Tools/craft/packages/macos/src/index.ts" ]]; then
  export CRAFT_MACOS_SRC="/Users/chris/Code/Tools/craft/packages/macos/src/index.ts"
fi

APP_BUNDLE_SRC="$ROOT_DIR/storage/framework/desktop/macos/ProjectsHQ.app"
APP_INSTALL_DST="/Applications/ProjectsHQ.app"
APP_STAGE_DST="/Applications/.ProjectsHQ.app.staging.$$"

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  echo "▸ Building ProjectsHQ ${MACOS_APP_VERSION} (build ${APPLE_BUILD_NUMBER})..."
  rm -rf "$ROOT_DIR/dist"
  ./buddy build:desktop
fi

if [[ ! -d "$APP_BUNDLE_SRC" ]]; then
  echo "✗ Built bundle not found at $APP_BUNDLE_SRC" >&2
  exit 1
fi

echo "▸ Validating Info.plist & bundle signature..."
plutil -lint "$APP_BUNDLE_SRC/Contents/Info.plist"
codesign --verify --deep --strict --verbose=2 "$APP_BUNDLE_SRC"

echo "▸ Stopping any running ProjectsHQ instance..."
osascript -e 'tell application "ProjectsHQ" to quit' >/dev/null 2>&1 || true
sleep 1
pkill -x ProjectsHQ >/dev/null 2>&1 || true

echo "▸ Atomically installing into $APP_INSTALL_DST..."
rm -rf "$APP_STAGE_DST"
ditto "$APP_BUNDLE_SRC" "$APP_STAGE_DST"
chmod -R a+rX "$APP_STAGE_DST"

if [[ -d "$APP_INSTALL_DST" ]]; then
  APP_BACKUP="/Applications/.ProjectsHQ.app.prev.$$"
  rm -rf "$APP_BACKUP"
  mv "$APP_INSTALL_DST" "$APP_BACKUP"
  if mv "$APP_STAGE_DST" "$APP_INSTALL_DST"; then
    rm -rf "$APP_BACKUP"
  else
    mv "$APP_BACKUP" "$APP_INSTALL_DST"
    exit 1
  fi
else
  mv "$APP_STAGE_DST" "$APP_INSTALL_DST"
fi

echo "▸ Verifying installed bundle & registering LaunchServices..."
plutil -lint "$APP_INSTALL_DST/Contents/Info.plist"
codesign --verify --deep --strict --verbose=2 "$APP_INSTALL_DST"

LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
if [[ -x "$LSREGISTER" ]]; then
  "$LSREGISTER" -f "$APP_INSTALL_DST" >/dev/null 2>&1 || true
fi

if [[ "$MAKE_DMG" -eq 1 ]]; then
  DMG_OUT="$ROOT_DIR/storage/framework/desktop/macos/ProjectsHQ-${MACOS_APP_VERSION}-${MACOS_APP_PRERELEASE}-b${APPLE_BUILD_NUMBER}.dmg"
  DMG_STAGE="$(mktemp -d)"
  trap 'rm -rf "$DMG_STAGE"' EXIT
  ditto "$APP_INSTALL_DST" "$DMG_STAGE/ProjectsHQ.app"
  ln -s /Applications "$DMG_STAGE/Applications"
  rm -f "$DMG_OUT"
  hdiutil create -volname "ProjectsHQ ${MACOS_APP_VERSION}" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DMG_OUT"
  echo "✓ Created DMG: $DMG_OUT"
fi

SHORT_VER="$(defaults read "$APP_INSTALL_DST/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo unknown)"
BUILD_VER="$(defaults read "$APP_INSTALL_DST/Contents/Info" CFBundleVersion 2>/dev/null || echo unknown)"
echo "✓ Installed $APP_INSTALL_DST (${SHORT_VER} build ${BUILD_VER})"
