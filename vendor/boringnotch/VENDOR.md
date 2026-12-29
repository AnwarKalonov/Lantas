# Lantas Notch (vendored source)

- Upstream: https://github.com/TheBoredTeam/boring.notch
- Base commit: `b7611bbf32c627a3427408fc142486900d71a23f`
- Licence: GNU General Public License v3.0 (see `LICENSE` and
  `THIRD_PARTY_LICENSES` in this folder)

This folder started as a clean copy of the upstream commit above. Lantas adds
its features and removes the upstream branding. It does not keep local patches
on top of an old copy: to update, copy the upstream tree again and re-apply the
changes below.

## Identity

- Bundle identifier: `app.lantas.notch` (was `theboringteam.boringnotch`). The
  XPC service is `app.lantas.notch.xpchelper`. Lantas writes settings to this
  domain, and `src-tauri/src/wipe.rs` clears it. The old domain is kept in the
  wipe list only so earlier installs are cleaned up. A new identity also stops
  Lantas Notch from sharing preferences or containers with the official Boring
  Notch app.
- Product name: `Lantas Notch` (`LantasNotch.app`). The Xcode project, target
  and scheme are still named `boringNotch` because the upstream project and
  Lantas's build scripts use those names. They are build names only.
- Icons: `AppIcon.appiconset` and `LantasLogo.imageset` use the Lantas icon.
  The upstream logo images (`logo`, `logo2`, `theboringteam`, `sparkle`) are
  removed.
- Visible strings that named Boring Notch are changed to Lantas Notch. The
  upstream welcome screen (`components/Onboarding`) and `boring.m4a` are
  removed; there is no onboarding window and no welcome sound. The pixel
  "Hello" animation (`HelloAnimation.swift`) is kept and runs once on first
  run. Its column reveal list includes an entry for every gap column between
  letters, so the draw loop's index stays in range (the old 25-entry list was
  read at index 25 and trapped with SIGTRAP on the first draw).
- The menu-bar item is titled Lantas Notch (icon `sparkles`). Its Settings
  entry opens Lantas on the Notch page, Show Notch reveals the notch, and Quit
  Lantas Notch stops the helper.
- `boringNotchApp.swift`: Sparkle is present in the project but the updater is
  not started. `NSScreen.main` can be nil when Lantas starts the helper, so the
  helper falls back to `LantasScreen.primary()` everywhere (including screen
  selection and window placement) and logs the chosen screen and frame to
  `~/.lantas/notch/helper.log`.
- `LantasConceal` (in `LantasBridge.swift`): hides the notch windows by
  sliding them up behind the top edge (`swallow`) and calling `orderOut` when
  the slide ends, so a hidden notch is fully off screen and takes no clicks
  or hover. `dropDown` orders the window back in with `orderFrontRegardless`,
  `alphaValue = 1` and slides it down. It starts a 0.25 s timer and reacts to
  app switches, workspace changes and the helper becoming or resigning
  active. It hides only when the hide-in-apps rule matches the app in front
  (`conceal.json` in `~/.lantas/notch/`, which `src-tauri/src/boring_notch.rs`
  writes on every apply, with the `lantasHideFor*` defaults as fallback). Only a
  waiting approval or a fresh "Done" brings the notch down in a hidden app;
  work in progress never pins it open. While the helper itself is the active
  app (the user types in the notch) it never counts as hidden. A pointer at
  the top edge reveals the notch and opens it; when the pointer leaves the
  notch area the notch hides again at once. `reveal.request` and
  `revealForAWhile(_:)` start a 12 s reveal that ends when the pointer leaves
  the notch after touching it, or after 4 s if the pointer never comes.
  Switching apps ends a reveal at once. On startup nothing is hidden unless
  the saved rule says so. `LantasBubble` and the `bubble.json` watch were
  removed (notices were never drawn in the notch).

## Lantas features

- `boringNotch/Lantas/`:
  - `CoucouTabView.swift`: the Lantas tab (live panel, agent card with live
    steps, changed-file diff card) and `LantasClipboardView`, the clipboard
    tab. Wired into `NotchViews` (`enums/generic.swift`),
    `components/Tabs/TabSelectionView.swift` and `ContentView.swift`. The tab
    is labelled Lantas.
  - `LantasLiveNotchView.swift`: the Lantas tab as one plain small line —
    thinking orb (tap = microphone on/off), typing box, model arrow — with no
    chat history. The box shows what the user says and what Lantas answers in
    a voice turn, the current step while it works, or the last reply. A
    waiting Gmail/Composio (or other) approval shows its card in the same tab
    (`lantasApprovalNotchSize`, 380 px); every other state uses
    `lantasNotchSize` (92 px). `LantasCollapsedNotchView` is the collapsed
    pill inside the closed notch: the thinking orb and one line — what the
    user says, the current step ("Opening Chrome"), "Thinking…", or a fresh
    "Done". It shows while a voice turn, a chat or computer-use turn runs
    (from the notch or from the Lantas chat window), collapses with the AI
    tab, and slides down from the top edge and back up when it leaves.
  - `LantasThinkingOrbView.swift`: SwiftUI `Canvas` port of thinking-orbs
    (Jakubantalik/thinking-orbs, MIT; source in `vendor/thinking-orbs`), all
    nine states (working, searching, solving, listening, connecting, weaving,
    composing, breathing, shaping). `LantasOrbView` wraps it and picks the
    state from what Lantas is doing. Added to the Xcode project Sources.
  - The 1.52.0 liquid orb (`LantasLiquidOrbView.swift`) and mascot
    (`LantasMascot.swift`, `LantasMascotData.swift`) files and their Xcode
    project entries were removed. The notch no longer uses them.
  - `LantasBridge.swift` also animates the conceal/reveal fade, decodes
    `site`, `map` and `total` in showcases and `secondary` in approvals, and
    writes `open-browser.json` for "Open in Lantas Browser" (watched by
    `src-tauri/src/boring_notch.rs`).
  - `LantasBridge.swift`: shared state and file bridge with Lantas. It reads
    `~/.lantas/notch/bridge.json` and writes
    `settings-request.json`. It relays model switches, commands and
    computer-control requests (`~/.lantas/live/config.json`,
    `~/.lantas/live/command.request`, `~/.lantas/notch/control-request.json`).
    Because the helper is sandboxed, it resolves the real home with `getpwuid`;
    `boringNotch.entitlements` has home-relative read-write exceptions for
    `/.lantas/notch/` and `/.lantas/live/`. `openLantasApp()` uses
    `NSWorkspace.openApplication(at:configuration:)` because a sandboxed helper
    may not call `NSWorkspace.open`. Every Settings entry point opens Lantas's
    Settings window instead of a helper settings window.
  - `LantasMascot.swift` and `LantasMascotData.swift`: draws the Lantas
    character, generated from `src/lib/mascot.ts` by
    `scripts/generate-lantas-mascot.mjs`. Used in the Lantas tab and the
    collapsed bar.
- `boringNotch/boringNotchApp.swift`: the notch window starts at
  `openNotchSize.height + shadowPadding`; `ContentView` grows it only for a
  waiting approval card (`lantasApprovalNotchSize`, 380 px; the closed
  approval bubble uses the same height). The Lantas tab itself is one line,
  `lantasNotchSize` 92 px. The helper listens for
  `.lantasNotchOpenRequested` (reveal, switch to the Lantas tab, open) and
  `.lantasNotchCloseRequested` (close).
- `boringNotch/ContentView.swift`: hosts the Lantas hooks (single window resize
  per tab or notch-state change, approval handling, collapse request, closed
  Lantas pill inside the notch, top-edge reveal, hide on concealed) and the
  Lantas and clipboard tab cases. Open/close springs are 0.24 s / 0.22 s and
  hover opens with a 30 ms debounce. Hover is blocked only while the Hello animation runs
  (`coordinator.helloAnimationRunning`), not by `firstLaunch`.
- `boringNotch/components/Settings/SettingsView.swift`: shows the Lantas logo.
- `boringNotch/models/BoringViewModel.swift`, `Constants.swift`,
  `enums/generic.swift`, `BoringViewCoordinator.swift`, `matters.swift`,
  `Tabs/TabSelectionView.swift`, `Tabs/TabButton.swift`,
  `components/Header/BoringHeader.swift`, `components/Menu/BoringExtrasMenu.swift`,
  `BoringNotchWindow.swift`, `BoringNotchSkyLightWindow.swift`,
  `SettingsWindowController.swift`, `Localizable.xcstrings`: Lantas tab,
  settings entries, window classes and resize hooks.

## Build and tests

`scripts/build-boringnotch.sh` builds the `boringNotch` scheme. The product is
`Lantas Notch.app`; `scripts/package-release-platform.sh` signs the nested
helper, builds the DMG and checks for `Contents/Resources/LantasNotch.app`.

The Boring Notch-derived parts remain GPL-3.0; see `THIRD_PARTY_NOTICES.md`.
