# Round 49 — resilience and UX E2E for the round-48 workflows (2026-12-28, branch `r49/atlas-resilience-e2e`)

Base: `main` `68ddcb4` (round 48 merged: `compare-sessions --md/--html` + `import <file.json>`, the
web demo's moment stepper). Everything ran in the worktree through `heavy.sh atlas`; headless
Chrome runs through `lockf -t 590 /tmp/headless-browser.lock` with the Playwright Chromium
(`Google Chrome for Testing`, `--use-mock-keychain --password-store=basic`, scratch profile).
Every fixture lives in a temporary HOME/XDG/APPDATA; no real agent folder was read.

## What was surveyed

- `backend/src/index.ts` `writeDocument` (the writer shared by `import`, `export`,
  `compare-sessions`, `recap --export`, `search`, `digest`, `report`, `timeline`, `weekly`).
- `backend/src/sessions.ts` `loadSession` / `loadAgentSession` and every per-agent reader
  (JSONL: Claude Code, Codex, Cursor, Copilot CLI, Gemini CLI; task folders: Cline, Roo Code;
  whole-file JSON: jcode, Zed, Aider; text/object readers: Codewhale, DeepCode, Devin, Droid,
  FreeHand, Kimi, omp, pi, Qwen, Reasonix, Vibe, OpenHands, Codebuff; SQLite: OpenCode, MiMo Code,
  Kilo, Crush).
- `backend/src/export-import.ts` `parseAtlasExport` with truncated, hand-edited and older-version
  documents, and the CLI's output on failure.
- The round-48 browser workflows: the web demo stepper (`infra/scripts/build-web-demo.mjs`,
  `infra/web-demo/replay.mjs`), the comparison panel, and the CLI's imported HTML pages opened
  from disk.
- README/STATUS counts (51/51 web-demo, 80/80 a11y, 35/35 `web-demo.test.ts`, 2,445 pass /
  2 skip / 0 fail, pack-check 21/21) against a fresh run of each before changing anything.

### Docs claims check

Measured before changing anything on `main` `68ddcb4`: `web-demo-check.mjs --serve` **51/51**,
`web-demo-a11y.mjs --serve` **80/80**, `web-demo.test.ts` 35 tests (19 pass / 16 skip until
`bun run build` builds `backend/dist`, 35/35 after), `pack-check.mjs` **21/21**: README and STATUS
matched. The README "Unit / e2e" claim (2,445 pass / 2 skip / 129 files) was the round-48 QA
figure; `main` had already moved on to round 49 security while this branch ran, and the numbers
here are refreshed for the merged tree below.

## What broke (found before any fix)

Both items were reproduced on the pre-fix source; the new tests were then confirmed to fail on
the pre-fix files and pass after the fix.

1. **The document writer was not atomic.** `writeDocument` called `fs.writeFile(target, body)`
   straight onto the target. A write that failed part-way (disk full, a permission change) had
   already truncated an existing document, and writing into a folder that cannot be created in
   (read-only, holding an existing writable file) simply overwrote the existing target
   (`status 0`, the old content gone) — so a failed `import --html` over an existing file could
   destroy it. Probed with an existing `SENTINEL` file in a `0555` folder: before the fix the
   command exited 0 and replaced it.
2. **A session file that vanished between listing and reading leaked Node's raw error.**
   `loadSession` / `loadCompareSide` / `runRecap` on a session removed after `findSessions`
   threw `ENOENT: no such file or directory, open '/…'` (shown to the user as
   `vibe-atlas: ENOENT: …`), and a damaged or empty SQLite session database (OpenCode, MiMo
   Code, Kilo) threw `file is not a database` / `no such table: session` / `unable to open
   database file` — unlike the plain one-line sentences the rest of the CLI uses for such
   failures.

No bug was found in the per-agent transcript readers or the import validator: every fixture,
cut mid-line, cut mid-JSON, empty file, binary junk, partial last line and older-schema variant
(any top-level field removed or nulled, any timestamp as epoch seconds/ms/date-only/null/out of
range, plain-text messages, junk shapes) parsed without throwing, kept the earlier lines' counts,
and exported without `NaN` or `Invalid Date` (0 of the generated cases threw). The browser checks
confirmed the Round-48 stepper and comparison behaviour; the gap was coverage, not behaviour.

## What changed

- **`backend/src/index.ts` `writeDocument`**: writes the whole document to a temporary file beside
  the target (`<target>.vibe-atlas-<pid>-<base36 time>.tmp`), keeps an existing target's
  permissions (`mode`), then renames it into place; on any error the temporary file is removed
  and the existing plain error mapping (`Cannot write …`, no raw errno) is kept. A folder target,
  a missing folder, a missing input and a read-only folder all fail as one line with the target
  untouched and no temporary file left.
- **`backend/src/sessions.ts` `loadAgentSession`**: an `ENOENT` becomes
  `Session file not found: <file>. It was removed or moved before it could be read; run the
  command again.`; a SQLite error (`SQLITE_*` code or `SQLiteError`, e.g. OpenCode/MiMo Code/Kilo)
  becomes `Session database could not be read (<file>): it is damaged or could not be opened. Run
  the command again, or pick another session.` (the existing permission-denied sentence is
  unchanged). `listSessions` / `searchSessions` already skipped unreadable rows.
- **`backend/tests/recovery-resilience.test.ts` (new, 41 tests, 9,381 `expect()` calls)**:
  - JSONL transcripts for Claude Code, Codex, Cursor, Copilot CLI and Gemini CLI: cuts at every
    line boundary and mid-line, a partial last line after a crash mid-write, empty/whitespace,
    NUL bytes, binary junk, garbage and BOM + garbage — through the pure parsers and the file
    loaders; older-schema shapes (every top-level key removed or nulled; `timestamp` etc. as
    epoch seconds, ms, date only, no ms, with an offset, 0, −1, 1e20, empty, null, boolean;
    plain-text messages); the same through a loader.
  - Cline/Roo Code task folders: truncated API or UI file, missing UI, binary junk, empty files,
    missing fields, `[]` / `{}`.
  - Whole-file agents: jcode snapshot (empty, binary, truncated half / last char, `null`, array,
    number, fields removed, numeric times, a journal of binary junk beside it), Zed threads
    (junk values, fields removed, time formats), Aider history (empty, binary, truncated, header
    variants).
  - The remaining text/object readers (Codewhale, DeepCode, Devin, Droid, FreeHand journal and
    transcript, Kimi, omp, pi, Qwen, Reasonix, Vibe, OpenHands, Codebuff): degenerate inputs
    never throw, and whatever they return builds a recap and an export page.
  - A session file that disappears between listing and reading: `findClaudeSessions` → delete →
    `loadSession` (with and without `agent`), `runRecap`, `recap --session <missing>`; a damaged,
    empty or missing SQLite database for OpenCode/Kilo/MiMo Code and Crush; a vanished file
    through ten more loaders.
  - Export JSON: the real `export --json` and `compare-sessions --json` documents truncated at
    25/50/99 %, one character short, header only; older versions `0`, missing, `"1"`, `1.5`,
    `null`, `-1`; hand-edited (field removed, retyped, `kind` changed, comparison side retyped)
    — all exit 1, one plain line, an existing target untouched and no stray file.
  - Atomic writers: valid `import --html` / `--md` into a read-only folder over an existing
    target file exits 1 with `Cannot write …: permission denied. Choose a file you can write.`,
    leaves `SENTINEL` intact and the folder listing at one file (POSIX only; skipped on Windows);
    an existing target keeps its `0600` mode when rewritten; a valid import equals the direct
    `export --html` / `compare-sessions --html/--md` byte for byte and leaves no `.tmp` file.
- **`infra/scripts/web-demo-check.mjs` (+8 = 59)**: Space on the focused Next steps a moment;
  `?moment=12` opens paused at the last moment and Tab still lands on Next while `aria-disabled`
  (not `disabled`), Space on it a no-op; `?moment=0`, `?moment=99`, `?moment=abc` are ignored
  (the replay plays, the stepper stays enabled); the Compare button toggles its panel closed and
  returns focus to itself; a 390×844 phone in dark keeps the 44 px buttons, label under them,
  no horizontal overflow, and the stepper text at 4.5:1.
- **`infra/scripts/web-demo-a11y.mjs` (+13 = 93)**: Space on the focused Next (focus stays, live
  region announces); Tab lands on Next at the last moment while `aria-disabled` and Space there
  changes nothing; stepper label and all three buttons (the disabled end included) at 4.5:1 in
  light (15.96 / 8.95 / 9.67), dark (15.96 / 9.67) and on a phone in light and dark; a phone in
  dark (44 px buttons, label wraps, no overflow, axe clean); `?moment=12` opens paused at the
  last moment with Next disabled and reached by Tab; `?moment=99`, `?moment=0` and `?moment=abc`
  are ignored (replay playing, stepper enabled, nothing says paused).
- **`backend/tests/web-demo.test.ts` (+1 = 36)**: every moment's label and live wording (clock
  `m:ss.t`, whitespace collapsed, no doubled full stop), no `disabled` attribute on the stepper
  buttons, modified arrow keys left to the view, the `?moment=N` guards and the
  `.demo-row.demo-steps[hidden]` rule, `type="button"` on the three buttons; the comparison's
  toggle (open focuses the title, a second press closes) and its focus-return logic.
- **`infra/scripts/import-doc-check.mjs` (new, 51 checks)**: builds two real Claude Code
  transcripts in a scratch HOME, runs the built CLI (`backend/dist/index.js`) for
  `compare-sessions --json`, `export latest --json`, `export --folder <empty> --json` and
  `--html` / `--md` directly and through `import <file.json>`; asserts the imported `.html` and
  `.md` are byte-identical to the direct writes (and the Markdown has no HTML/script/local path);
  opens the three imported HTML pages from `file://` in headless Chrome and checks: no
  `<script>`, no `on*` attribute or `javascript:` link, no embedded media, the strict CSP meta
  (`default-src 'none'; style-src 'sha256-…'; base-uri 'none'; form-action 'none'`), exactly one
  request (the file itself — a reachable loopback server got 0 hits), no console error, the
  report on screen, and at 390×844 no horizontal overflow (saves phone screenshots with `--shot`).
- **Docs**: `README.md` (Accessibility QA round-40 row extended for round 49 to 93 checks; Web
  demo row 59/59 and `web-demo.test.ts` 36/36; new Verification row "Imported documents and
  recovery (round 49)"; Development list adds `import-doc-check.mjs`); `infra/README.md` (the
  two web-demo scripts' round-49 additions and the new `import-doc-check.mjs` bullet); `STATUS.md`
  (`Updated` line, at-a-glance Unit/e2e and new round-49 row, iteration log entry).

## Numbers

- `bun run typecheck`: backend clean, frontend clean.
- `bun run build`: ok; Vite 343.84 kB / 98.46 kB gzip; `dist/index.js` 3.87 MB; `ui://`
  335.8 KB; web demo unchanged at 873.7 KB (894,631 B).
- `backend/tests/recovery-resilience.test.ts`: **41/41** (9,381 `expect()` calls); failing-first
  check on the pre-fix source: the read-only writer test failed (`status 0`, target overwritten)
  and the vanished-session tests failed (`ENOENT: …`, `file is not a database`).
- `backend/tests/web-demo.test.ts`: **36/36** (462 `expect()` calls).
- `infra/scripts/web-demo-check.mjs --serve infra/web-demo/dist`: **59/59** (was 51/51).
- `infra/scripts/web-demo-a11y.mjs --serve infra/web-demo/dist`: **93/93** (was 80/80; axe 0
  serious/critical in light, dark, on a light phone and a dark phone).
- `infra/scripts/import-doc-check.mjs`: **51/51**.
- `node infra/scripts/pack-check.mjs`: **21/21** (server tarball and dsh plugin unchanged).
- `bun run test` (pre-merge tree, `main` `68ddcb4`): **2,488 pass, 1 skip, 0 fail** across 130
  files (2,489 tests, 50,010 `expect()` calls, 326.50 s; the one skip is the Linux-only inotify
  watch test). An earlier run under heavy concurrent load had 33 timeouts (all load-induced, 5 s
  CLI spawns); this run had none.
- `bun run test` on the merged tree (`main` `eb1757d` merged in; 131 files, 2,514 tests,
  50,097 `expect()` calls, 886.99 s — the shared heavy queue paused the job while machine load
  was over 120): **2,509 pass, 1 skip, 4 fail**. All four failures were bun's 5 s timeout under
  machine load, none a wrong result: one pre-existing test in `qodercn-recap.test.ts` and three
  CLI-spawning tests in the new `recovery-resilience.test.ts` that had no explicit timeout.
  `recovery-resilience.test.ts` now sets 30 s (60 s for the multi-spawn test) on every test that
  spawns the CLI. Re-run directly on the same tree: `recovery-resilience.test.ts` **41/41**
  (9,381 `expect()` calls, 34.59 s) and `qodercn-recap.test.ts` **30/30** (185 `expect()`
  calls). Typecheck clean and build ok on the merged tree (`dist/index.js` 3.88 MB, `ui://`
  335.8 KB); `import-doc-check.mjs` **51/51** on the merged build. The web demo itself and its
  scripts were untouched by the merge (`web-demo-check.mjs` 59/59 and `web-demo-a11y.mjs` 93/93
  measured on the same demo build before it).

## Limits

- The read-only-folder atomic-write test is POSIX only (skipped on Windows: a read-only folder
  does not stop writes there); the mode-preservation test is skipped on Windows too. The writer
  now writes-then-renames on every platform, and the folder-target / missing-folder error
  sentences are asserted with platform-neutral text.
- Rename onto an existing file on Windows can fail if another process holds the target open; the
  error is mapped to the same `Cannot write …` sentence and the temporary file is removed.
- The vanish / damaged-database sentence is raised by `loadAgentSession`; loaders that swallow a
  missing file and return an empty session (e.g. Devin, Crush on a damaged database) stay as they
  were.
- Older transcript shapes covered are the ones the readers accept today (missing optional
  fields, numeric/date-only timestamps); a real transcript from an older release was not
  available, and the parsers' documented formats did not change.
- No new browser behaviour was added to the demo; the new checks pin what was already there plus
  the ignored-link cases. The stepper still drives the scripted session only; the map still
  follows a step at the view's next poll.
- `import-doc-check.mjs` is a local script (needs the built CLI and Chrome), like the other
  browser checks; it is not wired into CI and the live `vibe-atlas.pages.dev` page was not
  redeployed.
