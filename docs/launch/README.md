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

Shared facts every post may use (verified 2026-12-15 against `main` at `64e5ad8`, CI run
49372319811; source in brackets):

- Live demo, no install: https://vibe-atlas.pages.dev/ (deployed 2026-12-15; the real view
  replaying a scripted session on `sst/opencode`; nothing leaves the page).
- Quick start: `npx -y vibe-atlas open .` works **only after the 0.1.0 npm release**; the name is
  not registered on npm yet (404), so no post may show it as runnable before then. Until then:
  from a clone, `bun install && bun run build && node backend/dist/index.js open .`.
- Live mode: `vibe-atlas open` pulses each file that changes on disk, with no help from the agent
  (merged into `main`, 2026-12-15).
- MCP: `show_atlas`, `highlight_files`, `get_hotspots`. Replies stay small: 200 highlights cost
  about 714 tokens instead of about 21.5k (estimated as bytes ÷ 3, not a tokenizer;
  `backend/tests/token-budget.test.ts`).
- Speed: a 20,000-file repository scans in about 0.3 s warm; `facebook/react` (7,284 files) in
  about 0.5 s (STATUS.md).
- The UI is one file of about 310 KB (about 90 KB gzip; `bun run build`: 315.80 kB, gzip
  89.76 kB) with nothing loaded from the network. The browser view binds to 127.0.0.1 and needs a
  per-process token.
- Tests: CI run 49372319811 (`main`, `64e5ad8`): Ubuntu Node 20 and 24 558 pass / 1 skip;
  Windows (Node 24) 547 pass / 12 skip; the quick start followed on a fresh Ubuntu runner. Browser
  and inline-host checks run on macOS only.
- Windows: the full unit and end-to-end suite passes in CI on `windows-latest`; the browser checks,
  the inline-host checks, the release rehearsal and a real Windows desktop have not been run.
- MIT license. No telemetry.

Do not claim (not verified yet):

- that the MCP server or the hook ran inside Claude Code, Cursor or Codex, or that the inline view
  rendered in Claude Desktop, ChatGPT or VS Code. Every inline check ran in our own AppBridge test
  host (`infra/host-check`). OK to say: the hero clip shows live mode beside a Claude Code
  subagent editing files; the MCP App is built for hosts like Claude and VS Code and so far tested
  in our own test host.
- that it is tested on Windows beyond the CI test suite (see above);
- that the inline view works in `dsh`;
- that `npx -y vibe-atlas` or `dsh plugin add dsh-vibe-atlas` works today (not on npm yet).

Once the D4 real-host run is done, update this list with what rendered.
