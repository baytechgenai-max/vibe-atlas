# Round 40 — keyboard and accessibility QA of the view and its web demo (2026-12-27, branch `r40/atlas-qa-view-kbd`)

Task: keyboard and accessibility QA of the view frontend and its single-file web demo (built to
`infra/web-demo/dist/index.html`): tab order, focus visibility, Escape and closing dialogs, ARIA
roles and labels for the session list, timeline and filters, headings in order, live-region
announcements, contrast in light and dark themes. Round 39's view QA (`ui-check-a11y.mjs`,
`ui-qa.test.ts`) was read first; round 8's demo a11y audit (`logs/2026-12-20-r8-a11y.md`) too.

## What the audit found (before the fixes)

Baseline in the cached Chromium (Playwright chromium-1259, `CHROME=...`), against the rebuilt
demo and a `recap --open` scratch server:

- axe-core 4.14 (WCAG 2.0/2.1/2.2 A/AA and best practices): **0 violations** on the demo's map,
  language filter, settings dialog, list view, details dialog, recap (light and dark) and phone;
  0 on the replay page. axe does not flag any of the problems below.
- **Escape order** (`app/keyboard.ts`): with the details panel open and a search filter active,
  Escape cleared the filter, left the panel open and moved focus to the stage instead of closing
  the dialog and returning focus to its row.
- **Replay bar Exit** (`components/replay-bar.ts`): pressing Enter on "Live map" hides the
  focused button (it is `hidden = true` when the replay ends); focus dropped to `<body>`.
- **Search placeholder contrast**: the browser's default placeholder grey `rgb(117,117,117)` on
  the dark input `#0e1116` is **4.14:1** (light: 4.6:1). axe does not check placeholders.
- **Focus ring on links**: the demo's links got the browser's 1 px `auto` ring, not the view's
  2 px accent ring that buttons, inputs and selects have.
- **Legend / filter bar** (`<footer id="legend">`): no accessible name; it holds the language
  filter chips and highlight chips.
- **Language filter**: toggling a chip changed `aria-pressed` but nothing in `#live` said what
  was left on screen (the stats line is not a live region).
- **Demo recap headings**: h1 "Vibe Atlas" → h2 recap title → h3 "What changed, by area" →
  h2 "Before you trust it" (the verbatim `recap --export` section) → h3 "Edits and commands…":
  h3 → h2 → h3, not in order.
- **Demo recap Escape**: the handler was on `#demo-recap`, so Escape only closed the recap when
  focus was inside it. Opened by itself or from `?recap=open`, focus stays where the reader is,
  so Escape did nothing (or ran the map's own Escape ladder).
- **Demo recap focus return**: closing put focus on the replay box's Recap button even when the
  intro strip's "its recap" button had opened it. Opening by itself announced nothing.
- **Closing the intro strip or the replay box** hid the focused button and dropped focus to
  `<body>`.
- **Desktop sizes** of the replay box's standalone buttons: Recap 39×19, Copy 29×17, close
  10×16 (round 8 made them 44 px only under 520 px wide) — under WCAG 2.5.8's 24×24 minimum.
- Fine: tab order (intro → toolbar → map → legend → recap → replay box), every other tab stop's
  focus ring (2 px accent, `:focus-visible`), the settings dialog (focus in, Escape returns),
  the map canvas (`role=application`, named), the list tree, the details dialog, the replay bar
  (named region, speed group with one pressed, range slider with a spoken clock time and
  touch, ArrowLeft/End/Enter, announcements on play/pause/exit), the session bar list (round 39).

## Fixed

- `frontend/src/app/keyboard.ts`: `escapeStep(state)` — the Escape ladder, innermost first:
  settings dialog → details panel (a dialog) → filters → up a folder. Closing the panel goes
  through `select(null)`, so the panel host hands focus back to the row; clearing the filter
  announces "Filters cleared." in `#live`.
- `frontend/src/components/replay-bar.ts`: when "Live map" was focused and is hidden on leaving
  the replay, focus goes to Play.
- `frontend/src/style.css`: `#search::placeholder { color: var(--muted); opacity: 1; }`
  (6.34:1 dark, 5.89:1 light); `a:focus-visible` joins the 2 px accent focus-ring rule.
- `frontend/index.html`: the legend footer is named "Legend and filters".
- `frontend/src/app/chrome.ts`: a language chip toggle announces "Showing only \<Language\>:
  N files match." (or "no files match") and "Showing all files." in `#live`.
- `infra/scripts/build-web-demo.mjs`:
  - the export's sections embedded in the recap are nested as h3 (`exportSection` turns h2 into
    h3; the CSS drops the h2#h-review / h2#h-flags selectors): h1 → h2 → h3, h3, h3;
  - Escape closes the recap from anywhere via a capture-phase `keydown` on the document, and
    stops there (the map's own ladder does not run); it stands aside while a view dialog is open
    (`#settings-popover` or `#panel`), so that dialog closes first;
  - opening by itself or from the link is announced in a new sr-only `#demo-live` status region
    ("The recap is open: … Press Escape to close it."); closing from elsewhere says "Recap closed.";
  - the opener is remembered: closing (button, Escape inside) returns focus to it when it is
    still visible, else the replay box's Recap button; closing by Escape/click from outside leaves
    focus where it is;
  - closing the intro strip or the replay box focuses the map (or `#stage` before the map mounts);
  - the replay box's buttons get `min-height: 24px` and its close button 24×24 on desktop (44 px
    on phones as before).
- `README.md`, `infra/README.md`, `STATUS.md`: the new check, the round 40 row and command.

## Tests

- `backend/tests/ui-qa.test.ts` — **29 pass** (+7): `escapeStep` (popover first; panel before
  filter; filters then up; nothing to do), `#search::placeholder` uses `--muted` + `opacity: 1`,
  the focus rule includes `a:focus-visible` with the 2 px accent outline, the legend footer's
  `aria-label`.
- `backend/tests/web-demo.test.ts` — **23 pass** (+2): the recap's headings nest (h2 title, then
  h3 sections only; the export's section is the same content with h3); the demo chrome's live
  region, document-level Escape and focus hand-offs are in the built page. The verbatim checklist
  test now expects the h3 nesting.
- **New `infra/scripts/web-demo-a11y.mjs`** — **51/51** on the built demo (starts its own Chrome,
  serves the folder with its `_headers` CSP):
  - axe-core (WCAG 2.0/2.1/2.2 A+AA and best practices): 0 serious or critical in 8 scans (light
    map; light map with a language filter; dark settings dialog; dark list + details dialog;
    light recap; dark recap; phone 390×844 recap; dark list);
  - headings: h1, then the recap's h2 and h3 sections only, no skipped level or climb back (light,
    dark, phone);
  - tab order: 20+ stops from the top — intro (5) → toolbar in reading order (4 breadcrumb
    buttons, Map, List, Language, Churn, Age, search, Rescan, Save, settings) → map → language
    filter chips → replay box; every stop visible, `:focus-visible` with an outline/box-shadow;
    links 2 px solid accent; recap open adds map → recap close → its link → replay box;
  - Escape/dialogs: settings dialog (focus in, Escape closes, focus back); details dialog with a
    filter active (Escape closes the dialog first, focus returns to its row, filter stays; next
    Escape clears the filter, announces it, focuses the stage); recap closes from the search box
    (focus stays, "Recap closed."); from the intro button (focus on title) Escape returns focus
    to that button; the close button returns focus to the replay box's Recap button; a view
    settings dialog or details dialog on top of the recap closes first; closing the intro or the
    replay box hands focus to the map/stage, not the body;
  - roles/labels: legend/filter bar, language chips (`aria-label` + `aria-pressed`), search box,
    View and Color groups, map canvas, list tree and treeitems, details dialog
    (`aria-labelledby`), recap region (`aria-labelledby`), both recap buttons
    (`aria-controls`/`aria-expanded`), `#live`/`#message`/`#demo-live` roles and `aria-live`,
    caption stays `aria-live="off"`;
  - live regions: map, language filter ("Showing only TypeScript: 365 files match." → "Showing
    all files."), recap opening by link (and by itself) and closing from elsewhere;
  - contrast (computed): light and dark tokens (`--text`, `--muted`, `--danger` on `--bg` and
    `--surface`: 4.75:1 to 16.51:1), placeholder (5.89:1 light, 6.34:1 dark), recap colours
    (`rc-add`, `rc-del`, `st-ok`, `st-look`, `st-note`, `rc-pass b`: 4.75:1 to 9.43:1);
  - phone: no horizontal overflow, 44×44 recap close, headings in order;
  - no console error or uncaught exception in any tab.
- `infra/scripts/ui-check-a11y.mjs` — **51/51** (was 41; +10): the replay bar (named region, Play
  label, "Replay speed" group with one pressed, slider label and spoken value
  `HH:MM:SS, touch N of 3: …`; ArrowLeft steps to the previous touch and engages the replay,
  End returns; Enter on Play starts it / says Pause / announces, again pauses; Enter on Exit
  leaves it, announces and focuses Play); the Escape ladder with a filter active (dialog first,
  focus back on its row, filter kept; next Escape clears and announces); the language filter
  announcement ("Showing only Python: 1 file matches."). `press()` re-activates the tab after a
  real Escape: headless Chrome marks the tab hidden on Escape and pauses animation frames.

## Gates (from `~/.cache/vibe-r13/r40/atlas-qa-view-kbd`, cache copy of the worktree)

- `bun run typecheck`: backend clean, frontend clean.
- `bun run build`: 225 modules; UI 343.06 kB / 98.22 kB gzip; `index.js` 3.86 MB; UI copied
  (`atlas.html` 335.6 KB). Web demo: 857.6 KB.
- `bun test` (from `backend/`, 122 files): **2326 pass, 2 skip, 0 fail** (34,157 expects,
  190.94 s). `ui-qa.test.ts` 29 pass; `web-demo.test.ts` 23 pass.
- `web-demo-a11y.mjs --serve infra/web-demo/dist`: **51/51**.
- `web-demo-check.mjs --serve infra/web-demo/dist`: **27/27**.
- `ui-check-a11y.mjs` (own Chrome, companion port 4467): **51/51**.
- `ui-check-views.mjs`: **45/45**; `ui-check-states.mjs`: **30/30**.
- Browsers held `lockf /tmp/headless-browser.lock`; every heavy step went through
  `heavy.sh atlas`.

## Limits

- The demo has no session list or replay bar (it replays an embedded script through the shim);
  those are covered against `recap --open` by `ui-check-a11y.mjs`.
- The demo recap is a non-modal side panel (a bottom sheet on phones): it does not trap focus
  and does not set `aria-modal`; content behind it stays reachable by Tab.
- The inline "its recap" and repo links in sentences are text-sized (WCAG 2.5.8 inline
  exception); the standalone demo-box buttons are 24 px on desktop and 44 px on phones.
- `axe-core` checks rendered text; the canvas map's colours and the replay bar's marks are
  covered by the round-7/8 contrast checks and the pixel checks, not here.
