Lantas 1.36.0
Computer control from OpenMaus, a Peekaboo-style app bridge, draw around, a sandbox, a rebuilt Settings and Models page, and the removal of the Create page and the side chat.

Computer control from OpenMaus
- Screen control reads the controls of the front window first (Accessibility on macOS, UI Automation on Windows), acts on a control by reference, then reads the window again to check that the step landed.
- The new app_bridge tool works like Peekaboo: list tools, see windows and controls, click, type, fill or set a value, press keys, focus windows, run shortcuts and AppleScript. Each action returns an honest receipt.
- Refs come from the last screen read (for example s12). The permission gate still asks before control acts.
- Fast native clicks and keys stay for speed, so simple steps land as fast as before.

Draw around, pointer and wake animation
- Press Ctrl+Alt+D anywhere, or use Draw a loop on the Safety page, to circle something on screen. The loop is added to your message as quoted context.
- Settings > General > Computer use has a pointer style: AI pointer draws a gradient pointer on the screen overlay, System pointer moves the real cursor.
- Ctrl+Option or "Hey Lantas" plays a heartbeat pulse and gradient cursor across the screen. Wake animation turns it off.

Sandbox, GitHub and tools
- The sandbox tool creates an isolated folder under ~/.lantas/sandboxes for a task: write files, run commands, apply results or destroy it. Running commands needs the Terminal permission.
- GitHub actions run locally on the open folder: status, diff, log, commit, pull and link.
- The tool manual has a Lantas interface guide for the new tools, actions and preferences.

Settings and the Models page
- Settings has one grouped rail with search and collapsible blocks.
- The Models page is rebuilt: a default model card, a clean provider list with search and pinning, and Models by task in one tidy fold. The old stretched task rows are gone.
- Clipboard has a new list view and a reset timer in ~/.lantas/clipboard-settings.json (default 24 hours, or never).

Removed
- The Create page is gone from the sidebar. Documents are made in chat and open in the side Workbench preview; a delivered PDF opens the side panel by itself.
- The floating computer-control side chat is gone. Chat stays in the main window and the notch chat.

Fixed
- The notch shows Listening only for fresh speech activity; the stale label at idle is gone.
- PDFs delivered by the assistant open in the Workbench side panel.
- OpenCode remains a built-in provider with its one-click model fetch.

Notes
- The real pointer glide, notch, app bridge and wake animation need the desktop build. The Models page and settings also work in the browser build.
- macOS has Apple silicon (arm64) and Intel (x64) downloads; Windows x64 and Linux x64 (AppImage and .deb) are also built.
- Builds are not notarized yet: macOS asks once in System Settings > Privacy & Security, Windows asks under More info > Run anyway.
