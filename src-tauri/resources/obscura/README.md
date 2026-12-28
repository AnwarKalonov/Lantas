# Obscura (bundled binary folder)

The desktop build workflow downloads the Obscura headless browser for the
target platform into this folder and Tauri bundles it as `Resources/obscura/`
inside the app (`src-tauri/tauri.conf.json` → `bundle.resources`).

This README keeps the folder in git so the resource mapping always resolves.
When no binary is bundled, Lantas downloads the right release archive into
`~/.lantas/bin/` the first time the browser tool reads a page.

Upstream: https://github.com/h4ckf0r0day/obscura (Apache-2.0).
