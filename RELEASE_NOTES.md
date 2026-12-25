Lantas 1.41.0
Reliable app control, OpenCode 2 support and a notch that hides in chosen apps.

App control
- "Open text editor on the device, create a new file, and tpye dog on it" runs locally: open TextEdit, Cmd+N, type dog. No model call, no long wait.
- The local parser ignores filler words (on the device, on my Mac, for me), common verb typos (tpye, creat, mkae, opne) and trailing place words ("type dog on it" types dog).
- After opening an app, Lantas waits until the app is in front and has a window (up to 7 seconds) before it presses a key or types, then raises the same app again before keys or text if focus moved.
- The local fast path opens apps even with Computer control off. Key presses, typing, clicks and scrolling still need Computer control and Accessibility permission.

OpenCode
- Works with OpenCode 2 servers: /api/session, /api/session/:id/prompt and message polling, with HTTP Basic auth (user opencode).
- Lantas starts its own OpenCode server with a fresh random password on every launch.
- OpenCode 1 servers keep working. A server that asks for a password gives a clear message instead of "405 Method Not Allowed".

Notch
- Settings > Notch > General > Hide in apps: a switch and an app picker.
- While a chosen app is in front, the notch is not shown: the window is transparent, ignores clicks and does not block the app below.
- Move the pointer to the top edge of the screen, centered on the notch, to bring it back. It stays while the pointer is on the notch and hides again after the pointer leaves.
- Approvals, questions and finished turns pop a bubble under the closed notch, also while the notch is hidden for the app in front. Tap the bubble to open Lantas. A waiting Lantas Live confirmation or error shows the notch too.

Notes
- macOS has Apple silicon (arm64) and Intel (x64) downloads; Windows x64 and Linux x64 (AppImage and .deb) are also built.
- Builds are not notarized yet: macOS asks once in System Settings > Privacy & Security, Windows asks under More info > Run anyway.
- Computer control needs Accessibility permission. Screen Recording is only needed to look at the screen.
- The desktop build is needed for computer control, the notch tools and Lantas Live. The browser build still shows the interface.
