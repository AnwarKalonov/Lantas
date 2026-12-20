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
- `Sources/Jarvis/App/LiveSyncConfig.swift`: reads `~/.lantas/live/config.json`,
  written by the Lantas desktop app, so Lantas Live uses the same provider, key
  and any model the user chose in Lantas (Anthropic natively; every other
  provider through the OpenAI-compatible client). The file is read on each
  turn, so a change in Lantas applies without a relaunch.
- `Sources/Jarvis/App/SettingsView.swift`: rewritten as a compact Lantas panel
  (model synced from Lantas, voice switches, real permission rows) instead of
  the upstream wall of cards. `StatusPillController.swift` uses the Lantas
  graphite and soft blue palette for the top bar.
- Lantas Live has no onboarding, API-key prompt, menu-bar item or settings
  popover. The ready, typing and working top bars show only the Lantas mascot
  (`StatusPillController.swift`, `MascotSpeakingModel`), and the mascot opens
  its mouth and bobs while `DarianTTSPlayer.shared.isSpeaking` is true.
- `LiveSyncConfig.swift`, `LiveSyncRuntime.swift` and `LiveCommandRouter.swift`:
  the helper reads the wake word, voice engine, Kokoro voice and custom local
  commands from `~/.lantas/live/config.json`. The wake word is applied without
  a relaunch (polled with the command-bar request), and a matched command runs
  before any model call: open app, open URL or run a Shortcut.
- `Audio/KokoroSpeechClient.swift` and `Audio/DarianTTSPlayer.swift`: spoken
  replies try the optional local Kokoro bridge at `LANTAS_KOKORO_URL` (default
  `http://127.0.0.1:8765/tts`) with the synced voice and fall back to the
  macOS system voice when the bridge is not reachable.
- All helper settings buttons (including the reply-card Add Key action) write
  `settings-request.json` and open Settings in the Lantas app (`live` or
  `providers`), using `NSWorkspace.openApplication`.
- `UI/OnboardingWindowController.swift`: `show()` is a no-op; the old window
  code is kept only as an unused legacy method.

The upstream README is kept unchanged for reference and describes Benson, not
Lantas Live. Attribution and the MIT licence text are in
`THIRD_PARTY_NOTICES.md`.
