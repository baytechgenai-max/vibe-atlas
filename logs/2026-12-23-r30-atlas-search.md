# Round 30 — search across sessions (2026-12-23, branch `r30/atlas-search`)

Task: one new user-facing feature on top of the 37 agent readers — `vibe-atlas search <query>` and
the MCP tool `search_sessions`. Case-insensitive substring/token search over the recorded prompts,
the file paths edits changed and the commands; never reasoning, tool outputs or file bodies;
secrets masked the way a recap masks them. Hits ranked by how many items matched, then newest; each
hit names the session id, agent, title and time, the kind (`prompt` / `file` / `command`), the
matching text with a short snippet, and the count. Text rendering and `--json`; `--agent`,
`--folder`, `--limit`.

## What landed

- `backend/src/session-search.ts` — the core: `searchTokens`, `countMatches`, `snippetAround`,
  `hitsForSession`, `sessionsForSearch`, `searchSessions`, `searchText`, `DEFAULT_SEARCH_LIMIT`,
  `MAX_SESSION_BYTES`. It loads sessions through `loadForRow` (`session-list.ts`, the same light
  parse `sessions` uses) and builds paths through `buildRecap`, so a hit carries exactly what a
  recap already keeps; nothing opens a transcript for anything else.
- `backend/src/cli.ts` — the `search` command: one positional query, `--folder <dir>`,
  `--agent`, `--limit <n>`, `--json`. `--folder` is refused outside search, `--all` stays
  sessions-only, `--limit` is allowed for sessions and search, `--open` stays recap/sessions.
  Help text added next to `sessions`.
- `backend/src/index.ts` — `search` returns before the store, scanner, git or live mode exist:
  it reads transcripts only.
- `backend/src/server.ts` — MCP tool `search_sessions` (`query`, `path`, `agent`, `limit`), beside
  `session_recap`; text plus `structuredContent`. It is model-facing, so it stays under
  `--no-app-tools` too.
- Tests: `backend/tests/session-search.test.ts` (new), `cli.test.ts` (parse cases), and the tool
  lists in `token-budget.test.ts` / `e2e.test.ts`; one exact error message in
  `session-list.test.ts` changed because `--limit` now also belongs to search, and
  `infra/scripts/pack-check.mjs` now expects seven tools (five with `--no-app-tools`).
- Docs: README (intro, quickstart, the sessions/recap section, MCP tools table, the MCP paragraph),
  `code/dsh-plugin/README.md` (five tools now), `docs/architecture.md`, `STATUS.md`, this log.

## Behaviour, pinned

- **Prompt** = each session's recorded prompt: its first, the one `sessions --prompts` shows. That
  is the only prompt the readers keep; no transcript is re-read for later messages.
- **File** = every path an edit changed (`recap.edited` + `recap.outside`). Read paths, search
  paths and file bodies are never searched.
- **Command** = every run touch's command line (masked on output). Outputs are never searched.
- **Matching**: the query is split on whitespace and lowercased; every token must appear
  (so `fix login` finds a prompt holding both words in any order), and a single token is a
  case-insensitive substring. Every occurrence decides which item is shown; the hit's `matches`
  is how many items of that kind matched.
- **Scope**: `--folder <dir>` = every session any agent recorded for that folder (the same lookup
  `sessions` uses, no size cap). Without it, each agent's newest folders (`newestSessionFolders`,
  25 per agent) are walked and their newest 25 sessions read, skipping transcripts over 25 MB and
  reporting how many were skipped (`--folder` reads those). Cursor's transcripts do not name a
  folder and Aider keeps one history per repository with no list, so those two need `--folder`.
- **Ranking**: `matches` desc, then session start (else file mtime) desc, then kind order
  (prompt, file, command), then session id — deterministic ties.
- **Privacy**: `redactSecrets` on every printed text and snippet, the home folder as `~` in the
  hit's `folder` (as an export does), no prompt beyond the recorded one. The query itself is
  echoed as typed: it is the caller's own input, not transcript content.
- **JSON**: `{ query, agent, folder?, sessions, skipped?, matched, total, hits, ms }`; a hit is
  `{ session, agent, title, modified, start?, folder?, kind, text, snippet, matches }`.

## Gates

- `tsc --noEmit` (backend): ok.
- Full backend suite in `~/.cache/vibe-r13/r30-atlas-search`: **1953 pass / 2 skip / 0 fail**
  (1955 across 99 files; the new file adds 14 tests, `cli.test.ts` 4; run at nice 19 after
  `heavy.sh` kept pausing the job over load 120 — the pauses themselves timed out one built-CLI
  setup test once, which passes in the direct run).
- Targeted: `session-search` + `cli` + `session-list` 52 pass; `e2e` 42 pass; `token-budget` 8
  pass; `setup` + `setup-write` + `session-search` + `cli` 294 pass.
- `node --check infra/scripts/pack-check.mjs`: ok (its lists now expect seven tools and five in the
  `--no-app-tools` plugin).
