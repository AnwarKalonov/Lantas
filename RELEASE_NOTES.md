# Lantas 1.56.0

This build fixes the two notch problems left from 1.55.0. The notch now hides fully and reliably in the apps on your hide list, comes back at the top edge, and hides again when the pointer leaves. The notch background is one flat black with no blocks of a different shade.

## What changed

- **Hidden apps stay hidden.** In an app on the hide list the notch slides fully up off screen and takes no clicks or hover while it is there. Only a waiting approval or a fresh Done line (about six seconds) brings it back down. Thinking, streaming, listening and old notices never pin it open.
- **The hide rule always reaches the helper.** Lantas writes the hide-in-apps rule to `~/.lantas/notch/conceal.json` next to `bridge.json`, so the sandboxed helper sees every change in Settings at once. The old defaults keys still work as a fallback.
- **Top edge and reveal.** Move the pointer to the top edge to bring a hidden notch back. It stays while the pointer is in the notch area and hides again the moment the pointer leaves. The notch shortcut and Show Notch bring it back too: the reveal ends when the pointer leaves after touching the notch, or after 4 s if the pointer never comes. Switching apps ends a reveal at once.
- **Typing in the notch keeps it open.** While Lantas Notch itself has focus, even Hide for all apps leaves the notch down. It hides again when you click another app.
- **One flat black.** The tinted tab tray and selected tab pill, the header button capsules, the AI bar capsule, the model menu capsule, the showcase card fill, the approval card gradient, the tinted buttons, the search box, the clipboard rows and the edit field are now ink or thin outlines on pure black. The invisible 1-px top bar, the closed-state blur passes and the tinted chin hover area are gone, so no blocks of a different black remain.

## Notes

- The Swift and Rust notch changes are compiled by the macOS CI build. They were not run on a real Mac from this environment. Please check the hide-in-apps behavior, the top-edge reveal and hover on your Mac.
- The web app changes were type-checked with `npm run build`.
- `scripts/sync-build-manifest.mjs 1.56.0` fills the real download size and SHA-256 into `lantas-download/public/build.json` and `builds.json` after the CI build uploads.
