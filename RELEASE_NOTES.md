Lantas 1.48.0
Notch recovery, a working Skills manager, skills and MCP servers on request, and a Freebuff-style coding agent.

Notch
- The notch comes back when it is hidden. "Show notch now" reveals it even while it is hidden for the app in front or for every app, and opens the deck.
- Reveal at the top edge is easy to hit: anywhere within 28 px of the top edge near the centre of the screen (not only a 4 px band over the camera notch). Pressing the notch shortcut (Alt+Space) always opens and reveals the notch; it no longer stops the helper on the second press.
- Settings → Notch → General shows whether the notch helper is running and whether this build includes it (LantasNotch.app), with "Show notch now" and "Restart notch" buttons. Turning "Show the notch" on shows it at once.
- Hide in apps explains how to bring the notch back and adds "Show it now" and "Show in every app again".
- The helper heals a window left invisible by an interrupted animation.
- The watchdog no longer stops when a setting change restarts the helper: it only ends when Lantas quits, so the notch always comes back. One failed defaults write no longer skips the restart.
- Opening the notch from Settings turns the notch on if it was off.

Settings
- Settings → Skills is now the full skills manager: Upload a SKILL.md or .zip, Choose folder, drag and drop, New skill, Edit, enable/disable, Delete, the live skills.sh Market and Packs. "Edit skills" no longer closes Settings and sends you back to chat.
- Settings → Commands now explains what slash commands are: built-in commands you pick with / in the composer, and your own commands with $ARGUMENTS ($ARGUMENTS example: /ship fix login sends "Commit and push: fix login"). The built-in commands are listed, and your own commands and the New command form stay below.

AI
- Skills on request. Ask Lantas to "install the pdf skill from skills.sh" or give a SKILL.md link: it searches skills.sh, installs the skill, and can list, write, enable, disable or delete skills. Notch chat now gets your skills too.
- MCP servers on request. Ask Lantas to "connect the GitHub MCP server": it searches the built-in catalogue and the live MCP registry, finds the endpoint or command, adds and turns on the server. It can also list and search servers first.
- Coding like Freebuff. The coding guide now follows Freebuff and the biggest open-source coding agents: tools are the only way to change files, code is never pasted in chat, read before edit, edit or apply_patch for existing files, write large files in pieces with write + append:true (about 300 lines per call), a todo plan for tasks of 3+ steps, run the narrowest check and fix the real error, review non-trivial changes, and GitHub create/link/push/pull request only when asked.
- Coding turns get 40 tool steps instead of 10.
- Big files no longer get cut off. Claude's output cap is now 32,000 tokens for current models (8,192 for Claude 3.5, 4,096 for first-generation Claude 3). The agent loop reads the provider's finish reason: when the output limit cuts a reply, it keeps the text going, or asks for the work in smaller write + append calls. A tool call whose JSON was cut off and repaired by force is dropped instead of writing half a file.
- OpenAI, Google Gemini and Ollama finish reasons are read too.

Fixed
- A notch hidden for all apps could not be brought back on a MacBook: the unlock area was a 4 px band at the very top over the camera housing. It is now a wide top-edge band, and Settings has buttons that force the notch visible.
- The notch shortcut stopped the helper on the second press; it now always opens the notch.
- The helper watchdog race could leave the notch off after changing a notch setting.
- Claude replies were always capped at 4,096 tokens.
- A reply cut off by the output limit was treated as a finished answer.

Notes
- The Swift notch helper and the Rust helper commands are built by the macOS CI; check them on a real Mac.
- The 1.48.0 download manifest is filled by scripts/sync-build-manifest.mjs after the CI build is published.
