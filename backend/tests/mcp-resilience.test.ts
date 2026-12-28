/**
 * MCP resilience: a hostile, buggy or vanishing MCP host cannot crash, hang or wedge the server.
 *
 * Raw JSON-RPC over stdio and raw HTTP against the built server (`backend/dist/index.js`):
 * malformed calls and lines, lifecycle (unknown protocol version, repeated initialize, requests
 * before initialize, notifications that must never be answered, a cancelled request), bursts of
 * overlapping calls (matched by id, no lost highlight), a host that closes stdin or its read end of
 * stdout mid-request, odd session files (empty, binary, truncated, huge, unreadable, symlinked,
 * a directory), HTTP bodies that are malformed, too large or within the documented caps, and the
 * machine-wide folder lookup behind `projects`, `search_sessions` and `compare_sessions`.
 *
 * Every fixture lives in a temporary HOME. Requires `bun run build` first.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { newestQoderFolders } from "../src/qoder-session.ts";
import { newestQodercnFolders } from "../src/qodercn-session.ts";
import { parseSince } from "../src/session-recap.ts";
import { newestSessionFolders } from "../src/sessions.ts";
import { AtlasStore } from "../src/store.ts";
import { canSymlink } from "./support/symlinks.ts";
import { removeTempDir } from "./support/tmp.ts";

const ENTRY = path.join(import.meta.dir, "..", "dist", "index.js");
const IS_WINDOWS = process.platform === "win32";
/** The shipped runtime: the tests spawn the built server with Node, as a host does. */
const RUNTIME = (typeof Bun !== "undefined" && Bun.which("node")) || process.execPath;

let tmp: string;
let HOME: string;
let REPO: string;
let CLAUDE: string;
let ENV: Record<string, string>;

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });
}

const PROJECT_FOLDER = (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, "-");
const GOOD_ID = "good1111-aaaa-bbbb-cccc-000000000001";
const UNREAD_ID = "unread999-aaaa-bbbb-cccc-000000000009";

function claudeLine(id: string, cwd: string, iso: string, text: string): string {
  return JSON.stringify({ type: "user", cwd, sessionId: id, timestamp: iso, message: { role: "user", content: text } });
}

beforeAll(() => {
  if (!fs.existsSync(ENTRY)) throw new Error(`Built server not found at ${ENTRY}. Run \`bun run build\` first.`);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-mcp-resilience-")));
  HOME = path.join(tmp, "home");
  REPO = path.join(tmp, "repo");
  CLAUDE = path.join(HOME, ".claude");
  for (const dir of [HOME, REPO, CLAUDE, path.join(HOME, ".codex")]) fs.mkdirSync(dir, { recursive: true });
  ENV = {
    ...(process.env as Record<string, string>),
    HOME,
    USERPROFILE: HOME,
    APPDATA: path.join(tmp, "appdata"),
    LOCALAPPDATA: path.join(tmp, "localappdata"),
    XDG_CONFIG_HOME: path.join(tmp, "xdg-config"),
    XDG_DATA_HOME: path.join(tmp, "xdg-data"),
    XDG_STATE_HOME: path.join(tmp, "xdg-state"),
    XDG_CACHE_HOME: path.join(tmp, "xdg-cache"),
    CLAUDE_CONFIG_DIR: CLAUDE,
    CODEX_HOME: path.join(HOME, ".codex"),
    TZ: "UTC",
    VIBE_ATLAS_NO_COMPANION: "1",
  };
  for (const dir of [ENV.APPDATA, ENV.LOCALAPPDATA, ENV.XDG_CONFIG_HOME, ENV.XDG_DATA_HOME, ENV.XDG_STATE_HOME, ENV.XDG_CACHE_HOME]) if (dir) fs.mkdirSync(dir, { recursive: true });

  // A small git repository: the root files plus ten subfolders with one file each.
  fs.writeFileSync(path.join(REPO, "a.ts"), "export const a = 1;\n".repeat(10));
  fs.writeFileSync(path.join(REPO, "b.md"), "# readme\n");
  fs.writeFileSync(path.join(REPO, "unreadable.ts"), "export const secret = 1;\n");
  for (let k = 0; k < 10; k++) {
    const dir = path.join(REPO, `dir${k}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "f.ts"), `export const v${k} = ${k};\n`.repeat(4 + k));
  }
  fs.mkdirSync(path.join(REPO, "empty-folder"), { recursive: true });
  git(REPO, "init", "-q", "-b", "main");
  git(REPO, "add", "-A");
  git(REPO, "commit", "-q", "-m", "init");
  if (!IS_WINDOWS) fs.chmodSync(path.join(REPO, "unreadable.ts"), 0o000);

  // Claude Code transcripts for REPO, under the scratch HOME's CLAUDE_CONFIG_DIR. The newest files
  // have no readable `cwd` (binary, empty, a symlink to a plain text file) and one is unreadable:
  // the good session must still be found by the machine-wide tools.
  const project = path.join(CLAUDE, "projects", PROJECT_FOLDER(REPO));
  fs.mkdirSync(project, { recursive: true });
  const now = Date.now();
  const iso = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  const put = (name: string, content: string | Buffer, minutesAgo: number, mode?: number) => {
    const file = path.join(project, name);
    fs.writeFileSync(file, content);
    const at = new Date(now - minutesAgo * 60_000);
    fs.utimesSync(file, at, at);
    if (mode !== undefined) fs.chmodSync(file, mode);
    return file;
  };
  put(`${GOOD_ID}.jsonl`, [
    claudeLine(GOOD_ID, REPO, iso(60), "PROMPT-GOODNEEDLE fix the parser"),
    JSON.stringify({ type: "assistant", cwd: REPO, sessionId: GOOD_ID, timestamp: iso(59), message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "npm test" } }] } }),
    JSON.stringify({ type: "user", cwd: REPO, sessionId: GOOD_ID, timestamp: iso(58), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } }),
  ].join("\n") + "\n", 60);
  put("trunc333-aaaa-bbbb-cccc-000000000003.jsonl", `{"type":"user","cwd":"${REPO.replace(/\\/g, "\\\\")}","sessionId":"trunc","timestamp":"${iso(50)}","message":{"role":"user","content":"cut off`, 50);
  put("huge5555-aaaa-bbbb-cccc-000000000005.jsonl", JSON.stringify({ type: "user", cwd: REPO, sessionId: "huge", timestamp: iso(45), message: { role: "user", content: "Z".repeat(2 * 1024 * 1024) } }) + "\n", 45);
  put("odd00000-aaaa-bbbb-cccc-000000000011.jsonl", Buffer.concat([Buffer.from(["null", "[]", "123", '"str"', "{broken", '{"type":"user","message":{"content":12}}', '{"type":"user","message":{"content":' + "[".repeat(2000) + "]".repeat(2000) + "}}"].join("\n") + "\n"), Buffer.from([0xff, 0xfe, 0x00, 0x0a])]), 40);
  put("uni00000-aaaa-bbbb-cccc-000000000010\u{1F600}.jsonl", claudeLine("uni", REPO, iso(35), "PROMPT-UNICODE"), 35);
  put(`${UNREAD_ID}.jsonl`, claudeLine(UNREAD_ID, REPO, iso(30), "PROMPT-UNREAD"), 30, IS_WINDOWS ? undefined : 0o000);
  fs.mkdirSync(path.join(project, "dir66666-aaaa-bbbb-cccc-000000000006.jsonl"));
  if (canSymlink) {
    fs.symlinkSync(path.join(tmp, "nowhere"), path.join(project, "dead7777-aaaa-bbbb-cccc-000000000007.jsonl"));
    fs.writeFileSync(path.join(tmp, "outside.txt"), "OUTSIDE\n");
    const at = new Date(now - 20_000);
    fs.utimesSync(path.join(tmp, "outside.txt"), at, at);
    fs.symlinkSync(path.join(tmp, "outside.txt"), path.join(project, "link8888-aaaa-bbbb-cccc-000000000008.jsonl"));
  }
  put("empty222-aaaa-bbbb-cccc-000000000002.jsonl", "", 10);
  put("bin44444-aaaa-bbbb-cccc-000000000004.jsonl", Buffer.from(Array.from({ length: 4000 }, (_, i) => (i * 37) % 256)), 5);
});

afterAll(() => {
  if (!tmp) return;
  if (!IS_WINDOWS) {
    try {
      fs.chmodSync(path.join(REPO, "unreadable.ts"), 0o644);
    } catch {}
    try {
      fs.chmodSync(path.join(CLAUDE, "projects", PROJECT_FOLDER(REPO), `${UNREAD_ID}.jsonl`), 0o644);
    } catch {}
  }
  removeTempDir(tmp);
});

interface RpcMessage {
  id?: number | string | null;
  // Loosely typed: the tests read `protocolVersion`, `serverInfo`, `tools`, `content`, ... off it.
  result?: {
    content?: { type: string; text?: string }[];
    structuredContent?: Record<string, any>;
    isError?: boolean;
    tools?: { name: string; inputSchema?: { properties?: Record<string, unknown> } }[];
    [key: string]: any;
  };
  error?: { code: number; message: string };
  unparsed?: string;
}

const textOf = (reply: RpcMessage | undefined): string => (reply?.result?.content ?? []).map((c) => c.text ?? "").join("\n");
const isErrorReply = (reply: RpcMessage | undefined): boolean => reply?.result?.isError === true || reply?.error !== undefined;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A spawned stdio server driven with raw JSON-RPC lines (not the SDK client). */
class RawStdio {
  readonly child: ChildProcess;
  readonly messages: RpcMessage[] = [];
  stderr = "";
  private buffer = "";
  readonly exited: Promise<{ code: number | null; signal: string | null }>;

  constructor(extraArgs: string[] = []) {
    this.child = spawn(RUNTIME, [ENTRY, "--stdio", "--root", REPO, "--no-companion", ...extraArgs], { env: ENV, stdio: ["pipe", "pipe", "pipe"] });
    // The server may exit before a write: a write to its closed stdin must not crash the test.
    this.child.stdin!.on("error", () => {});
    this.child.stdout!.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString("utf8");
      let at: number;
      while ((at = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, at);
        this.buffer = this.buffer.slice(at + 1);
        try {
          this.messages.push(JSON.parse(line) as RpcMessage);
        } catch {
          this.messages.push({ unparsed: line });
        }
      }
    });
    this.child.stderr!.on("data", (chunk: Buffer) => {
      this.stderr += chunk.toString("utf8");
    });
    this.exited = new Promise((resolve) => this.child.once("exit", (code, signal) => resolve({ code, signal })));
  }

  get alive(): boolean {
    return this.child.exitCode === null && this.child.signalCode === null;
  }

  writeLine(line: string): void {
    if (this.alive) this.child.stdin!.write(`${line}\n`);
  }

  send(message: Record<string, unknown>): void {
    this.writeLine(JSON.stringify({ jsonrpc: "2.0", ...message }));
  }

  async waitFor(predicate: () => boolean, ms = 10_000): Promise<boolean> {
    const start = Date.now();
    while (!predicate()) {
      if (Date.now() - start > ms || !this.alive) return predicate();
      await sleep(20);
    }
    return true;
  }

  async reply(id: number, ms = 10_000): Promise<RpcMessage | undefined> {
    await this.waitFor(() => this.messages.some((m) => m.id === id), ms);
    return this.messages.find((m) => m.id === id);
  }

  async init(): Promise<RpcMessage | undefined> {
    this.send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "resilience-test", version: "0" } } });
    this.send({ method: "notifications/initialized" });
    return this.reply(1);
  }

  async call(id: number, name: string, args: Record<string, unknown> = {}, ms = 20_000): Promise<RpcMessage | undefined> {
    this.send({ id, method: "tools/call", params: { name, arguments: args } });
    return this.reply(id, ms);
  }

  async close(): Promise<void> {
    try {
      this.child.stdin!.end();
    } catch {}
    await Promise.race([this.exited, sleep(3000)]);
    if (this.alive) this.child.kill("SIGKILL");
    await this.exited;
  }
}

describe("stdio: malformed lines and lifecycle", () => {
  test("garbage lines, unknown methods, unknown tools and wrong-typed calls never crash or wedge the server", async () => {
    const s = new RawStdio();
    try {
      // Garbage before initialize: the server must survive it and still answer initialize.
      for (const line of ["not json at all", "null", "123", "[]", "{}", '{"jsonrpc":"2.0","id":9,"method":"tools/list"}']) s.writeLine(line);
      const init = await s.init();
      expect(init?.result?.protocolVersion).toBe("2025-06-18");
      expect(s.alive).toBe(true);

      // Unknown method / unknown tool / missing or wrongly typed params: a JSON-RPC error, no crash.
      s.send({ id: 20, method: "bogus/method", params: {} });
      expect((await s.reply(20))?.error?.code).toBe(-32601);
      s.send({ id: 21, method: "tools/call", params: { name: "__nope__", arguments: {} } });
      expect((await s.reply(21))?.error).toMatchObject({ code: -32602 });
      expect((await s.reply(21))?.error?.message).toContain("__nope__");
      s.send({ id: 22, method: "tools/call", params: { name: 42, arguments: {} } });
      expect((await s.reply(22))?.error?.code).toBe(-32602);
      s.send({ id: 23, method: "tools/call", params: { name: "show_atlas", arguments: null } });
      expect((await s.reply(23))?.error?.code).toBe(-32602);
      s.send({ id: 24, method: "tools/call", params: { name: "show_atlas", arguments: [] } });
      expect((await s.reply(24))?.error?.code).toBe(-32602);
      // No `arguments` at all: the tool's defaults apply.
      s.send({ id: 25, method: "tools/call", params: { name: "get_hotspots" } });
      expect((await s.reply(25))?.result?.isError).toBeFalsy();

      // Every parameter of every tool, given null / array / object / number / boolean: a clean
      // reply (an isError result or a JSON-RPC error) for each, never a stack trace.
      s.send({ id: 30, method: "tools/list" });
      const tools = (await s.reply(30))?.result?.tools ?? [];
      expect(tools.length).toBe(18);
      // `null` is invalid for every parameter; a boolean or number can be valid for one, so those
      // only have to come back as a clean reply.
      const bad: unknown[] = [null, [], {}, 123, true];
      let id = 100;
      const sent: { id: number; mustError: boolean }[] = [];
      for (const tool of tools) {
        for (const key of Object.keys(tool.inputSchema?.properties ?? {})) {
          for (const value of bad) {
            s.send({ id, method: "tools/call", params: { name: tool.name, arguments: { [key]: value } } });
            sent.push({ id, mustError: value === null });
            id++;
          }
        }
      }
      expect(sent.length).toBeGreaterThan(200);
      const answered = await s.waitFor(() => sent.every((want) => s.messages.some((m) => m.id === want.id)), 60_000);
      expect(answered).toBe(true);
      expect(s.alive).toBe(true);
      for (const want of sent) {
        const reply = s.messages.find((m) => m.id === want.id);
        expect(reply).toBeDefined();
        expect(JSON.stringify(reply)).not.toContain("    at ");
        if (want.mustError) expect(isErrorReply(reply)).toBe(true);
      }
    } finally {
      await s.close();
    }
  }, 90_000);

  test("caps: oversized strings and lists are refused, and a path that escapes the workspace is an error", async () => {
    const s = new RawStdio();
    try {
      await s.init();
      const path4096 = await s.call(10, "show_atlas", { path: "a".repeat(4096) });
      expect(textOf(path4096)).toContain("Directory not found");
      expect(isErrorReply(await s.call(11, "show_atlas", { path: "a".repeat(4097) }))).toBe(true);
      expect(isErrorReply(await s.call(12, "show_atlas", { path: "a".repeat(1024 * 1024) }))).toBe(true);
      expect(isErrorReply(await s.call(13, "search_sessions", { query: "a".repeat(201) }))).toBe(true);
      expect(isErrorReply(await s.call(14, "search_sessions", { query: "   " }))).toBe(true);
      const files = (count: number) => Array.from({ length: count }, (_, i) => ({ path: `f${i}.ts` }));
      expect(isErrorReply(await s.call(15, "highlight_files", { files: files(101) }))).toBe(true);
      expect(isErrorReply(await s.call(16, "highlight_files", { files: [{ path: "a.ts", note: "n".repeat(2001) }] }))).toBe(true);
      const noteAtCap = await s.call(17, "highlight_files", { files: [{ path: "a.ts", note: "n".repeat(2000) }] });
      expect(noteAtCap?.result?.isError).toBeFalsy();
      const escaped = await s.call(18, "highlight_files", { files: [{ path: "../../etc/passwd" }] });
      expect(escaped?.result?.isError).toBe(true);
      expect(textOf(escaped)).toContain("outside");
      for (const [id, args] of [
        [19, { path: ".." }],
        [20, { path: "/etc" }],
        [21, { path: "a.ts" }],
        [22, { path: "a\u0000b" }],
      ] as const) {
        const reply = await s.call(id, "show_atlas", args as Record<string, unknown>);
        expect(reply?.result?.isError).toBe(true);
      }
      for (const [id, args] of [
        [30, { file: "." }],
        [31, { file: "" }],
        [32, { file: "../../etc/passwd" }],
        [33, { file: "nope.ts" }],
        [34, { file: "/etc/passwd" }],
      ] as const) {
        const reply = await s.call(id, "file_preview", args as Record<string, unknown>);
        expect(reply?.result?.isError).toBe(true);
      }
      // get_hotspots limit and days are bounded.
      expect(isErrorReply(await s.call(40, "get_hotspots", { limit: 51 }))).toBe(true);
      expect(isErrorReply(await s.call(41, "get_hotspots", { limit: 0 }))).toBe(true);
      expect(isErrorReply(await s.call(42, "session_timeline", { days: 36501 }))).toBe(true);
      // atlas_data `since` with garbage is just "not the last revision": a full snapshot, no crash.
      const atlas = await s.call(43, "atlas_data", { since: "\u0000garbage:revision:xyz" });
      expect(atlas?.result?.isError).toBeFalsy();
      expect(atlas?.result?.structuredContent?.snapshot?.totals?.files).toBeGreaterThan(0);
      expect(s.alive).toBe(true);
    } finally {
      await s.close();
    }
  }, 60_000);

  test("prototype-chain tool names, unknown and __proto__ argument keys, odd params and resources shapes", async () => {
    const s = new RawStdio();
    try {
      await s.init();
      // A tool named after Object.prototype is not a tool: a JSON-RPC error, never a dispatch into it.
      let id = 100;
      for (const name of ["toString", "__proto__", "constructor", "hasOwnProperty", "valueOf", "isPrototypeOf", "", " ", "show_atlas\u0000", "SHOW_ATLAS"]) {
        s.send({ id: id, method: "tools/call", params: { name, arguments: {} } });
        const reply = await s.reply(id++);
        expect(reply?.error?.code).toBe(-32602);
        expect(JSON.stringify(reply)).not.toContain("    at ");
      }
      // Unknown keys, including `__proto__` and `constructor`, are ignored by the schemas for all 18 tools.
      s.send({ id: 200, method: "tools/list" });
      const tools = (await s.reply(200))?.result?.tools ?? [];
      expect(tools.length).toBe(18);
      const sent: number[] = [];
      for (const tool of tools) {
        s.writeLine(
          `{"jsonrpc":"2.0","id":${++id},"method":"tools/call","params":{"name":${JSON.stringify(tool.name)},"arguments":{"__proto__":{"path":"/etc","query":"x"},"constructor":{"x":1},"junk":123}}}`,
        );
        sent.push(id);
      }
      expect(await s.waitFor(() => sent.every((want) => s.messages.some((m) => m.id === want)), 60_000)).toBe(true);
      for (const want of sent) {
        const reply = s.messages.find((m) => m.id === want);
        expect(reply).toBeDefined();
        expect(reply?.result !== undefined || reply?.error !== undefined).toBe(true);
        expect(JSON.stringify(reply)).not.toContain("    at ");
      }
      // A 20,000-deep value in an unknown key (schema strips it) and in a known key (schema refuses it):
      // answered, no stack.
      const deep = `${"[".repeat(20_000)}1${"]".repeat(20_000)}`;
      s.writeLine(`{"jsonrpc":"2.0","id":${++id},"method":"tools/call","params":{"name":"get_hotspots","arguments":{"junk":${deep}}}}`);
      const deepUnknown = await s.reply(id, 20_000);
      expect(deepUnknown?.result !== undefined || deepUnknown?.error !== undefined).toBe(true);
      s.writeLine(`{"jsonrpc":"2.0","id":${++id},"method":"tools/call","params":{"name":"show_atlas","arguments":{"path":${deep}}}}`);
      expect(isErrorReply(await s.reply(id, 20_000))).toBe(true);
      // The SDK's own protocol layer (not our handlers) drops a message whose `params` is null: no
      // reply, no crash, and the next request is answered normally. Pinned so an SDK upgrade that
      // starts answering them is noticed.
      for (const line of [
        `{"jsonrpc":"2.0","id":${++id},"method":"tools/call","params":null}`,
        `{"jsonrpc":"2.0","id":${++id},"method":"tools/list","params":null}`,
        `{"jsonrpc":"2.0","id":${++id},"method":"ping","params":null}`,
        `{"jsonrpc":"2.0","id":${++id},"method":"resources/read","params":null}`,
      ]) s.writeLine(line);
      const dropped = id;
      // An id that is a float or an object is ignored by the SDK too; an id of 0 or a string is answered.
      s.writeLine(`{"jsonrpc":"2.0","id":1.5,"method":"ping"}`);
      s.writeLine(`{"jsonrpc":"2.0","id":{"a":1},"method":"ping"}`);
      s.writeLine(`{"jsonrpc":"2.0","id":${++id},"method":"ping"}`);
      const answered = await s.reply(id, 10_000);
      expect(answered?.result).toEqual({});
      await sleep(150);
      for (let droppedId = dropped - 3; droppedId <= dropped; droppedId++) expect(s.messages.some((m) => m.id === droppedId)).toBe(false);
      expect(s.messages.some((m) => m.id === 1.5)).toBe(false);
      // Resources: one `ui://` document, an unknown uri is a JSON-RPC error, no templates.
      s.send({ id: 300, method: "resources/list" });
      const resources = await s.reply(300);
      const uris = (resources?.result?.resources ?? []).map((r: { uri: string }) => r.uri);
      expect(uris.length).toBeGreaterThan(0);
      s.send({ id: 301, method: "resources/read", params: { uri: uris[0] } });
      const read = await s.reply(301);
      expect(read?.result?.contents?.[0]?.mimeType).toContain("mcp-app");
      expect(String(read?.result?.contents?.[0]?.text).length).toBeGreaterThan(1000);
      s.send({ id: 302, method: "resources/read", params: { uri: "ui://nope" } });
      expect((await s.reply(302))?.error?.code).toBe(-32602);
      s.send({ id: 303, method: "resources/templates/list", params: {} });
      expect((await s.reply(303))?.result?.resourceTemplates).toEqual([]);
      // A JSON-RPC batch line is not part of the MCP transport over stdio: dropped, server alive.
      s.writeLine(`[{"jsonrpc":"2.0","id":400,"method":"ping"}]`);
      await sleep(150);
      expect(s.messages.some((m) => m.id === 400)).toBe(false);
      expect((await s.call(401, "get_hotspots", {}))?.result?.isError).toBeFalsy();
      expect(s.alive).toBe(true);
    } finally {
      await s.close();
    }
  }, 90_000);

  test("hostile strings in arguments reach the reply as text only: no stack trace, no crash", async () => {
    const s = new RawStdio();
    try {
      await s.init();
      const hostile = '<script>alert(1)</script>\u001b[31mred\u202e\u0000 \uD800 end';
      expect((await s.call(10, "highlight_files", { files: [{ path: "a.ts", note: hostile }] }))?.result?.isError).toBeFalsy();
      expect((await s.call(11, "search_sessions", { query: "(a+)+$ [unclosed {\u0000" }))?.result?.isError).toBeFalsy();
      // compare_sessions: `latest` without a folder, the same id twice, an escaping path and a NUL path.
      expect(isErrorReply(await s.call(12, "compare_sessions", { a: "latest", b: "latest" }))).toBe(true);
      const same = await s.call(13, "compare_sessions", { a: GOOD_ID, b: GOOD_ID });
      expect(textOf(same)).toContain("same session");
      for (const [requestId, path] of [
        [14, "../../etc"],
        [15, "a\u0000b"],
        [16, "a.ts"],
      ] as const) {
        const reply = await s.call(requestId, "compare_sessions", { a: GOOD_ID, b: GOOD_ID, path });
        expect(reply?.result?.isError).toBe(true);
        expect(JSON.stringify(reply)).not.toContain("    at ");
      }
      // A session_recap `since` that overflows is a plain error (the round-47 fix), still.
      expect(isErrorReply(await s.call(17, "session_recap", { from_git: true, since: `${"9".repeat(30)}d` }))).toBe(true);
      expect(s.alive).toBe(true);
    } finally {
      await s.close();
    }
  }, 60_000);

  test("unknown protocol version, repeated initialize, pre-initialize requests and notifications without id", async () => {
    const s = new RawStdio();
    try {
      // An unknown protocol version gets the newest one the server supports, not an error.
      s.send({ id: 1, method: "initialize", params: { protocolVersion: "1999-01-01", capabilities: {}, clientInfo: { name: "resilience-test", version: "0" } } });
      const first = await s.reply(1);
      expect(typeof first?.result?.protocolVersion).toBe("string");
      expect(first?.result?.protocolVersion).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // A second initialize is answered too, and the server keeps working.
      s.send({ id: 2, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "resilience-test", version: "0" } } });
      expect((await s.reply(2))?.result?.serverInfo?.name).toBe("vibe-atlas");
      // Notifications (no id) never get a reply; the next request does.
      const before = s.messages.length;
      s.send({ method: "notifications/initialized" });
      s.send({ method: "notifications/cancelled", params: { requestId: 4242, reason: "bye" } });
      s.send({ method: "notifications/cancelled" });
      s.send({ method: "notifications/progress", params: { progressToken: "x", progress: 1 } });
      s.send({ method: "notifications/unknownThing" });
      s.send({ id: 3, method: "ping" });
      await s.reply(3);
      await sleep(150);
      const ids = s.messages.slice(before).map((m) => m.id);
      expect(ids).toEqual([3]);
      expect(s.alive).toBe(true);

      // A cancelled in-flight call gets no reply; the next call is answered normally.
      s.send({ id: 40, method: "tools/call", params: { name: "show_atlas", arguments: {} } });
      s.send({ method: "notifications/cancelled", params: { requestId: 40, reason: "user cancelled" } });
      const next = await s.call(41, "get_hotspots", {});
      expect(next?.result?.isError).toBeFalsy();
      await sleep(150);
      expect(s.messages.some((m) => m.id === 40)).toBe(false);
      expect(s.alive).toBe(true);
    } finally {
      await s.close();
    }
  }, 30_000);

  test("requests sent before initialize are answered (stateless server) and do not wedge it", async () => {
    const s = new RawStdio();
    try {
      s.send({ id: 1, method: "tools/call", params: { name: "get_hotspots", arguments: {} } });
      const pre = await s.reply(1);
      expect(pre?.result?.isError).toBeFalsy();
      await s.init();
      expect((await s.call(2, "get_hotspots", {}))?.result?.isError).toBeFalsy();
      expect(s.alive).toBe(true);
    } finally {
      await s.close();
    }
  }, 30_000);
});

describe("stdio: the host vanishes", () => {
  test("closing stdin mid-request ends the server cleanly", async () => {
    const s = new RawStdio();
    await s.init();
    for (let i = 0; i < 20; i++) s.send({ id: 100 + i, method: "tools/call", params: { name: "show_atlas", arguments: {} } });
    s.child.stdin!.end();
    const result = await Promise.race([s.exited, sleep(8000).then(() => "alive" as const)]);
    if (result === "alive") s.child.kill("SIGKILL");
    expect(result).not.toBe("alive");
    if (result !== "alive") expect(result.code).toBe(0);
    expect(s.stderr).not.toMatch(/Unhandled 'error'|Emitted 'error'/);
    expect(s.stderr).not.toContain("    at ");
    await s.exited;
  }, 30_000);

  test("the host closing its read end of stdout mid-request ends the server cleanly (no EPIPE crash)", async () => {
    const s = new RawStdio();
    await s.init();
    s.child.stdout!.destroy();
    for (let i = 0; i < 12; i++) s.send({ id: 200 + i, method: "tools/call", params: { name: "show_atlas", arguments: {} } });
    const result = await Promise.race([s.exited, sleep(8000).then(() => "alive" as const)]);
    if (result === "alive") s.child.kill("SIGKILL");
    expect(result).not.toBe("alive");
    if (result !== "alive") expect(result.code).toBe(0);
    expect(s.stderr).not.toMatch(/Unhandled 'error'|Emitted 'error'/);
    expect(s.stderr).not.toContain("    at ");
    await s.exited;
  }, 30_000);

  test("a single inbound line over the SDK's 10 MB read buffer ends the session cleanly (no crash, no stack trace)", async () => {
    const s = new RawStdio();
    await s.init();
    s.writeLine(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping", params: { pad: "x".repeat(11 * 1024 * 1024) } }));
    const result = await Promise.race([s.exited, sleep(10_000).then(() => "alive" as const)]);
    if (result === "alive") s.child.kill("SIGKILL");
    expect(result).not.toBe("alive");
    if (result !== "alive") expect(result.code).toBe(0);
    expect(s.stderr).not.toMatch(/Unhandled 'error'|Emitted 'error'/);
    expect(s.stderr).not.toContain("    at ");
    await s.exited;
  }, 30_000);

  test("a burst of concurrent replies on a stalled stdout does not trip Node's listener-leak warning", async () => {
    const s = new RawStdio();
    try {
      await s.init();
      s.child.stdout!.pause();
      for (let i = 0; i < 40; i++) s.send({ id: 300 + i, method: "tools/call", params: { name: "show_atlas", arguments: {} } });
      await sleep(600);
      expect(s.alive).toBe(true);
      expect(s.stderr).not.toContain("MaxListenersExceededWarning");
      s.child.stdout!.resume();
      const all = await s.waitFor(() => Array.from({ length: 40 }, (_, i) => 300 + i).every((id) => s.messages.some((m) => m.id === id)), 15_000);
      expect(all).toBe(true);
    } finally {
      await s.close();
    }
  }, 30_000);
});

describe("stdio: overlapping calls", () => {
  test("responses are matched to their request ids and no concurrent highlight is lost", async () => {
    const s = new RawStdio();
    try {
      await s.init();
      let id = 1000;
      const showIds = new Map<number, string>();
      const highlightIds = new Map<number, string>();
      for (let round = 0; round < 6; round++) {
        for (let k = 0; k < 10; k++) {
          showIds.set(id, path.join(REPO, `dir${k}`));
          s.send({ id: id++, method: "tools/call", params: { name: "show_atlas", arguments: { path: `dir${k}` } } });
        }
        s.send({ id: id++, method: "tools/call", params: { name: "atlas_data", arguments: { path: ".", rescan: true } } });
        for (let k = 0; k < 10; k++) {
          highlightIds.set(id, `dir${k}`);
          s.send({ id: id++, method: "tools/call", params: { name: "highlight_files", arguments: { path: `dir${k}`, files: [{ path: "f.ts", note: `round-${round}` }] } } });
        }
      }
      const total = id - 1000;
      const all = await s.waitFor(() => s.messages.filter((m) => typeof m.id === "number" && m.id >= 1000).length >= total, 60_000);
      expect(all).toBe(true);
      for (const [wantId, root] of showIds) {
        const reply = s.messages.find((m) => m.id === wantId);
        expect(reply?.result?.structuredContent?.root).toBe(root);
      }
      for (const [wantId, dir] of highlightIds) {
        const reply = s.messages.find((m) => m.id === wantId);
        expect(reply?.result?.structuredContent?.root).toBe(path.join(REPO, dir));
      }
      // Every folder kept the highlight of the last round: no update was lost in the overlap.
      for (let k = 0; k < 10; k++) {
        const reply = await s.call(9000 + k, "atlas_data", { path: `dir${k}` });
        const highlights = (reply?.result?.structuredContent?.snapshot?.highlights ?? []) as { path: string; note?: string }[];
        expect(highlights.find((h) => h.path === "f.ts")?.note).toBe("round-5");
      }
      expect(s.alive).toBe(true);
    } finally {
      await s.close();
    }
  }, 90_000);
});

describe("stdio: odd session files and machine-wide folder lookup", () => {
  test("odd transcripts never crash a session tool; empty folders get a plain answer", async () => {
    const s = new RawStdio();
    try {
      await s.init();
      const cases: [number, string, Record<string, unknown>][] = [
        [10, "session_recap", { session: "list" }],
        [11, "session_recap", {}],
        [12, "session_timeline", {}],
        [13, "session_stats", {}],
        [14, "session_digest", {}],
        [15, "agent_overlaps", { min_agents: 2 }],
        [16, "activity_heatmap", {}],
        [17, "top_commands", {}],
        [18, "file_history", { file: "a.ts" }],
        [19, "session_recap", { path: "empty-folder", session: "list" }],
        [20, "session_timeline", { path: "empty-folder" }],
        [21, "session_stats", { path: "empty-folder" }],
        [22, "session_digest", { path: "empty-folder" }],
        [23, "activity_heatmap", { path: "empty-folder" }],
        [24, "top_commands", { path: "empty-folder" }],
        [25, "file_history", { path: "empty-folder", file: "a.ts" }],
        [26, "session_recap", { path: "empty-folder" }],
      ];
      for (const [id, name, args] of cases) {
        const reply = await s.call(id, name, args);
        expect(reply).toBeDefined();
        expect(reply?.unparsed).toBeUndefined();
        expect(JSON.stringify(reply)).not.toContain("    at ");
      }
      // A folder with no sessions says so, without failing.
      expect(textOf(s.messages.find((m) => m.id === 20))).toContain("No agent sessions found");
      expect(textOf(s.messages.find((m) => m.id === 21))).toContain("No agent sessions found");
      expect(s.messages.find((m) => m.id === 26)?.result?.isError).toBe(true);
      expect(s.alive).toBe(true);
    } finally {
      await s.close();
    }
  }, 60_000);

  test("a project folder whose newest transcript is binary, empty or a foreign symlink is still found by projects, search_sessions and compare_sessions", async () => {
    const s = new RawStdio();
    try {
      await s.init();
      const projects = await s.call(10, "projects", {}, 60_000);
      expect(projects?.result?.isError).toBeFalsy();
      const projectsOut = textOf(projects);
      expect(projectsOut).not.toContain("No sessions");
      expect(projectsOut).toContain("Projects with agent sessions");
      expect(projectsOut).toContain(path.basename(REPO));

      const search = await s.call(11, "search_sessions", { query: "PROMPT-GOODNEEDLE" }, 60_000);
      expect(search?.result?.isError).toBeFalsy();
      expect((search?.result?.structuredContent as { matched: number }).matched).toBeGreaterThanOrEqual(1);

      const compared = await s.call(12, "compare_sessions", { a: "good1111", b: "good1111" }, 60_000);
      expect(compared?.result?.isError).toBeFalsy();
      expect(textOf(compared)).toContain("good1111");
      expect(s.alive).toBe(true);
    } finally {
      await s.close();
    }
  }, 120_000);

  test.skipIf(IS_WINDOWS)("an unreadable transcript picked by id is a clean permission error, not a raw EACCES", async () => {
    const s = new RawStdio();
    try {
      await s.init();
      const reply = await s.call(10, "session_recap", { session: "unread999-aaaa" });
      expect(reply?.result?.isError).toBe(true);
      const text = textOf(reply);
      expect(text).toContain("Permission denied");
      expect(text).toContain("unread999");
      expect(text).not.toContain("EACCES");
      expect(text).not.toContain("    at ");
      expect(s.alive).toBe(true);
    } finally {
      await s.close();
    }
  }, 30_000);

  test.skipIf(IS_WINDOWS)("file_preview on an unreadable file says permission denied, not a raw EACCES", async () => {
    const s = new RawStdio();
    try {
      await s.init();
      const reply = await s.call(10, "file_preview", { file: "unreadable.ts" });
      expect(reply?.result?.isError).toBe(true);
      const text = textOf(reply);
      expect(text).toContain("Permission denied");
      expect(text).not.toContain("EACCES");
      expect(s.alive).toBe(true);
    } finally {
      await s.close();
    }
  }, 30_000);
});

describe("core: the folder lookup behind the machine-wide tools", () => {
  test("newestSessionFolders skips a newest transcript with no readable cwd (empty, binary, unreadable)", async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-newest-cwd-")));
    try {
      const cfg = path.join(dir, "claude");
      const project = path.join(cfg, "projects", PROJECT_FOLDER("/work/some-project"));
      fs.mkdirSync(project, { recursive: true });
      const write = (name: string, text: string, minutesAgo: number) => {
        const file = path.join(project, name);
        fs.writeFileSync(file, text);
        const at = new Date(Date.now() - minutesAgo * 60_000);
        fs.utimesSync(file, at, at);
      };
      write("good1111-aaaa.jsonl", `${JSON.stringify({ type: "user", cwd: "/work/some-project", message: { content: "hi" } })}\n`, 30);
      write("empty222-aaaa.jsonl", "", 10);
      write("bin44444-aaaa.jsonl", "\u0000\u0001not json at all", 5);
      const env = { CLAUDE_CONFIG_DIR: cfg, CODEX_HOME: path.join(dir, "codex"), HOME: dir, USERPROFILE: dir };
      const found = await newestSessionFolders("claude-code", env, 10);
      expect(found.map((f) => f.dir)).toEqual(["/work/some-project"]);
    } finally {
      removeTempDir(dir);
    }
  });

  test("newestQoderFolders / newestQodercnFolders try the next newest transcript when the newest has no cwd", async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-qoder-cwd-")));
    try {
      const variants: [string, string, typeof newestQoderFolders][] = [
        ["VIBE_ATLAS_QODER_DIR", "qoder", newestQoderFolders],
        ["VIBE_ATLAS_QODERCN_DIR", "qodercn", newestQodercnFolders],
      ];
      for (const [envKey, homeDir, newest] of variants) {
        const cfg = path.join(dir, homeDir);
        const folder = path.join(cfg, "projects", "some-slug");
        fs.mkdirSync(folder, { recursive: true });
        const write = (name: string, record: object, minutesAgo: number) => {
          const file = path.join(folder, name);
          fs.writeFileSync(file, `${JSON.stringify(record)}\n`);
          const at = new Date(Date.now() - minutesAgo * 60_000);
          fs.utimesSync(file, at, at);
        };
        const base = { type: "user", timestamp: "2026-12-28T00:00:00Z", message: { role: "user", content: "hi" } };
        write("good-session.jsonl", { ...base, uuid: "u1", sessionId: "s1", cwd: "/work/qproj" }, 30);
        write("no-cwd-session.jsonl", { ...base, uuid: "u2", sessionId: "s2" }, 5);
        const found = await newest({ [envKey]: cfg, HOME: dir, USERPROFILE: dir } as Record<string, string>, 10);
        expect(found.map((f) => f.dir)).toEqual(["/work/qproj"]);
      }
    } finally {
      removeTempDir(dir);
    }
  });

  test("parseSince refuses a duration that overflows to a non-finite time instead of producing NaN dates", () => {
    expect(() => parseSince(`${"9".repeat(400)}d`)).toThrow("--since needs a duration");
    expect(() => parseSince(`${"9".repeat(30)}d`)).toThrow("--since needs a duration");
    expect(Number.isFinite(parseSince("2h"))).toBe(true);
    expect(Number.isFinite(parseSince("1d"))).toBe(true);
    expect(parseSince("0d")).toBeGreaterThan(0);
    expect(Number.isFinite(parseSince("2026-12-01T00:00:00Z"))).toBe(true);
  });

  test("a workspace folder deleted while the server runs is a plain 'Directory not found', not a raw ENOENT", async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-gone-")));
    try {
      fs.writeFileSync(path.join(dir, "a.ts"), "export const a = 1;\n");
      const store = await AtlasStore.create(dir);
      fs.rmSync(dir, { recursive: true, force: true });
      let message = "";
      try {
        await store.snapshot(store.base, true);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain("Directory not found");
      expect(message).not.toContain("ENOENT");
    } finally {
      removeTempDir(dir);
    }
  });

  test("AtlasStore.preview reports an unreadable file as permission denied", async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-preview-")));
    try {
      fs.writeFileSync(path.join(dir, "a.ts"), "export const a = 1;\n");
      const locked = path.join(dir, "locked");
      fs.mkdirSync(locked);
      fs.writeFileSync(path.join(locked, "secret.ts"), "s\n");
      const store = await AtlasStore.create(dir);
      if (!IS_WINDOWS) {
        fs.chmodSync(path.join(locked, "secret.ts"), 0o000);
        await expect(store.preview(dir, "locked/secret.ts")).rejects.toThrow("Permission denied");
        fs.chmodSync(path.join(locked, "secret.ts"), 0o644);
        fs.chmodSync(locked, 0o000);
        await expect(store.preview(dir, "locked/secret.ts")).rejects.toThrow("Permission denied");
        fs.chmodSync(locked, 0o755);
      }
      // An empty file and a directory are plain answers, not crashes.
      fs.writeFileSync(path.join(dir, "empty.txt"), "");
      expect((await store.preview(dir, "empty.txt")).lines).toEqual([""]);
      await expect(store.preview(dir, "locked")).rejects.toThrow("Not a file");
    } finally {
      try {
        fs.chmodSync(path.join(dir, "locked"), 0o755);
      } catch {}
      removeTempDir(dir);
    }
  });
});

interface HttpReply {
  status: number;
  contentType: string;
  text: string;
  timedOut?: boolean;
}

function httpReply(port: number, options: { method?: string; path?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number }): Promise<HttpReply> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (reply: HttpReply) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(reply);
    };
    const req = http.request(
      { host: "127.0.0.1", port, path: options.path ?? "/mcp", method: options.method ?? "POST", headers: options.headers ?? {}, agent: false },
      (res) => {
        let text = "";
        res.on("data", (chunk: Buffer) => {
          text += chunk.toString("utf8");
        });
        res.on("end", () => done({ status: res.statusCode ?? 0, contentType: String(res.headers["content-type"] ?? ""), text }));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      done({ status: 0, contentType: "", text: "", timedOut: true });
    }, options.timeoutMs ?? 8000);
    req.on("error", () => done({ status: 0, contentType: "", text: "", timedOut: settled ? false : true }));
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

describe("HTTP: malformed bodies, caps, and methods", () => {
  let child: ChildProcess;
  let port: number;
  let stderr = "";
  const JSON_HEADERS = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  const INIT = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "resilience-test", version: "0" } } });

  beforeAll(async () => {
    child = spawn(RUNTIME, [ENTRY, "--http", "--port", "0", "--root", REPO, "--no-companion"], { env: ENV, stdio: ["ignore", "ignore", "pipe"] });
    child.stderr!.setEncoding("utf8");
    port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`HTTP server did not start:\n${stderr}`)), 15_000);
      child.stderr!.on("data", (chunk: string) => {
        stderr += chunk;
        const match = /listening on http:\/\/127\.0\.0\.1:(\d+)\/mcp/.exec(stderr);
        if (match?.[1]) {
          clearTimeout(timer);
          resolve(Number(match[1]));
        }
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`HTTP server exited with ${code}:\n${stderr}`));
      });
    });
  });

  afterAll(async () => {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        child.once("exit", resolve);
        setTimeout(resolve, 3000);
      });
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  });

  test("malformed JSON is a JSON-RPC parse error, never Express's HTML page with a stack trace", async () => {
    for (const body of ['{"jsonrpc":"2.0",', "null", "42", '"hello"']) {
      const reply = await httpReply(port, { headers: JSON_HEADERS, body });
      expect(reply.timedOut).toBeFalsy();
      expect(reply.status).toBe(400);
      expect(reply.contentType).toContain("application/json");
      const parsed = JSON.parse(reply.text) as { jsonrpc: string; error?: { code: number; message: string }; id: null };
      expect(parsed.jsonrpc).toBe("2.0");
      expect(parsed.error?.code).toBe(-32700);
      expect(parsed.id).toBeNull();
      expect(reply.text).not.toContain("<html");
      expect(reply.text).not.toContain("SyntaxError");
      expect(reply.text).not.toContain("    at ");
      expect(reply.text).not.toContain(tmp);
    }
    // The server still answers a valid call afterwards.
    const ok = await httpReply(port, { headers: JSON_HEADERS, body: INIT });
    expect(ok.status).toBe(200);
  }, 30_000);

  test("a body over the limit is a JSON-RPC error in JSON, without a stack trace or local paths", async () => {
    const reply = await httpReply(port, { headers: JSON_HEADERS, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { pad: "x".repeat(5 * 1024 * 1024) } }) });
    expect(reply.timedOut).toBeFalsy();
    expect(reply.status).toBe(413);
    expect(reply.contentType).toContain("application/json");
    const parsed = JSON.parse(reply.text) as { error?: { code: number; message: string } };
    expect(parsed.error?.code).toBe(-32600);
    expect(parsed.error?.message).toContain("too large");
    expect(reply.text).not.toContain("<html");
    expect(reply.text).not.toContain("    at ");
    expect(reply.text).not.toContain(tmp);
  }, 30_000);

  test("a call within the documented caps (100 highlights with 2,000-character notes) is accepted", async () => {
    const files = Array.from({ length: 100 }, (_, i) => ({ path: `cap-${i}.ts`, note: "n".repeat(2000) }));
    const body = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "highlight_files", arguments: { files } } });
    expect(body.length).toBeGreaterThan(200_000);
    const reply = await httpReply(port, { headers: JSON_HEADERS, body });
    expect(reply.status).toBe(200);
    const event = /^data: (.*)$/m.exec(reply.text);
    expect(event?.[1]).toBeDefined();
    const message = JSON.parse(event![1]!) as { result?: { isError?: boolean; structuredContent?: { highlightedCount: number; highlightCount: number } } };
    expect(message.result?.isError).toBeFalsy();
    expect(message.result?.structuredContent?.highlightedCount).toBe(100);
    expect(message.result?.structuredContent?.highlightCount).toBeGreaterThanOrEqual(100);
  }, 30_000);

  test("hostile headers, prototype tool names, a null params and resource reads are JSON, never HTML or a stack", async () => {
    // A foreign Origin is refused before any parsing, in JSON.
    const origin = await httpReply(port, { headers: { ...JSON_HEADERS, Origin: "https://evil.example" }, body: INIT, timeoutMs: 4000 });
    expect(origin.status).toBe(403);
    expect(origin.contentType).toContain("application/json");
    expect(origin.text).not.toContain("<html");
    expect(origin.text).not.toContain("    at ");
    expect(JSON.parse(origin.text).error?.code).toBe(-32000);
    // No Accept header, a plain-text body and a bogus charset are each one JSON-RPC error.
    const noAccept = await httpReply(port, { headers: { "Content-Type": "application/json" }, body: INIT, timeoutMs: 4000 });
    expect(noAccept.status).toBe(406);
    expect(noAccept.contentType).toContain("application/json");
    const plain = await httpReply(port, { headers: { "Content-Type": "text/plain", Accept: "application/json" }, body: INIT, timeoutMs: 4000 });
    expect(plain.status).toBe(406);
    const charset = await httpReply(port, { headers: { ...JSON_HEADERS, "Content-Type": "application/json; charset=klingon" }, body: INIT, timeoutMs: 4000 });
    expect(charset.status).toBe(415);
    expect(charset.text).not.toContain("<html");
    for (const reply of [noAccept, plain, charset]) {
      expect(reply.text).not.toContain("    at ");
      expect(reply.text).not.toContain(tmp);
      expect(() => JSON.parse(reply.text)).not.toThrow();
    }
    // A message whose `params` is null is a JSON-RPC parse error over HTTP (the SDK's own check).
    const nullParams = await httpReply(port, { headers: JSON_HEADERS, body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":null}', timeoutMs: 4000 });
    expect(nullParams.status).toBe(400);
    expect(JSON.parse(nullParams.text).error?.code).toBe(-32700);
    // A tool named after Object.prototype is a JSON-RPC error; the server answers after it.
    const prototypeTool = await httpReply(port, { headers: JSON_HEADERS, body: '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"toString","arguments":{}}}', timeoutMs: 4000 });
    expect(prototypeTool.status).toBe(200);
    const event = /^data: (.*)$/m.exec(prototypeTool.text);
    expect(event?.[1]).toBeDefined();
    expect((JSON.parse(event![1]!) as { error?: { code: number } }).error?.code).toBe(-32602);
    // Resources: an unknown uri is an error event, not a 500 page; the real one is the view.
    const bad = await httpReply(port, { headers: JSON_HEADERS, body: '{"jsonrpc":"2.0","id":3,"method":"resources/read","params":{"uri":"ui://nope"}}', timeoutMs: 4000 });
    expect(bad.status).toBe(200);
    const badEvent = /^data: (.*)$/m.exec(bad.text);
    expect((JSON.parse(badEvent![1]!) as { error?: { code: number } }).error?.code).toBe(-32602);
    const ok = await httpReply(port, { headers: JSON_HEADERS, body: INIT, timeoutMs: 8000 });
    expect(ok.status).toBe(200);
  }, 40_000);

  test("GET on the stateless endpoint is a prompt 405 JSON-RPC error, not a stream that never ends", async () => {
    const reply = await httpReply(port, { method: "GET", headers: { Accept: "text/event-stream" }, timeoutMs: 4000 });
    expect(reply.timedOut).toBeFalsy();
    expect(reply.status).toBe(405);
    expect(reply.contentType).toContain("application/json");
    const parsed = JSON.parse(reply.text) as { jsonrpc: string; error?: { code: number; message: string }; id: null };
    expect(parsed.error?.code).toBe(-32000);
    expect(parsed.id).toBeNull();
  }, 20_000);

  test("unknown paths and unsupported methods answer with JSON-RPC errors, not HTML pages", async () => {
    const notFound = await httpReply(port, { method: "GET", path: "/nope", timeoutMs: 4000 });
    expect(notFound.status).toBe(404);
    expect(notFound.contentType).toContain("application/json");
    expect(JSON.parse(notFound.text).error?.code).toBe(-32000);
    expect(notFound.text).not.toContain("<html");
    for (const method of ["PUT", "PATCH"]) {
      const reply = await httpReply(port, { method, headers: JSON_HEADERS, body: INIT, timeoutMs: 4000 });
      expect(reply.status).toBe(405);
      expect(reply.contentType).toContain("application/json");
      expect(JSON.parse(reply.text).error?.code).toBe(-32000);
    }
    const ok = await httpReply(port, { headers: JSON_HEADERS, body: INIT });
    expect(ok.status).toBe(200);
  }, 20_000);
});
