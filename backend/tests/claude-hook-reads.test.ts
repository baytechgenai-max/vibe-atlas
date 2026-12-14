/**
 * The Claude Code hook's reads: Read, Grep, Glob and LS payloads (and malformed ones) through the
 * real script, against a recording stand-in companion and against the real companion and store.
 * Reads light up as view-only `reading` highlights, fade, and never reach the model. The script
 * must exit 0, silently and fast, whatever it is given and whether or not a map is open.
 *
 * Payloads are synthetic, shaped after Claude Code's documented PostToolUse input (`tool_name`,
 * `tool_input`, `tool_response`, `cwd`, `session_id`, ...). `tool_response` is not documented per
 * tool; Glob and Grep list their files in `filenames` (absolute or relative), and the script also
 * reads a plain-text list and falls back to the searched folder when it finds no files.
 */
import { afterAll, beforeAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startCompanion, type Companion } from "../src/companion.ts";
import { summarize } from "../src/insights.ts";
import { writeHookState } from "../src/live-hook.ts";
import { AtlasStore, MAX_READ_PULSES, READ_TTL_MS } from "../src/store.ts";
import type { Highlight } from "../src/types.ts";
import { localizePulses } from "../../frontend/src/app/controller.ts";
import { PULSE_FADE_MS, drawOverlay } from "../../frontend/src/views/treemap/overlay.ts";
import type { TreemapLayout } from "../../frontend/src/views/treemap/layout.ts";
import type { ViewProps } from "../../frontend/src/core/view.ts";
// @ts-expect-error: a plain .mjs script with no type declarations
import * as hook from "../../code/claude-hook/vibe-atlas-hook.mjs";
import { removeTempDir } from "./support/tmp.ts";

setDefaultTimeout(60_000);

const HOOK = path.join(import.meta.dir, "..", "..", "code", "claude-hook", "vibe-atlas-hook.mjs");
const NODE = Bun.which("node") ?? process.execPath;

let tmp: string;
let root: string;
let outside: string;

function write(rel: string, content = "x\n", base = root): string {
  const full = path.join(base, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-hook-reads-")));
  root = path.join(tmp, "project");
  outside = path.join(tmp, "elsewhere");
  write("src/a.ts");
  write("src/b.ts");
  write("src/api/users.ts");
  write("docs/guide.md");
  write("notes.ipynb", "{}\n");
  for (let i = 0; i < 30; i++) write(`gen/f${String(i).padStart(2, "0")}.ts`);
  write("secret.ts", "x\n", outside);
});

afterAll(() => {
  removeTempDir(tmp);
});

interface Run {
  code: number | null;
  out: string;
  ms: number;
}

/** Runs the hook script the way Claude Code does: JSON on stdin, nothing expected back. Async, so an in-process companion can answer. */
function runHook(input: string, stateDir: string): Promise<Run> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(NODE, [HOOK], { env: { ...process.env, VIBE_ATLAS_STATE_DIR: stateDir }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, ms: performance.now() - started }));
    child.stdin.end(input);
  });
}

const payload = (tool_name: string, tool_input: unknown, tool_response?: unknown, cwd: string = root) =>
  JSON.stringify({
    session_id: "s-1",
    transcript_path: path.join(tmp, "t.jsonl"),
    cwd,
    permission_mode: "default",
    hook_event_name: "PostToolUse",
    tool_name,
    tool_input,
    ...(tool_response === undefined ? {} : { tool_response }),
  });

describe("targets(): what a payload lights", () => {
  test("Read and NotebookRead: the file, relative to the session's folder", () => {
    expect(hook.targets(JSON.parse(payload("Read", { file_path: "src/a.ts", offset: 1, limit: 20 })))).toEqual({ tool: "Read", paths: [path.join(root, "src/a.ts")] });
    expect(hook.targets(JSON.parse(payload("NotebookRead", { notebook_path: path.join(root, "notes.ipynb") })))).toEqual({
      tool: "NotebookRead",
      paths: [path.join(root, "notes.ipynb")],
    });
  });

  test("Grep: the files it returned (absolute or relative, deduplicated), else the folder or file it searched", () => {
    const listed = hook.targets(
      JSON.parse(payload("Grep", { pattern: "x", path: "src" }, { mode: "files_with_matches", filenames: [path.join(root, "src/a.ts"), "src/b.ts", "api/users.ts", "src/a.ts"], numFiles: 4 })),
    );
    // "api/users.ts" is relative to the searched folder (src), not the session's.
    expect(listed).toEqual({ tool: "Grep", paths: [path.join(root, "src/a.ts"), path.join(root, "src/b.ts"), path.join(root, "src/api/users.ts")] });
    // Content mode lists lines, not files: the searched folder lights.
    expect(hook.targets(JSON.parse(payload("Grep", { pattern: "x", path: "src", output_mode: "content" }, { mode: "content", content: "src/a.ts:1:x", filenames: [] })))).toEqual({
      tool: "Grep",
      paths: [path.join(root, "src")],
    });
    // No path: the session's folder. A path to one file: that file.
    expect(hook.targets(JSON.parse(payload("Grep", { pattern: "x" })))!.paths).toEqual([root]);
    expect(hook.targets(JSON.parse(payload("Grep", { pattern: "x", path: "docs/guide.md" })))!.paths).toEqual([path.join(root, "docs/guide.md")]);
  });

  test("Glob: at most MAX_FILES of the files it returned; a plain-text list works too", () => {
    const files = Array.from({ length: 30 }, (_, i) => path.join(root, `gen/f${String(i).padStart(2, "0")}.ts`));
    const many = hook.targets(JSON.parse(payload("Glob", { pattern: "gen/*.ts" }, { filenames: files, numFiles: 30, truncated: false })));
    expect(hook.MAX_FILES).toBe(16);
    expect(many.paths).toEqual(files.slice(0, 16));
    const plain = hook.targets(JSON.parse(payload("Glob", { pattern: "**/*.md" }, `Found 1 file\n${path.join(root, "docs/guide.md")}\n`)));
    expect(plain.paths).toEqual([path.join(root, "docs/guide.md")]);
    // No result: the folder it searched.
    expect(hook.targets(JSON.parse(payload("Glob", { pattern: "*.ts", path: path.join(root, "gen") })))!.paths).toEqual([path.join(root, "gen")]);
  });

  test("LS: the folder it listed; writes still name one file", () => {
    expect(hook.targets(JSON.parse(payload("LS", { path: path.join(root, "src") })))).toEqual({ tool: "LS", paths: [path.join(root, "src")] });
    expect(hook.targets(JSON.parse(payload("Edit", { file_path: "src/a.ts", old_string: "a", new_string: "b" })))).toEqual({ tool: "Edit", paths: [path.join(root, "src/a.ts")] });
  });

  test("malformed or foreign payloads light nothing, without throwing", () => {
    const bad: unknown[] = [
      null,
      42,
      "Read",
      [],
      {},
      { tool_name: "Read" },
      { tool_name: "Read", tool_input: null },
      { tool_name: "Read", tool_input: { file_path: 7 } },
      { tool_name: "Read", tool_input: { file_path: "" } },
      { tool_name: "Read", tool_input: "src/a.ts" },
      { tool_name: "Bash", tool_input: { command: "cat src/a.ts" } },
      { tool_name: "mcp__x__read_file", tool_input: { path: "src/a.ts" } },
      { tool_name: "WebFetch", tool_input: { url: "https://example.com" } },
    ];
    for (const input of bad) expect(hook.targets(input)).toBeNull();
    // A broken response falls back to the searched folder; junk entries in a list are skipped.
    const cwd = { cwd: root };
    expect(hook.targets({ ...cwd, tool_name: "Glob", tool_input: { pattern: "*" }, tool_response: { filenames: "src/a.ts" } }).paths).toEqual([root]);
    expect(hook.targets({ ...cwd, tool_name: "Glob", tool_input: { pattern: "*" }, tool_response: { filenames: [null, 3, {}, "", "nope.ts", "src/a.ts"] } }).paths).toEqual([path.join(root, "src/a.ts")]);
    expect(hook.targets({ ...cwd, tool_name: "Grep", tool_input: { pattern: "x", path: 5 }, tool_response: 12 }).paths).toEqual([root]);
    expect(hook.targets({ tool_name: "Grep", tool_input: { pattern: "x" }, cwd: 3 }).paths).toEqual([process.cwd()]);
  });
});

describe("the script against a stand-in companion", () => {
  let server: http.Server;
  let stateDir: string;
  let seen: { method: string; path: string; params: URLSearchParams }[] = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      seen.push({ method: req.method ?? "", path: url.pathname, params: url.searchParams });
      res.writeHead(204);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    stateDir = path.join(tmp, "state-fake");
    expect(writeHookState({ port, token: "tok-123", root, pid: process.pid }, stateDir)).not.toBeNull();
  });

  afterAll(() => {
    server.close();
    server.closeAllConnections();
  });

  async function requestsFor(input: string): Promise<{ tool: string | null; files: string[]; token: string | null }[]> {
    seen = [];
    const run = await runHook(input, stateDir);
    expect(run.code).toBe(0);
    expect(run.out).toBe("");
    for (const r of seen) {
      expect(r.method).toBe("POST");
      expect(r.path).toBe("/api/tool");
    }
    return seen.map((r) => ({ tool: r.params.get("tool"), files: r.params.getAll("file"), token: r.params.get("t") }));
  }

  test("each read and search tool sends one request with its files and the companion's token", async () => {
    const at = (rel: string) => path.join(root, rel);
    expect(await requestsFor(payload("Read", { file_path: "src/a.ts" }))).toEqual([{ tool: "Read", files: [at("src/a.ts")], token: "tok-123" }]);
    expect(await requestsFor(payload("NotebookRead", { notebook_path: "notes.ipynb" }))).toEqual([{ tool: "NotebookRead", files: [at("notes.ipynb")], token: "tok-123" }]);
    expect(await requestsFor(payload("Grep", { pattern: "x" }, { mode: "files_with_matches", filenames: ["src/a.ts", "src/api/users.ts"], numFiles: 2 }))).toEqual([
      { tool: "Grep", files: [at("src/a.ts"), at("src/api/users.ts")], token: "tok-123" },
    ]);
    expect(await requestsFor(payload("Grep", { pattern: "x", path: "docs", output_mode: "content" }, { mode: "content", content: "guide.md:1:x" }))).toEqual([
      { tool: "Grep", files: [at("docs")], token: "tok-123" },
    ]);
    const glob = await requestsFor(payload("Glob", { pattern: "gen/*.ts" }, { filenames: fs.readdirSync(at("gen")).map((f) => at(`gen/${f}`)), numFiles: 30 }));
    expect(glob.length).toBe(1);
    expect(glob[0]!.files.length).toBe(16); // capped
    expect(await requestsFor(payload("LS", { path: at("src/api") }))).toEqual([{ tool: "LS", files: [at("src/api")], token: "tok-123" }]);
    expect(await requestsFor(payload("Edit", { file_path: "src/b.ts" }))).toEqual([{ tool: "Edit", files: [at("src/b.ts")], token: "tok-123" }]);
  });

  test("paths no map watches are dropped; a search with nothing inside the root sends nothing", async () => {
    const secret = path.join(outside, "secret.ts");
    expect(await requestsFor(payload("Read", { file_path: secret }))).toEqual([]);
    expect(await requestsFor(payload("Grep", { pattern: "x", path: outside }, { filenames: [secret] }))).toEqual([]);
    // Mixed: only the file inside the root goes out.
    expect(await requestsFor(payload("Glob", { pattern: "**" }, { filenames: [secret, path.join(root, "src/a.ts")] }))).toEqual([
      { tool: "Glob", files: [path.join(root, "src/a.ts")], token: "tok-123" },
    ]);
    // A relative path that climbs out of the root.
    expect(await requestsFor(payload("Read", { file_path: "../elsewhere/secret.ts" }))).toEqual([]);
  });

  test("malformed payloads exit 0 silently and send nothing", async () => {
    const inputs = [
      "",
      "not json",
      "{",
      "null",
      "[]",
      JSON.stringify({ tool_name: "Read" }),
      JSON.stringify({ tool_name: "Read", tool_input: { file_path: { nested: true } } }),
      JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" }, cwd: root }),
      JSON.stringify({ tool_name: ["Read"], tool_input: { file_path: "src/a.ts" }, cwd: root }),
    ];
    for (const input of inputs) expect(await requestsFor(input)).toEqual([]);
  });
});

describe("the script against the real companion", () => {
  let store: AtlasStore;
  let companion: Companion;
  let stateDir: string;
  let base: string;

  beforeAll(async () => {
    store = await AtlasStore.create(root);
    companion = await startCompanion({ store, loadUi: async () => "<!DOCTYPE html>", port: 0, holdMs: 300 });
    const url = new URL(companion.url());
    stateDir = path.join(tmp, "state-real");
    writeHookState({ port: companion.port, token: url.searchParams.get("t")!, root: store.base, pid: process.pid }, stateDir);
    base = `http://127.0.0.1:${companion.port}`;
  });

  afterAll(async () => {
    await companion.close();
  });

  async function highlights(): Promise<Highlight[]> {
    const t = new URL(companion.url()).searchParams.get("t")!;
    const res = await fetch(`${base}/api/highlights?t=${t}`);
    return ((await res.json()) as { highlights: Highlight[] }).highlights;
  }

  test("reads arrive as view-only `reading` highlights named after the tool; the model's summary leaves them out", async () => {
    expect((await runHook(payload("Read", { file_path: "src/a.ts" }), stateDir)).code).toBe(0);
    expect((await runHook(payload("Grep", { pattern: "x" }, { filenames: ["src/api/users.ts", "docs/guide.md"] }), stateDir)).code).toBe(0);
    expect((await runHook(payload("LS", { path: "gen" }), stateDir)).code).toBe(0);
    const list = await highlights();
    const reads = list.filter((h) => h.live);
    expect(reads.map((h) => [h.path, h.kind, h.note])).toEqual([
      ["src/a.ts", "reading", "Read"],
      ["src/api/users.ts", "reading", "Grep"],
      ["docs/guide.md", "reading", "Grep"],
      ["gen", "reading", "LS"],
    ]);
    // An agent highlight still reaches the model; the reads do not.
    store.setHighlights(store.base, [{ path: "src/b.ts", kind: "editing", note: "refactor" }]);
    const summary = summarize((await store.revisedSnapshot(store.base)).snapshot);
    expect(summary.highlights.map((h) => h.path)).toEqual(["src/b.ts"]);
  });

  test("the endpoint checks the token, wants absolute paths, ignores paths outside the root and unknown tools", async () => {
    const t = new URL(companion.url()).searchParams.get("t")!;
    const post = (query: string) => fetch(`${base}/api/tool?${query}`, { method: "POST" });
    expect((await post(`t=wrong&tool=Read&file=${encodeURIComponent(path.join(root, "src/b.ts"))}`)).status).toBe(403);
    expect((await post(`t=${t}&tool=Read&file=src/b.ts`)).status).toBe(400);
    expect((await post(`t=${t}&tool=Read`)).status).toBe(400);
    const before = (await highlights()).filter((h) => h.live).length;
    expect((await post(`t=${t}&tool=Read&file=${encodeURIComponent(path.join(outside, "secret.ts"))}`)).status).toBe(204);
    expect((await post(`t=${t}&tool=Cat&file=${encodeURIComponent(path.join(root, "src/b.ts"))}`)).status).toBe(204);
    const after = await highlights();
    expect(after.filter((h) => h.live).length).toBe(before);
    expect(after.some((h) => h.path.includes("secret"))).toBe(false);
    // A search of the whole root with no files listed names the root itself: it lights nothing
    // and takes none of the 24 read slots.
    const gen = fs.readdirSync(path.join(root, "gen")).slice(0, MAX_READ_PULSES).map((f) => `file=${encodeURIComponent(path.join(root, "gen", f))}`);
    expect((await post(`t=${t}&tool=Glob&${gen.join("&")}`)).status).toBe(204);
    expect((await runHook(payload("Grep", { pattern: "nothing-matches" }, { filenames: [] }), stateDir)).code).toBe(0);
    expect((await highlights()).filter((h) => h.live && h.path.startsWith("gen/")).length).toBe(MAX_READ_PULSES);
  });
});

describe("never blocks the agent", () => {
  test("no companion: exits 0 silently, fast", async () => {
    const stateDir = path.join(tmp, "state-none");
    const times: number[] = [];
    for (const input of [payload("Read", { file_path: "src/a.ts" }), payload("Grep", { pattern: "x" }, { filenames: ["src/a.ts"] }), "garbage"]) {
      const run = await runHook(input, stateDir);
      expect(run.code).toBe(0);
      expect(run.out).toBe("");
      times.push(run.ms);
    }
    // Node's own start-up is most of it; well under the 2 s timeout the settings snippet gives.
    expect(Math.max(...times)).toBeLessThan(1500);
  });

  test("a stale address (nothing listening) and a companion that never answers: exits 0 within the limit", async () => {
    const dead = http.createServer();
    await new Promise<void>((resolve) => dead.listen(0, "127.0.0.1", resolve));
    const deadPort = (dead.address() as { port: number }).port;
    await new Promise<void>((resolve) => dead.close(() => resolve()));
    const staleDir = path.join(tmp, "state-stale");
    writeHookState({ port: deadPort, token: "t", root, pid: 1 }, staleDir);
    const stale = await runHook(payload("Read", { file_path: "src/a.ts" }), staleDir);
    expect(stale.code).toBe(0);
    expect(stale.out).toBe("");
    expect(stale.ms).toBeLessThan(1500);

    // Accepts the request and never replies: the hook's own 800 ms limit ends it.
    const hung = http.createServer(() => {});
    await new Promise<void>((resolve) => hung.listen(0, "127.0.0.1", resolve));
    const hungDir = path.join(tmp, "state-hung");
    writeHookState({ port: (hung.address() as { port: number }).port, token: "t", root, pid: 1 }, hungDir);
    try {
      const run = await runHook(payload("Glob", { pattern: "*" }, { filenames: ["src/a.ts"] }), hungDir);
      expect(run.code).toBe(0);
      expect(run.out).toBe("");
      expect(run.ms).toBeGreaterThanOrEqual(700);
      expect(run.ms).toBeLessThan(2500);
    } finally {
      hung.closeAllConnections();
      hung.close();
    }
  });
});

describe("reads in the store", () => {
  const abs = (rel: string) => path.join(root, rel);

  test("they expire after READ_TTL_MS, at most MAX_READ_PULSES at once, newest kept", async () => {
    const store = await AtlasStore.create(root);
    store.noteRead([abs("src/a.ts")], "Read", 1000);
    expect(store.revisedHighlights(store.base, 1000).highlights).toEqual([{ path: "src/a.ts", kind: "reading", note: "Read", at: 1000, live: true }]);
    expect(store.revisedHighlights(store.base, 1000 + READ_TTL_MS).highlights).toEqual([]);

    const files = Array.from({ length: 30 }, (_, i) => abs(`gen/f${String(i).padStart(2, "0")}.ts`));
    store.noteRead(files, "Glob", 50_000);
    const kept = store.revisedHighlights(store.base, 50_000).highlights;
    expect(kept.length).toBe(MAX_READ_PULSES);
    expect(kept.at(-1)!.path).toBe("gen/f29.ts");
  });

  test("an unknown tool is ignored; a read wakes a held poll", async () => {
    const store = await AtlasStore.create(root);
    store.noteRead([abs("src/a.ts")], "Bash");
    store.noteRead([abs("src/a.ts")], "<img>");
    expect(store.revisedHighlights(store.base).highlights).toEqual([]);
    const { rev } = store.revisedHighlights(store.base);
    const woke = store.waitForHighlights(store.base, rev, 60_000);
    store.noteRead([abs("src/b.ts")], "Read");
    await woke; // the test times out if the read did not wake it
    expect(store.revisedHighlights(store.base).rev).not.toBe(rev);
  });

  test("a read expiring leaves a live change pulse on the same file alone", async () => {
    const store = await AtlasStore.create(root);
    store.noteRead([abs("src/a.ts")], "Read", 1000);
    store.addLiveChanges([abs("src/a.ts")], 5000);
    // The read expired; the change (newer, 20 s life) is still there.
    expect(store.revisedHighlights(store.base, 1000 + READ_TTL_MS).highlights).toEqual([{ path: "src/a.ts", kind: "changed", note: undefined, at: 5000 }]);
  });

  test("on the same file the newer of a read and an agent highlight shows; the agent's comes back after", async () => {
    const store = await AtlasStore.create(root);
    store.setHighlights(store.base, [{ path: "src/a.ts", kind: "issue" }]);
    const now = Date.now() + 10;
    store.noteRead([abs("src/a.ts")], "Read", now);
    expect(store.revisedHighlights(store.base, now).highlights.map((h) => h.kind)).toEqual(["reading"]);
    expect(store.revisedHighlights(store.base, now + READ_TTL_MS).highlights.map((h) => h.kind)).toEqual(["issue"]);
  });
});

describe("reads in the view", () => {
  const read = (p: string, at: number): Highlight => ({ path: p, kind: "reading", note: "Read", at, live: true });

  test("a read fades on the view's clock like a change, but asks for no map refresh", () => {
    const seen = new Map();
    const first = localizePulses([read("a.ts", 999_999), { path: "b.ts", kind: "reading", at: 5 }], seen, 1000);
    expect(first.list).toEqual([read("a.ts", 1000), { path: "b.ts", kind: "reading", at: 5 }]);
    expect(first.fresh).toBe(false);
    expect(localizePulses([{ path: "c.ts", kind: "changed", at: 1 }], seen, 1000).fresh).toBe(true);
  });

  test("drawn in the reading color with an arrival flash, then gone after the fade; an agent's reading highlight stays", () => {
    const realDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = { hidden: false };
    try {
      const fills: string[] = [];
      const ctx = {
        globalAlpha: 1,
        fillStyle: "",
        strokeStyle: "",
        lineWidth: 1,
        clearRect() {},
        fillRect() {
          fills.push(String(ctx.fillStyle));
        },
        strokeRect() {},
        beginPath() {},
        arc() {},
        stroke() {},
        fill() {
          fills.push(String(ctx.fillStyle));
        },
      };
      const node = { x: 0, y: 0, w: 40, h: 40 };
      const layout = { width: 100, height: 100, index: new Map([["a.ts", node]]) } as unknown as TreemapLayout;
      const props = (h: Highlight) =>
        ({ highlights: new Map([[h.path, h]]), animateHighlights: true, reducedMotion: false, selected: null, hovered: null }) as unknown as ViewProps;
      const c = ctx as unknown as CanvasRenderingContext2D;
      expect(drawOverlay(c, props(read("a.ts", 10_000)), layout, 0, "#fff", null, 10_100)).toBe(true);
      expect(fills).toEqual(["#5b8cff", "#ffffff"]);
      fills.length = 0;
      expect(drawOverlay(c, props(read("a.ts", 10_000)), layout, 0, "#fff", null, 10_000 + PULSE_FADE_MS)).toBe(false);
      expect(fills).toEqual([]);
      // Without `live`, the same highlight is the agent's own and does not fade.
      drawOverlay(c, props({ path: "a.ts", kind: "reading", at: 10_000 }), layout, 0, "#fff", null, 10_000 + PULSE_FADE_MS);
      expect(fills).toEqual(["#5b8cff"]);
    } finally {
      (globalThis as { document?: unknown }).document = realDocument;
    }
  });
});

describe("the documented settings", () => {
  const REPO = path.join(import.meta.dir, "..", "..");
  for (const doc of ["docs/live-mode.md", "code/claude-hook/README.md"]) {
    test(`${doc}: the settings.json snippet parses and its matcher covers every tool the hook handles`, () => {
      // Windows checkouts may turn line endings into CRLF.
      const text = fs.readFileSync(path.join(REPO, doc), "utf8").replace(/\r\n/g, "\n");
      const block = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]!).find((b) => b.includes("PostToolUse"));
      expect(block).toBeDefined();
      const settings = JSON.parse(block!);
      const entry = settings.hooks.PostToolUse[0];
      const matcher = new RegExp(`^(?:${entry.matcher})$`);
      for (const tool of ["Edit", "Write", "MultiEdit", "NotebookEdit", "Read", "NotebookRead", "Grep", "Glob", "LS"]) expect(matcher.test(tool)).toBe(true);
      for (const tool of ["Bash", "WebFetch", "Task"]) expect(matcher.test(tool)).toBe(false);
      expect(entry.hooks[0].command).toContain("vibe-atlas-hook.mjs");
      expect(entry.hooks[0].timeout).toBeLessThanOrEqual(5);
    });
  }
});
