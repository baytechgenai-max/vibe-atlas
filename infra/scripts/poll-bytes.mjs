#!/usr/bin/env node
/**
 * Bytes on the wire for one idle poll, over both transports the view uses.
 *
 *   node infra/scripts/poll-bytes.mjs <dir to map> [mcp port] [companion port]
 *
 * Starts the built server (`--http` plus the companion page) on `<dir>`, places 0, 20 and 200
 * highlights, then repeats the polls a view makes when nothing changes:
 *
 * - MCP: `atlas_data { highlights_only }` (every 4-12 s inside a host) and `atlas_data {}` (the
 *   snapshot read a `_meta`-stripping host makes on each pushed result), as raw Streamable HTTP
 *   POSTs, the same bytes a host relays;
 * - companion: `GET /api/highlights` (every 2-8 s in a browser tab) and `GET /api/atlas`.
 *
 * Each poll after the first sends what the previous reply offered: `since` (MCP) or
 * `If-None-Match` (companion). A server without change detection ignores both, so the same script
 * measures the before and after. Counts are status line + headers + body, both directions.
 */
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "..", "backend", "dist", "index.js");
const [dir, mcpPort = "4455", companionPort = "4456"] = process.argv.slice(2);
if (!dir) {
  console.error("usage: node infra/scripts/poll-bytes.mjs <dir> [mcp port] [companion port]");
  process.exit(2);
}

/** One HTTP exchange; returns status, headers, body and the bytes each way. */
function exchange(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.request(
      { hostname: target.hostname, port: target.port, path: target.pathname + target.search, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const payload = Buffer.concat(chunks);
          const statusLine = `HTTP/1.1 ${res.statusCode} ${res.statusMessage}\r\n`.length;
          let headerBytes = 2;
          for (let i = 0; i < res.rawHeaders.length; i += 2) headerBytes += res.rawHeaders[i].length + res.rawHeaders[i + 1].length + 4;
          let requestBytes = `${method} ${target.pathname}${target.search} HTTP/1.1\r\n`.length + 2;
          for (const [k, v] of Object.entries(req.getHeaders())) requestBytes += k.length + String(v).length + 4;
          requestBytes += body ? Buffer.byteLength(body) : 0;
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: payload.toString("utf8"),
            down: statusLine + headerBytes + payload.length,
            downBody: payload.length,
            up: requestBytes,
          });
        });
      },
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

let id = 0;
/** A raw Streamable HTTP tool call: returns the CallToolResult plus the byte counts. */
async function mcpCall(name, args) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } });
  const res = await exchange(`http://127.0.0.1:${mcpPort}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
      "content-length": Buffer.byteLength(body),
    },
    body,
  });
  const json = res.text.startsWith("{") ? res.text : res.text.split("\n").find((l) => l.startsWith("data: "))?.slice(6);
  const message = JSON.parse(json ?? "{}");
  if (!message.result) throw new Error(`${name} failed: ${res.text.slice(0, 300)}`);
  return { ...res, result: message.result };
}

function startServer() {
  const child = spawn(process.execPath, [entry, "--http", "--port", mcpPort, "--companion-port", companionPort, "--root", dir], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  return new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${stderr}`)), 20_000);
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      const match = /browser view: (\S+)/.exec(stderr);
      if (/listening on/.test(stderr) && match) {
        clearTimeout(timer);
        resolve({ child, companion: match[1] });
      }
    });
    child.once("exit", (code) => reject(new Error(`server exited ${code}:\n${stderr}`)));
  });
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function measureMcp(args) {
  let since;
  const rows = [];
  for (let i = 0; i < 5; i++) {
    const r = await mcpCall("atlas_data", since ? { ...args, since } : args);
    since = r.result.structuredContent?.rev ?? since;
    rows.push(r);
  }
  const idle = rows.slice(1); // the first poll has nothing to compare against
  return { first: rows[0].down, down: median(idle.map((r) => r.down)), up: median(idle.map((r) => r.up)) };
}

async function measureHttp(companion, endpoint) {
  const url = new URL(companion);
  url.pathname = endpoint;
  let etag;
  const rows = [];
  for (let i = 0; i < 5; i++) {
    const r = await exchange(url.toString(), { headers: etag ? { "if-none-match": etag } : {} });
    etag = r.headers.etag ?? etag;
    rows.push(r);
  }
  const idle = rows.slice(1);
  return { first: rows[0].down, down: median(idle.map((r) => r.down)), up: median(idle.map((r) => r.up)), status: idle[0].status };
}

const { child, companion } = await startServer();
try {
  // Real file names from the scan, so every highlight lands on a tile.
  const show = await mcpCall("show_atlas", {});
  const files = show.result._meta.atlas.files.map((f) => f[0]);
  const note = "Reading the request pipeline to see where the retry budget is spent; ".repeat(4).slice(0, 280);
  const results = [];
  for (const count of [0, 20, 200]) {
    await mcpCall("highlight_files", { files: [], replace: true });
    for (let i = 0; i < count; i += 100) {
      const batch = files.slice(i, Math.min(count, i + 100)).map((p) => ({ path: p, kind: "reading", note }));
      await mcpCall("highlight_files", { files: batch });
    }
    results.push({
      highlights: count,
      "mcp highlights": await measureMcp({ highlights_only: true }),
      "mcp snapshot": await measureMcp({}),
      "http highlights": await measureHttp(companion, "/api/highlights"),
      "http atlas": await measureHttp(companion, "/api/atlas"),
    });
  }
  console.log(`dir: ${dir} (${files.length} files)`);
  console.log("bytes per idle poll, response (request) — first poll in brackets");
  for (const row of results) {
    const cells = Object.entries(row)
      .filter(([k]) => k !== "highlights")
      .map(([k, v]) => `${k}: ${v.down} (${v.up}) [${v.first}]${v.status ? ` ${v.status}` : ""}`);
    console.log(`${String(row.highlights).padStart(3)} highlights | ${cells.join(" | ")}`);
  }
} finally {
  child.kill("SIGTERM");
}
