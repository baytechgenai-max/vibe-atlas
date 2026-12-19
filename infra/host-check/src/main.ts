/** A minimal MCP Apps host: connects to the Vibe Atlas MCP server, mounts its ui:// view,
 *  calls show_atlas, and hands the result to the view through the official AppBridge.
 *
 *  Query parameters:
 *    server=<url>      MCP endpoint (default http://127.0.0.1:3191/mcp)
 *    token=<token>     bearer token the server printed; required, since the server must be
 *                      started with --allow-origin for this page, which turns its token on
 *    strip_meta=1      drop `_meta` from results, like hosts that strip it (and dsh-mcp-apps does)
 *    mode=parallel     two tool calls in flight at once, one view each, each view told its own
 *                      tool-call id through `McpUiHostContext.toolInfo.id` (ext-apps 2.x);
 *                      results are delivered in reverse order to provoke a hint swap
 *    echo_id=1         (parallel) also stamp the call id on the result's `_meta.toolInfo.id`, like a
 *                      host that echoes ids on notifications
 *    mode=cadence      one view, left alone: every tool call the view makes through the bridge is
 *                      recorded in `window.__polls` (time, arguments, reply size), and
 *                      `window.__agent(path)` plays the agent (highlight_files, result pushed to
 *                      the view), so a driver can time the view's poll cadence from outside
 *    mode=consent      one view in a host that asks the user before each tool call the view makes
 *                      (Open WebUI 0.14.3 does, with a "Tool call … Cancel / Confirm" dialog): each
 *                      such call is a "prompt", recorded in `window.__prompts` (time, tool,
 *                      arguments, answer); the stand-in user answers after `delay` ms with
 *                      `answer=approve|decline` (`ask=0`: a host that asks nobody); `window.__gate`
 *                      changes the answer later and `window.__agent(path)` plays the agent
 *    mode=bridge       one view, a host that accepts every request: each request the view makes
 *                      of the host (message, model context, download, display mode) is recorded
 *                      in `window.__bridge`, and `window.__host` sends the host's notifications
 *                      (context change, tool cancelled, teardown), so a driver can exercise every
 *                      App method the view uses
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

type Tool = Awaited<ReturnType<Client["listTools"]>>["tools"][number];
type Result = { isError?: boolean; _meta?: Record<string, unknown> } & Record<string, unknown>;

const status = document.getElementById("status")!;
const firstFrame = document.getElementById("view") as HTMLIFrameElement;
const log = (text: string) => { status.textContent = text; console.log("[host]", text); };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const params = new URLSearchParams(location.search);

/** Puts the view in `frame` and completes the AppBridge handshake. `label` tags log lines. */
async function mountView(
  client: Client, frame: HTMLIFrameElement, html: string, label: string, toolInfo?: { id: string; tool: Tool },
  extraCapabilities: Record<string, unknown> = {},
) {
  frame.srcdoc = html;
  const bridge = new AppBridge(client, { name: "atlas-host-check", version: "0.0.0" }, {
    openLinks: {}, serverTools: client.getServerCapabilities()?.tools,
    updateModelContext: { text: {} }, message: {}, ...extraCapabilities,
  }, {
    hostContext: {
      theme: "dark", platform: "web", displayMode: "inline",
      availableDisplayModes: ["inline", "fullscreen"],
      containerDimensions: { width: 1200, maxHeight: 6000 },
      styles: { variables: { "--color-background-primary": "#0e1116", "--color-text-primary": "#e6e9ef" } },
      ...(toolInfo ? { toolInfo } : {}),
    },
  });

  const tag = label ? `view ${label}` : "view";
  let resolveInit: () => void;
  const initialized = new Promise<void>((resolve) => (resolveInit = resolve));
  bridge.oninitialized = () => { log(`${tag} initialized`); resolveInit(); };
  bridge.onsizechange = (size) => log(`${label ? `${tag} ` : ""}size change ${size.width}x${size.height}`);
  bridge.onmessage = async () => ({});
  bridge.onopenlink = async () => ({});

  await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
  log(`${label ? `${tag} ` : ""}bridge connected`);
  // Real hosts wait for ui/initialize before sending tool data; the view drops early notifications.
  await Promise.race([initialized, sleep(8000)]);
  return bridge;
}

function prepare(result: Result, callId?: string): Result {
  // `&strip_meta=1` mimics hosts that drop `_meta`; the view must fall back to atlas_data.
  if (params.get("strip_meta") === "1") delete result._meta;
  if (callId && params.get("echo_id") === "1") result._meta = { ...(result._meta ?? {}), toolInfo: { id: callId } };
  return result;
}

async function single(client: Client, tool: Tool, html: string) {
  const bridge = await mountView(client, firstFrame, html, "");
  const args = { path: params.get("path") ?? undefined, color_by: params.get("color") ?? "language" };
  await bridge.sendToolInput({ arguments: args });
  const result = prepare((await client.callTool({ name: tool.name, arguments: args })) as Result);
  await bridge.sendToolResult(result as never);
  await sleep(1200);
  log(`tool result delivered (${result.isError ? "error" : "ok"})`);
  return { mode: "single", tool: tool.name, isError: result.isError === true };
}

/**
 * Two show_atlas calls with different presets, in flight together. The hints only travel in the
 * tool input (the server echoes colorBy, not the preset name the view reads), so a swapped or lost
 * hint shows up as the wrong color mode or animation setting in a view.
 */
async function parallel(client: Client, tool: Tool, html: string) {
  const second = firstFrame.cloneNode() as HTMLIFrameElement;
  second.id = "view-b";
  firstFrame.after(second);
  const calls = [
    { label: "A", id: "call-a", frame: firstFrame, args: { view: "review" } },
    { label: "B", id: "call-b", frame: second, args: { view: "onboarding" } },
  ];
  for (const call of calls) call.frame.name = call.id; // lets the CDP driver map frames to calls
  const bridges = await Promise.all(calls.map((call) => mountView(client, call.frame, html, call.label, { id: call.id, tool })));

  // The model emitted both calls: both inputs land before either result.
  await Promise.all(calls.map((call, i) => bridges[i]!.sendToolInput({ arguments: call.args })));
  const results = await Promise.all(calls.map((call) => client.callTool({ name: tool.name, arguments: call.args }) as Promise<Result>));
  // Deliver in reverse order: B finishes first.
  for (const i of [1, 0]) {
    const result = prepare(results[i]!, calls[i]!.id);
    await bridges[i]!.sendToolResult(result as never);
    log(`view ${calls[i]!.label} tool result delivered (${result.isError ? "error" : "ok"})`);
    await sleep(300);
  }
  await sleep(1500);
  return {
    mode: "parallel", tool: tool.name,
    isError: results.some((r) => r.isError === true),
    views: calls.map((call) => ({ name: call.id, args: call.args })),
  };
}

/** One tool call the view made through the bridge, as the host saw it. */
interface PollRecord { at: number; name: string; args: Record<string, unknown>; bytes: number; notModified: boolean; highlights: number | null }

/**
 * The poll cadence as a host sees it: the view's own `atlas_data` calls, timed at the bridge.
 * Nothing here drives the view; the CDP driver idles, moves the pointer and calls `__agent`.
 */
async function cadence(client: Client, tool: Tool, html: string) {
  const polls: PollRecord[] = [];
  (window as unknown as { __polls: PollRecord[] }).__polls = polls;
  // The bridge forwards the view's tools/call through `client.request`; record each one.
  const request = client.request.bind(client) as (req: { method: string; params?: Record<string, unknown> }, ...rest: unknown[]) => Promise<unknown>;
  (client as unknown as { request: typeof request }).request = async (req, ...rest) => {
    const at = performance.now();
    const result = await request(req, ...rest);
    if (req.method === "tools/call") {
      const params = req.params as { name: string; arguments?: Record<string, unknown> };
      const structured = (result as { structuredContent?: Record<string, unknown> }).structuredContent ?? {};
      polls.push({
        at, name: params.name, args: params.arguments ?? {},
        bytes: JSON.stringify(result).length,
        notModified: structured.notModified === true,
        highlights: Array.isArray(structured.highlights) ? structured.highlights.length : null,
      });
    }
    return result;
  };

  const bridge = await mountView(client, firstFrame, html, "");
  const args = { path: params.get("path") ?? undefined };
  await bridge.sendToolInput({ arguments: args });
  const raw = (await client.callTool({ name: tool.name, arguments: args })) as Result;
  // Read the file list before `strip_meta` drops it; the driver picks a file for `__agent` from it.
  const atlas = (raw._meta as { atlas?: { files: [string][] } } | undefined)?.atlas;
  const shown = prepare(raw);
  await bridge.sendToolResult(shown as never);
  log("tool result delivered (ok)");

  (window as unknown as { __agent: (path: string) => Promise<boolean> }).__agent = async (path: string) => {
    const input = { files: [{ path, kind: "editing", note: "host-check cadence" }] };
    await bridge.sendToolInput({ arguments: input });
    const result = prepare((await client.callTool({ name: "highlight_files", arguments: input })) as Result);
    await bridge.sendToolResult(result as never);
    log(`agent highlighted ${path}`);
    return result.isError !== true;
  };
  return { mode: "cadence", tool: tool.name, isError: shown.isError === true, files: (atlas?.files ?? []).slice(0, 5).map((f) => f[0]) };
}

/** One tool call the view made, as the consent dialog showed it, and the stand-in user's answer. */
interface PromptRecord { at: number; name: string; args: Record<string, unknown>; answer: "approve" | "decline" | "none"; settledMs?: number }

/**
 * A host that asks the user before each tool call a view makes. The view's calls are its app-only
 * tools (`atlas_data`, `file_preview`); the host's own `show_atlas` / `highlight_files` calls are
 * not asked about. Declining fails the call with Open WebUI's words, "Tool call cancelled".
 */
async function consent(client: Client, tool: Tool, html: string) {
  const prompts: PromptRecord[] = [];
  const gate = {
    ask: params.get("ask") !== "0",
    answer: (params.get("answer") === "decline" ? "decline" : "approve") as "approve" | "decline",
    delayMs: Number(params.get("delay") ?? 300),
  };
  Object.assign(window as unknown as Record<string, unknown>, {
    __prompts: prompts,
    __gate: (next: Partial<typeof gate>) => Object.assign(gate, next),
  });
  const viewTools = new Set(["atlas_data", "file_preview"]);
  const request = client.request.bind(client) as (req: { method: string; params?: Record<string, unknown> }, ...rest: unknown[]) => Promise<unknown>;
  (client as unknown as { request: typeof request }).request = async (req, ...rest) => {
    const call = req.params as { name?: string; arguments?: Record<string, unknown> } | undefined;
    if (req.method !== "tools/call" || !viewTools.has(call?.name ?? "")) return request(req, ...rest);
    const record: PromptRecord = { at: performance.now(), name: call!.name!, args: call!.arguments ?? {}, answer: gate.ask ? gate.answer : "none" };
    prompts.push(record);
    if (gate.ask) await sleep(gate.delayMs); // the person reads the dialog
    record.settledMs = performance.now() - record.at;
    if (record.answer === "decline") throw new Error("Tool call cancelled");
    return request(req, ...rest);
  };

  const bridge = await mountView(client, firstFrame, html, "");
  const args = { path: params.get("path") ?? undefined };
  await bridge.sendToolInput({ arguments: args });
  const result = prepare((await client.callTool({ name: tool.name, arguments: args })) as Result);
  await bridge.sendToolResult(result as never);
  log(`tool result delivered (${result.isError ? "error" : "ok"})`);
  (window as unknown as { __agent: (path: string) => Promise<boolean> }).__agent = async (path: string) => {
    const input = { files: [{ path, kind: "editing", note: "host-check consent" }] };
    await bridge.sendToolInput({ arguments: input });
    const pushed = prepare((await client.callTool({ name: "highlight_files", arguments: input })) as Result);
    await bridge.sendToolResult(pushed as never);
    log(`agent highlighted ${path}`);
    return pushed.isError !== true;
  };
  return { mode: "consent", tool: tool.name, isError: result.isError === true };
}

/** A request the view made of the host, as the host received it. */
interface BridgeRecord { method: string; params: Record<string, unknown> }

/**
 * One view and a host that grants everything the view can ask for. The driver clicks the view's
 * controls and calls `window.__host`; this side records what arrives. Together they cover every
 * App method the view uses, so a bundling change that dropped one shows up here.
 */
async function bridgeMode(client: Client, tool: Tool, html: string) {
  const calls: BridgeRecord[] = [];
  (window as unknown as { __bridge: BridgeRecord[] }).__bridge = calls;
  const bridge = await mountView(client, firstFrame, html, "", undefined, { downloadFile: {} });
  bridge.onmessage = async (params) => { calls.push({ method: "ui/message", params }); return {}; };
  bridge.onupdatemodelcontext = async (params) => { calls.push({ method: "ui/update-model-context", params }); return {}; };
  bridge.ondownloadfile = async (params) => {
    // Record the shape, not the image itself.
    const resource = (params.contents?.[0] as { resource?: { uri?: string; mimeType?: string; blob?: string } } | undefined)?.resource;
    calls.push({ method: "ui/download-file", params: { uri: resource?.uri, mimeType: resource?.mimeType, blobLength: resource?.blob?.length ?? 0 } });
    return {};
  };
  bridge.onrequestdisplaymode = async (params) => { calls.push({ method: "ui/request-display-mode", params }); return { mode: params.mode }; };

  const args = { path: params.get("path") ?? undefined };
  await bridge.sendToolInput({ arguments: args });
  const result = prepare((await client.callTool({ name: tool.name, arguments: args })) as Result);
  await bridge.sendToolResult(result as never);
  log(`tool result delivered (${result.isError ? "error" : "ok"})`);

  (window as unknown as { __host: unknown }).__host = {
    context: async (change: Record<string, unknown>) => { await bridge.sendHostContextChange(change as never); return true; },
    cancel: async () => { await bridge.sendToolCancelled({ reason: "host-check" }); return true; },
    teardown: async () => bridge.teardownResource({}),
  };
  return { mode: "bridge", tool: tool.name, isError: result.isError === true };
}

(async () => {
  const serverUrl = new URL(params.get("server") ?? "http://127.0.0.1:3191/mcp");
  const client = new Client({ name: "atlas-host-check", version: "0.0.0" });
  const token = params.get("token");
  await client.connect(
    new StreamableHTTPClientTransport(serverUrl, token ? { requestInit: { headers: { Authorization: `Bearer ${token}` } } } : undefined),
  );
  log("connected to server");

  const { tools } = await client.listTools();
  const tool = tools.find((t) => (t._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri);
  if (!tool) throw new Error("no tool with a ui resource");
  const resourceUri = (tool._meta as { ui: { resourceUri: string } }).ui.resourceUri;
  log(`tool ${tool.name} -> ${resourceUri}`);

  const resource = await client.readResource({ uri: resourceUri });
  const html = (resource.contents[0] as { text?: string }).text ?? "";

  const mode = params.get("mode");
  const outcome =
    mode === "parallel" ? await parallel(client, tool, html)
    : mode === "cadence" ? await cadence(client, tool, html)
    : mode === "bridge" ? await bridgeMode(client, tool, html)
    : mode === "consent" ? await consent(client, tool, html)
    : await single(client, tool, html);
  (window as unknown as { __atlas: unknown }).__atlas = { ...outcome, resourceUri };
})().catch((error) => { log(`FAILED ${error instanceof Error ? error.message : String(error)}`); console.error(error); });
