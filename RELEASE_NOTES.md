# Lantas 1.57.0

This build makes the notch small and quiet again. The Done pill fits its text, the notch hides in the apps you chose, comes back only at the top edge, opens with the same soft spring as before, and no longer blocks your mouse and keyboard.

## What changed

- **Compact Done pill.** The collapsed Thinking/Done pill is only as wide as the orb, the label ("Done", the current step or the reply) and the arrow or Stop button need. The hidden half of the pill is measured and both wings share that width, so the black camera gap stays centered on the real notch and no empty space is left on either side.
- **Hide in apps works again.** The rule is simple now: when an app on your "Do not show Notch" list comes to the front, the notch goes up at once, even if the pointer already sits at the top edge. Move the pointer to the very top of the screen and the notch comes back down and opens. Leave the notch area and it goes up again. The app switch sends it up first, so the top edge has to be reached again to bring it back.
- **Every other app gets the default notch.** In apps that are not on the list, the notch stays on screen and works like the default Boring Notch: hover opens it, the pointer leaving closes it. While Lantas Notch itself has focus (you type in the notch), it never counts as hidden.
- **Done and approvals still come down.** A fresh Done line (about six seconds) or a waiting approval brings a hidden notch down; Thinking, streaming and listening never do.
- **Smooth open again.** The open and close springs are the original Boring Notch ones again (0.42 s open, 0.45 s close, soft damping), and the collapsed pill opens with the same spring. Hover no longer snaps the notch open.
- **Clicks pass through.** The notch window is a big transparent panel, and it now stops taking mouse events everywhere outside the drawn notch. It only takes clicks, scrolling and the keyboard while the pointer is over the drawn notch itself, so things under the top centre of the screen stay clickable.

## Notes

- The Swift notch changes are compiled by the macOS CI build. They were not run on a real Mac from this environment. Please check the Done pill width, hide-in-apps, hover opening and clicks in apps below the notch on your Mac.
- `scripts/sync-build-manifest.mjs 1.57.0` fills the real download size and SHA-256 into `lantas-download/public/build.json` and `builds.json` after the CI build uploads.
