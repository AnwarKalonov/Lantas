# Lantas 1.52.0

This build makes the notch quick again, rebuilds the AI panel around a liquid glass orb, and fixes settings, search, Gmail, file search, the terminal and the agent loop.

## What changed

- **Notch open and close is instant.** Shorter springs (0.22–0.24 s), no hover wait (30 ms debounce), a single window resize per change, and a soft fade when hidden-app rules hide the notch or the pointer at the top edge brings it back. The helper's safety timer runs every 0.5 s instead of 0.2 s.
- **A calmer AI panel.** The floating orb bar is removed. When collapsed, the Lantas pill lives inside the closed notch shape: orb, current step or typed example, and Stop. The expanded AI tab is smaller than Home (164 px vs 190 px) and only grows for a thread or an approval card. Its welcome view is one liquid glass orb with the mascot on top and one typing bar that slowly types example prompts.
- **Liquid glass orb.** The orb is the Liquid Orb Editor WebGPU shader ported to SwiftUI/Metal (LerSent001/orb, MIT), in Lantas blue and violet, with the Lantas mascot on top.
- **Cards with the right icons.** The files card looks like Finder: Finder icon, “13 items”, a horizontal strip of previews, and a caption. Website results show a bubble with the site icon and “Open in Lantas Browser” / “Default browser”. Map results list places and open Apple Maps. The Gmail approval card has the Gmail mark, “Send this message?”, To / Subject / Message Preview, Send, Edit and X, in the notch and in chat.
- **Notch settings.** The About page and every “Beta” label are gone.
- **Settings have a place for everything.** GitHub, Google and Browser each have a settings page under Connections. “Open settings” goes to the exact tab and section, including older tab ids.
- **Keybinds are editable.** Settings → Keybinds has 19 actions you can record, clear and reset. Notch shortcuts stay in sync with the notch settings, and the Lantas Live shortcut syncs to the live config.
- **Search works.** The top-menu items Skills, Clipboard, Routines, Integrations and Safety open real pages. Chat search looks at titles, projects and message text, with snippets. Chat names are short titles written by the model after the first answer.
- **Dark and light match.** “Worked for 25s, 4 steps” is no longer cut to “4 st…” in dark mode, and dark chat has no blue tint or tone shift.
- **File search and terminal.** File search uses Spotlight on names and contents across your home folder, falls back to a bounded folder walk, and returns ranked results with details. The terminal works in every chat, runs in any folder, and supports background jobs you can poll or stop, so it can install, move, copy and delete with approval.
- **Gmail and Composio.** The connection summary reports Gmail as connected when Composio has an active Gmail account. The integrations tool accepts short names and to/subject/body, and the approval bubble previews the message; pressing Send without edits sends the full body.
- **The agent does not stop halfway.** Reasoning-only stalls get more attempts and a forced tool-call nudge, plus a direct file-search fallback. Requests like “open Chrome and search for…” get a follow-up nudge after the app opens.
- **Obscura browser.** Reading and research use Obscura (Apache-2.0, h4ckf0r0day/obscura) when available; the release build downloads and bundles it for each platform.
- **“Sky” wording removed.** User-visible text now says Lantas.

## Notes

- The Swift, Rust and Obscura packaging changes are compiled by the macOS CI build. They were not run on a real Mac from this environment. Please check the notch open/close speed, the liquid orb, the collapsed pill, and the Gmail card on your Mac.
- The 1.52.0 download manifest is filled by `scripts/sync-build-manifest.mjs` after the CI build is published.
