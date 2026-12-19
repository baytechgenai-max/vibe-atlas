# 2026-12-20 — "Before you trust it": a review checklist per session, not a trust score

Status: decided by Claude (round 5, agent `r5-atlas`) for the owner; review pending. Extends
`2026-12-19-sessions-and-export.md` and `2026-12-17-session-recap.md`.

## Context

Research (`portfolio/docs/plan/research/2026-12-19-demand-and-competitors.md`): searches for a
Claude Code "session viewer / history / recap / export / share" exist; session viewers have at
most 47 stars; Claude Code 2.1.352 added tabs to `/diff`, so "what changed" in plain lines is
covered by the host. The question a person has when they come back to a finished agent run is
wider: what did it do, and should I trust it? `nizos/tdd-guard` (2,412 stars) shows people want
agents held to their tests, but it is a hook that has to be set up before the run, for Claude Code
only. No tool found (GitHub search 2026-12-19/20: "claude code session review", "agent session
audit", "reward hacking tests coding agent detect", "agent changed tests to pass") answers the
question after the fact from the transcript.

Two facts found tonight on this machine's real data changed the order of work:

1. **Every recap of a current Claude Code session counted each call twice.** 149 of the 150 most
   recent transcripts repeat every `tool_use` id once: Claude Code (seen in 2.1.346 to 2.1.351)
   writes an `api-request-blob` entry after each call holding the same message. The recap read it
   as a second call: session `09130f96` showed 5,722 tool calls (2,861 real), every edit count
   doubled, and a copy has no result, so a failed edit was counted as made (session `2e2b9bac`:
   a failed write to `/tmp` listed as an edit outside the folder). The README's real example said
   4,098 tool calls and 1,039 commands; the real numbers are 2,061 and 517.
2. **Risky-command flags were mostly false on a real session.** Of 6 groups on `09130f96`, 4
   came only from text inside heredocs and `python -c` strings that write files (a test fixture
   holding `git push --force`, a doc mentioning `sudo`, `curl … | sh` in a test string). A flag
   that is wrong half the time teaches people to skip it, which defeats a trust checklist.

## Decision

1. **Read each Claude Code call once:** only `assistant` and `user` entries carry calls and
   results; any other typed entry is skipped. Test fails on the old code.
2. **Risk rules and check detection read only what the shell runs:** heredoc bodies are taken
   out unless they go to a shell (`bash`, `sh`, `zsh`, `ssh`, `eval`, `source`), and so are the
   scripts of `python -c`, `node -e`, `ruby -e`, `perl -e`, `deno eval`. Real session `09130f96`:
   6 groups (220 recursive deletes, 6 publishes, 4 sudo, 8 pushes, 2 curl | sh, 6 force pushes)
   before; the duplicate fix alone halves each (110, 3, 2, 4, 1, 3); this rule then removes the
   publish, sudo, curl | sh and force-push groups, 3 of the 4 pushes and 2 of the deletes: 2
   groups left (108 recursive deletes, 1 push).
3. **A checklist, no score.** Eight questions, each answered `look`, `ok`, `unknown` (with the
   reason) or `note`, each naming its evidence: tests after the last code edit; build, type check,
   lint; tests changed along with the code; tests not weakened; stayed in the folder; no sensitive
   files; no risky commands; where it struggled. A number would hide which question failed and
   why, and the evidence is uneven; an honest "unknown" is part of the answer.
4. **How a test run ended is only claimed when it is known.** First the test runner's own
   closing summary in the output (bun, Jest, Vitest, pytest, Go, cargo, Mocha, node --test,
   RSpec); else the exit code, but only when nothing but `&&` follows the test command (a pipe
   after it is fine after `set -o pipefail`). `npm test | tail -5`, `bun test; echo $?`,
   `pytest || true` exit with another command's code: "unknown: a pipe, ; or || after it hides its
   exit code", and the last run with a known outcome is named. Background runs are unknown; a
   timeout is a failure; a refused or blocked call never ran and is not a run. A command is a
   check only when the check is the program of one of its commands (after `cd`, env variables,
   `npx`, `nice`, `timeout`, ...): `git commit -m "run npm test"` and `grep pytest` are not.
5. **Weakened tests are counted from the agent's own patches, and only counts are kept:** skip
   markers added net (`.skip`, `xit`, `@pytest.mark.skip`, `t.Skip`, `#[ignore]`, `@Disabled`,
   ...), `.only` added, assertions removed on balance, test files deleted. The lines are read
   while parsing and dropped.
6. **Shared files carry the answers, never the command.** The terminal shows the command an
   answer is about (masked, 90 characters); `--json` too. The HTML export and the new Markdown
   carry status, question and answer, with paths made shareable as before.
7. **Markdown for pull requests:** `recap --markdown` prints, and `recap --export review.md`
   writes, GitHub Markdown (a checklist table, collapsed file tables), under the export's privacy
   rules. A pull request cannot carry an HTML attachment; Markdown is what reviewers see there.
8. **Subfolder first run:** when no session was started in the folder itself, `recap` and
   `sessions` use the nearest folder above with one, stopping below the home folder (a session
   started in the home folder would map all of it), and say which on stderr.

## Not done, and why

- **A trust score.** See 3.
- **Comparing two sessions or agents on the same task.** No search or issue evidence of demand
  found tonight; the checklist answers the question people search for.
- **The checklist in the `--open` view.** The terminal, `--json`, the MCP tool, the HTML export
  and Markdown carry it; the map's session bar does not yet (a UI change with its own browser
  suites).
- **The session list's columns.** `sessions` reads transcripts in a light mode that skips command
  results, so it cannot say how tests ended without the full parse; its flags column is unchanged.

## Limits (said in the README)

- A Claude Code `Write` that replaces a file without a patch in its result (sub-agent
  transcripts) counts no removed lines, so assertions it dropped are not seen.
- Test and code files are recognized by path; test commands by a list of common runners.
- A Codex script that runs several commands reports one result: those commands have no outcome.
