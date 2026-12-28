# Lantas 1.54.0

This build gives the chat a complete assistant-ui interface: every assistant-ui product is wired, with forms for contact and booking details inside the AI chat and inside the Lantas Browser AI panel, and a built-in UI demo thread that shows all of them. It also keeps the 1.53.x fixes (flat dark chat, faster notch hiding, Run/Deny terminal approvals, Finder reveal, browser separated from computer use) and makes Lantas lighter in the background.

## What changed

- **assistant-ui in the chat.** The thread now draws its cards with assistant-ui (MIT): a tool timeline for each run, reasoning blocks, approval cards with Run command / Always allow / Deny, code diffs with Keep, Discard and Open file, a changed-files tree under replies, web-search cards, artifact cards, todo lists, message actions (copy, reaction, regenerate, more), an error card, and a model switcher in the thread header.
- **Every assistant-ui product is used.** All 28 products from the assistant-ui registry are installed and shown: LaTeX math (KaTeX), attachments, starter suggestions, slash commands, approval card, elicitation form, user-managed MCP settings, guardrail notice, message pair, message branches, message actions, error state, day separator, tool timeline, code diff, file tree, permission grant, web search, question flow, artifact card, todo list, context breakdown, command palette, voice conversation, scroll anchor, reasoning, file cards and model selector.
- **A built-in UI demo chat.** A new **UI demo** entry shows every product in one interactive thread, with a booking story: contact and booking forms, choice questions, approvals, a refused step, a permission request, diffs, a file tree, voice, command palette, MCP settings and more. It is the fastest way to check the whole chat UI.
- **Booking and contact forms in chat and browser.** When Lantas needs details to book something or fill in a form, it asks with an assistant-ui form inside the AI chat and inside the Lantas Browser AI panel: name, email, phone, party size and notes. Choices such as date, time or table use the question flow and option list. The answer goes straight back to the model.
- **Clearer permission and refusal cards.** A step that needs a permission Lantas does not have yet shows a permission grant card you can allow for the session or always. A declined step shows a notice that explains why nothing ran and offers safer next steps.
- **Thread overview and recap.** The chat header has a day overview (separated by day), and the side context panel has a recap of the last exchange and recent messages.
- **Flat dark chat.** Chat, transcript, composer, assistant bubble, OpenUI cards, sidebar and window share one dark ramp (`#171717` base, `#1e1e1e` cards, `#242424` raised). Whole-surface fade and swap animations are off in dark mode, so the black no longer shifts while a reply streams.
- **Notch fixes.** Apps on the hide list hide the notch right away: the reveal lock cancels on app switch, and the slide takes 0.16 s to hide and 0.2 s to show. The collapsed thinking pill is much narrower (`+178 pt`, was `+330 pt`). Clicking the pill body expands the AI notch, while Stop still stops without expanding.
- **Terminal approvals everywhere.** Terminal commands always ask with Run command / Always allow / Deny in the main chat and in the notch, even in Auto mode. Saved "Always allow" rules still skip the question.
- **Files open in Finder.** Clicking a file in a results card reveals it in Finder (`open -R`, fallback `open`), including `~`, `file://`, percent-escaped and older `/Users/<name>/...` paths.
- **Lantas Browser stays the browser.** The browser Act switch only changes browser state and never writes global computer control. Browser mode uses only the browser tool, and web tasks like "open YouTube and play ..." are no longer treated as desktop commands.
- **Smoother on the Mac.** Less background work: lighter animations and blur, batched store saves, fewer timers while Lantas is in the background, and smaller startup chunks so the app stays responsive while other apps are open.

## Notes

- The Swift and Rust changes are compiled by the macOS CI build. They were not run on a real Mac from this environment. Please check the hidden-app notch slide, the narrower pill and Stop/expand clicks on your Mac.
- The book-form and browser-panel flows were checked in the preview with the UI demo and hand-written data; a live model reply that calls `ask_user` with fields was not tested here because no provider was connected.
- `scripts/sync-build-manifest.mjs 1.54.0` fills the real download size and SHA-256 into `lantas-download/public/build.json` and `builds.json` after the CI build uploads.
