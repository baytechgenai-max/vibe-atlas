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

Shared facts every post may use (all verified; source in brackets):

- Live demo, no install: https://vibe-atlas.pages.dev/ (deployed 2026-12-15; the real view
  replaying a scripted session on `sst/opencode`; nothing leaves the page).
- Quick start: `npx -y vibe-atlas open .` (works once 0.1.0 is on npm).
- Live mode: `vibe-atlas open` pulses each file that changes on disk, with no help from the agent
  (`feat/live-mode`, 2026-12-15).
- MCP: `show_atlas`, `highlight_files`, `get_hotspots`. Replies stay small: 200 highlights cost
  about 714 tokens instead of about 21.5k (token-budget test).
- Speed: a 20,000-file repository scans in about 0.3 s warm; `facebook/react` (7,284 files) in
  about 0.5 s (STATUS.md).
- The UI is one 309 KB file (87 KB gzip) with nothing loaded from the network. The browser view
  binds to 127.0.0.1 and needs a per-process token.
- MIT license. No telemetry.

Do not claim (not verified yet): that it was run inside Claude Code, Cursor, Codex, Claude
Desktop, ChatGPT or VS Code; that it works on Windows; that the inline view works in `dsh`.
Once the D4 real-host run is done, update this list with what rendered.
