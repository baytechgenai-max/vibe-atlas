# infra/host-check

A minimal **MCP Apps host** of our own, for verifying the inline-in-chat path as the MCP Apps
specification defines it (hosts such as Claude, ChatGPT and VS Code implement the same spec; this
harness is not one of them, and passing here does not prove those hosts render the map): connect to the server over Streamable HTTP, list tools, read the `ui://` resource,
mount it in a sandboxed iframe, and deliver the tool result through the official
[`AppBridge`](https://github.com/modelcontextprotocol/ext-apps).

```sh
cd infra/host-check
bun install
bun run build

# 1. Server with a directory to map. The harness page runs on another origin, so name it:
#    the server refuses every browser origin it was not given, and allowing one turns on a
#    bearer token, printed on the "token:" line.
node ../../backend/dist/index.js --http --root /path/to/project --no-companion --port 3191 \
  --allow-origin http://127.0.0.1:4320

# 2. Serve this harness (any static server on 127.0.0.1 works).
python3 -m http.server 4320 --bind 127.0.0.1 --directory dist

# 3. Open http://127.0.0.1:4320/?server=http%3A%2F%2F127.0.0.1%3A3191%2Fmcp&token=<printed token>
```

`<harness URL>` below means the URL from step 3, with the token.

Modes, as query parameters on the harness URL:

| Parameter | What it proves |
|---|---|
| (none) | one view, handshake, size report, result delivery (6 checks) |
| `&strip_meta=1` | same, with `_meta` removed from the result: the view falls back to `atlas_data` |
| `&mode=parallel` | two `show_atlas` calls in flight (`view: review` and `view: onboarding`), one view each, each given its tool-call id in `McpUiHostContext.toolInfo.id`; results delivered in reverse order; each view must show its own preset (11 checks) |
| `&mode=parallel&echo_id=1` | same, and the host also stamps `_meta.toolInfo.id` on each result |
| `&mode=cadence` | (server started with `--live`: without it the view stands by and makes no poll) one view left alone, its `atlas_data` calls timed at the bridge (`window.__polls`): 4 s gaps, 8 s after four quiet polls, a snap back to 4 s on pointer input inside the iframe and on a pushed `highlight_files` result (`window.__agent(path)`), the chip staying Live while eased, idle polls sending `since` and getting `notModified`, and the first poll after a pushed change already `notModified` (the pushed map carried the new revision) with the highlight shown in the iframe's legend (16 checks, about 70 s; 17 with `&strip_meta=1`, which adds the view's map read after the push) |
| `&mode=consent` | a host that asks the user before each tool call the view makes, like Open WebUI 0.14.3: every `atlas_data` / `file_preview` call is a prompt (`window.__prompts`: time, arguments, answer), answered after `&delay=<ms>` (300) with `&answer=approve\|decline`, or never asked (`&ask=0`); `window.__gate({ answer, delayMs })` changes the answer, `window.__agent(path)` pushes a `highlight_files` result. Driven by `infra/scripts/consent-check.mjs`, which starts its own servers and Chrome |
| `&mode=bridge` | every App method the view uses, end to end: Fullscreen (`requestDisplayMode`), Save (`downloadFile`, a PNG), opening a file (`updateModelContext`), an Ask action (`sendMessage`), then a host theme change, a cancelled call and a teardown, each seen by the view (13 checks). The UI bundle declares the MCP client side-effect free (`frontend/vite.config.ts`); this mode is what shows no bridge call was dropped |

Run it with `node infra/scripts/host-check.mjs "<harness URL>" <cdp-port>`. The driver closes its tab
at the end: each harness tab holds a Streamable HTTP stream open, and Chrome's six-connections-per-host
limit makes leftover tabs stall the next run at "connecting".

The page logs each handshake step (`connected`, `view initialized`, `size change`, `tool result
delivered`) and sets `window.__atlas` when it finishes. The screenshot in
[`docs/assets/atlas-inline-host.png`](../../docs/assets/atlas-inline-host.png) was taken this way.

Two details worth knowing if you change it:

- `PostMessageTransport(target, source)` sends to `target` and accepts messages whose
  `event.source` is `source`. The host constructs it as
  `new PostMessageTransport(iframe.contentWindow, iframe.contentWindow)`; passing `window` first
  makes the host post messages to itself.
- Wait for `oninitialized` before sending tool input or results. A view that has not finished its
  `ui/initialize` handshake drops early notifications.
- ext-apps 2.0.4's `App` validates `ui/notifications/tool-input` params as `{ arguments }` only, so
  an id a host adds to the input is stripped before the view sees it. A result keeps its `_meta`.
  The spec-defined place for the id is `hostContext.toolInfo.id`, which is per view.
