# OpenSky (vendored source)

- Upstream: https://github.com/saadkamal/opensky
- Commit: 0a6ff97217bc3d23113c0b79122160ae77ee1ee6 (v0.9.16)
- Licence: MIT (see LICENSE in this folder). Attribution is in `THIRD_PARTY_NOTICES.md`.

This folder is a copy of OpenSky's runtime source: the Electron app (`app/`),
launchers (`bin/`), build and packaging scripts (`packaging/`, `scripts/`),
`assets/`, `README.md` and `package.json`. The `.git` history, the large `docs/`
screenshots, `design/`, `demo/`, `test/` and the lockfile are left out. Nothing
in this folder is built by Lantas; it is kept as the reference and source of the
code Lantas reuses.

What Lantas takes from this source:

- `app/commands.js` and `app/shortcuts.js`: the local command parser, shortcut
  chord normalisation and key aliases, and the `desktop` tool step schema and
  validation (1-8 steps, actions open, press, type, click, double_click,
  right_click, scroll, move, wait). Adapted into `src/lib/desktop.ts`.
- `app/main.js` (`openLocal`, `act`): the fast path that opens an app, waits for
  it to come to the front, and then presses keys and types without taking a
  screenshot. Lantas runs the same flow in `src/lib/desktop.ts` and through the
  new `desktop` tool in `src/lib/tools.ts`.
- `app/controls/cost.js`: the effect labels that decide which model steps need
  confirmation; Lantas keeps the same idea in its permission engine.
- `app/controls/guard.js`, `app/controls/map.js`: the idea of checking the
  target window after each step; Lantas keeps its own guard in
  `src/lib/screenControl.ts`.

Lantas does not run OpenSky's Electron host, its floating bar, voice stack or
updater. Computer control uses Lantas's own Tauri and native input code
(`src-tauri/src/control.rs`).
