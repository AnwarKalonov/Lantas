# Lantas design system (locked)

One system for the app, the notch and the site. Read this before changing a colour,
a size or a duration.

## Idea

Lantas is an instrument, not a dashboard. A warm black lacquer surface, paper-white
ink, one hairline everywhere it means something, and type that does the talking:
New York (serif) for the few display moments, SF for the interface, SF Mono for
code. Nothing glows. Nothing bounces except a real gesture.

The memorable thing is the type pair: a serif heading over a silent, dense sans
interface. Every other choice is quiet so that pair reads.

## Colour

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| `--bg` | `#191816` | `#F1ECE1` | window |
| `--surface` | `#1E1C1A` | `#F7F2E8` | sidebar, panels |
| `--raised` | `#252320` | `#FBF7EE` | inputs, cards |
| `--raised-2` | `#2E2C28` | `#E9E3D6` | hover, active pill |
| `--line` | `rgba(245,241,231,.09)` | `rgba(38,33,25,.10)` | hairline |
| `--line-strong` | `rgba(245,241,231,.17)` | `rgba(38,33,25,.19)` | focus border |
| `--text` | `#F3F0E7` | `#221F19` | ink |
| `--text-2` | `#B7B2A6` | `#575247` | secondary |
| `--text-3` | `#8D887C` | `#7D786C` | tertiary |
| `--text-4` | `#666157` | `#A29C8E` | disabled |
| `--accent` | `#ECE8DD` | `#26231D` | primary action |
| `--accent-ink` | `#191816` | `#FAF8F2` | text on accent |
| `--brand` | `#D97757` | `#BF5B3D` | the one warm action: send |
| `--brand-ink` | `#2B1209` | `#FFF9F5` | text on brand |

No pure white surface exists in either theme. The lightest light surface is
`--raised`, a warm off-white.

No green. No gradients as decoration. One warm amber `--warn`, one muted red `--err`.

## Type

- `--font-ui`: SF / system sans. Everything.
- `--font-display`: New York, `ui-serif`, Georgia. Only: home title, settings `h2`,
  empty-state title, About name, and a numeral at 28px or larger.
- `--font-mono`: SF Mono. Code, paths, counters.

Scale: 34 display · 26 display · 17 title · 13 body · 12 small · 11 micro.
Display tracking `-0.02em`, leading `1.05`. Body leading `1.5`. Micro `+0.01em`.

Rule: display heads are weight 500, never bold. Labels are sentence case, never
tracked capitals, never monospace unless the thing is a path or a command.

## Shape and space

Radii: `6` chip · `9` control · `12` card · `16` panel · `22` modal · `26` notch.
One radius per nesting level.

Space: 4, 8, 12, 16, 24, 32. Control height: 30 (default), 26 (dense), 34 (hero).

Elevation: only two. Hairline for rest, `--shadow-float` for things that float
over the app. No glow.

## Motion

- Durations: `110ms` press, `170ms` hover and colour, `260ms` panels.
- Easing: `cubic-bezier(.22,.61,.36,1)`. Springs only where the user drags or the
  notch morphs.
- Animate `transform` and `opacity` only. Never `transition: all`.
- Hover: `translateY(-1px)` at most, plus a border brighten. Press: `scale(.98)` at
  once, release eases back.
- Every animation has a `prefers-reduced-motion: reduce` fallback that keeps the
  state change and drops the travel.

## Icons

One family, stroke `1.6`, round caps, 24 viewBox, drawn at 13, 15 or 16 px. No
emoji, no unicode arrows, no coloured dots for decoration. A dot is only a status
and is 5px, in ink.

## Copy

Sentence case, active voice, plain words. The button that says "Save" produces
"Saved". No middle-dot meta strings. No eyebrow labels above headings.

## Surfaces

- The title bar is the window's top edge: 46px, background `--bg`, one hairline.
- The rail is 52px, icon-only, hairline right.
- The sidebar is 264px, `--surface`, hairline right, 30px rows.
- The composer is a `--raised` field with one hairline and a soft float shadow.
- Settings is a 208px rail on `--surface` and a body on `--bg`.
- The notch is a single black surface, top flush with the screen edge.
