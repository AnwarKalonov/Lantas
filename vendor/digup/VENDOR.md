# DigUp (vendored source)

- Upstream: https://github.com/ARahim3/DigUp
- Licence: MIT (see `LICENSE` in this folder). Copyright (c) 2026 Abdur Rahim.
- Copied: 2026-12-28, full repository tree without `.git` (README describes version 0.7.0-beta.3).
- What it is: on-device semantic file search. DigUp indexes the folders a
  person picks and finds files by what is inside them (pictures, PDFs, office
  documents, audio, video and code) with Google DeepMind's EmbeddingGemma 2 on
  llama.cpp. Everything runs on the computer.

## How Lantas uses it

Lantas does not modify the upstream sources. It drives DigUp's own command-line
tool, `digup` (`Sources/digup/main.swift`):

- `digup search <words>... --json [-n N] [--kind K,K]` searches the local index
  and prints JSON hits (`path`, `kind`, `segment`, `score`, `excerpt`, `loc`…).
  A `code: <words>` query searches the code index.
- `digup index <folder>...` syncs and indexes folders.
- `digup status` shows what the index holds.
- `digup download-model` downloads the model files (about 865 MB) once.

The Lantas side lives in:

- `src/lib/digup.ts`: finds the helper (`~/Library/Application
  Support/Lantas/tools/digup/digup`, an installed `DigUp.app/Contents/Helpers/digup`,
  or `digup` on `PATH`), runs the commands through the app's shell, parses the
  JSON hits, indexes folders in the background, and installs the helper from
  the official macOS DMG when it is missing.
- `src/lib/tools.ts`: the `digup` tool (`search`, `status`, `index`, `setup`)
  and the file-search actions of `computer` / `screen`, which try DigUp first
  and fall back to the existing Spotlight and folder-walk search.
- `src/lib/permissions.ts`: `digup search` and `digup status` are read-only and
  allowed by default; `index` and `setup` follow the approval mode.

## Files kept for reference

- `Sources/DigUpKit`, `Sources/LlamaRuntime`, `Sources/digup`: the engine, the
  llama.cpp runtime and the CLI.
- `Sources/DigUpApp`, `shell/`, `Resources/`, `website/`, `docs/`, `scripts/`,
  `Tests/`, `evals/`, `worker/`: the DigUp app, its Tauri shells for Windows
  and Linux, build scripts and tests. Lantas does not build these; they are
  kept because the integration copies the whole repository.

## Building upstream (optional)

The upstream build needs Xcode, CMake and network access for llama.cpp and the
PDFium library; see `build.sh`, `scripts/fetch-vendor.sh` and
`scripts/build-llama.sh`. Lantas does not build DigUp in its own CI.
