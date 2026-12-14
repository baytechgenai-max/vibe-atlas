# 2026-12-15 — New-user pass (first run, as a newcomer)

Agent `atlas-newuser`, branch `ux/new-user`. Read only the README, then followed its from-clone
quick start in a fresh `gh repo clone` under `/tmp` (bun 1.3.14, Node 20.19.4, macOS, load
average 15–50). Pointed it at a fresh clone of `honojs/hono` (560 files, 113k lines) in a folder
named `hono repo` (a space in the path), a non-git copy of `hono/src/router`, an empty folder, a
missing path and a synthetic 50,000-file git repository. Opened the page in headless Chrome
(playwright-core, channel `chrome`, temporary profile) at 1440×900 and 390×844, took screenshots
at 200 ms, 1.5 s and 4 s after load, then acted as an agent: appended to `src/hono.ts`,
`src/context.ts`, `src/router.ts` and created `src/middleware/cors/agent-new.ts`, with screenshots
0.4 s, 1.5 s, 5.5 s and 11 s after the writes. Also ran the README's from-clone MCP line with the
official MCP SDK client over stdio.

## What worked

- Install and build from the clone: 0.1 s and 1.8 s (warm bun cache). `--help` is complete.
- `open "hono repo"`: link printed at once; the map was drawn in the first screenshot (200 ms).
  50,000 files: link after 0.19 s, ready line after 0.35 s, "Mapping the codebase…" then the map
  with a clear note bar ("draws the 4,000 largest files and leaves out 46,000 more ... --max-files").
- Edits: all four files pulsed in the 0.4 s screenshot, legend chips "Changed: hono.ts" and so on,
  the header counted "4 uncommitted"; the pulse faded to the corner flag by 5.5 s. In the 50k map
  the edited files are not drawn and their folders lit instead. Zero console errors in every run.
- A path with spaces works when quoted. Empty folder: a clear stage message. Non-git folder: map by
  size; Churn/Age explain there is no git.
- Ctrl+C exits 0 and frees the port. A stopped server shows "Reconnecting…" in the open tab.
- MCP over stdio (README from-clone form, cwd = the project): connected in 176 ms, 5 tools,
  `show_atlas` 262 ms with a clean summary and the browser link, `highlight_files` 4 ms,
  `../etc/passwd` refused with a readable error, `get_hotspots` sensible.

## Friction

| # | What | Where | Severity | Status |
|---|---|---|---|---|
| 1 | The quick start starts at `bun install`: nothing says to clone the repository and `cd` into it first | README Quick start | medium | **Fixed**: "Clone the repository, then run these from its root". A literal `git clone <url>` line waits for the public org name (the quickstart runner already skips `git clone` lines) |
| 2 | The ready message prints a link with `?t=...` and never says what it is; after a restart the old tab is dead and nothing says why | `open` output, README | medium | **Fixed**: `open` prints "Open the link in your browser. Its t= token is private to this run; a restart prints a new link." README says the same, plus Ctrl+C |
| 3 | A second `open` while one runs moves to a random port without a word; the newcomer keeps using the first tab | `open` output | medium | **Fixed**: "Port 4319 was in use (another vibe-atlas open?), so this one uses 53273." (`Companion.portTaken`, tested) |
| 4 | A missing path printed `vibe-atlas: ENOENT: no such file or directory, realpath '/tmp/x'` | CLI (`AtlasStore.create`) | medium | **Fixed**: "Directory not found: /tmp/x. Check the path; a relative one starts from the current directory." (tested for `scan` and `open`) |
| 5 | Legend said "+32 more languages" under a TypeScript-only folder, and "+26" on hono where 2 were hidden: it counted the scanner's whole language table, not the languages on the map | UI legend | medium (wrong fact on the first screen) | **Fixed**: counts languages present in the shown folder; "+1 more language" singular (`moreLanguages`, tested). Hono now says "+2 more languages" |
| 6 | `vibe-atlas help` failed with "unknown command help", exit 2 | CLI | low | **Fixed**: same as `--help` (tested) |
| 7 | Ctrl+C ended silently | `open` | low | **Fixed**: prints "Stopped." |
| 8 | `--help` did not say `open` defaults to the current directory, prints a private link, Ctrl+C stops it, nor the `--http` default port | CLI help | low | **Fixed** |
| 9 | From-clone MCP setup is given only for Claude Code; for Cursor, Codex and Claude Desktop the newcomer must rewrite the JSON/TOML from "replace npx" | README MCP section | medium | **Fixed**: one line with `"command": "node"` and the full `args`, and where the map link appears in a terminal agent |
| 10 | README promised one-click "explain / review / suggest tests" prompts in the detail panel; the browser view has none (chat hosts only) | README What you get | low | **Fixed**: "inside a chat host" |
| 11 | No hint in the page that the map is waiting for changes: a newcomer sees a static map and a green "Live" dot | UI first run | medium | README now says "until something changes, the map just sits there". **Recommended**: a one-line dismissible note in the existing note bar until the first pulse ("Live: files light up here as they change on disk"). **Done** later the same day, branch `ux/first-run-hint` ("Live: edits in this folder will light up here.", `logs/2026-12-15-first-run-hint.md`) |
| 12 | After a restart the old tab ends at "Live updates paused — Retry"; Retry can never work (403, new token). `source/http.ts` already throws "This link has expired. Reopen the link printed by vibe-atlas." but the poller dropped the error text | UI live chip / poller | medium | **Fixed**: the poller passes its last error with a pause; the existing note bar shows "Live updates paused. This link has expired. Reopen the link printed by vibe-atlas." (or "...is no longer running...") and the live region announces it; it clears on Retry (`pausedNote`, poller and chrome-plan tests; seen in Chrome after a real restart) |
| 13 | `pnpm-lock.yaml` is the biggest tile on hono (a red block about 1/8 of the map, top right); it draws the eye away from code | Map sizing | medium | **Recommended**: size lockfiles down (hotspots already exclude them) or fold them into a "lockfiles" tile; needs a design decision |
| 14 | Non-git folder: the header says nothing about git; Churn and Age look clickable until you click | UI header | low | **Fixed**: the stats line ends "· not a git repo" (tested) |
| 15 | `highlight_files` returns the whole `show_atlas` summary every call (~400 tokens a call; an agent calls it often) | MCP replies | low | **Recommended**: reply with the highlight list and the link only. **Done**, branch `ux/first-run-hint`: one file 82 tokens on this repo (was 325) |
| 16 | The quick start maps the clone itself (`open .`): the first map a newcomer sees is Vibe Atlas's own code | README | low | Kept (CI runs the block literally); the next sentence says to give your project's path. **Recommended** once on npm: lead with `npx -y vibe-atlas open .` in your project |
| 17 | Phone (390 px): the Live chip is a dot without a label | UI phone | low | As designed; noted |
| 18 | The ready line shows the real path (`/private/tmp/...` on macOS) | `open` output | cosmetic | Left |

## Evidence

Screenshots (not committed; in `/tmp` during the run): first-run at 200 ms / 4 s, edits at 0.4 /
1.5 / 5.5 / 11 s, non-git before and after the legend fix, 50k-file map, empty folder, list view,
phone, detail panel, old tab after a server restart. Gate from a `/tmp` copy of the branch: see
`logs/2026-12-15-new-user-pass.md`.
