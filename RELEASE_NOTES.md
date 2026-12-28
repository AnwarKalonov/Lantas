# Lantas 1.50.0

This build rebuilds the macOS notch helper from clean upstream code. The old copy had been patched many times and stopped showing the notch on this Mac, while the official Boring Notch app showed. The helper is now a fresh copy of [TheBoredTeam/boring.notch](https://github.com/TheBoredTeam/boring.notch) at commit `b7611bb`, with the Lantas features applied again on top.

## What changed

- **Clean upstream base.** Every upstream file in `vendor/boringnotch` is the unmodified upstream commit, then Lantas's changes are applied. There are no leftover local patches. `VENDOR.md` lists every change.
- **New helper identity.** The helper bundle is `app.lantas.notch` and its XPC service is `app.lantas.notch.xpchelper`. It no longer shares preferences, saved state or its sandbox container with the official Boring Notch app, and broken settings from earlier Lantas builds cannot reach it. Notch settings start at their defaults once.
- **Lantas features kept.** The Lantas tab (Lantas Live panel, agent steps, diff cards, model picker, chat), the clipboard tab, the collapsed orb bar, the Lantas widgets, Composio approval bubbles, and the full Lantas settings page inside Settings → Notch are all back.
- **Boring Notch branding removed.** The welcome screen and welcome sound are deleted. Boring Notch's logos, icons and visible names are gone. The app icon and Settings logo are Lantas's. The menu-bar item is **Lantas Notch** with Settings, Show Notch and Quit. The pixel "Hello" animation is kept and runs once on first run.
- **Safer hide and reveal.** The helper hides and shows the notch only by changing window visibility (alpha and pointer events). It never moves or resizes windows to hide them. It hides only when the hidden-apps rule matches the app in front, and never while a notice, a reveal request or a confirmation is on screen. A pointer at the top edge reveals the notch and opens it.
- **The notch appears from a background launch.** When macOS reports no main screen for the helper, it picks the primary screen, saves it and logs the screen, frame and visibility to `~/.lantas/notch/helper.log`.
- **Erase everything cleans the new container.** Settings → General → Erase everything removes the helper's `app.lantas.notch` container and preferences, and still removes the old `theboringteam.boringnotch` files from earlier installs.

## Notes

- The Rust and Swift changes are compiled by the macOS and desktop CI builds. They have not been run on a real Mac from this environment. Install 1.50.0, open the notch once, and if it still does not show, share Settings → Notch → General → Show notch log.
- The 1.50.0 download manifest is filled by `scripts/sync-build-manifest.mjs` after the CI build is published.
