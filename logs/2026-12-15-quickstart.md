# 2026-12-15 — README quick start followed on a clean machine (D4 launch gate)

Agent `quickstart`, branch `ci/quickstart`, draft PR https://github.com/baytechgenai-max/vibe-atlas/pull/5.
Closes the D4 item "README quick start followed from a clean machine" of
`vibe_mcp_apps/decision_logs/2026-12-12-portfolio-launch-strategy.md`.

## What was added

- `infra/scripts/quickstart-check.mjs` (how it works below).
- A `quickstart` job in `.github/workflows/ci.yml` and in the `infra/github/workflows/ci.yml` copy:
  latest bun (what a new user installs), Node 20, `node infra/scripts/quickstart-check.mjs`.
- README: the pre-release note became a runnable from-clone block, marked `<!-- quickstart -->`.

What the job runs, from the README: `bun install`, `bun run build`, then
`node backend/dist/index.js open .` (left running). Checks:

1. The printed `127.0.0.1` link answers 200 with title "Vibe Atlas"; the same URL without the token
   is refused (the README says the page requires the token from the link).
2. The README's Claude Code line `claude mcp add vibe-atlas -- npx -y vibe-atlas --stdio`, with
   `npx -y vibe-atlas` replaced by `node backend/dist/index.js` as the pre-release note says, starts
   a server that answers initialize and tools/list (`show_atlas`, `highlight_files`,
   `get_hotspots`, plus the two view-only tools), and `get_hotspots` returns text.

## Results

First CI run on the PR (run 49367717647): `quickstart` passed in 21 s (3 README commands, 2 checks);
`test (ubuntu, Node 20)`, `test (ubuntu, Node 24)` and `windows` passed too. Locally the full run
could not be repeated: `bun run build` hangs with no output on this machine (load average 32, other
sessions' builds); CI is the clean machine anyway.

Second run, after the runner update and this log: all jobs green again (quickstart 20 s, test Node 20 and 24, windows).

## README bugs found

- The Quick start said "Requires Node 20+ and `git`", but the only path that works today (from a
  clone) needs bun to build. Fixed: the from-clone block names bun 1.3 or newer.
- The from-clone instructions were a sentence inside a quote ("run `bun install && bun run build`
  in it, then replace ..."), not commands a reader can copy or CI can run. Fixed: a code block,
  with a line saying the last command maps the clone itself and to give it the project path.

No command failed when followed literally on the fresh runner.

## How the check works

The commands come from the README, so the docs and CI cannot drift. The check script runs every
fenced code block that follows a `<!-- quickstart -->` line, line by line, in order, from the
repository root of a fresh checkout on a fresh `ubuntu-latest` runner, with the oldest supported
Node (20) and nothing cached:

- blank and `#` lines are skipped, and so is a `git clone` line (the checkout is the clone);
- commands the script lists as long-running (servers) start in the background, as in their own
  terminal; the script waits for the line that says each is ready (120 s at most) and stops the
  whole process group at the end (SIGTERM, SIGKILL after 5 s);
- every other command must exit 0 within 10 minutes; a missing marker, a server that exits early or
  a missing ready line fails the job.

Then it checks the result the way the README describes it, using the repository's own MCP SDK
(`@modelcontextprotocol/client`, resolved from the workspace that depends on it).
`--list` prints the commands it would run. `QUICKSTART_SKIP=<regex>` skips matching commands for a
local run on a machine that is already set up (used for the local runs below, never in CI).

The runner part of the script is identical in all four products (Vibe Atlas, TripCanvas,
FounderKit, Baton); only the README-specific part at the top differs.

## Limits

- The `npx <package>` lines cannot run until the packages are on npm; the job runs the documented
  from-checkout path instead. When the package is published, move the marker to the npx block.
- Ubuntu only. macOS and Windows runners are not used while the repositories are private.
- The job installs from the network, as a new user would, so a registry outage fails it.
