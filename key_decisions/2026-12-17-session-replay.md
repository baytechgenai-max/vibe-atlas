# 2026-12-17 — Session replay on the map

Status: decided by Claude (hexagon round 3) for the owner; review pending.

## Context

`recap` answers "what did the agent touch while I was away" as a list, and `recap --open` marks
the edits on the map all at once. The review of the first hexagon pass left one thing undone: a
replay you can watch and scrub (`reviews/2026-12-17-hexagon.md`, "Considered and not done").
Seeing the session happen again, in order, on the map is the strongest form of the product's
pitch ("watch your AI agent work"), and it is the first thing a person who walked away can use
without having had the tab open.

## Decision

1. **A timeline under the map, only for `recap --open`.** `backend/src/session-timeline.ts`
   turns the parsed session into events in time order (successful edits, reads and searches
   inside the folder; one mark per tool result). It travels once, as `replay` beside `snapshot`
   in the first `/api/atlas` reply (not on rescans), so the tab makes no new request; MCP hosts
   and plain `open` never get one, and the bar does not appear there.
2. **The map replays with the existing look, nothing new to learn.** At a position the map shows
   every file edited so far as Done (Issue when the recap flags it), and the touches of the last
   few seconds on top: while playing they arrive and fade as live-mode pulses (edits Changed cyan,
   reads and searches the hook's reading blue) and stay lit for a whole pulse at 1×, 3 s at 4×,
   1.5 s at 16× (so a fast replay settles into its edited files instead of glowing all at once);
   paused, only the touch at the playhead holds still as Editing/Reading, so a scrubbed moment is
   readable. The pure rules are in `frontend/src/core/replay.ts`; the bar
   is an isolated component (`components/replay-bar.ts`, props in, events out); the clock and the
   store glue are in `app/replay.ts`. The view draws `replayHighlights` instead of the live list
   while the replay is shown (`selectors.shownHighlights`); views and components were not changed.
3. **Time is compressed.** 1× plays any session in at most a minute (a shorter one in real time),
   4× and 16× faster; a stretch with nothing in it (the agent waiting on a person) is skipped to
   0.3 s before the next touch once the last touch has had 1.2 s on screen, while the scrubber
   keeps real time positions.
4. **Size cap: 1,500 events, said in the bar.** Every edit first (spread evenly if there are
   more), then reads and searches spread evenly over the session. At most 64 paths per event.
   About 60 KB of JSON at the cap (tested under 90 KB).
5. **Privacy as for the recap:** relative paths, times, line counts, the created flag. No prompt,
   command, search pattern, tool output or file content; paths outside the folder only counted.
   Shell commands are not on the timeline (they cannot be tied to files, and their text can hold
   secrets).
6. **`recap --git`: commit-level marks with `--since`, otherwise no timeline.** Git keeps a time
   per commit, not per edit, and nothing about reads. With `--since` each commit since then is one
   mark at its commit time with its files, and the uncommitted work is a last mark at "now"; the
   bar says "From git: one mark per commit". Without `--since` (or with no commits in the window)
   there is nothing in time to replay, and `recap --open` prints why instead of showing a bar
   with one mark.
7. **Reduced motion:** no flash, ripple or beat; marks appear and leave stepwise while playing and
   hold still when paused. Playback itself stays available: it is started by the person.
8. **Phones:** at 390 px the track takes its own row; buttons are at least 32 px; tapping near a
   mark (12 px reach on touch, 6 px with a mouse) opens it.

## Alternatives not taken

- Reusing the web demo's scripted replay (`infra/web-demo/replay.mjs`): it replays by swapping the
  server's highlight list through a fetch shim; the recap replay must run inside the real view with
  live polling alongside, so it is a view-side overlay of marks instead.
- A server-side replay over `/api/highlights`: would need a clock and a session per tab on the
  server and new requests; the data is small enough to send once.
- Showing replay marks and live pulses at the same time: two meanings of the same cyan; the live
  chip keeps running, and "Live map" returns to live pulses in one click.
- Hiding the git timeline altogether: commits since `--since` are real, ordered evidence and the
  only one any agent leaves; one mark per commit is honest if labeled.
