#!/usr/bin/env bash
# Build the macOS now-playing helper that works on macOS 15.4 and newer.
#
# Apple stopped giving normal apps the MediaRemote read API in 15.4. The
# adapter works around it by loading a small framework inside Apple's own
# /usr/bin/perl. It is built from source, pinned, and signed with the app.
set -euo pipefail

cd "$(dirname "$0")/.."

DEST="src-tauri/resources/mediaremote"
SCRIPT="$DEST/mediaremote-adapter.pl"
FRAMEWORK="$DEST/MediaRemoteAdapter.framework"

if [ -f "$SCRIPT" ] && [ -d "$FRAMEWORK" ]; then
  echo "mediaremote: already prepared"
  exit 0
fi

if [ "$(uname -s)" != "Darwin" ]; then
  echo "mediaremote: skipped outside macOS"
  exit 0
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "mediaremote: fetching adapter v0.9.1"
git clone --depth 1 --branch v0.9.1 \
  https://github.com/ungive/mediaremote-adapter.git "$TMP/adapter"

cmake -S "$TMP/adapter" -B "$TMP/adapter/build" -DCMAKE_BUILD_TYPE=Release
cmake --build "$TMP/adapter/build" --config Release

BUILT="$(find "$TMP/adapter/build" -name MediaRemoteAdapter.framework -type d | head -1)"
if [ -z "$BUILT" ]; then
  echo "mediaremote: framework was not built" >&2
  exit 1
fi

mkdir -p "$DEST"
cp "$TMP/adapter/bin/mediaremote-adapter.pl" "$SCRIPT"
rm -rf "$FRAMEWORK"
cp -R "$BUILT" "$FRAMEWORK"

# The framework is loaded by perl, not linked into Lantas, but it still needs
# a valid signature on Apple silicon.
codesign --force --deep --sign - "$FRAMEWORK"
echo "mediaremote: ready"
