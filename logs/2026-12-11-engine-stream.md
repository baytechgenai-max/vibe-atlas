# Engine/host stream

Date: 2026-12-11 · Stream: engine/host (backend/src, backend tests, code/, infra/) · Runs alongside
the atlas-ui stream. `frontend/` was not edited.

## 1. Keyed view hints, end to end (PROGRESS open issue 1, roadmap 2)

**Harness.** `infra/host-check/src/main.ts` gained `mode=parallel`. It mounts two views, gives each
its own tool-call id in `McpUiHostContext.toolInfo.id` (ext-apps 2.0.4,
`spec.types.d.ts:225`) and sends both tool inputs first (`view: "review"` and `view: "onboarding"`).
It then runs both `show_atlas` calls at once and delivers the results in reverse order. Presets
travel only in the tool input (the server echoes `colorBy`, not the preset), so a swapped or lost
hint shows up in the DOM. `echo_id=1` also stamps `_meta.toolInfo.id` on each result.

**Driver.** `infra/scripts/host-check.mjs` reads each view's DOM. Chrome puts sandboxed iframes in
their own process, so `Page.getFrameTree` shows no children. The driver uses
`Target.setAutoAttach({flatten:true})`, maps each `<iframe name>` to its OOPIF session through
`DOM.describeNode().frameId`, and evaluates the pressed `[data-color]` button and `#set-animate`
there. It now closes its tab at the end. Leftover harness tabs each hold a Streamable HTTP stream,
and Chrome's six-connections-per-host limit made the next run hang at "connecting…" (seen on the
fourth run).

**Results** (ports 4421 static, 4422 MCP, CDP 9421; fixture `data/fixtures/mini-repo`):

| Run | Result |
|---|---|
| single | 6/6 |
| `strip_meta=1` | 6/6 |
| `mode=parallel` | **11/11**: A shows churn + animate, B shows language + no animate |
| `mode=parallel&strip_meta=1` | **11/11** |
| `mode=parallel&echo_id=1` | 9/11 before the frontend fix (both views lose their hint), **11/11** after |
| `mode=parallel&echo_id=1&strip_meta=1` | **11/11** after the fix |

**Bug found (frontend, reported to atlas-ui).** ext-apps 2.0.4's `App` validates
`ui/notifications/tool-input` as `z.object({arguments})` (not passthrough), so any id on the input
is stripped. `pendingView.set(undefined, hint)` therefore fills the fallback slot. The result keeps
`_meta`, so `take("call-a")` misses the keyed map and returns nothing. Any host that echoes ids
only on results drops every preset hint. Suggested fix: key by
`toolCallId(params) ?? app.getHostContext()?.toolInfo?.id`, and make `take` fall back to the
fallback slot on a keyed miss. atlas-ui landed a fix in `frontend/src/source.ts` and
`core/hints.ts` (the id falls back to `getHostContext().toolInfo.id`). On the rebuilt bundle,
`echo_id=1` now passes 11/11.

What this settles: spec-shaped hosts (one view per call, id in `hostContext`) cannot swap hints.
Neither can `dsh-mcp-apps`, which uses one iframe per call. The swap risk in open issue 1 only
exists in a host that multiplexes calls into one view, and the ext-apps schema makes that
impossible to key from the input alone.

## 2. Ecosystem re-check → `key_decisions/2026-12-11-host-layer-bet.md` (proposed)

- `@deepseek-ai/dsh`: newest `0.2.3-alpha.4` (2026-12-05), `latest` still `0.2.2-rc.5`. The
  dependency names are the same as alpha.3, with no ext-apps. 91 packed packages, grepped in
  `/tmp/vibe-atlas-dsh-pack`, gave 0 hits for `ext-apps|resourceUri|profile=mcp-app|ui://|mcp-app|ui_url`.
  `dsh-mcp-client` keeps `{content, structuredContent}` and drops `_meta`.
- `dsh-mcp-apps@0.3.1` (2026-11-29): 1,481 downloads/month, 2 stars, ext-apps ^1.7.5 (same
  protocol date). Read statically, it drops `_meta` and denies app tool calls by default
  (`allowAppToolCalls: 'deny'`), so **our map does not load in a default install**.
  `code/dsh-plugin/README.md` now documents the workaround (marked unverified).
- Discussions #3998 and #2104 have not moved since August. Web search was unavailable (the backend
  refused the tool), so I used `gh api` for 3 read-only GitHub queries instead.
- Recommendation: no own dsh renderer; MCP Apps polish plus bounded `dsh-mcp-apps` compatibility.

## 3. Scanner/store hardening and speed

**Bug fixed: untracked files could push every tracked file off the map.** A single
`git ls-files --cached --others` prints untracked files first. In a 100k-file repo with an
un-ignored 80k-file `vendor/`, the 60k candidate cap kept only vendor files: all 4,000 drawn files
were 14-byte vendor stubs, every one flagged dirty. The scanner now lists `--cached` and `--others`
in two parallel calls and puts tracked files first. After the fix: 4,000 real files, 10 dirty
(correct).

Other changes:
- Symlinks listed by git (committed or untracked) are no longer followed (`lstat`). Before, a link to
  a file outside the root had its size and line count read into the map. Preview already refused them.
- `isInside` compares the first segment, so a directory called `..cache` is a child (it was refused).
  It takes an optional `path.win32` for testing Windows rules.
- `isUncPath`: on Windows, UNC and device paths (`\\host\share`, `//host/x`, `\\?\`, `\\.\`) are
  refused before `realpath`, which would otherwise contact the host and send NTLM credentials.
- `parseChurn` accepts CRLF.
- Explicit `undefined` scan options keep their defaults (`slice(0, undefined)` would lift the cap).
  `maxCandidates` is now an option, which makes the cap testable.
- `highlight_files` maps a path that differs only in case onto the scanned spelling when the match
  is unique (`SRC/app.ts` → `src/App.ts`).

New tests: `backend/tests/hardening.test.ts`, 11 tests (symlinks, `..name`, win32 containment,
UNC, CRLF, casing helper, server-level casing through an in-memory MCP client, candidate cap,
undefined options).

**Benchmarks** (macOS, Apple Silicon; `bun` harness in `/tmp/vibe-atlas-bench-scripts`;
`node` = the built CLI under `/usr/bin/time -l`):

| Repo | Files | Kept | Median scan | Peak RSS |
|---|---|---|---|---|
| synthetic git, 3 commits, 50 dirty | 20,000 | 4,000 | 149 ms (bun, warm) | 140 MB |
| same, `maxFiles` 25,000 | 20,000 | 20,000 | 396 ms | 220 MB |
| same, node CLI end to end incl. startup | 20,000 | 4,000 | 0.40–0.46 s | 177 MB |
| + 80k untracked vendor files | 100,000 | 4,000 | 345 ms warm; 4.0 s first (cold FS cache) | 197 MB |

The snapshot for 4,000 files is 212 KB of JSON. No speed work was needed. The cold first scan of a
100k-file tree is dominated by git walking the untracked tree.

**Security re-run** (live companion on the built server, plus tests): no token, wrong token and a
foreign Host each get 403; POST gets 405; `path=..` and `path=/etc` get 400; preview of
`../outside`, an outward symlink and `/etc/passwd` gets 400; the outward symlink is absent from
`/api/atlas`. The MCP-side path escape tests in `e2e.test.ts` and `core.test.ts` pass.

## 4. Windows portability (static review)

Fixed: UNC pre-check, `..name` containment, CRLF churn parsing. Added a non-blocking
`windows-latest` job to the CI template (`infra/github/workflows/ci.yml`, `continue-on-error`,
`core.symlinks true`).

Fine as is:
- git paths are always `/` (`ls-files`, `status -z`, `--show-prefix`) and `path.join` accepts them.
- `walk()` builds `/` paths.
- `setHighlights` normalizes `path.sep` to `/`.
- `path.win32.relative` compares case-insensitively and catches cross-drive escapes (now tested).
- `execFile("git")` uses `windowsHide`.
- The dsh plugin's `command: 'npx'` works because the MCP client SDK's stdio transport uses
  `cross-spawn`.
- The companion binds `127.0.0.1` and has no POSIX calls.

Left open:
- Tests create symlinks with `fs.symlinkSync`. On Windows that needs Developer Mode or admin, so the
  symlink tests (core and hardening) will fail on a default runner. Skip them when `symlinkSync`
  throws.
- Highlight casing only helps when the scan already lists the file. A brand-new file highlighted
  in another case is stored as given.
- There is a TOCTOU window between `lstat` and `readFile` in the scanner (a file swapped for a link
  in between is followed). Low value; Windows has no `O_NOFOLLOW` to close it.
- Paths with `\` from a Windows agent on POSIX servers stay literal (correct POSIX behavior).
- Not run on Windows at all; the CI job is the first real signal.

## Gate

`bun run typecheck` clean; `bun test` **311 pass / 0 fail**, 22 files, run before and after build;
`bun run build` OK (UI 299.7 KB). Host checks on the final bundle: single 6/6, `strip_meta` 6/6,
parallel 11/11, parallel+strip 11/11, parallel+echo_id 11/11, parallel+echo_id+strip 11/11. One
earlier run showed 1 failure in `hints.test.ts` while atlas-ui was mid-edit; it was green once
their edit settled. Every process I started (MCP server, static server, Chrome on 9421, companion) has
been stopped.

## Files

- `backend/src/scanner.ts`, `backend/src/store.ts`, `backend/src/server.ts`
- `backend/tests/hardening.test.ts` (new)
- `infra/host-check/src/main.ts`, `infra/host-check/README.md`, `infra/scripts/host-check.mjs`,
  `infra/README.md`, `infra/github/workflows/ci.yml`
- `code/dsh-plugin/README.md`
- `key_decisions/2026-12-11-host-layer-bet.md`, this log

## Owner decisions

1. Host-layer bet: approve option C (no own dsh renderer).
2. Approve or decline an upstream issue/PR asking `dsh-mcp-apps` to forward `_meta`.
3. Opt-in `structuredContent` snapshot flag for `_meta`-stripping hosts: acceptable in principle?

## Loop 2

Scope as before (backend/src, backend tests, code/, infra/). `frontend/`, `STATUS.md` and
`PROGRESS.md` were not touched.

### 1. Cold scan

**How "cold" was measured.** `purge` needs sudo, so the 100k-file repo (20k tracked, 80k
untracked vendor stubs) was copied onto an APFS disk image (`/tmp/vibe-atlas-cold.dmg`, kept for
reuse). `/tmp/vibe-atlas-bench-scripts/cold.sh` detaches and re-attaches the image before each run,
which drops that volume's page cache. Runs alternate between variants; load average was 7–12.

**Where the time went** (bun, per phase, cold → warm): `ls-files --others` 290 → 70 ms;
`status -uall` 180 → 100 ms (it walks the same untracked tree again); `lstat` of 60k candidates
210 → 70 ms; reading the kept 4,000 files 360 → 35 ms. On node (what ships), warm `lstat` and reads
cost 2–3× more than on bun because of `fs/promises` overhead: a `FileHandle` read was up to 6× slower
than callback `fs` in a micro-benchmark.

**The earlier "4.0 s first run"** came from git, not from us. After mass file creation or `touch`,
the index's stat data is stale and `git status` re-hashes every tracked file (2.3 s cold, 0.7 s warm
on 20k files).

**Changes in `backend/src/scanner.ts`:**
- All git calls start at once. Tracked files are stat'ed while git is still walking the untracked
  tree.
- `status --untracked-files=no`; untracked files come from the `ls-files --others` listing that
  already exists. This removes the second untracked walk.
- One `rev-parse --show-prefix --is-shallow-repository` plus `symbolic-ref`, instead of three
  `rev-parse` calls.
- Callback `fs.lstat`, and `open`/`read`/`close` with the size already known from `lstat`: no
  `FileHandle`, no `readFile` fstat.
- `O_NOFOLLOW` on reads (POSIX). This closes the lstat→read TOCTOU noted in loop 1.
- Thread-pool size and stat/read concurrency (64/32 vs 128/64, 256/128, 64/128;
  `UV_THREADPOOL_SIZE` 4 vs 32) showed no signal beyond ±100 ms noise, so they are unchanged.

| 100k repo (4,000 kept) | before | after | Δ |
|---|---|---|---|
| node, cold (4 alternating runs, median) | 1,360 ms | 1,146 ms | −16% |
| node, warm (5 runs ×2) | ~640 ms | ~383 ms | −40% |
| bun, cold | ~1,210 ms | ~1,064 ms | −12% |
| bun, warm | ~336 ms | ~227 ms | −32% |
| **20k repo**, node warm | ~315 ms | ~229 ms | −27% |
| 20k repo, bun warm / peak RSS | 156 ms / 148 MB | 113 ms / 134 MB | −28% |

**`--no-optional-locks` on every git call (a robustness change with a measured cost).** The map
rescans while the user works. A locking `git status` holds `index.lock` for its whole refresh, and
that refresh is the slow re-hash case, so the user's own `git add` or `git commit` could fail with
"index.lock: File exists". VS Code passes the same flag. Cost, measured: with stale index stat
data, each scan pays the re-hash (~1.0 s vs ~0.62 s on the 100k repo) until the user's next git
command refreshes the index. The baseline paid it once and then wrote the index. The test
`git-edge.test.ts › index lock` proves the scan leaves `.git/index` byte-identical.

### 2. Windows symlink tests

`backend/tests/support/symlinks.ts` probes once by creating a real symlink in a temp dir. EPERM
means "not supported", and the tests are reported as skipped with a warning. Any other error
throws. There is no OS sniffing. Strict on POSIX: `VIBE_ATLAS_REQUIRE_SYMLINKS=1` turns a refused
probe into a failure, and the POSIX CI jobs set it (`infra/github/workflows/ci.yml`). Gated tests:
the scanner symlink test and the store's symlink-escape assertions in `hardening.test.ts`, and the
preview symlink assertion in `core.test.ts`. Each was split out so its non-symlink assertions still
run on Windows. Verified by preloading an EPERM-throwing `symlinkSync`: 36 pass / 3 skip; with the
env var set: hard failure.

### 3. Token budget of model-facing responses

Measured on the 100k repo through an in-memory MCP client, in tokens ≈ UTF-8 bytes / 3
(pessimistic):

| Response | text | structuredContent |
|---|---|---|
| `show_atlas` | 365 | 625 |
| `get_hotspots` (default 10 / limit 50) | 225 / 1,035 | 324 / 1,533 |
| `highlight_files`, 1 highlight | 392 | 656 |
| `highlight_files` / `show_atlas` with 200 highlights × 280-char notes, **before** | **21,555** | **24,473** |
| same, **after** | 714 | 1,060 |

**Bug:** the summary listed every highlight with its full note, and every `highlight_files` call
re-sent all of them. A long session of an agent marking files grew each result to about 21k
tokens. **Fix** (`insights.ts`, `types.ts`): the summary carries the 8 newest highlights, newest
first, with notes cut to 80 characters, plus `highlightCount` and an "…and N older highlights (all
are shown on the map)" line. The view is unaffected. It reads highlights from `_meta.atlas` or
`atlas_data` (checked in `frontend/src/source/mcp.ts`; it reads only `root` and `view` from
structuredContent).

**Regression test** `backend/tests/token-budget.test.ts` uses a wide fixture: 40 directories,
10 languages, ~80-char paths, a long branch name and a browser URL. Budgets sit ~20% above what it
measures: `show_atlas` 700/1,100, `get_hotspots` 500/650 (limit 50: 2,400/3,000), 200 highlights
1,300/1,800. It also asserts that 200 highlights cost at most 20 tokens more than 8, and that
`atlas_data` still returns all 200 full notes.

### 4. Robustness (`backend/tests/git-edge.test.ts`, 8 tests; 4 fail on the old scanner)

- **No commits yet:** the branch was lost (`rev-parse --abbrev-ref HEAD` exits 128). It now shows
  as `trunk`/`main` via `symbolic-ref`.
- **Detached HEAD:** shown as a bare "HEAD". Now "detached at 1a2b3c4".
- **Ignored directory** (`--path dist/`): drew an empty map, because git lists nothing there. It is
  now walked like a plain directory, with `isRepo: false`.
- **Index lock:** see above.
- Pinned behavior that already worked: an empty repo; a submodule (the gitlink is skipped, the
  superproject keeps its churn, and mapping the submodule dir uses its own repo); an unmerged path
  listed 3× by `ls-files` is drawn once and dirty; a subdirectory scan maps dirty and untracked
  paths onto its own relative paths.

### Gate

`bun run typecheck` clean. `bun test` **347 pass / 0 fail**, 25 files (before and after build).
`bun run build` OK (UI 301.3 KB). Host checks (ports 4441/4442, CDP 9441, own
`--user-data-dir`): single 6/6, `strip_meta` 6/6, parallel 11/11, parallel+strip 11/11,
parallel+echo_id 11/11, parallel+echo_id+strip 11/11. Every process was stopped and the disk image
detached.

### Files

- `backend/src/scanner.ts`, `backend/src/insights.ts`, `backend/src/types.ts` (the optional
  `AtlasSummary.highlightCount`)
- `backend/tests/support/symlinks.ts`, `backend/tests/git-edge.test.ts`,
  `backend/tests/token-budget.test.ts` (new); `backend/tests/core.test.ts`,
  `backend/tests/hardening.test.ts`
- `infra/github/workflows/ci.yml`

### Left open

- Cold time is now I/O-bound: git's untracked walk, 40k untracked `lstat`s and 4,000 reads. The
  next lever is reading tracked sizes from the index (`ls-files --debug`) to skip 20k `lstat`s.
  It is fragile, so it was not done.
- The stale-index cost of `--no-optional-locks` (above). Revisit if users report slow repeat scans
  after mass `touch`.
- Submodule contents are not drawn. Recursing (`ls-files --recurse-submodules`) would need churn
  and dirty state per submodule. This is a product decision.
- `git log --name-only` is not `-z`, so a path containing a newline loses its churn (the tile is
  still drawn).
- Windows remains untested on a real runner. The CI job is still the first signal.
- The `README.md` "few hundred tokens" claim now holds and is tested. A highlight-heavy worst case
  is ~700 by the pessimistic estimate (~530 at 4 bytes/token).
