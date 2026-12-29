# Lantas 1.55.0

This build finishes the assistant-ui chat and fixes the notch problems from 1.54.0. Finished replies are plain text like MessagePair, the thinking panel opens and folds, the Web Search card shows real queries and real pages, and the to-do list stays in view. Apps on the notch hide list no longer show Thinking, and the notch returns only for Done or a waiting approval. Approvals show on one screen only, and official brand logos appear in the app and in the notch.

## What changed

- **Plain replies in the chat.** A finished answer is plain text in the thread, with no bubble, border or fill. While it streams, the reply types out word by word with the blue caret and catches up fast on long answers.
- **Thinking you can open and fold.** The assistant-ui Reasoning panel shows "Thinking" while Lantas works and "Thought process (3s)" when it finishes. It starts open and folds on click.
- **Real web results.** The Web Search card reads the real query and the real pages from the browser tool for research and read steps, and shows the sources with their sites.
- **The whole assistant-ui set in the real thread.** Day separators, the tool timeline with brand logos and time chips, the file tree, the to-do list, the error card, permission grant and guardrail notices now show in the real chat, not only in the demo. The old plain tool rows and the old "Sources" strip are gone. The notch side chat uses the same timeline, typed reply and thinking panel.
- **Notch in hidden apps.** Apps on the hide list keep the notch away while Lantas thinks or streams. A fresh Done line (about six seconds) or a waiting approval brings it back.
- **Hover opens the normal notch.** Hovering or clicking the Thinking/Done pill opens Home with the media controls, clipboard and tabs; the AI tab is one click away.
- **Steady tabs.** Clicking the active tab no longer collapses the notch. Tab switches are faster, the hover-close grace is longer, and a click on the open notch no longer closes it by mistake.
- **No black shades.** The notch shadow, the approval card shadow and the black header capsules are gone. The pill sizes to its content, so no empty room sits between the label and Stop or the arrow.
- **One screen per approval.** A pending approval such as a Gmail send shows in the AI chat when the Lantas window is in front, and in the notch when another window is in front. Changing focus moves it.
- **Official logos.** Gmail, Drive, Slack, Notion, Linear, GitHub, Figma, Vercel, Chrome, Calendar, Maps, Docs, Google, Finder, Safari, Firefox, WhatsApp, Spotify, YouTube, X, LinkedIn, Instagram, Telegram, App Store and Terminal load from `public/logos`. Thirteen of them also ship inside the notch helper.

## Notes

- The Swift notch changes are compiled by the macOS CI build. They were not run on a real Mac from this environment. Please check the hidden-app notch behavior, hover-to-open, tab clicks and the compact pill on your Mac.
- The chat changes were checked in a headless browser with seeded sessions. A live model turn was not run here because no provider was connected.
- `scripts/sync-build-manifest.mjs 1.55.0` fills the real download size and SHA-256 into `lantas-download/public/build.json` and `builds.json` after the CI build uploads.
