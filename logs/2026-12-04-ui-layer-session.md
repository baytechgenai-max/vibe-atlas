# UI layer session log: switchable, pluggable, configurable UI

Date: 2026-12-04 · For: owner review · Basis: the nine documents dated 2026-12-04 in `key_decisions/` and `reviews/`, reconciled against the working tree as it stands now (207 tests pass, frontend typecheck green, one test-file type error remains in the backend).

## 1. What was asked

Continue the UI refactor with a better UI and interaction model: the UI layer should be switchable, pluggable and configurable, everything else isolated as components, with dated notes in `reviews/`, `key_decisions/` and `logs/` to review later. Nine documents were produced today by parallel agents (five proposals, four reviews). Much of the extraction they describe has already landed: `main.ts` is 32 lines, and `settings/`, `core/`, `components/`, `views/treemap`, `views/list`, `app/store.ts` and `app/selectors.ts` exist. The remaining monolith is `app/app.ts` (694 lines), plus `views/treemap/view.ts` (365).

## 2. The recommended design, in brief

- **One store, props-in/events-out views.** `AppState` lives in `app/store.ts`. Every renderer implements `View` from `core/view.ts`: it draws `ViewProps` (snapshot, current subtree, colors, density, filters, highlights, selection, theme) and emits `ViewEvent`s (hover, activate, open, blank). Views never import `source.ts`, settings storage or the app layer.
- **Static ViewRegistry.** `core/registry.ts`; `main.ts` registers treemap and list; the toolbar switch and `?ui=` pick the renderer. Static registration because the single-file Vite bundle forbids `import()`.
- **Settings as data.** Versioned nine-key `ViewSettings` across `settings/{schema,store,adapters,bootstrap}.ts`, presets `overview|review|onboarding`, and four precedence layers: defaults → URL whitelist → localStorage → embed (`show_atlas`, host context fills only `theme: "auto"`). Only `bootstrap.ts` touches `location`/`localStorage` and it degrades to memory in sandboxed iframes.
- **Components are factories.** Breadcrumb, stats, message, tooltip, legend and panel each own a DOM root, take props, emit callbacks; planned popover and view-switch join them. The controller (`app/`) is the only place that calls the source or resolves previews.
- **Interaction contract.** Path-based selection, Esc ladder, `/` filter, Enter-to-open; ListView is the keyboard and screen-reader peer for now; reduced motion honored live; highlight pulses capped at 8 active; theme changes repaint, not relayout.
- **A11y and performance targets.** Dialog semantics with focus restore for the panel, ≥24 px targets, WCAG-based label colors, an "All languages" legend control; layout and base-paint caches keyed by explicit signatures so hover never relayouts; DPR capped at 2.
- **Host/browser parity by capabilities.** `createApp` never branches on `source.kind`; `SourceCapabilities { pollMs, canAsk, canSave, canFullscreen }` drive the chrome, and a 3-strike polling stop becomes a visible pausable/retryable state instead of silence.
- **No new framework, no scheduler.** Plain TypeScript + DOM/canvas, synchronous store notification, one rAF-coalesced paint path.

## 3. Decisions the owner must make

1. **Renderer contract.** (a) Props-in/events-out as shipped — recommended; (b) store + actions in the view context (isolation audit); (c) a separate `interaction/` intent reducer (interaction doc). (a) is already in the tree; (b) re-couples views to state, (c) duplicates the store.
2. **Canvas keyboard model.** (a) ListView as the accessible peer now, canvas spatial arrows deferred — recommended; (b) the interaction doc's hidden listbox plus spatial arrows on the canvas (~300 extra lines).
3. **Skins and themes.** (a) CSS variables plus `data-theme`/`data-density` only this pass — recommended; (b) the competitive scan's `ThemeTokens` + skin packages + `native` fallback, adopted when a second skin actually ships.
4. **URL writeback.** The interaction doc wants `select=` via `replaceState`; the config doc says the URL is input only. Recommended: input only now, with an explicit "Copy link / share card" action later.
5. **Naming and compatibility.** Renderer is `?ui=treemap|list` (`AppState.viewId`); preset is `?view=overview|review|onboarding` (`settings.view`, already accepted by `show_atlas`). Confirm the `show_atlas` `view` argument stays the preset.
6. **Settings precedence.** Config puts localStorage above the URL (personal preferences outlive links); arch allowed URL-only in v1. Four layers are implemented — confirm the consequence: a recipient's saved preferences beat a shared link, while embed overrides win until the user touches that key.
7. **Scope of the next pass.** Recommended: implementation-plan Steps 1–7 in order, with the presence strip, share cards, view-registered model tools and sunburst/graph explicitly later.

## 4. Open risks and disagreements between the documents

- **Theme still has two owners (plan-review B2, not yet fixed).** `app.ts` deletes `data-theme` when theme is `auto`, and `main.ts` never passes `hostTheme` into `bootstrapSettings` (which supports it), so a dark host on a light OS can flip tile gaps white on the first settings change. Fix: pass `hostTheme`, stop deleting the attribute, resolve `auto` in a `core/theme.ts`.
- **The gate is not fully green.** `bun run typecheck` fails on one test type (`backend/tests/selectors.test.ts:252`, `TreeNode | null` vs `undefined`); 207 tests pass. Plan-review B3 (List highlights) and B4 (List `hitTest`) are fixed; B1 is mitigated by value-comparison in the treemap's `update()`.
- **ui-check still exits 0 when steps fail** (test-strategy S0), keys on element ids and fixed coordinates, and is treemap-only — List, switching, settings persistence and the preview race are untested in the browser.
- **Interaction doc vs code drift.** Double-click is still bound in `views/treemap/view.ts`; hover opens immediately (no 140 ms intent delay); selection that disappears on rescan clears silently (an accepted non-goal).
- **Accessibility backlog is partly open.** The legend still slices to the top 7 languages (now with "+N more languages"), no OKLCH color-vision pass yet (WCAG contrast helpers exist in `core/colors.ts`), and ui-check has no axe run.
- **Recorded disagreements, resolved in the plan:** view naming (renderer vs preset), keyboard peer, skin scope, and URL writes. Props-in/events-out beat the audit's context shape; a read-only URL beat `replaceState`.
- **Naming debt remains.** `settings.view` (preset) and `AppState.viewId` (renderer) still collide by name; plan-review recommends renaming the setting to `preset` before more code depends on it.

## 5. Every document written today

- `key_decisions/2026-12-04-ui-layer-architecture.md` — one store + ViewRegistry + factory components; file map, data flow, migration order; the spine proposal.
- `key_decisions/2026-12-04-interaction-model.md` — pointer/touch/keyboard/selection contract: hover timings, micro-tile rules, Esc ladder, accessible listbox, reduced motion, state machine.
- `key_decisions/2026-12-04-configuration-model.md` — the nine-key `ViewSettings`, four precedence layers, presets, the settings popover, and its pitfalls.
- `key_decisions/2026-12-04-ui-layer-implementation-plan.md` — accepted reconciliation against current code; final module map, interfaces, Steps 1–7, non-goals, acceptance criteria.
- `key_decisions/2026-12-04-ui-test-strategy.md` — unit/integration/browser/a11y/visual test plan per migration step, CI matrix, and what is only manually testable.
- `reviews/2026-12-04-frontend-isolation-audit.md` — concern-by-concern dissection of the old 767-line `main.ts`, coupling hazards, alternative module boundaries, top refactor risks.
- `reviews/2026-12-04-a11y-performance-review.md` — keyboard/screen-reader gaps, contrast and color-vision failures, 4,000-tile performance analysis, polling critique, prioritized P0–P2 fixes.
- `reviews/2026-12-04-competitive-scan.md` — archify, four dsh plugins and three MCP Apps examples; five improvements: presence strip, shareable state, skin fallback, sizing contract, map↔model loop.
- `reviews/2026-12-04-plan-review.md` — adversarial review: B1–B4 blockers, S1–S9 should-fixes, security notes; a conditional no-go at the time it was written.

No other documents carry today's date under `key_decisions/`, `reviews/` or `logs/`; this log is the only file in `logs/`.

## 6. Next actions, in order

1. Fix the `selectors.test.ts` type error and get `bun run typecheck && bun test` fully green.
2. Close plan-review B2: thread `hostTheme` from `main.ts` into `bootstrapSettings`, add `core/theme.ts`, stop deleting `data-theme`; verify with a dark-host/light-OS host-check run.
3. Implementation-plan Step 1: split `app/app.ts` as a pure extraction (controller / chrome / poll / keyboard / dom) with no behaviour change.
4. Step 2: split `views/treemap/view.ts` into view/paint/overlay/layout so paint and hit-test share one layout module and cannot drift.
5. Fix ui-check first (non-zero exit on failure, `data-testid` selectors, `__atlasTest.tileCenter`), then add List, view-switch, settings-persistence and reduced-motion steps.
6. Steps 3–7: `SourceCapabilities` + visible poll pause/retry; theme/popover/view-switch components; paint caches; accessibility completion; contract and import-boundary tests; update `docs/architecture.md`.
