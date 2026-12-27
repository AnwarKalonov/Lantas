# Lantas 1.49.0

This build fixes the two problems on this Mac: the notch that never showed, and the keyboard that lagged or dropped keys while Lantas was open. It also starts existing installs from clean data.

## Typing and the keyboard

- The Show Me Once recorder used an active keyboard-and-mouse event tap. After recording stopped, the tap stayed installed and every later keypress and click in every app went through Lantas. That is the "slow keyboard, some keys missing" feeling.
- The tap is now listen-only: macOS never waits for it, so recording cannot slow or eat a key.
- Stopping the recording switches the tap off, invalidates its port and throws it away.
- If macOS pauses the tap while recording, it turns itself back on.
- The notch helper now reads its files only when they changed (by modification time), polls four times slower, and stops redrawing the clipboard file every 0.6 s.
- A notch helper that exits right away is restarted with a growing delay (3 s, 6 s, 12 s, up to 20 s) instead of every 1.5 s, so a crash loop cannot keep the CPU busy.

## The notch

- The closed notch always shows the Lantas bar under the camera housing: the orb, the "Ask Lantas…" field and the live/Done line. Before, it was drawn only during a run, and the closed shape alone is black on a black bezel, so it looked like no notch at all.
- A reveal request from Lantas is honoured for 20 seconds instead of 10.
- Settings → Notch → General now has a **Show notch log** fold-out with the last lines of `~/.lantas/notch/helper.log`. If the notch still does not show, that log says whether the helper started, where it placed the window and whether it exited.

## Clean start

- **Existing installs start fresh once.** On the first launch of 1.49.0, Lantas removes its old data on this computer (settings, chats, API keys, IndexedDB, caches, `~/.lantas`, the notch helper's sandbox container and preferences) and restarts into a clean first-launch state. You will need to enter provider keys again.
- **Erase everything now removes the helper container too.** Earlier erases missed `~/Library/Containers/theboringteam.boringnotch`, where the sandboxed notch helper kept its real settings. Settings → General → Erase everything now removes it, with the helper's saved state and HTTP storage.
- New installs start clean and are not reset.

## Notes

- The Rust and Swift changes are compiled by the macOS and desktop CI builds; check the notch and typing on a real Mac.
- The 1.49.0 download manifest is filled by `scripts/sync-build-manifest.mjs` after the CI build is published.
