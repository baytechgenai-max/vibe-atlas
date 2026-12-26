# Round 39 — the activity timeline as a page (2026-12-26, branch `r39/atlas-timeline-html`)

Task: add one user-facing output: `vibe-atlas timeline --html FILE` — a self-contained HTML
activity timeline page, following the round-38 pattern for `digest --html` and `search --html`.
Show day-by-day activity (sessions, prompt count, files changed, files touched), masked per repo
rules (home written `~`, secrets masked, never prompt text); update help text, README and
STATUS; tests including HTML escaping.

## What landed

- `backend/src/html-doc.ts` (new): the shared one-file document helpers moved out of
  `activity-digest.ts` — `pluralCount`, `agentLabel`, `escHtml`, `mdCell`, `mdCode`,
  `DIGEST_STYLE`, `sha256` and `htmlDocument` (inline CSS only, allowed by its SHA-256 hash in a
  Content-Security-Policy with `default-src 'none'`, `base-uri 'none'`, `form-action 'none'`, no
  scripts, links, images or URLs, every value escaped, no-referrer, generator meta). Kept in its
  own module so `activity-timeline.ts` can render a page without an import cycle with
  `activity-digest.ts` (which already imports the timeline's `intervalOf`, `localDay`,
  `timeRange`). `activity-digest.ts` re-exports all of them unchanged, so digest, report and
  search output and imports stay the same.
- `backend/src/activity-timeline.ts`:
  - `buildTimeline` takes a new option `files?: boolean` (default off): when on, each
    `TimelineSession` and each `TimelineDay` carry `files: string[]` (edited in the folder plus
    changed by its shell commands, sorted, deduplicated) from rows read with `paths: true`. Off by
    default, so `timeline --json`, the terminal text, the MCP `session_timeline` tool and
    `report`'s embedded timeline are unchanged.
  - `timelineMarkdown(timeline, folderName?, { version, home, now })` and
    `timelineHtml(timeline, folderName?, { version, home, now })` render the `ActivityTimeline`
    already built (no new queries beyond `paths: true` for the file list).
    - Title: `Activity timeline in <folder>[ for <Agent>][ in the last N days]` (folder scrubbed,
      home as `~`); empty timeline: `No agent sessions found for <folder>[ for <Agent>][ in the
      last N days].`
    - Summary: `N sessions over D days by A agents · P prompts · F files changed · C commands ·
      O overlapping sessions.` (prompts omitted when no agent counts them).
    - One section per day, oldest first: heading `YYYY-MM-DD (N sessions)`, table `Time | Agent |
      Prompts | Files changed | Commands | Overlap | Title` (Overlap is the other agent's label, `—`
      in HTML / `-` in Markdown when none), then `Files touched: <paths>` (scrubbed; `—`/`-` when
      none).
    - Notes: files touched definition and overlap/prompts/days note; footer `Made with vibe-atlas
      timeline <version> on <date>.` plus the privacy line (paths, counts, times and titles only:
      no prompts, file contents or command lines; tokens and keys masked; the home folder written
      `~`; the HTML adds "This file loads nothing and runs no scripts.").
    - Titles, file paths and the folder pass `scrub` (secrets masked, home as `~`); every HTML
      value passes `escHtml`; prompt text and command lines are never read into the document.
- CLI `backend/src/cli.ts`: `timeline` accepts `--html <file>` / `--md <file>` (both, like
  digest/search/report); HELP timeline entry updated; missing-file examples name
  `timeline.html` / `timeline.md`; the rule message is now `--html and --md apply only to export,
  digest, report, search and timeline.`; `--json` with `--html` or `--md` is refused
  (`--json, --html and --md each write the timeline; use one.`); `--json` alone and the terminal
  text are unchanged.
- `backend/src/index.ts`: the `timeline` branch reads `paths: true` and `buildTimeline(...,
  { files: true })` only when `--html` / `--md` is given, writes `timelineHtml` / `timelineMarkdown`
  to the resolved file, prints `Wrote <file> (<n> KB): the activity timeline as one self-contained
  HTML file (inline CSS, no scripts, loads nothing)` or `as Markdown` (with the privacy note) and
  returns. No MCP change.
- Tests `backend/tests/activity-timeline.test.ts`: 5 new tests (17 pass total):
  1. `files: true` keeps each session's and day's files; without it neither `files` nor the text
     output changes.
  2. Markdown and HTML on the synthetic two-agent folder: title, summary, day headings, table
     header and rows (Claude Code / Codex / later session, overlap labels and `—`/`-`), files
     touched per day, notes, footer, CSP `default-src 'none'; style-src 'sha256-…`, no external
     URL / link / img / src= / url( / @import, print stylesheet; never the prompt text or `npm
     test`.
  3. Escaping with a synthetic timeline: `<script>`, `<img src=x>`, `<b>`, `/Users/me` written
     `~` and a `ghp_…` token masked in HTML and Markdown (raw markup in Markdown only inside the
     Files touched code spans).
  4. Empty timeline (message in the file, no day sections) and filters (`for Claude Code`, agent
     count, no overlap).
  5. CLI flags/conflicts/help; CLI writes `--html` / `--md` on the synthetic folder, `--json`
     still returns the timeline without `files`, the conflict exits non-zero and writes no file;
     CLI `<script>` in a folder name, area and file path escaped in both files.
  - The `--html and --md` rule-message assertion was updated in the 10 other test files that
    assert it (`activity-commands`, `activity-compare-agents`, `activity-compare-folders`,
    `activity-heatmap`, `activity-overlaps`, `activity-projects`, `activity-report`,
    `agent-list`, `export-doc`, `session-search`).
- Docs: `README.md` (intro sentence, quickstart line, `timeline` section: flags, shell lines and
  a paragraph on the HTML page and Markdown, masking and the `--json` conflict), this log, and
  `STATUS.md` top row.

## Gates

- Typecheck: clean (`tsc --noEmit` in `backend`, from `~/.cache/vibe-r13/r39-atlas-timeline-html`).
- Focused tests (from the cache copy, `bun test --timeout 60000`):
  - `activity-timeline.test.ts`: 17 pass / 0 fail (219 expect calls).
  - Affected suites (`activity-digest`, `activity-report`, `session-search`, `agent-list`,
    `export-doc`, `activity-heatmap`, `activity-overlaps`, `activity-commands`,
    `activity-projects`, `activity-compare-agents`, `activity-compare-folders`,
    `activity-files`, `activity-stats`): 185 pass / 0 fail (2625 expect calls, 109.78 s).
  - `cli.test.ts` + `recap-action-readme.test.ts`: 28 pass / 1 skip / 0 fail.
  - `token-budget.test.ts`: 8 pass / 0 fail. (`e2e.test.ts` needs the built `dist/index.js`, so
    it was not run without a build.)
- Smoke (source CLI via bun, scratch dirs under `~/.cache/vibe-r14/r39-smoke`, synthetic Claude
  Code session): `timeline --html` wrote a 4 KB page (`Wrote … the activity timeline as one
  self-contained HTML file`), `--md` wrote the Markdown, `--json` had no `files` key, and
  `--html … --json` exited 2 with `--json, --html and --md each write the timeline; use one.`.
- Backend bundle (`bun run build` in `backend`, via `heavy.sh`): 347 modules, `dist/index.js`
  3.78 MB.
- `e2e.test.ts` against that backend bundle alone: 42 pass / 3 fail — the 3 failures are the UI
  paths (`The Vibe Atlas UI bundle is missing`) because the frontend UI bundle is not built.
- Blocked: the full root build (`bun run build`: frontend UI bundle then backend), the full
  backend suite and `pack-check` (which needs the full build) go through the shared heavy queue
  (`heavy.sh atlas`), which only starts a job while the 1-minute load is under 80; the load sat
  at 89-186 for the whole round (40+ agents), so the queued full build never got a slot. No MCP
  tool changed, so the pack-check tool count (17) is unchanged.
