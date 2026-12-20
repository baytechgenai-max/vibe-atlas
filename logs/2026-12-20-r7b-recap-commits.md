# 2026-12-20, round 7b: `recap` counts commits made here, not commits that arrived (branch `r7/atlas-recap`)

STATUS open issue 13, found at scale in round 7 (`logs/2026-12-20-r7-scale.md`): `recap` picked a
session's commits by committer date (`git log --since/--until`). A clone or a pull whose upstream
commits were dated inside the session's window listed them as "changed by commands": on a shallow
`torvalds/linux` clone, all 95,318 files, "new; committed".

## Rule (`backend/src/session-commits.ts`)

HEAD's reflog records when HEAD moved here, by the local clock (the committer time git uses, so
tests set it with `GIT_COMMITTER_DATE`), and how. For entries inside the window:

| Reflog action | Counted as the session's? |
|---|---|
| `commit`, `commit (amend)`, `commit (initial)`, `commit (merge)` | yes |
| `rebase (pick/reword/edit/squash/fixup/continue)`, `pull --rebase (pick)`, `cherry-pick`, `revert`, `am` | only if the commit was also authored in the window |
| `clone`, `pull`, `merge x`, `reset`, `checkout`, `rebase (start)` | no: "arrived", counted apart |

A counted commit must still be in HEAD's history and dated in the window (an amended-away commit is
not). Arrived commits = `rev-list --count HEAD --not <HEAD before the window>` less the counted ones
(capped at 10,000), shown with how they came. Decision on the agent's own `git pull`: its upstream
commits are listed as pulled, not as the agent's edits (the agent ran the pull; it did not write
those changes). A merge commit a pull makes has no diff of its own in `git log`, as before.

When the reflog cannot answer, the old date rule stays and the recap says why (`commitsNote`):
no reflog for HEAD (`core.logAllRefUpdates` false, bare), or a reflog whose newest entry is not
HEAD (turned off after it was written; git keeps appending to an existing log, so the test removes
`.git/logs`). The checklist's sensitive-files line adds that committed files may have been pulled.

Applied in `recap` (`commandChanges`), the `sessions` count (`countFor`, one reflog read for all
rows), `recap --git --since` (`gitSession`) and its replay (`gitTimeline`). Only this worktree's
HEAD reflog is read (linked worktrees have their own; a commit on a branch there merged here
arrives as a merge). Windows: no shell, `%x09` separators, `\r` stripped, `log --no-walk` over
counted commits in chunks of 200 (command-line length).

## Tests (`backend/tests/session-commits.test.ts`, real git)

| Case | Old code | Now |
|---|---|---|
| clone inside a long session's window, upstream commit dated in it | 40 files listed | none; arrived 2 by clone |
| pull 20 min before the session, upstream clock dated a commit inside it | 12 files | none; nothing arrived |
| the person's pull mid-session | 8 files | none; "1 commit ... by git pull" in the text |
| the agent's commit, then amend | 1 file (+2) | same (guard) |
| the agent's commit, then its `git pull` (merge) | own file + 25 upstream | own file; arrived 3 by pull; `recap --git --since` and replay agree |
| the agent's `pull --rebase` over an older unpushed local commit | own + older + upstream | own file only; arrived 2 |
| linked worktree: agent commits there, merges the person's pull from main | own + upstream | own file; arrived 2 by merge |
| no reflog | (listed, silently) | listed, with "commits are picked by their date" |

7 of the 9 fail on the old code (with the new module present); the own-commit guard and the unit
test of the sorting pass on both.

## Linux scenario from round 7

Same clone (`~/…/linux`, `1e61db4fe`, cloned 12:16, commit dated 09:59), `long-session.mjs` 20,000
calls over 6 h ending now (93 MB), built CLI, load average ~80, one run each:

| | Changed by commands | Time | Max RSS |
|---|---|---|---|
| `main` (9b7a62b) | 95,318 files | 16.3 s | 662 MB |
| this branch | 11 files; "Not listed: 1 commit that reached this repository during the session by git clone (HEAD's reflog)" | 3.8 s | 344 MB |

The 11 are `include/uapi/linux/netfilter*` and `net/netfilter/xt_*` pairs that differ only in
letter case: on this case-insensitive disk the clone wrote one over the other, so they are
uncommitted with file times inside the window. Not upstream commits; left as a known limit
(STATUS issue 13).

## Gates (copy under `~/.cache`)

- `bun run test`: **869 pass, 1 skip, 0 fail** (55 files)
- `bun run typecheck`: clean
- `bun infra/scripts/build-web-demo.mjs` (850.7 KB) + `web-demo.test.ts`: **21/21**
- `node infra/scripts/recap-check.mjs`: **77/77**
