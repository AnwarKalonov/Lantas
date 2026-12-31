#!/usr/bin/env bash
# Packs Lantas Demo.app into release-demo/Lantas-Demo-<version>-<arch>.dmg.
#
# Run after:
#   VITE_LANTAS_DEMO=1 npm run tauri build -- --bundles app --config src-tauri/tauri.demo.conf.json
# with the notch helper and the demo Lantas Live helper already in place.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"
OUT="release-demo"
APP="src-tauri/target/release/bundle/macos/Lantas Demo.app"

rm -rf "$OUT"
mkdir -p "$OUT"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Lantas Demo is a Mac app; it packages only on macOS."
  exit 1
fi

if [ ! -d "$APP" ]; then
  echo "::error::Lantas Demo.app was not built at $APP"
  find src-tauri/target -maxdepth 5 -type d -name '*.app' -print 2>/dev/null || true
  exit 1
fi

if [ ! -d "$APP/Contents/Resources/LantasNotch.app" ]; then
  echo "::error::LantasNotch.app is missing from Lantas Demo.app; run scripts/build-boringnotch.sh first"
  exit 1
fi
if [ ! -d "$APP/Contents/Resources/LantasLive.app" ]; then
  echo "::error::LantasLive.app is missing from Lantas Demo.app; run scripts/build-lantas-live-demo.sh first"
  exit 1
fi

if [ "$(uname -m)" = "arm64" ]; then
  ARCH_NAME="arm64"
else
  ARCH_NAME="x64"
fi

# A drag-to-Applications disk image. The demo is ad-hoc signed, so macOS may
# ask for right-click > Open (or xattr -dr com.apple.quarantine) the first time.
STAGE="$(mktemp -d)"
ditto "$APP" "$STAGE/Lantas Demo.app"
ln -s /Applications "$STAGE/Applications"
DMG="$OUT/Lantas-Demo-$VERSION-$ARCH_NAME.dmg"
hdiutil create -volname "Lantas Demo" -srcfolder "$STAGE" -ov -format UDZO "$DMG"
rm -rf "$STAGE"
echo "Demo DMG -> $DMG"
ls -lh "$OUT"
