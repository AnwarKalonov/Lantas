# thinking-orbs (vendored source)

- Upstream: https://github.com/Jakubantalik/thinking-orbs
- Licence: MIT (see `LICENSE`)
- Copied: 2026-12-28 (upstream `main`, library version 0.3.1 per `spec/orbs-spec.json`)

This folder is a clean copy of the upstream repository without its `.git`
directory. Lantas uses the small 2D-canvas geometry engine from `src/` for the
dotted thinking orbs in the Mac notch.

- `src/ThinkingOrb.tsx`, `src/engine/*.ts`, `src/presets.ts` — upstream web
  component and pure geometry (nine states, sizes 64 and 20).
- `spec/orbs-spec.json`, `spec/orbs-golden.json` — upstream preset/geometry
  spec and the frozen golden frames.

Lantas's native port lives in
`vendor/boringnotch/boringNotch/Lantas/LantasThinkingOrbView.swift`. It is a
SwiftUI `Canvas` + `TimelineView` transcription of the same functions
(`orbits`, `globe`, `rubik`, `wave`, `web`, `braid`, `ribbon`/`ring`, `morph`),
the preset table and the count/radius scaling rules. It renders on the dark
notch substrate (`dark = true`, ink mirrored as `1 - white`) and scales the
64 or 20 preset to any requested point size. No upstream file was edited.
