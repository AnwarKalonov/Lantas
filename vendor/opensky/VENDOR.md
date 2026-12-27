# OpenSky (vendored source)

- Upstream: https://github.com/saadkamal/opensky
- Commit: 739eccb22c29a7d82c269413a23fc066a8d49128 (main, 2026-12-27; version 0.9.18 plus the fixes after tag v0.9.18)
- Licence: MIT (see LICENSE in this folder). Attribution is in `THIRD_PARTY_NOTICES.md`.

This folder is the entire OpenSky repository at that commit, copied as is:
the Electron app (`app/`), launchers (`bin/`), build and packaging scripts
(`packaging/`, `scripts/`), `assets/`, `demo/`, `design/`, `docs/` (all
documentation and images), `test/`, the lockfile, `.github/` workflows,
dotfiles and the project markdown files. Only the `.git` history is left out.
Nothing in this folder is built by Lantas; it is kept as the reference and
source of the code Lantas reuses.

What Lantas takes from this source:

- `app/gemini-wire.js` (`google()`), `app/gemini.js`, `app/commands.js` and
  `app/realtime.js`: OpenSky's Gemini Live pipeline, ported to
  `src/lib/skyLive.ts` ("Sky"). It keeps the same WebSocket endpoint, setup
  message (AUDIO output, HIGH media resolution, input/output transcription,
  260 ms automatic activity detection, context window compression, session
  resumption, NON_BLOCKING `desktop` function declaration), 20 ms 16 kHz PCM
  input frames, ordered `clientContent` turns with an inline JPEG, and silent
  `toolResponse` messages followed by a fresh screen. Sky runs Google's
  `gemini-4-live` and `gemini-3.8-live` models directly in Lantas's webview;
  the live model picked for the notch chat (or the default model) is tried
  first. Steps run through Lantas's native driver (`src/lib/desktop.ts`), and
  the notch replaces OpenSky's floating blue bar: its microphone button starts
  Sky voice, and typed desktop commands from the notch or the main chat go to
  Sky. From v0.9.18 the port also keeps OpenSky's `nextLook` rule (a batch
  stops before a click that follows a change, and the rest is reported as not
  sent) and its tool-turn handling (the completion of the model turn that
  asked for a tool is not taken as the end of a typed request, and a
  self-caused interruption after handing over a new picture is not a
  barge-in), and its lost-answer retry (a typed turn that ends with nothing
  is sent again on a new picture, at most twice).
- `src/lib/desktop.ts`: the local command parser, shortcut chord aliases and
  the `desktop` step schema and validation, adapted from `app/commands.js` and
  `app/shortcuts.js`; the open-wait-press-type flow follows `openLocal` and
  `act` in `app/main.js`. Lantas adds `drag` and `hold` steps (OpenSky's cursor
  could click and move but could not keep the mouse button down) and runs drag
  and hold through its native driver (`holdScreenMouse`, `releaseScreenMouse`,
  and `move_to_fast` for the drag path).
- `app/connections.js` (`checkKey`): the fast read-only API key check in
  `src/lib/providers.ts` (`fastKeyCheck`). One small GET with a 10 second
  deadline; no chat turn, so a busy model can no longer turn a valid key into
  a 503 after a long wait.
- `app/controls/cost.js` and the control naming in `app/controls/map.js`:
  ported to `src/lib/skyGuard.ts`. Every Sky step declares its effect (none,
  pay, delete, run, send, move, agree); local facts (the step's effect, the
  name of the control under a click from the accessibility tree, the front app
  and the key) decide whether Sky asks the person first in Lantas's permission
  card. A model can only add a question, never remove one. `app/controls/guard.js`
  `nextLook` is also applied in `src/lib/skyLive.ts`.
- `app/controls/guard.js`, `app/controls/map.js`: the idea of checking the
  target window after each step (`nextLook`); Lantas keeps its own guard in
  `src/lib/screenControl.ts`.

Lantas does not run OpenSky's Electron host, its floating bar, voice stack or
updater. Computer control uses Lantas's own Tauri and native input code
(`src-tauri/src/control.rs`). OpenSky's intro/setup screen is not shown: Lantas
uses its own welcome window for permissions, and the notch itself shows Sky's
state.
