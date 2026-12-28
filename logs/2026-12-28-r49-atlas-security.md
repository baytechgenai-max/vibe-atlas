# Round 49 security & parser hardening — audit and fuzz of the documents, parsers, redaction and limits (2026-12-28, branch `r49/atlas-security`)

Base: `main` `68ddcb4`. Everything ran in a cache copy of the worktree
(`~/.cache/vibe-r14/r49-atlas-security`, `node_modules` symlinked), heavy jobs through
`heavy.sh atlas`. Every fixture lives in a temporary HOME / XDG / APPDATA tree under
`~/.cache/vibe-r14/r49-atlas-security-scratch` and a temp `os.tmpdir()`; no real agent folder was
read. Scope: the rest of the round-48 surface — CLI file loaders, transcript/session parsers,
exporters and renderers, masking regexes, SQLite readers, import limits.

## What was probed

1. **A hostile transcript matrix** (synthetic Claude Code sessions):
   - prompt with `<script>alert("x")</script>`, `ghp_…` and `sk-ant-api03-…`;
   - custom title with `<img src=x onerror=alert(1)>`, `"><svg onload=alert(2)>`,
     `]]><script>alert(3)</script>`, `[l](javascript:alert(4))`, backticks, U+202E, NUL;
   - Bash call: `curl -H 'Authorization: Bearer sk-live-…' …; echo <img src=x onerror=alert(5)>; rm -rf / …`;
   - edited files named `src/<img src=x onerror=alert(1)>.ts`, ``src/x`y/a``b.ts``;
   - a second repository whose folder name is `evil"><img src=x onerror=alert(1)> name`.

   30 CLI commands were run over the fixture (`recap` text / `--markdown` / `--export` HTML and
   MD / `--json`, `sessions` text / `--json` / `--prompts` / `--csv`, `export latest` and overview
   `--html` / `--md` / `--json`, `digest` / `report` / `timeline` / `weekly` `--html` / `--md` /
   `--json`, `search` text / `--html` / `--md` / `--json`, `compare-sessions` `--md` / `--html` /
   `--json`, `files`, `commands`, `overlaps`, `stats`, `heatmap`, `projects`, `agent-report`,
   `compare-agents`, `compare-folders`, `file-history`). Every HTML and Markdown file was scanned
   for raw `<script>`, `<img`, `<svg`, `onerror=`, `onload=`, `javascript:`, raw CR, `ghp_` /
   `sk-ant` / `sk-live` / `Bearer sk`, `/Users/<name>`; every CSP was read.

2. **Regex audit (ReDoS).** All 1,036 regex literals in `backend/src` were extracted and each ran
   in its own worker against ~120 adversarial strings (30,000-character runs of each token the
   regex uses: blanks, newlines, tabs, `=`, `{`, `-`, `/`, letters and numbers, mixed tokens),
   reporting anything over 100 ms. 25 were flagged on first pass; after the fixes 11 remain and
   all sit on bounded slices (`devin` 4 KB, `droid` 1 KB, `session-checks` 4 KB tail / 400 B head)
   or a single line (`parseNumstat`).

3. **Secret redaction.** 21 token shapes through `redactSecrets` (Stripe `sk_live_`/`rk_live_`/
   `whsec_`, Google `AIza…`, Hugging Face `hf_…`, AWS `ASIA…`, Shopify `shpat_…`, Square
   `sq0atp-…`, Slack `xapp-…`, `x-api-key:` / `x-auth-token:` headers, `curl -u user:pass`,
   Azure `AccountKey=`, PEM private keys, `git clone https://ghp_…@…`, Postgres URLs, `--token`,
   `?token=`, …).

4. **Prototype pollution.** `__proto__` / `constructor` / `prototype` keys at the top level of
   JSON lines and inside `tool_use.input` through 22 parser entry points (Claude, Cline, Codex,
   Copilot, Cursor, Gemini, Qwen, pi, Kimi, omp, Reasonix, Roo, Vibe, jcode, Deep Code, Droid,
   Devin, Codewhale, FreeHand, OpenHands, Aider) plus VS Code's `replayLog` state log, checking
   both for thrown errors and for `Object.prototype` changes.

5. **Import limits.** A 25 MB notes document and a 46 MB / 400,000-row document timed with
   `/usr/bin/time -l`; a 100,001-item array document.

6. **CSV.** `csvField` / `sessions --csv` with a title starting with `=`, `+`, `-`, `@`, tab, CR.

## What broke (found before any fix)

1. **`recap --markdown` / `recap --export recap.md`: a file name could close its code span.**
   `recap-markdown.ts` had its own `code()` that fenced any backtick-containing path with two
   backticks, so ``src/x`y/a``b.ts`` was written `| `` src/x\`y/a\`\`b.ts `` |` — the inner `` ``
   closed the span and the rest of the name was read as Markdown. Its `cell()` collapsed only LF;
   a CR in a path stayed raw (a new table row / injected Markdown).
2. **CSV formula injection.** `sessions --csv` wrote a title starting with `=`, `+`, `-`, `@`, a
   tab or a CR verbatim: a transcript title `=HYPERLINK("http://evil/","click")` opened as a
   formula in Excel / Sheets.
3. **Secret redaction gaps.** Leaked raw through `redactSecrets` / `scrub`:
   Stripe webhook secrets (`whsec_…`), Google API keys (`AIza…`, 39 chars, under the 40-char opaque
   threshold), Hugging Face tokens (`hf_…`), AWS temporary key ids (`ASIA…`; only `AKIA` was
   matched), Shopify admin tokens (`shpat_…`, 38 chars), Square tokens (`sq0atp-…`), `x-api-key:` /
   `x-auth-token:` headers (the name rule allowed no hyphen), `curl -u user:pass`, and PEM private
   key blocks.
4. **Global prototype pollution through a VS Code chat session.** `replayLog`'s path walk used
   `at?.[key]` and plain assignment: a JSONL entry with `k: ["__proto__", "polluted"]` wrote
   `Object.prototype.polluted = "YES"` (the walk returned `Object.prototype` and the write landed
   on it); `k: ["__proto__"]` also changed the state object's prototype.
5. **ReDoS — quadratic regexes on unbounded transcript / file-name input** (timings at 150 KB,
   before the fixes):
   - `redactSecrets` URL-credential pattern (`[a-z0-9+.-]*` scheme) and opaque-string lookaheads
     re-scanned a long run from every boundary: `"a-".repeat(80_000)` took **5.3 s**
     (`"a/".repeat(80_000)` 3.7 s, `"foo-bar-baz-".repeat(10_000)` 7.0 s).
   - `mdCell` / `mdCode` / `mdCodeInline` (`\s*[\r\n]+\s*`): 150,000 spaces **12.0 s**.
   - `aider-session.ts` `confHistoryFile` (`\s+#.*$` on a `.aider.conf.yml` value): **12.3 s**.
   - `forge-session.ts` `forgePrompt` (`\s*<system_date>`): **11.6 s**.
   - `crush-session.ts` `crushRunEnd` (`\s*<cwd>`): **11.9 s**.
   - `omp-session.ts` `exitCodeNotice` (`(^|\n)\s*\[exit code`): **33.4 s**.
   - `session-recap.ts` (Cline / Roo prompt `\s*<\/task>$`): **8.6 s**; Reasonix `[ \t\r\n]+$`:
     **9.5 s**.
   - `copilot-session.ts` `workspaceFields` line regex (`(.*?)[ \t]*\r?$`): **13.8 s**; its
     comment-strip `\s+#.*$` 0.45 s at 30 KB.
   - `codebuff-session.ts` `(^|\n)\s*applied:` and `- action:`: **5.1 s**; `codex-session.ts`
     `^\s*(?:exec_command failed|[^\n]*rejected by user)`: **8.5 s**.
   - `pi-session.ts` `\s+$` on a tool result text; `gemini-session.ts` `^\s*"sessionId"` on a
     64 KB head (0.8 s at 30 KB).
6. **Unbounded `import`.** A 46 MB / 400,000-row JSON was read whole (2.27 s, **1.25 GB** peak
   RSS); there was no file-size limit and no limit on array lengths. (A 25 MB notes document took
   1.23 s / 360 MB.)

## What changed

- `backend/src/recap-markdown.ts`: the local `cell` / `code` are gone; it uses the shared
  `mdCell` / `mdCode` (`html-doc.ts`): whitespace runs with a line break collapse (CR included),
  and a code span is fenced by one more backtick than its longest inner run, padded as GFM expects.
- `backend/src/session-csv.ts`: `csvField` prefixes a text field that starts with `=`, `+`, `-`,
  `@`, tab or CR with `'` (numbers untouched), before RFC 4180 quoting.
- `backend/src/session-recap.ts`: new well-known shapes (Stripe `sk_live_`/`rk_live_`/`whsec_`,
  AWS `AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|APKA|AUKS|ASCA`, Google `AIza…`, Hugging
  Face `hf_…`, Shopify `shp*_`, Square `sq0atp-`/`sq0csp-`, Slack `xapp-`, GitLab `gl*-…`), a
  hyphenated secret-name/header rule (`x-api-key:`, `x-auth-token:`, `client-secret:`; both ends
  bounded to 31 chars), `curl -u`/`--user user:pass` (only an argument holding a colon),
  PEM private-key blocks, a bounded URL scheme `{0,20}`, and an opaque-string rule that matches a
  run in one greedy pass and masks it only when it holds a digit and a letter. `redactSecrets`
  takes string or function replacements. New helpers `trimEndWhitespace` and `stripTaskWrapper`
  (loops, not regexes).
- `backend/src/html-doc.ts`: `collapseBreaks` — `/\s+/g` with a replacer (one pass; fast path when
  there is no CR/LF) replaces `\s*[\r\n]+\s*` inside `mdCell` / `mdCode` / `mdCodeInline`.
- `backend/src/vscode-chat-session.ts`: `replayLog` walks own properties only; a write to a
  `__proto__` key defines an own property instead of assigning through the prototype setter;
  deleting and reading a list also check own properties.
- ReDoS: `aider-session.ts` and `copilot-session.ts` strip a comment with `\s#.*$`;
  `copilot-session.ts` parses the `key: value` line greedily and trims spaces by hand;
  `forge-session.ts` `stripSystemDates`, `crush-session.ts` `stripTrailingCwd` + `trimEndWhitespace`,
  `codex-session.ts` one anchored alternation, `codebuff-session.ts` horizontal-only indentation,
  `omp-session.ts` horizontal-only indentation / label gap, `gemini-session.ts` horizontal-only
  head, `reasonix-session.ts` manual right-trim loop, `pi-session.ts` `trimEndWhitespace`,
  `cline-session.ts` / `roo-session.ts` `stripTaskWrapper`.
- `backend/src/export-import.ts`: `MAX_IMPORT_BYTES` (25 MB), `MAX_IMPORT_ITEMS` (100,000 per
  array, every list), `readAtlasExportFile` (opens the file and reads at most 25 MB + 1 byte; a
  bigger file is refused before it is held in memory:
  `Import file is larger than 25 MB: import reads saved JSON exports up to 25 MB.`) and the
  `tooMany` field error (`… has 100,001 items; the most is 100,000.`). `backend/src/index.ts`
  `import` reads through `readAtlasExportFile`.
- Docs: README (`sessions --csv` formula guard; `import` limits), SECURITY.md ("Documents and
  transcript parsers"), docs/architecture.md two bullets, this log, STATUS.md.

A fixed-first test caught one regression before commit: the first version of the hyphenated
secret-name rule was itself quadratic on `a-a-a-…` (67 s at 160 KB); bounding both sides fixed it
(28 ms at 160 KB).

## Tests

New `backend/tests/r49-security-hardening.test.ts` (25 tests, 92 expect() calls):
- `recap --markdown`: double-backtick path fenced by ```` ``` ````; CR / LF paths stay one table
  row; `mdCell` / `mdCode` / `mdCodeInline` guarantees.
- CSV: `=`, `+`, `-`, `@`, tab, CR starts (and quoting), plain text and numbers unchanged.
- 10 secret shapes masked; ordinary commands (including `docker run -u 1000 app`) still left alone.
- VS Code `replayLog`: `__proto__` / `constructor` keys are own properties, `Object.prototype` is
  untouched, nested edits and deletes still work.
- `import`: 100,001-item array refused / 100,000 accepted; CLI refuses a file over 25 MB with one
  plain sentence and no output, a small file still imports.
- Timing bounds (old code 5–33 s on the same inputs; fixed 0–30 ms): `redactSecrets` on 160 KB
  hyphen / slash / token chains, `mdCell` / `mdCode` / `mdCodeInline` on 150,000 spaces,
  `confHistoryFile`, `forgePrompt`, `crushRunEnd`, `exitCodeNotice`, `trimEndWhitespace`,
  `stripTaskWrapper`, Copilot `workspaceFields`, Codebuff `parseCodebuffSession`, Codex
  `parseCodexTranscript`, Gemini `isGeminiSession`.
- `stripTaskWrapper` / `trimEndWhitespace` results (`<task>`, trailing `</task>`, `</task>\n`).

Failing-first: on the pre-fix source the probes above failed as listed in "What broke" (the test
file's own assertions: 23 ran, 5 failed on first run after the first edit pass — the remaining
redaction gap, the replayLog path test and the ReDoS ones — and after the fixes 25/25 pass in
0.7 s). Related suites re-run: parsers and recap 353/353, renderers / export / compare / CLI
250/250, commands / lists / hardening / boundaries / parser-hardening 170 pass + 1 skip, copilot /
pi / new file 45/45.

## Gates

- `bun run typecheck`: backend and frontend clean.
- `bun run build`: ok (`dist/index.js` 3.90 MB, `ui://` 335.8 KB, UI 343.84 kB / 98.46 kB gzip).
- `bun run test` (`heavy.sh atlas`): **2,470 pass / 2 skip / 0 fail** across 130 files
  (2,472 tests, 40,642 expect() calls, 178.40 s). Baseline on `main` `68ddcb4`: 2,445 pass /
  2 skip / 0 fail across 129 files; +25 tests in the new file.
- `node infra/scripts/pack-check.mjs`: **21/21**.
- `node infra/scripts/git-install-check.mjs` (via `heavy.sh atlas`, on commit `3e4fcf7`): **all checks passed** — 7 PASS lines (first recap 51.7 s from an empty npm cache, 4.8 MB / 6 files installed, `install.json` names the commit, `open` link 116.6 s, `setup` npx lines pinned to the short hash, the printed spec installs and prints the same lines in 572.4 s), no failures; the timings are long because the machine's load average was ~85 during the run.
- No MCP tool, no frontend, no web demo change; no `CHANGELOG.md` exists in this repository (none
  in history), so none was added.

## Limits

- Escaping is about markup: bidi controls (U+202E) and NUL are kept as characters in the text
  (they cannot break out of HTML, a Markdown cell or a code span); an invisible character can
  still reorder how a line reads on screen.
- The masking rules are patterns: a secret of a shape not listed (and shorter than 40 characters
  with no digit/letter mix) is not masked; the new `curl -u` rule also masks `-u 1000:1000`-style
  arguments that hold a colon (cosmetic, only in an already-masked snippet).
- ReDoS: the flagged regexes that remain run on bounded slices (Devin 4 KB, Droid 1 KB,
  `testSummary` 4 KB tail / `exitCodeIn` 400 B head) or one line (`parseNumstat`, a path of at most
  PATH_MAX); `forEachLineBytes` still holds one line in memory (a multi-megabyte line is expected
  and tested; a single line of gigabytes would be).
- `import` limits: 25 MB per file and 100,000 items per array; `--json` still prints the object
  exactly as read. The 25 MB cap means a legitimate export larger than that cannot be imported.
- `sessions --csv`: a legitimately formula-looking title now shows a leading `'` in the cell.
- Transcripts are the user's own agents' files; the hostile-input work here protects the output
  documents, shared files and a process that reads a crafted transcript or config (e.g. a VS Code
  chat session log, a `.aider.conf.yml`, a `.copilot` workspace.yaml) from being led into
  quadratic time or prototype pollution.
- Nothing was pushed, merged, tagged or released; the branch is local only.
