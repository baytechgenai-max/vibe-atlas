# 2026-12-15 — New-user pass on the from-clone quick start

Agent `atlas-newuser`, branch `ux/new-user` (from `main` at `c457416`). Findings and the friction
table: `reviews/2026-12-15-new-user-pass.md`.

## What changed

- `backend/src/store.ts`: `AtlasStore.create` turns a missing root into "Directory not found: <path>.
  Check the path; a relative one starts from the current directory." (was Node's raw `ENOENT ...
  realpath`), and an unreadable one into the existing permission message.
- `backend/src/cli.ts`: `vibe-atlas help` = `--help`. Help says `open` defaults to the current
  directory, prints a private link and stops with Ctrl+C, and that `--http` defaults to port 3001.
- `backend/src/companion.ts`: `Companion.portTaken` (the preferred port, when it was in use) and
  `openHints()`, the lines `open` prints under its link: what the `t=` token is, and the port note.
- `backend/src/index.ts`: `open` prints those hints, and "Stopped." on Ctrl+C / SIGTERM.
- `frontend/src/components/legend.ts`: `moreLanguages()` counts languages present in the shown
  folder, not the scanner's language table ("+32 more languages" under a TypeScript-only folder).
- `frontend/src/app/poll.ts`, `live.ts`, `store.ts`, `chrome-plan.ts`, `chrome.ts`: a pause now
  carries the last poll's error into the existing note bar (`AppState.liveIssue`, optional), so an
  old tab after a restart says "Live updates paused. This link has expired. Reopen the link printed
  by vibe-atlas." instead of a Retry that can never work. Cleared when polling restarts.
- `frontend/src/components/stats.ts`: "· not a git repo" in the stats line outside git.
- README: clone step in words before the quickstart block (block unchanged, still runnable), quote
  paths with spaces, the map waits for changes, Ctrl+C, the token and restarts, a second `open`,
  from-clone `command`/`args` for the JSON/TOML clients, panel prompts are chat-host only.

## Tests (each fails on `main`)

- `backend/tests/legend.test.ts` (new, 2 tests): one-language folder leaves nothing out; counts
  only present languages beyond the chips. On `main`: import fails.
- `backend/tests/cli.test.ts`: `help` and `help open` set `help`. On `main`: "unknown command help".
- `backend/tests/e2e.test.ts`: the built CLI's missing-path message for `scan` and `open` (no
  "ENOENT"); `help` prints the same as `--help`; the companion's port fallback reports `portTaken`
  and `openHints` names both ports, and the normal start has no port note but the token line.
  On `main`: `openHints` import fails.
- `backend/tests/poller.test.ts`: a pause carries the last error ("This link has expired..."),
  other health changes carry none; `pausedNote`. On `main`: `pausedNote` import fails.
- `backend/tests/chrome-plan.test.ts`: a pause reason redraws the note bar (also without a
  snapshot). On `main`: 3 fail (no `notice` flag).
- `backend/tests/scan-notes.test.ts`: "not a git repo" in the stats line. On `main`: fails.

## Gate (from a `/tmp` rsync copy of the branch, bun 1.3.14, Node 20.19.4, load average 45–51)

- `bun install --frozen-lockfile`, `bun run typecheck` clean, `bun run build` green (UI 308.9 KB).
- `bun test`: **604 pass, 1 skip, 0 fail**, 43 files (47.5 s); first commit alone 602 / 1.
- Browser suites, own headless Chrome on CDP 9391 (final build): map **15/15**, views/settings
  **45/45** (axe), interaction + phone **34/34**, first-run states **30/30**, live **36/36**.
  Inline host (`host-check.mjs`) not rerun: the MCP source path is unchanged except the health
  callback's extra argument.
- `node infra/scripts/quickstart-check.mjs`: 3 README commands and 2 checks passed.
- CI run 49398825110 on PR #10 (`cd787a8`): Ubuntu Node 20 and 24 **603 pass, 1 skip**, Windows
  **592 pass, 12 skip**, quickstart pass; all green (run 49396744114 on `61ad1e6` green too).
- Manual: missing path, `help`, two `open`s on one folder (second prints the port note), Ctrl+C
  prints "Stopped.", non-git legend shows "TypeScript" only, hono "+2 more languages".

## Not done (recommendations in the review)

A first-run "waiting for changes" note, lockfile sizing, a shorter `highlight_files` reply, a
stable link across restarts (needs a security decision: today the token is per process).
