/**
 * End-to-end tests: a real MCP client drives the built server over stdio, and the
 * companion page is exercised over HTTP. Requires `bun run build` first.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { openHints, startCompanion, type Companion } from "../src/companion.ts";
import { RESOURCE_URI } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import type { AtlasSnapshot, Highlight } from "../src/types.ts";
import { removeTempDir } from "./support/tmp.ts";

const ENTRY = path.join(import.meta.dir, "..", "dist", "index.js");

let tmp: string;
let repo: string;

interface ToolResult {
  isError?: boolean;
  content?: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

const textOf = (result: ToolResult): string => (result.content ?? []).map((c) => c.text ?? "").join("\n");

function write(rel: string, content: string): void {
  const full = path.join(repo, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function git(...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd: repo,
    stdio: "ignore",
  });
}

beforeAll(() => {
  if (!fs.existsSync(ENTRY)) throw new Error(`Built server not found at ${ENTRY}. Run \`bun run build\` first.`);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-e2e-")));
  repo = path.join(tmp, "project");
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(tmp, "secret.txt"), "outside the workspace\n");
  git("init", "-q", "-b", "main");
  write("src/server.ts", "export const port = 1;\n".repeat(200));
  write("src/routes/users.ts", "export const users = [];\n".repeat(40));
  write("README.md", "# Project\n");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  fs.appendFileSync(path.join(repo, "src/server.ts"), "export const more = 2;\n");
  git("commit", "-q", "-am", "more");
});

afterAll(() => {
  removeTempDir(tmp);
});

describe("MCP server over stdio", () => {
  let client: Client;

  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> =>
    (await client.callTool({ name, arguments: args })) as ToolResult;

  beforeAll(async () => {
    client = new Client({ name: "vibe-atlas-e2e", version: "0.0.0" });
    await client.connect(
      new StdioClientTransport({ command: "node", args: [ENTRY, "--stdio", "--root", repo, "--no-companion"], stderr: "ignore" }),
    );
  });

  afterAll(async () => {
    await client.close();
  });

  test("lists tools with MCP Apps metadata", async () => {
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    expect([...byName.keys()].sort()).toEqual(["activity_heatmap", "agent_overlaps", "atlas_data", "compare_agents", "compare_folders", "compare_sessions", "file_history", "file_preview", "get_hotspots", "highlight_files", "projects", "search_sessions", "session_digest", "session_recap", "session_stats", "session_timeline", "show_atlas", "top_commands"]);
    const ui = (name: string) => (byName.get(name)?._meta as { ui?: { resourceUri?: string; visibility?: string[] } } | undefined)?.ui;
    expect(ui("show_atlas")?.resourceUri).toBe(RESOURCE_URI);
    expect(ui("highlight_files")?.resourceUri).toBe(RESOURCE_URI);
    expect(ui("atlas_data")?.visibility).toEqual(["app"]);
    expect(ui("file_preview")?.visibility).toEqual(["app"]);
    expect(ui("get_hotspots")).toBeUndefined();
    expect(ui("session_recap")).toBeUndefined();
    expect(byName.get("session_recap")?.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("show_atlas")?.annotations?.readOnlyHint).toBe(true);
  });

  test("every string input has a size limit, and an oversized one is refused before it reaches the server", async () => {
    const { tools } = await client.listTools();
    const unbounded: string[] = [];
    const walk = (schema: Record<string, unknown> | undefined, at: string) => {
      if (!schema) return;
      if (schema.type === "string" && schema.maxLength === undefined && schema.enum === undefined) unbounded.push(at);
      for (const [key, sub] of Object.entries((schema.properties as Record<string, Record<string, unknown>>) ?? {})) walk(sub, `${at}.${key}`);
      if (schema.items) walk(schema.items as Record<string, unknown>, `${at}[]`);
    };
    for (const tool of tools) walk(tool.inputSchema as Record<string, unknown>, tool.name);
    expect(unbounded).toEqual([]);
    // Refused at validation: an error result or a protocol error, depending on the SDK's version.
    const refused = await call("show_atlas", { path: "x".repeat(5000) }).then((result) => result.isError === true, () => true);
    expect(refused).toBe(true);
  });

  test("serves the UI as an MCP App resource", async () => {
    const { contents } = await client.readResource({ uri: RESOURCE_URI });
    const first = contents[0] as { uri: string; mimeType?: string; text?: string };
    expect(first.uri).toBe(RESOURCE_URI);
    expect(first.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(first.text).toContain("<title>Vibe Atlas</title>");
    expect(first.text).toContain('id="map"');
    // Single-file bundle: nothing may be fetched from the network.
    expect(first.text).not.toMatch(/<script[^>]+src=/);
    expect(first.text).not.toMatch(/<link[^>]+href=/);
  });

  test("show_atlas returns a text summary, a compact structure and the full map", async () => {
    const result = await call("show_atlas", { color_by: "churn", focus: "src" });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain("Vibe Atlas for project (main)");
    expect(textOf(result)).toContain("src/server.ts");

    const summary = result.structuredContent as { totals: { files: number }; view: { colorBy: string; focus: string }; files?: unknown };
    expect(summary.totals.files).toBe(3);
    expect(summary.view).toEqual({ colorBy: "churn", focus: "src" });
    expect(summary.files).toBeUndefined(); // the file list stays out of the model's context

    const snapshot = result._meta?.atlas as AtlasSnapshot;
    expect(snapshot.files.map((f) => f[0])).toEqual(["README.md", "src/routes/users.ts", "src/server.ts"]);
    expect(snapshot.files.find((f) => f[0] === "src/server.ts")?.[4]).toBe(2);
  });

  test("show_atlas maps a subdirectory", async () => {
    const result = await call("show_atlas", { path: "src" });
    const snapshot = result._meta?.atlas as AtlasSnapshot;
    expect(snapshot.name).toBe("src");
    expect(snapshot.files.map((f) => f[0])).toEqual(["routes/users.ts", "server.ts"]);
  });

  test("highlights persist and reach the view through atlas_data", async () => {
    const result = await call("highlight_files", {
      files: [
        { path: "src/server.ts", kind: "editing", note: "adding rate limiting" },
        { path: "README.md", kind: "planned" },
      ],
    });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain("[editing] src/server.ts — adding rate limiting");
    // A highlight must not steer the view: no forced focus or color change.
    expect(result.structuredContent?.view).toEqual({});

    const polled = await call("atlas_data", { highlights_only: true });
    const highlights = polled.structuredContent?.highlights as Highlight[];
    expect(highlights.map((h) => [h.path, h.kind])).toEqual([
      ["src/server.ts", "editing"],
      ["README.md", "planned"],
    ]);

    const full = await call("atlas_data", {});
    expect((full.structuredContent?.snapshot as AtlasSnapshot).highlights.length).toBe(2);

    await call("highlight_files", { files: [], replace: true });
    const cleared = await call("atlas_data", { highlights_only: true });
    expect(cleared.structuredContent?.highlights).toEqual([]);
  });

  test("get_hotspots ranks by churn and size", async () => {
    const result = await call("get_hotspots", { limit: 2 });
    const hotspots = result.structuredContent?.hotspots as { path: string; churn: number }[];
    expect(hotspots[0]).toMatchObject({ path: "src/server.ts", churn: 2 });
    expect(hotspots.length).toBeLessThanOrEqual(2);
    expect(textOf(result)).toContain("1. src/server.ts");
  });

  test("file_preview returns leading lines", async () => {
    const result = await call("file_preview", { file: "README.md" });
    expect(result.structuredContent).toMatchObject({ file: "README.md", binary: false, lines: ["# Project", ""] });
  });

  test("requests that leave the workspace root are refused", async () => {
    for (const attempt of [
      call("show_atlas", { path: ".." }),
      call("show_atlas", { path: tmp }),
      call("atlas_data", { path: "/" }),
      call("file_preview", { file: "../secret.txt" }),
      call("file_preview", { file: path.join(tmp, "secret.txt") }),
      call("highlight_files", { files: [{ path: "../secret.txt" }] }),
    ]) {
      const result = await attempt;
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("outside");
      expect(textOf(result)).not.toContain("outside the workspace\n"); // file contents never leak
    }
  });

  test("invalid input is reported as an error, not a crash", async () => {
    const missing = await call("show_atlas", { path: "does-not-exist" });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toContain("Directory not found");
    // The server is still responsive afterwards.
    expect((await call("get_hotspots")).isError).toBeFalsy();
  });
});

describe("MCP server over Streamable HTTP", () => {
  let child: ChildProcess;
  let url: string;

  beforeAll(async () => {
    child = spawn(process.execPath, [ENTRY, "--http", "--port", "0", "--root", repo, "--no-companion"], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    url = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`server did not start:\n${stderr}`)), 15_000);
      child.stderr!.setEncoding("utf8");
      child.stderr!.on("data", (chunk: string) => {
        stderr += chunk;
        const match = /listening on (http:\/\/127\.0\.0\.1:\d+\/mcp)/.exec(stderr);
        if (match?.[1]) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`server exited with ${code}:\n${stderr}`));
      });
    });
  });

  afterAll(() => {
    child.kill("SIGTERM");
  });

  test("serves tools and results over HTTP", async () => {
    const client = new Client({ name: "vibe-atlas-e2e-http", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "activity_heatmap", "agent_overlaps", "atlas_data", "compare_agents", "compare_folders", "compare_sessions", "file_history", "file_preview", "get_hotspots", "highlight_files", "projects", "search_sessions", "session_digest", "session_recap", "session_stats", "session_timeline", "show_atlas", "top_commands",
      ]);
      const result = (await client.callTool({ name: "show_atlas", arguments: { color_by: "age" } })) as ToolResult;
      expect(result.isError).toBeFalsy();
      expect((result._meta?.atlas as AtlasSnapshot).totals.files).toBe(3);
    } finally {
      await client.close();
    }
  });

  test("refuses a cross-origin preflight and request by default (no --allow-origin)", async () => {
    // A web page the user has open, even one served from another port on localhost, must not be
    // able to call the server and read file previews.
    for (const origin of ["http://127.0.0.1:9999", "http://localhost:5173", "https://evil.example"]) {
      const preflight = await fetch(url, {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
      });
      expect(preflight.status).toBe(403);
      expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
      const post = await fetch(url, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify(INITIALIZE),
      });
      expect(post.status).toBe(403);
      expect(post.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  test("keeps the SDK's Host-header check (DNS rebinding)", async () => {
    const target = new URL(url);
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port: target.port, path: "/mcp", method: "POST", headers: { Host: "attacker.example", "Content-Type": "application/json" } },
        (res) => { res.resume(); resolve(res.statusCode ?? 0); },
      );
      req.on("error", reject);
      req.end(JSON.stringify(INITIALIZE));
    });
    expect(status).toBe(403);
  });
});

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "0" } },
};

/** Starts `--http` with extra flags; resolves with the MCP URL and everything printed so far. */
function startHttp(extra: string[], env: Record<string, string> = {}): Promise<{ child: ChildProcess; url: string; stderr: string }> {
  const child = spawn(process.execPath, [ENTRY, "--http", "--port", "0", "--root", repo, "--no-companion", ...extra], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, ...env },
  });
  let stderr = "";
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${stderr}`)), 15_000);
    child.stderr!.setEncoding("utf8");
    child.stderr!.on("data", (chunk: string) => {
      stderr += chunk;
      const match = /listening on (http:\/\/127\.0\.0\.1:\d+\/mcp)[^\n]*\n(?:.*\n)*?  browser origins: .*\n/.exec(stderr);
      if (match?.[1]) {
        clearTimeout(timer);
        resolve({ child, url: match[1], stderr });
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited with ${code}:\n${stderr}`));
    });
  });
}

describe("MCP over HTTP with an allowed origin (token generated)", () => {
  const ALLOWED = "http://127.0.0.1:9999";
  let child: ChildProcess;
  let url: string;
  let token: string;

  beforeAll(async () => {
    const started = await startHttp(["--allow-origin", ALLOWED]);
    child = started.child;
    url = started.url;
    token = /  token: (\S+)/.exec(started.stderr)?.[1] ?? "";
    expect(started.stderr).toContain(`browser origins: ${ALLOWED}`);
  });

  afterAll(() => {
    child.kill("SIGTERM");
  });

  test("prints a generated token in the ready lines", () => {
    expect(token).toMatch(/^[\w-]{32}$/);
  });

  test("answers the allowed origin's preflight with that origin, never *", async () => {
    const response = await fetch(url, {
      method: "OPTIONS",
      headers: { Origin: ALLOWED, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization, content-type" },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED);
    expect(response.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("authorization");
  });

  test("refuses another origin, also on the same host with another port", async () => {
    for (const origin of ["http://127.0.0.1:9998", "http://localhost:9999", "https://127.0.0.1:9999"]) {
      const response = await fetch(url, {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "POST" },
      });
      expect(response.status).toBe(403);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  test("401 without the token or with a wrong one, from a client or from the allowed origin", async () => {
    for (const headers of [
      {},
      { Authorization: "Bearer wrong-token-of-some-length" },
      { Authorization: `Bearer ${token}x` },
      { Authorization: token },
      { Origin: ALLOWED },
    ] as Record<string, string>[]) {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify(INITIALIZE),
      });
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain("Bearer");
    }
  });

  test("the allowed origin with the token gets a reply it can read", async () => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Origin: ALLOWED,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify(INITIALIZE),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED);
    await response.text();
  });

  test("a real MCP client with the token lists and calls tools", async () => {
    const client = new Client({ name: "vibe-atlas-e2e-http-token", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    try {
      expect((await client.listTools()).tools.length).toBe(18);
      const result = (await client.callTool({ name: "file_preview", arguments: { file: "README.md" } })) as ToolResult;
      expect(result.isError).toBeFalsy();
    } finally {
      await client.close();
    }
  });
});

describe("MCP over HTTP with --token and no origin", () => {
  test("requires the token, does not echo it, and still refuses every browser origin", async () => {
    const secret = "a-token-the-user-chose-1234";
    const { child, url, stderr } = await startHttp([], { VIBE_ATLAS_TOKEN: secret });
    try {
      expect(stderr).toContain("token: required");
      expect(stderr).not.toContain(secret);
      const post = (headers: Record<string, string>) =>
        fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
          body: JSON.stringify(INITIALIZE),
        });
      expect((await post({})).status).toBe(401);
      const ok = await post({ Authorization: `Bearer ${secret}` });
      expect(ok.status).toBe(200);
      await ok.text();
      expect((await post({ Authorization: `Bearer ${secret}`, Origin: "http://127.0.0.1:9999" })).status).toBe(403);
    } finally {
      child.kill("SIGTERM");
    }
  });
});

describe("CLI", () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [ENTRY, ...args], { encoding: "utf8", timeout: 20_000 });

  test("scan prints a summary and exits 0", () => {
    const result = run("scan", repo);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Vibe Atlas for project (main)");
    expect(result.stdout).toContain("src/server.ts");
  });

  test("scan --json prints the full snapshot and nothing else", () => {
    const result = run("scan", repo, "--json", "--max-files", "2");
    expect(result.status).toBe(0);
    const snapshot = JSON.parse(result.stdout) as AtlasSnapshot;
    expect(snapshot.files.length).toBe(2);
    expect(snapshot.root).toBe(repo);
  });

  test("--help exits 0 and --bogus exits 2", () => {
    const help = run("--help");
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Usage:");
    const bad = run("--bogus");
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain("unknown option --bogus");
    const missing = run("scan", path.join(tmp, "nope"));
    expect(missing.status).toBe(1);
    // A plain sentence, not Node's "ENOENT: no such file or directory, realpath ...".
    expect(missing.stderr).toContain(`vibe-atlas: Directory not found: ${path.join(tmp, "nope")}. Check the path`);
    expect(missing.stderr).not.toContain("ENOENT");
    const openMissing = run("open", path.join(tmp, "nope"));
    expect(openMissing.status).toBe(1);
    expect(openMissing.stderr).toContain("Directory not found");
  });

  test("`help` is the same as --help", () => {
    const help = run("help");
    expect(help.status).toBe(0);
    expect(help.stdout).toBe(run("--help").stdout);
  });
});

describe("companion browser view", () => {
  let companion: Companion;
  let store: AtlasStore;

  function request(url: string, options: { method?: string; host?: string } = {}): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
    return new Promise((resolve, reject) => {
      const target = new URL(url);
      const req = http.request(
        {
          hostname: target.hostname,
          port: target.port,
          path: target.pathname + target.search,
          method: options.method ?? "GET",
          headers: options.host ? { host: options.host } : {},
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => (body += chunk));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
        },
      );
      req.on("error", reject);
      req.end();
    });
  }

  /** The companion URL with a different path and extra query parameters. */
  function api(pathname: string, extra: Record<string, string> = {}): string {
    const url = new URL(companion.url());
    url.pathname = pathname;
    for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
    return url.toString();
  }

  beforeAll(async () => {
    store = await AtlasStore.create(repo);
    companion = await startCompanion({ store, loadUi: async () => "<!DOCTYPE html><title>ui</title>", port: 0 });
  });

  afterAll(async () => {
    await companion.close();
  });

  test("serves the page and data to a request carrying the token", async () => {
    const page = await request(companion.url());
    expect(page.status).toBe(200);
    expect(page.body).toContain("<title>ui</title>");
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(page.headers["cache-control"]).toBe("no-store");

    const atlas = await request(api("/api/atlas"));
    expect(atlas.status).toBe(200);
    expect((JSON.parse(atlas.body) as { snapshot: AtlasSnapshot }).snapshot.totals.files).toBe(3);

    store.setHighlights(repo, [{ path: "README.md", kind: "done" }]);
    const highlights = JSON.parse((await request(api("/api/highlights"))).body) as { highlights: Highlight[] };
    expect(highlights.highlights.map((h) => h.path)).toEqual(["README.md"]);

    const preview = JSON.parse((await request(api("/api/preview", { file: "README.md" }))).body) as { lines: string[] };
    expect(preview.lines[0]).toBe("# Project");
  });

  test("maps a subdirectory through the path parameter and honors rescan", async () => {
    const sub = JSON.parse((await request(api("/api/atlas", { path: path.join(repo, "src") }))).body) as { snapshot: AtlasSnapshot };
    expect(sub.snapshot.name).toBe("src");
    expect(sub.snapshot.files.map((f) => f[0])).toEqual(["routes/users.ts", "server.ts"]);

    const first = JSON.parse((await request(api("/api/atlas"))).body) as { snapshot: AtlasSnapshot };
    const rescanned = JSON.parse((await request(api("/api/atlas", { rescan: "1" }))).body) as { snapshot: AtlasSnapshot };
    expect(rescanned.snapshot.files.length).toBe(first.snapshot.files.length);
  });

  test("falls back to an ephemeral port when the preferred one is taken", async () => {
    const blocker = http.createServer(() => {});
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    const taken = (blocker.address() as { port: number }).port;
    const second = await startCompanion({ store, loadUi: async () => "<!DOCTYPE html><title>ui</title>", port: taken });
    try {
      expect(second.port).not.toBe(taken);
      expect((await request(second.url())).status).toBe(200);
      // A second `open` used to move to a random port without a word; now it says why.
      expect(second.portTaken).toBe(taken);
      expect(openHints(second)).toContain(`Port ${taken} was in use (another vibe-atlas open?), so this one uses ${second.port}.`);
      expect(companion.portTaken).toBeUndefined();
      expect(openHints(companion)).not.toContain("was in use");
      expect(openHints(companion)).toContain("t= token is private to this run");
    } finally {
      await second.close();
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  test("rejects requests without the token", async () => {
    const base = `http://127.0.0.1:${companion.port}`;
    expect((await request(`${base}/`)).status).toBe(403);
    expect((await request(`${base}/api/atlas`)).status).toBe(403);
    expect((await request(`${base}/api/atlas?t=wrong`)).status).toBe(403);
    expect((await request(`${base}/api/preview?file=README.md&t=`)).status).toBe(403);
  });

  test("rejects a foreign Host header even with a valid token (DNS rebinding)", async () => {
    const rebound = await request(api("/api/atlas"), { host: `attacker.example:${companion.port}` });
    expect(rebound.status).toBe(403);
    expect(rebound.body).not.toContain("snapshot");
  });

  test("rejects other methods and paths outside the workspace", async () => {
    expect((await request(companion.url(), { method: "POST" })).status).toBe(405);
    expect((await request(api("/nope"))).status).toBe(404);

    const escaped = await request(api("/api/preview", { file: "../secret.txt" }));
    expect(escaped.status).toBe(400);
    expect(escaped.body).toContain("outside");
    expect(escaped.body).not.toContain("outside the workspace\\n");

    const elsewhere = await request(api("/api/atlas", { path: tmp }));
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.body).toContain("outside the workspace root");
  });

  test("url() carries the directory only when it differs from the root", () => {
    expect(new URL(companion.url()).searchParams.has("path")).toBe(false);
    expect(new URL(companion.url(repo)).searchParams.has("path")).toBe(false);
    expect(new URL(companion.url(path.join(repo, "src"))).searchParams.get("path")).toBe(path.join(repo, "src"));
  });
});

describe("shutdown with a client still connected", () => {
  // The bin runs on Node (`#!/usr/bin/env node`), and Bun's `server.close()` drops these
  // connections on its own, so under Bun alone the bug below never shows.
  const SHIPPED_RUNTIME = Bun.which("node") ?? process.execPath;

  /**
   * Starts the built CLI and waits for `pattern` on stdout or stderr. Then it leaves two
   * connections open, as a browser tab does: a keep-alive connection after one finished request,
   * and a socket that has sent only part of a request (a preconnected or slow socket). It sends
   * SIGTERM and resolves to how long the process took to exit, or `null` after 6 s.
   */
  async function exitAfterSigterm(args: string[], pattern: RegExp, requestPath: (url: URL) => string): Promise<number | null> {
    const child = spawn(SHIPPED_RUNTIME, [ENTRY, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    let partial: net.Socket | undefined;
    try {
      const printed = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`did not start:\n${output}`)), 15_000);
        const onData = (chunk: Buffer) => {
          output += chunk.toString("utf8");
          const match = pattern.exec(output);
          if (match?.[1]) {
            clearTimeout(timer);
            resolve(match[1]);
          }
        };
        child.stdout!.on("data", onData);
        child.stderr!.on("data", onData);
      });
      const url = new URL(printed);
      const status = await new Promise<number>((resolve, reject) => {
        http
          .get({ host: "127.0.0.1", port: url.port, path: requestPath(url), agent }, (res) => {
            res.resume();
            res.on("end", () => resolve(res.statusCode ?? 0));
          })
          .on("error", reject);
      });
      expect(status).toBeLessThan(500);
      partial = net.connect(Number(url.port), "127.0.0.1");
      partial.on("error", () => {});
      await new Promise((resolve) => partial!.once("connect", resolve));
      partial.write(`GET ${requestPath(url)} HTTP/1.1\r\nHost: 127.0.0.1:${url.port}\r\n`); // headers unfinished
      await new Promise((resolve) => setTimeout(resolve, 200));
      const started = Date.now();
      child.kill("SIGTERM");
      return await Promise.race([exited.then(() => Date.now() - started), new Promise<null>((r) => setTimeout(() => r(null), 6000))]);
    } finally {
      agent.destroy();
      partial?.destroy();
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await exited;
    }
  }

  test("`open` exits on SIGTERM while a tab still holds connections to the companion", async () => {
    const took = await exitAfterSigterm(
      ["open", repo, "--companion-port", "0"],
      /(http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+)/,
      (url) => `/api/highlights${url.search}`,
    );
    // It used to wait for those connections, so it outlived Ctrl+C while a tab was open, and a
    // restarted companion's tab could be answered by the old process (a 403 for the new token).
    expect(took).not.toBeNull();
    expect(took!).toBeLessThan(5000);
  }, 30_000);

  test("`--stdio` exits when the host closes stdin while a tab still holds companion connections", async () => {
    const child = spawn(SHIPPED_RUNTIME, [ENTRY, "--stdio", "--root", repo, "--companion-port", "0"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    let partial: net.Socket | undefined;
    try {
      let out = "";
      const reply = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no show_atlas reply:\n${out}`)), 15_000);
        child.stdout!.on("data", (chunk: Buffer) => {
          out += chunk.toString("utf8");
          if (out.includes('"id":2')) {
            clearTimeout(timer);
            resolve();
          }
        });
      });
      const send = (message: object) => child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
      send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } } });
      send({ method: "notifications/initialized" });
      send({ id: 2, method: "tools/call", params: { name: "show_atlas", arguments: {} } });
      await reply;
      const port = Number(/http:\/\/127\.0\.0\.1:(\d+)\/\?t=/.exec(out)?.[1]);
      expect(port).toBeGreaterThan(0);
      // An open tab: a socket the companion has accepted and not finished with.
      partial = net.connect(port, "127.0.0.1");
      partial.on("error", () => {});
      await new Promise((resolve) => partial!.once("connect", resolve));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const started = Date.now();
      child.stdin!.end();
      const took = await Promise.race([exited.then(() => Date.now() - started), new Promise<null>((r) => setTimeout(() => r(null), 6000))]);
      // It used to stay alive, holding the companion's port, for as long as the tab was open.
      expect(took).not.toBeNull();
      expect(took!).toBeLessThan(5000);
    } finally {
      partial?.destroy();
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await exited;
    }
  }, 30_000);

  test("`--http` exits on SIGTERM while a client still holds connections", async () => {
    const took = await exitAfterSigterm(
      ["--http", "--port", "0", "--root", repo, "--no-companion"],
      /listening on (http:\/\/127\.0\.0\.1:\d+\/mcp)/,
      () => "/mcp",
    );
    expect(took).not.toBeNull();
    expect(took!).toBeLessThan(5000);
  }, 30_000);
});

// Windows has no SIGTERM to deliver: `kill("SIGTERM")` ends the process outright, before any
// shutdown handler can stop its git. The SIGTERM cases are POSIX only; closing stdin (how a host
// ends a stdio server) is checked everywhere.
const POSIX_SIGNALS = process.platform !== "win32";

describe("shutdown during a scan", () => {
  // Found by review on 2026-12-13: a stop during a scan either waited for git (`open`, stdin
  // closed) or exited and left git running with no one to read it (`--http`, SIGTERM to a stdio
  // server). A `git` early on PATH stands in for a slow `git log` on a large repository: a
  // compiled program (support/slow-git.ts), since Windows runs no shell script from PATH.
  const SHIPPED_RUNTIME = Bun.which("node") ?? process.execPath;
  let slowBin: string;
  let pidFile: string;
  let env: NodeJS.ProcessEnv;

  beforeAll(() => {
    slowBin = path.join(tmp, "slow-git-bin");
    pidFile = path.join(tmp, "slow-git.pid");
    fs.mkdirSync(slowBin, { recursive: true });
    const realGit = Bun.which("git")!;
    const standIn = path.join(import.meta.dir, "support", "slow-git.ts");
    execFileSync(process.execPath, ["build", "--compile", standIn, "--outfile", path.join(slowBin, "git")], { stdio: "ignore" });
    // Windows spells it `Path`; a second `PATH` key would leave which one wins to chance.
    const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
    env = {
      ...process.env,
      [pathKey]: `${slowBin}${path.delimiter}${process.env[pathKey]}`,
      SLOW_GIT_PID_FILE: pidFile,
      SLOW_GIT_REAL: realGit,
    };
  }, 60_000);

  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  /**
   * Starts the CLI with the slow git, makes it scan (`trigger`), waits until `git log` runs, then
   * stops it with `stop`. Resolves to how long the server took to exit (null after 6 s) and
   * whether that git was still running 500 ms after the server had gone.
   */
  async function stopDuringScan(
    args: string[],
    trigger: (child: ChildProcess, output: () => string) => Promise<void>,
    stop: (child: ChildProcess) => void,
  ): Promise<{ took: number | null; gitLeft: boolean }> {
    fs.rmSync(pidFile, { force: true });
    const child = spawn(SHIPPED_RUNTIME, [ENTRY, ...args], {
      stdio: ["pipe", "pipe", "pipe"],
      env,
    });
    let output = "";
    child.stdout!.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
    child.stderr!.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    let gitPid = 0;
    try {
      await trigger(child, () => output);
      const deadline = Date.now() + 15_000;
      while (!fs.existsSync(pidFile) || !fs.readFileSync(pidFile, "utf8").trim()) {
        if (Date.now() > deadline) throw new Error(`git log never ran:\n${output}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      gitPid = Number(fs.readFileSync(pidFile, "utf8").trim());
      const started = Date.now();
      stop(child);
      const took = await Promise.race([exited.then(() => Date.now() - started), new Promise<null>((r) => setTimeout(() => r(null), 6000))]);
      await new Promise((resolve) => setTimeout(resolve, 500));
      return { took, gitLeft: alive(gitPid) };
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      if (gitPid && alive(gitPid)) process.kill(gitPid, "SIGKILL");
      await exited;
    }
  }

  /** Waits for the companion URL in the output and asks it for a fresh scan. */
  async function scanThroughCompanion(output: () => string): Promise<void> {
    const deadline = Date.now() + 15_000;
    let match: RegExpExecArray | null = null;
    while (!(match = /(http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+)/.exec(output()))) {
      if (Date.now() > deadline) throw new Error(`no companion URL:\n${output()}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const url = new URL(match[1]!);
    http.get({ host: "127.0.0.1", port: url.port, path: `/api/atlas${url.search}&rescan=1` }, (res) => res.resume()).on("error", () => {});
  }

  /** Initializes an MCP session over stdin and calls show_atlas. */
  async function scanOverStdio(child: ChildProcess): Promise<void> {
    const send = (message: object) => child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } } });
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/call", params: { name: "show_atlas", arguments: {} } });
  }

  test.skipIf(!POSIX_SIGNALS)("`open` stops its git and exits on SIGTERM", async () => {
    const { took, gitLeft } = await stopDuringScan(
      ["open", repo, "--companion-port", "0"],
      (_, output) => scanThroughCompanion(output),
      (child) => child.kill("SIGTERM"),
    );
    expect(took).not.toBeNull();
    expect(took!).toBeLessThan(5000);
    expect(gitLeft).toBe(false);
  }, 40_000);

  test.skipIf(!POSIX_SIGNALS)("`--http` stops its git when it exits on SIGTERM", async () => {
    const { took, gitLeft } = await stopDuringScan(
      ["--http", "--port", "0", "--root", repo, "--companion-port", "0"],
      (_, output) => scanThroughCompanion(output),
      (child) => child.kill("SIGTERM"),
    );
    expect(took).not.toBeNull();
    expect(gitLeft).toBe(false);
  }, 40_000);

  test("`--stdio` stops its git when the host closes stdin, and on SIGTERM (POSIX)", async () => {
    const sigterm = (child: ChildProcess) => child.kill("SIGTERM");
    const closeStdin = (child: ChildProcess) => child.stdin!.end();
    for (const stop of POSIX_SIGNALS ? [sigterm, closeStdin] : [closeStdin]) {
      const { took, gitLeft } = await stopDuringScan(["--stdio", "--root", repo, "--no-companion"], scanOverStdio, stop);
      expect(took).not.toBeNull();
      expect(took!).toBeLessThan(5000);
      expect(gitLeft).toBe(false);
    }
  }, 60_000);
});

describe("session_recap over MCP", () => {
  let client: Client;
  let config: string;

  beforeAll(async () => {
    // A Claude Code config folder with one transcript for `repo`: an edit inside, an edit outside,
    // and a risky command carrying a token that must come back masked.
    config = path.join(tmp, "claude-config");
    const folder = path.join(config, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
    fs.mkdirSync(folder, { recursive: true });
    const line = (id: string, name: string, input: object, toolUseResult: object) => [
      JSON.stringify({ type: "assistant", timestamp: "2026-12-17T09:01:00.000Z", cwd: repo, sessionId: "e2e00000-1111",
        message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
      JSON.stringify({ type: "user", timestamp: "2026-12-17T09:01:01.000Z", cwd: repo, sessionId: "e2e00000-1111",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult }),
    ];
    fs.writeFileSync(
      path.join(folder, "e2e00000-1111.jsonl"),
      [
        JSON.stringify({ type: "user", timestamp: "2026-12-17T09:00:00.000Z", cwd: repo, sessionId: "e2e00000-1111", message: { role: "user", content: "secret prompt text" } }),
        ...line("a", "Edit", { file_path: path.join(repo, "src/server.ts"), old_string: "x", new_string: "y" }, { structuredPatch: [{ lines: ["+a", "+b", "-c"] }] }),
        ...line("b", "Bash", { command: "git push --force origin main --token ghp_abcdefghijklmnopqrstuvwxyz0123456789" }, {}),
      ].join("\n") + "\n",
    );
    client = new Client({ name: "vibe-atlas-e2e-recap", version: "0.0.0" });
    await client.connect(
      new StdioClientTransport({
        command: "node",
        args: [ENTRY, "--stdio", "--root", repo, "--no-companion"],
        env: { ...(process.env as Record<string, string>), CLAUDE_CONFIG_DIR: config, CODEX_HOME: path.join(tmp, "codex-home") },
        stderr: "ignore",
      }),
    );
  });

  afterAll(async () => {
    await client.close();
  });

  test("recaps the latest session: edits and risky commands, secrets masked, no prompt text", async () => {
    const result = (await client.callTool({ name: "session_recap", arguments: {} })) as ToolResult;
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toMatch(/Edited 1 file under src\/.*\+2 −1/s);
    expect(text).toContain("server.ts");
    expect(text).toContain("(force push)");
    expect(text).toContain("--token ***");
    expect(text).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(text).not.toContain("secret prompt text");
    expect(text.length).toBeLessThan(4_000);
  });

  test("session_timeline lists the folder's sessions by day, counts only", async () => {
    const result = (await client.callTool({ name: "session_timeline", arguments: {} })) as ToolResult;
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("Activity timeline in");
    expect(text).toContain("Claude Code");
    expect(text).toContain("1 prompt");
    expect(text).toContain("1 file changed");
    expect(text).toContain("1 command");
    expect(text).not.toContain("secret prompt text");
    expect(text).not.toContain("git push --force");
    const filtered = (await client.callTool({ name: "session_timeline", arguments: { agent: "codex" } })) as ToolResult;
    expect(filtered.isError).toBeFalsy();
    expect(textOf(filtered)).toContain("No agent sessions found");
  });

  test("session_stats totals the folder's sessions per agent, counts and times only", async () => {
    const result = (await client.callTool({ name: "session_stats", arguments: {} })) as ToolResult;
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("Activity stats in");
    expect(text).toContain("Claude Code");
    expect(text).toMatch(/Claude Code\s+1\s+1\s+1\s+1\s+1\s/);
    expect(text).toMatch(/Total\s+1\s+1\s+1\s+1\s+1\s/);
    expect(text).toContain("Busiest agent: Claude Code");
    expect(text).not.toContain("secret prompt text");
    expect(text).not.toContain("git push --force");
    expect(text).not.toContain("server.ts");
    const filtered = (await client.callTool({ name: "session_stats", arguments: { agent: "codex" } })) as ToolResult;
    expect(filtered.isError).toBeFalsy();
    expect(textOf(filtered)).toContain("No agent sessions found");
  });

  test("session_digest reports the period by day with the files touched, counts only", async () => {
    // The synthetic session is from a fixed past date, so ask for a wide period.
    const result = (await client.callTool({ name: "session_digest", arguments: { days: 36500 } })) as ToolResult;
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("Activity digest in");
    expect(text).toContain("Claude Code");
    expect(text).toContain("1 prompt, 1 file changed, 1 command");
    expect(text).toContain("Files touched: src/server.ts");
    expect(text).toContain("## Totals by agent");
    expect(text).toContain("- Claude Code: 1 session, 1 prompt, 1 file changed, 1 command");
    expect(text).toContain("## Top files");
    expect(text).toContain("- src/server.ts: 1 session (Claude Code)");
    expect(text).not.toContain("secret prompt text");
    expect(text).not.toContain("git push --force");
    const filtered = (await client.callTool({ name: "session_digest", arguments: { agent: "codex", days: 36500 } })) as ToolResult;
    expect(filtered.isError).toBeFalsy();
    expect(textOf(filtered)).toContain("No agent sessions found");
  });

  test("from_git recaps from git, for any agent", async () => {
    write("src/routes/users.ts", "export const users = ['a'];\n");
    const result = (await client.callTool({ name: "session_recap", arguments: { from_git: true } })) as ToolResult;
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("Uncommitted changes in git");
    expect(text).toContain("users.ts");
    const both = (await client.callTool({ name: "session_recap", arguments: { from_git: true, session: "e2e0" } })) as ToolResult;
    expect(both.isError).toBe(true);
    git("checkout", "--", "src/routes/users.ts");
  });

  test("picks a session by id prefix and refuses file paths", async () => {
    const byPrefix = (await client.callTool({ name: "session_recap", arguments: { session: "e2e0" } })) as ToolResult;
    expect(byPrefix.isError).toBeFalsy();
    for (const session of ["/etc/passwd", "../x.jsonl", path.join(config, "projects", "a.jsonl")]) {
      // Refused by the input schema: either an error result or a protocol error, never a recap.
      const refused = await client.callTool({ name: "session_recap", arguments: { session } }).then(
        (r) => (r as ToolResult).isError === true,
        () => true,
      );
      expect(refused).toBe(true);
    }
  });

  test("session: list numbers the folder's sessions (titles, never the prompt); a number picks one", async () => {
    const listed = (await client.callTool({ name: "session_recap", arguments: { session: "list" } })) as ToolResult;
    expect(listed.isError).toBeFalsy();
    const text = textOf(listed);
    expect(text).toMatch(/#\s+started\s+took\s+agent\s+edited\s+new\s+by cmds\s+flags\s+title/);
    // One session: an edit under src (+2 -1), a force push flagged.
    expect(text).toMatch(/\n\s+1\s+2026-12-17 \d\d:\d\d\s+\S+ \S+\s+Claude Code\s+1\s+0\s+\d+\s+1\s+1 file edited in src/);
    expect(text).toContain("Pick one: session_recap with session: <#>.");
    expect(text).not.toContain("secret prompt text");
    expect(text).not.toContain("ghp_");
    expect(text.length).toBeLessThan(1_500);
    const first = (await client.callTool({ name: "session_recap", arguments: { session: "1" } })) as ToolResult;
    expect(first.isError).toBeFalsy();
    expect(textOf(first)).toContain("Claude Code session e2e00000");
    const missing = (await client.callTool({ name: "session_recap", arguments: { session: "7" } })) as ToolResult;
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toContain("so there is no #7");
  });

  test("a Codex session: apply_patch edits, and the files its commands changed, from git", async () => {
    // A rollout filed by date, as Codex writes them, for a session that ran over the last 5 minutes.
    const day = path.join(tmp, "codex-home", "sessions", "2026", "12", "19");
    fs.mkdirSync(day, { recursive: true });
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const id = "019b0000-e2e0-0000-0000-000000000c0d";
    const patch = `*** Begin Patch\n*** Update File: ${path.join(repo, "src/routes/users.ts")}\n@@\n-export const users = [];\n+export const users = ['b'];\n*** End Patch`;
    write("src/routes/users.ts", "export const users = ['b'];\n" + "export const users = [];\n".repeat(39));
    write("generated/schema.ts", "export type Schema = {};\n");
    fs.writeFileSync(
      path.join(day, `rollout-2026-12-19T09-00-00-${id}.jsonl`),
      [
        JSON.stringify({ timestamp: iso(now - 300_000), type: "session_meta", payload: { id, cwd: repo, timestamp: iso(now - 300_000) } }),
        JSON.stringify({ timestamp: iso(now - 200_000), type: "response_item", payload: { type: "custom_tool_call", call_id: "p", name: "exec", input: `const patch = ${JSON.stringify(patch)};\ntext(await tools.apply_patch(patch));` } }),
        JSON.stringify({ timestamp: iso(now - 100_000), type: "response_item", payload: { type: "function_call", call_id: "g", name: "exec_command", arguments: JSON.stringify({ cmd: "node gen.js > generated/schema.ts" }) } }),
        JSON.stringify({ timestamp: iso(now), type: "response_item", payload: { type: "function_call_output", call_id: "g", output: "Process exited with code 0" } }),
      ].join("\n") + "\n",
    );
    try {
      const result = (await client.callTool({ name: "session_recap", arguments: { agent: "codex" } })) as ToolResult;
      expect(result.isError).toBeFalsy();
      const text = textOf(result);
      expect(text).toContain("Codex session 019b0000");
      expect(text).toMatch(/Edited 1 file.*\+1 −1/s);
      expect(text).toContain("Changed by commands, not by edit tools");
      expect(text).toMatch(/generated\/schema\.ts\s+\+1 −0\s+new; named in: node gen\.js > generated\/schema\.ts/);
      expect(text).toContain("you or another program could have too");
      expect(text.length).toBeLessThan(4_000);
    } finally {
      git("checkout", "--", "src/routes/users.ts");
      fs.rmSync(path.join(repo, "generated"), { recursive: true, force: true });
    }
  });
});
