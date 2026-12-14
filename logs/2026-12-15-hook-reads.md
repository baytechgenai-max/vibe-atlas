# 2026-12-15: what the agent reads, on the live map (Claude Code hook)

Branch `feat/hook-reads`. Agent: `atlas-hook` (Claude, a Claude Code subagent).
Decision record: `key_decisions/2026-12-15-hook-reads.md`.

## Problem

Live mode watches the disk, so a viewer sees only writes. Half of watching an agent work is
seeing what it reads and searches; the scripted web demo shows that (blue "Reading:" marks), a
real session did not.

## What changed

- **Hook** (`code/claude-hook/vibe-atlas-hook.mjs`, still opt-in, still one dependency-free
  file): also handles `Read`, `NotebookRead`, `Grep`, `Glob`, `LS` from `PostToolUse`.
  `targets()` turns a payload into a tool and paths (the read file; the files a search returned,
  from `tool_response.filenames` or a plain-text list, at most 16, existing only; else the searched
  folder or file; the `LS` folder). Paths are grouped by the map whose root holds them, one
  `POST /api/tool` per map. Exit 0, no output, 800 ms limit, as before. `findState` now starts at
  the path itself, so a search of the root folder finds its map.
- **Companion** (`backend/src/companion.ts`): `POST /api/tool` takes several `file` parameters
  (at most 24); read tools go to `store.noteRead`, write tools to `noteTool` as before. Token,
  Host check, absolute paths and root containment unchanged.
- **Store** (`backend/src/store.ts`): `noteRead()` keeps the newest 24 reads for 10 s; they ride
  the highlight list as `{ kind: "reading", note: <tool>, live: true }` and wake held polls.
  `summarize` leaves `live` highlights out of tool replies (`insights.ts`).
- **View** (`controller.ts`, `overlay.ts`): a `live` highlight fades like a write pulse (6 s, on
  the view's clock); it does not schedule a map refresh and does not force a reload when its file
  is not drawn. Bundle 315,799 → 315,867 bytes (+68).
- **Docs**: `docs/live-mode.md` "Claude Code hook (optional)" with the project-level
  `.claude/settings.json` snippet (`node "$CLAUDE_PROJECT_DIR"/.claude/hooks/vibe-atlas-hook.mjs`,
  timeout 2), `code/claude-hook/README.md` rewritten, one README bullet.

## Bug avoided on the way

The first draft of `pruneLive` collected expired reads into the same list it then deleted from the
write pulses, so a read expiring would have removed a still-live write pulse on the same file.
Split before it ran; `claude-hook-reads.test.ts` "a read expiring leaves a live change pulse on
the same file alone" pins it.

A second one, found in review after the first push: a `Grep` of the whole repository with no
files listed names the root, which lights nothing but took one of the 24 read slots. The companion
now drops the root before `noteRead`; the endpoint test fills 24 slots, sends that Grep and
expects all 24 still lit (fails on the first push's code).

## Verification (macOS, run from a /tmp copy of the worktree)

- `bun run typecheck` clean; `bun run build` green.
- `bun test`: **578 pass, 1 skip, 0 fail** across 40 files (558 before; +20 in the new
  `backend/tests/claude-hook-reads.test.ts`):
  - `targets()` for each tool, relative and absolute results, the 16-file cap, plain-text results,
    fallbacks, 13 malformed or foreign payloads;
  - the real script (spawned with Node, JSON on stdin) against a recording stand-in companion:
    one POST per tool with the token, tool and files; paths outside the root dropped (absolute,
    `../` relative, mixed lists); 9 malformed stdin inputs send nothing; all exit 0 with no output;
  - the real script against the real companion and store: reads show as `reading` + `live` with
    the tool name; the model's summary lists only the agent's highlight; the endpoint refuses a
    wrong token (403) and relative or missing paths (400), ignores outside paths, unknown tools and the root itself;
  - never blocks: no companion, a stale address (nothing listening) and a companion that accepts
    the request and never answers: exit 0, silent, the last one at the 800 ms limit (< 2.5 s);
  - store: TTL, cap (30 reads → 24, newest kept), unknown tools ignored, a read wakes a held poll,
    agent highlight returns after a read on the same file expires;
  - view: a read fades and asks for no refresh; drawn in `#5b8cff` with a flash, gone after the
    fade; the agent's own `reading` highlight does not fade;
  - both documented `settings.json` snippets parse, their matcher covers all nine tools and not
    `Bash`, `WebFetch`, `Task`.
  - Mutation check: with `summarize` not skipping `live`, or the overlay not fading `live`, two of
    these tests fail.
- Browser (own headless Chrome, CDP 9471): `ui-check-live.mjs` **36/36** (was 32; new: Read and
  Grep chips "Reading: b.ts — Read", "… — Grep", 104 ms from the first hook run to the legend;
  17,484 overlay pixels in the reading blue; faded 6.07 s after; gone from the legend after the
  server TTL; no console errors). Map 15/15, views 45/45 (axe 0), states 30/30, interaction +
  phone 34/34.
- CI on draft PR #7 (run 49376832485, `83a2b62`): Ubuntu Node 20 and 24 **578 pass, 1 skip**;
  Windows **567 pass, 12 skip**; quickstart pass; all green. The first run failed on Windows only:
  the docs-snippet test read the Markdown with CRLF line endings (checkout); the test now
  normalizes them. Every hook test (spawned script, real companion, hung companion) passed there.
- Hook cost, 15 runs each, Node 24, load average about 27: **41 ms** median with a map open
  (Grep, one request), 39 ms with none; `node -e 0` alone is 23 ms.

## Not verified

- No real Claude Code session (by instruction): payloads are synthetic, shaped after the
  documented hook input. `tool_response` per tool is not documented; `filenames` comes from the
  CLI's own schema text. A different shape degrades to the searched folder.
- `LS` and `NotebookRead` may not exist in current Claude Code releases; listing them costs nothing.
