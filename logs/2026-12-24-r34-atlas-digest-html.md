# Round 34 — the digest as a file you can open (2026-12-24, branch r34/atlas-digest-html)

Task: add one user-facing feature: the `digest` period report as a file the owner can open, as
CLI `vibe-atlas digest [dir] [--days N] [--agent <a>] [--html <file>|--md <file>] [--json]`, tests,
docs and this log.

## What landed

- `backend/src/activity-digest.ts`: two renderers over the existing `ActivityDigest` from
  `buildDigest` (no new queries, no new session reads):
  - `digestHtml(digest, folderName?, { version?, home? })` — one self-contained HTML page: title
    with the folder name, period and agent filter (`Activity digest in <folder> [for <Agent>] in
    the last N days`), a summary line (`N sessions over N days by N agents · N prompts · N files
    changed · N commands`), one `<section>` per day with heading `<date> (<n> sessions)`, a
    sessions table (time range, agent, prompts, files changed, commands, title) and the files
    touched that day, the per-agent totals table with a Total row (sessions, prompts, files
    changed, commands, active days), and the top files table (rank, path, sessions, agents).
    Inline CSS only, allowed by SHA-256 hash in a `Content-Security-Policy` (`default-src 'none';
    style-src 'sha256-…'; base-uri 'none'; form-action 'none'`), `referrer` no-referrer, no
    `<script>` element, no URL, link, image or `url(...)`; every value escaped (`<script>` in a
    file name or title is written `&lt;script&gt;`); dark-mode styles and a `@media print`
    stylesheet (`@page{margin:16mm}`, light colors, headings not orphaned, rows and file lists
    kept whole). Empty digest: the folder/filter message, no tables.
  - `digestMarkdown(digest, folderName?, { version?, home? })` — the same content as Markdown:
    `#` title, summary, `## <date> (<n> sessions)` with a sessions table and `Files touched:`,
    `## Totals by agent` table with `**Total**`, `## Top files` table, footer. Markdown cells
    escape HTML and emphasis characters; paths are inline code.
  - Both pass titles and paths through `scrub` (tokens and keys masked, the home folder written
    `~`). Privacy is unchanged: counts, times, titles and paths; never a prompt, file contents or
    a command line. Aliases `digestHtmlDoc` / `digestMarkdownDoc` match the export names.
- CLI: `digest` in `cli.ts` now accepts `--html <file>` and `--md <file>` (the same flags as
  `export`, now allowed for both commands; error `--html and --md apply only to export and
  digest.`); `--json` with `--html` or `--md` is refused (`--json, --html and --md each write the
  digest; use one.`); the missing-file-name error uses `digest.html` / `digest.md` for digest;
  HELP and the `CliOptions` comments describe the new flags. `index.ts`: after `buildDigest`,
  `--html` writes the HTML page, `--md` writes Markdown, and both print a `Wrote <file> (... KB)`
  note; plain `--json` and the terminal text are unchanged.
- Tests: `backend/tests/activity-digest.test.ts` 20 pass (9 new): a synthetic 3-session, 2-agent,
  2-day digest rendered to HTML (title, day headings and counts, summary, sessions, files
  touched, per-agent totals and Total row, top files order and agents, footer); `<script>` and
  `<b>` in file names and titles escaped and no `<script>`, external URL, link, image, `src=`,
  `url(` or `@import`, with the CSP hash and print stylesheet present; Markdown title, day
  sections, tables and escaping; home folder written `~` and a token masked in both; empty
  digest HTML/Markdown; flag parsing and conflicts (`--html` + `--md`, `--html`/`--md` + `--json`,
  missing file names, `--json` alone); CLI `--html` and `--md` on the synthetic repo (file
  contents, `Wrote` note, no prompts/commands/absolute paths, `--json` unchanged, `--json
  --html` exits non-zero without writing); CLI session with a `src/<script>alert(1).ts` file
  escaped in both outputs; CLI empty folder writes the message. Error-message assertions updated
  in `agent-list.test.ts` and `export-doc.test.ts` (plus the stale r33 `--agent`/`--days`/
  `--limit` messages in `agent-list.test.ts`).
- Docs: README (digest section: `--html`/`--md` in the intro, examples and the new HTML/Markdown
  paragraph; a `digest --html` line in the shell block), `STATUS.md` top line, this log. No
  `CHANGELOG.md` exists in this repository (none in history either), so none was added (as in
  rounds 30-33).

## Gates (all from the cache copy `~/.cache/vibe-r13/r34-atlas-digest-html`)

- Build: ok (`bun run build` in `backend`: 337 modules, `dist/index.js` 3.68 MB, UI copied from
  the main checkout's `frontend/dist/index.html`; frontend unchanged).
- Typecheck: clean (`bun run typecheck`: backend and frontend `tsc --noEmit`).
- Tests: backend 2053 pass / 2 skip / 0 fail (2055 across 106 files, `bun test --timeout 60000`,
  120.04 s and 103.94 s on two full runs via `heavy.sh`); new `activity-digest.test.ts` 20 pass /
  0 fail; focused run of
  `activity-digest`, `agent-list`, `export-doc`, `cli`, `activity-stats`, `activity-timeline`,
  `session-list`: 107 pass / 0 fail.
- Smoke: built CLI `node dist/index.js digest <repo> --html <file>` and `--md <file>` on a
  synthetic session with a `src/<script>alert(1).ts` edit wrote a 4 KB page (title, day heading,
  escaped path, no `<script>`, no `http`) and 1 KB Markdown; `--json` printed the digest; `--html
  --json` exited 2 with the conflict message and wrote no file.
