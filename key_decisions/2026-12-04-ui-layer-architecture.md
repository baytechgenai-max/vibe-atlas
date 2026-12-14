# UI layer architecture: pluggable views over one store

Date: 2026-12-04 · Status: proposed · Scope: `frontend/src` only; no backend, protocol or build change.

**Recommendation.** Keep this a plain TypeScript + DOM/canvas app, but invert its spine: one small `Store<AppState>` owns all UI state, one `ViewRegistry` owns swappable map renderers, and `main.ts` shrinks to a bootstrap. Today `main.ts` (767 lines) *is* the app — ~30 module-level bindings mix data, DOM lookup, painting, events and polling. Split it into `core/` (store, pure reducer, selectors, view contract, theme, format, colors), `views/treemap/` (the existing canvas code behind a `View` interface), `components/` (toolbar, breadcrumb, stats, legend, detail panel, tooltip, message — each a factory owning its DOM root, props in, events out) and `app/` (controller wiring + polling). `source.ts` stays the only module that talks to MCP; views get a `ViewProps` value and emit `ViewEvent`s, never call tools. A `ListView` then costs one folder plus one `registry.register(...)` line, and iframe vs browser-tab parity is structural because both already share `createSource()`.

## 1. View contract and registry

`core/view.ts` (~70 lines):

```ts
export interface Hit { path: string; kind: "file" | "dir" | "dir-header" }
export type ViewEvent =
  | { type: "hover"; hit: Hit | null; x: number; y: number }
  | { type: "activate"; hit: Hit }   // click/Enter: open file or toggle selection
  | { type: "open"; hit: Hit }       // dblclick, dir header, ArrowRight: zoom into dir
  | { type: "blank" };               // click on empty stage
export interface ViewProps {          // all a view may draw; nothing else is reachable
  snapshot: AtlasSnapshot; tree: TreeNode; currentDir: string; colorBy: ColorBy; filter: FilterState;
  highlights: ReadonlyMap<string, Highlight>; selected: string | null; hovered: Hit | null;
  theme: ThemeTokens; reducedMotion: boolean;
}
export interface ViewContext { host: HTMLElement; emit(e: ViewEvent): void; requestFrame(): void }
export interface View {
  mount(ctx: ViewContext): void;               // creates canvases/DOM inside ctx.host
  render(props: ViewProps): void;              // full paint: snapshot, dir or view switch
  update(patch: Partial<ViewProps>): void;     // cheap repaint: hover, selection, highlights, theme
  resize(width: number, height: number): void; // relayout only, never re-enters render
  hitTest(x: number, y: number): Hit | null;
  reveal(path: string): void;                  // selection hook: zoom/scroll path into view
  exportImage(): { name: string; base64: string } | null;  // null = view cannot export a PNG
  dispose(): void;
}
export interface ViewDefinition { id: string; label: string; create(): View }
```

Theme changes arrive as `update({ theme })`, so one code path repaints everything. `requestFrame` is the animation clock: the treemap calls it while a pulse is live, replacing `kick()`/`tick()` (`main.ts:277-286`). `core/registry.ts` (~40) is `register(def)`, `get(id)`, `list()`, `create(id)`; `state.viewId` selects. Registration is static via `settings/views.ts`, not `import()`: `vite-plugin-singlefile` forbids code-split chunks.

## 2. State

`core/state.ts` (~70) defines the model; `core/store.ts` (~90) the mechanism:

```ts
export interface AppState {
  status: "loading" | "ready" | "error"; message: string | null;
  snapshot: AtlasSnapshot | null;       // raw payload; the tree is derived, never stored twice
  currentDir: string; selected: string | null; hovered: Hit | null;
  colorBy: ColorBy; filter: { text: string; language: number };
  viewId: string; highlights: ReadonlyMap<string, Highlight>;
  detail: DetailState;                  // idle | loading | { preview } | { error }
  settings: UISettings; capabilities: SourceCapabilities;
}
export function createStore(initial: AppState) {
  let state = initial; const subs = new Set<(n: AppState, p: AppState) => void>();
  return { get: () => state,
    dispatch(a: Action) { const prev = state; state = reduce(prev, a); for (const fn of subs) fn(state, prev); },
    subscribe(fn: (n: AppState, p: AppState) => void) { subs.add(fn); return () => subs.delete(fn); } };
}
```

Actions are a closed union in `core/actions.ts` (~40): `snapshot/loaded|failed`, `zoom`, `select`, `hover`, `colorBy/set`, `filter/text`, `filter/language`, `view/set`, `highlights/set`, `detail/pending|loaded|failed`, `message/set`, `settings/patch`. The reducer is pure — no DOM, no source. `core/selectors.ts` (~80) memoizes `buildTree(snapshot)` and the path index by snapshot reference, plus `maxChurn`, language totals and the stats string, replacing the per-hover recomputation in `updateChrome()`. Notification is synchronous: one canvas plus a few text nodes repaint per change, so no scheduler is needed. Switching `viewId` disposes the old view and mounts the new one with current props — runtime swaps lose no state.

## 3. Component boundaries

Each component is a factory returning `{ mount(host), render(props), dispose() }`, events as a callback argument — no classes, no globals, no store access:

```ts
// components/legend.ts, ~110 lines
export type LegendEvent = { type: "language"; index: number } | { type: "focus"; path: string };
export function createLegend(host: HTMLElement, emit: (e: LegendEvent) => void) {
  const root = document.createElement("footer"); root.className = "legend"; host.append(root);
  return { render(p: LegendProps) { /* replaceChildren; same markup as today */ },
           dispose() { root.remove(); } };
}
```

| Component | File | Props in | Events out |
|---|---|---|---|
| Toolbar | `components/toolbar.ts` ~110 | colorBy, filterText, views, capabilities, busy | color, filter, rescan, save, fullscreen, view |
| Breadcrumb | `components/breadcrumb.ts` ~40 | chain of `{name, path}`, currentDir | navigate(path) |
| Stats | `components/stats.ts` ~35 | matches, file/line counts, git info | — |
| Legend | `components/legend.ts` ~110 | colorBy, languages+totals, highlights, dirty | language(index), focus(path) |
| Detail panel | `components/detail-panel.ts` ~150 | file, snapshot, highlight, detail, canAsk | close, ask(prompt) |
| Tooltip | `components/tooltip.ts` ~50 | hit, anchor x/y, stage bounds | — |
| Message | `components/message.ts` ~30 | text, isError, visible | — |

The detail panel caches nothing and calls no source; `app/controller.ts` reacts to `select`, bumps a preview ticket, calls `source.preview()` and dispatches `detail/loaded`. That is the one behavior that must stay out of components.

## 4. Data flow

```
Source (McpSource | HttpSource)      ← only module importing @modelcontextprotocol/ext-apps
  │ start / reload / highlights / preview / ask / saveImage / noteSelection
  ▼
app/controller.ts                    ← dispatches actions, translates ViewEvents, owns ticket
  ▼
core/store.ts (AppState, pure reduce) ← core/selectors.ts derives tree, index, stats
  │ subscribe (sync)
  ├─► components/*  render(props)     (DOM chrome around the stage)
  └─► View          render/update     (canvas or DOM inside the stage)
```

Enforced by one import-check test: nothing under `views/` or `components/` may import `source.ts`; `source.ts` imports nothing from them; app-only tools (`atlas_data`, `file_preview`) stay below `Source`. Save joins the flow as `view.exportImage()` + `capabilities.canSave` — the controller composites what the view returns and hands it to `source.saveImage()`.

## 5. Layout and what leaves `main.ts`

```
frontend/src/
  main.ts                 ~40   createSource → createApp({source, registry, settings}) → start
  app/app.ts              ~90   shell DOM, mounts chrome + stage, sets data-mode
  app/controller.ts       ~180  store ↔ components ↔ view; keyboard map; save; selection flow
  app/poll.ts             ~60   interval, visibility pause, 3-failure stop
  core/store.ts ~90 · actions.ts ~40 · state.ts ~70 · selectors.ts ~80 · view.ts ~70
  core/registry.ts ~40 · theme.ts ~60 · format.ts ~40 · colors.ts ~70
  views/treemap/view.ts   ~260  paint, overlay, pulse, hit-test, export (main.ts 169-286,
                                406-436, 696-713)
  views/treemap/index.ts  ~10   ViewDefinition
  views/list/view.ts      ~180  directory-grouped rows, keyboard nav, reveal
  components/*            ~520  as §3
  settings/defaults.ts    ~40   UISettings defaults + URL params (&view, &panel, &animate)
  settings/views.ts       ~30   register(treemap), register(list) — the per-view edit point
  treemap.ts              212   unchanged geometry
  source.ts               237   +~15 for SourceCapabilities { pollMs, canAsk, canSave, canFullscreen }
```

Remaining `main.ts` ranges map cleanly: formatting (88-110) → `core/format.ts`; ramps/hex/`tileColor` (114-145) → `core/colors.ts`; state bindings (61-84) → `AppState`; legend and `updateChrome` (290-402) → components + selectors; panel (464-545) → `detail-panel.ts` + controller; listeners (624-734) → controller or the view's canvas handlers; polling (738-758) → `poll.ts`.

## 6. Adding views

**ListView (next).** New folder `views/list/`: `render` builds `<ul role="tree">` rows from `tree` filtered by `filter`, grouped by directory; rows emit `hover`/`activate` directly, `hitTest` returns `null`; `reveal(path)` scrolls the row into view; `exportImage` returns `null`. Wiring is two lines — `registry.register(listView)`, and the toolbar already gets `views: registry.list()`. Zero files in `core/` or `app/` change. One contract test runs every registered view against a shared `ViewProps` fixture (tree from `data/`), so a view that ignores props fails before ui-check.

**Sunburst/Graph (later).** Same recipe. If a view needs multi-select or its own zoom model, add a single optional `viewPayload` field to `AppState` — not a second store.

## 7. Inline host vs browser tab

Modes already differ only in transport (`createSource()` checks `window.parent`) and CSS (`:root[data-mode]`). Keep it: `createApp` never branches on `source.kind`; it reads `capabilities` (`pollMs` 4000/2000, canAsk, canSave, canFullscreen), so the `hidden` attributes in `index.html` become props. Parity is structural: `infra/host-check` (iframe + AppBridge) and `infra/scripts/ui-check.mjs` (companion) drive the same controller. Keep the ids ui-check asserts (`#stats #legend #panel #panel-preview #panel-name #panel-facts #search #crumbs #tooltip #message #save [data-color]`) and add `data-testid` only for new controls.

## 8. Migration order (each step ships green)

1. Pure moves, no behavior change: `core/format.ts`, `core/colors.ts`; `main.ts` imports them.
2. Store + reducer + selectors; replace the `let`s with `get()/dispatch`. Painting stays inline — biggest mechanical step, do it alone.
3. Extract components bottom-up: message, stats, breadcrumb, tooltip, legend, toolbar, panel.
4. Wrap painting and input in `views/treemap/` behind `View`; controller owns events and previews.
5. Registry + `settings/views.ts` + toolbar view switch; re-run ui-check per view.
6. Add `views/list/`; add the import-boundary and view-contract tests; delete dead code.

## 9. Tradeoffs and what not to abstract yet

- **No framework.** Three text regions and a chord of buttons need no diffing; Preact/React would grow the single-file bundle for nothing.
- **No view-side fetching, ever.** Previews, rescan and `ask` are the temptations; all go through the controller. A view importing `source.ts` is exactly the bug the contract removes.
- **Don't generalize the canvas.** Overlay, pulse, label fitting and the dirty-flag triangle are treemap specifics; a shared renderer would abstract one implementation.
- **Views talk in path strings**, never stored `TreeNode` objects, so a snapshot rebuild cannot leave dangling references inside a view.
- **No dynamic view loading, no third-party plugin API.** Static registry until a view ships outside this repo.
- **No per-component CSS split yet.** One `style.css` with section banners; inlining makes splitting cosmetic. Revisit with a second theme.
- **No worker, no incremental layout** until a 4k-file repo profiles badly; layout is milliseconds today.
- **Settings persistence is URL params only in v1**; add guarded `localStorage` only when a real preference needs it.
