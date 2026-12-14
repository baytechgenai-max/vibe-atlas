/**
 * Records the demo GIF inputs: drives the browser map with the DevTools protocol while calling the
 * server's MCP endpoint to add highlights, and writes JPEG frames.
 *
 *   node infra/scripts/record-demo.mjs --page "<companion url>" --mcp "http://127.0.0.1:3193/mcp" \
 *     --out /tmp/atlas-frames --cdp 9336
 *
 * Then:
 *   ffmpeg -framerate 6.25 -i /tmp/atlas-frames/frame-%04d.jpg -vf \
 *     "scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer" \
 *     docs/assets/demo.gif
 *
 * Frames are captured by polling Page.captureScreenshot rather than Page.startScreencast: headless
 * Chrome only emits a screencast frame for some page changes, while screenshots are dependable.
 */
import fs from "node:fs";
import path from "node:path";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const page = args.get("--page");
const mcp = args.get("--mcp");
const out = args.get("--out") ?? "/tmp/atlas-frames";
const cdp = args.get("--cdp") ?? "9333";
if (!page || !mcp) {
  console.error("usage: node record-demo.mjs --page <url> --mcp <url> [--out dir] [--cdp port]");
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const target = await (await fetch(`http://127.0.0.1:${cdp}/json/new?${encodeURIComponent(page)}`, { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();
let frame = 0;
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    pending.get(message.id)(message.result);
    pending.delete(message.id);
  }
};
await new Promise((resolve) => (ws.onopen = resolve));
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++nextId;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) =>
  (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;

/** One JSON-RPC request against the stateless Streamable HTTP endpoint. */
let rpcId = 0;
async function rpc(method, params = {}, notify = false) {
  const body = notify ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id: ++rpcId, method, params };
  const response = await fetch(mcp, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
  });
  if (notify) return undefined;
  const text = await response.text();
  const data = text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6));
  return JSON.parse(data.find((line) => line.includes(`"id":${rpcId}`)) ?? data[0] ?? text);
}

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 700, deviceScaleFactor: 1, mobile: false });
for (let i = 0; i < 120; i++) {
  if (await evaluate("document.getElementById('message')?.hidden === true")) break;
  await sleep(100);
}

await rpc("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "vibe-atlas-demo", version: "0" },
});
await rpc("notifications/initialized", {}, true);

await send("Page.startScreencast", { format: "jpeg", quality: 82, maxWidth: 1100, maxHeight: 700, everyNthFrame: 1 });
const mouse = (type, x, y, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "none", ...extra });

// Capture at roughly 6.25 fps (160 ms apart) in the background while the scripted timeline runs.
let capturing = true;
const capture = (async () => {
  while (capturing) {
    const started = Date.now();
    const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 82 });
    fs.writeFileSync(path.join(out, `frame-${String(++frame).padStart(4, "0")}.jpg`), Buffer.from(shot.data, "base64"));
    await sleep(Math.max(0, 160 - (Date.now() - started)));
  }
})();

// 0.0s: settle; rest your eyes on the map.
await sleep(700);
// 0.7s: hover a large tile so the tooltip appears.
await mouse("mouseMoved", 820, 210);
await sleep(1200);
// 1.9s: the agent starts reading and editing; the highlights pulse in.
await rpc("tools/call", {
  name: "highlight_files",
  arguments: {
    files: [
      { path: "src/app-bridge.ts", kind: "editing", note: "adding tool-result fallback" },
      { path: "src/app.ts", kind: "reading" },
      { path: "src/message-transport.ts", kind: "reading" },
    ],
  },
});
await sleep(2600);
// 4.5s: switch to churn so the heat reads.
await evaluate("document.querySelector('[data-color=churn]').click()");
await sleep(1500);
// 6.0s: mark a problem and a finished file.
await rpc("tools/call", {
  name: "highlight_files",
  arguments: {
    files: [
      { path: "src/wire-compat.test.ts", kind: "issue", note: "flaky on CI" },
      { path: "src/index.ts", kind: "done" },
    ],
  },
});
await sleep(2200);
// 8.2s: zoom into a directory.
await mouse("mouseMoved", 300, 62);
await sleep(400);
await send("Input.dispatchMouseEvent", { type: "mousePressed", x: 300, y: 62, button: "left", clickCount: 1 });
await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 300, y: 62, button: "left", clickCount: 1 });
await sleep(1800);
capturing = false;
await capture;
console.log(`wrote ${frame} frames to ${out}`);
ws.close();
