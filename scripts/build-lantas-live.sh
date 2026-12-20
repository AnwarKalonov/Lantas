#!/usr/bin/env bash
# Builds the Lantas Live helper app from the vendored source in vendor/benson
# (Benson, MIT; see THIRD_PARTY_NOTICES.md and vendor/benson/VENDOR.md).
# The result, "LantasLive.app", is placed in src-tauri/lantas-live/LantasLive.app
# where Tauri bundles it at Contents/Resources/LantasLive.app on macOS.
#
# Run it on macOS before `npm run tauri build`. Requires Xcode with Swift 6.2.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Lantas Live is a Mac app; it builds only on macOS."
  exit 1
fi

VENDOR="$PWD/vendor/benson"
SCRATCH="${LANTAS_LIVE_BUILD_DIR:-$PWD/src-tauri/target/lantas-live-build}"
OUT_DIR="$PWD/src-tauri/lantas-live"
OUT_APP="$OUT_DIR/LantasLive.app"
VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"

echo "Building Lantas Live ${VERSION} (release, Apple Silicon)..."
mkdir -p "$SCRATCH"
BUILD_LOG="$SCRATCH/lantas-live-build.log"
if ! swift build -c release --package-path "$VENDOR" --scratch-path "$SCRATCH" >"$BUILD_LOG" 2>&1; then
  # Keep the CI log short enough to read: errors first, then the last lines.
  grep -E "error:" "$BUILD_LOG" | head -80 || true
  echo "--- last lines of the build log ---"
  tail -40 "$BUILD_LOG"
  exit 1
fi

BIN="$SCRATCH/release/Lantas"
if [ ! -f "$BIN" ]; then
  echo "Release binary not found at $BIN" >&2
  exit 1
fi

CONTENTS="$OUT_APP/Contents"
rm -rf "$OUT_DIR"
mkdir -p "$CONTENTS/MacOS" "$CONTENTS/Resources/LICENSES" "$CONTENTS/Resources/Earlybird" "$CONTENTS/Resources/Shared"

cp "$BIN" "$CONTENTS/MacOS/LantasLive"
chmod +x "$CONTENTS/MacOS/LantasLive"

ICON="$PWD/src-tauri/icons/icon.icns"
if [ -f "$ICON" ]; then
  cp "$ICON" "$CONTENTS/Resources/AppIcon.icns"
fi

cp -R "$VENDOR/Resources/LICENSES/." "$CONTENTS/Resources/LICENSES/"
cp "$VENDOR/LICENSE" "$CONTENTS/Resources/LICENSES/BENSON-LICENSE.txt"
if [ -d "$VENDOR/Resources/Earlybird" ]; then
  cp -R "$VENDOR/Resources/Earlybird/." "$CONTENTS/Resources/Earlybird/"
fi
if [ -d "$VENDOR/Resources/Shared" ]; then
  cp "$VENDOR/Resources/Shared/"*.json "$CONTENTS/Resources/Shared/"
fi

cat > "$CONTENTS/Info.plist" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>Lantas Live</string>
  <key>CFBundleExecutable</key>
  <string>LantasLive</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>app.lantas.live</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Lantas Live</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${VERSION}</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>Lantas Live listens for your wake word and voice commands.</string>
  <key>NSSpeechRecognitionUsageDescription</key>
  <string>Lantas Live uses on-device speech recognition for wake word and command transcription.</string>
  <key>NSAppleEventsUsageDescription</key>
  <string>Lantas Live uses AppleScript to control macOS apps and reuse browser tabs quickly without clicking.</string>
  <key>NSScreenCaptureUsageDescription</key>
  <string>Lantas Live captures screen frames only when needed to see visual UIs and perform on-device OCR.</string>
  <key>NSAudioCaptureUsageDescription</key>
  <string>Lantas Live optionally listens to laptop speaker output only to cancel media echo from your microphone.</string>
</dict>
</plist>
EOF

SIGN_IDENTITY="${LANTAS_LIVE_SIGN_IDENTITY:-${MACOS_SIGNING_IDENTITY:-}}"
SIGN_ARGS=(--force --options runtime)
if [ -n "$SIGN_IDENTITY" ]; then
  if [ -n "${MACOS_SIGNING_KEYCHAIN:-}" ] && [ -z "${LANTAS_LIVE_SIGN_IDENTITY:-}" ]; then
    SIGN_ARGS=(--force --keychain "$MACOS_SIGNING_KEYCHAIN" --options runtime)
  fi
else
  SIGN_IDENTITY="-"
fi
SIGN_ARGS+=(--sign "$SIGN_IDENTITY" --entitlements "$VENDOR/Resources/Jarvis.entitlements")

echo "Signing LantasLive.app with identity: $SIGN_IDENTITY"
codesign "${SIGN_ARGS[@]}" "$OUT_APP"
codesign --verify --strict --deep "$OUT_APP"

echo "LantasLive.app is ready at $OUT_APP"
