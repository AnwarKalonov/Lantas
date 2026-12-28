# Lantas 1.54.0 — user checklist

Working checklist for this branch. Each line maps to a request from the user.
Every assistant-ui product is installed, used in the demo chat, and wired in
the app where it applies. Screenshots: [DEMO.md](DEMO.md).

## Reported bugs

- [x] 1. Dark-mode chat keeps one flat black tone. Chat, transcript, composer, assistant bubble, OpenUI cards, sidebar and window now share one dark ramp (`#171717` base, `#1e1e1e` cards, `#242424` raised). Whole-surface fade/swap animations are off in dark mode. Checked in preview.
- [x] 2. Notch hides fast and smoothly for apps on the "do not show" list. Reveal lock is cancelled on app switch, list changes no longer force a 12 s reveal, activation is read from the workspace notification, hide/reveal slide timings are short (0.16 s / 0.2 s). Compiled by GitHub CI.
- [x] 3. Collapsed AI thinking pill in the notch is much narrower. Width is `closed notch + 178 pt` (was `+ 330 pt`), with tighter spacing and truncated text. Compiled by GitHub CI.
- [x] 4. Clicking the thinking/orb area of the collapsed notch expands the AI notch; Stop still stops without expanding. Outer tap gesture no longer steals clicks from the pill. Compiled by GitHub CI.
- [x] 5. Terminal commands always ask with Run command / Always allow / Deny in chat and notch (Auto mode no longer auto-runs them). Saved "Always allow" rules still skip the question, and "Always allow" in the notch chat now persists.
- [x] 6. Clicking a file in a files card opens Finder with the item selected (`open -R`, fallback `open`). Tauri now expands `~`, `file://`, percent escapes and old `/Users/<name>/…` paths; reveal no longer reads another native call's status; absolute file links in replies also reveal in Finder.
- [x] 7. Lantas Browser is separate from computer use. The browser Act switch only changes browser-scoped state; it never writes global computer control. Browser prompts and Browser mode use only the `browser` tool (+ `ask_user`), the Sky desktop handoff is skipped in Browser mode, and "open YouTube / play a video / open a site" is no longer classified as a desktop command.

## Smoothness and lag

- [x] 1. Store saves are batched (800 ms debounce, 4.5 s ceiling). The synchronous `localStorage` mirror is skipped while a reply streams, and pending saves flush on page hide. This removes the repeated whole-app save work during streaming.
- [x] 2. Streamed reply text and thinking are buffered and painted once per 70 ms instead of once per token. `streamed` stays complete for titles, voice and history. Pending text flushes before tools, turn end and the next run.
- [x] 3. Background work stops when the window is hidden: the catalog push (15 s), the routine and notch poll timers (800 ms / 900 ms), the notch bridge poll and the mascot animation. Mascot runs at 30 fps and stops when hidden.
- [x] 4. Window blur/hide sets `data-window-idle`; CSS pauses decorative animations while idle. Dark-mode backdrop blurs were replaced with solid colours, which are much cheaper to paint.
- [x] 5. Build chunks are split (`vendor-react`, `vendor-ui`, `vendor-motion`, `vendor-icons`, `vendor-katex`, `vendor-assistant-ui` and others) so one change does not invalidate the whole bundle.

## assistant-ui products (28 of 28, all used)

| # | Product | Result | Real app use | Demo block + screenshot |
|---|---|---|---|---|
| 1 | guides/latex | ✓ | `markdown-text.tsx` with `remark-math`, `rehype-katex`, KaTeX CSS; thread Markdown renders math | `#demo-latex`, runtime thread — `docs/assistant-ui-demo/latex.png` |
| 2 | guides/attachments | ✓ | Upload chips in the composer and browser chat use `FileIconDisplay` / `FileName` / `FileSize`; sent files use the file pieces in `Transcript.tsx` | `#demo-attachments` live composer: add a file, send — `docs/assistant-ui-demo/attachments.png` |
| 3 | guides/suggestions | ✓ | Home starter prompts from `LANTAS_STARTER_PROMPTS`; `AuiConfig` / `Suggestions` in `src/lib/assistant-ui/suggestions.ts` passed to `AssistantRuntimeProvider` in the demo | `#demo-suggestions` — `docs/assistant-ui-demo/suggestions.png` |
| 4 | guides/slash-commands | ✓ | Composer slash menu in `Composer.tsx` | `#demo-slash-commands` live composer: type `/`, run Summarize / Translate / Book a table — `docs/assistant-ui-demo/slash-commands.png` |
| 5 | elements/approval-card | ✓ | `ApprovalPart` in `Transcript.tsx` (Run command / Always allow / Deny) | `#demo-approval-card` — `docs/assistant-ui-demo/approval-card.png` |
| 6 | elements/elicitation-form | ✓ | `AgentQuestion.tsx` uses `ElicitationForm` for field questions in the AI chat; Browser mode renders the same `AgentQuestion` inline in its rail above the composer | `#demo-elicitation-form` and `#demo-elicitation-form-browser` — `docs/assistant-ui-demo/elicitation-form.png`, `docs/assistant-ui-demo/elicitation-form-browser.png` |
| 7 | guides/user-managed-mcp | ✓ | `LantasMcpProvider` in `src/lib/assistant-ui/mcp.tsx` (`@assistant-ui/react-mcp`, memoised config) mounts the MCP scope; `McpConfigDialog` works in the demo runtime | `#demo-user-managed-mcp`: open MCP servers — `docs/assistant-ui-demo/mcp-dialog.png` |
| 8 | elements/guardrail-notice | ✓ | `Transcript.tsx`: GuardrailNotice for declined approvals and blocked tool errors, with follow-up picks | `#demo-guardrail-notice` — `docs/assistant-ui-demo/guardrail-notice.png` |
| 9 | elements/message-pair | ✓ | `ContextPanel.tsx` Recap: the last user prompt and reply drawn with `MessagePair` | `#demo-message-pair` — `docs/assistant-ui-demo/message-pair.png` |
| 10 | elements/message-branches | ✓ | Shown in the demo runtime | `#demo-message-branches`: switch between 3 replies — `docs/assistant-ui-demo/message-branches.png` |
| 11 | elements/message-actions | ✓ | `Transcript.tsx`: copy, thumbs up/down, regenerate, more | `#demo-message-actions` — `docs/assistant-ui-demo/message-actions.png` |
| 12 | elements/error-state | ✓ | `ErrorBoundary.tsx` fallback with Retry | `#demo-error-state` — `docs/assistant-ui-demo/error-state.png` |
| 13 | elements/day-separator | ✓ | `SessionView.tsx`: Overview button in the composer dock opens a day-separator popover | `#demo-day-separator` — `docs/assistant-ui-demo/day-separator.png` |
| 14 | elements/tool-timeline | ✓ | `RunBlock` in `Transcript.tsx` (live steps, folding, file stats) | `#demo-tool-timeline` — `docs/assistant-ui-demo/tool-timeline.png` |
| 15 | elements/code-diff | ✓ | `DiffBlock` in `Transcript.tsx` (with Keep / Discard / Open file) | `#demo-code-diff` — `docs/assistant-ui-demo/code-diff.png` |
| 16 | elements/file-tree | ✓ | Changed-files summary under replies in `Transcript.tsx` | `#demo-file-tree` — `docs/assistant-ui-demo/file-tree.png` |
| 17 | elements/permission-grant | ✓ | `Transcript.tsx`: PermissionGrant for a missing macOS permission, uses store settings | `#demo-permission-grant` — `docs/assistant-ui-demo/permission-grant.png` |
| 18 | elements/web-search | ✓ | Web-search tool steps in `Transcript.tsx` | `#demo-web-search` — `docs/assistant-ui-demo/web-search.png` |
| 19 | elements/question-flow | ✓ | `AgentQuestion.tsx`: multi-part and multi-select questions; single choice keeps `OptionList` | `#demo-question-flow` and `OptionList` block — `docs/assistant-ui-demo/question-flow.png`, `docs/assistant-ui-demo/option-list.png` |
| 20 | elements/artifact-card | ✓ | `ArtifactBlock` in `Transcript.tsx` | `#demo-artifact-card` — `docs/assistant-ui-demo/artifact-card.png` |
| 21 | elements/todo-list | ✓ | Chat tasks above the composer in `SessionView.tsx` | `#demo-todo-list` — `docs/assistant-ui-demo/todo-list.png` |
| 22 | elements/context-breakdown | ✓ | Context % button in the composer opens the breakdown popover | `#demo-context-breakdown` — `docs/assistant-ui-demo/context-breakdown.png` |
| 23 | elements/command-palette | ✓ | `CommandPalette.tsx` ⌘K body is the assistant-ui `CommandPalette`, keeping chat/action search | `#demo-command-palette` and the real app palette — `docs/assistant-ui-demo/command-palette.png`, `docs/assistant-ui-demo/app-palette.png` |
| 24 | elements/voice-conversation | ✓ | Voice call stage in `Composer.tsx` | `#demo-voice-conversation` — `docs/assistant-ui-demo/voice-conversation.png` |
| 25 | elements/scroll-anchor | ✓ | `ContextPanel.tsx` recent-message recap uses `ScrollAnchor` | `#demo-scroll-anchor` — `docs/assistant-ui-demo/scroll-anchor.png` |
| 26 | elements/reasoning | ✓ | `Transcript.tsx`: thinking row and reasoning block | `#demo-reasoning` — `docs/assistant-ui-demo/reasoning.png` |
| 27 | elements/file | ✓ | `FileIconDisplay` / `FileName` / `FileSize` in the transcript, composer and browser chat; `FilePlayer` in the transcript | `#demo-file`: file chips, secure download and audio player — `docs/assistant-ui-demo/file.png` |
| 28 | elements/model-selector | ✓ | Model switcher in the thread header (`ModelSelectorRoot/Trigger/Content`, 68 models) | `#demo-model-selector` — `docs/assistant-ui-demo/model-selector.png` |
| — | `@assistant-ui/generative-ui` + `zod` | ✓ | Installed (`@assistant-ui/generative-ui@0.0.20`, `zod@4.x`) | used by OpenUI cards |

## Demo chat

- [x] New `src/components/AssistantUiDemo.tsx` (+ `src/styles-assistant-ui-demo.css`): one demo page with **28 / 28 used**, jump chips, live runtime composer, and 30 product blocks. Every block has `data-demo-product="<slug>"`.
- [x] Opens from the **UI demo** pill (bottom right of Lantas) or `?demo=ui`. **Back to chat** returns; onboarding stays out of the way while the demo is open.
- [x] Real runtime: `AssistantRuntimeProvider` + `useLocalRuntime` with stable module-level adapter/options, `LantasMcpProvider` with memoised config, local attachments (image + text), slash commands, KaTeX via `MarkdownText`.
- [x] Screenshots of all 28 products plus the booking forms, the MCP dialog, the runtime composer states and the real app: `docs/assistant-ui-demo/` (gallery in [DEMO.md](DEMO.md)).
- [x] Checked in a headless browser: 30 blocks, no page errors; booking form send in chat and browser chat, slash popover and run, file attach and send, MCP dialog open, demo close and reopen, real app ⌘K palette and Escape close.

## Download site and release 1.54.0

- [x] Version 1.54.0 in `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `cli/lantas.mjs`.
- [x] Download manifests and fallbacks updated to 1.54.0: `lantas-download/public/build.json`, `builds.json`, `public-repo/download.html`, `index.html`, `docs.html`, `Website/site/*`.
- [x] Release docs updated: `RELEASE_NOTES.md`, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md`, `PUBLISH.md` steps.
- [x] `bash scripts/check-public-repo.sh` passes.
- [x] `npm run build` (`tsc --noEmit && vite build`) passes.
- [x] Tag `v1.54.0` pushed to `AnwarKalonov/Lantas`; the desktop workflow builds macOS / Windows / Linux assets into the `dev-latest` prerelease.
- [x] `node scripts/sync-build-manifest.mjs 1.54.0` fills the real sizes and SHA-256 into `build.json` and `builds.json`; Vercel deploys `public-repo` from `main` to `https://lantas-download.vercel.app/`.

## Notes

- Not checked here: Swift/Rust notch and reveal changes (compiled by GitHub CI only), a live model-driven `ask_user` booking flow in the desktop app (no model provider connected in the sandbox), and the update inside a real macOS build.
- The assistant-ui devtools overlay loaded by `@openuidev/react-lang` in Vite dev mode swallows Escape; it is not in the production build. Real app checks blocked its CDN script.
