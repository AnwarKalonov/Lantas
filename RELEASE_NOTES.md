Lantas 1.47.0
Notch fixes, a new notch AI orb bar, pointer context, showcase cards, GitHub downloads, connected-app approval bubbles and an Integrations settings section.

Notch
- The notch shows again: screen fallback, forced front, a re-assert after launch and a watchdog that restarts the helper. Logs go to ~/.lantas/notch/helper.log.
- The leftover closed activity strip and the extra chin under the notch are removed.
- Click the active Lantas tab to collapse into an orb bar under the notch: animated orb with the mascot, text box, and click the orb for the microphone.
- A finished turn shows "Done" in the collapsed notch instead of a separate notification.
- Steps show phrases like "Opening TextEdit" or "Searching in Finder" with the real app icon.
- Files found, images and charts show as cards in the notch and in the chat; click a file to reveal it in Finder, click an image to open it.

AI
- Pointer context: computer pointed reads the cursor, app, window and control under the pointer plus a picture.
- GitHub download: github download saves a repo file or blob link to Downloads (or a folder you name).
- Terminal access is on by default and can still be turned off in Settings.
- Sky voice can hand GitHub downloads, connected-app actions and commands to Lantas.
- New project: Connect to GitHub, pick a repository, and Lantas clones it as a project.

Integrations
- Connected-app actions ask in a Gmail-style bubble (Send / Edit / X) in the notch and the chat; edits change what runs.
- Settings → Integrations now holds MCP servers (custom command, arguments, environment variables) and Composio apps.

Notes
- The Swift notch helper is built by the macOS CI; check it on a real Mac.
