# 2026-12-17 — Session replay on the map (`recap --open`)

Agent `r3-atlas`, branch `hexagon3/replay` (from `main` at `111a72e`). Decision:
`key_decisions/2026-12-17-session-replay.md`.

## Why

The hexagon review left one item "considered and not done": a replay of the session on the map.
`recap` says what a session touched; `recap --open` marks it all at once. Neither shows the
session *happening*, which is the product's own pitch ("watch your AI agent work") and the thing a
person who walked away cannot get from live mode. Real-problem and innovation axes move most with
it; the data was already parsed.

## What shipped

- `backend/src/session-timeline.ts` (new): `sessionTimeline` (Claude Code transcript → events in
  time order: successful edits with lines and the created flag, reads, searches with the files
  they listed or the folder they searched; sub-agents included; shell commands, failed calls and
  paths outside the folder left out, the latter counted), the cap (1,500 events: every edit, then
  reads and searches spread evenly; 64 paths per event), `gitTimeline` (`recap --git --since`: one
  mark per commit at its commit time, the uncommitted work last; no `--since` or no commits → no
  timeline and a reason), `caseMapper` (scan spelling in one lookup), `replayLine`.
- `types.ts`: `SessionTimeline`, `TimelineEvent`, `TimelineKind`. `store.ts`: `setReplay` /
  `replay(root)`. `companion.ts`: `replay` beside `snapshot` in the first `/api/atlas` reply (not
  on `rescan=1`). `index.ts`: builds it for `recap --open` and prints one line about it.
- Frontend: `core/replay.ts` (pure: rate, playhead with gap skip, steps, nearest mark, the marks
  at a position, labels, the cap note), `components/replay-bar.ts` (play/pause, 1×/4×/16×, a
  canvas track of marks under a native range input, time, the touch at the playhead as a button,
  "Live map"; keyboard: arrows step touch to touch, Page Up/Down a tenth, Home/End, Enter opens),
  `app/replay.ts` (clock, state, store glue). `AppState.replayHighlights` and
  `selectors.shownHighlights` let the view, legend, hover card and panel show the replay's marks;
  `source/http.ts` keeps the timeline from the first read (`Source.replay?()`). Styles in
  `style.css` (phone: the track gets its own row, 32 px buttons).
- `infra/scripts/replay-check.mjs` (new): browser check, see below.
- README recap section; STATUS row; this log; the decision record.

## Also on this branch (lead's audit, same files)

- Sub-agent transcripts carry no `toolUseResult`, so every sub-agent edit read "+0 −0". Edits
  now count from the call's input when the result has no patch: Edit `old_string` →
  `new_string` with the lines both share at either end set aside, MultiEdit summed, Write and
  NotebookEdit the lines written. A Write with no patch is a create unless the same path was read
  or edited earlier in the session (Claude Code refuses to Write an existing file it has not read).
- No transcript for the folder: the error now says how to recap from git for any agent (the CLI's
  `recap --git --since 2h`, the MCP tool's `from_git: true`).
- `mcp-app-check --render` (TripCanvas `scripts/app-check.mjs`, `843be20`) reported 8 string
  inputs without a size limit and a view that did not show an error result. Every string input now
  has a `maxLength` (paths 4096, notes 2000, session ids 64); an error result pushed after a map is
  drawn shows over the map for 8 s (it was a console warning only).

## Verified

Built and tested from a `/tmp` copy (load average 80–215 during the run).

- `bun run typecheck`: clean, backend and frontend.
- `session-replay.test.ts` **26/26**: event order (a sub-agent's touches fall in between, ties keep
  transcript order), what is left out (failed calls, shell commands, outside paths, counted),
  privacy (no prompt, thinking, result text, pattern, old/new string, content, patch line, token,
  absolute root in the JSON; only the known event keys), caps (every edit then evenly sampled
  reads, first and last kept; more edits than the cap; a 4,098-call session under 90 KB), git
  (no `--since`, a 100-file commit, a real repository with two commits and uncommitted work, no
  commits in the window), the playback model (rate, lookups, gap skip with hold, paused and playing
  marks, trail life per speed, the cap of lit files, notes, signature), and the transport (the
  first `/api/atlas` read carries it, a rescan does not, `HttpSource` makes one request). They
  fail on the old code (the modules did not exist).
- `session-recap.test.ts` +3 (sub-agent line counts, `textDiffCounts`, the git hint) and
  `e2e.test.ts` +1 (every string input bounded; an oversized path refused): fail on the old code.
- `infra/scripts/replay-check.mjs` **38/38** (headless Chrome via playwright-core, channel
  `chrome`, a fresh temporary profile): `recap --open` on a scratch repository and a synthetic
  transcript; the bar, its marks and speeds; Home and arrow keys land on the right touches, and the
  overlay's mark (found by its hue) is on the right tile (hover card names it): `docs/guide.md`
  read, `src/api/orders.ts` edit; at 1× the `web/cart.ts` edit arrives as a Changed pulse on its
  tile; 16× plays through and ends with Done marks and `package.json` as Issue; a click on the
  minute-6 mark opens `package.json`; Live map; reduced motion holds a paused mark still; axe 0
  serious/critical, light and dark; no request beyond `/`, `/api/atlas`, `/api/highlights`,
  `/api/preview`; 390×844 phone (DPR 3, touch): no sideways scroll, buttons ≥ 32 px, a tap on a
  mark opens `web/cart.ts`; no console error anywhere. One earlier run at load 215 took 43 s for the
  16× pass (frames seconds apart, each step capped at 100 ms); the cap is now 250 ms and the rerun
  took 5.7 s.
- Screenshots looked at (desktop 1280×800 and 390×844, light and dark: at rest, paused on an edit,
  playing, after a mark tap): marks land on the named tiles, the track reads at both widths, the
  phone keeps the map at 546 px.
- Existing browser suites on this build (own headless Chrome, temp profile): map **16/16**, views
  **45/45** (axe 0), interaction + phone **34/34**, first-run states **30/30**, `recap-check.mjs`
  **31/31** (30/31 on the first run: the live-mode line printed after the check read the output;
  passed on rerun). Live mode `ui-check-live.mjs` failed under load at a different step on each of
  three runs (a pulse, the reads leaving the legend, a Changed badge); `main` at `111a72e` failed
  it too on this machine at the same time (write → pulse median 3.9 s, then a timeout): file events
  under load, environmental, as noted before.
- `mcp-app-check --render`: before 17 pass, 2 warn, 1 skip; after **20 pass, 0 warn, 0 fail**.
- Bundle: 317.0 kB / 90.3 kB gzip on `main` → 329.6 kB / 94.4 kB gzip.
- Full suite (`bun test`, 45 files): **722 pass, 1 skip, 3 fail**; the 3 are real file-watch
  timeouts (`live-folders` new and renamed folder, 22–26 s; the live burst test at its 60 s cap),
  code this branch does not touch, as in the first hexagon pass. A run at load 150–215 had 17
  timeouts (bun's 5 s default) in CLI, e2e and watch tests; none failed on an assertion.

## Limits

- Claude Code transcripts and git only (as `recap`). Codex sessions are not parsed.
- One mark per tool result: an agent that writes a file with a shell command shows no edit mark
  for it (the recap's rule: commands are not attributed to files).
- Times are the transcript's; tool calls in parallel sub-agents interleave by their own clocks.
- Git marks are commit times, not edit times, and say nothing about reads.
- The replay hides live pulses while it is shown ("Live map" brings them back); the live chip and
  polling keep running.
- MCP hosts never get a timeline (`recap --open` is the companion page only).
