#!/usr/bin/env bash
# Install the newest Lantas build on macOS or Linux.
#
#   curl -fsSL https://lantasapp.vercel.app/install.sh | bash
#
# macOS: copies Lantas.app into Applications and clears the quarantine flag.
# Linux: puts one AppImage at ~/.local/bin/lantas and adds a menu entry.
#
# It reads only the public release feed. On macOS this works around the
# Gatekeeper prompt for ad-hoc-signed builds; it is not a substitute for a
# Developer ID signature. Only run it from a source you trust.

set -euo pipefail

REPO="${LANTAS_REPO:-AnwarKalonov/Lantas}"
RELEASES="https://api.github.com/repos/$REPO/releases?per_page=10"
SITE="${LANTAS_SITE:-https://lantasapp.vercel.app}"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
fail() { printf '\n  %s\n\n' "$*" >&2; exit 1; }

OS="$(uname -s)"
ARCH="$(uname -m)"

command -v curl >/dev/null || fail "curl is required."

# Newest release that actually carries the file this machine needs. Releases
# come newest first, so the first match is the right one.
asset_url() {
  local pattern="$1"
  local json
  json="$(curl -fsSL -H 'Accept: application/vnd.github+json' "$RELEASES")" || return 1
  printf '%s' "$json" | grep -o "https://[^\"]*${pattern}" | head -1
}

case "$OS" in
  Darwin)
    case "$ARCH" in
      arm64|x86_64) ;;
      *) fail "Unsupported Mac architecture: $ARCH" ;;
    esac
    command -v hdiutil >/dev/null || fail "hdiutil is required."

    say "Finding the newest Lantas build for macOS"
    URL="$(asset_url 'Lantas-[0-9.]*-arm64\.dmg')" || true
    [ -n "${URL:-}" ] || fail "No macOS build found at https://github.com/$REPO/releases"

    TMP="$(mktemp -d)"
    MOUNT="$TMP/mount"
    DMG="$TMP/Lantas.dmg"
    mkdir -p "$MOUNT"
    cleanup() {
      hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || true
      rm -rf "$TMP"
    }
    trap cleanup EXIT

    say "Downloading $(basename "$URL")"
    curl -fL --progress-bar "$URL" -o "$DMG" || fail "Download failed."

    say "Opening the disk image"
    hdiutil attach "$DMG" -nobrowse -quiet -mountpoint "$MOUNT" || fail "Could not open the dmg."
    [ -d "$MOUNT/Lantas.app" ] || fail "The dmg does not contain Lantas.app."

    cp -R "$MOUNT/Lantas.app" "$TMP/Lantas.app"
    xattr -dr com.apple.quarantine "$TMP/Lantas.app" 2>/dev/null || true

    say "Installing to /Applications"
    if [ -w /Applications ]; then
      rm -rf "/Applications/Lantas.app"
      cp -R "$TMP/Lantas.app" "/Applications/Lantas.app"
      TARGET="/Applications/Lantas.app"
    else
      TARGET="$HOME/Applications/Lantas.app"
      mkdir -p "$HOME/Applications"
      rm -rf "$TARGET"
      cp -R "$TMP/Lantas.app" "$TARGET"
      note "No permission for /Applications, so it went to ~/Applications."
    fi
    xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true

    say "Done"
    note "Open it from Applications, or run: open \"$TARGET\""
    ;;

  Linux)
    case "$ARCH" in
      x86_64|amd64) ;;
      *) fail "The current Linux build is x64. This machine is $ARCH." ;;
    esac

    say "Finding the newest Lantas build for Linux"
    URL="$(asset_url 'Lantas-[0-9.]*-amd64\.AppImage')" || true
    if [ -z "${URL:-}" ]; then
      URL="$(asset_url 'Lantas-[0-9.]*-amd64\.deb')" || true
    fi
    [ -n "${URL:-}" ] || fail "No Linux build found at https://github.com/$REPO/releases"

    BIN="$HOME/.local/bin"
    mkdir -p "$BIN"
    TMP="$(mktemp -d)"
    trap 'rm -rf "$TMP"' EXIT

    say "Downloading $(basename "$URL")"
    curl -fL --progress-bar "$URL" -o "$TMP/lantas.pkg" || fail "Download failed."

    case "$URL" in
      *.deb)
        if command -v apt-get >/dev/null; then
          say "Installing the .deb"
          sudo apt-get install -y "$TMP/lantas.pkg" || fail "apt could not install the package."
        else
          cp "$TMP/lantas.pkg" "$BIN/lantas.deb"
          fail "Saved the .deb at $BIN/lantas.deb. Install it with your package manager."
        fi
        ;;
      *)
        say "Installing to $BIN/lantas"
        install -m 0755 "$TMP/lantas.pkg" "$BIN/lantas"
        ;;
    esac

    # A menu entry, so it opens like any other app.
    DESKTOP_DIR="$HOME/.local/share/applications"
    mkdir -p "$DESKTOP_DIR"
    cat > "$DESKTOP_DIR/lantas.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Lantas
Comment=Chat, code, browser and computer control
Exec=$BIN/lantas
Icon=utilities-terminal
Terminal=false
Categories=Development;
DESKTOP

    say "Done"
    if command -v lantas >/dev/null 2>&1; then
      note "Run: lantas"
    else
      note "Run: $BIN/lantas"
      note "Add $BIN to your PATH to type just 'lantas'."
    fi
    ;;

  *)
    fail "Lantas installs on macOS and Linux with this script. On Windows run: irm $SITE/install.ps1 | iex"
    ;;
esac

say "Then add a model in Settings. No account is needed."
