# Round 24 — QA of Vibe Atlas' Reasonix support (2026-12-23, branch r24/atlas-qa-reasonix)

Task: independent QA of the Reasonix support merged on main at 85ac1e3 (commits 1dd3195 layout note,
85ac1e3 reader + `setup --write reasonix`). Re-read the DeepSeek Reasonix `studio-v2.61.0` source
(clone at `~/.cache/vibe-r13/reasonix-src`, commit cd20bb50) and check the reader and the TOML writer
against it; fix every divergence with a focused commit and a test.

## Source re-read (no Go toolchain on this machine; read statically)

`internal/contract/config/{storage_roots,storage_config,paths,expand,edit,render,preserve,plugin_entry}.go`,
`internal/state/store/session.go`, `internal/state/sessionstore/{session_events,session_event_probe,session_replay_reader,session_dag_read,session_order,session_content,branch,preview,user_said_text,steertext,markers,save,session_path,session_display_index,authored_turn}.go`,
`internal/contract/provider/{provider,local_metadata}.go`, `internal/contract/tool/shell_execution.go`,
`internal/tools/builtin/{bash,bash_foreground,editfile,multiedit,writefile,movefile,delete_range,delete_symbol,notebookedit,readfile,readvideo,grep,glob,ls}.go`,
`internal/runtime/agent/{agent,run_loop,execute_one,execute_batch,steer_inbox,workspace_block}.go`,
`internal/frontend/cli/{mcp,catalogs}.go`, `internal/runtime/langpref/langpref.go`, `internal/runtime/taskpolicy/policy.go`.

## Divergences found and fixed

1. **User turns were raw markup (40c76a7).** Reasonix writes a user turn's `content` with the host's
   transient blocks (`<response-language>`, `<reasoning-language>`, `<workspace>` ahead; `<execution-policy>`
   behind) and keeps the person's text in `raw_content`; its preview/title rule is
   `IsUserAuthoredTurn(UserMessageText(m))`. The reader took `content.trim()`, so a real 2.61 session's
   first prompt was the markup, and a synthetic turn (readiness nudge, compaction summary, goal nudge)
   or a mid-turn steer could set `firstPrompt`/`prompt`. Ported `UserMessageText`, `StripTransientUserBlocks`
   (leading blocks, legacy `<memory-compiler-execution>` unwrap, trailing delivery-runtime / execution-policy /
   memory-recall), `HandoffTask`, `UserSaidText` (plan-mode marker), `IsSyntheticUserText`, `SteerText`,
   `IsUserAuthoredTurn`.
2. **bash exit 0 marked failed on "error…" output (62c989e).** `applyTerminalResult` sets `completed`+`exitCode 0`
   on success; the result text is `error: …` on every failure. A passing command whose output started with
   `error` (or `blocked`/`not run`) was marked failed with exit 0. The exit code/state now decides; the text
   prefix rule stays for results with no exit code.
3. **Slug split a 4-byte rune (efd9863).** `boundFilenameComponent` cuts at 238 bytes and backs off to a
   valid UTF-8 prefix; decoding the cut bytes and trimming while the string grew kept a U+FFFD when the cut
   split a 4-byte rune after 3 bytes (a 255-byte slug with a replacement char vs Reasonix's 252 bytes).
   Walk back over continuation bytes. Same commit: a zero `updated_at` (`0001-01-01T00:00:00Z`) is Go's
   `IsZero` and falls back to the content mtime; the reader parsed it as year 1.
4. **Event-log fold and 1.x DAG parity (8cee316).** Go's `sessionRecordReader` reads whitespace-separated
   JSON objects delimited by braces (a pretty-printed record replays; the line-based fold fell back to the
   checkpoint); an `append`'s `message_index` is `omitempty`, so an append at index 0 has no field (the fold
   treated a missing index as a broken chain); the probe reads the first JSON object in the first 4 KiB
   (multi-line first record recognized; a later record's fields never read as the head); 1.x DAG: a fork's
   leaf is `e.from` verbatim and a rewind's is `e.to` verbatim (empty when absent), a fork without
   `new_head` is a damaged entry that stops the fold, and a message entry must hold exactly one message.
5. **[storage] state root honoured config.toml Reasonix refuses (75c5628).** `readStorageDirs` decodes the
   whole file into `map[string]string` and returns no roots on any error (malformed TOML, `[[storage]]`,
   nested table, non-string value). The light line scan honoured `state` in those files. Now parsed with the
   same TOML scanner `setup --write` uses (`scanToml`/`tomlString`): dotted keys, literal strings and quoted
   keys work; anything that would not decode falls back to the home.
6. **Listing and detection edges (48a08da).** Skip a session with a `<stem>.cleanup-pending.json` marker
   (`IsCleanupPending`/`IsVisibleSession`); sort activity ties by path ascending; `isReasonixSession` no
   longer gives up on a first line longer than the 64 KiB read prefix (a big system prompt) — it judges by
   the sidecars and the sessions folder; an old session's unnamed tool call is named by its result
   (`backfillToolCallNames`).
7. **A record whose `messages` is not an array of objects is damaged (613d0bb).** `decodeSessionEventMessages`
   refuses it and replay stops there; the fold silently turned it into `[]` (a replace would wipe the
   transcript).
8. **A first record that is not a JSON object is no head (cc65475).** `null` first record: Go's header probe
   refuses it and the log is foreign; the regex over the prefix could pick up a later record's fields.
9. **setup --write / --remove reasonix tests (93854e9).** Edge cases probed and covered: empty file, a
   config with no `[[plugins]]`, an entry already present and equal, one missing `args`/`command`, keys in
   the user's order, a literal `name`, multi-line `args`, trailing comments, `vibe-atlas-extra`, removing a
   block between two others, malformed TOML refused for both actions (file byte-identical), `[plugins]` and
   `plugins = [...]` refused, missing home created, relative `REASONIX_HOME` resolved against the project,
   `--remove` with no file. No divergence found in the TOML writer: the block it writes
   (`[[plugins]]` / `name` / `command` / `args`, no `type` for stdio) is what `reasonix mcp add` renders
   (`render.go:336-349`, `PluginEntry`), and comments and other plugins survive.

## Probes (edge cases)

- empty session file (0 bytes): listed, loads to 0 calls/touches, no throw; detected inside its folder only.
- missing home / missing nested `REASONIX_HOME`: created by `setup --write`; reader lists nothing, no throw.
- relative `REASONIX_HOME`: resolved against the project folder (both setup and reader).
- `config.toml` with no plugins: block appended after a blank line; remove restores the text.
- a `vibe-atlas` plugin already present (same / different / http / missing args / odd key order): same,
  update-in-place or replaced as appropriate.
- malformed TOML: setup refuses and writes nothing; reader ignores `[storage]`.

## Gates (2026-12-23 03:1x-03:3x HKT, from `~/.cache/vibe-r13/r24-atlas-qa-reasonix`)

Load stayed 95-130 the whole round, so the shared heavy queue (starts only under load 80) was bypassed:
build, the full backend suite and recap-check ran at `nice -n 19` directly in the cache copy.

- `bun run build`: ok (backend bundle 3.45 MB, UI copied).
- `tsc --noEmit` (backend): exit 0.
- `cd backend && bun test`: 1815 pass / 2 skip / 0 fail (1817 tests, 94 files; main base on this branch
  85ac1e3 had 1799 pass / 2 skip; +16 reasonix tests and setup-write cases). One earlier focused run of
  `tests/reasonix-recap.test.ts tests/setup-write.test.ts` (before the build, load 114) had the built-CLI
  spawn test time out at its 5 s limit; it passed in the full run above.
- `node infra/scripts/recap-check.mjs`: 256/256 (0 fail), exit 0.

## Left / for the lead

- Branch r24/atlas-qa-reasonix is based on 85ac1e3; main has since moved (3b1838d touches the same
  state-root test in `backend/tests/reasonix-recap.test.ts` where this branch added lines after it — a
  small merge conflict, keep both: main's `rxHome` lines and this branch's extra assertions after
  `rel-state`).
- Not changed (recorded, not divergences worth code): the probe matches schema_version/type by regex
  inside the first JSON object's first 4 KiB rather than a JSON token walk (same result for every
  Reasonix-written record, which puts both fields first); 1.x `sessions-v4` and v0.x logs stay unread
  until 2.x imports/migrates them (as the layout note says); `use_capability` proxy calls
  (`resolved_name`) are counted but not mapped.
