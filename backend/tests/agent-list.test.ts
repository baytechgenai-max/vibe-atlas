/**
 * `vibe-atlas agents`: which agents Vibe Atlas reads are on this machine, how many sessions each
 * recorded (any folder), the newest session time, and whether setup --write has a config entry.
 * Every fixture lives in a temporary HOME; no real agent config or session folder is read.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENT_LIST, agentsText, hasSetupEntry, setupConfigTargets, type AgentsReport } from "../src/agent-list.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { setupInput } from "../src/setup.ts";
import { AGENT_LABELS, findAllSessions } from "../src/sessions.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-agents-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const HOME = path.join(tmp, "home");
const PROJECT = path.join(tmp, "project-one");
const OTHER = path.join(tmp, "project-two");
fs.mkdirSync(HOME, { recursive: true });
fs.mkdirSync(PROJECT, { recursive: true });
fs.mkdirSync(OTHER, { recursive: true });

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

const ENV = isolatedEnv(HOME);
const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
function runCli(args: string[], opts: { env?: Record<string, string>; cwd?: string } = {}): string {
  return execFileSync(process.execPath, [CLI, ...args], { env: opts.env ?? ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], cwd: opts.cwd ?? PROJECT });
}

const folderName = (dir: string) => dir.replace(/[^A-Za-z0-9]/g, "-");
const C1 = new Date("2026-12-20T09:00:00Z");
const C2 = new Date("2026-12-21T10:30:00Z");
const X1 = new Date("2026-12-22T08:15:00Z");

function writeClaude(id: string, cwd: string, when: Date): void {
  const dir = path.join(HOME, ".claude", "projects", folderName(cwd));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  const line = { type: "user", cwd, sessionId: id, timestamp: when.toISOString(), message: { role: "user", content: `SECRET PROMPT ${id}` } };
  fs.writeFileSync(file, `${JSON.stringify(line)}\n`);
  fs.utimesSync(file, when, when);
}

function writeCodex(id: string, cwd: string, when: Date): void {
  const dir = path.join(HOME, ".codex", "sessions", "2026", "12", "22");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  const line = { timestamp: when.toISOString(), type: "session_meta", payload: { id, session_id: id, cwd, timestamp: when.toISOString() } };
  fs.writeFileSync(file, `${JSON.stringify(line)}\n`);
  fs.utimesSync(file, when, when);
}

// Two agents with sessions in two different folders; Claude Code has two sessions, Codex one.
writeClaude("aaaa1111-claude-a", PROJECT, C1);
writeClaude("aaaa2222-claude-b", OTHER, C2);
writeCodex("bbbb1111-codex", OTHER, X1);

// Setup entries: Claude Code's JSON and Codex's TOML both hold a vibe-atlas entry; no other agent does.
fs.writeFileSync(
  path.join(HOME, ".claude.json"),
  `${JSON.stringify({ mcpServers: { "vibe-atlas": { type: "stdio", command: "node", args: ["/opt/vibe-atlas/index.js", "--stdio"] } } }, null, 2)}\n`,
);
fs.mkdirSync(path.join(HOME, ".codex"), { recursive: true });
fs.writeFileSync(path.join(HOME, ".codex", "config.toml"), '[mcp_servers.vibe-atlas]\ncommand = "node"\nargs = ["/opt/vibe-atlas/index.js", "--stdio"]\n');

describe("agents: parsing and help", () => {
  test("flags: agents [--json]; no folder or other command's flags", () => {
    expect(parseArgs(["agents"], {})).toMatchObject({ command: "agents", json: false, live: false });
    expect(parseArgs(["agents", "--json"], {})).toMatchObject({ command: "agents", json: true, live: false });
    expect(() => parseArgs(["agents", "some/dir"], {})).toThrow("unexpected argument some/dir.");
<<<<<<< HEAD
    expect(() => parseArgs(["agents", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
    expect(() => parseArgs(["agents", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, weekly and projects.");
=======
    expect(() => parseArgs(["agents", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands and projects.");
<<<<<<< HEAD
    expect(() => parseArgs(["agents", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, agent-report and projects.");
>>>>>>> 8c58ca5 (agent-report: one agent's habits in a folder (top files, commands, risky commands))
    expect(() => parseArgs(["agents", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-folders and file-history");
=======
    expect(() => parseArgs(["agents", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents and projects.");
    expect(() => parseArgs(["agents", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-sessions, compare-folders and file-history");
>>>>>>> 2b01a72 (tests: compare-sessions (overlaps, id lookup, CLI) and the --folder message)
    expect(() => parseArgs(["agents", "--open"], {})).toThrow("--open applies only to recap and sessions.");
    expect(() => parseArgs(["agents", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands, projects and agent-report.");
    expect(() => parseArgs(["agents", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["agents", "--html", "x.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline and weekly.");
    expect(() => parseArgs(["agents", "--session", "x"], {})).toThrow(UsageError);
    expect(HELP).toContain("vibe-atlas agents [--json]");
    expect(HELP).toContain("Counts, times and labels only: no titles, prompts or");
  });
});

describe("agents: text table", () => {
  function report(rows: Array<[string, number, number | null, boolean]>): AgentsReport {
    const agents = rows.map(([label, sessions, newest, config], i) => ({ agent: AGENT_LIST[i]!, label, sessions, newest, config }));
    return {
      agents,
      total: agents.reduce((n, a) => n + a.sessions, 0),
      withSessions: agents.filter((a) => a.sessions > 0).length,
      withConfig: agents.filter((a) => a.config).length,
    };
  }

  test("aligned columns, none for no sessions, yes/no and a total row", () => {
    const at = new Date(2026, 11, 24, 10, 5).getTime();
    const text = agentsText(
      report([
        ["Claude Code", 12, at, true],
        ["Codex", 0, null, false],
        ["Open Interpreter", 3, at - 86_400_000, false],
        ["Cursor", 1_234, null, true],
      ]),
    );
    const lines = text.split("\n");
    expect(lines[0]).toBe("Agents Vibe Atlas reads on this machine: 4 agents, 1,249 sessions across 3 agents, 2 with a vibe-atlas config entry.");
    expect(lines[1]).toBe("");
    const header = lines[2]!;
    expect(header.trim().split(/\s{2,}/)).toEqual(["agent", "sessions", "newest", "config"]);
    const rows = lines.slice(3, 7);
    expect(rows[0]).toMatch(/^ {2}Claude Code\s+12\s+2026-12-24 10:05\s+yes$/);
    expect(rows[1]).toMatch(/^ {2}Codex\s+0\s+none\s+no$/);
    expect(rows[2]).toMatch(/^ {2}Open Interpreter\s+3\s+2026-12-23 10:05\s+no$/);
    expect(rows[3]).toMatch(/^ {2}Cursor\s+1,234\s+none\s+yes$/);
    const total = lines[7]!;
    expect(total).toMatch(/^ {2}Total\s+1,249\s+2026-12-24 10:05\s+2 yes$/);
    // Columns line up: sessions and newest end at the header's right edge, config starts at its left edge.
    const cellsOf = (line: string) => [...line.matchAll(/\S+(?: \S+)*/g)].map((m) => ({ text: m[0], start: m.index!, end: m.index! + m[0].length }));
    const h = cellsOf(header);
    expect(h.map((c) => c.text)).toEqual(["agent", "sessions", "newest", "config"]);
    for (const line of [...rows, total]) {
      const c = cellsOf(line);
      expect(c.length).toBe(4);
      expect(c[1]!.end).toBe(h[1]!.end);
      expect(c[2]!.end).toBe(h[2]!.end);
      expect(c[3]!.start).toBe(h[3]!.start);
    }
    expect(text).toContain("no paths are shown");
  });

  test("an empty report lists none and a zero total", () => {
    const text = agentsText(report([["Claude Code", 0, null, false], ["Codex", 0, null, false]]));
    expect(text).toContain("2 agents, 0 sessions across 0 agents, 0 with a vibe-atlas config entry.");
    expect(text).toMatch(/^ {2}Total\s+0\s+none\s+0 yes$/m);
    expect(text.split("\n").filter((l) => /^ {2}\S/.test(l) && !/^ {2}Total\b/.test(l) && /\bnone\b/.test(l)).length).toBe(2);
  });
});

describe("agents: CLI", () => {
  test("--json: every agent in AGENT_LABELS order, two with sessions, the rest none, config yes/no", () => {
    const json = JSON.parse(runCli(["agents", "--json"]));
    expect(Object.keys(json).sort()).toEqual(["agents", "total", "withConfig", "withSessions"]);
    expect([...AGENT_LIST] as string[]).toEqual(Object.keys(AGENT_LABELS).filter((a) => a !== "auto"));
    expect(json.agents.map((a: { agent: string }) => a.agent)).toEqual(AGENT_LIST);
    for (const row of json.agents) expect(Object.keys(row).sort()).toEqual(["agent", "config", "label", "newest", "sessions"]);
    const by = (id: string) => json.agents.find((a: { agent: string }) => a.agent === id);
    expect(by("claude-code")).toMatchObject({ label: "Claude Code", sessions: 2, config: true });
    expect(Math.abs(by("claude-code").newest - C2.getTime())).toBeLessThan(5);
    expect(by("codex")).toMatchObject({ label: "Codex", sessions: 1, config: true });
    expect(Math.abs(by("codex").newest - X1.getTime())).toBeLessThan(5);
    for (const row of json.agents) {
      if (row.agent === "claude-code" || row.agent === "codex") continue;
      expect(row).toMatchObject({ sessions: 0, newest: null, config: false });
    }
    expect(json.total).toBe(3);
    expect(json.withSessions).toBe(2);
    expect(json.withConfig).toBe(2);
    // Privacy: counts, times and labels only; no prompt, title or path.
    const raw = JSON.stringify(json);
    for (const secret of ["SECRET PROMPT", HOME, PROJECT, OTHER, "aaaa1111", "bbbb1111"]) expect(raw).not.toContain(secret);
  });

  test("text: an aligned table with the agents, none, yes/no and a total line; no paths", () => {
    const text = runCli(["agents"]);
    expect(text).toContain("Agents Vibe Atlas reads on this machine: 36 agents, 3 sessions across 2 agents, 2 with a vibe-atlas config entry.");
    expect(text).toMatch(/^ {2}Claude Code\s+2\s+\d{4}-\d{2}-\d{2} \d{2}:\d{2}\s+yes$/m);
    expect(text).toMatch(/^ {2}Codex\s+1\s+\d{4}-\d{2}-\d{2} \d{2}:\d{2}\s+yes$/m);
    expect(text).toMatch(/^ {2}Open Interpreter\s+0\s+none\s+no$/m);
    expect(text).toMatch(/^ {2}Total\s+3\s+\d{4}-\d{2}-\d{2} \d{2}:\d{2}\s+2 yes$/m);
    const lines = text.split("\n");
    const header = lines.find((l) => /^ {2}agent\s/.test(l))!;
    const rows = lines.filter((l) => /^ {2}\S/.test(l) && l !== header);
    expect(rows.length).toBe(AGENT_LIST.length + 1);
    const cellsOf = (line: string) => [...line.matchAll(/\S+(?: \S+)*/g)].map((m) => ({ text: m[0], start: m.index!, end: m.index! + m[0].length }));
    const h = cellsOf(header);
    for (const line of rows) {
      const c = cellsOf(line);
      expect(c.length).toBe(4);
      expect(c[1]!.end).toBe(h[1]!.end);
      expect(c[2]!.end).toBe(h[2]!.end);
      expect(c[3]!.start).toBe(h[3]!.start);
    }
    for (const secret of ["SECRET PROMPT", HOME, PROJECT, OTHER, "/opt/vibe-atlas"]) expect(text).not.toContain(secret);
  });

  test("empty machine: all none, zero sessions, no config entries", () => {
    const empty = path.join(tmp, "empty");
    const home = path.join(empty, "home");
    const cwd = path.join(empty, "work");
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(cwd, { recursive: true });
    const env = isolatedEnv(home);
    const json = JSON.parse(runCli(["agents", "--json"], { env, cwd }));
    expect(json.agents.length).toBe(36);
    for (const row of json.agents) expect(row).toMatchObject({ sessions: 0, newest: null, config: false });
    expect(json).toMatchObject({ total: 0, withSessions: 0, withConfig: 0 });
    const text = runCli(["agents"], { env, cwd });
    expect(text).toContain("36 agents, 0 sessions across 0 agents, 0 with a vibe-atlas config entry.");
    expect(text).toMatch(/^ {2}Total\s+0\s+none\s+0 yes$/m);
    expect(text.split("\n").filter((l) => /^ {2}\S/.test(l) && !/^ {2}Total\b/.test(l) && /\bnone\b/.test(l)).length).toBe(36);
  });

  test("a missing or unreadable config is no entry, not an error", () => {
    const home = path.join(tmp, "bad-config");
    const cwd = path.join(home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(home, ".claude.json"), "{ not json");
    const result = spawnSync(process.execPath, [CLI, "agents", "--json"], { env: isolatedEnv(home), cwd, encoding: "utf8" });
    expect(result.status).toBe(0);
    const json = JSON.parse(result.stdout);
    expect(json.agents.find((a: { agent: string }) => a.agent === "claude-code").config).toBe(false);
  });
});

describe("agents: all-folders session lookup", () => {
  test("Cursor's project folders are all counted, with no folder named", async () => {
    const home = path.join(tmp, "cursor-home");
    // Direct call (not a CLI subprocess): point Cursor's reader at the scratch home explicitly.
    const env = { ...isolatedEnv(home), VIBE_ATLAS_CURSOR_DIR: path.join(home, ".cursor") };
    const write = (project: string, id: string, when: Date) => {
      const dir = path.join(home, ".cursor", "projects", project, "agent-transcripts", id);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${id}.jsonl`);
      fs.writeFileSync(file, `${JSON.stringify({ role: "user", message: { content: [{ type: "text", text: "SECRET" }] } })}\n`);
      fs.utimesSync(file, when, when);
    };
    write("Users-me-one", "cccc1111", C1);
    write("Users-me-two", "cccc2222", C2);
    // A timestamp folder Cursor keeps beside its projects has no transcripts: ignored.
    fs.mkdirSync(path.join(home, ".cursor", "projects", "1776216536128", "canvases"), { recursive: true });
    const found = await findAllSessions("cursor", env);
    expect(found.map((s) => s.id)).toEqual(["cccc2222", "cccc1111"]);
    expect(found.every((s) => s.agent === "cursor")).toBe(true);
  });
});

describe("agents: setup config entry detection", () => {
  const input = setupInput(path.join(tmp, "index.js"), PROJECT, ENV);
  const opts = (home: string, project = PROJECT) => ({ home, env: isolatedEnv(home), project });

  test("setupConfigTargets names the files setup --write can edit (and none for Aider)", () => {
    const files = (agent: Parameters<typeof setupConfigTargets>[0], home = HOME, project = PROJECT) =>
      setupConfigTargets(agent, setupInput(path.join(tmp, "index.js"), project, ENV), { home, env: ENV }).map((t) => t.file);
    expect(files("claude-code")).toEqual([path.join(HOME, ".claude.json")]);
    expect(files("cursor")).toEqual([path.join(PROJECT, ".cursor", "mcp.json"), path.join(HOME, ".cursor", "mcp.json")]);
    expect(files("vscode")).toEqual([path.join(PROJECT, ".vscode", "mcp.json"), path.join(PROJECT, ".mcp.json")]);
    expect(files("aider")).toEqual([]);
    expect(files("cline")).toContain(path.join(HOME, ".cline", "data", "settings", "cline_mcp_settings.json"));
    expect(input.platform).toBe(process.platform);
  });

  test("JSON, TOML, project and user files, OpenCode 2's form; absent and malformed are no", () => {
    const home = path.join(tmp, "configs");
    const project = path.join(home, "work");
    fs.mkdirSync(project, { recursive: true });
    const o = opts(home, project);
    expect(hasSetupEntry("claude-code", o)).toBe(false);
    expect(hasSetupEntry("codex", o)).toBe(false);
    expect(hasSetupEntry("cursor", o)).toBe(false);
    expect(hasSetupEntry("aider", o)).toBe(false);

    // Cursor's project file (no --global).
    fs.mkdirSync(path.join(project, ".cursor"), { recursive: true });
    fs.writeFileSync(path.join(project, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { "vibe-atlas": { command: "node", args: ["/x/index.js"] } } }));
    expect(hasSetupEntry("cursor", o)).toBe(true);
    // Cursor's user file, from another folder.
    const elsewhere = path.join(home, "elsewhere");
    fs.mkdirSync(elsewhere, { recursive: true });
    expect(hasSetupEntry("cursor", opts(home, elsewhere))).toBe(false);
    fs.mkdirSync(path.join(home, ".cursor"), { recursive: true });
    fs.writeFileSync(path.join(home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { "vibe-atlas": { command: "node", args: ["/x/index.js"] } } }));
    expect(hasSetupEntry("cursor", opts(home, elsewhere))).toBe(true);

    // Codex's TOML table.
    fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
    fs.writeFileSync(path.join(home, ".codex", "config.toml"), '[mcp_servers.vibe-atlas]\ncommand = "node"\nargs = ["/x/index.js"]\n');
    expect(hasSetupEntry("codex", o)).toBe(true);

    // VS Code: .vscode/mcp.json uses `servers`, the root .mcp.json uses `mcpServers`.
    fs.mkdirSync(path.join(project, ".vscode"), { recursive: true });
    fs.writeFileSync(path.join(project, ".vscode", "mcp.json"), JSON.stringify({ servers: { "vibe-atlas": { type: "stdio", command: "node", args: ["/x/index.js"] } } }));
    expect(hasSetupEntry("vscode", o)).toBe(true);

    // OpenCode 2's own form, mcp.servers.vibe-atlas.
    fs.writeFileSync(path.join(project, "opencode.json"), JSON.stringify({ mcp: { servers: { "vibe-atlas": { command: "node", args: ["/x/index.js"] } } } }));
    expect(hasSetupEntry("opencode", o)).toBe(true);

    // A config that does not parse is no entry.
    fs.mkdirSync(path.join(home, ".gemini"), { recursive: true });
    fs.writeFileSync(path.join(home, ".gemini", "settings.json"), "{ broken");
    expect(hasSetupEntry("gemini", o)).toBe(false);
  });
});
