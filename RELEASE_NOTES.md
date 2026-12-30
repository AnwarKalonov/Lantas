# Lantas 1.58.0

This build brings the chat back to full strength and settles the notch. The notch grows open with its old spring again, scrolling on it no longer moves it, and the mouse is handled more reliably. In the chat, the stray gaps, the black blocks on the light theme, and seven missing pieces are fixed.

## What changed

- **The notch grows open again.** The notch surface animates from the collapsed pill to the open panel with the original spring, and the page slides in from the top edge instead of just fading. Switching tabs inside the open notch still swaps in place.
- **Scrolling on the notch does nothing.** Scroll-wheel and trackpad scrolling over the notch no longer triggers the swipe gesture, so it never closes or expands while you scroll. Only a real drag does.
- **Fewer glitches.** The notch window checks the pointer position on a fast tick as well as on mouse events, adds a small margin around the drawn notch, keeps its state while the hit area is empty mid-resize, and no longer closes when a hover exit arrives while the pointer is still on the notch.
- **Chat gaps are gone.** The Web Search block only takes room while a query runs or results exist, so there are no more long empty spaces between steps.
- **Artifact cards.** A PDF or other artifact made in a turn shows its own card with Open and Download.
- **File pieces.** Attachments show a file icon, name, size and a download button. Audio and video files also get an inline player.
- **To-do list.** The context panel's Todos section uses the shared task list with checkable items, remove buttons and an "Added by Lantas" note. Lantas is told to use its to-do tool when you ask for a list, and a plain list reply is added to the session's tasks as a fallback.
- **Context breakdown.** The context panel shows the breakdown of the context window (your messages, replies, tools and thinking, files, headroom) using the same calculation as the composer meter.
- **Shorter model selector.** Providers without an API key are hidden, and each provider group can be collapsed and expanded from its header.
- **LaTeX.** Lantas is told to write math as LaTeX, and multi-line display math renders with KaTeX.
- **Command palette.** Open it with ⌘K or the top-bar search button. Its search field no longer draws the browser's white focus outline.
- **No black blocks.** Code, shell and diff blocks, source chips, attachment chips, file cards and artifact cards now use the theme's surface colors in both themes instead of the hard-coded near-black fills from the old chat sheet.

## Notes

- The Swift notch changes are compiled by the macOS CI build. They were not run on a real Mac from this environment. Please check the opening grow animation, scrolling over the notch, and clicking and hovering the notch on your Mac.
- The web app changes were type-checked with `npm run build` and checked in the browser for the artifact card, LaTeX, context panel to-do list and breakdown, model group folding, and light and dark chat colors.
- `scripts/sync-build-manifest.mjs 1.58.0` fills the real download size and SHA-256 into `lantas-download/public/build.json` and `builds.json` after the CI build uploads.
