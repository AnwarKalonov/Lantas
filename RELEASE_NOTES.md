Lantas 1.37.0
The notch AI and the main chat act by asking, the NIM image error is gone, routines run, and Lantas Live speaks with one voice.

The notch and the main chat act by asking
- The notch chat runs the full tool loop with the same tools as the main chat: open apps, see and control the screen and apps, read and write files, make and edit PDFs, make slide decks, documents, spreadsheets, images and 3D models, run sandbox commands, use the browser and the terminal.
- A bare action object such as {"action":"see","app":"TextEdit"} or {"action":"list","path":"~/lantas"} now runs instead of printing as JSON. The same goes for glued tool names like app_bridge {…} and for several bare actions in one reply.
- Terminal run, sandbox run, file read, write and edit, PDF info and edits, and browser steps go to the right tool.
- "Make a slideshow on dogs" builds and delivers a real .pptx file in the main chat and in the notch. A delivered file from the notch is also saved in ~/Downloads.
- A successful deliver no longer triggers a second deliver step or a second final answer.

NVIDIA NIM and other text-only models
- Images are dropped before the request when the model cannot see them, including NVIDIA NIM without multimodal processing.
- If a cloud provider still rejects an image, Lantas retries the same request once without images.
- The Swift helper uses the same rule for its own requests.

Routines
- A routine due at startup no longer stops with "Stopped before anything streamed." when the app mounts twice.
- Background routines use only the permissions you already granted and never wait for an approval card. They may extend their own step limit twice.
- A routine that fails is marked failed, and its next run time is set again.

Lantas Live speaks once
- Old Benson helpers and Lantas Live copies at another path are stopped when Lantas starts and when Lantas Live starts.
- The helper no longer repeats a sentence in the system voice after the Lantas app already took it.
- Kokoro playback waits up to 180 s for a long sentence instead of 45 s.

Notes
- macOS has Apple silicon (arm64) and Intel (x64) downloads; Windows x64 and Linux x64 (AppImage and .deb) are also built.
- The desktop build is needed for computer control, the notch tools and Lantas Live. The browser build still shows the interface.
- Builds are not notarized yet: macOS asks once in System Settings > Privacy & Security, Windows asks under More info > Run anyway.
