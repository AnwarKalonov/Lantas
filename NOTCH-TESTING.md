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

- [ ] The collapsed bar is 300 × 44 and sits on the camera housing.
- [ ] Hover opens the deck at 660 × 270 with a spring, no jump.
- [ ] All eight tabs fit: Home, Today, Agents, Shelf, Data, Widgets, Mirror, Connect.
- [ ] Connect lists Claude Code, Codex, Antigravity and OpenCode with the version
      from `--version`, or "Not found".
- [ ] Connect → MCP marketplace opens Lantas on Integrations.
- [ ] Connect → Notch settings opens Lantas on the Notch tab.
- [ ] The chat shortcut (default ⌥Space) opens the side chat from any app.
- [ ] Collapse returns to the bar and the idle clock.
- [ ] Music, calendar, volume and battery match the system.
- [ ] No green dot anywhere: status marks are white at 55% or a check.

### CLI detection by hand

```sh
command -v claude codex antigravity opencode
claude --version
```

If a binary is installed but the notch says "Not found", the app was started
from a shell without that PATH. Start it from the same shell, or add the path
to `~/.zshrc` (the notch asks `/bin/zsh -lc`, so login files are read).
