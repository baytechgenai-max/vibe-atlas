# Vibe Atlas: accessibility and performance review

**Date** 2026-12-04 · **Scope:** frontend/index.html, frontend/src/{main.ts, source.ts, treemap.ts, style.css}, backend/src/languages.ts, infra/scripts/ui-check.mjs, infra/host-check/src/main.ts. Read-only: no code changed, no builds run.

## 1. Accessibility of the canvas UI

Already right: `aria-pressed` on color and legend toggles, decorative logo `aria-hidden`, overlay canvas `aria-hidden`, `#message` is `role="status"`, reduced-motion honored at load.

**Keyboard**
- Only three key bindings exist (main.ts:662-679): Escape (clear filter / close panel / zoom out), Alt+Left (zoom out), "/" (focus search). The canvas is not focusable (index.html:31); there is no tile traversal, no Enter-to-open, no focus ring on the map.
- Tab order reaches chrome only. Directory headers, tiles, and tooltips have no keyboard equivalent, so the product is mouse-only in practice.
- The language legend is sliced to the top 7 languages by lines (main.ts:353); every other language is unfilterable by mouse and keyboard.

**Pointer and touch**
- Interaction is mousemove/click/dblclick (main.ts:629-660): no `pointermove`, no touch path, no `touch-action`, no long-press. Tooltip is hover-only; a tap still opens the panel.
- There is no DOM node per tile, so assistive tech sees a single image and nothing else.

**Semantics and announcements**
- `canvas#map` is `role="img" aria-label="Codebase map"` while it is the primary interactive surface (index.html:31). `role="img"` makes descendants presentational and promises a static picture.
- `#stats`, filter match counts, highlight arrivals, rescan progress, and save success all change silently. A rescan failure with a snapshot loaded only reaches `console.warn` (main.ts:762-764); polling death is fully silent (main.ts:750-752).
- The tooltip has no `aria-hidden` and no relationship to the map (index.html:34); it can appear in virtual order with no context.
- The panel opens by toggling `hidden` (main.ts:543) as an unlabeled `<aside>`: focus does not move, arrival is not announced, and Escape leaves focus nowhere because `replaceChildren` removed the previously focused action button (main.ts:504). Facts and actions are rebuilt on every selection.
- Language, churn, age, and highlight kind are hue-only. Uncommitted files correctly also get a corner shape (main.ts:208-216), but the five highlight kinds differ only in color; the reading/editing pulse is the only motion channel.
- At ≤520px the stats line is `display: none` (style.css:199-202), hiding branch, uncommitted, and match counts on phones.

**Contrast and target sizes**
- Tile labels are 11px, with black/white chosen by perceived luma > 150 (main.ts:217-222), not WCAG. Dark-theme failures: Vue #41b883 ≈ 2.3:1, Dart #00b4ab ≈ 2.4:1, C #8a8a8a ≈ 3.2:1, C++ #f34b7d ≈ 3.1:1, CSS #8e5cd9 ≈ 4.0:1. All are below 4.5:1 for small text, and the same numbers apply in light theme because tile fills are theme-independent (only the gutter changes). Directory labels pass (~9:1 dark, ~7.7:1 light).
- Tiles have no border: Docker #384d54 and Lua #5050c8 nearly vanish into #0e1116, and pale tiles merge with the white light-theme gutter.
- Icon buttons are 28×28 (style.css:112); legend chips ≈ 19-21px tall and segmented buttons ≈ 26px — chips fall under WCAG 2.2's 24px minimum and all are under the 44px comfort target. `.legend { max-height: 52px; overflow: hidden }` clips wrapped chips, including highlight chips, at narrow widths.
- Reduced motion is read once at module load (main.ts:59); the pulse stops, but a preference change mid-session is ignored. CSS only disables the rescan spinner (style.css:204-206).

**Target screen-reader model**
- Map region: "Codebase map, treemap, 1,204 files, 84,321 lines. Largest directory src, 62%. 6 uncommitted. Agent is editing 1 file."
- Focused tile: "src/server.ts. TypeScript. 224 lines, 0.9% of map. 6 commits in 90 days, last 3 days ago. Uncommitted. Agent editing: adding retry. Arrow keys move, Enter opens details, Escape goes up."
- Zoom and movement announce deltas politely ("Opened src, 214 files, 62% of lines"); new highlights announce "Agent started reading src/treemap.ts"; filtering announces "12 files match 'server'" once, debounced.
- Reach this with a visually hidden DOM tree (`role="tree"`, roving tabindex) as the accessible peer, or a focusable map with spatial arrow navigation plus a polite live region. The DOM tree is sturdier and doubles as a "List" view for sighted keyboard users; either way the DOM is the source of announcements, not the canvas.

## 2. Color-vision safety

- Categorical language colors collide under deuteranopia/protanopia: red/orange (Swift #f05138, Ruby #cc342d, C++ #f34b7d, Svelte #ff3e00, HTML #e34c26, SQL #e38c00, Notebook #da5b0b), green (Shell #89e051, Vue #41b883, C# #2f9e44), cyan (Go #00add8, Dart #00b4ab), blue (TypeScript #3178c6, Python #4b8bbe, Markdown #6c8ebf). Hue alone cannot carry language.
- Churn and age ramps are already lightness-monotonic (CHURN perceived ~60→200, AGE reversed), so they survive CVD; language mode is the offender.
- Proposal: a theme-aware OKLCH pass over `languages.ts`: clamp L to a band (dark ≈ 0.62-0.80, light ≈ 0.45-0.62), enforce a minimum chroma against the gap color, then greedily repel hues among the top-N languages present in the repo (ΔE_OK ≥ 0.08), preserving brand hue where there is no conflict. Emit the resolved palette inside the snapshot so legend, tiles, and tests share one source of truth.
- Optional `patterns` mode: per-language-family hatch (angle/spacing) drawn as a cached `CanvasPattern` on tiles ≥ 24×24; optional 2-3 letter extension badge on tiles ≥ 34×16. Off by default and configurable through the new UI layer.
- Give highlight kinds overlay glyphs (dot, triangle, square, check, warning) so five hues become five shapes without changing the brand palette.
- Replace the top-7 slice with an "All languages" popover listing name, swatch, file count, and line share; it is the shared mouse and screen-reader path.

## 3. Performance at 4,000 tiles

- `render()` (main.ts:169-239) always re-runs layout (sort + squarify), repaints both canvases, rebuilds breadcrumb and legend DOM, and re-aggregates language totals (main.ts:316-402). It runs on every ResizeObserver tick, every filter keystroke, every color change, and every `documentElement` style/class mutation (main.ts:727-731). Per resize tick that is a full 4,000-file pass plus DOM reconstruction.
- `sizeCanvas` assigns `canvas.width/height` on every render (main.ts:162-167), reallocating and clearing two backing stores even when the size did not change. Device pixel ratio is uncapped, so a 3× phone allocates 9× the pixels.
- `fit()` binary-searches `measureText` for every eligible label (main.ts:150-160, threshold 52×15): hundreds of text measurements per paint, never cached.
- Hover is O(tiles): `hitTest` linearly scans directories then every file on every mousemove (main.ts:426-436), and `showTooltip` rebuilds its DOM and reads `offsetWidth/offsetHeight` after writing — a forced synchronous layout on every pointer move, even over an unchanged tile (main.ts:438-460).
- The overlay animation correctly owns a second canvas, but each frame clears the full DPR-scaled surface; there is no frame-rate throttle and no stop condition beyond "no active highlight".
- The two `getComputedStyle` reads per render (main.ts:184-188) are cheap once, expensive inside a resize storm.
- At 1280×560 with 4,000 tiles the average tile is ~168px² (~13×13), so only ~100-200 tiles can carry labels; color and hover become the only identity channels. That is an information-design problem as much as a paint cost.
- Recommendations in order: (a) dirty flags plus one rAF-coalesced paint; split `layout() / paintBase() / paintOverlay() / paintChrome()`, calling chrome only on state change; (b) cache fitted labels on nodes keyed by width + font; (c) bucket tiles by resolved color and fill per bucket (≤33 `fillStyle` switches instead of 4,000); (d) hit-test by descending from the current node's rect (depth ~8) or a 32px grid; (e) update the tooltip only when the hit node changes, position with `transform` in rAF using cached size; (f) cap DPR at 2 and assign backing-store size only on change; (g) coalesce ResizeObserver in rAF and ignore sub-pixel changes; (h) paint the filter scrim on the overlay instead of repainting the base; (i) throttle the pulse to 30fps and go static after ~10s idle.
- Degradation ladder: above 2,500 tiles drop per-tile insets, dirty flags under 12px, and labels under 90×18; below 480×320 aggregate directories smaller than 40px into a "+N files" tile. Budget: base paint ≤ 8ms, overlay ≤ 3ms, no long task > 50ms.

## 4. Polling design

- Current: `setInterval` at 2s (browser) / 4s (host), skips hidden tabs, guards overlap, and stops forever after 3 consecutive failures (main.ts:738-758). No jitter, no backoff, no indicator, no restart path, no immediate poll after load or rescan.
- Failure is invisible: the map keeps stale highlight chips that look live, and the rescan button does not restart polling. One host rate-limit or server restart kills updates for the session.
- Payload: every poll returns the full list. Worst case 200 highlights × up to 280-character notes (store.ts:29,120) is 50-60KB every 2s — roughly 100MB/hour in the browser view; inside a host each poll is a server tool call with host overhead and telemetry.
- Rescan coupling: an unknown highlight path triggers `reload()` at most once per 10s (main.ts:609-620). A highlight on an ignored or out-of-root path still costs one full scan per highlight-set change, and the reload rebuilds the panel, re-fetches the preview, and can drop focus.
- Improvements: server-side revision + `since` (or ETag/304 on `/api/highlights`); adaptive cadence (2s for 60s after a change, 10-15s when idle); exponential backoff 2→4→8→15→30→60s with ±20% jitter; never permanent — show a "Live updates paused — Retry" control (`role="button"`) in the status line and resume on visibilitychange/focus/online; clear the timer while hidden instead of merely skipping; poll immediately after load, rescan, and new tool results; skip rescans for paths outside the root or scanner-ignored.

## 5. Automated checks to add

- **axe-core in ui-check**: vendor `axe-core`, inject via `Runtime.evaluate`, run `axe.run()` on the companion page, fail on serious/critical. Canvas is excluded, so keep the custom checks below.
- **Keyboard**: assert Tab reaches every control with a visible `:focus-visible` outline ≥ 2px; arrows move a focused tile and the live region emits the target model's sentence; Enter opens the panel; assert `role="dialog"`, `aria-labelledby`, focus inside on open; Escape restores focus to the same tile.
- **Contrast unit tests** (`bun test`, pure modules): move color picking into `tileLabelColor()`; assert ≥ 4.5:1 for every language in both themes; assert tile vs gap ≥ 1.2 luminance ratio; assert the chosen black/white is always the better of the two.
- **CVD test**: simulate deuteranopia/protanopia (Machado matrices), convert to OKLab, assert pairwise ΔE ≥ 0.08 across the top 8 languages in the mini-repo, with documented allowlisted collisions.
- **Reduced motion**: `Emulation.setEmulatedMedia({prefers-reduced-motion: reduce})`, instrument an rAF counter, assert ≤ 2 overlay frames in 600ms with an active highlight.
- **Touch**: `Input.dispatchTouchEvent` tap on a tile opens the panel; no tooltip dependency.
- **Frame budget**: add a test hook `window.__atlasTest.load(synthetic4000)`; assert `render()` p95 ≤ 16ms and max ≤ 50ms; use `Performance.getMetrics` to assert LayoutCount does not grow while moving within one tile (tooltip churn).
- **Polling**: fake three failures, assert the paused chip appears; Retry or visibilitychange resumes; a hidden tab clears the timer.
- Wire ui-check into CI against `data/fixtures/mini-repo`; keep the 4,000-tile perf run nightly (or behind `PERF=1`) so CI stays stable.

## Prioritized fixes

**P0**
1. Keyboard and screen-reader model for the map: DOM tree view (`role="tree"`, roving tabindex) as the accessible peer, or focusable map with spatial navigation; announce selection, zoom, and highlights.
2. Replace the luma-150 heuristic with WCAG-based label color selection and fix the failing palette entries; add tile borders or lightness floors for dark and light themes.
3. Panel semantics and focus: dialog role, labeled by path, focus in on open and back on close, live announcement, `aria-busy` while the preview loads.
4. Make polling failures visible and recoverable; remove the permanent silent stop.
5. Target sizes ≥ 24px (chips, segmented controls) and fix legend clipping.

**P1**
6. rAF-coalesced rendering; stop rebuilding chrome per frame; guard canvas reallocation; cap DPR.
7. Label cache, color-bucketed fills, tree-descend hit test, tooltip update-on-change.
8. CVD palette normalization, optional patterns/extension badges, "All languages" list, highlight shape glyphs.
9. Polling backoff and jitter, `since`/ETag, adaptive cadence, clear timers when hidden.
10. Reduced-motion live listener, pulse throttle, degradation ladder above 2,500 tiles.

**P2**
11. Forced-colors/high-contrast support, `prefers-contrast`, localized announcements (numbers are hardcoded `en-US`).
12. Define the pluggable view contract now — `MapRenderer { layout, paintBase, paintOverlay, hitTest, describe(node), viewport }` — so the accessible list, alternate layouts, and canvas share one data flow; this is the natural seam for the switchable UI layer.
13. Screenshot regression with sampled contrast on rendered tiles, plus long-task tracking in CI.
