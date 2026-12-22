# Vibe Atlas — status

Updated: 2026-12-23 (round 22, branch `r22/reasonix`: DeepSeek Reasonix (esengine/DeepSeek-Reasonix, tag studio-v2.61.0 = v2.61.0, commit cd20bb5, MIT, 35.9k stars; archived and no longer maintained since 2026-11-12, final release v2.61.0) both ways. Part 1, `recap` / `sessions` / `--agent reasonix`: home `$REASONIX_HOME` else `~/.reasonix` (Windows `%APPDATA%\reasonix`); state root `$REASONIX_STATE_HOME`, `[storage] state` in `config.toml`, else the home; sessions `<state>/projects/<slug>/sessions/<UTC timestamp>-<model>.jsonl` (slug: workspace path with `/`, `\`, `:` to `-`, lower-cased on Windows, 255-byte cap with fnv64a suffix) and `<state>/sessions/`; a transcript is one `provider.Message` per line; the native event log `<stem>.events.jsonl` (schema 1/3/4/5, `replace`/`append` fold, torn tail keeps its prefix) wins over the checkpoint, and 1.x's schema 2 DAG log is read (selected head, parent chain, patches/redactions, fork/rewind/select/retire); `<name>.jsonl.meta` gives the title (`custom_title` > `topic_title` > `preview`) and `updated_at` ordering; superseded rewind versions skipped; tools `edit_file`/`multi_edit`/`write_file` (lines from arguments, write not marked new), `move_file`/`delete_range`/`delete_symbol`/`notebook_edit`, `read_file`/`read_video`, `grep`/`glob`/`ls`/`code_index`, `bash` with `tool_execution.exitCode`/`state` (completed/failed/timed_out/cancelled/background_started/not_run) and `tool_failure` refusals; `--session` takes its session .jsonl. Part 2, `setup --write reasonix` / `--remove reasonix`: a `[[plugins]]` block (`name = "vibe-atlas"`, `command`, `args`) in `~/.reasonix/config.toml` (`$REASONIX_HOME/config.toml`, `%APPDATA%\reasonix\config.toml` on Windows), edited as plain TOML text (append, or replace only `command`/`args`; comments and user keys kept; a path with `${` refused), like `reasonix mcp add` writes it; reply names `reasonix mcp list`, project `reasonix.toml`/`.mcp.json` override and that it draws no MCP Apps views. Wired in every agent list, label map, README table/row/parser bullet, help text, MCP enum, dsh-plugin README, preload guard (no-real-reasonix.ts), recap-check section 48 (7 checks, 256/256), reasonix-recap.test.ts (18 tests) and setup-write cases (posix + win32). Layout pinned in `.lead/reasonix-layout.md` / logs/2026-12-23-r22-reasonix-layout.md; round log logs/2026-12-23-r22-reasonix.md. Source not installed or run; fixtures hand-written. Also carries main's ee2fc7c one-line aider test fix (the built-CLI test expects exit 0 + message) so the suite is green on the round-22 base. Gates: build ok, typecheck ok (backend + frontend), backend bun test 1799 pass / 2 skip / 0 fail (94 files; a first run under load had one built-CLI spawn test time out, which passed alone and in the clean rerun), recap-check 256/256.)
Updated: 2026-12-22 (round 21, branch `r21/setup`: audited every agent `recap`/`sessions` read (30, from `AGENT_LABELS`) against `setup --write`; 29 had an entry, the only one missing was Aider, and Aider has no MCP client — github.com/Aider-AI/aider v0.86.2 has no MCP option/module/dependency (issue #3314 open, PR #5539 open, unmerged) — so there is no config file to write. `setup --write aider` / `--remove aider` now name it, explain that, cite the source, point at `recap --agent aider`, and write nothing (exit 0); `NO_MCP_AGENTS`, `SetupAgent`; new guard test: every session agent is in `WRITE_AGENTS ∪ NO_MCP_AGENTS`; temp-HOME tests; README `--write` list + Aider paragraph, duplicate Codewhale row removed; log `logs/2026-12-22-r21-setup.md`. Gates: heavy queue waited at load 120-200, so the full gates did not run before 00:05; `bun test tests/setup-write.test.ts` from the cache copy (no dist built): 195 pass, 5 fail — all 5 are the 'built CLI' tests that spawn `backend/dist/index.js`, which was not built; every unit test, including the new aider and completeness tests, passes. Build, typecheck, full suite and recap-check left for the lead/follow-up.)
Updated: 2026-12-22 (round 21, branch `r21/perf`: performance on a large synthetic input — `backend/scripts/bench-recap.mjs` builds a 3,004-file git repo and 24 Claude Code transcripts (newest 400 tool calls, 13.4 MB, shell outputs up to ~300 KB) and measures wall time and peak RSS of `recap` (text, `--json`, `--markdown`, `--export`) and `sessions` (text, `--json --all`); the CPU profile showed the hot spot was module evaluation at startup (zod schemas and the MCP SDK, pulled in by a static import of `server.ts` in `index.ts`): `--version` took 0.85–1.01 s; `VERSION` moved to `version.ts` and `createServer` is now `await import("./server.ts")` only where a server starts (`--version` now 0.17–0.22 s); A/B, median of 2 runs, same output sha256 on all six: `recap` 1667→1330 ms (−20.2 %), `recap --json` 1769→1219 (−31.1 %), `recap --markdown` 1793→1357 (−24.3 %), `recap --export` 1779→1149 (−35.4 %), `sessions` 1171→668 ms (−43.0 %), `sessions --json --all` 1261→530 ms (−58.0 %); peak RSS −1.3 % to −15.6 %; `backend/tests/recap-perf.test.ts` (7 tests) asserts golden recap/sessions output unchanged and fails if `index.ts` statically imports `server.ts` again; gates: build ok, typecheck ok (backend + frontend), backend `bun test` GATE_TEST, recap-check GATE_RECAP; log logs/2026-12-22-r21-perf.md)
Updated: 2026-12-22 (round 21, branch `r21/perf`: performance on a large synthetic input — `backend/scripts/bench-recap.mjs` builds a 3,004-file git repo and 24 Claude Code transcripts (newest 400 tool calls, 13.4 MB, shell outputs up to ~300 KB) and measures wall time and peak RSS of `recap` (text, `--json`, `--markdown`, `--export`) and `sessions` (text, `--json --all`); the CPU profile showed the hot spot was module evaluation at startup (zod schemas and the MCP SDK, pulled in by a static import of `server.ts` in `index.ts`): `--version` took 0.85–1.01 s; `VERSION` moved to `version.ts` and `createServer` is now `await import("./server.ts")` only where a server starts (`--version` now 0.17–0.22 s); A/B, median of 2 runs, same output sha256 on all six: `recap` 1667→1330 ms (−20.2 %), `recap --json` 1769→1219 (−31.1 %), `recap --markdown` 1793→1357 (−24.3 %), `recap --export` 1779→1149 (−35.4 %), `sessions` 1171→668 ms (−43.0 %), `sessions --json --all` 1261→530 ms (−58.0 %); peak RSS −1.3 % to −15.6 %; `backend/tests/recap-perf.test.ts` (7 tests) asserts golden recap/sessions output unchanged and fails if `index.ts` statically imports `server.ts` again; gates: build ok, typecheck ok (backend + frontend), recap-check 242/242, backend `bun test` 1751 pass / 2 skip / 0 fail (92 files; 1744 + 7 new, main's 2 skips unchanged); log logs/2026-12-22-r21-perf.md)
Updated: 2026-12-23 (round 21, branch `r21/janus`: Janus (janus-sh/Janus v0.3.2, commit acf2763, MIT, a wrapper around the pi coding-agent engine 1.6.1) both ways: `recap` / `sessions` / `--agent janus` read Janus's pi-format JSONL sessions under `~/.janus/agent/sessions/--<folder>--/<ts>_<id>.jsonl` ($JANUS_HOME/agent, $JANUS_CODING_AGENT_DIR, $JANUS_CODING_AGENT_SESSION_DIR, the `sessionDir` setting in `.janus/settings.json`; shared pi 1.6.1 parser, Janus wording for unknown outcomes); `setup --write janus` / `--remove janus` adds `mcpServers.vibe-atlas` to `~/.janus/agent/mcp.json` ($JANUS_HOME, $JANUS_CODING_AGENT_DIR, legacy $ANUS_HOME), entry `{ command, args }`, user keys kept, no `--global`; every agent list, label map, README table/parser bullet, help text, MCP enum, preload guard (no-real-janus.ts), recap-check section 47 (8 checks), janus-recap.test.ts and setup-write janus cases carry janus. Layout pinned in `.lead/janus-layout.md` / logs/2026-12-22-r21-janus-layout.md. DeepSeek Reasonix stays WAIT (unmaintained banner). Source not installed or run; fixtures hand-written.)
Updated: 2026-12-23 (round 21, branch `r21/janus`: Janus (janus-sh/Janus v0.3.2, commit acf2763, MIT, a wrapper around the pi coding-agent engine 1.6.1) both ways: `recap` / `sessions` / `--agent janus` read Janus's pi-format JSONL sessions under `~/.janus/agent/sessions/--<folder>--/<ts>_<id>.jsonl` ($JANUS_HOME/agent, $JANUS_CODING_AGENT_DIR, $JANUS_CODING_AGENT_SESSION_DIR, the `sessionDir` setting in `.janus/settings.json`; shared pi 1.6.1 parser, Janus wording for unknown outcomes); `setup --write janus` / `--remove janus` adds `mcpServers.vibe-atlas` to `~/.janus/agent/mcp.json` ($JANUS_HOME, $JANUS_CODING_AGENT_DIR, legacy $ANUS_HOME), entry `{ command, args }`, user keys kept, no `--global`; every agent list, label map, README table/parser bullet, help text, MCP enum, preload guard (no-real-janus.ts), recap-check section 47 (7 checks), janus-recap.test.ts and setup-write janus cases carry janus. Layout pinned in `.lead/janus-layout.md` / logs/2026-12-22-r21-janus-layout.md. DeepSeek Reasonix stays WAIT (unmaintained banner). Source not installed or run; fixtures hand-written. Gates: build ok, typecheck ok (backend + frontend), backend bun test 1762 pass / 2 skip / 0 fail, recap-check 249/249.)
Updated: 2026-12-22 (round 20, branch `r20/qa-jcode`: independent QA of jcode on main df1c05b; found and fixed 4 divergences from jcode v1.11.7's own load: `display_role: "jarvis_user"` prompts were skipped, no first-prompt title fallback when the session has no title, journal `meta` was sticky instead of replacing (cleared custom_title / save_label / title stuck), and duplicate message ids inside a snapshot were not dropped (jcode's `dedupe_messages_by_id`); jcode tests 21 -> 29 (meta-only journal entries, journal-only session, `.bak`/`.corrupt` ignored, corrupt index fallback, Windows/Linux path building, save_label precedence); gates: build ok, typecheck ok, test 1744 pass / 2 skip / 0 fail (91 files), recap-check 242/242; review reviews/2026-12-22-r20-jcode-qa.md)
Updated: 2026-12-22 (round 20, branch `r20/jcode`: jcode (github.com/1jehuang/jcode, MIT, tag v1.11.7, commit 632b29e) both ways: `recap` / `sessions` / `--agent jcode` read `<home>/sessions/<id>.json` (a snapshot `Session`) plus `<id>.journal.jsonl` (append-only entries replayed over it with jcode's own JournalReplayDedupe: stale prefix skipped, seen message ids dropped, meta applied); `<home>` is `$JCODE_HOME` as given else `~/.jcode`; the recent-session index `session-metadata-v1.sqlite3` (`recent_sessions`, ordered by COALESCE(last_active_at_ms, updated_at_ms) DESC) is used when readable, else the snapshots' `working_dir`; titles `custom_title` > `save_label` when saved > the generated `title`; bash exit code from its appended `Exit code: N` tail and test summaries from the runner, background starts / foreground timeouts promoted to background / reload continuations unknown, gate refusals and skipped calls not run, no result unknown; `edit` (alias `multiedit`), `write` (new from its `Created ...` result), `apply_patch` (alias `patch`: Codex `*** Begin Patch` or unified diff, add/update/delete/move), `read`, `agentgrep`; `setup --write jcode` / `--remove jcode` edit `servers` (its alias `mcpServers` when that is the spelling the file already uses) in `~/.jcode/mcp.json` (`$JCODE_HOME/mcp.json`), plain JSON, `{ command, args }` no `--root`, user's env/shared/url/headers/enabled/disabled/timeout_secs kept, a path with `${` refused; jcode mounts MCP-UI `ui://` resources as inline applets, so the map can draw there; a project's `.jcode/mcp.json`, `.mcp.json` or `.claude/mcp.json` overrides the user file; recap-check section 46 (8 checks); gates: build ok, typecheck ok (backend + frontend), test 1738 tests (91 files), two runs: 1735 pass / 2 skip / 1 wall-clock timeout each, both in live tests while the heavy queue paused the job at load >120 (first live-e2e.test.ts, then live-folders.test.ts; each passes alone: 8/8 in 8.5 s, 19 pass / 1 skip in 3.5 s), recap-check 242/242; log logs/2026-12-22-r20-jcode.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-batch`: pi (section 38), FreeHand (section 39), Open Interpreter (section 40), Deep Code CLI (section 41), Mistral Vibe (section 42), Amazon Q CLI (section 43), Codebuff (section 44) and MiMo Code (section 45) integrated onto main 0a920cf (Codewhale, oh-my-pi/omp, Forge); every agent list keeps all agents; logs logs/2026-12-22-r19-pi.md, logs/2026-12-22-r19-freehand.md, logs/2026-12-22-r19-openinterpreter.md, logs/2026-12-22-r19-deepcode.md, logs/2026-12-22-r19-vibe.md, logs/2026-12-22-r19-amazonq.md, logs/2026-12-22-r19-codebuff.md, logs/2026-12-22-r19-mimocode.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-codebuff`: Codebuff / Freebuff (CodebuffAI/freebuff) both ways: `recap` / `sessions` / `--agent codebuff` read `<config>/projects/<folder basename>/chats/<chatId>/chat-messages.json` with `run-state.json` (and `chat-title.txt`); `<config>` is `~/.config/manicode` ($FREEBUFF_CONFIG_DIR when absolute; os.homedir()); tool blocks with run-state results matched by toolCallId, sub-agent blocks read with their parent; `str_replace` / `write_file` / `apply_patch` line counts from their arguments or diff (proposals are drafts, not edits; failed edits counted), reads (`read_files`, `read_subtree`), searches (`code_search`, `glob`, `list_directory`, `find_files`), `run_terminal_command` exit codes, timeouts, background starts and spawn failures from run-state (test runner summaries otherwise; no run-state: ordered but untimed, no replay); `setup --write codebuff` / `--remove codebuff` edit `mcpServers` in the user's `~/.agents/mcp.json` (never behind the project trust gate; plain JSON, `{ command, args }`, no --root; a repository's `.agents/mcp.json` overrides it and needs trust). Codebuff draws no MCP Apps views: the map is a link. Source: public snapshot HEAD 9d361ed (9d361eda4ed457c1d095e5583a1b48cf9f6245ce), no tag; not run. recap-check section 44 (after omp 36, Forge 37, pi 38, FreeHand 39, Open Interpreter 40, Deep Code CLI 41, Mistral Vibe 42, Amazon Q CLI 43); gates: build ok, typecheck ok, test 1542 pass / 2 skip / 0 fail (83 files), recap-check 193/193; log logs/2026-12-22-r19-codebuff.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-freehand`: FreeHand (microsoft/FreeHand) both ways: `recap` / `sessions` / `--agent freehand` read `~/.freehand/sessions/<id>/` ($FREEHAND_HOME): session.json (cwd, project, created, title), transcript.json (Responses / Anthropic / Chat items; exit tails) and log/journal.jsonl (bash tool calls, exit codes, killed, tool_error, rewinds; output files for test summaries), journal first; bash is its only tool so its touches are runs (files changed by commands from git); `setup --write freehand` / `--remove freehand` edit `mcp_servers` in `~/.freehand/config.json` ($FREEHAND_HOME), plain JSON, no --root, `persistent` kept; setup prints `freehand mcp add vibe-atlas -- ...`. FreeHand draws no MCP Apps views: the map is a link. Source: commit e8dfbed (no tag, v0.1.6); not run. Squash-merged into r19/atlas-batch on main 0a920cf (Codewhale, omp, Forge, pi); recap-check section 39 (after omp 36, Forge 37, pi 38); log logs/2026-12-22-r19-freehand.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-batch`: integration of pi (earendil-works/pi) onto main 0a920cf (Codewhale, oh-my-pi/omp, Forge): recap / sessions / --agent pi, setup --write pi, every agent list keeps all agents; recap-check section 38 after omp 36 and Forge 37; log logs/2026-12-22-r19-pi.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-omp`: oh-my-pi (can1357/oh-my-pi, `omp`, a pi fork) both ways: `recap` / `sessions` / `--agent omp` read `<agent dir>/sessions/<encoded folder>/<time>_<id>.jsonl` (`~/.omp/agent/sessions`, `$PI_CODING_AGENT_DIR`, `$PI_CONFIG_DIR`, named profiles `OMP_PROFILE`/`PI_PROFILE`, `$XDG_DATA_HOME/omp/sessions` once migrated; a fixed-width 256-byte title slot, v3 header, JSONL message entries; active branch only, fork copies skipped; `edit` replace `old_string`/`new_string` or older `oldText`/`newText`, patch/freeform inputs, `write`, `read`, `grep`/`glob`/`ast_grep`, `bash` exit codes from `details.exitCode` / `[exit code N]`, timeouts, background jobs, sub-agent transcripts beside the parent; `write` created-not-known and freeform edit line counts limits); `setup --write omp` / `--remove omp` edit `mcpServers` in `~/.omp/agent/mcp.json` (`$PI_CODING_AGENT_DIR`, profiles, `$PI_CONFIG_DIR`), `{ type: stdio, command, args }`, plain JSON, no --root, `${` paths refused, user keys kept; oh-my-pi draws no MCP Apps views: the map is a link. Source: tag v19.8.8, commit 70577af; oh-my-pi not run. Rebased onto 75f8298 keeping OpenHands and Codewhale; recap-check section 36 (34 is pi's, 35 Codewhale's); gates (cache copy, nice 19: heavy queue was congested): build ok, typecheck ok, test 1486 pass / 2 skip / 0 fail, recap-check 181/181; log logs/2026-12-22-r19-omp.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-pi`: pi (earendil-works/pi) both ways: `recap` / `sessions` / `--agent pi` read `~/.pi/agent/sessions/--<folder>--/<ts>_<id>.jsonl` ($PI_CODING_AGENT_DIR moves the agent dir; $PI_CODING_AGENT_SESSION_DIR or the `sessionDir` setting names another folder, matched by header `cwd`; JSONL header + tree entries: message (user / assistant toolCall blocks / toolResult / bashExecution), session_info name as the title; edit lines from pi's unified `patch` in details, else the arguments; write counts its content lines, not marked new; read, grep, find, ls; bash and powershell exit codes from pi's status line (`Command exited with code N`, timeout / aborted / signal unknown); /tree branches count, /fork copies from `parentSession` skipped by id; version 1 files read); `setup --write pi` / `--remove pi` edit `mcpServers` in `~/.pi/agent/mcp.json` ($PI_CODING_AGENT_DIR), plain JSON, `{ command, args }` as `pi mcp add` writes it, user keys (enabled, exposure, toolExposure, timeout, protocol, description) kept, no --root; setup prints `pi mcp add vibe-atlas -- ...`. pi reaches MCP tools through codemode by default and draws no MCP Apps views (`ui://` left out): the map is a link. Source: tag v1.11.0, commit 968e938; pi not run. Squash-merged into r19/atlas-batch on main 0a920cf (Codewhale, omp, Forge); recap-check section 38 (after omp 36 and Forge 37); gates on 75f8298: build ok, typecheck ok, test 1490 tests 1488 pass / 2 skip / 0 fail, recap-check 181/182 (the unrelated live-mode check failed under load; pi's 7 pass); log logs/2026-12-22-r19-pi.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-oi`: Open Interpreter (openinterpreter/openinterpreter, a Codex fork) both ways: `recap` / `sessions` / `--agent open-interpreter` read its rollouts from `$INTERPRETER_HOME` or `~/.openinterpreter` (`CODEX_HOME` is ignored), `sessions/YYYY/MM/DD/rollout-*.jsonl` in Codex's format (the existing Codex reader, told apart by the home folder; titles from its `session_index.jsonl`); `setup --write open-interpreter` / `--remove open-interpreter` add `[mcp_servers.vibe-atlas]` to its user `config.toml`, as Codex's writer does, no --root, and an `INTERPRETER_HOME` that does not exist is refused. Source: tag rust-v0.0.71, commit cc09c2e; Open Interpreter not run. recap-check section 40 (after omp 36, Forge 37, pi 38, FreeHand 39); log logs/2026-12-22-r19-openinterpreter.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-deepcode`: Deep Code CLI (lessweb/deepcode-cli v0.7.2, commit 09e1e49) both ways: `recap` / `sessions` / `--agent deepcode` read `~/.deepcode/projects/<project-code>/<session-id>.jsonl` (JSONL SessionMessages; the project code is the path with separators as `-`, over 64 chars the folder name + 16 hex SHA-256; `sessions-index.json` names the folder and each session's `summary` title; `VIBE_ATLAS_DEEPCODE_DIR` for tests), edits from `diff_details` or `old_string`/`new_string` (an edit naming only its `snippet_id` resolves to the file its read / write result registered), bash exit codes / timeouts / refused calls from its result envelope, test summaries; and `setup --write deepcode` / `--remove deepcode` add `mcpServers.vibe-atlas` (`{ command, args }`, no `--root`) to `~/.deepcode/settings.json`, keeping the `env` block and other settings, plain JSON, backed up and restored exactly. Deep Code is a terminal: the map answers in text; no MCP Apps. `deepcode-recap.test.ts` 17 tests, Deep Code cases in setup-write.test.ts, recap-check section 41 (after omp 36, Forge 37, pi 38, FreeHand 39, Open Interpreter 40) (6 checks); log `logs/2026-12-22-r19-deepcode.md`).Updated: 2026-12-22 (round 19, branch `r19/atlas-omp`: oh-my-pi (can1357/oh-my-pi, `omp`, a pi fork) both ways: `recap` / `sessions` / `--agent omp` read `<agent dir>/sessions/<encoded folder>/<time>_<id>.jsonl` (`~/.omp/agent/sessions`, `$PI_CODING_AGENT_DIR`, `$PI_CONFIG_DIR`, named profiles `OMP_PROFILE`/`PI_PROFILE`, `$XDG_DATA_HOME/omp/sessions` once migrated; a fixed-width 256-byte title slot, v3 header, JSONL message entries; active branch only, fork copies skipped; `edit` replace `old_string`/`new_string` or older `oldText`/`newText`, patch/freeform inputs, `write`, `read`, `grep`/`glob`/`ast_grep`, `bash` exit codes from `details.exitCode` / `[exit code N]`, timeouts, background jobs, sub-agent transcripts beside the parent; `write` created-not-known and freeform edit line counts limits); `setup --write omp` / `--remove omp` edit `mcpServers` in `~/.omp/agent/mcp.json` (`$PI_CODING_AGENT_DIR`, profiles, `$PI_CONFIG_DIR`), `{ type: stdio, command, args }`, plain JSON, no --root, `${` paths refused, user keys kept; oh-my-pi draws no MCP Apps views: the map is a link. Source: tag v19.8.8, commit 70577af; oh-my-pi not run. Rebased onto 75f8298 keeping OpenHands and Codewhale; recap-check section 36 (34 is pi's, 35 Codewhale's); gates (cache copy, nice 19: heavy queue was congested): build ok, typecheck ok, test 1486 pass / 2 skip / 0 fail, recap-check 181/181; log logs/2026-12-22-r19-omp.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-vibe`: Mistral Vibe (mistralai/mistral-vibe, tag v3.2.7, commit c3b1461) both ways: `recap` / `sessions` / `--agent vibe` read `<VIBE_HOME>/logs/session/session_<stamp>_<id>/` (`meta.json` + `messages.jsonl`; `$VIBE_HOME` or `~/.vibe`, `session_logging.save_dir` / `session_prefix` in `<VIBE_HOME>/config.toml` honoured; LLMMessage records: `assistant` `tool_calls`, `tool` messages with `<tool_error>` / `<user_cancellation>` tags and `tool_result.output`; edit / write_file line counts from the arguments, read_file, grep, bash exit codes from CapturedShellResult / ExperimentalBashResult; no per-message times, so untimed; task sub-agents counted as calls only; messages.jsonl or its folder by --session); `setup --write vibe` / `--remove vibe` edit `[[mcp_servers]]` in `~/.vibe/config.toml` as plain TOML text (append a block, or replace only command / args values: comments and the user's keys kept), no --root; setup prints the block. The Vibe CLI draws no MCP Apps views: the map is a link. Mistral Vibe not run. recap-check section 34; gates: build ok, typecheck ok, test 1490 pass / 2 skip / 0 fail, recap-check 181/181; log logs/2026-12-22-r19-vibe.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-amazonq`: Amazon Q CLI (aws/amazon-q-developer-cli, the `q` command) both ways: `recap` / `sessions` / `--agent amazon-q` read its conversations from `<data local dir>/amazon-q/data.sqlite3` (SQLite through sqlite-read.ts, like Goose and Crush; `conversations (key, value)` since migration 7, key the folder, value the `ConversationState` JSON; `fs_write` edits, `fs_read` reads and searches, `execute_bash`/`execute_cmd` exit codes from the result JSON; one conversation per folder) and `setup --write amazon-q` / `--remove amazon-q` write `mcpServers.vibe-atlas` into `~/.aws/amazonq/mcp.json` (plain JSON, `{ command, args }`, keys `q mcp add` sets kept; Amazon Q is a terminal, so the reply says the map is a link); checked at tag v1.19.7, commit cf39ab6, not run; see `logs/2026-12-22-r19-amazonq.md`).
Updated: 2026-12-22 (round 19, branch `r19/atlas-codewhale`: Codewhale (github.com/codewhale-hq/Codewhale, the Rust terminal, web and desktop agent) both ways: `recap` / `sessions` / `--agent codewhale` read `<home>/sessions/<id>.json` (compact JSON `SavedSession` with `messages` or a `journal` whose active path from `leaf_id` is the transcript; `$CODEWHALE_HOME` absolute, else `~/.codewhale`, legacy `~/.deepseek/sessions`; approval receipts `<id>/approval_receipts.jsonl` for old sessions without a journal; sub-agent transcripts under `<workspace>/.codewhale/state/subagent-transcripts/`; `write` / `edit` line counts from the kept unified diff, `apply_patch` from `PatchResult`, `bash` exit 0 or `Command exited with code N`, timeout / background / refused / no result; title from `metadata.title`, `New Session` skipped; `session_index.jsonl` not read). `setup --write codewhale` / `--remove codewhale` edit `servers` in `~/.codewhale/mcp.json` (`$CODEWHALE_HOME`, `$CODEWHALE_MCP_CONFIG` absolute, legacy `~/.deepseek/mcp.json`), plain JSON, `mcpServers` alias respected, no --root, user entry keys kept; setup prints `codewhale mcp add vibe-atlas --command ... --arg ...`. Codewhale Desktop and `codewhale web` render MCP Apps (`ui://`), the terminal TUI answers in text; a project `.codewhale/mcp.json` needs trust and `/mcp approve`. Source: tag v0.10.5, commit fbfb047; not run. recap-check section 35; gates: build ok, typecheck ok, test 1454 pass / 2 skip / 5 fail (all five load timeouts, each passed alone: setup-write + git-edge + git-range 156, e2e 42), recap-check 175/175; log logs/2026-12-22-r19-codewhale.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-freehand`: FreeHand (microsoft/FreeHand) both ways: `recap` / `sessions` / `--agent freehand` read `~/.freehand/sessions/<id>/` ($FREEHAND_HOME): session.json (cwd, project, created, title), transcript.json (Responses / Anthropic / Chat items; exit tails) and log/journal.jsonl (bash tool calls, exit codes, killed, tool_error, rewinds; output files for test summaries), journal first; bash is its only tool so its touches are runs (files changed by commands from git); `setup --write freehand` / `--remove freehand` edit `mcp_servers` in `~/.freehand/config.json` ($FREEHAND_HOME), plain JSON, no --root, `persistent` kept; setup prints `freehand mcp add vibe-atlas -- ...`. FreeHand draws no MCP Apps views: the map is a link. Source: commit e8dfbed (no tag, v0.1.6); not run. recap-check section 36; gates queued via heavy.sh but not started before 11:30 (load over 80): typecheck once failed on an unused test variable (fixed), single test files pass (freehand 17, setup freehand 5); log logs/2026-12-22-r19-freehand.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-mimocode`: MiMo Code (XiaomiMiMo/MiMo-Code, an OpenCode 1.x fork) both ways: `recap` / `sessions` / `--agent mimocode` reuse the OpenCode reader as a third flavor (`MIMOCODE_FLAVOR`: `mimocode.db` / `mimocode-<channel>.db` / `$MIMOCODE_DB` in `$MIMOCODE_HOME/data`, `$XDG_DATA_HOME/mimocode` or `~/.local/share/mimocode` on every platform — the README's macOS Library path is not in the code at v0.1.18; 1.x `session` / `message` / `part` tables, snake_case `file_path` / `old_string` / `new_string` / `patch_text`, `notebook_edit`, sub-agents by `parent_id`) and `setup --write mimocode` / `--remove mimocode` write `mcp` in `mimocode.json` (or `mimocode.jsonc` / `.mimocode/` it has; `--global` `$MIMOCODE_HOME/config` or `~/.config/mimocode`; JSONC kept, `timeout` / `sampling` / `alwaysDirectTools` kept, `{env:...}` / `{file:...}` paths refused, no MCP Apps). Source: v0.1.18 c76be68; not run. recap-check section 38; log logs/2026-12-22-r19-mimocode.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-openhands`: OpenHands (All-Hands-AI/OpenHands: the CLI `openhands` and the GUI Agent Canvas `agent-canvas`) both ways: `recap` / `sessions` / `--agent openhands` read saved conversations (`<conversations>/<id hex>/events/event-00000-<id>.json` with `base_state.json` and `meta.json`: CLI `~/.openhands/conversations` ($OPENHANDS_CONVERSATIONS_DIR, $OPENHANDS_PERSISTENCE_DIR), Agent Canvas `~/.openhands/agent-canvas/dev_conversations` and `conversations` ($OH_CONVERSATIONS_PATH, $OH_CANVAS_SAFE_STATE_DIR); MessageEvent / ActionEvent / ObservationEvent; file_editor counts from the whole file before and after, terminal exit codes, grep / glob, apply_patch); `setup --write openhands` / `--remove openhands` edit `mcpServers` in `~/.openhands/mcp.json` ($OPENHANDS_PERSISTENCE_DIR), plain JSON, no --root, `enabled` kept; setup prints `openhands mcp add vibe-atlas --transport stdio ...`. Agent Canvas's own settings.json MCP map is not edited. Neither the CLI nor Agent Canvas draws MCP Apps: the map is a link. Source: OpenHands v1.58.0 c83a461, software-agent-sdk v1.73.1 4193e04, OpenHands-CLI 1.16.0 2963442; not run. recap-check section 33; gates: build ok, typecheck ok, test 1433 pass / 2 skip / 0 fail, recap-check 169/169; log logs/2026-12-22-r19-openhands.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-forge`: Forge (tailcallhq/forgecode, formerly antinomyhq/forge) both ways: `recap` / `sessions` / `--agent forge` read Forge's SQLite database `<base>/.forge.db` ($FORGE_CONFIG, else ~/forge when that folder exists, else ~/.forge; one database for every project, a conversation found by the `<current_working_directory>` in its system prompt; `conversations.context` JSON with `{ message: { text | tool } }` entries and the earlier direct shape; edits `write` / `patch` / `multi_patch` / `remove` / `undo` with line counts from Forge's diff text, `read`, `fs_search` / `sem_search`, `shell` exit codes from `<shell_output exit_code>`, permission refusal, timeout, signal-killed and no-result commands unknown; sub-agent conversations read with their parent; each touch an order-only time from the conversation's creation, no replay) and `setup --write forge` / `--remove forge` add `mcpServers.vibe-atlas` (`{ command, args }`, user's `timeout` and `disable` kept) to Forge's user `.mcp.json` (`$FORGE_CONFIG/.mcp.json`, `~/forge/.mcp.json` when that folder exists, else `~/.forge/.mcp.json`; a project's own `.mcp.json` wins; plain JSON, serde_json). Source: tag v2.14.0, commit 6ab58df3d8f11ce52c8d182359f4c76e74f29c0f. Fixtures hand-written; Forge not installed or run. recap-check section 37 (after Codewhale's 35 and omp's 36); pre-rebase gates: build ok, typecheck ok, test 1463 pass / 2 skip / 1 built-CLI timeout under load, recap-check 175/175; single-file tests pass on the rebased tree; log logs/2026-12-22-r19-forge.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-crush`: Crush (charmbracelet/crush) both ways: `recap` / `sessions` / `--agent crush` read `<project>/.crush/crush.db` (SQLite through sqlite-read.ts, like Goose; the data folder Crush's `projects.json` lists for the folder, a relative `$CRUSH_DATA_DIR` or `data_directory` honoured; edit / multiedit / write line counts from Crush's own stored diff counts, view reads, ls / glob / grep searches, bash exit codes from Crush's verdict line, background runs via job_output or the job report, `!` commands, sub-agent sessions read with their parent; `crush.db` by path to --session); `setup --write crush` / `--remove crush` edit `mcp` in Crush's global `crush.json` (`$CRUSH_GLOBAL_CONFIG`, `$XDG_CONFIG_HOME/crush`, `~/.config/crush`, Windows too), `{ type: stdio, command, args }` with `$` / backquote / backslash escaped for Crush's expansion, no --root; setup prints the crushrc `mcp add` line. Crush draws no MCP Apps views: the map is a link. Source: tag v1.1.0, commit fab3133; Crush not run. recap-check section 32; gates: build ok, typecheck ok, test 1411 pass / 2 skip / 0 fail, recap-check 163/163; log logs/2026-12-22-r19-crush.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-kimi`: Kimi CLI (MoonshotAI/kimi-cli) both ways: `recap` / `sessions` / `--agent kimi` read `~/.kimi/sessions/<md5 of the folder>/<id>/wire.jsonl` ($KIMI_SHARE_DIR honoured; `kimi.json` names the folders; ToolCall / ToolResult wire messages, edit lines from the `diff` display blocks, Shell exit codes from its result messages, foreground sub-agents from SubagentEvent and background ones from `subagents/<id>/wire.jsonl`, retried steps and /fork copies skipped; pre-0.59 sessions have no wire log and are not read); `setup --write kimi` / `--remove kimi` edit `mcpServers` in `~/.kimi/mcp.json` ($KIMI_SHARE_DIR), plain JSON, no --root; setup prints `kimi mcp add --transport stdio vibe-atlas -- ...`. No Kimi CLI front end renders MCP Apps: the map is a link. Source: tag 1.52.0, commit 9ab1286; Kimi CLI not run. recap-check section 31; gates: build ok, typecheck ok, test 1381 pass / 2 skip / 0 fail, recap-check 157/157; log logs/2026-12-22-r19-kimi.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-qwen`: Qwen Code (QwenLM, a Gemini CLI fork) both ways: `recap` / `sessions` / `--agent qwen` read `~/.qwen/projects/<project>/chats/<id>.jsonl` ($QWEN_RUNTIME_DIR, advanced.runtimeOutputDir, $QWEN_HOME honoured; ChatRecordingService records with Gemini-style parts, display envelopes opened, sub-agents under subagents/ read with their parent) and pre-v0.4.0 `tmp/<sha256>/chats/session-*.json` through the Gemini CLI parser; `setup --write qwen` / `--remove qwen` edit `mcpServers` in `~/.qwen/settings.json` ($QWEN_HOME), comments kept, no --root. Source: tag v0.30.9, commit 07cb75e; Qwen Code not run. The map draws in its Web Shell (qwen serve, desktop app), not the terminal. recap-check section 30; log logs/2026-12-22-r19-qwen.md)
Updated: 2026-12-22 (round 19, branch `r19/atlas-goose`: Goose (Block's agent, CLI and desktop) both ways: `recap` / `sessions` / `--agent goose` read `sessions/sessions.db` (SQLite in Goose's data folder, `~/.local/share/goose` or `%APPDATA%\Block\goose\data`, `$GOOSE_PATH_ROOT/data`; one row per session with its working folder, messages with a time each, `developer__shell` exit codes from the structured result, `write` / `edit` and the older `text_editor`, sub-agent sessions read with their parent, pre-1.10 `.jsonl` files too); `setup --write goose` / `--remove goose` add a stdio entry under `extensions:` in `config.yaml` (no YAML dependency: a plain-block-YAML splice that keeps comments and refuses anything else; needs an existing file; no `--root`, Goose starts the server in the session's folder); Goose Desktop renders MCP Apps, so the map draws there, the CLI answers in text; source: block/goose `v1.64.0`, nothing installed or run; log `logs/2026-12-22-r19-goose.md`; on top of Continue and VS Code Copilot Chat: full suite 1332 pass / 2 skip / 0 fail, typecheck clean, recap-check 145/145 (Goose is section 28))
Updated: 2026-12-22 (round 19, branch `r19/atlas-vscode-chat`: `recap` / `sessions` / `--agent vscode`, the `session_recap` tool and the `--open` list read GitHub Copilot Chat in VS Code (agent mode): `<user data>/User/workspaceStorage/<id>/chatSessions/<session>.jsonl` (the append log of VS Code 1.109+, replayed) or `.json` (earlier), the folder from `workspace.json` (multi-root workspaces too), Code, Insiders, Code - OSS and VSCodium; edits from the `textEditGroup` / `externalEdit` / `workspaceEdit` parts (lines approximate: the replaced text is not kept), terminal runs with VS Code's own exit code, output and time, a taken-back request's edits marked as not happening, per-step times; shapes from microsoft/vscode tag 1.151.1 and vscode-copilot-chat tag v0.43.2026040705, nothing installed or run; `tests/vscode-recap.test.ts`, recap-check section 29).
Updated: 2026-12-22 (round 19, branch `r19/atlas-continue`: Continue (continue.dev: the VS Code and JetBrains extensions and `cn`) both ways: `recap` / `sessions` / `--agent continue`, the `session_recap` tool and the `--open` list read `sessions/<id>.json` + the `sessions.json` index in `~/.continue` (`$CONTINUE_GLOBAL_DIR`; the extension's file-URI workspace and `cn`'s path; agent-mode tools `edit_existing_file` (counted with no line counts: Continue keeps the snippet, not the result), `create_new_file`, `single_find_and_replace`, `multi_edit`, `run_terminal_command` with the outcome from the status Continue records, and `cn`'s Edit / Write / Bash with the diff in the result; no time per step, so no replay); `setup --write continue` / `--remove continue` write Atlas's own block file `.continue/mcpServers/vibe-atlas.yaml` (`--global`: `~/.continue/mcpServers/`), nothing else edited; Continue's chat renders MCP Apps (read in source, not run), `cn` reads config.yaml instead; source: continuedev/continue `v1.5.45` / `v2.1.0-vscode`, nothing installed or run; `continue-recap.test.ts` 24 tests, setup-write 114, suite 1252 pass 2 skip (one built-CLI test hit its 5 s limit under load 100+ and passes alone), typecheck clean, recap-check 132/132; log `logs/2026-12-22-r19-continue.md`).
Updated: 2026-12-21 (round 17, branch `r17/atlas-zed`: Zed (the editor's agent panel) both ways: `recap` / `sessions` / `--agent zed`, the `session_recap` tool and the `--open` list read Zed's `threads/threads.db` (SQLite in Zed's data folder, one row per thread, the thread's JSON zstd-compressed, found by `folder_paths`, sub-agent threads read with their parent, legacy first-panel threads too; edit lines from the diff Zed stores, command outcomes from the result's words; no time per step, so no replay; reading zstd needs Node 22.15+ or Bun, no dependency); `setup --write zed` / `--remove zed` add Vibe Atlas to the project's `.zed/settings.json` (`context_servers`, flat `{ command, args }`, `--root`) or with `--global` Zed's `settings.json` (`~/.config/zed/`, `%APPDATA%\Zed\`); JSONC comments kept, an old nested `source: custom` entry replaced, Zed does not draw the map and starts a project server only in a trusted worktree; source: zed-industries/zed `v1.33.0` (and `v0.230.0`), nothing installed or run; `zed-recap.test.ts` 28 tests, `setup-write.test.ts` 106, suite 1220 pass, recap-check 126/126; log `logs/2026-12-21-r17-zed.md`).
Updated: 2026-12-21 (round 16, branch `r16/atlas-aider`: `recap` / `sessions` / `--agent aider`, the `session_recap` tool and the `--open` list read Aider's `.aider.chat.history.md` (each `# aider chat started at` section one session; applied edits, the lines from the reply's edit blocks or from `git show --numstat` of the commits Aider names, `/test` and auto-lint outcomes from Aider's own words because it records no exit code, other commands "not recorded by Aider"; `AIDER_CHAT_HISTORY_FILE` and `chat-history-file:` followed); source: Aider `v0.86.2`, nothing installed or run; log `logs/2026-12-21-r16-aider.md`).
Updated: 2026-12-21 (round 16, branch `r16/roo-setup`: `setup --write roo|kilo` / `--remove` add Vibe Atlas to Roo Code (the project's `.roo/mcp.json`, plain JSON `mcpServers`, entry `{ type: stdio, command, args }` with `--root`; `--global` the `mcp_settings.json` in an editor's `rooveterinaryinc.roo-cline` globalStorage `settings/`, `--editor code|insiders|vscodium|cursor|windsurf`, no `--root`) and Kilo Code (OpenCode-like: the project's `kilo.json` or the `.kilo/` / `kilo.jsonc` file `kilo mcp add` would pick, `--global` `~/.config/kilo/kilo.json` / `$KILO_CONFIG_DIR`, key `mcp`, `type: local`, `command` array, JSONC kept); Roo's `disabled` / `alwaysAllow` / `timeout` / `watchPaths` / `disabledTools` and Kilo's `timeout` are kept, `${env:...}` / `{env:...}` paths refused; neither draws MCP Apps (no `ui://` handling in v3.54.0 / v7.10.0), the reply says so and that `recap --agent roo|kilo` works; from the sources, neither product run; `setup-write.test.ts` 99 tests, suite **1161 pass, 2 skip, 0 fail** (the copy has no `.git`, so one git test skips), typecheck clean).
Updated: 2026-12-21 (round 16, branch `r16/atlas-roo`: `recap` / `sessions` / `--agent roo` / `--agent kilo`, the `session_recap` tool and the `--open` list read Roo Code tasks (`rooveterinaryinc.roo-cline` globalStorage `tasks/<id>/`, native `tool_use` blocks with `ts`, `apply_diff` / `edit` / `edit_file` / `apply_patch`, `Exit code: N` results, delegated `new_task` tasks as sub-agents) and Kilo Code (Kilo 7's `~/.local/share/kilo/kilo.db` through the OpenCode reader, the earlier extension's tasks as Roo's); source: Roo-Code `v3.54.0` / `v3.35.0`, kilocode `v7.10.0`, nothing installed or run; log `logs/2026-12-21-r16-roo-kilo.md`).
Updated: 2026-12-21 (round 15, branch `r15/cline4`: `recap` / `sessions` / `--agent cline` also read Cline 4.x's own sessions (`~/.cline/data/db/sessions.db` + `sessions/<id>/<id>.messages.json`, SDK tools `editor`, `apply_patch`, `read_files`, `search_codebase`, `run_commands`; a 3.x task resumed in 4.x listed once), shapes from cline/cline tag v4.1.30 read not run; `cline-sdk-recap.test.ts` 19 tests, suite 1121 pass, recap-check 106/106; log `logs/2026-12-21-r14-cline.md`).
Updated: 2026-12-21 (round 15, branch `r15/cline-setup`: `setup --write cline` / `--remove cline` add Vibe Atlas to Cline's `cline_mcp_settings.json` (plain JSON, `mcpServers`, flat entry `{ type: stdio, command, args }` with `--root`): Cline 4.x's shared `~/.cline/data/settings/` file (`$CLINE_MCP_SETTINGS_PATH` / `$CLINE_DATA_DIR` / `$CLINE_DIR`) by default, Cline 3.x's VS Code `globalStorage/saoudrizwan.claude-dev/settings/` file when only that exists or with `--editor code|insiders|vscodium|cursor|windsurf` (`shared` forces 4.x); the user's `disabled` / `autoApprove` / `timeout` on the entry are kept; Cline's chat does not draw MCP Apps (no `ui://` reading in v3.88.1 or v4.1.30), the reply says so and that `recap --agent cline` reads its task files; from Cline's source, Cline not run; `setup-write.test.ts` 82 tests, suite **1101 pass, 2 skip, 0 fail**, typecheck clean).
Updated: 2026-12-21 (round 14, branch `r14/atlas-cline`: `recap`, `sessions`, `--agent cline`, the `session_recap` tool and the `--open` session list read Cline tasks (VS Code extension `saoudrizwan.claude-dev` globalStorage `tasks/<taskId>/api_conversation_history.json` + `ui_messages.json`, also `~/.cline/data`), shapes from cline/cline tag v3.88.1 read not run; Cline 4.x's own SDK sessions are not read; log `logs/2026-12-21-r14-cline.md`).
Updated: 2026-12-21 (round 14, branch `r14/setup`: `setup --write copilot` / `--remove copilot` add Vibe Atlas to GitHub Copilot CLI (`$COPILOT_HOME/mcp-config.json`, else `~/.copilot/`; entry shape confirmed in GitHub's docs and the `@github/copilot` package, read not run), the reply says the map does not draw in that terminal and `recap --agent copilot` works; opt-in `--vscode-file root` (off by default, owner decision pending) writes VS Code's entry to the project's `.mcp.json` instead of the deprecated `.vscode/mcp.json`; `setup-write.test.ts` 71 tests, suite **1074 pass, 1 skip, 0 fail**, typecheck clean).
Updated: 2026-12-21 (round 13, branch `r13/atlas-copilot`: `recap`, `sessions`, `--agent copilot`, the `session_recap` tool and the `--open` session list read GitHub Copilot CLI sessions (`~/.copilot/session-state/<id>/events.jsonl` and `workspace.yaml`, `$COPILOT_HOME`), format from the published `@github/copilot` package (1.0.62 `app.js` and `schemas/session-events.schema.json`, 0.0.345 / 0.0.370 for the older one-file log) and `@github/copilot-sdk` 1.0.34's event types; edits, reads, searches, commands with the exit code Copilot CLI writes (also for one read back later with `read_bash` or ended in the background), test summaries, sub-agents; synthetic fixture, no real Copilot CLI run captured; tests 1065 pass, 2 skip (the extra skip: the LF check needs a git checkout, run from a copy), recap-check 98/98; see `logs/2026-12-21-r13-copilot.md`).
Updated: 2026-12-21 (round 13, branch `r13/atlas-sqlite`: OpenCode's `opencode.db` once OpenCode has closed it (WAL mode, no `-wal`/`-shm` beside it) was not read by macOS's own SQLite (`/usr/bin/sqlite3`, `bun:sqlite` on a Mac: "unable to open database file", so those sessions were silently missing) and the other readers left a new `-wal` and a 32 KB `-shm` beside it; now every reader opens it as an `immutable` URI when there is no `-wal` (Baton's rule kept as the fallback), nothing is added beside the file; suite 1046 pass, 1 skip; `recap-check.mjs` 94/94 on Node 20, 22.16 and 24; see `logs/2026-12-21-r13-opencode.md`).
Updated: 2026-12-21 (round 13, branch `r13/oc-setup`: `setup --write opencode` / `--remove opencode` add Vibe Atlas to OpenCode, like Cursor: the project's `opencode.json` (or the `opencode.jsonc` / `.opencode/` file it has), `--global` the user file; `setup` prints the OpenCode member; see row "setup --write for OpenCode (round 13)").
Updated: 2026-12-21 (round 13, branch `r13/atlas-opencode`: `recap` and `sessions` read OpenCode sessions, all three ways OpenCode has kept them (1.0-1.1 JSON files, 1.2-1.19 and 2.x SQLite tables in `opencode.db`), with each command's exit code and test summary; see row "OpenCode sessions (round 13)").
Updated: 2026-12-21 (round 13, branch `r13/dogfood`: checked with mcp-app-check in CI. `bun run check:app` and the CI job `app-check` run the portfolio's MCP App checker, `--render --strict`, with real arguments from `infra/app-check.calls.json`: 28 pass, 0 warn, 0 fail before and after (also with `--snapshot-in-result` and `--live`); nothing to fix; `logs/2026-12-21-r13-app-check.md`).
Updated: 2026-12-21 (round 13, branch `r13/atlas-hosts`: `setup --write` also writes the two MCP Apps hosts, where the map draws inside the chat: `claude-desktop` (`claude_desktop_config.json`, then quit and reopen Claude Desktop) and `vscode` (the project's `.vscode/mcp.json`; `--global` prints VS Code's own `code --add-mcp` line); `setup` prints both entries; see row "setup --write for MCP Apps hosts (round 13)").
Updated: 2026-12-21 (round 12, branch `r12/atlas-setup`: `setup --write <agent>` adds Vibe Atlas to Claude Code, Codex, Cursor or Gemini CLI itself, after a diff and a question, with a backup, touching no other entry; `setup --remove <agent>` undoes it; `setup` also prints the Gemini CLI line; see row "setup --write (round 12)").
Updated: 2026-12-21 (round 11, branch `r11/atlas-gemini`: `recap` and `sessions` read Gemini CLI sessions, both its current JSONL log and the older one-JSON-object files, with each command's exit code and test summary; see row "Gemini CLI sessions (round 11)").
Updated: 2026-12-21 (round 10f, branch `r10/atlas-action`: a GitHub Action, `action.yml` at the root, recaps each pull request's commits with `recap --git --base/--head`: checklist and areas in the job summary, a warning per item to look at, an optional single comment; proven from another repository with act; see row "GitHub Action for pull requests (round 10f)"). Also 2026-12-20 (round 10c, branch `r10/win-release`: the release rehearsal `pack-check.mjs` and the git-install check run in the Windows CI job, both pass there; see the Windows row). Also 2026-12-20 (round 9, branch `r9/atlas-cursor`: `recap` and `sessions` read Cursor agent sessions, the editor's Agent and the `cursor-agent` CLI alike; test outcomes there are "unknown" with the reason, as Cursor's transcript holds no tool results; see row "Cursor sessions (round 9)"). Also 2026-12-20 (round 8c, branch `r8c/atlas`: a failed test run whose result is marked as an error is a failed test run, no longer "No test command ran"; Codex test runs that end in a `write_stdin` poll count; the web demo leads with the no-clone `npx -y github:...#main recap .` line; see row "Failed runs marked as errors (round 8c)"). Also 2026-12-20 (round 8, branch `r8/atlas`: `setup` run through `npx -y github:...` prints agent lines that start Vibe Atlas through npx pinned to the running commit's short hash, not npx's temporary cache folder; see row "setup from an npx install (round 8)"). Also 2026-12-20 (round 7c, branch `r7c/atlas`: `npx -y github:baytechgenai-max/vibe-atlas#main recap .` installs straight from GitHub, no clone and nothing on npm; "Tests not weakened" reads the lines of test files a `sed` or `recap --git` changed from git; see row "Install from GitHub; test lines from git (round 7c)"). Also 2026-12-20 (round 7, branch `r7/atlas-perf`: measured on `facebook/react` 7.4k, `kubernetes/kubernetes` 32k and `torvalds/linux` 97k files; the map of Linux no longer leaves out `kernel/`, `mm/`, `net/`; `recap` of a long session against a big change 126 s → 7.9 s; see row "Big repositories (round 7)"). Also 2026-12-20 (round 6, branch `r6/atlas`: the first run from a clone is six commands and `vibe-atlas setup` prints the line for Claude Code, Codex or Cursor; `npm ci` from a `package-lock.json` pinned to `bun.lock`; real Claude Code and Cursor CLI sessions with Vibe Atlas; a commit made just before the prompt no longer counts as the agent's). Also 2026-12-20 (every recap leads with "Before you trust it", a review checklist: did the last test run pass after the last code edit, tests changed or weakened, scope, sensitive files, risky commands, where it struggled; `recap --markdown` for pull requests; each Claude Code call counted once, it was counted twice on current versions; risk flags read only what the shell runs; `recap` from a subfolder; branch `r5/r5-atlas`). Also 2026-12-19 (in a chat the map polls on its own only with `--live`, stops after one call a person had to approve or refused, and never sends an absolute path in its own tool calls; branch `r4/poll`). Also 2026-12-19 (QA fixes to `recap`: non-ASCII names, deletions, line counts, Codex patches in documents, the export's home scrub; branch `r4/qa-fix`). Also 2026-12-19 (`sessions` lists a folder's Claude Code and Codex sessions, `recap <n>` picks one, `recap --export` writes a shareable HTML file, the `--open` view lists and switches sessions; branch `r4/sessions`). Also 2026-12-19 (`recap` names the files a session's shell commands changed, from git, and reads Codex sessions; branch `r4/atlas`). Earlier: 2026-12-17 (`recap --open` replays the session on a timeline under the map; `recap`: what the last Claude Code session touched, from its transcript; hexagon scorecard in `reviews/2026-12-17-hexagon.md`). This is the single status page for the product, updated in place: what works,
Updated: 2026-12-20 (round 10d, branch `r10/atlas-dsh`: the `dsh-mcp-apps` route is verified in a real `dsh` web chat with a scripted stand-in for the model and no API key: with `allowAppToolCalls: allow` the map draws inline; the dsh plugin no longer offers the model the view's own two tools; see row "dsh" and Open issue 1). Also 2026-12-20 (round 9, branch `r9/atlas-cursor`: `recap` and `sessions` read Cursor agent sessions, the editor's Agent and the `cursor-agent` CLI alike; test outcomes there are "unknown" with the reason, as Cursor's transcript holds no tool results; see row "Cursor sessions (round 9)"). Also 2026-12-20 (round 8c, branch `r8c/atlas`: a failed test run whose result is marked as an error is a failed test run, no longer "No test command ran"; Codex test runs that end in a `write_stdin` poll count; the web demo leads with the no-clone `npx -y github:...#main recap .` line; see row "Failed runs marked as errors (round 8c)"). Also 2026-12-20 (round 8, branch `r8/atlas`: `setup` run through `npx -y github:...` prints agent lines that start Vibe Atlas through npx pinned to the running commit's short hash, not npx's temporary cache folder; see row "setup from an npx install (round 8)"). Also 2026-12-20 (round 7c, branch `r7c/atlas`: `npx -y github:baytechgenai-max/vibe-atlas#main recap .` installs straight from GitHub, no clone and nothing on npm; "Tests not weakened" reads the lines of test files a `sed` or `recap --git` changed from git; see row "Install from GitHub; test lines from git (round 7c)"). Also 2026-12-20 (round 7, branch `r7/atlas-perf`: measured on `facebook/react` 7.4k, `kubernetes/kubernetes` 32k and `torvalds/linux` 97k files; the map of Linux no longer leaves out `kernel/`, `mm/`, `net/`; `recap` of a long session against a big change 126 s → 7.9 s; see row "Big repositories (round 7)"). Also 2026-12-20 (round 6, branch `r6/atlas`: the first run from a clone is six commands and `vibe-atlas setup` prints the line for Claude Code, Codex or Cursor; `npm ci` from a `package-lock.json` pinned to `bun.lock`; real Claude Code and Cursor CLI sessions with Vibe Atlas; a commit made just before the prompt no longer counts as the agent's). Also 2026-12-20 (every recap leads with "Before you trust it", a review checklist: did the last test run pass after the last code edit, tests changed or weakened, scope, sensitive files, risky commands, where it struggled; `recap --markdown` for pull requests; each Claude Code call counted once, it was counted twice on current versions; risk flags read only what the shell runs; `recap` from a subfolder; branch `r5/r5-atlas`). Also 2026-12-19 (in a chat the map polls on its own only with `--live`, stops after one call a person had to approve or refused, and never sends an absolute path in its own tool calls; branch `r4/poll`). Also 2026-12-19 (QA fixes to `recap`: non-ASCII names, deletions, line counts, Codex patches in documents, the export's home scrub; branch `r4/qa-fix`). Also 2026-12-19 (`sessions` lists a folder's Claude Code and Codex sessions, `recap <n>` picks one, `recap --export` writes a shareable HTML file, the `--open` view lists and switches sessions; branch `r4/sessions`). Also 2026-12-19 (`recap` names the files a session's shell commands changed, from git, and reads Codex sessions; branch `r4/atlas`). Earlier: 2026-12-17 (`recap --open` replays the session on a timeline under the map; `recap`: what the last Claude Code session touched, from its transcript; hexagon scorecard in `reviews/2026-12-17-hexagon.md`). This is the single status page for the product, updated in place: what works,
Updated: 2026-12-20 (round 10c, branch `r10/win-release`: the release rehearsal `pack-check.mjs` and the git-install check run in the Windows CI job, both pass there; see the Windows row). Also 2026-12-20 (round 9, branch `r9/atlas-cursor`: `recap` and `sessions` read Cursor agent sessions, the editor's Agent and the `cursor-agent` CLI alike; test outcomes there are "unknown" with the reason, as Cursor's transcript holds no tool results; see row "Cursor sessions (round 9)"). Also 2026-12-20 (round 8c, branch `r8c/atlas`: a failed test run whose result is marked as an error is a failed test run, no longer "No test command ran"; Codex test runs that end in a `write_stdin` poll count; the web demo leads with the no-clone `npx -y github:...#main recap .` line; see row "Failed runs marked as errors (round 8c)"). Also 2026-12-20 (round 8, branch `r8/atlas`: `setup` run through `npx -y github:...` prints agent lines that start Vibe Atlas through npx pinned to the running commit's short hash, not npx's temporary cache folder; see row "setup from an npx install (round 8)"). Also 2026-12-20 (round 7c, branch `r7c/atlas`: `npx -y github:baytechgenai-max/vibe-atlas#main recap .` installs straight from GitHub, no clone and nothing on npm; "Tests not weakened" reads the lines of test files a `sed` or `recap --git` changed from git; see row "Install from GitHub; test lines from git (round 7c)"). Also 2026-12-20 (round 7, branch `r7/atlas-perf`: measured on `facebook/react` 7.4k, `kubernetes/kubernetes` 32k and `torvalds/linux` 97k files; the map of Linux no longer leaves out `kernel/`, `mm/`, `net/`; `recap` of a long session against a big change 126 s → 7.9 s; see row "Big repositories (round 7)"). Also 2026-12-20 (round 6, branch `r6/atlas`: the first run from a clone is six commands and `vibe-atlas setup` prints the line for Claude Code, Codex or Cursor; `npm ci` from a `package-lock.json` pinned to `bun.lock`; real Claude Code and Cursor CLI sessions with Vibe Atlas; a commit made just before the prompt no longer counts as the agent's). Also 2026-12-20 (every recap leads with "Before you trust it", a review checklist: did the last test run pass after the last code edit, tests changed or weakened, scope, sensitive files, risky commands, where it struggled; `recap --markdown` for pull requests; each Claude Code call counted once, it was counted twice on current versions; risk flags read only what the shell runs; `recap` from a subfolder; branch `r5/r5-atlas`). Also 2026-12-19 (in a chat the map polls on its own only with `--live`, stops after one call a person had to approve or refused, and never sends an absolute path in its own tool calls; branch `r4/poll`). Also 2026-12-19 (QA fixes to `recap`: non-ASCII names, deletions, line counts, Codex patches in documents, the export's home scrub; branch `r4/qa-fix`). Also 2026-12-19 (`sessions` lists a folder's Claude Code and Codex sessions, `recap <n>` picks one, `recap --export` writes a shareable HTML file, the `--open` view lists and switches sessions; branch `r4/sessions`). Also 2026-12-19 (`recap` names the files a session's shell commands changed, from git, and reads Codex sessions; branch `r4/atlas`). Earlier: 2026-12-17 (`recap --open` replays the session on a timeline under the map; `recap`: what the last Claude Code session touched, from its transcript; hexagon scorecard in `reviews/2026-12-17-hexagon.md`). This is the single status page for the product, updated in place: what works,
what is verified, what is open, and what the owner needs to decide. Design rationale lives in
`key_decisions/`, review findings in `reviews/`, and dated engineering logs in `logs/`. The previous
page is archived at `logs/2026-12-05-progress-archive.md`.

## What it is

An MCP App and DeepSeek Harness plugin that draws a codebase as a live map: files sized by lines of
code, colored by language, git churn or age, with uncommitted changes marked and agent highlights
pulsing while it works. The model gets a few hundred tokens of summary; the full map travels out of
band, so a 5,000-file repository costs no more context than a 50-file one. It is built to run
inline in MCP Apps hosts (so far tested only in our own AppBridge host), as a `dsh` plugin (text
summary and browser link), and as a loopback browser view.

## Status at a glance

| Area | State |
|---|---|
| Build | `bun run build` green; UI bundle **340.57 kB, 97.39 kB gzip** (Vite's report, branch `r7/atlas-perf`, 2026-12-20; CI reports 340.6 / 97.4 kB; was 315.87 / 89.81 kB on 2026-12-15, before the recap panel, the replay and the session list), single `ui://` resource |
| Release | 0.1.0, publish from CI with `--provenance` (owner, 2026-12-11). **Public on GitHub at `baytechgenai-max/vibe-atlas` since 2026-12-20**; not on npm (owner: skip npm for now), and the package metadata still holds the `GITHUB-ORG-TBD` placeholder for the npm release. Local rehearsal **21/21** (`pack-check.mjs`, branch `docs/recheck-fix`; 20/20 on `main`): both tarballs clean, server installs offline with no dependencies, MCP over stdio from the installed bin, the packed dsh plugin refuses the npx default while `vibeAtlas.serverOnNpm` is false, and with it set (as the release workflow does after publishing the server) its registered command starts the server; bin runs on Node 20, 22, 24. Not published |
| Types | `bun run typecheck` clean in backend and frontend |
| Unit / e2e | **860 pass, 1 skip, 0 fail** across 54 files on macOS (branch `r7/atlas-perf`, 2026-12-20; 854+ in CI on Ubuntu and macOS, Node 20 and 24, and on Windows). Earlier: 598 pass, 1 skip across 41 files (2026-12-15) (real MCP client over stdio and HTTP; real sources against the real server; live mode through the built CLI with real file writes, in both watcher modes). CI run 49380909734 on `main` (`29d7ec5`): Ubuntu Node 20 and 24 **591 pass, 1 skip** (the Linux watcher's real-inotify tests included), pack-check 20/20; Windows **580 pass, 12 skip**; quickstart pass; all green. Earlier on `main` (run 49372319811, `64e5ad8`): Ubuntu 558 / 1, Windows 547 / 12 |
| Browser | Map **15/15**; views/settings **45/45** with axe at **0 violations** on both views; interaction + phone **34/34** (phases k and q updated for held polls, 2026-12-15); first-run states **30/30**; **live mode 36/36** (`ui-check-live.mjs`: write on disk → pulse on screen, median 189–197 ms; fade-out; ignored paths quiet; new file gets a tile; hook names the tool; hook Read/Grep light their files in reading blue, fade, leave the legend; axe 0 with a Changed badge, light and dark; `--no-live`; a pulsed ~2 px tile sampled on the canvas in language, churn and age, light and dark: white core, dark halo, ≥250 px changed, folder outlined) |
| Inline host | Single view **6/6**, `_meta` stripped **6/6**, parallel keyed-hint runs **4 × 11/11**, poll cadence in the iframe **16/16** (**17/17** stripped), every App method the view uses through the bridge **13/13** (`mode=bridge`, also stripped). Re-run 2026-12-15 against `--http --allow-origin` with the bearer token: 6/6, 6/6 stripped, 11/11 parallel, 13/13 bridge (and stripped), 16/16 cadence |
| Windows | CI `windows-latest` (Node 24) **580 pass, 12 skip, 0 fail** (run 49380909734 on `main` at `29d7ec5`; 547 / 12 at `64e5ad8`, run 49372319811), blocking since 2026-12-15 (was 36 fail on the first run). Skipped: 12 cases, among them the SIGTERM shutdown cases (Windows has no SIGTERM; closing stdin is tested and passes). Since round 10c (branch `r10/win-release`, CI run 50640475756) the job also runs the release rehearsal, `pack-check.mjs` **21/21** (the installed `vibe-atlas.cmd` over stdio, the plugin's `npx` command through cmd.exe), and `git-install-check.mjs` **7/7** (Node 24, npm 11: 59.7 s to the first `recap` from an empty cache, `open` serves the map, `setup` prints `cmd /c npx -y git+file:///D:/...#<12-char commit>`); 889 pass, 22 skip in that run. Both scripts start npm, npx and the .bin shims through `infra/scripts/commands.mjs` (cmd.exe with quoted arguments on Windows, since Node refuses batch files without a shell; `taskkill /T` to stop a tree; Windows' own `tar.exe`). No browser or inline-host suite on Windows, no real desktop. `logs/2026-12-15-windows.md` |
| Scan speed | First scan, warm, node: 20k files (`mastra`) **319 ms** (was 526), 25k files with 5,000 commits in the window **624 ms** (was 776), 63k files **1,075 ms** (was 1,320); peak RSS 220 → 138 MB. **Rescans** (same HEAD, churn and unchanged files' counts reused, output identical): `mastra` 254 → 116 ms, `deepseek-harness` 556 → 154 ms, `openclaw` 884 → 321 ms; an agent's `highlight_files` after the 4 s scan cache expires 601 → 169 ms end to end. Cold (dropped page cache, 25k files): 1,160 ms first scan. Synthetic 100k files (loop 2, not rerun): 1,146 ms cold, 383 ms warm |
| Poll cost | Idle polls are conditional: 20 highlights went from 7.4 KB to 473 B per poll over MCP, and from 7.3 KB to a 158 B 304 over HTTP. A pushed or read map now carries the highlight revision, so the poll after each agent update is "not modified" too (it was one full list: 7.4 KB at 20 highlights, 70.6 KB at 200) |
| Model tokens | Tool replies held to a budget: 200 highlights went from ~21.5k to ~714 tokens (tested). `highlight_files` no longer repeats the `show_atlas` summary (2026-12-15, branch `ux/first-run-hint`): it says what it marked, the counts, the link and "call show_atlas" for the summary. One file: 82 text tokens on this repo (was 325), 75 on `mini-repo` (was 207), 188 on the budget fixture (was 1,082); 100 files with 280-char notes: 641 there (was 1,082). Upper bounds tested |
| Views | Treemap and list behind one `View` contract, switchable in the toolbar and `?ui=` |
| Live updates | Health chip: Connecting / Live / Reconnecting, then Paused with Retry after 3 failures (in a host: Paused with Resume after 1, or "Live off — Turn on" without `--live`; see the round-4 row below). Browser view: the companion holds each poll until something changes (25 s at most), so highlights and pulses arrive at once. In a host: adaptive cadence 4 → 12 s when idle, snaps back on activity |
| Live pulse look | A changed file arrives white-hot with a ripple, then holds a dark-edged cyan ring (big tiles) or a beacon with a white core (tiles under 14 px), with its folder outlined; files the map leaves out light their nearest drawn folder; legend chips ring once. Reads at 960 px on a 7,325-file map in every color mode and both themes; reduced motion gets the static mark. Per frame with 24 pulses: 0.1 ms median at 1× CPU. A refresh keeps sibling order and squarified rows, so the map no longer jumps under the pulses. `key_decisions/2026-12-15-visible-pulse.md` |
| Live mode (D3) | **On by default for `open`** (`--no-live`), `--live` for the MCP server: files pulse as they change on disk, with no agent call. Git decides what changed; `.git`, `node_modules` and ignored files never pulse; bursts folded; at most 24 pulses (newest); never in tool replies (summary text identical, tested). Idle: 0.03 s CPU in 120 s on a 63k-file repo with file events, RSS unchanged. Bursts on 63k and 100k files: 20,000-file install 0 git calls, 0 lit; checkout of 2,158–3,000 files 1 git read, 0 lit; 2,000-file formatter 24 lit. `logs/2026-12-15-live-mode.md` |
| Reads on the live map | **Claude Code hook only, opt-in** (`code/claude-hook/`, `PostToolUse` on `Read`, `Grep`, `Glob`, `LS`, `NotebookRead`): the file read, the files a search returned (≤16, else the searched folder) light up in reading blue and fade in 6 s; server keeps the newest 24 for 10 s; view-only, never in tool replies. Writes keep cyan with the tool name. Hook run 41 ms median, exit 0 always, 800 ms cap. Synthetic payloads only (no real Claude Code run). `key_decisions/2026-12-15-hook-reads.md`, `logs/2026-12-15-hook-reads.md` |
| Live mode on Linux | **File events** (was `git status` polling): one inotify watch per folder that matters; never `.git`, `node_modules`, gitignored folders or nested repositories. CI, 62k-file tree (10k folders, 6k in `node_modules`): **3,482 watches**, setup 158–300 ms, write → pulse **162 ms** (polling: 2.6 s idle, 15–25 s under load), idle CPU 0 (polling 4–5% of a core). Node 20's own recursive watch took all 64k watches and crashed on the next new file; Node 24's took 10,903. At most half of `fs.inotify.max_user_watches`; over it, ENOSPC or EMFILE → polling with the `sysctl` line to raise it. Network mounts and WSL2 `/mnt/c` poll. Outside git, Linux now has live mode. CI-only (no real Linux desktop / WSL2 run). `logs/2026-12-15-linux-watch.md` |
| Big repositories (round 7) | 2026-12-20, branch `r7/atlas-perf`, shallow clones, M5 Max at **load 80-240** (shared machine), medians of 3 (`infra/scripts/scale-bench.mjs`, `logs/2026-12-20-r7-scale.md`). `open`, start → first painted map in headless Chrome: `facebook/react` 7.4k files **435 ms**, `kubernetes` 32k **964 ms**, `torvalds/linux` 97k **1,270 ms** (link printed in ~100 ms; `/api/atlas` 205 / 472 / 775 ms; the client paints 21-23 ms after it, 110-117 ms on a reload at 4x CPU). Payload 482 / 359 / 284 KB, **58-61 KB gzip**; JS heap 7.6-8.7 MB, 258 DOM nodes; server RSS 135 / 158 / 215 MB idle. Idle with the tab open: **0-0.01 s CPU in 60 s**. Write → pulse on screen: median **184 / 199 / 198 ms** (180-247). Linux with `--max-files 100000` (all 97,293 drawn): 6.8 MB payload (1.1 MB gzip), first scan 2.4-3.8 s, paint 120 ms, heap 40-64 MB. **Fixed: the map of Linux left out `kernel/`, `mm/`, `fs/`, `net/`, `sound/`**: the scan sized at most 60,000 paths in git's order and stopped in `drivers/`; the ceiling is now 250,000 and past it paths are taken evenly from the whole listing (scan ~610 → ~830 ms first, ~455 → ~560 ms rescan; guard in `hardening.test.ts`). **Fixed: `recap` of a 20,000-call session (93 MB) whose window held a 95,318-file commit took 126-132 s, now 7.9 s** (5.8 s of it git), same output: matching each changed file against each command is now one lookup in the session's indexed commands; deletions likewise (guards in `command-changes-scale.test.ts`: 21.6 s and 28.5 s before, the tests failing). Without such a commit the same session recaps in 1.5 s, a 2,000-call one in 0.5 s. **Fixed: a file change while the live watcher was still starting threw from a timer** (`busySince` read before its `let`; ends a Node process; most likely on Linux, where the per-folder watcher walks a big tree first); test fails on the old code. Found here and fixed in round 7b (row below): open issue 13 |
| Recap: commits made vs arrived (round 7b) | 2026-12-20, branch `r7/atlas-recap`. **`recap` lists only commits made in this repository during the session, by HEAD's reflog** (`session-commits.ts`; was: every commit whose date fell in the window). `commit`, `commit (amend/initial/merge)` entries in the window count; `rebase (pick)`, `cherry-pick`, `revert`, `am` count when the commit was also authored in the window (the agent's own commit replayed by `pull --rebase` counts, an older local one does not); a commit must still be in HEAD's history (an amended-away one is not). **Commits that arrived (clone, the person's or the agent's `git pull`, `merge`, `checkout`) are not listed as changed by commands**: counted in `byCommands.arrived` and said in the text, Markdown and HTML export ("Not listed: 3 commits that reached this repository during the session by git pull (HEAD's reflog)"). No usable reflog (`core.logAllRefUpdates` off, a bare repository, a reflog not ending at HEAD): commits are picked by date as before, and the recap (`commitsNote`) and the checklist's sensitive-files line say so. Same rule in `sessions` counts, `recap --git --since` and its replay. **Linux scenario from round 7** (20,000-call session, shallow clone inside the 6 h window, load ~80): old build 95,318 files "changed by commands", 16.3 s, 662 MB; now **11** (the clone's case-collision files on a case-insensitive disk, uncommitted, written inside the window) and "1 commit ... by git clone", **3.8 s, 344 MB**. Gates: suite **869 pass, 1 skip, 0 fail** (55 files); 7 of 9 new tests (`session-commits.test.ts`: same-day clone, pull before the session with an upstream clock ahead, the person's pull mid-session, the agent's pull and `pull --rebase`, a linked worktree, no reflog) fail on the old code, the agent's own commit and amend pass on both; typecheck clean; web demo build + `web-demo.test.ts` **21/21**; `recap-check.mjs` **77/77**. `logs/2026-12-20-r7b-recap-commits.md` |
| Accessibility of the web demo (round 8) | 2026-12-20, branch `r8/a11y`. Audit at 390 and 1280 px, light and dark, with axe-core and a keyboard walk. Fixed: **phone touch targets** (toolbar, breadcrumbs, search, legend chips, replay bar, panel and demo buttons were 10-32 px tall; now 44 px under 520 px wide; the map keeps about 470 px on a 390x844 phone); **recap text contrast in light themes** (green 2.81:1 and amber 1.68:1 on the panel; now 4.95:1 and above); **Escape in the recap** closed it and also zoomed the map out one folder (the map's own Escape ran too; now it stops at the recap). Already fine: canvas map has `role=application` and a name, every control reachable by Tab with a visible focus ring, reduced motion stops the pulses (1 frame in 2 s). `web-demo-check.mjs` adds 3 checks (Escape, phone targets, light-theme recap contrast); all 3 fail on the live demo, **27/27** on the new build; `web-demo.test.ts` **21/21**. `logs/2026-12-20-r8-a11y.md` |
| setup from an npx install (round 8) | 2026-12-20, branch `r8/atlas`. Stranger QA: `npx -y github:baytechgenai-max/vibe-atlas#main setup .` printed `node <npm cache>/_npx/<hash>/node_modules/vibe-atlas-workspace/backend/dist/index.js`, a folder npm may clean, so the agent's MCP entry would break. Now `setup` sees a `_npx` path segment (macOS, Linux, Windows; any `npm_config_cache`) and prints `npx -y <source>#<12-char commit> --stdio --live` for Claude Code and Codex (`cmd /c npx ...` on Windows) and the Cursor JSON to match, plus one line: the first start builds once (about 15 s), a clone gives a faster, fixed path. The commit: the git install's `prepare` writes `backend/dist/install.json` from pacote's `_PACOTE_NO_PREPARE_` (a GitHub install arrives as a tarball with no `.git`); fallback npm's hidden lockfile, else `#main`. Forks print their own `github:owner/repo`. 8 new tests (detection, resolved-URL parsing, spec fallbacks, printed lines POSIX/Windows/`#main`, the built bundle copied into a fake `_npx`). `git-install-check.mjs` now also checks `install.json`, `setup`'s lines, and installs the printed short-hash spec (a second fresh install, about 15 s): **7/7 on Node 24 (npm 11.19) and Node 20 (npm 10.8)**. Gates: suite **883 pass, 1 skip, 0 fail** (56 files); typecheck clean |
| GitHub Action for pull requests (round 10f) | 2026-12-21, branch `r10/atlas-action`. **`recap --git --base <ref> [--head <ref>]`** (`git-range.ts`) reads a pull request's commits, base to head, counted as commits, compared as merging head into base would apply them (`git merge-tree --write-tree`): a merge of `main` into the branch adds none of `main`'s files; a branch stacked on a squash-merged one lists only its own commits and files (`alreadyInBase` counts the rest; a three-dot diff listed 5 files where the recap lists 2); conflicts or git < 2.38 fall back to the merge base and say so; 400 commits and 400 files in one tree diff; no folder scan (0.27 s for this repository's last 5 commits); a missing base says `fetch-depth: 0`. **`action.yml`** (root) + `tools/recap-action/action.mjs`: job summary (`--markdown` plus range and areas), a `::warning` per file of each look item (max 10, then a notice), outputs `look ok unknown files commits markdown-file`, `comment` off by default (one comment with a marker, edited on later runs; a fork's 403 is a warning), `fail-on-look` off by default; builds the server alone from its own checkout and caches `backend/dist` (`actions/cache` pinned to a SHA, key = hash of the server sources). README "Review agent pull requests in CI": copy-paste workflow pinned to `6624ca7` (a commit of this branch: merge without squash), kept honest by `recap-action-readme.test.ts`. act from a throwaway repository (agent commit adding `it.skip` and `npm test \|\| true` in CI, a merge of `main`, fake `pull_request` payload): 2 warnings, summary, build 3 s then cache hit; comment created, edited, then skipped on a read-only token, job green. Gates: suite **928 pass, 1 skip, 0 fail** (61 files); typecheck clean; `recap-check.mjs` **86/86**. Not run on a GitHub-hosted runner yet. `logs/2026-12-21-r10-recap-action.md` |
| setup --write (round 12) | 2026-12-21, branch `r12/atlas-setup`. `vibe-atlas setup --write <agent> [dir]` (claude-code, codex, cursor or gemini) adds the server to that agent's config; `--remove` takes it out; `--yes` skips the question; `--global` puts Cursor's in `~/.cursor/mcp.json`. Without `--write`, `setup` prints as before, plus a Gemini CLI line (`gemini mcp add --scope user vibe-atlas <node> -- <script> --stdio --live`, from its docs, `packages/cli/src/commands/mcp/add.ts` reads args after `--`). **Files, from each tool's docs or source** (cited in `backend/src/setup-write.ts`): Claude Code `~/.claude.json` top-level `mcpServers` (user scope), `$CLAUDE_CONFIG_DIR/.claude.json` when set; Codex `~/.codex/config.toml` or `$CODEX_HOME`, `[mcp_servers.vibe-atlas]`; Cursor `.cursor/mcp.json` or `~/.cursor/mcp.json` (cursor.com/docs/context/mcp, now served at docs.grok.com); Gemini CLI `~/.gemini/settings.json` or `$GEMINI_CLI_HOME`, read with comments stripped. **Measured in scratch homes** (no account used): `claude mcp add-json --scope user` 2.1.351 writes `{type,command,args}`, refuses an existing name (so a stale one is removed first) and refuses JSON on stdin inside a Claude Code session (so the JSON is an argument); `codex mcp add`/`remove` 0.177.4 byte-for-byte outputs are the test fixtures; the Cursor CLI starts a global server in the folder it runs in. **How**: the edit is one splice of the original text, then both versions are parsed and must differ only in the `vibe-atlas` entry; a unified diff of that splice is shown; `<file>.vibe-atlas-<time>.bak` keeps the original with its permissions; writes go through a temporary file and a rename. Claude Code goes through its own CLI when `claude` (Windows: `claude.exe` only, a `.cmd` shim cannot pass JSON through cmd.exe) is on PATH, else the file. Refused, file untouched: JSON or TOML that does not parse (a structural TOML scan: strings, arrays, inline tables, dates, duplicate keys and tables), `mcpServers` not an object, the name twice, Codex's entry as dotted keys or an inline table, a missing `$CODEX_HOME`. Not done: a project-scope `.mcp.json` or `.gemini/settings.json` (user scope only). End to end through the built CLI in a scratch home: `codex mcp list`, `claude mcp get vibe-atlas` and `cursor-agent mcp list` read the written entries. `setup-write.test.ts` 40 tests (fresh file, other servers kept byte for byte, re-run, update, remove, malformed refused, comments, CRLF and tabs, Windows paths, no terminal, the Claude CLI path with a fake `claude`). Gates: see the commit |
| setup --write for MCP Apps hosts (round 13) | 2026-12-21, branch `r13/atlas-hosts`. `setup --write claude-desktop` / `vscode` and `--remove`, with the round-12 guarantees (diff, question unless `--yes`, nothing written without a terminal or `--yes`, `.bak` copy, only the `vibe-atlas` entry touched, re-run a no-op, stale entry replaced, unparseable file refused untouched). **Files, from the docs** (read 2026-12-21, cited in `backend/src/setup-write.ts`): Claude Desktop `claude_desktop_config.json`, `mcpServers`, in `~/Library/Application Support/Claude/`, `%APPDATA%\Claude\`, or on Linux `~/.config/Claude/` (`$XDG_CONFIG_HOME` when absolute); modelcontextprotocol.io's "Connect to local MCP servers" lists all three, and Anthropic's install page says Linux is a beta (Ubuntu 22.04+, Debian 12+), so Linux is written, with a note; other platforms are refused. Comments refused there (plain JSON). VS Code: the project's `.vscode/mcp.json`, key `servers`, `"type": "stdio"`, comments and `inputs` kept; the user-profile `mcp.json` has no documented path, so `--global` prints `code --add-mcp '<json>'` and writes nothing. Both entries are the Cursor project entry: absolute Node (GUI apps do not see a shell's PATH) and `--root` the project. **Found in VS Code's docs**: `.vscode/mcp.json` is now the deprecated Local harness format (removed February 2027); its entries are forwarded to Copilot sessions and can be migrated to the workspace-root `.mcp.json`; the reply says so, and that the map draws with `chat.mcp.apps.enabled` on. **Not verified**: neither Claude Desktop nor VS Code was started (no account used); Windows Microsoft Store installs of Claude Desktop may keep the file elsewhere. `setup-write.test.ts` 56 tests (16 new: both targets fresh, re-run, stale, remove, other servers and comments kept byte for byte, malformed refused, no terminal, backup, Linux and other platforms, `--global`, the built CLI). Gates: `bun run build`, `bun run test` **1008 pass, 1 skip, 0 fail** (63 files), `bun run typecheck` clean |
| setup --write for OpenCode (round 13) | 2026-12-21, branch `r13/oc-setup`. `setup --write opencode` and `--remove opencode`, with the round-12 guarantees (diff, question unless `--yes`, nothing written without a terminal or `--yes`, `.bak` copy, only the `vibe-atlas` entry touched, re-run a no-op, stale entry replaced, unparseable file refused untouched, remove gives an existing file back byte for byte). **From OpenCode's source** (github.com/anomalyco/opencode, formerly sst/opencode, tag v2.6.6 = bd15a6c and v1.1.65 = 34ebe81; cited in `backend/src/setup-write.ts`; OpenCode was not run): `opencode mcp add` writes the first existing of `opencode.json`, `opencode.jsonc`, `.opencode/opencode.json(c)` in the project, else `opencode.json`; `--global` the same in `$OPENCODE_CONFIG_DIR`, else `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode` (XDG layout on every OS). JSONC: comments and trailing commas allowed, so both are kept (a new member after a trailing comma goes on its own line with one, so removing it restores the bytes). The entry is the 1.x form `mcp.vibe-atlas = {type: "local", command: [...], enabled: true}`, which 2.x converts (`normalize.ts`); 2.x's own `mcp.servers.<name>` would break 1.x. A same-named `mcp.servers.vibe-atlas` (which 2.x prefers) is pointed out, not edited. Entries: Cursor's (project: absolute Node and `--root`; global: no `--root`). **MCP Apps**: OpenCode's terminal does not draw them, so the reply says the tools answer in text with the map's link; 2.x's desktop app draws them behind the experimental `mcp_apps` flag (`packages/schema/src/config/flag.ts`), not tried. The reply also says `recap --agent opencode` reads OpenCode sessions. **Hand run** in a scratch HOME/XDG_CONFIG_HOME: the written `opencode.json` and a commented, trailing-comma `opencode.jsonc` parse, the server started from the written `command` answers `tools/list` (6 tools), `--remove` gives the jsonc back byte for byte. `setup-write.test.ts` 63 tests (7 new). Gates: `bun run build`, `bun run test` **1040 pass, 1 skip, 0 fail**, `bun run typecheck` clean |
| OpenCode sessions (round 13) | 2026-12-21, branch `r13/atlas-opencode`. `recap`, `sessions`, `--agent opencode`, the `session_recap` tool and the `--open` session list read OpenCode (anomalyco/opencode, formerly sst/opencode). **Format, from OpenCode's own source** (read at v1.1.65 `34ebe81`, v1.2.0 `ffc000d`, v1.19.6 `f4e363c`, v2.6.6 `bd15a6c`; file paths in `backend/src/opencode-session.ts`): data folder `$XDG_DATA_HOME/opencode` else `~/.local/share/opencode`; 1.0-1.1 JSON files under `storage/` (`session/<project>/<id>.json`, `message/<session>/`, `part/<message>/`); 1.2-1.19 `opencode.db` (SQLite, WAL) tables `session`, `message`, `part` holding the same JSON; 2.x `session_v2`, `session_message` and (2.4+) `session_part`, with 1.x sessions copied in under the same id. All three read; one copy per session (2.x first); `opencode*.db` and `OPENCODE_DB` too; sub-agents are child sessions (`parent_id`), read at any depth. **Mapping**: `edit`, `write`, `multiedit`, `apply_patch` / `patch` → edits (counts from `filediff` / `files[].patch`, added files new, error = failed edit); `read` → reads; `glob`, `grep`, `list` → searches; `bash` / `shell` → commands with the stored exit code (`metadata.exit`), test summary, timeout, background, refused = never ran; unknown with the reason when the session ended mid-call or OpenCode lost the process. A person's `!` commands are not counted. **SQLite with no dependency** (`sqlite-read.ts`): `bun:sqlite`, Node's `node:sqlite` (22.13+; its experimental warning kept off stderr), else the `sqlite3` command (`-readonly -json`); with none, one stderr line says the database sessions are not listed. Synthetic fixtures `backend/tests/fixtures/opencode-{1x,2x}-session.json` laid out by `tests/support/opencode-fixture.mjs`; **no real OpenCode run was captured** (OpenCode not installed or run). Tests never read the real data folder (bunfig preload). `opencode-recap.test.ts` 22 tests; `recap-check.mjs` section 18 through the built CLI on plain Node 20 (JSON files; `opencode.db` through `sqlite3`). Gates: suite **1033 pass, 1 skip, 0 fail** (65 files); typecheck clean; `recap-check.mjs` **92/92**. `logs/2026-12-21-r13-opencode.md` |
| Gemini CLI sessions (round 11) | 2026-12-21, branch `r11/atlas-gemini`. `recap`, `sessions`, `--agent gemini`, the `session_recap` tool and the `--open` session list read Gemini CLI's session files. **Format, from Gemini CLI's own writer** (`@google/gemini-cli-core` 0.74.1 from npm, `services/chatRecordingService.js`, `chatRecordingTypes.d.ts`, `config/storage.js`, `config/projectRegistry.js`, `tools/shell.js`, `scheduler/tool-executor.js`; the docs, `docs/cli/session-management.md`, name only the folder): `~/.gemini/tmp/<project>/chats/session-<yyyy-mm-ddThh-mm>-<id8>.jsonl`, sub-agents in `chats/<session id>/<id>.jsonl`. **Undocumented and changed twice**: (1) one JSON object per session (`session-*.json`, `{ sessionId, projectHash, startTime, lastUpdated, messages }`) became an append-only JSONL log (header, messages appended whole each time they change, `$set`, `$patch`, `$rewindTo`; a resumed old file is copied to `.jsonl`); (2) the `<project>` folder went from the SHA-256 of the path to a short name in `~/.gemini/projects.json` plus a `.project_root` file. Both are read; `GEMINI_CLI_HOME` and the Seatbelt `~/.cache/.gemini` too. This machine: 7 sessions in the old layout (Jan 2026, hash folders, `.json`); a structure-only census (keys and types, no content kept) matched the old record shape, with `user`/`gemini` messages and no tool calls; the parser detects and reads 7/7. No JSONL session exists here, so the fixture follows the 0.74.1 writer line for line. **Mapping**: `write_file`, `replace` → edits, line counts from the `resultDisplay.fileDiff` Gemini CLI keeps (else the arguments), `isNewFile` → new, status `error`/`cancelled` → failed edit; `read_file`, `read_many_files` → reads; `glob`, `grep_search` (`search_file_content`), `list_directory` → searches; `run_shell_command` → commands. **Outcomes are known**: the shell tool writes `Output: ...` then `Error:`, `Exit Code: N` (only when not 0; older versions always, `(none)` for none), `Signal:`, `Background PIDs:`, `Process Group PGID:`; the exit code is read only from those closing lines (a program printing `Exit Code: 3` mid-output does not count), no `Exit Code` = 0, a signal = failed, plus the test runner's summary. Unknown, with the reason, when Gemini CLI summarized or condensed the output before keeping it, or the result never came; a refused, cancelled or policy-denied call never ran. Rewinds and masked results (`$patch`) change what the model sees next, not what ran: calls and their first result are kept. Gemini CLI's session `summary` is the row title (like Claude Code's AI title). Not read: checkpoints and `/chat save` files (copies of the conversation). Synthetic fixture `backend/tests/fixtures/gemini-cli-session.jsonl`; `gemini-recap.test.ts` 21 tests (fail on `main`: no Gemini reader, `--agent gemini` refused); `recap-check.mjs` section 17 through the built CLI. Gates: suite **952 pass, 1 skip, 0 fail** (62 files); typecheck clean; `recap-check.mjs` **89/89** |
| Cursor sessions (round 9) | 2026-12-20, branch `r9/atlas-cursor`. The README named Cursor users, but `recap` could read only Claude Code and Codex; Cursor users had `recap --git` alone. Now `recap`, `sessions`, `--agent cursor`, the `session_recap` tool and the `--open` session list read `~/.cursor/projects/<folder>/agent-transcripts/<id>/<id>.jsonl` (plus `subagents/`), which the editor's Agent and the CLI both write: in a structure-only census of this machine (keys, types and tool names only, no content kept), 1,382 of 1,386 CLI chats in `~/.cursor/chats` had a transcript with the same id there, and ~1,700 more came from the editor. The format is undocumented (Cursor's hooks docs only hand its path over as `transcript_path`): `{ role, message: { content: [text \| tool_use { name, input }] } }` lines and `{ type: "turn_ended", status }`; no tool results, no ids, no per-call times. The folder name is the workspace path with runs of non-alphanumerics turned into one `-` (949 of 949 checked; 433 more were filed without macOS's `/private`, which is tried too). Mapping: `StrReplace`, `Write`, `ApplyPatch` (Codex's envelope, parsed by the same code), `Delete` → edits; `Read`/`ReadFile` → reads; `Grep`/`rg`/`Glob`/`SemanticSearch`/`ListDir` → searches; `Shell` → commands (risk rules, test detection, skips added, sensitive files as for the others). Times: Cursor's `<timestamp>Sunday, Dec 20, 2026, 6:00 PM (UTC+8)</timestamp>` opening each person's message (to the minute; 2,285 of 3,065 main transcripts carry it, 528 of the 529 written in the last month); calls keep transcript order (+1 ms each), the session ends at the file's last write; with no timestamp there are no times and files changed by commands are not counted. What cannot be known is said, not guessed: every check is "unknown: Cursor's transcript records the command, not its output or exit code", the checklist adds "N code files changed after it" from the order, `Write` is not marked new, and the text recap ends with what Cursor's transcript cannot tell. Not read: the CLI's `~/.cursor/chats/<md5(cwd)>/<id>/store.db` (SQLite, protobuf-linked blobs, a per-chat encryption key field) would give exit codes but is undocumented and needs SQLite (no `node:sqlite` on Node 20): too fragile to ship. Also: an unknown last test run now names code files changed after it for any agent. Synthetic fixture `backend/tests/fixtures/cursor-agent-session.jsonl`; `cursor-recap.test.ts` 15 tests (fail on `main`: no Cursor reader); `recap-check.mjs` section 15 through the built CLI. Gates: suite **908 pass, 1 skip, 0 fail** (58 files); typecheck clean; `recap-check.mjs` **83/83** (one earlier run failed "live mode is on" once under load; 83/83 on both reruns, 80/80 on `main`) |
| Failed runs marked as errors (round 8c) | 2026-12-20, branch `r8c/atlas`. Auditor: a Claude Code `npm test` result with `is_error: true` and the runner's output but no "Exit code 1" line read as a call that never ran, so the checklist said "No test command ran" (with `is_error: false` the same output read as failed). An error result with no exit code was always taken as a refusal. Now: the exit code is read from the content, a leading "Error: Exit code N", or the `toolUseResult` string; known never-started shapes (`<tool_use_error>`, "[Tool call interrupted", "The user doesn't want to proceed", "Permission to use", a `PreToolUse:` hook error, no such tool) stay not run; any other error result ran and failed when its output carries a test runner's summary or npm's / the shell's failure lines, else stays not run (a refusal is never reported as a failed test). Shapes checked by a structure-only census of this machine's transcripts (no text kept): 500 newest Claude Code sessions, every non-zero Bash exit starts "Exit code N" (`toolUseResult` "Error: Exit code N"); the error results without one were all refusals, interruptions, hook and classifier blocks. **Codex**: 240 of ~2,800 `exec_command` calls in 302 rollouts were still running at their first output ("Process running with session ID N") and ended in a later `write_stdin` poll, which was never read: a long test run was "unknown". Polls are now followed to the exit code and summary; "exec_command failed: CreateProcess" and "rejected by user" are not runs. Fixtures shaped like the real records: `backend/tests/fixtures/claude-bash-failed-test.jsonl`, `codex-exec-failed-test.jsonl`; `failed-runs.test.ts` 10 tests, **7 fail on the old code**; `recap-check.mjs` section 14 through the built CLI. Web demo "Get it": the no-clone line first (Copy button, pill, preview text, meta description), the clone second; a non-GitHub `--repo-url` keeps the from-source link. Gates: suite **893 pass, 1 skip, 0 fail** (57 files); typecheck clean; web demo build + `web-demo.test.ts` **21/21**; `recap-check.mjs` **80/80** |
| Install from GitHub; test lines from git (round 7c) | 2026-12-20, branch `r7c/atlas`. **`npx -y github:baytechgenai-max/vibe-atlas#main open .` / `recap .`: no clone, no npm publish.** The root package has a `bin` (`backend/dist/index.js`), `files: ["backend/dist"]` and a `prepare` (`infra/scripts/git-install-prepare.mjs`) that runs the Node build only when npm prepares the repository as a git dependency (`_PACOTE_NO_PREPARE_`, npm 7 to 11), so `npm ci` and `bun install` in a clone do not build. Workspaces in a git dependency: npm runs `npm install` (workspaces and devDependencies included) in the clone, then packs it by the root `files`; a subpackage (`::path:backend`) could not build alone (it needs `frontend` and the root lockfile). From an empty npm cache, git+file clone of this commit (macOS, busy machine): **14.0 s to the first `recap` on Node 24 (npm 11.19), 13.8 s on Node 20 (npm 10.8)**; 7.1-7.8 s from a shallow clone as CI checks out; a later run 2.3 s; installed **5 files, 3.3-3.4 MB** (bundle + UI, no dependencies); npm cache 24 MB. CI runs `infra/scripts/git-install-check.mjs` on Ubuntu and macOS, Node 20 and 24 (first recap flags a sed-added skip, installed files, `open` serves the map). Not run on Windows CI then; it is since round 10c. Works once `main` has this commit. **"Tests not weakened" no longer says unknown where git can show the lines**: test files changed by a shell command, and every test file in `recap --git`, get skips, `.only` and assertions counted from `git diff -U0` / `git log -p -U0` of just those files over the session's range (commits made in it, uncommitted work against HEAD, untracked files in full; `testSignalsFromGit`). A `sed`-added `it.skip` is now "look: 1 skip added"; unknown stays for a binary diff or a git error. 5 new tests (`test-lines-from-git.test.ts`); the 4 behaviour tests fail on `d9395cc` (all "unknown"). Gates: suite **875 pass, 1 skip, 0 fail** (56 files); typecheck clean; web demo build + `web-demo.test.ts` **21/21**; `recap-check.mjs` **77/77**; `quickstart-check.mjs` (Node 20) 4 commands + 4 checks; `git-install-check.mjs` 3/3 on Node 20 and 24 |
| Interaction | Hover dwell, micro-tile rule, canvas arrow keys, small files reachable by keyboard, touch long-press peek, phone layout at ≤520 px |
| First-run states | Empty folder, unreadable root (an error, not an empty map), unreadable subfolders/files (counted), file cap (`--max-files` named), missing path, no git, no commits: each says what to do, in the stage message, a dismissible note bar, the stats line, the legend and the model's summary |
| Settings | Nine-key versioned settings, presets, URL → storage → embed precedence, popover |
| Security | Workspace-root confinement, git-listed symlinks not followed, UNC paths refused, loopback + token + Host check, strict CSP, view-only tools hidden. `--http` (2026-12-15): loopback only, SDK Host check, **no browser origin unless `--allow-origin` names it exactly** (403; CORS only for those, never `*`), bearer token (`--token`, or generated and printed once any origin is allowed; 401 without it). Was `cors()` for every origin with no token. `key_decisions/2026-12-15-http-access.md` |
| dsh | **Inline in the `dsh web` chat with `dsh-mcp-apps` 0.3.1, verified 2026-12-20** (round 10d) on `dsh` 0.2.3-alpha.4 and 0.3.0-rc.4 (`infra/scripts/dsh-check.mjs`, **17/17** each): a scripted stand-in for the model (local OpenAI-compatible server as a custom provider, dummy key, no AI service) calls `show_atlas` then `highlight_files`; `dsh` runs its real agent loop; headless Chrome reads the chat. `allowAppToolCalls: allow`: the map draws in both tool cards (via the view's own `atlas_data`). Default `deny`: no map, `Tool "atlas_data" is not permitted`. `deny` + `--snapshot-in-result`: the map draws with no app call. `approve`: one **Allow once** per view and read, only while the turn runs (after it: `agent … is idle`). The model reads text only (572 + 146 bytes), identical with and without `--snapshot-in-result`. `dsh` 0.3.x refuses `dsh-mcp-apps` 0.3.1 (peers `^0.2.1-rc.5`) without `allow-version --accept-risk`. Our plugin through core `dsh`'s MCP manager (**4/4** on both): core offers the model every listed tool, the view-only `atlas_data` / `file_preview` too, so the plugin now passes the new `--no-app-tools` (about 760 bytes less per model request); folder and packed tarball install; no inline view in core `dsh` |
| Web demo | **Live at https://vibe-atlas.pages.dev/** (Cloudflare Pages, deployed 2026-12-15): the unmodified built view on a snapshot of `anomalyco/opencode` (formerly `sst/opencode`; 6,563 files) with a scripted 22 s agent-session replay, then its recap (row "Web demo recap (round 6c)"); CSP `connect-src 'none'`, no local paths (build fails on one). Headless Chrome against the live URL **14/14**; `web-demo.test.ts` **12/12**. Branch `fix/audit-gaps` (PR #12, not deployed: Pages auth broken): an intro strip above the map with the hook, what the page shows and an honest "get it" line; headless check **17/17** locally at 1280x800 and 390x844, light and dark; the live (old) build fails the 3 new checks until it is deployed. `logs/2026-12-15-audit-gaps.md` |
| Positioning (D2) | README leads with "Watch your AI agent work on a live map of your codebase", one-command quick start, MCP configs for Claude Code / Cursor / Codex (not yet run in those clients), integrations lower. README "Live mode" section from `docs/live-mode.md`; the `TODO(lead)` live-mode lines are resolved on `feat/live-mode` |
| Launch kit | `docs/launch/`: Show HN, X thread, three Reddit drafts, ≤15 s clip script, launch-day checklist with registries/lists and their requirements, owner-only actions. Nothing posted. MCP Registry entry prepared (`mcpName`, `infra/registry/server.json`, on the org placeholder) |
| Hero clip (D4 item 2) | **README hero is a real agent session on the whole map** (2026-12-15, second take): `docs/assets/demo-real.gif` (1.96 MB) and `.mp4` (14.2 s, 668 KB). Claude added a `shallowEqual` test and comments in six files of a fresh `facebook/react` clone (7,325 files, all drawn) while `vibe-atlas open` (live mode, language colors) was recorded headless; no zoom, middle at 2× (captioned). End card shows `github.com/…/vibe-atlas` until `PUBLISHED=1`. The first take (excalidraw, zoomed 2.8×, churn) is in `logs/2026-12-15-real-clip.md`. Map only, no terminal, no hook labels. Reproducible: `infra/scripts/record-clip.mjs` + `cut-clip.sh`; recipe in `docs/launch/demo-clip.md`. `logs/2026-12-15-real-clip.md` |
| README quick start (D4) | **Followed on a clean machine in CI** (2026-12-15, branch `ci/quickstart`, PR #5): the `quickstart` job runs the README blocks marked `<!-- quickstart -->` on a fresh ubuntu runner (latest bun, Node 20), then checks the printed link (200, "Vibe Atlas", refused without the token) and the stdio server as the README's `claude mcp add` line starts it. Passed in 21 s. README fix: the from-clone path is a code block and names bun. `infra/scripts/quickstart-check.mjs`, `logs/2026-12-15-quickstart.md`. Branch `fix/audit-gaps` (PR #12): the quick start no longer needs bun: `npm install`, `npm run build:node` (esbuild), then `node backend/dist/index.js open .`; the CI job drops bun. Passed locally on a fresh copy with no bun on PATH (Node 20.19, npm 10.8). `key_decisions/2026-12-15-node-only-quickstart.md` |
| New-user pass (D4) | 2026-12-15, branch `ux/new-user`: README-only first run from a fresh clone on `honojs/hono`, a non-git folder, an empty folder, a missing path and 50k files, plus the MCP line over stdio. 18 friction points; 12 fixed (plain missing-path error, `help`, token and port-taken notes under the link, "Stopped.", legend no longer says "+32 more languages" under a one-language folder, an old tab after a restart says the link expired instead of offering a Retry that cannot work, "not a git repo" in the stats line, README clone step and from-clone client configs), the rest recommended (a first-run "waiting for changes" note, lockfile sizing, shorter `highlight_files` reply). 604 pass, 1 skip; browser 15/15, 45/45, 34/34, 30/30, 36/36. `reviews/2026-12-15-new-user-pass.md`, `logs/2026-12-15-new-user-pass.md` |
| First-run hint (D4) | 2026-12-15, branch `ux/first-run-hint`: a fresh live tab says "Live: edits in this folder will light up here." in the note bar until the first pulse (dismissible; not over an empty map; never comes back in that tab). The companion sends `X-Atlas-Live: events\|poll\|off` on map and highlight reads (a header, so 304s carry it); older servers, `--no-live` and MCP hosts send none and show nothing. 620 pass, 1 skip; browser map **16/16**, views **45/45**, interaction **34/34**, states **30/30**, live **39/39**; inline host 6/6, 6/6 stripped, 13/13 bridge, 11/11 parallel, 16/16 and 17/17 cadence. CI run 49406585564 (PR #11) green: Ubuntu 619 / 1 skip, Windows 608 / 12 skip. `logs/2026-12-15-first-run-hint.md` |
| Session recap (hexagon) | 2026-12-17, branch `hexagon/2026-12-17`: **`vibe-atlas recap [dir]`** reads the folder's latest Claude Code transcript (with sub-agents) after the fact and prints the blast radius: files edited and created with lines (from the agent's own patches), areas, still-uncommitted marks, edits outside the folder, edits worth a look (CI, deps, lockfiles, `.env`/keys, git hooks, infra, migrations, the agent's own `CLAUDE.md`/settings), risky commands grouped (push, force push, `reset --hard`, `rm -rf`, publish, sudo, `curl \| sh`) with secrets masked. `--json`, `--session`, `--open` (map with Done/Issue marks, link focused on the shared folder). Claude Code only. Real 46.6 MB transcript (4,098 tool calls, 41 sub-agents): 1.1 s. Unit **63/63** (recap) + 4 CLI; full suite 684 pass, 1 skip, 3 fail (`live-folders` real-watch timeouts at load 40–90; untouched code; 18/19 on rerun at load 86). `recap-check.mjs` e2e **29/29** (built CLI; the Chrome run before the last fix: map draws, Done/Issue chips, 0 console errors, screenshot checked). `reviews/2026-12-17-hexagon.md`, `logs/2026-12-17-hexagon.md`, `key_decisions/2026-12-17-session-recap.md` |
| Session replay (hexagon 3) | 2026-12-17, branch `hexagon3/replay`: **`recap --open` puts a timeline under the map**: the session's edits, reads and searches in time order (edits upper lane, reads lower; flagged edits red). Play at 1× (any session in ≤ 1 min, waits skipped), 4×, 16×: each touch arrives as a live pulse (edits cyan, reads blue) and every file edited so far stays marked (Done / Issue); scrub or arrow-key touch to touch; click a mark to open its file; "Live map" returns. Data comes with the first map read (no new request), ≤ 1,500 events (every edit first, the rest sampled, said in the bar), paths / times / line counts only. `recap --git --since`: one mark per commit; no `--since` → no timeline, and the CLI says why. Reduced motion: static marks. 390 px: track on its own row. Unit **26/26** (`session-replay.test.ts`), full suite 722 pass / 1 skip / 3 fail (real file-watch timeouts under load, untouched code); map 16/16, views 45/45, interaction 34/34, states 30/30, recap 31/31 (live suite timed out under load here, as did `main`'s); `replay-check.mjs` **38/38** (Chrome via playwright-core: right tiles lit, by overlay color and hover; desktop and 390 px, light and dark; axe 0; no extra requests). Same branch: sub-agent edits count lines from their input (were +0 −0), the no-transcript error names `recap --git`, every MCP string input bounded, the inline view shows an error result (`mcp-app-check --render` 17 pass / 2 warn → **20 pass / 0 warn**). Bundle 317.0 → 329.6 kB (90.3 → 94.4 kB gzip). `key_decisions/2026-12-17-session-replay.md`, `logs/2026-12-17-session-replay.md` |
| Recap: commands and Codex (round 4) | 2026-12-19, branch `r4/atlas`: **files changed by shell commands are listed** ("Changed by commands, not by edit tools", from git): in a git folder, files uncommitted with a file time inside the session's window (60 s before the first tool call, 120 s after the last) or in a commit made then, that no edit tool touched; each with the command that names it, or "likely from" the package manager for manifests and lockfiles; same risk flags (into Worth a look) and secret masking; files last written before or after the window left out and counted (since the QA fix row below: an uncommitted deletion is listed only when a session command names it, else noted as uncertain; line counts are git's against the last commit, so they include changes a file already had before the session, and the text says so); the text says git cannot tell a person from a command. CLI, `--json` (`byCommands`), `session_recap`, `--open` marks. **Codex sessions**: rollouts under `$CODEX_HOME/sessions` by `cwd`, sub-agents by `parent_thread_id`, streamed; `apply_patch` envelopes (Update / Add / Delete / Move to) parsed where they are `apply_patch`'s input (since the QA fix row below; before, from any tool-call string), including script literals with escaped newlines (the only shape in the 49 real rollouts here: 461 file operations, matching an independent count; 460 MB in 3.2 s); refused patches count as failed; `FileChange` events as fallback. `recap` reads the newest session of either agent; `--agent claude\|codex`, `agent` on the MCP tool. Fix: `recap --git` in a folder inside a repository listed repository-top paths (`--relative`). Full suite **744 pass, 1 skip, 0 fail** (47 files); new tests fail on the old code (6); `recap-check.mjs` **42/42** with Chrome; `pack-check.mjs` **21/21**; typecheck clean. `logs/2026-12-19-r4-recap.md`, `key_decisions/2026-12-19-recap-commands-and-codex.md` |
| Sessions: browse, replay, share (round 4) | 2026-12-19, branch `r4/sessions`: **`vibe-atlas sessions [dir]`** lists the folder's Claude Code and Codex sessions newest first (start, duration, agent, files edited / new, files changed by commands from one git pass, flags, title); the title is the agent's own (Claude Code rename / AI title, Codex thread name) or made from the edits, **not the prompt** (an agent's title summarizes the session and can paraphrase it; never in the export) unless `--prompts` (first prompt, masked, 80 chars); `--limit` (20) / `--all`, `--json`, `--agent`. **`recap 3`**, `recap <dir> <n\|id>`, `--session 3` pick from it. **`recap --export file.html`**: one self-contained page (recap + playable timeline; paths relative, home `~`, other outside paths `../`; no prompt, title, content or command line; secrets masked per path segment; CSP `default-src 'none'` with script/style by hash; loads nothing). **`recap --open` / `sessions --open`**: a session bar above the replay (the session on the map rides with the first map read; the list is read only when opened; picking one moves the marks and the replay). MCP: `session_recap` takes `session: "list"` and a number (no seventh tool). Transcripts streamed as bytes, only needed lines decoded (792 MB in 11 sessions: 8.3 s → 1.5 s; 2.4 GB in 20: ~10 s wall, 4.7 s CPU at load 60-100; 216 sessions / 61 MB: 0.2 s for 20 rows); the light parse matches the old parser on 250 real sessions. Full suite **763 pass, 1 skip, 0 fail** (49 files); new tests fail on the old code; `recap-check.mjs` **71/71** with Chrome (playwright-core for the view and the export from disk: no error, no request); `replay-check.mjs` **38/38**; `pack-check.mjs` **21/21**; typecheck clean. UI 335.99 kB (96.02 kB gzip). `logs/2026-12-19-r4-sessions.md`, `key_decisions/2026-12-19-sessions-and-export.md` |
| Recap QA fixes (round 4) | 2026-12-19, branch `r4/qa-fix`, from an independent QA pass (an internal review, not in this repository; its four bugs, A-D, are below): **A** every git call of `recap`, `sessions` and `session_recap` runs with `core.quotepath=off` and the parsers unquote what git still quotes (tab, newline, `"`, `\`): a CJK or accented file an edit tool touched is no longer listed again as changed by commands, and one a person edited earlier is left out (was listed as `"src/\346..."`, also in `sessions` counts, `--json`, `--export` and `recap --git`). **B** an uncommitted deletion has no time of its own: listed only when a session command names it (path or name, a folder above it in `rm -r` / `git rm -r`, a glob in `rm`); otherwise left out and named in the closing note as uncertain (`byCommands.unsure`); `sessions` counts the same way. Line counts of files changed by commands are git's against the last commit; the text and the export now say they include changes made before the session. **C** a Codex patch envelope is an edit only as `apply_patch`'s input (the tool, `apply_patch <<EOF` or a quoted argument in a shell command, an argument list starting with `apply_patch`, a script calling `apply_patch(`), not text a command writes into a file. **D** the export's home-folder scrub stops at a path boundary (`/Users/bobby/x` with home `/Users/bob` is `~/x`, not `~by/x`). README: titles "not your prompt" (an agent title can paraphrase it), speeds re-measured on synthetic files (71 MB Claude Code 0.45 s; 483 MB Codex 0.3 s; 511 MB worst case 2.3-2.5 s; warm cache, load 40-67). Full suite **773 pass, 1 skip, 0 fail** (49 files); 7 new tests fail on the old code (plus 3 for new exports); `recap-check.mjs` **75/75** with Chrome (new step 12: 4 checks, all fail on the old build); `replay-check.mjs` **38/38**; `pack-check.mjs` **21/21**; typecheck clean. `logs/2026-12-19-r4-qa-fix.md`, `key_decisions/2026-12-19-recap-qa-fixes.md` |
| Host consent: polls (round 4) | 2026-12-19, branch `r4/poll`, from the robot host check (Open WebUI 0.14.3 asks the user to approve every tool call a view makes: 5 dialogs in 30 s for a user who only opened the map, a pause only after 3 Cancels, the absolute path in every dialog). **In a host the view polls on its own only while the server watches files** (`--live`; `_meta.atlasLive` / `live`, `starting` until the watcher is up), else "Live off — Turn on"; **a poll that took over 2.5 s (a person approved it) or failed stops polling after that one call** ("Live updates paused — Resume"; a slow map read means no poll at all); only the person resumes (not a shown tab, the network or a rescan); after Resume in a host that asks, every 15 s easing to 60 s. **View calls name the folder by `ref`** (relative to the root, `.`; an opaque `@` handle outside it), never an absolute path. Local page unchanged. `consent-check.mjs` (our host, `mode=consent`, headless Chrome) prompts before opting in, 30 s, previous build → now: decline 3 → **1**, approve after 3 s 6 → **1**, stripped `_meta` 7 → **1**, no `--live` 3 → **0**, absolute paths every call → **0**; a host that asks nobody still lights a disk write; **23/23** (previous build 7/23). Gates on the merge with `main` (`a1d3127`): full suite **801 pass, 1 skip, 0 fail** (50 files; QA4 fresh clone: 802 pass in 51 files; 29 new tests fail on the old code); inline host 6/6, 6/6, 11/11, 13/13, cadence 16/16 and 17/17 (server with `--live`); browser 16/16, 45/45, 34/34, 30/30, 39/39; replay 38/38, recap 75/75; `pack-check` 21/21; `mcp-app-check --render --strict` 20/0/0. UI 338.24 kB (96.85 kB gzip). Map reads carry the server's own time (`ms`), so a slow scan is not taken for a person. Still weak: an approver faster than 2.5 s with `--live` is not detected. `key_decisions/2026-12-19-host-consent-polling.md`, `logs/2026-12-19-r4-poll.md` |
| Review checklist (round 5) | 2026-12-20, branch `r5/r5-atlas`: **every recap leads with "Before you trust it"**: tests passed after the last code edit (the runner's own summary, or the exit code only when nothing but `&&` follows the test command; else "unknown" and why), build/type check/lint, tests changed with the code, tests not weakened (skips, `.only`, assertions on balance, deleted test files, counted from the agent's patches, no lines kept), stayed in the folder, sensitive files, risky commands, where it struggled. No score. In the text, `--json`, the `session_recap` tool, the HTML export, **`recap --markdown` / `--export review.md`** (for a PR; no command lines) and the `--open` session bar. **Fix: each Claude Code call is read once**: Claude Code 2.1.346-2.1.351 repeats every call in an `api-request-blob` entry, so recaps counted calls, commands and edits twice and a failed edit as made (README example: 4,098 calls → 2,061 real; the 2026-12-17 row's 4,098 was this). Risk rules skip heredocs written into files and `-c`/`-e` scripts (a real session: 6 flag groups → 2). `recap`/`sessions` in a subfolder use the nearest folder above with sessions (not home), else name the folders of the newest sessions. Gates: suite **829 pass, 1 skip, 0 fail** (51 files, no watcher timeouts), `recap-check` **95/95** with Chrome (axe 0 light/dark on the open checklist, 390 px), `replay-check` 38/38, `pack-check` 21/21, `ui-check-views` 45/45. UI +2.3 KB (+0.5 KB gzip). `key_decisions/2026-12-20-review-checklist.md`, `logs/2026-12-20-review-checklist.md`, `reviews/2026-12-20-r5-trust.md` |
| First run and real agents (round 6) | 2026-12-20, branch `r6/atlas`. **From a fresh clone with Node 20 and no bun: 6 commands, ~15 s of machine time** (clone 2.3 s, `npm ci` 5.7 s, `npm run build:node` 6.3 s at load ~140, `open ../my-project` link in 0.19 s, `setup` 0.14 s), then one pasted line. Was 5 commands plus hand-typed absolute paths and three silent failures: `npm install` took MCP SDK 2.6.0 / ext-apps 2.2.0 where the suite runs 2.4.0 / 2.0.4; `open .` mapped the clone; `claude mcp add` typed in the clone is filed under the clone (local scope, measured). **`vibe-atlas setup [dir]`** prints `claude mcp add --scope user ...`, `codex mcp add ...` and the project's `.cursor/mcp.json` (absolute Node, `--root`: the Cursor CLI does not expand `${workspaceFolder}`, measured) with the paths filled in; `build:node` ends with the next two commands; **`package-lock.json`** pinned to `bun.lock` (`npm-lock.mjs`, `lockfiles.test.ts`). README first screen: the problem, the demo, "Run it on your repo". **Real agents** (`agent-check.mjs`, not in CI): Claude Code 2.1.351 and Cursor CLI 2026.12.15 each called `show_atlas` and `highlight_files`, fixed a bug, ran the tests; the link in the reply served that project's map while they worked; `recap` of the real Claude Code session correct. **17/17, 1 skip**: Codex 0.177.4 takes its line and starts the server in the project, but its model service answers 403 from this network. **Fix found by that run:** a commit made 30 s before the prompt was listed as changed by commands with a false "dependencies: package.json" flag; the window now never starts before the person's first message (Claude Code and Codex; also the `sessions` count); 2 of 4 new tests fail on the old code. Gates: suite **847 pass, 1 skip, 0 fail** (53 files; `main` 829); typecheck clean; `quickstart-check.mjs` on a fresh clone (Node 20.19.4, no bun, empty npm cache) **4 commands + 4 checks** in 11 s; web demo build + `web-demo.test.ts` **14/14**; `pack-check` **21/21**. `logs/2026-12-20-r6-first-run.md` |
| Web demo recap (round 6c) | 2026-12-20, branch `r6c/atlas`, from independent QA ("the README sells `recap`; the demo never shows one"). **The demo now shows the recap of the session it replays**: a Recap panel (right side; bottom sheet on phones) with what changed by area (`session/` 2 files +25 −10, `config/` 1 file +12 −0), **Before you trust it (1 to look at, 4 fine)** — the very `<section>` `recap --export` writes, byte for byte — and the test runs with their outcomes (failed at 0:12, passed at 0:15). Nothing hand-written: the steps' `call` fields in `infra/web-demo/session.json` are written as a Claude Code transcript (`infra/web-demo/transcript.mjs`) and the real parser, `buildRecap`, `reviewOf` and `exportHtml` run on it at build time (bun imports the TypeScript; Node bundles it with the backend's esbuild; both builds byte-identical). It opens by itself 1.5 s after the first loop's last step (18.3 s), from a Recap button in the intro and in the replay box, or at once with `?recap=open` (README links that). Same CSP, no network, leak guard unchanged. `sst/opencode` → `anomalyco/opencode` (GitHub redirect seen by QA; this machine has no network, so checked only against an OpenCode PR link under `anomalyco/opencode` in an earlier fetched page). Gates: suite **854 pass, 1 skip, 0 fail** (53 files; `main` 847); typecheck clean; `web-demo.test.ts` **21/21** (was 14; 2 of the 7 new fail on the old build, the rest pin `transcript.mjs`); headless `web-demo-check.mjs` **24/24** at 1280x800 (was 17; the old build fails 6 of the 7 new checks); 390x844 and dark with `?recap=open` **17/17**. `logs/2026-12-20-r6c-demo-recap.md` |

## Architecture (frontend)

```
main.ts               bootstrap: source, registry, settings, createApp
app/                  app, store, selectors, controller, chrome + chrome-plan, stage, hover, toolbar,
                      panel-host, live, poll + poll-policy, environment, describe, keyboard, dom
core/                 view contract, registry, capabilities, live-health, hints, dwell, long-press,
                      colors, format, theme
views/treemap/        view, layout, paint, overlay, input, spatial, micro (one layout feeds all)
views/list/           accessible DOM rows, roving tabindex, focus/scroll preservation
components/           breadcrumb, stats, notice, legend, live-status, panel, popover, view-switch, tooltip, message
settings/             schema, store, adapters, bootstrap; only bootstrap reads URL/storage
treemap.ts            squarified layout geometry
source.ts             createSource() facade; re-exports the contract
source/               types (transport-free contract), mcp (App Bridge), http (companion fetch):
                      the only transport code, each module isolated and under 250 lines
```

Backend: `scanner.ts` (git-aware scan, tracked files first; pure parsing in `scan-parse.ts`; churn reused per HEAD in
`churn-cache.ts`, keyed also on the git config (absent system files included), replace refs, grafts and the shallow file it reads, never for a shallow clone; line counts per file stamp in `count-cache.ts`) →
`store.ts` (root confinement, cache of the 8 most recent scans, previews, revisions from
`revision.ts`) → `server.ts` (MCP tools + `ui://` resource) → `companion.ts` (loopback browser view with ETags and held polls). Live mode: `live-watch.ts` (file events or `git status` polling, git's verdict, `index.lock` wait, newest-first cap; on Linux the events come from `live-folders.ts`, the per-folder inotify watch set) over `live-coalesce.ts` (pure ignore rules, burst folding, classification) feeds `store.addLiveChanges`; `live-hook.ts` leaves the address for the Claude Code hook in `code/claude-hook/`. `revision-format.ts` (the map revision's shape)
and `scan-notes.ts` (what a scan left out, in words) are pure and shared with the view. The dsh
plugin bundle is under `code/dsh-plugin/`. The inline-host harness is `infra/host-check/`; the
release rehearsal is `infra/scripts/pack-check.mjs`.

## Verified surfaces

Verified on macOS (Apple Silicon) against the built artifacts; details in `logs/`.

- MCP over stdio and Streamable HTTP with a real client; path escapes, outward symlinks and
  `/etc/passwd` previews refused; companion returns 403 for no token, a wrong token or a foreign Host.
  `--http` refuses cross-origin preflights and requests by default, answers an allowed origin
  with that origin only, returns 401 without the bearer token, and keeps the Host check (e2e,
  and in headless Chrome through the host-check harness).
- Inline rendering in our own minimal MCP Apps host (sandboxed iframe, AppBridge): single view,
  stripped `_meta` (cached read, no rescan), and two parallel calls with per-view `toolInfo.id`,
  results delivered in reverse order, with and without ids echoed on results. Poll cadence timed at
  the bridge: 4 s, eased to 8 s, snapped back by pointer input inside the iframe and by a pushed
  result, with the chip read inside the iframe and idle polls answered "not modified".
- Browser view in headless Chrome: hover, click, preview, filter, legend filter, zoom, breadcrumb,
  keyboard shortcuts, PNG export, view switch, settings, reduced motion, axe on both views, live
  health, dwell, micro tiles, canvas keyboard, and a 390×844 phone with touch (DPR 3).
- DeepSeek Harness `0.2.2-rc.5` and `0.2.3-alpha.3`: plugin installs, profile composes the row,
  server starts, tools register. `0.2.3-alpha.4` and `0.3.0-rc.4` (2026-12-20, `dsh-check.mjs`,
  scripted stand-in for the model, no API key): `dsh plugin add` of the plugin folder and its
  tarball, four tools offered, both map tools run; and with `dsh-mcp-apps` 0.3.1 the map draws
  inline in the web chat (`allow`, `deny` + `--snapshot-in-result`, `approve` during the turn).
- Large repos: `facebook/react` (7,284 files) in ~0.5 s; synthetic 20k and 100k-file trees (table
  above), with 80k untracked vendor files no longer pushing tracked files off the map. Cold runs on
  a re-attached disk image, so the page cache is really dropped.
- Git edge cases: no commits yet, detached HEAD, an ignored directory, an empty repo, a submodule,
  an unmerged path, a subdirectory scan, a scan that never takes `index.lock`, and file names git
  would quote (newline, tab, quote, backslash, non-ASCII).
- Docker image builds; scan and in-container MCP client work on a read-only mount (not rebuilt
  since loop 2).
- Packaging, offline: `npm pack` of both packages, an offline install of the server tarball, MCP
  over stdio from the installed bin, the packed plugin refusing its `npx` default while
  `vibeAtlas.serverOnNpm` is false, and, with the flag set, its registered `npx` command starting
  the server (stand-in MCP manager and Schemastery). Checklist: `reviews/2026-12-11-release-readiness.md`.
- npm names: `vibe-atlas` and `dsh-vibe-atlas` both answer 404 on the registry (2026-12-15).
- First-run states in headless Chrome, both views, including a 390 px phone.
- Real agents (round 6, `infra/scripts/agent-check.mjs`): the lines `vibe-atlas setup` prints, in
  Claude Code 2.1.351 and the Cursor CLI 2026.12.15 with a real model session each (map opened,
  files marked, the link serving the project's map, `recap` of the session); Codex 0.177.4's line
  and server start, without a model session (403 from its service on this network).
- The README quick start from a fresh clone with Node 20.19 and no bun (`quickstart-check.mjs`,
  also the CI `quickstart` job): `npm ci`, `build:node`, `open ../my-project`, `setup`.

**Not verified:** Linux live mode beyond CI runners (no real Linux desktop, WSL2, container or remote box), Windows beyond CI (the test suite, release rehearsal and git install run there; no real desktop, browser
or inline-host checks there), real commercial MCP Apps hosts (Claude, ChatGPT, VS Code; every inline check
runs against our own harness), `dsh` with a real model (every `dsh` check uses a scripted
stand-in; whether a real model calls the tools and how long its turn runs is open), `dsh-mcp-apps`
in the `tui`, desktop and `headless` profiles, and real phones (the phone checks are Chrome emulation).

## Open issues and risks

1. **Core `dsh` renders no MCP App views; the inline map needs `dsh-mcp-apps` with
   `allowAppToolCalls: allow`.** Core `dsh` up to 0.3.0-rc.4 shows tool cards only and its MCP
   client drops `_meta`. `dsh-mcp-apps` 0.3.1 renders the map inline in the web chat (verified
   2026-12-20, `dsh-check.mjs`), but its default `deny` leaves the map empty with a clear message,
   `approve` works only while the agent's turn runs, and `dsh` 0.3.x refuses to install it without
   an explicit `allow-version --accept-risk` (its peers want `^0.2.1-rc.5`). Setup and the table of
   outcomes: `code/dsh-plugin/README.md`. Not checked with a real model.
2. **Windows is covered by the CI test suite only.** On Windows a stopped server cannot stop a
   running `git` when it is killed (no SIGTERM there); closing stdin works. Git for Windows'
   `cmd\git.exe` launcher starts the real git as a child, and whether that child ends with the
   launcher was not checked.
3. Directory header bands are not 44 px touch targets (deferred past 0.1 by the owner). Tiles under 0.6 px
   are drawn by nobody and reachable only from the list view.
4. Cold scans are I/O-bound (git's untracked walk, untracked `lstat`s, file reads); measured on a
   disk image, a cold first scan of 25k files is 1.16 s. On repos with thousands of commits in the
   window, `git log --name-only` is still the longest step of a first scan or a scan after HEAD
   moves (rescans at the same HEAD skip it). Rename tracking is kept (`--no-renames` was 15%
   faster but changed churn; decided for the owner, pending review). On a warm rescan the floor is
   now git's untracked walk (`ls-files --others`, ~100 ms on 25k files).
5. `--no-optional-locks` keeps the scan from holding `index.lock` against the user's own git, but
   after a mass `touch` each scan re-hashes until the user's next git command (~1.0 s vs ~0.62 s on
   100k files).
6. Submodule contents are not drawn in 0.1 (owner decision); the gitlink is skipped and the
   README says how to map a submodule on its own.
7. With no highlights at all, an MCP poll is a 42 B larger round trip than before the revisions.
   (The full highlight list after each pushed result is fixed in loop 4.)
8. Highlight case-mapping only helps for files already in the scan.
9. Unreadable-path counts have blind spots. Outside git, the walk stops at the 60,000-candidate
   ceiling, so files past it are not counted as left out. Inside git, an unreadable folder with
   only untracked files is skipped by git itself, and nothing counts it.
10. **Live mode on Linux: limits of the folder watcher.** A tree needing more than half of
    `fs.inotify.max_user_watches` polls (15–25 s on 63k–100k files under load) until the user
    raises the limit; network mounts and WSL2's Windows drives poll; a container bind mount from a
    macOS or Windows host may not deliver events (`VIBE_ATLAS_LIVE_MODE=poll`); a burst past the
    inotify queue (16,384) loses events. Verified on CI runners only. In a burst of more than
    4,096 files, a file that was already uncommitted and is edited again does not pulse (the map
    refresh still shows it).
11. **Codex has not run a model session with Vibe Atlas**: from this machine its service answers
    403. Its `codex mcp add` line and server start are verified (round 6); a Codex run from
    another network (`node infra/scripts/agent-check.mjs codex`) closes it. Claude Desktop and the
    Cursor editor (not its CLI) are unrun.
12. Not yet published: the release needs the npm-side setup listed in the header of
    `.github/workflows/release.yml` (enabled 2026-12-20; it runs only on a version tag).
13. **`recap` and commits: limits of the reflog rule** (fixed in round 7b: a clone's or a pull's
    upstream commits are no longer listed as the session's). Left: with no usable reflog for HEAD
    (`core.logAllRefUpdates` off, a bare repository) commits are picked by date and the recap says
    so; a commit made in another worktree on a detached HEAD and merged here counts as arrived;
    a clone made inside the session's window on a case-insensitive disk leaves its case-colliding
    files uncommitted with in-window times, so they are listed (11 on `torvalds/linux`); a person
    committing in the same repository during the session is still counted (git cannot tell who).

## Owner decisions (2026-12-11)

Recorded in [`key_decisions/2026-12-11-interaction-extras.md`](key_decisions/2026-12-11-interaction-extras.md)
and [`key_decisions/2026-12-11-host-layer-bet.md`](key_decisions/2026-12-11-host-layer-bet.md), both
**Accepted (2026-12-11, owner)**.

- **Enter/Space on a canvas file** opens its details, as shipped. Accepted.
- **Canvas role:** `role="application"` with `aria-roledescription="code map"`; the list view is
  the screen-reader peer. Accepted.
- **44 px gutter-only header targets for touch:** deferred, not in 0.1.
- **Host layer: option C.** No `dsh` renderer of our own; MCP Apps polish plus bounded
  `dsh-mcp-apps` compatibility.
- **Issue to `dsh-mcp-apps`** asking it to forward `_meta`: approved. The owner posts it personally;
  the draft is [`reviews/2026-12-11-dsh-mcp-apps-issue-draft.md`](reviews/2026-12-11-dsh-mcp-apps-issue-draft.md).
- **Opt-in `structuredContent` snapshot:** accepted in principle, off by default. It was small, so
  it shipped: `--snapshot-in-result` / `VIBE_ATLAS_SNAPSHOT_IN_RESULT=1` (tested and documented).
- **Plugin range:** keep `vibe-atlas@^0.1.0`.
- **Submodules:** not drawn in 0.1. The README documents it: a submodule is skipped in the
  superproject's map and mapped on its own when opened directly.
- **Release:** version 0.1.0, published from CI with `--provenance`, with 2FA on the npm account.
  The repository goes under a GitHub organization. `repository`/`homepage`/`bugs` hold the marked
  placeholder `GITHUB-ORG-TBD` until it is named, and `release.sh` and the release workflow refuse
  to publish while it is there.
- **Copyright holder:** "Vibe Atlas contributors". Confirmed in `LICENSE` and both package copies
  (now pinned by a packaging test).

Still pending:

- Review of the any-agent repositioning and the launch kit
  ([`key_decisions/2026-12-15-any-agent-repositioning.md`](key_decisions/2026-12-15-any-agent-repositioning.md),
  [`docs/launch/owner-actions.md`](docs/launch/owner-actions.md)); the D4 real-host run is
  owner-only. A real-session clip exists (agent-recorded, map only); the owner checks it and may
  record a split-screen take with the terminal.
- The GitHub organization name (and with it the repository URL for both packages).
- Review of three optimize-loop calls made by Claude for the owner
  ([`key_decisions/2026-12-12-optimize-calls.md`](key_decisions/2026-12-12-optimize-calls.md)):
  keep rename tracking in churn; reuse churn while HEAD is unchanged; reuse line counts of files
  whose `lstat` stamp is unchanged (git's own rule).
- The owner posts the `dsh-mcp-apps` issue.

## Iteration log

Newest first, one entry per day. Details are in `logs/`; entries up to 2026-12-05 are in
`logs/2026-12-05-progress-archive.md`.

**2026-12-20, round 10d: DeepSeek Harness, verified** (branch `r10/atlas-dsh`).
- Installed `dsh` 0.2.3-alpha.4 and 0.3.0-rc.4 (current `latest`) and `dsh-mcp-apps` 0.3.1 into
  throwaway HOMEs; no real model or key: a scripted stand-in plays the model (a local
  OpenAI-compatible server as a custom provider) and headless Chrome reads `dsh web`.
- `dsh-mcp-apps`: the map draws inline with `allowAppToolCalls: allow`; `deny` shows the refusal;
  `deny` + `--snapshot-in-result` draws with no app call; `approve` asks per view and read, only
  during the turn. The model's tool results are text only (572 + 146 bytes) either way. `dsh` 0.3
  rejects `dsh-mcp-apps` 0.3.1 until `allow-version --accept-risk`. In `headless` it stays inactive.
- Found and fixed: core `dsh` offers the model the view-only `atlas_data` and `file_preview`. New
  server flag `--no-app-tools` (`$VIBE_ATLAS_NO_APP_TOOLS=1`); the plugin passes it (config
  `appTools: true` to keep them); `engines.dsh` widened to `<0.4.0` (works on 0.3.0-rc.4).
- New `infra/scripts/dsh-check.mjs` (17/17 with `dsh-mcp-apps`, 4/4 `--plugin`, on both versions);
  `pack-check.mjs` 21/21 (expects the four tools now); backend 911 pass, 1 skip, 0 fail.
**2026-12-20, round 10c: release rehearsal and git install on Windows** (branch `r10/win-release`).
- The CI Windows job runs `node infra/scripts/pack-check.mjs` (21/21) and
  `node infra/scripts/git-install-check.mjs` (7/7) after the suite (run 50640475756).
- New `infra/scripts/commands.mjs`: npm, npx and the `.bin` shims are batch files on Windows, which
  Node starts only with a shell; it builds the quoted cmd.exe line itself, stops trees with
  `taskkill /T` (the `open` server, the stdio servers) and uses Windows' own `tar.exe`. The git
  install's `setup` check accepts the `cmd /c npx` lines printed on Windows. POSIX unchanged:
  21/21 and 7/7 on macOS (Node 24).

**2026-12-20, round 7: big repositories** (branch `r7/atlas-perf`).
- Measured `open`, payload, browser, idle CPU, pulse and `recap` on react (7.4k files), kubernetes
  (32k) and linux (97k); all within about a second and a quarter to a painted map, 0 idle CPU,
  ~200 ms pulses (row "Big repositories (round 7)").
- `scanner.ts`: candidate ceiling 60,000 → 250,000, `spread()` past it; Linux's `kernel/`, `mm/`,
  `net/` are on the map again. `command-changes.ts`: commands indexed once per session; `recap` on
  a long session with a big change 126 s → 7.9 s, output identical.
- `live-watch.ts`: a change during the watcher's start no longer throws from a timer.
- New `infra/scripts/scale-bench.mjs` and `long-session.mjs`; guards in `hardening.test.ts` and
  `command-changes-scale.test.ts`. README: performance numbers, and the claims audit's fixes
  (scripted demo, context cost, bundle size, CI on macOS, 6 tools).

Log: `logs/2026-12-20-r7-scale.md`.

**2026-12-19, round 4: sessions list, `recap <n>`, `recap --export`, sessions in the view** (branch `r4/sessions`).
- `backend/src/session-list.ts`: `vibe-atlas sessions` (privacy-first titles, `--prompts` opt-in);
  `backend/src/recap-export.ts`: one shareable HTML file; `backend/src/recap-run.ts`: one recap
  for the CLI, the export and the view; byte-level streaming parse for Claude Code and Codex.
- View: `components/sessions-picker.ts`, `app/sessions.ts`; companion `/api/sessions`, `/api/session`.
- MCP: `session_recap` with `session: "list"` or a number.

Verified: see the STATUS row and `logs/2026-12-19-r4-sessions.md`.
Decision: `key_decisions/2026-12-19-sessions-and-export.md`.

**2026-12-19, round 4: recap names files changed by commands; Codex sessions** (branch `r4/atlas`).
- `backend/src/command-changes.ts`: git's changes in the session's window less the tool edits,
  with the naming command; `backend/src/codex-session.ts`: Codex rollouts and `apply_patch`
  envelopes; `backend/src/sessions.ts`: newest of both agents, `--agent`.
- `recap --git` in a subfolder of a repository: paths relative to it (was the repository top).

Verified: see the STATUS row and `logs/2026-12-19-r4-recap.md`.
Decision: `key_decisions/2026-12-19-recap-commands-and-codex.md`.

**2026-12-17, session replay on the map** (branch `hexagon3/replay`).
- `recap --open` shows a timeline under the map: the session's touches in time order, play at
  1×/4×/16× with the live pulses, scrub, click a mark to open its file
  (`backend/src/session-timeline.ts`, `frontend/src/core/replay.ts`,
  `components/replay-bar.ts`, `app/replay.ts`). Capped at 1,500 events; paths, times, counts.
  Git: one mark per commit with `--since`, else none.
- Lead's audit fixes: sub-agent edit lines from the tool input; the no-transcript error names
  `recap --git`; `maxLength` on every MCP string input; the inline view shows an error result.

Verified: see the STATUS row and `logs/2026-12-17-session-replay.md`.
Decision: `key_decisions/2026-12-17-session-replay.md`.

**2026-12-17, hexagon pass: `recap`** (branch `hexagon/2026-12-17`).
- Evidence first (`reviews/2026-12-17-hexagon.md`): the large tools around coding agents show
  agent state (pixel-agents 10.7k stars, clawd-on-desk 6.9k) or cost from transcripts (ccusage
  19.9k); none shows what a session touched. Live pulses fade, so a person who walked away got
  nothing. Scorecard: fit 5 → 7, real problem 6 → 7.5, product 7 → 7.5, innovation 7 → 7.5,
  PMF 5 → 5.5, performance 8.
- `vibe-atlas recap [dir]` (`backend/src/session-recap.ts`): the blast radius of the latest
  Claude Code session, from its own transcript and sub-agents; `--open` marks it on the map.
  Secrets in flagged commands are masked. README section, Show HN paragraph,
  `infra/scripts/recap-check.mjs`.

Verified: typecheck clean; build green; `recap-check.mjs` 29/29 (Chrome: Done/Issue marks drawn, 0 console errors); recap unit 63/63 + CLI 4 (fail on the old code: the
command did not exist); full suite 684 pass, 1 skip, 3 fail in `live-folders` real-watch tests
(timeouts at load 40–90, code untouched). Real transcript (46.6 MB): 1.1 s.
Log: `logs/2026-12-17-hexagon.md`. Decision: `key_decisions/2026-12-17-session-recap.md`.

**2026-12-15, second claims check** (branch `docs/recheck-fix`).
- The dsh plugin no longer runs `npx vibe-atlas` before the server is on npm: from a clone it runs
  the clone's built server, elsewhere it refuses until the release workflow sets
  `vibeAtlas.serverOnNpm` (`code/dsh-plugin/launch.js`). Warning in the plugin README.
- Launch shared facts moved to `main`'s CI run 49380909734; server README no longer says reads
  light up without the hook or the highlight tool; owner notes on first-person lines in the HN and
  Reddit drafts; `docs/live-mode.md` pointer fixed.

Verified: typecheck clean; **598 pass, 1 skip** (+7; they fail on the old code); pack-check 21/21.
Log: `logs/2026-12-15-recheck-fix.md`. Decision: `key_decisions/2026-12-15-dsh-plugin-default.md`.

**2026-12-15, `--http` locked down; claims-audit fixes** (branch `docs/claims-fix`, draft PR #8).
- `--http` sent `Access-Control-Allow-Origin: *` and had no token, so a page on any localhost port
  could read file previews through it (the SDK already refused other hosts). Now: no browser origin
  unless `--allow-origin` names it exactly, CORS only for those, a bearer token (`--token`, or
  generated and printed once an origin is allowed), Host check kept. stdio refuses the flags.
  The host-check harness takes `&token=`.
- Docs from `.lead/claims-audit-2026-12-15.md`: npm names marked "after the 0.1.0 npm release"
  with runnable from-clone forms (README, package READMEs, launch drafts); real hosts = our
  harness only; Windows CI facts; `GET` plus the token-checked `POST /api/tool`; sizes, Node
  versions, Docker and dsh dates. `web-demo.gif` and `social-preview.png` re-made without the
  npx Copy line.

Verified: typecheck clean; **591 pass, 1 skip** (+13; the new e2e tests fail on the old build);
inline host with the token in headless Chrome: 6/6, 6/6 stripped, 11/11 parallel, 13/13 bridge
(also stripped), 16/16 cadence; 401 without the token; another origin blocked by Chrome. CI run
49379366361: Ubuntu 20/24 591 pass, Windows 580 pass / 12 skip, pack-check 20/20, quickstart pass.

Log: `logs/2026-12-15-claims-fix.md`. Decision: `key_decisions/2026-12-15-http-access.md`.

**2026-12-15, what the agent reads shows on the live map** (branch `feat/hook-reads`, draft PR #7).
- Live mode saw only writes. The optional Claude Code hook now also runs after `Read`, `Grep`,
  `Glob` and `LS`: the files read or returned (≤16 per search, else the searched folder) light up
  in the reading blue, fade over 6 s and drop after 10 s (newest 24 kept). Writes stay cyan and
  named. Same loopback endpoint, token and root check; paths outside the root are dropped.
- Reads are view-only (`live: true` on the highlight): not in tool replies, no map refresh.
- Docs: `docs/live-mode.md` "Claude Code hook (optional)" with the project `.claude/settings.json`
  snippet; README bullet.

Verified: typecheck clean; **578 pass, 1 skip** (+20 hook tests: every tool, malformed input,
outside paths, no/stale/hung companion all exit 0); live 36/36, map 15/15, views 45/45, states
30/30, interaction 34/34. Hook run 41 ms median. CI on draft PR #7 (`83a2b62`): Ubuntu 20/24 578 pass,
Windows 567 pass / 12 skip, quickstart pass.

Log: `logs/2026-12-15-hook-reads.md`. Decision: `key_decisions/2026-12-15-hook-reads.md`.

**2026-12-15, a live pulse you cannot miss; a map that does not jump** (branch `ui/visible-pulse`, draft PR #6).
- The pulse was a thin cyan outline that did not read on the full map at GIF size or on blue tiles.
  Now: white flash and ripples on arrival, a dark-edged ring or a white-cored beacon for tiny
  tiles, the enclosing folder outlined, undrawn files light their folder, chips ring once.
  Timing in `core/pulse.ts`, drawing in `views/treemap/pulse.ts`, inks as `--pulse-*` tokens.
- Found while re-recording: a one-line edit made the whole map jump (near-tied folders swapped,
  then squarified rows flipped). A refresh now keeps order and rows; a resize lays out afresh.
- README hero re-recorded on `facebook/react`, whole map, no zoom, 2×; end card without the npx
  line until publish. Web demo rebuilt and deployed.

Verified: typecheck clean; **558 pass, 1 skip**; map 15/15, views 45/45, interaction 34/34,
states 30/30, live 32/32 (new micro-tile checks fail on the old build); web demo 14/14.

Log: `logs/2026-12-15-visible-pulse.md`. Decision: `key_decisions/2026-12-15-visible-pulse.md`.

**2026-12-15, README hero clip from a real agent session** (branch `launch/clip`).
- The hero GIF is no longer the scripted web demo: Claude made a real change (angle-snapping
  helper, two tests, call sites, changelog) in a fresh clone of `excalidraw/excalidraw` while the
  companion was recorded in headless Chrome; cut to 14.7 s (MP4 385 KB, GIF 2.2 MB). The web demo
  GIF stays linked under it. `TODO(owner, D4)` line removed.
- New `infra/scripts/record-clip.mjs` (recorder) and `cut-clip.sh` (ffmpeg cut, end card, GIF).
- During the run `vibe-atlas` used 0.66 s CPU in about 6 minutes, 88 MB RSS; no flicker seen.

Log: `logs/2026-12-15-real-clip.md`.

**2026-12-15, live mode on Linux: per-folder inotify watches** (branch `feat/linux-watch`, draft PR #3).
- Linux hears file events instead of polling `git status`: `live-folders.ts` watches each folder
  that can matter (not `.git`, `node_modules`, gitignored folders or nested repositories), follows
  new, removed and renamed folders, keeps to half the inotify limit and falls back to polling with
  a clear message. Network mounts and WSL2 Windows drives poll. Coalescing and git's verdict unchanged.
- CI benchmark (report only): 3,482 watches on a 62k-file tree, write → pulse 162 ms (polling
  2.6 s idle); Node 20's recursive watch crashed, Node 24's took 10,903 watches, bun's lost writes once.
- Bug found by the benchmark: setup 1.9 s on a committed tree (`git check-ignore` with the index);
  now `--no-index` plus `ls-files`, 158–300 ms. A Windows CI timeout in `hardening.test.ts`
  (7.4 s vs bun's 5 s default) got a 60 s timeout.

Verified: typecheck clean; **542 pass, 1 skip** on macOS; CI at `ad00adf` Ubuntu 20/24 543 pass,
Windows 532 pass, all green; `ui-check-live.mjs` 20/20 (macOS path unchanged).

**2026-12-15, live mode from file changes (D3)** (branch `feat/live-mode`, draft PR #2).
- The map lights up from disk changes with no tool call: a watcher (file events on macOS and
  Windows, `git status` polling on Linux) folds bursts, asks git which files are uncommitted, and
  hands pulses to the store as a view-only `changed` highlight on the existing list and revision.
  The model never sees them. The companion now holds highlight polls until something changes.
- On by default for `open`, `--live` for the MCP server; optional Claude Code hook names the tool.
- Seven bugs found and fixed with failing tests first: Retry stuck on Connecting behind a held poll;
  the cap hid the newest edit after a formatter run; a checkout under load lit 49 files mid-way
  (now waits for `index.lock`); a signal during startup left git running; polling cost 18–25% of a
  core (now 5–6%); `node_modules` pulsed in poll mode (CI on Linux); a hold's unref'd timer hung
  bun on Windows (CI).
- Measured on `openclaw` (63k files) and a synthetic 100k-file repo: idle costs nothing measurable
  with file events; installs, checkouts and formatter runs stay at one git read or none and at most
  24 tiles; write → pulse on screen ~0.2 s in Chrome. D3's revisit criterion is not met for file
  events; Linux polling is the weak spot (latency, not CPU).

Verified:
- typecheck clean; **523 pass / 0 fail** (37 files);
- map 15/15, views 45/45, interaction + phone 34/34, states 30/30, live 20/20;
- host 6/6, 6/6, 11/11, cadence 16/16 and 17/17, bridge 13/13 (mini-repo);
- CI on PR #2: Ubuntu Node 20 and 24 522 pass / 1 skip; Windows 519 pass / 4 skip. Windows first
  hung on an unref'd timer under bun and then failed on a `:` file name; both fixed.

Log: `logs/2026-12-15-live-mode.md`. Decision: `key_decisions/2026-12-15-live-mode.md`.

**2026-12-15, launch kit: README repositioning, web demo, launch drafts** (branch `launch/kit`).
- README rewritten for D2: the hook, "works with any coding agent", the live demo and a hero GIF
  (recorded from the web demo, marked to be replaced by the D4 real-session clip), a pre-release
  note (npm not published), then MCP setup per client and the integrations. Claims we have not
  verified say so; merge-dependent live-mode lines carry `TODO(lead)`.
- Static web demo: `infra/scripts/build-web-demo.mjs` inlines the built `atlas.html` with a fetch
  shim that answers its companion requests from an embedded snapshot and a scripted session
  (`infra/web-demo/`). The snapshot comes from a fresh clone of `sst/opencode` at a pushed commit
  (`make-demo-snapshot.mjs`). Deployed to Cloudflare Pages project `vibe-atlas`.
- `docs/launch/`: Show HN, X, Reddit drafts, clip script, checklist (registry and list rules read
  from their GitHub repos where marked), owner actions. Package descriptions and keywords updated;
  `mcpName` and `infra/registry/server.json` added, guarded by the existing placeholder check.

Verified:
- typecheck clean; **442 pass / 0 fail** (31 files);
- build (bundle unchanged: no `frontend/src` change);
- web demo: `web-demo.test.ts` 12/12 (its leak guard mutation-checked: disabling it fails the
  planted-path test); `web-demo-check.mjs` 14/14 locally, against the live URL, and at 390×844;
- live URL: `curl` 200, title "Vibe Atlas — watch your AI agent work on a live map of your
  codebase", body byte-identical to the build, 0 `/Users/` hits;
- pack-check 20/20.

Not rerun: the map, views, interaction, states and host suites (no view code changed).

Log: `logs/2026-12-15-launch-kit.md`.

**2026-12-13, review of the 2026-12-12 optimize rounds.** An independent read of the code. Every
fix below followed a failing test.
- **Bug:** a full clone made shallow by `git fetch --depth` at the same HEAD kept serving
  full-history churn from the cache (and reported `shallow: true` beside it). Shallow repos are
  now never served from the cache, and `.git/shallow` is watched.
- **Bug:** a stop during a scan either orphaned git (`--http`, SIGTERM to a stdio server) or waited
  for it (`open` signalled alone, stdin closed). `stopGit()` now ends a scan's git processes on
  every shutdown path; 3 e2e tests use a slow stand-in git.
- **Test wrong, not the product:** interaction (p) failed on the 840-file fixture because its
  snake walk cycles. A model of the real layout shows every target reachable, and a cluster 8–13
  arrows away. The check is now a depth-first search of the arrow graph: 42 presses on 840 files,
  25 on 720.
- **Gap closed:** a system gitconfig created where none existed. Each place a git on `PATH` keeps
  one is stamped, absent included. That costs no process, only about 20 `stat`s.
- **Side-effect-free client:** a bundle comparison shows only an unused module dropped. The host
  checks covered none of seven App methods the view uses, so the new `mode=bridge` exercises all
  of them. A mutation check catches a dropped call.
- Discarded after probing:
  - `count-cache` racy and mtime-preserving edits (ctime catches them);
  - `--since` across midnight and zones (36 cases exact);
  - a rebase to the same HEAD;
  - a repo replaced at the same path.

Verified:
- typecheck clean; **430 pass / 0 fail** (31 files);
- build 309.11 KB / 87.24 KB gzip;
- map 15/15, views 45/45 (axe 0);
- interaction + phone 34/34 on 720 files (twice) and on 840 (was 31/32);
- states 30/30;
- host 6/6, 6/6, 4 × 11/11, cadence 16/16 and 17/17, bridge 13/13 and 13/13;
- pack-check 20/20.

Remaining:
- a system config under a non-standard `sysconfdir`;
- FAT has no change time;
- older tests use bun's 5 s timeout and fail under heavy load.

Log: `logs/2026-12-13-review.md`.

**2026-12-12, optimize round 3 — churn cache sees config and replace refs; smaller bundle.**
- The churn cache (round 2) now also notices what changes `git log` at the same HEAD: git config
  (`diff.renames` and the rest, in the repository, global, system and included files), replace
  refs (loose, packed or reftable), grafts and `GIT_*` variables. A hit requires the same `stat`
  stamps of about a dozen files and the same environment, so no git call is added to a hit. The
  file list comes from `git config -l --show-origin`, run beside the log on a miss only. Tests at
  the same HEAD: `diff.renames` set and unset, a replace ref added and removed, a setting in an
  included file, and `GIT_NO_REPLACE_OBJECTS`; each must miss, equal an uncached scan, and hit
  again afterwards. Mutation checks: with the fingerprint ignored, 5 tests fail.
- Cost, alternating, identical snapshots (0 mismatches): rescans `mastra` 136 → 141 ms,
  `deepseek-harness` 134 → 136 ms, `openclaw` 203 → 201 ms (noise); misses unchanged. Round 2's
  identity check, rerun: every cutoff the cache accepts gives a byte-identical log (30/30), and
  every later cutoff it refuses really differs (16/16).
- UI bundle 313.60 → **309.11 KB** raw (−1.4%), 88.71 → **87.24 KB** gzip (−1.7%): the MCP
  client is declared side-effect free (drops an unused Cloudflare Worker shim) and Vite's
  module-preload polyfill is off (one inline script, no dynamic imports). No duplicate packages.

Verified:
- typecheck clean; **424 pass / 0 fail** (31 files), three more runs in a row;
- build (bundle 309.11 KB / 87.24 KB gzip);
- map 15/15, views 45/45 (axe 0), interaction + phone 34/34, states 30/30;
- host 6/6, 6/6, 4 × 11/11, cadence 16/16 and 17/17;
- pack-check 20/20.

Log: the Round 3 section of `logs/2026-12-12-optimize.md`.

**2026-12-12, optimize round 2 — rescans skip `git log` and unchanged files.**
- Churn is reused while HEAD is the same commit and no commit the log kept has left the window.
  A `rev-list` of the same walk gives that bound. On `mastra`, `deepseek-harness`, `openclaw`
  and a subfolder, the old `git log` call was run again at later clocks: every cutoff the cache
  accepted was byte-identical (34/34), and every one it refused really differed (14/14).
  Rename tracking is kept, as decided for the owner.
- A file whose `lstat` stamp (inode, size, modification and change time) is unchanged is not
  read again, using git's rule and its racy-entry guard (only files settled 3 s before the read).
- Rescans, warm, alternating, identical snapshots: `mastra` 254 → 116 ms, `deepseek-harness`
  556 → 154 ms, `openclaw` 884 → 321 ms, the 4k non-git fixture 63 → 31 ms. CPU including git:
  ten `deepseek-harness` scans 14.3 → 7.7 s. `highlight_files` end to end over stdio after the
  4 s scan cache expired: 601 → 169 ms (`deepseek-harness`), 927 → 357 ms (`openclaw`).
- A scan after HEAD moves, and a first scan, cost the same as before. The caches hold 8
  directories each, about 8 MB more heap on `openclaw`.
- Cold scans are now measurable without sudo (a sparse disk image, remounted before each run):
  25k files 1,218 → 1,160 ms (noise), and the rescan right after 600 → 160 ms.
- First paint at 20,000 tiles (`--max-files 20000`): 61 ms at 1× CPU, 183 ms at 4×, one paint;
  hover 0.1 ms per move. Not a bottleneck.
- Tests: +14 (`churn-cache.test.ts`, `count-cache.test.ts`); each cache's key checks were
  mutation-checked. The suite passed three times in a row in about 5.4 s.

Verified:
- typecheck clean; **417 pass / 0 fail** (31 files);
- build (bundle 313.60 KB / 88.71 KB gzip, unchanged);
- map 15/15, views 45/45 (axe 0), interaction + phone 34/34, states 30/30;
- host 6/6, 6/6, 4 × 11/11, cadence 16/16 and 17/17;
- pack-check 20/20.

Log: the Round 2 section of `logs/2026-12-12-optimize.md`.

**2026-12-12, optimize loop — scan CPU, overlapped git history, shutdown, test reliability.**
- Scan, measured warm in alternating runs on Node, with identical output checked on every run:
  - `mastra` (20k files) 526 → 319 ms;
  - `deepseek-harness` (25k files, 5,000 commits) 776 → 624 ms;
  - `openclaw` (63k files) 1,320 → 1,075 ms;
  - a 20k-file folder outside git 292 → 211 ms;
  - peak RSS 220 → 138 MB.
- How:
  - line counting four bytes at a time instead of a byte loop (it was the top CPU cost, 649 ms of
    self time per two scans);
  - a native `indexOf` for the binary check;
  - reused read buffers (the garbage collector was the third-largest cost);
  - the file reads now run while `git log` is still walking history;
  - the plain-folder walk reads 16 folders at once instead of one.
- Bug: `vibe-atlas open` and `--http` did not exit on Ctrl+C or SIGTERM while a browser tab or
  client was connected, because `server.close()` waits for those connections. The old process
  then answered a restarted companion's tab with a 403. In `--stdio` mode, the process also
  outlived the host closing stdin for as long as a tab was open. Fixed with
  `closeAllConnections()`, and by closing the companion when stdin ends. It now exits in 5–17 ms.
  Three e2e tests run on Node and fail on the old build.
- The scan cache keeps the 8 most recently used directories instead of every one (2.7 MB per
  4,000-file map). Mapping 31 folders retained 21.0 → 9.3 MB.
- Accessibility: error text and list badges failed contrast on the light theme (2.6:1 and
  1.8-3.2:1) and now reach at least 4.9:1. The page gained a visually hidden `<h1>`, and the
  details panel is a `<div role="dialog">` (was an `aside`). axe at every impact level finds 0
  violations, light and dark, with the popover and the panel open. The states suite runs axe on the error state too (30
  checks).
- Test reliability:
  - the interaction suite waits for the page and the CDP port (closes the startup race);
  - the map and views suites close their tabs;
  - pure scanner helpers moved to `scan-parse.ts`.

Verified:
- typecheck clean; **403 pass / 0 fail** (29 files);
- build (bundle 313.60 KB / 88.71 KB gzip);
- map 15/15, views 45/45 (axe 0), interaction + phone 34/34, states 30/30;
- host 6/6, 6/6, 4 × 11/11, cadence 16/16 and 17/17;
- pack-check 20/20.

Log: `logs/2026-12-12-optimize.md`.

**2026-12-11, owner decisions applied.** The owner accepted the interaction extras (Enter/Space
opens details, `role="application"` canvas), deferred 44 px header targets past 0.1, and accepted
host-layer option C. Follow-ups:
- `--snapshot-in-result` (or `VIBE_ATLAS_SNAPSHOT_IN_RESULT=1`), off by default, also puts the map
  and its revision in `structuredContent` of `show_atlas` and `highlight_files`. The view (one-line
  change) records the revision from there, so a stripped host renders with no app tool call. Tests
  pin it on and off; the default token budgets are unchanged.
- Draft issue for `dsh-mcp-apps` (forward `_meta`), for the owner to post:
  `reviews/2026-12-11-dsh-mcp-apps-issue-draft.md`. A re-read of 0.3.1 corrected one point: the
  view loads (the resource URI comes from the tool definition), but the result's `_meta` is
  dropped and no `toolInfo` is set.
- Release: `repository`/`homepage`/`bugs` added with the marked placeholder `GITHUB-ORG-TBD`.
  `release.sh` now exits non-zero while it is present, and a new `infra/github/workflows/release.yml`
  (not run) publishes with `--provenance` on a tag. Packaging tests pin the repository fields and
  the "Vibe Atlas contributors" license in all three copies.
- README: submodule behaviour and the stripped-host flag.
- The token-budget fixture's `beforeAll` got a 60 s timeout: under a load average of ~230 it passed
  bun's 5 s hook default and failed once.

Verified: typecheck clean; **396 pass / 0 fail** (29 files); build (bundle 313.11 KB / 88.61 KB
gzip); pack-check 20/20; the built bin with and without the flag over stdio. Browser suites and host
checks were not rerun (one-line view change).

**2026-12-11, loop 4 — shared highlight revision, release rehearsal, first-run states, docs.**
- **Stripped hosts.** A map revision's second half is the highlight revision. The view records it
  from every map it gets: `_meta.atlasRev` on pushed results (new), or a map read. The poll after
  each agent update is then "not modified" instead of the full list (7.4 KB at 20 highlights,
  70.6 KB at 200). This also covers the first poll after load and the browser's ETags. Old clients
  ignore the new field.
- **Release rehearsal.** `pack-check.mjs` passes 20/20, and it now runs in `release.sh` and CI.
  Four packaging bugs were fixed:
  - `main` pointed at a missing `dist/server.js`;
  - the eight bundled libraries were runtime `dependencies`, so `npx` downloaded them and an
    offline install failed with `ENOTCACHED`;
  - the server carried the `dsh-plugin` keyword;
  - the npm README had a wrong docs link.
- **First-run states.** An unreadable root used to map as "0 files". It is now a "Permission
  denied" error that names the folder. Unreadable subfolders and files are counted in
  `totals.unreadable`. Paths past the candidate ceiling count as left out. Each state gets wording
  from `scan-notes.ts` that says what to do:
  - the empty state;
  - a dismissible note bar for the file cap and permissions;
  - the stats line ("3 not drawn", "2 unreadable", "1 file · 1 line");
  - the legend for no git and for no commits in the window;
  - "Directory not found" now says where it looked.
- **Docs.** README, architecture, CONTRIBUTING, plugin and infra READMEs brought in line with the
  code. The README states the `dsh-mcp-apps` route.

Verified:
- **390 pass / 0 fail** (29 files);
- map 15/15, views 45/45 (axe 0), interaction + phone 34/34, states 28/28;
- host 6/6, 6/6, 4 × 11/11, cadence 16/16 and 17/17;
- pack-check 20/20;
- bundle 313.10 KB / 88.60 KB gzip.

Log: `logs/2026-12-11-loop4.md`.

**2026-12-11, loop 3 — conditional polls, cadence inside the host, raw churn paths.** Server-side
change detection: every `atlas_data` reply carries a revision (scan hash + highlight counter in
`revision.ts`). A poll that sends it back as `since` gets `{ notModified: true }`, and the companion
answers `If-None-Match` with a bodiless 304. A map read with unchanged files gets only moved
highlights. Old clients get the full reply plus `rev`. Both frontend sources use it without a
contract change. Idle poll bytes (720-file fixture):
- 20 highlights: MCP 7,403 → 473 B, HTTP 7,265 → 158 B;
- 200 highlights: MCP 70,621 → 473 B;
- stripped-host map read: 36,355 → 516 B;
- with no highlights, MCP is +22 B.

The host harness gained `mode=cadence`. It times the view's polls at the bridge and proves the
4 s → 8 s easing, the snap back on pointer input inside the iframe and on a pushed result, the chip
staying Live, and "not modified" idle replies. Churn is read with `git log -z`, so names holding a
newline, tab, quote or backslash keep their churn. Verified: **368 pass / 0 fail** (27 files), map
15/15, views 45/45 (axe 0), interaction + phone 34/34, host 6/6, 6/6, 4 × 11/11, cadence 16/16 and
17/17, bundle 309.96 KB / 87.63 KB gzip. Log: `logs/2026-12-11-loop3.md`.

**2026-12-11, loop 2 — source split, adaptive cadence, cold scan, token budget.**
- UI:
  - `source.ts` was split into `source/{types,mcp,http}.ts`, enforced by boundary tests.
  - Adaptive poll cadence cut idle traffic by 75% locally and 67% in a host.
  - Small files under headerless folders are reachable by keyboard as one "small files" target.
  - One paint per load instead of two: the last paint went from ~84 to ~48 ms at 4× CPU.
- Engine:
  - 100k-file scans went from 1,360 to 1,146 ms cold and 640 to 383 ms warm (node), with all git
    calls run in parallel and no second untracked walk.
  - `--no-optional-locks` on every git call.
  - Tool replies are held to a token budget: 200 highlights went from ~21.5k to ~714 tokens.
  - Fixes for repos with no commits, a detached HEAD and ignored directories.
  - A Windows symlink probe replaces OS sniffing.

Verified: 352 pass (25 files), map 15/15, views 45/45, interaction + phone 33/33, host 6/6, 6/6 and
4 × 11/11, bundle 309.19 KB / 87.32 KB gzip. Logs: the Loop 2 sections of
`logs/2026-12-11-ui-stream.md` and `logs/2026-12-11-engine-stream.md`.

**2026-12-11, loop 1 — capabilities, interaction extras, keyed hints end to end, hardening.** Two parallel
streams. UI: `SourceCapabilities` replaced branching on `source.kind`; a visible live-health state;
`app.ts` 260 → 195 and `chrome.ts` 257 → 231 via `app/live.ts`, `app/environment.ts` and a pure,
tested `chrome-plan.ts`; micro-tile rule, hover dwell, canvas arrow keys, touch long-press and a
phone layout (the new phone phase caught clipped toolbar buttons). Engine: a parallel-call host
harness and an OOPIF-aware driver found that ext-apps 2.0.4 strips ids from tool input, so hosts
that echo ids only on results lost every preset hint (9/11); fixed by taking the id from the host
context and falling back on a keyed miss (11/11). Scanner now lists tracked files before untracked
ones, stops following git-listed symlinks, refuses UNC paths, and parses CRLF; first Windows CI job
added. Ecosystem re-check produced the host-layer proposal. Verified: typecheck clean, **311 pass /
0 fail** in 22 files, map 15/15, views 45/45 (axe 0), interaction 26/26, host 6/6, 6/6 and 4 × 11/11,
bundle 306.87 KB / 86.33 KB gzip. Logs: `logs/2026-12-11-ui-stream.md`,
`logs/2026-12-11-engine-stream.md`.

**2026-12-05 — poll policy, host automation, a11y and module split.** See the archive.

**2026-12-04 — pluggable UI layer.** See `logs/2026-12-04-ui-layer-refactor.md`.

**2026-12-03 — first working product.** See the archive.

## Commands

```sh
bun run typecheck                  # backend + frontend
bun test                           # backend unit + e2e (real MCP clients)
bun run build                      # frontend bundle, then server bundle with UI copied in

# Browser checks: start the page, Chrome with CDP, then run each suite.
node backend/dist/index.js open data/fixtures/mini-repo --companion-port 4321
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/vibe-atlas-cdp about:blank
node infra/scripts/ui-check.mjs "<printed URL>" 9333
node infra/scripts/ui-check-views.mjs "<printed URL>" 9333

# Interaction + phone suite: needs the generated fixture (mini-repo has no micro tiles).
node infra/scripts/ui-check-fixture.mjs /tmp/vibe-atlas-ui-fixture 600
node backend/dist/index.js open /tmp/vibe-atlas-ui-fixture --companion-port 4411
node infra/scripts/ui-check-interaction.mjs "<printed URL>" 9333

# Inline-in-chat host (real AppBridge): see infra/host-check/README.md for the two servers.
# The server needs --allow-origin <harness origin>; <host URL> carries &token=<printed token>.
node infra/scripts/host-check.mjs "<host URL>&strip_meta=1" 9335
node infra/scripts/host-check.mjs "<host URL>&mode=parallel&echo_id=1" 9335
node infra/scripts/host-check.mjs "<host URL>&mode=cadence" 9335          # about 70 s; server with --live
node infra/scripts/host-check.mjs "<host URL>&mode=bridge" 9335           # every App method the view uses

# A host that asks before each view tool call (Open WebUI's consent dialog), played by our harness:
# prompts before opting in, refusals, no absolute paths. Starts its own servers and Chrome (playwright-core).
(cd infra/host-check && bun run build) && node infra/scripts/consent-check.mjs [--quick]

# Live mode in the browser (starts its own server on a scratch repo; only Chrome must be running).
node infra/scripts/ui-check-live.mjs 9333 4471

# Live mode cost: CPU (git included) and RSS, idle and bursts. Writes to the repo: use a throwaway clone.
node infra/scripts/live-bench.mjs /tmp/scratch-clone --idle 30 [--mode poll] [--back 300]

# First-run states in both views (starts its own server; only Chrome must be running).
node infra/scripts/ui-check-states.mjs 9333 4463

# Bytes per idle poll over MCP and HTTP (starts its own server on ports 4455/4456).
node infra/scripts/poll-bytes.mjs /tmp/vibe-atlas-ui-fixture

# Release rehearsal, offline: pack, install, MCP over stdio, the dsh plugin's command. Publishes nothing.
node infra/scripts/pack-check.mjs

# A real `dsh web` with a scripted stand-in for the model (no API key) and headless Chrome; setup
# (dsh and dsh-mcp-apps into a throwaway HOME) in the script's header and code/dsh-plugin/README.md.
node infra/scripts/dsh-check.mjs --dsh "$T/dsh/bin/dsh" --home "$T/home"                  # dsh-mcp-apps
node infra/scripts/dsh-check.mjs --dsh "$T/dsh/bin/dsh" --home "$T/home-plugin" --plugin  # dsh-vibe-atlas

# recap end to end: the built CLI on a scratch repo and transcript (Claude Code and Codex, files changed
# by commands, sessions, recap <n>, --export, sessions --open); with a CDP port, also headless Chrome
# (CDP for the recap page; playwright-core, its own browser, for the session list and the export)
node infra/scripts/recap-check.mjs [cdpPort] [screenshot.png]

# The sessions of a folder, newest first; pick one, open it, or export it to share.
node backend/dist/index.js sessions <dir> [--prompts] [--all] [--json]
node backend/dist/index.js recap <dir> 2 [--open] [--export recap.html]

# Web demo: build (after `bun run build`), check in headless Chrome (starts its own Chrome), deploy the folder.
node infra/scripts/build-web-demo.mjs
node infra/scripts/web-demo-check.mjs --serve infra/web-demo/dist --shot /tmp/web-demo.png
node infra/scripts/web-demo-check.mjs --url https://vibe-atlas.pages.dev/
```

## Roadmap, in priority order

1. Option C follow-ups: done in round 10d (verified with a scripted stand-in for the model; the
   model sees text only, with or without `--snapshot-in-result`). Left: one run with a real model
   once the owner allows an account; `dsh-mcp-apps` support for `dsh` 0.3 is upstream's. The owner
   posts the upstream `_meta` issue if still wanted (the map works without it under `allow`).
2. Verify inline rendering in at least one real commercial MCP Apps host.
3. Done in round 10c: the Windows job runs `pack-check.mjs` and `git-install-check.mjs`.
4. Touch: a check on a real phone. Gutter-only 44 px header targets are deferred past 0.1.
5. Release 0.1.0: name the GitHub org (replace `GITHUB-ORG-TBD`), set up npm trusted publishing
   and 2FA, copy the workflows into `.github/`, then the blocked checks in the readiness review
   (npm names, a real `dsh plugin add` of the tarball, a Docker rebuild once the disk has room).
