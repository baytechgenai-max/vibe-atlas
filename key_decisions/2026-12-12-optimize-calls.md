# Optimize-loop calls: churn keeps rename tracking; churn is reused per HEAD

Status: **Decided by Claude for the owner, pending owner review** (2026-12-12, optimize round 2).
Context: `logs/2026-12-12-optimize.md`, items 2 and 9.

## 1. Keep rename tracking in the churn log (no `--no-renames`)

**Question.** Round 1 measured `git log --no-renames` as about 15% faster on the churn log
(median 572 vs 663 ms on `deepseek-harness`), but churn then differed on 36 of 15,417 files there
and on 2 in `mastra`: paths that were renamed away and later reused.

**Call.** Keep git's default rename detection. Churn that follows a file across a rename is the
signal the map is for (how much a file has been worked on), and losing a renamed file's history
is a worse error than a 15% slower churn pass. The speed is recovered another way (below) without
changing a single count.

**Revisit if** the owner prefers the faster log, or a user reports churn on a reused path that
looks wrong.

## 2. Reuse churn while HEAD is the same commit

**Question.** The map rescans the same tree each time an agent's tool call finds the scan older
than 4 s, and `git log --name-only` over the window is the longest step of a scan on a busy repo.
Can it be skipped without changing any count?

**Call.** Yes, with an exactness bound, in `backend/src/churn-cache.ts`:
- The cutoff is passed as `--max-age=<now − days>`, which is exactly what git makes of
  `--since="<days> days ago"` (checked with `git rev-parse --since=...` at pinned clocks, across a
  DST change). The log is byte-identical to the old call at the same clock on `mastra`,
  `deepseek-harness`, `openclaw` and a `mastra` subfolder.
- A cached log is reused only for the same HEAD commit and only while no commit the log's walk
  kept has left the window. That bound comes from one `git rev-list --timestamp --parents` of the
  same walk, run beside the log on a miss. Checked against the old call at later clocks: every
  cutoff the cache accepted gave a byte-identical log (34 of 34), and every one it refused really
  differed (14 of 14).
- Not cached: shallow clones (they can deepen under the same HEAD), a window that is not a whole
  number of days, and any walk the listing cannot vouch for.
- Bounded to 8 directories, like the scan cache.

**Known limits.** As first written, replace refs (`git replace`) or a change to the user's
`diff.renames` setting at the same HEAD went unnoticed until HEAD moved. Round 3 (2026-12-12)
closed this: the cache key now also covers a fingerprint of the git config files (including
included files), `refs/replace`, packed refs, grafts and the `GIT_*` environment, with tests for
each. The only remaining gap is a system gitconfig created where none existed before, which goes
unnoticed until HEAD moves.

**Effect** (warm rescans, Node, alternating runs): `deepseek-harness` 670 → 236 ms, `openclaw`
939 → 410 ms, `mastra` 286 → 218 ms. A miss (new HEAD) costs the same as before.

## 3. Reuse line counts of files whose stamp is unchanged

**Question.** With churn cached, reading and counting the 4,000 kept files was most of a rescan.
Can a file be skipped when it has not changed?

**Call.** Yes, on git's own rule (`backend/src/count-cache.ts`): a file whose `lstat` shows the
same inode, size, modification time and change time as when it was counted has the same content.
Git's guard against "racy" entries is kept: a count is recorded only for a file whose times were
already 3 s old when it was read, so a write in the same clock tick as the read (coarse
timestamps on FAT or some network mounts) cannot go unseen. The change time cannot be set back by
tools that preserve modification times. Keyed by directory and read limit, bounded to 8
directories, and it keeps only the files the last scan kept.

**Known limits.** A write that leaves size, inode and both times unchanged is not seen until the
file changes again. Git's index has the same blind spot. On a network mount whose server clock
lags the local clock, the 3 s guard measures against the wrong clock.

**Effect** (warm rescans, Node, alternating runs, on top of item 2): `deepseek-harness` 222 →
154 ms, `openclaw` 405 → 321 ms, `mastra` 177 → 116 ms, the 4k-file non-git fixture 63 → 31 ms.
Every run returned the same snapshot as the scanner before round 2. The two caches retain
about 8 MB more heap with 8 `openclaw` folders cached.
