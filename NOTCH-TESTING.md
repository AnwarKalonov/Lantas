# Testing the notch

The notch is a macOS window, so the parts that matter most cannot run in a
Linux sandbox. This file says what can be checked here, and the exact steps to
check the rest on a Mac.

## What runs without a Mac

```sh
npm ci
npx tsc --noEmit          # types
npm run build             # the web bundle
npm run dev -- --port 3000 --host 0.0.0.0
```

Open `http://localhost:3000/?notch=1&open=1` for the notch in a browser. It
uses the same components, CSS and store as the native window. The Connect pane
shows real MCP servers, skills and model from `lantas.app.v2`; the agent rows
say "Mac app" because a browser cannot run `command -v`.

The marketing site is static:

```sh
cd Website/site && python3 -m http.server 4173
```

Open `http://localhost:4173/#notch` for the live notch mock.

## What needs a Mac

The native window size, the camera housing, hover-to-open, the global
shortcuts, AppleScript (music, calendar, volume), Finder drops, Quick Look,
AirDrop and the CLI detection all call macOS APIs.

### One-time setup

1. Install Xcode Command Line Tools: `xcode-select --install`.
2. Install Rust: `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`.
3. Node 20 or newer, then `npm ci` in the repo.
4. Start the app: `npm run tauri dev`.
5. In System Settings → Privacy & Security, allow Lantas:
   - Accessibility (screen control and the notch hover),
   - Screen Recording (the Mirror pane and screen control),
   - Automation for Music, Calendar and System Events (the first time each is used).

The first `cargo build` also updates `src-tauri/Cargo.lock` for
`tauri-plugin-global-shortcut`; that is expected.

### Checklist

- [ ] The collapsed notch is a black bar at the camera housing. Hover opens the deck with a spring, no jump.
- [ ] The tab bar has four tabs and all fit: Home, Lantas, Clipboard, Shelf.
- [ ] Home, Clipboard and Shelf open at the normal height (640 × 190).
- [ ] The Lantas tab opens taller (640 × 352) and the window grows with it, top edge fixed.
- [ ] Switching back to another tab returns the notch to 640 × 190 and clicks below the notch reach the app behind it.
- [ ] Lantas tab, empty state: one hint line, three suggestion chips (Open TextEdit, What's on my screen?, Make a slideshow about dogs) and the voice hint with Start Lantas Live.
- [ ] Type “Open TextEdit” in the notch input and press Enter. The user bubble appears at once, an assistant bubble follows, the tool step row runs and turns to a check, and the reply shows. TextEdit opens.
- [ ] Type “Make a slideshow about dogs”. The step rows show the doc work, the file is saved to ~/Downloads, and the notch shows the reply.
- [ ] While an answer streams, Stop appears in the input row and cancels it.
- [ ] Quit Lantas, then type a message in the notch. Lantas starts in the background (no focus steal) and the answer arrives in the notch.
- [ ] Close Lantas Live and type “What's on my screen?” in the notch. It still answers when Screen access is on; it does not need Lantas Live.
- [ ] With computer control off, a typed “Open TextEdit” either runs through the allowed file/app-open path or answers with the permission it needs; it never hangs silently.
- [ ] No model connected: the notch shows the “No model connected” hint and Open Lantas opens the main app.
- [ ] Voice still works: hold ⌃⌥ or say “Hey Lantas”; the listening waveform, reply and safety confirm card show as before.
- [ ] The chat shortcut (default ⌥Space) opens the side chat window; it shows the same bubble style and sends through the same turn runner.
- [ ] In the main app, the sidebar has Chats and a wrench (Tools), not five library tabs.
- [ ] The composer has a Tools pill. Clicking it opens the Tools sheet with Routines, GitHub, Skills, Apps, Clipboard and Safety.
- [ ] Tools → Routines → an Ask Lantas prompt closes the sheet and sends the prompt to chat.
- [ ] Deep links (Notch settings → open Integrations or Skills) open the Tools sheet on the right section.
- [ ] The main app dark theme uses the Midnight surfaces (#171717 chat, #0e0e0e sidebar, #1f1f1f composer) with grey user bubbles and a blue send button.

### CLI detection by hand

```sh
command -v claude codex antigravity opencode
claude --version
```

If a binary is installed but the notch says "Not found", the app was started
from a shell without that PATH. Start it from the same shell, or add the path
to `~/.zshrc` (the notch asks `/bin/zsh -lc`, so login files are read).
