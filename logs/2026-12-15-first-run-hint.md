# 2026-12-15 — First-run hint and a short `highlight_files` reply

Branch `ux/first-run-hint` (from `main` at `a9949d4`). Two items the new-user pass recommended
(`reviews/2026-12-15-new-user-pass.md`, rows 11 and 15).

## 1. First-run hint

A newcomer opens the link and sees a still map with a green Live dot. Nothing says it is waiting.

- The companion sends `X-Atlas-Live: events | poll | off` on `/api/atlas` and `/api/highlights`
  once the watcher has started (`backend/src/companion.ts`, wired in `index.ts`). A header, not a
  body field: both replies are ETag-cached, and a 304 carries headers but reuses the old body.
  No new request.
- `HttpSource.liveWatcher()` reads it. The MCP source has no such method, so an inline view never
  shows the hint.
- `app/live.ts`: `firstRunHint(watcher, pulsed)` gives "Live: edits in this folder will light
  up here." while the watcher is `events` or `poll` and no pulse (a `changed` file or a hook read)
  has been seen in this tab. It is set with the first map (same frame, the map does not jump) and
  after each poll. Once a pulse is seen it never comes back in that tab.
- It is one more line in the existing note bar (`components/notice.ts`, same dismiss button).
  A pause reason replaces it. An empty map gets none: its stage message already says why, and the
  states suite checks there is no bar on top of it.

## 2. `highlight_files` reply

It returned the whole `show_atlas` summary on every call. Now: what this call marked (newest
first, at most 8, notes cut to 80 characters, "…and N more"), how many highlights the map holds,
the browser link, and "call show_atlas" for the summary. `structuredContent` keeps `root` and
`view` (the view needs both: `root` to read the map when a host strips `_meta`); `_meta.atlas`
and `atlasRev` are unchanged. `show_atlas` is unchanged.

Token estimates (UTF-8 bytes / 3, as in `token-budget.test.ts`), before → after:

| Call | mini-repo | this repo | budget fixture |
|---|---|---|---|
| 1 file, no note | 207 → 75 | 325 → 82 | — |
| 1 file, short note | 229 → 101 | 348 → 103 | 1,082 → 188 |
| 5 files, short notes | 324 → 174 | 460 → 193 | — |
| 100 files, 280-char notes | 421 → 290 | 690 → 444 | 1,082 → 641 |
| clear | 191 → 69 | 305 → 71 | — |

Structured content: one file on this repo 647 → 95. The budget fixture's long browser link is
about 50 tokens of its 188.

## Tests

- `backend/tests/first-run-hint.test.ts` (new, 13): the hint with and without a watcher, `off`,
  unknown values, after a pulse, a tab opened after changes, an older server (no header) and an MCP
  source (no method); the note-bar lines and redraw plan; `createLive` end to end with a fake
  source; the real companion's header on 200 and 304 replies, absent without live mode.
- `token-budget.test.ts`: the summary-cap test now measures `show_atlas`; a new test holds
  `highlight_files` to ≤230 / ≤270 tokens for one file and ≤770 / ≤900 for the largest call, and
  checks the reply names the file, points at `show_atlas`, has no hotspots or languages, keeps
  `root` and `view`, and the view still gets all 200 highlights. Fails on `main` (1,082 > 230).
- `insights.test.ts`: the reply text, the "…and N more" line, the clear reply.
- `ui-check-live.mjs`: the hint appears, goes after the first pulse; none with `--no-live` (39/39).
- `ui-check.mjs`: dismisses the note (it clicks fixed map points) and checks dismissing works (16/16).
- Two hooks hit bun's 5 s default at a load average of 50–65 (`perf.test.ts` setup writing 3,000
  files, `token-budget.test.ts` cleanup 3.7 s); `perf.test.ts` failed the same way on `main`.
  Both hooks got longer timeouts; the timed assertions are unchanged.

## Gate (from a `/tmp` copy, bun 1.3.14, Node 20.19.4, load average 45–65)

- `bun run typecheck` clean; `bun run build` green (UI 309.4 KB).
- `bun test`: **620 pass, 1 skip, 0 fail**, 44 files.
- Browser, own headless Chrome on CDP 9471: map **16/16**, views/settings **45/45** (axe),
  interaction + phone **34/34**, first-run states **30/30**, live **39/39** (write → pulse median
  193 ms).
- Inline host (`host-check.mjs`, `--http --allow-origin` with the token): 6/6, 6/6 stripped,
  13/13 bridge, 11/11 parallel, 16/16 cadence, 17/17 cadence stripped.
- CI run 49406585564 on PR #11: Ubuntu Node 20 and 24 **619 pass, 1 skip**, Windows **608 pass,
  12 skip**, quickstart pass; all green.
