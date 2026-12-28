/**
 * `vibe-atlas projects` and MCP `projects`: which folders the agents worked in on this machine,
 * ranked over a period. Every fixture lives in a temporary HOME; no real agent config or session
 * folder is read.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { buildProjects, DEFAULT_PROJECTS_DAYS, DEFAULT_PROJECTS_LIMIT, MAX_PROJECTS_LIMIT, MIN_PROJECTS_LIMIT, projectsText, type ProjectFolder } from "../src/activity-projects.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-projects-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const HOME = path.join(tmp, "home");
const ALPHA = path.join(tmp, "projects", "alpha");
const BETA = path.join(tmp, "projects", "beta");
const GAMMA = path.join(tmp, "projects", "gamma");
const DELTA = path.join(tmp, "projects", "delta");
for (const dir of [HOME, ALPHA, BETA, GAMMA, DELTA]) fs.mkdirSync(dir, { recursive: true });
// The CLI shows a folder under the home folder as ~ (on Windows the temp dir is under it).
const HOME_DIR = os.homedir().replace(/[\\/]+$/, "");
const shown = (p: string) => (p === HOME_DIR ? "~" : p.startsWith(HOME_DIR + path.sep) ? "~" + p.slice(HOME_DIR.length) : p);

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

const ENV = { ...isolatedEnv(HOME), TZ: "UTC" };
const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
function runCli(args: string[], opts: { env?: Record<string, string>; cwd?: string } = {}): string {
  return execFileSync(process.execPath, [CLI, ...args], { env: opts.env ?? ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], cwd: opts.cwd ?? tmp });
}

// Three UTC days, well away from the window edges: the default 30-day window always covers all
// three, a 7-day window covers day2 and day3 only, and a 2-day window covers none, whatever the
// machine's timezone or the hour the suite runs.
const pad = (n: number) => String(n).padStart(2, "0");
const nowRef = new Date();
const utcDay = (back: number) => new Date(Date.UTC(nowRef.getUTCFullYear(), nowRef.getUTCMonth(), nowRef.getUTCDate() - back));
const day1 = utcDay(10);
const day2 = utcDay(6);
const day3 = utcDay(5);
const stamp = (d: Date): string => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const at = (d: Date, h: number, m: number, s = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, s)).toISOString();
const mtime = (d: Date, h: number, m: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, 0));
const endOf = (d: Date, h: number, m: number) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, 0);

let n = 0;
function call(cwd: string, session: string, name: string, input: object, timestamp: string, toolUseResult?: object): string[] {
  const id = `toolu_${++n}`;
  const base = { cwd, sessionId: session, timestamp };
  return [
    JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult }),
  ];
}
const patch = (plus: number, minus: number) => ({ structuredPatch: [{ lines: [...Array(plus).fill("+a"), ...Array(minus).fill("-b")] }] });
const prompt = (cwd: string, session: string, text: string, timestamp: string) =>
  JSON.stringify({ type: "user", cwd, sessionId: session, timestamp, message: { role: "user", content: text } });

function writeClaude(cwd: string, id: string, lines: string[], mtimeAt: Date): void {
  const folder = path.join(HOME, ".claude", "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${id}.jsonl`), lines.join("\n") + "\n");
  fs.utimesSync(path.join(folder, `${id}.jsonl`), mtimeAt, mtimeAt);
}
function writeCodex(id: string, date: Date, lines: string[], mtimeAt: Date): void {
  const folder = path.join(HOME, ".codex", "sessions", String(date.getUTCFullYear()), pad(date.getUTCMonth() + 1), pad(date.getUTCDate()));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `rollout-${stamp(date)}T10-00-00-${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, mtimeAt, mtimeAt);
}
const codexHead = (cwd: string, id: string, when: Date, h: number, m: number) => [
  JSON.stringify({ timestamp: at(when, h, m), type: "session_meta", payload: { id, cwd, timestamp: at(when, h, m) } }),
  JSON.stringify({ timestamp: at(when, h, m, 20), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: `secret prompt ${id}` }] } }),
];
const codexPatch = (id: string, when: Date, h: number, m: number, files: string) => [
  JSON.stringify({ timestamp: at(when, h, m), type: "response_item", payload: { type: "custom_tool_call", call_id: id, name: "apply_patch", input: `*** Begin Patch\n${files}\n*** End Patch` } }),
  JSON.stringify({ timestamp: at(when, h, m + 4), type: "response_item", payload: { type: "custom_tool_call_output", call_id: id, output: "Success" } }),
];

// ALPHA: 3 sessions.
// - Claude (day1, 10:00-10:10): 1 prompt, 3 files edited, 1 command.
// - Codex (day2, 14:00-14:05): 1 prompt, 2 files edited, 0 commands.
// - Claude (day3, 16:00-16:05): 1 prompt, 1 file edited, 1 command.
writeClaude(
  ALPHA,
  "aaaa1111-claude-a1",
  [
    prompt(ALPHA, "aaaa1111-claude-a1", "alpha secret prompt", at(day1, 10, 0)),
    ...call(ALPHA, "aaaa1111-claude-a1", "Edit", { file_path: path.join(ALPHA, "src/a.ts") }, at(day1, 10, 2), patch(2, 1)),
    ...call(ALPHA, "aaaa1111-claude-a1", "Edit", { file_path: path.join(ALPHA, "README.md") }, at(day1, 10, 4), patch(1, 0)),
    ...call(ALPHA, "aaaa1111-claude-a1", "Edit", { file_path: path.join(ALPHA, "src/shared.ts") }, at(day1, 10, 6), patch(1, 0)),
    ...call(ALPHA, "aaaa1111-claude-a1", "Bash", { command: "npm test --secret" }, at(day1, 10, 10), {}),
  ],
  mtime(day1, 10, 10),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000001",
  day2,
  [
    ...codexHead(ALPHA, "019c0000-aaaa-bbbb-cccc-000000000001", day2, 14, 0),
    ...codexPatch("p1", day2, 14, 1, `*** Update File: src/a.ts\n@@\n-a\n+b\n*** Update File: src/b.ts\n@@\n-a\n+b`),
  ],
  mtime(day2, 14, 5),
);
writeClaude(
  ALPHA,
  "aaaa2222-claude-a2",
  [
    prompt(ALPHA, "aaaa2222-claude-a2", "alpha secret prompt 2", at(day3, 16, 0)),
    ...call(ALPHA, "aaaa2222-claude-a2", "Edit", { file_path: path.join(ALPHA, "src/c.ts") }, at(day3, 16, 2), patch(1, 0)),
    ...call(ALPHA, "aaaa2222-claude-a2", "Bash", { command: "npm run build --secret" }, at(day3, 16, 5), {}),
  ],
  mtime(day3, 16, 5),
);

// BETA: 4 sessions, all on day1.
// - Claude (11:00-11:05): 1 prompt, 2 files edited, 1 command.
// - Codex (11:10-11:15): 1 prompt, 2 files edited, 0 commands.
// - Codex (12:00-12:05): 1 prompt, 1 file edited, 0 commands.
// - Claude (13:00-13:05): 1 prompt, 1 file edited, 0 commands.
writeClaude(
  BETA,
  "bbbb1111-claude-b1",
  [
    prompt(BETA, "bbbb1111-claude-b1", "beta secret prompt", at(day1, 11, 0)),
    ...call(BETA, "bbbb1111-claude-b1", "Edit", { file_path: path.join(BETA, "src/shared.ts") }, at(day1, 11, 2), patch(1, 0)),
    ...call(BETA, "bbbb1111-claude-b1", "Edit", { file_path: path.join(BETA, "src/a.ts") }, at(day1, 11, 4), patch(1, 0)),
    ...call(BETA, "bbbb1111-claude-b1", "Bash", { command: "npm run lint --secret" }, at(day1, 11, 5), {}),
  ],
  mtime(day1, 11, 5),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000002",
  day1,
  [
    ...codexHead(BETA, "019c0000-aaaa-bbbb-cccc-000000000002", day1, 11, 10),
    ...codexPatch("q1", day1, 11, 11, `*** Update File: README.md\n@@\n-a\n+b\n*** Update File: src/a.ts\n@@\n-a\n+b`),
  ],
  mtime(day1, 11, 15),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000003",
  day1,
  [
    ...codexHead(BETA, "019c0000-aaaa-bbbb-cccc-000000000003", day1, 12, 0),
    ...codexPatch("q2", day1, 12, 1, `*** Add File: docs/only-b.md\n+a\n+b`),
  ],
  mtime(day1, 12, 5),
);
writeClaude(
  BETA,
  "bbbb2222-claude-b2",
  [
    prompt(BETA, "bbbb2222-claude-b2", "beta secret prompt 2", at(day1, 13, 0)),
    ...call(BETA, "bbbb2222-claude-b2", "Edit", { file_path: path.join(BETA, "src/b2.ts") }, at(day1, 13, 2), patch(1, 0)),
  ],
  mtime(day1, 13, 5),
);

// GAMMA: 1 Claude session on day2 (1 prompt, 1 file edited, no commands).
writeClaude(
  GAMMA,
  "cccc1111-claude-g1",
  [
    prompt(GAMMA, "cccc1111-claude-g1", "gamma secret prompt", at(day2, 9, 0)),
    ...call(GAMMA, "cccc1111-claude-g1", "Edit", { file_path: path.join(GAMMA, "main.ts") }, at(day2, 9, 2), patch(1, 0)),
  ],
  mtime(day2, 9, 5),
);
// DELTA: 1 Claude session on day3 (1 prompt, no edits, 1 command): ties GAMMA on sessions, newer first.
writeClaude(
  DELTA,
  "dddd1111-claude-d1",
  [
    prompt(DELTA, "dddd1111-claude-d1", "delta secret prompt", at(day3, 9, 0)),
    ...call(DELTA, "dddd1111-claude-d1", "Bash", { command: "npm test --secret" }, at(day3, 9, 5), {}),
  ],
  mtime(day3, 9, 5),
);

// Synthetic rows for the pure builder and the text renderer.
const baseRow = { index: 1, modified: 1000, toolCalls: 1, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" as const };
const SYNTH_NOW = new Date(2026, 11, 18, 0, 0).getTime();
const day = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();
const fileEdits = (...paths: string[]) => paths.map((p) => ({ path: p, edits: 1, added: 1, removed: 0, created: false, deleted: false, test: false }));
const row = (over: Pick<SessionRow, "id" | "agent" | "start" | "end"> & Partial<SessionRow>): SessionRow => ({ ...baseRow, ...over });
function synthA(): SessionRow[] {
  return [
    row({ index: 1, id: "a-claude-1", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 10), prompts: 2, edited: 3, commands: 1, fileEdits: fileEdits("src/a.ts", "README.md", "src/shared.ts") }),
    row({ index: 2, id: "a-codex-1", agent: "codex", start: day(15, 14, 0), end: day(15, 14, 5), prompts: 1, edited: 1, commands: 0, fileEdits: fileEdits("src/a.ts") }),
    row({ index: 3, id: "a-claude-2", agent: "claude-code", start: day(16, 9, 0), end: day(16, 9, 5), prompts: 1, edited: 1, commands: 2, fileEdits: fileEdits("lib/only-a.ts") }),
    // Outside the 30-day window (October 1, 2026).
    row({ index: 4, id: "a-old", agent: "claude-code", start: new Date(2026, 9, 1, 10, 0).getTime(), end: new Date(2026, 9, 1, 10, 5).getTime(), prompts: 5, edited: 1, commands: 1, fileEdits: fileEdits("old.ts") }),
  ];
}
function synthB(): SessionRow[] {
  return [
    row({ index: 1, id: "b-claude-1", agent: "claude-code", start: day(15, 11, 0), end: day(15, 11, 5), prompts: 1, edited: 2, commands: 1, fileEdits: fileEdits("src/shared.ts", "src/a.ts") }),
    row({ index: 2, id: "b-codex-1", agent: "codex", start: day(15, 11, 10), end: day(15, 11, 15), prompts: 1, edited: 1, commands: 0, fileEdits: fileEdits("src/a.ts") }),
    row({ index: 3, id: "b-codex-2", agent: "codex", start: day(17, 10, 0), end: day(17, 10, 5), prompts: 1, edited: 1, commands: 0, fileEdits: fileEdits("src/shared.ts") }),
    row({ index: 4, id: "b-codex-3", agent: "codex", start: day(17, 11, 0), end: day(17, 11, 5), prompts: 1, edited: 1, commands: 0, fileEdits: fileEdits("src/only-b.ts") }),
  ];
}
const SYNTH_A: ProjectFolder = { root: "/Users/me/projects/alpha", rows: synthA() };
const SYNTH_B: ProjectFolder = { root: "/Users/me/projects/beta", rows: synthB() };

describe("projects: parsing and help", () => {
  test("flags: projects [--days N] [--agent A] [--limit N] [--json]; no folder or other command's flags", () => {
    expect(parseArgs(["projects"], {})).toMatchObject({ command: "projects", days: DEFAULT_PROJECTS_DAYS, json: false, live: false });
    expect(parseArgs(["projects", "--days", "7", "--agent", "codex", "--limit", "5", "--json"], {})).toMatchObject({ command: "projects", days: 7, agent: "codex", limit: 5, json: true, live: false });
    expect(parseArgs(["projects", "--limit", String(MAX_PROJECTS_LIMIT)], {})).toMatchObject({ limit: MAX_PROJECTS_LIMIT });
    expect(() => parseArgs(["projects", "--limit", String(MAX_PROJECTS_LIMIT + 1)], {})).toThrow("--limit for projects needs a whole number from 1 to 100.");
    expect(() => parseArgs(["projects", "--limit", "0"], {})).toThrow("--limit needs a whole number (1 or more).");
    expect(() => parseArgs(["projects", "some/dir"], {})).toThrow("unexpected argument some/dir.");
    expect(() => parseArgs(["projects", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-sessions, compare-folders and file-history (name the folder with --folder <dir>).");
    expect(() => parseArgs(["projects", "--days", "0"], {})).toThrow("--days needs a whole number of days (1 or more).");
    expect(() => parseArgs(["projects", "--agent", "nope"], {})).toThrow(UsageError);
    expect(() => parseArgs(["projects", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["projects", "--open"], {})).toThrow("--open applies only to recap and sessions.");
    expect(() => parseArgs(["projects", "--min-agents", "2"], {})).toThrow("--min-agents applies only to overlaps.");
    expect(() => parseArgs(["projects", "--html", "x.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline, weekly, compare-sessions and import.");
    expect(() => parseArgs(["projects", "--session", "x"], {})).toThrow(UsageError);
    expect(() => parseArgs(["agents", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
    expect(parseArgs(["agents"], {}).command).toBe("agents");
    expect(HELP).toContain("vibe-atlas projects [--days N] [--agent A] [--limit N] [--json]");
    expect(HELP).toContain("which folders your agents worked in, ranked");
  });
});

describe("projects engine", () => {
  test("totals per folder, agents, last activity, and ranking by sessions then last activity", () => {
    const r = buildProjects([SYNTH_A, SYNTH_B], { now: SYNTH_NOW, home: "/Users/me" });
    expect(Object.keys(r).sort()).toEqual(["from", "projects", "to", "total", "windowDays"]);
    expect(r.windowDays).toBe(DEFAULT_PROJECTS_DAYS);
    expect(r.windowDays).toBe(30);
    expect(r.from).toBe(SYNTH_NOW - 30 * 86_400_000);
    expect(r.to).toBe(SYNTH_NOW);
    expect(r.total).toBe(2);
    // BETA has 4 sessions, ALPHA 3.
    expect(r.projects.map((p) => p.folder)).toEqual(["~/projects/beta", "~/projects/alpha"]);
    expect(Object.keys(r.projects[0]!).sort()).toEqual(["agents", "commands", "filesEdited", "folder", "lastActivity", "prompts", "sessions"]);
    expect(r.projects[1]).toEqual({
      folder: "~/projects/alpha",
      sessions: 3,
      prompts: 4,
      filesEdited: 4,
      commands: 3,
      agents: [
        { agent: "claude-code", sessions: 2 },
        { agent: "codex", sessions: 1 },
      ],
      lastActivity: day(16, 9, 5),
    });
    expect(r.projects[0]).toEqual({
      folder: "~/projects/beta",
      sessions: 4,
      prompts: 4,
      filesEdited: 3,
      commands: 1,
      agents: [
        { agent: "codex", sessions: 3 },
        { agent: "claude-code", sessions: 1 },
      ],
      lastActivity: day(17, 11, 5),
    });
  });

  test("--days window, --agent filter, and --limit with total before the limit", () => {
    // A 2-day window (Dec 16 onward): BETA's two Dec 17 Codex sessions and ALPHA's Dec 16 Claude one.
    const two = buildProjects([SYNTH_A, SYNTH_B], { now: SYNTH_NOW, days: 2, home: "/Users/me" });
    expect(two.windowDays).toBe(2);
    expect(two.from).toBe(SYNTH_NOW - 2 * 86_400_000);
    expect(two.projects.map((p) => p.folder)).toEqual(["~/projects/beta", "~/projects/alpha"]);
    expect(two.projects[0]).toMatchObject({ sessions: 2, prompts: 2, filesEdited: 2, commands: 0, agents: [{ agent: "codex", sessions: 2 }], lastActivity: day(17, 11, 5) });
    expect(two.projects[1]).toEqual({
      folder: "~/projects/alpha",
      sessions: 1,
      prompts: 1,
      filesEdited: 1,
      commands: 2,
      agents: [{ agent: "claude-code", sessions: 1 }],
      lastActivity: day(16, 9, 5),
    });
    // A 1-day window (Dec 17 onward) leaves ALPHA empty: left out, not zeros.
    const one = buildProjects([SYNTH_A, SYNTH_B], { now: SYNTH_NOW, days: 1, home: "/Users/me" });
    expect(one.total).toBe(1);
    expect(one.projects.map((p) => p.folder)).toEqual(["~/projects/beta"]);
    expect(one.projects[0]!.sessions).toBe(2);

    // Only Codex's sessions; the other agents' rows do not count.
    const codex = buildProjects([SYNTH_A, SYNTH_B], { now: SYNTH_NOW, agent: "codex", home: "/Users/me" });
    expect(codex.projects).toEqual([
      {
        folder: "~/projects/beta",
        sessions: 3,
        prompts: 3,
        filesEdited: 3,
        commands: 0,
        agents: [{ agent: "codex", sessions: 3 }],
        lastActivity: day(17, 11, 5),
      },
      {
        folder: "~/projects/alpha",
        sessions: 1,
        prompts: 1,
        filesEdited: 1,
        commands: 0,
        agents: [{ agent: "codex", sessions: 1 }],
        lastActivity: day(15, 14, 5),
      },
    ]);

    // --limit cuts the list; total still counts every folder in the period.
    const third = row({ id: "c", agent: "claude-code", start: day(15, 12, 0), end: day(15, 12, 5), prompts: 1, edited: 0, commands: 0, fileEdits: [] });
    const limited = buildProjects([SYNTH_A, SYNTH_B, { root: "/Users/me/projects/gamma", rows: [third] }], { now: SYNTH_NOW, limit: 1, home: "/Users/me" });
    expect(limited.total).toBe(3);
    expect(limited.projects).toHaveLength(1);
    expect(limited.projects[0]!.folder).toBe("~/projects/beta");
    expect(buildProjects([SYNTH_A, SYNTH_B], { now: SYNTH_NOW, limit: DEFAULT_PROJECTS_LIMIT, home: "/Users/me" }).projects).toHaveLength(2);
  });

  test("ties on sessions go to the newer last activity, then to the folder name", () => {
    const newer = row({ id: "n", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 5), prompts: 1, edited: 0, commands: 0, fileEdits: [] });
    const older = row({ id: "o", agent: "claude-code", start: day(14, 10, 0), end: day(14, 10, 5), prompts: 1, edited: 0, commands: 0, fileEdits: [] });
    const byActivity = buildProjects([{ root: "/Users/me/projects/aaa", rows: [older] }, { root: "/Users/me/projects/zzz", rows: [newer] }], { now: SYNTH_NOW, home: "/Users/me" });
    expect(byActivity.projects.map((p) => p.folder)).toEqual(["~/projects/zzz", "~/projects/aaa"]);
    const byName = buildProjects([{ root: "/Users/me/projects/zzz", rows: [older] }, { root: "/Users/me/projects/aaa", rows: [older] }], { now: SYNTH_NOW, home: "/Users/me" });
    expect(byName.projects.map((p) => p.folder)).toEqual(["~/projects/aaa", "~/projects/zzz"]);
  });

  test("empty folders are left out; prompts are null where the reader does not count them; home ~ and secrets masked", () => {
    const empty = buildProjects([{ root: "/Users/me/empty", rows: [] }], { now: SYNTH_NOW, home: "/Users/me" });
    expect(empty).toEqual({ windowDays: 30, from: SYNTH_NOW - 30 * 86_400_000, to: SYNTH_NOW, total: 0, projects: [] });
    expect(projectsText(empty)).toBe("No sessions in the last 30 days.");
    expect(projectsText(buildProjects([], { now: SYNTH_NOW, days: 1, home: "/Users/me" }))).toBe("No sessions in the last 1 day.");

    // Cursor rows have no prompt count: prompts is null for that folder.
    const cursor = row({ id: "c", agent: "cursor", start: day(15, 10, 0), end: day(15, 10, 5), edited: 1, commands: 1, fileEdits: fileEdits("src/a.ts") });
    const r = buildProjects([{ root: "/Users/me/cur", rows: [cursor] }], { now: SYNTH_NOW, home: "/Users/me" });
    expect(r.projects[0]).toEqual({
      folder: "~/cur",
      sessions: 1,
      prompts: null,
      filesEdited: 1,
      commands: 1,
      agents: [{ agent: "cursor", sessions: 1 }],
      lastActivity: day(15, 10, 5),
    });
    const text = projectsText(r);
    expect(text).toMatch(/  ~\/cur\s+1\s+-\s+1\s+1\s+3 days ago\s+Cursor 1/);

    // The home folder is written ~ and a secret-looking folder name is masked.
    const secret = "/Users/me/ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const masked = buildProjects([{ root: secret, rows: [cursor] }], { now: SYNTH_NOW, home: "/Users/me" });
    expect(masked.projects[0]!.folder.startsWith("~/")).toBe(true);
    expect(masked.projects[0]!.folder).not.toContain("ghp_");
    expect(masked.projects[0]!.folder).not.toContain("/Users/me");
    const homeText = projectsText(masked);
    expect(homeText).not.toContain("/Users/me");
    expect(homeText).not.toContain("ghp_");
  });
});

describe("projects text output", () => {
  test("header, aligned table with relative last activity, agents, and notes", () => {
    const r = buildProjects([SYNTH_A, SYNTH_B], { now: SYNTH_NOW, home: "/Users/me" });
    const text = projectsText(r);
    const lines = text.split("\n");
    expect(lines[0]).toBe("Projects with agent sessions in the last 30 days: 2 folders, 7 sessions.");
    expect(lines[1]).toBe("");
    expect(lines[2]).toBe("  folder            sessions  prompts  files edited  commands  last activity  agents");
    expect(lines[3]).toBe("  ~/projects/beta          4        4             3         1  13 h ago       Codex 3, Claude Code 1");
    expect(lines[4]).toBe("  ~/projects/alpha         3        4             4         3  39 h ago       Claude Code 2, Codex 1");
    expect(text).toContain("Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).");
    expect(text).toContain("Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); \"-\" where the agent's reader does not.");
    expect(text).toContain("Ranked by sessions, then last activity. Counts, agent names and folder paths only; the home folder is written ~.");
    expect(text).not.toContain("only-a");
    expect(text).not.toContain("only-b");
    expect(text).not.toContain("/Users/me");
  });

  test("a limited list says how many folders are not shown", () => {
    const r = buildProjects([SYNTH_A, SYNTH_B], { now: SYNTH_NOW, limit: 1, home: "/Users/me" });
    const text = projectsText(r);
    expect(text.split("\n")[0]).toBe("Projects with agent sessions in the last 30 days: 2 folders, 4 sessions (top 1).");
    expect(text).toContain("~/projects/beta");
    expect(text).not.toContain("~/projects/alpha");
    expect(text).toContain("1 more folder not shown (--limit <n>).");
  });
});

describe("projects: CLI", () => {
  test("CLI: synthetic sessions in four folders print the table and the JSON object", () => {
    const text = runCli(["projects"]);
    expect(text.startsWith("Projects with agent sessions in the last 30 days: 4 folders, 9 sessions.\n")).toBe(true);
    expect(text).toMatch(/^  folder\s+sessions\s+prompts\s+files edited\s+commands\s+last activity\s+agents$/m);
    const beta = shown(BETA).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const alpha = shown(ALPHA).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const gamma = shown(GAMMA).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const delta = shown(DELTA).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    expect(text).toMatch(new RegExp(`  ${beta}\\s+4\\s+4\\s+5\\s+1\\s+(?:\\d+ (?:h|days?) ago)\\s+Claude Code 2, Codex 2`));
    expect(text).toMatch(new RegExp(`  ${alpha}\\s+3\\s+3\\s+5\\s+2\\s+(?:\\d+ (?:h|days?) ago)\\s+Claude Code 2, Codex 1`));
    expect(text).toMatch(new RegExp(`  ${delta}\\s+1\\s+1\\s+0\\s+1\\s+(?:\\d+ (?:h|days?) ago)\\s+Claude Code 1`));
    expect(text).toMatch(new RegExp(`  ${gamma}\\s+1\\s+1\\s+1\\s+0\\s+(?:\\d+ (?:h|days?) ago)\\s+Claude Code 1`));
    // Ranked by sessions, then last activity: BETA (4), ALPHA (3), DELTA (1, newer), GAMMA (1).
    const order = [BETA, ALPHA, DELTA, GAMMA].map((dir) => text.indexOf(shown(dir)));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Privacy: no prompt text, no command lines.
    expect(text).not.toContain("secret");
    expect(text).not.toContain("npm test");
    expect(text).not.toContain("npm run lint");

    const json = JSON.parse(runCli(["projects", "--json"]));
    expect(Object.keys(json).sort()).toEqual(["from", "projects", "to", "total", "windowDays"]);
    expect(json.windowDays).toBe(30);
    expect(json.to - json.from).toBe(30 * 86_400_000);
    expect(json.total).toBe(4);
    expect(json.projects).toHaveLength(4);
    expect(Object.keys(json.projects[0]).sort()).toEqual(["agents", "commands", "filesEdited", "folder", "lastActivity", "prompts", "sessions"]);
    expect(json.projects).toEqual([
      { folder: shown(BETA), sessions: 4, prompts: 4, filesEdited: 5, commands: 1, agents: [{ agent: "claude-code", sessions: 2 }, { agent: "codex", sessions: 2 }], lastActivity: endOf(day1, 13, 2) },
      { folder: shown(ALPHA), sessions: 3, prompts: 3, filesEdited: 5, commands: 2, agents: [{ agent: "claude-code", sessions: 2 }, { agent: "codex", sessions: 1 }], lastActivity: endOf(day3, 16, 5) },
      { folder: shown(DELTA), sessions: 1, prompts: 1, filesEdited: 0, commands: 1, agents: [{ agent: "claude-code", sessions: 1 }], lastActivity: endOf(day3, 9, 5) },
      { folder: shown(GAMMA), sessions: 1, prompts: 1, filesEdited: 1, commands: 0, agents: [{ agent: "claude-code", sessions: 1 }], lastActivity: endOf(day2, 9, 2) },
    ]);
    expect(JSON.stringify(json)).not.toContain("secret");
    expect(JSON.stringify(json)).not.toContain("npm test");
  }, 120_000);

  test("CLI: --days 7 drops the older folder; --days 2 prints the empty message and exits 0", () => {
    const week = JSON.parse(runCli(["projects", "--days", "7", "--json"]));
    expect(week.windowDays).toBe(7);
    expect(week.to - week.from).toBe(7 * 86_400_000);
    expect(week.total).toBe(3);
    expect(week.projects.map((p: { folder: string }) => p.folder)).toEqual([shown(ALPHA), shown(DELTA), shown(GAMMA)]);
    expect(week.projects[0]).toEqual({
      folder: shown(ALPHA),
      sessions: 2,
      prompts: 2,
      filesEdited: 3,
      commands: 1,
      agents: [{ agent: "codex", sessions: 1 }, { agent: "claude-code", sessions: 1 }],
      lastActivity: endOf(day3, 16, 5),
    });
    const weekText = runCli(["projects", "--days", "7"]);
    expect(weekText.startsWith("Projects with agent sessions in the last 7 days: 3 folders, 4 sessions.\n")).toBe(true);
    expect(weekText).not.toContain(shown(BETA));

    const empty = JSON.parse(runCli(["projects", "--days", "2", "--json"]));
    expect(Object.keys(empty).sort()).toEqual(["from", "projects", "to", "total", "windowDays"]);
    expect(empty.windowDays).toBe(2);
    expect(empty.to - empty.from).toBe(2 * 86_400_000);
    expect(empty.total).toBe(0);
    expect(empty.projects).toEqual([]);
    const emptyRun = spawnSync(process.execPath, [CLI, "projects", "--days", "2"], { env: ENV, encoding: "utf8", cwd: tmp });
    expect(emptyRun.status).toBe(0);
    expect(emptyRun.stdout).toBe("No sessions in the last 2 days.\n");
    expect(emptyRun.stderr).toBe("");
  }, 120_000);

  test("CLI: --agent keeps one agent's sessions, --limit caps the list, and bad flags exit 2", () => {
    const codex = JSON.parse(runCli(["projects", "--agent", "codex", "--json"]));
    expect(codex.total).toBe(2);
    expect(codex.projects.map((p: { folder: string }) => p.folder)).toEqual([shown(BETA), shown(ALPHA)]);
    expect(codex.projects[0]).toEqual({
      folder: shown(BETA),
      sessions: 2,
      prompts: 2,
      filesEdited: 3,
      commands: 0,
      agents: [{ agent: "codex", sessions: 2 }],
      lastActivity: endOf(day1, 12, 5),
    });
    const codexText = runCli(["projects", "--agent", "codex"]);
    expect(codexText.startsWith("Projects with agent sessions in the last 30 days: 2 folders, 3 sessions.\n")).toBe(true);
    expect(codexText).not.toContain(shown(GAMMA));

    // Claude Code only: ALPHA and BETA tie on 2 sessions; ALPHA is newer, then DELTA before GAMMA.
    const claude = JSON.parse(runCli(["projects", "--agent", "claude-code", "--json"]));
    expect(claude.projects.map((p: { folder: string }) => p.folder)).toEqual([shown(ALPHA), shown(BETA), shown(DELTA), shown(GAMMA)]);

    const limited = JSON.parse(runCli(["projects", "--limit", "2", "--json"]));
    expect(limited.total).toBe(4);
    expect(limited.projects.map((p: { folder: string }) => p.folder)).toEqual([shown(BETA), shown(ALPHA)]);
    const limitedText = runCli(["projects", "--limit", "2"]);
    expect(limitedText).toContain("2 more folders not shown (--limit <n>).");
    expect(limitedText).not.toContain(shown(DELTA));

    const tooMany = spawnSync(process.execPath, [CLI, "projects", "--limit", "101"], { env: ENV, encoding: "utf8", cwd: tmp });
    expect(tooMany.status).toBe(2);
    expect(tooMany.stderr).toContain("--limit for projects needs a whole number from 1 to 100.");
    const zero = spawnSync(process.execPath, [CLI, "projects", "--limit", "0"], { env: ENV, encoding: "utf8", cwd: tmp });
    expect(zero.status).toBe(2);
    expect(zero.stderr).toContain("--limit needs a whole number (1 or more).");
    const positional = spawnSync(process.execPath, [CLI, "projects", "some/dir"], { env: ENV, encoding: "utf8", cwd: tmp });
    expect(positional.status).toBe(2);
    expect(positional.stderr).toContain("vibe-atlas: unexpected argument some/dir.");
    const folder = spawnSync(process.execPath, [CLI, "projects", "--folder", "."], { env: ENV, encoding: "utf8", cwd: tmp });
    expect(folder.status).toBe(2);
    expect(folder.stderr).toContain("--folder applies only to search, export, compare, compare-sessions, compare-folders and file-history");
  }, 120_000);
});

describe("projects (MCP)", () => {
  test("the tool is listed and lists the folders on this machine", async () => {
    const keys = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "VIBE_ATLAS_CURSOR_DIR", "GEMINI_CLI_HOME"] as const;
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]])) as Record<(typeof keys)[number], string | undefined>;
    process.env.CLAUDE_CONFIG_DIR = path.join(HOME, ".claude");
    process.env.CODEX_HOME = path.join(HOME, ".codex");
    process.env.VIBE_ATLAS_CURSOR_DIR = path.join(HOME, "no-cursor");
    process.env.GEMINI_CLI_HOME = path.join(HOME, "no-gemini");
    const store = await AtlasStore.create(tmp, { cacheMs: 60_000 });
    const server = createServer({ store, loadUi: async () => "<html></html>" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "projects-test", version: "0.0.0" });
    try {
      await client.connect(clientSide);
      const { tools } = await client.listTools();
      const tool = tools.find((t) => t.name === "projects");
      expect(tool).toBeDefined();
      expect(tool?.annotations?.readOnlyHint).toBe(true);
      expect(tool?.inputSchema.required ?? []).toEqual([]);

      const result = (await client.callTool({ name: "projects", arguments: {} })) as { content: { type: string; text?: string }[]; isError?: boolean };
      expect(result.isError ?? false).toBe(false);
      const text = result.content.map((c) => c.text ?? "").join("\n");
      expect(text).toContain("Projects with agent sessions in the last 30 days: 4 folders, 9 sessions.");
      expect(text).toContain(shown(ALPHA));
      expect(text).toContain(shown(BETA));
      expect(text.indexOf(shown(BETA))).toBeLessThan(text.indexOf(shown(ALPHA)));
      expect(text).not.toContain("secret");
      expect(text).not.toContain("npm test");

      const week = (await client.callTool({ name: "projects", arguments: { days: 7 } })) as { content: { text?: string }[]; isError?: boolean };
      expect(week.isError ?? false).toBe(false);
      const weekText = week.content.map((c) => c.text ?? "").join("\n");
      expect(weekText).toContain("Projects with agent sessions in the last 7 days: 3 folders, 4 sessions.");
      expect(weekText).not.toContain(shown(BETA));

      const codex = (await client.callTool({ name: "projects", arguments: { agent: "codex" } })) as { content: { text?: string }[] };
      expect(codex.content.map((c) => c.text ?? "").join("\n")).toContain("2 folders, 3 sessions.");

      const limited = (await client.callTool({ name: "projects", arguments: { limit: 1 } })) as { content: { text?: string }[] };
      const limitedText = limited.content.map((c) => c.text ?? "").join("\n");
      expect(limitedText.split("\n")[0]).toBe("Projects with agent sessions in the last 30 days: 4 folders, 4 sessions (top 1).");
      expect(limitedText).toContain("3 more folders not shown (--limit <n>).");

      const none = (await client.callTool({ name: "projects", arguments: { days: 2 } })) as { content: { text?: string }[] };
      expect(none.content.map((c) => c.text ?? "").join("\n")).toBe("No sessions in the last 2 days.");

      // Schema validation: days and limit out of range, an unknown agent.
      for (const args of [{ days: 0 }, { days: 36501 }, { limit: 0 }, { limit: 101 }, { agent: "nope" }]) {
        const bad = (await client.callTool({ name: "projects", arguments: args })) as { isError?: boolean };
        expect(bad.isError).toBe(true);
      }
      expect(MIN_PROJECTS_LIMIT).toBe(1);
      expect(MAX_PROJECTS_LIMIT).toBe(100);
    } finally {
      await client.close();
      await server.close();
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  }, 120_000);
});
