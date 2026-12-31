#!/usr/bin/env bash
# Collect the installers one CI job just built into release-assets/ with names
# the download page can predict:
#
#   Lantas-<version>-arm64.dmg          macOS (Apple Silicon)
#   Lantas-<version>-x64.dmg            macOS (Intel)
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
APP="$BUNDLE/macos/Lantas.app"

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
    # Native build on each runner: arm64 on Apple Silicon, x64 on Intel.
    if [ "$(uname -m)" = "arm64" ]; then
      ARCH_NAME="arm64"
    else
      ARCH_NAME="x64"
    fi
    if [ ! -d "$APP" ]; then
      echo "::error::Lantas.app was not built at $APP"
      find src-tauri/target -maxdepth 5 -type d -name '*.app' -print 2>/dev/null || true
      exit 1
    fi

    if [ ! -d "$APP/Contents/Resources/LantasNotch.app" ]; then
      echo "::error::LantasNotch.app is missing from Lantas.app; run scripts/build-boringnotch.sh before npm run tauri build"
      exit 1
    fi

    if [ ! -d "$APP/Contents/Resources/LantasLive.app" ]; then
      echo "::error::LantasLive.app is missing from Lantas.app; run scripts/build-lantas-live.sh before npm run tauri build"
      exit 1
    fi

    # Obscura: the headless browser the AI reads the web with. When the build
    # job fetched it, make sure the .app carries it before signing so the nested
    # binary is signed and sealed with the rest of the bundle.
    if [ -d "src-tauri/resources/obscura" ] && [ -n "$(ls -A src-tauri/resources/obscura 2>/dev/null)" ]; then
      mkdir -p "$APP/Contents/Resources/obscura"
      cp -R src-tauri/resources/obscura/. "$APP/Contents/Resources/obscura/"
      chmod +x "$APP/Contents/Resources/obscura/obscura" 2>/dev/null || true
      echo "Bundled Obscura: $(ls "$APP/Contents/Resources/obscura" | tr '\n' ' ')"
    fi

    # A stable identity keeps the designated requirement (identifier + leaf
    # certificate) the same on every build, so macOS keeps the Screen
    # Recording grant and its child screencapture sessions across updates.
    # Ad-hoc signing ties TCC to the build's cdhash and drops the grant.
    if [ -n "${MACOS_SIGNING_IDENTITY:-}" ]; then
      sign() {
        if [ -n "${MACOS_SIGNING_KEYCHAIN:-}" ]; then
          codesign --force --keychain "$MACOS_SIGNING_KEYCHAIN" \
            --sign "$MACOS_SIGNING_IDENTITY" "$@"
        else
          codesign --force --sign "$MACOS_SIGNING_IDENTITY" "$@"
        fi
      }

      echo "Signing Lantas.app with \"$MACOS_SIGNING_IDENTITY\""
      xattr -cr "$APP" 2>/dev/null || true

      # The notch helper is a full app nested whole under Resources. Sign it
      # inside out with the same identity, keeping the sandbox and
      # temporary-exception entitlements Xcode gave it.
      BN_APP="$APP/Contents/Resources/LantasNotch.app"
      sign_keep() {
        if [ -n "${MACOS_SIGNING_KEYCHAIN:-}" ]; then
          codesign --force --keychain "$MACOS_SIGNING_KEYCHAIN" \
            --preserve-metadata=entitlements --sign "$MACOS_SIGNING_IDENTITY" "$@"
        else
          codesign --force --preserve-metadata=entitlements \
            --sign "$MACOS_SIGNING_IDENTITY" "$@"
        fi
      }
      echo "Signing nested LantasNotch.app"
      xattr -cr "$BN_APP" 2>/dev/null || true
      # Sparkle's helper apps live inside its framework: sign them first.
      while IFS= read -r -d '' INNER; do
        sign_keep "$INNER"
      done < <(find "$BN_APP/Contents" -type d -name '*.app' ! -path "$BN_APP" -print0)
      while IFS= read -r -d '' INNER; do
        sign_keep "$INNER"
      done < <(find "$BN_APP/Contents" -type d -name '*.xpc' -print0)
      while IFS= read -r -d '' INNER; do
        sign_keep "$INNER"
      done < <(find "$BN_APP/Contents" -type d -name '*.framework' -print0)
      # Loose Mach-O tools outside those bundles (the media adapter, helpers).
      while IFS= read -r -d '' INNER; do
        if file -b "$INNER" 2>/dev/null | grep -q 'Mach-O'; then
          sign_keep "$INNER"
        fi
      done < <(find "$BN_APP/Contents" -type f \
        ! -path '*.framework/*' ! -path '*.xpc/*' ! -path '*.app/*' \
        ! -path "$BN_APP/Contents/MacOS/Lantas Notch" -print0)
      # The app bundle last: signs the main executable with its entitlements.
      sign_keep "$BN_APP"
      if ! BN_VERIFY="$(codesign --verify --deep --strict --verbose=2 "$BN_APP" 2>&1)"; then
        echo "$BN_VERIFY"
        echo "::error::LantasNotch.app signature failed verification: $(printf '%s' "$BN_VERIFY" | tr '\n' ' ')"
        exit 1
      fi

      echo "Signing nested LantasLive.app"
      LV_APP="$APP/Contents/Resources/LantasLive.app"
      xattr -cr "$LV_APP" 2>/dev/null || true
      sign_keep "$LV_APP"
      if ! LV_VERIFY="$(codesign --verify --deep --strict --verbose=2 "$LV_APP" 2>&1)"; then
        echo "$LV_VERIFY"
        echo "::error::LantasLive.app signature failed verification: $(printf '%s' "$LV_VERIFY" | tr '\n' ' ')"
        exit 1
      fi

      # Sign nested code inside out first. The MediaRemote adapter is a
      # framework stored under Contents/Resources, which codesign --deep on
      # the outer app does not always reach; an ad-hoc child would then fail
      # strict verification.
      while IFS= read -r -d '' NESTED; do
        case "$NESTED" in
          "$BN_APP"/*|"$LV_APP"/*) continue ;;
        esac
        echo "Signing nested framework $NESTED"
        xattr -cr "$NESTED" 2>/dev/null || true
        if ! SIGN_LOG="$(sign --deep "$NESTED" 2>&1)"; then
          echo "$SIGN_LOG"
          echo "::error::codesign failed for $NESTED: $(printf '%s' "$SIGN_LOG" | tr '\n' ' ')"
          exit 1
        fi
      done < <(find "$APP/Contents" -type d -name '*.framework' -print0)
      while IFS= read -r -d '' NESTED; do
        case "$NESTED" in
          "$BN_APP"/*|"$LV_APP"/*) continue ;;
        esac
        if file -b "$NESTED" 2>/dev/null | grep -q 'Mach-O'; then
          echo "Signing nested binary $NESTED"
          if ! SIGN_LOG="$(sign "$NESTED" 2>&1)"; then
            echo "$SIGN_LOG"
            echo "::error::codesign failed for $NESTED: $(printf '%s' "$SIGN_LOG" | tr '\n' ' ')"
            exit 1
          fi
        fi
      done < <(find "$APP/Contents/Resources" -type f -print0 2>/dev/null || true)

      if ! SIGN_LOG="$(sign "$APP" 2>&1)"; then
        echo "$SIGN_LOG"
        echo "::error::codesign failed for Lantas.app: $(printf '%s' "$SIGN_LOG" | tr '\n' ' ')"
        exit 1
      fi
      if ! VERIFY="$(codesign --verify --deep --strict --verbose=2 "$APP" 2>&1)"; then
        echo "$VERIFY"
        echo "::error::Lantas.app signature failed verification: $(printf '%s' "$VERIFY" | tr '\n' ' ')"
        exit 1
      fi
      echo "$VERIFY"
      SIGNATURE="$(codesign -dvvv "$APP" 2>&1 || true)"
      echo "$SIGNATURE"
      REQUIREMENT="$(codesign -d -r- "$APP" 2>&1 || true)"
      echo "$REQUIREMENT"
      # Signed with a self-signed cert, codesign pins the requirement to the
      # certificate root (or leaf) hash. Either is stable across builds; an
      # ad-hoc signature would pin it to the cdhash, which changes every build.
      if printf '%s' "$REQUIREMENT" | grep -q 'cdhash'; then
        echo "::error::Lantas.app is pinned to cdhash; Screen Recording will not persist: $(printf '%s' "$REQUIREMENT" | tr '\n' ' ')"
        exit 1
      fi
      if ! printf '%s' "$REQUIREMENT" | grep -qE 'certificate (leaf|root)|anchor H'; then
        echo "::error::Lantas.app requirement is not certificate-based: $(printf '%s' "$REQUIREMENT" | tr '\n' ' ')"
        exit 1
      fi
      if ! printf '%s' "$REQUIREMENT" | grep -q 'app.lantas.desktop'; then
        echo "::error::Lantas.app requirement has no bundle identifier: $(printf '%s' "$REQUIREMENT" | tr '\n' ' ')"
        exit 1
      fi
    else
      echo "::warning::MACOS_SIGNING_IDENTITY is not set; Lantas.app stays ad-hoc signed and Screen Recording will not persist across updates"
    fi

    # Tauri's own DMG writer depends on Finder scripting, which silently gives
    # up on CI runners and leaves a plain window; it also deletes Lantas.app
    # when dmg is the only requested bundle. The workflow builds just the .app
    # (--bundles app) and dmgbuild writes the icon layout and background alias
    # into the image directly. Pin it to the hdiutil-based 1.6 line in the
    # workflow; 2.0 needs newer diskutil verbs that macOS 15 does not have. Do
    # not fall back to a plain image.
    if ! command -v dmgbuild >/dev/null 2>&1; then
      echo "::error::dmgbuild is not installed; cannot build the styled DMG"
      exit 1
    fi
    STYLED="$OUT/Lantas-$VERSION-$ARCH_NAME-styled.dmg"
    rm -f "$STYLED"
    DMG_TRY=1
    while :; do
      if DMG_LOG="$(dmgbuild -s scripts/dmg-settings.py "Lantas" "$STYLED" 2>&1)"; then
        printf '%s\n' "$DMG_LOG"
        break
      fi
      printf '%s\n' "$DMG_LOG"
      # hdiutil occasionally reports Resource busy on hosted runners when a
      # scanner holds the freshly signed app. Give it a few seconds and retry.
      if printf '%s' "$DMG_LOG" | grep -q 'Resource busy' && [ "$DMG_TRY" -lt 4 ]; then
        echo "hdiutil was busy; retrying dmgbuild (attempt $((DMG_TRY + 1)))"
        DMG_TRY=$((DMG_TRY + 1))
        rm -f "$STYLED"
        sleep $((DMG_TRY * 5))
        continue
      fi
      echo "::error::dmgbuild failed to create the styled DMG: $(printf '%s' "$DMG_LOG" | tail -c 1800 | tr '\n' ' ')"
      exit 1
    done
    mv "$STYLED" "$OUT/Lantas-$VERSION-$ARCH_NAME.dmg"
    echo "styled DMG -> Lantas-$VERSION-$ARCH_NAME.dmg"

    # Prove the image carries the Finder layout and the background, so a
    # plain Tauri window can never ship again.
    CHECK="$(mktemp -d)"
    if hdiutil attach -nobrowse -readonly -mountpoint "$CHECK" \
      "$OUT/Lantas-$VERSION-$ARCH_NAME.dmg" >/dev/null; then
      if [ ! -s "$CHECK/.DS_Store" ] || [ ! -f "$CHECK/.background.png" ]; then
        hdiutil detach "$CHECK" -quiet || true
        rmdir "$CHECK" 2>/dev/null || true
        echo "::error::the styled DMG is missing its Finder layout or background"
        exit 1
      fi
      echo "DMG layout: $(stat -f%z "$CHECK/.DS_Store")-byte .DS_Store with .background.png"
      find "$CHECK" -maxdepth 1 -mindepth 1 -print | sort
      hdiutil detach "$CHECK" -quiet
      rmdir "$CHECK" 2>/dev/null || true
    else
      rmdir "$CHECK" 2>/dev/null || true
      echo "::error::could not mount the DMG to check its layout"
      exit 1
    fi

    # One copy only: both macOS jobs would upload the same file name.
    if [ -d chrome-extension ] && [ "$ARCH_NAME" = "arm64" ]; then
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
