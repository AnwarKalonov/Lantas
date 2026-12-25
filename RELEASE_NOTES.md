Lantas 1.40.0
Faster app control from OpenSky, a simpler voice page, a dictation-only microphone, a quieter interface and the Pixel theme.

App control
- OpenSky runtime source is in vendor/opensky at commit 0a6ff97 (MIT), with VENDOR.md and notices.
- New desktop tool: 1–8 ordered steps in one call (open, wait, press, type, click, scroll, move), with no screenshot.
- Short requests run locally before any model call, for example "open TextEdit" or "open TextEdit and make a new file and type hello".
- Computer control now types and presses keys without Screen Recording. Opening an app remembers it as the target for the next step, waits for its window and does not raise an old app over it.
- The agent guide tells the model to keep going after open, and the desktop tool reports each step it ran.

Voice and dictation
- Settings > Voice is one page: Voice picker, speaking speed, language, Read replies aloud and Play sample. The OpenAI-compatible voice API sits under Advanced.
- The chat microphone is dictation only: words land in the message box as text, nothing is sent and no reply is spoken. The button says Dictate.

Settings and interface
- The Tools sheet and its entry points are removed; routines, GitHub, skills, apps, clipboard and safety run through chat and Settings.
- PDFs open as a preview without the Live editor / PDF preview tabs.
- Settings backup in Settings > General > Workspace & backup: export (without API keys), import and reset.
- Desktop notifications switch in Settings > General > Sounds.
- New Pixel theme in Settings > Appearance, the title bar, the command palette and /theme: Nothing-UI style, OLED black, hard 1px lines, Doto display type, Space Grotesk body, Space Mono ALL CAPS labels, one red accent. Fonts are bundled for offline use.

Notes
- macOS has Apple silicon (arm64) and Intel (x64) downloads; Windows x64 and Linux x64 (AppImage and .deb) are also built.
- Builds are not notarized yet: macOS asks once in System Settings > Privacy & Security, Windows asks under More info > Run anyway.
- Computer control needs Accessibility permission. Screen Recording is only needed to look at the screen.
- The desktop build is needed for computer control, the notch tools and Lantas Live. The browser build still shows the interface.
