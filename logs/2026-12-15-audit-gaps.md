# 2026-12-15 — audit gaps: web demo intro, Node-only quick start

Branch `fix/audit-gaps`, PR #12 (draft). Agent `gap-atlas`.

## 1. The web demo now says what it is

The audit: a first-time visitor to https://vibe-atlas.pages.dev/ saw an unlabeled treemap and a
"REPLAY Read ..." toast; the hook was only in `<title>`.

- `infra/scripts/build-web-demo.mjs` inserts a strip before the view: the hook ("Watch your AI agent
  work on a live map of your codebase."), what the page shows ("a scripted agent session on
  sst/opencode: files light up as the agent reads and edits them") and a "Get it" line. Unpublished
  it says "not on npm yet. It runs from source today; the public repository is coming soon."; with
  `--repo-url` it links the repo; only `--npm-published` shows `npx -y vibe-atlas open .` (with Copy).
- The strip uses the view's own theme variables, so it follows `theme=light|dark` and the system
  setting. The page becomes a flex column (strip, then `#app` filling the rest); closing the strip
  (x, remembered in localStorage when storage works) gives the map the room. On phones the
  "Hover, click and zoom" tip is dropped to keep it at about 120 px.
- The map bundle is unchanged (the existing "runs the real built view, unmodified" test passes).
  CSP unchanged.

Checks:
- `web-demo-check.mjs` +3: hook on screen, inside the viewport and not covered (the element at the
  centre of its first line is the hook); the "Get it" line; closing the strip grows `#app`
  (716 -> 800 px at 1280x800, 693 -> 844 px at 390x844).
- Local build: 17/17 at 1280x800 (system, dark, light) and 390x844 (dark, light). Old build: 14/17
  (the three new checks fail). `web-demo.test.ts` 14/14; the new test fails on the old script.
- Screenshots: `/tmp/ga/shots/shot-desktop*.png`, `/tmp/ga/shots/shot-phone-{dark,light}.png`.

Deploy: not done. `deploy_pages.sh` failed ("project vibe-atlas was not created": wrangler cannot
list projects, the Cloudflare login for the deploy account is broken, per the lead). The live site
still serves the old build: 200, title "Vibe Atlas — watch your AI agent work ...", and the check
against it is 14/17 (the three new checks fail, as expected). Built folder kept in
`infra/web-demo/dist/` in the worktree (git-ignored) and `/tmp/ga/vibe-atlas-web-demo-dist/`.
To ship: `deploy_pages.sh <that folder> vibe-atlas`, then
`node infra/scripts/web-demo-check.mjs --url https://vibe-atlas.pages.dev/` must say 17/17.

## 2. The quick start no longer needs bun

See `key_decisions/2026-12-15-node-only-quickstart.md`. `npm run build:node` = `vite build` for the
UI, then `backend/scripts/build-node.mjs` (esbuild, ESM, Node 20 target, a `createRequire` banner so
the bundled CommonJS dependencies can `require` Node built-ins, as bun's bundler does).

- Fresh copy, no bun on PATH, Node 20.19.4: `node infra/scripts/quickstart-check.mjs` passed.
- Suite against the esbuild bundle: 620 pass, 1 skip, 0 fail.
- Gate with the bun build: typecheck clean; 620 pass, 1 skip, 0 fail across 43 files (+1 test);
  pack-check 21/21. Load average was 30-40 during the runs.
