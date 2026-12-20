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

Later Lantas changes (1.31.0):

- `LiveSyncConfig.swift` gains synced model routes (`routes`) and the computer
  control flag, with provider names for NVIDIA NIM, xAI, DeepSeek, Mistral,
  Together, Fireworks, Cerebras, SambaNova, Perplexity, Moonshot, GitHub
  Models, LM Studio and Lantas Local. Switching a model in the Lantas notch tab
  updates the same config the helper reads.
- `LiveNotchBridge.swift` writes `~/.lantas/notch/live.json` (phase, status
  line, model and computer-control state) for the notch helper.
- `NotchCompanion.swift` detects the running notch helper. While it runs,
  Lantas Live hides its own top bars (`StatusPillController`,
  `RestingTypeBarController`, `NotchCommandBarController`) so computer control
  lives in the collapsed notch. On a notched Mac without the helper the status
  pill docks into the notch instead of floating below the menu bar.
- `KokoroSpeechClient.swift` no longer calls an HTTP bridge. It writes a
  sentence to `~/.lantas/live/speak.request`; the Lantas app speaks it with its
  bundled on-device Kokoro model and writes `speak.done.json`. When Lantas is
  not running, the helper falls back to the macOS system voice.
- `JarvisApp.swift` polls `~/.lantas/live/command.request` for commands typed in
  the notch and runs them through the same live command path. `LiveSyncRuntime.swift`
  applies the synced `control` flag to wake listening (turning it off stops the
  current task) and `LiveNotchBridge.swift` republishes on listening changes.
- `KokoroSpeechClient.cancel()` writes `~/.lantas/live/speak.cancel`; the
  Lantas app stops its on-device playback at once on stop or barge-in.
