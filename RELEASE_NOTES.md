Lantas 1.31.0
Faster answers, local models in the app, and a notch that does the work.

Kokoro on your Mac
- Kokoro-82M now ships inside Lantas with 28 English voices and its ONNX runtime. No API key, no first-use download and no network request.
- Lantas Live speaks through the Lantas app's on-device Kokoro voice. If Lantas is closed it falls back to the macOS voice. Stop or talk over it and the voice stops.

More API providers
- Settings > Providers now has 22 providers, including NVIDIA NIM, xAI, DeepSeek, Mistral, Together, Fireworks, Cerebras, SambaNova, Perplexity, Moonshot and GitHub Models.
- Search providers or tap a quick chip. Custom endpoints and every new provider host work in the desktop app.

Instant time and date
- Ask for the time, date or day of the week in Lantas, the notch or Lantas Live. The answer comes from your Mac at once, with no model call.

Lantas Local
- Settings > Local models reads your computer's memory and GPU, shows which models fit and how fast they should feel, and lets you download, run and delete models with one click.
- Lantas installs the llama.cpp engine when you ask, then runs the model only on this computer at 127.0.0.1:1337. The model picker and Lantas Live use it too.

Voice control in the notch
- The Lantas tab of Lantas Notch has a live panel: computer control on/off, the synced model picker, a command field, status and voice.
- Turn computer control on and it lives in your collapsed notch with a compact status. Lantas Live's separate top bars stay hidden while the notch helper is running.
- Pick a model in the notch and Lantas, Settings and Lantas Live all switch to it.

Live documents
- PDFs open in a live editor where every block is yours to change: fonts, size, colour, bold, italic, alignment, add, delete and reorder, with a live PDF preview beside it.
- Save PDF builds the latest edits first, and justify, table alignment and inline styling now match the editor.

Memory and fixes
- Chat history sends the whole thread up to a large limit. The summary covers exactly the older turns that did not fit, and local models get an 8K context window.
- 3D model creation with OpenSCAD is allowed again in every agent, even after saved permission rules.
- Settings > About has Erase everything: all chats, settings, keys, models, voice caches, helper files and Lantas Live Keychain entries are removed, and the app restarts like a fresh install.

Notes
- The bundled Kokoro files add about 125 MB to the download.
- Lantas Local downloads the llama.cpp engine and models only when you press Install or Download, and stores them in ~/.lantas.
- Lantas Live needs macOS 14 (Sonoma) or newer. Lantas still runs on macOS 11.

Lantas 1.30.0 (previous)
A calmer welcome, real voices, a live side studio and 3D models.
Compare is /compare
- Type /compare in the composer to compare two models side by side. The Compare button is gone.
A new welcome
- The first-run intro is a short animated 3D scene, then permissions, API keys, Composio and a tour of Lantas.
- Permissions have Allow and Test buttons; keys and Composio save right on the page. Next and Skip always work.
- Existing users see the intro once after updating. Run it again from Settings > About.
Voices with Kokoro
- Settings > Voice now speaks with Kokoro-82M and 28 English voices, with a Play sample button. The model downloads once and stays cached on your Mac.
- The engine switch keeps the system voices for offline use. Lantas Live uses the macOS voice by default, or the Kokoro voice you pick when a local Kokoro bridge is running.
Lantas Live, simpler
- The top bar shows only the Lantas mascot, and it talks while Lantas speaks.
- No menu-bar icon, no helper popover and no API-key setup window in Lantas Live. Its settings live in Lantas: Settings > Lantas Live, or the small gear in the composer.
- Set the wake word, voice and instant commands there: say a phrase to open an app, open a link or run a Shortcut. These run before the model, so they cost no tokens.
- Lantas Live picks up changes from Lantas without a restart.
Notch and Coucou fixes
- Settings buttons in Lantas Notch now open Lantas on the Notch page instead of showing a permission error.
- Coucou shows running Lantas sessions, steps and diffs again, and Open Lantas works.
A live side studio
- Files, downloads and 3D models open on the right: HTML preview, Markdown, code with line numbers, PDF pages, Word/Excel/PowerPoint, ZIP, images and STL.
- Edit HTML, Markdown/PDF, SVG, OpenSCAD and ZIP files in the panel and watch the file rebuild live. Save or download the new version.
- Select text in a preview or editor and choose Ask Lantas about this to add it to your message as context.
- Code files in your workspace stay in step with VS Code and other tools, save back to disk, and open in VS Code from the panel.
3D models
- Ask Lantas for a 3D model or an OpenSCAD shape. It writes the .scad file, builds an STL in the app with OpenSCAD and shows it in the Workbench viewer.
- If you installed Microsoft TRELLIS on your Mac, Lantas can also turn an image into a 3D model.
Smaller fixes
- Screen and file checks no longer block read-only look, view and inspect actions by mistake, and a real block names the file or app that was blocked.
- Settings groups remember whether they are open, and the long General, Voice and Lantas Live pages have foldable blocks.
- Settings has a cleaner glass look.
Notes
- The Kokoro voices download the model on first use and need a network connection for that first download.
- Lantas Live needs a local Kokoro bridge (LANTAS_KOKORO_URL, default http://127.0.0.1:8765/tts) for neural speech; without one it uses the system voice.
- OpenSCAD is built into Lantas. TRELLIS is not installed by Lantas, and needs an NVIDIA CUDA setup to run.
- Lantas Live needs macOS 14 (Sonoma) or newer. Lantas still runs on macOS 11.
