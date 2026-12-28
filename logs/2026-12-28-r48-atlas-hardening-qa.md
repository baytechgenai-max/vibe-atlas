# Round 48 QA — fuzz / malformed-input hardening of `import`, the documents and the MCP handlers, plus a fresh browser pass on the merged tree (2026-12-28, branch `r48/atlas-hardening-qa`)

Base: `main` `5c18c69` (round 48 merged: `compare-sessions --md/--html`, `import <file.json>`, the web demo
stepper). Everything ran in a cache copy of the worktree
(`~/.cache/vibe-r14/r48-atlas-hardening-qa-cache`, `node_modules` symlinked), through
`heavy.sh atlas`; Chrome runs through `lockf -t 600 /tmp/headless-browser.lock` with the Playwright
Chromium (`Google Chrome for Testing`, `--use-mock-keychain --password-store=basic`, scratch profile).
Every fixture lives in a temporary HOME/XDG/APPDATA; no real agent folder was read.

## What was probed

### `vibe-atlas import` — a generated matrix of 1,113 documents

For each of the three shapes (`session` and `overview` export documents, the comparison
`{ a, b, diff, overlaps? }`): every leaf field removed, then given `null`, `[]`, `{}`, `123`,
`true`, `"text"` (one level into plain objects and into the first item of arrays of objects);
the prototype-chain names `toString`, `constructor`, `__proto__`, `hasOwnProperty`, `valueOf`,
`isPrototypeOf` as agent id, `source`, review status; times at `1e300`, `-1e300`, `8.64e15 + 1`,
`-8.64e15 - 1`, `1e20` on every time field; hostile markup
(`</code><script>alert("x")</script><img src=x onerror=alert(1)>` plus `## injected`,
`[x](javascript:alert(1))`, U+202E, NUL) in every free-text field; the same string in *every*
string of the document; 20,000-deep JSON; `__proto__`/`constructor`/`prototype` keys at every
level; a 100,000-character title; empty, spaces, `null`, `[]`, `123`, `"hi"`, `{}`, truncated,
BOM-prefixed and garbage files. Each case ran `import <file> --html <out>` and was classified:
a clean field error (`Not valid JSON…`, `A Vibe Atlas JSON export is…`, `Not a Vibe Atlas…`,
`Unsupported export document version…`, `Not a valid …: <field> must be…`), exit 1, no output
file — or unclean (a TypeError/RangeError sentence, `Invalid time value`, a non-field message, a
file written on failure). Against the merged source: **44 unclean of 1,113**; after the fixes:
**0**.

A 39-form CLI argument matrix for `import` and `compare-sessions` (missing/extra/empty
arguments, flag order, `--html`+`--md`, `--json`+a file, flags of other commands, `-`, `..`, a
folder as the output, a missing output folder, a NUL byte) plus hostile transcripts:
`compare-sessions --html/--md` and `export --html/--md` on a session whose title, folder, command
and edited-file name carry `<script>`, an `onerror` image, `ghp_…`/`sk-live-…` tokens and
`/Users/…`/`/home/…` paths.

### MCP handlers — raw JSON-RPC over stdio and HTTP

74 stdio probes and 42 HTTP probes against the built `backend/dist/index.js` (`--stdio` and
`--http --port 0`, scratch HOME): tool names from the prototype chain (`toString`, `__proto__`,
`constructor`, …), unknown and `__proto__`/`constructor` argument keys for **all 18 tools**,
20,000-deep values in unknown and known keys, `params: null` / `[]` / a string on
`tools/call`, `tools/list`, `ping`, `resources/read`, `resources/list`, `resources/templates/list`,
`prompts/list`, `logging/setLevel`, `completion/complete`; ids `0`, `""`, `-5`, `1.5`, `1e30`, an
object; JSON-RPC batch lines; hostile strings in `highlight_files` notes, `search_sessions`
queries, `compare_sessions` ids and `path`; a `since` that overflows; over HTTP: hostile `Origin`,
missing `Accept`, `text/plain`, a bogus charset, `params: null`, a prototype tool name, an unknown
resource, `%00`/`//`/`..`/case-variant paths, and raw malformed requests (garbage, a bad chunk,
no Host, a 20 KB header, a foreign Host).

### Browser and a11y on the merged tree

`web-demo-check.mjs --serve` and `web-demo-a11y.mjs --serve` on the built demo, and
`web-demo.test.ts`, re-run on the merged tree (the demo itself is untouched by this round).

## What broke (found before any fix)

Every item below was reproduced on the built server before the fix.

1. **A prototype-chain name passed as an agent id or a review status.** `checkAgentAt` and the
   review-status check used `value in AGENT` / `status in STATUS_WORDS`, which is true for
   inherited keys: `agent: "toString"` passed as a known agent, then the renderer looked it up
   (`AGENT[...]`, `AGENT_SHORT[...]`) and got `Function.prototype.toString` —
   `vibe-atlas: text2.replace is not a function` (exit 1, no file, but an internal sentence that
   names no field). Comparison sides were not checked at all (`agent: "constructor"` in `a`/`b`
   crashed the same way).
2. **A session document's `folder` and `title` and an overview's `folder` were never checked.** A
   document without them was accepted and then crashed in `esc`/`mdCell`:
   `Cannot read properties of undefined (reading 'replace')` (and `of null` for
   `title: null`).
3. **A finite time outside a Date's range was `Invalid time value`.** `generatedAt: 1e300`,
   `session.start: 8.64e15 + 1`, `sessions[0].start`, `firstActivity`, comparison `a.start` /
   `b.end` and `overlaps.from` passed `Number.isFinite` and then `new Date(ms).toISOString()`
   threw a `RangeError`; the overview rendered `NaN-NaN-NaN` for some of them.
4. **`import` of an export document did not scrub.** A hand-edited or hostile JSON rendered
   `/Users/someone/private`, `/home/alice/.ssh/id_rsa` and `ghp_…`/`sk-live-…` tokens raw into the
   Markdown and the HTML, while the page's own footer says "secrets masked; the home folder
   written `~`". (The comparison renderers already scrubbed; the export-doc renderers relied on
   `export` having scrubbed at build time, which an imported file never did.)
5. **An unwritable document path was a raw errno.** `--html <folder>` gave
   `vibe-atlas: EISDIR: illegal operation on a directory, open '/…'` and `--md <missing>/x.md`
   `ENOENT: no such file or directory, open '/…'` — for `import` and for every other `--html` /
   `--md` / `--export` command (they share the writer).

Verified sound (no change): HTML escaping and the by-hash CSP in all three shapes (a value can
never produce a `<script>`, `<img>`, event handler or `javascript:` link); Markdown escaping of
free text (a value cannot start a heading, list or link; a path or command is a code span, as the
round-48 tests pin); masking in `compare-sessions --md/--html` and `export --md/--html` built from
real hostile transcripts (0 home paths, 0 tokens, CSP intact); prototype tool names over stdio and
HTTP (`-32602` "Tool … disabled/not found"); unknown and `__proto__` argument keys for all 18
tools (ignored by the schemas, answered, no stack); hostile HTTP headers (403 `Invalid Origin`,
406, 415, JSON only); `resources/read` for the real `ui://` and an unknown uri; odd paths (404
JSON).

## What changed

- **`backend/src/export-import.ts`**
  - `hasOwn(table, key)` (own properties only) used for the agent table and `STATUS_WORDS`; a
    comparison side's `agent` now goes through `checkAgentAt` (it was only `strAt`).
  - `checkSessionDocument` requires `folder` and `title` strings; `checkOverviewDocument`
    requires `folder`.
  - `timeAt` / `timeOrNullAt`: a Unix ms time must be a finite number within
    ±8.64e15 (a Date's range). Type errors keep the old wording (`must be a finite number` /
    `must be a number or null`), so the round-48 message tests still hold; an out-of-range value
    says `must be a time in Unix milliseconds a Date can hold (between -8.64e15 and 8.64e15)
    (it is a number).` Used for `generatedAt`, session `start`/`end`, the overview's session
    times and agent `firstActivity`/`lastActivity` (and the totals'), comparison side
    `start`/`end` and `overlaps.from`/`to`.
  - `importMarkdown` / `importHtml` scrub every string of an imported export document again
    (`scrubbedExportDoc`: `~` for the home folder, secrets masked; `Object.fromEntries` so a
    `__proto__` key from the JSON is copied as data). Genuine exports are already scrubbed and
    scrubbing is idempotent, so the round-trip equality tests (import == direct export) still
    pass byte for byte, and `--json` still prints the object exactly as read.
  - Both renderers are wrapped: a renderer failure is
    `Cannot render the imported document as Markdown/HTML: …`, never a bare TypeError (defence in
    depth — the checks above cover each field the documents read).
- **`backend/src/session-compare.ts`**: `docSide` picks the agent label with an own-key check, so
  a hand-built `agent: "toString"` cannot reach a function.
- **`backend/src/index.ts`**: `writeDocument(target, body)` — stat the target (a folder is
  caught on every platform), then write, mapping `ENOENT`, `EACCES`/`EPERM`, `EISDIR`,
  `ENOTDIR`, `ENOSPC` to one plain sentence with the path written `~`:
  `Cannot write <file>: that is a folder. Name a file, such as report.html.`,
  `Cannot write <file>: there is no folder with that name. Create it first, or name a file in a
  folder that exists.`, `Cannot write <file>: permission denied. Choose a file you can write.`,
  `Cannot write <file>: part of that path is a file, not a folder.`,
  `Cannot write <file>: the disk is full.`, otherwise `Cannot write <file> (<code>).`. All nine
  document writers use it (`export`, `digest`, `report`, `search`, `timeline`, `weekly`,
  `recap --export`, `compare-sessions --md/--html`, `import`).
- **`backend/tests/import-hardening.test.ts`** (new, 13 tests): the generated matrix for all
  three shapes (missing leaf → a message naming it; wrong types → a plain error or accepted;
  never a TypeError), prototype names for agent/source/status/comparison sides, missing
  `folder`/`title`, out-of-range times (with 8.64e15 accepted), hostile markup in every
  free-text field of all three shapes (HTML: no tags/attributes/`javascript:` from a value, CSP
  by hash; Markdown outside code spans: no heading, list or link), masking of home paths and
  secrets in an imported export document while `--json` stays unchanged, bad documents exit 1
  with one line and nothing written (an existing file is left alone), deep junk and `__proto__`
  keys, and the `Cannot write` sentences (a folder, a missing folder, and the shared writer in
  `digest`/`weekly`/`timeline`/`report`/`search`).
- **`backend/tests/mcp-resilience.test.ts`** (+3 = 26): prototype tool names, unknown/`__proto__`
  keys for all 18 tools, deep junk, `params: null` over stdio (dropped by the SDK, pinned) and
  over HTTP (400 `-32700`), resources list/read/unknown, odd ids, batch lines, hostile strings in
  arguments, hostile HTTP headers and a prototype tool name over HTTP.
- **README**: the `import` section documents the field errors (including the time-range one and
  the own-key agent/status check), the re-scrubbing of an imported document, and the
  `Cannot write` sentences shared by every `--html`/`--md`/`--export` command.
- **STATUS.md**: `Updated:` line for this round, the at-a-glance Unit row (2,445 / 2 skip / 0 fail
  across 129 files), the iteration-log entry.

## Tests and gates

- Failing-first: `import-hardening.test.ts` on the merged source **1 pass / 12 fail**; after the
  fixes **13/13** (4,343 expect() calls).
- `mcp-resilience.test.ts` **26/26** (23 + 3) against the rebuilt server.
- Affected suites together (`import-hardening`, `atlas-export-import`, `export-doc`,
  `session-compare`, `session-compare-sessions`, `compare-sessions-mcp`, `cli-qa`, `boundaries`):
  **124 pass / 0 fail**.
- Full suite (cache copy, `heavy.sh atlas`): **2,445 pass / 2 skip / 0 fail** across 129 files
  (2,447 tests, 40,550 expect() calls, 373.79 s). The 2 skips are the suite's platform-specific
  ones; baseline on the same tree before this round was 2,429 pass / 2 skip / 0 fail across 128
  files.
- `bun run typecheck`: backend and frontend clean.
- `bun run build`: ok (`dist/index.js` 3.90 MB, `ui://` 335.8 KB).
- `node infra/scripts/pack-check.mjs`: **21/21** (18 tools listed, 16 without the view tools —
  unchanged).
- `web-demo.test.ts` **35/35**; `web-demo-check.mjs --serve infra/web-demo/dist` **51/51** (saves
  `-stepper.png`); `web-demo-a11y.mjs --serve` **80/80** (axe 0 serious/critical with the stepper
  paused in light, dark and on a 390×844 phone). The demo itself was not changed this round.
- Re-probes on the rebuilt server: the 1,113-case import matrix **0 unclean** (from 44); the CLI
  argument matrix's two write cases now the `Cannot write` sentences; the MCP probes unchanged
  apart from the pinned SDK behaviours.

## Limits

- `import` still holds exactly what the JSON holds, for every string that is not a secret or a
  home path: it is not a planner and not a generator. `--json` prints the object unchanged
  (masking is for the rendered document only).
- The re-scrubbing can mask a *look-alike* token in a hand-edited document (a 40+ character
  opaque string, a `NAME=value` whose name says secret). A genuine `export --json` is already
  scrubbed, so the round trip is unchanged; a document a person wrote by hand may come back with
  `***` where they meant literal text.
- The MCP `params: null` / non-string-or-integer id / batch-line drops over stdio are the SDK's
  own protocol layer (over HTTP they are a 400 JSON-RPC parse error). Pinned by tests so an SDK
  upgrade is noticed; not changed in our code.
- Document times are validated to a Date's range but still printed in the local time zone of the
  machine that renders them (as before).
- No new MCP tool (18, 16 model-facing); no change to the web demo, its stepper or the a11y
  checks; no `CHANGELOG.md` exists in this repository (none in history), so none was added.
- Nothing was pushed, merged, tagged or released; the branch is local only.
