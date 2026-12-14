# 2026-12-15 — `--http` lock-down and claims-audit fixes

Agent `fix-atlas`, branch `docs/claims-fix`, draft PR #8. Input: `.lead/claims-audit-2026-12-15.md`
(sections 0 and 1, audited at `main` `64e5ad8`, CI run 49372319811).

## 1. `--http` security fix

**Problem (audit, flagged high).** `--http` did `app.use(cors())` (every origin, `*`) and put no
credentials on `/mcp`. Checked before changing anything: the MCP SDK's `createMcpExpressApp({ host:
"127.0.0.1" })` already rejects a non-localhost `Origin` (hostname only) and a foreign `Host`. So
a page on the internet was already refused, but **any page served from any port on localhost**
(a dev server, a local preview of untrusted HTML) could call `/mcp` from the user's browser, get
`Access-Control-Allow-Origin: *`, and read file previews and the map. The old e2e test even
asserted `*` for `Origin: http://127.0.0.1:9999`.

**Fix** (`backend/src/http-access.ts`, `cli.ts`, `index.ts`):

- `--allow-origin <origin>` (repeatable; or `VIBE_ATLAS_ALLOW_ORIGIN`, comma-separated). Exact
  `scheme://host[:port]`, normalized with `URL`. `*`, `null`, non-http(s), paths, queries and
  credentials are usage errors. Default: empty.
- Any request with an `Origin` header that is not on the list gets 403. Non-browser clients send no
  `Origin` and are not affected. The SDK gets `allowedOrigins` = the allowed hostnames (an empty
  list rejects every origin), so its own check stays as a second layer.
- CORS (the `cors` package) only for allowed origins, with explicit methods and headers
  (`Authorization`, `Mcp-Session-Id`, `Mcp-Protocol-Version`, …); never `*`.
- `--token <secret>` (or `VIBE_ATLAS_TOKEN`, ≥ 16 characters, no spaces): every non-preflight
  request needs `Authorization: Bearer <secret>`, compared with `timingSafeEqual`; otherwise 401
  with `WWW-Authenticate: Bearer`. Allowing any origin turns a token on: if none was given, 24
  random bytes (base64url) are generated and printed on the `token:` ready line. A token the user
  chose is not echoed (hosts keep server stderr in logs).
- The bind address is always `127.0.0.1` (no option to change it), so "token required when not
  loopback" reduces to "token required when an origin is allowed".
- SDK Host-header check (DNS rebinding) unchanged.
- stdio: `--allow-origin` / `--token` are usage errors there; the env vars are ignored.
- Ready lines now also print `browser origins: …` (or "none (--allow-origin to allow one)").
- `infra/host-check` takes `&token=`; its README starts the server with
  `--allow-origin http://127.0.0.1:4320`.

**Tests** (+13): `cli.test.ts` 6 (defaults, repeat/normalize/dedupe, env vs flags, refused values,
stdio refuses the flags and ignores the env, help lists the flags); `e2e.test.ts` 7 against the
built server: default refuses cross-origin preflight and POST (127.0.0.1:9999, localhost:5173,
https://evil.example: 403, no ACAO); foreign `Host` 403; allowed origin's preflight 204 with that
origin (not `*`) and `authorization` allowed; other origins (other port, other host spelling, https)
403; no / wrong / unprefixed token 401 with `WWW-Authenticate`; allowed origin + token 200 with
ACAO; real MCP client with the token lists 5 tools and previews a file; `--token` via env: 401
without, 200 with, not echoed, browser origin still 403. Against the old build the new e2e tests fail: the
default-refusal test fails (the old server answered 204 with `*`), and both token suites fail to
start (the old server rejects the new flags).

**Real browser.** Headless Chrome (own profile, CDP 9791), server `--allow-origin
http://127.0.0.1:4791`, harness on 4791 with `&token=`: single 6/6, `strip_meta` 6/6,
parallel + `echo_id` 11/11, bridge 13/13, bridge + `strip_meta` 13/13, cadence 16/16. Without the
token: 401 (readable by the page, CORS headers present). Same harness from 127.0.0.1:4792 with
the right token: Chrome blocks it ("No 'Access-Control-Allow-Origin' header").

## 2. Claims fixes (docs)

| Audit item | Change |
|---|---|
| `npx -y vibe-atlas` in README configs | "Not on npm yet" box above the configs with a runnable `claude mcp add … -- node /path/to/vibe-atlas/backend/dist/index.js --stdio`; each config heading says "(after the 0.1.0 npm release)"; `--http` and `scan` lines use the from-clone command. The quickstart CI check's `claude mcp add … npx` line and "replace …" sentence kept |
| `dsh plugin add dsh-vibe-atlas` (README, plugin README) | Marked after the release; from a clone: `dsh plugin --profile web add ./code/dsh-plugin` (the form `code/README.md` already used) plus the node `command`/`args` patch |
| "published as `dsh-vibe-atlas`" | "to be published" (README tree, `code/README.md`) |
| `backend/README.md` (ships in the tarball) | Not-on-npm note; commands as `node <clone>/backend/dist/index.js`; npx after the release |
| `docs/live-mode.md:14`, `code/claude-hook/README.md:31` | Fixed by `atlas-hook` on `feat/hook-reads` (4ce48e5), to avoid a conflict; now on main |
| GIF and social preview show the npx Copy line | Re-made from the current demo build: `web-demo-check.mjs --record` (15/15) → 143 frames → 960 px GIF, 1.53 MB; social preview a 1280×640 screenshot (14/14). Both show "not on npm yet" |
| "answers `GET` only" | `GET` plus one token- and Host-checked `POST /api/tool` (README, SECURITY.md) |
| "Windows is untested" (README, show-hn) | CI facts: full suite green on `windows-latest`; browser, inline-host, release checks and a real desktop not run |
| "Node 20, 22, and 25" | Node 20 and 24 in CI, 22 locally |
| "Everything below runs on macOS" | Adds the CI OS list |
| Docker row | "last built 2026-12-11, before live mode" |
| 309 KB / 87 KB | about 310 KB / about 90 KB gzip (build: 315.87 kB / 89.81 kB after the merge) |
| Web demo "rebuilt (not deployed)" | "rebuilt and deployed" (STATUS) |
| checklist B1 / `LIVE-MODE-SECTION` | Ticked |
| launch-plan.md | Marked superseded by `docs/launch/` |
| x-thread "renders inline" | "built as an MCP App …; so far tested only in our own test host" |
| "When Claude Code, Cursor or Codex touches one" | "When your agent (Claude Code, Cursor, Codex…) changes one" |
| "Do not claim … run inside Claude Code" | Reworded as the audit suggested (OK to say the hero clip shows live mode beside a Claude Code subagent) |
| React 7,284 vs 7,325 | "(an earlier clone)" |
| dsh 0.2.2-rc.5 / 0.2.3-alpha.3 | "(2026-12-05, from a dsh checkout; not rerun since)" |
| "Claude, ChatGPT and VS Code have announced it" | Dropped (not checked); now "tested only in our own host" |
| Token estimates | "(estimated)" in drafts; launch README says bytes ÷ 3 |
| `backend/README`, plugin README, `infra/host-check/README`, `docs/architecture.md` real-host wording | Tested only in our harness |

Launch drafts (`show-hn.md`, `x-thread.md`, `reddit.md`) start with a "Before posting" note, and
every npx line carries a visible **[after the 0.1.0 npm release]** marker the owner deletes after
the release. X posts re-counted: all under 280 characters. Owner actions and checklist A4 now say
to reserve both npm names before the repository goes public.

Left as is (audit marked them V or U-by-design): "file events on Windows" wording, "any agent",
hook labels (never claimed as tested in Claude Code), `<org>` placeholders (owner fills at
go-public), the reddit "How Claude helped" TODO(owner).

## Gate

Local, from a `/tmp` copy (bun under `~/Documents` hangs on a pending macOS prompt; commits made
in the worktree):

- Before merging `main`: typecheck clean; build 315.80 kB / gzip 89.76 kB; **571 pass, 1 skip,
  0 fail** across 39 files.
- After merging `main` (with `feat/hook-reads`): typecheck clean; build 315.87 kB / gzip
  89.81 kB; **591 pass, 1 skip, 0 fail** across 40 files.

CI on PR #8: run 49378745549 (`8314f91`) all green; run 49379366361 (`659ccb9`, merged with
`main`): Ubuntu Node 20 and 24 591 pass / 1 skip with pack-check 20/20, Windows 580 pass /
12 skip, quickstart "3 README commands and 2 checks passed", all green.

Not run: the companion browser suites (`ui-check*.mjs`); this branch does not change the
companion or the view. The live demo was not redeployed (only the GIF and PNG were re-made from
a local build of the same page).
