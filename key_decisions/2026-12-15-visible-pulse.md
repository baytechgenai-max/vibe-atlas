# A pulse you cannot miss, and a map that does not jump

Status: **Built (2026-12-15, Claude for the owner); pending owner review.**
Context: the launch pitch is "watch your AI agent work on a live map of your codebase". Recording
the first real-session clip (`logs/2026-12-15-real-clip.md`) showed that a live pulse, a thin cyan
outline, was hard to see on the full map at GIF size and on blue language colors; the clip had to
zoom in and switch to churn colors. Log: `logs/2026-12-15-visible-pulse.md`.

## 1. What a highlight looks like

**Call.** Every highlight (live `changed` pulses and agent highlights) is drawn as a mark with a
dark edge, and grows with how small its tile is:

- **Big tiles** (both sides at least 14 px): a kind-colored fill (40%), a 4 px ring in the kind
  color over a 7 px dark halo, and a faint 12 px glow.
- **Small tiles** (a side under 14 px, down to tiles the painter skips): a **beacon**, a dot of
  radius 6 with a white core, a dark halo and an outer ring, centered on the tile and moved inwards
  at the map's edge. A tile can be 2 px; the beacon is 30+ px across.
- **The folder around a small tile** is outlined (the nearest folder at least 40 px on its short
  side, not the displayed folder, not one over 40% of the map), so the eye finds the area first.
- **A file the map leaves out** (the `--max-files` cap) lights its nearest drawn folder instead of
  nothing.
- **Arrival:** a white-hot flash that cools into the kind color (0.9 s) and two ripple rings that
  spread 54 px past the tile (1.5 s). Live pulses also get two softer echo ripples (at 2.2 s and
  4.2 s) so they stay findable in any frame of their 6 s life; agent highlights, which stay until
  the agent clears them, ripple on arrival only.
- **Legend chips** carry the kind color on their border and ring once on arrival (CSS, 1.6 s,
  resumed with a negative delay when the legend is rebuilt). Chip text stays `--text` on the
  legend background, so its contrast is unchanged; chips stay on one line.

**Why.** Hue alone cannot work: every hue is close to some language color (cyan vs. TypeScript
blue was 2.5:1). A dark edge plus a white core reads on any fill in either theme, and size, not
color, is what makes a 2 px tile findable on a 7,000-tile map. Motion catches the eye on arrival;
the static mark carries the rest.

**Reduced motion** (`prefers-reduced-motion` or "Animate highlights" off): no flash, ripple, beat or
chip ring; the strong static mark (fill, edged ring or beacon, folder outline) stays until the
server drops the pulse, as before.

**Where it lives.** Timing and size rules are pure in `frontend/src/core/pulse.ts` (unit-tested);
canvas drawing is `frontend/src/views/treemap/pulse.ts`, called by the treemap overlay; the theme
inks are the `--pulse-halo` and `--pulse-flash` tokens next to the other theme variables in
`style.css`; hues stay in `KIND_COLOR`. The list view is untouched (its badges already read).

**Cost.** Per frame: a few fills and strokes per mark, at most a couple of dozen marks, no canvas
shadows (the glow is a wide faint stroke). Measured with `ui-check-perf.mjs` on a 4,000-file map,
24 pulses at once: 0.1 ms median, 0.2 ms max per animation frame at 1× CPU; 0.6 ms p95, 1.0 ms max
at 4×. Hover and first-paint numbers unchanged. UI bundle 311,021 → 315,799 bytes (+4.7 KB raw, +1.7 KB gzip; both parts together).

## 2. Layout stays put on a refresh

**Call.** `buildTree(files, previous)` keeps siblings whose weights are within 5% of each other in
their previous order, and carries a folder's last squarified rows (where each row ends and which
way it runs) when its children are the same and barely changed. `layoutTree` reuses those rows
while the box keeps its shape within 8% of the one they were computed for; beyond that (a real
resize, zooming into a folder) it lays out afresh. The controller passes the previous tree only
for a refresh of the same folder.

**Why.** Recording on `facebook/react`, a one-line comment swapped two near-equal folders
(`react-reconciler`, `react-devtools-shared`) and then flipped the rows of the nearly square
`packages/` box; the legend gaining a row of chips (a few px less map) flipped them again. The
whole map jumped under the pulses, which defeats watching it. Squarified layouts are known to be
unstable to small changes; keeping order and rows on a refresh is the cheap fix.

**Trade-off.** After many refreshes in one session, a folder's rows can be a little less square
than a fresh layout would make them (bounded: weights within 5% per step for the rows to carry,
aspect within 8%). Reloading the page lays everything out afresh.

## Revisit when

- Users report a mark is too loud (e.g. many highlights at once): the size rules and alphas are
  constants in `core/pulse.ts`.
- A folder's layout drifts visibly in a long session: lower the 5% share or reset the rows after
  N refreshes.
