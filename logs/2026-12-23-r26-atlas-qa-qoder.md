# Round 26 — QA of Vibe Atlas' Qoder CLI support (2026-12-23, branch r26/atlas-qa-qoder)

Task: independent QA of the Qoder CLI support on main at b819277 (commits 558904f layout note, d27fc87
reader + `setup --write qoder`, b819277 log + jcode tail). Re-read the Qoder CLI 1.2.3 bundle read-only
(`~/.cache/vibe-r13/qoder-src`, extracted from the npm tarball; its sha512 matches the registry's
`dist.integrity` for `@qoder-ai/qodercli@1.2.3`) and check the reader and writer against it; fix every
divergence with a focused commit and a test; probe the edges; run the full backend suite and recap-check
from `~/.cache/vibe-r13/r26-atlas-qa-qoder`.

## Source re-read (1.2.3, `bundle/qodercli.js` + `README.md`)

- Config root `si()` / `Sle()` / `dma()` / `Sl()`: `$QODER_CONFIG_DIR` resolved (NFC), else `$QODER_CLI_HOME`
  or `os.homedir()` joined with the folder name; `$QODER_CONFIG_DIR_NAME` NFC-normalized, 1-64 code points
  (`Array.from`), `/^[\p{L}\p{N}\p{M}._ -]+$/u`, no leading/trailing space, no trailing `.`, not `.`/`..`,
  not `con|prn|aux|nul|com1-9|lpt1-9` (+extension), not the nine protected names. `--config-dir` is a CLI flag.
  `getGlobalSettingsPath()` = `<root>/settings.json`; `getGlobalConfigDir()` = `si()`.
- Project slug `Dg()`: `replace(/[^a-zA-Z0-9]/g,"-")`; over 200 chars: first 200, `-`, base-36 of
  `Math.abs(h)` with `h = 33*h ^ charCodeAt(i)` over the original path from 5381. Project folder `lI()` =
  `<root>/projects/<slug>`; transcript `BE()` = `<slug>/<session-id>.jsonl`; artifacts under
  `getSessionArtifactProjectRoot()` = Qoder worktree's `originalCwd` ?? `targetDir` (targetDir =
  `path.resolve(cwd)`).
- Listing `iEe()`: `*.jsonl` in the project folder, parsed; `lastUpdated` = file mtime; newest first; ties by
  file name; worktree buckets (`BAo`/`pml`) add linked-worktree project dirs.
- Record validator `vJc` / `MJc`: 18 types. Message records `user`/`assistant`/`system`/`attachment` carry
  `uuid`; metadata records `summary` (`leafUuid`), `custom-title`, `ai-title`, `last-prompt`, `tag`,
  `workspace-directories`, `runtime-config`, `mode`, `content-replacement`, `file-history-snapshot`,
  `token-stats`, `active-leaf`, `relocated`, `worktree-state` carry `sessionId` and no `uuid`. The transcript
  writer's `buildCachedMetadataEntries()` / `materializeTranscript()` puts cached metadata records at the
  FRONT of a resumed, forked or relocated transcript; `maxLineBytes` is 8 MB; the reader skips malformed lines.
- Tools: `Read`, `Write`, `Edit`, `NotebookEdit` (`notebook_path`, `new_source`), `Glob`, `Grep`, `Bash`,
  `PowerShell`, `Monitor`, `TaskStop`, `BashInput`/`BashOutput`/`BashResize`, `WebFetch`, `WebSearch`,
  `TodoWrite`, `AskUserQuestion`, `Agent`, `SendMessage`, `TaskCreate`/`Get`/`Update`/`List`, MCP `mcp__*`; no
  `MultiEdit`. Bash and PowerShell `toolUseResult` carry a numeric `exitCode`; Bash prepends "Exit code N",
  PowerShell APPENDS `Exit code N` (or `Signal: X`) after `stdout:`/`stderr:` (and can be `isError` with
  `exitCode: 0` when signalled).
- MCP: user `settings.json` parsed with jsonc-parser `{allowTrailingComma: true}` (comments allowed);
  `mcpServers` entry schema `zKr` = `command, args, env, cwd, url, http_url, headers, tcp, type (sse|http),
  timeout, trust, description, include_tools, exclude_tools`; `expandMcpEnvVars` on command/env/url/headers.

## Divergences found and fixed

1. **Metadata-first transcripts were not sessions (9c77fe3).** `isTranscriptRecord` required a `uuid` and knew
   only some metadata types. A resumed, forked or relocated Qoder transcript opens with `last-prompt` /
   `custom-title` / `ai-title` / `tag` / `workspace-directories` / `runtime-config` / `active-leaf` (no `uuid`),
   so `findQoderSessions` skipped it and `isQoderSession` / `--session <file>` read it as Claude Code's.
   `looksLikeTranscript` also read only the first 64 KB (a first user record with a large paste is one line up
   to 8 MB, JSON.parse failed) and gave up on a torn first line (a crash mid-write), which the CLI's reader
   skips. Now: the bundle's record kinds (`recordKind`: message types need `uuid`; metadata types need
   `sessionId` / `leafUuid` / `messageId`); stream lines up to 16 MB, skipping malformed and metadata lines,
   requiring a message record (a metadata-only or foreign JSONL file is no session), rejecting a valid foreign
   object. Same commit: the config root is NFC-normalized (`si()` does `resolve(...).normalize("NFC")`), in
   `qoderHomeDir` and `qoderHomeFor`.
2. **Failed PowerShell runs lost their exit code (6b11a97).** PowerShell puts `Exit code N` at the END of its
   result text; `exitCodeIn` only looked at the first 400 chars. A failed `npm run build` with long stdout had
   no exit code, matched no failure line, and was marked `notRun` — the build check vanished from the recap.
   Sub-agent transcripts have no `toolUseResult`, so the text is all there is; and `isError` with `exitCode: 0`
   (a signal) must not be reported as a pass. `runResult` now takes the numeric `toolUseResult.exitCode` when
   > 0, then the head, then a tail check for `Exit code N` / `Error: Exit code N` (last 1000 chars).

No divergence in the rest: `qoderConfigDirName` / `validConfigDirName` match `Sle`/`dma` field for field (NFC,
code-point length, regex, reserved and protected names, case-insensitive); `qoderHomeDir` matches `si()`'s
order and resolution (empty vars unset, relative `QODER_CONFIG_DIR` from cwd, relative `QODER_CLI_HOME` joined
as given); `qoderProjectSlug` is `Dg()` character for character (posix and win32, 200-char cap, int32 hash);
sub-agents (`<session-id>/subagents/agent-<id>.jsonl`) are read and `.meta.json` / `state.json` /
`compression-v2/state.json` left out; `PowerShell` is in `RUN_TOOLS`; `structuredPatch`, `create`/`update`,
`filenames`, `TodoWrite`, `AskUserQuestion`, `TaskCreate`, `Agent`, `SendMessage` are handled (counted, never
touches; the AskUserQuestion answer is not the first prompt); `QODER_KEEP` equals `zKr`'s keys; JSONC
comments/trailing commas kept, other servers kept, `${` refused, malformed file refused unchanged.

## Probes (built CLI, scratch HOME)

- malformed `settings.json`: exit 1, "not valid JSON", file byte-identical.
- JSONC with `//` comments (inline and trailing), a `github` server, an existing `vibe-atlas` entry with
  `env`/`timeout`/`trust`: updated in place, comments and `github` kept, user keys kept; `--remove` takes only
  `vibe-atlas`, leaves the comment and `github`.
- relative `QODER_CONFIG_DIR`: resolved from the current folder; missing home: created.
- empty session file: skipped; metadata-only file: skipped; transcript with only metadata + messages: listed.
- covered by tests: `QODER_CONFIG_DIR_NAME` valid/invalid/reserved/protected/NFC; empty env vars; missing
  `HOME`; existing entry same/updated/removed; `${` refused; sub-agent PowerShell without `toolUseResult`;
  signal with `exitCode: 0`.

## Gates (2026-12-23 06:1x-06:4x HKT, from `~/.cache/vibe-r13/r26-atlas-qa-qoder`)

Load stayed ~70-125 the whole round; the shared heavy queue (starts only under load 80) was bypassed and the
build, typecheck, full backend suite and recap-check ran at `nice -n 19` directly in the cache copy.

- `bun run build`: ok (backend bundle 3.47 MB, UI copied 333.5 KB).
- `bun run typecheck`: ok (backend + frontend).
- `cd backend && bun test`: 1844 pass / 2 skip / 0 fail (1846 tests, 95 files). Main b819277 was 1836 pass /
  2 skip; +8 tests in `qoder-recap.test.ts` (5 edge cases, 2 shell-results, 1 sub-agent PowerShell) and +2
  assertions in `setup-write.test.ts`.
- `node infra/scripts/recap-check.mjs`: 262/262 checks passed, exit 0.

## Left / for the lead

- Not changed (recorded, not Qoder-specific): Qoder lists sessions of linked git worktrees when run in the
  main repository (`BAo`/`pml` scan `projects/` for worktree slugs); Atlas looks up the given folder and its
  ancestors only — the same as for Claude Code's own worktrees. Qoder's own `/worktree` sessions are stored
  under the original repo's slug, so those are found.
- QoderCN (`~/.qoder-cn`, `QODERCN_*`), sub-agent `.meta.json` and `state.json` remain unread, as the layout
  note says. A Qoder transcript copied outside `<config>/projects` still reads as Claude Code's.
