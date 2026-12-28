# Round 48 — the web demo steps through the session's moments (2026-12-28, branch `r48/atlas-interactive`)

Task: one high-value interactive workflow a visitor can actually use in the static web demo
(`infra/web-demo/`, `infra/scripts/build-web-demo.mjs`), in the repo's style. Read first: the demo
(`replay.mjs`, `session.json`, `compare.json`), its checks (`web-demo-check.mjs` 33/33,
`web-demo-a11y.mjs` 66/66, `backend/tests/web-demo.test.ts` 29/29), the round-47 log and the
view's poller (`frontend/src/app/poll.ts`, `poll-policy.ts`).

## What was missing

- The replay ran on its own: a visitor could watch the 22 s loop, or open the recap and the
  comparison, but could not stop on a moment ("here is when the test fails") and look at the map
  as it was then. Round 47's log named it as a limit: "there is no session picker in the demo".
- `replay.mjs` had `highlightsAt` only: no notion of the session's distinct moments to step to.

## What changed

- **`infra/web-demo/replay.mjs`**: `momentsOf(session)` — the session's distinct step times, in
  order: steps that share a time are one moment (the map changes once, and the pill names what
  happened); each moment carries `at`, the indices of its steps and the caption shown after them
  (a step without a caption keeps the one before; the first falls back to the idle caption).
  `momentAt(moments, elapsedMs)` — the moment showing at a time, or -1 before the first. Pure,
  no DOM: they run in the page (inlined by the build) and under `bun test`. The demo session's 16
  steps fold into 12 moments (300, 1800, 3300, 4800, 6300, 7800, 9300, 10800, 12300, 13800,
  15300, 16800 ms) and every moment changes the map (no two show the same highlights).
- **`infra/scripts/build-web-demo.mjs`**:
  - The replay box gets the stepper row `#demo-steps` (`role=group`, "Step through the session"),
    between the replay row and the command row: **Previous**, **Pause/Play**, **Next** and the
    moment's label (`<span id="demo-step-label" aria-live="off">Moment 6 of 12 · 0:07.8 · Edit
    src/session/message-v2.ts</span>`, with a `title` carrying the full text when the box
    truncates it; the first moment's label is rendered at build time). The arrows are CSS
    (`::before` on Previous, `::after` on Next), so each button's visible text ("Previous",
    "Pause"/"Play", "Next") is a token of its `aria-label` ("Previous moment", "Pause the
    replay" / "Play the replay", "Next moment") — axe's `label-content-name-mismatch` otherwise
    fails a visible "Prev" under "Previous moment".
  - Behaviour (inline chrome script): `paused` / `frozenAt` / `seekMs`. `state()` answers from
    `highlightsAt(data.session, seekMs, startedAt)` while paused, so the `/api/highlights` shim
    (and the view's next poll) shows the files lit at that moment. Stepping calls `freeze(i)`:
    pauses at moment `i`, updates the caption at once (`show(...)`), the label, the buttons'
    `aria-disabled` and announces in `#demo-live` ("Paused at moment 6 of 12, 0:07.8: Edit
    src/session/message-v2.ts." — a trailing full stop in the caption is not doubled). Play
    resumes in place: `t0 = performance.now() - seekMs` ("Replay resumed.").
  - Keyboard: ArrowLeft / ArrowRight step and Home / End jump while focus is in the group;
    Space/Enter on the buttons are the buttons' own. The ends stop via `aria-disabled` (not
    `disabled`), so the button stays focusable and focus never drops to the body; Enter or a
    click on a stopped button does nothing. In live mode both buttons stay enabled: Next pauses
    at the next moment (or at the last one if the replay is already there).
  - The view polls every 2 s while highlights move and eases to 8 s once they hold still
    (`pollPolicy`: 2 s -> 4 s -> 8 s); any pointer or key activity snaps it back. The stepper
    dispatches a pointer move on each step (`nudgeView`), so a step is on the map within about
    2 s (a real click or key press already does this; the dispatch covers scripted clicks and
    `?moment=N`).
  - `?moment=N` (1..moments.length) opens paused at moment N and announces it; `?replay=off`
    hides the stepper (`.demo-row.demo-steps[hidden] { display: none; }` — `.demo-row` is flex, so
    the `hidden` attribute alone would not hide it); the recap's auto-open timer checks
    `!paused`, so it never opens over a visitor who is stepping.
  - Phones (≤520 px): the command row is still hidden, the stepper row is shown
    (`.demo-row.demo-steps { display: flex; }`), its three buttons are 44 px, and the label wraps
    onto its own line (`flex-basis: 100%`) with an ellipsis if still too long.
  - Intro strip and meta description mention that the visitor can pause or step through the
    session's moments.
- **`backend/tests/web-demo.test.ts`** (+6 = 35, 398 `expect()` calls): `momentsOf` on the demo
  session (12 times, steps in order and in one moment each, captions match `highlightsAt`,
  every moment changes the map), `momentsOf` caption inheritance on a synthetic session,
  `momentAt` boundaries (-1 before the first, 6299 -> 3, 6300 -> 4, last for anything after,
  empty list), the built stepper markup and styles (group, buttons, label with `title`, no
  headings added, no local path), the pause/resume logic strings (frozen `state()`, `freeze`,
  `resumeReplay`, `say(...)`, `aria-disabled` at the ends, keydown handler, poller nudge, recap
  auto-open `!paused`, `?moment=`, `?replay=off` hides, label and live formats), and a build
  with a captionless first step whose label falls back to the idle caption.
- **`infra/scripts/web-demo-check.mjs`** (+18 = 51): Next while live pauses at the next moment
  with the label, the live region and the caption; saves `-stepper.png`; `?moment=9` opens
  paused at the failing-test moment, announces it and keeps the recap closed; the map shows the
  "bun test: 1 failing" moment and follows to "off-by-one in the threshold" (next) and to "bun
  test: all passing" (last); ArrowRight / ArrowLeft keep focus; End and Home reach the ends,
  where Next / Prev say `aria-disabled` and Arrow/click change nothing; Play resumes
  ("Replay resumed.", button says Pause); `?replay=off` hides the stepper; on a 390×844 phone
  the stepper stays in the box with 44 px buttons, its label on its own line, no horizontal
  overflow, and tapping Next steps a moment.
- **`infra/scripts/web-demo-a11y.mjs`** (+14 = 80, total 80): section G (`?theme=light&moment=9`):
  named group, three labelled buttons whose visible text is in the name, quiet label, live
  region says where it is paused; axe at 0 serious/critical with the stepper paused; real
  ArrowRight / ArrowLeft and Home / End with focus kept; the ends stop (Enter on the
  `aria-disabled` button is a no-op); Enter on Play resumes and Enter on Pause pauses again;
  Compare → close → Prev → Pause/Play → Next tab order with 2 px rings; label, button and
  disabled-button contrast 15.96 / 9.67 / 8.95:1 on the replay box. Dark (`?theme=dark&moment=10`):
  axe clean and paused at moment 10. Phone 390×844 (`?theme=light&moment=6`): three 44 px
  buttons, label on its own line, no horizontal overflow, axe clean.
- **Docs**: `infra/README.md` (the stepper, the two check scripts), `README.md` (live-demo
  bullet, web demo paragraph, Verification rows: Accessibility QA round 48 and Web demo,
  Development list), `docs/launch/README.md` (shared facts: the repo's build has the stepper;
  the live page after a redeploy), STATUS (`Updated:` line, at-a-glance Build / Unit / Browser
  rows, the Web demo row, the round-48 row, the iteration log entry).

## Findings

- **Axe `label-content-name-mismatch`** (serious, WCAG 2.5.3) checks the visible text as
  tokens against the accessible name: visible "Prev" under `aria-label="Previous moment"` fails
  ("prev" is not a token of "previous moment"); visible "Previous" passes. The arrow glyphs
  ("◀ Prev") also failed. CSS-drawn arrows keep the glyphs out of the text.
- **`hidden` did not hide the stepper**: `.demo-row { display: flex }` outranks the browser's
  `[hidden]` rule; `?replay=off` needed `.demo-row.demo-steps[hidden] { display: none; }`.
- **Next went dead at the last moment in live mode**: `aria-disabled` was set from the live
  moment, so a visitor watching the end of the loop could not press Next to pause there. Now
  the ends are only disabled while paused (`paused && i <= 0`, `paused && i >= length - 1`).
- **Template-literal regex escapes**: `\s` / `\d` / `\.` written inside a JS template literal in
  the build script (the inline chrome script) turn into `s` / `d` / `.`; they need `\\s`, `\\d`,
  `\\.`. The label first printed "Ba h  bun te t" (the `s` replaced by spaces).
- **The map follows a step on the view's next poll, not in the same frame** (≤ ~2 s: the view
  polls every 2 s while highlights move, and the stepper nudges the eased cadence back to 2 s).
  The caption and the label change at once. Making it instant would need a change to the view
  (frontend), out of scope for the demo.

## Not done (limits)

- The stepper drives the scripted session only; the demo carries one session (no session picker,
  which would need the companion server or more scripted sessions in the page).
- No separate list of moment names (a jump straight to "the failing test"); Home/End, the arrows
  and Next/Prev with the caption cover the 12 moments.
- The live page `https://vibe-atlas.pages.dev/` is undeployed from this branch (it was already
  the pre-round-40 build on 2026-12-28); the stepper appears there after the owner redeploys.
- `docs/assets/web-demo.gif` was not re-recorded.

## Gates

All in a cache copy of the merged worktree (`~/.cache/vibe-r14/r48-atlas-interactive-cache`,
`node_modules` symlinked to the main checkout), through `heavy.sh atlas`; browsers through
`lockf -t 600 /tmp/headless-browser.lock` with the Playwright Chromium 1259 (`Google Chrome for
Testing`, `--use-mock-keychain --password-store=basic`). `main` `ab21fca` (round 48
export/import) was merged into the branch before the final commit (clean merge, no conflicts).

- `bun run typecheck`: backend clean, frontend clean.
- `bun run build`: ok; Vite 343.84 kB / 98.46 kB gzip; `dist/index.js` 3.87 MB; `dist/ui/atlas.html`
  335.8 KB. `bun infra/scripts/build-web-demo.mjs`: ok, `infra/web-demo/dist/index.html`
  **873.7 KB (894,631 B)**, `_headers`; 6,563 files, 16 steps over 22 s; 12 moments.
- `bun run test`: **2,428 pass / 2 skip / 0 fail** across 128 files (2,431 tests, 36,066
  `expect()` calls, 253.81 s). The run itself counted one fail — `mcp-resilience.test.ts`
  "stdio: overlapping calls > responses are matched to their request ids and no concurrent
  highlight is lost" under machine load — re-run directly: **23/23** in 6.3 s. `web-demo.test.ts`
  **35/35**.
- `node infra/scripts/pack-check.mjs`: **21/21** (server tarball 942 KB, 5 files; plugin 9.0 KB,
  8 files; `tools/list` lists the 18 tools).
- `node infra/scripts/web-demo-check.mjs --serve infra/web-demo/dist --shot …/r48-demo-shot.png`:
  **51/51** (18 new checks; saves `-stepper.png`).
- `node infra/scripts/web-demo-a11y.mjs --serve infra/web-demo/dist`: **80/80** (14 new checks;
  axe 0 serious/critical with the stepper paused in light, dark and on a 390×844 phone; label
  and buttons 15.96 / 9.67 / 8.95:1; step buttons 44×44 on the phone, no horizontal overflow).

Log written after the gates above.
