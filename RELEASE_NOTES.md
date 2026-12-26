Lantas 1.42.0
Faster desktop and browser commands, working OpenCode free models, a cleaner notch and a truthful browser preview.

Desktop and browser
- "Open youtube in chrome and pause it", "skip halfway", "skip 30 seconds", "mute", "open calculator and calculate 23*45", "open chrome and go to youtube" and "open github.com" run locally with no model call.
- New desktop steps: open_url opens a page in the user's browser; media controls the video in the active tab (play, pause, toggle, seek forward, skip 30 seconds, halfway, mute, fullscreen, next, previous, volume, speed). It runs in the page itself and falls back to the player keys.
- Background mode: the desktop tool takes background: true and an optional app. Apps open behind your window, keys and text go straight to that app, and clicks use accessibility at the point. Your pointer, keyboard and front window are not taken over.
- Lantas shows its own pointer where it clicks or types; media steps do not move the pointer at all.
- The chat browser preview now shows the real page: the floating preview uses the native browser webview instead of an iframe (iframe previews were blank on YouTube, Google and GitHub), and a real frame of the page is saved after every browser step.

Notch and mascot
- The AI tab has one stable, plain layout: a small header with the mascot and model name, three suggestions at the start, plain replies with compact step rows, and one rounded composer with a send or stop button. No layout swaps, no double resize animation, no matched-geometry glitch on tab change.
- Tab selection uses one plain selected capsule.

OpenCode
- Free OpenCode models (...-free, big-pickle) chosen under the OpenCode provider now go through the local OpenCode server, the same way they run inside OpenCode. They no longer fail with the gateway's free usage limit.
- OpenCode 2 sessions keep read and glob allowed for the free-tier check and deny every other tool; the model is asked to answer in plain text.
- OpenCode 1 servers keep working.

Notch hiding
- Hide in apps was written as a number and never reached the notch helper. It is now written as a boolean.
- Switching apps resets a top-edge reveal at once, using workspace notifications and a faster 0.08 s safety poll. A hidden app in front no longer keeps the notch showing.
- After a top-edge reveal, the notch hides as soon as the pointer leaves the notch area.

Mascot
- While a turn runs, the face follows the newest running step, then speaks when newer text arrives; questions and problem text get their own faces.
- The settled face reacts to failed steps, trouble text and questions.
- The notch chat mascot shows speaking, working, error and idle.

Notes
- macOS has Apple silicon (arm64) and Intel (x64) downloads; Windows x64 and Linux x64 (AppImage and .deb) are also built.
- Builds are not notarized yet: macOS asks once in System Settings > Privacy & Security, Windows asks under More info > Run anyway.
- Computer control needs Accessibility permission. Screen Recording is only needed to look at the screen.
- Browser media control in Chrome or Safari asks macOS to allow Lantas to control that browser the first time. The background desktop mode works without moving your pointer.
- The desktop build is needed for computer control, the notch tools and Lantas Live. The browser build still shows the interface.
