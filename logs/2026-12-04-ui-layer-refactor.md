# UI layer refactor: implementation and verification log

Date: 2026-12-04 · For: owner review · Scope: `frontend/src` (plus new tests under `backend/tests` and `infra/scripts`). Basis: the three design docs in `key_decisions/`, the new file tree, and four verification reports (browser run, static review, selector tests, settings edge tests).

## 1. What shipped

- **View contract** — `core/view.ts` (86 lines). `ViewProps` is the only input a renderer gets (snapshot, tree, current subtree, colorBy, density, showLabels, filters, highlights, selected, hovered, theme, reducedMotion). Views emit `ViewEvent` (`hover | activate | open | blank`) through `ViewContext` (`host`, `emit`, `requestFrame`, `cancelFrame`); `View` adds `reveal?`, `exportImage?`, `dispose`. Views do not import `source.ts`, settings storage or `app/`.
- **Registry** — `core/registry.ts` (25 lines), static `Map`. `main.ts` registers `treemap` ("Map") and `list` ("List"); the toolbar's two `[data-view]` buttons and `?ui=` both select through it, with unknown ids falling back to treemap.
- **Treemap behind View** — `views/treemap/{view,layout,paint,overlay}.ts` (173/57/141/58 lines): lifecycle and input in `view`, one layout shared by paint/overlay/hit-test, base painting and pulse overlay separate.
- **List view** — `views/list/view.ts` (244 lines). DOM rows (`role="tree"`, roving tabindex, max 800 rows), filter-aware, rebuilds preserve focus and scroll, `reveal(path)` scrolls a selected row into view.
- **Store and selectors** — `app/store.ts` (51), `app/selectors.ts` (86): one `AppState`, memoized tree/filter/stats/breadcrumb/view-props.
- **App split** — `controller.ts` (213), `chrome.ts` (386), `poll.ts` (70), `keyboard.ts` (59), `dom.ts` (17); `main.ts` is 32 lines.
- **Components** — `breadcrumb`, `legend`, `message`, `panel`, `stats`, `tooltip` as factories (props in, callbacks out).
- **Settings** — `settings/{schema,store,adapters,bootstrap}.ts`. Nine-key versioned `ViewSettings`, presets `overview | review | onboarding`, four layers: defaults → URL (`?view ?color ?theme ?density ?focus`) → localStorage (`vibe-atlas.settings.v1`) → embed (`show_atlas`); user-touched keys latch against later embed patches.
- **Settings popover** — static markup in `index.html` (`#settings-popover`, theme, density, labels/legend/animate toggles), bound in `chrome.ts`.
- **URL/ui params** — `?ui=treemap|list` picks the renderer in `main.ts` (not a persisted setting); the five settings params go through `urlLayer`.

**Deltas from the implementation plan.** `SourceCapabilities` and `poll-policy.ts` did not ship (Step 3) — `poll.ts` keeps the cadence and 3-strike pause internally; `popover.ts` and `view-switch.ts` were not extracted as components; `chrome.ts` (386), `app.ts` (269) and `source.ts` (266) exceed the plan's 250-line rule; the treemap still binds `dblclick`.

## 2. Deliberately deferred from the interaction model

- Hover dwell timing (140 ms open / 60 ms close); hover opens instantly today.
- Micro-tile rule (no tooltip or selection under 8 px / 90 px²; cluster summary + zoom-on-click).
- Spatial keyboard arrows on the canvas and the hidden mirror listbox; ListView is the accessible peer instead (~300 lines avoided).
- Touch long-press peek and 44 px touch header bands; Pointer Events migration partially done.
- Per-frame pulse throttle; the 8-active cap and reduced-motion static rendering are implemented.
- Polling backoff; the 3-failure pause exists, adaptive backoff does not, and the paused state is announced only to the live region.

## 3. Verification evidence

**Unit tests.** Five fronts. `selectors.test.ts` (28 tests, 99 assertions: `currentNode`, `filterState`, `subtreeStats`, `breadcrumbChain`, `viewProps`, store); `settings-adapters.test.ts` (24 tests: URL whitelist, storage future/corrupt/throwing access, precedence, latch); `theme.test.ts` (4: explicit/auto/host/prefers); `registry.test.ts` (4: register/get/list/create, duplicate id, unknown id); `boundaries.test.ts` (4: no source/settings-runtime/app imports from views or components, only `main.ts`/`bootstrap.ts` construct storage adapters, no `createSource` outside entry). Two origin-aware persistence tests were added to `settings-runtime.test.ts` (embed patches do not save; a future-version blob is never overwritten). Full suite after the review fixes: **220 pass, 0 fail, 16,903 assertions, 15 files** (baseline was 154 across 10). `bun run typecheck` clean in both packages.

**Browser.** Companion on `127.0.0.1:4321` against `data/fixtures/mini-repo` (6 files · 16 lines), headless Chrome 159 via CDP; both processes killed after every run. Final build (`dist/ui/atlas.html`, 286.8 KB): legacy `infra/scripts/ui-check.mjs` **15/15, exit 0** (singular "1 match" assertion fixed; the script now re-execs with Node 20's WebSocket flag and sets a non-zero exit on failure) and `infra/scripts/ui-check-views.mjs` **21/21, exit 0** (view switch, list row→panel, settings popover, `?ui=list&theme=dark&density=compact`, auto theme resolving to a concrete light/dark). No console errors.

**Static review.** Read-only, against the ~17:16 tree; 14 findings, all important ones confirmed and addressed in the fix pass below. The review also explicitly checked and cleared hover/selection repaint scope, listener duplication, the `data-density` observer loop, export-after-view-switch, panel open-button staleness, and sandboxed storage.

## 4. Confirmed defects (static review)

All were open when reported; no report describes a fix. "Partial" marks code that predates the finding but only covers part of it.

| # | Defect | Severity | Status |
|---|---|---|---|
| 1 | `highlight_files` forced focus, reset `colorBy`, and fired a preview on every call | Important | Fixed — the tool returns no view hint; e2e asserts `view: {}` |
| 2 | Missing `_meta.atlas` fell back to a full rescan per tool result | Important | Fixed — the fallback reads the cached snapshot (`rescan: false`) |
| 3 | List rebuild dropped focus and scroll; `reveal()` unused | Important | Fixed — focused row and scroll restored, first row focused on zoom, selected row scrolled into view |
| 4 | Panel facts stayed stale after a rescan | Important | Fixed — facts rebuild on path **or** snapshot identity |
| 5 | Panel dialog had no focus-in/restore; action focus died | Important | Fixed — focus moves to Close on open, returns to the origin on close, action focus survives rebuild |
| 6 | "Animate highlights" and the `onboarding` preset were inert | Important | Fixed — `animateHighlights` is part of `ViewProps`; pulse requires it and motion is off for `onboarding` |
| 7 | Legend and breadcrumb rebuilt wholesale and dropped focus | Important | Fixed — per-component rebuild gates plus focus restoration by visible label |
| 8 | Embed patches were persisted to localStorage | Important | Fixed — only `origin: "user"` writes; embed shapes the current render only |
| 9 | Tooltip survived view switches/zooms and kept pre-rescan content | Important | Fixed — hidden on view or directory change, rebuilt when a snapshot lands |
| 10 | Unconditional `data-theme` write caused a second full paint | Nit (perf) | Fixed — attribute writes guarded; the duplicate settings-subscriber repaint is gone |
| 11 | Host theme re-pin left an inline `color-scheme` mismatch | Nit | Fixed — the resolved theme also sets inline `color-scheme`, re-pinned on host changes |
| 12 | Future-version settings blob was overwritten on first patch | Nit | Fixed — a future blob disables persistence for the session; bootstrap returns the warning |
| 13 | Any tool result could be treated as a new snapshot | Plausible | Fixed — results without `_meta.atlas`, a snapshot, or a root are ignored |
| 14 | `pendingView` is not keyed by tool-call id | Nit | Open — parallel tool calls can merge the wrong hint |

## 5. Remaining next steps, in priority order

1. Key `pendingView` by tool-call id so parallel `show_atlas` calls cannot swap hints (finding 14).
2. Make the poll pause visible: a small status chip with Retry instead of only the sr-only announcement; resume on `visibilitychange`/`online`.
3. Ship `SourceCapabilities` (`pollMs`, `canAsk`, `canSave`, `canFullscreen`) and move the cadence out of `poll.ts`; add `poll-policy.ts` with tests.
4. Extract `components/popover.ts` and `components/view-switch.ts`, then bring `chrome.ts` (386) and `app.ts` (269) under 250 lines.
5. Adopt `ui-check-views.mjs` as the gating browser suite in CI and extend it with the list keyboard walk (ArrowDown, Enter, focus retention) and persistence across reload.
6. Share the painter's color helpers with `core/colors.ts` so the contrast tests cover what is actually drawn.
7. Hover dwell timing, micro-tile rule, touch long-press, and canvas spatial arrows from the interaction model.
8. Axe-core and reduced-motion frame-count checks in `ui-check-views.mjs` per the test strategy.
