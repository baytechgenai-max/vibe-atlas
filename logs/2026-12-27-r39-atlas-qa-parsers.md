# Round 39 — session parser hardening (2026-12-27, branch r39/atlas-qa-parsers)

Task: audit the session parsers under `backend/src` (Claude Code, Codex, Cursor, Aider, Gemini
CLI, Qwen, Copilot CLI, Kimi, Cline, Roo/Kilo, OpenCode/MiMo/Kilo 7, Droid, Devin, Reasonix,
pi/Janus, FreeHand, Vibe, Codebuff, jcode, Qoder, Qoder CN, Codex-like Open Interpreter,
Goose/Crush/Forge/Amazon Q/Zed SQLite readers, Continue, VS Code, OpenHands, Deep Code,
Codewhale, oh-my-pi) for malformed JSONL, huge lines, missing files, unicode, empty sessions and
truncated lines; fix crashes and wrong counts with regression tests. No CLI command, MCP tool,
README command table or pack-check tool count changed.

## What landed

- **UTF-8 byte order mark** (`session-recap.ts` `stripBom`, `forEachLineBytes`): a transcript or
  JSON sidecar starting with U+FEFF made `JSON.parse` refuse its first line. BOM-prefixed fixture
  transcripts had lost their first prompt/title/session id/folder/turn time and
  `agentOfFile` took Codex, Cursor, Copilot CLI and Gemini CLI files for Claude Code; a BOM also
  made Cline/Roo task JSON parse to 0 tool calls. Now a leading BOM is dropped from the first
  streamed line, in every `parse*` text entry point, in the whole-file JSON sidecars
  (`readJson`/`parseJson` helpers and direct `readFile` sites), and in every head probe
  (`is*Session`, `readCodexHead`, `firstEvent`, `headSessionId`, `isCursorTranscript`, ...).
- **Cursor first line over the 256 KB head buffer**: `isCursorTranscript` now recognises the
  opening of a Cursor message when the first line is cut (a huge pasted first message) instead
  of misreading the file as Claude Code.
- **Timestamps a `Date` cannot represent** (`validTime`, `sanitizeTimes` in `session-recap.ts`):
  numeric timestamps were checked for finiteness only; `1e20` in a Reasonix `createdAt` or a pi
  `message.timestamp` made `export --html` throw `Invalid Date`. Numeric time readers (Reasonix,
  pi/Janus, Droid, Devin, OpenCode 1.x/2.x, Amazon Q, Goose, Forge, Crush, FreeHand, Kimi, jcode,
  Codebuff, omp) keep only ±8.64e15 ms, and `loadSession` / `loadForRow` sanitize any reader's
  session times as a last line of defence.
- **Missing, unreadable or corrupt transcripts no longer fail a whole list or search**: one
  removed session file, unreadable path or corrupt SQLite session database made `listSessions`
  and `searchSessions` reject, so `sessions`, `search`, `timeline`, `stats`, `files`, `heatmap`,
  `digest`, `projects`, `compare-agents`, `compare-folders`, `commands` and the MCP tools built
  on the list crashed for the folder. Both now skip a session that cannot be read and count it:
  `SessionList.unreadable` and `SearchResult.unreadable` (absent when 0). `SessionList.total`
  and `SearchResult.sessions` exclude unreadable ones; the terminal text, search Markdown/HTML
  scope and the `sessions` table note say `N session(s) could not be read and was/were skipped.`
  (all-unreadable says so rather than "no session found"). Row numbering stays 1..N.
- **Unicode truncation** (`sliceText` in `session-list.ts`): `shortText` and `snippetAround` cut
  by UTF-16 index and could split a surrogate pair (emoji, rare CJK) into a lone surrogate,
  shown as U+FFFD. Cuts now move inside a pair out of the way.
- Tests: new `backend/tests/session-parsers-hardening.test.ts` (17 tests, 859 assertions):
  - BOM: first-line-only stripping in `forEachLineBytes`/`forEachLine`; identical tool calls,
    touches, start/end and id for BOM-prefixed Claude Code, Codex, Cursor, Copilot CLI, Gemini
    CLI fixtures, Aider history, Cline/Roo JSON, VS Code replay log and jcode snapshot;
    `agentOfFile` and the streaming loaders on BOM files; a Cursor first line of 300 KB.
  - Times: `validTime` boundaries; `amazonQTime`/`gooseTime`/`forgeTime` refusing 1e20;
    out-of-range Reasonix/pi timestamps parsing without times and exporting HTML without
    throwing; `sanitizeTimes`.
  - Malformed / huge / truncated / empty: truncation at every line boundary of the five
    fixtures never throws and never exceeds the full counts; a mid-JSON cut line is skipped;
    garbage/`null`/arrays/invalid UTF-8 mixed in leave counts unchanged; empty files give an
    empty session through every streaming loader; 3 MB lines before, inside and after each
    fixture leave counts unchanged both in memory and streamed; CRLF equals LF.
  - Missing/unreadable: `listSessions` and `searchSessions` with a readable file, a removed file
    and a corrupt OpenCode database return the readable one with `unreadable: 2`, correct
    totals/indexes and notes in text/Markdown/HTML; `limit` counts the readable sessions it did
    not show; all-unreadable list text; `agentOfFile` on a missing path.
  - Unicode: surrogate-safe `shortText`/`snippetAround`/`sliceText`; a unicode Claude session
    (emoji/CJK/RTL/combining prompt, emoji file path, unicode command, test summary) counts 2
    calls, 1 prompt, 1 edited path, 1 command and a passing test; a JSON-escaped lone surrogate
    parses without throwing.

## Gates (cache copy `~/.cache/vibe-r13/r39-atlas-qa-parsers`)

- Typecheck: clean (`bun run typecheck` in `backend`: `tsc --noEmit`, exit 0).
- Build: ok (`bun run build` in `backend`: 346 modules, `dist/index.js` 3.80 MB, UI copied,
  333.5 KB).
- Pack-check: 21/21 checks passed (`node infra/scripts/pack-check.mjs`; 17 tools, unchanged).
- Focused tests: parser hardening 17 pass; 35 session parser suites 829 pass (10 of them
  re-run after the last edits: 249 pass); 24-file session-module / activity / export / setup
  batch 553 pass and 9 skip (the 5 setup-write built-CLI failures seen before `dist/` existed
  pass once it is built: setup-write 234 pass); 12-file activity / CLI / core / packaging batch
  176 pass. Unique total 1,547 pass / 9 skip / 0 fail across 72 files (opencode-recap, 28
  tests, ran in two batches).
- Full backend suite: not run: the queued `heavy.sh` job (`bun test --timeout 60000`) waited more than 20 minutes for a slot (machine load 80-270 from other agents; two other atlas heavy jobs held the slots) and was still waiting at the time-box. Every suite that touches the session modules, list/search, activity views, CLI, core, doctor, token-budget, packaging and setup-write was run focused (numbers above), with 0 failures (setup-write built-CLI passes once `dist/` is built). The lead should re-run the full suite at merge..
