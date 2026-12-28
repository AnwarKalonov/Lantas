# assistant-ui demo chat (Lantas 1.54.0)

Lantas now uses **all 28** assistant-ui products. This page is the proof: a
built-in demo chat with a real `AssistantRuntimeProvider` + `useLocalRuntime`
and `LantasMcpProvider`, plus screenshots of every product.

## Open the demo

- In Lantas, click **UI demo** (the small pill at the bottom right), or
- add `?demo=ui` to the app URL.

The demo fills the window. Use the chips at the top to jump to a product, try
the forms, buttons and composer, then press **Back to chat** to return.

- Header count: **28 / 28 used**
- One live runtime thread with real attachments, slash commands and KaTeX
- Two booking-form examples: one for the AI chat, one for the browser chat

## Contact sheets

All 28 products at a glance:

![Contact sheet 1: products 1 to 14](docs/assistant-ui-demo/contact-sheet-1.png)

![Contact sheet 2: products 15 to 28](docs/assistant-ui-demo/contact-sheet-2.png)

## Top of the demo

![Demo overview](docs/assistant-ui-demo/overview.png)

## Where each product is used

| # | Product | In the real app | In the demo |
|---|---|---|---|
| 1 | LaTeX (`guides/latex`) | KaTeX math in replies (`MarkdownText` with `remark-math` + `rehype-katex`) | `#demo-latex`, and the runtime thread |
| 2 | Attachments (`guides/attachments`) | File chips in the composer and browser chat; sent files in the transcript | `#demo-attachments`: live runtime composer, add a file, send it |
| 3 | Suggestions (`guides/suggestions`) | Home starter prompts from `LANTAS_STARTER_PROMPTS` and `AuiConfig` / `Suggestions` | `#demo-suggestions`, and the runtime config |
| 4 | Slash commands (`guides/slash-commands`) | Composer slash menu | `#demo-slash-commands`: type `/` in the runtime composer, pick Summarize / Translate / Book a table |
| 5 | Approval card (`elements/approval-card`) | `Transcript.tsx` for Run command / Always allow / Deny | `#demo-approval-card` |
| 6 | Elicitation form (`elements/elicitation-form`) | `AgentQuestion.tsx` for details to book or fill in, in the AI chat and in the browser chat rail | `#demo-elicitation-form` and `#demo-elicitation-form-browser` |
| 7 | User-managed MCP (`guides/user-managed-mcp`) | Lantas MCP manager; `LantasMcpProvider` mounts the assistant-ui MCP scope in the demo | `#demo-user-managed-mcp`: open **MCP servers**, add a Streamable HTTP server |
| 8 | Guardrail notice (`elements/guardrail-notice`) | `Transcript.tsx` when an approval is denied or a tool is blocked | `#demo-guardrail-notice` |
| 9 | Message pair (`elements/message-pair`) | `ContextPanel.tsx` recap (user prompt + streamed reply) | `#demo-message-pair` |
| 10 | Message branches (`elements/message-branches`) | - | `#demo-message-branches`: switch between 3 replies |
| 11 | Message actions (`elements/message-actions`) | `Transcript.tsx` reply actions | `#demo-message-actions` |
| 12 | Error state (`elements/error-state`) | `ErrorBoundary.tsx` fallback | `#demo-error-state`: press Retry |
| 13 | Day separator (`elements/day-separator`) | `SessionView.tsx` Overview popover | `#demo-day-separator` |
| 14 | Tool timeline (`elements/tool-timeline`) | `Transcript.tsx` live steps, folding, file stats | `#demo-tool-timeline` |
| 15 | Code diff (`elements/code-diff`) | `Transcript.tsx` diffs with Keep / Discard / Open | `#demo-code-diff` |
| 16 | File tree (`elements/file-tree`) | `Transcript.tsx` changed files under a reply | `#demo-file-tree` |
| 17 | Permission grant (`elements/permission-grant`) | `Transcript.tsx` when a macOS permission is missing | `#demo-permission-grant` |
| 18 | Web search (`elements/web-search`) | `Transcript.tsx` search steps | `#demo-web-search` |
| 19 | Question flow (`elements/question-flow`) | `AgentQuestion.tsx` for multi-step / multi-select questions | `#demo-question-flow` |
| 20 | Artifact card (`elements/artifact-card`) | `Transcript.tsx` file artifacts | `#demo-artifact-card` |
| 21 | Todo list (`elements/todo-list`) | `SessionView.tsx` tasks above the composer | `#demo-todo-list` |
| 22 | Context breakdown (`elements/context-breakdown`) | `Composer.tsx` context % popover | `#demo-context-breakdown` |
| 23 | Command palette (`elements/command-palette`) | `CommandPalette.tsx` (⌘K body, with chat/action search) | `#demo-command-palette` |
| 24 | Voice conversation (`elements/voice-conversation`) | `Composer.tsx` voice call stage | `#demo-voice-conversation` |
| 25 | Scroll anchor (`elements/scroll-anchor`) | `ContextPanel.tsx` recent-message recap | `#demo-scroll-anchor` |
| 26 | Reasoning (`elements/reasoning`) | `Transcript.tsx` thinking row and block | `#demo-reasoning` |
| 27 | File (`elements/file`) | `FileIconDisplay` / `FileName` / `FileSize` chips and `FilePlayer` in the transcript | `#demo-file` |
| 28 | Model selector (`elements/model-selector`) | `SessionView.tsx` thread header (68 models) | `#demo-model-selector` |

Extra blocks in the demo: `OptionList` (single choice), the booking form in
the browser chat rail, and the live runtime composer.

## Booking form in the AI chat and the browser chat

The assistant asks for contact details when it needs them to book or fill in
something. In the AI chat, `AgentQuestion.tsx` renders `ElicitationForm` for
field questions. In Browser mode, the rail renders the same form inline above
its composer.

![Elicitation form in the AI chat](docs/assistant-ui-demo/elicitation-form.png)

![Elicitation form sent in the AI chat](docs/assistant-ui-demo/elicitation-form-sent.png)

![Elicitation form in the browser chat](docs/assistant-ui-demo/elicitation-form-browser.png)

![Elicitation form sent in the browser chat](docs/assistant-ui-demo/elicitation-form-browser-sent.png)

## Screenshots of all 28 products

### 1. LaTeX

![LaTeX](docs/assistant-ui-demo/latex.png)

### 2. Attachments

Attachment added in the live runtime composer:

![Attachments](docs/assistant-ui-demo/attachments.png)

![Runtime composer with an attachment](docs/assistant-ui-demo/runtime-composer.png)

![Runtime composer after sending](docs/assistant-ui-demo/runtime-composer-sent.png)

### 3. Suggestions

![Suggestions](docs/assistant-ui-demo/suggestions.png)

### 4. Slash commands

Type `/` in the runtime composer:

![Slash commands](docs/assistant-ui-demo/slash-commands.png)

After running **Summarize**:

![Slash command ran](docs/assistant-ui-demo/slash-command-ran.png)

### 5. Approval card

![Approval card](docs/assistant-ui-demo/approval-card.png)

### 6. Elicitation form

See the four booking-form screenshots above.

### 7. User-managed MCP

![User-managed MCP block](docs/assistant-ui-demo/user-managed-mcp.png)

The **MCP servers** dialog:

![MCP dialog](docs/assistant-ui-demo/mcp-dialog.png)

### 8. Guardrail notice

![Guardrail notice](docs/assistant-ui-demo/guardrail-notice.png)

### 9. Message pair

![Message pair](docs/assistant-ui-demo/message-pair.png)

### 10. Message branches

![Message branches](docs/assistant-ui-demo/message-branches.png)

### 11. Message actions

![Message actions](docs/assistant-ui-demo/message-actions.png)

### 12. Error state

![Error state](docs/assistant-ui-demo/error-state.png)

### 13. Day separator

![Day separator](docs/assistant-ui-demo/day-separator.png)

### 14. Tool timeline

![Tool timeline](docs/assistant-ui-demo/tool-timeline.png)

### 15. Code diff

![Code diff](docs/assistant-ui-demo/code-diff.png)

### 16. File tree

![File tree](docs/assistant-ui-demo/file-tree.png)

### 17. Permission grant

![Permission grant](docs/assistant-ui-demo/permission-grant.png)

### 18. Web search

![Web search](docs/assistant-ui-demo/web-search.png)

### 19. Question flow

![Question flow](docs/assistant-ui-demo/question-flow.png)

Single-choice `OptionList` (used for one-part questions):

![Option list](docs/assistant-ui-demo/option-list.png)

### 20. Artifact card

![Artifact card](docs/assistant-ui-demo/artifact-card.png)

### 21. Todo list

![Todo list](docs/assistant-ui-demo/todo-list.png)

### 22. Context breakdown

![Context breakdown](docs/assistant-ui-demo/context-breakdown.png)

### 23. Command palette

In the demo:

![Command palette](docs/assistant-ui-demo/command-palette.png)

The real app palette (⌘K), now drawn by the assistant-ui `CommandPalette`:

![App command palette](docs/assistant-ui-demo/app-palette.png)

![App home with the UI demo button](docs/assistant-ui-demo/app-home.png)

### 24. Voice conversation

![Voice conversation](docs/assistant-ui-demo/voice-conversation.png)

### 25. Scroll anchor

![Scroll anchor](docs/assistant-ui-demo/scroll-anchor.png)

### 26. Reasoning

![Reasoning](docs/assistant-ui-demo/reasoning.png)

### 27. File

![File](docs/assistant-ui-demo/file.png)

### 28. Model selector

![Model selector](docs/assistant-ui-demo/model-selector.png)

## What was checked

- `npm run build` (`tsc --noEmit && vite build`) passes.
- The demo was opened in a headless browser: **28 / 28 used**, 30 product
  blocks, no page errors. Screenshots were taken from that run.
- Interactions were tested in the headless browser: booking form send in chat
  and browser chat, slash command popover and run, file attachment and send,
  MCP dialog open, demo close and reopen from **UI demo**.
- The real app was opened in a headless browser: home renders, ⌘K opens the
  palette, Escape closes it, **UI demo** opens the demo.
- Not checked: a live model-driven question flow in the desktop app (no model
  provider is connected in the sandbox), and Swift/Rust builds (they compile
  in GitHub CI only).
