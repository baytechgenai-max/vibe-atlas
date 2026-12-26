# Round 39 — QA of the README against the code (2026-12-26/27, branch `r39/atlas-qa-docs`)

Task: verify `README.md` (2,088 lines) claims against the code — the command list, flags, counts and
examples — run the repo checks (`infra/scripts/pack-check.mjs` etc.), fix stale items and broken
examples. Docs and examples only; no code changes.

## What was checked

- `README.md` against `backend/src/cli.ts`: `HELP`, `parseArgs` (which commands and flags are
  accepted, their defaults and the exact refusal messages), and the `setup --write` list.
- `backend/src/server.ts`: the 17 MCP tool names, input schemas and descriptions against the MCP
  tools table and the MCP paragraph; `code/dsh-plugin/` against the 15 dsh tools.
- `backend/src/doctor.ts`, `agent-list.ts`, `setup.ts`, `setup-write.ts`, `session-list.ts`,
  `session-search.ts`, `session-review.ts`, `session-compare.ts`, `activity-*.ts`,
  `export-doc.ts`, `scanner.ts`, `store.ts`, `poll-policy.ts` and the frontend URL params:
  paths, default constants, JSON key sets, quoted messages and counts (36 agents, 17 tools,
  4,000 files, 24 pulses, 25 sessions / 25 MB search limits, 1,500 replay touches, 64 KB / 400
  chars previews, 512 KB line-count cap, 90-day churn, 4 → 12 s poll cadence, 15 s gated polls).
- `.github/workflows/ci.yml`, `action.yml` and `package.json` against the CI, Action and
  Development sections; every relative link and asset in the README exists; the action SHA pinned
  in the README (`6624ca7`) is the newest commit that touched `action.yml`.
- Every `node <clone>/backend/dist/index.js ...` example in the README (76 lines) was run in a
  scratch git project with a scratch HOME (no real agent folder was read), and the CLI was run
  against the built bundle for the commands that take no transcripts.

## Fixed in `README.md`

1. **Broken `compare` examples** (three lines: the command block in "Browse…", and the two
   examples in "Compare two sessions"). `compare . 1 2` and `compare . aaaa1111 bbbb2222 --json`
   fail with `vibe-atlas: unexpected argument 2.` / `unexpected argument bbbb2222.`: `compare`
   takes `<A> <B>` and `--folder <dir>` (HELP: `compare <A> <B> [--folder <dir>] [--json]`),
   not a positional folder. Now `compare 1 2 --folder .` and
   `compare aaaa1111 bbbb2222 --folder . --json`.
2. **`reasonix` missing from three lists**: `setup --write <agent>` (37 agents accepted:
   `WRITE_AGENTS` + `aider`; the README listed 36) and both `--agent claude|...` lists
   (`claude-code`, `sessions`), while the parser accepts `--agent reasonix` and the error list
   names it. Added after `janus`.
3. **Janus missing from the recap agent table** ("Which agents `recap` reads": 35 rows for 36
   agents), from the titles bullet (it uses the pi engine's `session_info` name) and from the
   bold list of agents `recap` reads; **Reasonix** was also missing from that bold list.
4. **"Claude Code and Codex" wording**: the quick-start recap note ("read Claude Code's and
   Codex's transcripts") and the `sessions` intro ("lists every Claude Code and Codex session")
   were stale since the other readers were added.
5. **Windows CI**: the Verification paragraph said the release rehearsal runs on Ubuntu and macOS
   only, and Known gaps said the release rehearsal "has not been run" on Windows. `ci.yml`'s
   `windows` job has run `pack-check.mjs` and `git-install-check.mjs` since commit `0f43ff4`.
   Both sentences now say so (browser checks, inline-host checks and a real Windows desktop remain
   not run).
6. **npx bundle size**: "(3.4 MB, no dependencies)" → "(3.9 MB, no dependencies)": the installed
   bundle is `dist/index.js` 3,796,790 bytes + `dist/ui/atlas.html` 341,536 bytes = 3.95 MiB
   (the packed tarball is 921 KB).
7. **`--no-app-tools`** was in `HELP` and the dsh plugin but not in the README; added next to
   `--no-companion` / `--live`.

## Fixed in `backend/README.md` (packed into the npm tarball)

- Tools table listed 5 tools; now all 17 (15 model, 2 view-only).
- "tested only in our own MCP Apps test host … not yet in a real host" → the robot runs in MCP
  Inspector and Open WebUI (`docs/HOST_RUNS.md`), still not Claude, ChatGPT or VS Code.
- "~600 KB tarball" → "~920 KB tarball" (`pack-check.mjs`: 921 KB packed, 5 files).

## Found, not fixed (code, outside the docs-only scope)

1. **`vibe-atlas export ...` falls through to the stdio MCP server** after printing / writing its
   output. `backend/src/index.ts`: the `if (args.command === "export") { ... }` block has no
   `return;` at its end (it was the last block of `main()` in `54077c2`; when `digest` was added
   after it in `ba3b014` no return was added). Observed on the built CLI:
   `export --folder . --html out.html` prints its `Wrote …` line and then
   `vibe-atlas 0.1.0 ready on stdio (root: …)`, and with an open stdin it keeps running as an
   MCP server (in a terminal it would not return); `export --json` prints the ready line on
   stderr before the JSON. The full suite passes (2,176 pass) because the tests close stdin. A
   one-line `return;` at the end of the export block fixes it.
2. **`HELP`'s two `--agent` lists omit `reasonix`** (`backend/src/cli.ts` lines under `recap` and
   `sessions`), although `parseArgs` accepts it and its own error message names it. The server
   tool descriptions include Reasonix everywhere.
3. **`setup`'s Factory Droid line** (`backend/src/setup.ts`): prints
   `written to ~/.factory/mcp.json, $FACTORY_HOME_OVERRIDE/mcp.json when set`, but
   `setup --write droid` writes `$FACTORY_HOME_OVERRIDE/.factory/mcp.json` (confirmed with a
   scratch `FACTORY_HOME_OVERRIDE`; `droidHomeFor` and the README table are right). Should read
   `$FACTORY_HOME_OVERRIDE/.factory/mcp.json`.

Minor, left as is: the README "How it is built" component list omits `replay-bar` and
`sessions-picker` (and some `app/` modules). In the titles bullet, Cursor and Amazon Q are named in
their own sentences ("Cursor's transcripts carry no title", "Amazon Q's first prompt").

## Not checked

- CI (Ubuntu/macOS/Windows), the browser suites, host checks, consent check, dsh check, the web
  demo check and `quickstart-check.mjs` (needs `npm ci` and a build in a checkout) were not rerun.
  `quickstart-check.mjs --list` still finds its four README commands.
- `git-install-check.mjs` needs network and a pushed commit; not run.
- The long per-agent "what `recap` knows" prose (rows 1391-1426 and the bullets after) was
  spot-checked against the readers, not re-derived from each upstream tool.

## Gates (from `~/.cache/vibe-r13/r39-atlas-qa-docs`, 2026-12-26 23:20 – 2026-12-27 00:40)

The shared heavy queue was tried first (`sh ~/.cache/vibe-r13/heavy.sh atlas bun run build`): it
waited 29 minutes without starting (load stayed 100–153, 61 `heavy.sh` jobs machine-wide), so it
was stopped and the steps were run directly at `nice -n 19` in the cache copy, as rounds 21 and 28
did. The machine stayed under load 100–150 throughout.

- `bun run build`: ok. Frontend Vite: `dist/index.html` 341.54 kB, gzip 97.79 kB (4.20 s);
  backend: 346 modules, `dist/index.js` 3.80 MB, UI copied `dist/ui/atlas.html` 333.5 KB.
- `bun run typecheck` (backend + frontend `tsc --noEmit`): clean.
- `cd backend && bun test`: **2,176 pass / 2 skip / 0 fail**, 31,346 `expect()` calls, 2,178 tests
  across 115 files (1,582.72 s).
- `node infra/scripts/pack-check.mjs`: **21/21 checks passed** (re-run after the README edits;
  server tarball 921 KB, 5 files; dsh plugin 9.0 KB, 8 files; tools/list: seventeen tools).
- `node infra/scripts/recap-check.mjs` (no CDP port): **286/286 checks passed**.
- `backend/tests/recap-action-readme.test.ts` re-run after the README edits (in the cache copy,
  no `.git` there so the pinned-commit case skips): 2 pass / 1 skip / 0 fail; the pinned commit
  `6624ca7` is the newest commit touching `action.yml`, so its inputs match.
- Probes with the built CLI / `bun backend/src/index.ts` in scratch HOMEs: `--agent reasonix`
  accepted; `agents` reports 36 agents; `doctor` checks 36 configs; the corrected `compare`
  examples parse; the README's quoted refusal messages for `search`/`digest`/`report` with
  `--json --html` match; the `--agent` error message lists reasonix.

## Left for the lead

- The three code findings above (1 is user-visible for `export`, which the README sells).
- `STATUS.md`: added the round-39 row, refreshed the Build and Unit / e2e rows from this run,
  and added a dated Iteration log entry; the older at-a-glance rows (Windows counts, etc.) were
  not refreshed.
