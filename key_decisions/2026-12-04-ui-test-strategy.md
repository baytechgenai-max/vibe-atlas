# UI test strategy: pluggable views over one store

Date 2026-12-04. Status: proposed. Companion to `2026-12-04-ui-layer-architecture.md` and `2026-12-04-frontend-isolation-audit.md`; steps S0–S6 are that document's §8 migration order (renumber if the implementation plan names them differently).

Today: 154 bun tests pass in `backend/tests` (10 files); two already import `frontend/src` modules (`settings.test.ts`, `settings-runtime.test.ts`), so frontend unit tests need no second runner. `infra/scripts/ui-check.mjs` is the only UI integration test: it keys on DOM ids, uses fixed pixel coordinates, and **always exits 0 even when steps fail** — fixing that is S0.

## 1. Unit tests (bun) for pure modules

Runner: new tests in `frontend/tests/*.test.ts`; root scripts `"test:unit": "bun test backend/tests frontend/tests"`, `"test:e2e": "bun test backend/tests/e2e.test.ts"`, `"test:browser": "node infra/scripts/ui-check.mjs <url>"`.

**Settings — extend the two existing files, don't duplicate.** Add: all four layers at once (URL < storage < host/embed; later preset beats earlier explicit keys; host theme fills only `theme: "auto"`); `urlLayer` whitelist (`?color=bogus` dropped with warning); version 99 marked `future` and **save never called** (assert on the fake persistence's `saves`); bad storage JSON → one warning, defaults, no throw; `persistence: null` (MCP iframe) never throws; export→import equality.

**Registry — `registry.test.ts`.** register/get/list/create; unknown id → null; duplicate id overwrites; stable `list()` order; switching `viewId` disposes the old view and mounts the new one without losing state (fake view records mount/dispose).

**Store/selectors — `store.test.ts`, `selectors.test.ts`.** `set` produces a new object; subscribers get `(next, prev)`; unsubscribe; `viewId` changes no data fields; highlight replacement bumps `highlightSignature`; `breadcrumbChain`/`currentNode`/`filterState`/`subtreeStats` over a fixture tree; memoized `buildTree` returns the same object per snapshot reference.

**Treemap — keep `treemap.test.ts`, add** a golden layout (fixture tree at 1000×600 vs `frontend/tests/fixtures/layout-golden.json`) plus invariants: area conservation, containment, no overlap, determinism. This nets "layout unchanged" through S1–S6.

**List rows.** `buildRows` is a closure (`views/list/view.ts:80-105`) and untestable; extract pure `views/list/rows.ts` and test: tree child order, `name/` labels with counts/totals, filter flattening with full paths, language-index filter, `MAX_ROWS = 800` cap, empty-state text. Rows stay DOM-free; the view's keyboard behaviour is covered in §3.

**Boundaries — `boundaries.test.ts`.** Scan `views/` and `components/`: no import of `source.ts` or `@modelcontextprotocol/ext-apps`; `source.ts` imports nothing from them. Pluggability contract as a test. Caveat: the full `View` contract is only partly unit-testable — treemap needs a real 2D context, so `hitTest` is asserted in the browser (§3), not mocked.

## 2. Integration / e2e

Extend `backend/tests/e2e.test.ts` (stdio, HTTP, companion already covered):

- **Layout selector vs preset.** `view` is already the preset in `settings/schema.ts`; pin a distinct key: `show_atlas({ layout: "list" })` → `structuredContent.view.layout === "list"`; `show_atlas({ view: "review" })` → `view.preset === "review"`, `colorBy === "churn"`.
- **Both views reachable:** each layout returns identical `_meta.atlas` totals; `readResource(ui://…)` text contains `"treemap"` and `"list"` (guards tree-shaking out of the single-file build).
- **Companion serves config:** embed `<script type="application/json" id="atlas-config">{ views, settings }</script>`; assert both view ids, `settingsVersion === 1`, and no token inside that block. Existing token/403/Host-header/CORS tests stay untouched.
- **host-check:** add `?layout=` pass-through and expose `window.__atlas.viewId` (manual fallback in §7).

## 3. Browser checks (`infra/scripts/ui-check.mjs`)

Selector convention (S0, before markup moves): every asserted/interactive element gets a `data-testid` (`toolbar, view-switch, search, legend, stage, panel, panel-close, crumbs, stats, message, tooltip, settings, save, rescan, fullscreen`); views set `data-testid="view-treemap"|"view-list"`; the app root publishes `data-view-id`, list rows `data-path`. ui-check matches testids only — never CSS classes (`.item.is-action`) or ids; ids remain the CSS contract but tests must not freeze them.

Add `window.__atlasTest = { state(), viewId, settings, tileCenter(path) }` from the live layout and replace the hardcoded hover `[900,200]` / header `[300,62]` probes — fixed points land in gutters when layout changes. List rows are targeted via `[data-testid=list-row][data-path="…"]`.

New steps: toolbar view switch (list → `role="tree"`, `data-view-id=list`, switch back); list keyboard walk (ArrowDown ×2, Enter opens panel, Esc closes and restores focus); persistence (popover sets compact density, `Page.reload`, assert `data-density=compact` and `localStorage["vibe-atlas.settings.v1"]`; clear storage → defaults; repeat with storage throwing). URL layer `?layout=list&theme=light&density=compact`. Gate: any failed step or collected console error/exception sets a non-zero exit code.

## 4. Accessibility checks

- Vendor pinned `axe-core`, inject `axe.min.js` via `Runtime.evaluate` after `data-ready`; run `axe.run(document, { runOnly: { type: "tag", values: ["wcag2a","wcag2aa"] } })`; fail on serious/critical, print rule ids, once per view. Canvas is an image node to axe, so tiles are not audited — say so.
- Contrast is unit-level: `colors.test.ts` already asserts label contrast ≥ 4.5:1 both themes; extend to tile-vs-gap luminance when the new palette lands.
- Keyboard-only path: Tab through breadcrumbs → color group → search → map listbox → toolbar; assert focus order and `getComputedStyle(active).outlineWidth >= 2` (or boxShadow) while `:focus-visible` matches — the focus-visibility assertion that survives restyling; run in both views.
- Panel: open → focus inside, `role="dialog"`, `aria-labelledby` = path; Esc → focus returns to origin. Live region: ArrowDown changes `[aria-live]` text; zoom announces directory and counts.
- Reduced motion: `Emulation.setEmulatedMedia({ features: [{ name: "prefers-reduced-motion", value: "reduce" }] })`; ≤ 2 overlay paints in 600 ms with an active highlight; two samples show a static (non-oscillating) highlight.

## 5. Visual regression

Fixture `data/fixtures/mini-repo`, 1280×800, DPR 1, labels off, animation off, wait for `data-ready`. Prefer probes over screenshots: for 12 fixture paths, `tileCenter(path)` → `getImageData` RGB plus layout rects as JSON in `infra/ui-baselines/<view>-<color>-<theme>.json`, compared exactly — debuggable and immune to tooltip/antialias noise. Optional smoke: SHA-256 of `map.toDataURL()`; on mismatch write PNG and diff under `infra/ui-baselines/actual/`. Limits (in the script header): canvas text rasterization differs across OS/Chrome builds, exact-RGB probes fail legitimately on palette tweaks, baselines are authoritative only for the pinned CI Chromium, refresh only via explicit `--update-baselines`.

## 6. What to run at each step, and CI

| Step | Unit (bun) | Browser |
|---|---|---|
| S0 warm-up: exit codes, testids, `__atlasTest` | all existing | ui-check, now gating |
| S1 format/colors extraction | format, colors | ui-check smoke |
| S2 store/reducer/selectors | store, selectors | ui-check full |
| S3 components bottom-up | + boundaries | ui-check full + axe |
| S4 treemap behind `View` | golden layout | ui-check full + tile probes |
| S5 registry + switch + settings store | + registry | view switch, persistence |
| S6 ListView, delete dead code | + rows | list keyboard, axe both, probes |

CI (GitHub Actions, ubuntu-latest, bun + node 22): `unit` every push (typecheck + `test:unit`, <60 s); `e2e` every PR (build + `test:e2e`); `browser` on PRs touching `frontend/src` or `infra` (build, companion on the fixture, headless Chrome with `--remote-debugging-port`, both views + axe + probes); `perf` nightly (`PERF=1`, 4000-tile budget per the a11y review §5); macOS visual job manual only.

## 7. Not testable in headless Chrome — cover manually

| Behaviour | Why | Manual check |
|---|---|---|
| Real MCP host rendering (Claude, ChatGPT, dsh) | host chrome, CSP, sandboxed `srcdoc`, opaque origin | host-check in each host; storage-throw path unit-tested only |
| Host theme/font/style variables | injected at runtime | host-check with `styles.variables` |
| saveImage / fullscreen / open-link | host policy, user gesture | click in a real host; control hides on refusal |
| `update-model-context` / `noteSelection` | conversation layer | inspect host transcript |
| Polling under host rate limits | host-side timing | leave open >5 min; 3-strike pause surfaces |
| Touch long-press, `pointerType: touch` | CDP approximates; iOS differs | phone/tablet tap, long-press, header tap |
| Screen reader output (VoiceOver/NVDA) | axe checks semantics, not speech | SR pass over list view and live region |
| Cross-GPU / cross-font canvas rendering | pixel fidelity is machine-specific | eyeball screenshots on PRs |
| Large real repos, cold cache, network drives | fixture scale | run against this repo and one monorepo |
| Host pushes a new snapshot mid-session | requires a host | call `show_atlas` again; check zoom/selection retention |

## Checklist, mapped to the implementation plan

- [ ] S0: ui-check sets non-zero exit on failures/problems; `data-testid` set; `__atlasTest`; test scripts.
- [ ] S1: `frontend/tests/{format,colors}.test.ts` passing.
- [ ] S2: `store.test.ts`, `selectors.test.ts`; view switch preserves data.
- [ ] S3: `boundaries.test.ts`; axe step in ui-check, zero serious/critical.
- [ ] S4: golden layout fixture; hit sweep via `tileCenter`; probe baselines committed.
- [ ] S5: `registry.test.ts`; e2e layout selector + preset; companion config block asserted; switch and persistence browser steps.
- [ ] S6: `rows.ts` + `rows.test.ts`; list keyboard + axe; both views in the built bundle.
- [ ] Cross-cutting: no-console-error gate; CI matrix wired; baseline refresh documented in `infra/README`; each step logged in `key_decisions/` and `reviews/` with date.
