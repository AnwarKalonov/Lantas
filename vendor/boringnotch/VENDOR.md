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
- `LantasConceal` (in `LantasBridge.swift`): hides the notch windows with
  `alphaValue` and `ignoresMouseEvents` only; it never moves or resizes them.
  It starts a 0.2 s timer and reacts to app switches. It hides only when the
  user's "hide for these apps" rule matches the app in front, never while a
  notice, a reveal request or a confirmation is on screen. A pointer at the top
  edge reveals the notch and opens it. `reveal.request` and
  `revealForAWhile(_:)` show the notch for 12 s. On startup nothing is hidden
  unless the saved rule says so.

## Lantas features

- `boringNotch/Lantas/`:
  - `CoucouTabView.swift`: the Lantas tab (live panel, agent card with live
    steps, changed-file diff card) and `LantasClipboardView`, the clipboard
    tab. Wired into `NotchViews` (`enums/generic.swift`),
    `components/Tabs/TabSelectionView.swift` and `ContentView.swift`. The tab
    is labelled Lantas.
  - `LantasLiveNotchView.swift`: the Lantas Live panel inside the notch tab
    (computer control toggle, synced model picker, command field, voice and
    phase status), the compact live indicator in the collapsed notch, the
    `LantasClosedLayer` (collapsed Lantas bar: orb, mascot, notice) and the
    Composio approval bubble. `ContentView` shows `LantasClosedLayer` only
    while the user has collapsed the Lantas tab into the orb bar
    (`coordinator.lantasAIBar`) or while an approval bubble waits; an idle
    closed notch is just the notch. Opening the notch clears the collapsed
    bar (`BoringViewModel.open()`).
  - `LantasBridge.swift`: shared state and file bridge with Lantas. It reads
    `~/.lantas/notch/bridge.json` and `bubble.json` and writes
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
  `openNotchSize.height + shadowPadding`; `ContentView` grows it to
  `lantasNotchSize` while the Lantas tab or an approval bubble needs the tall
  frame, and reports the opened notch state when hidden. The helper listens for
  `.lantasNotchOpenRequested` (reveal, switch to the Lantas tab, open) and
  `.lantasNotchCloseRequested` (close).
- `boringNotch/ContentView.swift`: hosts the Lantas hooks (window resize on tab
  or notch-state change, approval handling, collapse request, closed Lantas
  layer, top-edge reveal, hide on concealed) and the Lantas and clipboard tab
  cases. Hover is blocked only while the Hello animation runs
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
