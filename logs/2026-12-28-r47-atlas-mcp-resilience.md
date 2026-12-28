# Round 47 — MCP resilience: hostile, buggy or vanishing MCP hosts (2026-12-28, branch `r47/atlas-mcp-resilience`)

Task: harden Vibe Atlas's MCP server (`backend/src/server.ts`, `backend/src/index.ts`, tool logic
in `backend/src/*.ts`) so a hostile, buggy or vanishing MCP host/agent cannot crash, hang or wedge
it. No new tool was added (still 18, 16 with `--no-app-tools`). Everything was probed against the
built server (`backend/dist/index.js`) with raw JSON-RPC lines over stdio and raw HTTP requests,
under a scratch HOME (`~/.cache/vibe-r14/r47-atlas-probe`), never a real agent folder.

## What was probed

Raw JSON-RPC over stdio (spawned `--stdio --no-companion`, scratch HOME/XDG/APPDATA +
`CLAUDE_CONFIG_DIR`/`CODEX_HOME`):

- **Malformed lines**: `not json`, `null`, `123`, `[]`, `{}` and a `tools/list` before
  `initialize`; unknown methods; unknown tool; `name` missing or not a string; `arguments` missing
  (defaults apply), `null`, `[]`, a string.
- **Wrong types**: every parameter of all 18 tools × `{null, [], {}, 123, true}` (531 calls): every
  call answered, `null` refused for every parameter, no stack trace in any reply.
- **Caps and paths**: 4,096-char path (accepted, "Directory not found") vs 4,097 and 1 MB (refused
  by the schema); 201-char query; `"   "` query; 101 highlights; 2,001-char note vs 2,000
  (accepted); highlight paths escaping the root; `..`, `/etc`, a file given as `path`, a NUL byte;
  `file_preview` on `.`, `""`, `../../etc/passwd`, `/etc/passwd`, a missing file; `get_hotspots`
  limit 0 / 51; `days` 0 / 36501 / 1e308; `atlas_data since` with garbage; a 50,000-deep nested
  JSON value, `__proto__` / `constructor` keys, 4 KB keys, 200 KB stray values, lone surrogates,
  emoji + RLO + NUL in paths.
- **Lifecycle**: unknown `protocolVersion`; repeated `initialize`; requests before `initialize`;
  `notifications/initialized`, `notifications/cancelled` (with and without params),
  `notifications/progress`, unknown notifications (none may get a reply); cancelling an in-flight
  call; stdin closed mid-request; the host closing its read end of stdout mid-request (EPIPE);
  a burst of 40 replies while the host has stopped reading (stdout paused); a single inbound line
  over 10 MB.
- **Overlapping calls**: 72 interleaved `show_atlas` (10 subfolders) + `atlas_data` (rescan) +
  `highlight_files` calls, responses matched to ids; 60 overlapping highlights across 10 folders
  (last round must win everywhere).
- **Session files** in a scratch Claude Code project folder: valid, empty, truncated JSON, binary
  garbage, 2 MB single line, 2,000-deep nested JSON, `null`/`[]`/`123` lines and invalid UTF-8, a
  directory named `<id>.jsonl`, a dangling symlink, a symlink to a plain text file, an unreadable
  file (chmod 000), a non-ASCII session id; a folder with no sessions; a path that is a file; the
  workspace folder deleted while the server runs; a locked directory; a FIFO; a symlink loop.
- **HTTP** (`--http --port 0`): malformed JSON, `null`, `42`, `"hello"`; missing
  Content-Type/Accept; 90 KB / 120 KB / 2 MB / 5 MB / 15 MB bodies; 100 highlights with
  2,000-char notes (~210 KB, inside the documented caps); unknown tool; unknown method; GET with
  and without `Accept: text/event-stream`; DELETE; PUT; PATCH; HEAD; an unknown path; a request
  aborted mid-body; 25 parallel calls.

## Bugs found and fixed

### 1. One bad newest transcript hid a whole project from `projects`, `search_sessions` and `compare_sessions` (`backend/src/sessions.ts`, `qoder-session.ts`, `qodercn-session.ts`)

`newestSessionFolders` names a Claude Code project folder from the `cwd` in the **newest**
transcript only. A Claude Code project folder is named after the path with every other character
turned into `-`, so the folder is recovered from that transcript's first `"cwd"`. When the newest
`.jsonl` is binary, empty, still being written, unreadable, or a symlink to a file without `"cwd"`,
`transcriptCwd` returns `undefined` and the folder is dropped entirely: `projects` reported
**0 sessions** while the folder held 9 readable ones; `search_sessions` matched **0** sessions;
`compare_sessions` by id said no session existed. Reproduced with a scratch HOME whose project
folder's newest files were a binary blob, an empty file and a symlink to a text file.

Fix: per project folder, files are sorted newest first and up to `CWD_CANDIDATES = 8` are tried
until one yields a `cwd` (the entry's `modified` is the file that gave it). The same fallback went
into `newestQoderFolders` and `newestQodercnFolders`, which read only the newest valid transcript.

### 2. HTTP `/mcp` error surface: HTML error pages with stack traces and local paths; valid calls refused at the default 100 KB limit (`backend/src/index.ts`)

`createMcpExpressApp` mounts `express.json()` with its default 100 KB limit and Express's default
error handler. Over HTTP:

- malformed JSON (`{"jsonrpc":"2.0",`), `null`, `42`, `"hello"` → **400 `text/html`** with
  `SyntaxError: ... at parse6 (file:///.../dist/index.js:...)` — a stack trace naming the local
  install path;
- a body over 100 KB → **413 `text/html`** with `PayloadTooLargeError` and the same stack trace;
- `highlight_files` with 100 files × 1,900-char notes (~210 KB), **inside the documented caps**
  (`MAX_PATH` 4096, `MAX_NOTE` 2000, 100 files), was refused with 413 although stdio accepted it;
- an unknown path (`GET /nope`) got Express's HTML "Cannot GET" page.

Fix: `jsonLimit: "4mb"` (enough for 100 files × 4,096-char path + 2,000-char note even fully
JSON-escaped); an error-handling middleware that answers `-32700` (400, invalid JSON), `-32600`
(413, too large; other 4xx), `-32603` (500, logged to stderr) as JSON-RPC JSON and never an HTML
page or stack trace; a JSON 404 for unknown paths.

### 3. `GET /mcp` opened a stream that never ended (`backend/src/index.ts`)

The stateless transport accepted `GET /mcp` with `Accept: text/event-stream` and answered
`200 text/event-stream`, holding the connection, a `McpServer`, a transport and a keep-alive timer
open forever for a server that can never send server-initiated messages (no session exists). A
buggy host reconnecting GET streams would accumulate them. Fix: `GET /mcp` answers
`405` with `Allow: POST` and a JSON-RPC error `-32000` ("this server is stateless and opens no SSE
stream; send POST"). The MCP SDK client already treats 405 on GET as "no stream offered".

### 4. Raw `EACCES` from unreadable transcripts and file previews; "File not found" for a locked folder (`backend/src/sessions.ts`, `backend/src/store.ts`)

`session_recap` with the id of an unreadable transcript answered `Vibe Atlas: EACCES: permission
denied, open '/abs/path'`; `file_preview` on an unreadable file the same; `file_preview` inside a
locked directory said `File not found: locked/secret.ts`. Fix: `loadSession` wraps its parser chain
(`loadAgentSession`) and reports `Permission denied: cannot read session <id> (<file>). Check the
file's permissions.`; `AtlasStore.preview` reports `Permission denied: cannot read <file>. Check
the file's permissions.` for EACCES/EPERM on realpath, stat or open (and "File not found" only
when the file is really missing).

### 5. An overflowing `--since` duration produced "since NaN-NaN-NaN NaN:NaN" (`backend/src/session-recap.ts`)

`session_recap { from_git: true, since: "999…9d" }` (400 nines) made `parseSince` return
`-Infinity` (and 30 nines a time outside JavaScript's date range), so the recap header read
`Changes in git since NaN-NaN-NaN NaN:NaN`. Fix: `parseSince` throws the existing
`--since needs a duration (90m, 2h, 1d) or a date and time, not "…".` error when the computed time
is not finite or outside ±8.64e15 ms.

### 6. A workspace folder deleted while the server runs gave a raw `ENOENT` (`backend/src/scanner.ts`)

`show_atlas` / `atlas_data` (rescan) after the root was removed answered `Vibe Atlas: ENOENT: no
such file or directory, realpath '/…'`. Fix: `scanRepo` maps ENOENT to
`Directory not found: <path>. Check the path; it may have been moved or deleted.` (the wording the
store and CLI already use for a missing folder).

### 7. A burst of concurrent replies tripped Node's listener-leak warning (`backend/src/index.ts`)

The SDK's `StdioServerTransport.send` adds a temporary `error` and `drain` listener to
`process.stdout` per response it is still writing (removed when the write settles). With 11 or more
responses pending on a stalled pipe, Node printed two `MaxListenersExceededWarning`s on stderr
(deterministic with 40 concurrent `show_atlas` calls and stdout paused), which hosts surface as
server errors. Fix: `process.stdout.setMaxListeners(0)` in the stdio path before connecting; the
listeners stay bounded by the calls in flight.

## Verified as already sound (no change)

- Garbage lines before `initialize`, unknown methods (`-32601`), unknown tools (`-32602` naming the
  tool), malformed `tools/call` params (`-32602`), wrong-typed arguments (isError result from
  zod), every documented cap, and traversal / absolute / NUL / non-regular paths are all clean
  errors with no stack trace and no crash.
- Notifications (with or without id) never get a reply; a cancelled in-flight call gets no reply
  and the next call is answered; requests before `initialize` are answered (the server is
  stateless).
- An unknown `protocolVersion` gets the newest supported version (`2025-11-25`); a repeated
  `initialize` is answered.
- Closing stdin mid-request and the host closing its read end of stdout mid-request both end the
  server with exit code 0 and no stack trace (the SDK transport closes itself; the EPIPE is
  handled).
- Overlapping calls are matched to ids and no concurrent highlight is lost.
- Odd session files (empty, binary, truncated, 2 MB line, 2,000-deep JSON, invalid UTF-8, a
  directory named `.jsonl`, dangling or foreign symlinks, unreadable) never crash any session
  tool; an empty folder gets a plain answer.
- HTTP: cross-origin, Host header, token, `PUT`/`PATCH` (405 JSON), 406 without the right Accept
  header, 400 `-32700` for an empty body or non-JSON-RPC JSON, batches, an aborted body, and 25
  parallel calls all behave; the server stays alive.

## Held (behaviour left as is, pinned by tests where cheap)

- A single inbound stdio line over the SDK's 10 MB read buffer closes the transport and ends the
  session with exit code 0 (no crash, no stack trace); pinned by a test.
- JSON-RPC ids that are not strings or integers (`null`, `1.5`, objects, arrays, `true`) are
  ignored silently by the SDK (no reply, no crash).
- `DELETE /mcp` answers 200 (SDK stateless behaviour); `highlight_files` accepts a path containing
  a NUL byte (stored, never read); `GET /mcp` without `Accept: text/event-stream` is the SDK's 406.

## Tests

New `backend/tests/mcp-resilience.test.ts` (23 tests; 21 at the failing-first run: **11 failed, 9
passed** before the fixes; all 23 pass after). The failing-first ones: the machine-wide folder
lookup (projects / search / compare_sessions), the unreadable transcript and file preview messages,
`newestSessionFolders` + Qoder fallback, `parseSince`, `AtlasStore.preview`, the deleted workspace
folder, and the five HTTP cases (malformed JSON, oversized body, caps-sized call, GET 405, unknown
path / 404).

## Gates

- `bun run typecheck`: clean (backend + frontend).
- `bun run build`: ok (UI `dist/index.html` 343.84 kB / 98.46 kB gzip; `ui://` `dist/ui/atlas.html`
  335.8 KB; `dist/index.js` 3.84 MB).
- `bun run test` (via the heavy queue): **2,394 pass / 1 skip / 0 fail** across 127 files (2,395
  tests, 35,712 `expect()` calls, 155.95 s; the skip is the suite's platform-specific one).
  `tests/mcp-resilience.test.ts` 23/23. No load-induced timeout needed a re-run.
- `node infra/scripts/pack-check.mjs`: **21/21** (server tarball 935 KB, 5 files; plugin 9.0 KB,
  8 files; 18 tools listed, 16 without the view tools).
- `node infra/scripts/git-install-check.mjs` (on commit `746ccc0`): **all checks passed** — first
  recap 11.8 s from an empty npm cache, installed 6 files / 4.8 MB, `open` link in 1.5 s, the
  short-hash spec installs in 7.6 s.

After merging `main` (`85a8ea2`, the web demo showing `compare_sessions`) into the branch (merge
commit `707b814`), the same gates were re-run on the merged tree: typecheck clean; build ok (UI
343.84 kB / 98.46 kB gzip, `ui://` 335.8 KB, `dist/index.js` 3.84 MB); backend **2,400 pass / 1
skip / 0 fail** across 127 files (2,401 tests, 35,765 `expect()` calls, 126.35 s; the 6 new demo
tests included); `pack-check.mjs` **21/21**; `git-install-check.mjs` **all checks passed** (first
recap 8.5 s from an empty npm cache, 6 files / 4.8 MB, `open` 1.5 s, short-hash spec 7.8 s). The
only merge conflict was in `STATUS.md` (both round-47 entries kept; `README.md` auto-merged).

## Limits

- No new tool; tool count stays 18 (16 with `--no-app-tools`); pack-check unchanged.
- The 4 MB HTTP body limit covers the largest valid tool call (100 highlights × 4,096-char path +
  2,000-char note, JSON-escaped); a body over it gets a JSON-RPC 413, not a connection reset.
- The stdio read buffer stays the SDK default (10 MB per line); a larger line ends the session.
- No `CHANGELOG.md` exists in this repository (never in git history; noted since round 45); the
  round entry is in `STATUS.md` and this log.
- The HTTP server remains loopback-only; the error-handling middleware never echoes a stack trace
  or a local path.
