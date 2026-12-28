# Lantas 1.51.0

This build fixes the notch helper crash from 1.50.0 and removes the stray bar under the closed notch.

## What changed

- **The helper stays running.** The pixel “Hello” intro read one entry past the end of its reveal-time list when it drew the last letter. That is a Swift trap (SIGTRAP), so the helper quit about a second after it placed the notch. Because 1.50.0 gave the helper a fresh settings domain, the intro ran on first launch, and the watchdog restarted the helper every 20 seconds. The list now includes the gap columns between letters, and the draw checks its index first. The intro still runs once on first run.
- **The closed notch is just the notch.** The collapsed Lantas orb bar (“Ask Lantas…”) was drawn under the closed notch all the time. That was the little bar that flashed at the top of the screen before each crash. Now the closed notch shows only the notch. The orb bar appears only when you collapse the Lantas tab into it (the down-chevron or the active Lantas tab), and a Composio approval bubble still appears while it waits for an answer. Opening the notch clears the collapsed bar.
- **Harder to trap.** Chart values and clipboard timestamps are clamped before they become integers, so a broken snapshot cannot crash the helper.

## Notes

- The Swift changes are compiled by the macOS CI build. They have not been run on a real Mac from this environment. Install 1.51.0 and check that the notch stays on screen after the Hello intro finishes.
- The 1.51.0 download manifest is filled by `scripts/sync-build-manifest.mjs` after the CI build is published.
