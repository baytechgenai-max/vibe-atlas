/**
 * Live mode end to end: the built CLI under Node (what users run), a real temporary git
 * repository, real file writes, and the companion's held highlight polls. Event-driven: each
 * step waits for the pulse it expects, and the test timeout is the bound. Requires `bun run build`.
 *
 * macOS's FSEvents can drop events in the first moments of a new watcher, so the first pulse is
 * awaited by rewriting a file until it shows (`untilPulse`); later steps write once.
 */
import { afterAll, beforeAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stateFileFor } from "../src/live-hook.ts";
import type { Highlight } from "../src/types.ts";
import { removeTempDir } from "./support/tmp.ts";

// Git-heavy: slow Windows runners need more than bun's 5 s default.
setDefaultTimeout(60_000);

const ENTRY = path.join(import.meta.dir, "..", "dist", "index.js");
const HOOK = path.join(import.meta.dir, "..", "..", "code", "claude-hook", "vibe-atlas-hook.mjs");
const NODE = Bun.which("node") ?? process.execPath;

let tmp: string;
let stateDir: string;

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });
}

function write(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

let counter = 0;
function makeRepo(): string {
  const repo = path.join(tmp, `repo-${counter++}`);
  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  write(repo, ".gitignore", "*.log\ndist/\n");
  write(repo, "src/a.ts", "export const a = 1;\n");
  write(repo, "src/b.ts", "export const b = 1;\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  return repo;
}

interface Running {
  child: ChildProcess;
  output: () => string;
  url: URL;
}

const children: ChildProcess[] = [];

/** Starts `vibe-atlas open <repo>` on Node and waits for its link. */
async function open(repo: string, ...flags: string[]): Promise<Running> {
  const child = spawn(NODE, [ENTRY, "open", repo, "--companion-port", "0", ...flags], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, VIBE_ATLAS_STATE_DIR: stateDir },
  });
  children.push(child);
  let out = "";
  const url = await new Promise<URL>((resolve, reject) => {
    const onData = (chunk: Buffer) => {
      out += chunk.toString("utf8");
      const match = /(http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+)/.exec(out);
      if (match && out.includes("Press Ctrl+C")) resolve(new URL(match[1]!));
    };
    child.stdout!.on("data", onData);
    child.stderr!.on("data", onData);
    child.once("exit", (code) => reject(new Error(`exited ${code}:\n${out}`)));
  });
  return { child, output: () => out, url };
}

async function stop(running: Running): Promise<void> {
  if (running.child.exitCode !== null) return;
  const exited = new Promise((resolve) => running.child.once("exit", resolve));
  running.child.kill("SIGTERM");
  await exited;
}

/** One highlight poll, held by the companion until the list changes (or `wait` ms). */
async function poll(running: Running, etag: string | null, wait = 2000): Promise<{ etag: string | null; list: Highlight[] | null; status: number }> {
  const u = new URL("/api/highlights", running.url);
  u.searchParams.set("t", running.url.searchParams.get("t")!);
  u.searchParams.set("wait", String(wait));
  const response = await fetch(u, { headers: etag ? { "If-None-Match": etag } : {} });
  if (response.status === 304) return { etag, list: null, status: 304 };
  const body = (await response.json()) as { highlights: Highlight[] };
  return { etag: response.headers.get("ETag"), list: body.highlights, status: response.status };
}

/** Polls until `match` holds for the highlight list, calling `nudge` before each poll that may need it. */
async function untilList(running: Running, match: (list: Highlight[]) => boolean, nudge?: () => void): Promise<Highlight[]> {
  let etag: string | null = null;
  for (;;) {
    nudge?.();
    const reply = await poll(running, etag);
    if (reply.list) {
      etag = reply.etag;
      if (match(reply.list)) return reply.list;
    }
  }
}

const changed = (list: Highlight[]) => list.filter((h) => h.kind === "changed").map((h) => h.path).sort();

beforeAll(() => {
  if (!fs.existsSync(ENTRY)) throw new Error(`Built server not found at ${ENTRY}. Run \`bun run build\` first.`);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-live-e2e-")));
  stateDir = path.join(tmp, "state");
});

afterAll(() => {
  for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
  removeTempDir(tmp);
});

describe("vibe-atlas open: live by default", () => {
  test("files written on disk pulse through the real server; ignored ones do not", async () => {
    const repo = makeRepo();
    const running = await open(repo);
    try {
      expect(running.output()).toMatch(/Live mode: files pulse as they change \((file events|polling git status);/);
      // The first pulse: keep rewriting until the watcher is up and reports it.
      let n = 0;
      await untilList(running, (list) => changed(list).includes("src/a.ts"), () => write(repo, "src/a.ts", `export const a = ${++n};\n`));

      // Ignored files, dependency folders and .git, then a sentinel written after them.
      write(repo, "debug.log", "noise\n");
      write(repo, "dist/out.js", "noise\n");
      write(repo, "node_modules/pkg/index.js", "noise\n");
      git(repo, "branch", "side");
      write(repo, "src/new-file.ts", "export const fresh = true;\n");
      const list = await untilList(running, (l) => changed(l).includes("src/new-file.ts"));
      expect(changed(list)).toEqual(["src/a.ts", "src/new-file.ts"]);
      const pulse = list.find((h) => h.path === "src/new-file.ts")!;
      expect(pulse.kind).toBe("changed");
    } finally {
      await stop(running);
    }
  }, 30_000);

  test("a burst (npm-install-sized writes and a branch checkout) pulses no more than the cap", async () => {
    const repo = makeRepo();
    git(repo, "checkout", "-q", "-b", "other");
    for (let i = 0; i < 500; i++) write(repo, `gen/f${i}.ts`, `export const v = ${i};\n`);
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "generated");
    git(repo, "checkout", "-q", "main");
    const running = await open(repo);
    try {
      let n = 0;
      await untilList(running, (list) => changed(list).includes("src/a.ts"), () => write(repo, "src/a.ts", `export const a = ${++n};\n`));
      for (let i = 0; i < 3000; i++) write(repo, `node_modules/dep${i % 60}/f${i}.js`, "x\n");
      git(repo, "checkout", "-q", "other"); // 500 files appear, all clean: nothing to pulse
      write(repo, "src/b.ts", "export const b = 2;\n");
      const list = await untilList(running, (l) => changed(l).includes("src/b.ts"));
      expect(changed(list)).toEqual(["src/a.ts", "src/b.ts"]);
      expect(list.filter((h) => h.kind === "changed").length).toBeLessThanOrEqual(24);
    } finally {
      await stop(running);
    }
  }, 60_000);

  test("the Claude Code hook names the tool behind a change; the state file goes away on exit", async () => {
    const repo = makeRepo();
    const running = await open(repo);
    const stateFile = stateFileFor(repo, stateDir);
    try {
      expect(fs.existsSync(stateFile)).toBe(true);
      if (process.platform !== "win32") {
        expect(fs.statSync(stateDir).mode & 0o077).toBe(0);
        expect(fs.statSync(stateFile).mode & 0o077).toBe(0);
      }
      const hookInput = JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Edit", cwd: repo, tool_input: { file_path: "src/b.ts" } });
      let n = 0;
      await untilList(
        running,
        (list) => list.some((h) => h.path === "src/b.ts" && h.kind === "changed" && h.note === "Edit"),
        () => {
          // What Claude Code does on each Edit: write the file, then run the hook with its JSON.
          write(repo, "src/b.ts", `export const b = ${++n};\n`);
          const hook = spawnSync(NODE, [HOOK], { input: hookInput, env: { ...process.env, VIBE_ATLAS_STATE_DIR: stateDir }, encoding: "utf8" });
          expect(hook.status).toBe(0);
          expect(hook.stdout).toBe("");
        },
      );
    } finally {
      await stop(running);
    }
    // Windows has no SIGTERM: kill() ends the process at once, with no cleanup, and a stale state
    // file is harmless (the hook's request fails quietly).
    if (process.platform !== "win32") expect(fs.existsSync(stateFile)).toBe(false);
  }, 30_000);

  test("the hook exits 0 quietly when nothing is listening, and on garbage input", () => {
    const env = { ...process.env, VIBE_ATLAS_STATE_DIR: path.join(tmp, "no-state") };
    for (const input of ["", "not json", JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" } }), JSON.stringify({ tool_name: "Edit", tool_input: { file_path: "/nowhere/x.ts" } })]) {
      const hook = spawnSync(NODE, [HOOK], { input, env, encoding: "utf8" });
      expect(hook.status).toBe(0);
      expect(hook.stdout + hook.stderr).toBe("");
    }
  });

  test("--no-live turns it off: no watcher line, no hook state file", async () => {
    const repo = makeRepo();
    const running = await open(repo, "--no-live");
    try {
      expect(running.output()).not.toContain("Live mode");
      expect(fs.existsSync(stateFileFor(repo, stateDir))).toBe(false);
    } finally {
      await stop(running);
    }
  }, 30_000);
});

describe("MCP server with --live", () => {
  test("the view's highlight poll sees pulses; the model's replies do not mention them", async () => {
    const repo = makeRepo();
    const client = new Client({ name: "vibe-atlas-live-e2e", version: "0.0.0" });
    await client.connect(
      new StdioClientTransport({ command: NODE, args: [ENTRY, "--stdio", "--root", repo, "--no-companion", "--live"], stderr: "ignore" }),
    );
    try {
      type Result = { content?: { text?: string }[]; structuredContent?: Record<string, unknown> };
      const quiet = (await client.callTool({ name: "show_atlas", arguments: {} })) as Result;
      let n = 0;
      for (;;) {
        write(repo, "src/a.ts", `export const a = ${++n};\n`);
        const reply = (await client.callTool({ name: "atlas_data", arguments: { highlights_only: true } })) as Result;
        const list = (reply.structuredContent?.highlights ?? []) as Highlight[];
        if (changed(list).includes("src/a.ts")) break;
        await new Promise((resolve) => setTimeout(resolve, 50)); // the watcher's quiet window
      }
      const after = (await client.callTool({ name: "show_atlas", arguments: {} })) as Result;
      const text = (after.content ?? []).map((c) => c.text ?? "").join("\n");
      expect(text).not.toContain("changed");
      expect((after.structuredContent?.highlights as unknown[]).length).toBe(0);
      // Same shape and size class as before any change: the token budget is untouched.
      expect(text.length).toBeLessThan((quiet.content ?? []).map((c) => c.text ?? "").join("\n").length + 64);
    } finally {
      await client.close();
    }
  }, 30_000);

  // The watcher's timers are not unref'd (bun on Windows never fired one), so its shutdown must
  // not depend on them: closing stdin ends a live MCP server at once, in both watcher modes.
  for (const mode of ["events", "poll"]) {
    test(`a --live stdio server exits when the host closes stdin (${mode})`, async () => {
      const repo = makeRepo();
      const child = spawn(NODE, [ENTRY, "--stdio", "--live", "--no-companion", "--root", repo], {
        stdio: ["pipe", "ignore", "pipe"],
        env: { ...process.env, VIBE_ATLAS_LIVE_MODE: mode },
      });
      children.push(child);
      let err = "";
      await new Promise<void>((resolve) => child.stderr!.on("data", (chunk: Buffer) => /Live mode/.test((err += chunk)) && resolve()));
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.stdin!.end();
      await exited; // the test timeout is the bound
      expect(child.exitCode ?? child.signalCode).toBe(0);
    }, 30_000);
  }
});
