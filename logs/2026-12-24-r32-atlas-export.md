# Round 32 — export a recap or a folder digest as a file (2026-12-24, branch r32/atlas-export)

Task: add one user-facing feature: export a session's recap or the folder's activity overview as
a file the owner can open, as CLI `export [session-id|latest] [--folder DIR] [--agent A] [--html
FILE | --md FILE] [--json]`, tests, docs and this log.

## What landed

- `backend/src/export-doc.ts` (new): builds the export document and renders it three ways.
  `buildSessionExport(recap, { home, now })` turns a `Recap` (the same one `recap` and
  `session_recap` use, from `runRecap`) into `{ kind: "session", version, generatedAt, folder,
  title, source, agentName, session: { id, start, end, durationMs, toolCalls, subagents,
  commands, failedCommands, failedEdits }, edited, byCommands, outside, touched: { areas, reads:
  { files, searches, outsideFiles, areas }, added, removed }, worthALook, review, notes }`:
  edits with lines, new/deleted/test and `committedOrUndone`; files its commands changed with
  `committed` and `byRule` (`named` / `package-manager`); outside files; flags (a file flag
  names the shareable path, a command flag carries only the reason and count with `path: null`);
  the review checklist without its `command`; notes (git/commands caveats, commits, unsure
  deletions, Cursor/Continue limits). `buildOverviewExport({ root, rows, stats, files, hotspots,
  snapshot, agent })` builds `{ kind: "overview", version, generatedAt, folder, agent, empty,
  stats: { total, agents, totals, busiestAgent }, sessions, files, hotspots, codebase }`: `stats`
  is the `stats` command's numbers reused as-is, sessions come from `listSessions` rows without
  titles or prompts, `files` from the new per-file totals, `hotspots` from `rankHotspots`.
  `exportMarkdownDoc` and `exportHtmlDoc` render either kind.
  Privacy: every path goes through `sharedPaths`/`scrub` (`recap-export.ts`); every string
  (title, reasons, review details, notes, areas, ids) through `scrub`: secrets masked, home
  folder `~`, paths inside the folder relative, elsewhere relative to it. Never a prompt, a
  title the agent gave the session, a line of a file, a tool output, a command line or a search
  pattern. JSON carries the same scrubbed data.
  HTML: one self-contained page; inline CSS only, allowed by SHA-256 hash in a
  `Content-Security-Policy` (`default-src 'none'; style-src 'sha256-…'; base-uri 'none';
  form-action 'none'`); no `<script>` element at all; no URL, link, image or `url(...)`; every
  value escaped (`src/<script>alert(1).ts` is written `src/&lt;script&gt;alert(1).ts`); dark-mode
  styles and a `@media print` stylesheet (`@page{margin:16mm}`, light colors, rows kept whole).
- `backend/src/session-list.ts`: `listSessions(..., { files: true })` adds `files`:
  `SessionFileUsage[]` (path, sessions that edited it, edits, added, removed, created, deleted,
  test, risk), most lines changed first, summed from the recaps the rows already build; off by
  default, so `sessions` output is unchanged.
- `backend/src/session-review.ts`: `reviewCounts` takes `Pick<Review, "look" | "ok" | "unknown">`
  (unchanged behaviour), so the export's review (no commands) can use it.
- CLI: `export` in `cli.ts` (`--folder <dir>` now allowed for search and export; `--agent` also
  for export; `--html <file>` / `--md <file>` export-only, one of them; `--session` also for
  export; `--git`/`--since`/`--base`/`--head`/`--export`/`--markdown` refused on export; live
  off) and `index.ts`: with a session (`latest`, a number from `sessions`, an id prefix, a
  transcript path) runs `runRecap` without the timeline and writes that session's recap; with no
  session builds the folder overview from `findSessions`, `listSessions({ limit: Infinity,
  promptCounts: true, files: true })`, `buildStats`, the store snapshot and `rankHotspots`.
  Default output Markdown to stdout; `--md`/`--html` write the file and print a `Wrote …` note
  (to stderr with `--json`); `--json` prints the document. Empty folder prints `No agent sessions
  found for <folder>.` (with the agent when `--agent` is given), plus any hotspots. Does not walk
  up to a nearest session folder, like `timeline` and `stats`.
- Tests: `backend/tests/export-doc.test.ts` (19 tests: CLI session export to Markdown on stdout
  and `--md`, to HTML with edits, flags, checklist, outside file, no prompts/titles/contents/
  secrets/command lines, no absolute paths; `<script>` and `&` in file names escaped and no
  `<script>` in the HTML; CSP by hash, no URLs or external resources; print stylesheet; session
  number, id prefix and `--agent`; session JSON shape, command flags with `path: null`, review
  without `command`; `--json` with `--md` (note on stderr, stdout one JSON); folder overview
  Markdown/HTML/JSON (agents, sessions, files, hotspots, codebase), `--agent` filter and empty
  message, empty folder in Markdown/HTML/JSON, a folder passed as the session refused; CLI flag
  parsing and errors; unit: byCommands/outside/flags, empty overview). `activity-stats.test.ts`
  `--agent` error message updated for export.
- Docs: README (new "Export a recap or a folder digest (`export`)" section with examples, sample
  output, privacy, HTML and JSON shape; code block and bullet in "Browse, replay and share";
  intro paragraph), `STATUS.md` top line, this log. No `CHANGELOG.md` exists in this repository
  (none in history either), so none was added (as in rounds 30 and 31).

## Gates (all from the cache copy `~/.cache/vibe-r13/r32-atlas-export`)

- Build: ok (`bun run build` in `backend`: 333 modules, `dist/index.js` 3.63 MB, UI copied from
  the main checkout's `frontend/dist/index.html`; frontend unchanged).
- Typecheck: backend clean (`tsc --noEmit`).
- Tests: backend 1994 pass / 2 skip / 0 fail (1996 across 102 files, `bun test --timeout 60000`,
  89.42 s and 91.96 s on two full runs via `heavy.sh`); new `export-doc.test.ts` 19 pass / 0
  fail; focused rerun of `export-doc`, `cli`, `activity-stats`, `session-list`, `recap-export`,
  `activity-timeline`, `session-review`, `git-range`: 122 pass / 0 fail.
- Smoke: built CLI `node dist/index.js export latest --folder … --html … --json` on a synthetic
  session wrote a 7 KB page with 0 `<script` matches and JSON on stdout.
