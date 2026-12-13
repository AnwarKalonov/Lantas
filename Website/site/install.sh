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
# The development tag holds the builds the site links to; the stable release is
# the fallback. Both are single-release endpoints, so the answer is exact.
RELEASES=(
  "https://api.github.com/repos/$REPO/releases/tags/dev-latest"
  "https://api.github.com/repos/$REPO/releases/latest"
)
SITE="${LANTAS_SITE:-https://lantasapp.vercel.app}"
CONF="https://raw.githubusercontent.com/$REPO/main/package.json"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
fail() { printf '\n  %s\n\n' "$*" >&2; exit 1; }

OS="$(uname -s)"
ARCH="$(uname -m)"

command -v curl >/dev/null || fail "curl is required."

# Newest release that actually carries the file this machine needs. Releases
# come newest first, so the first match is the right one.
# The version the source says it is. An old test build can sit on the same tag
# with a higher number, so age and number are both poor guides.
pinned_version() {
  curl -fsSL "$CONF" 2>/dev/null \
    | grep -oE '"version"[[:space:]]*:[[:space:]]*"[0-9]+\.[0-9]+\.[0-9]+"' \
    | head -1 \
    | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' || true
}

# A file name that exists on the development tag, or nothing.
asset_named() {
  local url="https://github.com/$REPO/releases/download/dev-latest/$1"
  local code
  code="$(curl -sIL -o /dev/null -w '%{http_code}' "$url" 2>/dev/null || true)"
  [ "$code" = "200" ] && printf '%s\n' "$url"
  return 0
}

asset_url() {
  local pattern="$1" api json urls best
  for api in "${RELEASES[@]}"; do
    json="$(curl -fsSL -H 'Accept: application/vnd.github+json' "$api" 2>/dev/null)" || continue
    urls="$(printf '%s' "$json" | grep -o "https://[^\"]*${pattern}" || true)"
    [ -n "$urls" ] || continue
    # More than one version can sit on a tag; take the highest, not the first.
    best="$(printf '%s\n' "$urls" \
      | sed -E 's#.*/Lantas-([0-9]+\.[0-9]+\.[0-9]+)-.*#\1#' \
      | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)"
    printf '%s\n' "$urls" | grep "Lantas-${best}-" | head -1
    return 0
  done
  return 1
}

case "$OS" in
  Darwin)
    case "$ARCH" in
      arm64|x86_64) ;;
      *) fail "Unsupported Mac architecture: $ARCH" ;;
    esac
    command -v hdiutil >/dev/null || fail "hdiutil is required."

    say "Finding the newest Lantas build for macOS"
    URL=""
    V="$(pinned_version)"
    if [ -n "$V" ]; then URL="$(asset_named "Lantas-$V-arm64.dmg")"; fi
    [ -n "$URL" ] || URL="$(asset_url 'Lantas-[0-9.]*-arm64\.dmg')" || true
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
    URL=""
    V="$(pinned_version)"
    if [ -n "$V" ]; then URL="$(asset_named "Lantas-$V-amd64.AppImage")"; fi
    [ -n "$URL" ] || URL="$(asset_url 'Lantas-[0-9.]*-amd64\.AppImage')" || true
    if [ -z "${URL:-}" ]; then
      if [ -n "$V" ]; then URL="$(asset_named "Lantas-$V-amd64.deb")"; fi
      [ -n "$URL" ] || URL="$(asset_url 'Lantas-[0-9.]*-amd64\.deb')" || true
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
