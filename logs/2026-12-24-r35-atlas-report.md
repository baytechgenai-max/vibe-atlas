# Round 35 — one folder report: stats, timeline, top files and sessions in one file (2026-12-24, branch r35/atlas-report)

Task: add one user-facing feature: CLI `vibe-atlas report [folder] [--days N] [--agent A]
[--html FILE | --md FILE] [--json]` — a single activity report for the folder over the period
(default 30 days): header (folder, period, agent filter), totals per agent, the day-by-day
timeline, the top files and the sessions list — reusing `buildStats`, `buildTimeline`,
`buildDigest` and the one `listSessions` read (no new queries).

## What landed

- `backend/src/activity-report.ts` (new):
  - `buildReport(root, rows, { agent, days, now, top })` runs `buildStats`, `buildTimeline` and
    `buildDigest` over the same session rows with the same `{ agent, days, now }`, so every
    section covers the same sessions, and returns the combined object:
    `{ root, agent, windowDays, from, to, total, stats, timeline, topFiles, sessions, ms }`.
    `stats` is the `ActivityStats` (per-agent rows, totals, busiest agent), `timeline` the
    `ActivityTimeline` (days oldest first), `topFiles` the digest's `topFiles`, and `sessions`
    every session oldest first as `{ id, agent, date, time, start, end, title, prompts,
    filesChanged, commands, files }` (built from the digest's days, so `time` is the timeline's
    local time range). Default period 30 days (`DEFAULT_REPORT_DAYS`).
  - `reportMarkdown(report, folderName?, { version?, home? })` — the default stdout output:
    `# Activity report in <folder>[ for <Agent>] in the last N days`, a summary line
    (`N sessions over N days by N agents · N prompts · N files changed · N commands`),
    `## Totals by agent` (Agent, Sessions, Prompts, Files changed, Commands, Active days, Avg
    session, with a `**Total**` row), `## Timeline` (Date, Sessions, Agents, Prompts, Files
    changed, Commands per day, oldest first), `## Top files` (rank, path, sessions, agents),
    `## Sessions` (Time, Agent, Title, Prompts, Files changed, Commands), the two notes and a
    footer. Titles and paths pass `scrub` (tokens and keys masked, the home folder written `~`).
  - `reportHtml(report, folderName?, { version?, home? })` — one self-contained, script-free,
    print-friendly page with the same four tables (section ids `h-agents`, `h-timeline`,
    `h-top-files`, `h-sessions`): the digest's inline CSS allowed by SHA-256 hash in a
    `Content-Security-Policy` (`default-src 'none'; style-src 'sha256-…'; base-uri 'none';
    form-action 'none'`), `referrer` no-referrer, no `<script>`, no URL, link, image or
    `url(...)`; every value escaped (`<script>` in a file name or title is `&lt;script&gt;`);
    dark-mode and `@media print` styles (`@page{margin:16mm}`, rows kept whole). Empty report:
    the folder/filter message, no tables.
  - Aliases `reportMarkdownDoc` / `reportHtmlDoc` match the export and digest names. Privacy
    unchanged: counts, times, titles and file paths only; never a prompt, file contents or a
    command line.
- `backend/src/activity-digest.ts`: shared render helpers exported for the report
  (`pluralCount`, `agentLabel`, `escHtml`, `mdCell`, `mdCode`, `DIGEST_STYLE`, `sha256`); no
  behaviour changed.
- CLI: `report` in `cli.ts` (`command` union, `report [dir]` positional dispatch; `--days`
  default 30; `--agent`, `--html <file>`, `--md <file>`, `--json`; `--html` + `--md` conflict and
  `--json, --html and --md each write the report; use one.`; missing-file examples `report.html`
  / `report.md`; live off; `HELP` entry). The `--days`, `--agent` and `--html`/`--md`
  "applies only to" messages now name `report`, and their assertions in the existing tests
  were updated to the merged messages (`activity-digest`, `activity-timeline`, `activity-stats`,
  `activity-files`, `session-compare`, `agent-list`, `export-doc`). `index.ts`: `report` reads
  the folder's sessions once with `listSessions` (`promptCounts: true`, `paths: true`, git when
  it is a repo), builds the report, then writes `--html` / `--md` with a
  `Wrote <file> (... KB)` note or prints Markdown (default) / JSON.
- Tests: `backend/tests/activity-report.test.ts` 13 pass: combined object and agreement of the
  sections (totals equal the sums of agents and days, top-file touches equal sessions' files);
  `--days` / `--agent` filtering every section; null prompts; Markdown sections, order and
  escaping; HTML self-contained, escaped, CSP/print styles and every section; home folder `~`
  and token masking; empty report in Markdown/HTML/JSON; flag parsing and conflicts; CLI
  Markdown, HTML and JSON on a synthetic folder with two agents over two days (Claude Code and
  Codex, relative dates with `TZ=UTC` for the child); `<script>` file name escaped in both
  files; empty folder message and files.
- Docs: README (new "One folder report (`report`)" section with example output and JSON shape,
  a `report` line in the sessions shell block), `STATUS.md` top line, this log. No
  `CHANGELOG.md` exists in this repository (none in history either), so none was added (as in
  rounds 30-34).

## Gates (all from the cache copy `~/.cache/vibe-r13/r35-atlas-report`)

- Build: ok (`bun run build` in `backend`: 339 modules, `dist/index.js` 3.71 MB, UI copied from
  the main checkout's `frontend/dist/index.html`; frontend unchanged).
- Typecheck: clean (`tsc --noEmit` in backend and frontend).
- Tests: backend 2076 pass / 2 skip / 0 fail (2078 across 108 files, `bun test --timeout 60000`,
  106.00 s via `heavy.sh`; baseline on main was 2063 pass / 2 skip / 2065 across 107 files, so
  the 13 new tests are the whole delta); new `activity-report.test.ts` 13 pass / 0 fail; focused
  run of `activity-report`, `activity-digest`, `activity-timeline`, `activity-stats`,
  `activity-files`, `agent-list`, `export-doc`, `session-compare`, `cli`, `doctor`: 146 pass /
  0 fail.
- Smoke: built CLI `node dist/index.js report <repo>` on a synthetic session printed the
  Markdown report (totals, timeline, top files, sessions); `--html <file>` wrote a 5 KB page
  with `src/&lt;script&gt;alert(1).ts`, no `<script`, and no prompt text in either output;
  `--html` without a file name and `--html --json` exited 2 with the usage messages.
