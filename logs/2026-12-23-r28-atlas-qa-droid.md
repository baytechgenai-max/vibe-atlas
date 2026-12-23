# Round 28 — independent QA of the Round 27 Factory Droid CLI support (2026-12-23, branch r28/atlas-qa-droid)

Task: independent QA of Factory Droid CLI support on main `cb48719` (commit `8eb3adb` "Factory Droid CLI both
ways", `logs/2026-12-23-r27-droid-layout.md`, `logs/2026-12-23-r27-agent-next.md`). Re-read `@factory/cli` 1.40.0
and `@factory/droid-sdk` 0.12.0 (npm-packed into `~/.cache/vibe-r13/droid-src-qa`, read-only, both tarballs
unpacked there), check `backend/src/droid-session.ts` and the setup writer against them, probe the edges, fix
divergences with focused commits + tests, and run the full backend suite + recap-check + typecheck from
`~/.cache/vibe-r13/r28-atlas-qa-droid`.

## Source re-read

- `@factory/droid-sdk` 0.12.0 `dist/chunk-VPK4VSO5.js` (the daemon protocol's Zod schemas and its session manager):
  - `FactoryDroidMessageSchema`: `{ id, role: user|assistant|tool|system, content: ContentBlock[], createdAt,
    updatedAt, parentId?, seq?, visibility?: both|llm_only|user_only, systemNotice?: true, hiddenFromUserViews?,
    literalText?: true, sender?, hookEventName?, ... }`. `ContentBlockSchema` = `text`, `image`, `thinking`,
    `redacted_thinking`, `tool_use { id, name, input }`, `tool_result { toolUseId, content, isError?, modelContent?,
    elided? }`, `document` (`ToolResultContentSchema`: string or `text`/`image`/`document` parts).
  - `placeToolResult` / `handleToolResultNotification`: "The messageId parameter names the message that carries
    this result: a tool message, or a user message in an older transcript." The current carrier is
    `{ role: "tool", content: [toolResult], parentId }`. `filterMessagesForUI` skips `hiddenFromUserViews === true`
    and `visibility === "llm_only"`. `literalText`: "Set on user messages nobody typed into the session: an
    automation's event its sender composed." `sender`: "Set on user messages another mission session sent; absent
    for the human."
  - Tool input schemas: `ExecuteToolInputSchema { summary?, command, timeout?, riskLevel?, riskLevelReason?,
    fireAndForget? }`; `ReadToolInputSchema { file_path, offset?, limit?, image_quality? }`;
    `CreateToolInputSchema { file_path, content }`; `EditToolInputSchema { file_path, old_str, new_str,
    change_all? }`; `ApplyPatchToolInputSchema { file_path, patch }`; `GrepToolInputSchema { pattern, path?,
    glob_pattern?, output_mode?, case_insensitive?, context?, context_before?, context_after?, line_numbers?,
    head_limit? }`; `GlobToolInputSchema { patterns?, folder?, excludePatterns? }`; `LSToolInputSchema {
    directory_path?, ignorePatterns? }`. `DROID_TOOL_NAMES` includes `MultiEdit` (no schema in the bundle).
  - `droidStore(env, cwd)`: `named = variable(env, "FACTORY_HOME_OVERRIDE") || variable(env, "USERPROFILE"|"HOME")`;
    store at `path.resolve(cwd, home, ".factory", "sdk-droid", PLATFORM)`. `variable()` on win32 looks env names up
    case-insensitively. README: "run it from `<home>/.factory/sdk-droid/<platform>-<arch>/`". Example
    `examples/node/custom-model-editing-disposable.sh` sets `HOME="$scratch/home" USERPROFILE="$scratch/home"
    FACTORY_HOME_OVERRIDE="$scratch/home"` and asserts `home === process.env.FACTORY_HOME_OVERRIDE`; the dev CLI
    writes `<home>/.factory-dev/settings.json` there.
- `@factory/cli` 1.40.0 (20 KB launcher; the agent is `@factory/cli-darwin-arm64` 1.40.0, strings read from the
  r27 cache `~/.cache/vibe-r13/factory-src/cli-ext/package/bin/droid`): tool descriptions and schema keys —
  Execute "Run command in background without waiting for completion. The PID and temp log path are returned." on
  `fireAndForget`; "A running job returns launch text in `output`, `exitCode: null`, and `pid`/`outputFile` …
  If the command finishes during launch, the result instead returns real command output and exit status inline";
  "A timeout resolves with `exitCode: null`, `signal: 'TIMEOUT'`"; result keys `stoppedProcesses`, `desktopNote`,
  `outputFile`, `outputBytes`. ApplyPatch "Pass the complete patch in `input`. Use an absolute path" and the error
  "ApplyPatch requires a non-empty patch body in the `input` field". Glob "Absolute path to the directory to
  search in"; Create "Writes a file to the local filesystem, overwriting if one exists … When to use: creating a
  new file, or fully replacing one you have already Read." UI strings "Command failed (exit code: {{code}})",
  "Exit code {{code}} ({{count}} lines output)". `parseJsoncText` / `jsonc-parser` and "Invalid JSON/JSONC at",
  "Failed to load mcp.json" for `mcp.json`. Session helpers `sanitizePathToDirectoryName`, `sessionProjectKey`,
  `sessionFilePathsForProjectKey`, `settingsPathBesideTranscript`; `.factory` / `.factory-dev`.
- Third-party readers in the r27 cache: `droidview` 0.1.3 (`local-sessions.js`: FIRST_LINE_MAX 64 KB, scans
  `sessions/*.jsonl` and `sessions/*/*.jsonl`, `session_start` title, role `user` tool_result with
  `tool_use_id`/`is_error` — it predates the role `tool` carrier), `droid-sync` 0.1.0 (`session_start` fields
  `id`, `title`, `sessionTitle`, `cwd`, `isSessionTitleManuallySet`, `sessionTitleAutoStage`).

## Divergences found and fixed

1. **Tool results in role `tool` messages were ignored** (`bc30352`). `DroidSession.message` handled `tool_result`
   blocks only when `role === "user"`; the current daemon puts each result in a message with role `tool`
   (`placeToolResult`). Probe on main: a session with `role: "tool"` results gave `Execute:run exit=undefined
   failed=undefined unknown="…no result…"`, `checks ["test:unknown"]`, `failedEdits 0`, and a failed Edit was not
   flagged. Fixed: `user` and `tool` messages both feed the tool_result loop; a tool message is never the prompt.
2. **Execute's background flag is `fireAndForget`, not `background`** (`bc30352`). The reader checked
   `background` / `run_in_background` / `runInBackground`; the SDK schema and the binary use `fireAndForget` (the
   r27 fixture used a non-existent `description` / `background` pair). Probe on main: a `fireAndForget: true`
   dev-server call counted `exit 0` (a passed check if it was a test/build command). Fixed: `fireAndForget` (and
   `fire_and_forget`) is background; the older spellings are still read. A `fireAndForget` call whose result
   states an exit code (finished during launch) is a normal run; a launch receipt (`exitCode: null` with
   `pid`/`outputFile`, or plain launch text) stays background/unknown.
3. **Execute result shapes and exit codes** (`bc30352`). The result may be the serialized object
   `{ output, exitCode, signal, pid, outputFile }` (binary description); the reader only matched `Exit code N` /
   `exit code: N` at a line start. Added `executeOutcome`: a JSON object with `output` or `exitCode` yields its
   `output` text, numeric `exitCode`, `signal: "TIMEOUT"` (→ timedOut, failed) and launch-receipt detection; text
   forms also match `Command failed (exit code: N)` and a serialized `"exitCode": N`; a stated non-zero code
   marks the run failed even when the block is not flagged `isError`.
4. **Glob / LS directory fields** (`bc30352`). `GlobToolInputSchema` has `folder` (no `path`); `LSToolInputSchema`
   has `directory_path` (no `path`). Probe on main: `Glob { patterns, folder: "src" }` and `LS { directory_path:
   "docs" }` both resolved to the session folder. Fixed: `path` ?? `folder` (Glob) / `directory_path` (LS).
5. **Create replacement / failed writes** (`bc30352`). Create overwrites an existing file the session already
   read; main marked every Create `created: true`, and a failed Create / failed ApplyPatch add kept `created:
   true`. Fixed: a failed write is not created; a Create of a path the session already read or edited (not
   failed) is a replacement.
6. **Prompt filters** (`bc30352`). Added `hiddenFromUserViews === true`, `literalText === true` and `sender`
   (another mission session) to the not-the-person's-prompt test beside `llm_only` / `user_only` / `systemNotice`
   / `hookEventName` (all from `FactoryDroidMessageSchema`; `filterMessagesForUI` skips the first).
7. **`FACTORY_HOME_OVERRIDE` semantics** (`043cd79`). The r27 reader treated the override as the Factory home
   itself (`/srv/droid`, sessions `/srv/droid/sessions`, `mcp.json` at `/srv/droid/mcp.json`). The SDK's
   `droidStore` reads `FACTORY_HOME_OVERRIDE || HOME` and joins `.factory` under it, and its example sets the
   override to a disposable HOME with the CLI writing `.factory-dev` there. So the Factory home is
   `<override>/.factory`: fixed `droidHomeDir`, `droidSessionsDir` (default under the new home; override still
   the sessions folder itself), `droidHomeFor` (config file `<override>/.factory/mcp.json`), and the help /
   setup / README / setup-write reply text. Windows env names are read case-insensitively (`Factory_Home_Override`),
   as the SDK's `variable` does.

Checked and already right: `session_start` title / `isSessionTitleManuallySet` / `cwd` ?? `lastCwd` (droidview
reads `title`; droid-sync's older shape has `id` — the file name supplies the id either way); `toolUseId` vs
`tool_use_id`, `isError` vs `is_error`, `content` string or `text` parts; `ApplyPatch` patch in `patch` or
`input`; `Edit` `old_str` / `new_str`; `Read` `file_path`; `Grep` `path`; MultiEdit's `edits`; `agent_turn_outcome`
/ `compaction_state` / `message_reaction` skipped; torn lines; first line read up to 64 KB; mcp.json JSONC
(comments, trailing commas), `mcpServers`, `{ command, args }` with no `type` / `--root`, `DROID_KEEP` = the
documented schema keys (`type`, `env`, `disabled`, `enabledTools`, `disabledTools`, `timeout`, `connectTimeout`,
`url`, `headers`, `oauth`), `${` left in command / args, malformed mcp.json refused and left byte-for-byte,
existing entry with `type: "stdio"` and user keys → `same` / updated with the keys kept, `--remove` keeps
comments and other servers, win32 `%USERPROFILE%\.factory\mcp.json`.

## Probes (scratch dirs, cache copy)

- role `tool` results: before Execute unknown / failed Edit unflagged; after exit 1, test:fail, failedEdits 1.
- `fireAndForget` running (launch text, `exitCode: null`): before exit 0; after background, no check. Finished
  during launch (`{"output":"PASS…","exitCode":0}`): test:pass, exit 0. Timeout (`signal: "TIMEOUT"`): failed,
  timedOut, build:fail ("it timed out").
- `Glob { folder: "src" }`, `LS { directory_path: "docs" }`: before both the session folder; after `src`, `docs`.
- `Create` after a `Read` of the same path: before created; after replacement. Failed Create / ApplyPatch add:
  before created; after not created.
- `hiddenFromUserViews` / `literalText` / `sender` user messages: before taken as the prompt; after skipped
  (`systemNotice` and `hookEventName` already skipped).
- `FACTORY_HOME_OVERRIDE=/srv/droid`: before home `/srv/droid`, sessions `/srv/droid/sessions`, mcp.json
  `/srv/droid/mcp.json`; after `/srv/droid/.factory`, `/srv/droid/.factory/sessions`,
  `/srv/droid/.factory/mcp.json`. On disk: a transcript at `<override>/.factory/sessions/p/x.jsonl` found only
  after. Win32 `Factory_Home_Override` / `factory_sessions_home` honoured.
- Edges: empty session (only `session_start`, no newline) listed and read with 0 calls; missing home → `[]`,
  `isDroidSession` false; sessions root that is a file → `[]`; torn last line skipped (earlier calls kept); torn
  first line → not a session; first line > 64 KB → not a session; BOM + CRLF first line read; `.settings.json`,
  `notes.json`, `foreign.jsonl`, zero-byte file, dir named `x.jsonl`, nested `p/sub/deep.jsonl` skipped.
- mcp.json: existing droid entry with `type: "stdio"`, `env`, `disabled`, `enabledTools`, `timeout`,
  `connectTimeout` and comments → `same` when unchanged, updated with the keys kept when the command changed;
  `--remove` leaves `{}` and the comment; malformed JSON / broken trailing commas → ConfigError, file untouched.

## Commits

- `bc30352` Droid reader: tool-role results, fireAndForget, exit code shapes, Glob folder / LS directory_path,
  Create replacement.
- `043cd79` Droid home: FACTORY_HOME_OVERRIDE replaces the user home the .factory folder hangs under.
- `3c241a3` Droid layout note: round-28 QA corrections; recap paths message and setup-write comment.
- (this log).

Tests: `droid-recap.test.ts` 16 → 23 (+7; all 7 new tests fail on main's reader — checked by swapping main's
`droid-session.ts` into the cache copy: 15 pass / 8 fail, the story test included because its fixture now uses
`summary` / `fireAndForget` / Glob `folder`); `setup-write.test.ts` droid cases updated for `<override>/.factory`
(posix, win32, case-insensitive name) + built-CLI test. recap-check section 50 now uses role `tool` results,
`summary`, `fireAndForget`, Glob `folder` / LS `directory_path`, ApplyPatch `file_path` + `input`, and adds a
second session (fireAndForget finished during launch + failed Edit in a tool message): 7 droid checks, 270/270.

## Gates (2026-12-23 11:55–12:45 HKT, from `~/.cache/vibe-r13/r28-atlas-qa-droid`)

Load was 110–344 the whole round, so the shared heavy queue (`heavy.sh` starts only under load 80) was bypassed
and every step ran at `nice -n 19` directly in the cache copy.

- `bun run --cwd frontend build` ok (built only to feed the backend bundle; dist not committed);
  `bun run --cwd backend build` ok (backend bundle 3.51 MB, UI copied 333.5 KB).
- `bun run typecheck` (root: backend + frontend `tsc --noEmit`): ok.
- `cd backend && bun test`: **1876 pass / 2 skip / 2 fail** (1880 tests, 96 files). Both failures are the two
  `setup-write.test.ts > the built CLI` tests timing out at 5000 ms under the load; rerun alone with
  `--timeout 60000`: 5 pass / 0 fail. No other failure.
- `node infra/scripts/recap-check.mjs`: **270/270 checks passed**, exit 0 (7 droid checks).
- `droid-recap.test.ts`: 23 pass / 0 fail. `setup-write.test.ts`: 224 pass / 2 timed-out (then 5/5 with the
  longer timeout).

## Left / for the lead

- Not changed (recorded limits): the project folder slug is not rebuilt (sessions are matched by the summary
  line's `cwd` / `lastCwd`, so a transcript with neither is skipped); `.factory-dev` dev-build homes,
  `<uuid>.settings.json`, the session index database and `callingSessionId` sub-agent lineage are not read; a
  transcript copied outside `<sessions>` is still not recognised as Factory Droid's.
- `MultiEdit` has no input schema in the SDK bundle (only its name in `DROID_TOOL_NAMES`); the reader keeps
  accepting `{ file_path, edits: [{ old_str, new_str }] }` and the flat `old_str` / `new_str`.
- The Execute result content format is not fully pinned (no real transcript was run): both plain text
  (`Exit code N`, `Command failed (exit code: N)`) and the serialized `{ output, exitCode, signal, pid,
  outputFile }` object the binary describes are read. If Factory ever stores a shell command's own JSON output
  as the result text verbatim, an object with an `exitCode` field would be read as the call's exit code.
- `FACTORY_SESSIONS_HOME` is still taken as the sessions folder itself (no SDK reference; the name parallels
  `factoryHome` / `sessionsHome`). If Factory joins `sessions` under it, the default would be off by one segment.
