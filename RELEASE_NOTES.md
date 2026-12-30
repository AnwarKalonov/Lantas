# Lantas 1.59.0

This build fixes the notch animation and the dark chat surface, cleans up the context panel, fixes Ollama's model list, and lets you restyle Lantas from chat and share the result as a theme file.

## What changed

- **Notch open and close use the original animation.** The open height is applied to the finished notch surface after the black fill and the clip shape, exactly like upstream boring.notch, and springs between states with the original open (0.42 s, damping 0.8) and close (0.45 s, damping 1.0) curves. The open page enters with a small scale from the top plus a fade. Hover opens after a tiny debounce through the same spring, so the notch expands smoothly instead of jumping open.
- **Hide and show slide up and down.** A hidden notch slides up behind the top edge (0.28 s ease-in) and comes back down when shown (0.32 s ease-out). The notch window keeps one full-open height while it opens and closes, so the animation is never clipped, and every open and close path uses the same spring.
- **Dark mode has no odd blocks.** In dark mode the composer matches the window, cards and user messages use one soft step, and code, shell, diff, file tree, artifact, web search and link blocks use the window background with a thin hairline instead of a different dark tone.
- **No UI demo button.** The UI demo button is gone from the home screen.
- **Overview in the Context panel.** The Overview button in the chat header is gone. The Context panel now shows a short Overview (the latest ask, the latest reply and a few counts) instead of Recap, and the context breakdown block is removed.
- **Context bar keeps its hover paragraph.** The original context bar stays, and hovering or focusing it shows how much of the context window this chat uses and how many tokens were spent.
- **Ollama shows real models.** Ollama no longer carries a built-in list of models that are not installed. Opening a model picker asks Ollama for the models actually pulled on the machine, and local servers refresh on each open so removed models disappear.
- **Restyle Lantas from chat.** In the Lantas chat window you can ask Lantas to change its look: accent colour, window and chat background, corner roundness, button shape, icon weight and chat wallpaper. The new settings actions (`ui`, `create_theme`, `export_theme`, `install_theme`) apply the change right away; the notch and browser side chat cannot use them.
- **Shareable themes.** A theme is a `.lantas-theme` file: plain UTF-8 JSON with `"format": "lantas-theme"`, `"version": 1`, a name, an optional author, optional `dark` and `light` colour palettes and optional `ui` style fields. Ask Lantas to create or export a theme to save one to `~/Downloads`, or use Settings → Appearance → Export theme. Install someone else's theme from Settings → Appearance → Import theme (`.lantas-theme` or a `.json` with the same shape) or by giving the file path to Lantas in chat.

## Notes

- The Swift notch changes are compiled by the macOS CI build. They were not run on a real Mac from this environment. Please check the hover open animation, the close animation, and the slide up and down for hide and show on your Mac.
- The web app changes were type-checked with `npm run build` and checked in the browser for dark chat colours, the overview and context hover paragraph, removed buttons, theme install/export/reset, and the chat look actions.
- `scripts/sync-build-manifest.mjs 1.59.0` fills the real download size and SHA-256 into `lantas-download/public/build.json` and `builds.json` after the CI build uploads.
