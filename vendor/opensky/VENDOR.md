# OpenSky (vendored source)

- Upstream: https://github.com/saadkamal/opensky
- Commit: 4558e59b4425bababac734de0b1fbc3916da460d (v0.9.17)
- Licence: MIT (see LICENSE in this folder). Attribution is in `THIRD_PARTY_NOTICES.md`.

This folder is a copy of OpenSky's runtime source: the Electron app (`app/`),
launchers (`bin/`), build and packaging scripts (`packaging/`, `scripts/`),
`assets/`, `README.md` and `package.json`. The `.git` history, the large `docs/`
screenshots, `design/`, `demo/`, `test/` and the lockfile are left out. Nothing
in this folder is built by Lantas; it is kept as the reference and source of the
code Lantas reuses.

What Lantas takes from this source:

- `app/gemini-wire.js` (`google()`), `app/gemini.js`, `app/commands.js` and
  `app/realtime.js`: OpenSky's Gemini Live pipeline, ported to
  `src/lib/skyLive.ts` ("Sky"). It keeps the same WebSocket endpoint, setup
  message (AUDIO output, HIGH media resolution, input/output transcription,
  260 ms automatic activity detection, context window compression, session
  resumption, NON_BLOCKING `desktop` function declaration), 20 ms 16 kHz PCM
  input frames, ordered `clientContent` turns with an inline JPEG, and silent
  `toolResponse` messages followed by a fresh screen. Sky runs Google's
  `gemini-4-live` and `gemini-3.8-live` models directly in Lantas's webview.
  Steps run through Lantas's native driver (`src/lib/desktop.ts`), and the notch
  replaces OpenSky's floating blue bar: its microphone button starts Sky voice,
  and typed desktop commands from the notch or the main chat go to Sky.
- `src/lib/desktop.ts`: the local command parser, shortcut chord aliases and
  the `desktop` step schema and validation, adapted from `app/commands.js` and
  `app/shortcuts.js`; the open-wait-press-type flow follows `openLocal` and
  `act` in `app/main.js`. Lantas adds `drag` and `hold` steps (OpenSky's cursor
  could click and move but could not keep the mouse button down) and runs drag
  and hold through its native driver (`holdScreenMouse`, `releaseScreenMouse`).
- `app/connections.js` (`checkKey`): the fast read-only API key check in
  `src/lib/providers.ts` (`fastKeyCheck`). One small GET with a 10 second
  deadline; no chat turn, so a busy model can no longer turn a valid key into
  a 503 after a long wait.
- `app/controls/cost.js`: the effect labels that decide which model steps need
  confirmation; Lantas keeps the same idea in its permission engine.
- `app/controls/guard.js`, `app/controls/map.js`: the idea of checking the
  target window after each step; Lantas keeps its own guard in
  `src/lib/screenControl.ts`.

Lantas does not run OpenSky's Electron host, its floating bar, voice stack or
updater. Computer control uses Lantas's own Tauri and native input code
(`src-tauri/src/control.rs`). OpenSky's intro/setup screen is not shown: Lantas
uses its own welcome window for permissions, and the notch itself shows Sky's
state.
