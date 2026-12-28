# Third-party notices

Lantas includes code adapted from the projects below. Their licenses apply to
the adapted parts. Lantas itself is under the Lantas License 1.0 (see LICENSE),
except for the parts derived from Boring Notch: those parts are GPL-3.0.

Contents:

- OpenSkydive (MIT)
- Opensky / OpenSky (MIT, source vendored in `vendor/opensky`)
- Benson (MIT)
- Agent-S (Apache-2.0)
- UI-TARS Desktop (Apache-2.0)
- Open Interpreter (Apache-2.0)
- Fazm (MIT, per its README)
- Coucou (MIT)
- Boring Notch (GPL-3.0)
- OpenMausBot (Apache-2.0, source vendored in `vendor/openmausbot`)
- Freebuff (Apache-2.0, source vendored in `vendor/freebuff`)
- Obscura (Apache-2.0, headless browser engine downloaded or bundled at build time)
- Liquid Orb (MIT, shader-derived glass orb treatment; see `vendor/boringnotch/VENDOR.md`)
- thinking-orbs (MIT, dotted thinking orb; source vendored in `vendor/thinking-orbs`)
- DigUp (MIT, on-device semantic file search; source vendored in `vendor/digup`)
- OpenUI Intelligent UI and the OpenUI packages (MIT, chat answer components adapted in `src/lib/intelligent`)
- assistant-ui chat components and their MIT support libraries (chat cards, forms and composer in `src/components/assistant-ui`, `src/components/ui` and `src/lib/assistant-ui`)
- maplibre-gl (BSD-3-Clause), lucide (ISC), OpenFreeMap tiles and OpenStreetMap data (ODbL)
- Lato font (SIL OFL 1.1)
- Document libraries: pdf-lib, @pdf-lib/fontkit, docx and pptxgenjs (MIT)
- PDF.js (Apache-2.0)
- Kokoro and kokoro-js (Apache-2.0); onnxruntime-web (MIT)
- kokoro-onnx (MIT; optional local install on the user's computer); Kokoro model files (Apache-2.0)
- OpenSCAD WASM (GPL-3.0-or-later; bundled OpenSCAD and support libraries)
- Microsoft TRELLIS (MIT, optional external install)
- llama.cpp (MIT, optional external engine downloaded by the user)

## Lato font

- Project: Lato — https://github.com/google/fonts/tree/main/ofl/lato
- Copyright (c) 2010-2014 tyPoland Lukasz Dziedzic
- License: SIL Open Font License, Version 1.1

Lato Regular, Bold, Italic and Bold Italic are in `public/fonts/` and are
embedded in the PDF files Lantas builds (`src/lib/pdfLayout.ts`) so documents
read in a modern typeface. The full licence text is in `public/fonts/OFL.txt`.

## Document libraries

Lantas builds and edits documents in `src/lib/artifacts.ts`,
`src/lib/pdfLayout.ts` and `src/lib/pdfEdit.ts` with these open-source
libraries (all MIT):

- pdf-lib — https://github.com/Hopding/pdf-lib (PDF creation and page editing)
- @pdf-lib/fontkit — https://github.com/Hopding/fontkit (font embedding)
- docx — https://github.com/dolanmiu/docx (Word documents)
- pptxgenjs — https://github.com/gitbrent/PptxGenJS (slide decks)

The PDF page operations and layout, and the live document editor
(`src/lib/pdfDoc.ts`, `src/components/PdfEditor.tsx`), take their feature ideas
from GenOffice (https://github.com/genspark-ai/genoffice) and Open WebUI
(https://github.com/open-webui/open-webui). The multi-format delivery tool
and file cards follow the approach of the Vercel AI SDK UI artifacts
(https://github.com/vercel/ai). No source code from those projects is copied
or vendored here.

The local model runner (`src-tauri/src/local_models.rs`,
`src/lib/localModels.ts`, `src/components/LocalModelsPanel.tsx`) takes its
product ideas from Jan (https://github.com/janhq/jan, Apache-2.0) and LM Studio:
hardware fit, estimated speed, and one-click download, run and delete for
local models. llama.cpp (https://github.com/ggml-org/llama.cpp, MIT) is
optional: the user installs the engine and models on demand into
`~/.lantas/`. No Jan source code is copied or vendored here.

The voice and computer-control panel in the notch
(`src/components/NotchChat.tsx` and the Lantas tab of Lantas Notch) takes its
feature ideas from VoiceOS (https://github.com/AjayRajan05/VoiceOS, MIT);
no VoiceOS source code or branding is copied or vendored here.

## Cua cursor motion (OpenMausBot)

The agent pointer motion and overlay in `src/lib/live/cursorMotion.ts`,
`src/lib/live/cursorOverlay.ts`, and the pointer glide in
`src-tauri/src/control.rs` are ported from the `cua-cursor-motion` crate of
Cua Driver (`libs/cua-driver/rust/crates/cua-cursor-motion`), which OpenMausBot
uses for local computer control.

- Project: Cua (trycua/cua) — https://github.com/trycua/cua
- Copyright (c) 2026 Cua AI, Inc.
- License: MIT

## OpenMausBot (vendored source)

OpenMausBot's runtime source is copied into `vendor/openmausbot` (UI in
`src`, Electron host in `electron`, local server in `server`, shared modules,
the docs app and `DESIGN.md`; tests, translations and bundled binaries are
left out). See `vendor/openmausbot/VENDOR.md`.

Lantas reuses these parts:

- The Midnight skin token block from `src/styles.css` is copied into
  `src/openmausbot-theme.css`; `src/styles-maus.css` maps them to Lantas's
  dark theme (surfaces, bubbles, composer pill).
- The `agent_browser_*` tool names and aliases from `server/browser/tools.ts`
  are mapped in `src/lib/tools.ts` (`runBrowserTool`). The browser safety
  rules in `server/browser/prompt.ts` (page text is untrusted; reads only
  while the user holds the browser) are copied into `BROWSER_GUIDE` in
  `src/lib/browserAgent.ts`.
- The cua-driver tool names from
  `electron/fixtures/cua-driver-lent-tool-schemas.json` are mapped onto Lantas
  `screen` actions in `src/lib/screenControl.ts`.
- The agent pointer motion in `src/lib/live/cursorMotion.ts`,
  `src/lib/live/cursorOverlay.ts` and the pointer glide in
  `src-tauri/src/control.rs` remains ported from Cua Driver's
  `cua-cursor-motion` crate (MIT), which OpenMausBot also uses.
- Computer control added in 1.36.0 (accessibility-first screen actions,
  `app_bridge`, sandboxes) follows OpenMausBot's approach.

OpenMausBot is under the Apache License 2.0, except `enterprise/`, which is
not included. The upstream LICENSE, NOTICE and LICENSING.md are in
`vendor/openmausbot`.

- Project: OpenMausBot — https://github.com/milind-soni/OpenMausBot
- Commit: 42785cb23c35a38d8bc4a4101c59195d985cee13
- License: Apache License 2.0 (except `enterprise/`)

## Freebuff (vendored source)

Freebuff's open-source agent source is copied into `vendor/freebuff` (CLI,
shared tool definitions, agent runtime, agent prompts and SDK; tests,
snapshots and prebuilt ripgrep binaries are left out). See
`vendor/freebuff/VENDOR.md`.

Lantas reuses these parts:

- The coding rules and implementation workflow from the base2 system prompt
  in `agents/base2/base2.ts` are copied, adapted to Lantas tool names, into
  `src/lib/freebuffPrompt.ts` and added to the coding system prompt in
  `src/lib/chat.ts`.
- The `str_replace` and `apply_patch` contracts in
  `common/src/tools/params/tool/` are the model for Lantas's `edit` and
  `apply_patch` tools.

Freebuff's GitHub sign-in and cloud agents are part of their hosted service
and are not in the public repository; Lantas's own GitHub tools cover that
loop. Freebuff is under the Apache License 2.0; the upstream LICENSE and
NOTICE are in `vendor/freebuff`.

- Project: Freebuff (Codebuff) — https://github.com/CodebuffAI/freebuff
- Commit: 589ca11210a5f435c896ca5253678a82f3771177
- License: Apache License 2.0

## PDF.js

- Project: PDF.js — https://github.com/mozilla/pdf.js
- Copyright Mozilla Foundation and PDF.js contributors
- License: Apache License 2.0 (full text below)

Lantas bundles `pdfjs-dist` (6.5.438) to draw PDF pages and selectable text in
the Workbench PDF preview (`src/components/PdfPreview.tsx`). The worker script
is bundled with the app.

## Kokoro and kokoro-js

- Kokoro model: https://github.com/hexgrad/kokoro (Kokoro-82M, Apache-2.0)
- kokoro-js: https://github.com/hexgrad/kokoro/tree/main/kokoro.js (Apache-2.0)
- License: Apache License 2.0 (full text below)

Lantas uses the `kokoro-js` package (1.2.1) with `@huggingface/transformers`
(Apache-2.0) and `onnxruntime-web` (MIT, https://github.com/microsoft/onnxruntime)
to speak with the Kokoro-82M neural voice model in the app and Settings → Voice
(`src/lib/kokoro.ts`). The quantised ONNX model, tokenizer, config and 28 voice
files from `onnx-community/Kokoro-82M-v1.0-ONNX` are bundled inside the app in
`public/models/kokoro/`, and the ONNX WebAssembly runtime files
(`ort-wasm-simd-threaded.jsep.mjs` and `.wasm`) are bundled in
`public/models/ort/`. Lantas reads them only from the app bundle with remote
models turned off, so speech runs on this device with no API key and no
network request. Lantas Live sends spoken
sentences to the Lantas app's on-device Kokoro voice through
`~/.lantas/live/speak.request`; when the Lantas app is closed it uses the
macOS system voice.

## kokoro-onnx

- Project: kokoro-onnx — https://github.com/thewh1teagle/kokoro-onnx (MIT)
- Model files: `kokoro-v1.0.int8.onnx` and `voices-v1.0.bin` from the
  `model-files-v1.1` release of kokoro-onnx (Kokoro-82M, Apache-2.0,
  https://github.com/hexgrad/kokoro)
- License: MIT for kokoro-onnx; Apache License 2.0 for the model files

In the desktop app, Settings → Voice installs Kokoro on first use. The app
writes `engine/kokoro_server.py` to `~/.lantas/kokoro`, makes a private Python
environment there with pip, installs the `kokoro-onnx` package from PyPI, and
downloads the two model files from the kokoro-onnx GitHub release. The helper
runs on loopback (`127.0.0.1:8790`) and serves `/health`, `/voices`,
`/v1/models` and `/v1/audio/speech`. Lantas speaks to it from
`src-tauri/src/kokoro.rs` and plays the returned WAV with the system audio
player (`afplay`, PowerShell, `paplay`, `aplay` or `ffplay`). Nothing from
kokoro-onnx is bundled in the installer; the install is optional and made by
the user in the app. The earlier `kokoro-js` web engine is still present as
the browser preview path.

## llama.cpp

- Project: llama.cpp — https://github.com/ggml-org/llama.cpp
- Copyright (c) 2023-2026 The ggml authors
- License: MIT

llama.cpp is not bundled with Lantas. Lantas Local can download the official
macOS `llama-server` build and GGUF models from Hugging Face at the user's
request into `~/.lantas/` and runs the server only on `127.0.0.1:1337` while
a model is running. The engine's licence text is included in the downloaded
release.

## OpenSCAD WASM

- Package: @loumalouomega/openscad-wasm — https://github.com/loumalouomega/openscad-wasm
- Copyright (C) 2026 Vicente Mataix Ferrándiz and openscad-wasm contributors
- License: GNU General Public License v3.0 or later (GPL-3.0-or-later)

Lantas bundles this package (0.3.1) in the renderer through `src/lib/openScad.ts`
to compile `.scad` models to STL in the browser and the Workbench; the
package's WebAssembly binary statically links OpenSCAD and the support
libraries listed in its notices. The package's complete licence text, NOTICE
and third-party notice table (OpenSCAD GPL-2.0-or-later with the CGAL link
exception, Manifold Apache-2.0, Clipper2 BSL-1.0, CGAL GPL-3.0-or-later /
LGPL-3.0-or-later, lib3mf BSD-2-Clause and others) are copied in
`vendor/openscad-wasm/` (`LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md`).
Corresponding source for the package and its pinned dependencies is available
from the upstream repository and the links in those files.

## Microsoft TRELLIS

- Project: TRELLIS — https://github.com/microsoft/TRELLIS
- Copyright (c) 2024 Microsoft Corporation
- License: MIT

Lantas includes an optional image-to-3D bridge (`scripts/trellis_image_to_3d.py`,
`src/lib/trellis.ts`, `src-tauri/src/trellis.rs`) that can call an installation
of Microsoft TRELLIS on the user's own Mac. TRELLIS is not bundled and is not
downloaded by Lantas; the user installs it separately. When installed, the
bridge is used under the MIT terms:

```text
MIT License

Copyright (c) 2024 Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Boring Notch

- Project: Boring Notch — https://github.com/TheBoredTeam/boring.notch
- Copyright (c) 2026 TheBoredTeam and Boring Notch contributors
- License: GNU General Public License v3.0. The full licence text is in
  `vendor/boringnotch/LICENSE`; third-party licences are in
  `vendor/boringnotch/THIRD_PARTY_LICENSES`.

Boring Notch's macOS source is copied into `vendor/boringnotch/`
(commit b7611bbf32c627a3427408fc142486900d71a23f; see `VENDOR.md`), including
its Xcode project and `Package.resolved`. Lantas modifies that copy for this
release, as listed in `vendor/boringnotch/VENDOR.md`: the visible product name
becomes Lantas Notch and the helper bundles as `LantasNotch.app`; the Coucou
tab (`boringNotch/Lantas/CoucouTabView.swift`), the Lantas character
(`LantasMascot.swift`, `LantasMascotData.swift`) and the live state bridge
(`LantasBridge.swift`) are added; the Sparkle update feed is removed. Lantas
builds the project (`scripts/build-boringnotch.sh`), bundles the app inside
`Lantas.app/Contents/Resources/` (`src-tauri/tauri.macos.conf.json`) and runs
it as the notch (`src-tauri/src/boring_notch.rs`, `src-tauri/src/notch.rs`,
`src-tauri/src/lib.rs`). The notch window, hover, gestures, music, calendar,
shelf, HUD, battery and face animation are Boring Notch's own code.

Lantas also ports Boring Notch's settings page to React and shows its sections
in the Lantas settings bar (Settings → Notch):

- `src/lib/notchBoring.ts`, `src/lib/types.ts`, `src/lib/data.ts`,
  `src/lib/store.tsx`: Boring Notch's settings keys, enums, labels and defaults
  (`models/Constants.swift`, `enums/generic.swift`, `BoringViewCoordinator.swift`).
- `src/components/NotchBoringSettings.tsx`, `src/components/NotchSettings.tsx`,
  `src/components/SettingsModal.tsx`, `src/styles-notch-boring.css`: Boring
  Notch's Settings window (`components/Settings/SettingsView.swift`), inside
  Lantas Settings. Values are written into the helper's defaults
  (`theboringteam.boringnotch`) by `notch_boring_apply` so the notch uses them.

Boring Notch is GPL-3.0. The vendored source, the bundled `LantasNotch.app`
(the modified Boring Notch app) and the Lantas files listed above are
distributed under GPL-3.0, not under the Lantas License 1.0. A build that
includes them is a combined work under GPL-3.0: it must be distributed with the
complete corresponding source under GPL-3.0 and must keep these notices. The
Lantas License 1.0 applies only to the parts of Lantas that do not derive from
Boring Notch.

## OpenSkydive

- Project: OpenSkydive — https://github.com/nafisfaysal/OpenSkydive
- Copyright (c) 2026 Nafis Faysal
- License: MIT

Lantas adapts the Live agent architecture, prompts, safety policy, speech
endpointing, annotation layout and planner loop from OpenSkydive:

- `src/lib/live/safety.ts`: `Safety.validateApp`, `Safety.needsReview`,
  `Safety.guide`, the blocked-app list and the review policy
  (`Sources/OpenSkydive/Safety.swift`, `Domain.swift`).
- `src/lib/live/commands.ts`: the spoken fast path `Commands.swift`
  (`parseSpokenCommands`, stop and clear phrases, explicit command grammar).
- `src/lib/live/labels.ts`: scene labels, search keys, label matching and the
  0–1000 grid (`Domain.swift`: `String.searchKey`, `Scene.find`,
  `Scene.descriptionForModel`, `Scene.resolve`).
- `src/lib/live/speech.ts`: `SpeechBoundary`, `classifySpeech`, `speechDelay`,
  the wake word and stop phrases (`SpeechSource.swift`, speech intent and
  session files).
- `src/lib/live/annotations.ts`, `src/lib/live/overlay.ts`,
  `src/components/ScreenOverlay.tsx`: annotation kinds, colours, ring and
  callout layout, fade (`AnnotationLayer.swift`, `AnnotationLayout`, `Theme`).
- `src/lib/live/prompts.ts`: planner system prompt, step schema and mode
  sentences (`Planning.swift`, `Domain.swift`, `Agent.swift`).
- `src/lib/live/session.ts`: the one-step planner loop, direct spoken
  commands, review gate, annotations, repetition guard and `done`/`ask`
  handling (`Agent.swift`, `Session.swift`).
- `src/lib/live/voice.ts`, `src-tauri/src/speech.m`, `src-tauri/src/lib.rs`,
  `src-tauri/build.rs`: dictation events, partial and final results, audio
  levels, on-device recognition when supported (`Voice.swift`,
  `SpeechSource.swift`).
- `src/components/LantasLive.tsx`, `src/styles-notch2.css`,
  `src/styles-live.css`: Live window states, listening orb, review card and
  the Agent/Routines/Activity navigation.
- `src/components/LiveActivity.tsx`: the step trace, timing readout and stats
  layout (`SessionHistory`, `TimingCard`).

```text
MIT License

Copyright (c) 2026 Nafis Faysal

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Opensky

- Project: Opensky — https://github.com/saadkamal/opensky
- Copyright (c) 2026 Saad Kamal and Opensky contributors
- License: MIT

Lantas adapts Opensky's pointing and overlay ideas:

- `src/lib/live/labels.ts`: `matchLabel` (`app/pointing.js`).
- `src/lib/live/annotations.ts`, `src/lib/live/overlay.ts`,
  `src/components/ScreenOverlay.tsx`: annotation overlay shapes and colours
  (`app/overlay.js`, `label.css`).
- `src/lib/live/session.ts`, `src/components/LantasLive.tsx`: planned run
  summaries, quick commands and find-by-name pointing.

OpenSky's entire source tree is also vendored in `vendor/opensky` at commit
`739eccb22c29a7d82c269413a23fc066a8d49128` (main, 0.9.18 plus fixes; MIT; see
`vendor/opensky/VENDOR.md`). Lantas reuses its computer-control pipeline:

- `src/lib/skyLive.ts`: port of OpenSky's Gemini Live pipeline
  (`app/gemini-wire.js` `google()`, `app/gemini.js`, `app/commands.js`,
  `app/realtime.js`), using `gemini-4-live` and `gemini-3.8-live` in Lantas's
  webview. The notch replaces OpenSky's blue bar, its microphone button starts
  Sky voice, and desktop commands typed in the notch or the main chat are sent
  to it; a chat on a Gemini Live model also runs through Sky. Steps run
  through Lantas's native driver. The v0.9.18 `nextLook` rule (no blind click
  after a change) and the tool-turn handling are ported as well.
- `src/lib/desktop.ts`: the local command parser, shortcut chord aliases and
  the `desktop` step schema and validation, adapted from `app/commands.js` and
  `app/shortcuts.js`; the open-wait-press-type flow follows `openLocal` and
  `act` in `app/main.js`. Lantas adds `drag` and `hold` steps, which OpenSky's
  cursor did not have.
- `src/lib/providers.ts` (`fastKeyCheck`): the fast read-only key check from
  `app/connections.js` `checkKey`.
- `src/lib/tools.ts`: the `desktop` tool runs those steps directly, and the
  `computer` tool routes drag and hold to the same native runner.
- `src/lib/screenControl.ts`: Computer control now allows typing, pressing keys
  and clicking without Screen Recording, and opening an app remembers it as
  the target so the next step lands in that app.

```text
MIT License

Copyright (c) 2026 Saad Kamal and Opensky contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

```text
MIT License

Copyright (c) 2026 Dominik Martin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Benson

- Project: Benson — https://github.com/kenveroworks/benson
- Copyright (c) 2026 Kenvero
- License: MIT

The MIT-licensed Benson source is copied into `vendor/benson/` with its
`LICENSE` and `VENDOR.md` (commit 7db3641638b46d0b4b8b736768ed0eaa9414633d):
the macOS Swift app (Sources, Resources, Tests, Package.swift, Package.resolved,
build scripts). Lantas modifies that copy for this
release, as listed in `vendor/benson/VENDOR.md`: the product becomes Lantas Live (`LantasLive.app`,
bundle id `app.lantas.live`), visible strings, menus and settings say Lantas,
the top bars use the talking Lantas mascot (`StatusPillController.swift`,
`LantasMascotView.swift`), the helper has no menu-bar item, popover or
onboarding window of its own, and the update checker points at this repository.
Lantas also adds `LiveSyncConfig.swift`, `LiveSyncRuntime.swift`,
`LiveInstantAnswer.swift`, `LiveNotchBridge.swift` and `LiveCommandRouter.swift`:
the helper reads the model, provider, key, voice, wake word, synced model routes
and custom local commands the user chose in Lantas from
`~/.lantas/live/config.json` (written by `src/lib/liveSync.ts`, command
`live_sync_config`). `KokoroSpeechClient.swift` asks the Lantas app to speak
with its bundled on-device Kokoro voice through `~/.lantas/live/speak.request`
and falls back to the macOS system voice when Lantas is not running.
`NotchCompanion.swift` hides Lantas Live's own top bars while the notch helper
is running so computer control stays inside the notch. `SettingsView.swift` is
rewritten as a shorter Lantas-style panel; helper settings buttons open
Settings → Lantas Live in Lantas.
Lantas builds the app on macOS (`scripts/build-lantas-live.sh`), bundles
`LantasLive.app` inside `Lantas.app/Contents/Resources/`
(`src-tauri/tauri.macos.conf.json`) and starts it on demand from
`src-tauri/src/lantas_live.rs` (command `open_live_window` or the Lantas Live
control in the composer). The voice loop, screen
understanding, command bar, HUD overlay, hands, onboarding and settings are
Benson's own code.

The Lantas Live window is a modified version of Benson and is distributed
under the MIT license below. Its full license text is also bundled inside
`LantasLive.app/Contents/Resources/`.

```text
MIT License

Copyright (c) 2026 Kenvero

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Agent-S

- Project: Agent-S — https://github.com/simular-ai/agent-s
- Copyright: Simular
- License: Apache-2.0

Lantas adapts Agent-S's reflection and worker guidance:

- `src/lib/live/prompts.ts`: `REFLECTION_PROMPT`, `buildReflectionPrompt` and
  `buildAgentSWorkerGuide` (`gui_agents/s3/memory/procedural_memory.py`).
- `src/lib/live/session.ts`: the change check after input steps and the
  reflection call after repeated screens with no visible change.
- `src/lib/sky.ts` (earlier release): the screen fingerprint and step
  batching used by Sky.

Apache-2.0 full text: see "Apache License 2.0" below. Agent-S ships no NOTICE
file in the repository.

## UI-TARS Desktop

- Project: UI-TARS Desktop — https://github.com/bytedance/ui-tars-desktop
- Copyright (c) 2025 Bytedance, Inc. and its affiliates
- License: Apache-2.0

Lantas adapts UI-TARS action spaces and prompts:

- `src/lib/live/prompts.ts`: `UI_TARS_ACTION_SPACES` and `buildUiTarsPrompt`
  (`packages/ui-tars/sdk/src/constants.ts`).
- `src/lib/live/session.ts`: fallback reader for UI-TARS style replies
  (`click(start_box=...)`, `type`, `hotkey`, `scroll`, `drag`, `wait`,
  `finished`, `call_user`), using Lantas's own `sky.ts` parser.
- `src/lib/sky.ts` (earlier release): UI-TARS style action parsing and the
  `sky` screen action; `src/lib/agentRuntime.ts`, `src/lib/tools.ts` and
  `src/lib/screenControl.ts` carry the shared action list.

Apache-2.0 full text: see "Apache License 2.0" below.

## Open Interpreter

- Project: Open Interpreter — https://github.com/openinterpreter/openinterpreter
- Copyright 2025 OpenAI (Open Interpreter is a fork of OpenAI Codex; see its NOTICE below)
- License: Apache-2.0, with the NOTICE reproduced below

Lantas adapts Open Interpreter's harness behavior for the terminal CLI:

- `cli/lantas.mjs`: `/harness [id]`, `--harness <id>` and the prompt profiles
  `native`, `claude-code`, `claude-code-bare`, `zcode`, `kimi-code`,
  `kimi-cli`, `qwen-code`, `deepseek-tui`, `swe-agent` and `minimal`.
  The profile names and purpose follow the Harness Emulation section of
  Open Interpreter's README and harness docs; the prompt wording is written
  for Lantas. The wire-compatibility notes in
  `codex-rs/chat-wire-compat/src/client.rs` (`prompt_cache_key` for Kimi
  harnesses, `reasoning_content` for deepseek-tui) informed what each profile
  targets.
- `cli/lantas.mjs`: automatic harness defaults from the provider, base URL
  and model (Anthropic/Claude to `claude-code`, Kimi/Moonshot to `kimi-code`,
  Qwen/QwQ to `qwen-code`, DeepSeek to `claude-code-bare`), explicit choices
  win. `swe-agent` parses a fenced bash command block, feeds output back as an
  observation and uses a 30 second timeout; `qwen-code` adds a synthetic
  environment setup exchange with date, OS, working folder and a file list;
  `kimi-cli` adds extra guidance. Like Open Interpreter's public runtime,
  Lantas does not shell out to the real external agent CLIs: the tools and
  agent loop stay Lantas's own.

Open Interpreter NOTICE:

```text
OpenAI Codex
Copyright 2025 OpenAI

This project includes code derived from [Ratatui](https://github.com/ratatui/ratatui), licensed under the MIT license.
Copyright (c) 2016-2022 Florian Dehau
Copyright (c) 2023-2025 The Ratatui Developers
```

Apache-2.0 full text: see "Apache License 2.0" below.

## Fazm

- Project: Fazm — https://github.com/m13v/fazm
- Copyright: the repository names no copyright holder and has no LICENSE file
- License: MIT, as stated in the repository README (`## License` → `MIT`)

Lantas adapts Fazm's scheduled routines:

- `src/lib/live/schedule.ts`: `computeNextRun`, `validateSchedule` and
  `describeSchedule` for routine schedules, adapted from
  `Desktop/Sources/Chat/RoutineScheduler.swift` and the Routines UI, plus
  `parseRoutinePhrase` for spoken or typed routine requests in the Routines
  and `acp-bridge` style.
- `src/lib/live/routines.ts`: the routine store, catch-up-once scheduler,
  one-run-at-a-time guard, recent run history with `ok`, `error`, `paused` and
  `running` states, persistence, and the per-routine ask-first pause behavior
  (`CronJobStore.swift`, `RoutineScheduler.swift`, `acp-bridge/src/schedule.mjs`
  and `cron-runner.mjs`).
- `src/components/LiveRoutines.tsx`, `src/components/LantasLive.tsx`,
  `src/lib/live/session.ts`: the routines pane
  with Run now, Edit, Delete, enable switch, schedule presets and next-run
  preview, the Agent/Routines/Activity views, routine creation from the Live
  box, and the in-app scheduler start.

README license statement:

```text
## Obscura

- Project: Obscura — https://github.com/h4ckf0r0day/obscura
- License: Apache License 2.0 (see `## Apache License 2.0` below)
- Copyright: the Obscura contributors (h4ckf0r0day and contributors)

Obscura is a headless browser engine for AI agents. Lantas uses its command
line (`obscura fetch <url> --dump markdown|text|links|html`) to read and
research web pages quickly without starting Chromium (`src/lib/obscura.ts`).
Release archives are downloaded by the desktop build workflow into
`src-tauri/resources/obscura/` (bundled as `Resources/obscura/` in the app) and
on first use into `~/.lantas/bin/` when the bundle does not carry the binary.
Lantas ships the unmodified Obscura binary as a separate executable and calls
it as a tool; no Obscura source is modified.

## Liquid Orb

- Project: Liquid Orb Editor — https://aiuxplayground.com/inspirations/liquid-orb-editor
- Source: LerSent001/orb — https://github.com/LerSent001/orb
- License: MIT License
- Copyright: LerSent001 and the orb contributors

The glass orb shown in the Lantas Notch AI panel is derived from the SwiftUI and
Metal export of the Liquid Orb Editor: the Metal shader (`LiquidOrbShader.metal`
in `vendor/boringnotch/boringNotch/Lantas/`) and the SwiftUI host
(`LiquidOrbView.swift`) are adapted from its generated SwiftUI/Metal output,
with Lantas colors and a smaller parameter set. Configurations used by Lantas
are its own.

```
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## License

MIT
```

MIT terms as published by the project (no copyright line is present in the
source repository):

```text
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## thinking-orbs

- Project: thinking-orbs — https://github.com/Jakubantalik/thinking-orbs
- Copyright (c) 2026 Jakub Antalik
- License: MIT (source vendored in `vendor/thinking-orbs`)

The dotted thinking orb in Lantas Notch is a SwiftUI port of the upstream
geometry engine and presets
(`vendor/boringnotch/boringNotch/Lantas/LantasThinkingOrbView.swift`). The
upstream canvas library is kept as copied. No upstream file was changed.

```
MIT License

Copyright (c) 2026 Jakub Antalik

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## DigUp

- Project: DigUp — https://github.com/ARahim3/DigUp
- Copyright (c) 2026 Abdur Rahim
- License: MIT (source vendored in `vendor/digup`)

Lantas drives DigUp's own command-line tool for on-device semantic file search
(`src/lib/digup.ts`, the `digup` tool, and the file-search fallback in
`src/lib/tools.ts`). The upstream sources are kept as copied. When the helper
is not installed, Lantas downloads the official macOS release DMG from the
DigUp GitHub releases and runs the helper it contains; nothing is modified.

```
MIT License

Copyright (c) 2026 Abdur Rahim

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Coucou

- Project: Coucou — https://github.com/Louis-CFM/coucou
- Copyright (c) 2026 Louis Raillé
- License: MIT (source code)

Coucou's notch source files are copied into `vendor/coucou/notch/` (commit
976f5fbbc9637c484beb33d29444079bc4a521af; see `vendor/coucou/VENDOR.md`) with
Coucou's MIT licence and asset notice. The Coucou tab in the notch helper
(`vendor/boringnotch/boringNotch/Lantas/CoucouTabView.swift`) follows Coucou's
notch overview: the agent card with live steps and the changed-file diff card,
with the step names and layout taken from that source. Lantas also keeps the
earlier React port of the overview in the repository history.

No Coucou image, icon, sound or character asset is copied. The character in
the Coucou tab and the welcome screen is Lantas's own mascot
(`vendor/boringnotch/boringNotch/Lantas/LantasMascot.swift` and
`LantasMascotData.swift`, generated from `src/lib/mascot.ts`).

Lantas adapts the AppKit drag destination from
`NotchBuddy/Sources/App/FileDropView.swift` (`FileDropNSView`) and the island
window setup from `NotchBuddy/Sources/App/IslandWindowController.swift`
(`IslandPanel`, the `mainMenu + 3` window level, the Space collection
behaviour and the drag handling) in `src-tauri/src/media.m`,
`src-tauri/src/lib.rs` and `src-tauri/src/notch.rs`.

No Coucou name, Mochi character, icon, sound or other asset is used. Those
assets are reserved by Coucou's `LICENSE-ASSETS.md` and remain the property of
Louis Raillé.

```text
MIT License

Copyright (c) 2026 Louis Raillé

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Apache License 2.0

Applies to Agent-S, UI-TARS Desktop and Open Interpreter (as reproduced in
each project's LICENSE file):

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

1.  Definitions.

    "License" shall mean the terms and conditions for use, reproduction,
    and distribution as defined by Sections 1 through 9 of this document.

    "Licensor" shall mean the copyright owner or entity authorized by
    the copyright owner that is granting the License.

    "Legal Entity" shall mean the union of the acting entity and all
    other entities that control, are controlled by, or are under common
    control with that entity. For the purposes of this definition,
    "control" means (i) the power, direct or indirect, to cause the
    direction or management of such entity, whether by contract or
    otherwise, or (ii) ownership of fifty percent (50%) or more of the
    outstanding shares, or (iii) beneficial ownership of such entity.

    "You" (or "Your") shall mean an individual or Legal Entity
    exercising permissions granted by this License.

    "Source" form shall mean the preferred form for making modifications,
    including but not limited to software source code, documentation
    source, and configuration files.

    "Object" form shall mean any form resulting from mechanical
    transformation or translation of a Source form, including but
    not limited to compiled object code, generated documentation,
    and conversions to other media types.

    "Work" shall mean the work of authorship, whether in Source or
    Object form, made available under the License, as indicated by a
    copyright notice that is included in or attached to the work
    (an example is provided in the Appendix below).

    "Derivative Works" shall mean any work, whether in Source or Object
    form, that is based on (or derived from) the Work and for which the
    editorial revisions, annotations, elaborations, or other modifications
    represent, as a whole, an original work of authorship. For the purposes
    of this License, Derivative Works shall not include works that remain
    separable from, or merely link (or bind by name) to the interfaces of,
    the Work and Derivative Works thereof.

    "Contribution" shall mean any work of authorship, including
    the original version of the Work and any modifications or additions
    to that Work or Derivative Works thereof, that is intentionally
    submitted to Licensor for inclusion in the Work by the copyright owner
    or by an individual or Legal Entity authorized to submit on behalf of
    the copyright owner. For the purposes of this definition, "submitted"
    means any form of electronic, verbal, or written communication sent
    to the Licensor or its representatives, including but not limited to
    communication on electronic mailing lists, source code control systems,
    and issue tracking systems that are managed by, or on behalf of, the
    Licensor for the purpose of discussing and improving the Work, but
    excluding communication that is conspicuously marked or otherwise
    designated in writing by the copyright owner as "Not a Contribution."

    "Contributor" shall mean Licensor and any individual or Legal Entity
    on behalf of whom a Contribution has been received by Licensor and
    subsequently incorporated within the Work.

2.  Grant of Copyright License. Subject to the terms and conditions of
    this License, each Contributor hereby grants to You a perpetual,
    worldwide, non-exclusive, no-charge, royalty-free, irrevocable
    copyright license to reproduce, prepare Derivative Works of,
    publicly display, publicly perform, sublicense, and distribute the
    Work and such Derivative Works in Source or Object form.

3.  Grant of Patent License. Subject to the terms and conditions of
    this License, each Contributor hereby grants to You a perpetual,
    worldwide, non-exclusive, no-charge, royalty-free, irrevocable
    (except as stated in this section) patent license to make, have made,
    use, offer to sell, sell, import, and otherwise transfer the Work,
    where such license applies only to those patent claims licensable
    by such Contributor that are necessarily infringed by their
    Contribution(s) alone or by combination of their Contribution(s)
    with the Work to which such Contribution(s) was submitted. If You
    institute patent litigation against any entity (including a
    cross-claim or counterclaim in a lawsuit) alleging that the Work
    or a Contribution incorporated within the Work constitutes direct
    or contributory patent infringement, then any patent licenses
    granted to You under this License for that Work shall terminate
    as of the date such litigation is filed.

4.  Redistribution. You may reproduce and distribute copies of the
    Work or Derivative Works thereof in any medium, with or without
    modifications, and in Source or Object form, provided that You
    meet the following conditions:

    (a) You must give any other recipients of the Work or
    Derivative Works a copy of this License; and

    (b) You must cause any modified files to carry prominent notices
    stating that You changed the files; and

    (c) You must retain, in the Source form of any Derivative Works
    that You distribute, all copyright, patent, trademark, and
    attribution notices from the Source form of the Work,
    excluding those notices that do not pertain to any part of
    the Derivative Works; and

    (d) If the Work includes a "NOTICE" text file as part of its
    distribution, then any Derivative Works that You distribute must
    include a readable copy of the attribution notices contained
    within such NOTICE file, excluding those notices that do not
    pertain to any part of the Derivative Works, in at least one
    of the following places: within a NOTICE text file distributed
    as part of the Derivative Works; within the Source form or
    documentation, if provided along with the Derivative Works; or,
    within a display generated by the Derivative Works, if and
    wherever such third-party notices normally appear. The contents
    of the NOTICE file are for informational purposes only and
    do not modify the License. You may add Your own attribution
    notices within Derivative Works that You distribute, alongside
    or as an addendum to the NOTICE text from the Work, provided
    that such additional attribution notices cannot be construed
    as modifying the License.

    You may add Your own copyright statement to Your modifications and
    may provide additional or different license terms and conditions
    for use, reproduction, or distribution of Your modifications, or
    for any such Derivative Works as a whole, provided Your use,
    reproduction, and distribution of the Work otherwise complies with
    the conditions stated in this License.

5.  Submission of Contributions. Unless You explicitly state otherwise,
    any Contribution intentionally submitted for inclusion in the Work
    by You to the Licensor shall be under the terms and conditions of
    this License, without any additional terms or conditions.
    Notwithstanding the above, nothing herein shall supersede or modify
    the terms of any separate license agreement you may have executed
    with Licensor regarding such Contributions.

6.  Trademarks. This License does not grant permission to use the trade
    names, trademarks, service marks, or product names of the Licensor,
    except as required for reasonable and customary use in describing the
    origin of the Work and reproducing the content of the NOTICE file.

7.  Disclaimer of Warranty. Unless required by applicable law or
    agreed to in writing, Licensor provides the Work (and each
    Contributor provides its Contributions) on an "AS IS" BASIS,
    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
    implied, including, without limitation, any warranties or conditions
    of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
    PARTICULAR PURPOSE. You are solely responsible for determining the
    appropriateness of using or redistributing the Work and assume any
    risks associated with Your exercise of permissions under this License.

8.  Limitation of Liability. In no event and under no legal theory,
    whether in tort (including negligence), contract, or otherwise,
    unless required by applicable law (such as deliberate and grossly
    negligent acts) or agreed to in writing, shall any Contributor be
    liable to You for damages, including any direct, indirect, special,
    incidental, or consequential damages of any character arising as a
    result of this License or out of the use or inability to use the
    Work (including but not limited to damages for loss of goodwill,
    work stoppage, computer failure or malfunction, or any and all
    other commercial damages or losses), even if such Contributor
    has been advised of the possibility of such damages.

9.  Accepting Warranty or Additional Liability. While redistributing
    the Work or Derivative Works thereof, You may choose to offer,
    and charge a fee for, acceptance of support, warranty, indemnity,
    or other liability obligations and/or rights consistent with this
    License. However, in accepting such obligations, You may act only
    on Your own behalf and on Your sole responsibility, not on behalf
    of any other Contributor, and only if You agree to indemnify,
    defend, and hold each Contributor harmless for any liability
    incurred by, or claims asserted against, such Contributor by reason
    of your accepting any such warranty or additional liability.

END OF TERMS AND CONDITIONS

APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

Copyright 2025 OpenAI

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

## OpenUI Intelligent UI

- Project: open-intelligent-ui — https://github.com/thesysdev/open-intelligent-ui
- Upstream: OpenUI — https://github.com/thesysdev/openui
- Copyright (c) 2011-2024 Thesys Inc.
- License: MIT

Lantas draws rich chat answers with the OpenUI component library
(`@openuidev/react-lang` 1.1.1, `@openuidev/intelligent-ui-library` 0.0.1,
`@openuidev/react-components` 0.0.3 and `@openuidev/lang-core` 1.1.1; all
MIT). The files in `src/lib/intelligent/` are adapted from
open-intelligent-ui: `library.ts` adds SearchImage, Map, MapMarker and
CopyToClipboard to the upstream library; `prompt-options.ts` leaves out the
demo and dashboard prompts; `system-prompt.generated.txt` is generated from
that library with `@openuidev/cli`; `components/search-image.tsx` finds its
photos through the Wikipedia and Wikimedia Commons APIs instead of the
upstream API routes; `map/` draws the map with MapLibre GL and OpenFreeMap
tiles and finds road routes through the public OSRM demo server;
`theme.css` holds the upstream design tokens with explicit light and dark
values. The remaining chart, table, form and layout components are used as
installed from the packages above.

```
MIT License

Copyright (c) 2011-2024 Thesys Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

MapLibre GL is BSD-3-Clause, Copyright (c) 2023, MapLibre contributors.
lucide-react is ISC, Copyright (c) for portions of Lucide are held by Cole
Bemis 2013-2023 as part of Feather (MIT); all other copyright (c) for Lucide
are held by Lucide Contributors 2025. Map tiles come from OpenFreeMap
(OpenMapTiles schema, map data from OpenStreetMap contributors under ODbL).
Road routes come from the public OSRM demo server. Photos and their
thumbnails come from Wikipedia and Wikimedia Commons under their own
licenses.

## assistant-ui chat components

- Project: assistant-ui — https://github.com/assistant-ui/assistant-ui
- Copyright (c) 2026 AgentbaseAI Inc.
- License: MIT

Lantas renders its chat cards, forms and composer pieces with assistant-ui
(MIT): `@assistant-ui/react` 0.16.0, `@assistant-ui/react-markdown` 0.14.31,
`@assistant-ui/react-mcp` 0.1.33, `@assistant-ui/generative-ui` 0.0.20,
`@assistant-ui/store` 0.3.26 and `tw-shimmer` 0.4.16. The files under
`src/components/assistant-ui/` come from the assistant-ui registry (MIT);
`assistant-ui.css` maps the Tailwind theme tokens to Lantas colours;
`src/lib/assistant-ui/` connects the starter suggestions and the MCP
settings to Lantas.

```
MIT License

Copyright (c) 2026 AgentbaseAI Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Supporting chat UI libraries used with assistant-ui:

- radix-ui 1.10.1 (MIT, Copyright (c) 2022 WorkOS) — https://github.com/radix-ui/primitives
- cmdk 1.1.1 (MIT, Copyright (c) 2022 Paco Coursey) — https://github.com/pacocoursey/cmdk
- katex 0.16.11 (MIT, Copyright (c) 2013-2020 Khan Academy and other contributors) — https://github.com/KaTeX/KaTeX
- remark-gfm 4.0.1, remark-math 6.0.0, rehype-katex 7.0.1 (MIT, Copyright (c) Titus Wormer) — https://github.com/remarkjs
- react-markdown 10.1.0 (MIT, Copyright (c) Espen Hovlandsdal) — https://github.com/remarkjs/react-markdown
- zustand 5.1.1 (MIT, Copyright (c) 2019 Paul Henschel) — https://github.com/pmndrs/zustand
- clsx 2.1.1 (MIT, Copyright (c) Luke Edwards) — https://github.com/lukeed/clsx
- tailwind-merge 3.7.3 (MIT, Copyright (c) 2021 Dany Castillo) — https://github.com/dcastil/tailwind-merge
- tailwindcss 4.3.5 and @tailwindcss/postcss 4.3.5 (MIT, Copyright (c) Tailwind Labs, Inc.) — https://github.com/tailwindlabs/tailwindcss
- tw-animate-css 1.5.0 (MIT, Copyright (c) 2025 Wombosvideo) — https://github.com/Wombosvideo/tw-animate-css
- cn 0.5.2 (MIT, Copyright (c) 2026 shadcn) — https://github.com/shadcn-ui/cn
- class-variance-authority 0.7.1 (Apache-2.0, Copyright (c) Joe Bell) — https://github.com/joe-bell/cva

Each package keeps its own licence text in `node_modules/<package>/LICENSE`.
