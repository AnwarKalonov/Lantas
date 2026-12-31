#!/usr/bin/env bash
# Builds the notch helper app from the vendored source in vendor/boringnotch/
# using its own Xcode project. The result, "Lantas Notch.app", is placed in
# src-tauri/boring-notch/LantasNotch.app where Tauri picks it up for the macOS
# bundle (src-tauri/tauri.macos.conf.json maps it to Contents/Resources/LantasNotch.app).
#
# Run it on macOS before `npm run tauri build`.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$(uname -s)" != "Darwin" ]; then
  echo "The notch helper is a Mac app; it builds only on macOS."
  exit 1
fi

PROJECT="vendor/boringnotch/boringNotch.xcodeproj"
SCHEME="boringNotch"
DERIVED="${BORING_NOTCH_DERIVED:-$PWD/src-tauri/target/boringnotch-derived}"
OUT_DIR="src-tauri/boring-notch"
OUT_APP="$OUT_DIR/LantasNotch.app"

echo "Resolving notch helper Swift packages..."
xcodebuild -resolvePackageDependencies \
  -project "$PROJECT" \
  -scheme "$SCHEME" \
  -derivedDataPath "$DERIVED" >/dev/null

echo "Building the notch helper (Release)..."
xcodebuild build \
  -quiet \
  -project "$PROJECT" \
  -scheme "$SCHEME" \
  -configuration Release \
  -derivedDataPath "$DERIVED" \
  -destination "generic/platform=macOS" \
  ONLY_ACTIVE_ARCH=NO

BUILT="$DERIVED/Build/Products/Release/Lantas Notch.app"
if [ ! -d "$BUILT" ]; then
  echo "Lantas Notch.app was not produced at $BUILT" >&2
  find "$DERIVED/Build/Products" -maxdepth 3 -name '*.app' -print 2>/dev/null || true
  exit 1
fi

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"
# ditto keeps symlinks, frameworks and signatures whole.
ditto "$BUILT" "$OUT_APP"

if [ ! -x "$OUT_APP/Contents/MacOS/Lantas Notch" ]; then
  echo "LantasNotch.app has no executable at Contents/MacOS/Lantas Notch" >&2
  exit 1
fi

echo "LantasNotch.app is ready at $OUT_APP"
