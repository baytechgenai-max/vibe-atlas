# 2026-12-15: a live pulse you cannot miss, and a map that does not jump

Branch `ui/visible-pulse`, draft PR #6. Agent: `atlas-pulse` (Claude, a Claude Code subagent).
Decision record: `key_decisions/2026-12-15-visible-pulse.md`.

## Problem

Recording the first real-session clip showed that a live pulse was hard to see. It was a cyan
fill at 32% with a 2.5 px cyan outline, or a 5 px ring on tiny tiles. It was hard to see on the
full map at 960 px and on blue TypeScript tiles (cyan on that blue is 2.5:1). The clip had to zoom
and use churn colors.

Before frames on a fresh `sst/opencode` clone (17,407 files, 4,000 drawn), dark, language colors,
900 ms after five writes: four of the five tiles show only a faint ring; you have to know where
to look.

## What changed

**The mark** (`frontend/src/core/pulse.ts`, `frontend/src/views/treemap/pulse.ts`):
- Big tiles get a 40% kind fill, a 4 px kind ring over a dark halo, and a faint glow.
- Tiles under 14 px get a beacon: a radius-6 dot with a white core, a dark halo and an outer ring.
  At the map's edge it moves inwards.
- The nearest folder at least 40 px on its short side is outlined around a small tile.
- A file the map does not draw (the `--max-files` cap) lights its nearest drawn folder. Before,
  it showed nothing at all. Found here: the first opencode frames showed no marks, because the
  touched files were among the 13,391 the map leaves out.
- On arrival: a white flash that cools to the kind color, and two ripples that spread 54 px past
  the tile.
- Live pulses add two softer echoes at 2.2 s and 4.2 s. Agent highlights ripple on arrival only;
  the web demo looked busy with echoes on every "done".
- Reduced motion keeps the strong static mark and drops all movement.

**Theme inks:** `--pulse-halo` (black in dark, `#0b1220` in light) and `--pulse-flash` (white), next
to the other theme tokens in `style.css`. Hues stay in `KIND_COLOR`.

**Legend chips:**
- The border carries the kind color.
- A new chip rings once (CSS `chip-arrive`, 1.6 s; rebuilds resume it with a negative delay;
  off under reduced motion).
- Chips no longer wrap to two lines.
- The text color and background are unchanged, so contrast is unchanged. Axe still finds 0
  serious or critical issues, light and dark.

**Layout stays put** (`frontend/src/treemap.ts`, `app/controller.ts`). It took five takes to see:
1. On `facebook/react`, a one-line comment swapped two near-equal folders.
2. Then it flipped the squarified rows of the nearly square `packages/` box.
3. Then the legend gaining a row of chips (a few px less map) flipped them again.

Each time the whole map jumped under the pulses. Now:
- `buildTree(files, previous)` keeps near-tied siblings (within 5%) in their old order.
- It carries a folder's rows (ends and direction) when the children are the same.
- `layoutTree` reuses them while the box aspect stays within 8% of the one they were made for.
- A real resize or a zoom lays out afresh.
- Verified on the fifth take: no jump across six edits and three map refreshes.

## Tests

- `backend/tests/pulse.test.ts` (new): flash and ripple timing, echoes only for live pulses,
  beacon and folder rules.
- `backend/tests/live-view.test.ts`, updated for the new look:
  - a fresh pulse flashes white and ripples outside its tile;
  - reduced motion never flashes;
  - an agent arrival keeps frames, then stops;
  - a 2 px tile gets a beacon and its folder an outline;
  - an undrawn file lights its folder.
- `backend/tests/treemap.test.ts`:
  - the near-tie order;
  - the rows carried across a refresh, including a weight change that flips the greedy rows on its
    own;
  - rows kept when the box is 20 px shorter, recomputed on a real resize, no drift over many small
    resizes;
  - `squarify` keeps a row's direction in a box that tips from wide to tall.
- `infra/scripts/ui-check-live.mjs`: a scratch repo where one file is about 3.5 px² next to 240k
  lines. For each color mode (language, churn, age) × theme (dark, light), under reduced motion,
  it samples the canvas around the beacon's white core:
  - white core ≥ 4 px;
  - dark halo ≥ 30 px;
  - ≥ 250 px within 16 px that differ from the map by RGB distance > 90;
  - overlay ink far from the beacon (the folder outline).

  Results:
  - Dark: halo 197 px; changed 424 / 737 / 385 px (language / churn / age).
  - Light: halo 135 px; changed 450 / 793 / 416 px.
  - On the old build the same script fails: no beacon is ever found.
- `infra/scripts/ui-check-perf.mjs`: optional fifth argument, a git fixture. It writes 24 files at
  once and records every animation frame's callback time for 2 s, at CPU 1× and 4×.

## Results (local, macOS, load average 22–42)

- Typecheck clean. Unit tests **558 pass, 1 skip, 0 fail** (39 files; was 542).
- Browser:
  - map 15/15;
  - views 45/45;
  - interaction + phone 34/34;
  - states 30/30;
  - **live 32/32** (was 20/20; write → pulse median 189 ms).
- Web demo rebuilt with `node infra/scripts/build-web-demo.mjs` (no `--npm-published`):
  `infra/web-demo/dist/index.html`, 811.6 KB, sha256 `01bdba56…617f`, 0 `/Users/` hits.
  `web-demo-check.mjs --serve` 14/14. Not deployed (the lead deploys).
- Perf on a 4,000-file git fixture, 24 pulses at once (old → new):

  | Measure | 1× CPU | 4× CPU |
  |---|---|---|
  | Per-frame median | 0.0 → 0.1 ms | 0.0 → 0.1 ms |
  | Per-frame p95 | 0.1 → 0.1 ms | 0.2 → 0.6 ms |
  | Per-frame max | 0.1 → 0.2 ms | 0.8 → 1.0 ms |

  First map, hover, filter, color switch and zoom are unchanged within noise (first map 29.3 vs
  30.9 ms, hover median 0.2 ms both).
- UI bundle `atlas.html`: 311,021 → 315,799 bytes (+4.7 KB raw, +1.7 KB gzip).

## The clip

Fifth take, kept:
- A fresh `facebook/react` clone (`7e9ed6e`, 7,324 files), `--max-files 8000`, dark, language
  colors.
- Claude added `packages/shared/__tests__/shallowEqual-test.js` and documented `Object.is`
  semantics in five files (`shallowEqual.js`, `objectIs.js`, two reconciler call sites,
  `SelectEventPlugin.js`) with its own Write and Edit tools. The writes landed 10.1–25.8 s into
  the recording.
- The React test was not run (it needs React's Jest setup).
- Cut: `SPEED=2 CROP=none sh infra/scripts/cut-clip.sh … 7.5 9.6 27.2 "real agent session on
  facebook/react"`, giving 14.2 s, MP4 668 KB, GIF 1.96 MB. The whole map is shown, never zoomed.
- The end card reads `github.com/…/vibe-atlas` (`PUBLISHED=1` restores the npx line).
- Checked by eye at 960 px: each write reads at a glance (flash, ripple, ring or beacon, folder
  outline, chip). There is no local path or user name on screen and none in the MP4 or GIF
  metadata.

Before and after frames (same five writes, same delays, 960 px), kept outside the repo:
- `/tmp/apulse/frames2/s/` (`before-*` and `after-*`, all six mode × theme pairs);
- the side-by-side sheets `/tmp/apulse/compare-*.png`;
- clip frames in `/tmp/apulse/clip5/fr/` and `/tmp/apulse/cut/g/`.

## Notes

- One `open` companion, restarted on the opencode clone during this run, never delivered a
  pulse: `/api/highlights` stayed empty after writes. Its restart, two minutes later on the same
  clone, worked at once. Not reproduced, and the log was overwritten. Worth a look if it recurs:
  a watcher that starts but hears nothing.
- The machine's load average was 22–42 throughout; timings above are under that load.
