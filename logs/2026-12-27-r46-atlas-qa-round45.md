# Round 45 — independent adversarial QA sweep (2026-12-27, branch `r46/atlas-qa-round45`)

Task: adversarial QA of Vibe Atlas after round 44 (`b01f2e0`, no round-45 QA had run): the recent
areas — `digest`, `compare-sessions`, the heatmap CLI, sessions listing/indexing, pack-check and
the multi-agent adapters — probed for date/timezone handling (local midnight vs UTC, month/year
boundaries), session parsing edge cases, digest determinism, CLI flags (`--days`, `--json`), error
paths, and empty / huge / malformed inputs. Two real product bugs were found and fixed with
regression tests; both are in the MCP server / sessions listing path, not in the report builders.

## Bugs found and fixed

### 1. MCP session tools resolved a relative `path` against the server process's cwd, not the workspace root (`backend/src/server.ts`)

Every session tool (`session_recap`, `session_timeline`, `file_history`, `session_stats`,
`session_digest`, `agent_overlaps`, `compare_folders`, `top_commands`, `compare_agents`,
`activity_heatmap`) built its `roots` array as `[path, realRoot]` — the `path` argument as typed.
`store.resolveDir(path)` resolves a relative path against the **workspace root**, and the schema
(`PATH_DESCRIPTION`) promises "relative to the workspace root or absolute", but the finders
(`findSessions`, `listSessions`) call `path.resolve` on each root, which resolves against
`process.cwd()`. When an MCP host starts the server with a cwd that differs from `--root` (the
usual `VIBE_ATLAS_ROOT` / `--root` setup), `path: "sub"` read the transcripts of **both**
`<root>/sub` and `<cwd>/sub`; likewise `./sub` was turned into `---sub` for Claude Code's project
folder name.

Reproduced before the fix (cache copy, built `b01f2e0`, `--stdio --root A`, spawned with cwd `B`;
a Codex rollout in `A/sub` and one in `B/sub`): `session_digest { path: "sub", days: 7 }` returned
**2 sessions over 1 day** ("Codex: 2 sessions") instead of 1; `session_stats { path: "sub" }` the
same. After the fix: 1 session for `path: "sub"` and `"./sub"`, 1 for the root call.

Fix: one shared helper, `sessionRoots(base, input, root)` (`backend/src/server.ts:79`), returns
the folder as given resolved against `store.base` (`path.resolve(base, input)`) and the real path
from `resolveDir` (transcripts can be filed under either spelling when one is a symlink, and the
first is what row paths are relative to). All nine handlers use it (`server.ts:303, 348, 433, 478,
516, 558, 651, 700, 738`). `compare_folders` (`server.ts:602-620`) now also passes both the given
folder and the real path to `findSessions`/`listSessions` (it passed only the realpath before, so
a transcript filed under a symlink's path was missed; the CLI already tried both).

### 2. `sessions` renumbered rows after skipping an unreadable transcript, so `recap <n>` picked a different session (`backend/src/session-list.ts`)

`listSessions` drops a transcript it cannot read and renumbered the remaining rows from 1
(`sessionRow(i + 1, …)` over the filtered `loaded` array). `SessionRow.index` is documented as
"1-based position in the folder's sessions, newest first: what `recap <n>` takes"
(`backend/src/types.ts:166`), and `pickSession` picks `sessions[Number(n) - 1]` from the raw
`findSessions` list, which still includes the unreadable session. With the newest transcript
unreadable (chmod 000), `sessions` showed the next one as `#1`, while `recap 1` read the
unreadable file and failed with raw `EACCES: permission denied, open …`; the row shown as `#1`
was only reachable by its id. (Same for `compare <n>`, `export <n>`, `compare-sessions --folder
<n>` and `session_recap` with a number.)

Reproduced before the fix (built `b01f2e0`, two Claude sessions, newest `chmod 000`): `sessions`
printed row `#1` (the readable older session) plus "1 session could not be read and was skipped";
`recap 1` printed `vibe-atlas: EACCES: permission denied, open '…/newer222.jsonl'`.

Fix: the pool keeps each picked session's position, and the row gets `index = position + 1`
before the unreadable entries are filtered out (`backend/src/session-list.ts:443-468`), so a
skipped transcript leaves a gap in the numbers and the numbers shown are the ones `pickSession`
resolves. After the fix: `sessions` shows `#2` for the readable session, `recap 2` recaps it, and
the "1 session could not be read and was skipped." note explains the gap. The already-pinned
case (readable session first) is unchanged (`rows[0].index === 1`); the test name in
`backend/tests/session-parsers-hardening.test.ts:292` was updated to say "keeps each remaining
row's position in the folder", and `README.md`'s "Pick one" bullet now says so too.

## Test changes

- New `backend/tests/r45-qa.test.ts` (4 tests, 21 `expect()` calls):
  - `listSessions` keeps positions with an unreadable first session (`[[2,"mid"],[3,"old"]]`) and
    `pickSession` `"2"` / `"3"` pick the same sessions; the limit case keeps position 2;
  - `sessionRoots` unit cases (relative, `./`, `.`, undefined, absolute);
  - a real stdio MCP server (`--stdio --root A`, spawned with cwd `B`, isolated temp HOME) whose
    `session_digest` with `path: "sub"`, `"./sub"` and no path counts only A's sessions.
  - Failing-first: with the pre-fix `server.ts` / `session-list.ts` (restored in the cache copy
    only), `bun test tests/r45-qa.test.ts` gave **0 pass / 4 fail** (the MCP test showed
    "2 sessions over 1 day by 1 agent"); after the fix 4/4. Re-run on the final tree (load
    average ~128): 4 pass / 0 fail, 21 expects, 1.46 s.
- `backend/tests/session-parsers-hardening.test.ts`: test title only (same assertions).

## Probed, no bug found (already held)

- **Timezone / local-day boundaries** (in-process builders, one process per `TZ`): a session at
  `2026-12-26T10:01:00Z` (and a year-boundary one at `2026-12-31T10:01:00Z`) through
  `buildDigest`, `buildWeekly`, `buildHeatmap`: UTC → 2026-12-26 10:01 (Sat, weekday 5);
  Pacific/Kiritimati (+14) → 2026-12-27 00:01 (Sun, weekday 6; year case 2027-01-01 00:01, Fri 4);
  Pacific/Niue (−11) → 2026-12-25 23:01 (Fri, weekday 4; year case 2026-12-30 23:01, Wed 2);
  Asia/Tokyo (+9) → 19:01; America/New_York (−5) → 05:01. Window comparisons (`end >= cutoff &&
  start <= now`) are identical in `digest`, `stats`, `timeline`, `weekly`, `heatmap`, `files`,
  `commands`, `overlaps`, `agent-report`; totals agree across builders on a boundary fixture
  (`end == cutoff`, `start > now`, zero-length and future rows).
- **Builder fuzz** (2,000 random contract-valid row sets, hostile titles/paths/commands with CR,
  LF, backticks, pipes, NUL, emoji, 300-char names, missing optional fields, start/end absent):
  `digestText`/`digestMarkdown`/`digestHtml`, `weeklyText`/`weeklyMarkdown`/`weeklyHtml`,
  `heatmapText`/`heatmapLegend`, `overlapsText`: **0** throws and **0** `NaN` / `undefined` /
  `Infinity` in the outputs.
- **Digest determinism**: 200 shuffles of a 12-session row set gave identical `buildDigest` JSON
  (ignoring `ms`), identical day/session/file/top-file order; only rows tied on `(id, start, end)`
  follow input order (two sessions with the same id in one folder cannot happen).
- **CLI flags and error paths**: `--days` 0/`x`/`+5`/`1e2`/missing, `--limit` 0 / huge (> 2^53),
  `--json` with `--html`/`--md` on digest/report/search/timeline/weekly, `--csv` with `--json` /
  `--prompts`, `--folder` / `--min-agents` / `--open` on the wrong commands, unknown command and
  unknown option: all exit 2 with the usage message and no stack trace.
- **`pack-check.mjs`**: 21/21 (see Gates).
- **`compare-sessions`**: same id twice, missing times (`timeMs: null`), boundary-touching spans
  (`timeMs: 0`), unknown id / short prefix / ambiguous id errors — unchanged and passing.

## Left as is (pre-existing / out of scope)

- `search_sessions` (MCP) still passes only `store.resolveDir(path)` (the real path) to
  `searchSessions`, so with `path` being a symlink a transcript filed under the symlink's spelling
  is missed; the CLI `search --folder` tries both spellings. Same family as fix 1; not changed
  here (no test or doc pins it either way).
- `sessions --json` and the sessions table print the agent's own title without home-folder
  scrubbing (`scrub` is applied in digest/report/timeline/search/CSV); that is the documented
  design for `sessions` ("secrets masked, cut to 60 characters"), not a regression.
- `digest`/`report`/`weekly` footers print the UTC date of `to` (round 44 noted it as cosmetic).
- No `CHANGELOG.md` exists in this repository (the round-43 docs log recorded the same), so there
  is no changelog line to add.

## Gates (cache copy `~/.cache/vibe-r13/r46-atlas-qa-round45`, `nice -n 19`, temp HOME/XDG)

- Build (`bun run build`, clean): Vite `dist/index.html` **343.84 kB, 98.46 kB gzip**; backend
  `dist/index.js` **3.86 MB**; `ui://` `dist/ui/atlas.html` **335.8 KB**.
- Typecheck (`bun run typecheck`, backend + frontend): exit 0, no output.
- Backend suite (temp `HOME`/`XDG_*`; the shared machine's load average in brackets):
  - **Run A**, right after the fixes, `bun run --cwd backend test` [18–56]: **2,365 pass / 2
    skip / 0 fail** across **125 files** (2,367 tests, 34,612 `expect()` calls, 93.14 s). The
    README edit landed after this run began and is covered by Run B.
  - Baseline on `b01f2e0` before any edit [low]: 2,361 pass / 2 skip / 0 fail across 124 files
    (2,363 tests, 34,591 `expect()` calls, 88.16 s) — the +4 tests / +21 expects / +1 file are
    `r45-qa.test.ts`.
  - **Run B**, same command on the same code plus the README edit, while other jobs on the
    shared machine pushed the load to [98–158], 386 s: **2,364 pass / 2 skip / 1 fail** —
    `test-lines-from-git.test.ts` "a skip added with sed (uncommitted) and an assertion removed
    with sed then committed: look, with counts" hit bun's 5 s default at 5,003 ms (a git-heavy
    in-process test; no assertion failed). That file alone, rerun right after under the same
    load: **5 pass / 0 fail in 1.76 s**.
  - **Run C**, final tree (fixes, README, `r45-qa.test.ts` env edit, this log and STATUS), same
    suite in `backend/` with `--timeout=60000` (only the 5 s per-test default raised, because the
    shared machine stayed at load [110–225]; a plain run waited for load < 60 in a loop, never
    reached it): **2,365 pass / 2 skip / 0 fail** across **125 files** (2,367 tests, 34,612
    `expect()` calls, 246.62 s) — the same counts as Run A.
  - `r45-qa.test.ts` alone on the final tree [~128]: 4 pass / 0 fail, 21 `expect()` calls, 1.46 s.
  - The two skips in the cache copy are the Linux-only inotify watch test and
    `recap-action-readme.test.ts`'s LF `.gitattributes` test (no `.git` in the cache copy).
- `node infra/scripts/pack-check.mjs`: **21/21 checks passed** (17 tools, 15 listed to the model).
- Failing-first check on the new file (pre-fix sources in the cache copy): 0 pass / 4 fail.

## Files

- `backend/src/server.ts` — `sessionRoots` helper; all ten session tools use it; `compare_folders`
  reads both the given folder and its real path.
- `backend/src/session-list.ts` — `listSessions` keeps each row's picked position as `index`.
- `backend/tests/r45-qa.test.ts` — new, 4 tests.
- `backend/tests/session-parsers-hardening.test.ts` — test title updated (same assertions).
- `README.md` — "Pick one" bullet: skipped transcripts leave a gap in the numbers.
- `logs/2026-12-27-r46-atlas-qa-round45.md` (this file), `STATUS.md` — Updated line and iteration
  log entry.
