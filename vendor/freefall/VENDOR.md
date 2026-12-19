# Freefall (vendored source)

Copy of the Freefall source code, used as the reference for Lantas Live.

- Project: Freefall — https://github.com/walidboulanouar/freefall
- Copyright (c) 2026 Freefall contributors
- License: MIT (see `LICENSE`)
- Copied commit: `67d375713405aab12cea4bc5eadab121d822af71` (2026-12-18)

What is here:

- `src/freefall/`: the Python brain (planner, command grammar, instant
  commands, safety gate, decision models, live mode, providers, capture,
  audio, MCP server).
- `protocol/`: the protocol v1 description and JSON schema shared by the
  brain and the clients.

The Lantas TypeScript ports live in `src/lib/live/` and `cli/`. Native
work lives in `src-tauri/src/`. See `THIRD_PARTY_NOTICES.md`.
