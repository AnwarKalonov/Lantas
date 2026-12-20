# Freefall (vendored source)

Full copy of the Freefall computer-control stack, kept as the reference and
the source of Lantas Live.

- Project: Freefall — https://github.com/walidboulanouar/freefall
- Copyright (c) 2026 Freefall contributors
- License: MIT (see `LICENSE`)
- Copied commit: `67d375713405aab12cea4bc5eadab121d822af71` (2026-12-18)

What is here:

- `app/`: the macOS menu-bar app (Swift): onboarding with the permission
  page, push to talk, companion overlay, screen capture, input, settings.
- `src/freefall/`: the Python brain (planner, command grammar, instant
  commands, safety gate, decision models, live mode, providers, capture,
  audio, MCP server).
- `clients/`: the Rust brain and the Windows and Linux clients.
- `protocol/`: the protocol v1 description and JSON schema.
- `scripts/`, `Makefile`, `pyproject.toml`: build helpers for the app, the
  brain and the DMG.
- `tests/`, `benchmarks/`, `packaging/`: upstream tests, benchmarks and
  packaging files.

Not copied: `.git/`, `.github/`, `.env.example`, the top-level `assets/` and
`docs/` folders (marketing pages, brand art outside the app and CI files; none
are needed for computer control), and the upstream README and policy files.
The source files are unchanged from the upstream commit; the MIT licence and
this notice stay with them. This copy is reference source only: it is not
built, bundled or shown by Lantas.

Lantas does not ship the separate Freefall app or its Python brain. Lantas
carries computer control in its own app, with the Freefall name replaced by
Lantas everywhere the user sees it:

- `src/components/LantasLive.tsx`: Lantas Live, the voice and screen agent
  window (ported from the Freefall app and its planner loop; the UI used to
  be the notch's Live tab). `LiveRoutines.tsx` and `LiveActivity.tsx` hold
  the routines and activity views. Open it from the menu bar item, the
  microphone button in the composer, or the main window.
- `src/lib/live/`: the TypeScript planner, command grammar, instant
  commands, safety gate, draw commands, speech endpointing and voice.
- `src-tauri/src/control.rs`, `src/lib/screenControl.ts`: native screen
  reading, the accessibility tree, pointer and keyboard control.
- `src-tauri/src/permissions.rs`, `src/components/MacPermissions.tsx`: the
  permission window (Accessibility, Screen Recording, Microphone, Speech
  Recognition) with the real status, one Allow action per switch and the
  exact System Settings page, following Freefall's onboarding permission
  page.
- `src-tauri/src/boring_notch.rs`, `vendor/boringnotch/boringNotch/Lantas/`:
  the notch helper asks Lantas to open its own Settings instead of keeping a
  second settings window.

See `THIRD_PARTY_NOTICES.md`.
