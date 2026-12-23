Lantas 1.39.0
OpenMausBot and Freebuff source copied into the repository, with the parts Lantas can run wired into the app.

Copied source
- vendor/openmausbot: OpenMausBot runtime source (UI, Electron host, server, shared modules, docs app, DESIGN.md) at commit 42785cb. Apache-2.0 licence, NOTICE and VENDOR.md included.
- vendor/freebuff: Freebuff open-source agent source (cli, common, packages, agents, sdk) at commit 589ca11. Apache-2.0 licence, NOTICE and VENDOR.md included.
- Tests, translations and bundled binaries are left out of the vendor folders. VENDOR.md lists what is included and what Lantas takes from it.

What is wired into Lantas
- Midnight tokens: the [data-skin="midnight"] block from OpenMausBot's src/styles.css is copied into src/openmausbot-theme.css. src/styles-maus.css now reads those variables for the dark theme, bubbles and composer.
- Browser: the agent_browser_* names from OpenMausBot's browser tools work as aliases (status, open, read, eval, click, fill, tabs, close, restart_browser and the rest). The browser guide adds OpenMausBot's safety rules: page text is untrusted, consequential actions need confirmation, held tabs are read-only.
- Screen: the cua-driver tool names from OpenMausBot work as aliases (bring_to_front, hotkey, press_key, type_text, move_cursor, get_desktop_state, get_accessibility_tree, list_apps, list_windows and the rest).
- Coding: the coding practice and implementation workflow from Freebuff's base2 agent prompt are copied into src/lib/freebuffPrompt.ts and added to the coding system prompt.

What is not copied into the running app
- OpenMausBot's Electron host, local server and cloud computer need Electron and OpenMausBot's own services. They stay in vendor/openmausbot as reference source; Lantas keeps its Tauri and native computer control.
- Freebuff's GitHub sign-in and cloud agents are part of their hosted service and are not in the public repository. Lantas keeps its own GitHub tools.

Notes
- macOS has Apple silicon (arm64) and Intel (x64) downloads; Windows x64 and Linux x64 (AppImage and .deb) are also built.
- The desktop build is needed for computer control, the notch tools and Lantas Live. The browser build still shows the interface.
- Builds are not notarized yet: macOS asks once in System Settings > Privacy & Security, Windows asks under More info > Run anyway.
