# Lantas avatars

Two pixel avatars drawn as SVG from the Lantas sketches, with an expression
roster and pointer reactions. Static ES modules — no build step, no dependencies.

```sh
cd avatar
python3 -m http.server 4180 --bind 127.0.0.1
# open http://127.0.0.1:4180
```

## The two avatars

| Avatar | Body | Use |
| --- | --- | --- |
| Cloud | the stepped cloud on its own | the mark-sized face |
| Face | the stepped dome with the rectangular face | the full mascot |

Switch with the tabs at the top of the panel, or with `A`.

## Expressions

BoopFace's expression roster, ported onto both avatars: `idle`, `bored`, `sleep`,
`wake`, `waiting-spin`, `waiting-wrap`, `waiting-wave`, `waiting-bloom`,
`waiting-cross`, `shape-wait`, `input`, `listening`, `speaking`, `think`,
`ponder`, `affirm`, `success`, `failure`, `wary`, `inspect`, `observe`,
`surprise`, `bow`, `angry`, `refuse`, `shake`, `love`, `wink`, `smug`, `bounce`,
`smug-bounce`, `dizzy`, `random`, plus the `poke` and `pet` reactions.

Each state has its own eye shape, mouth shape and body motion, so no two read the
same. Shapes are authored as ASCII pixel masks (`src/avatars.js`) and rasterised
into hard-edged rectangles, which keeps the 8px pixel grammar in every pose.

## Interaction

- **Cursor** — eyes and body follow the pointer; the toggle turns it off.
- **Poke** — click up to three times for a startled hop; four clicks within about
  two seconds and it stays angry for a few seconds.
- **Pet** — rub back and forth over the body and it melts into `pet`.
- **Keys** — `R` random, `A` switch avatar, `Esc` idle, arrow keys step the list.

Spins turn the whole body: the silhouette narrows as it rotates, the fill darkens
toward edge-on, the face hides past the halfway point and the cast shadow swings
to the other side.

## Files

```text
index.html        the preview shell
styles.css        stage and expression panel
src/avatars.js    both silhouettes, the shape library and the SVG builder
src/expressions.js  the expression roster
src/main.js       rig, fake-3D turn, pointer tracking, poke/pet
src/pixel.js      mask-to-path rasteriser and easing helpers
```
