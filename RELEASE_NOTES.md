# Lantas 1.65.0

This build plays music by name, opens found files on click, adds volume, media keys and saved screenshots to computer control, and makes local models work again.

## What changed

- **Music by name.** A new `music` tool searches YouTube Music for the top song and opens it in the default browser, where it starts at once. Pause, resume, next, previous and the current track are follow-ups. The provider can be switched between YouTube Music, Spotify, Apple Music and SoundCloud.
- **Files open on click.** A found-files card opens the file in its default app and a folder in Finder. "Show in Finder" still reveals the item. Lantas can also open files and folders itself with `computer {"action":"open_file","path":"…"}`.
- **System actions.** Computer control adds volume up and down, mute, unmute, play/pause, next and previous. "Take a screenshot" saves a real screenshot to the Desktop and shows it as a card that opens on click.
- **Local models work again.** Every downloaded local model gets a short instruction prompt (about 2.5k tokens instead of 25k) and a 32K context window (8K for Gemma 2 2B), so the first message fits. Local chat history is made valid for each model's template, so a failed turn no longer breaks the next one.

## Notes

- The Rust and Swift code is built by the macOS CI job. The music search was tested against YouTube Music from the build environment; the desktop actions, file-card clicks and the installed app were not run on a real Mac here. Please try Gemma 3 4B, a song request, a file-card click, volume up/down and a screenshot on your Mac.
- The web app changes were type-checked with `npx tsc --noEmit` and the public site passed `scripts/check-public-repo.sh`.
- `scripts/sync-build-manifest.mjs 1.65.0` fills the real download size and SHA-256 into `lantas-download/public/build.json` and `builds.json` after the CI build uploads.
