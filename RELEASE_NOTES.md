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
