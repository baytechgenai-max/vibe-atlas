# Interaction extras, source capabilities and live health

Status: **Accepted (2026-12-11, owner).** Shipped by the UI stream the same day. Extends
`2026-12-04-interaction-model.md`; where this note and that one differ, this note records what
shipped and why.

Owner decisions (2026-12-11):

- **Decision:** Enter/Space on a canvas file opens its details, as shipped (§5). Accepted.
- **Decision:** the canvas stays `role="application"` with `aria-roledescription="code map"`, and
  the list view is the screen-reader peer (§5). Accepted.
- **Decision:** 44 px gutter-only touch targets for header bands are deferred, not for 0.1 (§6).

## 1. `SourceCapabilities` replaces branching on `source.kind`

- `core/capabilities.ts` defines `{ pollCost, layout, ask, saveImage, noteSelection, fullscreen,
  hostTheme }`. Each source builds it with `describeCapabilities(this, { pollCost, layout })`, so
  the boolean flags come from the methods the source really implements and cannot drift from them.
- `pollPlan(cost)` takes `"tool-call"` (4 s) or `"request"` (2 s). The poller, the Save button,
  the panel's Ask action, the fullscreen button and the page height (`data-layout`) all read
  capabilities. `kind` stays on `Source` for logs only; no feature code reads it.
- `data-mode` became `data-layout="embedded|standalone"`. Nothing outside the frontend read
  `data-mode` (checked in `infra/` and `backend/tests`).

## 2. Visible health state

- Four states in `core/live-health.ts`: `connecting` (no poll answered yet), `live`, `retrying`
  (failure streak below the pause), `paused`. The toolbar shows a dot and a label (Connecting…,
  Live, Reconnecting…). When paused, the existing Retry chip replaces it, so only one shows.
- The first snapshot triggers an immediate poll, so Live appears within one round trip instead
  of after a full interval. Recovery from failures must earn Live again (it goes back to
  Connecting); a routine rescan keeps Live.
- On phones the label is visually hidden and the dot stays; the title keeps the cadence.

## 3. Micro-tile rule

- A file tile is micro when its shorter side is under 8 px or its area is under 90 px².
  Tiles under 0.6 px are not painted (this threshold existed in the painter; it now lives in
  `views/treemap/micro.ts`).
- Hovering or clicking a micro tile resolves to its parent directory (`Hit.micro = true`). The
  card reads "Small files here (N files) · click to open" and a click opens that folder.
- **Divergence from the 2026-12-04 doc:** a micro file directly inside the displayed directory
  keeps its own hit. Its parent is the view itself, so "open the folder" would do nothing and the
  file would be unreachable by mouse.
- Keyboard targets skip micro files for the same reason. A micro file inside a folder too small
  to show a header can only be reached through the list view. This is a known gap.

## 4. Hover dwell

- `core/dwell.ts`: the card opens after 140 ms on one target, and moving to another target before
  then restarts the wait. Once open it follows the pointer across targets at once, and it hides
  60 ms after the pointer leaves every target. Reduced motion, keyboard focus and touch peeks open
  it immediately.
- The canvas hover ring follows the card (it is drawn from `state.hover`), so the ring does not
  strobe either.

## 5. Canvas keyboard navigation

- The canvas is one tab stop (`tabindex=0`). It is `role="application"` with
  `aria-roledescription="code map"`, because it handles its own arrow keys. The list view remains
  the full screen-reader peer (`role=tree`). axe still reports 0 violations in both views.
- Arrows move spatially over header bands and non-micro files (`views/treemap/spatial.ts`). The
  score is `gap + 2 × orthogonal offset − shared-edge bonus`, and only targets wholly on the
  pressed side count. ArrowDown on a header enters its first child. Home and End jump to the
  first and last target in reading order.
- **Divergence:** Enter or Space on a file *selects* it (opens details), matching the list view,
  instead of opening its folder. Enter on a header opens the folder. One model in both views beats
  the doc's split.
- Focus shows a 2 px accent ring with a 1 px gap-colored halo on the overlay, plus the hover card
  anchored under the target. The polite live region speaks
  "src/main.ts, 770 lines, TypeScript, uncommitted", debounced by 150 ms. After a zoom, focus
  lands on the first target silently, because the zoom already announced the folder.
- A pointer press focuses the canvas without scrolling. The ring only shows after keyboard input.
- **Decision (2026-12-11, owner):** accepted as shipped, both the Enter/Space divergence and the
  `role="application"` canvas with the list as the screen-reader peer.

## 6. Touch

- Touch has no hover. A tap clicks; a 500 ms long-press (10 px slop) peeks the card above the
  finger and swallows the click that follows, so a peek never changes the selection.
  `touch-action: manipulation` and no callout or text selection on the canvas.
- **Not done:** growing directory header hit bands to 44 px for touch. A taller band would steal
  the first row of files under every header. Revisit with a touch-specific hit test that only
  grows into the gutter.
- **Decision (2026-12-11, owner):** deferred. Gutter-only 44 px header targets are not in 0.1.

## 7. Phone layout

- At 520 px and below, the controls take their own row and wrap, search flexes, and icon and
  segmented buttons grow to 32 px. Breadcrumb buttons are at least 24 px everywhere. Before this
  fix, Rescan, Save and Settings were clipped off-screen at 390 px. The new phone phase found it.
