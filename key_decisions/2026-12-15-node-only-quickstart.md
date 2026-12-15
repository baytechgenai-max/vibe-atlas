# The from-clone quick start builds with Node and npm, not bun

Status: **Built (2026-12-15, Claude for the owner); pending owner review.** Branch `fix/audit-gaps`, PR #12.
Context: an independent audit found that the pre-release quick start (run from a clone) needed bun,
an extra install most Node users do not have. Log: `logs/2026-12-15-audit-gaps.md`.

## Call

- `npm install` then `npm run build:node` builds the server with esbuild instead of `bun build`:
  the same single-file ESM bundle (`backend/dist/index.js`, every dependency inlined, Node target,
  shebang) with the UI copied next to it. The frontend was already a plain `vite build`.
- esbuild is an explicit backend devDependency (`^0.25.12`, the version vite already installs), so
  the script does not lean on a transitive package. `bun.lock` gains one line.
- The README quick start uses the npm lines; the CI `quickstart` job no longer installs bun, so it
  proves the no-bun path on every pull request.
- bun stays the contributor and release toolchain: `bun run build`, `bun run test` (it uses
  `bun:test`), the main CI jobs, the release workflow and `pack-check.mjs` are unchanged.

## Why not more

- Moving the test suite off `bun:test` is a large rewrite with no user benefit; users do not run it.
- No `package-lock.json`: a second lockfile drifts from `bun.lock`. The cost is that the npm path
  resolves the newest semver-compatible dependencies (the UI bundle came out 296 KB vs 309 KB).
  `package-lock.json` is git-ignored. When 0.1.0 is on npm, users install the published bundle and
  this path only matters for people hacking on a clone.

## Evidence

- Fresh copy, bun removed from PATH, Node 20.19.4 / npm 10.8.2: `quickstart-check.mjs` passed
  (3 README commands; the printed link serves the map and refuses a request without the token;
  stdio `initialize` and `tools/list` list all five tools).
- The full suite against the esbuild bundle: 620 pass, 1 skip, 0 fail.
