# Competitive scan: interaction patterns for a pluggable Vibe Atlas UI

Date: 2026-12-04 · Scope: archify, the `dsh-plugin` ecosystem, three MCP Apps examples · Method: GitHub REST API and raw READMEs/source on 2026-12-04, plus screenshots reviewed by eye. Star counts are API values from that day. No code changed; this feeds the UI-layer refactor, not the scanner or tools.

## 1. Archify — tt-a1i/archify (103,121 stars, Apache-2.0)

**What the UI does.** An Agent Skill that turns a sentence, plan or repository into one standalone HTML file: a diagram (10 types) or a one-page explainer. Screenshots show a dark spotlight canvas with grouped, dashed containers, each with its own accent color and icon; labeled edges; a top-right control cluster (theme, layout style, motion, fullscreen, Export); a right-hand inspector with totals tiles, collapsible findings, a complexity histogram and a module-coupling table; and a one-line instruction telling you what to click. The URL carries view state (`#focus=planner&reach=downstream`). Export produces PNG/WebP/JPG, a 1200×630 route or reach share card that keeps the full diagram as context, and a 1080p story video. Follow-up chat prompts refine the artifact ("Highlight the cache-miss path", "Switch to the light theme").

**Why people respond.** One file is trivially shareable and opens offline; the artifact looks designed rather than generated; exports are post-ready; conversational refinement means no editor is needed; the gallery demonstrates breadth (systems, travel, legal). The explainer pattern is the strongest idea: conclusion first, one panel per question, and steps that light up the diagram as you read, with numbered sources.

**Lessons for Vibe Atlas.**
1. Make the lens a shareable object, not just pixels: encode color mode, focus, filter and selection in a link, and render a share card that annotates the snapshot (branch, hotspot count, agent highlights) instead of exporting bare canvas.
2. Add a narrative layer: a tour dock that steps through hotspots and highlights and lights tiles as the text advances, with one click handing that step to the agent. We have all the data; we have no guided sequence.

## 2. DeepSeek Harness plugins

### dsh-our-free-model — Ebony-Vinyl (93,904 stars)
A provider plugin that becomes a local console: sidebar with 13 settings pages and counts, an overview with a one-line thesis, a copyable local API address, four KPI tiles, a 7-day token chart, a service-info card and a "LOCAL INSTANCE" status dot. The fish-tank metaphor makes "share of available models" visible at a glance. Page transitions are 150–250 ms and switch off under `prefers-reduced-motion`; a "visual effects" toggle is off by default; every page links to the repo.
**Why it works:** it makes invisible plumbing legible, keeps one consistent card grammar, and treats motion as optional.
**Lessons:** (a) an "overview" state (status, copyable facts, 3–4 tiles) is more useful at inline sizes than dropping users straight onto a canvas; (b) write a motion budget for the pulsing highlights — duration, reduced-motion, and an effect switch.

### dsh-Go — ccch1mneyyy (37,871 stars)
The mobile client turns agent state into character animation: typing, done-flip, waiting-hand, sleeping. Reply share cards, end-to-end-encrypted conversation replay links, six themes, landscape/tablet relayout, queue-and-steer mid-stream, and finished process collapsing to one line.
**Why it works:** emotional legibility; waiting becomes entertaining; sharing is designed in; small screens are respected.
**Lessons:** (a) give the map an agent-presence state machine (working / done / needs-you / idle) that is calmer and clearer than five pulsing outlines — the legend chips are the natural home; (b) sharing should preserve the story: a replayable highlight timeline beats a static PNG.

### UI-heavy plugins worth borrowing from
- **dsh-TUI (8,673 stars):** a live-state strip (activity, context bar, TPS, cache hit rate, effort, tokens, cost), a split side panel with a draggable divider, a timeline rail, and an explicit narrow-pane degradation order (phase and hints yield before labels). Lesson: publish a degradation ladder for the map and test it at 320/480/720 px; today only `.stats` hides under 520 px.
- **dsh-wallpaper-engine (8,778 stars):** a skinning layer whose glass effect is a separable sub-package that can be disabled, falling back to the host's native look, with occlusion pausing and frame caps. This is the blueprint for our "pluggable UI layer": themes as packages with declared capabilities, a guaranteed native fallback, and performance guardrails in the contract.
- **dsh-market (14,125 stars):** discovery done densely but calmly — tabs, search, category chips with counts, a card grammar (icon, name, author, version, downloads, tags, screenshots, Install), AI search returning ordinary cards, and a static scan shown at install. Lesson: if the map ever ships presets or themes, reuse this card grammar and show what each layer changes or costs.

## 3. MCP Apps examples (modelcontextprotocol/ext-apps)

**map-server (vanilla TS, CesiumJS).** Full-bleed canvas; the view registers its own tools — `navigate-to`, `get-current-view`, `get-screenshot` — so the model can see exactly what the user sees (screenshots capped at 1024 px, 768 px for model context). Camera state persists in `localStorage` per `viewUUID`; `autoResize: false` with a manual `sendSizeChanged(preferredInlineHeight)`; fullscreen via `requestDisplayMode` and a delayed resize; teardown destroys the viewer; the server sets CSP for CDN and tiles. Weakness: a CDN-dependent 3D globe, no host-theme adoption, device-specific tools.
**Lesson:** view-registered tools plus "capture what I see" close the loop between the agent and the current lens. Vibe Atlas exposes only `atlas_data` and `file_preview` to its view; no way for the model to read the user's current focus.

**cohort-heatmap (React).** The view calls its data tool on mount and again whenever metric or period filters change; hover tooltips, click-to-highlight a row and column, a compact legend, a fixed 600 px container with internal scrolling, and safe-area insets taken from host context. Weakness: theme via `prefers-color-scheme` only (ignores host tokens), fixed 120 px/44 px columns with horizontal scroll, synthetic data.
**Lessons:** filters can legitimately drive tool calls when the server owns the aggregation — a pattern for "top files in this lens" or "what changed since the last scan"; the fixed-height, internally scrolling widget is what makes an app feel native in chat rather than like a page.

**system-monitor (vanilla TS, Chart.js).** Static info arrives once from a model-visible tool; an app-only `poll-system-stats` tool (`visibility: ["app"]`) runs every 2 s, keeps a 30-point rolling window, computes CPU percentages client-side from counters and scales the y-axis with 20% headroom. Weakness: polling starts by default, no pause when hidden, media-query theming, fixed layout.
**Lesson:** a rolling window plus explicit start/stop and local computation is the right model for our highlight stream; show poll health instead of silently stopping after three failures.

**Cross-cutting:** all three examples adapt to theme poorly relative to Vibe Atlas, which already applies host theme, variables and fonts. That is a moat to keep; make host-token compliance a hard requirement for every future skin.

## 4. Comparison

| Product | Primary interaction | Visual hook | Weakness |
|---|---|---|---|
| Archify | click node → inspector; focus/reach; conversational edits | dark grouped graph, per-group accents, share cards, story video | skill sprawl; static artifact, no live data |
| dsh-our-free-model | settings console with 13 pages | fish-tank status metaphor, KPI tiles, calm motion | dense for a first visit; console is separate from chat |
| dsh-Go | chat with pets and share cards | state-as-character animation; themeable | non-core surfaces (pets) can distract from the work |
| dsh-TUI | keyboard-first terminal | live-state strip, pixel whale, side panels | density assumes a power user |
| dsh-wallpaper-engine | theme/skin picker, presets | liquid glass, mascot, wallpaper library | pure decoration unless disabled for focus |
| dsh-market | browse/search/install | scannable cards, AI search, trust badges | marketplace noise competes with actual work |
| map-server | drag/zoom globe, view tools | full-bleed 3D, screenshot-to-model | CDN dependency; ignores host theme |
| cohort-heatmap | filter dropdowns, hover, click | compact heatmap grid | fixed theme and columns; synthetic data |
| system-monitor | start/stop polling | stacked area chart, memory bar | polling default; no visibility pause |

## 5. Five UI improvements, prioritized

1. **Agent presence, not just pulses.** Add a status strip above the legend: working / done / needs-you / idle, derived from `active` highlights and their age, with a compact highlight timeline (last N events, click to focus). Replaces the ambiguous "five outlines pulsing forever" with a state a person can read in one glance. High impact, medium effort. Home: a new `presence` component; main.ts shrinks.
2. **Shareable state.** Put `color`, `focus`, `filter`, selected path and theme in the URL hash (browser) and a host-safe pseudo-state (inline); add "copy link" and "share card" (annotated PNG: branch, totals, top hotspots, highlight chips). High impact, low–medium effort. Extend `source.ts`, not the canvas.
3. **Pluggable skin with a native fallback.** Define `ThemeTokens` (colors, ramps, type, radius, motion) and layout slots; ship `native` (host variables only, no chrome), `hud` (current look) and one contrast-forward skin; persist per user; honor reduced motion and cap animation FPS. This is the user's core ask and the direct lesson from wallpaper-engine. High impact for the goal, medium–high effort; start by extracting `style.css` into tokens plus a `skin.ts` interface.
4. **Sizing and layout contract.** Read `containerDimensions`, call `sendSizeChanged` with a preferred inline height (560 is a guess today), apply safe-area insets, and define what yields at each width (stats → legend extras → panel as overlay → single-column bar). Medium–high impact, low effort; mirrors map-server and dsh-TUI.
5. **Close the map↔model loop.** Register view tools `get_view` (color, focus, filter, selection, visible hotspots, poll health) and `capture` (capped PNG); extend the panel prompts to area actions ("explain this directory", "plan a refactor here") that include the current lens in the ask. Medium–high impact, medium effort; borrow map-server's `get-current-view`/`get-screenshot` shape.

**Do not borrow:** archify's generative canvas and diagram-type sprawl (our value is a fixed grammar with live data), dsh-Go's decorative pets as primary status, or system-monitor's always-on polling. Adopt the shareability, the narrative coupling, the skin fallback and the state strip; keep our host-theme compliance, which the examples lack.

## 6. What the scan implies for component seams

The patterns above converge on five seams; naming them now keeps the refactor honest:

- **`ViewState`** (lens): colorBy, focus path, filter, language filter, selection, theme id. Serializes to a URL hash and to `get_view` output. One owner, no DOM knowledge.
- **`Source`** (exists in `source.ts`): keep it the only transport seam; add `capture()` and `viewState` accessors rather than letting components call the host directly.
- **`ThemeTokens` + `Skin`**: tokens are data (colors, ramps, type, radius, motion); a skin is a component set that consumes them. `native` must render with host variables alone and no custom chrome; the effect budget (duration, reduced motion, FPS cap, visibility pause) lives in the contract, not in each skin.
- **`MapView`**: layout + paint + hit-test only. It receives `ViewState` and a snapshot, emits intent (`zoom`, `select`, `hover`); it never polls, fetches previews or builds chrome.
- **`Presence` / `EventStream`**: derives working / done / needs-you / idle and the highlight timeline from polled highlights, with poll health exposed. Chrome (status strip, legend, panel, tour) subscribes to it.

Migration order that de-risks the change: extract `ViewState` and `ThemeTokens` behind the current UI first (no visual change, tests stay green); then split `MapView` out of `main.ts` behind the existing `ui-check.mjs` interactions; then add skins with `native` as the regression baseline; then add presence and sharing; the map-registered tools and sizing contract can land independently because the backend already supports view tools and the host bridge is in place.

## Sources

- https://github.com/tt-a1i/archify (README, gallery, screenshots)
- https://github.com/Ebony-Vinyl/dsh-our-free-model (README, `docs/features.md`, console screenshot)
- https://github.com/ccch1mneyyy/dsh-Go (README)
- https://github.com/ccch1mneyyy/dsh-TUI (README)
- https://github.com/elysia395/dsh-wallpaper-engine (README)
- https://github.com/dsh-market/dsh-market (README, market screenshot)
- https://github.com/modelcontextprotocol/ext-apps/tree/main/examples/map-server
- https://github.com/modelcontextprotocol/ext-apps/tree/main/examples/cohort-heatmap-server
- https://github.com/modelcontextprotocol/ext-apps/tree/main/examples/system-monitor-server
- https://github.com/deepseek-ai/deepseek-harness (ecosystem context; 290,786 stars on 2026-12-04)
