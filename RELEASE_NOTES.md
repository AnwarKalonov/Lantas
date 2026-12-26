Lantas 1.45.0
Lantas talks and acts on the desktop with Sky, drags and holds, and lets the AI manage the app.

Sky voice and desktop control
- The notch has a microphone button that starts Sky voice, a Gemini Live session that listens, talks back, sees the screen and runs desktop steps.
- Sky is a port of OpenSky's Gemini Live pipeline (OpenSky 0.9.17 is vendored in vendor/opensky). It uses gemini-4-live, then gemini-3.8-live, with 16 kHz audio in, 24 kHz audio out, 1 fps screen frames, live transcription and reconnect on a drop.
- A desktop command typed in the main chat also runs through Sky. The notch opens, the transcript and steps appear in both threads, and Stop stops it.
- The desktop step runner and the computer tool now support drag and hold.

The AI can manage Lantas
- The model can list, create, rename, open and delete chats; list, create and delete projects; read or change permissions; manage MCP servers; and open settings panels. It refuses to delete the running chat.
- The notch chat now receives your connected MCP servers.

Notch slide and pixel Hello
- The notch slides down from the top edge to open and rises back up to close. Reduce Motion keeps a fade.
- The first-run Hello types letter by letter in a 5x7 pixel font. Boring Notch's own onboarding window is no longer shown.

Voice, keys and errors
- The microphone is cancelled while Lantas or Sky speaks, waits 480 ms after speech and drops recognized text that repeats the last reply.
- OpenCode's free-limit error is short and says the key is fine. Testing a provider key sends one read-only request with a 10 s deadline and clear messages for 401, 402, 403, 404, 429 and 5xx.

Notes
- Sky needs a Google AI Studio key and Computer control on.
- Sky ports OpenSky's Gemini Live desktop-control path. Its Electron shell, browser extension, coach and updater are not included.
- Sky voice, audio playback and native drag and hold still need a check on a real Mac.
