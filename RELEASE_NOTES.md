Lantas 1.16.0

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
