# Live mode on Linux: a per-folder inotify watch set (D3 follow-up)

Status: **Built (2026-12-15, Claude for the owner); pending owner review.**
Context: `2026-12-15-live-mode.md` section 2 (Linux polled `git status`), log
`logs/2026-12-15-linux-watch.md`, user doc `docs/live-mode.md`.

Live mode on Linux polled `git status`: about 5% of a core, and 15–25 s between polls on
63k–100k-file repositories under load. Linux desktops, WSL2, remote dev boxes and containers are a
large share of developers, so "the map lights up the moment the agent writes" was weak there.

## 1. Our own per-folder watch set, not the runtime's recursive watch

**Call.** `backend/src/live-folders.ts` walks the tree and puts a plain (non-recursive)
`fs.watch` on each folder, which is one inotify watch. It never watches `.git`, `node_modules`,
folders git ignores (`git check-ignore --stdin`, one call per level of the walk), or nested
repositories; outside git, it skips the scanner's build and dependency folders. Linux's default
mode is now `events`.

**Why, with data** (CI, Ubuntu, kernel 7.0, `max_user_watches` 64,097; run 49349371532; a generated tree of
62,250 files in 10,006 folders, 6,000 of them in `node_modules`; `infra/scripts/linux-watch-bench.mjs`):

| Watcher | Setup | inotify watches | `node_modules` heard | Writes heard | RSS added |
|---|---|---|---|---|---|
| ours, Node 20 / 24 | 189 / 169 ms | **3,482** | no | 20/20 | 19–21 MB |
| ours, bun 1.3.14 | 158–279 ms | 3,482 | no | 20/20 | 21–23 MB |
| `fs.watch(recursive)`, Node 24 | 440 ms | 10,903 | yes | 20/20 | 94 MB |
| `fs.watch(recursive)`, Node 20 | — | all 64,097 (one per file) | — | **crashed** (uncaught ENOSPC on the next new file) | — |
| `fs.watch(recursive)`, bun 1.3.14 | 153–157 ms | 10,903 | yes | 20/20 (**11/20** on one run) | 11–12 MB |

Whole pipeline, write to pulse: **162 ms** with the folder set, **2.6 s** polling `git status` on
an idle runner (15–25 s under load on 63k–100k files); idle CPU 0 against 4–5% of a core.

The runtime's recursive watch has no way to leave folders out. On Node 20 (our minimum) it took
every watch the user had and then crashed the process; on bun it once lost half the writes; on
Node 24 it took three times the watches we need, `node_modules` included. Our set is the
smallest that hears everything live mode can pulse for.

## 2. A watch budget of half the kernel limit, and a clean fallback

**Call.** The set takes at most half of `fs.inotify.max_user_watches` (read from `/proc`; 8,192
assumed when unreadable). A tree that needs more, a kernel that refuses a watch (ENOSPC), or too
many open files (EMFILE) gives back every watch it took and polls `git status` instead. The line
says why and how to raise the limit (`sudo sysctl fs.inotify.max_user_watches=524288`). The same
happens if a new folder cannot be watched while running. Nothing throws past the watcher.

**Why.** Watches are shared by every program of the user; an editor that cannot get one breaks in
confusing ways. Half leaves room for them. Polling still works on any repository.

## 3. Keeping the set current

**Call.** An entry created, removed or renamed in a watched folder is looked at: a new folder (not
ignored) gets watched, with its subfolders, and the files already in it are reported (they were
written before the watch existed). A folder that is gone loses its watches and those below it,
and its parent is listed again, so a rename whose other half has no name still ends up watched
under the new name. A watch is added before its folder is listed, so nothing written in between
is missed.

## 4. Network mounts and WSL2 Windows drives poll

**Call.** When the folder is on 9p, drvfs, NFS, CIFS/SMB, sshfs and similar mounts
(`/proc/self/mounts`), `auto` mode polls: inotify hears only changes made from this side, so a
Windows editor saving into `/mnt/c` would never pulse. `VIBE_ATLAS_LIVE_MODE=events` still forces
the watcher.

## Unchanged

Coalescing, the burst rules, git as the judge of what pulses, the 24-pulse cap, the held polls and
the store are as before: the folder set only supplies "something changed under this path".

**Revisit if** a common Linux setup reports changes inotify does not see (a container bind mount
from a macOS or Windows host, say), or if Node ships a recursive watch with an ignore option.
