# Lantas 1.60.0

This build makes the notch expand, collapse and switch pages with a smooth up/down slide, and removes the last shapes of a different dark tone from the dark chat.

## What changed

- **Notch expand and collapse.** The open height (`vm.notchSize.height`) is now a frame placed before the black fill and the clip shape, pinned to the top. The black surface itself is exactly the notch height on every frame of the spring, and the content is revealed by the growing clip instead of popping in after the surface. A tab change springs the surface to the new height with the same open or close spring.
- **Every page change slides up or down, never fades.** The open page sits in a top-aligned stack keyed by the current tab. It drops in from the top edge while the notch grows, slides back up when the notch closes, and on a tab switch the old page slides up as the new page slides down. The scale-plus-fade transition is gone. The closed Lantas pill and the approval bubble also slide down from the top edge and back up, with no opacity fade. Hide and show still slide the notch window up behind the top edge and back down.
- **Dark chat is one flat tone.** In dark mode the last lighter or darker blocks are gone: the small pills and tiles drawn by Tailwind token classes (step chips, web search query pills, icon tiles, checkboxes), the showcase cards and their icon tiles, the user bubble, the home suggestion buttons, the context panel chips, the black box shadow around the composer and the mascot drop shadow. Only text and hairlines stay on the `#171717` page. Light mode is unchanged.

## Notes

- The Swift notch changes are compiled by the macOS CI build. They were not run on a real Mac from this environment. Please check the expand and collapse animation, the page slide on open, close and tab switch, and the hide and show slide on your Mac.
- The web app changes were type-checked with `npm run build` and checked in the browser: in dark mode the chat transcript, context panel and home screen compute to the page colour with no other dark-tone backgrounds and no black shadows.
- `scripts/sync-build-manifest.mjs 1.60.0` fills the real download size and SHA-256 into `lantas-download/public/build.json` and `builds.json` after the CI build uploads.
