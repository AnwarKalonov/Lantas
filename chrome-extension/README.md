# Lantas Browser Bridge (Chrome extension)

Lets the Lantas desktop app read and drive Chrome in the tab you already have
open, with your logins and tabs intact. Agent work opens in an **agents** tab
group so it stays out of your own tabs.

Version 0.9.0 · Manifest V3 · Chrome 116 or newer.

## Load it

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this `chrome-extension` folder.
4. Keep the folder in one place. Moving or reloading it gives the extension a
   new ID and the app has to be pointed at it again.

The app also ships the same folder inside its bundle
(`Lantas.app/Contents/Resources/chrome-extension`) and as
`chrome-extension.zip` on each release. In Lantas open **Browser → Chrome
extension**; that panel shows the folder path and the connection state.

## How it connects

- The service worker (`background.js`) opens a WebSocket to
  `ws://127.0.0.1:47654/lantas`. `src-tauri/src/bridge.rs` in the app listens
  there and only accepts `chrome-extension://` origins.
- When Lantas runs as a web page it can message the worker directly through
  `chrome.runtime.sendMessage` (the extension ID in the panel footer).
- Nothing leaves your computer. The extension reads a page only when a
  question or an action needs it.

## Files

| File | Role |
| --- | --- |
| `manifest.json` | MV3 manifest, permissions and content script |
| `background.js` | Service worker: WebSocket + page messaging, commands, real input through CDP |
| `content.js` | Page reader (text and controls) and DOM actions |
| `panel.html`, `panel.css`, `panel.js` | Side panel chat: page context, prompts, model and mode pickers, Markdown replies |
| `icons/` | Toolbar and side panel icons |

## Commands

The app sends JSON frames with an `id` and a `type`; the worker answers with
the same `id` and `ok`.

- `status`, `tabs`, `activate`, `close`, `focus`, `navigate`, `new_tab` /
  `agent_tab`, `agents` (open the agents tab group), `history`, `reload`
- `read` — page text, description and clickable controls, numbered for the model
- `act` — `click`, `click_at`, `type`, `press`, `scroll`, `scroll_to` (by
  control number, selector or label), `hover`, `select`, `check` (with
  `checked`), `ref`
- `evaluate` — run a page expression and return its value
- `screenshot` — PNG of the visible tab through the debugger, for vision models
- `execute` — run JavaScript in the live page and return its value and console logs
- `chat`, `chat_status`, `chat_reply` — side panel chat relayed to the app
- `catalog`, `catalog_request` — the app pushes its provider and model list so
  the panel picker matches it

Clicks and keystrokes go through Chrome's `debugger` input pipeline when
Chrome allows it, so canvas apps and sites that ignore scripted events still
respond. If DevTools owns the tab, the action falls back to DOM events. The
"Can act" switch (stored as `lantasDrive`) off means every action is refused
in the worker before it reaches the page.

Pages Chrome will not script (`chrome://`, the Web Store, the PDF viewer and
other extension pages) report an error instead of a half-read page.
