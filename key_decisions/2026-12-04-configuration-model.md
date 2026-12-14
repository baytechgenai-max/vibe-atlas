# UI configuration model

Date: 2026-12-04 · Status: proposal for the UI-layer refactor · Scope: frontend only

Today `main.ts` holds `colorBy`, `filter` and `languageFilter` as module globals, and `HttpSource`
parses `?color/?focus/?theme` itself. Move presentation decisions into one typed, versioned, layered
`ViewSettings`, so treemap, panel, legend and controls become components that take settings as input.

## 1. The schema

```ts
export const SETTINGS_VERSION = 1 as const;

export interface ViewSettings {
  settingsVersion: 1;
  view: "overview" | "review" | "onboarding";
  colorBy: "language" | "churn" | "age";
  theme: "auto" | "light" | "dark";
  density: "comfortable" | "compact";
  showLabels: boolean;
  showLegend: boolean;
  animateHighlights: boolean;
  filters: { query: string; language: string | null };
}
```

Nine keys, all JSON-safe. `theme: "auto"` follows host context inside an MCP Apps host and
`prefers-color-scheme` in a browser; `filters.language` stores the language *name*, not an index
into `snapshot.languages`, which shifts on rescan.

**Panel/selection state stays out of `ViewSettings`**: it has a deep-link equivalent (`focus=`),
dies with the mount, and a path can vanish on rescan. It lives in `view/state.ts` (`{ open, path }`),
never persisted.

## 2. Precedence

Merge order, lowest authority first; later layers win per key:

1. **Defaults** — `overview`, language, auto, comfortable, labels on, legend on, animation on.
2. **URL query** (browser only) — whitelist `?view= &color= &theme= &density=`. `?focus=` is
   deliberately **not** a setting: the renderer's view hint zooms/selects it, so a shared link
   cannot turn into a persisted path filter or rewrite the recipient's stored filters.
3. **localStorage** — the user's last choices on this browser. Personal preference outlives any
   link, so it beats URL params; a change in the popover writes through and wins from then on.
4. **Explicit embed/config overrides** — `show_atlas` arguments (`view` enum, `color_by`, `focus`),
   a dsh plugin `view:` key, host context for `theme: "auto"`: the surface chooses this render.

The MCP-iframe view must not rely on localStorage: it is mounted as `srcdoc`; without
`allow-same-origin` its origin is opaque and touching `window.localStorage` throws `SecurityError`;
even when allowed, third-party storage is partitioned or blocked (Safari, Chrome cookie phase-out).
Read once at bootstrap in try/catch, fall back to memory, never require a successful write. Instead:

- `structuredContent.view` on the tool result (`{ preset?, colorBy?, focus? }`, extending `ViewHint`),
  plus host context (`theme`, fonts, `displayMode`) for environment, filling `theme: "auto"` only;
- `ui/update-model-context` (view→host): the view reports "user prefers compact, review view"; the
  model passes those args next time — the conversation as the only guaranteed persistence layer.

After mount the store is the single source of truth: embed overrides apply only in the initial
resolution, and a key the user has touched this session is latched against later tool results.

## 3. Where it lives in code

- `settings/schema.ts` — types, `SETTINGS_VERSION`, `DEFAULT_SETTINGS`, `PRESETS`, `parseSettings`
  (validates types/enums, drops unknown keys, never throws), `migrateSettings`, `resolveSettings`,
  `exportSettings`/`importSettings` (canonical JSON, version first).
- `settings/store.ts` — `createSettingsStore(initial, { persistence? })`: `get()`,
  `patch(patch, origin: "user" | "embed")`, `reset()`, `subscribe()`; injected
  `persistence.load()/save()`, memory adapter in tests, `null` in the sandbox.
- `settings/adapters.ts` — `urlLayer(search)`, `storageLayer(persistence)` (namespaced key
  `vibe-atlas.settings.v1`), `hostLayer(context)`.
- `bootstrap.ts` — the only file allowed to import adapters or touch `location`/`localStorage`:
  builds layers, resolves once, calls `applyDocumentSettings()` (`data-theme`, `data-density`), and
  hands the store to components. Pure tests in `frontend/tests/settings.test.ts`.

A stored blob newer than the code is ignored and **not overwritten**; older blobs run through
migrations; bad JSON is dropped with one warning. Export/import is the support escape hatch.

## 4. Presets

`view` names a preset; `PRESETS: Record<View, Partial<ViewSettings>>` merged over defaults. The
`show_atlas` schema gains `view: enum(["overview","review","onboarding"]).optional()` next to
`color_by`, which overlays the preset so existing callers keep working.

| Preset | Sets | For |
|---|---|---|
| `overview` | language, labels on, legend on, animate on | first open, orienting in a repo |
| `review` | churn, animate on, legend on | churn heat + pulsing highlights while the agent works |
| `onboarding` | language, labels on, animate off | learning structure without distraction |

Manual edits after a preset don't clear `view`; resolved settings hold the truth, `view` records the
last preset applied.

## 5. Settings UI

One popover behind a gear icon in the top bar (icon-only inline): Theme, Density, and toggles Show
labels, Show legend, Animate highlights (disabled under `prefers-reduced-motion`). Changes apply
immediately; density drives CSS data attributes (bar padding, legend height, painter `HEADER`/`PAD`),
and the painter reads flags from `settings`, never globals.

Stays out of the popover and out of chat: churn windows and hotspot weights (server), color ramps,
layout, per-kind visibility, panel width, raw JSON — power settings live in the URL and export/import.

## 6. Pitfalls

- **URL bloat.** Never serialise settings into the URL: five whitelisted short keys, fixed order,
  never `history.replaceState` from interactions. The URL is input only.
- **Stale storage across versions.** Namespaced key + `settingsVersion` + the refusals above; never
  trust `JSON.parse` output — it is user-editable and may come from another build.
- **Differing surfaces.** Browser, MCP iframe and the dsh browser view offer different layers; only
  `bootstrap.ts` reads one, so no component can assume `location.search` exists.
- **Testability.** `resolveSettings`/`parseSettings`/`migrateSettings` are pure and table-tested
  (precedence, unknown keys, bad JSON, `?color=bogus`, future version); `ui-check.mjs` gains a
  `?theme=light&density=compact` assertion plus a popover label toggle.

## 7. Landing order

1. Extract `settings/` + `bootstrap.ts`; move `colorBy`/`theme`/`filter` into resolved settings with
   behaviour unchanged (72 tests stay green, ui-check unchanged).
2. Thread `settings` as an argument into header, legend, panel, painter; delete the globals.
3. Add presets and the `view` argument on `show_atlas`.
4. Add the popover.
5. Add the storage adapter, latch, export/import, and the new ui-check step.

## Recommendation

Adopt the nine-key `ViewSettings`, resolved once by a pure `resolveSettings` over the four layers,
then owned by a small subscribe-and-patch store that only `bootstrap.ts` wires to URL, storage or
host context; keep panel/selection out. Ship it as behavior-preserving extraction first (steps 1–2):
once settings are data, "pluggable UI" means new components consuming the same object, not a new
configuration system to debug.
