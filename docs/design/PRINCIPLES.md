# Design principles

The rules every screen of this fork follows. The ride screen is the strictest case; the
other screens use the same units. Reference mockup: `ride-v2/ride-v3-mockup.html`.

## 1. One focal point, colour means status

- Each screen has one hero. On the ride screen it is the pacing box (3 s power + range gauge).
- Green, amber and red only ever mean *in range / near / out*. Everything else is neutral grey
  and white, including targets (`140 W`), the recorded power line, the play button and the
  selected trainer mode (white fill, dark text). The interval progress bar turns amber and
  blinks in the last 5 s before the next interval.
- There is no brand colour. The main action and any selected state (primary buttons, play,
  selected trainer mode, checked segments) are a light grey fill with dark text (`--primary`); a highlighted
  card gets a grey border; links are white and underlined. The workout zone colours (power
  zones 1–7) are data and keep their own scale.
- Only the hero gets a tinted surface. Other surfaces are plain.

## 2. One grid: 8 px base, 64 px unit, 8 px gap

| Token | Value | Why |
|---|---|---|
| base | 8 px | all spacing is a multiple of it |
| control | 44 px | minimum touch target, every button |
| pad | 10 px | inside every surface |
| **unit** | **64 px** | = control + 2 × pad: a surface with one row of controls |
| gap | 8 px | between tiles, in both directions |
| row step | 72 px | unit + gap |

A tile that spans *n* rows is **n × 72 − 8** px high: 64, 136, 208, 280, 352, 424, 496, 568.
Because every height is built the same way, tiles in neighbouring columns always end on the
same lines.

## 3. Heights are fixed, widths are fluid

- Columns share the available width (`fr`), tiles stretch sideways.
- Heights only come in row spans. Nothing stretches vertically to fill a gap.
- How many tiles fit next to each other comes from a minimum width: small field ≥ 104 px,
  medium field ≥ 150 px.

## 4. Concentric corners

- control radius 6 px, pad 10 px, **surface radius = control + pad = 16 px**.
- A tile without controls inside uses control + 8 = 14 px.
- Nested things never have a bigger radius than their parent.

## 5. Sizes come in steps, never scaled

Each component has a few designed sizes with fixed type sizes. The layout picks a step;
it never scales a component in between.

| Component | Steps (rows) | Key size per step |
|---|---|---|
| Pacing box | S 3 · M 4 · L 5 · XL 7 | 3 s power 72 · 104 · 148 · 240 px; each step is the fewest rows its content fits in, and is used only when the column fits 1999 W (192 · 264 · 360 · 580 px; the unit sits on the status line) |
| Field tile | S 1 · M 2 | value 24 · 52 px; room for five characters (M at least 164 px wide). Distance keeps to five: 99.99, 999.9, 9999 |
| Interval | 2 | countdown 52 px (narrow, with "next" line) · 64 px (wide) |
| Up next | 1 | wide only; in narrow it is a line in the interval block |
| Workout profile | 1 · 2 · 3 · 4 | 4 only in narrow, for a row nothing else can use |

## 6. The ride screen never scrolls

The layout is chosen from the number of rows that fit:
`rows = floor((height − header 48 − bar 64 − padding 20 + gap 8) / 72)`.

**Narrow (one column, < 700 px)**, top to bottom:
1. interval, 2 rows (with the next interval as a line)
2. pacing box, S to start with
3. fields from connected sensors, small, 3 per row at 400 px
4. profile, 1 row

Spare rows then go, in this order, to: pacing M, profile 2 rows, ride totals (avg power,
energy, distance, speed) after the sensor fields, pacing L, profile 3 rows, pacing XL.
A row still left after that goes to the profile (up to 4 rows).
So a tall phone shows more fields and a readable profile instead of one huge number.

**Wide (two columns, ≥ 700 px)**:
- left: interval (2 rows) + the biggest pacing step that fits the height; a row left
  under the pacing box goes to the interval (3 rows), never inside the box
- right: up next (1 row), fields, profile (2 rows, 3 if one is left over)
- fields: medium if they fit, otherwise small. Ride totals join the sensor fields when
  there are rows to spare.

Leftover space is less than one row and goes to the bottom. It is never spread between tiles.

**Strip (short and wide: height < 560 px and width ≥ 2.4 × height)**, e.g. a browser
split stacked under a video. The app bar becomes a 56 px rail on the left (logo,
connected sensors only, rider) and the grid is one row of columns:
- workout: interval with the next line | pacing box over the mode and target bar | fields | profile
- free ride: elapsed | pacing box over the bar | fields (with the totals)
- the bar is one unit high; the other tiles share the rest of the height
- fields fill their column: as few columns as fit them all, M when a tile gets two rows

## 7. Only show what has a source

A field appears only when a connected sensor (or the ride itself) provides it. No `--` tiles.
Order: heart rate, cadence, then the other sensors in the sensor order, then ride totals.

## 8. Controls

- Every button is 44 px high and has an aria-label or tooltip.
- The − target + stepper is always visible in the bottom bar (one row; under the pacing
  box in the strip). The mode is one button next to it that opens a menu (ERG,
  Resistance, Slope); E, R and S still switch directly.
- Stop, previous, pause and next live in an overlay over the pacing box (over the
  profile in a strip workout, so it never covers the bar): it appears on mouse move,
  tap or key press and hides after 3 s; paused keeps it open.

## 9. Carry it over

The other screens may scroll (they are lists), but they use the same units:

| Thing | Rows |
|---|---|
| sensor / account row in Settings | 1 |
| ride in the rides list | 1 (buttons wrap below the text when they don't fit, e.g. at 400 px) |
| workout card (name and meta next to Ride, profile below) | 2 |
| today's workout on the start screen | 2 (same card) |
| section heading | text on the 8 px base, not a tile |

## 10. Contrast by size

The bigger the light area, the lower its contrast. A large near-white fill or a huge number at
14:1 glares on the dark background; small text needs the contrast to stay sharp. WCAG only
sets a floor (4.5:1, 7:1 for AAA), so the ceiling is ours. Every neutral comes from a token in
`:root` in `src/css/app.css`; no hex values in rules.

| Role | Token | vs `--bg` | Used for |
|---|---|---|---|
| Text | `--text` | 13.3 | body text, labels, icons, thin lines (gauge needle, ticks, power line) |
| Display | `--text-display` | 11.0 | numbers of 48 px and more: 3 s power, countdown, elapsed, M field values |
| Secondary | `--muted` | 7.0 | meta lines, units, hints |
| Fill | `--primary` / `--primary-hover` | 9.8 / 11.8 | primary and play buttons, selected toggles and segments, progress bar |
| Text on fill | `--on-primary` | 9.8 on the fill | |
| Disabled | `--off` | 2.2 | not meant to be read |

- Nothing is pure white, not even on hover: hover is one step brighter (`--primary-hover`).
- Floors: small text ≥ 7:1, display numbers ≥ 7:1, secondary ≥ 4.5:1 on every surface it sits on.
- Status colours (green, amber, red) keep their own values; they are the only saturated colour.
- A new colour need gets a role token first, then a value. Check it with a contrast checker on
  `--bg`, `--surface` and `--surface-2`.
