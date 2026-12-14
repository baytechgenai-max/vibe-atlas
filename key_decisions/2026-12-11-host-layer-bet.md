# Host-layer bet: build a dsh renderer, or deepen MCP Apps polish

Date: 2026-12-11 · Status: **Accepted (2026-12-11, owner)** · Scope: product direction, engine/host

**Decision:** option C. We do not build our own `dsh` renderer or host plugin; we do MCP Apps
polish plus bounded `dsh-mcp-apps` compatibility. The public issue asking `dsh-mcp-apps` to forward
`_meta` is approved; the owner posts it personally from the draft in
`reviews/2026-12-11-dsh-mcp-apps-issue-draft.md`. The opt-in `structuredContent` snapshot flag is
accepted in principle, off by default, and shipped as `--snapshot-in-result` (see Owner decisions).

PROGRESS roadmap item 5 and open issue 6: core `dsh` shows tool cards, not MCP App views, so the
inline map only appears in `dsh` through a community host plugin. Should Vibe Atlas build its own
renderer/host plugin for the `dsh` community, or keep investing in MCP Apps polish and treat `dsh`
as a text-and-browser-link host?

## Recommendation

**Do not build our own dsh renderer. Deepen MCP Apps polish, and spend a small, bounded effort on
compatibility with the one dsh host plugin that exists (`dsh-mcp-apps`).** Revisit if one of the
triggers at the end fires.

## Evidence (gathered 2026-12-11)

### Core `dsh` still does not render MCP App views

- `npm view @deepseek-ai/dsh versions`: newest is `0.2.3-alpha.4` (published 2026-12-05);
  `latest` is still `0.2.2-rc.5` (2026-11-18). Our plugin was verified on `0.2.2-rc.5` and
  `0.2.3-alpha.3`.
- `alpha.3` → `alpha.4` changed no dependency names. Neither depends on
  `@modelcontextprotocol/ext-apps`.
- I ran `npm pack` on 91 packages (`@deepseek-ai/dsh@0.2.3-alpha.4`, `dsh-web-app`, `dsh-mcp-client`,
  `dsh-mcp-resources`, `dsh-tool-present`, `dsh-agent-tool-presentation` and every `dsh-client-ui-*`
  package that `dsh-web-app` pulls in), extracted them under `/tmp/vibe-atlas-dsh-pack` and grepped
  without running any code. There were **0 hits** for `ext-apps`, `resourceUri`, `profile=mcp-app`,
  `ui://`, `mcp-app`, `ui_url` or `openai/outputTemplate`.
- The `dsh-mcp-client` README describes the design: "Image is the only durable rich-result
  bridge". A successful call becomes `{ content, structuredContent? }`, so `_meta` (where our map
  travels) is dropped, and embedded resources show up as diagnostics.
- A GitHub code search for `resourceUri` in `deepseek-ai/deepseek-harness` returns 0 results. The
  repository has about 293k stars and was last pushed 2026-12-05.
- Discussion #3998 (put `ui_url` and images in tool cards, with a ready branch) is open, has 1
  upvote and was last updated 2026-08-26. #2104 ("MCP Apps support for DeepSeek Harness") has 1
  upvote and was last updated 2026-08-15. Core has made no visible move since August.

### The community host plugin exists and is small. It also does not render our map by default.

- npm `dsh-mcp-apps` (katticot) is at `0.3.1` (2026-11-29). It had 1,481 downloads in the last
  month and 233 in the last week. The repository has 2 stars and was pushed 2026-12-02. It depends on
  `@modelcontextprotocol/ext-apps ^1.7.5`, whose wire protocol (`2026-01-26`) matches the
  ext-apps 2.0.4 we use. It requires a peer `dsh ^0.2.1-rc.5`, which excludes `0.3`.
- I read its packed `lib/` without running it:
  - It mounts one sandboxed iframe per tool call and sends `tool-input`, then `tool-result`. It
    sets no `toolInfo` in the host context, so our hints use the fallback slot. With one view per
    call that is correct.
  - **It returns `{ content, structuredContent }` only, so `_meta.atlas` never reaches the view.**
    The view then takes the stripped-`_meta` path and calls `atlas_data` through `tools/call`.
  - **App-initiated `tools/call` is gated by `allowAppToolCalls`, which defaults to `'deny'`.** In
    a default install the map cannot load, and previews and highlight polling fail too. It works
    only when the user sets `allowAppToolCalls: 'approve'` (needs an active agent turn) or
    `'allow'` (YAML only) for the vibe-atlas server.
- This is from static reading. We have not run `dsh-mcp-apps`, so treat the last two points as
  high-confidence but unverified.

### MCP Apps hosts are where the view already works

- The inline path is verified in our own AppBridge harness: single view, stripped `_meta`, and now
  two parallel calls with per-view `toolInfo.id` (11/11, see `logs/2026-12-11-engine-stream.md`).
- In `dsh`, the plugin still pays off without a renderer: the model gets the compact summary and
  the user gets the loopback browser link.

## Options

| | Cost | Reach | Risk |
|---|---|---|---|
| A. Our own dsh renderer/host plugin | High: React client slots, cordis internals, peer ranges that move every rc, plus OAuth, approval and CSP work that `dsh-mcp-apps` already does | Users of one host, inside the subset who would install a second host plugin | Core lands #3998 or real MCP Apps support and the plugin is obsolete. Competes with the only existing community plugin. |
| B. MCP Apps polish only | Low, and already under way | Every MCP Apps host (Claude, ChatGPT, VS Code and others) | dsh users never see the inline map |
| **C. B + bounded dsh-mcp-apps compatibility** | Low: one doc snippet, optionally one upstream PR, optionally one opt-in flag | B plus the dsh users who already run `dsh-mcp-apps` | Small. Each piece is reversible. |

## Proposed plan (option C)

1. Document the `dsh-mcp-apps` setup for Vibe Atlas: register it in `dsh-mcp-apps` instead of
   `dsh-mcp-client` (never both: tools show twice), and set `allowAppToolCalls` for it. The view's
   tool calls are read-only.
2. Upstream, propose that `dsh-mcp-apps` forward the tool result's `_meta` to the view. ext-apps types
   `ui/notifications/tool-result` params as a full `CallToolResult`, which includes `_meta`, and
   most MCP Apps rely on it for UI-only payloads. **This is a public post, so it needs owner
   approval.**
3. Optional, only if 2 stalls: an opt-in server flag that also puts the snapshot in
   `structuredContent`. That lets the view render without `_meta` and without app tool calls.
   It is opt-in because hosts that forward `structuredContent` to the model would pay
   hundreds of KB of context. Measure what `dsh-mcp-apps` sends to the model before shipping it.
4. Keep the `dsh` plugin as it is (stdio server, text summary, browser link).

## Owner decisions

Decided 2026-12-11 by the owner:

1. **Decision:** option C is approved. No dsh renderer or host plugin of our own.
2. **Decision:** the upstream issue to `katticot/dsh-mcp-apps` (forward `_meta`) is approved. The
   owner posts it personally; the draft is `reviews/2026-12-11-dsh-mcp-apps-issue-draft.md`. It
   only states what a static read of 0.3.1 showed. One correction to the framing above: the view
   *does* load, because `dsh-mcp-apps` takes `resourceUri` from the tool definition, which it keeps.
   What is lost is the result's `_meta` (the map), and no `toolInfo` is set in the host context.
3. **Decision:** the opt-in `structuredContent` snapshot flag is accepted in principle, **off by
   default**. It was small, so it shipped the same day: `--snapshot-in-result` or
   `VIBE_ATLAS_SNAPSHOT_IN_RESULT=1` adds `snapshot` and `atlasRev` to the `structuredContent` of
   `show_atlas` and `highlight_files`, and the view renders from it without an app tool call.
   It is tested (`cli.test.ts`, `source-revisions.test.ts`, and `token-budget.test.ts`, which also
   pins that the map stays out of `structuredContent` by default). It is documented in the README
   and the plugin README. Still open from step 3: measure what `dsh-mcp-apps` sends to the model
   before recommending the flag to its users.

## Revisit triggers

- Core `dsh` depends on `@modelcontextprotocol/ext-apps`, or greps of a new release hit
  `resourceUri` / `ui://`. Then re-verify the inline view in core and drop the compatibility work.
- Discussion #3998 merges. Then make sure the browser link is offered as `ui_url`.
- `dsh-mcp-apps` passes about 10k downloads/month, or a second host plugin appears. Then re-weigh
  option A against contributing to it.

Re-check commands: `npm view @deepseek-ai/dsh versions --json`,
`npm view @deepseek-ai/dsh@<v> dependencies`, `npm pack` into a scratch directory and grep, and
`npm view dsh-mcp-apps time dependencies`.
