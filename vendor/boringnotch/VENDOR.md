# Boring Notch (vendored source)

- Upstream: https://github.com/TheBoredTeam/boring.notch
- Commit: b7611bbf32c627a3427408fc142486900d71a23f
- Licence: GNU General Public License v3.0 (see LICENSE and THIRD_PARTY_LICENSES in this folder)

This folder is a copy of Boring Notch's macOS source, its Xcode project and
`Package.resolved`. Lantas modifies it. Changes from the upstream commit:

- Visible product name and bundle product set to Lantas Notch (the Xcode
  project's `PRODUCT_NAME`, `CFBundleName` and `CFBundleDisplayName`); the
  helper bundles as `LantasNotch.app`. The bundle identifier and defaults
  domain stay `theboringteam.boringnotch` so saved settings keep working.
- `boringNotch/Lantas/CoucouTabView.swift`: the Lantas tab (live panel plus
  the agent card with live steps and the changed-file diff card), wired into
  `NotchViews` (`enums/generic.swift`), `components/Tabs/TabSelectionView.swift`
  and `ContentView.swift`. The tab is labelled Lantas.
- `boringNotch/Lantas/LantasLiveNotchView.swift`: the Lantas Live panel inside
  the notch tab (computer control toggle, synced model picker, command field,
  voice and phase status) and the compact live indicator shown in the
  collapsed notch while computer control is on.
- `LantasBridge.swift` also reads `~/.lantas/notch/live.json`, writes model
  switches to `~/.lantas/live/config.json`, sends commands to
  `~/.lantas/live/command.request` and computer-control requests to
  `~/.lantas/notch/control-request.json`. `boringNotch.entitlements` adds the
  home-relative exception for `/.lantas/live/`.
- `boringNotch/Lantas/LantasBridge.swift`: reads the live agent snapshot from
  `~/.lantas/notch/bridge.json`, and writes `~/.lantas/notch/settings-request.json`
  before opening Lantas when the user asks for Settings. Every Settings entry
  point (the gear in the open notch header, the extras menu, the notch context
  menu and the onboarding finish button) now opens the Lantas Settings window
  instead of this helper's own settings window. The bridge resolves the real
  user home with `getpwuid` because the helper is sandboxed and
  `homeDirectoryForCurrentUser` points into its container;
  `boringNotch.entitlements` adds the home-relative read-write exception for
  `/.lantas/notch/`.
- `LantasBridge.openLantasApp()` opens or activates Lantas with
  `NSWorkspace.openApplication(at:configuration:)` instead of `NSWorkspace.open`,
  which a sandboxed helper is not allowed to call. The Coucou tab's Open Lantas
  button uses the same method.
- `boringNotch/Lantas/LantasMascot.swift` and `LantasMascotData.swift`: draws
  the Lantas character, generated from `src/lib/mascot.ts` by
  `scripts/generate-lantas-mascot.mjs`. Used in the Coucou tab and the welcome
  screen.
- `boringNotch/Info.plist` and `boringNotch/boringNotchApp.swift`: the Sparkle
  update feed is removed and the updater is not started. The helper's
  `MenuBarExtra` is removed; it draws no menu-bar item or settings bar. The
  scene is an empty Settings scene so the accessory app still has a scene.
- Visible strings that named the upstream app or linked to its repository are
  changed to Lantas Notch / the Lantas repository.
- `boringNotch.xcodeproj/project.pbxproj`: the new `Lantas` files are added to
  the app target; the product name and display names are set to Lantas Notch.

The Boring Notch-derived parts remain GPL-3.0; see `THIRD_PARTY_NOTICES.md`.
