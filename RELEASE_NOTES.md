Lantas 1.34.0
Kokoro that runs on your computer, simpler voices and models, clipboard history, and a Lantas Live that hears and shows what you say.

Kokoro with kokoro-onnx
- Kokoro now runs on your computer through kokoro-onnx (thewh1teagle/kokoro-onnx), not inside the webview. Settings > Voice has one Install button. It makes a Python environment in ~/.lantas/kokoro, installs kokoro-onnx, downloads the model files once (about 150 MB), and starts a local server on 127.0.0.1:8790.
- Lantas plays Kokoro speech through the system audio output. Settings > Voice shows the install progress and the current state.

Voices and models, simpler
- Settings > Voice has three engines: Kokoro, OpenAI-compatible API and System. The extra custom voice tabs are gone. The API card has Server URL, Model, Voice, API key and Speed, and works with Qwen3-TTS or any OpenAI-compatible speech server.
- Settings > Models has a Models by task section: Chat, Notch chat, Lantas Live, Browser, Routines and Subagent each can use their own provider and model.
- The custom model provider is named OpenAI-compatible API and accepts any compatible endpoint, model and key.

Notch and Lantas Live
- Start Lantas Live from the notch with the Start Lantas Live button.
- Highlight text in any app, then give a Lantas Live command. The selected text is sent as the reference.
- The notch shows the words you say while you speak, then the final transcript. Listening appears only when speech is active.
- Lantas Live voices: Kokoro, a custom OpenAI-compatible voice from Voice settings, or the system voice.
- Local models no longer answer with the start of the system prompt. Lantas retries without tools and shows a clear error if the model still echoes.

Computer control, documents and 3D models
- Ask Lantas to open a folder or find a folder. It checks common folders first, then Spotlight, opens it in Finder, and shows Searching in Finder and Opening in Finder steps.
- PDF delivery and STL builds work again: document delivery is no longer blocked by the file permission gate, local OpenSCAD is allowed in every agent mode, and a SCAD reply without a tool call is compiled to an STL automatically.
- Thinking loops stop: a repeated reply with no tool call ends the turn, missing deliver and model3d calls share one nudge limit, and a reasoning-only reply shows a message.
- Routines catch up one missed run after start, unless a manual run already covered the slot.

Clipboard history
- A new Clipboard page in the sidebar keeps the last 80 text clips. Copy a clip again, remove one, clear all, or search.

Notes
- The Kokoro helper needs Python 3.10 to 3.13 on the computer. If Python is missing, the Voice page shows the error and the system voice still works.
- Computer control and screen reading need Screen Recording and Accessibility in System Settings > Privacy & Security. Lantas Live and the notch helper need macOS 14 or newer.
- Builds are not notarized yet: macOS asks once in System Settings > Privacy & Security, Windows asks once under More info > Run anyway.
- The developer download page is https://lantas-download.vercel.app.

Lantas 1.33.0
Routines, your own Qwen3-TTS voices, a cleaner PDF viewer, and computer control that opens apps for you.

Routines and automations
- A new Routines page sits in the sidebar. Write a prompt, pick a schedule (every day, weekdays, every hour, every 15 minutes or any cron rule), and Lantas runs it in its own chat thread.
- Run now, pause or resume, edit, or delete a routine. Every routine keeps a run history with status, duration, a summary and a button that opens the chat thread.
- Start from a template: Morning brief, Inbox check, Monitor the web or Weekly review. The scheduler checks every 30 seconds while Lantas is open.

Your own voices with Qwen3-TTS
- Settings > Voice has a third engine: Custom voice. Add any OpenAI-compatible speech server, with one-click presets for Qwen3-TTS CustomVoice, VoiceDesign and Base voice cloning (vLLM-Omni, SGLang or Libre WebUI).
- Set the name, server URL, model, speaker, language, style instructions, reference audio and transcript, API key and speed. Pick the voice, or press Play sample to test it.
- If the custom server fails, Lantas speaks with the system voice and shows the reason. Kokoro stays the built-in offline voice.

A cleaner PDF viewer
- PDFs in the Workbench open in a document viewer: page back and forward, page number and total, zoom and fit width, search with match count and highlight, download and full screen.
- Pages sit as continuous cards, render as you scroll and keep a selectable text layer, so quoting text into the composer still works.

Chat and voice
- New output no longer pulls you to the bottom while you read older messages. A Jump to latest button appears above the composer; at the bottom the thread follows the reply.
- Follow-ups typed while Lantas works queue as Next: ... and send when the turn ends.
- Hold Control+Option or Control+Space, or say "Hey Lantas": the notch opens on one simple live strip with a turning magnifier while it searches or browses, up to three steps, and the reply.
- Lantas Live writes its steps to the notch while it works, and an extra modifier cancels a held talk key without starting a turn.

Computer control, browser, OpenCode and connected apps
- The screen tool opens apps, focuses windows, clicks, types, fills fields, scrolls, drags and reads the accessibility tree. Opening an app or a file needs no screen permission; acting needs Computer control on.
- The browser tool reads pages as text with read_all, finds text, clicks by number or position, types, scrolls, waits and takes screenshots, in Lantas's own browser or through the Chrome bridge.
- OpenCode on this Mac is a provider: install the CLI, sign in once with opencode auth login, and its models run through the local OpenCode server with no second key. The opencode.ai gateway works with a paid key.
- Sign in with Composio connects apps through your personal key; the Marketplace covers MCP servers and skills.

Code without an IDE, GitHub and CLI
- Read several files in one call, apply several replacements in order, list folders, and patch files with apply_patch for one or many files. A cut-off rewrite of an existing file is refused.
- Connect GitHub from the GitHub tab with gh auth login or a token. Clone a repository into ~/Lantas/<name>, auto-commit and push build turns to a lantas/<slug> branch, and open pull requests from the same card.
- HTML files open in the Workbench with live preview. The terminal agent gets the same tools, approval prompts and editing rules.

Notes
- Computer control and screen reading need Screen Recording and Accessibility in System Settings > Privacy & Security. Lantas Live and the notch helper need macOS 14 or newer.
- Builds are not notarized yet: macOS asks once in System Settings > Privacy & Security, Windows asks once under More info > Run anyway.
- Custom voices need your own Qwen3-TTS or compatible server. Start one with: vllm serve Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice --omni --port 8000, then use http://localhost:8000/v1/audio/speech in Settings > Voice.
- The developer download page is https://lantas-download.vercel.app.

Lantas 1.32.0
A VoiceOS-style notch, a fixed local model in Lantas Live, and Kokoro that loads offline.

The notch, rebuilt for voice
- The Lantas tab of Lantas Notch now feels like VoiceOS: an animated blue voice orb, one field with Agent, Ask, Dictate and Edit modes, and suggestion chips for writing an email, finding a file, reading your screen and rewriting text.
- The live transcript and the streaming reply show inside the notch. A safety check appears as a card with Approve and Cancel, and an error shows its real message.
- Point & Ask: turn on Point and a blue trail follows your cursor. Ask about what you point at, and Lantas gets your cursor position with the question.
- The collapsed notch shows animated waveform bars with the current phase.
- The separate top bar is gone. Hotkeys, the mic button and commands open the notch Live tab instead. A heartbeat lets Lantas Live know the notch helper is running.
- The Activity tab shows running sessions, steps and file diffs, with a blue active tab.

Speech and Lantas Live
- Lantas Live local models no longer stop with "Lantas Local had a server error". Text-only models no longer receive screenshots, and a rejected request is retried with a simpler body: relaxed tool choice and thinking, then no images, then no tools. Local context is now 16K.
- Kokoro loads from the files inside the app, including the WebAssembly runtime and voice files. This works offline and without a request to Hugging Face. When Kokoro fails, Voice settings shows the real error.
- Spoken replies in Lantas Live arrive sooner: the speech bridge and Kokoro speech reply check more often.
- Lantas mascot talking looks natural: slower mouth steps and a smooth head bob.

Documents and Workbench
- Ask for a PDF and get a PDF: documents are delivered without a hidden permission prompt, and the Workbench opens by itself when a document arrives.
- The Workbench side panel is resizable. Drag its left edge, double-click the edge to reset, or press the full-screen button. Esc returns to the normal view.
- 3D model creation still works as before.

Local models
- Settings > Local models shows a live performance card while a model runs: generation speed in tokens per second, prompt speed, memory, CPU, context cache use, active requests and uptime.
- llama-server now runs with metrics enabled, so these numbers come from the engine itself.

Cleaner settings and chat
- Settings uses flat solid panels, inputs, buttons, tabs and toggles. The liquid glass look is gone.
- The chat text box no longer has the Computer control button or the extra Settings gear.

Notes
- The Darian voice binaries are not part of the source. Voices that need them fall back to the macOS system voice; Kokoro is the on-device voice in Lantas.
- Lantas Live needs macOS 14 (Sonoma) or newer. Lantas still runs on macOS 11.
