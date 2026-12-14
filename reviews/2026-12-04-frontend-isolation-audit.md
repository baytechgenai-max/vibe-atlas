# Frontend isolation audit — main.ts

Date 2026-12-04. Read in full: `frontend/src/main.ts` (767 lines), `index.html`, `source.ts`, `treemap.ts`,
`style.css`, `backend/src/types.ts`, `infra/scripts/ui-check.mjs`, `infra/host-check/src/main.ts`. Nothing modified or built.

## 1. Inventory of main.ts by concern

| Concern | Lines | Symbols |
|---|---|---|
| Imports / constants | 1–28 | `ColorBy` 6, `KIND_COLOR` 9, `KIND_LABEL` 16, `CHURN_RAMP` 23, `AGE_RAMP` 24, `NEUTRAL` 25, `DIRTY_COLOR` 26, `HEADER` 27, `PAD` 28 |
| DOM acquisition | 30–55 | `el()` 30–32; 19 element handles 34–54; `colorButtons` 55 |
| Import bootstrap | 57–59 | `createSource()` 57, `dataset.mode` 58, `reducedMotion` 59 |
| Module state | 61–84 | see §2 |
| Formatting + colour math | 86–145 | `num` 88, `bytes` 90, `ago` 96, `div` 105, `ramp` 114, `hexCache` 123, `hex` 125, `css` 135, `tileColor` 137 |
| Drawing | 147–286 | `fit` 150, `sizeCanvas` 162, `render` 169–239, `outline` 242, `drawOverlay` 254–275, `tick` 277, `kick` 284 |
| Chrome | 288–402 | `legendItem` 290, `legendRamp` 306, `updateChrome` 316–402 (breadcrumbs, stats, legend, chips) |
| Navigation | 404–460 | `zoom` 406, `focusPath` 414, `hitTest` 426, `showTooltip` 438 |
| Detail panel | 462–545 | `fact` 464, `select` 472–545 (facts, note, ask 504–523, preview ticket 526–540) |
| Data lifecycle | 547–620 | `showMessage` 549, `setColor` 555, `setHighlights` 560, `setSnapshot` 565–591, `reload` 593, `applyHighlights` 609–620 |
| Events | 622–767 | `pointer` 624; mouse 629–660; `keydown` 662–679; search 681; colour 686; rescan/save/close/fullscreen 693–725; observers 727–734; poll 736–758; `source.start` 760–767 |

`render` is a 70-line composite (measure → size canvases → layout → rebuild files/dirs/index → read theme colours →
paint tiles/labels → overlay → chrome); it is the reason nothing is swappable yet.

## 2. Module-level mutable state and writers

| Variables | Writers | Class |
|---|---|---|
| `snapshot` 61, `tree` 62, `maxChurn` 76 | `setSnapshot` 565–591 | shared model |
| `highlights` 71, `highlightSignature` 72 | `setHighlights` 560–563 | shared model |
| `current` 63 | `zoom` 406, `focusPath` 418, `setSnapshot` 585 | per-view nav |
| `selected` 70 | `select` 472/477, `setSnapshot` 586 | per-view nav |
| `hovered` 69 | mouse 629–645, `zoom` 408, legend 364 | per-view transient |
| `colorBy` 64 · `filter` 65 · `languageFilter` 67 | `setColor` 555/573/687 · search 682/Escape 667 · legend 363/Escape 669 | per-view settings |
| `files` 73, `dirs` 74, `index` 75, `matches` 68, `width` 77, `height` 78, `textColor` 79 | `render` 171–201 | derived per render |
| `animating` 81, `frame` 80 | `drawOverlay` 274, `tick` 278 | overlay loop |
| `hexCache` 123 | `hex` 130 | pure cache |
| `previewTicket` 82 | `select` 477/526 | async guard |
| `reloading` 84, `lastReload` 83 | `reload` 593–596 | async guard |
| `polling` 738, `pollFailures` 739, `pollTimer` 740 | interval 740–756 | poller |

Only five entries are true shared model state; the rest is per-view, per-frame or async-guard — a store + controller split falls out directly.

## 3. Coupling hazards for a pluggable layer

- **DOM-by-id everywhere.** `el()` 30–32 runs at load for 19 ids, plus `panel-close` inline at 716 and `[data-color]` at 55.
  Ids (`stage map overlay message tooltip crumbs stats legend search rescan save fullscreen panel panel-close …`) live in
  `index.html`; a view rendering its own markup breaks all of it. `colorButtons` is captured once, so `setColor` 557 iterates a stale list.
- **CSS keys off ids and root datasets.** `#search` 107, `#map`/`#overlay` 122–125, `.app` height 52–60 driven by `data-mode` (58)
  and `data-display` (`source.ts` 99, 156); theme via `data-theme`.
- **ui-check keys off ids too** (`infra/scripts/ui-check.mjs` 96–184: `#message #stats #crumbs #legend .item/.chip/.is-action #save
  #tooltip #panel #panel-preview #panel-name #panel-facts dd [data-color=churn] #search #crumbs button`). It is the de facto integration test.
- **Canvas sizing and pointer mapping.** `render` 171–175 measures `stage.clientWidth/Height`; CSS 122–125 pins canvases to `inset:0`;
  any padding/wrapper on the stage shifts painting vs hits with no type error. `pointer` 624 uses `map.getBoundingClientRect()` while
  layout uses the stage box — identical only while map and stage match. Overlay is `pointer-events:none` (124).
- **Overlay depends on render order.** `index` rebuilt 180–182; `drawOverlay` 258 skips unknown paths and 272 outlines by node identity;
  overlay-only repaints silently drop rings.
- **Observers at module scope.** 727–734: any stage resize and any `documentElement` attr change (`data-theme|style|class`) runs full
  `render`. `applyHostStyleVariables` (`source.ts` 95) mutates `style` — that is how host themes repaint, and how a view writing root attrs could loop.
- **Polling in the entry.** 736–758 closes over `source`, `snapshot`, `applyHighlights`; interval by `source.kind` (4 s MCP / 2 s HTTP),
  3-strike stop, hidden pause; not restartable.
- **Source chosen at import.** `createSource()` 57 precedes any UI; `HttpSource` reads URL params and writes `data-theme` (`source.ts`
  172–180). A view cannot pick or fake the source.
- **Capabilities leak into markup.** `saveButton.hidden` 582, fullscreen 718–722, ask 504–523 all probe `source`; views need capability flags passed in.
- **`render()` rebuilds chrome every time** (238 → `updateChrome`, `replaceChildren` 351). Pluggable views need explicit state events.

## 4. Proposed module boundaries (no file over ~250 lines)

```
frontend/src/main.ts            (~70)  entry: css, bootstrap(), view-registry lookup
frontend/src/dom.ts, format.ts  (~60)  el() + root-scoped q(); num, bytes, ago, div — kills the id globals
frontend/src/app/store.ts       (~150) AtlasStore: snapshot, tree, maxChurn, highlights+signature, current,
                                       selected, hovered, colorBy, filter, languageFilter; getState()/set()/subscribe()
frontend/src/app/controller.ts  (~190) applySnapshot, applyViewHint, zoom, focusPath, select, setColor/setFilter/
                                       setLanguageFilter, rescan, saveImage, ask, applyHighlights (10 s rescan
                                       throttle 614), previewTicket
frontend/src/app/poller.ts      (~55)  startPolling() — verbatim move of 736–758
frontend/src/render/model.ts    (~90)  buildModel(state,w,h): {files, dirs, index, chain, stats, byLanguage};
                                       only place layoutTree/leaves/directories run
frontend/src/render/palette.ts  (~90)  KIND_COLOR/LABEL, ramps, ramp/hex/css, tileColor
frontend/src/render/paint.ts    (~150) paintMap(ctx,model,state), fit(), sizeCanvas (both canvases)
frontend/src/render/overlay.ts  (~90)  outline, drawOverlay, tick/kick pulse loop
frontend/src/render/hit.ts      (~40)  hitTest(model,x,y), pointer mapping
frontend/src/render/surface.ts  (~90)  stage + canvases, dpr sizing, ResizeObserver, theme observer
frontend/src/ui/contracts.ts    (~80)  AtlasView, ViewContext, Surface, Capabilities, Destroy
frontend/src/ui/hud/hud.ts      (~200) today's HUD markup + wiring, subscribes to store
frontend/src/ui/hud/{legend,panel,tooltip}.ts (~270)  legend/panel/tooltip builders over elements + data
frontend/src/ui/hud/hud.css     (~140) chrome styles split out of style.css
frontend/src/style.css          (~64)  tokens, theme blocks, .app/.stage base only
frontend/src/source.ts, treemap.ts     unchanged
```

Contract — the pluggability point, and why the single-file bundle (`vite-plugin-singlefile`, one `ui://` resource) needs a static view registry
instead of dynamic `import()`:

```ts
export interface AtlasView { id: string; mount(root: HTMLElement, ctx: ViewContext): () => void }
export interface ViewContext {
  store: AtlasStore;     // read + subscribe, never writes
  actions: AtlasActions; // zoom, focusPath, select, setColor, setFilter, rescan, …
  surface: Surface;      // stage element, size(), onResize()
  caps: { ask: boolean; saveImage: boolean; fullscreen: boolean; sourceKind: "mcp" | "http" };
}
```

The renderer is itself swappable: a view may take the default canvas renderer or mount another (e.g. SVG) behind the same `RenderModel`.

## 5. What must stay in the entry

`import "./style.css"`; one `createSource()` before first DOM; `dataset.mode = source.kind` (no first-paint flash); construct store → controller
→ surface; the view registry with default and URL/host override; `source.start` wired to `controller.applySnapshot` / `showMessage` with the
same error split (761–766: warn once loaded, message before); initial mount + destroy hook.

## 6. Top 5 refactor risks and mitigations

1. **Hover/hit-test drift** — `hitTest` 426 leaving `render` can diverge from painted rects. Mitigate: one `RenderModel` consumed by paint,
   overlay and hit; tests comparing `hitTest` against a point-in-rect sweep of `files`; keep ui-check's hover step.
2. **Highlight polling drift** — interval by kind, 3-strike stop, hidden pause, 10 s rescan throttle (614). Mitigate: move 736–758 verbatim
   first; fake-timer tests for `applyHighlights` and the failure budget.
3. **Theme loop / lost repaint** — `render` reads computed colours (184–188); observer 728–731 retriggers it. Mitigate: surface owns the
   observer, coalesces via rAF; views may not write `documentElement`; one place reads `--tile-gap`/`--text`.
4. **Import-time source side effects** — `createSource()` also sets `data-theme` from URL; moving it into `bootstrap()` reorders against
   first paint. Mitigate: keep the call at the very top; assert `data-mode` in ui-check.
5. **DOM-id contract leaks into CSS and ui-check** — renaming breaks styles (107, 124) and the smoke test (96–184) with no type error.
   Mitigate: freeze ids as documented contract (or add `data-testid` first); run ui-check + host-check (`strip_meta=1`) each step; record it in `reviews/key_decisions/`.

## 7. Mechanical migration order (green at each step)

`bun test` only imports `treemap.ts` (`backend/tests/treemap.test.ts:4`, `perf.test.ts:9`), so unit tests cannot catch main.ts regressions —
each step is gated by typecheck plus `node infra/scripts/ui-check.mjs` against a live companion.

1. Extract `dom.ts`, `format.ts`, `palette.ts` (pure moves, delete duplicates).
2. Extract `render/{paint,overlay,hit}.ts` with explicit params; `render()` becomes a thin wrapper building the model and calling them.
3. Extract `render/model.ts`; `surface.ts` owns sizing + observers; `render()` becomes `surface.onRender(buildModel)`.
4. Extract `ui/hud/{legend,panel,tooltip}.ts` over elements + data; main.ts still owns handles.
5. Introduce `app/{store,controller}.ts`; move state and actions in; main.ts becomes wiring.
6. Move polling to `app/poller.ts` (verbatim); move `source.start` into `bootstrap()`.
7. Move markup out of `index.html` into `hud.ts`, add `ui/contracts.ts`, prove pluggability with a second minimal view behind `?ui=` — only then design the improved UI on top.

Rollback is safe at each step: DOM contract, CSS hooks and behaviour stay untouched until step 7.
