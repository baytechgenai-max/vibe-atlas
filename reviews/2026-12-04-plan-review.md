# Adversarial review: pluggable UI layer plan

Date: 2026-12-04. The named `key_decisions/2026-12-04-ui-layer-implementation-plan.md` does not
exist; I reviewed the three docs that do (`ui-layer-architecture.md`, `interaction-model.md`,
`configuration-model.md`) against the working tree, which already holds a partial extraction.
Line numbers are a snapshot; agents were still editing. `bun run typecheck` fails with 12 errors and
all 154 passing tests are backend-only, none touching `app/`, `views/` or `components/`.

## Blockers
**B1. `update()` is unusable as specified: every patch carries `theme`, so every patch is a full
relayout.** `app.ts:298-306` always sends `theme`; `views/treemap/view.ts:311-326` treats
`"theme" in patch` as structural and calls `paintAll()` — `layoutTree` over the subtree,
`leaves`/`index` rebuild, two `getComputedStyle` calls, full repaint. A hover crossing a tile
boundary calls `store.set({hover})` (`app.ts:173`), so dense maps pay that per tile transition
instead of the old overlay-only `kick()`; the doc's "one canvas plus a few text nodes repaint"
(§2, line 61) is false here.

**B2. Theme has two owners, and settings deletes the host's work.** `app.ts:141-147` deletes
`data-theme` whenever theme is `"auto"`. Host theme is applied separately (`source.ts:93-101`) and
never reaches settings: `main.ts:19-22` omits `hostTheme`; `bootstrap.ts:39-41` supports it but is
bypassed; `applyDocumentSettings` (`bootstrap.ts:57-65`) and `hostLayer` (`adapters.ts:160-162`) are
dead. In a dark host on a light OS, the first settings change (say, Churn) drops `data-theme`, CSS
falls back to `prefers-color-scheme: light`, and `--tile-gap` turns white under a dark chrome. Props
are also derived (`app.ts:296`, DOM read via `selectors.ts:65-69`) before `applySettings`
(`app.ts:317`), so first paint uses the old theme and correctness leans on the MutationObserver.

**B3. List silently stops showing agent highlights.** `views/list/view.ts:184-196` marks
`highlights` structural but rebuilds only on `snapshot`; `app.ts:300-307` sends highlights through
`update()`. Polling and `highlight_files` paint badges only until the next full render. The rebuild
calls `this.render` (`list/view.ts:193`), breaking when the contract test invokes it detached. The
feature the product is named after is broken in the default second view (`main.ts:17`).

**B4. "Each step ships green" is false now, and the contract is why.** Typecheck fails: List omits
required `hitTest` (`list/view.ts:113` vs `core/view.ts:61-73`), besides unused imports and errors
at `app.ts:266` and `selectors.ts:61`. The only member it lacks is one the controller never calls.

## Should-fix
**S1. `?focus=` means two things and poisons persistence.** `adapters.ts:61-62` maps it to
`filters.query` while `source.ts:176` and `app.ts:408-411` still zoom. The store persists the whole
object on any patch (`settings/store.ts:110-117,128-143`), so the link's filter becomes the
recipient's saved preference; keep `focus` outside `ViewSettings`.

**S2. View switching leaves stale pointer state.** `mountView` (`app.ts:191-211`) disposes the old
view without emitting `hover: none`; `AppState.hover` and the tooltip (`app.ts:150-177`) keep the old
path, so switching to List with a tooltip open leaves it floating over rows.

**S3. `ViewProps` smuggles mutable layout state, contradicting the plan.** `core/view.ts:33-35`
passes `tree`/`current` as `TreeNode`; `layoutTree` mutates them (`treemap.ts:167-197`), and the
treemap re-mutates each paint (`views/treemap/view.ts:118`). §9 (line 152) says views talk in path
strings "so a snapshot rebuild cannot leave dangling references" — the code does the inverse, so
prop-reference memoization is unsound.

**S4. Structural detection is triplicated with three answers.** `app.ts:281-292`,
`views/treemap/view.ts:312-321`, `views/list/view.ts:184-190` each decide what is structural and
disagree on `theme` and `highlights` — that is B1 and B3. Use `render(props)` plus per-view
memoization, or one controller-computed `changed` set.

**S5. Dead contract surface; the isolation boundary is unenforced.** `hitTest` (`view.ts:67`) and
`reveal` (`view.ts:69`) are never called; `registry.create` (`registry.ts:22-24`) and `snapshotOf`
(`selectors.ts:90-92`) are unused. The §4 (line 103) import-boundary test does not exist, so "views
never import `source.ts`" is a comment — the rule that keeps paths server-side.

**S6. List drops focus and scroll on every structural render.** `views/list/view.ts:125-179`
replaces all children, so a color change, filter keystroke, fullscreen toggle or host resize
(`app.ts:657`) sends focus to `<body>` with no active-row restore; `role="treeitem"` rows also lack
`aria-level`/`aria-expanded`.

**S7. Save is visible but inert in List.** `app.ts:210,433` show it when `exportImage` is a
function; List implements it returning `null` (`list/view.ts:215-217`), so `saveImage()` silently
returns (`app.ts:582-584`). `ui-check.mjs:101` records a false pass.

**S8. Interaction doc and code disagree.** `interaction-model.md:48` removes double-click, but
`views/treemap/view.ts:295-303` still handles `dblclick`; §1 wants a 140 ms hover delay and §5
(line 88) Pointer Events, while hover fires immediately and listeners are `click`/`dblclick`
(`view.ts:287-294`). Implement or mark as follow-up.

**S9. Preview regression from the extraction.** `app.ts:364` sets `{status:"loading", text:""}` and
the panel renders `""` (`panel.ts:150-158`) instead of "Loading…". `ui-check.mjs:124-129` waits for
text that no longer starts with "Loading" and passes instantly — a flake now, a misleading pass
later.

## Host and browser divergence

- Host theme never reaches settings (B2); `onhostcontextchanged` (`source.ts:84`) updates CSS only,
  so the popover says "Auto" while the host says otherwise.
- Stripped `_meta` is handled (`source.ts:71-78`); keep it and automate `strip_meta=1` in host-check.
- `containerDimensions` is ignored; sizing is ResizeObserver → full `render` (`app.ts:657`), which is
  a List rebuild (S6). Fullscreen and host animations reset list scroll and focus.
- The config doc (`configuration-model.md:47-50`) says `persistence: null` in the sandbox, but
  `main.ts:19-22` always passes localStorage. Harmless (`adapters.ts:114-120` catches), but every
  filter keystroke attempts a throwing write; `document.hidden` also misses host visibility.

## Test coverage the refactor loses

- ui-check is treemap-only: it never mounts List, so registry, dispose, save visibility (S7) and
  highlight rebuild (B3) ship untested. Add a List switch asserting `#map` gone, rows present, a row
  click opens the panel, and no duplicate canvases after switching back.
- No highlight-polling test: `applyHighlights`, the unknown-path reload and 10 s debounce moved to
  `app.ts:460-471`. No preview-race test either (A then B; B must win, `app.ts:363-385`).
- Fixed coordinates (`ui-check.mjs:105-120,164-178`) are brittle: the bar gained a segmented group
  and `density=compact` changes `HEADER` 16→14 (`views/treemap/view.ts:20-23`).
- No reduced-motion run (`Emulation.setEmulatedMedia`) and no `?theme=light&density=compact` run;
  the view-contract test (§6, line 130), which would catch B3 and B4, does not exist.

## Security

- Path containment must stay server-side: `resolveDir` realpath + `isInside`
  (`backend/src/store.ts:65-82`), preview containment (`store.ts:132-146`). Enforce the contract with
  the import test, not just types.
- PNG filename sanitization sits in the view (`views/treemap/view.ts:344`) and flows to
  `downloadFile` as `file:///${name}` (`source.ts:141`). Move it into `app.ts:582-590` so a future
  view cannot supply `../` or a misleading extension.
- URL-derived settings must not be persisted (S1), or one link silently rewrites stored settings.
- Keep `ViewProps` free of URLs and add a grep test that `views/` has no `fetch` and no `source.ts`
  import; keep `noteSelection` path-only (`app.ts:358`), never preview text in model context.

## Over- and under-specification

Over: a ten-member contract with three unused members, and `update(Partial<ViewProps>)` cannot
express change to a type checker. Under: no rule for structural repaint (S4), no owner for theme
resolution (B2), no statement that URL layers are input-only (S1). The nine-key `ViewSettings` is
right, but rename `view` (preset) to `preset` — it collides with renderer `viewId` (`schema.ts:23`
vs `app/store.ts:27`) — and document `?ui=` vs `?view=`. Keep the factories and no scheduler.

## Verdict
Conditional no-go. The direction (Source → controller → store → components/views, settings as data)
is right, but the tree is typecheck-red, hover cost and List highlights regressed, and host theme
broken. Do not delete the old path or call the refactor done until these land and ui-check is green
in both views.

Three changes I would insist on before implementation continues:
1. One render entry point: replace `update(patch)` and all `"key" in patch` sniffing
   (`app.ts:281-292`, `treemap/view.ts:312-321`, `list/view.ts:184-190`) with `render(props)` plus
   per-view memoization, or a controller-computed change set. Removes B1, B3 and most of S4.
2. One theme authority: pass `hostTheme` into `bootstrapSettings` (`main.ts:19`), use
   `applyDocumentSettings` (`bootstrap.ts:57`), never delete `data-theme` (`app.ts:141-147`), and
   apply theme before deriving props. Verify with a light-host/dark-OS host-check run.
3. A real gate before more extraction: the view-contract test across all registered views from a
   `data/` fixture, the import-boundary test, and ui-check steps for List, view switching, settings
   and the preview race — fixing the Save (S7) and "Loading…" (S9) assertions first.
