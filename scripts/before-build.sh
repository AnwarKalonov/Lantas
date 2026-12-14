#!/usr/bin/env bash
# Everything that must exist before Tauri bundles the app.
set -euo pipefail

cd "$(dirname "$0")/.."

npm run build

if [ "$(uname -s)" = "Darwin" ]; then
  bash scripts/prepare-mediaremote.sh
fi
