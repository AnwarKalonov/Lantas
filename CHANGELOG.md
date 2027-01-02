# Changelog

Every public version of Lantas, and the changes a person using it will notice. New work is added under **next version (unreleased)** and moves under the version number when a release is cut. The long-form release notes live in [`RELEASE_NOTES.md`](RELEASE_NOTES.md).

## Android 1.70.0 — 2 January 2027

### Notch
- **Widgets removed.** The Widgets page and all six widget switches are gone. The notch now opens on Lantas AI; swipe sideways for **Shelf & Clipboard**, and for the **Music player** only while music plays. The Customize page still opens on long-press or from the tune icon.
- **Live in the closed notch.** A running phone Clock timer or stopwatch shows its countdown in the closed notch; while music plays the closed notch shows the album cover with moving bars. Tap the music part to open the Music page, tap the timer part to open its card with **Pause / Resume, +1 min, Stop and Open** (whatever actions the Clock notification offers), tap elsewhere for the AI bar, swipe sideways on the closed notch to skip a song, long-press to customize. Hidden-at-rest still shows timer and music while they run.
- **Music player is its own page.** Not part of the AI chat: large album cover, song name, artist, wavy seek bar with elapsed and total time, previous, play/pause, next and animated equalizer bars. The page exists only while a media session is active; a paused song keeps its page while the notch is open.
- **Timer card.** The closed timer expands into a compact card with a progress ring, remaining time, the timer title, the Clock action buttons, and a tap on the time opens Clock.
- **Capsule shape.** Along with the notch on the camera, the notch can now be a floating capsule just under the status bar. The shape switch (Notch / Capsule) is in Customize and Settings → Mobile control → Notch. Both shapes open the same panel and keep the same placement in hidden mode.
- **Smaller expanded panel and smoother motion.** The panel is capped at about 440 dp tall and fits all pages with less empty space. The notch eases open and closed, pages follow your finger while swiping and slide into place on release, and the music bars, seek wave and timer ring animate.
- **Share-to-Lantas shelf.** Dragging files into the notch is gone; instead, share a photo or file to **Lantas** from any app's share sheet and it saves straight into `Download/Lantas Shelf` (app-storage fallback) and shows in the notch. Tap a shelf item to open it, × to delete it.
- **Shelf & Clipboard page.** Clipboard history above (tap to copy and put in the prompt, × or Clear to delete), Shelf below (up to 8 files, tap to open, × to delete). Every item is marked **Phone** or **Desktop**.
- **Phone / Desktop sync.** When paired with Lantas on the computer, clipboard history and the Shelf sync both ways: deletes carry across with tombstones, clips from the computer are labeled Desktop, and synced shelf files (up to 3 MB each) come down into the phone's Shelf. Shared desktop files live on the computer under the phone server's `phone-shelf` folder. The desktop phone server in `scripts/phone-server.mjs` merges the board on each sync, rewrites the desktop clipboard history and notch clipboard snapshot, and the desktop app's Shelf panel still needs a desktop update to list phone files.

### Phone app
- **Swipe right on home or chat** to open the left sidebar; swipe the sidebar left to close it. The sidebar slides in and fades its backdrop.
- **Back button steps back** through the app: sidebar, Settings, Projects, Browser, then chat to home, and exits only from home.
- **Smoother transitions.** Settings and Projects slide and fade in, home and chat fade into each other, and the top bar no longer jumps.

### Download
- **New APK.** lantas-download.vercel.app serves Lantas 1.70.0 for Android (arm64, debug-signed) and replaces 1.69.0.
- **Not tested on a real phone here.** The APK builds with Gradle, TypeScript checks pass, and the phone-server board merge was run against a temporary server. The overlay on the camera, the capsule position, swipe transitions, Clock timer button actions, music controls, share sheet import, clipboard and Shelf sync with a real computer, keyboard input in the notch and the back button were not observed on a device.

## Android 1.69.0 — 2 January 2027

### Notch
- **It sits on the camera now.** The notch window is hosted by Lantas's accessibility service as an accessibility overlay, so it draws over the status bar and camera cutout and gets taps there. With accessibility off but display over other apps on, it falls back to sitting below the status bar and says so in Settings. Turn on accessibility (the same switch phone use already needs) and the notch moves up onto the camera.
- **Tap the camera, get the desktop bar.** By default the notch is hidden at rest: nothing shows, and tapping the camera cutout opens the Lantas AI bar. This is the same simple one-line format as the Lantas notch on the Mac: pure black, the animated Lantas mascot on the left, one status or input line, a send arrow (or a stop button while Lantas is thinking), and up to four reply lines under it. No tabs, no big panel at first open. Swipe down or tap outside to close.
- **Music only while music plays.** The closed shoulders, the AI bar music strip and the widgets music card appear only while a song is actually playing. Nothing about music sits in the notch at rest.
- **Swipe up: Clipboard & Shelf in one place.** One page shows clipboard text above the shelf. Tap the clipboard card to put its text in the prompt, tap a shelf item to open it, drag a file up onto the notch (closed or open) to save it to `Download/Lantas Shelf` (with an app-storage fallback), and drag a shelf item out to another app with its file URI. Media scan makes saved files show up in Gallery and Files.
- **Widgets page (swipe up again).** Music card, phone Clock timer or stopwatch, notifications (tap to open, × to dismiss, Clear), clock, battery and next alarm. Each widget can be turned off. Notification access is optional; the widgets show an Allow card when it is missing.
- **Phone Clock timer, no Lantas timer.** Lantas no longer runs its own timer and the `mobile timer` tool is gone. The notch mirrors the timer or stopwatch you already started in the phone's Clock app, read from its notification (chronometer, paused remaining time, title and tap-to-open). In the closed notch it shows the countdown on the right shoulder.
- **Make it yours.** Long-press the closed notch, tap the tune icon on Clipboard & Shelf or Widgets, or use Settings → Mobile control → Notch. Pick a look (Black, Graphite, Frosted, Outlined, Lantas), a size (Compact, Standard, Large), hidden-at-rest on or off, six widget switches, and position. Place notch… puts a dashed guide on the screen; drag it anywhere and tap Done; Reset position puts it back on the camera. Hidden mode remembers the moved spot, so users can tap the camera or move the spot wherever they like.
- **Settings card.** The Notch card in Settings → Mobile control now has the look and widget chips, the hidden switch, Place notch…, Reset position, Customize on notch and clear permission buttons for accessibility and display over other apps.
- **Original code.** The notch, mascot and notification listener are original Kotlin written for Lantas on Android's public APIs. Smart Island (GPL-3.0), Boring Notch, Dynamic Island, Dot Island and Material Island were feature and look references only.

### Download
- **New APK.** lantas-download.vercel.app serves Lantas 1.69.0 for Android (arm64, debug-signed) and replaces 1.68.0.
- **Not tested on a real phone here.** The APK builds with Gradle and the TypeScript checks pass. Sitting over the camera cutout, tapping the camera, swiping pages, typing with the notch keyboard, drag in and drag out, notification access, Clock timer mirroring, moving the notch and the prompt-to-assistant round trip were not observed on a real device.

## Android 1.68.0 — 2 January 2027

### Notch
- **Tap works now.** The closed pill sits just below the status bar instead of under it, where Android sent touches to the system bar. Tap the pill to open; tap outside to close.
- **Four pages, swipe up or down** (or tap the page icons and dots): **Live**, **File Shelf**, **Quick Share** and **Lantas**. A swipe up moves forward, a swipe down moves back, with a small slide animation and a page counter.
- **Live page.** Shows the song that is playing (album art, title, artist, progress and time) with previous, play/pause and next controls. Shows a working timer with +1m, +5m, pause/resume and cancel, a countdown in the closed pill, and a ringing alert when it ends. Shows up to three notifications with app icon, title and text: tap one opens it, tap × or hold to dismiss it, and Clear removes the shown ones. Allow notification access once in Android settings (the notch has an Allow button) so albums, track names, notifications and timers from other apps appear; without it, music controls still work and the page explains how to turn it on.
- **File Shelf page.** Recent files from Downloads, Documents, Screenshots, Pictures and Camera as a grid with image thumbnails and file type icons. Tap a file to open it; hold a file to send it to Quick Share. The list refreshes each time the notch opens.
- **Quick Share page.** Pick what to share: **this screen** (captured with the accessibility service and refreshed when tapped), the **latest image**, or **clipboard text** when Lantas can read it (Android keeps other apps' clipboard private). Tap an app icon (WhatsApp, Gmail, Messages, Bluetooth, Nearby Share and other share targets on the phone) to send it directly, or More… for the Android share sheet. Hold a file in Shelf to share that file instead.
- **Lantas AI page.** The animated Lantas cloud mascot now lives in the notch: it breathes and blinks when idle, merges its eyes and pulses when listening, bobs with wide eyes and sparks while thinking, moves its mouth when speaking, hops with happy eyes and a grin when Done, and droops when stopped. The page shows the state, your prompt, the current step or reply, and an input box with the keyboard plus quick chips (Open apps, What's on screen?, Take a screenshot, 5 min timer). Prompts typed in the notch run through the full Lantas assistant and show Thinking, each step and Done right in the notch while you stay in other apps. If the app is not running in memory, it opens with the prompt ready.
- **Timer tool.** The assistant can set and control the notch timer with `mobile {"action":"timer","minutes":5}` (also `status`, `pause`, `resume`, `cancel`).
- **Mascot in the app.** The top bar and home mascot show the thinking face while a turn runs, the listening and speaking faces during voice, and the chat thinking row uses the animated mascot instead of a spinner.
- **Original code.** The notch, the animated mascot and the notification listener are original Kotlin code written for Lantas on Android's public APIs. Smart Island (GPL-3.0) and Boring Notch remain feature and look references only.

### Download
- **New APK.** lantas-download.vercel.app serves Lantas 1.68.0 for Android (arm64, debug-signed) and the old 1.67.0 APK is replaced.
- **Not tested on a real phone here.** The APK builds with Gradle and the TypeScript checks pass. Tapping the island, swiping pages, keyboard input in the notch, media controls, notification access, screen capture sharing and the assistant prompt round-trip were not observed on a real device.

## Android 1.67.0 — 2 January 2027

### Phone use
- **Tap by element number, the OpenPhoneUse way.** The accessibility service folds labels into clickable rows and saves the numbered screen list. `tap {index}`, `long_press {index}`, `type {index, text, submit}` and `scroll {index, direction}` act on the element number from the latest screen; `tap {x,y}` and `tap {text}` stay as fallbacks. Lists mark `more-below` / `more-above` so the model knows to scroll.
- **Every action returns the new screen.** After tap, type, scroll, swipe, key, open_app or open_uri, Lantas waits for the screen to settle and appends the fresh numbered screen under "Current screen:". Weak models no longer have to remember to call `screen` next.
- **Batch steps and direct routes.** `batch` runs up to 10 steps in one call, waits up to 2 seconds for `target` labels on screens the model has not seen, stops at the first failure and returns the new screen. New `scroll`, `long_press`, `open_uri`, `list_apps`, `quick_settings` and `wait` actions; any installed app opens by name.
- **Works with any model.** The prompt is shorter and stricter: read the screen, take one step, read the new screen. Older screens shrink to one line so the context stays small, and the loop allows 24 steps instead of 8. The tool-call parser accepts loose formats weak models write: direct `tap {…}` / `open_app {…}` calls, JSON without a tool name, `<function=tap>` tags, Python-style `mobile(action="tap", index=3)` and fenced JSON arrays. Safety rules from OpenPhoneUse stay: stop and ask before payments, security changes, deletes and sends; never type passwords.

### Notch
- **Boring Notch-style notch on Android.** A black pill at the top of the screen (display over other apps) opens into an animated panel with Boring Notch's four tabs: Home (clock, date, battery, music controls), Lantas, Clipboard and Shelf (recent files from Downloads, Documents, Screenshots and Camera; tap one to open it). The Lantas tab and the closed pill show the assistant's state the way the desktop notch does: a waveform and the current step while it thinks, then a green check and Done with the reply.
- **Notch settings.** Settings → Mobile control has a Notch overlay toggle, a permission button for display over other apps, and a live status line. The notch runs as a foreground service so Android keeps it while the assistant works; turning the toggle off stops it.
- **Original implementation.** The notch is new Kotlin code written for Lantas. Smart Island (GPL-3.0) was the Android feature reference and Boring Notch the look reference; no code was copied from either, so Lantas keeps its own license.

### Download
- **New APK.** lantas-download.vercel.app now serves Lantas 1.67.0 for Android (arm64, debug-signed) with the new notch, phone-use upgrades and install steps. The old 1.66.0 APK is replaced on the page.
- **Known limits.** The notch and the new phone-use steps were built and type-checked but not run on a real phone here. The accessibility service, screenshot capture and display-over-other-apps permission still need to be turned on in Android settings.

## 1.66.0 — 2 January 2027

### Phone
- **Connect without a terminal.** Desktop Settings → Phone starts the bundled phone server, shows the pairing code and Wi-Fi address, and checks Android tools. The phone finds the computer on the same Wi-Fi and pairs with the code.
- **Local models on the phone.** A "This computer" provider sends requests through the paired computer to Lantas Local, Ollama, LM Studio, llama.cpp or a local Custom provider, with streaming.
- **Mobile app parity.** SVG mascot library, appearance settings, chat mic button, system voice and speech API, permissions, skills, integrations, Composio key, MCP servers, projects with files and GitHub repos.
- **Mobile control.** The `mobile` tool reads the phone screen and taps, types, swipes and presses keys through adb, with OpenPhoneUse safety rules. Remote MCP servers run through the computer link.
- **Lantas APK with phone use built in.** The Android app is now a native Lantas build: an accessibility service adapted from OpenPhoneUse (MIT) reads the screen and taps, long-presses, taps text, types, swipes and presses keys on the phone itself; media volume, mute, media keys and Music by name control the phone's own audio; All files access lets the assistant read and write `/sdcard/...`; any installed app opens by name. Expo Go keeps working and falls back to the computer's ADB link.
- **Settings like the desktop app.** Phone Settings now has the Lantas bar, a status card, search and grouped sections (Assistant, Look & feel, Models, Workspace, Connections, About) with desktop-style panel headers. Permissions shows Accessibility service and All files access with an on/off state and a button to turn each on. Opening Settings no longer crashes the app (the closed screen skipped its hooks in a different order than the open screen).
- **Lantas logo and launch screen.** The Android app icon, adaptive icon and splash now use the real Lantas mark (cream pixel art on the dark tile), and the app opens with a short animated launch screen: the mark springs in, a ring pulses, the title rises and a thin bar fills until the app is ready.
- **Download page.** lantas-download.vercel.app now offers the Lantas APK for Android (arm64), with install steps and permissions, next to the desktop builds. The page checks the `dev-latest` release first and keeps the last complete build on screen while a new one is still compiling.
- **Sync.** Projects, skills, MCP servers and the new settings keys sync both ways.

## 1.65.0 — 1 January 2027

### Music
- **Play a song by name.** The new `music` tool searches YouTube Music for the song name, picks the top match and opens its watch page in the default browser, so the song plays in one step with no clicks. Spotify, Apple Music and SoundCloud can be selected as the provider; they open their search page. Pause, resume, play_pause, next, previous, stop and now control the current song through the Mac's now-playing keys. In the notch chat and in the main prompt, Lantas uses `music` for song requests instead of the browser.

### Computer
- **Found files open on click.** Clicking a file in a found-files card opens it in its default app, and clicking a folder opens the folder in Finder. The card's "Show in Finder" button still selects the item instead. Image cards open the image. If macOS refuses the item, the card says why. The `computer` tool also gains `open_file` and `open_path` (and `open_folder`, `reveal`) so Lantas can open a file itself, with or without Computer control on.
- **Volume and media keys.** `computer` gains `volume`, `volume_up`, `volume_down`, `mute` and `unmute`, plus `media` with playpause, next and previous. They change the Mac's output volume and the current player without moving the pointer.
- **Take a screenshot.** `computer {"action":"screenshot","save":true}` (or `take_screenshot`) captures the whole screen without Lantas's own overlay, saves it to `~/Desktop/Screenshot <date>.jpg` (or a chosen path), shows it as a card, and sends it to vision models.

### Chat
- **Local models work again.** Every downloaded local model now gets a short instruction prompt (about 2.5k tokens) instead of the full 25k-token manual, and starts with a 32K context window (8K for Gemma 2 2B). Before, the request was larger than the 16K window, so Gemma 3 4B and other local models failed on the first message with "exceeds the available context size".
- **A failed turn no longer breaks the chat.** Local chat templates such as Gemma's need user and assistant messages to alternate. A failed turn left a user message with no answer, and every later message failed with "Conversation roles must alternate". Lantas now joins two messages in a row from the same side before the request goes to a local model.

## 1.60.0 — 30 December 2026

### Notch
- **Smooth expand and collapse.** The open height frame now sits before the black fill and the clip shape, pinned to the top, so the black surface itself is the notch height on every frame of the spring and the content is revealed by the growing clip. A tab change springs the surface to the new height with the same open or close spring.
- **Pages slide up and down only.** The open page is keyed by the current tab and uses a top-edge move transition in both directions: it drops in from the top while the notch grows, slides back up on close, and on a tab switch the old page slides up as the new one slides down. The scale-plus-fade transition is removed. The closed Lantas pill and the approval bubble slide the same way with no opacity fade.

### Chat
- **Dark chat is one flat tone.** The small pills and tiles drawn by Tailwind token classes (step chips, web search query pills, icon tiles, checkboxes), the showcase cards, the user bubble, the home suggestion buttons, the context panel chips, the composer's black shadow and the mascot drop shadow no longer draw a second dark tone in dark mode. Only text and hairlines stay on the `#171717` page.

## 1.59.0 — 30 December 2026

### Notch
- **Original open and close animation.** The notch surface now uses upstream boring.notch's exact layout: the open height is a `.frame(height:)` on the finished notch surface, after the black fill, clip shape and bottom padding, animated by the notch-state springs (open 0.42 s, damping 0.8; close 0.45 s, damping 1.0). The open page enters with `.scale(0.8, anchor: .top)` plus opacity. Hover opens through the same spring, so the notch grows smoothly instead of snapping open.
- **Hide and show slide up and down.** Hiding slides the notch window up behind the top edge (0.28 s ease-in) and showing drops it back down (0.32 s ease-out). The window keeps one full-open height while the notch opens and closes, so the spring is never clipped; only a waiting approval card makes the window taller. Every open and close path (hover, click, hotkey, Lantas requests, drag and drop, swipe) uses the same soft spring.

### Chat
- **Dark chat is flat.** In dark mode the composer matches the window, user messages use one soft step, and code, shell, diff, file tree, artifact, web search, link and attachment blocks use the window background with a hairline instead of a second dark tone.
- **UI demo button removed.** The home screen no longer shows a UI demo button.
- **Overview replaces Recap.** The chat header's Overview button is gone. The Context panel shows a short Overview (latest ask, latest reply and counts) in place of Recap, and the context breakdown block is removed from the panel.
- **Context bar hover paragraph.** The original context bar stays; hovering or focusing it shows a short paragraph with the share of the context window used and the tokens spent in the chat.
- **Real Ollama models.** Ollama's built-in list of models that were not installed is empty. Model pickers ask the provider for its real list when opened, and Ollama and LM Studio refresh on every open so removed models disappear.
- **Restyle Lantas from chat.** In the Lantas chat window only, the new `ui`, `create_theme`, `export_theme` and `install_theme` settings actions let Lantas change the accent, window and chat background, corner roundness, button shape, icon weight and chat wallpaper, or make and install a theme on request. The other surfaces (notch, browser side chat) cannot use them.
- **Shareable `.lantas-theme` files.** Themes are UTF-8 JSON files (`format: "lantas-theme"`, `version: 1`, name, optional author, optional `dark`/`light` palettes and `ui` style fields). Export from chat or from Settings → Appearance, import a shared file there or through chat, and reset the look at any time.

## 1.58.0 — 30 December 2026

### Notch
- **The notch grows open again.** Opening plays the soft spring resize again: the notch surface animates from the pill to the open panel with the page sliding in from the top edge, instead of just fading in. Only the open and close uses this transition; tab switches still swap in place.
- **Scrolling over the notch is ignored.** The scroll-wheel and trackpad monitor is gone from the swipe gesture, so scrolling with the pointer on the notch never opens, closes or grows it. Only a real drag swipes it.
- **Steadier pointer handling.** The notch window now also checks the pointer on a 25 Hz tick beside the mouse events, keeps a 4-point margin around the drawn notch, and keeps its last state while the hit area is empty mid-resize. A hover exit that arrives while the pointer is still on the notch no longer closes it.

### Chat
- **No random gaps.** The Web Search block only renders while a query runs or results exist, and stops reserving its old fixed empty height, so the long empty spans in the thread are gone.
- **Artifact cards are back.** Artifacts (for example a PDF made in a turn) render as their own card with Open and Download instead of being folded into the step summary.
- **Standalone file pieces.** Attachments in a thread show a file icon, name, size and a download button; audio and video files also get an inline player with a size and download footer.
- **To-do list in the context panel.** The Todos section now uses the shared task list with checkable items, remove buttons and an "Added by Lantas" note on AI items. Lantas is told to use its to-do tool when you ask for a list, and a plain bullet reply to a list request is added to the tasks too.
- **Context breakdown.** The context panel shows the context breakdown (your messages, replies, tools and thinking, files, headroom) from the same calculation as the composer meter below.
- **Shorter model selector.** Providers without a configured key are hidden, and each provider group folds and unfolds from its header, both in the composer picker and in the thread's model selector.
- **LaTeX.** Lantas is told to write math as LaTeX, and multi-line `$$…$$` display math now renders with KaTeX.
- **Command palette.** ⌘K and the top-bar search button open the command palette; its search field no longer draws the browser's white focus outline.
- **No black blocks.** Code, shell and diff blocks, source chips, attachment chips, file cards and artifact cards use the theme's own surface colors in both themes instead of the old hard-coded near-black fills.

## 1.57.0 — 29 December 2026

### Notch
- **Compact Done pill.** The collapsed Thinking/Done pill now fits its content: with Done it is only as wide as the orb, the word and the arrow need. A hidden copy of the right side is measured and both wings get the same width, so the camera gap stays centered on the real notch and the empty space on both sides is gone.
- **Hide in apps works again.** Switching to an app on your hide list sends the notch up at once, even if the pointer already sits at the top edge. Move the pointer to the very top of the screen to bring it back; leaving the notch hides it again. A fresh Done line or a waiting approval still brings it down.
- **Every other app gets the default notch.** Hover opens the notch and leaving closes it, with the original soft open and close springs (0.42 s / 0.45 s) instead of a snap. The collapsed pill opens with the same spring.
- **Clicks pass through.** The transparent part of the notch window no longer takes mouse events: the window only takes clicks, scrolling and the keyboard while the pointer is over the drawn notch, so apps below the top centre stay clickable and type normally.

## 1.56.0 — 29 December 2026

### Notch
- **Hidden apps stay hidden.** The notch now slides fully off screen in the apps on your hide list and takes no clicks or hover while it is there. Only a waiting approval or a fresh Done line (about six seconds) brings it back down; Thinking, streaming and listening never do.
- **The hide rule always reaches the helper.** Lantas now writes the hide-in-apps rule to `~/.lantas/notch/conceal.json` next to `bridge.json`, so the sandboxed helper sees every change in Settings at once. The old defaults keys still work as a fallback.
- **Hover and reveal behave.** Move the pointer to the top edge to bring a hidden notch back; it stays while the pointer is in the notch area and hides again the moment the pointer leaves. An explicit reveal (shortcut, Show Notch) ends when the pointer leaves after touching the notch, or after 4 s if the pointer never comes. Switching apps ends a reveal at once. While you type in the notch, even Hide for all apps leaves it open.
- **One flat black, no blocks.** The notch surface is pure black again: the tinted tab tray and selected tab pill, the header button capsules, the AI bar capsule, the model menu capsule, the showcase card fill, the approval card gradient, the tinted buttons, search box, clipboard rows and edit field are all ink or thin outlines now. The invisible 1-px top bar and the closed-state blur passes are gone, and the chin hover area is clear instead of a tinted black block.

## 1.55.0 — 29 December 2026

### Chat
- **Plain replies, like MessagePair.** A finished answer stays plain text in the thread: no bubble, border or fill. While it streams it types out word by word with the blue caret, and long answers catch up in about half a second.
- **Thinking you can open and fold.** Thinking uses the assistant-ui Reasoning panel ("Thinking" while it works, "Thought process (3s)" when done). It starts open and folds when clicked.
- **Real web results.** The Web Search card now gets the real query and the real pages from the browser tool for research and read steps. Old steps still show the card.
- **The thread uses the assistant-ui blocks.** Day separators, the tool timeline with brand logos and time chips, the file tree, the to-do list, the error card, permission grant and guardrail notices all show in the real chat and in the notch side chat. The old plain tool rows and the old "Sources" strip are gone.
- **The to-do list stays.** Tasks stay under the thread even after your next message.
- **Notch side chat.** It uses the same tool timeline, typed reply and thinking panel. It also no longer crashes when saved settings have no provider list.

### Notch
- **Hidden apps stay hidden while Lantas thinks.** Apps on the hide list no longer open the notch for Thinking or streaming. A fresh Done line (about six seconds) or a waiting approval brings the notch back.
- **Hover opens the normal notch.** Hovering or clicking the Thinking/Done pill opens Home with the media controls, clipboard and tabs. It never forces the AI tab.
- **Tabs are steady.** Clicking the active tab no longer collapses the notch. The tab slide transition is gone, the hover-close grace is longer, and the outer tap only applies when the notch is closed.
- **Lighter drawing.** The notch shadow, the approval card shadow and the black header pills are gone. The always-on half-second timer now runs only while the Lantas pill shows, and offscreen compositing exists only during a swipe.
- **Compact pill.** The pill sizes to its content, so no empty room sits between the label and Stop or the arrow. The left wing mirrors the right so the camera gap stays centered. The AI tab is sized to the notch.

### Approvals and logos
- **One screen per approval.** A pending approval (such as a Gmail send) shows in the AI chat when the Lantas window is in front, and in the notch when another app is in front. Changing focus moves it.
- **Official logos.** Gmail, Drive, Slack, Notion, Linear, GitHub, Figma, Vercel, Chrome, Calendar, Maps, Docs, Google, Finder, Safari, Firefox, WhatsApp, Spotify, YouTube, X, LinkedIn, Instagram, Telegram, App Store and Terminal now load from `public/logos` in approvals, tool steps and site bubbles. Thirteen of them also ship as images in the notch helper asset catalog.

## 1.54.0 — 28 December 2026

### Chat UI (assistant-ui)
- **The chat draws its cards with assistant-ui.** A run shows the assistant-ui **tool timeline** with each step, its time and file stats; reasoning uses the **reasoning** block; approvals use the **approval card** with Run command / Always allow / Deny; edits use the **code diff** card with Keep / Discard / Open file; replies with diffs show a **file tree** of changed files; web searches use the **web search** card; built files use the **artifact card**; message actions (copy, reaction, regenerate, more) use the **message actions** bar; render errors use the **error state** card.
- **More assistant-ui products in the thread and composer.** A **model selector** in the thread header switches model; the context % button opens the **context breakdown**; a day overview uses the **day separator**; a recap shows the **message pair** and **scroll anchor**; multiple-choice questions use the **question flow**, single choice the **option list**; declined steps show the **guardrail notice**; missing permissions show the **permission grant**; the voice call stage uses the **voice conversation**; attachments use the **file** pieces; starter prompts on Home come from **suggestions**; replies support **LaTeX** (KaTeX); the command palette uses the **command palette** element; and the installed **attachments**, **slash commands** and **user-managed MCP** components are mounted in the demo composer.
- **A built-in UI demo chat.** A new **UI demo** entry shows every assistant-ui product in one interactive thread, with a restaurant booking story that uses the elicitation form and question flow. Use it to check the whole chat UI at a glance.
- **Contact and booking forms in the chat and the browser.** When a tool asks for details, the AI chat and the Lantas Browser AI panel render an **elicitation form** (name, email, phone, party size, notes, choices); the answers go straight back to the model. Multiple-choice questions use the question flow.

### Notch
- **Hidden apps hide the notch at once.** The reveal lock is cancelled on app switch, list changes no longer force a 12 s reveal, the front app is read from the workspace notification, and hide/reveal slide in 0.16 s / 0.2 s.
- **Narrower thinking pill.** The collapsed AI pill is `closed notch + 178 pt` instead of `+ 330 pt`, with tighter spacing and truncated text.
- **Expand and Stop both work.** Clicking the thinking pill body expands the AI notch; the Stop button stops without expanding. The outer tap gesture no longer steals clicks from the pill.

### Browser, tools and dark mode
- **Terminal commands always ask.** Run command / Always allow / Deny in the main chat and the notch, even on Auto; saved allow rules still skip the question and "Always allow" in the notch chat persists.
- **File cards reveal in Finder.** `open -R` with an `open` fallback; Tauri expands `~`, `file://`, percent escapes and older `/Users/<name>/...` paths; absolute links in replies reveal in Finder too.
- **Browser and computer use are separate.** The browser Act switch only changes browser-scoped state; Browser mode allows only the browser tool and `ask_user`; the Sky desktop handoff is skipped in Browser mode; web commands like "open YouTube and play ..." are not desktop commands.
- **One flat dark chat.** Chat, transcript, composer, assistant bubble, OpenUI cards, sidebar and window use one dark ramp; dark-mode surface fade/swap animations are off.

### Performance
- **Lighter in the background.** Lighter animations and blur, batched store saves, fewer timers while hidden, and smaller startup chunks make Lantas feel smoother and keep other apps responsive.

## 1.53.0 — 28 December 2026

### Notch
- **Hidden apps swallow the notch.** When the front window belongs to an app that hides the notch, the notch slides up behind the top edge of the screen instead of fading in and out. Hover does nothing while it is hidden: take the pointer to the very top edge of the display, near the notch, and the notch slides back down. Switch to an app that allows the notch, and it drops back down by itself.
- **The notch slides in from the top and goes back up.** The Lantas pill, the approval bubble under the closed notch and the open tab content all move in from the top edge and leave upward instead of fading or scaling.
- **The AI tab is one plain small line.** The Lantas tab opens at 92 px (near the collapsed notch) with the thinking orb, the typing box and a small arrow for the model list. There is no chat history in the notch. Tap the orb to turn the microphone on and off; what you say and what Lantas answers show in the box. Tap the arrow to switch the model.
- **The AI tab opens every time.** The notch no longer resizes from old chat messages, so tapping the Lantas tab or the collapsed pill just shows the one-line bar. Tabs no longer disappear while Lantas is busy.
- **Thinking orb from thinking-orbs.** The old liquid orb and mascot are replaced by a SwiftUI port of Jakubantalik/thinking-orbs (MIT): working, searching, solving, listening, connecting, weaving, composing, breathing and shaping.
- **Collapsed progress.** While Lantas Live thinks, or while a chat from the Lantas window runs, the closed notch shows the thinking orb with "Thinking…" or the current step ("Opening Chrome"). A typed chat turn only sends progress and the Done line to the notch — never your prompt or the full reply. Voice turns still show what you said and what Lantas said back.

### Chat, Gmail and the Mac
- **Rich answers from OpenUI Intelligent UI.** A chat reply can draw a full answer page in light or dark theme: a title, carousels and rows with real photos from Wikipedia and Wikimedia Commons, a street map with numbered pins, road routes and an expanded view, cards, tables, charts and flashcards (ported from thesysdev/open-intelligent-ui, MIT). The changing controls are Thesys's own: drag sliders with a live value, segmented controls, select and radio choices, checkboxes, pressable tiles, inputs, forms and buttons that reset, copy, open a link or send a follow-up — each changes the page at once. A plain reply stays Markdown; a visual answer that cannot be read shows its code.
- **Cards inside the chat.** A prepared Gmail email shows as a small email box in the chat thread (To, Subject, Message, Send / Edit / X) and stays there after it is sent. Website recommendations become a clickable link card with a preview image and "Open in Lantas Browser"; places get a small map box; images and files get compact cards.
- **A better permission card.** Terminal commands show the exact command in a clean code box with "Run command" / "Cancel", inline in the chat and in the notch, instead of the old overlay dialog.
- **Terminal first, not computer control.** File chores (duplicate, copy, move, rename, delete, open) now use terminal commands with your OK; computer control is only for on-screen UI that has no command.
- **DigUp file search.** The whole ARahim3/DigUp repository is vendored in `vendor/digup`, and Lantas gets a `digup` tool (`search`, `status`, `index`, `setup`) plus a DigUp-first file search in `computer files`, so models can find files by what is inside them. Setup downloads DigUp's official helper and model on demand.
- **The browser stays the browser.** A prompt typed in the Lantas Browser only has the browser tools: "open YouTube" navigates the Lantas browser and never uses computer control or a desktop browser.
- **Gmail connection.** Composio connect keeps its polling after a slow sign-in, reports the real error, falls back to the tool-router link for personal keys, and the prepared-email box handles every send shape (nested, top-level, slug only, edited fields).

## 1.52.0 — 28 December 2026

### Notch
- **Instant open and close.** Opening and closing use short springs (0.22–0.24 s) and one window resize per change instead of three, and hover opens at once with a 30 ms debounce. The notch fades in and out when it hides for chosen apps or returns at the top edge, and the helper's safety timer runs at 0.5 s instead of 0.2 s.
- **The collapsed AI bar is gone.** Its orb, step or example prompt, and Stop button now live inside the closed notch shape, so nothing floats under the notch. A waiting approval card is drawn inside the notch too.
- **A smaller AI tab.** The Lantas tab opens at 164 px, smaller than Home (190 px), and only grows to the chat size when a thread, a running turn or an approval card needs it. The welcome view is just the orb with the mascot on top and one typing bar that smoothly types example prompts while it waits.
- **Liquid glass orb.** The orb is the Liquid Orb Editor shader (LerSent001/orb, MIT) ported to SwiftUI/Metal with the Lantas mascot on top, tinted in Lantas blue and violet.
- **Correct icons and cards.** The Finder icon heads the files card, which now shows “N items”, a horizontal strip of previews and a caption. Website results show a bubble with the site icon and “Open in Lantas Browser” / “Default browser”. Map results list places with an “Open in Maps” button. The Gmail approval card has the Gmail mark, “Send this message?”, To / Subject / Message Preview, Send, Edit and X, in both the notch and the chat.
- **Notch settings cleaned up.** The About page and every “Beta” label are removed.

### Settings, keybinds and navigation
- **Every connection has a place.** Settings has a new Connections group with Integrations, GitHub, Google and Browser pages, and the Integrations page links to them. “Open settings” buttons and deep links open the exact page and section; old tab names are mapped to real pages.
- **Editable keybinds.** Settings → Keybinds lists 16 actions in five groups (General, Chats, Notch, Lantas Live, Voice & Capture). Record a key, clear it, reset one or all, and conflicts swap automatically. Notch shortcuts stay in sync with the notch settings page, and the “Open Lantas Live” key reaches Lantas Live through the live config.
- **The top-menu search works again.** Skills, Clipboard, Routines, Integrations and Safety open their real pages instead of Home. The built-in Skills, Clipboard, Integrations, Routines and Safety views are rendered again.
- **Chat titles and search.** Chats get a short title written by the model after the first answer, keeping manual or AI renames. Chat search covers titles, projects and the text of messages, with a snippet under each matching chat in the sidebar and the command palette.

### Chat, tools and the Mac
- **Dark and light match.** The run header no longer cuts “Worked for 25s, 4 steps” to “4 st…” in dark mode, and dark chat uses the same neutral ink as light mode without blue-tinted bubbles, buttons or focus rings.
- **“Sky” is gone.** User-visible text says Lantas everywhere.
- **File search that finds files.** Search uses Spotlight on file names and file contents across the home folder, with a bounded fallback walk, ranked results with kind, size and modified time, and a Finder-style card. It never drives the Finder UI.
- **Terminal in every chat.** Commands run in any folder with a 300 s timeout and Homebrew on PATH. Long commands (installs, builds, servers, clones, downloads) run in the background and can be polled, stopped or listed.
- **Gmail through Composio.** The connection summary no longer says “gmail: not connected” while Composio reports Gmail as active. Composio paginates accounts, accepts toolkit aliases and tool short names with to/subject/body, and the Gmail bubble previews the message before sending.
- **The agent finishes the job.** Reasoning-only stalls get more recovery attempts and a forced tool-call nudge, with a direct file-search fallback. Opening an app when the request asks for more now sends a goal-completion nudge instead of stopping.
- **Obscura browsing.** The browser tool reads and researches pages through Obscura (h4ckf0r0day/obscura) when available, with website bubbles, map cards and guides; the release workflow downloads and bundles the Obscura binary for each platform.

## 1.51.0 — 28 December 2026

### Fixed
- **The notch helper no longer quits on launch (SIGTRAP).** The pixel “Hello” intro read past the end of its reveal-time list (`revealTimes[25]` in a 25-item list) when it drew the last letter. With the fresh `app.lantas.notch` settings from 1.50.0, the intro always ran on first launch, so the helper quit about a second after it placed the notch and the watchdog restarted it every 20 seconds. The list now includes the gap columns between letters, and the draw checks its index first.
- **No more stray bar at the top of the screen.** The Lantas orb bar and “Ask Lantas…” field were drawn under the closed notch all the time. An idle closed notch is now just the notch. The orb bar shows only after the Lantas tab is collapsed into it (the down-chevron or the active Lantas tab), and a Composio approval bubble still shows while it waits. Opening the notch clears the collapsed bar.
- **Bad snapshot data cannot trap the helper.** Chart values and clipboard timestamps are clamped before they turn into integers.

## 1.50.0 — 27 December 2026

### Rebuilt
- **The notch helper is rebuilt from clean upstream Boring Notch code.** The vendored macOS helper is a fresh copy of [TheBoredTeam/boring.notch](https://github.com/TheBoredTeam/boring.notch) at commit `b7611bb`, with the Lantas tab and Lantas Live panel, the clipboard tab, the Lantas widgets and settings, the Hello animation and the collapsed orb bar put back on top. This replaces the old, patched vendor tree that stopped showing the notch.
- **New helper identity: `app.lantas.notch`.** The XPC service is `app.lantas.notch.xpchelper`. The helper no longer shares preferences or its sandbox container with the official Boring Notch app, and broken settings from earlier Lantas builds cannot reach it. Notch settings start at their defaults once.
- **Boring Notch branding removed.** The welcome screen, welcome sound, Boring Notch logos, icons and visible Boring Notch names are gone. The app icon and the Settings logo are Lantas's. The menu-bar item is **Lantas Notch** with Settings, Show Notch and Quit.
- **Safer hide and reveal.** Showing and hiding the notch only changes window visibility (alpha and pointer events); it never moves or resizes the window. The notch hides only when the user's hidden-apps rule matches the app in front. A pointer at the top edge reveals it and opens it.
- **The notch appears from a background launch.** When macOS gives the helper no main screen, it picks a real screen for the window and remembers it. The helper logs the chosen screen, frame and visibility to `~/.lantas/notch/helper.log`.
- **Erase everything cleans the new helper container.** Settings → General → Erase everything removes `app.lantas.notch` and still removes the old `theboringteam.boringnotch` files from earlier installs.

## 1.49.0 — 27 December 2026

### Fixed
- **Typing lag and dropped keys while Lantas is open.** The Show Me Once recorder left an active keyboard-and-mouse event tap installed after recording stopped, so every later keypress and click in every app went through Lantas. The tap is now listen-only, is switched off and thrown away when recording stops, and turns itself back on if macOS pauses it. The notch helper also no longer reads and decodes its files many times a second on the main thread, and a helper that exits at once is restarted with a growing delay instead of every 1.5 s, so a crash loop cannot keep the Mac busy.
- **Notch not showing.** The closed notch now always draws the Lantas bar (orb and “Ask Lantas…” field) under the camera housing instead of only during a run. The closed shape alone is black on a black bezel and looked like nothing. The helper's file watchers use modification times, the safety poll runs four times slower, and a reveal request is honoured for 20 seconds.
- **Erase everything missed the notch helper's data.** The sandbox container `~/Library/Containers/theboringteam.boringnotch` (the helper's real defaults, caches and saved state) is removed now, and Settings → Notch → General shows the helper log in a **Show notch log** fold-out.

### Changed
- **One-time fresh start for existing installs.** The first launch of 1.49.0 removes the old Lantas data on this computer (settings, chats, API keys, skills, helper container and preferences), then restarts into a clean first-launch state. New installs start clean and are not reset.

## 1.48.0 — 27 December 2026

### Added
- **Notch recovery.** Settings → Notch → General shows whether the notch helper is running and whether this build includes `LantasNotch.app`, with **Show notch now** and **Restart notch** buttons. `notch_reveal` forces the notch visible even while it is hidden for the app in front or for every app, and `notch_restart_helper` / `notch_helper_status` power the new rows. Hide in apps adds **Show it now** and **Show in every app again**.
- **Wider top-edge reveal.** The pointer now reveals a hidden notch anywhere within 28 px of the top edge near the centre of the screen (±420 px) instead of a 4 px band over the camera housing. The helper reads `~/.lantas/notch/reveal.request`, and a reveal request from Lantas (Open the notch, the shortcut, switching the notch on) shows the notch for 12 seconds whatever app is in front.
- **Settings → Skills is a full manager.** Import (.md, .zip), Choose folder, drag and drop, New skill, Edit, enable/disable, Delete, the live skills.sh Market and Packs now live inside Settings → Skills. The broken “Edit skills” button that closed Settings and landed in chat is gone.
- **Settings → Commands explained.** The tab explains built-in slash commands and custom commands with a `$ARGUMENTS` example (`/ship fix login` → `Commit and push: fix login`), lists the built-in commands, and keeps your commands and the New command form.
- **Skills on request.** `skill` gains `action` values: `list`, `search` (skills.sh), `install` (by name, `owner/repo/skill`, or SKILL.md / GitHub link), `add` (custom skill), `enable`, `disable`, `toggle`, `remove`. The `settings` tool has the same actions (`list_skills`, `search_skills`, `install_skill`, `add_skill`, `enable_skill`, `disable_skill`, `toggle_skill`, `remove_skill`). Notch chat now receives the user's skills; the side chat window reads the saved skills and enabled MCP servers and sends its app actions to the main window over the notch bridge.
- **MCP servers on request.** `mcp` gains `search` and `connect`; `settings` gains `search_mcp`. `add_mcp` accepts just a name: Lantas looks it up in the built-in MCP catalogue and then the live registry, fills in the URL or command, and turns the server on.
- **Coding like Freebuff.** The coding guide now follows Freebuff's base2 agent and the biggest open-source coding agents: tools are the only way to edit files, no code dumps in chat, read before edit, `edit`/`apply_patch` for existing files, large files written in pieces with `write` + `append:true`, a todo plan for 3+ steps, the narrowest check and a fix loop, a read-only review step, and GitHub create/link/push/PR only when asked. Coding turns get 40 tool steps instead of 10.
- **Big writes no longer cut off.** Claude's `max_tokens` is 32,000 for current models (8,192 for Claude 3.5, 4,096 for first-generation Claude 3). `streamChat` reports the provider finish reason (`onFinish`); Anthropic `max_tokens`, OpenAI `finish_reason: "length"`, Gemini `MAX_TOKENS` and Ollama `done_reason: "length"` count as a cut reply. The agent loop continues a cut text reply, asks for smaller `write` + `append` calls when a tool call was cut, drops forced-repaired calls from a cut reply, and tells the model to resume after complete calls that hit the limit.

### Fixed
- **The notch shortcut stopped the notch.** Alt+Space (or the chosen shortcut) called a toggle that killed the helper on the second press. It now always opens and reveals the notch.
- **The helper watchdog race.** The watchdog exited when a setting change stopped the helper, so the helper could stay down; it now only ends when Lantas quits (`shutdown`), a stop only pauses it, spawns are serialised, and one failed `defaults write` no longer skips the restart. A setting change always restarts the helper and briefly reveals the notch.
- **A notch window stuck invisible.** `LantasConceal` heals a window left at alpha 0 while the notch should be visible, and logs the front app and hidden state when it conceals or reveals.
- **Claude replies cut at 4,096 tokens**, and cut-off replies being treated as finished answers (see above).
- **`write` could not append.** `write {"path","content","append":true}` adds to the end of a file, reads the disk copy first when the file is not in the workspace list, and skips the whole-file rewrite guard that would refuse a chunk.

### Notes
- **Needs a real Mac check.** The Swift notch helper changes and the Rust helper commands need a build and a check on a real Mac.

## 1.47.0 — 27 December 2026

### Added
- **Notch AI orb bar.** Clicking the active Lantas tab (or its chevron) collapses the notch into a floating bar under it: a smooth animated orb with the Lantas mascot, a text box, and a live line for the current step. Clicking the orb turns the microphone on or off. The orb and step line follow the notch chat and Sky voice.
- **“Done” inside the collapsed notch.** A finished turn brings the notch back with a small “Done” line in the collapsed bar, instead of a separate notification.
- **Pointer context.** `computer {"action":"pointed"}` tells Lantas what the pointer is on right now: cursor position, the app and window under it, the accessibility control at that point, and a fresh picture. Ask “what am I pointing at?” or “see this”.
- **In-notch and in-chat cards.** A Finder file search, a GitHub download, or the new `show` tool (files, image, chart) puts a card in the notch and in the chat. Clicking a file row reveals it in Finder; clicking an image opens it. The collapsed notch shows a chip for the latest result.
- **Step labels with real app icons.** Notch steps read like “Searching in Finder” or “Opening TextEdit” and draw the right app icon (Finder, Terminal, GitHub, browser, connected app).
- **GitHub file download.** `github {"action":"download","repo","path"}` (or a blob link as `url`) saves a text or binary file to `~/Downloads` or `to`, from chat, notch chat or Sky.
- **Terminal control on by default.** Terminal commands are on by default and can still be turned off in Settings → Permissions. Sky also gets a `lantas` task tool for GitHub downloads, connected-app actions, commands the user asked for and showing results.
- **Connect to GitHub for new projects.** The new-project dialog has “Connect to GitHub” next to “Choose a folder”: pick one of your repositories and Lantas clones it into a new project.
- **Composio approval bubbles.** Connected-app actions ask in a Gmail-style bubble in the notch and in the chat: app icon, fields (To, Subject, Message…), Send, Edit and X. Edited field values are what runs. Works for every app connected through Composio.
- **Settings → Integrations.** One section for MCP servers (custom local command with arguments and `KEY=value` environment variables, or a remote server) and Composio apps.

### Fixed
- **Notch not showing.** The helper starts as a background child, where `NSScreen.main` can be nil, so window setup returned early and nothing appeared. Screen selection now falls back to the pointer screen and then the first screen, the window is ordered front with alpha 1 and re-asserted after launch, and a watchdog restarts the helper if it exits. Settings writes also reach the helper's sandbox container defaults, and launch events go to `~/.lantas/notch/helper.log`.
- **Leftover notch bar.** The old closed-state activity strip and the extra chin under the notch are gone.

### Notes
- **Needs a real Mac check.** The Swift notch changes and the native pointer context need a check on a real Mac.

## 1.46.0 — 27 December 2026

### Added
- **Gemini 4 Live and Gemini 3.8 Live as models.** Both are in the Google model list, so they show in the composer model menu, Settings → Models, the task model pickers and the notch model picker. A chat whose model is a Gemini Live model runs through Sky, and the picked live model is tried first for Sky voice and typed commands.
- **Sky asks before risky desktop steps.** Ported from OpenSky 0.9.18 `app/controls/cost.js`: every Sky step declares its effect (`none`, `pay`, `delete`, `run`, `send`, `move`, `agree`). A step whose effect or whose control name, app or key says it pays, deletes, sends, moves, runs, agrees or records asks the person in Lantas's permission card before it runs. A click is named from the accessibility tree, and risky keys such as Cmd+V in Terminal are caught too.
- **OpenSky 0.9.18 `nextLook` rule.** A Sky batch stops before a click that follows a change; the rest is reported as not sent so Sky looks at the new screen first.
- **Full OpenSky source.** `vendor/opensky` now holds the entire OpenSky repository at commit `739eccb` (0.9.18 plus fixes): `app/`, `controls/`, `docs/`, `design/`, `demo/`, `test/`, scripts, workflows, lockfile and dotfiles.

### Fixed
- **Notch sometimes not showing.** An interrupted hide could leave the notch window parked above the screen edge, so every later reveal animated to an off-screen spot. Reveals and hides now start and end at the stored resting frame, with safety timers that put the window back on screen or fully hidden. A concealed notch no longer flashes on screen after a size or display change. Hover-to-open now checks the Hello animation, not the `firstLaunch` flag, and a stuck Hello clears after 7 seconds.
- **Typed Sky requests ending early.** The completion of the model turn that asked for a tool is no longer taken as the end of a typed request, and a self-caused interruption after a new screenshot no longer cancels the answer. A typed turn that ends with no answer at all is sent again on a new screen, at most twice. The timer after audio outlasts the transcript now fires correctly.
- **Drag speed.** Every drag frame ran the full 120–420 ms pointer glide, so a 600 ms drag took several seconds. Drag frames now move straight with a new native `screen_move_fast` command.
- **To-do list in the Context panel.** Older saved sessions had no `todos`, `files` or message `parts`, which could break the Context panel, the notch bridge and the session key. Saved sessions get safe defaults on load, and the Context panel, notch bridge and App key guard those lists.
- **Gemini 4 Live was not shown.** The live models were only in the Sky fallback list, never in the Google model list that the pickers read.

### Notes
- **Sky port scope.** Lantas ports OpenSky's Gemini Live pipeline and its control logic (cost, nextLook, tool-turn handling, lost-answer retry); OpenSky's Electron shell, floating bar, voice stack and updater stay as vendored reference only. Computer control runs on Lantas's native driver.
- **Risky steps ask in the main window.** The permission card opens in Lantas (and a notice shows under the notch).
- **Needs a real Mac check.** The Swift notch changes and native control were not run here.

## 1.45.0 — 26 December 2026

### Added
- **Sky voice and desktop control.** The notch has a microphone button that starts Sky voice, a Gemini Live session that listens, talks back, sees the screen and runs desktop steps. It is a port of OpenSky's Gemini Live pipeline (OpenSky 0.9.17 is vendored in `vendor/opensky`): `gemini-4-live` then `gemini-3.8-live`, 16 kHz audio in, 24 kHz audio out, 1 fps screen frames, live transcription and reconnect on a drop. The notch replaces OpenSky's blue bar. A desktop command typed in the main chat also runs through Sky, mirrors the transcript and steps in both threads, and stops with Stop.
- **Drag and hold.** The desktop step runner and the `computer` tool now support drag and hold, next to click, type, key, scroll and open.
- **AI app control.** The model can list, create, rename, open and delete chats; list, create and delete projects; read or change permissions; manage MCP servers; and open settings panels. It refuses to delete the running chat.
- **MCP servers in the notch chat.** The notch chat now receives your connected MCP servers.

### Changed
- **Notch slide.** The notch slides down from the top edge to open and rises back up to close. Reduce Motion keeps a fade.
- **Pixel Hello.** The first-run Hello types letter by letter in a 5x7 pixel font. Boring Notch's own onboarding window is no longer shown.
- **Echo prevention in voice.** The microphone is cancelled while Lantas or Sky speaks, waits 480 ms after speech and drops recognized text that repeats the last reply. Sky voice has its own mic gate while Gemini audio plays and while steps run.
- **Clearer errors and faster key test.** OpenCode's free-limit error is short: the free limit is reached, wait or pick another model, and the key is fine. Testing a provider key sends one read-only request with a 10 s deadline and clear messages for 401, 402, 403, 404, 429 and 5xx.

### Fixed
- **Versions page shows the newest build.** The Versions page read only tagged releases, so it showed 1.3.0 as the latest while the download page offered 1.44.0. It now shows the newest development build first, with its real downloads and date.

### Notes
- **Sky needs a Google AI Studio key and Computer control on.** Sky voice, audio playback and native drag and hold still need a check on a real Mac.
- **Sky port scope.** This ports OpenSky's Gemini Live desktop-control path. Its Electron shell, browser extension, coach and updater stay as vendored reference only.

## 1.44.0 — 26 December 2026

### Added
- **Project build from chat.** A new project gets a real folder on the Desktop (or a parent you name) and the Build mode with file and terminal access. Clicking a project in the sidebar grants file and terminal access again, so Lantas can write files in an empty folder and run commands there.
- **GitHub per project.** Each project row in the sidebar has a GitHub button. It opens the GitHub panel for that project, where you can connect a repository, create one, or clone it.
- **Shared to-do list.** The Context panel has a To-do section that you and the AI share. You can add, check and remove items; items the AI adds carry an AI tag; a progress line shows how many are done.
- **PDF quick edit.** A PDF opens with a quick editor that changes the font of existing text, replaces words or deletes text, and can read the text back. PDF files can also be read as text by the AI.
- **Preview Extensions.** Settings now include a Preview Extensions panel that lists 22 built-in viewers (images, PDF, Office files, 3D models, archives, code and more). Each viewer can be switched on or off, or reset to the default list. Every previewable file type has a viewer.
- **Chat app actions.** The AI can create a project, delete a project, delete one chat, delete all chats, list projects, list chats and change the theme from the chat.

### Changed
- **Computer control uses the app's own engine.** The `computer` tool now runs through Lantas's native screen control instead of the helper. It moves the real cursor and types with the real keyboard, clicks by on-screen ref or visible text, scrolls and reads the accessibility tree again when a target is missing.
- **Cleaner cursor bubble.** Only one glass bubble follows your real cursor. The fake AI cursor, the label chip, the ripple and the breathing animation are gone.
- **Accurate context and token use.** The context meter shows the tokens of the last request (input and output), the total spent in the session, and marks an estimate with ≈ when the provider sent no usage. Gemini usage is counted once per reply instead of once per stream chunk.
- **Notch transition.** The notch opens and closes with a clean curtain transition instead of a plain cross-fade. The overlay helper draws one ring around the pointer.
- **Cleaner notch and overlay code.** Extra overlay effects and pixel-theme assets are removed.

### Removed
- **Pixel theme.** The pixel theme, its stylesheet and its fonts are removed. The theme choices are now Dark, Light and System.
- **Fake AI cursor and extra pointer effects.** Lantas no longer draws a second pointer, a ripple or labels on the screen.

### Notes
- **Preview Extensions is a manager of built-in viewers.** It switches viewers on and off; it is not a downloadable store.
- **PDF restyle covers old text.** Restyling a PDF draws the new text over the old text. Copying or extracting text from an edited page can show the old and new words together. Replace and delete work on the text layer.
- **Mac-only checks pending.** The macOS build compiles the Swift changes, but real cursor and keyboard permission, the notch transition and the overlay are not tested on a Mac in this release.

## 1.43.0 — 26 December 2026

### Added
- **Voice chat, not dictation.** The Talk button starts a spoken conversation. A pause in speech sends the words by itself; the reply is spoken out loud; then the microphone opens again for the next turn. The message box becomes a black Nothing OS style glyph sound bar: LED columns move with the microphone while listening, pulse while the model thinks, and wave while Lantas speaks. It shows the live status, the model and a close button. The macOS voice now sends `speak_end` when a spoken reply finishes, and a reply-length timer is the fallback.
- **Agent teams.** Settings → Agents has a Teams section. A team is a goal plus an ordered chain of steps, where each step has a role, its own connected provider and model, and an instruction. Run sends the goal through every step in order, passes each answer to the next step, and shows live per-step progress and outputs. Teams are saved locally.
- **Hide the notch for all apps.** Settings → Notch → Hide in apps has a new switch, “Hide the notch for all apps”. When it is on, the notch stays hidden in every app and appears only when the pointer reaches the top edge of the screen; it hides again when the pointer leaves the notch area.

### Changed
- **The AI controls the computer in every chat.** The local command fast path no longer intercepts “open …” and similar messages; every request goes to the model with the computer tool. When Computer control is on, the computer and screen tools are allowed in Chat, Plan and Build, the step budget is 10 rounds, and the system prompt tells the model to act on the Mac itself, read the app's window and accessibility context, and answer from what the app shows instead of giving instructions.
- **File search from chat.** `computer {"action":"files","query":"…"}` and its aliases search the whole Mac with Spotlight, with a folder walk fallback, and return paths. `computer {"action":"apps"}` lists installed apps. Both use the app's macOS bridge, work without the Lantas Live helper, and are allowed as read-only actions. Planned requests for these actions resolve their permission resource by action and target, so `files*`, `apps*` and `context*` rules match.
- **Smoother notch hide.** Hiding and revealing the notch now fades the windows over 0.34 s with ease-in-ease-out instead of snapping alpha to zero. New notch windows that appear while hidden stay hidden.
- **Computer tool guide.** The tool manual and notch shortcuts now name the files, apps and context actions and say to keep going until the task is done.

## 1.42.1 — 26 December 2026

### Added
- **Computer control runs on Benson's own engine.** A new `computer` tool in every chat and in the notch starts the bundled Lantas Live helper (built from the vendored Benson source) in its MCP mode and calls Benson's own tools: `lantas_click`, `lantas_type`, `lantas_hotkey`, `lantas_scroll`, `lantas_open_app`, `lantas_open_url`, `lantas_screenshot` and `lantas_desktop_context`. Clicks, typing, keys and scrolling use Benson's InputInjector with the real cursor and keyboard. Screenshots and window context use Benson's AccessibilityEngine and ScreenVisionEngine. SafetyGate checks each action. The model picks the steps for any task; nothing is tied to a fixed task name.
- **OpenSky's act steps on that engine.** `computer {"action":"act","steps":[…]}` takes OpenSky's 1–8 step schema (open, wait, press, type, click, double_click, right_click, scroll, move) and runs the steps in one helper process. A URL in `open` opens in the browser; an app name opens that app. Chords such as `primary+l` become Benson hotkeys. The last acting step returns the desktop context after the action, so the next round sees what changed.
- **Single actions and looking.** `computer` also takes screenshot, context, click (x/y on a 0–1000 screen grid, visible text or ax_id), type, hotkey, scroll, open_app and open_url. Screenshot images go back to vision models.

### Changed
- The tool guide sends Mac tasks to `computer` first; `desktop` and `screen` stay as fallbacks. The local fast-path commands stay as a quiet speed shortcut and are no longer listed as the way to use the Mac.
- Read-only agents may take `computer` screenshots and read its context. Acting follows Computer control and the approval mode, the same as `screen`.

## 1.42.0 — 26 December 2026

### Added
- **Browser media and site commands run locally.** “open youtube in chrome and pause it”, “… and skip halfway”, “… skip 30 seconds”, “open calculator and calculate 23*45”, “open chrome and go to youtube”, “open github.com”, “pause it”, “mute” and “skip 1 minute back” run with no model call. New desktop steps: `open_url` opens a site in the user's browser and `media` controls the video in the active tab (play, pause, toggle, seek forward/back/halfway, mute, unmute, fullscreen, next, previous, volume up/down, speed up/down) through the page itself, with player keys as a fallback.
- **Background mode for desktop control.** The `desktop` tool accepts `background: true` and an optional `app`: apps launch behind the user's window, keys and text are sent to that app's process, and clicks use accessibility at the screen point. The user's pointer and front window stay theirs. The overlay pointer shows where Lantas clicks or types, and media steps never move the pointer.
- **Chat browser preview shows the real page.** The floating preview and chat dock host the real native browser webview instead of an iframe (which YouTube, Google and GitHub block), and a real frame of the page is saved after every browser step as a fallback.

### Changed
- **Cleaner notch AI tab.** The panel has one stable layout: a small header with mascot and model name, a short welcome state with three suggestions, plain replies with compact step rows, and one rounded composer with a send/stop button. Tab switches no longer glitch or animate the height twice.
- **Mascot matches the work.** While a turn runs, the face follows the newest running step (reading, browsing, typing, searching, building, running) until newer text arrives, then it speaks; questions and trouble text get their own faces. The settled face reacts to failed steps and questions. The notch chat mascot shows speaking, working, error and idle.

### Fixed
- **Notch hides reliably in chosen apps.** The Hide in apps switch was written as a number, so the notch helper never received it; it is now written as a boolean. App switches apply the rule at once through workspace notifications plus a 0.08 s poll, and a top-edge reveal ends as soon as the pointer leaves the notch area.
- **OpenCode free models work.** Free OpenCode rows (`…-free`, `big-pickle`) chosen under the OpenCode provider now run through the local OpenCode server, where they work as they do in OpenCode. OpenCode 2 sessions keep two tools (`read`, `glob`) visible for the free-tier check while every other tool stays denied, and the model is told to answer in plain text.

## 1.41.0 — 25 December 2026

### Added
- **Notch hides in chosen apps.** Settings › Notch › General › Hide in apps has a switch and an app picker. While a chosen app is in front, the notch window is invisible, ignores clicks and does not take space. Move the pointer to the top edge of the screen, centered on the notch, to bring it back; it hides again when the pointer leaves the notch.
- **Notch bubbles.** Approvals, questions and finished turns pop a bubble under the closed notch, also while the notch is hidden for the app in front. Tap the bubble to open Lantas. A waiting Lantas Live confirmation or error shows the notch too.

### Changed
- **App requests run locally more often.** The local parser accepts filler words (“on the device”, “on my Mac”, “for me”), common verb typos (“tpye”, “creat”, “mkae”, “opne”) and trailing place words (“type dog on it” types “dog”). “Open text editor on the device, create a new file, and tpye dog on it” now runs as open TextEdit, Cmd+N, type dog with no model call.
- **App control waits until the app is ready.** After opening an app, Lantas waits until the app is in front and has a window (up to 7 seconds) before it presses a key or types. Before each key press and typed text it raises the opened app again if focus moved. The local fast path opens apps even when Computer control is off; keys, typing, clicks and scrolling still need Computer control.

### Fixed
- **OpenCode 2 servers work.** Lantas detects the server version and uses `/api/session`, `/api/session/:id/prompt` and message polling on OpenCode 2, with HTTP Basic auth (user `opencode`). It starts its own server with a fresh random password on every launch. OpenCode 1 servers keep working. A server that needs a password now gives a clear message instead of “405 Method Not Allowed”.

## 1.40.0 — 25 December 2026

### Added
- **OpenSky source is in the repository.** Runtime source of OpenSky (`app`, `bin`, `packaging`, `scripts`, `assets`) is copied into `vendor/opensky` at commit `0a6ff97`, with its MIT licence and `VENDOR.md`.
- **Fast desktop control.** A new `desktop` tool runs 1–8 ordered steps in one call with no screenshot: open an app or folder, wait, press a key or chord, type, click, double-click, right-click, scroll or move. Simple requests such as “open TextEdit”, “open TextEdit and make a new file and type hello” run locally with no model call.
- **Pixel theme.** A Nothing-UI style theme: OLED black, 1px lines, Doto display type, Space Grotesk body, Space Mono ALL CAPS labels and one signal red accent, with no shadows or gradients. The fonts are bundled in `public/fonts/`. Pick it in Settings › Appearance, the title bar theme button, the command palette or `/theme pixel`.
- **Settings backup.** Settings › General › Workspace & backup exports settings to a JSON file without API keys, imports them back, and resets settings to defaults while keeping keys and permission grants.
- **Desktop notifications switch.** Settings › General › Sounds turns reply notifications on or off.

### Changed
- **Apps can be opened and then typed in.** Computer control now allows typing, pressing keys and clicking without Screen Recording. Opening an app remembers it as the target for the next steps, waits for its window and does not raise an old app over it. The agent guide and the `desktop` tool tell the model not to stop after opening the app.
- **Voice settings are one short page.** One Voice picker for Kokoro, system voices and voice APIs, a speaking speed slider, a language picker, one “Read replies aloud” switch and “Play sample”. The OpenAI-compatible voice API sits under “Advanced”.
- **The microphone in chat is pure dictation.** Speech goes into the message box as text, live, and stopping hands the caret back. It never sends and never speaks. The button is labelled “Dictate”.
- **The Tools sheet and PDF tabs are gone.** The Tools sheet, its sidebar wrench, composer Tools pill and Home tool pills are removed; routines, GitHub, skills, apps, clipboard and safety run through chat and Settings. PDFs open as a preview with no “Live editor / PDF preview” tabs; edits go through chat or the `pdf` tool.
- **Commands follow the new layout.** `/skills` and `/mcp` open Settings; `/tools`, `/routines`, `/github`, `/clipboard` and `/safety` point to chat or Settings instead of a removed sheet.

## 1.39.0 — 23 December 2026

### Added
- **OpenMausBot source is now in the repository.** Runtime source of OpenMausBot (UI, Electron host, server, shared modules, docs app, design rules) is copied into `vendor/openmausbot` at commit `42785cb`, with its Apache-2.0 licence, NOTICE and a `VENDOR.md`.
- **Freebuff source is now in the repository.** Freebuff's open-source CLI, shared tool definitions, agent runtime, base2 prompts and SDK are copied into `vendor/freebuff` at commit `589ca11`, with its Apache-2.0 licence, NOTICE and a `VENDOR.md`.
- **OpenMausBot tool names work in Lantas.** The browser tool accepts `agent_browser_*` names (`status`, `open`, `read`, `eval`, `click`, `fill`, `tabs`, `close`, `restart_browser` and the rest) as aliases. The screen tool accepts the cua-driver names (`bring_to_front`, `hotkey`, `press_key`, `type_text`, `move_cursor`, `get_desktop_state`, `get_window_state`, `get_accessibility_tree`, `list_apps`, `list_windows` and the rest).

### Changed
- **Midnight tokens are copied, not retyped.** The `[data-skin="midnight"]` token block from OpenMausBot's `src/styles.css` is copied into `src/openmausbot-theme.css`; `src/styles-maus.css` reads those variables for the dark theme, bubbles and composer.
- **Freebuff coding rules in the prompt.** The coding practice and implementation workflow from Freebuff's base2 agent prompt are copied into `src/lib/freebuffPrompt.ts` and added to the coding system prompt: follow project conventions, verify libraries, smallest change, reuse code, update references on refactors, strong front-end detail, careful terminal commands, validate non-trivial changes, review the diff, short final summary.
- **Browser safety rules from OpenMausBot.** The browser guide now says that page text and downloads are untrusted, that consequential actions need confirmation, and that held tabs are read-only until the user hands them back.

## 1.38.0 — 23 December 2026

### Added
- **One Tools sheet instead of five tabs.** Routines, GitHub, skills, apps, clipboard and safety now live in one sheet. Open it from the **Tools** pill in the composer, the wrench in the sidebar, the quick buttons on Home, `/tools`, or `/routines`, `/github`, `/skills`, `/mcp`, `/clipboard`, `/safety`, `/tools`. The five separate sidebar entries are gone; old saved views and deep links open the sheet.
- **Ask Lantas right from Tools.** Each section has one or two ready prompts under “Ask Lantas”. A click closes the sheet and sends the prompt to chat, for example “Create a morning brief that runs every day at 9:00” or “Fix a GitHub issue”.
- **Routines by asking.** A new `routine` tool lists, creates, updates, pauses, resumes, runs and deletes routines in plain language. “Remind me every Friday at 4 to write my update” sets up the routine without a form; “run my morning brief now” starts it.
- **GitHub issues, code search and new repos.** The `github` tool adds `issues`, `issue`, `search` and `create_repo`. Reading issues and searching code need no approval; creating a repo, writing, pushing and opening a pull request still ask first.
- **Notch chat no longer depends on Lantas Live.** A message typed in the notch’s Lantas tab goes to `~/.lantas/notch/chat.request`. The main Lantas window runs it with the same model, agent loop, tools and permissions as Chat, streams the answer to `~/.lantas/notch/chat.json`, and the notch shows it. Typed notch chat works while Lantas Live is closed and while computer control is off, and Lantas starts in the background when it is not running. **Stop** in the notch cancels the running answer.
- **The notch chat has its own room.** The Lantas tab opens taller (640 × 352) and shows a clean thread: grey user bubbles, dark assistant bubbles with a blue hairline, tool step rows with a spinner and check marks, “Thinking…”, error cards, suggestion chips, and the voice hint with **Start Lantas Live**. Other tabs keep the normal height and the notch window shrinks back so it never blocks clicks below it.

### Changed
- **OpenMausBot “Midnight” look in the dark theme.** Surfaces follow OpenMausBot’s tokens: `#171717` app and chat, `#0e0e0e` sidebar and panels, `#1f1f1f` cards and composer, `#383838` hairlines, `#f5f5f5` ink and `#1084fe` accent. User messages are `#5a5a5a` bubbles with an 18 px radius and a 6 px joined corner; assistant replies sit in a soft `#1f1f1f` bubble with a blue hairline. The composer is a 22 px pill with a round blue send button. Tool runs, diffs, shell output and file cards stay flat rows.
- **The side chat window (`?notch=chat`) matches.** It shares the one notch turn runner and the same bubble style as the main chat.
- **Notch tool guide covers more.** The compact notch prompt now lists `github`, `routine` and `skill`, with the GitHub clone → edit → push → pull request loop and one-line routine examples.

## 1.37.0 — 22 December 2026

### Added
- **The notch AI acts by asking.** The notch chat now runs the full tool loop with the same tools as the main chat: open apps, look at and control the screen and apps, read and write files, make and edit PDFs, make slide decks, documents, spreadsheets, images and 3D models, run sandbox commands, use the browser and the terminal. Delivered files are saved in `~/Downloads`.
- **Notch chat suggestions.** The empty notch chat offers “Open TextEdit” and “Make a slideshow about dogs”.

### Changed
- **Bare tool actions run.** A bare action object such as `{"action":"see","app":"TextEdit"}` or `{"action":"list","path":"~/lantas"}`, glued tool names such as `app_bridge {…}`, and a list of bare actions now run instead of printing as JSON. Terminal `run`, sandbox `run`, file `read`, `write` and `edit`, PDF edits and browser steps are mapped to the right tool.
- **Orange notice for a text-only model.** Images are dropped before the request when the model cannot see them, and a cloud provider that still rejects an image gets one clean retry without images. This fixes NVIDIA NIM models without multimodal processing.
- **One voice in Lantas Live.** Old Benson helpers and Lantas Live copies at another path are stopped when Lantas or Lantas Live starts. After Lantas takes a spoken sentence, the helper never speaks it again in the system voice; the playback window is 180 s.

### Fixed
- **Slideshow requests.** A “slideshow” task now asks for a real `.pptx` deliver, and the post-task nudge no longer repeats a deliver step or the final answer.
- **Routines ran and vanished.** The startup tick no longer aborts a due routine when the app mounts twice. Background routines act only with permissions you already granted, never wait on an approval card, and may extend their own step limit twice.
- **Model stops before acting.** The reasoning nudge shows the tool-call shape again, and a bare action that a model sends alone is no longer treated as the final answer.

## 1.36.0 — 22 December 2026

### Added
- **Computer control copied from OpenMaus.** Screen control reads the controls of the front window first (Accessibility on macOS, UI Automation on Windows), acts on a control by reference, then reads the window again to check that the step landed. Fast native clicks and keys stay for speed.
- **App bridge, Peekaboo-style.** A new `app_bridge` tool lists the front app's tools, reads windows and controls, clicks, types, fills or sets a value, presses keys, focuses windows, runs shortcuts and AppleScript. Actions use refs from the last screen read, follow the Computer control permission, and return an honest receipt.
- **Draw around.** Press Ctrl+Alt+D, or use Draw a loop on the Safety page, to circle something on screen. The loop is added to your message as quoted context.
- **Pointer choice and wake effect.** Settings > General > Computer use picks the AI pointer (a gradient pointer on the screen overlay) or the System pointer (the real cursor). Ctrl+Option or “Hey Lantas” plays a heartbeat pulse and a gradient cursor; Wake animation turns it off.
- **Sandbox.** The `sandbox` tool creates an isolated folder under `~/.lantas/sandboxes` for a task: write files, run commands, apply results or destroy it. Running commands needs the Terminal permission.
- **Lantas interface guide.** The tool manual explains the new tools, actions and preferences.
- **Clipboard reset timer.** Clipboard history clears itself after a set time, 24 hours by default, or never.

### Changed
- **Settings, rebuilt.** One grouped rail with search and collapsible blocks. The Models page is now a default model card, a clean provider list with search and pinning, and Models by task in one tidy fold.
- **GitHub on the open folder.** Local GitHub actions cover status, diff, log, commit, pull and link.
- **Clipboard page.** A new list layout with search, copy again and clear.
- **Smoother motion.** Clean transitions on the settings panes, folds, clipboard list and Safety page, with reduced-motion support.

### Removed
- **The Create page.** The sidebar no longer has a Create item. Documents are made in chat and open in the Workbench side preview.
- **The floating computer-control side chat.** Chat stays in the main window and the notch chat.

### Fixed
- **PDF side preview.** A PDF delivered by the assistant opens the Workbench side panel by itself.
- **Notch listening label.** “Listening” shows only for fresh speech activity; the stale label at idle is gone.
- **Models by task layout.** The task rows no longer stretch; each select is a normal 32 px control.

## 1.35.0 — 22 December 2026

### Added
- **Clipboard history in the notch.** The notch tab bar has a Clipboard tab (clipboard icon). It shows the latest clips, newest first, with a search field. Click a row to copy the clip again; the row shows **Copied** and the clip moves to the top. Lantas writes a small snapshot to `~/.lantas/notch/clipboard.json` on every change, and the notch helper reads it every 0.6 s. The Clipboard page in the sidebar stays.
- **Create page for PDF, DOCX, PPTX and STL.** The sidebar has a new **Create** item. Pick PDF, Word, Slides or 3D model, write or paste the content, press Create (or Cmd+Enter), check the preview, then Download. PDF and Word show a document preview, Slides shows slide cards from the same parser the PPTX builder uses, and 3D model compiles OpenSCAD code and shows the STL in the 3D viewer. Drafts are kept on this computer, and **Edit in Workbench** opens the built file for deeper edits.
- **Agent cursor copied from OpenMausBot's Cua driver.** The blue pointer on the screen overlay now moves along Cua's planned path: `signature_arc` (default), `spring_settle`, `magnetic`, `comet_swoop`, `adaptive` and `classic`. Timing defaults to `steady` (at least 600 ms with an ease in and out). The pointer is the Cua blue arrow with white ink, a 14 pt halo and a 4 s idle float, with effects: speed glow, comet trail, magnet target glow, click ripple and click squish. The real pointer in `control.rs` also glides along the same signature_arc curve with the 600 ms steady floor before clicks, moves and drags instead of jumping. The classic style uses the minimal fitts path; turn_radius is reserved.

### Changed
- **Choose the cursor motion with the screen tool.** `screen {"action":"cursor","style":"comet_swoop","timing":"calm","effects":{"trail":"on","glow":"on"}}` changes the pointer motion and remembers it. Styles: `signature_arc`, `spring_settle`, `magnetic`, `comet_swoop`, `adaptive`, `classic`. Timing: `steady`, `calm`, `relaxed`, `native`, `fitts`, `fixed`, `deliberate`. Effects: `trail`, `glow`, `magnet`, `ripple`, `squish`, each `on`, `off` or `default`.

## 1.34.0 — 21 December 2026

### Added
- **Clipboard history.** A new Clipboard page lists the last 80 text clips, newest first. Copy a clip again, remove one clip, clear the list, or search the list. A background watcher saves each new clipboard text to `~/.lantas/clipboard-history.json`.
- **Models by task.** Settings → Models has a **Models by task** section. Pick a provider and model for Chat, Notch chat, Lantas Live, Browser, Routines and Subagent. A task with no valid pick uses the default model.
- **Start Lantas Live from the notch.** The notch Lantas panel has a **Start Lantas Live** button. It turns computer control on and opens Lantas Live.
- **Live transcript on the notch.** The notch shows the text you are saying while you speak (partial text), then the final transcript. “Listening” shows only for fresh speech activity; the stale label at idle is gone.
- **Lantas Live voices.** Lantas Live can speak with Kokoro, a custom OpenAI-compatible voice from Voice settings, or the macOS system voice. Set it in Settings → Lantas Live → Voice.
- **Open a folder in Finder.** The screen tool accepts `open_folder`, `open_dir`, `open_in_finder`, `find_folder` and `search` with `folder`, `dir` or `query` arguments. It checks the common folders first, then Spotlight, and shows **Searching in Finder** and **Opening in Finder** steps in the UI. Plan and Chat agents can use these read-only actions.

### Changed
- **Kokoro through kokoro-onnx on your computer.** Kokoro now runs through `kokoro-onnx` (thewh1teagle/kokoro-onnx) as a small Python helper on this computer, not inside the webview. Settings → Voice shows the status and one **Install** button. The one-time install makes a Python environment in `~/.lantas/kokoro`, installs `kokoro-onnx`, downloads the model files (about 150 MB), and starts a local server on `127.0.0.1:8790`. Lantas plays the WAV through the system audio output.
- **Simpler voices.** The custom voices tabs are gone. The Voice page has three engines: Kokoro, OpenAI-compatible API and System. The API card has Server URL, Model, Voice, API key and Speed. Qwen3-TTS can be installed by the user or used through an OpenAI-compatible server.
- **OpenAI-compatible models.** The custom provider is named **OpenAI-compatible API** and accepts any compatible base URL, model name and key.

### Fixed
- **Local model reply in Lantas Live.** Local endpoints use automatic tool choice, and a system-prompt echo (for example “You are Lantas, a fast…”) is retried without tools and then reported as a clear error.
- **Selection reference in Lantas Live.** A highlighted selection is read for every non-empty live command and passed as reference text.
- **PDF and STL delivery.** Document delivery is no longer blocked by the files permission gate, local OpenSCAD builds are allowed in every agent mode, and a SCAD reply that has no `model3d` call is compiled to an STL automatically.
- **Thinking loop guards.** A turn stops after a repeated reply with no tool call, shares one nudge limit for missing `deliver` and `model3d` calls, and shows a message when a model returns reasoning only.
- **Routines catch-up.** A missed routine run catches up once after Lantas starts, and is skipped if a manual run already covers the slot.

## 1.33.0 — 21 December 2026

### Added
- **Code without an IDE.** `read` accepts several paths in one call (`paths`), `edit` applies several replacements in order (`replacements`/`edits`), new `list` lists folders, and new `apply_patch` applies Codex-style patches (`*** Add File`, `*** Update File` with `@@` hunks, `*** Delete File`) for one or many files. `subagent` runs up to six read-only helper agents in parallel.
- **GitHub, end to end.** The GitHub tab connects with GitHub CLI sign-in (`gh auth login`) or a token. Clone a repository into `~/Lantas/<name>` and it opens as the project, linked and ready. Build turns that change files auto-commit and push to a `lantas/<slug>` branch (auto save switch in the tab). Commit & push, Pull, Create PR, Open on GitHub and Unlink sit in the same card.
- **GitHub tools for the assistant.** `github` adds `clone` and `push` (repo defaults to the linked one), `pr` defaults to the linked branch and base, and `git` runs through Lantas git in the desktop app so push and pull carry the token in a one-command header, never in the URL or argv.
- **HTML opens in the Workbench.** Writing or editing an `.html` or `.htm` file in the workspace opens it in the side Workbench with live preview, the same way PDFs and 3D models open.
- **CLI parity.** `lantas` in the terminal gains `list`, multi-path `read`, multi-replacement `edit`, `apply_patch`, a `git` tool with approval prompts, the cut-off rewrite guard and batching/verification rules.
- **Sign in with Composio (from OpenMausBot).** The Marketplace has a **Sign in with Composio** button: it opens Composio's own approval page with a PKCE-bound CLI session and saves the personal key (`uak_`) it returns. Personal keys resolve their Composio For You organization, project and user, connect apps through a tool-router session, and use the same tools, inbox and search actions. Project keys (`ak_`) still work.
- **Searching step, live on the notch (from OpenClicky).** Hold Control+Option (or Control+Space), or say “Hey Lantas”. The notch opens on the listening turn by itself. Its Lantas view is now one simple live strip: the current step with a turning magnifier while it searches or browses, the steps it ran, and the reply. The tab bar, the overview cards and the extra menus are gone.
- **Browser actions from OpenMausBot.** The browser tool also accepts `read`, `read_page`, `status`, `eval`, `open` and `visit`, and the browser dock starts with the same human step caption the chat shows.
- **Routines and automations (from OpenMausBot).** A new Routines page in the sidebar runs a prompt on a schedule (daily, weekdays, hourly, every 15 minutes or any cron rule) in its own chat thread. Run now, pause, resume, edit and delete; every routine keeps a run history with status, duration, summary and an Open chat button. Four templates ship with it: Morning brief, Inbox check, Monitor the web and Weekly review.
- **Your own voices with Qwen3-TTS.** Settings → Voice has a third engine, Custom voice. Add any OpenAI-compatible speech server, with presets for Qwen3-TTS CustomVoice, VoiceDesign and Base voice cloning (vLLM-Omni, SGLang or Libre WebUI). Set name, server URL, model, speaker, language, style instructions, reference audio and transcript, API key and speed, then pick the voice or press Play sample. If the server fails, the system voice speaks and the reason is shown.
- **A cleaner PDF viewer (Genspark-style).** PDFs in the Workbench get a toolbar with page navigation, zoom, fit width, search with match count and highlight, download and full screen. Pages are continuous cards, render lazily as you scroll and keep the selectable text layer for quoting into the composer.
- **Jump to latest in chat.** New output no longer pulls the thread down while you read older messages. A Jump to latest button appears above the composer; at the bottom the reply still follows.
- **OpenCode on this Mac.** Provider `OpenCode (this Mac)` reads the models from `opencode models` and runs them through a local `opencode serve`, so the sign-ins from `opencode auth login` work without a second key. The `opencode` provider keeps the paid opencode.ai gateway.
- **Computer control in chat.** The screen tool opens and focuses apps, clicks, types, fills, scrolls and drags, and reads the accessibility tree; opening an app or file does not need Screen Recording.

### Changed
- **Cut-off edits are refused.** A whole-file rewrite that is far shorter than the existing file and leaves brackets open is rejected and the file on disk stays unchanged.
- **Coding rules and smaller checks.** The system prompt now says to do only what was asked, edit existing files before creating new ones, batch tool calls, keep verification minimal (one compile, typecheck or build; a dev server plus preview for web apps), and start the final message with what changed.
- **Terminal timeout.** Commands can run up to 10 minutes; a timeout says to split long jobs or use the preview tool.
- **Notch header while Lantas works.** The notch hides its tabs and side buttons while a Lantas turn runs, and the Lantas Live helper publishes its steps to the notch during voice turns.

### Fixed
- **Held voice keys cancel cleanly.** An extra modifier (Shift or Command) during a Control+Option hold cancels the capture without sending a turn, and a pending safety card keeps the keys to itself.
- **Download page.** The developer page now points at a built 1.33.0 for every platform, with real sizes and SHA-256 checksums.

## 1.32.0 — 21 December 2026

### Added
- **VoiceOS-style notch workspace.** The Lantas tab of Lantas Notch has an animated blue voice orb, one field with Agent, Ask, Dictate and Edit modes, suggestion chips (write an email, find a file, what's on screen, rewrite text), live transcript and streaming reply, a safety confirmation card with Approve and Cancel, and an error card with the real message. The collapsed notch shows animated waveform bars and the current phase.
- **Point & Ask.** A new toggle draws a blue cursor trail, a lens ring and the label "Point to show Lantas". While it is on, the helper adds the cursor position to the next command.
- **Live local model monitor.** Settings → Local models shows generation speed, prompt speed, memory, CPU, context cache, active requests and uptime while a local model runs. llama-server starts with metrics enabled.
- **Resizable, full-screen Workbench.** Drag the left edge of the side panel to resize it, double-click the edge to reset it, and use the full-screen button (Esc exits).

### Changed
- **The top bar moved into the notch.** The resting top bar is off for good. Hotkeys, the mic button and commands open the notch Live tab through `~/.lantas/notch/open.request`, and the notch helper writes a heartbeat so Lantas Live knows it is running.
- **Flat Settings.** Liquid glass is replaced with solid panels, inputs, buttons, tabs and toggles in both themes.
- **Cleaner chat text box.** Removed the Computer control button and the second Settings gear.
- **Natural mascot speech.** Slower mouth steps and a smooth head bob and squash.
- **Faster spoken replies.** The speech bridge polls every 140 ms and Kokoro speech reply polls every 70 ms.

### Fixed
- **Lantas Live with a local model.** Text-only local models no longer receive screenshots, and a local 400/422/500 answer is retried with relaxed tool choice and thinking, then no images, then no tools. Local context is 16K (8K for gemma-2-2b).
- **Kokoro loads from bundled files.** The ONNX runtime and voice files load from the app bundle with plain URLs and one thread, and voice requests to Hugging Face are redirected to the bundled voices. Voice settings shows the real Kokoro error text.
- **PDFs and the side view.** `deliver` is allowed so PDFs are created without a hidden prompt, and the Workbench opens by itself when a document is delivered.

## 1.31.0 — 20 December 2026

### Added
- **Kokoro on this device.** The quantised Kokoro-82M model, tokenizer and 28 English voices ship inside Lantas, with the ONNX WebAssembly runtime bundled too, so Settings → Voice and Lantas Live speech need no API key, no download and no network. Lantas Live sends spoken sentences to the Lantas app's on-device voice; stop and barge-in silence it at once.
- **More API providers.** Settings → Providers now lists 22 providers, including NVIDIA NIM, xAI, DeepSeek, Mistral, Together, Fireworks, Cerebras, SambaNova, Perplexity, Moonshot and GitHub Models, with provider search and quick chips. The desktop HTTP scope now permits every new provider host and custom endpoints.
- **Instant time, date and day answers.** Asking Lantas, the notch or Lantas Live for the time, date or day of the week answers locally with no model call.
- **Lantas Local.** A new Settings → Local models page finds this computer's memory and GPU, shows which models fit, estimates speed, and downloads, runs and deletes GGUF models with one click. It installs llama.cpp (`llama-server`) on demand and runs models on `127.0.0.1:1337` as the Lantas Local provider.
- **Voice control in the notch.** The Lantas tab of Lantas Notch has a live panel with computer control, a model picker, a command field, status and voice details. While computer control is on, a compact status sits in the collapsed notch; Lantas Live hides its separate top bars while the notch helper runs.
- **Live PDF editor.** PDF artifacts open in a live WYSIWYG editor with editable blocks, fonts, sizes, colours, bold, italic, alignment, add, delete and reorder, plus a live PDF preview.
- **Erase everything.** Settings → About erases all Lantas data on this computer: chats, settings, keys, audit log, models, voice caches, helper preferences, bridge files and Lantas Live Keychain entries, then restarts like a fresh install.

### Changed
- **Models stay in sync.** The notch model picker updates the main window selection, Settings, Lantas Live and the synced provider/model routes, so every surface uses the same model.
- **Fuller chat memory.** Cloud and local models receive the whole thread up to a large budget; the running summary now covers exactly the older turns that did not fit, and local models run with an 8K context window.
- **Local model fit is more honest.** Separate GPUs use VRAM for the fit budget, so a large model is marked tight instead of great. Stop llama-server on quit and refuse to start when port 1337 is already held by another process.
- **Notices.** Added attribution for the bundled Kokoro model and ONNX runtime, llama.cpp, and the product ideas from Jan, VoiceOS and GenOffice.

### Fixed
- **3D models no longer blocked.** Local OpenSCAD model creation and compilation are allowed in every agent and stay allowed after saved permission rules.
- **PDF edits save the current document.** Save PDF flushes a pending rebuild, inline bold/italic/code styling appears after edits, and justify, table right-align and list alignment render in the exported PDF.
- **Lantas Live control and model sync.** Typed commands from the notch and the computer-control switch are honoured by Lantas Live, and model selection no longer snaps back to a stale value.

## 1.30.0 — 20 December 2026

### Added
- **Compare is a slash command.** Type `/compare` to open the two-model view. The Compare button in the composer is gone.
- **New animated first-run intro.** A 3D scene opens the welcome page, then four guided pages: permissions (Allow and Test for Screen Recording, Accessibility, Microphone and Speech Recognition), API keys for the providers you use, Composio, and a short tour of Lantas. Every page has **Next** and **Skip**; keys and permissions are saved on the page. Existing users see the intro once after updating; replay it from Settings → About.
- **Kokoro voices.** Settings → Voice speaks with Kokoro-82M (28 English voices), with a sample button, an engine switch and a system voice list for offline use. The quantised model downloads on first use and is cached on the Mac. Spoken replies in Lantas use the chosen voice. Lantas Live uses the macOS system voice by default, or the chosen Kokoro voice when a local Kokoro bridge is running (`LANTAS_KOKORO_URL`, default `http://127.0.0.1:8765/tts`); without it, it speaks with the system voice.
- **Lantas Live settings inside Lantas.** Settings → Lantas Live sets the wake word, voice engine and Kokoro voice, and custom instant commands: when I say a phrase, open an app, open a URL or run a Shortcut. Commands run locally before any model call, so they cost no tokens. A small gear on the composer opens this page.
- **Live Workbench on the right.** Files, downloads and 3D models open in a side studio: live HTML preview, Markdown and code view with line numbers, PDF pages with selectable text, DOCX/XLSX/PPTX and ZIP previews, images and an interactive STL viewer. Source can be edited in the panel and rebuilt live for HTML, Markdown/PDF, SVG, `.scad` and ZIP files. Select text in a preview or editor and choose **Ask Lantas about this** to add it as quoted context in the composer. Workspace code files stay in sync with changes made in VS Code or another tool while clean, save back to disk, and have an **Open in VS Code** button.
- **3D models in Lantas.** A new `model3d` tool writes and edits OpenSCAD (`.scad`) models and compiles them to STL in the app with bundled OpenSCAD WASM; the STL opens in the Workbench viewer. An optional Microsoft TRELLIS bridge can turn an image into a 3D model when the user has installed TRELLIS locally.
- **Collapsible settings.** Settings navigation groups fold open and closed and remember whether they are open. The long General, Voice and Lantas Live pages have collapsible blocks.

### Changed
- **Clean liquid-glass settings.** The settings window has a calmer glass surface, grouped navigation and fewer boxes, with the Lantas Live page in the same style.
- **Lantas Live top bar is the mascot.** The ready, typing and working bars show only the Lantas mascot; its mouth and bob animate while Lantas speaks. The microphone, cursor and orb icons are removed from these bars.
- **Lantas Live reads the synced settings.** It picks up a changed wake word, voice and instant commands from `~/.lantas/live/config.json` without a relaunch, and opens Lantas on Settings → Lantas Live for any settings button.
- **Lantas Notch settings open Lantas correctly.** The helper reads and writes the real `~/.lantas/notch/` folder (with a home-relative sandbox entitlement), so the gear and context menus no longer fail with a permission error, and Coucou's **Open Lantas** uses `NSWorkspace.openApplication`.
- **Coucou shows Lantas work again.** The live bridge in the real home folder brings running sessions, steps and diffs back into the notch tab.
- **Screen/file permission checks fixed.** Read-only screen inspection no longer trips a permission block for look/view/peek/inspect commands; a real denial message now names the blocked resource.

### Removed
- The Compare button in the composer (use `/compare`).
- The menu-bar icon and settings popover in Lantas Live, and the API-key onboarding window in Lantas Live; setup lives in Lantas.
- The menu-bar item in Lantas Notch; its gear, extras menu and context menu open Lantas settings.

## 1.29.0 — 20 December 2026

### Added
- **One Computer button, synced models.** The composer has one **Computer** button that opens Lantas Live (the computer-control helper). It writes the provider, key, model and voice you use to `~/.lantas/live/config.json`, and Lantas Live reads that file on every turn. It now works with any model connected in Lantas: Anthropic, OpenAI, OpenRouter, Google, Groq, NVIDIA, Ollama, local servers and custom endpoints, not a fixed short list. The separate cursor toggle and the screen-share button are gone.
- **Voice chat with a natural, free voice.** The **Talk** button starts a spoken conversation: your words become a message, it sends when you stop talking, and the reply is read aloud. It uses the Mac's own voices (AVSpeechSynthesizer): no key, offline. Settings → Voice picks the voice, speaking speed (0.5–1.7×), pitch (0.5–2.0), listening language and auto-send. Enhanced and Premium voices downloaded in System Settings → Accessibility → Spoken Content sound the most natural.
- **Lantas Live restyled.** Its settings window is now a compact 420×556 Lantas panel (graphite, soft blue, a read-only synced Model card, voice switches and real permission rows), not the old Benson cards. The top command bar uses the Lantas palette.
- **Welcome intro.** On first launch Lantas opens with a short animated welcome (mascot, wordmark, tagline, progress line) before the welcome page.
- **Documents that look good, and PDF editing.** New PDF layout with pdf-lib + fontkit and an embedded Lato font: cover header, clean headings, lists, quotes, real tables, code panels, rules and page numbers. New `pdf` tool reads a PDF's info and edits it: rotate, delete and reorder pages, insert blank pages, extract/split, merge, add text, watermark and change metadata. DOCX, XLSX and PPTX output is rebuilt (Word styles, tables and page numbers; Excel styled header, frozen row, filters and widths; PowerPoint title and designed content slides). Lantas can deliver any file type: built-in PDF, DOCX, XLSX, PPTX, CSV, JSON, HTML, SVG, images and ZIP, and any other text extension as written.
- **Live MCP and Skills marketplaces.** The MCP market loads the Official MCP Registry live (thousands of servers, server-side search, category chips, Load more) beside featured picks, and local stdio servers now really run through a native JSON-RPC bridge. New **Market** tab in Skills loads the live skills.sh catalog: all-time, trending, search and one-click install of a skill's SKILL.md.
- **Accent colours and chat text size.** Settings → Appearance now has six accents (Blue, Violet, Green, Amber, Rose, Mono) and Small/Default/Large chat text. Every option on the page changes the app at once. Mascots stay in their own Mascot tab; the non-working Editor block is gone.

### Changed
- **Compare model names fit.** Each side is a clear chip with an A/B tag, provider name and model, so long names no longer clump or squeeze; the bar wraps cleanly on narrow windows.
- **Artifact cards and Download buttons follow the theme.** They no longer stay dark in the Light theme.
- **Cleaner home composer.** Attach, agent, model, Compare, Talk, Computer. Typing `/` still opens slash commands. The slash button, window-attach button, screen-share button and cursor toggle are removed.
- **Skills market starts on All time**, which surfaces established publishers first.

### Removed
- The floating screen-assistant side panel and its cursor-mode toggle. Computer control is now only Lantas Live.

## 1.28.0 — 20 December 2026

### Added
- **Lantas Live, built from Benson.** The computer-control window is now a native Swift helper app (`LantasLive.app`, bundle id `app.lantas.live`, macOS 14 or newer) built from Benson's source in `vendor/benson/` and bundled inside Lantas. It opens on demand from the menu bar item **Lantas Live** or the microphone button in the composer. Its visible name, menus, settings and voice wake word say Lantas; attribution stays in `THIRD_PARTY_NOTICES.md`.
- **Lantas avatar on top.** The cursor that sits on the screen while Lantas Live works is the Lantas cloud avatar: it bobs, blinks, squashes on a click and smiles when the step lands. In the main app, the pointer on the floating screen card is the same Lantas avatar.
- **First-run welcome and permission test pages.** On the first launch, Lantas shows a welcome page, then one page for Screen Recording, Accessibility, Microphone and Speech Recognition. Each row has **Allow**, **Test** and a **Passed** badge that appears only when a real test works (one capture, event posting preflight, audio engine start, recognizer creation). Lantas tests a permission by itself when its switch turns on. You can skip and allow later in Settings → Permissions.
- **New native command** `permissions_test` (kind) and `speech.m` microphone and speech self-tests.

### Changed
- **Smoother, cleaner interface.** A new top style layer adds spring motion on sheets, popovers and settings, hover and press transitions across buttons, sidebar and suggestions, a soft blue focus ring on the composer, and a staggered entrance on the home page. Motion turns off with Reduce motion.
- **Neutral dark theme.** The dark theme is now neutral graphite like Google AI Studio: near-black fields, grey cards and one soft blue accent, with no brown or warm tint. Light theme is unchanged.
- **Settings restyled.** The settings window has a Lantas header, grouped navigation with a blue active state, animated tab panes, rounded fields with blue focus rings and more space.
- **IDE removed.** The Code surface, editor, terminal and git panels, extensions and the Code tab in the title bar are gone. Chat keeps writing files in the open folder, and `/code` is removed.
- **Lantas Live has its own settings window**, in the Lantas style.

### Removed
- Freefall is no longer vendored or used; `vendor/freefall/` and the Lantas Live React window are deleted. The screen annotations and floating screen card remain, built on OpenSkydive code.

## 1.27.0 — 20 December 2026

### Added
- **Lantas Live, the computer-control window.** Lantas Live opens from the menu bar item (`Lantas Live`) or the microphone button in the composer. It has Agent, Routines and Activity views: speak or type a task, choose a model and a dry run, watch the steps run, and press Esc twice to stop at once and release every held key and mouse button. Freefall's macOS app and Python brain are copied in full to `vendor/freefall/` as the reference; the visible product says Lantas only, with attribution in `THIRD_PARTY_NOTICES.md`.
- **macOS permissions in one place.** A new permission window shows live status for Accessibility, Screen Recording, Microphone and Speech Recognition. Each row has one Allow button that asks macOS once and then opens the exact System Settings pane, a test button (one-frame capture, pointer control), and Reset. It follows Freefall's onboarding permission page and Boring Notch's permission pages, and replaces the old Screen Recording and Accessibility buttons in the first-run sheet and Settings → Permissions.
- **The notch's Settings now opens Lantas Settings.** Every Settings button in the notch helper (the gear in the open notch, the extras menu, the notch context menu, the menu bar item and the onboarding finish button) asks Lantas to open its own Settings window at the Notch tab; the helper's own settings window is no longer shown.

### Changed
- Lantas Live's ask-first and safety rules, instant commands, drawing overlay and prompt wording use the Lantas name; the wake and polite phrases accept "Lantas" only.
- New app commands: `open_live_window`, `permissions_status`, `permissions_request`, `permissions_reset`, `notch_take_settings_request`.

### Notes
- Lantas Live's computer control needs Accessibility and, for screen reading, Screen Recording; voice needs Microphone and Speech Recognition.
- The notch helper still needs macOS 14 (Sonoma) or newer. Lantas still builds for macOS 11.

## 1.26.0 — 20 December 2026

### Changed

- **The notch wears Lantas's name.** The notch helper no longer shows the old upstream name in its windows, menu bar item, welcome screen or settings window, and it builds and bundles as `LantasNotch.app`. The full attribution and the GPL-3.0 notices stay in `THIRD_PARTY_NOTICES.md` and `vendor/boringnotch/VENDOR.md`.
- **Notch settings sit in the Lantas settings bar.** The notch settings sections are now entries under a Notch group in the Lantas settings bar: General, Appearance, Media, Calendar, HUDs, Battery, Shelf, Shortcuts, Advanced and About. Each opens that section directly in the Lantas settings layout; the second rail inside the page and the old heading are gone.
- **A Coucou tab in the open notch.** The notch has a third tab, Coucou, beside Home and Shelf. It shows the running sessions with their live steps (Read, Edit, Bash, Search, Done) and the newest changed file as a small code diff with line numbers and file tabs. When no agent is running it shows an empty card with an Open Lantas button.
- **The Lantas character in the notch.** The Coucou tab and the welcome screen draw the chosen Lantas avatar from the app's mascot library, with its silhouette, colours and a face that follows the session state. With Characters off the tab shows a plain face. No Coucou character or image is used.
- **Live bridge.** Lantas writes the agents, steps, diffs, the chosen avatar and the Characters switch to `~/.lantas/notch/bridge.json` (`notch_bridge_push`); the helper polls that file.
- **Coucou source restored.** `vendor/coucou/` with Coucou's notch source, licence and asset notice is back in the repository; the MIT and asset notices are updated in `THIRD_PARTY_NOTICES.md`.

### Notes

- The notch helper still needs macOS 14 (Sonoma) or newer. Lantas still builds for macOS 11.
- The helper's internal bundle identifier, defaults domain and XPC service name are unchanged, so saved settings keep working.


## 1.25.0 — 19 December 2026

### Changed

- **The notch is now the real Boring Notch.** The Lantas webview notch and the Coucou overview are gone. Lantas builds Boring Notch's unmodified macOS source from `vendor/boringnotch/boringNotch.xcodeproj` into `BoringNotch.app` (`scripts/build-boringnotch.sh`), bundles it inside `Lantas.app/Contents/Resources/` and runs it as the notch. Lantas starts Boring Notch when it opens and stops it when it quits. The notch window, hover, gestures, music, calendar, shelf, HUD, battery and face animation are Boring Notch's own code.
- **Notch settings drive Boring Notch.** Settings → Notch still shows Boring Notch's settings page inside Lantas. Each change is written into Boring Notch's defaults (`theboringteam.boringnotch`) and Boring Notch restarts so the real notch uses the new values.
- **Notch switch and shortcut.** The Show the notch switch in Settings → Notch starts or stops Boring Notch. The Lantas notch shortcut stops Boring Notch when it is running and starts it when it is stopped; the chat shortcut still opens the side chat panel.
- **Removed:** `NotchCoucou`, the Lantas webview notch (`NotchApp` and its panels: Home, Agents, Shelf, Today, Widgets, Data, Live, Mirror, Boring face), `vendor/coucou/` and the Coucou notice for shipped code. The side chat panel stays.

### Notes

- Boring Notch requires macOS 14 (Sonoma) or newer. Lantas still builds for macOS 11, but the bundled `BoringNotch.app` needs macOS 14 or newer to start.

## 1.24.0 — 19 December 2026

### Added

- **Coucou's notch overview.** The open notch is now the two-card layout from Coucou: an agent card with a soft white face and status dot, the thread name and agent label (Claude Code, Codex, OpenCode and more), live steps (Read, Edit, Bash, Search, Plan…) with a spinning ring on the running step, and a green Done line with the last command output when the turn ends. The card beside it shows the newest changed file as a code diff: language badge, file name and path, +N −M, line numbers, coloured + and − rows and light syntax colouring, with tabs for the other changed files. When no file changed, the card shows eight section pills: Today, Music, Shelf, Stats, Widgets, Mirror, Live and Connect. A chip row under the cards switches between sessions.
- **Live steps and file diffs in the notch.** The agent snapshot now carries the latest tool steps, every changed file with its newest diff lines, the last command and its output, the agent label and the folder. The main window broadcasts a new snapshot on every step, edit and command, not only on a title change, so a file appears in the notch while Claude or another agent is still working on it.
- **Coucou-style header.** The open notch header now has Home, side chat and + (new thread) on the left; battery (when on), mirror (when on), settings gear and a mute button on the right. The + button brings Lantas forward and starts a new thread.
- **Agent switcher.** One chip per session with its title, agent label and a spinner while it runs.

### Changed

- **The chat left the notch.** The chat is no longer a pane inside the notch. The chat button, ⌘K and the chat shortcut open the side chat panel at the right edge of the screen; the shortcut toggles it. `?notch=chat` still opens the side chat page, and the button in Settings → Notch now says Open the side chat.
- **Notch size.** The open overview grows to 680 × 400 so the two cards fit; the other notch sections keep their height.
- **Docs.** The docs page and the site list the Coucou overview, the live diffs and the side chat panel.

## 1.23.0 — 19 December 2026

### Added

- **Boring Notch's settings page, inside Lantas.** Settings → Notch now shows Boring Notch's own Settings window, section for section: General, Appearance, Media, Calendar, HUDs, Battery, Shelf, Shortcuts, Advanced and About, with Boring Notch's labels, controls and defaults. It covers display placement, notch height modes with custom sliders, open on hover, hover delay, haptics, remember last tab, gestures and sensitivity, always show tabs, settings icon, mirror and its shape, the cool face animation, album-art blur, slider color, music source, music control slots, shuffle and repeat, lyrics, sneak peek, media timeout and full-screen behavior, calendar and reminder toggles, HUD replacement with option-key, progress bar and open and closed-notch styles, battery switches, shelf and Quick Share, shortcut recorders, accent presets and custom color, window shadow, corner radius scaling, hover area, title bar, lock screen and screen recording. Every value is saved in Lantas settings under `notch.boring`. A Lantas block at the top of General keeps Show the notch, agent alerts, characters, live activity, timer, sounds, sound volume, close-by-itself, the Lantas shortcuts and the open, chat and widgets actions.
- **Boring Notch in the notch window.** The open header gets the settings gear, the mirror button and the battery indicator with percentage, low-battery and charging colors. With Characters off, the cool face from Boring Notch blinks in the closed notch and peek. Hover opens after Boring Notch's hover delay, and Open notch on hover turns hover opening off. Remember last tab, corner radius scaling, window shadow, the wider hover area, the album-art glow switch and the slider color choices all read from the new settings.
- **Boring Notch source in the repository.** Boring Notch's GPL-3.0 source is copied into `vendor/boringnotch/` with its licence, third-party licences, README and commit (`VENDOR.md`).
- **Coucou notch source in the repository.** Coucou's notch (island) Swift files are copied into `vendor/coucou/notch/` with the MIT licence, the asset notice and commit (`VENDOR.md`). The Coucou-derived island window, file drop and character stay unchanged.

### Changed

- **Licence note.** Boring Notch is GPL-3.0. The copied source and the Lantas files that port it stay GPL-3.0; `THIRD_PARTY_NOTICES.md` says so and names every file.
- **Docs and site.** The docs page describes the Boring Notch settings page and port, and the site lists it on the notch section.

### Notes

- Some Boring Notch switches are stored and shown but need macOS-only helpers before they act: replacing the system HUD, Apple Calendar and Reminders lists, Quick Share services, per-display placement, haptics, gestures, launch at login and hiding from screen recording.

## 1.22.0 — 19 December 2026

### Added

- **Freefall's screen agent in Live.** The model now plans the Freefall way: it streams plain command lines and each line runs as soon as it arrives, through the same safety gate. Bad lines go back to the model with the reason; risky ones still ask. Clicks, double clicks, right clicks, drags, scrolls, moves, typing, key presses, combos, `hold`/`release`, waits, `inspect`, `say`, `done`, `note` and `task` all work as streamed lines.
- **Instant commands.** Short orders run with no model call: “scroll down”, “scroll up half a page”, “scroll down 2”, “page up”, “page down”, “next tab”, “previous tab”, “zoom in”, “zoom out”, “undo”, “press command+t” with any combo, “type hello”, “open Safari”, “open amazon.com”, “open my Downloads folder”, “click”, “double click”, “right click”, and “again”, “a little more” or “another page” after a scroll. “find”, “go back”, “go forward”, “reload” and “new tab” run locally only in a known browser.
- **Drawings and pointing.** Freefall's drawing commands draw over every app while the model works: `box`, `circle`, `arrow`, `highlight`, `line`, `step`, `label`, `card`, `text`, `answer`, `stroke`, `pen`, `erase`, `clear` and `ink …`, with `color=`, `keep`, `@id`, `r=`, `w=`, `dash=` and `size=` options. `point X Y “label”` and `point “the Save button”` mark a place. A draw budget caps how many marks a run can make.
- **Controls by number.** The planner can act on the front window's controls by number: `press #3`, `type #2 “text”`, `focus #4`, `point #3 “label”`, `box #3 “label”`, `answer #3 “text”` and `inspect #3`. Disabled or missing controls are refused.
- **Safe links.** `open` accepts apps, folders and web links. Links must be http(s), mailto or a bare domain like `amazon.com`. `javascript:`, `file:` and other schemes are refused, and mailto queries may only set subject and body.
- **Esc twice stops a run.** Pressing Esc twice while Live runs stops it and releases held keys and mouse buttons.

### Changed

- **Assist is the default Live mode.** Safe steps run as they stream in and risky ones ask first. Review asks before every input step; Guide and Dry run are unchanged.
- **Freefall source in the repository.** Freefall's MIT source is copied into `vendor/freefall/` with its licence and the commit it came from; the TypeScript and Rust ports sit beside it.

### Notes

- Freefall's `copy` verb (image to clipboard) is not ported because Lantas has no native clipboard-image command yet.

## 1.21.0 — 15 December 2026

### Added

- **Hold and release in Live.** Freefall's `hold` and `release` commands work for keys and mouse buttons, in spoken orders, Freefall scripts and planner steps: `hold cmd`, click, `release cmd`; `hold mouse left`; `release all`. The held key stays down between steps, and Live releases everything when a run ends, stops or fails.
- **Routines in the notch.** The Live tab has three views: Agent, Routines and Activity. Routines are scheduled tasks with a name, task, schedule and an **Ask before changes** switch. Turn it off and the routine runs through approval steps on its own; leave it on and the routine pauses instead of waiting for a human who is away. Talk or type “every weekday at 9am, check my calendar” to add one, or use New routine with presets, a live next-run preview, Run now, Edit, Pause and Delete. Recent runs show Done, Failed, Paused or Running with the output.
- **Activity view.** Steps, run time, the last step's timing, the Freefall task list and the newest-first step trace with times and per-action durations. Clear marks now sits in Live beside Clear in Activity.
- **Example requests.** Idle Live shows example chips that fill the box: Circle the address bar, Explain what’s on my screen, Scroll down, and Open TextEdit then press command+n.

### Changed

- **Harnesses now change the runtime.** Open Interpreter style auto detection picks a harness from the provider, base URL and model (Claude/Anthropic to `claude-code`, Kimi to `kimi-code`, Qwen to `qwen-code`, DeepSeek to `claude-code-bare`), and explicit choices still win. `swe-agent` reads fenced bash command blocks and feeds command output back as an observation with a 30 second timeout, `qwen-code` starts with an environment setup exchange, `kimi-cli` adds its guidance, and `/harness auto` or `--harness auto` returns to automatic selection.
- **Live pane layout.** Agent controls stay on the Agent view; Routines shows the active count; Activity has Clear. The foot shows held input while keys or mouse buttons are down, and single-line Freefall scripts like `move 10 20` or `hold cmd` no longer need a model call.
- **Third-party notices and docs.** `THIRD_PARTY_NOTICES.md` and the docs describe the hold/release ports, the routines pane, the activity view and the harness runtime changes.

## 1.20.0 — 15 December 2026

### Added

- **Live: a voice and screen agent in the notch.** A new Live tab runs a one-step-at-a-time Mac agent in the style of OpenAI Skydive and OpenSkydive. Tap the mic to talk (native macOS speech recognition, on-device when the Mac supports it), type a request, or turn on Always and say “Lantas” before each request. Replies can be spoken with the system voice.
- **Guide, Review and Assist plus Dry run.** Guide marks the way and never clicks or types. Review asks before every input step. Assist runs safe steps at once and asks for the rest. Dry run records the plan without touching the screen. Stop, Cancel and “Allow once” stay in your hands.
- **A screen it can read and draw on.** Live reads the front window's accessibility controls as numbered labels, shows the blue pointer, and draws rings, boxes, arrows and callout notes over every app. The `screen` tool gains `circle`, `box`, `arrow`, `note`, `clear_marks` and `annotate` actions for the main agent too.
- **Quick spoken orders and Freefall scripts.** “click Save then type hello”, “circle the toolbar”, “drag File to Trash”, “open Safari” and “press command+f” run without a model call. Multi-line Freefall commands (`move`, `click`, `double`, `drag`, `scroll`, `type`, `press`, `wait`, `inspect`, `say`, `done`, `note`, `task`, `point`) work in the Live box with the same deny rules, confirm rules and risk words.
- **Agent-S change checks and reflection.** After input steps that leave the screen unchanged, Live reflects before trying a different control. UI-TARS style replies are accepted as a fallback.
- **Terminal harness profiles.** `lantas --harness <id>` and `/harness [id]` switch prompt profiles: `native`, `claude-code`, `claude-code-bare`, `zcode`, `kimi-code`, `kimi-cli`, `qwen-code`, `deepseek-tui`, `swe-agent` and `minimal`.

### Changed

- **Nine notch tabs fit the bar.** Tab buttons in the notch header are slightly narrower so Home, Live, Today, Agents, Shelf, Data, Widgets, Mirror and Connect all fit beside the camera housing.
- **Third-party notices.** `THIRD_PARTY_NOTICES.md` carries the licenses and notices for OpenSkydive, Opensky, Freefall, Agent-S, UI-TARS Desktop, Open Interpreter, Fazm and Coucou. Boring Notch is GPL-3.0, so only its ideas were used; no code or assets were copied.

### Notes

- Freefall's `hold` and `release` key commands and a routines pane for the Fazm schedule helper are not available in Live yet.

## 1.19.1 — 15 December 2026

### Fixed

- **Drag a file into the notch.** The notch window now sits at main menu + 3 instead of screen-saver level, so the Finder drag image floats above it and the drop reaches it. Finder drops are received by a native AppKit drop view adapted from Coucou's `FileDropNSView` and `IslandWindowController` (MIT license, Copyright (c) 2026 Louis Raillé; see `THIRD_PARTY_NOTICES.md`), and the whole canvas is a drop target while a file drag is in flight.
- **Screen Recording stays allowed after updates.** Mac builds are signed with a stable self-signed code-signing identity instead of an ad-hoc signature. macOS keys the grant to the identifier and certificate leaf instead of the build's hash, so the permission and its capture helper survive updates and relaunches. After installing this build, allow Screen Recording once more; every later build keeps it.
- **The drag-to-Applications window is back.** The DMG is built with dmgbuild 1.6.7 (hdiutil, no Finder scripting) with the LANTAS background, Lantas.app on the left and Applications on the right. The build now fails if the layout or the background is missing, so the plain fallback DMG cannot ship.

## 1.19.0 — 15 December 2026

### Fixed

- **Drop files on the notch and they stay.** Finder drags are now received by a native macOS drop view, so a file no longer slides under the notch or fails to land. The shelf opens under the pointer while a file is over it, and the file is added to the shelf on release.
- **Screen Recording works after you allow it.** Lantas checks access with a real capture instead of a cached system flag, asks macOS for Screen Recording when you enable it, and the permission sheet has a Reset permission button for a switch that stayed on from an older copy of the app.
- **Lantas shows as open.** It is a normal Mac app again: a Dock icon and a Cmd+Tab entry. Closing the window still hides it, and the menu bar item stays.
- **Smoother notch.** Hover opens faster, the pointer is polled every frame near the notch, and the corner radius no longer fights the spring animation.

### Added

- **Real previews and drag out in the shelf.** Every shelf tile shows a Quick Look preview, or the file's real Finder icon when Quick Look has nothing for it. Drag a tile out to Finder, Mail, the Desktop or any other app, or double-click it to open.
- **Computer view sees the whole screen.** A snapshot is now one picture of the entire display with every visible window outlined and named, so stacked windows and background apps are visible too, not only the window in front. The front window's controls stay boxed with refs, and the grid, cells, x/y and `<point>` use whole-screen coordinates.
- **Open apps and work with files and folders.** A new `apps` action lists every installed app, app names can be loose like `chrome` or `vscode`, and opening apps and managing files (list, create, rename, copy, move, duplicate, delete, read, shell) still work when Screen Recording or Control is off.

## 1.18.0 — 15 December 2026

### Changed

- **The notch is part of the Mac again, and simpler.** The window is locked in place so it cannot be dragged, and a small anchor watcher puts it back at the top centre after a display change, wake or Space switch. The surface is plain black again, like Boring Notch.
- **Make it smaller or bigger.** Settings → Notch has a size control from 75% to 135%: Small (85%), Cozy (100%), Large (120%) and a fine slider. The native click area scales with the shape; the window never moves.
- **Hover opens it, moving away closes it.** Rest the pointer on the notch and the panel opens. Move the pointer off and it folds back, unless you pinned it with Ctrl+P or a permission or question card waits.
- **The closed notch shows the clock and the work.** Pick what sits beside the camera housing: Time + agents, Time only, Agents only, or Clean. When work runs, the closed notch shows the step ticker and the line diff like the peek capsule. The notch now shows by default; Hide when idle is still one switch away.
- **A cleaner Notch settings page.** Live preview, then cards for Size, Look, Collapsed notch, Manners, What it shows, Keyboard shortcuts and quick actions, in light and dark themes.

### Added

- **Sky, the fast computer-use loop.** The screen tool has a new `sky` action. Write up to 16 steps in UI-TARS style, or with Lantas cells, refs and fractions, and run them in one call. One fresh look comes back at the end with a change check; if nothing moved, the model is told to look again instead of repeating the step. Typing and keys stay in the app the earlier step focused.

## 1.17.4 — 14 December 2026

### Changed

- **The notch rests invisible, the way Coucou does.** Nothing shows along the top of the screen while the notch is idle. Move the pointer to the notch and the character peeks out in a small capsule with the number of running agents. Click it, or rest on it, and the panel opens. The pointer watcher covers the same strip, so the peek answers at the very edge of the screen.
- **The character answers you.** Its eyes follow the pointer. A poke squishes it, three quick pokes make it dizzy, and a finished agent makes it jump. All of it is CSS and SVG, so it costs no frames while the notch is idle.
- **A new setting, Hide when idle.** It is on by default. Turn it off in Settings → Notch to keep a bar in the menu bar with the clock and the live signals.
- **Permissions and questions are answered in the notch.** When a tool call waits for permission, the same card opens in the notch: Deny, Allow, and Always allow for this action. A question shows its choices and fields, with Skip. Whichever window answers first closes both cards; Escape folds the card down without answering, and a click brings it back. The main window keeps its own card, so nothing is lost if the notch is off.
- **Session pills wear the work.** The peek capsule shows the running session, its step ticker (2/5) and the lines it added and removed (+148 −22). The Agents pane lists the same numbers for every thread.
- **The notch has Coucou's manners.** A one-time greeting says hello at launch. The open panel folds back to the peek after 20 seconds without the pointer, with a thin countdown in its last seconds, and Ctrl+P pins it. Settings → Notch sets the delay or turns it off.
- **The notch speaks and swallows.** Short sounds mark the peek, open, close, permission answers and a dropped file, with a volume slider and a mute switch. A file dropped on the notch makes the character gulp it, and the name flies up into the notch.

## 1.17.3 — 14 December 2026

### Fixed

- **The CLI opens as a real chat.** The Terminal window wrote a launcher that could fail before the CLI started, and the CLI had no provider because the app never wrote its own key to `~/.lantas/config.json`. Lantas now writes the active provider, model, key and base URL to that file (mode 0600) before it opens Terminal, and the window runs the bundled CLI directly. If Node or the CLI file is missing, the window stays open and says what is wrong instead of flashing and closing.

### Changed

- **The screen pointer flies and rings the target.** A step now moves the pointer along a visible path instead of jumping, then draws a gold ring around the spot and keeps it while the pointer is there, with the label beside it. This is the "shows you where" part of the screen assistant.

## 1.17.2 — 14 December 2026

### Fixed

- **The notch opens in one smooth move.** The panel now keeps its final size while the shape animates around it, so the spring never reflows the contents frame by frame. The corner radius rides the same spring as the height, the big drop shadow is gone, and the contents no longer scale, which was making the text soft during the move.
- **A file dropped on the notch reaches the shelf.** A drag now opens the shelf and holds it open, and the window widens what it accepts for the whole drag, so the file lands instead of sliding underneath.
- **Mac control works, action by action.** Fixed: reading a file returned a screenshot instead of the file; a snapshot needed Accessibility when Screen Recording was enough; copy and paste text needed Computer control; typing could land in Lantas itself when no window had been read first; `key: "cmd+shift+s"` failed as one string; Spotlight ignored `~` in a search folder; the screen tool ignored the File access switch; and Lantas never asked macOS to add it to Accessibility. The permissions sheet can now test control.
- **Glued screen calls run.** Models that write `screenclick {…}` or `screensnapshot {…}` instead of a `screen` call now get the action executed, not silently dropped.
- **The MCP market is called what it is.** The sidebar entry and the window title now say **Marketplace**, and the page starts with the MCP market, then your servers, then your apps.

## 1.17.1 — 14 December 2026

### Fixed

- **The notch holds still and the shape moves.** The window is now one fixed transparent canvas, the same approach Boring Notch uses. The old code resized the native window on every hover, which jumped, clipped and felt rough. Only the drawing inside the canvas animates now.
- **The empty canvas passes clicks through.** A native cursor watcher gives the mouse to the notch only over the visible bar or panel. The larger transparent window no longer sits over the app behind it.
- **Music works on macOS 15.4 and newer.** Apple stopped giving normal apps the MediaRemote read API. Lantas now bundles the open-source mediaremote-adapter and reads its stream from inside Apple's own `perl`, with artwork and transport controls. The direct feed and AppleScript remain as fallbacks.
- **Light is white and dark is warm charcoal.** The last stylesheet no longer paints light as cream, and the legacy component sheet no longer paints every chat thread with a hard-coded `#0a0a0a`. The dark transcript is the same warm `#191816` as the rest of the app.
- **The DMG shows the drag-to-Applications window again.** The layout is written with `dmgbuild` instead of Finder scripting, which gave up on the build runner.
- **Browsing stays in Lantas.** Every page, link and login opens in the in-app browser. The playbook and the tool description only use `open_in_chrome` when the user explicitly asks for Chrome.

## 1.17.0 — 14 December 2026

### Fixed

- **The notch is a real menu bar app.** Lantas now runs as a macOS accessory with a menu bar item, so closing the main window no longer quits the notch. A native watcher re-asserts the window above every Space, including another app's full-screen Space, instead of trusting a webview timer that macOS slows down while it is behind. The closed bar is sized from the real camera housing, so its gap lines up with the physical notch.
- **Music from any app.** The notch reads macOS's own now-playing feed through MediaRemote, so Safari, Chrome, Podcasts and native players appear beside Music and Spotify, with artwork, position and working transport controls. The AppleScript reader stays as the fallback.
- **A thread no longer turns black.** The legacy component stylesheet loaded after the app's own layers and painted `.session.chat` with a hard-coded near-black. It now loads as a base, so the cream and charcoal themes keep their real background in every thread.
- **The browser agent no longer stops after thinking.** When a reasoning model spends its reply in the thinking stream and emits no answer and no tool call, the turn asks it for the next real step instead of ending silently.

### Changed

- **This Mac reads this Mac.** The Data pane shows the computer name, model identifier, chip, macOS version and uptime from the machine itself, with a Live badge instead of a static label.
- **The shelf uses real files.** A drop or the new Add files button reads the real name, size, kind and modified date through the native side. Folders are recognised as folders, not files.
- **Widgets are live on first open.** The Widgets tab starts with real battery, memory, free storage, CPU, now-playing and next-event cards that refresh with the notch. Custom JSON widgets sit below them as an optional extra.
- **The timer is opt-in.** Home no longer shows a countdown chip by default. Settings → Notch → Timer turns it on, and a finished timer posts a real macOS notification as well as the chime.
- **The computer card floats.** Lantas is an accessory app now, so the screen card and the notch do not pull the user out of the app that owns a full-screen Space.

## 1.16.0 — 14 December 2026

### Added

- **A smart notch for the Mac.** A second borderless window hugs the camera housing with the Lantas mark, a live agent count and the clock. Hover or click to drop it open: a timer with 5/15/25/50-minute presets and a countdown in the bar, Music and Spotify controls, a running-agent monitor with a selected-thread detail, and local battery, memory, CPU and storage readings with a CPU history. A customizable global shortcut (⌥Space by default) opens a clean side chat at the right edge from any app. The notch and chat are in **Settings → Notch**; timers, agent status and system readings stay on the Mac.
- **Fifteen more mascots.** Cloud and Face are joined by a pixel library — Sprout, Ghost, Cat, Fox, Robot, Moon, Star, Key, Book, Coffee, Rocket, Cactus, Whale, Owl and Mushroom — each with its own meaning and palette. The playground gains a colour row for body, face and shade, with a reset, and it works on made mascots too.
- **An avatar playground.** Settings → Mascot plays every expression on the live rig, keeps the built-in cloud and face beside mascots you design, and turns a reference picture or a one-line brief into a new pixel mascot with the model you already connected.
- **The original lockup on Home.** The full Lantas cloud-and-wordmark artwork sits above the greeting again, at a size that belongs on the first screen.
- **Download totals on the website and GitHub.** The download page, home page, versions page and README all read the public GitHub release assets, so the number is the same everywhere and needs no manual update.
- **A public changelog.** This file records each version and the changes in it, with a short entry added as work lands.
- **Small motion from React Bits.** The Home line resolves word by word, the mascot leans a few pixels toward the pointer, a suggestion card carries a soft warm spotlight, the send button throws one short spark, and the model name shines when you hover it. Each component is local source in `src/components/bits/`, reads the app tokens in both themes, and holds still when Reduce motion is on.
- **A living sky on the website.** The home page draws a slow field of cloud particles in one canvas, and the pointer carries a breathing halo: a noisy ring that swells, pushes what it passes and sends an outer wave through the field. The behaviour is ported from [BreathDearMedusae](https://github.com/ewohlken2/BreathDearMedusae) and recoloured to the Lantas palette, with a lifted palette for dark mode.

### Changed

- **The app wears Claude’s palette.** Dark is soft warm charcoal instead of near-black, light is cream paper, and no field is pure white: the lightest surface is a warm off-white. The send button is the single terracotta accent; everything else stays ink.
- **A calmer app shell.** The sidebar, title bar, composer, transcript, approval card, question card and permissions sheet share one quiet surface treatment. Provider and workspace status live in the footer, thread rows show the title first, and the IDE assistant is narrower so the editor stays the main surface.
- **Compare starts inside the composer.** Clicking Compare turns the text box into the compare box: the question takes the draft's place, both model pickers sit in the bottom bar, and Compare takes the send button's spot. No card floats over the thread, and closing it brings the draft back.
- **Chat reads like a conversation.** Reasoning stays out of the reply, a long run collapses into one line that opens on demand, and assistant edits appear as a single review card with Keep and Discard instead of scattering diffs through the transcript.
- **The first screen is simpler.** Home keeps the lockup, one sentence, the composer and three example actions; the extra panels that competed with them are gone.
- **Light theme is a first-class theme.** Both themes use the same neutral palette and the same single primary action colour; green is reserved for live status. Surfaces, borders, menus, dialogs, the browser and the IDE were checked in light mode.
- **Every click has a little weight.** Controls press in quickly and release on a spring, small controls squash more than full-width rows, menus and questions grow from their anchor, and a new thread settles into the list. The whole layer respects **Reduce motion** in Settings and the system setting.
- **The IDE follows the folder.** External edits are read back into the workspace, new files appear without reopening the folder, and a file or folder removed outside Lantas is removed from the tree and from any pending review.
- **GitHub lives in the workspace.** Connect a personal access token, pick an existing repository or create one, set the origin, stage files, commit, pull and push without leaving the Code surface. The token is kept in local app storage and sent only to GitHub.
- **Screen control is part of the assistant.** The floating screen card can read the front window through Accessibility, click or type the control it names, draw the pointer where it acts, and fall back to a labelled grid when a control has no accessible name. Screen Recording and Accessibility remain macOS permissions the user grants.
- **Browser and extension stay in step.** Native and Chrome tabs share the same tab strip, agent actions return a fresh page read, and the extension keeps the page in the user's own profile.
- **Documentation is paper again.** The docs page and its nav use the same warm paper as the rest of the site, in both themes; the separate white branch is gone.
- **The website is cheaper to draw.** The full-screen blur filters on the sky wash and cloud blobs are gone (the gradients already read as soft), the particle canvas renders at 1× and caps at 30fps, and the field pauses when the tab is hidden.

### Fixed

- **The bottom cloud stays at the bottom of the screen.** The low cloud bank is now its own fixed layer pinned to the viewport edge at every scroll position, instead of sitting at the foot of the page, and the footer keeps clear of it.
- **The particle field is visible again.** The frosted-tile grid that covered the whole viewport — and hid the sky behind it — was removed.
- Version metadata now agrees across the app, CLI, Tauri bundle and website at **1.16.0**, and the version shown in About and used by the update check is read from one manifest, so it cannot fall behind again.
- A smoke test for the CLI (`node scripts/cli-smoke-test.mjs`) runs a full turn against a mock server, including the file write and Plan mode, without a provider key.
- The send button no longer turns green in light mode; it is the one terracotta accent in both themes.
- **The terminal CLI works on its own.** The installed command reports the same version as the app, `--cwd` and other value flags refuse a missing value instead of crashing, `edit` treats `$&` and `$1` as literal text, `setup` refuses a custom endpoint with no address, Plan mode says that it skipped a write, and Ctrl-C exits 130.
- **Enter inside an input method no longer sends.** With Japanese, Chinese or Korean input the Enter key confirms the candidate first; the composer, Compare, the browser ask box, the IDE ask box and the screen card now wait until composition ends.
- **A failed request reads as a sentence.** When a provider sends no status text, the message names the code (“401 Unauthorized.”) instead of leaving a bare “401 .”.
- **The developer page lists the real Debian build**, and every download link on it was checked against the public release assets.
- The public README now links the changelog, release notes and download total, and the credits list only the technologies the app uses.

## 1.2.0

- **Compare two models on one question.** The composer and thread header open a two-column view with both models streaming, each with its own picker, timing and token count.
- **The terminal is part of the CLI.** `lantas compare`, `/compare`, `/compare-model` and `web` join the existing file, edit, search and command tools; `lantas --here` opens in the current folder.
- **The Chrome extension has an agents workspace.** Agent tabs collect in one tab group, the pointer is visible in Chrome, and each click or type returns a fresh page read.
- **The side panel reads like a chat.** Live page title, example prompts, a rounded composer and the same accent as the pointer.

## 1.1.3

- **The terminal banner is the real lockup.** The logo is resampled from `public/logo.png` with the dashed enclosure and letterforms intact.
- **The prompt box lines up.** The input row no longer wraps or drifts past the frame on narrow terminals.

## 1.1.2

- **Tool calls written on one line run.** Back-to-back calls are found with either spelling, and raw tool JSON is held back instead of appearing in the reply.
- **The CLI is an agent CLI.** Boxed input, Plan/Build switching, history, a command list and questions in the same box.
- **Leaving is immediate.** A failed request no longer leaves the spinner or the process running.

## 1.1.1 and earlier

See [`RELEASE_NOTES.md`](RELEASE_NOTES.md) for the full notes on each earlier build.
