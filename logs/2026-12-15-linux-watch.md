# 2026-12-15 — Live mode on Linux: per-folder inotify watches

One agent (`atlas-linux`), branch `feat/linux-watch`, worktree `.wt/atlas-linux`, draft PR #3.
Decision record: `key_decisions/2026-12-15-linux-watch.md`. User doc: `docs/live-mode.md`.

Live mode (D3) polled `git status` on Linux: 5–6% of a core, 15–25 s between polls on 63k–100k
files under load. This replaces that with file events. Linux runs come from GitHub Actions
(`ubuntu-latest`, kernel 7.0, `fs.inotify.max_user_watches` 64,097); the work machine is macOS.

## What shipped

- **`backend/src/live-folders.ts`**: walks the tree and puts a plain `fs.watch` (one inotify
  watch) on each folder that can matter. Never `.git`, `node_modules`, nested repositories, or
  folders git ignores (`git check-ignore --no-index`, one call per level, then `git ls-files` on
  the ignored ones so a folder holding tracked files stays watched); outside git, the scanner's
  build and dependency folders. Keeps the set current: a new folder is watched and the files
  already in it are reported; a removed or moved folder's watches close and its parent is listed
  again (catches a rename whose other half has no name). Budget: half of `max_user_watches`.
  Over budget, ENOSPC or EMFILE, at start or later: every watch is given back, polling takes
  over, and the message says how to raise the limit. Never throws past the watcher.
- **`live-watch.ts`**: Linux defaults to `events` with the folder set (other systems unchanged).
  `Subscribe` may start asynchronously. Outside git, Linux now has live mode. On 9p, drvfs, NFS,
  CIFS/SMB, sshfs and similar mounts (`/proc/self/mounts`), `auto` polls (inotify does not hear
  the other side: a Windows editor saving under WSL2's `/mnt/c`). `stats().folders` counts watches.
- Coalescing, burst rules, git's verdict, the cap, held polls and the store: unchanged.
- **CI**: `infra/scripts/linux-watch-bench.mjs`, a report-only step on both Ubuntu jobs (Node and
  bun each). Never fails the build on a number.

## Benchmark (CI, report only)

Generated tree: 62,250 files in 10,006 folders (6,000 in `node_modules`, 750 gitignored, 256 under
`.git`), the sources committed. Each case in its own process. Latency is a write to the event
(raw watchers) or to the pulse (`atlas`, the whole pipeline with default coalescing and git).
Idle CPU over 6 s includes git children. Run 49349371532 at `ad00adf` (after the check-ignore fix):

| Case | Runtime | Setup | inotify watches | `node_modules` heard | Write to event / pulse, median (heard) | Idle CPU 6 s | RSS added |
|---|---|---|---|---|---|---|---|
| ours, folders | Node 24 / 20 | 169 / 189 ms | **3,482** | no | 0.1 ms (20/20) | 0 ms | 19–21 MB |
| ours, folders | bun 1.3.14 | 158–279 ms | 3,482 | no | 0.1 ms (20/20) | 10–20 ms | 21–23 MB |
| `fs.watch` recursive | Node 24 | 440 ms | 10,903 | yes | 0.1 ms (20/20) | 0 ms | 94 MB |
| `fs.watch` recursive | Node 20 | — | all 64,097 | — | **process crashed**: uncaught `ENOSPC` when a file was written (every run) | — | — |
| `fs.watch` recursive | bun 1.3.14 | 153–157 ms | 10,903 | yes | 0.1 ms (20/20; 11/20 on the first run) | 10–20 ms | 11–12 MB |
| atlas, events | Node 24 / 20 | 285 / 300 ms | 3,482 | no | **162–163 ms** (10/10) | 0 ms | 14–26 MB |
| atlas, events | bun | 273–294 ms | 3,482 | no | 161–162 ms (10/10) | 0–10 ms | 29 MB |
| atlas, poll | Node 24 / 20 / bun | 125–195 ms | 0 | no | **2,604–2,666 ms** (3/3) | 250–320 ms (4–5% of a core) | 7–14 MB |

Readings:
- Node 20's recursive watch puts a watch on every **file** (`recursive_watch.js` `#watchFile`), so
  on this tree it took the user's whole limit, and the next new file threw an uncaught ENOSPC that
  killed the process. Node 24 watches every folder (`node_modules` too). bun lost 9 of 20 writes on
  the first run. None can leave a folder out.
- Ours holds 3,482 watches (the source folders and their parents), hears every write, and nothing
  from `node_modules` reaches the process. Write to pulse is 160 ms (150 ms of it is the
  coalescer's quiet window), against 1.7–2.7 s for polling on an idle runner (15–25 s under load
  on 63k–100k files, `logs/2026-12-15-live-mode.md`), and idle CPU is 0 instead of ~5% of a core.
- RSS: about 6 KB per watch after a full collection (21 MB for 3,482 under Node).

## Bugs found on the way (each with a test that fails on the code before the fix)

1. **Setup took 1.9 s on a committed tree** (110 ms before the tree was committed). Found by the CI
   benchmark. `git check-ignore` with the index is slow per path: 1.25 s for 3,481 folders in a
   repository of 30,000 tracked files, 24 ms with `--no-index`. Fix: `--no-index`, then one
   `git ls-files -- <ignored folders>` to keep folders holding tracked files. Locally on the same
   shape: 1,418 → 314 ms setup, git 1,296 → 84 ms; in CI 1,459–1,927 → 158–279 ms. Test: `git's ignore check: a folder holding
   tracked files is not ignored` (and the starting-set test with `keep/build`).
2. **A renamed folder was not watched under its new name on macOS**: FSEvents named only the old
   half. Fix: when a watched folder disappears, list its parent again. (inotify names both halves;
   the fix costs one `readdir`.) Test: `a renamed folder is watched under its new name`.
3. **A test hung on Windows CI** (`hardening.test.ts`, candidate cap, 7.4 s against bun's 5 s
   default; passed on rerun; not this change). Its timeout is now 60 s like the other git-heavy tests.

Mutation checks (each change reverted alone in a copy; `live-folders.test.ts` must fail):
gitignored folders watched (4 fail), no budget (2), new folder's files not reported (3), no parent
relist (1, macOS), ENOSPC skipped instead of falling back (2), nested repositories watched (1),
network mounts not detected (1), EMFILE not handled (1), tracked-folder check off (3), a removed
folder keeps its watches (2).

## Tests added (`backend/tests/live-folders.test.ts`, 19; real-watch ones on Linux and macOS)

- Which folders get a watch: in git, outside git, from a subfolder, nested repositories, git's
  ignore check (injected watch, so they run on Windows too).
- Watch limit, through an injectable per-folder watch: over budget at start, ENOSPC at start,
  EMFILE at start, outside git (off with the reason), ENOSPC on a new folder while running. Each
  ends in polling (or off) with the message; polling then works.
- Real watches: an edit deep in the tree pulses (CI: 27–28 ms with a 20 ms quiet window; bound
  5 s), `node_modules`, `dist`, `.git` and ignored files never even reach the process; a new folder
  and the files already in it; a new ignored folder gets no watch; removed and renamed folders;
  outside git.
- Linux only: `auto` on Linux is file events through per-folder watches (9 watches on the
  fixture). Network mounts: the mount table parsing and the switch to polling.

## Verified

- macOS: typecheck clean; `bun test` **542 pass, 1 skip, 0 fail** (38 files; the skip is the
  Linux-only default test); live browser suite `ui-check-live.mjs` **20/20** (median write to
  pulse on screen 192 ms; macOS path unchanged).
- CI on PR #3 at `ad00adf` (run 49349371532): Ubuntu Node 20 and 24 **543 pass, 1 skip**;
  Windows **532 pass, 12 skip**; all green, benchmark step included. The existing live e2e runs the built CLI in both modes, so on Ubuntu the
  `events` run now goes through the folder watcher under Node.

## Environment note

From about 01:10 HKT every `bun` started with a working directory under `~/Documents` hung in
`openat()` right after opening `/`, `/Users` and the home folder (0 CPU; a macOS privacy or file
provider prompt, by the look of it). `node`, `git` and `python` were fine there. The gate ran
from an APFS clone of the worktree under `/tmp` (sources rsynced before each run).

## Not done / open

- No real Linux desktop, WSL2 or container run: CI runners only. The WSL2 rule (Windows drives
  poll) is from the mount table and the documented 9p behavior, not tested on WSL2.
- A container bind mount from a macOS or Windows host may not deliver inotify events; it is not
  in the mount-type list (Docker Desktop's virtiofs/grpcfuse forward some events). Use
  `VIBE_ATLAS_LIVE_MODE=poll` there.
- inotify's event queue (16,384 by default) can overflow in a huge burst; libuv drops the
  overflow notice, so those events are lost (the map refresh still shows the changes).
