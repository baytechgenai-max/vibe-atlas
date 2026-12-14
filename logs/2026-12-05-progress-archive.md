> Archived: superseded by `STATUS.md` on 2026-12-11. Kept verbatim below as the 2026-12-05 snapshot.
# Vibe Atlas — progress

Updated: 2026-12-05. This is the single status page for the product: what works, what is verified,
what is open, and what the current iteration is doing. Deeper design rationale lives in
`key_decisions/`, review findings in `reviews/`, and dated engineering logs in `logs/`.

## What it is

An MCP App and DeepSeek Harness plugin that draws a codebase as a live map: files sized by lines of
code, colored by language, git churn or age, with uncommitted changes marked and agent highlights
pulsing while it works. The model gets a few hundred tokens of summary; the full map travels out of
band, so a 5,000-file repository costs no more context than a 50-file one. It runs inline in MCP Apps
hosts, as a `dsh` plugin, and as a loopback browser view.

## Status at a glance

| Area | State |
|---|---|
| Build | `bun run build` green; UI bundle 297.3 KB (≈82.9 KB gzip), single `ui://` resource |
| Types | `bun run typecheck` clean in backend and frontend |
| Unit / e2e | **255 pass, 0 fail** across 19 files (real MCP client over stdio and HTTP) |
| Browser | Map suite **15/15**, views/settings suite **45/45** (list keyboard, persistence, reduced motion, accessibility, axe on both views), inline host **6/6** with `_meta` stripped |
| Views | Treemap and list behind one `View` contract, switchable in the toolbar and `?ui=` |
| Live updates | Highlight poll pauses visibly after 3 failures: toolbar chip with Retry; resumes on click, rescan, tab visible or network online |
| Settings | Nine-key versioned settings, presets, URL → storage → embed precedence, popover |
| Security | Workspace-root confinement, loopback + token + Host check, strict CSP, view-only tools hidden |

## Architecture (frontend)

```
main.ts               bootstrap: source, registry, settings, createApp
app/                  store, selectors, controller, chrome, stage, hover, toolbar, panel-host, poll, keyboard, dom
core/                 view contract, registry, colors, format, theme, hints
views/treemap/        view + layout + paint + overlay (one layout feeds paint, overlay, hit-test)
views/list/           accessible DOM rows, roving tabindex, focus/scroll preservation
components/           breadcrumb, stats, legend, panel, popover, view-switch, tooltip, message
settings/             schema, store, adapters, bootstrap; only bootstrap reads URL/storage
treemap.ts            squarified layout geometry (unchanged)
source.ts             McpSource (iframe) or HttpSource (browser tab), the only transport code
```

Backend: `scanner.ts` (git-aware scan) → `store.ts` (root confinement, cache, previews) →
`server.ts` (MCP tools + `ui://` resource) → `companion.ts` (loopback browser view). The dsh plugin
bundle is under `code/dsh-plugin/`.

## Verified surfaces

Verified on macOS against the built artifacts; details and dates in `README.md` and `logs/`.

- MCP over stdio and Streamable HTTP with a real client; path-escape and symlink escapes refused.
- Inline rendering in a minimal MCP Apps host (sandboxed iframe, AppBridge), including hosts that
  strip `_meta` (cached read, no rescan).
- Browser view in headless Chrome: hover, click, preview, filter, legend filter, zoom, breadcrumb,
  keyboard shortcuts, PNG export, view switch, settings popover and URL parameters.
- DeepSeek Harness `0.2.2-rc.5` and `0.2.3-alpha.3`: plugin installs, profile composes the row,
  server starts, tools register. Core `dsh` does not render MCP App views; community host plugins do.
- Large repo: `facebook/react` (7,284 files) scanned in ~0.5 s, 4,000 drawn.
- Docker image builds; scan and in-container MCP client work on a read-only mount.

## Open issues and risks

1. Keyed view hints fall back to one slot when a host supplies no tool-call id; ext-apps 2.0.4 only
   exposes one through `McpUiHostContext.toolInfo.id` or a result’s loose `_meta`. Parallel calls
   can still swap hints in such hosts; needs an id-carrying host to verify end to end.
2. `SourceCapabilities` is not extracted; poll cadence still branches on `source.kind`.
3. `chrome.ts` (262) and `app.ts` (260) are close to, but not under, the 250-line module rule;
   `chrome.render` is the remaining diffing block.
4. Browser coverage has no gap left on desktop Chrome; mobile viewport and touch remain untested.
5. Interaction-model extras deferred: hover dwell timing, micro-tile rule, touch long-press, canvas
   spatial arrows, adaptive poll backoff.
6. Core `dsh` shows tool cards, not MCP App views; the plugin's value depends on community host
   plugins. The map is still useful through the text summary and browser link.
7. Windows is untested; inline-host checks run against our own harness, not every commercial host.

## Iteration log

**2026-12-05 — poll policy, host automation, reduced motion and a11y checks.** `app/poll-policy.ts`
now holds the cadence rules (MCP 4 s / HTTP 2 s, pause at 3 failures) plus failure backoff (2×, 4×,
capped at 4×); `poll.ts` uses it with an unchanged public API. 11 tests cover plans, thresholds,
backoff and reset. `infra/scripts/host-check.mjs` drives the minimal MCP Apps host over CDP and
asserts delivery, `ui/initialize`, size reporting and zero console errors; with `&strip_meta=1` it
passes **6/6**, proving the cached-read fallback when a host drops `_meta`. `ui-check-views.mjs`
gained phase (i): emulated `prefers-reduced-motion` reaches the page, the treemap still paints,
`#set-animate` disables, clearing the emulation restores both; plus accessible names on every
toolbar button and list row, the settings `aria-haspopup`/`aria-expanded` round-trip, `#stage`
tabindex, `role=tree` with one roving tab stop, and `aria-live` on the live region. Suite is now
**43/43**. Phase (j) then injects axe-core (dev dependency) and scans both views against the WCAG
A/AA rules: **0 violations** in the list and the treemap, so the suite is **45/45**. Verified end to
end: typecheck clean, **255 pass / 0 fail**, build 297.3 KB / 82.9 KB gzip, browser **15/15** and
**45/45**, host **6/6**, all processes cleaned up.

**2026-12-05 — module split.** `chrome.ts` 395 → 257 and `app.ts` 291 → 260 with no behavior change:
`components/popover.ts` (dialog state, outside click, reduce-motion rule), `components/view-switch.ts`
(pressed state and click), `app/stage.ts` (mount/dispose, repaint, Save), `app/hover.ts` (card key,
anchor, refresh, reset), `app/toolbar.ts` (search/color/rescan/retry/save/fullscreen wiring) and
`app/panel-host.ts` (open, refresh, focus return); `withPreservedFocus` moved to `dom.ts`. Verified:
typecheck clean, **244 pass / 0 fail** (at the time), build 297.0 KB / 83.0 KB gzip, browser
**15/15** and **31/31**.

**2026-12-05 — iteration 2: hints, poll recovery, painter, browser coverage.** Four parallel
workstreams plus an integration verifier.

- **Keyed view hints.** `pendingView` is now a capped queue keyed by the tool call
  (`frontend/src/core/hints.ts`): a hint applies only to its own call, is deleted on use, and the
  oldest of more than 20 waiting entries is dropped. Hosts without ids keep the single fallback
  slot. 15 new tests cover out-of-order results, fallback, deletion, the cap and id extraction.
- **Visible poll recovery.** After three consecutive highlight failures the poller sets
  `pollPaused`; the toolbar shows “Live updates paused — Retry”. Retry, rescan, a visible tab or an
  `online` event restart polling and clear the chip. An ad-hoc CDP probe forced three failures:
  chip appears, click hides it, it stays hidden after a successful poll.
- **Painter uses tested colors.** `views/treemap/paint.ts` no longer has private color/label copies;
  it calls `tileColor`/`labelColor` from `core/colors.ts`, caches max churn per snapshot, and caches
  fitted labels (cap 2000). `backend/tests/paint.test.ts` proves painter and core agree.
- **Stronger browser suite.** `ui-check-views.mjs` grew phases (g) list keyboard — focus survives
  ArrowDown and Enter, file rows open the panel, directory rows keep focus in the list — and
  (h) settings persistence — compact/light survive reload, clearing storage restores defaults.
- **Focus is no longer a setting.** `?focus=` stays a render hint (zoom/select); it no longer
  becomes a persisted path filter, so a shared link cannot hide the map or rewrite saved filters.

Verified: typecheck clean; **243 pass, 0 fail, 17,157 assertions, 17 files**; build 295.9 KB / 82.5
KB gzip; browser **15/15** and **31/31**, no console errors; both processes cleaned up.

**2026-12-04 — pluggable UI layer.** Four parallel design docs and two reviews; settings runtime;
view contract + registry; treemap and list views; component extraction; settings popover; two
verification workflows. Fourteen review findings raised, thirteen fixed (see
`logs/2026-12-04-ui-layer-refactor.md`). Unit tests grew 154 → 220; browser suites added.

**2026-12-03 — first working product.** Scanner, git churn, hotspot ranking, MCP server with MCP
Apps resource, dsh plugin, loopback browser view, security hardening, Docker, demo recording,
stdio/HTTP/host/browser verification.

## Commands

```sh
bun run typecheck                  # backend + frontend
bun test                           # backend unit + e2e (real MCP clients)
bun run build                      # frontend bundle, then server bundle with UI copied in

# Browser checks: start the page, Chrome with CDP, then run each suite.
node backend/dist/index.js open data/fixtures/mini-repo --companion-port 4321
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/vibe-atlas-cdp about:blank
node infra/scripts/ui-check.mjs "<printed URL>" 9333
node infra/scripts/ui-check-views.mjs "<printed URL>" 9333

# Inline-in-chat host (real AppBridge): see infra/host-check/README.md for the two servers.
node infra/scripts/host-check.mjs "<host URL>&strip_meta=1" 9335
```

## Roadmap, in priority order

1. `SourceCapabilities`; adaptive backoff is in `poll-policy.ts`, a visible health state is next.
2. Verify keyed hints in a host that supplies tool-call ids (2.0.4 exposes only `toolInfo.id`).
3. Interaction model: hover dwell, micro-tile rule, touch long-press, canvas spatial arrows.
4. Mobile viewport and touch checks; Windows stays untested.
5. Decide the host-layer bet: a renderer for `dsh` communities vs. deeper MCP Apps polish.
