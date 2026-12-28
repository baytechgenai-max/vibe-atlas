# Round 48 — cross-format export/import: `compare-sessions --md/--html` and `import <file.json>` (2026-12-28, branch `r48/atlas-export-import`)

Task: pick the highest-value gap in the cross-format export/import theme (JSON / Markdown / CSV /
HTML), as user-visible depth, and implement it with failing-first tests, docs and gates.

## What was surveyed

- Exports today: `recap --export <file.html|file.md>`, `export --html/--md/--json` (one session or
  `--folder .`), `search --html/--md`, `digest --html/--md`, `report --html/--md`, `timeline
  --html/--md`, `weekly --html/--md`, `sessions --csv/--json`.
- `compare-sessions` (CLI, round 39) and MCP `compare_sessions` (round 47) print text or `--json`
  (`{ a, b, diff, overlaps }`), but the comparison had no file export: it could not be shared
  as a page or a Markdown document the way every other report can.
- Nothing anywhere read a saved JSON export back: a `--json` file could not be rendered again
  without the original machine, its transcripts and its git.

## Chosen (and why)

A tight pair, both named in the theme's first suggestion:

1. **`vibe-atlas compare-sessions <A> <B> --md <file>` / `--html <file>`**: the session
   comparison and its overlaps as Markdown or one self-contained HTML page (no scripts, loads
   nothing, print-friendly, secrets masked), rendered from the same `{ a, b, diff, overlaps }`
   object the command already built for `--json` — not re-planned. It closes the one report
   family whose only export was a terminal text block (the demo showed it; nobody could share it).
2. **`vibe-atlas import <file.json> [--md <file>|--html <file>] [--json]`**: reads a saved JSON
   export back — a session comparison (`compare-sessions --json`, `compare --json`) or an export
   document (`export --json`: one session or the folder's activity overview) — checks its shape
   field by field and renders it again as Markdown or one HTML page from that same object. The
   pair makes the round-trip real and testable: `compare-sessions A B --json > c.json && import
   c.json --html c.html` gives the same page as `compare-sessions A B --html c.html`, and
   `export latest --json > e.json && import e.json --html e.html` the same page as `export latest
   --html e.html`. Nothing is re-read from the machine (no transcript, no git, no scan).

No new MCP tool (18 tools, 16 model-facing, unchanged), so the tool counts and `compare_sessions`
are untouched.

## What changed

- **`backend/src/session-compare.ts`**: exported `CompareDocOptions { version?, now?, home? }`,
  `compareMarkdown(result, options)` and `compareHtml(result, options)`, taking a `CompareResult`
  (plain `compare`; no Overlaps section) or a `SessionsComparison` (`{ a, b, diff, overlaps }`).
  - Markdown: `# Comparing A and B`, a line naming both sides (`Claude Code session
    \`aaaa1111\` (A) vs Codex session \`bbbb2222\` (B)`), `## A: …` / `## B: …` blocks (title,
    folder, time, prompts, files edited, files changed by commands, commands run, risky
    commands as inline code with the reason; nested bullets, code spans fenced for backticks),
    `## Differences` (`### <label> (n)` lists for files / files changed by commands / commands
    only in A, only in B, in both; `No differences: …` when identical; `Prompts` and
    `Continuation` bullets), `## Overlaps` (files edited in both, files changed by commands in
    both, commands in both, `Time`), the notes the text prints (plus the `by commands were not
    counted for A/B` notes), `---` and the footer `Made with \`vibe-atlas compare-sessions\`
    <version> on <date> … secrets masked; the home folder written \`~\``.
  - HTML: the shared `htmlDocument` shell with `DIGEST_STYLE` plus `.meta` / `h3` / `ul.plain`
    rules — CSP `default-src 'none'` with the stylesheet's SHA-256, no scripts, links, images or
    URLs, every value escaped, print stylesheet; sections `h-a`, `h-b`, `h-diff`, `h-overlaps`
    with `aria-labelledby`; `<p class="note">(none)</p>` for an empty shared list.
  - Every title, folder id/path, list item, command and reason passes `scrub` again inside the
    renderers (secrets masked, home written `~`), so a page made from an imported or hand-edited
    JSON cannot leak a secret or a home path. The three note strings moved to `COMPARE_NOTES` /
    `OVERLAPS_NOTE` and `compareText` now prints those constants (text output byte-identical).
- **`backend/src/export-import.ts`** (new): `parseAtlasExport(text)` → `{ kind: "comparison",
  doc }` or `{ kind: "export", doc }`. Validates a comparison field by field (sides: id, agent,
  title, folder, start/end, prompts, edited, byCommands, byCommandsNote, commands, commandList,
  riskyCommands; diff: files / byCommands / commands onlyA/onlyB/both, prompts, sameSession,
  sameAgent, sameFolder, continuation, later, identical; optional overlaps) and an export
  document (`kind` `session`/`overview`, `version` 1, `generatedAt`, `folder`: session rows,
  touched/areas/reads, worthALook, review items/status, notes; overview stats/agents/totals/
  busiestAgent, sessions, files, hotspots, codebase), and returns the parsed object unchanged
  (so `import --json` prints the same object back). `importMarkdown` / `importHtml` call
  `compareMarkdown` / `compareHtml` or `exportMarkdownDoc` / `exportHtmlDoc`; `importWhat`
  names the document ("the session comparison" / "the session export document" / "the folder
  activity overview"). Plain errors: `Not valid JSON: …`, `A Vibe Atlas JSON export is a JSON
  object (this is an array).`, `Not a Vibe Atlas JSON export this command can read: expected a
  session comparison (vibe-atlas compare-sessions <A> <B> --json, or compare --json) or an
  export document (vibe-atlas export --json).`, `Not a Vibe Atlas export document: kind must be
  "session" or "overview" …`, `Unsupported export document version 2: this version of Vibe
  Atlas reads version 1.`, `Not a valid session comparison: a.id must be a string (it is a
  number).`, `Not a valid export document: generatedAt must be a finite number (it is
  missing).`
- **`backend/src/cli.ts`**: command `import` (`importFile`); `--html`/`--md` allowed for
  `compare-sessions` and `import` (gate message now `--html and --md apply only to export,
  digest, report, search, timeline, weekly, compare-sessions and import.`); conflicts `--json,
  --html and --md each write the comparison; use one.` and `--json, --html and --md each write
  the imported document; use one.`; missing-file examples name `compare-sessions.html` /
  `import.md`; HELP entries for both commands.
- **`backend/src/index.ts`**: `compare-sessions`' `finish` now async; with `--md`/`--html` it
  writes the document rendered from the same scrubbed `result` it prints for `--json` and
  prints `Wrote <file> (... KB): the session comparison as …`. New `import` handler runs before
  any scan or store: stat the file (`Import file not found: …`, `Not a file: …`), read it,
  `parseAtlasExport` (errors prefixed with the path shown `~`-style), `--json` prints the object
  again, no file flag prints Markdown to stdout, `--html`/`--md` write the file and print
  `Wrote <file> (... KB): the session comparison from <file> as …`.
- **README**: intro bullets ("Compare two sessions and share it", "Import a saved JSON export"),
  command-block lines, the `compare-sessions` section (new paragraph and examples), a new
  section "Import a saved JSON export (`import`)", and a cross-link from the `export` section.
- **Tests**: `backend/tests/atlas-export-import.test.ts` (new, 24 tests). The 14 suites that
  asserted the old `--html`/`--md` gate message have that one string updated.
- **STATUS.md** updated in place; this log.

## What a user can now do

- `vibe-atlas compare-sessions aaaa1111 bbbb2222 --md compare.md` or `--html compare.html`:
  share the side-by-side comparison, the differences and where the two overlap as Markdown or
  one self-contained page. No prompts, tool outputs, file contents or raw secrets.
- `vibe-atlas compare-sessions aaaa1111 bbbb2222 --json > compare.json`, then
  `vibe-atlas import compare.json --html compare.html` (or `--md`, or nothing for Markdown on
  stdout, or `--json` to get the checked JSON back unchanged) — on any machine, with no
  transcripts or git; it gives the same page the direct `--html` writes.
- `vibe-atlas export latest --folder . --json > recap.json`, then `vibe-atlas import recap.json
  --md recap.md` / `--html recap.html` (and the folder overview from `vibe-atlas export --folder
  . --json`) — the same page `export --html` / `--md` writes.
- A bad file is a plain error naming what is wrong (and the field), exit 1, and writes nothing.

## Tests

- `backend/tests/atlas-export-import.test.ts`: **24 pass / 0 fail** (first run: 0 pass, the
  module was missing; after the first implementation: 16 pass / 8 fail; then 24 pass). Covers:
  Markdown from a comparison (title, both sides, differences, overlaps, notes, footer, `(0)`
  lists, identical, no overlap, unknown times, no-overlap plain `compare`, by-commands note);
  secret masking in titles, folders, paths and commands of raw input (`rotate ***`,
  `api-TOKEN=***`, `src/***.ts`, `Authorization: *** ***`); Markdown escaping (emphasis, `<tag>`,
  backtick fences); HTML (structure, CSP by hash matching the inline stylesheet, no
  script/href/src/link/img, `@media print` / `@page`, escaping `<script>`/`<img>`, masking,
  `(none)`); `parseAtlasExport` round-trip equality (comparison with and without overlaps);
  export document `kind` / `version` / shape errors; 12 malformed-comparison field errors;
  CLI `compare-sessions --md` / `--html` equal to the renderer on the `--json` object; `import`
  round-trips of the comparison and of the session and overview export documents (JSON →
  Markdown/HTML equal to the direct files after normalising the footer date); bad files
  (missing, directory, invalid JSON, unknown object, malformed comparison, bad kind) exit 1
  with the message and write nothing; empty comparison; parseArgs flags, conflicts and HELP.
- Other focused runs: `export-doc` 19 pass / 0 fail; `session-compare-sessions` +
  `session-compare` + `compare-sessions-mcp` 39 pass / 0 fail; `boundaries` + `cli-qa` 29 pass /
  0 fail; the 4 HTML unit tests of the new file re-run after the `(none)` change: 4 pass.
- Full suite (`sh ~/.cache/vibe-r13/heavy.sh atlas bun run test`): **2424 pass / 1 skip / 0 fail**
  (2425 tests, 128 files, 273 s, exit 0). No load-induced timeout to re-run.
- Gates (via `heavy.sh atlas`): `bun run typecheck` clean (backend + frontend `tsc --noEmit`,
  exit 0); `bun run build` ok (351 modules, `dist/index.js` 3.87 MB, UI `dist/ui/atlas.html`
  335.8 KB); `node infra/scripts/pack-check.mjs` 21/21 (tarballs hold no sources, offline
  install, 18 tools / 2 view-only, the dsh plugin); `node infra/scripts/git-install-check.mjs`
  all checks passed (exit 0: npx from the commit, recap flags the skip, `open` serves the map,
  `setup` pins the short hash, the printed spec installs). A manual smoke of the built
  `dist/index.js import cmp.json --md/--html` in a scratch HOME wrote the expected files
  (CSP by hash, no `<script>`, secret absent).

## Limits

- `import` reads two JSON kinds only: a session comparison (`compare-sessions --json`,
  `compare --json`, shape `{ a, b, diff, overlaps? }`) and an export document (`export --json`,
  shape `{ kind: "session" | "overview", version: 1, ... }`). `recap --json` prints the raw
  recap object (not an export document), and `search`, `timeline`, `digest`, `weekly`,
  `report` JSON have no kind/shape marker to tell them apart; all of those are refused with
  the "expected a session comparison or an export document" message — use `export --json` or
  the command's own `--html`/`--md`.
- The documents print every list item (no 25-item cap); only the MCP `compare_sessions` tool
  cuts lists, and it is unchanged. No CSV export of a comparison.
- The comparison document's footer always says `vibe-atlas compare-sessions`, also when the
  JSON came from the folder-scoped `compare` (which has no `overlaps` and so no Overlaps
  section).
- Comparison documents print times in the local time zone of the machine that renders them (as
  the text output does); the JSON keeps Unix ms.
- The export document footers keep the date of the export (`generatedAt`), not the import
  time; a comparison's footer date is the day it is rendered.
- No new MCP tool; no change to MCP `compare_sessions` or to `compare-sessions --json` / text.
- No `CHANGELOG.md` exists in this repository (none in history), so none was added.
