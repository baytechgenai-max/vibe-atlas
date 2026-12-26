# Round 39 — view frontend QA hardening (2026-12-27, branch `r39/atlas-qa-view`)

Task: audit the view frontend — accessibility, keyboard, long text, themes, empty states — add
tests, fix real issues. The map/list/settings core had been audited before (rounds 8 and the
states/views suites); the session bar, the "Before you trust it" checklist, the newest keyboard
paths and long unbroken text had not.

## Found and fixed

- **Empty state under a language filter** (`views/list/view.ts`): with only a legend language chip
  active and no matching file in the current folder, the list said "This directory is empty."
  Now `emptyListMessage(filters, languageName)` returns `No <Language> files in this folder.`
  (or "No files match the filter." when the name is unknown), and the list root becomes
  `role="status"` with that text when empty — an empty `role="tree"` with a plain div child was
  both silent and invalid ARIA. A text search with no hits still says "No files match the filter."
- **List view keyboard** (`views/list/view.ts`, pure `listKeyAction`): ArrowLeft on a row now goes
  up to the parent folder (the ARIA tree pattern; Alt+Left and Backspace still work), ArrowRight
  stays "enter folder", and Alt/Ctrl/Meta combinations are left to the browser/document shortcuts
  (Alt+ArrowDown no longer moves a row).
- **Uncommitted rows**: the dirty dot is CSS-only; rows now carry an sr-only "(uncommitted)" so the
  row's accessible name says it. The dot's light-theme colour is #8a5a00 (amber on white is 2.0:1).
- **Mouse click → panel → close**: clicking a list row focuses the row first; the details panel's
  focus-return now lands on that row instead of `<body>`.
- **Session picker keyboard focus** (`components/sessions-picker.ts`): picking a session disabled
  every row button and rebuilt them, which dropped focus to `<body>`; after the pick settles focus
  returns to the picked row (or the toggle if the list closed). The error note is `role="alert"`;
  an empty list says "No sessions in this folder." instead of showing nothing.
- **"Before you trust it" scroll region**: at a phone height the checklist scrolls (`34vh`) and
  held no focusable items — axe `scrollable-region-focusable` (serious). The list is now a tab stop
  (`tabIndex = 0`) with a visible focus ring, so the keyboard can scroll it.
- **Global shortcuts vs form fields** (`app/keyboard.ts`, pure `isTypingTarget`): `SELECT` now
  counts as typing, so `/` and Backspace in the settings selects are not hijacked, and
  Alt+ArrowLeft inside the search box (a word jump) no longer zooms the map.
- **Settings dialog focus** (`components/popover.ts`): opening moves focus to its first control
  (Theme) and closing hands focus back to the settings button when it was inside — the dialog
  pattern; Escape still closes and returns focus. `select:focus-visible` gets the same 2 px accent
  ring as buttons and inputs.
- **Long unbroken text** (`style.css`): `overflow-wrap: anywhere` on the panel note (agent notes
  can be 280 characters), facts values, the tooltip (`.note`), review checklist items (a detail
  quoting a 96-character test-file name), the session note (an error can carry a long path), the
  session title (on a phone it wraps; 60 characters is `TITLE_MAX`), and the list's empty message.

## Tests

- `backend/tests/ui-qa.test.ts` — **22 pass**: `emptyListMessage` (6), `listKeyAction` (6),
  `isTypingTarget` (2), CSS wrap rules for the seven long-text selectors and the light dirty-dot
  shade (8). The CSS pins guard offline what the browser suite measures with `scrollWidth`.
- `infra/scripts/ui-check-a11y.mjs` (new, CDP only, starts its own `recap --open` server on a
  scratch repo with two Claude Code sessions, one with a 63-character unbroken title and an edited
  test file whose name is one 100-character word) — **41/41**:
  - session bar: collapsed disclosure (`aria-expanded`/`aria-controls`), current session heading and
    long title, list rows with one `aria-current`, toggle count;
  - keyboard pick: Enter on the other session shows it and focus returns to the picked row (not
    `<body>`); the review toggle follows the new session; Escape closes the list and focuses the
    toggle (no zoom); Escape closes the review checklist alone and focuses its toggle;
  - review checklist: statuses in words, an answer per item, the unbroken test-file name in a
    detail, the list is a focusable scroll region;
  - axe-core (WCAG 2.0/2.1 A+AA): **0 serious or critical** with the session bar, with the session
    list open (dark), the review checklist open (dark and phone light), the list view with an
    uncommitted row (light), the empty list (search and language filter) and the phone with list +
    review open;
  - list view: ArrowRight enters `src/`, Alt+ArrowLeft in search stays in search and does not zoom,
    ArrowLeft returns to the root with focus kept in the list; a mouse click on a file row opens
    the panel with focus on its close button and closing returns focus to that row; the panel of
    the 104-character file name fits the panel and page (`panelOverflow 0`);
  - settings popover: focus goes to Theme on open, `/` there does not jump to search, Escape closes
    and focuses `#settings`;
  - empty states: "No files match the filter." (`role=status`, 0 matches), "No Python files in this
    folder." in `src/` with the saved Python chip filter (stats "0 matches"), no page overflow;
  - light dirty dot computed `rgb(138, 90, 0)`; phone 390×844: no horizontal overflow in the list,
    review items, buttons or the 60-character unbroken title (`scrollWidth - clientWidth` 0), the
    very long title is shown in full; no console errors in any tab.

## Gates (from `~/.cache/vibe-r13/r39-atlas-qa-view`, cache copy of the worktree)

- `tsc --noEmit`: backend clean, frontend clean.
- `bun run build`: 225 modules; UI 343.06 kB / **98.22 kB gzip**; server `index.js` 3.80 MB; UI
  copied (`atlas.html` 335.0 KB).
- `bun test` (full, 116 files): **2198 pass, 2 skip, 0 fail** (31,388 expects, 157.70 s).
- `ui-check-views.mjs`: **45/45**; `ui-check-states.mjs`: **30/30**; `ui-check-a11y.mjs`: **41/41**
  (its first run caught the `scrollable-region-focusable` on the phone review list and two harness
  bugs — Enter needs its `\r` text for a button's default click, and typing in search had persisted
  `theme: dark` from the URL layer, which outranks the next tab's link); `pack-check.mjs`: **21/21**.
- All heavy runs went through `heavy.sh`; browsers held `lockf /tmp/headless-browser.lock`; the
  shared load stayed 80–185, so the first build attempt waited about an hour for a window.

README (`Accessibility QA (round 39)` row, Development paragraph), `infra/README.md` and STATUS are
updated. No new tools or CLI flags; `pack-check` still counts 17 tools.
