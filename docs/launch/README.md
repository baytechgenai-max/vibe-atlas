# Launch kit

Drafts and checklists for the Vibe Atlas launch (decisions D2, D4 and D5 in the portfolio launch
strategy, 2026-12-12). **Nothing here has been posted.** The owner posts; every public post is a
draft to edit in your own voice.

| File | What it is |
|---|---|
| [checklist.md](checklist.md) | Launch-day checklist: the D4 gate, release steps, timing, MCP registries and awesome-lists with what each one requires |
| [owner-actions.md](owner-actions.md) | Everything only the owner can do, in order |
| [show-hn.md](show-hn.md) | Show HN title and first comment |
| [x-thread.md](x-thread.md) | X (Twitter) thread, also usable on Bluesky |
| [reddit.md](reddit.md) | Posts for r/ClaudeAI, r/cursor and r/LocalLLaMA |
| [demo-clip.md](demo-clip.md) | Shot list and script for the ≤15 s clip from a real session (D4 item 2) |

Shared facts every post may use (verified 2026-12-15 against `main` at `29d7ec5`, CI run
49380909734; refreshed 2026-12-27 against `main` at `184fecb` and CI run 52023422266, earlier the
same day at `2f35548` and CI run 52009267349 — tool list, Windows, bundle size and test counts;
source in brackets):

- Live demo, no install: https://vibe-atlas.pages.dev/ (deployed 2026-12-15; the real view
  replaying a scripted session on `anomalyco/opencode`, formerly `sst/opencode`, then showing its recap; nothing leaves the page).
- Quick start: `npx -y vibe-atlas open .` works **only after the 0.1.0 npm release**; the name is
  not registered on npm yet (404), so no post may show it as runnable before then. Until then:
  straight from GitHub with no clone, `npx -y github:baytechgenai-max/vibe-atlas#main open .` (Node 20+ and git; the
  repository is public, so the name cannot be claimed by anyone else; `... setup --write <agent> .` adds it to an agent), or
  from a clone, `npm ci && npm run build:node && node backend/dist/index.js open ../your-project` (Node 20+, no bun needed).
- Live mode: `vibe-atlas open` pulses each file that changes on disk, with no help from the agent
  (merged into `main`, 2026-12-15).
- MCP: fifteen model tools — `show_atlas`, `highlight_files`, `get_hotspots`, `session_recap`,
  `session_timeline`, `search_sessions`, `file_history`, `session_stats`, `session_digest`,
  `agent_overlaps`, `compare_folders`, `top_commands`, `compare_agents`, `activity_heatmap` and
  `projects` (plus the view's own two, `atlas_data` and `file_preview`, which `--no-app-tools`
  leaves out). Replies stay small: 200 highlights cost
  about 714 tokens instead of about 21.5k (estimated as bytes ÷ 3, not a tokenizer;
  `backend/tests/token-budget.test.ts`).
- Speed: a 20,000-file repository scans in about 0.3 s warm; `facebook/react` (7,284 files, an
  earlier clone) in about 0.5 s (STATUS.md). The fresh clone used for the demo clip on
  2026-12-15 (`7e9ed6e`) has 7,324 files (`logs/2026-12-15-visible-pulse.md`).
- The UI is one file of about 350 KB (Vite's report 2026-12-27: 343.7 kB, 98.4 kB gzip, the
  shipped `ui://` file 335.8 KB, round-41 build; earlier 343.68 kB / 98.43 kB and 335.6 KB at
  `2f35548`, 340.6 kB / 97.4 kB in CI on 2026-12-20, 352.8 kB / 100.9 kB with `build:node`) with
  nothing loaded from the network. The browser view binds to 127.0.0.1 and needs a
  per-process token.
- Tests: CI on `main` (2026-12-27, run 52023422266 at `184fecb`, 124 files, all green): Ubuntu and
  macOS on Node 20 and 24, 2,360 pass / 2 skip (Ubuntu) and 2,361 pass / 1 skip (macOS), and
  Windows (Node 24) 2,331 pass / 33 skip, 0 fail in each (2,362 tests on Ubuntu and macOS, 2,364
  on Windows); the quick start followed on a fresh Ubuntu runner; locally on macOS (2026-12-27,
  round-41 merged gate): 2,360 pass / 2 skip / 0 fail across 124 files (2,362 tests; 2,361 / 1
  with the built server). Browser and inline-host checks run on macOS only (the CI badge on the
  README shows the latest run).
- Windows: the full unit and end-to-end suite passes in CI on `windows-latest` (Node 24; 2,331
  pass / 33 skip, 0 fail), and so do the release rehearsal (`pack-check.mjs`, 21/21) and the
  install straight from GitHub (since 2026-12-20); the browser checks, the inline-host checks and
  a real Windows desktop have not been run.
- MIT license. No telemetry.

Do not claim (not verified yet):

- that the inline view rendered in Claude Desktop, ChatGPT or VS Code, or that Codex ran a model session
  with it. OK to say: Claude Code and the Cursor CLI ran it end to end (setup lines, the map opened, files
  marked while editing; `logs/2026-12-20-r6-first-run.md`); Codex started the server but no model
  session ran; the inline view is tested in our AppBridge host and a robot has run it in MCP Inspector and
  Open WebUI; not yet in Claude, ChatGPT or VS Code.
- that it is tested on Windows beyond the CI test suite (see above);
- that the inline view works in `dsh`;
- that `npx -y vibe-atlas` or `dsh plugin add dsh-vibe-atlas` works today (not on npm yet).

Once the D4 real-host run is done, update this list with what rendered.
