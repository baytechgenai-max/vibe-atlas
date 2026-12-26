/**
 * `vibe-atlas doctor`: every agent's setup config (exists, parses, has a vibe-atlas entry that
 * points at something that exists), the data folder, and the aligned table / JSON report.
 * Every fixture lives in a temporary HOME; no real agent config is read or written.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setupConfigChoices } from "../src/agent-list.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { buildDoctorReport, doctorText, DOCTOR_STATE_TEXT, showHome } from "../src/doctor.ts";
import { setupInput } from "../src/setup.ts";
import { AGENT_NAMES, planTargetEntry, WRITE_AGENTS } from "../src/setup-write.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-doctor-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A copy of the environment with every agent override removed and HOME/XDG/APPDATA on `home`. */
function isolatedEnv(home: string): Record<string, string> {
  const env: Record<string, string | undefined> = { ...process.env };
  const overrides =
    /^(VIBE_ATLAS_|CLAUDE_CONFIG_DIR$|CODEX_HOME$|INTERPRETER_HOME$|GEMINI_CLI_HOME$|QWEN_HOME$|QWEN_RUNTIME_DIR$|KIMI_SHARE_DIR$|CRUSH_|OPENHANDS_|OH_|PI_|JANUS_|OMP_PROFILE$|REASONIX_|FREEHAND_HOME$|CODEWHALE_HOME$|JCODE_HOME$|QODER_|QODERCN_|FACTORY_|DEVIN_SESSIONS_DIR$|CLINE_|COPILOT_HOME$|CONTINUE_GLOBAL_DIR$|GOOSE_PATH_ROOT$|FORGE_CONFIG$|FREEBUFF_CONFIG_DIR$|OPENCODE_CONFIG_DIR$|MIMOCODE_HOME$|KILO_CONFIG_DIR$|AIDER_CHAT_HISTORY_FILE$|VSCODE_PORTABLE$|FLATPAK_XDG_|ANUS_HOME$)/;
  for (const key of Object.keys(env)) if (overrides.test(key)) delete env[key];
  const root = path.parse(home).root;
  return {
    ...(env as Record<string, string>),
    HOME: home,
    USERPROFILE: home,
    HOMEDRIVE: root.replace(/[\\/]+$/, ""),
    HOMEPATH: home.slice(root.length),
    APPDATA: path.join(home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(home, "AppData", "Local"),
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
  };
}

const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
function runCli(args: string[], opts: { env: Record<string, string>; cwd: string }): string {
  return execFileSync(process.execPath, [CLI, ...args], { env: opts.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], cwd: opts.cwd });
}

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out.sort();
}

/** Writes every config file setup --write would write for every agent (all valid). */
function writeAllConfigs(home: string, project: string, env: Record<string, string>, script: string): void {
  const input = setupInput(script, project, env);
  for (const agent of WRITE_AGENTS) {
    for (const { target } of setupConfigChoices(agent, input, { home, env })) {
      write(target.file, planTargetEntry(target, "").text);
    }
  }
}

describe("doctor: parsing and help", () => {
  test("flags: doctor [dir] [--json]; no other command's flags", () => {
    expect(parseArgs(["doctor"], {})).toMatchObject({ command: "doctor", json: false, live: false, dir: undefined });
    expect(parseArgs(["doctor", "--json"], {})).toMatchObject({ command: "doctor", json: true, live: false });
    expect(parseArgs(["doctor", "some/dir"], {})).toMatchObject({ command: "doctor", dir: "some/dir" });
    expect(() => parseArgs(["doctor", "a", "b"], {})).toThrow("unexpected argument b.");
    expect(() => parseArgs(["doctor", "--agent", "codex"], {})).toThrow(/--agent applies only to/);
    expect(() => parseArgs(["doctor", "--days", "7"], {})).toThrow(/--days applies only to/);
    expect(() => parseArgs(["doctor", "--folder", "."], {})).toThrow(/--folder applies only to/);
    expect(() => parseArgs(["doctor", "--open"], {})).toThrow("--open applies only to recap and sessions.");
    expect(() => parseArgs(["doctor", "--limit", "5"], {})).toThrow(/--limit applies only to/);
    expect(() => parseArgs(["doctor", "--write", "codex"], {})).toThrow(UsageError);
    expect(HELP).toContain("vibe-atlas doctor [dir] [--json]");
    expect(HELP).toContain("Read-only: never writes a config");
  });
});

describe("doctor: states", () => {
  const HOME = path.join(tmp, "states");
  const PROJECT = path.join(HOME, "proj");
  const SCRIPT = path.join(tmp, "fake-dist", "index.js");
  fs.mkdirSync(PROJECT, { recursive: true });
  write(SCRIPT, "#!/usr/bin/env node\n");
  const ENV = isolatedEnv(HOME);

  // One good entry (Claude Code), one entry missing (Gemini CLI), one broken JSON (Cursor's
  // project file), and every other agent without a config file.
  write(
    path.join(HOME, ".claude.json"),
    `${JSON.stringify({ mcpServers: { "vibe-atlas": { type: "stdio", command: "node", args: [SCRIPT, "--stdio", "--live"] } } }, null, 2)}\n`,
  );
  write(path.join(HOME, ".gemini", "settings.json"), '{"theme":"dark"}\n');
  write(path.join(PROJECT, ".cursor", "mcp.json"), "{ not json\n");
  write(path.join(HOME, ".qoder", "settings.json"), "");

  const report = buildDoctorReport({ home: HOME, env: ENV, project: PROJECT, script: SCRIPT });
  const row = (agent: string) => report.agents.find((a) => a.agent === agent)!;

  test("one good, one missing, one entry missing, one broken JSON", () => {
    expect(report.agents.length).toBe(WRITE_AGENTS.length);
    expect(report.agents.map((a) => a.agent)).toEqual([...WRITE_AGENTS]);
    for (const a of report.agents) expect(a.label).toBe(AGENT_NAMES[a.agent]);

    expect(row("claude-code")).toEqual({
      agent: "claude-code",
      label: "Claude Code",
      config: "~/.claude.json",
      state: "ok",
      detail: null,
      fix: null,
    });
    expect(row("codex")).toEqual({
      agent: "codex",
      label: "Codex",
      config: "~/.codex/config.toml",
      state: "missing-config",
      detail: null,
      fix: "vibe-atlas setup --write codex --yes",
    });
    expect(row("cursor")).toMatchObject({
      config: "~/proj/.cursor/mcp.json",
      state: "broken-entry",
      fix: "vibe-atlas setup --write cursor --yes",
    });
    expect(row("cursor").detail).toMatch(/not valid JSON/);
    expect(row("gemini")).toEqual({
      agent: "gemini",
      label: "Gemini CLI",
      config: "~/.gemini/settings.json",
      state: "entry-missing",
      detail: null,
      fix: "vibe-atlas setup --write gemini --yes",
    });
    expect(row("claude-desktop")).toMatchObject({
      state: "missing-config",
      fix: "vibe-atlas setup --write claude-desktop --yes",
    });
    // An empty file is a config with no entry yet, not broken JSON.
    expect(row("qoder")).toMatchObject({ state: "entry-missing", config: "~/.qoder/settings.json", fix: "vibe-atlas setup --write qoder --yes" });

    expect(report.ok).toBe(false);
    expect(report.issues).toBe(WRITE_AGENTS.length - 1);
    expect(report.agents.filter((a) => a.state === "ok").length).toBe(1);
    // Home written ~ everywhere, never the real HOME path.
    for (const a of report.agents) {
      expect(a.config.startsWith("~")).toBe(true);
      expect(a.config).not.toContain(HOME);
    }
  });

  test("text table: aligned columns, states, fixes and the summary line", () => {
    const text = doctorText(report, { path: "~/proj", exists: true });
    expect(text).toContain("Data folder: ~/proj (exists).");
    expect(text).toContain("Setup check: 1 ok, 35 to fix.");
    const lines = text.split("\n");
    const headerAt = lines.findIndex((l) => /^ {2}agent\s+config\s+state\s+fix$/.test(l));
    expect(headerAt).toBeGreaterThanOrEqual(0);
    const header = lines[headerAt]!;
    const col = (line: string, word: string) => line.indexOf(word);
    const hConfig = col(header, "config");
    const hState = col(header, "state");
    const hFix = col(header, "fix");
    for (const agent of WRITE_AGENTS) {
      const label = AGENT_NAMES[agent];
      const line = lines.slice(headerAt + 1).find((l) => l.startsWith(`  ${label} `))!;
      expect(line).toBeDefined();
      const a = row(agent);
      expect(line.indexOf(a.config)).toBe(hConfig);
      expect(line.indexOf(DOCTOR_STATE_TEXT[a.state])).toBe(hState);
      if (a.fix) expect(line.indexOf(a.fix)).toBe(hFix);
      expect(line.trimEnd().endsWith(a.fix ?? DOCTOR_STATE_TEXT[a.state])).toBe(true);
    }
    expect(text).toContain("  Cursor: ~/proj/.cursor/mcp.json: not valid JSON");
    expect(text).toContain("Aider has no MCP client");
    expect(text).not.toContain(HOME);
    expect(text).not.toContain("theme");
  });

  test("--json shape: { ok, issues, agents } with every row's fields", () => {
    const json = JSON.parse(runCli(["doctor", "--json"], { env: ENV, cwd: PROJECT }));
    expect(Object.keys(json).sort()).toEqual(["agents", "issues", "ok"]);
    expect(json.ok).toBe(false);
    expect(json.issues).toBe(35);
    expect(json.agents.length).toBe(WRITE_AGENTS.length);
    for (const a of json.agents) expect(Object.keys(a).sort()).toEqual(["agent", "config", "detail", "fix", "label", "state"]);
    expect(json.agents.find((a: { agent: string }) => a.agent === "claude-code")).toMatchObject({ state: "ok", config: "~/.claude.json", fix: null });
    expect(json.agents.find((a: { agent: string }) => a.agent === "cursor")).toMatchObject({ state: "broken-entry", config: "~/proj/.cursor/mcp.json" });
    expect(json.agents.find((a: { agent: string }) => a.agent === "codex")).toMatchObject({ state: "missing-config", config: "~/.codex/config.toml" });
    expect(json.agents.find((a: { agent: string }) => a.agent === "gemini")).toMatchObject({ state: "entry-missing", config: "~/.gemini/settings.json" });
    expect(JSON.stringify(json)).not.toContain(HOME);
    expect(JSON.stringify(json)).not.toContain("theme");
  });

  test("read-only: no config is written, changed or backed up", () => {
    const before = listFiles(HOME).map((f) => [f, fs.readFileSync(f, "utf8"), fs.statSync(f).mtimeMs]);
    runCli(["doctor"], { env: ENV, cwd: PROJECT });
    runCli(["doctor", "--json"], { env: ENV, cwd: PROJECT });
    const after = listFiles(HOME).map((f) => [f, fs.readFileSync(f, "utf8"), fs.statSync(f).mtimeMs]);
    expect(after).toEqual(before);
  });
});

describe("doctor: broken entries and formats", () => {
  const SCRIPT = path.join(tmp, "fake-dist2", "index.js");
  write(SCRIPT, "#!/usr/bin/env node\n");
  const SCRIPT_MISSING = path.join(tmp, "gone", "index.js");
  // doctor shows paths with forward slashes on every platform
  const shown = (p: string) => p.split(path.sep).join("/");

  function fresh(name: string): { home: string; project: string; env: Record<string, string> } {
    const home = path.join(tmp, name);
    const project = path.join(home, "proj");
    fs.mkdirSync(project, { recursive: true });
    return { home, project, env: isolatedEnv(home) };
  }
  function reportFor(f: { home: string; project: string; env: Record<string, string> }, script = SCRIPT) {
    const report = buildDoctorReport({ home: f.home, env: f.env, project: f.project, script });
    return (agent: string) => report.agents.find((a) => a.agent === agent)!;
  }

  test("a path that no longer exists is broken; an npx line is fine; a bare command is fine", () => {
    const f = fresh("paths");
    // Claude Code points at a script that is gone.
    write(path.join(f.home, ".claude.json"), JSON.stringify({ mcpServers: { "vibe-atlas": { type: "stdio", command: "node", args: [SCRIPT_MISSING, "--stdio"] } } }));
    // Codex's TOML points at a missing absolute node binary (Windows paths need escaped backslashes in TOML).
    const toml = (p: string) => p.replace(/\\/g, "\\\\");
    write(path.join(f.home, ".codex", "config.toml"), `[mcp_servers.vibe-atlas]\ncommand = "${toml(path.join(tmp, "no-node"))}"\nargs = ["${toml(SCRIPT)}"]\n`);
    // Kimi CLI starts through npx: fine even though nothing local is named.
    write(path.join(f.home, ".kimi", "mcp.json"), JSON.stringify({ mcpServers: { "vibe-atlas": { command: "npx", args: ["-y", "github:baytechgenai-max/vibe-atlas#main", "--stdio", "--live"] } } }));
    // Qwen Code uses a bare command name: fine.
    write(path.join(f.home, ".qwen", "settings.json"), JSON.stringify({ mcpServers: { "vibe-atlas": { command: "vibe-atlas", args: ["--stdio"] } } }));
    // Crush's entry is an OpenCode-style array command through npx (cmd /c on Windows is fine too).
    write(path.join(f.home, ".config", "crush", "crush.json"), JSON.stringify({ mcp: { "vibe-atlas": { type: "stdio", command: "npx", args: ["-y", "vibe-atlas", "--stdio"] } } }));
    // OpenCode's own form (command array) with a missing script.
    write(path.join(f.project, "opencode.json"), JSON.stringify({ mcp: { "vibe-atlas": { type: "local", command: ["node", SCRIPT_MISSING], enabled: true } } }));
    // A malformed entry (no command) is broken.
    write(path.join(f.home, ".jcode", "mcp.json"), JSON.stringify({ servers: { "vibe-atlas": { url: "http://127.0.0.1:3001/mcp" } } }));
    // jcode's mcpServers alias is read where the file uses it.
    write(path.join(f.home, ".deepcode", "settings.json"), JSON.stringify({ mcpServers: { "vibe-atlas": { command: "node", args: [SCRIPT, "--stdio"] } } }));
    const row = reportFor(f);
    expect(row("claude-code")).toMatchObject({ state: "broken-entry", detail: `path ${shown(SCRIPT_MISSING)} does not exist`, fix: "vibe-atlas setup --write claude-code --yes" });
    expect(row("codex").state).toBe("broken-entry");
    expect(row("codex").detail).toContain("command");
    expect(row("codex").detail).toContain("does not exist");
    expect(row("kimi")).toMatchObject({ state: "ok", detail: null, fix: null });
    expect(row("qwen")).toMatchObject({ state: "ok", detail: null, fix: null });
    expect(row("crush")).toMatchObject({ state: "ok", detail: null, fix: null });
    expect(row("opencode").state).toBe("broken-entry");
    expect(row("opencode").detail).toContain(shown(SCRIPT_MISSING));
    expect(row("jcode").state).toBe("broken-entry");
    expect(row("jcode").detail).toMatch(/no command/);
    expect(row("deepcode")).toMatchObject({ state: "ok", detail: null, fix: null });
  });

  test("a ~\\... command or argument is checked like ~/... (Windows paths with a backslash)", () => {
    const f = fresh("paths-tilde-backslash");
    write(path.join(f.home, ".claude.json"), JSON.stringify({ mcpServers: { "vibe-atlas": { type: "stdio", command: "~\\no-such-bin\\node.exe", args: [SCRIPT, "--stdio"] } } }));
    const row = reportFor(f)("claude-code");
    expect(row.state).toBe("broken-entry");
    expect(row.detail).toMatch(/^command ~[/\\]no-such-bin[/\\]node\.exe does not exist$/);
  });

  test("TOML, TOML arrays (Vibe, Reasonix), Goose YAML and Continue YAML are parsed; malformed ones are broken", () => {
    const f = fresh("formats");
    const input = setupInput(SCRIPT, f.project, f.env);
    const targetOf = (agent: Parameters<typeof setupConfigChoices>[0], index = 0) => setupConfigChoices(agent, input, { home: f.home, env: f.env })[index]!.target;
    // Every format written by setup's own planner is read back as ok.
    for (const agent of ["codex", "open-interpreter", "vibe", "reasonix", "goose", "continue"] as const) {
      const t = targetOf(agent);
      write(t.file, planTargetEntry(t, "").text);
    }
    let row = reportFor(f);
    for (const agent of ["codex", "open-interpreter", "vibe", "reasonix", "goose", "continue"]) expect(row(agent).state).toBe("ok");

    // Malformed TOML, malformed Goose YAML, a Continue file that is not ours, and valid files with no entry.
    const f2 = fresh("malformed");
    write(path.join(f2.home, ".codex", "config.toml"), "[mcp_servers.vibe-atlas\ncommand = 1\n");
    write(path.join(f2.home, ".vibe", "config.toml"), '[[mcp_servers]]\nname = "vibe-atlas"\ntransport = "stdio"\ncommand = 12\nargs = []\n');
    // Reasonix's file lives under AppData/Roaming on Windows, so write the file setup itself would use.
    const reasonixFile = setupConfigChoices("reasonix", setupInput(SCRIPT, f2.project, f2.env), { home: f2.home, env: f2.env })[0]!.target.file;
    write(reasonixFile, '[[plugins]]\nname = "other"\ncommand = "x"\n');
    // Goose's config is under AppData/Roaming/Block/goose/config on Windows, so write the file setup itself would use.
    const gooseFile = setupConfigChoices("goose", setupInput(SCRIPT, f2.project, f2.env), { home: f2.home, env: f2.env })[0]!.target.file;
    write(gooseFile, "extensions:\n  vibe-atlas: {type: stdio, cmd: node}\n");
    write(path.join(f2.project, ".continue", "mcpServers", "vibe-atlas.yaml"), "name: Something Else\n");
    write(path.join(f2.home, ".openinterpreter", "config.toml"), 'model = "gpt"\n');
    row = reportFor(f2);
    expect(row("codex").state).toBe("broken-entry");
    expect(row("codex").detail).toMatch(/not valid TOML/);
    expect(row("vibe").state).toBe("broken-entry");
    expect(row("reasonix").state).toBe("entry-missing");
    expect(row("reasonix").config).toMatch(/^~.*reasonix\/config\.toml$/);
    expect(row("goose").state).toBe("broken-entry");
    expect(row("continue").state).toBe("broken-entry");
    expect(row("open-interpreter").state).toBe("entry-missing");
  });

  test("multi-file agents: a good user file is ok; an empty user file gets the --global fix", () => {
    const f = fresh("multi");
    // Cursor: project file missing, user file has a good entry → ok at the user path.
    write(path.join(f.home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { "vibe-atlas": { command: "node", args: [SCRIPT, "--stdio"] } } }));
    // VS Code: root .mcp.json exists without an entry → entry missing, fixed with --vscode-file root.
    write(path.join(f.project, ".mcp.json"), '{"mcpServers":{}}\n');
    // Roo Code: the editor storage has a file without an entry → fixed with --global --editor cursor.
    write(path.join(f.home, "Library", "Application Support", "Cursor", "User", "globalStorage", "rooveterinaryinc.roo-cline", "settings", "mcp_settings.json"), '{"mcpServers":{}}\n');
    // Cline: the shared 4.x file without an entry → fixed without --editor.
    write(path.join(f.home, ".cline", "data", "settings", "cline_mcp_settings.json"), '{"mcpServers":{}}\n');
    const row = reportFor(f);
    expect(row("cursor")).toMatchObject({ state: "ok", config: "~/.cursor/mcp.json", fix: null });
    if (process.platform === "darwin") {
      expect(row("roo")).toMatchObject({ state: "entry-missing", fix: "vibe-atlas setup --write roo --global --editor cursor --yes" });
    }
    expect(row("cline")).toMatchObject({ state: "entry-missing", config: "~/.cline/data/settings/cline_mcp_settings.json", fix: "vibe-atlas setup --write cline --yes" });
    // vscode's first file (.vscode/mcp.json) is missing while the root file exists: entry-missing on the root file.
    expect(row("vscode")).toMatchObject({ state: "entry-missing", config: "~/proj/.mcp.json", fix: "vibe-atlas setup --write vscode --vscode-file root --yes" });
  });

  test("the data folder check: a missing folder is an issue and is reported", () => {
    const f = fresh("folder");
    const missing = path.join(f.home, "no-such-folder");
    const report = buildDoctorReport({ home: f.home, env: f.env, project: missing, script: SCRIPT });
    expect(report.ok).toBe(false);
    expect(report.issues).toBe(WRITE_AGENTS.length + 1);
    const text = doctorText(report, { path: showHome(missing, f.home), exists: false });
    expect(text).toContain("Data folder: ~/no-such-folder (missing).");
    expect(text).toContain(`Setup check: 0 ok, ${WRITE_AGENTS.length + 1} to fix.`);
    const json = JSON.parse(runCli(["doctor", missing, "--json"], { env: f.env, cwd: f.project }));
    expect(json.ok).toBe(false);
    expect(json.issues).toBe(WRITE_AGENTS.length + 1);
  });
});

describe("doctor: all ok", () => {
  const HOME = path.join(tmp, "allok");
  const PROJECT = path.join(HOME, "proj");
  fs.mkdirSync(PROJECT, { recursive: true });
  const ENV = isolatedEnv(HOME);
  writeAllConfigs(HOME, PROJECT, ENV, CLI);

  test("every agent ok, summary 36 ok 0 to fix, JSON ok true with issues 0", () => {
    const json = JSON.parse(runCli(["doctor", "--json"], { env: ENV, cwd: PROJECT }));
    expect(Object.keys(json).sort()).toEqual(["agents", "issues", "ok"]);
    expect(json).toEqual({ ok: true, issues: 0, agents: expect.any(Array) });
    expect(json.agents.length).toBe(WRITE_AGENTS.length);
    for (const a of json.agents) {
      expect(a.state).toBe("ok");
      expect(a.fix).toBeNull();
      expect(a.detail).toBeNull();
    }
    const text = runCli(["doctor"], { env: ENV, cwd: PROJECT });
    expect(text).toContain(`Setup check: ${WRITE_AGENTS.length} ok, 0 to fix.`);
    expect(text).toContain("Data folder: ~/proj (exists).");
    expect(text).not.toContain("vibe-atlas setup --write");
    expect(text).not.toContain("What is wrong:");
  });
});

describe("showHome: Windows paths on any host", () => {
  test("home written ~ with forward slashes, either slash, case-insensitively", () => {
    expect(showHome("C:\\Users\\Ana\\proj\\mcp.json", "C:\\Users\\Ana")).toBe("~/proj/mcp.json");
    expect(showHome("c:/users/ana/proj/mcp.json", "C:\\Users\\Ana")).toBe("~/proj/mcp.json");
    expect(showHome("C:\\Users\\Ana", "C:\\Users\\Ana")).toBe("~");
    expect(showHome("C:\\Users\\AnaX\\a.json", "C:\\Users\\Ana")).toBe("C:/Users/AnaX/a.json");
    expect(showHome("D:\\work\\a.json", "C:\\Users\\Ana")).toBe("D:/work/a.json");
    if (process.platform !== "win32") expect(showHome("/Users/ana/proj/mcp.json", "/Users/ana")).toBe("~/proj/mcp.json");
  });
});
