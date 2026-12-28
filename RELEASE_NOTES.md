# Lantas 1.53.0

This build gives the chat rich interactive answers from OpenUI Intelligent UI, makes the notch slide away for hidden apps, rebuilds the notch AI tab around the thinking orb, and moves file chores and cards into the chat.

## What changed

- **Rich interactive answers in the chat.** A reply can now draw a whole answer page in light or dark: a title, photo carousels and rows with real photos from Wikipedia and Wikimedia Commons, a street map with numbered pins, road routes and an expanded view, cards, tables, charts and flashcards. It comes from thesysdev/open-intelligent-ui (MIT) and the OpenUI packages, rendered inside the Lantas chat thread. A plain reply stays Markdown, a fenced block renders in place, and a visual answer that cannot be read shows its code.
- **The controls are Thesys's own.** Drag sliders with a live value, segmented controls, select and radio choices, checkboxes, pressable tiles, inputs, forms and buttons (Reset, copy, open a link, send a follow-up) all use the Thesys components and change the page at once. The prompt tells the model to use a slider for any number, amount or what-if the user may want to tune.
- **Photos and maps need no key.** Photos load from the Wikipedia and Wikimedia Commons APIs, map tiles from OpenFreeMap, and road routes from the public OSRM demo server.
- **Hidden apps swallow the notch.** When the front window belongs to an app that hides the notch, the notch slides up behind the top edge of the screen instead of fading. Hover does nothing while it is hidden: the pointer must reach the very top edge of the display to bring it back down. Switch to an app that allows the notch, and it drops back down by itself.
- **The notch slides from the top.** The Lantas pill, the approval bubble and the open tab content move in from the top edge and leave upward.
- **A smaller AI tab.** The Lantas tab opens at 92 px with the thinking orb, the typing box and a small model arrow, and it opens every time instead of resizing from old messages.
- **Thinking orb.** The old liquid orb and mascot are replaced by a SwiftUI port of thinking-orbs (MIT), and the closed notch shows its progress while Lantas works.
- **Cards inside the chat.** A prepared Gmail email shows as a small email box, website recommendations become a link card, places get a map box, and images and files get compact cards.
- **A better permission card.** Terminal commands show the exact command in a code box with Run command / Cancel, inline in the chat and in the notch.
- **Terminal first.** File chores (duplicate, copy, move, rename, delete, open) use terminal commands with your OK; computer control is only for on-screen UI that has no command.
- **DigUp file search.** The ARahim3/DigUp repository is vendored in `vendor/digup`, and Lantas gets a `digup` tool plus a DigUp-first file search in `computer files`.
- **The browser stays the browser.** A prompt typed in the Lantas Browser only has the browser tools.
- **Gmail connection.** Composio connect keeps polling after a slow sign-in, reports the real error, and the prepared-email box handles every send shape.

## Notes

- The Swift and Rust changes are compiled by the macOS CI build. They were not run on a real Mac from this environment. Please check the hidden-app notch slide and top-edge reveal, the collapsed pill and the thinking orb on your Mac.
- The OpenUI answers were checked in the browser with hand-written programs (photos, map, sliders, segmented control, reset and follow-up buttons). A live model reply was not tested here because no provider was connected.
- Photos, map tiles and routes need a network connection. Attribution and licences are in `THIRD_PARTY_NOTICES.md`.
- The 1.53.0 download manifest is filled by `scripts/sync-build-manifest.mjs` after the CI build is published.
