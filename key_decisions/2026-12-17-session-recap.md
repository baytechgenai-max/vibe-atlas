# 2026-12-17 — `recap`: what the agent touched, from its own transcript

Status: decided by Claude (hexagon pass) for the owner; review pending.

## Context

Live mode answers "what is my agent touching?" only while someone watches the tab: a pulse fades in
seconds. The users the evidence points at (`reviews/2026-12-17-hexagon.md`) start a long task and
walk away; the biggest tools in the space either show agent state (pixel-agents, clawd-on-desk) or
read Claude Code's transcripts after the fact for cost (ccusage). Nobody gives the file-level
blast radius of a session.

## Decision

1. Add `vibe-atlas recap [dir]`, which reads the Claude Code transcript (and its sub-agents') for
   that folder after the fact and prints the blast radius; `--open` marks it on the live map with
   the existing Done and Issue kinds (no new UI).
2. **Claude Code only for now.** Its transcript location and fields are stable and documented
   (`ccusage` and others read the same files). The Codex session files on this machine come in
   several shapes, so a parser could not be verified on real data today. Live mode stays the
   agent-agnostic path.
3. **Shell commands are counted and flagged, not attributed to files.** Guessing which files a
   command changed would be wrong often enough to mislead; the text says so and points at the
   map's corner flags.
4. **Risk classes** for edited files are fixed rules on the path (CI, secrets, credentials, the
   agent's own instructions or permissions, lockfiles, dependencies, git hooks, infrastructure,
   migrations); commands by regular expression (push, force push, discard, skip hooks, recursive
   delete, publish, sudo, curl | sh, chmod 777, dropping data). No model calls, no network.
5. **Privacy:** only the pointed-at folder's transcripts are read (or a file the user names);
   output holds paths, counts and flagged command snippets, never file contents or messages; what
   looks like a secret in a command is masked before printing and in `--json`.

## Alternatives not taken today

- A session replay scrubber on the map (reuses `infra/web-demo/replay.mjs`): new UI and browser
  suites; next.
- An MCP `session_recap` tool: would change the tool list and token budgets the tests pin; waits
  for the owner.
- An LLM judge of "did the agent stay on task" (claude-code-tamagotchi's approach): needs keys and
  calls, and is unverifiable; the area grouping and the "outside this folder" list show wandering
  without guessing.
