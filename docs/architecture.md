# Architecture

Five pieces, one direction of data flow.

```
repo on disk
   │  scanner.ts        git ls-files, git log -z --name-only (churn), git status, file reads
   │  (scan-parse.ts: pure line counts, binary check, git output parsing)
   │  (churn-cache.ts: churn reused while HEAD is the same, no kept commit left the window, and
   │   the git config files (a system file that does not exist yet included), replace refs,
   │   grafts, the shallow file and GIT_* variables the log reads are unchanged; never for a
   │   shallow clone; count-cache.ts: line counts reused for files whose lstat stamp is unchanged;
   │   stopGit() ends a scan's git processes on shutdown)
   ▼
AtlasSnapshot           files as tuples: [path, lines, bytes, language, churn, lastCommit, flags]
   │  store.ts          workspace root confinement, scan cache, highlights, file previews
   │  revision.ts       revisions for change detection: files hash + highlight counter
   │  (revision-format.ts, scan-notes.ts: pure, shared with the view)
   ▼
server.ts               MCP tools: show_atlas, highlight_files, get_hotspots, session_recap, session_timeline, search_sessions, file_history, session_stats, session_digest, agent_overlaps, compare_folders, activity_heatmap, projects, top_commands, compare_agents (model)
   │                    atlas_data, file_preview (view only) + ui:// resource
   ├──────────► MCP Apps host renders the ui:// resource (our infra/host-check; run by a robot in
   │              MCP Inspector and Open WebUI, docs/HOST_RUNS.md)
   ├──────────► dsh plugin (code/dsh-plugin) registers the same server in DeepSeek Harness
   └──────────► companion.ts serves the same UI to a browser tab on 127.0.0.1
                        │
                        ▼
                 frontend/src/main.ts       bootstrap only
                 source.ts                  createSource(): picks a transport; re-exports the contract
                 source/types.ts            the Source contract, transport-free
                 source/mcp.ts | http.ts    McpSource (iframe, App Bridge) | HttpSource (browser tab)
                 app/store.ts + selectors   one state object, derived filters and totals
                 app/app.ts                 composition: chrome, stage, keyboard, polling, previews
                 app/stage.ts               mounts the selected view, repaints, Export → Save
                 app/poll.ts + poll-policy  poll loop; cadence, idle easing, backoff, pause threshold
                 app/chrome.ts + chrome-plan  what redraws for a state change (the plan is pure, tested)
                 app/live-text.ts           the live region's wording: language filter announcements (pure, tested)
                 views/treemap | views/list  swappable renderers behind core/view.ts
                 components/*               chrome pieces, each a small factory with no app imports
```

`source/types.ts` also declares each source's capabilities (`pollCost`, `layout`), so the app asks
"is a poll a tool call?" instead of branching on which transport it has. The import rules above are
enforced by `backend/tests/boundaries.test.ts`: views and components never reach the source,
settings runtime or app layer; only `source/mcp.ts` imports the MCP SDK; the two transports never
import each other; each source module stays under 250 lines.

## Why the UI is views over one store

`core/view.ts` is the whole contract: a view receives `ViewProps` (snapshot, current directory,
colors, filters, highlights, selection) and emits `ViewEvent`s (hover, activate, open). It has no
access to the source, the URL or storage. `core/registry.ts` lists the renderers, so the toolbar's
Map/List switch and `?ui=list` only change which one is mounted. Adding a third view is one folder
and one `register` call.

Small files stay reachable. A tile too small to draw or hit (the micro-tile rule in
`views/treemap/micro.ts`) is not lost: the small files under a folder without a header band become
one "small files" keyboard target on the canvas, and every file is a row in the list view.

`settings/` is a separate, pure configuration system: a versioned nine-key `ViewSettings`, presets
(`overview`, `review`, `onboarding`), and four precedence layers (defaults, URL, localStorage,
embed). Only `settings/bootstrap.ts` touches `location` or `localStorage`, and it degrades to memory
inside a sandboxed MCP iframe where storage access throws.

## Why the snapshot is tuples

A 4,000-file repository has 4,000 objects. As JSON objects with named keys that is megabytes; as
tuples with an index-shared language table it stays under a few hundred KB, which matters because
the snapshot travels inside an MCP tool result.

## Why the map travels out of band

The model reads the text summary and `structuredContent`: totals, language shares, top
directories, hotspots and the newest highlights. Both are held to a budget that does not grow with
the repository or the highlight count (200 highlights cost about 700 tokens; notes are clipped and
only the newest few are listed). The full snapshot rides in `_meta.atlas`, with its revision in
`_meta.atlasRev`; the view reads both, and hosts keep `_meta` out of the model's context. Hosts that
strip `_meta` entirely are covered by the `atlas_data` tool, which the view calls on demand; that
tool carries `_meta.ui.visibility: ["app"]`, so it is hidden from the model.

## Why highlights poll

MCP Apps has no server-to-view push channel in the stable spec. The view polls `atlas_data`
(highlights only) every two seconds in a browser and four seconds inside a host; a browser stops
after three failures, while in a host it stops after the first (the person may have declined) and
waits for Resume, and it pauses while the tab is hidden. A quiet map eases the cadence (2 → 4 → 8 s in a
browser, 4 → 8 → 12 s in a host) and any input or pushed result snaps it back. A highlight for a
file the map has not seen triggers a rescan, so files created mid-session appear.

The browser view's companion goes one step further (live mode, `docs/live-mode.md`): a poll that
sends `wait` with a current `If-None-Match` is held until the highlights change, or 25 s, and the
view asks again right after each answer. Agent highlights and live-mode pulses (`changed`, written
by the file watcher in `live-watch.ts`, never shown to the model) then reach the tab at once. The
first poll after a start or Retry is never held, so the health chip never waits on a hold.

Polls are conditional. Every reply carries a revision (`rev` over MCP, an `ETag` over HTTP), and
the view sends it back (`since`, `If-None-Match`). While nothing changed the server answers
`{ notModified: true, rev }` or a bodiless 304, so an idle poll costs the same few hundred bytes
whether the map holds no highlights or 200. A map read whose files are unchanged gets only the
highlights, when they moved. Callers that send no revision get the full reply as before.

A map revision is `<files>.<highlights>`, and its second half is the very revision a highlight poll
returns (`revision-format.ts`). So when the view gets a map (pushed in `_meta`, or read by a host
that strips it), it already knows the highlight revision, and its next highlight poll is "not
modified" instead of one more full list per agent update. The browser view does the same with the
two ETags.

## Security boundaries

- `store.ts` is the only place that turns caller input into filesystem paths. It resolves, follows
  symlinks, and checks containment against the workspace root before anything is read.
- `companion.ts` is the only network listener besides the optional MCP HTTP transport. Both bind to
  `127.0.0.1`; the companion additionally requires a per-process token and a loopback `Host`.
- The MCP HTTP transport sends CORS headers only to the exact origins named with `--allow-origin`
  (none by default: a request from any other browser origin gets 403). Allowing an origin turns on
  a bearer token (`--token`, or generated and printed at start-up), required on `/mcp`.
- Printed documents (Markdown, HTML, CSV, `recap --export`) escape every transcript string for
  their format, load nothing (CSS — and the recap's replay script — by CSP hash only), mask
  secrets and write the home folder as `~`; the shared escapers live in `html-doc.ts`.
- Parsers read transcripts as data: own-property lookups only (no prototype chain), linear
  regexes over transcript text (a long run of hyphens or whitespace cannot backtrack), and
  `import` is bounded to 25 MB and 100,000 items per array.

## Failure behavior

- Missing `git`: the scan still runs, churn and age fall back to zero and the summary says so; the
  churn and age legends say there is no history (or no commits in the window, with
  `--churn-days`).
- Nothing to draw: the view says why (empty, or only ignored and dependency folders) and what to
  map instead.
- Unreadable root: a "Permission denied" error that names the folder, never an empty map.
  Unreadable subfolders and files: counted in `totals.unreadable`, left out (folders) or drawn
  without a line count (files), and named in a note above the map and in the model's summary.
- More files than `--max-files` (4,000): the largest are drawn; `totals.truncated` counts the rest
  (including paths past the 250,000-candidate ceiling), and the stats line, the note bar and the
  summary say how to draw more. The wording comes from `scan-notes.ts`, shared by all three.
- A missing directory: "Directory not found", with the path it looked for.
- Oversized files: binary sniff on the first 8 KB, otherwise an estimated line count, flagged.
- A scan failure surfaces as an MCP error result; the server stays alive.
- The companion failing to bind does not stop the MCP server; it logs and continues.
