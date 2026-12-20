Lantas 1.30.0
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
Lantas 1.29.0 (previous)
Talk to it. Build anything. Control your Mac with the model you already use.
- The microphone button is now Talk. Click it, speak, and stop: your words become a message, it sends by itself, and the answer is read aloud with a natural, free voice from your Mac. Pick the voice, speed, pitch and language in Settings > Voice. For the most natural voices, download an Enhanced or Premium voice in System Settings > Accessibility > Spoken Content > System Voice > Manage Voices.
- One Computer button opens Lantas Live. There is no cursor button and no floating side chat any more. Lantas Live uses the same provider, key and model as Lantas, read again on every turn, so every model you connected works: Anthropic, OpenAI, OpenRouter, Google, Groq, NVIDIA, Ollama, local models and custom endpoints.
- Lantas Live has a simpler, more Lantas look: a compact graphite and soft blue panel with the synced model, voice switches and real permission rows.
A short welcome intro
- Lantas now opens with a brief animated welcome before the first-run pages: mascot, name, tagline and a slim progress line. Continue skips it.
Documents that look good, and PDF editing
- PDFs now use a real layout engine with an embedded Lato font: cover header, headings, lists, quotes, styled tables, code panels and Page X of Y.
- New PDF tool: inspect a PDF, then rotate, delete, reorder, split, merge, insert blank pages, add text, add a watermark or change metadata. Every edit arrives as a Download card, and can also be saved to your folder.
- Word, Excel and PowerPoint output was rebuilt with proper styles, tables, filters and designed slides. Any other file type is delivered as written.
Everything, live, in the markets
- The MCP market loads the Official MCP Registry live: thousands of servers with search, categories and Load more, plus featured picks. Local npx, uvx and Docker servers now really run in the desktop app.
- Skills has a new Market tab with the live skills.sh catalog: All time, Trending, search and one-click Add.
A cleaner look
- Settings > Appearance: Theme, six Accent colours, chat text size and Reduce motion. Every option works at once. Mascots live only in their own tab.
- Compare shows each model as its own chip with an A or B tag, provider and model, so long names never clump.
- Artifact cards and Download buttons now match the Light theme.
- The home composer has fewer buttons: attach, agent, model, Compare, Talk and Computer. The Compare button above Settings is gone.
Lantas 1.28.0
Lantas Live, built from Benson
- The computer-control window is now a native Swift helper app, LantasLive.app, built from Benson's code and bundled inside Lantas. Open it from the menu bar item "Lantas Live" or the microphone button in the composer.
- Its name, menus, settings and voice wake word say Lantas. Nothing you see says Benson; credit stays in THIRD_PARTY_NOTICES.md.
- The pointer that sits on top while Lantas Live works is now the Lantas avatar. It bobs, blinks, squashes on a click and smiles when the step lands.
First-run permissions, tested for you
- A welcome page, then one page for Screen Recording, Accessibility, Microphone and Speech Recognition.
- Each row has Allow and Test. A green Passed badge appears only when the test really works: a capture, event posting, the audio engine, a recognizer.
- Lantas runs the test by itself when you turn a switch on. You can skip and change this later in Settings > Permissions.
A smoother, cleaner Lantas
- Spring motion on sheets, popovers and settings, hover and press feedback everywhere, and a soft blue ring on the composer. Reduce motion turns it off.
- The dark theme is neutral graphite with a soft blue accent, like Google AI Studio. No brown tint. The light theme stays the same.
- Settings has a new Lantas header, grouped navigation, animated panes and rounded fields.
- Lantas Live has its own settings window in the Lantas style.
The IDE is removed
- The Code surface, editor, terminal and git panels and the Code tab are gone. Chat still writes files in the folder you open.
- Freefall is gone: its source and the old Live window are deleted.
Notes
- Lantas Live needs macOS 14 (Sonoma) or newer. Lantas still runs on macOS 11.
- Restart Lantas after you allow Screen Recording.
Lantas 1.27.0 (previous)
Lantas Live, computer control in its own window
- Lantas Live opens from the menu bar item "Lantas Live" or the microphone button in the composer. It has Agent, Routines and Activity views; speak or type a task, pick the model and dry run, watch the steps, and press Esc twice to stop at once and release every held key and mouse button.
- Freefall's computer-control stack is copied in full to vendor/freefall/ as the reference; nothing you see says Freefall. The visible product says Lantas and the attribution stays in THIRD_PARTY_NOTICES.md.
Permissions in one window
- A new macOS permission window shows the live status of Accessibility, Screen Recording, Microphone and Speech Recognition. Each row has one Allow button that asks macOS once and then opens the right System Settings pane, a test button for capture and control, and Reset.
- It replaces the old Screen Recording and Accessibility buttons in the first-run sheet and Settings > Permissions, and follows Freefall's permission page and Boring Notch's permission pages.
The notch Settings opens Lantas Settings
- The gear in the open notch, the extras menu, the notch context menu, the menu bar item and the onboarding finish button now open the Lantas Settings window at the Notch tab. The notch helper's own settings window is not shown anymore.
Notes
- Computer control needs Accessibility and Screen Recording; voice needs Microphone and Speech Recognition. Restart Lantas after you allow Screen Recording.
- The notch helper needs macOS 14 (Sonoma) or newer. Lantas still runs on macOS 11.
Lantas 1.26.0 (previous)

The notch is Lantas now
- The notch helper no longer shows the old upstream name anywhere you see it: its windows, menu bar item, welcome screen and settings window say Lantas Notch, and it builds and bundles as LantasNotch.app. Attribution and licences stay in THIRD_PARTY_NOTICES.md.
- Notch settings moved onto the Lantas settings bar. A Notch group in Settings lists General, Appearance, Media, Calendar, HUDs, Battery, Shelf, Shortcuts, Advanced and About; each opens that section directly in the Lantas layout. The old rail inside the page is gone.
- New Coucou tab in the open notch, beside Home and Shelf. It shows the sessions that are running, the live steps (Read, Edit, Bash, Search, Done, with a spinner on the running step) and the newest changed file as a small code diff with line numbers and file tabs. When nothing is running it shows a quiet card with an Open Lantas button.
- The Lantas character lives in the Coucou tab and the welcome screen. It draws your chosen Lantas avatar (Cloud, Face or any mascot from the library, with your colours) and changes its face with the session state; with Characters off it shows a plain face. Lantas sends the agent snapshot, the avatar and the Characters switch to the helper through ~/.lantas/notch/bridge.json.
- Coucou's notch source, licence and asset notice are restored in vendor/coucou/. No Coucou character, image, icon or sound is used.

Needs macOS 14 or newer
- The notch helper needs macOS 14 (Sonoma) or newer. Lantas still runs on macOS 11.

Lantas 1.25.0 (previous)

The notch is Boring Notch now
- The notch is no longer drawn by Lantas. Lantas builds Boring Notch's own macOS app from the unmodified source in vendor/boringnotch (its Xcode project and Package.resolved) and bundles it inside Lantas.app as BoringNotch.app.
- When Lantas opens, it starts Boring Notch; when Lantas quits, Boring Notch stops. The notch window, hover, gestures, music controls, calendar, shelf, HUD, battery and face animation are Boring Notch's own code, and its menu bar item stays available.
- Settings -> Notch in Lantas still shows Boring Notch's settings page. Every change is saved into Boring Notch's defaults (theboringteam.boringnotch) and Boring Notch restarts to apply it.
- The Show the notch switch starts or stops Boring Notch. The Lantas notch shortcut stops it when it is running and starts it when it is stopped; the chat shortcut still opens the side chat panel.
- Removed: the Lantas webview notch, the Coucou overview and vendor/coucou. The side chat panel remains.

Needs macOS 14 or newer
- Boring Notch requires macOS 14 (Sonoma) or newer. Lantas still runs on macOS 11, but the bundled Boring Notch app needs macOS 14 or newer to start.

Lantas 1.24.0 (previous)

Coucou's notch overview
- The open notch is now Coucou's two-card layout under the camera housing. The agent card shows a soft white face with a status dot, the thread name, the agent label (Claude Code, Codex, OpenCode and more) and the live steps: Read, Edit, Bash, Search, Plan, with a spinner on the running step and a green Done line at the end.
- The card beside it shows the newest changed file as a code diff: a TS/JS/PY badge, the file name and path, +N −M, line numbers, green added rows and red removed rows, and light syntax colour. Tabs switch between the other changed files.
- When no file changed, the second card shows the section pills: Today, Music, Shelf, Stats, Widgets, Mirror, Live and Connect.
- A finished turn shows Done with the last test output, for example $ npm test, PASS tests/invoice.test.ts, Tests: 48 passed, 48 total, and small chips for the steps it used.
- A chip row under the cards switches between sessions, with a spinner on the ones still running.

Live files while the agent works
- The notch snapshot now carries the latest steps, every changed file with its newest diff lines, the last command and its output, the agent label and the folder.
- The main window sends a new snapshot on every step, edit and command, not only when a title changes. A file appears in the notch while Claude or another agent is still changing it.

The chat is a side panel now
- The chat is no longer a pane inside the notch. The chat button, ⌘K and the chat shortcut open the side chat panel at the right edge of the screen, and the shortcut toggles it.
- ?notch=chat still opens the side chat, and the Settings → Notch buttons say Open the side chat.

Header and size
- Home, side chat and + (new thread) on the left; battery, mirror, settings gear and mute on the right.
- The open overview is 680 × 400; the other sections keep their height.

Lantas 1.23.0 (previous)

Boring Notch's settings page, inside Lantas
- Settings → Notch is now Boring Notch's Settings window: General, Appearance, Media, Calendar, HUDs, Battery, Shelf, Shortcuts, Advanced and About, with Boring Notch's labels, controls and defaults. Every value is saved in Lantas settings under notch.boring.
- General: menu bar icon, launch at login, displays, notch height on notch and non-notch displays (match the real notch, match the menu bar, custom slider), open on hover, haptics, remember last tab, hover delay, gestures with close gesture and sensitivity.
- Appearance and Media: always show tabs, settings icon, spectrogram color, player tinting, blur behind album art, slider color, music source, music control slots, shuffle and repeat, lyrics, sneak peek, media timeout, full-screen behavior, mirror shape and the cool face animation.
- Calendar, HUDs, Battery and Shelf: calendar and reminder switches, HUD replacement with progress bar styles and open and closed-notch HUD options, battery indicator and percentage switches, shelf switches and Quick Share service.
- Shortcuts and Advanced: shortcut recorders, accent color presets or a custom color, window shadow, corner radius scaling, hover area, title bar, lock screen and screen recording.
- The Lantas block at the top of General keeps Show the notch, agent alerts, characters, live activity, timer, sounds, close-by-itself, the Lantas shortcuts and the open, chat and widgets actions.

Boring Notch in the notch
- Open header: settings gear, mirror button when enabled, and a battery indicator with percentage, low and charging colors.
- With Characters off, Boring Notch's cool face blinks in the closed notch and peek.
- Hover delay and Open notch on hover come from Boring Notch's settings; remember last tab reopens the notch where you left it.
- Corner radius scaling, window shadow, wider hover area, the album-art glow switch and slider color choices are live.

Sources and licences
- Boring Notch's GPL-3.0 source is copied into vendor/boringnotch/ with its licence, third-party licences and commit. Its settings page and notch visuals are ported to React and stay GPL-3.0; THIRD_PARTY_NOTICES.md lists every file.
- Coucou's MIT notch source is copied into vendor/coucou/notch/ with its licence and asset notice; the Coucou-derived island window, file drop and character stay.

Waits for the Mac build
- System HUD replacement, Apple Calendar and Reminders lists, Quick Share services, per-display placement, haptics, gestures, launch at login and hiding from screen recording are stored and shown; the native side still needs to be wired.

Lantas 1.22.0 (previous)

Live now runs Freefall's screen agent
- Live plans the Freefall way: the model streams plain command lines and each line runs as soon as it arrives. Bad lines go back with the reason; risky ones still ask.
- Instant commands skip the model: scroll up or down, half a page, two notches, page up or down, next or previous tab, zoom in or out, undo, press any key combo, type text, open Safari or amazon.com, open my Downloads folder, click, double click, right click, again, a little more, another page. Find, go back, go forward, reload and new tab run only in a browser.
- Drawings work over every app: box, circle, arrow, highlight, line, step, label, card, text, answer, stroke, pen, erase, clear and ink, with color, keep, id, radius, width and dash options. Point marks a place or a named button. A draw budget caps the marks.
- Controls can be used by number: press #3, type #2 "text", focus #4, point #3, box #3, answer #3, inspect #3. Disabled or missing controls are refused.
- open accepts apps, folders and http(s), mailto or bare-domain links. javascript:, file: and other schemes are refused.
- Esc twice stops a running Live run at once and releases held keys and mouse buttons.

Assist is the default
- A new run starts in Assist: steps run as they stream in and risky ones ask first. Review asks before every input step; Guide and Dry run work as before.
- The Freefall source (MIT) is copied into vendor/freefall/ with its licence and commit; the TypeScript and Rust ports sit beside it. THIRD_PARTY_NOTICES.md lists them.

Not ported yet
- Freefall's copy verb (image to clipboard) waits for a native clipboard-image command.

Lantas 1.21.0 (previous)

Live: hold keys, routines and a cleaner pane
- Freefall hold and release now work for keys and mouse buttons: hold cmd, click, release cmd; hold mouse left; release all. Held input is released automatically when a run ends, stops or fails.
- Routines live in the Live pane beside Agent and Activity. Add one by talking or typing “every weekday at 9am, check my calendar”, or with New routine and its presets and next-run preview. Run one now, edit it, pause it or delete it.
- Ask before changes is a per-routine switch. On: the routine pauses when a step needs approval. Off: the routine runs its steps without asking.
- Recent runs show Done, Failed, Paused or Running with their output and duration. Routines run while Lantas is open, catch up once after a restart, and run one at a time.
- Activity shows steps, run time, last-step timing, the task list and the full step trace newest first. Clear marks sits in the foot; Clear empties Activity.
- Idle Agent shows example chips that fill the request box: Circle the address bar, Explain what’s on my screen, Scroll down, and Open TextEdit then press command+n.

Terminal harnesses now reach the runtime
- Auto is the default: Claude or Anthropic picks claude-code, Kimi picks kimi-code, Qwen picks qwen-code and DeepSeek picks claude-code-bare. Explicit choices still win, and /harness auto returns to automatic selection.
- swe-agent reads fenced bash command blocks and returns command output as an observation, with a 30 second command timeout.
- qwen-code starts with an environment setup exchange (date, OS, folder, file listing) and kimi-cli carries extra guidance.
- /harness and --harness accept auto in the help and error lists. No external agent CLI is run; the tools stay Lantas's own.

Licenses and credits
- Ports and adaptations from OpenSkydive, Opensky, Freefall, Agent-S, UI-TARS Desktop, Open Interpreter and Fazm sit beside the earlier Coucou notch work. THIRD_PARTY_NOTICES.md now covers the hold/release helpers, routines store and pane, activity trace and harness runtime behavior.
- Boring Notch is GPL-3.0, so its ideas informed the notch without copying any code or assets.

Lantas 1.20.0 (previous)

Live: a voice and screen agent in the notch
- New Live tab: tap the mic to talk, type a request, or turn on Always and say “Lantas” first. Native macOS dictation uses the system recognizer, on-device when the Mac supports it; replies can be spoken with the system voice.
- Three modes: Guide marks only and never clicks or types, Review asks before every input step, Assist runs safe steps and asks for the rest. Dry run plans without touching the screen.
- Live reads the front window's controls as numbered labels, shows the blue pointer, and draws rings, boxes, arrows and notes over every app while it works. Stop and Cancel stay one click away.
- Spoken orders like “click Save then type hello” and Freefall scripts (move, click, double, drag, scroll, type, press, wait, inspect, say, done, note, task, point) run without a model call, with the Freefall safety gate.

A screen the main agent can mark too
- The screen tool gains circle, box, arrow, note, clear_marks and annotate.

Terminal harnesses
- `lantas --harness <id>` and `/harness [id]`: native, claude-code, claude-code-bare, zcode, kimi-code, kimi-cli, qwen-code, deepseek-tui, swe-agent and minimal.

Built from eight open projects
- Ports and adaptations from OpenSkydive, Opensky, Freefall, Agent-S, UI-TARS Desktop, Open Interpreter and Fazm sit beside the earlier Coucou notch work. Licenses and notices are in THIRD_PARTY_NOTICES.md.
- Boring Notch is GPL-3.0, so its ideas informed the notch without copying any code or assets.
- Not yet in Live: Freefall hold/release, and the Fazm routines pane is not wired to its schedule helper.

Lantas 1.19.1 (previous)

Drag files into the notch
- The notch sits at main menu + 3, like Coucou's island, so the Finder drag image floats above it. A Finder file drag lands on the native AppKit drop view: the shelf opens under the pointer and the file is added on release.
- The drag destination is adapted from Coucou's FileDropNSView and IslandWindowController (MIT license, Copyright (c) 2026 Louis Raillé); the license is in THIRD_PARTY_NOTICES.md.

Screen Recording stays allowed
- Mac builds are signed with a stable self-signed code-signing identity. macOS keys the grant to the app's identifier and certificate instead of the build hash, so Screen Recording and its capture helper survive updates and relaunches.
- After installing this build, allow Screen Recording once more (press Reset permission first if the switch looks on but capture fails). Every later build keeps that grant.

The installer window is back
- The DMG has the LANTAS drag window again: cream paper background, dashed arrow, Lantas.app on the left and Applications on the right in a 660 × 420 window.
- The build uses dmgbuild 1.6.7 and checks the mounted image for .DS_Store and the background, so a plain window cannot ship.

Lantas 1.19.0 (previous)

A smoother notch that takes drops
- Finder drags now land on the notch: a native macOS drop view receives the file, the shelf opens under the pointer, and the file is added on release.
- Every shelf tile shows a real preview: a Quick Look thumbnail, or the file's Finder icon when Quick Look has nothing for it.
- Drag a tile out into Finder, Mail, the Desktop or any other app. Double-click still opens it.
- Hover opens in about a tenth of a second, the pointer is polled every frame near the notch, and the corner radius no longer fights the spring, so opening and closing are smooth.

Screen Recording and the Dock
- Lantas checks Screen Recording with a real capture instead of a cached system flag, so turning the switch on works without a relaunch.
- Enabling See your screen now asks macOS for the permission, and Reset permission in the sheet clears a stale switch left by an older copy of the app.
- Lantas is a normal Mac app again with a Dock icon and a Cmd+Tab entry. Closing the window still hides it, and the menu bar item stays.

A computer view of the whole Mac
- A snapshot is now one picture of the whole display. Every visible window is outlined and named, so stacked windows and background apps are visible, not only the front window.
- The front window's controls stay boxed with refs; cells, x/y and <point> are fractions of the whole screen, and highlight points anywhere on the display.
- New apps action lists installed apps; loose app names like chrome or vscode open correctly.
- Opening apps and working with files and folders (list, create, rename, copy, move, duplicate, delete, read, shell) still work when Screen Recording or Control is off.

Lantas 1.18.0 (previous)

A simpler notch, locked to the Mac
- The notch window cannot be dragged and returns to the top centre after a display change, wake or Space switch.
- The surface is plain black again, like Boring Notch.
- New size control: 75% to 135%, with Small, Cozy and Large presets and a fine slider. The click area grows and shrinks with the shape.
- Rest the pointer on the notch and the panel opens. Move the pointer away and it folds back, unless you pinned it with Ctrl+P or a permission or question card waits.

Time and agent progress while collapsed
- Pick what the closed notch shows: Time + agents, Time only, Agents only, or Clean.
- Agent progress in the closed notch shows the step ticker (2/5) and the line diff (+148 −22).
- The notch is visible by default now. Hide when idle is still in Settings → Notch.
- The Notch settings page is rebuilt: live preview, size, look, collapsed content, manners, shortcuts and quick actions.

Sky: the faster computer-use loop
- A new screen action runs up to 16 short steps in one call, in UI-TARS style or with Lantas refs, cells and fractions.
- One fresh look comes back at the end, with a change check that tells the model when nothing moved.
- Typing and keys stay in the app the earlier step focused.
- Kept from Coucou: permission and question cards in the notch, session pills, sounds, the greeting, the swallow and Ctrl+P pin.

Lantas 1.17.4 (previous)

The notch rests, then peeks
The notch is invisible while it is idle, like the Mac notch it hugs. Bring the pointer to the top of the screen and the character peeks out in a small capsule with the number of running agents. Click it to open, or rest on it and the panel opens by itself.

The character answers the pointer
- Its eyes follow the pointer.
- A poke squishes it. Three quick pokes make it dizzy.
- A finished agent makes it jump.

Settings → Notch has a new switch, Hide when idle. Turn it off to keep a bar in the menu bar with the clock.

Permissions and questions come to the notch
- A tool call that waits for permission opens the notch and pins it. Deny, Allow, or Always allow for this action.
- A question shows its choices and fields. Answer or Skip without leaving the top of the screen.
- Answering in either window closes both cards. Escape folds the card away without answering, and a click brings it back.

Session pills, a countdown and a hello
- The peek capsule shows the running session with its step ticker (2/5) and the lines it changed (+148 −22).
- A one-time greeting appears at launch.
- The panel folds to the peek after 20 seconds without the pointer. Ctrl+P pins it. Settings → Notch changes the delay.
- Short sounds mark each move, with a volume slider and a mute switch. A dropped file makes the character gulp it.

Lantas 1.17.3 (previous)

The terminal CLI is a real chat
- Opening the CLI from the app now writes the provider you use into ~/.lantas/config.json (mode 0600) before Terminal starts, so the session has a key and a model instead of ending at the first screen.
- The Terminal window runs the bundled CLI directly. If Node or the CLI is missing it stays open and says so.

The screen pointer shows the step
- It flies from one spot to the next along a visible path, then rings the target in gold and keeps the ring while it stays there, with a label.

Lantas 1.17.2 (previous)

Smoother notch, working Mac control
- The notch panel keeps its open size while the shape springs around it. The spring no longer reflows the panel, the corner radius rides the same spring, the heavy shadow is gone, and the contents no longer scale, so text stays sharp during the move.
- A file dragged onto the notch opens the shelf, keeps it open, and lands in it. The window accepts the drop for the whole drag.
- Mac control fixed: reading a file returns the file; a screenshot needs only Screen Recording; copy and paste text do not need Computer control; typing goes to the app you looked at; one-string shortcuts like cmd+shift+s work; Spotlight expands ~; the File access switch covers screen file actions; and granting control asks macOS to add Lantas to Accessibility. The permissions sheet has a Test control button.
- Models that glue a tool name to its action (screenclick, screensnapshot) now run the call instead of dropping it.
- The sidebar entry and window title now say Marketplace, and the page starts with the MCP market.

Lantas 1.17.1 (previous)

The notch moves like Boring Notch
- One fixed transparent canvas holds the whole notch. The native window never resizes during hover; the shape springs inside it. The old window resize was the jump.
- The empty part of the canvas passes clicks through. A native cursor watcher captures the mouse only over the visible bar or panel.
- Music works on macOS 15.4 and newer through the bundled mediaremote-adapter, with artwork and working controls. The direct feed and AppleScript stay as fallbacks.
- Light is plain white. Dark is warm charcoal, not pure black, and a chat thread no longer turns black.
- The DMG has its drag-to-Applications window again.
- Every page, link and login stays in Lantas' own browser. Chrome is only used when you ask for it.

Lantas 1.17.0 (previous)

The notch is a real menu bar app
- Lantas runs as a macOS accessory with a menu bar item, so closing the main window no longer quits the notch. A native watcher keeps the bar above every Space, including another app's full-screen Space. The closed bar is sized from the real camera housing, so its gap lines up with the physical notch.
- Music now comes from macOS's own now-playing feed, so Safari, Chrome, Podcasts and native players show up beside Music and Spotify, with artwork and working controls.
- The screen card floats with the notch, without pulling you out of a full-screen app.

This Mac, real files, live widgets
- Data shows the real computer name, model, chip, macOS version and uptime.
- The shelf reads real file names, sizes, kinds and dates; Add files opens the native picker.
- Widgets open on live battery, memory, storage, CPU, now-playing and next-event cards. Custom JSON widgets stay as an extra.
- The timer is off by default. Settings → Notch → Timer turns it on, and a finished timer posts a macOS notification.

Fixed
- A chat thread keeps the theme's real background instead of turning near-black.
- A model that only reasons and stops now gets one prompt for the next real action instead of ending the turn silently.

Lantas 1.16.0 (previous)

The app wears Claude's palette
- Dark is soft warm charcoal, light is cream paper, and no field is pure white: the lightest surface is a warm off-white. The send button is the single terracotta accent.
- The app shell, composer, approval card, question card and permissions sheet share one quiet surface treatment, and the first screen is the lockup, one sentence, the composer and three example actions.

Small motion, from React Bits
- The Home line resolves word by word, the mascot leans toward the pointer, a suggestion card carries a soft warm spotlight, the send button throws one short spark, and the model name shines on hover.
- Twelve components live in the app as local source, read the app tokens in both themes, and hold still when Reduce motion is on.

The terminal CLI, on its own
- The installed command reports the same version as the app, value flags refuse a missing value, `edit` treats `$&` and `$1` as literal text, Plan mode says that it skipped a write, and Ctrl-C exits 130.
- `--base-url` and `LANTAS_BASE_URL` point any provider at another endpoint, and a new smoke test runs a full turn against a mock server without a key.

Fixed
- Enter inside an input method (Japanese, Chinese, Korean) confirms the candidate instead of sending the message, in the composer, Compare, the browser ask box, the IDE ask box and the screen card.
- A failed request with no status text now reads "401 Unauthorized." instead of "401 .".
- The developer page lists the real Debian build, every download link points at the 1.16.0 assets, and the version shown in About comes from one manifest.

Lantas 1.15.0 (previous)

The notch is part of Lantas
- It is not a second app and it has no separate download. Settings → Notch turns it on or off; off means the window is never built.
- The same window holds the whole panel: music, calendar, agents, shelf, system data, widgets, mirror, connections and the chat.
- Two global shortcuts: one opens the notch, one opens it straight into the chat. Both are set in Settings → Notch.

Smoother, closer to Boring Notch
- One black surface hangs from the screen edge with a single spring. The bar and the panel grow as one piece instead of two cards sliding together.
- Hover opens after 70ms and closes after 400ms, so the panel never drops out from under the pointer.
- Tabs share one travelling pill, panes cross-fade in place, and the deck keeps its size while you switch, so nothing re-flows mid-animation.

Ask from the notch
- The chat is a pane inside the notch, not a panel at the right edge. ⌘K toggles it, Escape closes the chat first and the notch second.
- The chat keeps its own thread and the same model picker as Lantas, and reads the Lantas threads that are running.

Settings and sidebar
- Settings has a grouped rail with a sliding selected row, a sticky header and a soft section transition.
- The sidebar gets 28px thread rows, an accent tick on the selected row, rotating group carets and a quiet footer.
