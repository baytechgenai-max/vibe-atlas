# 2026-12-15 — New-user pass on the from-clone quick start

Agent `atlas-newuser`, branch `ux/new-user` (from `main` at `c457416`). Findings and the friction
table: `reviews/2026-12-15-new-user-pass.md`.

## What changed

- `backend/src/store.ts`: `AtlasStore.create` turns a missing root into "Directory not found: <path>.
  Check the path; a relative one starts from the current directory." (was Node's raw `ENOENT ...
  realpath`), and an unreadable one into the existing permission message.
- `backend/src/cli.ts`: `vibe-atlas help` = `--help`. Help says `open` defaults to the current
  directory, prints a private link and stops with Ctrl+C, and that `--http` defaults to port 3001.
- `backend/src/companion.ts`: `Companion.portTaken` (the preferred port, when it was in use) and
  `openHints()`, the lines `open` prints under its link: what the `t=` token is, and the port note.
- `backend/src/index.ts`: `open` prints those hints, and "Stopped." on Ctrl+C / SIGTERM.
- `frontend/src/components/legend.ts`: `moreLanguages()` counts languages present in the shown
  folder, not the scanner's language table ("+32 more languages" under a TypeScript-only folder).
- README: clone step in words before the quickstart block (block unchanged, still runnable), quote
  paths with spaces, the map waits for changes, Ctrl+C, the token and restarts, a second `open`,
  from-clone `command`/`args` for the JSON/TOML clients, panel prompts are chat-host only.

## Tests (each fails on `main`)

- `backend/tests/legend.test.ts` (new, 2 tests): one-language folder leaves nothing out; counts
  only present languages beyond the chips. On `main`: import fails.
- `backend/tests/cli.test.ts`: `help` and `help open` set `help`. On `main`: "unknown command help".
- `backend/tests/e2e.test.ts`: the built CLI's missing-path message for `scan` and `open` (no
  "ENOENT"); `help` prints the same as `--help`; the companion's port fallback reports `portTaken`
  and `openHints` names both ports, and the normal start has no port note but the token line.
  On `main`: `openHints` import fails.

## Gate (from a `/tmp` rsync copy of the branch, bun 1.3.14, Node 20.19.4, load average 45–51)

- `bun install --frozen-lockfile`, `bun run typecheck` clean, `bun run build` green (UI 308.5 KB).
- `bun test`: **602 pass, 1 skip, 0 fail**, 43 files (29.1 s).
- `node infra/scripts/quickstart-check.mjs`: 3 README commands and 2 checks passed.
- Manual: missing path, `help`, two `open`s on one folder (second prints the port note), Ctrl+C
  prints "Stopped.", non-git legend shows "TypeScript" only, hono "+2 more languages".

## Not done (recommendations in the review)

Expired-link reason in the paused chip, a first-run "waiting for changes" note, lockfile sizing,
"no git" in the stats line, a shorter `highlight_files` reply.
