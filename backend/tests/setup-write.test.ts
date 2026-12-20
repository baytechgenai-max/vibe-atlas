/**
 * `vibe-atlas setup --write <agent>` / `--remove <agent>`: the exact change, shown first, in the
 * agent's own config file and nowhere else. Every file here lives in a temporary HOME; no real
 * agent config is read or written, and no agent CLI is started (Claude Code's is a fake that
 * records its arguments). The Codex before/after texts are what `codex mcp add` / `codex mcp
 * remove` (codex-cli 0.177.4) wrote for the same input in a scratch HOME on 2026-12-21.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs, UsageError } from "../src/cli.ts";
import { setupText, type SetupInput } from "../src/setup.ts";
import {
  blankJsonComments,
  ConfigError,
  configFile,
  entryFor,
  planJson,
  planToml,
  removeJson,
  removeToml,
  runSetupWrite,
  scanToml,
  tomlString,
  unifiedDiff,
  type ClaudeCli,
  type SetupWriteRun,
  type WriteAgent,
} from "../src/setup-write.ts";
import { removeTempDir } from "./support/tmp.ts";

const ENTRY = path.join(import.meta.dir, "..", "dist", "index.js");

const posix: SetupInput = {
  script: "/home/ana/code/vibe atlas/backend/dist/index.js",
  node: "node",
  nodeAbsolute: "/home/ana/.nvm/versions/node/v20.19.4/bin/node",
  project: "/home/ana/work/shop",
  platform: "linux",
};
const win: SetupInput = {
  script: "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js",
  node: "node",
  nodeAbsolute: "C:\\Program Files\\nodejs\\node.exe",
  project: "C:\\work\\shop",
  platform: "win32",
};
const SERVER = { command: "node", args: [posix.script, "--stdio", "--live"] };

describe("setup --write: parsing", () => {
  test("--write and --remove take an agent; --yes and --global go with them", () => {
    expect(parseArgs(["setup", "--write", "codex"], {})).toMatchObject({ command: "setup", setupWrite: { action: "write", agent: "codex" } });
    expect(parseArgs(["setup", "--remove", "gemini", "../shop", "--yes"], {})).toMatchObject({ dir: "../shop", yes: true, setupWrite: { action: "remove", agent: "gemini" } });
    expect(parseArgs(["setup", "--write", "claude"], {}).setupWrite!.agent).toBe("claude-code");
    expect(parseArgs(["setup", "--write", "cursor", "--global"], {}).global).toBe(true);
    expect(parseArgs(["setup"], {}).setupWrite).toBeUndefined();
    for (const bad of [["setup", "--write"], ["setup", "--write", "aider"], ["setup", "--write", "codex", "--remove", "codex"], ["scan", "--write", "codex"], ["setup", "--yes"], ["setup", "--write", "codex", "--global"]]) {
      expect(() => parseArgs(bad, {})).toThrow(UsageError);
    }
  });
});

describe("setup --write: where each agent keeps its servers", () => {
  const options = { home: "/home/ana", env: {} };
  test("the documented files, on Linux and macOS", () => {
    expect(configFile("claude-code", posix, options)).toBe("/home/ana/.claude.json");
    expect(configFile("codex", posix, options)).toBe("/home/ana/.codex/config.toml");
    expect(configFile("cursor", posix, options)).toBe("/home/ana/work/shop/.cursor/mcp.json");
    expect(configFile("cursor", posix, { ...options, global: true })).toBe("/home/ana/.cursor/mcp.json");
    expect(configFile("gemini", posix, options)).toBe("/home/ana/.gemini/settings.json");
  });

  test("the folders each tool lets an environment variable move", () => {
    const env = { CLAUDE_CONFIG_DIR: "/srv/claude-work", CODEX_HOME: "/srv/codex", GEMINI_CLI_HOME: "/srv/gem" };
    expect(configFile("claude-code", posix, { home: "/home/ana", env })).toBe("/srv/claude-work/.claude.json");
    expect(configFile("codex", posix, { home: "/home/ana", env })).toBe("/srv/codex/config.toml");
    expect(configFile("gemini", posix, { home: "/home/ana", env })).toBe("/srv/gem/.gemini/settings.json");
  });

  test("Windows paths", () => {
    const home = { home: "C:\\Users\\Ana Li", env: {} };
    expect(configFile("claude-code", win, home)).toBe("C:\\Users\\Ana Li\\.claude.json");
    expect(configFile("codex", win, home)).toBe("C:\\Users\\Ana Li\\.codex\\config.toml");
    expect(configFile("cursor", win, home)).toBe("C:\\work\\shop\\.cursor\\mcp.json");
    expect(configFile("cursor", win, { ...home, global: true })).toBe("C:\\Users\\Ana Li\\.cursor\\mcp.json");
    expect(configFile("gemini", win, home)).toBe("C:\\Users\\Ana Li\\.gemini\\settings.json");
    expect(configFile("codex", win, { home: "C:\\Users\\Ana Li", env: { CODEX_HOME: "D:\\codex" } })).toBe("D:\\codex\\config.toml");
  });

  test("the entries: the printed server command; Cursor's project entry names the project, its global one does not", () => {
    expect(entryFor("claude-code", posix)).toEqual({ type: "stdio", ...SERVER });
    expect(entryFor("codex", posix)).toEqual(SERVER);
    expect(entryFor("gemini", posix)).toEqual(SERVER);
    expect(entryFor("cursor", posix)).toEqual({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", posix.project] });
    expect(entryFor("cursor", posix, true)).toEqual({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live"] });
    const viaNpx: SetupInput = { ...win, npx: { spec: "github:baytechgenai-max/vibe-atlas#0123456789ab", commit: "0123456789ab", npx: "npx", npxAbsolute: "npx" } };
    expect(entryFor("gemini", viaNpx)).toEqual({ command: "cmd", args: ["/c", "npx", "-y", "github:baytechgenai-max/vibe-atlas#0123456789ab", "--stdio", "--live"] });
  });
});

describe("setup --write: JSON files", () => {
  const others = `{\n    "theme": "dark",\n    "mcpServers": {\n        "github": {\n            "command": "gh-mcp",\n            "args": []\n        }\n    },\n    "zeta": [1, 2]\n}\n`;

  test("a fresh file", () => {
    const edit = planJson(null, SERVER);
    expect(edit.status).toBe("add");
    expect(JSON.parse(edit.text)).toEqual({ mcpServers: { "vibe-atlas": SERVER } });
    expect(edit.text.endsWith("}\n")).toBe(true);
    expect(planJson("  \n", SERVER).status).toBe("add");
  });

  test("an existing file with other servers: one entry added, in the file's own indent, every other byte kept", () => {
    const edit = planJson(others, SERVER);
    expect(edit.status).toBe("add");
    const parsed = JSON.parse(edit.text);
    expect(parsed.mcpServers).toEqual({ github: { command: "gh-mcp", args: [] }, "vibe-atlas": SERVER });
    expect(parsed.theme).toBe("dark");
    expect(parsed.zeta).toEqual([1, 2]);
    expect(edit.text).toContain(`        },\n        "vibe-atlas": {\n            "command": "node",\n`);
    // Only lines were added: the old text is the new one with the inserted lines taken out.
    const removed = removeJson(edit.text);
    expect(removed.text).toBe(others);
  });

  test("a file without mcpServers gets the key at the end; tabs and CRLF stay", () => {
    const tabs = `{\r\n\t"theme": "dark"\r\n}\r\n`;
    const edit = planJson(tabs, SERVER);
    expect(edit.text).toBe(`{\r\n\t"theme": "dark",\r\n\t"mcpServers": {\r\n\t\t"vibe-atlas": {\r\n\t\t\t"command": "node",\r\n\t\t\t"args": [\r\n\t\t\t\t${JSON.stringify(posix.script)},\r\n\t\t\t\t"--stdio",\r\n\t\t\t\t"--live"\r\n\t\t\t]\r\n\t\t}\r\n\t}\r\n}\r\n`);
    expect(planJson("{}", SERVER).text).toContain(`"vibe-atlas"`);
    expect(JSON.parse(planJson(`{"a":1}`, SERVER).text)).toEqual({ a: 1, mcpServers: { "vibe-atlas": SERVER } });
  });

  test("a re-run changes nothing; a stale entry is replaced, nothing around it moves", () => {
    const once = planJson(others, SERVER).text;
    expect(planJson(once, SERVER)).toEqual({ status: "same", text: once });
    // Claude Code's own `mcp add` writes "type" and an empty "env": the same server.
    expect(planJson(`{"mcpServers":{"vibe-atlas":{"type":"stdio","command":"node","args":${JSON.stringify(SERVER.args)},"env":{}}}}`, SERVER).status).toBe("same");
    const moved = { command: "node", args: ["/home/ana/new place/backend/dist/index.js", "--stdio", "--live"] };
    const updated = planJson(once, moved);
    expect(updated.status).toBe("update");
    expect(JSON.parse(updated.text).mcpServers["vibe-atlas"]).toEqual(moved);
    expect(updated.text.replace(JSON.stringify(moved.args[0]), JSON.stringify(SERVER.args[0]))).toBe(once);
    // Extra fields someone added make it stale too: the entry is ours, replaced whole.
    expect(planJson(planJson(others, { ...SERVER, args: [...SERVER.args, "--x"] }).text, SERVER).status).toBe("update");
  });

  test("remove: first, middle, last and only entry", () => {
    const three = `{\n  "mcpServers": {\n    "a": {"command": "a"},\n    "vibe-atlas": {"command": "node"},\n    "b": {"command": "b"}\n  }\n}\n`;
    expect(removeJson(three).text).toBe(`{\n  "mcpServers": {\n    "a": {"command": "a"},\n    "b": {"command": "b"}\n  }\n}\n`);
    const first = `{"mcpServers": {"vibe-atlas": {"command": "node"}, "b": {}}, "x": 1}`;
    expect(removeJson(first).text).toBe(`{"mcpServers": {"b": {}}, "x": 1}`);
    expect(removeJson(`{"mcpServers": {"vibe-atlas": {}}}`).text).toBe(`{"mcpServers": {}}`);
    expect(removeJson(`{"mcpServers": {"a": {}}}`).status).toBe("absent");
    expect(removeJson(null).status).toBe("absent");
  });

  test("comments: kept where the agent allows them (Gemini CLI, Cursor), refused where it does not (Claude Code)", () => {
    const commented = `{\n  // my servers\n  "mcpServers": {\n    "a": { "command": "a" } /* keep */\n  }\n}\n`;
    const edit = planJson(commented, SERVER, { comments: true });
    expect(edit.text).toContain("// my servers");
    expect(edit.text).toContain("/* keep */");
    expect(JSON.parse(blankJsonComments(edit.text)).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(removeJson(edit.text, { comments: true }).text).toBe(commented);
    expect(() => planJson(commented, SERVER)).toThrow(ConfigError);
    // A // inside a string is not a comment.
    expect(blankJsonComments(`{"u": "https://x"} // c`)).toBe(`{"u": "https://x"}     `);
  });

  test("a malformed file is refused, whatever the edit", () => {
    for (const bad of [`{"mcpServers": {`, `{"a": 1,}`, `[1, 2]`, `{"mcpServers": []}`, `{"mcpServers": {"vibe-atlas": {}, "vibe-atlas": {}}}`]) {
      expect(() => planJson(bad, SERVER)).toThrow(ConfigError);
      expect(() => removeJson(bad)).toThrow(ConfigError);
    }
  });
});

describe("setup --write: Codex's TOML", () => {
  const measuredBefore = `# my config\nmodel = "o3"   # keep\n\n[mcp_servers.other]\ncommand = "x"\nargs = []\n\n[mcp_servers.vibe-atlas]\ncommand = "old"\nargs = ["1"]\n[mcp_servers.vibe-atlas.env]\nA = "1"\n\n[profiles.p]\nmodel = "y"\n`;
  const measuredAdd = `# my config\nmodel = "o3"   # keep\n\n[mcp_servers.other]\ncommand = "x"\nargs = []\n\n[mcp_servers.vibe-atlas]\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n\n[profiles.p]\nmodel = "y"\n`;
  const measuredRemove = `# my config\nmodel = "o3"   # keep\n\n[mcp_servers.other]\ncommand = "x"\nargs = []\n\n[profiles.p]\nmodel = "y"\n`;
  const updated = { command: "node", args: ["/new/index.js", "--stdio"] };

  test("a fresh file: what codex mcp add writes", () => {
    expect(planToml(null, { command: "node", args: ["/a b/index.js", "--stdio", "--live"] })).toEqual({
      status: "add",
      text: `[mcp_servers.vibe-atlas]\ncommand = "node"\nargs = ["/a b/index.js", "--stdio", "--live"]\n`,
    });
  });

  test("a stale entry is replaced whole (its env subtable too), the same bytes codex mcp add left", () => {
    expect(planToml(measuredBefore, updated)).toEqual({ status: "update", text: measuredAdd });
    expect(planToml(measuredAdd, updated)).toEqual({ status: "same", text: measuredAdd });
  });

  test("remove: the same bytes codex mcp remove left", () => {
    expect(removeToml(measuredAdd)).toEqual({ status: "remove", text: measuredRemove });
    expect(removeToml(measuredBefore).text).toBe(measuredRemove);
    expect(removeToml(measuredRemove).status).toBe("absent");
  });

  test("an existing file with other servers: the table goes at the end after one blank line", () => {
    const edit = planToml(measuredRemove, updated);
    expect(edit.text).toBe(`${measuredRemove}\n[mcp_servers.vibe-atlas]\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n`);
    expect(removeToml(edit.text).text).toBe(measuredRemove);
    expect(planToml(`model = "o3"`, updated).text).toBe(`model = "o3"\n\n[mcp_servers.vibe-atlas]\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n`);
  });

  test("Windows paths and quotes are escaped as TOML basic strings, and read back", () => {
    const entry = { command: "cmd", args: ["/c", "C:\\Users\\Ana \"Li\"\\x.js"] };
    const text = planToml(null, entry).text;
    expect(text).toContain(`args = ["/c", "C:\\\\Users\\\\Ana \\"Li\\"\\\\x.js"]`);
    expect(planToml(text, entry).status).toBe("same");
    expect(planToml(text.replace(/\n/g, "\r\n"), entry).status).toBe("same");
    expect(tomlString(`'C:\\raw'`)).toBe("C:\\raw");
    expect(tomlString(`"\\u00e9"`)).toBe("é");
  });

  test("the scan accepts real TOML: multi-line strings and arrays, inline tables, dates, quoted keys", () => {
    const real = [
      `title = """`,
      `two "quoted" lines""""`,
      `paths = [`,
      `  "a", # one`,
      `  'b',`,
      `]`,
      `when = 1979-05-27 07:32:00Z`,
      `ratio = -1_000.5e3`,
      `point = { x = 1, y = "two" }`,
      `"quoted key".bare = true`,
      `[mcp_servers."other server"]`,
      `command = 'literal'`,
      `[[profiles.list]]`,
      `x = 0x1F`,
      `[[profiles.list]]`,
      `x = 2`,
    ].join("\n");
    expect(scanToml(real).filter((s) => s.kind !== "kv").map((s) => s.path)).toEqual([["mcp_servers", "other server"], ["profiles", "list"], ["profiles", "list"]]);
    expect(planToml(real, updated).text.startsWith(real)).toBe(true);
  });

  test("a malformed file is refused, and so is an entry written in a form a table edit cannot handle", () => {
    for (const bad of [
      `model = "o3`,
      `model "o3"`,
      `[mcp_servers.x\ncommand = "a"`,
      `args = ["a", "b"`,
      `x = nope`,
      `[a]\nk = 1\n[a]\nk = 2`,
      `k = 1\nk = 2`,
      `x = 1 y = 2`,
    ]) {
      expect(() => planToml(bad, updated)).toThrow(ConfigError);
      expect(() => removeToml(bad)).toThrow(ConfigError);
    }
    for (const odd of [`mcp_servers = { other = { command = "x" } }`, `[mcp_servers]\nvibe-atlas = { command = "x" }`, `mcp_servers.vibe-atlas.command = "x"`, `[mcp_servers.vibe-atlas.env]\nA = "1"`]) {
      expect(() => planToml(odd, updated)).toThrow(/by hand/);
    }
  });
});

describe("setup --write: the diff", () => {
  test("one hunk with three lines of context; a new file is from /dev/null", () => {
    const before = "a\nb\nc\nd\ne\nf\ng\n";
    const after = "a\nb\nc\nd\nNEW\ne\nf\ng\n";
    expect(unifiedDiff(before, after, "cfg")).toBe("--- cfg\n+++ cfg\n@@ -2,6 +2,7 @@\n b\n c\n d\n+NEW\n e\n f\n g\n");
    expect(unifiedDiff(null, "x\ny\n", "new.json")).toBe("--- /dev/null\n+++ new.json\n@@ -0,0 +1,2 @@\n+x\n+y\n");
    expect(unifiedDiff("a\nb\n", "a\n", "f")).toBe("--- f\n+++ f\n@@ -1,2 +1,1 @@\n a\n-b\n");
  });
});

describe("setup --write: in a temporary HOME", () => {
  let home = "";
  let project = "";
  let output = "";
  beforeEach(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-write-home-")));
    project = path.join(home, "work", "shop");
    fs.mkdirSync(project, { recursive: true });
    output = "";
  });
  afterEach(() => removeTempDir(home));

  const noClaude: ClaudeCli = { find: () => null, run: () => ({ status: 1, stdout: "", stderr: "not expected" }) };
  const input = (): SetupInput => ({ ...posix, platform: process.platform, project });
  const run = (agent: WriteAgent, extra: Partial<SetupWriteRun> = {}) =>
    runSetupWrite({
      action: "write",
      agent,
      yes: true,
      global: false,
      input: input(),
      home,
      env: {},
      confirm: null,
      out: (text) => (output += text),
      claude: noClaude,
      now: () => new Date(2026, 11, 21, 2, 3, 4),
      ...extra,
    });
  const backups = (file: string) => fs.readdirSync(path.dirname(file)).filter((f) => f.startsWith(`${path.basename(file)}.vibe-atlas-`));

  const files: Record<WriteAgent, () => string> = {
    "claude-code": () => path.join(home, ".claude.json"),
    codex: () => path.join(home, ".codex", "config.toml"),
    cursor: () => path.join(project, ".cursor", "mcp.json"),
    gemini: () => path.join(home, ".gemini", "settings.json"),
  };
  const existing: Record<WriteAgent, string> = {
    "claude-code": `{\n  "numStartups": 3,\n  "mcpServers": {\n    "github": {\n      "type": "stdio",\n      "command": "gh-mcp",\n      "args": []\n    }\n  }\n}`,
    codex: `model = "o3"\n\n[mcp_servers.github]\ncommand = "gh-mcp"\nargs = []\n`,
    cursor: `{\n  "mcpServers": {\n    "github": { "command": "gh-mcp", "args": [] }\n  }\n}\n`,
    gemini: `{\n  // user settings\n  "theme": "GitHub",\n  "mcpServers": {\n    "github": { "command": "gh-mcp" }\n  }\n}\n`,
  };

  for (const agent of ["claude-code", "codex", "cursor", "gemini"] as const) {
    test(`${agent}: fresh file, re-run, update, remove`, async () => {
      const file = files[agent]();
      expect(await run(agent)).toBe(0);
      expect(output).toContain(`--- /dev/null\n+++ ${file}`);
      expect(output).toContain(`+${agent === "codex" ? "[mcp_servers.vibe-atlas]" : `    "vibe-atlas": {`}`);
      const written = fs.readFileSync(file, "utf8");
      expect(backups(file)).toEqual([]);
      // Re-run: nothing to change, nothing written, no backup.
      output = "";
      expect(await run(agent)).toBe(0);
      expect(output).toContain("nothing to change");
      expect(fs.readFileSync(file, "utf8")).toBe(written);
      expect(backups(file)).toEqual([]);
      // The clone moved: the entry is updated, the original backed up.
      output = "";
      expect(await run(agent, { input: { ...input(), script: "/home/ana/moved/backend/dist/index.js" } })).toBe(0);
      expect(fs.readFileSync(file, "utf8")).toContain("/home/ana/moved/backend/dist/index.js");
      expect(backups(file)).toEqual([`${path.basename(file)}.vibe-atlas-20261221-020304.bak`]);
      expect(fs.readFileSync(path.join(path.dirname(file), backups(file)[0]!), "utf8")).toBe(written);
      output = "";
      expect(await run(agent, { action: "remove" })).toBe(0);
      expect(output).toContain("Removed Vibe Atlas");
      expect(fs.readFileSync(file, "utf8")).not.toContain("vibe-atlas");
      output = "";
      expect(await run(agent, { action: "remove" })).toBe(0);
      expect(output).toContain("nothing to remove");
    });

    test(`${agent}: an existing file with other servers keeps them byte for byte; remove gives it back`, async () => {
      const file = files[agent]();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, existing[agent], { mode: 0o600 });
      expect(await run(agent)).toBe(0);
      const after = fs.readFileSync(file, "utf8");
      expect(after).toContain("gh-mcp");
      if (agent === "gemini") expect(after).toContain("// user settings");
      const [copy] = backups(file);
      expect(fs.readFileSync(path.join(path.dirname(file), copy!), "utf8")).toBe(existing[agent]);
      if (process.platform !== "win32") {
        expect(fs.statSync(file).mode & 0o777).toBe(0o600);
        expect(fs.statSync(path.join(path.dirname(file), copy!)).mode & 0o777).toBe(0o600);
      }
      expect(await run(agent, { action: "remove", now: () => new Date(2026, 11, 21, 3, 0, 0) })).toBe(0);
      expect(fs.readFileSync(file, "utf8")).toBe(existing[agent]);
    });

    test(`${agent}: a malformed file is refused and left alone`, async () => {
      const file = files[agent]();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const broken = agent === "codex" ? `[mcp_servers.github\ncommand = "gh"` : `{"mcpServers": {"github": {"command": "gh"}`;
      fs.writeFileSync(file, broken);
      expect(await run(agent)).toBe(1);
      expect(output).toContain(agent === "codex" ? "not valid TOML" : "not valid JSON");
      expect(output).toContain("Nothing changed");
      expect(fs.readFileSync(file, "utf8")).toBe(broken);
      expect(backups(file)).toEqual([]);
      expect(await run(agent, { action: "remove" })).toBe(1);
      expect(fs.readFileSync(file, "utf8")).toBe(broken);
    });
  }

  test("without --yes: no terminal means nothing is written; the answer decides in a terminal", async () => {
    const file = files.codex();
    expect(await run("codex", { yes: false })).toBe(1);
    expect(output).toContain("+[mcp_servers.vibe-atlas]");
    expect(output).toContain("--yes");
    expect(fs.existsSync(file)).toBe(false);
    const asked: string[] = [];
    expect(await run("codex", { yes: false, confirm: async (q) => (asked.push(q), false) })).toBe(0);
    expect(asked).toEqual([`Write this change to ${file}? [y/N] `]);
    expect(fs.existsSync(file)).toBe(false);
    expect(await run("codex", { yes: false, confirm: async () => true })).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toContain("[mcp_servers.vibe-atlas]");
  });

  test("Cursor --global writes ~/.cursor/mcp.json, without --root", async () => {
    expect(await run("cursor", { global: true })).toBe(0);
    const config = JSON.parse(fs.readFileSync(path.join(home, ".cursor", "mcp.json"), "utf8"));
    expect(config.mcpServers["vibe-atlas"].args).toEqual([posix.script, "--stdio", "--live"]);
    expect(fs.existsSync(path.join(project, ".cursor"))).toBe(false);
  });

  test("CODEX_HOME and GEMINI_CLI_HOME are followed; a CODEX_HOME that does not exist is refused, as Codex refuses it", async () => {
    const codexHome = path.join(home, "codex-home");
    expect(await run("codex", { env: { CODEX_HOME: codexHome } })).toBe(1);
    expect(fs.existsSync(codexHome)).toBe(false);
    fs.mkdirSync(codexHome);
    expect(await run("codex", { env: { CODEX_HOME: codexHome } })).toBe(0);
    expect(fs.existsSync(path.join(codexHome, "config.toml"))).toBe(true);
    expect(await run("gemini", { env: { GEMINI_CLI_HOME: path.join(home, "g") } })).toBe(0);
    expect(fs.existsSync(path.join(home, "g", ".gemini", "settings.json"))).toBe(true);
  });

  /** A stand-in for the claude CLI: does what `claude mcp add-json` / `remove --scope user` do to the file (measured with 2.1.351). */
  function fakeClaude(calls: string[][], file: () => string): ClaudeCli {
    return {
      find: () => "/fake/bin/claude",
      run: (_exe, args) => {
        calls.push(args);
        const config = fs.existsSync(file()) ? JSON.parse(fs.readFileSync(file(), "utf8")) : {};
        const servers = (config.mcpServers ??= {});
        if (args[1] === "add-json") {
          if (servers[args[4]!]) return { status: 1, stdout: "", stderr: `MCP server ${args[4]} already exists in user config` };
          servers[args[4]!] = JSON.parse(args[5]!);
        } else if (args[1] === "remove") {
          if (!servers[args[4]!]) return { status: 1, stdout: "", stderr: "No MCP server" };
          delete servers[args[4]!];
        }
        fs.writeFileSync(file(), JSON.stringify({ firstStartTime: "x", ...config }, null, 2));
        return { status: 0, stdout: "", stderr: "" };
      },
    };
  }

  test("Claude Code with its CLI: claude mcp add-json --scope user, a stale entry removed first, remove through claude mcp remove", async () => {
    const calls: string[][] = [];
    const claude = fakeClaude(calls, files["claude-code"]);
    expect(await run("claude-code", { claude })).toBe(0);
    expect(calls).toEqual([["mcp", "add-json", "--scope", "user", "vibe-atlas", JSON.stringify({ type: "stdio", ...SERVER })]]);
    expect(output).toContain("Claude Code's own command makes the change (claude mcp add-json --scope user vibe-atlas)");
    calls.length = 0;
    expect(await run("claude-code", { claude })).toBe(0);
    expect(calls).toEqual([]);
    const moved = { ...input(), script: "/home/ana/moved/index.js" };
    expect(await run("claude-code", { claude, input: moved })).toBe(0);
    expect(calls.map((c) => c.slice(0, 2).join(" "))).toEqual(["mcp remove", "mcp add-json"]);
    expect(backups(files["claude-code"]())).toHaveLength(1);
    calls.length = 0;
    expect(await run("claude-code", { claude, action: "remove" })).toBe(0);
    expect(calls).toEqual([["mcp", "remove", "--scope", "user", "vibe-atlas"]]);
  });

  test("Claude Code: a failing CLI is reported, the backup named; a malformed ~/.claude.json never reaches the CLI", async () => {
    const file = files["claude-code"]();
    fs.writeFileSync(file, `{"mcpServers": {}}`);
    const failing: ClaudeCli = { find: () => "/fake/bin/claude", run: () => ({ status: 1, stdout: "", stderr: "boom" }) };
    expect(await run("claude-code", { claude: failing })).toBe(1);
    expect(output).toContain("failed (exit 1): boom");
    expect(output).toContain("The original is in");
    const calls: string[][] = [];
    fs.writeFileSync(file, `{"mcpServers": `);
    expect(await run("claude-code", { claude: fakeClaude(calls, () => file) })).toBe(1);
    expect(calls).toEqual([]);
  });

  test("Claude Code: a local-scope entry that wins in one folder is pointed out", async () => {
    fs.writeFileSync(files["claude-code"](), JSON.stringify({ projects: { "/home/ana/clone": { mcpServers: { "vibe-atlas": { command: "old" } } } } }));
    expect(await run("claude-code")).toBe(0);
    expect(output).toContain("/home/ana/clone  (remove it there with: claude mcp remove --scope local vibe-atlas)");
  });

  test("the built CLI: --write without a terminal or --yes writes nothing; with --yes it writes; --remove undoes it", () => {
    // HOME (USERPROFILE on Windows) is the temporary one and PATH has no claude, so nothing real is touched.
    const env = { HOME: home, USERPROFILE: home, PATH: path.join(home, "empty-bin"), SystemRoot: process.env.SystemRoot };
    const cli = (...args: string[]) => spawnSync(process.execPath, [ENTRY, "setup", ...args, project], { env, encoding: "utf8" });
    const dry = cli("--write", "gemini");
    expect(dry.status).toBe(1);
    expect(dry.stdout).toContain(`+++ ${path.join(home, ".gemini", "settings.json")}`);
    expect(fs.existsSync(path.join(home, ".gemini"))).toBe(false);
    expect(cli("--write", "gemini", "--yes").status).toBe(0);
    const config = JSON.parse(fs.readFileSync(path.join(home, ".gemini", "settings.json"), "utf8"));
    expect(config.mcpServers["vibe-atlas"].args).toEqual([path.resolve(ENTRY), "--stdio", "--live"]);
    expect(cli("--write", "claude-code", "--yes").stdout).toContain("the file was edited directly");
    expect(JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8")).mcpServers["vibe-atlas"].type).toBe("stdio");
    expect(cli("--remove", "gemini", "--yes").status).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, ".gemini", "settings.json"), "utf8"))).toEqual({ mcpServers: {} });
    expect(cli("--write", "aider").status).toBe(2);
  });
});

describe("setup: the printed Gemini CLI line", () => {
  test("gemini mcp add --scope user, the server's flags after --, as its docs show", () => {
    const line = setupText(posix).split("\n").find((l) => l.trim().startsWith("gemini mcp add"))!.trim();
    expect(line).toBe("gemini mcp add --scope user vibe-atlas node -- '/home/ana/code/vibe atlas/backend/dist/index.js' --stdio --live");
    expect(setupText(posix)).toContain("setup --write claude-code /home/ana/work/shop");
    const winLine = setupText(win).split("\n").find((l) => l.trim().startsWith("gemini mcp add"))!.trim();
    expect(winLine).toBe('gemini mcp add --scope user vibe-atlas node -- "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js" --stdio --live');
  });
});
