/**
 * `vibe-atlas setup`: the printed lines must work as printed. The clients' behaviour they rely on
 * (Claude Code, Codex and the Cursor CLI start a stdio server in the project's folder; `claude mcp
 * add` without `--scope user` is filed under the folder it is typed in; the Cursor CLI does not
 * expand `${workspaceFolder}`) was measured with the clients themselves: logs/2026-12-20-r6-first-run.md
 * and infra/scripts/agent-check.mjs.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { cursorConfig, cursorJson, DEFAULT_SOURCE, inNpxCache, nodeOnPath, npxSpec, parseResolved, setupText, shellQuote, type SetupInput } from "../src/setup.ts";
import { removeTempDir } from "./support/tmp.ts";

const ENTRY = path.join(import.meta.dir, "..", "dist", "index.js");

const posix: SetupInput = {
  script: "/home/ana/code/vibe atlas/backend/dist/index.js",
  node: "node",
  nodeAbsolute: "/home/ana/.nvm/versions/node/v20.19.4/bin/node",
  project: "/home/ana/work/shop",
  platform: "linux",
};

/** POSIX shell words: plain, or single-quoted with `'\''` inside. Enough for what setup prints. */
function shellWords(line: string): string[] {
  const words: string[] = [];
  for (const match of line.matchAll(/(?:'((?:[^']|'\\'')*)'|(\S+))/g)) words.push(match[1] !== undefined ? match[1].replace(/'\\''/g, "'") : match[2]!);
  return words;
}

describe("setup: parsing", () => {
  test("setup takes an optional folder and nothing else", () => {
    expect(parseArgs(["setup"], {})).toMatchObject({ command: "setup", dir: undefined });
    expect(parseArgs(["setup", "../shop"], {})).toMatchObject({ command: "setup", dir: "../shop" });
    expect(() => parseArgs(["setup", "a", "b"], {})).toThrow(UsageError);
    expect(HELP).toContain("vibe-atlas setup [dir]");
  });
});

describe("setup: the printed lines", () => {
  test("arguments are quoted for the user's shell", () => {
    expect(shellQuote("/plain/path-1.2/index.js", "darwin")).toBe("/plain/path-1.2/index.js");
    expect(shellQuote("/a b/index.js", "darwin")).toBe("'/a b/index.js'");
    expect(shellQuote("/it's/x", "linux")).toBe(`'/it'\\''s/x'`);
    expect(shellWords(shellQuote("/it's here/x", "linux"))).toEqual(["/it's here/x"]);
    expect(shellQuote("C:\\Program Files\\nodejs\\node.exe", "win32")).toBe('"C:\\Program Files\\nodejs\\node.exe"');
    expect(shellQuote("C:\\code\\index.js", "win32")).toBe("C:\\code\\index.js");
  });

  test("Claude Code: user scope, so the line works from the clone; no --root, so every project gets its own map", () => {
    const text = setupText(posix);
    const line = text.split("\n").find((l) => l.trim().startsWith("claude mcp add"))!.trim();
    expect(line).toBe("claude mcp add --scope user vibe-atlas -- node '/home/ana/code/vibe atlas/backend/dist/index.js' --stdio --live");
    expect(shellWords(line).slice(7)).toEqual(["node", posix.script, "--stdio", "--live"]);
  });

  test("Codex: a global entry with the same server command", () => {
    const line = setupText(posix).split("\n").find((l) => l.trim().startsWith("codex mcp add"))!.trim();
    expect(line).toBe("codex mcp add vibe-atlas -- node '/home/ana/code/vibe atlas/backend/dist/index.js' --stdio --live");
  });

  test("Cursor: the project's file, absolute Node (no shell PATH in a GUI app) and an absolute --root", () => {
    const text = setupText(posix);
    expect(text).toContain("/home/ana/work/shop/.cursor/mcp.json");
    expect(JSON.parse(cursorJson(posix))).toEqual(cursorConfig(posix));
    expect(cursorConfig(posix).mcpServers["vibe-atlas"]).toEqual({
      command: posix.nodeAbsolute,
      args: [posix.script, "--stdio", "--live", "--root", posix.project],
    });
    // The block in the text is the same JSON, indented.
    const block = text.match(/\n {2}(\{\n[\s\S]*?\n {2}\})\n/)![1]!.replace(/^ {2}/gm, "");
    expect(JSON.parse(block)).toEqual(cursorConfig(posix));
    // `${workspaceFolder}` is not expanded by the Cursor CLI (measured): never print it.
    expect(text).not.toContain("${");
  });

  test("the browser map without an agent, and how to check each client", () => {
    const text = setupText(posix);
    expect(text).toContain("  node '/home/ana/code/vibe atlas/backend/dist/index.js' open /home/ana/work/shop\n");
    for (const word of ["claude mcp list", "codex mcp list", "cursor-agent mcp list", "show me the atlas", "claude mcp remove --scope user vibe-atlas"]) expect(text).toContain(word);
  });

  test("Windows: double quotes", () => {
    const text = setupText({ ...posix, platform: "win32", script: "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js", project: "C:\\work\\shop", node: "node" });
    expect(text).toContain('claude mcp add --scope user vibe-atlas -- node "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js" --stdio --live');
    expect(text).toContain("C:\\work\\shop\\.cursor\\mcp.json");
  });
});

const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("setup: run from npx's cache", () => {
  test("the cache is recognised by its _npx folder on macOS, Linux and Windows, wherever the npm cache is", () => {
    expect(inNpxCache("/Users/ana/.npm/_npx/4b1f2a/node_modules/vibe-atlas-workspace/backend/dist/index.js")).toBe(true);
    expect(inNpxCache("/home/ana/.npm/_npx/4b1f2a/node_modules/vibe-atlas-workspace/backend/dist/index.js")).toBe(true);
    expect(inNpxCache("C:\\Users\\Ana\\AppData\\Local\\npm-cache\\_npx\\4b1f2a\\node_modules\\vibe-atlas-workspace\\backend\\dist\\index.js")).toBe(true);
    expect(inNpxCache("/tmp/ci cache/_npx/1/node_modules/x/backend/dist/index.js")).toBe(true);
    expect(inNpxCache("/home/ana/code/vibe-atlas/backend/dist/index.js")).toBe(false);
    expect(inNpxCache("/home/ana/my_npx/vibe-atlas/backend/dist/index.js")).toBe(false);
    expect(inNpxCache("C:\\code\\_npx-notes\\backend\\dist\\index.js")).toBe(false);
  });

  test("npm's resolved URL becomes the spec npx takes, credentials dropped", () => {
    expect(parseResolved(`git+ssh://git@github.com/baytechgenai-max/vibe-atlas.git#${SHA}`)).toEqual({ source: DEFAULT_SOURCE, commit: SHA });
    expect(parseResolved(`git+https://x-token:secret@github.com/ana/atlas-fork.git#${SHA.toUpperCase()}`)).toEqual({ source: "github:ana/atlas-fork", commit: SHA });
    expect(parseResolved(`git+ssh://git@gitlab.com/ana/atlas.git#${SHA}`)).toEqual({ source: "gitlab:ana/atlas", commit: SHA });
    expect(parseResolved(`git+file:///home/ana/code/vibe-atlas#${SHA}`)).toEqual({ source: "git+file:///home/ana/code/vibe-atlas", commit: SHA });
    expect(parseResolved(`git+https://user:pw@git.example.com/atlas.git#${SHA}`)).toEqual({ source: "git+https://git.example.com/atlas.git", commit: SHA });
    expect(parseResolved("git+ssh://git@github.com/baytechgenai-max/vibe-atlas.git#main")).toBeNull();
    expect(parseResolved(`git+ssh://git@github.com/o/r.git#${SHA.slice(0, 12)}`)).toBeNull();
  });

  const cache = path.join(path.sep === "/" ? "/home/ana" : "C:\\Users\\ana", ".npm", "_npx", "4b1f2a");
  const script = path.join(cache, "node_modules", "vibe-atlas-workspace", "backend", "dist", "index.js");
  const files = (entries: Record<string, string>) => (file: string) => {
    if (file in entries) return entries[file]!;
    throw new Error(`ENOENT ${file}`);
  };

  test("the commit comes from install.json (written by the git install), as a 12-character hash npm 10 can fetch", () => {
    const read = files({ [path.join(path.dirname(script), "install.json")]: JSON.stringify({ resolved: `git+ssh://git@github.com/baytechgenai-max/vibe-atlas.git#${SHA}` }) });
    expect(npxSpec(script, read)).toEqual({ spec: `${DEFAULT_SOURCE}#0123456789ab`, commit: "0123456789ab" });
  });

  test("else from npm's record of the install, else #main", () => {
    const lock = JSON.stringify({ packages: { "node_modules/vibe-atlas-workspace": { resolved: `git+ssh://git@github.com/ana/atlas-fork.git#${SHA}` } } });
    expect(npxSpec(script, files({ [path.join(cache, "node_modules", ".package-lock.json")]: lock }))).toEqual({ spec: "github:ana/atlas-fork#0123456789ab", commit: "0123456789ab" });
    expect(npxSpec(script, files({}))).toEqual({ spec: `${DEFAULT_SOURCE}#main`, commit: null });
    // Unreadable or commit-less records fall through, never throw.
    const broken = files({ [path.join(path.dirname(script), "install.json")]: "{not json", [path.join(cache, "node_modules", ".package-lock.json")]: JSON.stringify({ packages: { "node_modules/vibe-atlas-workspace": { resolved: "git+ssh://git@github.com/o/r.git#main" } } }) });
    expect(npxSpec(script, broken)).toEqual({ spec: `${DEFAULT_SOURCE}#main`, commit: null });
  });

  const viaNpx: SetupInput = {
    ...posix,
    script: "/home/ana/.npm/_npx/4b1f2a/node_modules/vibe-atlas-workspace/backend/dist/index.js",
    npx: { spec: `${DEFAULT_SOURCE}#0123456789ab`, commit: "0123456789ab", npx: "npx", npxAbsolute: "/home/ana/.nvm/versions/node/v20.19.4/bin/npx" },
  };
  const lineOf = (text: string, start: string) => text.split("\n").find((l) => l.trim().startsWith(start))!.trim();

  test("the agent lines start it through npx at the running commit, never the cache folder", () => {
    const text = setupText(viaNpx);
    expect(lineOf(text, "claude mcp add")).toBe("claude mcp add --scope user vibe-atlas -- npx -y github:baytechgenai-max/vibe-atlas#0123456789ab --stdio --live");
    expect(lineOf(text, "codex mcp add")).toBe("codex mcp add vibe-atlas -- npx -y github:baytechgenai-max/vibe-atlas#0123456789ab --stdio --live");
    expect(cursorConfig(viaNpx).mcpServers["vibe-atlas"]).toEqual({
      command: "/home/ana/.nvm/versions/node/v20.19.4/bin/npx",
      args: ["-y", "github:baytechgenai-max/vibe-atlas#0123456789ab", "--stdio", "--live", "--root", posix.project],
    });
    const block = text.match(/\n {2}(\{\n[\s\S]*?\n {2}\})\n/)![1]!.replace(/^ {2}/gm, "");
    expect(JSON.parse(block)).toEqual(cursorConfig(viaNpx));
    expect(text).toContain("  npx -y github:baytechgenai-max/vibe-atlas#0123456789ab open /home/ana/work/shop\n");
    expect(text).not.toContain("_npx");
    // One line on the cost and the alternative.
    const note = text.split("\n").filter((l) => l.includes("about 15 s"));
    expect(note).toHaveLength(1);
    expect(note[0]).toContain("pinned to commit 0123456789ab");
    expect(note[0]).toContain("a clone gives a faster, fixed path");
    // The same spec, run once in the terminal, so the app's first start finds it built (npx caches by spec).
    expect(text).toContain("run this once first, so the build is done.\n  npx -y github:baytechgenai-max/vibe-atlas#0123456789ab --version\n");
    expect(setupText(posix)).not.toContain("about 15 s");
    expect(setupText(posix)).not.toContain("run this once first");
  });

  test("#main when the commit is unknown; Windows starts npx through cmd /c", () => {
    const main = setupText({ ...viaNpx, npx: { ...viaNpx.npx!, spec: `${DEFAULT_SOURCE}#main`, commit: null } });
    expect(lineOf(main, "claude mcp add")).toBe("claude mcp add --scope user vibe-atlas -- npx -y github:baytechgenai-max/vibe-atlas#main --stdio --live");
    expect(main).toContain("following the latest commit on main");
    const win: SetupInput = { ...viaNpx, platform: "win32", script: "C:\\Users\\Ana\\AppData\\Local\\npm-cache\\_npx\\4b1f2a\\node_modules\\vibe-atlas-workspace\\backend\\dist\\index.js", project: "C:\\work\\shop" };
    const text = setupText(win);
    expect(lineOf(text, "claude mcp add")).toBe("claude mcp add --scope user vibe-atlas -- cmd /c npx -y github:baytechgenai-max/vibe-atlas#0123456789ab --stdio --live");
    expect(lineOf(text, "codex mcp add")).toBe("codex mcp add vibe-atlas -- cmd /c npx -y github:baytechgenai-max/vibe-atlas#0123456789ab --stdio --live");
    expect(cursorConfig(win).mcpServers["vibe-atlas"]!.command).toBe("cmd");
    expect(text).toContain("  npx -y github:baytechgenai-max/vibe-atlas#0123456789ab open C:\\work\\shop\n");
    expect(text).not.toContain("_npx");
  });

  test("a spec is printed bare; a word that starts with # is still quoted", () => {
    expect(shellQuote("github:baytechgenai-max/vibe-atlas#0123456789ab", "linux")).toBe("github:baytechgenai-max/vibe-atlas#0123456789ab");
    expect(shellQuote("#main", "linux")).toBe("'#main'");
  });
});

describe.skipIf(process.platform === "win32")("setup: which node", () => {
  let dir = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-setup-node-"));
    fs.mkdirSync(path.join(dir, "ours"));
    fs.mkdirSync(path.join(dir, "other"));
    fs.symlinkSync(process.execPath, path.join(dir, "ours", "node"));
    fs.writeFileSync(path.join(dir, "other", "node"), "#!/bin/sh\n", { mode: 0o755 });
  });
  afterAll(() => removeTempDir(dir));

  test("the PATH entry when the first node on PATH is this one (it outlives a versioned file)", () => {
    expect(nodeOnPath({ PATH: [path.join(dir, "nothing"), path.join(dir, "ours")].join(":") }, process.execPath, "darwin")).toBe(path.join(dir, "ours", "node"));
  });

  test("null when the shell would run another node first, or none", () => {
    expect(nodeOnPath({ PATH: [path.join(dir, "other"), path.join(dir, "ours")].join(":") }, process.execPath, "darwin")).toBeNull();
    expect(nodeOnPath({ PATH: path.join(dir, "nothing") }, process.execPath, "darwin")).toBeNull();
  });
});

describe("setup: the built CLI", () => {
  let dir = "";
  let project = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-setup-"));
    project = path.join(fs.realpathSync(dir), "my shop");
    fs.mkdirSync(path.join(project, "src"), { recursive: true });
    fs.writeFileSync(path.join(project, "src", "cart.js"), "export const total = () => 0;\n");
    fs.writeFileSync(path.join(project, "README.md"), "# Shop\n");
  });
  afterAll(() => removeTempDir(dir));

  test("prints this bundle's path and the project's, and fails plainly on a missing folder", () => {
    const out = execFileSync("node", [ENTRY, "setup", project], { encoding: "utf8" });
    expect(out).toContain(path.resolve(ENTRY));
    expect(out).toContain(path.join(project, ".cursor", "mcp.json"));
    const missing = spawnSync("node", [ENTRY, "setup", path.join(dir, "nope")], { encoding: "utf8" });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("Directory not found");
  });

  test.skipIf(process.platform === "win32")("the Claude Code line's server, started in the project as the client starts it, maps the project", async () => {
    const out = execFileSync("node", [ENTRY, "setup", project], { encoding: "utf8" });
    const words = shellWords(out.split("\n").find((l) => l.trim().startsWith("claude mcp add"))!.trim());
    const [command, ...args] = words.slice(words.indexOf("--") + 1);
    const client = new Client({ name: "setup-test", version: "1.0.0" });
    await client.connect(new StdioClientTransport({ command: command!, args: [...args, "--no-companion"], cwd: project, stderr: "ignore" }));
    try {
      const result = (await client.callTool({ name: "show_atlas", arguments: {} })) as { content: { type: string; text: string }[] };
      expect(result.content[0]!.text).toContain("Vibe Atlas for my shop");
    } finally {
      await client.close();
    }
  });

  test("the bundle copied into an npx cache prints npx lines pinned to its install, not its own path", () => {
    const dist = path.join(fs.realpathSync(dir), "npm cache", "_npx", "4b1f2a", "node_modules", "vibe-atlas-workspace", "backend", "dist");
    fs.mkdirSync(dist, { recursive: true });
    fs.copyFileSync(ENTRY, path.join(dist, "index.js"));
    fs.writeFileSync(path.join(dist, "install.json"), JSON.stringify({ resolved: `git+ssh://git@github.com/baytechgenai-max/vibe-atlas.git#${SHA}` }));
    const out = execFileSync("node", [path.join(dist, "index.js"), "setup", project], { encoding: "utf8" });
    const words = out.split("\n").find((l) => l.trim().startsWith("claude mcp add"))!.trim().split(" ");
    const server = words.slice(words.indexOf("--") + 1);
    expect(server.slice(server.indexOf("-y"))).toEqual(["-y", "github:baytechgenai-max/vibe-atlas#0123456789ab", "--stdio", "--live"]);
    expect(out).not.toContain("_npx");
    expect(out).toContain("pinned to commit 0123456789ab");
  });

  test("the Cursor file's server maps the project from any folder", async () => {
    const out = execFileSync("node", [ENTRY, "setup", project], { encoding: "utf8" });
    const config = JSON.parse(out.match(/\n {2}(\{\n[\s\S]*?\n {2}\})\n/)![1]!.replace(/^ {2}/gm, "")) as ReturnType<typeof cursorConfig>;
    const server = config.mcpServers["vibe-atlas"]!;
    const client = new Client({ name: "setup-test", version: "1.0.0" });
    await client.connect(new StdioClientTransport({ command: server.command, args: [...server.args, "--no-companion"], cwd: os.tmpdir(), stderr: "ignore" }));
    try {
      const result = (await client.callTool({ name: "show_atlas", arguments: {} })) as { content: { type: string; text: string }[] };
      expect(result.content[0]!.text).toContain("Vibe Atlas for my shop");
    } finally {
      await client.close();
    }
  });
});
