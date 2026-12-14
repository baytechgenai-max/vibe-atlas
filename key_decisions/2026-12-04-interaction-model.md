# Interaction model - Vibe Atlas

Status: proposed 2026-12-04. Scope: pointer, touch, keyboard, selection, focus and the UI state
machine. Layout, coloring and the host bridge stay out of scope. This document is the contract a
pluggable UI layer implements; the current canvas HUD is only one skin of it.

## Where it lives

The interaction layer is a pure core plus thin adapters, so layouts can be swapped without touching behavior:

- `interaction/state.ts` - `UiState`, legal transitions, `dispatch(intent)`; no DOM.
- `interaction/intents.ts` - `select`, `zoomTo`, `zoomOut`, `setQuery`, `focus`, `press`. Toolbar, canvas and future layouts all emit intents; only the reducer mutates state.
- `interaction/hit-test.ts` - pixels to node with the tolerances below; no DOM reads.
- `interaction/keyboard.ts` - shortcuts and spatial neighbors; `interaction/a11y.ts` - the mirror listbox and the live region.
- `ui/hud/*` - toolbar, legend, inspector, canvas painter. Declarative: read state, emit intents. A second layout (dock, side rail, minimap) is a new `ui/<name>/`, nothing else.

The painter returns a `HitMap` (file rects and directory header bands) after each layout; hit-testing and the DOM mirror both consume it, so a different renderer keeps identical interaction behavior.

## 1. Hover

- Open after 140 ms of pointer intent, not instantly: dense maps otherwise strobe as the mouse crosses tiles. Once open, switching tiles is immediate; hiding waits 60 ms so the 2 px gutters do not flash the tooltip.
- Position pointer +14 px, clamped to the stage, flipping above near the bottom edge (keep today's logic).
- File content: monospace path; language, lines or "binary", commits in window, last change, uncommitted flag; highlight kind and note when present. Directory header: `path/`, file and line totals, uncommitted and highlighted counts, "Click to open".
- Micro tiles (min(w,h) < 8 px or area < 90 px²): no per-file tooltip and no file selection.
  Hovering the cluster shows the containing directory summary with "small files - click to open
  src/x". A click there zooms to that directory, so the user can drill toward the tile.
- Touch has no hover. Tap selects; 500 ms long-press peeks the tooltip above the finger and never moves selection. Directory header hit bands grow to 44 px when `pointerType === "touch"`.
- Hover never opens the inspector, never changes selection, and is `aria-hidden`; keyboard users get the announcements in section 4 instead.

## 2. Selection

- One `selectedPath: string | null`. The repo-relative path is the only identity: state, URL,
  highlights, previews and rescan re-resolution all use it. `TreeNode` objects are layout
  artifacts and are never stored across renders; resolve with `findNode` every time.
- The inspector is a pure projection of `selectedPath`. It holds no state, never dims the map and never resizes the canvas. Above 640 px stage width it is a right overlay (max 360 px); below, a bottom sheet capped at 50% height with the same content.
- Clicking another file replaces the selection. Clicking the selected file again keeps it: no toggle. Deselect only via the Esc ladder, the close button, or `select(null)`.
- Clicks that hit no tile (gutters, padding, edges) are no-ops. Two-pixel gaps are unavoidable; accidental deselection is worse than a dead click.
- Selection survives zoom, color mode changes and filters. While visible it draws at full opacity even when it fails the filter, so the user never loses it; if it is outside the current view the inspector offers "Reveal" (zoom to its directory and select).
- Rescan re-resolves by path. If the path is gone, keep the inspector with a `stale` note ("no
  longer in the scan - deleted or renamed") until replaced or dismissed; files move under an agent
  mid-session and silently closing would lose the thread. If it returns, clear it.
- Browser mode writes `select=`, alongside `focus=` and `color=`, via `replaceState`, so a copied link restores the view; the host iframe keeps `noteSelection` only.

## 3. Navigation

- Location model, not a camera: `viewPath` is "" (root) or a directory. Zoom replaces the displayed subtree and re-lays it out to the viewport. There is no pan or scroll.
- Directory header click zooms in. Breadcrumb buttons walk to any ancestor; the last segment is `aria-current="page"` and inert. Clicking the scan root returns to the full map.
- Double-click is removed. Single click already commits the action; waiting 300 ms to disambiguate would make every click feel late, and no capability is gained.
- Enter on a focused file opens its directory (`viewPath = parent`) and keeps the selection, now ringed. Enter on a focused directory header opens that directory. The inspector's path row carries an "Open folder" button as the mouse equivalent.
- Esc unwinds exactly one layer per press: close peek tooltip -> clear query and language filter and refocus the map -> close the inspector -> up one directory -> no-op. Focus inside the search field: first Esc clears the query and returns focus to the map.
- Backspace goes up one directory when the map is focused and the target is not an input; Alt+ArrowLeft is the alias. No forward stack in v1.
- `/` focuses the filter; Enter there selects the first match (map order, then path) and moves focus to the map; Escape clears and returns. Filtering stays live while typing.
- After any zoom, keyboard focus lands on the first option of the new view and the live region announces "Opened src/api, 42 files, 12,340 lines".

## 4. Keyboard model and accessible fallback

- Tab order: breadcrumbs -> color group -> search -> rescan/save/fullscreen -> map listbox -> inspector (close, actions, preview) -> legend buttons and chips. The canvas itself is not a tab stop; one stop represents the whole map.
- Fallback: a visually hidden `div role="listbox"` (1 px, clipped, at the stage origin) is the map's
  tab stop. It holds one `li role="option"` per visible leaf (w,h >= 3 px) in layout order plus one
  per directory header; `aria-activedescendant` points at the focused option while DOM focus stays
  on the listbox. The canvas keeps `role="img"` and a summary label, with `aria-describedby`
  explaining arrows, Enter and Space.
- Sync: rebuild after `layoutTree` whenever the signature `(viewPath, stage size)` changes; update
  `aria-activedescendant` on every focus intent; refresh option labels when highlights or a rescan
  land. Above 1,500 options, materialize a 400-option window around the active one and set
  `aria-setsize` / `aria-posinset`; re-window on focus moves.
- Arrows move spatially over rects: candidates whose centers lie in the pressed half-plane, ranked
  by primary distance + 2 x orthogonal offset - shared-edge bonus; the nearest wins. A second
  ArrowDown from a header enters its first child. Home/End jump to the first/last option;
  PageUp/PageDown are omitted.
- Space selects a focused file (no-op on headers). Enter opens: a directory header opens itself, a file opens its directory. Tab leaves the listbox for the inspector, so panel controls stay reachable.
- Focus ring is a 2 px `--accent` stroke with a 1 px background halo drawn on the overlay; the
  small-rect circle fallback is reused. Last input modality wins: after keyboard input the ring
  shows and hover does not compete; at most two rings render (selection plus focus-or-hover).
- Live region `aria-live="polite"`: focus moves announce after 150 ms - "src/main.ts, 770 lines,
  TypeScript, uncommitted". Also zoom, selection, dismissal, filter counts ("23 of 980 files match
  api") and rescan failures. Pointer hover is never announced. Clear and rewrite the region in a
  frame so identical strings announce again.
- `pointerdown` on the canvas focuses the listbox without scrolling, so mouse and touch users enter keyboard mode at the tile they just pressed.

## 5. Pointer niceties, and what to skip

- Drag-to-pan: skip. The hierarchy always fills the viewport; panning would leave dead space, break squarify's fit guarantee and complicate the HitMap. Revisit only with an explicit overview-plus-lens mode.
- Double-click anywhere: remove. See section 3.
- Hover snapping (magnetism): skip. It makes dense maps unpredictable and fights spatial arrows. Add only a 2 px grown-rect tolerance for clicks that miss, choosing the smallest resulting rect; hover keeps exact rects and shows nothing in gutters.
- Wheel over the map: skip in v1. Inside a chat host it would hijack page scroll; revisit as Shift+wheel or only in fullscreen.
- Long-press peek: implement for touch. Cursor: `pointer` over tiles and headers, `default` in gutters.
- Use Pointer Events throughout (`pointermove`, `pointerdown`, `pointerup`, `pointercancel`, `pointerType`) with `touch-action: manipulation`; today's mouse-only handlers miss stylus and cause touch quirks.

## 6. Reduced motion

- Read `prefers-reduced-motion` at start and subscribe to changes; a change re-renders the overlay statically without reloading.
- Reduced motion: no pulse. Active highlights become a 2 px outline plus 12% fill; color still identifies the kind, and the legend chips plus inspector note carry the "live" meaning.
- Even with motion allowed, pulse only reading/editing, and only while at most 8 are active; above that render all highlights statically and show "N files active" in the legend. No rAF loop when nothing pulses, the tab is hidden, or the state is static.
- Chrome transitions fall from ~120 ms to none; tooltips appear instantly. There is no zoom animation today and none should be added; the refactor must not sneak one in.

## 7. Interaction state machine

State is a tuple, which covers all seven requested states without pretending they are exclusive:

`(phase, viewPath, selectedPath, stale, focusPath, hoverPath, query, languageFilter)` with `phase in
{loading, ready, error}`. Hover (`hovering`), keyboard focus, selection (`selected`), zoom (`zoomed`)
and filtering (`filtering`) are orthogonal layers; `idle` is ready with empty layers; `loading` and
`error` suppress input to the map.

| From | Event | Guard | To |
|---|---|---|---|
| loading | snapshot ok | - | ready, view = URL focus or root |
| loading | snapshot failed | - | error (message, no map) |
| ready | pointer enters tile | tile >= 8 px | ready, hover = path |
| ready | pointer rests in gutter | 60 ms | ready, hover = null |
| ready | click file tile | tile >= 8 px | ready, selected = path |
| ready | click micro tile | parent != view | view = parent, selection kept |
| ready | click header or breadcrumb | node != view | view = node, hover = null |
| ready | click with no hit | - | unchanged |
| ready | Esc | ladder in section 3 | one layer removed |
| ready | "/" or focus intent | not typing | focus = search |
| ready | Enter in search | matches >= 1 | selected = first match, focus = map |
| ready | Enter on focused node | - | open as in section 3 |
| ready | rescan request | - | ready, busy; map stays interactive |
| ready | rescan ok | selected path missing | ready, stale = true |
| ready | rescan failed | snapshot exists | ready, error banner only |
| error | retry ok | - | ready |

Invariants: the inspector is derived from `selectedPath`, never the reverse; `error` replaces the map only when no snapshot exists, otherwise it is a dismissible banner; hover and focus never change `selectedPath`, `query` or `viewPath`.

## First pass, prioritized

1. Extract `interaction/` (state, intents, hit-test) and drive the HUD from it with identical behavior; add reducer tests beside the existing 72. Nothing visual changes yet.
2. Pointer Events migration, 140/60 ms hover timing, the micro-tile rule, remove dblclick, and make gutter clicks no-ops. Small diff, biggest perceived quality jump.
3. Path-based selection with stale-on-rescan, "Open folder" and "Reveal" actions, `select=`.
4. Accessible mirror listbox, spatial arrows, canvas focus ring, live region. Extend `ui-check.mjs` with a Tab/Arrow walk and `Emulation.setEmulatedMedia` for reduced motion.
5. Esc ladder, Backspace/Alt+ArrowLeft, Enter semantics, Enter-in-search.
6. Reduced-motion static mode and the 8-pulse cap; it can ship first, it is small today.

Not now: pan, wheel zoom, double-click, hover snapping, multi-select, forward history.
