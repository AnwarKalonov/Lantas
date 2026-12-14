#!/usr/bin/env bash
# Collect the installers one CI job just built into release-assets/ with names
# the download page can predict:
#
#   Lantas-<version>-arm64.dmg          macOS (Apple Silicon)
#   Lantas-<version>-x64-setup.exe      Windows (NSIS installer)
#   Lantas-<version>-x64.msi            Windows (MSI, when built)
#   Lantas-<version>-amd64.AppImage     Linux (one file, runs anywhere)
#   Lantas-<version>-amd64.deb          Linux (Debian, Ubuntu)
#
# Run it after `npm run tauri build` on the same machine.

set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"
OUT="release-assets"
BUNDLE="src-tauri/target/release/bundle"

rm -rf "$OUT"
mkdir -p "$OUT"

copy_first() {
  local pattern="$1" target="$2"
  local file
  file="$(ls $pattern 2>/dev/null | head -1 || true)"
  if [ -z "$file" ]; then
    echo "::warning::nothing matched $pattern"
    return 1
  fi
  cp "$file" "$OUT/$target"
  echo "$(basename "$file") -> $target"
}

case "$(uname -s)" in
  Darwin)
    copy_first "$BUNDLE/dmg/*.dmg" "Lantas-$VERSION-arm64.dmg" || true
    # Rebuild the image with a real icon layout. Tauri's DMG script needs Finder
    # automation, which is unavailable on the runner, so the drag window came
    # out blank. dmgbuild writes the same background and positions directly.
    if python3 -c "import dmgbuild" >/dev/null 2>&1; then
      STYLED="$OUT/Lantas-$VERSION-arm64-styled.dmg"
      rm -f "$STYLED"
      if python3 -m dmgbuild -s scripts/dmg-settings.py "Lantas" "$STYLED"; then
        mv "$STYLED" "$OUT/Lantas-$VERSION-arm64.dmg"
        echo "styled DMG -> Lantas-$VERSION-arm64.dmg"
      else
        rm -f "$STYLED"
        echo "::warning::dmgbuild failed; keeping the Tauri DMG"
      fi
    else
      echo "::warning::dmgbuild is not installed; the DMG may have a plain window"
    fi
    if [ -d chrome-extension ]; then
      (cd chrome-extension && zip -qr "../$OUT/chrome-extension.zip" . -x '.*' -x '*/.*')
      echo "chrome-extension.zip"
    fi
    ;;
  Linux)
    copy_first "$BUNDLE/appimage/*.AppImage" "Lantas-$VERSION-amd64.AppImage" || true
    copy_first "$BUNDLE/deb/*.deb" "Lantas-$VERSION-amd64.deb" || true
    ;;
  MINGW*|MSYS*|CYGWIN*|Windows_NT)
    copy_first "$BUNDLE/nsis/*-setup.exe" "Lantas-$VERSION-x64-setup.exe" || true
    copy_first "$BUNDLE/msi/*.msi" "Lantas-$VERSION-x64.msi" || true
    ;;
  *)
    echo "::error::unknown platform $(uname -s)"
    exit 1
    ;;
esac

echo
ls -la "$OUT"
