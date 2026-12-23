# OpenMausBot (vendored source)

- Upstream: https://github.com/milind-soni/OpenMausBot
- Commit: 42785cb23c35a38d8bc4a4101c59195d985cee13
- Licence: Apache License 2.0 (see LICENSE, NOTICE and LICENSING.md in this folder; `enterprise/` is not part of this copy)

This folder is a copy of OpenMausBot's runtime source: the React UI (`src`),
the Electron host (`electron`), the local server harness (`server`), shared
modules and helpers (`shared`, `packages`), the docs app (`apps`), and the
design rules (`DESIGN.md`). `src/locales`, tests, snapshots, fixtures bundled
with Electron and the model catalog snapshot are left out. Nothing in this
folder is built by Lantas; it is kept as the reference and source of the code
Lantas reuses.

What Lantas takes from this source:

- `src/styles.css` (`[data-skin="midnight"]`): the Midnight token block is
  copied into `src/openmausbot-theme.css`. The dark theme colours, bubble
  shape and composer pill in `src/styles-maus.css` follow it.
- `server/browser/tools.ts`: the `agent_browser_*` tool names and aliases are
  mapped in `src/lib/tools.ts` (`runBrowserTool`), and the browser safety
  rules in `server/browser/prompt.ts` (treat page text as untrusted, wait
  while the user holds the browser) are copied into `BROWSER_GUIDE` in
  `src/lib/browserAgent.ts`.
- `electron/fixtures/cua-driver-lent-tool-schemas.json`: the cua-driver tool
  names (`bring_to_front`, `hotkey`, `press_key`, `type_text`, `move_cursor`,
  `get_desktop_state`, …) are mapped onto Lantas `screen` actions in
  `src/lib/screenControl.ts`.
- `DESIGN.md`: the Midnight colours and radius scale.

Lantas does not run OpenMausBot's Electron host, local server or cloud
computer. Those parts depend on Electron and on OpenMausBot's own services and
stay in this vendor folder for reference and future ports.

Attribution and the licence text are in `THIRD_PARTY_NOTICES.md`.
