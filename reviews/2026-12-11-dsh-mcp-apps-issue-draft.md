# Draft: issue for `katticot/dsh-mcp-apps` (forward the tool result's `_meta`)

Status: **draft, not posted.** The owner approved the issue on 2026-12-11 and posts it personally
(`key_decisions/2026-12-11-host-layer-bet.md`, plan step 2). Nothing below has been sent anywhere.

Before posting:

- Re-check the newest `dsh-mcp-apps` release (`npm view dsh-mcp-apps version time`). If it is newer
  than 0.3.1, re-read `lib/index.js` and `lib/client.js`, and drop this issue if `_meta` is already
  forwarded.
- Search the repository's open issues and PRs for `_meta` first.
- Everything in the issue comes from reading the packed 0.3.1 `lib/` (static reading on
  2026-12-11). We have not run `dsh-mcp-apps`. The issue says so; keep that sentence.
- Line numbers refer to the published 0.3.1 build. They are there to help the maintainer find the
  code, and may not match the source tree.

---

**Title:** Forward the tool result's `_meta` to MCP App views in `ui/notifications/tool-result`

Hi, and thanks for `dsh-mcp-apps`. It is the only way we know of to render MCP App views inside
DeepSeek Harness.

### Problem

When a UI tool returns a result, the view receives `content` and `structuredContent`, but not the
result's `_meta`. Many MCP Apps put view-only data in `_meta`, because it is the one part of a
`CallToolResult` that hosts do not pass to the model. For such an app the view gets the call, but
not the data it needs to render.

What we saw when reading the published 0.3.1 build (we have not run it yet):

- `lib/index.js`, in the tool definition's `execute` (around lines 1315–1341): the result from
  `callToolForServer` is rebuilt as `{ content, structuredContent?, _sessionToken? }`, so
  `result._meta` is dropped. The output schema (around lines 1277–1292) also lists only `content`,
  `structuredContent` and `_sessionToken`, with `additionalProperties: false`.
- `presentationMeta` passes that rebuilt value on as `mcpApp.result`, and `lib/client.js`
  (`McpAppToolView`, around lines 8909–8945) sends `call.result` to the view with
  `bridge.sendToolResult(...)`. The view's `ui/notifications/tool-result` therefore has no `_meta`.
- The view's fallback is to fetch its data with an app-initiated `tools/call`. That is gated by
  `allowAppToolCalls`, which defaults to `'deny'`. That is a sensible default, but it means that in
  a default install such a view can neither receive its data nor ask for it.

The view itself does load: the `ui://` resource URI is read from the tool definition's
`_meta.ui.resourceUri`, which is kept.

### Minimal reproduction

An MCP server with one UI tool whose result carries data only in `_meta`:

```ts
// server.ts: ext-apps 2.x with the v2 TypeScript SDK. With ext-apps 1.x, import McpServer
// and StdioServerTransport from "@modelcontextprotocol/sdk/server/{mcp,stdio}.js" instead.
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";

const URI = "ui://meta-probe/view.html";
const server = new McpServer({ name: "meta-probe", version: "0.0.1" });

registerAppTool(server, "probe", {
  description: "Returns a payload for the view in _meta.",
  inputSchema: z.object({}),
  _meta: { ui: { resourceUri: URI } },
}, async () => ({
  content: [{ type: "text", text: "probe ran" }],
  _meta: { viewPayload: { hello: "view" } },
}));

registerAppResource(server, "Meta probe", URI, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
  contents: [{ uri: URI, mimeType: RESOURCE_MIME_TYPE, text: VIEW_HTML }],
}));

await server.connect(new StdioServerTransport());
```

`VIEW_HTML` is a page that uses `App` from `@modelcontextprotocol/ext-apps` and shows what arrives:

```ts
app.ontoolresult = (result) => {
  document.body.textContent = JSON.stringify(result._meta ?? "no _meta");
};
```

1. Register the server with `dsh-mcp-apps` (default settings).
2. Ask the agent to call `probe`.
3. Expected: the view shows `{"viewPayload":{"hello":"view"}}`. From the code above, we expect it
   to show `"no _meta"`.

### Expected behaviour

The ext-apps protocol types `ui/notifications/tool-result` params as the standard MCP
`CallToolResult` (`CallToolResultSchema` in the bundled `lib/client.js`, around line 8204), and
`CallToolResult` includes the optional `_meta`. A view should receive the result as the server
returned it, `_meta` included, while the model keeps seeing only `content` (and `structuredContent`,
if the host passes it on).

### Suggested change

- In `execute`, keep `_meta` when the server sent one:
  `...(result._meta !== undefined ? { _meta: result._meta } : {})`, and add `_meta: {}` to the
  output schema's `properties`. `presentationMeta` already removes only `_sessionToken`, so `_meta`
  would then reach `sendToolResult` unchanged.
- We have not checked whether DeepSeek Harness passes a tool's full output value (beyond `render`,
  which uses `content` only) to the model. If it does, `_meta` would be better kept out of that
  value. For example, it could be stored next to the session token and attached only in
  `presentationMeta`.
- Optional, related: `createBridgeLifecycle` creates the `AppBridge` without a host context, so
  views get no `toolInfo` (the `tools/call` request id and the tool definition). It is an optional
  field, and with one iframe per call it is not needed to keep views apart. It does let a view tie
  itself to the call that opened it, so passing `hostContext: { toolInfo: { id, tool } }` would be
  welcome if it is easy to do.

### Offer to help

We maintain an MCP App that hits this (Vibe Atlas, a codebase map whose file list travels in
`_meta` so it never reaches the model). We are happy to open a PR with the change above and a test,
or to test a pre-release against our app. Just say which you would prefer.
