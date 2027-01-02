# Lantas 1.66.0

This build adds the full Lantas phone experience through Expo Go and the Lantas APK, one-click phone pairing in the desktop app (Settings → Phone), local models from your computer on your phone, on-device phone control adapted from OpenPhoneUse, and mobile voice, projects, GitHub, MCP and skills.

## Android 1.70.0 update — 2 January 2027

- **Widgets are gone.** No Widgets page, no widget switches. Two main pages remain, **Lantas AI** and **Shelf & Clipboard**, plus the **Music player** only while music is playing.
- **Live in the closed notch.** A running phone Clock timer shows its countdown; tap it to open a card with Pause / Resume, +1 min, Stop and Open. While music plays the closed notch shows the album cover and moving bars; tap to open the player, swipe sideways to skip.
- **Music player page.** Album cover, name, artist, wavy seek bar, previous / play-pause / next and animated equalizer bars.
- **Share to Lantas.** Share a photo or file to the Lantas app from any app and it saves to the Shelf. The Shelf & Clipboard page shows clips and shelf files with Phone / Desktop labels and × delete.
- **Sync with the computer.** Clipboard history and the Shelf sync both ways when paired: each item says Phone or Desktop, deletes carry across, and shelf files travel between the phone and the computer's phone server.
- **Notch or capsule.** Switch the notch between a notch on the camera and a floating capsule.
- **Smaller panel, smoother motion.** The expanded panel is capped around 440 dp, pages follow your finger while swiping, and the notch opens and closes with eased motion.
- **Phone app.** Swipe right on home or chat to open the sidebar; the back button now steps back (sidebar, Settings, Projects, Browser, chat to home) instead of closing the app; Settings, Projects and home/chat transitions animate.
- **New APK.** lantas-download.vercel.app offers Lantas 1.70.0 for Android (arm64, debug-signed).
- **Not tested on a real phone here.** It builds and the sync merge was tested against a temporary server; on-device behaviour (overlay, capsule, timer actions, music, share import, sync with a computer, back button) needs a check on a phone.

## Android 1.69.0 update — 2 January 2027

- **On the camera, finally.** The notch is hosted by Lantas's accessibility service as an accessibility overlay, so it sits over the status bar and camera cutout and receives taps there. If accessibility is off but display over other apps is allowed, it shows below the status bar instead and Settings tells you to turn accessibility on.
- **Hidden until you tap the camera.** Out of the box nothing is drawn at rest. Tap the camera cutout itself (or the spot you moved it to) and it opens.
- **The simple Lantas AI bar first.** Opening shows one pure black mac-style bar with the animated mascot, one line to type a prompt, a send arrow that becomes Stop while Lantas thinks, and a short reply under it. No oversized panel. Music shows only while music is playing.
- **Swipe up for Clipboard & Shelf together.** Tap the clipboard to fill the prompt, tap a shelf file to open it, drag a photo or file onto the notch to save it to the Shelf, and drag a shelf file out to another app. Swipe up again for widgets.
- **Widgets, many and optional:** music (only while playing), your phone's Clock timer or stopwatch, notifications (open, dismiss, clear), clock, battery and next alarm. Notification access stays optional.
- **No Lantas timer.** The old notch timer and the `mobile timer` tool are removed. The notch only follows a timer you started in your phone's Clock app.
- **Customize and move it.** Long-press the closed notch, tap the tune icon, or use Settings → Mobile control → Notch: five looks, three sizes, hidden mode, widget switches, Place notch… to drag it anywhere, and Reset position.
- **New APK.** lantas-download.vercel.app offers Lantas 1.69.0 for Android (arm64, debug-signed).
- **Not tested on a phone here.** The APK builds and TypeScript checks pass, but the camera cutout overlay, taps on the camera, swipes, the notch keyboard, drag in/out, notification access, Clock timer mirroring and placement were not observed on a real device.

## Android 1.68.0 update — 2 January 2027

- **The notch is now a real control center.** The closed pill sits just below the status bar so taps reach it. Tap it to open a black island panel with four pages; swipe up or down (or tap the page icons or dots) to move between them.
- **Live:** the current song with album art, title, artist, progress and previous / play-pause / next controls; a working timer with +1m, +5m, pause and cancel that also counts down in the closed pill and rings when done; and up to three notifications you can open, dismiss or clear. Turn on notification access once (the notch has an Allow button) for track names, notification contents and other apps' timers; without it, the music keys still work.
- **File Shelf:** recent files from Downloads, Documents, Screenshots, Pictures and Camera with thumbnails. Tap to open, hold to share.
- **Quick Share:** send this screen (captured fresh), the latest image or clipboard text to an app in the grid, or open the Android share sheet with More….
- **Lantas AI:** the animated Lantas cloud mascot thinks, listens, speaks, hops with a grin when Done and droops when stopped. Type a task right in the notch (or tap a chip) and it runs through the full Lantas assistant, showing the prompt, each step and the reply while you stay in your app. The app opens itself with the prompt if it was not running.
- **Mascot and timer:** the app's top bar and home mascot use the thinking face during a turn, and the assistant can set the notch timer with `mobile timer {"minutes":5}`.
- **New APK download.** lantas-download.vercel.app offers Lantas 1.68.0 for Android (arm64, debug-signed).
- **Not tested on a phone here.** The APK builds and the app passes TypeScript checks, but tapping, swiping, keyboard input in the notch, media controls, notification access, Quick Share and the notch-to-assistant round trip were not observed on a real phone.

## Android 1.67.0 update — 2 January 2027

- **Phone use that works with any model.** The Android APK now reads the screen as a numbered list and lets the assistant act on element numbers (`tap {index}`, `type {index, text, submit}`, `scroll {index, direction}`), tap by visible text, and run `batch` sequences that wait for labels on new screens. Every action that changes the screen returns the fresh numbered screen, so weak models always see what happened. The loop allows 24 steps, old screens shrink to one line, and the parser accepts loose tool-call formats (direct `tap {…}`, JSON without a tool name, `<function=name>`, Python-style calls). New actions: `long_press`, `scroll`, `open_uri`, `list_apps`, `quick_settings`. Safety rules stay: ask before payments, security changes, deletes and sends; never type passwords.
- **Boring Notch-style notch.** A black pill at the top of the screen opens into a panel with Home, Lantas, Clipboard and Shelf tabs. The Lantas tab shows Thinking with the current step and Done with the reply, like the desktop notch. Shelf lists recent files from Downloads, Documents, Screenshots and Camera. Settings → Mobile control has a Notch toggle and an Allow display over other apps button.
- **New APK download.** lantas-download.vercel.app offers Lantas 1.67.0 for Android (arm64, debug-signed).
- **Not tested on a phone here.** The APK builds with Gradle and the app passes TypeScript checks, but installing it, the notch overlay, display-over-other-apps permission, accessibility steps and Shelf file opening were not observed on a real phone.

## What changed

- **Phone pairing without a terminal.** The desktop app has a new **Settings → Phone** tab. One button starts the bundled phone server, shows the persistent 6-digit pairing code and this computer's Wi-Fi address, and checks Android tools (adb). On the phone, **Settings → Computer → Find my computer** scans the Wi-Fi, and the code pairs and syncs.
- **Local models on the phone.** The phone adds a **This computer** provider. The phone server finds local model servers on the computer (Lantas Local on port 1337, Ollama on 11434, LM Studio on 1234, llama.cpp on 8080, and local Custom providers) and forwards chat streams to them.
- **Two-way sync grows.** Chats, projects, skills, MCP servers and settings sync both ways. The server merges projects by newest edit and returns desktop skills and MCP servers.
- **Phone app matches the desktop.** The SVG mascot library and expressions, appearance settings (accent, chat text size, reduce motion, mascot colors), a mic button in the chat, system voice and an OpenAI-compatible speech API for talking and dictation, permissions, skills, integrations (GitHub, Composio), MCP servers, projects with files and GitHub repos, and the new grouped settings home with search.
- **Settings like the desktop app.** Phone Settings now has the Lantas bar, a status card, search and grouped sections (Assistant, Look & feel, Models, Workspace, Connections, About) with desktop-style panel headers. Permissions shows Accessibility service and All files access with an on/off state and a button that opens the right Android screen. A hooks-order bug that crashed the app when Settings opened is fixed.
- **Real Lantas logo and animated launch.** The app icon, adaptive icon, splash and the Settings brand mark now use the real Lantas mark (cream pixel art on the dark tile, matching the desktop icon). When the app opens, an animated launch screen plays: the mark springs in, a soft ring pulses out, the title rises and a thin bar fills, then it fades into the app once it is ready.
- **On-device phone control in the Lantas APK.** The Android project ships in `mobile/android` with a native `LantasDevice` module. An accessibility service adapted from OpenPhoneUse (MIT) reads the screen and taps, long-presses, taps text, types, swipes and presses keys in any app. Media volume, mute, play/pause, next/previous and Music by name control the phone's own audio; All files access lets the file tools list, read and write `/sdcard/Download`, Documents, DCIM and more; any installed app opens by name. In Expo Go the same tool falls back to the computer's adb link. Before payments, security changes, deletes and sends, the assistant stops and asks, and it never types passwords.
- **APK download.** lantas-download.vercel.app has an Android app card and page: the 1.66.0 arm64 APK (about 40 MB, debug-signed) is served from the site with install steps, permissions and SHA-256. The page checks the `dev-latest` release before it offers a desktop build, so it keeps the last complete build on screen while the 1.66.0 desktop CI build runs, and switches to 1.66.0 once its files are there.
- **Computer link endpoints.** The phone server adds `/local/openai/v1` (models and streaming chat), `/mcp` (remote HTTP MCP servers: list, tools, call), `/mobile` (ADB screen, tap, tap_text, type, swipe, key, volume_set, open_app, wait), and `/computer` now also handles media keys (play/pause, next, previous).
- **Version 1.66.0.** Desktop app, phone app, phone server and the website download fallbacks now say 1.66.0.

## Notes

- The mobile app was type-checked (`npx tsc --noEmit`). The Android release APK was built here with Gradle (arm64-v8a, R8 off, debug signing); its JS bundle was made from the final sources. The developer page was type-checked and built with Vite, and its manifests were checked. The desktop frontend was type-checked; the Rust code was not compiled here.
- Not tested on a real phone: installing the APK, turning on the accessibility service, screen read/screenshot/tap/type/swipe, phone volume and media keys, All files access, opening apps, pairing with the desktop Phone tab, opening Settings, the new launch screen, and viewing the new Settings UI on a device. The new Android page on lantas-download was not viewed in a browser here.
- The desktop 1.66.0 installers appear in the `dev-latest` release after the desktop CI workflow finishes. `scripts/sync-build-manifest.mjs 1.66.0` then fills their sizes and SHA-256 into `lantas-download/public/build.json` and `builds.json`.
