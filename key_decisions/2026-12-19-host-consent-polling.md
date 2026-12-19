# 2026-12-19 — polling in hosts that ask before each view tool call

Status: decided by Claude (round 4, builder T9) for the owner; review pending. Amends
`2026-12-15-live-mode.md` (D3) point 4 ("the adaptive cadence stays for MCP host polls") and the
2026-12-05 poll policy (three failures pause the poller in every source).

## Context

The robot host check (`portfolio/REAL_HOST_CHECK.md`, robot section, note 1) ran the map in Open
WebUI 0.14.3, which asks the user to approve every tool call a view makes ("Tool call: vibeatlas:
atlas_data { … } Cancel / Confirm", arguments shown). The live-highlight poll is such a call, so a
user who only opened the map got a dialog every 4 to 12 s: 5 in 30 s. Three Cancels paused it
("Live updates paused. Tool call cancelled", Retry). Each dialog showed the project's absolute
path, because `atlas_data` took it as its `path` argument. Claude and ChatGPT may gate or
rate-limit view tool calls too; no MCP Apps capability says whether a host asks (checked in
ext-apps 2.0.4's `McpUiHostCapabilities`).

## Decision

1. **In a host, the view polls on its own only while the server watches files.** Without
   `--live` the map changes only with the agent's own calls (`highlight_files`, `show_atlas`),
   and their results bring the new map (pushed to this view, or a new view per call). The server
   says whether it watches in `_meta.atlasLive` on those results and `live` on `atlas_data`
   replies (`starting` until the watcher's first `git status` is done, so a host's first
   `show_atlas` does not miss it). Otherwise the chip becomes **"Live off — Turn on"**; the person
   can still turn polling on. Model-facing `structuredContent` does not grow a watcher field.
2. **One prompt at most before the person opts in.** A view call that takes longer than
   **2.5 s** to settle was most likely approved by a person (a highlight poll is answered from
   memory in milliseconds; a cached map read in tens). After such a poll the answer is shown and
   polling stops ("Live updates paused. This host asks you to approve each update, so the map
   stopped asking. Resume to check every 15 s."). If the slow call was the map read (a host that
   strips `_meta`), no poll is made at all. A forced rescan is not timed (it can take seconds), and
   a map read's reply says how long the server itself worked (`ms`, a scan on a loaded machine),
   which is not counted: only the time the host held the call is.
3. **The first failed host poll pauses**, with the host's words ("Tool call cancelled"). It was
   three. In a host that asks, a failure is usually the person saying no; two more questions are
   two more dialogs. The local page keeps three failures and its back-off.
4. **Only the person resumes a paused host poller.** The button reads **"Live updates paused —
   Resume"**. A shown tab, the network coming back and a rescan no longer restart it in a host
   (they still do on the local page, whose button still reads Retry).
5. **Resume and Turn on are opting in.** From then on slow answers no longer stop the poller; in
   a host seen asking (a slow poll, answered or refused, or a slow map read), the cadence is
   **15 s, easing to 60 s** while nothing changes, so the person approves at most four dialogs a
   minute and one a minute when idle. A refusal pauses again at once.
6. **No absolute path in a view's own tool call.** `show_atlas` / `highlight_files` results and
   `atlas_data` replies carry `ref`: the folder relative to the server's workspace root with `/`
   (`.` for the root, `src` for a subfolder), or for a folder outside it (`--allow-any-path`) an
   opaque handle `@` + 12 hex digits that the server maps back (after a restart an unknown handle
   says "Show the atlas again"). `atlas_data` and `file_preview` take it as `path`; absolute and
   relative paths still work, and an older server (no `ref`) still gets the absolute path. The
   idle highlight poll's reply does not carry `ref` (the view has it), so it is as small as before.

## Why not the alternatives

- **Detecting the gate only by time** misses a fast approver (the robot clicks Confirm within
  ~0.5 s); the "only with `--live`" rule (1) covers the default MCP configuration regardless.
  With `--live` and a person who approves in under 2.5 s, the view keeps polling: that is the
  remaining weak spot.
- **Never polling in a host until the person asks** would lose the first-run moment in hosts that
  do not ask (Claude's and the ext-apps basic host's views pulse on their own with `--live`).
- **A longer threshold** (5 s) would miss most people; a shorter one (1 s) would mistake a busy
  machine or a slow tunnel for a person. A false positive costs one Resume click, a false negative
  a dialog every 4–12 s.
- **A hash of the absolute path** as the folder id hides nothing new and breaks across restarts;
  the relative path is readable in the dialog and survives a restart.

## Measured

`infra/scripts/consent-check.mjs` (our host, `mode=consent`, headless Chrome), prompts before the
person opts in, 30 s windows, previous build → this branch: `--live` and the person declines
**3 → 1**; `--live` and the person approves after 3 s **6 → 1**; same with `_meta` stripped
**7 → 1** (the map read); no `--live` **3 → 0**; absolute paths in arguments: every call → none.
A host that asks nobody: still Live, and a file written on disk lights up with no agent call.
