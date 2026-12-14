# Adaptive poll cadence, keyboard reach for small files, one paint per load

Status: decided 2026-12-11 (UI stream, loop 2). Extends `2026-12-11-interaction-extras.md`.

## 1. Source split

- `source/types.ts` holds the contract (`Source`, `ViewHint`, `FilePreview`, the listener types,
  `isSnapshot`). `source/mcp.ts` and `source/http.ts` each implement it. `source.ts` keeps only
  `createSource` and re-exports the types, so no importer changed.
- `boundaries.test.ts` enforces this: only `source/mcp.ts` may import the MCP SDK, neither
  transport may import the other, `types.ts` may import only types and capabilities, and every
  source module stays under 250 lines.

## 2. Adaptive poll cadence

- Rules in `app/poll-policy.ts`, all pure: `nextDelay(plan, failures, idlePolls)`,
  `activityKey(list)`, `nextIdlePolls`, `snapDelay`.
- **Easing.** Every four polls in a row that bring nothing new double the gap. The local page
  goes 2 s → 4 s → 8 s. Inside a host it goes 4 s → 8 s → 12 s; the cap is 3×, not 4×, so a
  highlight never waits more than 12 s for an agent's first touch after a long quiet spell.
- **What counts as new.** `activityKey` is the list length plus the newest `at`. Any new or
  re-touched highlight has a newer `at`, and clearing one changes the length, so no entry needs
  hashing. It is deliberately looser than the controller's render signature: a re-touch of the
  same file with the same kind does not redraw anything, but it still means the agent is active.
- **Snapping back.** A changed list, a pushed snapshot (every one, not only the first), a
  rescan, Retry and a visible tab or `online` return the poll to the base interval. So does user
  input on the page: `pointerdown`, `pointermove`, `keydown`, `wheel` and `focusin`, each a
  passive capture listener. An activity snap moves the next poll to one base interval after the
  previous poll, or to now if that time has already passed. It never postpones a poll that was
  already due sooner. `nudge()` returns at once when the poller is not eased, so pointer-rate
  events cost nothing.
- **Failures win.** While polls fail, the existing failure backoff (2×, 4×, then pause) runs and
  the idle streak resets. Activity does not cut a retry backoff short.
- **Health stays honest.** Idleness never changes the state, so an eased poller is still `live`.
  The chip's tooltip names the current gap ("Quiet: agent highlights refresh every 8 s, back to
  2 s on any activity."). The store's `liveCadenceMs` carries the gap, and the chip re-renders on
  a change in state or detail. Failure backoff shows as Reconnecting, never as a cadence.
- The poller takes injectable `timers`, `now` and `hidden`, so `poller.test.ts` drives the real
  loop on a virtual clock.

## 3. Small files by keyboard

Options considered:
- (a) Arrows land on the parent, then a key cycles through its hidden children.
- (b) A key jumps to the files in the list view.
- (c) A "small files" cluster target that Enter opens.

**Chosen: (c).** A headerless directory whose files are micro tiles gets one target: the
bounding box of those tiles. The target has `hit = { path: dir, kind: "dir", micro: true }`,
which is the same hit a mouse gets over those tiles. Enter opens the folder, which is also what a
click does. Inside the folder the files are direct children of the displayed directory, so the
existing rule already makes them ordinary targets. No new key, mode or focus jump is needed, and
mouse, keyboard and screen reader all get the same model.

- It is announced as "packages/p19/, small files, 3 files, Enter opens the folder". The card
  reads "Small files here (N files)".
- A directory that has a header gets no cluster, because its header already opens it.
- A bounding box could cover a readable sibling (a mixed strip of small and normal tiles). The
  arrow rule skips targets that are not wholly on the pressed side, so the sibling would be
  unreachable. In that case the cluster is the largest small tile on its own. A unit test asserts
  that no cluster overlaps another target, and that a breadth-first search with arrows reaches
  every target at four map sizes.
- Focus is keyed by `targetKey(hit)`, not the path, because a cluster and a header can share a
  path.
- Why not (a) or (b): (a) adds a mode, (b) moves focus out of the map, and both need new keys to
  learn and announce. Opening the folder is one keystroke and it is reversible (Backspace or
  Alt+Left).

Still unreachable: tiles under 0.6 px, which are not drawn and which the mouse cannot reach
either. The list view covers them, as before.

## 4. One paint per load

- The store subscription now runs `chrome.render` before the view. The stats line, breadcrumb,
  legend and banner change the stage's height. Before this change the map was painted at the
  stale height and the ResizeObserver then painted it again, which showed as a visible jump.
- ResizeObserver callbacks now call the optional `View.resize(props)`. The treemap repaints only
  when the host size differs from its last paint. Views without `resize` still get `render`.
- A structural render drops a repaint that was queued earlier in the same frame, since it reads
  the same theme and size. This removed the occasional second paint at 1× CPU, when the initial
  theme write's MutationObserver repaint landed after the snapshot.
- `input.relayout()` no longer builds the navigation targets until the map has been keyboard
  focused.
