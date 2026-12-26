# Round 39 — Windows portability QA of path handling (2026-12-26, branch `r39/atlas-qa-windows`)

Task: audit path handling by inspection (`~`, backslashes, drive letters, case-insensitive names,
home masking / scrub order) and test assumptions; fix real issues with tests. Round 38 fixed the
scrub order in `recap-export.ts` and the session-search tests — look for siblings. No new
commands, flags or tools (17 tools, 15 listed by the dsh plugin).

## Issues found and fixed

1. `recap-export.ts` — `scrub` order sibling (same class as round 38).
   With home `/Users/bob`, a Windows path written `C:/Users/bob/x` was cut by the home-prefix rule
   at `/Users/bob` into `C:~/x`, so the drive-letter rule never saw it. The home rule now skips a
   match right after `X:` (`(?<![A-Za-z]:)`), and the drive-letter rule accepts `/` or `\` before
   the drive, so `file:///C:/Users/bob/a.ts` is scrubbed too (`file:///~/a.ts`).
   Cases that keep working: a nested home (`C:/Users/bob/projects/x` → `~/x`), `~\` home,
   another drive's `Users` (`D:\Users\bob\a.ts` → `~\a.ts`), `/Users/bobby` → `~/x`.
2. `recap-export.ts` — exports could ship an absolute path from another Windows drive.
   `sharedPaths` / `exportHtml` ran `path.relative(root, file)`, which on Windows returns the
   absolute path for another drive (or UNC share), so `D:\work\notes.md` left the machine as-is.
   New exported `sharedOutsidePath(root, file, home)`: keeps `~/...` for a home file, relative
   (`..\other\x`) on the same drive, and names the drive or share as `<D:>/work/x` /
   `<\\srv\share>\x` when no relative form exists. Windows paths are computed with `path.win32`,
   POSIX ones with `path.posix`, on any host. Used by `sharedPaths` (HTML, Markdown, `export
   --json`) and `exportHtml`'s outside table. README notes the `<D:>/...` form.
3. `session-recap.ts` — `tilde` (build-time `~` for edits outside the folder) only matched
   `home + path.sep` case-sensitively: `C:/Users/ana/proj` with home `C:\Users\ana`, or
   `c:\USERS\ANA\proj`, or a home with a trailing slash, was left absolute. `tilde` is exported
   and now folds Windows paths (either slash, case-insensitive, trailing slash on home ignored)
   and uses `/` as the boundary for POSIX-looking paths on every host.
4. `session-recap.ts` — `inside()` used `!rel.startsWith("..")`, so an edit in a folder literally
   named `..cache` inside the project was reported as "outside this folder" (the same bug
   `store.isInside` fixed with the `..${sep}` check, tested there for `/r/..cache`). Now compares
   the first segment only.
5. `activity-file-history.ts` — `normalizeFileQuery` only handled POSIX absolute paths (`/x`):
   on Windows `file-history C:\proj\src\a.ts --folder C:\proj` (or `~\proj\...`, or `c:/PROJ/...`)
   never matched, and `C:\other\a.ts` or `D:\...` was not marked `outside`. Now accepts Windows
   drive-letter and UNC paths from either `\` or `/`, compares the folder prefix
   case-insensitively for Windows paths on any host, strips it to a relative query, and marks
   another drive/share `outside`. Relative-part matching stays case-sensitive as documented.
6. `activity-commands.ts` — `commandProgram` split on whitespace, so a quoted program path
   (`"C:\Program Files\nodejs\node.exe" script.js`, common on Windows) became `"C:\Program` (and
   `maskCommandLine` showed a stray quote, `"~\bin\tool.exe`). A quoted first word (`"..."` or
   `'...'`, after any `NAME=value` prefix) is now one program name, without the quotes; an empty
   `""` is undefined; an unclosed quote keeps the old first-word behavior. `maskCommandLine`
   tests add a quoted home path with backslashes and forward slashes.
7. `doctor.ts` — `showHome` compared raw strings with `path.sep`, so a Windows path written with
   forward slashes or different case (`c:/users/ana/proj/mcp.json` vs `C:\Users\Ana`) did not read
   `~/proj/mcp.json`; now Windows paths compare both slashes and case-insensitively and show
   forward slashes on any host. `looksLikePath` missed `~\...` (so a broken `~\bin\node.exe`
   command was reported as ok); added. `expandHome` now splits `~\a\b` on `/` or `\` on any host.
8. `activity-compare-folders.ts` — `expandFolderInput` joined `~\projects\web` with `path.join`
   without splitting backslashes, so on POSIX-shaped input it kept backslashes; it now splits on
   both slashes (`~\` and `~/` behave the same on any host; also used by `compare-agents`).

## Tests added (11 new tests, all run on every OS; no new win32 skips)

- `recap-export.test.ts`: scrub Windows cases (both slashes, case, drive kept whole, file URL,
  another drive's home); `sharedOutsidePath` (home, same drive, another drive both slash forms,
  UNC backslash and forward, POSIX); a `buildRecap` file on `D:/work` with root `C:/proj` in
  `sharedPaths`, Markdown and HTML (`<D:>` never `D:/`).
- `session-recap.test.ts`: `tilde` POSIX + Windows (slashes, case, trailing slash, boundary,
  other drive, UNC); `buildRecap` outside edit in `os.homedir()` written with forward slashes →
  `~/...`; `inside` with `..cache/x.ts`, `..cache`, sibling (`app2`), parent.
- `activity-file-history.test.ts`: `normalizeFileQuery` / `matchesFile` for Windows drive, case,
  trailing slash, dir prefix, another folder/drive, `~` with a Windows home, UNC, and a Windows
  absolute path against a POSIX root (and reverse); CLI run with an absolute `path.join(REPO,
  "src","api","a.ts")` matches the 3 sessions on any OS (fails on Windows before the fix).
- `activity-commands.test.ts`: quoted program paths (Windows `Program Files`, POSIX, single
  quotes, env prefix, empty, unclosed); `maskCommandLine` with quoted Windows home paths.
- `doctor.test.ts`: `~\no-such-bin\node.exe` command is `broken-entry`; `showHome` Windows cases
  and forward slashes (the POSIX case is skipped on win32 only).
- `activity-compare-folders.test.ts`: `expandFolderInput("~\\projects\\web")` and `"~\\"`.

## Inspected, left as is (noted for the lead)

- Session readers still use a local `rel.startsWith("..")` prefix test for "inside the sessions
  root" (`codex-session.ts` `within`, `reasonix-session.ts`, `qodercn-session.ts`, `qoder-session.ts`,
  `droid-session.ts`, `devin-session.ts`, `janus-session.ts`, `omp-session.ts`). Same `..cache`
  weakness as `inside()` had; a project/session folder named `..something` is the only case, and
  these readers have many platform-specific tests, so they were not touched this round.
- Case-insensitive file identity across agents: `buildFiles`, `buildOverlaps`, `buildProjects`,
  `buildCompareAgents`, `buildCompareFolders` key files by the spelling as written (`\` → `/`
  only). On macOS/Windows two spellings of one file (`SRC/App.ts`, `src/app.ts`) count separately.
  `commandFilesFor` in `session-list.ts` folds case only between edit paths and git. Changing the
  builders needs an `ignoreCase` option and deterministic tests; left for a follow-up.
- `matchesFile` basename matching stays case-sensitive on every OS (documented in README and the
  `file_history` tool description, tested as `A.TS` → false on all hosts).
- JSON-escaped Windows paths (`"C:\\Users\\ana\\x"` with doubled backslashes inside a raw string)
  are not matched by `scrub`; parsed transcript values and command lines hold single backslashes.

## Gates (from the cache copy `~/.cache/vibe-r13/r39-atlas-qa-windows`)

- Typecheck: clean (`bun run typecheck` in `backend`, `tsc --noEmit`).
- Build: ok (`bun run --cwd backend build`: 346 modules, `dist/index.js` 3.77 MB, UI copied from
  the main checkout's `frontend/dist/index.html`).
- Tests (full, `heavy.sh atlas`, `VIBE_ATLAS_REQUIRE_SYMLINKS=1 bun test --timeout 60000`):
  **2186 pass, 2 skip, 1 fail** across 115 files (2189 tests, 31,428 expect calls, 335.9 s).
  The one fail is `setup-write.test.ts` ("the built CLI: Continue's block file …") timing out
  because `heavy.sh` paused the job when the 1-minute load exceeded 120 (load 129; wall time
  146.6 s for a 30 s test). The same file alone: **234 pass, 0 fail** (9.3 s). A first run hit
  the same pause artifact in another `setup-write` test (60 s timeout) and also passed alone.
- Focused run of the six touched files (`recap-export`, `activity-file-history`,
  `session-recap`, `activity-commands`, `doctor`, `activity-compare-folders`): **143 pass,
  0 fail** (1320 expect calls).
- No Windows machine here: the Windows-specific behavior is covered by feeding Windows paths
  (`C:\...`, `C:/...`, `\\srv\share`, `~\...`) through the pure functions and `path.win32` on
  macOS; Windows CI runs the same tests.
