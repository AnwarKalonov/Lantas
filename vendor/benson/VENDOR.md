# Benson (vendored source)

- Upstream: https://github.com/kenveroworks/benson
- Commit: 7db3641638b46d0b4b8b736768ed0eaa9414633d
- Licence: MIT (see LICENSE in this folder)

This folder is a copy of Benson's macOS Swift source (Sources, Resources,
Tests, Package.swift, Package.resolved, docs, scripts). Lantas modifies it.
Changes from the upstream commit:

- The product is Lantas Live: the package, target and binary are renamed from
  Benson/Jarvis to `Lantas`/`LantasCore`, the bundle id is
  `app.lantas.live`, the app is packaged as `LantasLive.app` by
  `scripts/build-lantas-live.sh`, and visible names, menus, settings and
  onboarding say Lantas (Lantas Live, Lantas Settings, Meet Lantas Live).
- The wake word is "lantas" ("hey lantas" also accepted); the voice lexicon
  and tests are updated to match.
- `Sources/Jarvis/UI/LantasMascotView.swift` and `LantasMascotData.swift`:
  the Lantas cloud avatar, generated from `src/lib/mascot.ts`, replaces the
  top command-bar cursor (`LockstepLantasCursorView` in
  `HUDOverlayController.swift`) and the onboarding orb.
- `Sources/Jarvis/UI/PermissionTester.swift`: real self-tests for Microphone
  (audio engine start), Accessibility (event posting preflight), Screen
  Recording (one capture) and Speech Recognition (recognizer creation).
- `Sources/Jarvis/UI/OnboardingWindowController.swift`: one page lists all
  four permissions; each has Allow, Test, a Passed badge only when the test
  works, and an automatic test when the switch turns on.
- The update checker points at `AnwarKalonov/Lantas`.
- The dark tint in `BensonGlass.swift` is neutral graphite with a soft blue
  accent instead of the upstream warm palette.

The upstream README is kept unchanged for reference and describes Benson, not
Lantas Live. Attribution and the MIT licence text are in
`THIRD_PARTY_NOTICES.md`.
