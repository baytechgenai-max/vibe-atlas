# 2026-12-20 — Round 5: the review checklist ("Before you trust it")

Agent `r5-atlas`, branch `r5/r5-atlas` from `main` at `60995a9`. Built and tested from a copy under
`~/.cache/vibe-r5/r5-atlas` (bun hangs under `~/Documents`), committed in the worktree. Decision:
`key_decisions/2026-12-20-review-checklist.md`. Scorecard: `reviews/2026-12-20-r5-trust.md`.

## What was found first (real sessions on this machine)

| Finding | Evidence | Fix |
|---|---|---|
| Every current Claude Code recap counted each call twice | 149 of the 150 newest transcripts repeat every `tool_use` id in an `api-request-blob` entry (Claude Code 2.1.346-2.1.351). Session `09130f96`: 5,722 calls shown, 2,861 real; `2e2b9bac` (README example): 4,098 / 1,039 commands shown, 2,061 / 517 real, and a failed `/tmp` write listed as an edit | Only `assistant` / `user` entries are read. On the old code a 1-call test transcript gives 2 calls and 2 edits |
| Risk flags fired on text that never ran | `09130f96`: 6 groups; with the duplicate fix only 110 deletes, 3 publishes, 2 sudo, 4 pushes, 1 curl\|sh, 3 force pushes; publish, sudo, curl\|sh, force push and 3 pushes were inside heredocs / `python -c` strings | Risk rules read `executedText` (heredocs that do not go to a shell, `-c`/`-e` scripts removed): 108 deletes, 1 push. Old code calls a heredoc's `git push --force` a force push |
| `sessions` in a subfolder: "No session found" | `vibe_mcp_apps/vibe_mcp_apps` | Nearest folder above with sessions (below home); else the folders of the newest sessions on the machine |
| A Codex session with 0 tool calls was told "no test ran, 3 code files changed" | `auto_sites`, a rollout that had just started; the 3 files came from git, changed by others | Files git saw change count for the review only when the session ran a command |

## What shipped

- `session-checks.ts`, `session-review.ts`, `recap-markdown.ts` (new); parser, recap, export,
  CLI, MCP tool description, session bar changes. See the decision record.
- `recap` text, `--json` (`review`, `checks`, `failedCommands`, file `test` / `signals`), the
  `session_recap` MCP tool, the HTML export and the `--open` session bar lead with the checklist.
- `recap --markdown`, `recap --export review.md`.
- README, CLI help, launch drafts (Show HN, X thread 7 posts, r/ClaudeAI) updated.

## Checked on real sessions (eyeballed, not committed)

`rsi_explore` (13,586 calls, 154 sub-agents): last test run passed by the runner's summary after
the last edit; 3 skips flagged in 3 test files: two checked by hand, both `it.skipIf(...)` /
`describe.skipIf(...)` added (conditional skips: a test that can silently not run, worth a look);
197 edits outside the folder (other worktrees and `/tmp`); build/type check/lint unknown (every run
piped). `skydiveapi`: last test run piped (unknown), the last known passed and 23 code files changed
after it; 6 migrations and 4 dependency files flagged. `2e2b9bac`: last run passed after the last
edit; 28 files edited 6+ times (`planner.ts` 54×).

## Gates (from `~/.cache/vibe-r5/r5-atlas`, under `nice -n 10`, load 75-140 on the shared Mac)

| Gate | Before (`60995a9`) | After (final commit) |
|---|---|---|
| Typecheck (backend, frontend) | clean | clean |
| Full suite | 801 pass, 1 skip, 0 fail (50 files) | **829 pass, 1 skip, 0 fail (51 files)**; no macOS watcher timeouts |
| `recap-check.mjs` with headless Chrome (CDP + playwright-core, own profile) | 71/71 (round 4) | **95/95**: step 13 (checklist, subfolder, api-request-blob, `--markdown`, `.md` export), the checklist in the page, axe WCAG A/AA 0 in light and dark with it open, 390 px fits, the newest-folders hint |
| `replay-check.mjs` | 38/38 | **38/38** |
| `pack-check.mjs` | 21/21 | **21/21** |
| `ui-check-views.mjs` (axe on both views) | 45/45 | **45/45** |
| Export privacy tests (`recap-export.test.ts`) | 7 | **10**: the HTML checklist; Markdown with planted prompt, title, file content, secrets, command text and home paths absent; table cells safe from odd file names |
| UI bundle | 338,244 B (96,711 gzip) | 340,520 B (97,257 gzip): +2.3 KB, +0.5 KB gzip |

Screenshots looked at: the session bar with the checklist open (1280×800 light and dark, 390×844),
the exported HTML with the checklist section.

## Speed

Synthetic transcripts (generator kept outside the repo): 65 MB / 4,098 calls (reads, edits with
assertions, test commands with 10 KB outputs) and 420 MB / 20,000 commands (2,500 test runs).
Old and new builds interleaved, 3 runs each, load 95-120: medians 1.13 s vs 1.25 s and 3.35 s vs
2.60 s. The spread inside each build is larger than the difference: no measurable cost. The real
2,861-call session recaps in about 1 s.

## Not done

- A trust score (no; decision record), comparing sessions/agents (no demand evidence found), a
  checklist column in `sessions` (light parse skips command results by design).
- Not run in Claude Code, Codex or a real MCP host by a person.
