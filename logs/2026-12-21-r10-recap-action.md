# 2026-12-21, round 10f: a GitHub Action for agent pull requests

Question: agents open many pull requests now, and a reviewer asks what `recap` answers: what
changed, and what to check before trusting it. `recap --git` already works from git alone, for any
agent; can it run on every pull request, base to head, with no transcript and no secret?

## What landed (branch `r10/atlas-action`)

- `recap --git --base <ref> [--head <ref>]` (`backend/src/git-range.ts`): the commits in head
  that are not in base, counted as commits (not by date), compared as merging head into base would
  apply them (`git merge-tree --write-tree`, git 2.38+, the tree GitHub builds for a pull
  request's merge ref). Deleted files marked, test files' lines read for "Tests not weakened", no
  scan of the folder (0.27 s on this repository for `HEAD~5`).
  - Merge of base into the branch: base's changes are not the pull request's (test: 3 commits,
    1 merge, only the branch's file).
  - Stacked on a squash-merged branch: the lower branch's commits are found by binary search on
    the branch's first-parent line (merging that commit into base changes nothing), left out and
    counted (`alreadyInBase`); a three-dot diff lists 5 files there, the recap 2.
  - Based on a squash commit: only its own commit.
  - Conflicts (or git < 2.38): compared with the merge base, as "Files changed", and it says so.
  - Big: 400 commits and 400 files (git fast-import) in one tree diff, well under a second.
  - Not here (shallow clone): an error that says `fetch-depth: 0`.
- `action.yml` at the root and `tools/recap-action/action.mjs`: job summary (the `--markdown`
  output plus the range and an "Areas" line), a `::warning` per file of each "look" item (at most
  10, then a notice), outputs, an optional single comment (marker `<!-- vibe-atlas-recap -->`,
  edited on later runs, off by default; a 403/404 from a fork's read-only token is a warning, not
  a failure), `fail-on-look` off by default. Builds the server from the action's own checkout
  (`npm ci --ignore-scripts`, esbuild, server only) and caches `backend/dist` with
  `actions/cache` pinned to a SHA, keyed by a hash of the server sources.
- README "Review agent pull requests in CI": the copy-paste workflow pinned to a full SHA.
  `recap-action-readme.test.ts` keeps it pinned and on declared inputs (also checks the pinned
  commit's own `action.yml` when the history is there).

## The act runs (act 0.2.99, colima, linux/arm64, image `golive-act-runner:24.04-chromium`)

Throwaway repository with `main` and a branch `agent/negative-sums`: an agent-style commit, a merge
of `main` (which added `README.md`), then a commit that adds `it.skip` and turns
`npm test` into `npm test || true` in `.github/workflows/ci.yml`. Event: a fake `pull_request`
payload (`synchronize`, number 7, head from a fork). The action resolved with
`--local-repository baytechgenai-max/vibe-atlas@<sha>=<git archive of that commit>`.

| Workflow | Run | Result |
|---|---|---|
| The README's workflow, copied verbatim (pinned to `6624ca7`) | first (empty cache) | job succeeded in 4 s: build 3 s (`npm ci` 122 packages + esbuild), recap 0.1 s; 3 files in 3 commits (1 merge), `README.md` from `main` left out; 2 warnings: `tests/sum.test.js` (1 skip added) and `.github/workflows/ci.yml` (CI configuration); summary written |
| The same | second | cache restored, no build, job 1 s |
| `comment: 'true'` three times in one job, against a mock GitHub API in the container (`--env GITHUB_API_URL`) | create, edit, then the mock refuses writes (a fork's read-only token) | `POST` comment 1, `PATCH` comment 1, then 403: "Pull request comment skipped: the token cannot write to this pull request (403); a pull request from a fork gets a read-only token...", step green; one comment in all, with the marker |

The `actions/checkout` step is act's copy of the local repository (full history). On GitHub,
`fetch-depth: 0` gives the same; the default depth 1 fails with the `fetch-depth: 0` hint.

## Gates (copy under ~/.cache, load 56-100)

`bun run typecheck` clean; `bun run test` **928 pass, 1 skip, 0 fail** (61 files; 908 on `main`
before: +9 `git-range.test.ts`, +9 `recap-action.test.ts`, +2 `recap-action-readme.test.ts`);
`node infra/scripts/recap-check.mjs` **86/86** (83 before; section 16 is a pull request range
through the built CLI).

Not done: a run on a GitHub-hosted runner (needs the commit on GitHub and a pull request; the
lead pushes). Merge without squashing or rebasing: the README pins `6624ca7`, a commit of this
branch.

Bugs the act runs found, fixed before the README pin: the script guard compared `argv[1]` with
`import.meta.url` without real paths, so under act's action path it did nothing and the cache key
was empty; a key step `echo "key=$(...)"` hid a failing command.
