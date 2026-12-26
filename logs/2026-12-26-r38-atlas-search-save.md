# Round 38 — search results as a file (2026-12-26, branch `r38/atlas-search-save`)

Task: add one user-facing feature: save or share a search. Extend `vibe-atlas search <query>`
with `--md FILE` and `--html FILE`, writing the ranked results (query, folder, period, each hit
with agent, session, time, title and the masked matching snippet) as a shareable document, like
`digest` / `report` / `export` do. `--json` still works; `search --help` / `HELP` updated.

## What landed

- `backend/src/activity-digest.ts`: new exported `htmlDocument(title, body, footer, { version,
  style })` — the one self-contained page shell (inline CSS only, allowed by its SHA-256 hash in a
  `Content-Security-Policy` with `default-src 'none'`, `base-uri 'none'`, `form-action 'none'`, no
  scripts, links, images or URLs, every value escaped, no-referrer, generator meta). `digestHtml`
  now goes through it (same output as before); `searchHtml` uses it with `SEARCH_STYLE`
  (`DIGEST_STYLE` plus the metadata table and snippet cell rules).
- `backend/src/session-search.ts`: `searchMarkdown(result, { version, home, now })` and
  `searchHtml(result, { version, home, now })`, plus `SEARCH_STYLE` and `SearchDocOptions`. Both
  render the `SearchResult` `searchSessions` already built: no new queries, no MCP change.
  - Title: `Search for "<query>" in <folder>[ for <Agent>]`; the folder is scrubbed (home as `~`),
    or `all folders on this machine` for a machine-wide search.
  - Metadata (Markdown list / HTML key-value table): Query, Folder, Period, Agent (`all agents` or
    the agent's label), Hits (`N hits in M sessions · K sessions searched`, plus `showing the best
    X of N hits` when limited and `skipped P transcripts larger than 25 MB` when machine-wide).
  - Period: the span of the hits shown, as local days — one `YYYY-MM-DD`, or `A to B`; `none`
    when nothing matched (search has no time filter, so the period is the hits' own span).
  - Hits: the ranked order `searchSessions` returned; each row has `#`, Time (`YYYY-MM-DD HH:MM`,
    local, from `start ?? modified`), Agent, Session id, Kind, Matches, Title and Snippet (the
    masked matching snippet). Folder, title and snippet pass `scrub` (tokens and keys masked, home
    folder as `~`); the snippet was already masked by `snippetAround`.
  - No results: `No prompt, file path or command in N sessions recorded for <folder> matched
    "<query>".` (or `... N sessions on this machine`; `(Agent only)` when `--agent` filters), and
    no hits table. Empty metadata still lists Period `none`, Agent and Hits.
  - Markdown escapes with the digest's `mdCell` / `mdCode` (a file named `src/<img src=x>/login.ts`
    is written `src/\<img src=x\>/login.ts`; the folder in the inline-code metadata row is literal
    code). HTML escapes every value with `escHtml` (quotes as `&quot;`, `<script>` as
    `&lt;script&gt;`).
  - Footer: `Made with vibe-atlas search <version> on <date>` (UTC date of `now` / now) and the
    privacy line (only recorded prompts, edited file paths and commands are searched; secrets
    masked; the home folder written `~`; the HTML adds "This file loads nothing and runs no
    scripts.").
- CLI `backend/src/cli.ts`: `--html` / `--md` help comments and `HELP` search entry updated; the
  file-name examples now name `search.html` / `search.md` for `search`; the rule message is now
  `--html and --md apply only to export, digest, report and search.`; `--json` with `--html` or
  `--md` is refused (`--json, --html and --md each write the search results; use one.`);
  `--json` alone and the terminal text are unchanged; the missing-query usage line lists the new
  flags.
- `backend/src/index.ts`: `search` now writes `searchHtml` / `searchMarkdown` to the resolved file
  and prints `Wrote <file> (<n> KB): the search results as one self-contained HTML file (inline CSS,
  no scripts, loads nothing)` or `as Markdown`, then returns; without a file flag it prints
  `searchText` or JSON as before. (The built-in module doc comment lists the new flags.)
- Tests `backend/tests/session-search.test.ts`: 7 new tests (21 pass total):
  1. Markdown and HTML on the synthetic folder: query, folder, period, scope, ranked hits
     (Codex first, then the older Claude Code session), time, agent, session id, kind, matches,
     title, masked snippet (`API_KEY=***`, never `sk-live` or `supersecret123456`), footer, CSP
     `default-src 'none'; style-src 'sha256-…`, no external URL / link / img / src= / url( /
     @import, print stylesheet.
  2. Escaping with a synthetic hit: `<script>`, `<img onerror>`, `<b>` escaped in HTML and
     Markdown (raw only inside the folder's inline code span), home `/Users/me` written `~`,
     `ghp_…` token masked.
  3. No results: message in Markdown and HTML, no hits table, Period `none`; agent filter
     (`Cursor only`); `--limit` adds `showing the best 2 of 4 hits`.
  4. CLI flags: `--html` / `--md` parsed, `--json` alone still works, `--html` + `--md` refused,
     `--json` + `--html` / `--md` refused, `--html` / `--md` missing-name examples name `search.*`
     (and `digest.html` still for digest), other commands refused with the updated rule, `HELP`
     contains the search lines.
  5. CLI on the synthetic folder: `--html` and `--md` write the files (query, hit, both agents,
     session ids, masked snippet), the `Wrote …` note, `--json` still returns the result, the
     conflict exits non-zero and writes no file.
  6. CLI no results writes the message to the `--html` and `--md` files, no hits table.
  7. CLI `<script>` in the folder name, prompt and edited file path is escaped in both files.
  - Existing error-message assertions updated for the new rule text in
    `activity-compare-folders.test.ts`, `activity-overlaps.test.ts`, `activity-report.test.ts`,
    `agent-list.test.ts` and `export-doc.test.ts`.
- Docs: README (intro sentence, quickstart `search --html` / `--md` lines, the "Search across
  sessions" bullet, new `### Search across sessions (search)` section with the flags, document
  contents, privacy and the conflict message), `STATUS.md` top line, this log. No `CHANGELOG.md`
  exists in this repository (none in history), so none was added (as in rounds 30-37).

## Gates (all from the cache copy `~/.cache/vibe-r13/r38-atlas-search-save`)

- Typecheck: clean (`tsc --noEmit` in `backend`; frontend unchanged).
- Build: ok (`bun run build` in `backend`: 342 modules, `dist/index.js` 3.75 MB, UI copied from
  the main checkout's `frontend/dist/index.html`).
- Tests: backend **2120 pass / 1 skip / 0 fail** (2121 across 111 files, `bun test --timeout
  60000`, 147.82 s via `heavy.sh`); new `session-search.test.ts` **21 pass / 0 fail** (14 existing +
  7 new); focused run of the search, cli, digest, report, export-doc, agent-list, overlaps and
  compare-folders suites: **132 pass / 0 fail** (132 across 8 files).
- Smoke: built CLI `node dist/index.js search login --folder <empty> --md out.md` printed `Wrote
  … (1 KB): the search results as Markdown…` and wrote the no-results Markdown with the home
  folder written `~`; `--html` + `--md` together exited with `give one of --html and --md, once.`
