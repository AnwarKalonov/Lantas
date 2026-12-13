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
| `--bg` | `#080807` | `#F4F2EC` | window |
| `--surface` | `#0D0D0C` | `#FBFAF6` | sidebar, panels |
| `--raised` | `#131312` | `#FFFFFF` | inputs, cards |
| `--raised-2` | `#1A1A18` | `#EFEDE6` | hover, active pill |
| `--line` | `rgba(244,242,235,.075)` | `rgba(26,25,21,.09)` | hairline |
| `--line-strong` | `rgba(244,242,235,.14)` | `rgba(26,25,21,.18)` | focus border |
| `--text` | `#F2F0E9` | `#17160F` | ink |
| `--text-2` | `#A9A69D` | `#514F47` | secondary |
| `--text-3` | `#78756D` | `#7A776E` | tertiary |
| `--text-4` | `#55534C` | `#A5A298` | disabled |
| `--accent` | `#EDEAE1` | `#1A1915` | primary action |
| `--accent-ink` | `#0C0C0A` | `#FAF8F2` | text on accent |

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
