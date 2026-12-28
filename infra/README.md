# infra

- `docker/Dockerfile`: a two-stage image. Build from the project root:
  `docker build -f infra/docker/Dockerfile -t vibe-atlas .` Then run it as a stdio MCP server over a
  read-only mount: `docker run -i --rm -v "$PWD:/workspace:ro" vibe-atlas`.
- `.github/workflows/ci.yml` (the enabled workflow; this repository is its own): typechecks, builds,
  runs the full test suite, the offline release rehearsal and the install straight from GitHub on
  Linux and macOS, on Node 20 and 24, and the same (except both Node versions: 24 only) on Windows;
  the README quick start and `mcp-app-check` (against the pinned TripCanvas checker) run on Ubuntu;
  every job is blocking.
- The release workflow is enabled at `.github/workflows/release.yml` (moved from here on
  2026-12-20). On a `v<version>` tag it runs every gate and publishes both packages with
  `npm publish --provenance`; its header lists the npm-side setup (first token, then trusted
  publisher, 2FA).
- `scripts/make-fixture.mjs`: regenerates `data/fixtures/mini-repo`.
- `scripts/release.sh`: installs, typechecks, builds, tests, runs the release rehearsal, and packs
  both npm packages. It never publishes. It exits non-zero while the `GITHUB-ORG-TBD` placeholder
  remains, and otherwise points at the release workflow.
- `scripts/pack-check.mjs`: the release rehearsal, offline. Packs both packages into a scratch
  directory, checks their contents, installs the server tarball with `npm install --offline`, talks
  MCP over stdio to the installed bin, and loads the dsh plugin against a stand-in MCP manager, then
  starts the exact command it registers. Run after `bun run build`.
- `scripts/record-demo.mjs`: records the README demo. Start the server with `--http`, start headless
  Chrome with `--remote-debugging-port=9336`, then run it with the browser-view URL and the MCP URL.
  It drives hover, highlight calls over MCP, the churn switch, and a zoom, and writes JPEG frames;
  assemble them with the `ffmpeg` command in the script's header.
- `web-demo/` and `scripts/build-web-demo.mjs`: the static web demo (live at
  https://vibe-atlas.pages.dev/). The page is the unmodified built view (`backend/dist/ui/atlas.html`)
  plus a small inline shim that answers its companion requests from an embedded snapshot of
  `anomalyco/opencode` (`data/samples/opencode.*.json`) and replays the scripted session in
  `web-demo/session.json` (pure logic in `web-demo/replay.mjs`). Its CSP sets `connect-src 'none'`.
  The page also shows the session's recap ("Before you trust it" and what changed, by area): the
  steps' `call`s are written as a Claude Code transcript (`web-demo/transcript.mjs`) and the real
  recap code runs on it at build time; the checklist is the section `recap --export` writes (its
  heading nested as an h3 under the recap's h2, so headings run h1 → h2 → h3). It
  opens by itself after the first loop, from the Recap buttons, or at once with `?recap=open`;
  opening by itself or from a link and closing from elsewhere are announced in `#demo-live`, and
  Escape closes it from anywhere (after any open view dialog).
  The comparison panel (`#demo-compare`, opened from the Compare buttons of the replay box and the
  intro, or at once with `?compare=open`; it never opens by itself, and one panel is open at a
  time) prints what the `compare_sessions` tool prints for the replayed session (B) and an earlier
  scripted attempt in `web-demo/compare.json` (A, not replayed on the map): both steps' `call`s
  are written as Claude Code transcripts and the real compare code
  (`backend/src/session-compare.ts`) runs on them at build time, the text cut at 25 items as the
  tool cuts it. The demo folder is no git repository, so files changed by commands are "not
  counted", as on any folder without git. The session's clock times read 09:00 and 08:45 local on
  the snapshot's commit day, so the printed text is the same wherever the page is built.
  The replay box also **steps through the session** (`#demo-steps`, a named group between the
  replay row and the command row): **Previous**, **Pause/Play**, **Next** and the label of the
  moment shown ("Moment 6 of 12 · 0:07.8 · Edit src/session/message-v2.ts", its `title` has the
  full text when the box truncates it). A moment is a distinct step time (`momentsOf` in
  `web-demo/replay.mjs`: the 16 steps are 12 moments; two steps at the same time are one, so every
  step changes the map). Stepping pauses the replay at that moment: the shim answers
  `/api/highlights` from it, so the map shows the files lit then, the caption says what the agent
  was doing and `#demo-live` announces "Paused at moment 6 of 12, 0:07.8: …"; the caption updates
  at once and the map at the view's next poll (the stepper nudges the poller, which eases to 8 s
  when highlights hold still, so within about 2 s). ArrowLeft/ArrowRight step and Home/End jump
  while focus is in the group; the ends stop through `aria-disabled` (the buttons stay focusable,
  so focus never drops to the body); Play resumes from the paused moment; `?moment=N` opens paused
  at moment N; `?replay=off` hides the stepper; the recap no longer opens by itself over a
  visitor who is stepping. On phones the stepper stays (the command row is hidden there), its
  buttons are 44 px and the label wraps under them; the arrows are CSS (`::before`/`::after`) so
  each button's visible text ("Previous", "Pause"/"Play", "Next") is part of its name.
  `node infra/scripts/build-web-demo.mjs` writes `web-demo/dist/` (`index.html`, `_headers`) and fails on
  any absolute local path (`web-demo/leaks.mjs`), an external resource, or a session that does not fit
  the snapshot; `backend/tests/web-demo.test.ts` pins all of it. Deploy the folder to Cloudflare Pages as is.
- `scripts/make-demo-snapshot.mjs --repo <clone of anomalyco/opencode>`: regenerates the demo snapshot from a
  fresh scratch clone at a pushed commit (so local edits and untracked files never reach it), with
  `root` set to the bare name and the first lines of each file the session touches.
- `scripts/web-demo-check.mjs (--serve infra/web-demo/dist | --url <deployed url>)`: starts its own
  headless Chrome and checks the demo: the map draws, the replay reaches the map and moves on, the
  caption follows, a file's embedded preview opens, the recap and the comparison panels open,
  swap and close on Escape, the stepper pauses the replay at a moment with the label, the live
  region, the caption and the map following (arrows, Home/End, the ends, Play, `?moment=9`,
  `?moment=12` and `?moment=0`/`99`/`abc` ignored, `?replay=off`), a phone keeps 44 px stepper
  buttons with no horizontal overflow (in light and in dark, the stepper text at 4.5:1), the
  comparison button toggles its panel closed, no console error or CSP violation; saves
  screenshots (`--shot`, `-recap.png`, `-compare.png`, `-stepper.png`).
- `scripts/web-demo-a11y.mjs --serve infra/web-demo/dist [--cdp port]`: accessibility and keyboard
  QA of the built demo (starts its own headless Chrome; `CHROME` overrides the binary). axe-core
  (WCAG 2.0/2.1/2.2 A+AA and best practices) in light, dark and on a 390×844 phone; heading order
  (h1, the recap's h2, then h3 sections only; the comparison's h2); the tab order with a visible
  focus ring on every stop; Escape closing the settings dialog, the details dialog (before an
  active filter), the recap and the comparison (after any view dialog on top of them), with focus
  returned to the opener, one panel at a time; roles and labels for the legend/filter bar,
  language chips, map, list, dialogs, recap and comparison; live-region announcements (map,
  language filter, panels opening from a link or closing from elsewhere); the search placeholder
  and theme colours at 4.5:1 in light and dark, and the comparison's report text; the stepper
  (named group, three labelled buttons, quiet label, `aria-disabled` at the ends reached by Tab,
  arrow keys, Home/End, Enter and Space on the buttons, `?moment=12` and ignored `?moment=99`/`0`/
  `abc`, each with a live-region announcement, 2 px focus rings, 4.5:1 label and buttons in light,
  dark and on a phone in both themes, axe in light, dark and on a phone); no console error or
  exception.
- `scripts/import-doc-check.mjs [--cli backend/dist/index.js] [--shot <dir>]`: the round-48
  documents end to end in headless Chrome: `compare-sessions --json` and `export --json` (a
  session and a folder's overview) written again with `vibe-atlas import <file.json> --html/--md`
  are byte-identical to the direct `--html`/`--md` files; each imported HTML page opened from
  disk (`file://`) has no script, event handler or embedded content, the strict CSP meta, exactly
  one request (the file itself), no console error, the report on screen, and fits 390×844.
- `scripts/ui-check.mjs`: drives the map in headless Chrome over the DevTools protocol. Start the
  page with `vibe-atlas open <dir>`, launch Chrome with `--remote-debugging-port=9333`, then run
  `node infra/scripts/ui-check.mjs "<the printed link>"`. It hovers, clicks, filters, zooms, and
  exits non-zero on a failed step or any console error.
- `scripts/ui-check-views.mjs`: the pluggable-UI pass. Same setup; switches treemap ↔ list, opens a
  list row, flips density, labels and theme in the settings popover, and checks
  `?ui=list&theme=dark&density=compact`. Also exits non-zero on failure. Run both after any
  `frontend/src` change.
- `scripts/host-check.mjs`: drives the minimal MCP Apps host with a real `AppBridge` handshake and
  asserts delivery, initialization, size reporting and zero console errors. Follow
  `host-check/README.md` to start the HTTP server and static host, launch Chrome with
  `--remote-debugging-port=9335`, then run it with the host URL; add `&strip_meta=1` to exercise the
  hosts that drop `_meta`. The single-view checks read `window.__atlas` and the host log.
  `&mode=parallel` runs two calls with different presets at once, one view each with its own
  `toolInfo.id`, and reads each sandboxed view's DOM through its own CDP session (Chrome puts
  sandboxed iframes in their own process) to prove each view applied only its own hint.
  `&mode=parallel&echo_id=1` also stamps the id on each result's `_meta`, like hosts that echo ids.
  `&mode=cadence` times the view's polls at the bridge (about 70 s): easing, snap-backs, the chip
  inside the iframe, and "not modified" replies, including the first poll after a pushed result.
- `scripts/ui-check-interaction.mjs`: hover dwell, micro tiles, canvas keyboard, live health and
  conditional polls, and a 390×844 touch phone. Needs the 720-file fixture from
  `scripts/ui-check-fixture.mjs <dir> 600`.
- `scripts/ui-check-states.mjs [cdp-port] [companion-port]`: first-run states in both views (empty
  folder, unreadable folder and files, a file cap, a missing path, no git, no commits). It builds
  its own scratch workspace and starts its own server; only Chrome must be running.
- `scripts/ui-check-a11y.mjs [cdp-port] [companion-port]`: accessibility, keyboard, long text,
  themes and empty states: the session bar and "Before you trust it" checklist (disclosures,
  keyboard pick keeps focus, Escape returns focus), axe in dark, light and on a 390×844 phone, an
  unbroken 60-character title and 100-character file name wrapping, the list view's ArrowLeft,
  a language-filter empty list, Alt+ArrowLeft in search, the settings dialog's focus, and the
  light-theme uncommitted dot. Round 40 adds the replay bar (a named region, the speed group, the
  slider's spoken clock time and touch, ArrowLeft/End/Enter/Exit with focus handed to Play), the
  Escape ladder with a filter active (the details dialog closes first, then the filter) and the
  language filter's live-region announcement. Builds its own scratch repo with two Claude Code
  sessions and starts its own `recap --open` server; only Chrome must be running.
- `scripts/poll-bytes.mjs <dir>`: bytes per idle poll over MCP and HTTP, with 0, 20 and 200
  highlights.
