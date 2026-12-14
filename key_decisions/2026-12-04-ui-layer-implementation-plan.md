# UI layer implementation plan

Date: 2026-12-04 · Status: accepted · Scope: `frontend/src` only. Inputs: the three `key_decisions/` docs and three `reviews/` docs, reconciled against the code as it exists now.

## 0. Where the code actually is

Parallel agents have already landed most of the extraction the documents describe: `settings/` (schema, store, adapters, bootstrap), `core/` (view contract, registry, colors, format), `components/` (breadcrumb, legend, message, panel, stats, tooltip), `views/treemap/`, `views/list/`, `app/store.ts` + `selectors.ts`, and a 32-line `main.ts`. The one remaining monolith is `app/app.ts` (694 lines); `views/treemap/view.ts` is 363. The steps below are the *remaining* work, not a re-do.

## 1. Decisions where the documents disagree

| Topic | Conflict | Decision |
|---|---|---|
| View contract | Arch: props-in/events-out. Isolation audit: view gets `store + actions` in its context. Interaction doc: separate `interaction/` intent reducer. | **Props-in/events-out** (`core/view.ts` as shipped). Audit's shape re-couples views to state; a second reducer duplicates `app/store.ts`. |
| State machine | Interaction doc's 7-state tuple/table | Kept as the behavioral spec, implemented by `AppState` + controller functions, not a new module. |
| Settings precedence | Arch: URL params only in v1. Config: defaults → URL → localStorage → embed. | **Four layers**, localStorage above URL, embed above both, user-touched keys latch against embed. Already implemented in `settings/`. |
| URL writes | Interaction doc: `replaceState` `select=…`. Config: URL is input only. | **Input only**; add an explicit "Copy link" action later. No history noise, works in sandboxed iframes. |
| Naming | Several docs call the renderer "view" | `settings.view` = **preset** (`overview/review/onboarding`, `?view=`); `AppState.viewId` = **renderer** (`treemap/list`, `?ui=`). |
| Keyboard | Interaction doc: canvas spatial arrows + hidden listbox. A11y review: DOM tree as the accessible peer. | **ListView is the accessible peer** (already arrow/Enter/Space navigable). Canvas spatial arrows deferred — they duplicate List and cost ~300 lines. |
| Skins | Competitive scan: `ThemeTokens` + skin packages + native fallback. Arch: one `style.css`, no token module. | **CSS variables + `data-theme`/`data-density` only.** Skins become a later layer over the same component props. |
| Treemap size | Arch estimated 260 lines; actual 363. | Split into view/paint/overlay/layout (§2). |

## 2. Final module map (no file >250 lines)

```
frontend/src/main.ts                    32   css, createSource, static registry, bootstrapSettings, createApp
frontend/src/app/app.ts                 ~110 store init, mountView, subscribe pipeline, start
frontend/src/app/controller.ts          ~210 zoom/zoomUp/select/focusPath/setSnapshot/reload/applyHighlights, preview ticket
frontend/src/app/chrome.ts              ~180 binds static ids → components; popover; syncControls; applySettings
frontend/src/app/poll.ts                ~70  start/stop/restart, pause, visibility timer
frontend/src/app/poll-policy.ts         ~50  pure failure budget / next interval
frontend/src/app/keyboard.ts            ~80  Esc ladder, /, Backspace, Alt+Left
frontend/src/app/dom.ts                 ~30  el() + typed lookups
frontend/src/app/store.ts               56   ✓ AppState + patch store (+ pollPaused)
frontend/src/app/selectors.ts           92   ✓ memoized stats/filter/props/breadcrumb
frontend/src/core/view.ts               79   ✓ contract (below) + shared PreviewState type
frontend/src/core/registry.ts           25   ✓ static registry
frontend/src/core/colors.ts            134   ✓ tile/label colors, contrast utils
frontend/src/core/format.ts              29   ✓
frontend/src/core/theme.ts              ~40  resolveTheme(choice, hostTheme, prefersLight) + media subscription
frontend/src/settings/{schema,store,adapters,bootstrap}.ts  215/160/162/65 ✓
frontend/src/components/{breadcrumb,stats,message,tooltip}.ts  30/37/20/75 ✓
frontend/src/components/legend.ts       ~130 all languages (no top-7 dead end)
frontend/src/components/panel.ts        ~180 focus in/restore, aria-busy kept
frontend/src/components/popover.ts       ~90 new: preset/theme/density/toggles, owns open/close/focus
frontend/src/components/view-switch.ts   ~50 new: segmented control built from registry.list()
frontend/src/views/index.ts              ~15 registerDefaultViews(registry)
frontend/src/views/treemap/index.ts      ~10 ViewDefinition
frontend/src/views/treemap/view.ts      ~170 lifecycle, events, props diffing
frontend/src/views/treemap/paint.ts     ~110 base paint, labels (label-fit cache)
frontend/src/views/treemap/overlay.ts   ~100 highlights, selection/hover rings, pulse clock
frontend/src/views/treemap/layout.ts     ~90 layoutTree wrapper, files/dirs/index, hitTest
frontend/src/views/list/view.ts         228  ✓ rows, roving tabindex, reveal
frontend/src/views/list/index.ts         ~10 ViewDefinition
frontend/src/source.ts                  ~250 Source + SourceCapabilities (split types if over)
frontend/src/treemap.ts                 212  geometry, unchanged
frontend/src/style.css                  ~240 tokens + sections (targets ≥24px)
```

Rule: `views/` and `components/` may import `core/`, `treemap.ts`, `backend/src/types.ts` — never `source.ts`, `settings/store.ts`, or `app/`.

## 3. Interfaces

```ts
// core/view.ts (shipped shape; `Hit.kind` collapses dir-header into "dir")
export type Hit = { path: string; kind: "file" | "dir" };
export type ViewEvent =
  | { type: "hover"; hit: Hit | null; x: number; y: number }
  | { type: "activate"; hit: Hit; x: number; y: number } // select file / open dir
  | { type: "open"; hit: Hit }                            // zoom into dir
  | { type: "blank" };                                    // gutter click: no-op
export interface ViewProps {
  snapshot: AtlasSnapshot; tree: TreeNode; current: TreeNode;
  colorBy: ColorBy; density: Density; showLabels: boolean;
  filters: { text: string; language: number };            // language: index, -1 = all
  highlights: ReadonlyMap<string, Highlight>; selected: string | null; hovered: Hit | null;
  theme: "light" | "dark"; reducedMotion: boolean;
}
export interface ViewContext {
  host: HTMLElement; emit(event: ViewEvent): void;
  requestFrame(cb: (now: number) => void): number; cancelFrame(id: number): void;
}
export interface View {
  mount(ctx: ViewContext): void;
  render(props: ViewProps): void;                 // snapshot / dir / color / filter / density change
  update(patch: Partial<ViewProps>): void;        // hover, selection, highlights, theme
  hitTest(x: number, y: number): Hit | null;
  reveal?(path: string): void;
  exportImage?(): { name: string; base64: string } | null;
  dispose(): void;
}
export interface ViewDefinition { id: string; label: string; create(): View }
export class ViewRegistry { register(d: ViewDefinition): void; get(id: string): ViewDefinition | null;
  list(): ViewDefinition[]; create(id: string): View | null }
```

```ts
// app/store.ts
export type Status = "loading" | "ready" | "error";
export interface PreviewState { path: string; status: "loading" | "ready" | "error"; text: string }
export interface AppState {
  status: Status; message: { text: string; isError: boolean } | null;
  snapshot: AtlasSnapshot | null; tree: TreeNode | null;
  currentPath: string; selectedPath: string | null; hover: Hit | null;
  viewId: string; highlights: ReadonlyMap<string, Highlight>; highlightSignature: string;
  settings: ViewSettings; preview: PreviewState | null; rescanning: boolean; pollPaused: boolean;
}
export interface Store { get(): AppState; set(patch: Partial<AppState>): void;
  subscribe(fn: (next: AppState, prev: AppState) => void): () => void }
```

```ts
// settings/schema.ts (9 keys, JSON-safe, versioned)
export interface ViewSettings {
  settingsVersion: 1; view: "overview" | "review" | "onboarding";
  colorBy: "language" | "churn" | "age"; theme: "auto" | "light" | "dark";
  density: "comfortable" | "compact";
  showLabels: boolean; showLegend: boolean; animateHighlights: boolean;
  filters: { query: string; language: string | null };   // language by name, not index
}
```

```ts
// source.ts: add capabilities; extend ViewHint with the preset
export interface SourceCapabilities { pollMs: number; canAsk: boolean; canSave: boolean; canFullscreen: boolean }
export interface ViewHint { colorBy?: "language" | "churn" | "age"; focus?: string; view?: ViewSettings["view"] }
export interface Source {
  readonly kind: "mcp" | "http"; readonly capabilities: SourceCapabilities;
  start(onSnapshot: (s: AtlasSnapshot, hint: ViewHint) => void, onError: (m: string) => void): Promise<void>;
  reload(root: string): Promise<AtlasSnapshot>; highlights(root: string): Promise<Highlight[]>;
  preview(root: string, file: string): Promise<FilePreview>;
  ask?(text: string): Promise<boolean>; saveImage?(name: string, base64: string): Promise<boolean>;
  noteSelection?(text: string): void; toggleFullscreen?(): Promise<boolean>;
}
```

## 4. Views

**TreemapView** owns both canvases, `layoutTree` invocation, base paint, overlay paint + pulse clock, hit-testing and PNG export. It caches layout and base paint behind explicit signatures (Step 5). Minimal hooks: `ViewContext.host/emit/requestFrame/cancelFrame` and `ViewProps`; it reads CSS variables for theme colors, never settings storage.

**ListView** owns a `role="tree"` of rows, roving tabindex, filter-aware flattening (max 800 rows), `reveal(path)` scroll, `exportImage → null` (Save hides itself). Same props, zero canvas.

Both map events identically: hover → tooltip (controller), activate file → select, activate dir/open → zoom, blank → no-op. A new view costs one folder plus one `registry` line in `views/index.ts`.

## 5. Settings

Schema: the nine keys above; `settingsVersion` first in exports. Panel/selection state stays in `AppState`, never persisted.

Precedence (low → high): **defaults** (`overview`, language, auto, comfortable, all toggles on) → **URL** whitelist `?view=&color=&theme=&density=&focus=&ui=` → **localStorage** (`vibe-atlas.settings.v1`, ignored and not overwritten if newer than the build) → **embed** (`show_atlas` `view`/`color_by`/`focus`, host context fills `theme: "auto"` only). User patches latch keys against embed for the session. `?ui=` selects a renderer and is not a setting.

Presets: `overview` (language, labels, legend, animate) · `review` (churn, animate) · `onboarding` (language, labels, no animation). A preset seeds a layer; explicit keys in the same layer override it. Manual edits do not clear `view`.

Theming: `resolveTheme("auto" | "light" | "dark", hostTheme | null, prefersLight)` is pure. `auto` resolves to host context when the host provides one, else `prefers-color-scheme`; `applySettings` writes the resolved value, so the host theme is never deleted by an `auto` default (current bug).

## 6. Steps (each ships green)

**Step 1 — Split `app/app.ts` (pure extraction, zero behaviour change).** Files: `app/{app,controller,chrome,poll,keyboard,dom}.ts`, `core/view.ts`; `main.ts` unchanged API. Move code verbatim: controller = state transitions; chrome = element bindings/components/popover/sync; poll = interval/pause; keyboard = global keys. Also move the `PreviewState` type to `core/view.ts` so `components/panel.ts` stops importing `app/store.ts` (type-only move). Tests: none new; `bun test`, `bun run typecheck`, `node infra/scripts/ui-check.mjs <url>` must pass unchanged. Risk: subscription registration order and poll restart timing — gate on ui-check, no signature edits.

**Step 2 — Split `views/treemap` (pure extraction).** Files: `views/treemap/{view,paint,overlay,layout,index}.ts`, `views/index.ts`, `main.ts`. `layout.ts` owns `layoutTree` + files/dirs/index and is the single source for paint, overlay and hit-test. Tests: new `backend/tests/view-registry.test.ts` (register/get/list/create, unknown id fallback); `layout.test.ts` (hit inside tile/header band, miss in gutter). Risk: paint/hit drift — one layout module feeds all three consumers; ui-check hover/click steps gate.

**Step 3 — SourceCapabilities + visible poll pause/retry.** Files: `source.ts`, `app/poll.ts`, `app/poll-policy.ts`, `app/chrome.ts`, `app/store.ts` (`pollPaused`), `index.html` + `style.css` (status chip), `main.ts` (no `source.kind` interval branch). Behaviour: interval from `capabilities.pollMs` (4s MCP / 2s HTTP, unchanged); 3 failures → `pollPaused`, chip "Live updates paused — Retry" with `role="status"`; Retry and rescan restart; hidden tab clears the timer. Tests: `poll-policy.test.ts` (strike budget, success reset, retry reset). Risk: extra tool calls if interval shrinks — keep current cadence.

**Step 4 — Finish settings wiring + theme.** Files: `core/theme.ts`, `settings/bootstrap.ts`, `source.ts` (expose host theme), `app/{app,chrome}.ts`, `components/{popover,view-switch}.ts`, `index.html` (drop hardcoded view/color/popover markup), `style.css`. Behaviour: `auto` follows host context and media changes live; popover gains a Preset select (`settings.view`) and owns focus; view switch is rendered from `registry.list()`. Tests: `theme.test.ts` (table: auto/host/prefers); existing `settings*.test.ts` stay green; ui-check `?theme=dark&density=compact`, popover toggle, both view buttons. Risk: `data-theme` write → MutationObserver → repaint loop; keep the rAF-coalesced `repaintView` and assert one repaint per change.

**Step 5 — Treemap performance (base-layer cache lands here).** Files: `views/treemap/{view,paint,layout}.ts`. Behaviour, no visual change: compute `LayoutKey` (currentPath, w, h, density) and `PaintKey` (snapshot, colorBy, filters, showLabels, theme, density); layout and base paint run only when their key changes, so highlight/hover/selection never relayout. Cache fitted labels by `(text, maxWidth, font)`; hit-test descends from the current node instead of scanning 4k tiles; keep DPR cap and canvas-size guard. Tests: `layout.test.ts` key-memo assertions; label cache unit test with a fake `measureText`; ui-check hovers within one tile and asserts `LayoutCount` stays flat. Risk: stale base (theme/filter) — all inputs are in `PaintKey`; add a render-counter hook for the test only.

**Step 6 — Accessibility + keyboard completion.** Files: `components/panel.ts` (focus first control on open, restore to prior row/tile on close, keep `aria-busy`), `components/legend.ts` ("All languages" control listing every language; chips ≥24px), `style.css` (24px targets, focus-visible ≥2px, unclip legend, safe-area), `views/treemap/view.ts` (summary `aria-label` on the canvas: totals/branch/highlight count; `pointerdown` enters keyboard mode), `app/chrome.ts`/`keyboard.ts` (announce via existing live region). List view already provides arrows/Enter/Space; this step makes it the documented keyboard path. Tests: ui-check Tab walk (view switch → search → actions → list → panel), panel focus in/out, Esc restores; reduced-motion emulation asserts ≤2 overlay frames in 600ms with an active highlight. Risk: focus fights re-renders — controller stores and restores the origin element.

**Step 7 — Guards, tests and dead-code removal.** Files: `backend/tests/view-contract.test.ts` (every registered `create()` returns the required methods; `list()` = treemap, list), `backend/tests/import-boundary.test.ts` (no `views/`/`components/` import of `source.ts`, `settings/store.ts`, `app/`), `infra/scripts/ui-check.mjs` (view switch, popover, keyboard), `docs/architecture.md`, delete unused CSS/selectors. Behaviour: none. Risk: brittle snapshot tests — assert behavior, not markup strings.

## 7. Non-goals for this pass

- New renderers (sunburst/graph), multi-select, or a second HUD shell/skin; static registry only (single-file bundle forbids `import()`).
- Canvas spatial-arrow navigation, pan/wheel zoom, double-click, drag.
- URL writeback of selection (`select=`); "Copy link"/share cards.
- Poll `since`/ETag, adaptive backoff, server revision protocol (backend change).
- `ThemeTokens` module, per-component CSS files, third-party plugin API.
- View-registered MCP tools (`get_view`, `capture`) and model-facing lenses.
- Stale-selection note on rescan (path removal currently clears selection silently).
- Web worker / incremental layout.

## 8. Acceptance criteria

- `bun run typecheck`, `bun run build`, `bun test` all pass (72 existing + new tests).
- `find frontend/src -name '*.ts' -exec wc -l {} + | awk '$1>250 && $2!="total"'` prints nothing.
- `grep -rn "source.ts\|settings/store\|from \"../app/" frontend/src/views frontend/src/components` → no matches.
- `registry.list().map(d => d.id)` equals `["treemap", "list"]`; `?ui=bogus` falls back to treemap without throwing.
- `?ui=treemap` → `#view canvas#map` exists; `?ui=list` → `#view [role="tree"]` exists; Save hides under List (`view.exportImage()` is null).
- `?view=review` presses Churn; `?color=bogus` is ignored with one warning; a stored `colorBy` beats the URL; an embed `color_by` wins until the user clicks a color button, then loses.
- `?theme=auto` inside a host with `theme=dark` yields `data-theme="dark"`; unsetting host theme follows `prefers-color-scheme` without a reload.
- ui-check: hover shows tooltip; click selects and opens the panel dialog with focus inside; Esc restores focus to the same row/tile; Tab reaches view switch, search and actions with a visible 2px ring.
- Polling: three simulated failures show "Live updates paused — Retry"; Retry resumes polling; `document.hidden` clears the timer.
- Perf: hovering within one tile leaves `LayoutCount` unchanged; typing a filter repaints the base at most once per animation frame; with reduced motion + an active highlight, ≤2 overlay frames in 600ms.
- Import/export: `exportSettings` output re-imports to an equal `ViewSettings`; a `settingsVersion` from the future is ignored and not overwritten.
