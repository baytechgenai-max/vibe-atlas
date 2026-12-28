import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { buildCommands, commandProgram, commandsText, DEFAULT_COMMANDS_DAYS, DEFAULT_COMMANDS_LIMIT, maskCommandLine, MAX_COMMANDS_LIMIT } from "../src/activity-commands.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-commands-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const CMD = path.join(tmp, "cmd");
const EMPTY = path.join(tmp, "empty");
const CONFIG = path.join(tmp, "claude");
const CODEX = path.join(tmp, "codex");
const ENV = { ...process.env, TZ: "UTC", CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX };
for (const dir of [CMD, EMPTY]) fs.mkdirSync(dir, { recursive: true });

// Two UTC days, well away from the window edges: the default 30-day window covers both, a 7-day
// window covers day2 only, and a 2-day window covers none, whatever the machine's timezone or
// the hour the suite runs.
const pad = (n: number) => String(n).padStart(2, "0");
const nowRef = new Date();
const utcDay = (back: number) => new Date(Date.UTC(nowRef.getUTCFullYear(), nowRef.getUTCMonth(), nowRef.getUTCDate() - back));
const day1 = utcDay(10);
const day2 = utcDay(6);
const stamp = (d: Date): string => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const at = (d: Date, h: number, m: number, s = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, s)).toISOString();
const mtime = (d: Date, h: number, m: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, 0));
const HOME_FWD = os.homedir().replace(/\\/g, "/");

let n = 0;
function call(cwd: string, session: string, name: string, input: object, timestamp: string): string[] {
  const id = `toolu_${++n}`;
  const base = { cwd, sessionId: session, timestamp };
  return [
    JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult: {} }),
  ];
}
const prompt = (cwd: string, session: string, text: string, timestamp: string) =>
  JSON.stringify({ type: "user", cwd, sessionId: session, timestamp, message: { role: "user", content: text } });
const bash = (cwd: string, session: string, command: string, timestamp: string) => call(cwd, session, "Bash", { command }, timestamp);

function writeClaude(cwd: string, id: string, lines: string[], mtimeAt: Date): void {
  const folder = path.join(CONFIG, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${id}.jsonl`), lines.join("\n") + "\n");
  fs.utimesSync(path.join(folder, `${id}.jsonl`), mtimeAt, mtimeAt);
}
function writeCodex(id: string, date: Date, lines: string[], mtimeAt: Date): void {
  const folder = path.join(CODEX, "sessions", String(date.getUTCFullYear()), pad(date.getUTCMonth() + 1), pad(date.getUTCDate()));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `rollout-${stamp(date)}T10-00-00-${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, mtimeAt, mtimeAt);
}
const codexHead = (cwd: string, id: string, when: Date, h: number, m: number) => [
  JSON.stringify({ timestamp: at(when, h, m), type: "session_meta", payload: { id, cwd, timestamp: at(when, h, m) } }),
  JSON.stringify({ timestamp: at(when, h, m, 20), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: `secret prompt ${id}` }] } }),
];
const codexCommand = (id: string, when: Date, h: number, m: number, cmd: string) => [
  JSON.stringify({ timestamp: at(when, h, m), type: "response_item", payload: { type: "function_call", call_id: id, name: "exec_command", arguments: JSON.stringify({ cmd }) } }),
  JSON.stringify({ timestamp: at(when, h, m, 4), type: "response_item", payload: { type: "function_call_output", call_id: id, output: "Process exited with code 0\nOutput:\n" } }),
];

// CMD, 3 sessions:
// - Claude 1 (day1, 10:00-10:10): npm test twice, git status, curl with a bearer token.
// - Claude 2 (day2, 11:00-11:05): git status, bun test, npm run build behind an API_KEY assignment.
// - Codex (day2, 12:00-12:05): npm test, ls of a file under the home folder, git log.
writeClaude(
  CMD,
  "cccc1111-claude-c1",
  [
    prompt(CMD, "cccc1111-claude-c1", "secret prompt one", at(day1, 10, 0)),
    ...bash(CMD, "cccc1111-claude-c1", "npm test", at(day1, 10, 1)),
    ...bash(CMD, "cccc1111-claude-c1", "npm test", at(day1, 10, 2)),
    ...bash(CMD, "cccc1111-claude-c1", "git status --short", at(day1, 10, 3)),
    ...bash(CMD, "cccc1111-claude-c1", 'curl -H "Authorization: Bearer sk-abcdef1234567890abcd" https://api.example.com/items', at(day1, 10, 4)),
  ],
  mtime(day1, 10, 10),
);
writeClaude(
  CMD,
  "cccc2222-claude-c2",
  [
    prompt(CMD, "cccc2222-claude-c2", "secret prompt two", at(day2, 11, 0)),
    ...bash(CMD, "cccc2222-claude-c2", "git status --short", at(day2, 11, 1)),
    ...bash(CMD, "cccc2222-claude-c2", "bun test", at(day2, 11, 2)),
    ...bash(CMD, "cccc2222-claude-c2", "API_KEY=sk-live-abcdef1234567890abcd npm run build", at(day2, 11, 3)),
  ],
  mtime(day2, 11, 5),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000011",
  day2,
  [
    ...codexHead(CMD, "019c0000-aaaa-bbbb-cccc-000000000011", day2, 12, 0),
    ...codexCommand("c1", day2, 12, 1, "npm test"),
    ...codexCommand("c2", day2, 12, 2, `ls -la ${HOME_FWD}/notes`),
    ...codexCommand("c3", day2, 12, 3, "git log --oneline -3"),
  ],
  mtime(day2, 12, 5),
);

// Synthetic rows for the pure builder and the text renderer.
const baseRow = { index: 1, modified: 1000, toolCalls: 1, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" as const };
const SYNTH_NOW = new Date(2026, 11, 18, 0, 0).getTime();
const day = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();
const row = (over: Pick<SessionRow, "id" | "agent" | "start" | "end"> & Partial<SessionRow>): SessionRow => ({ ...baseRow, ...over });
function synth(): SessionRow[] {
  return [
    row({ index: 1, id: "r1", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 10), commands: 3, commandLines: ["npm test", "npm test", "git status"] }),
    row({ index: 2, id: "r2", agent: "claude-code", start: day(16, 9, 0), end: day(16, 9, 5), commands: 3, commandLines: ["npm run lint", "git status", "curl https://user:hunter2@example.com/api"] }),
    row({ index: 3, id: "r3", agent: "codex", start: day(17, 10, 0), end: day(17, 10, 5), commands: 3, commandLines: ["bun test", "npm test", "API_KEY=sk-abcdef1234567890abcdef npm run build"] }),
    // Outside the 30-day window (October 1, 2026).
    row({ index: 4, id: "r4", agent: "claude-code", start: new Date(2026, 9, 1, 10, 0).getTime(), end: new Date(2026, 9, 1, 10, 5).getTime(), commands: 1, commandLines: ["npm test"] }),
    row({ index: 5, id: "r5", agent: "cursor", start: day(17, 12, 0), end: day(17, 12, 5), commands: 2, commandLines: ["/Users/me/bin/tool --flag", "TOKEN=abc123 ./run.sh"] }),
  ];
}

describe("commands engine", () => {
  test("groups by program, counts and sessions, ranks by count then name, and reports the window", () => {
    const r = buildCommands(synth(), { now: SYNTH_NOW, home: "/Users/me" });
    expect(Object.keys(r)).toEqual(["windowDays", "from", "to", "agent", "total", "commands"]);
    expect(r.windowDays).toBe(DEFAULT_COMMANDS_DAYS);
    expect(r.windowDays).toBe(30);
    expect(r.from).toBe(SYNTH_NOW - 30 * 86_400_000);
    expect(r.to).toBe(SYNTH_NOW);
    expect(r.agent).toBe("auto");
    // npm 5 (r1 x2, r2 x1, r3 x2), git 2, then count 1 sorted by name: ./run.sh, bun, curl, ~/bin/tool.
    expect(r.total).toBe(11);
    expect(r.commands).toEqual([
      { program: "npm", count: 5, sessions: 3, example: "npm test" },
      { program: "git", count: 2, sessions: 2, example: "git status" },
      { program: "./run.sh", count: 1, sessions: 1, example: "TOKEN=*** ./run.sh" },
      { program: "bun", count: 1, sessions: 1, example: "bun test" },
      { program: "curl", count: 1, sessions: 1, example: "curl https://user:***@example.com/api" },
      { program: "~/bin/tool", count: 1, sessions: 1, example: "~/bin/tool --flag" },
    ]);
    // The October session is outside the window.
    expect(JSON.stringify(r)).not.toContain("/Users/me");
    expect(JSON.stringify(r)).not.toContain("sk-abcdef");
    expect(JSON.stringify(r)).not.toContain("hunter2");
    expect(JSON.stringify(r)).not.toContain("abc123");
  });

  test("the example is the most frequent line for the program (ties: first seen), masked and cut to 90 characters", () => {
    const lines = ["npm run build", "npm run build", "npm test", "npm test", "npm test"];
    const r = buildCommands([row({ id: "a", agent: "claude-code", start: day(17, 9, 0), end: day(17, 9, 5), commandLines: lines })], { now: SYNTH_NOW, home: "/Users/me" });
    expect(r.commands).toEqual([{ program: "npm", count: 5, sessions: 1, example: "npm test" }]);

    const tie = buildCommands([row({ id: "a", agent: "claude-code", start: day(17, 9, 0), end: day(17, 9, 5), commandLines: ["git log", "git status"] })], { now: SYNTH_NOW, home: "/Users/me" });
    expect(tie.commands[0]!.example).toBe("git log");

    const long = `echo ${"a".repeat(120)}`;
    const cut = buildCommands([row({ id: "a", agent: "claude-code", start: day(17, 9, 0), end: day(17, 9, 5), commandLines: [long] })], { now: SYNTH_NOW, home: "/Users/me" });
    expect(cut.commands[0]!.example.length).toBe(90);
    expect(cut.commands[0]!.example.endsWith("…")).toBe(true);
  });

  test("--days keeps only sessions in the period, the same way as stats and files", () => {
    // Dec 16 00:00 onward: r1 (Dec 15) and r4 (Oct 1) are out; r2, r3, r5 are in.
    const two = buildCommands(synth(), { now: SYNTH_NOW, days: 2, home: "/Users/me" });
    expect(two.windowDays).toBe(2);
    expect(two.from).toBe(SYNTH_NOW - 2 * 86_400_000);
    expect(two.total).toBe(8);
    expect(two.commands).toEqual([
      // Three different npm lines, each once: the first seen (r2's) is the example.
      { program: "npm", count: 3, sessions: 2, example: "npm run lint" },
      { program: "./run.sh", count: 1, sessions: 1, example: "TOKEN=*** ./run.sh" },
      { program: "bun", count: 1, sessions: 1, example: "bun test" },
      { program: "curl", count: 1, sessions: 1, example: "curl https://user:***@example.com/api" },
      { program: "git", count: 1, sessions: 1, example: "git status" },
      { program: "~/bin/tool", count: 1, sessions: 1, example: "~/bin/tool --flag" },
    ]);
    // A 1-day window (Dec 17 onward): r3 and r5 only; npm 2, bun 1, ./run.sh 1, ~/bin/tool 1.
    const one = buildCommands(synth(), { now: SYNTH_NOW, days: 1, home: "/Users/me" });
    expect(one.total).toBe(5);
    expect(one.commands.map((c) => c.program)).toEqual(["npm", "./run.sh", "bun", "~/bin/tool"]);
    // An empty window is an empty result, not an error.
    const none = buildCommands(synth(), { now: SYNTH_NOW, days: 0.001, home: "/Users/me" });
    expect(none.total).toBe(0);
    expect(none.commands).toEqual([]);
  });

  test("--agent keeps only that agent's sessions", () => {
    const codex = buildCommands(synth(), { now: SYNTH_NOW, agent: "codex", home: "/Users/me" });
    expect(codex.agent).toBe("codex");
    expect(codex.total).toBe(3);
    expect(codex.commands).toEqual([
      { program: "npm", count: 2, sessions: 1, example: "npm test" },
      { program: "bun", count: 1, sessions: 1, example: "bun test" },
    ]);
    const cursor = buildCommands(synth(), { now: SYNTH_NOW, agent: "cursor", home: "/Users/me" });
    expect(cursor.commands.map((c) => c.program)).toEqual(["./run.sh", "~/bin/tool"]);
    const none = buildCommands(synth(), { now: SYNTH_NOW, agent: "aider", home: "/Users/me" });
    expect(none.total).toBe(0);
    expect(none.commands).toEqual([]);
  });

  test("--limit caps the list (1-100) while total still counts every command", () => {
    const two = buildCommands(synth(), { now: SYNTH_NOW, home: "/Users/me", limit: 2 });
    expect(two.total).toBe(11);
    expect(two.commands.map((c) => c.program)).toEqual(["npm", "git"]);
    expect(buildCommands(synth(), { now: SYNTH_NOW, home: "/Users/me", limit: 1 }).commands.map((c) => c.program)).toEqual(["npm"]);
    // Out-of-range limits are clamped.
    expect(buildCommands(synth(), { now: SYNTH_NOW, home: "/Users/me", limit: 0 }).commands.map((c) => c.program)).toEqual(["npm"]);
    expect(buildCommands(synth(), { now: SYNTH_NOW, home: "/Users/me", limit: 500 }).commands.length).toBe(6);
    expect(MAX_COMMANDS_LIMIT).toBe(100);
    expect(DEFAULT_COMMANDS_LIMIT).toBe(20);
  });

  test("a session counts once per program however many times it ran it; empty lines are skipped", () => {
    const r = buildCommands(
      [
        row({ id: "a", agent: "claude-code", start: day(17, 9, 0), end: day(17, 9, 5), commandLines: ["npm test", "npm run build", "npm ci", "   ", "FOO=bar"] }),
        row({ id: "b", agent: "claude-code", start: day(17, 10, 0), end: day(17, 10, 5), commandLines: ["npm test"] }),
      ],
      { now: SYNTH_NOW, home: "/Users/me" },
    );
    expect(r.total).toBe(4);
    expect(r.commands).toEqual([{ program: "npm", count: 4, sessions: 2, example: "npm test" }]);
  });

  test("commandProgram: the first word, skipping leading NAME=value environment assignments", () => {
    expect(commandProgram("npm test")).toBe("npm");
    expect(commandProgram("  git   status  ")).toBe("git");
    expect(commandProgram("API_KEY=sk-x npm run build")).toBe("npm");
    expect(commandProgram('FOO="a b" BAR=2 bun test')).toBe("bun");
    expect(commandProgram("TOKEN=abc123 ./run.sh")).toBe("./run.sh");
    expect(commandProgram("FOO=bar")).toBeUndefined();
    expect(commandProgram("   ")).toBeUndefined();
  });

  test("commandProgram: a quoted program path is one word (Windows program paths have spaces)", () => {
    expect(commandProgram('"C:\\Program Files\\nodejs\\node.exe" script.js')).toBe("C:\\Program Files\\nodejs\\node.exe");
    expect(commandProgram('"/Applications/My App/bin/tool" --flag')).toBe("/Applications/My App/bin/tool");
    expect(commandProgram("'my tool' serve")).toBe("my tool");
    expect(commandProgram('FOO=1 "C:\\x y\\tool.exe" a')).toBe("C:\\x y\\tool.exe");
    expect(commandProgram('"" x')).toBeUndefined();
    expect(commandProgram('"unclosed path x')).toBe('"unclosed');
  });

  test("maskCommandLine: secrets masked in the whole line, home written ~", () => {
    expect(maskCommandLine(`curl -H 'Authorization: Bearer abcdefgh12345678' /Users/me/x`, "/Users/me")).toBe("curl -H 'Authorization: *** ***' ~/x");
    expect(maskCommandLine("cat /Users/me/notes", "/Users/me")).toBe("cat ~/notes");
    // A deep home folder is 40+ letters and digits across slashes: it must read ~/..., not /***.
    const deep = "/Users/me/Documents/Projects/example-org/example-app-10k-stars";
    expect(maskCommandLine(`cd ${deep}/backend && npm test`, deep)).toBe("cd ~/backend && npm test");
    expect(maskCommandLine(`cat ${deep}/secret.txt`, deep)).toBe("cat ~/secret.txt");
    expect(maskCommandLine("npm   test\n--watch", "/Users/me")).toBe("npm test --watch");
    expect(maskCommandLine("curl https://user:hunter2@example.com/a", "/Users/me")).toBe("curl https://user:***@example.com/a");
    expect(maskCommandLine('"C:\\Users\\ana\\bin\\tool.exe" --flag', "C:\\Users\\ana")).toBe('"~\\bin\\tool.exe" --flag');
    expect(maskCommandLine('"C:/Users/ana/bin/tool.exe" --flag', "/Users/ana")).toBe('"~/bin/tool.exe" --flag');
  });

  test("a row's already-masked command lines (from listSessions) give the same result", () => {
    const masked = [
      row({ id: "a", agent: "claude-code", start: day(17, 9, 0), end: day(17, 9, 5), commandLines: ["API_KEY=*** npm run build", "npm test"] }),
    ];
    const r = buildCommands(masked, { now: SYNTH_NOW, home: "/Users/me" });
    expect(r.commands[0]).toEqual({ program: "npm", count: 2, sessions: 1, example: "API_KEY=*** npm run build" });
  });
});

describe("commands text output", () => {
  test("header, aligned table and notes", () => {
    const r = buildCommands(synth(), { now: SYNTH_NOW, home: "/Users/me" });
    const text = commandsText(r, "alpha");
    expect(text.startsWith("Top commands in alpha in the last 30 days: 11 commands.\n\n  #  program")).toBe(true);
    expect(text).toMatch(/  #\s+program\s+count\s+sessions\s+example\n/);
    expect(text).toMatch(/\n  1\s+npm\s+5\s+3\s+npm test\n/);
    expect(text).toMatch(/\n  2\s+git\s+2\s+2\s+git status\n/);
    expect(text).toMatch(/\n  3\s+\.\/run\.sh\s+1\s+1\s+TOKEN=\*\*\* \.\/run\.sh\n/);
    expect(text).toMatch(/\n  4\s+bun\s+1\s+1\s+bun test\n/);
    expect(text).toMatch(/\n  5\s+curl\s+1\s+1\s+curl https:\/\/user:\*\*\*@example\.com\/api\n/);
    expect(text).toMatch(/\n  6\s+~\/bin\/tool\s+1\s+1\s+~\/bin\/tool --flag\n/);
    expect(text).toContain("Grouped by the command's first word (the program name, after leading NAME=value assignments); ranked by count, then name.");
    expect(text).toContain("Examples are masked: secrets are masked and the home folder is written ~. 6 programs shown.");
    expect(text).not.toContain("/Users/me");
    expect(text).not.toContain("sk-abcdef");
    expect(text).not.toContain("hunter2");
  });

  test("agent filter in the header, one program singular, and the empty message", () => {
    const codex = buildCommands(synth(), { now: SYNTH_NOW, agent: "codex", home: "/Users/me", limit: 1 });
    const text = commandsText(codex, "alpha");
    expect(text.startsWith("Top commands in alpha for Codex in the last 30 days: 3 commands.\n")).toBe(true);
    expect(text).toMatch(/\n  1\s+npm\s+2\s+1\s+npm test\n/);
    expect(text).toContain("1 program shown.");
    expect(text).not.toContain("bun test");

    const none = buildCommands([], { now: SYNTH_NOW, days: 7, home: "/Users/me" });
    expect(commandsText(none, "alpha")).toBe("No commands in the last 7 days.");
    expect(commandsText(buildCommands([], { now: SYNTH_NOW, home: "/Users/me" }))).toBe("No commands in the last 30 days.");
    expect(commandsText(buildCommands([], { now: SYNTH_NOW, days: 1, home: "/Users/me" }))).toBe("No commands in the last 1 days.");
  });
});

describe("commands: CLI", () => {
  const cli = path.join(import.meta.dir, "..", "src", "index.ts");

  test("flags: commands [folder] [--days N] [--agent A] [--limit N] [--json]", () => {
    expect(parseArgs(["commands"], {})).toMatchObject({ command: "commands", days: 30, json: false, live: false });
    expect(parseArgs(["commands", "web", "--days", "7", "--agent", "codex", "--limit", "5", "--json"], {})).toMatchObject({
      command: "commands", dir: "web", days: 7, agent: "codex", limit: 5, json: true, live: false,
    });
    expect(parseArgs(["commands", "--agent", "claude"], {})).toMatchObject({ command: "commands", agent: "claude-code", days: 30 });
    expect(() => parseArgs(["commands", "a", "b"], {})).toThrow("unexpected argument b.");
    expect(() => parseArgs(["commands", "--days", "0"], {})).toThrow("--days needs a whole number of days (1 or more).");
    expect(() => parseArgs(["commands", "--days", "x"], {})).toThrow(UsageError);
    expect(() => parseArgs(["commands", "--limit", "0"], {})).toThrow("--limit needs a whole number (1 or more).");
    expect(() => parseArgs(["commands", "--limit", "101"], {})).toThrow("--limit for commands goes from 1 to 100 (default 20).");
    expect(() => parseArgs(["commands", "--limit", "100"], {})).not.toThrow();
    expect(() => parseArgs(["commands", "--agent", "nope"], {})).toThrow(UsageError);
    expect(() => parseArgs(["commands", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-sessions, compare-folders and file-history (name the folder with --folder <dir>).");
    expect(() => parseArgs(["commands", "--min-agents", "2"], {})).toThrow("--min-agents applies only to overlaps.");
    expect(() => parseArgs(["commands", "--open"], {})).toThrow("--open applies only to recap and sessions.");
    expect(() => parseArgs(["commands", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline, weekly, compare-sessions and import.");
    expect(() => parseArgs(["commands", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["commands", "--all"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["agents", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands, projects and agent-report.");
    expect(HELP).toContain("vibe-atlas commands [folder] [--days N] [--agent A] [--limit N] [--json]");
    expect(HELP).toContain("the shell commands the agents ran most in a folder");
  });

  test("CLI: synthetic folder prints the table and the JSON object", () => {
    const text = execFileSync(process.execPath, [cli, "commands", CMD], { env: ENV, encoding: "utf8" });
    expect(text.startsWith("Top commands in cmd in the last 30 days: 10 commands.\n")).toBe(true);
    expect(text).toMatch(/  #\s+program\s+count\s+sessions\s+example/);
    expect(text).toMatch(/\n  1\s+npm\s+4\s+3\s+npm test\n/);
    expect(text).toMatch(/\n  2\s+git\s+3\s+3\s+git status --short\n/);
    expect(text).toMatch(/\n  3\s+bun\s+1\s+1\s+bun test\n/);
    expect(text).toMatch(/\n  4\s+curl\s+1\s+1\s+curl -H "Authorization: \*\*\* \*\*\*" https:\/\/api\.example\.com\/items\n/);
    expect(text).toMatch(/\n  5\s+ls\s+1\s+1\s+ls -la ~\/notes\n/);
    // Privacy: the secret tokens and their values, the prompt text and the home folder never show.
    expect(text).not.toContain("sk-abcdef");
    expect(text).not.toContain("sk-live");
    expect(text).not.toContain("Authorization: Bearer");
      expect(text).not.toContain("Bearer sk");
    expect(text).not.toContain("secret prompt");
    expect(text).not.toContain(`${HOME_FWD}/notes`);

    const json = JSON.parse(execFileSync(process.execPath, [cli, "commands", CMD, "--json"], { env: ENV, encoding: "utf8" }));
    expect(Object.keys(json)).toEqual(["windowDays", "from", "to", "agent", "total", "commands"]);
    expect(json).toMatchObject({ windowDays: 30, agent: "auto", total: 10 });
    expect(json.to - json.from).toBe(30 * 86_400_000);
    expect(Object.keys(json.commands[0])).toEqual(["program", "count", "sessions", "example"]);
    expect(json.commands).toEqual([
      { program: "npm", count: 4, sessions: 3, example: "npm test" },
      { program: "git", count: 3, sessions: 3, example: "git status --short" },
      { program: "bun", count: 1, sessions: 1, example: "bun test" },
      { program: "curl", count: 1, sessions: 1, example: 'curl -H "Authorization: *** ***" https://api.example.com/items' },
      { program: "ls", count: 1, sessions: 1, example: "ls -la ~/notes" },
    ]);
    expect(JSON.stringify(json)).not.toContain("sk-abcdef");
    expect(JSON.stringify(json)).not.toContain("sk-live");
    expect(JSON.stringify(json)).not.toContain("secret prompt");
    expect(JSON.stringify(json)).not.toContain(HOME_FWD);
  });

  test("CLI: --days, --agent and --limit filter the list", () => {
    // 7 days: only day2's two sessions. git and npm tie on 2; git comes first by name.
    const week = JSON.parse(execFileSync(process.execPath, [cli, "commands", CMD, "--days", "7", "--json"], { env: ENV, encoding: "utf8" }));
    expect(week).toMatchObject({ windowDays: 7, total: 6 });
    expect(week.commands).toEqual([
      { program: "git", count: 2, sessions: 2, example: "git log --oneline -3" },
      { program: "npm", count: 2, sessions: 2, example: "npm test" },
      { program: "bun", count: 1, sessions: 1, example: "bun test" },
      { program: "ls", count: 1, sessions: 1, example: "ls -la ~/notes" },
    ]);
    const weekText = execFileSync(process.execPath, [cli, "commands", CMD, "--days", "7"], { env: ENV, encoding: "utf8" });
    expect(weekText.startsWith("Top commands in cmd in the last 7 days: 6 commands.\n")).toBe(true);
    expect(weekText).not.toContain("curl");

    const claude = JSON.parse(execFileSync(process.execPath, [cli, "commands", CMD, "--agent", "claude-code", "--json"], { env: ENV, encoding: "utf8" }));
    expect(claude).toMatchObject({ agent: "claude-code", total: 7 });
    expect(claude.commands.map((c: { program: string }) => c.program)).toEqual(["npm", "git", "bun", "curl"]);
    const codex = JSON.parse(execFileSync(process.execPath, [cli, "commands", CMD, "--agent", "codex", "--json"], { env: ENV, encoding: "utf8" }));
    expect(codex).toMatchObject({ agent: "codex", total: 3 });
    expect(codex.commands.map((c: { program: string }) => c.program)).toEqual(["git", "ls", "npm"]);
    const codexText = execFileSync(process.execPath, [cli, "commands", CMD, "--agent", "codex"], { env: ENV, encoding: "utf8" });
    expect(codexText.startsWith("Top commands in cmd for Codex in the last 30 days: 3 commands.\n")).toBe(true);

    const limited = JSON.parse(execFileSync(process.execPath, [cli, "commands", CMD, "--limit", "2", "--json"], { env: ENV, encoding: "utf8" }));
    expect(limited.total).toBe(10);
    expect(limited.commands.map((c: { program: string }) => c.program)).toEqual(["npm", "git"]);
    const limitedText = execFileSync(process.execPath, [cli, "commands", CMD, "--limit", "1"], { env: ENV, encoding: "utf8" });
    expect(limitedText).toContain("1 program shown.");
    expect(limitedText).not.toContain("git status");
  }, 30_000); // five or more CLI spawns: 5 s is not enough under load

  test("CLI: empty windows and folders print the empty message and exit 0", () => {
    const emptyFolder = spawnSync(process.execPath, [cli, "commands", EMPTY], { env: ENV, encoding: "utf8" });
    expect(emptyFolder.status).toBe(0);
    expect(emptyFolder.stdout).toBe("No commands in the last 30 days.\n");
    const emptyJson = JSON.parse(execFileSync(process.execPath, [cli, "commands", EMPTY, "--json"], { env: ENV, encoding: "utf8" }));
    expect(emptyJson).toMatchObject({ windowDays: 30, agent: "auto", total: 0, commands: [] });

    const short = spawnSync(process.execPath, [cli, "commands", CMD, "--days", "2"], { env: ENV, encoding: "utf8" });
    expect(short.status).toBe(0);
    expect(short.stdout).toBe("No commands in the last 2 days.\n");
    const shortJson = JSON.parse(execFileSync(process.execPath, [cli, "commands", CMD, "--days", "2", "--json"], { env: ENV, encoding: "utf8" }));
    expect(shortJson).toMatchObject({ windowDays: 2, total: 0, commands: [] });

    // A missing folder is refused before anything is read.
    const missing = spawnSync(process.execPath, [cli, "commands", path.join(tmp, "nope")], { env: ENV, encoding: "utf8" });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("Directory not found");
  }, 30_000); // five or more CLI spawns: 5 s is not enough under load
});

describe("top_commands (MCP)", () => {
  test("the tool is listed and ranks the folder's commands", async () => {
    const previousClaude = process.env.CLAUDE_CONFIG_DIR;
    const previousCodex = process.env.CODEX_HOME;
    process.env.CLAUDE_CONFIG_DIR = CONFIG;
    process.env.CODEX_HOME = CODEX;
    const store = await AtlasStore.create(tmp, { cacheMs: 60_000 });
    const server = createServer({ store, loadUi: async () => "<html></html>" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "top-commands-test", version: "0.0.0" });
    try {
      await client.connect(clientSide);
      const { tools } = await client.listTools();
      const tool = tools.find((t) => t.name === "top_commands");
      expect(tool).toBeDefined();
      expect(tool?.annotations?.readOnlyHint).toBe(true);

      const result = (await client.callTool({ name: "top_commands", arguments: { path: "cmd" } })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      expect(result.isError ?? false).toBe(false);
      const text = result.content.map((c) => c.text ?? "").join("\n");
      expect(text.startsWith("Top commands in cmd in the last 30 days: 10 commands.\n")).toBe(true);
      expect(text).toMatch(/\n  1\s+npm\s+4\s+3\s+npm test\n/);
      expect(text).toMatch(/\n  2\s+git\s+3\s+3\s+git status --short\n/);
      expect(text).toMatch(/\n  5\s+ls\s+1\s+1\s+ls -la ~\/notes\n/);
      expect(text).not.toContain("sk-abcdef");
      expect(text).not.toContain("sk-live");
      expect(text).not.toContain("Authorization: Bearer");
      expect(text).not.toContain("Bearer sk");
      expect(text).not.toContain("secret prompt");

      // Absolute path inside the root, 7 days, Codex only.
      const codex = (await client.callTool({ name: "top_commands", arguments: { path: CMD, days: 7, agent: "codex" } })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      expect(codex.isError ?? false).toBe(false);
      const codexText = codex.content.map((c) => c.text ?? "").join("\n");
      expect(codexText.startsWith("Top commands in cmd for Codex in the last 7 days: 3 commands.\n")).toBe(true);
      expect(codexText).toMatch(/\n  1\s+git\s+1\s+1\s+git log --oneline -3\n/);
      expect(codexText).toMatch(/\n  2\s+ls\s+1\s+1\s+ls -la ~\/notes\n/);
      expect(codexText).toMatch(/\n  3\s+npm\s+1\s+1\s+npm test\n/);

      const one = (await client.callTool({ name: "top_commands", arguments: { path: "cmd", limit: 1 } })) as { content: { text?: string }[] };
      const oneText = one.content.map((c) => c.text ?? "").join("\n");
      expect(oneText).toContain("1 program shown.");
      expect(oneText).toMatch(/\n  1\s+npm\s+4\s+3\s+npm test\n/);
      expect(oneText).not.toContain("git status");

      const empty = (await client.callTool({ name: "top_commands", arguments: { path: "cmd", days: 2 } })) as { content: { text?: string }[] };
      expect(empty.content.map((c) => c.text ?? "").join("\n")).toBe("No commands in the last 2 days.");

      // A folder that does not exist is an error for the tool.
      const missing = (await client.callTool({ name: "top_commands", arguments: { path: "nope" } })) as { isError?: boolean; content: { text?: string }[] };
      expect(missing.isError).toBe(true);
      expect(missing.content.map((c) => c.text ?? "").join("\n")).toContain("Directory not found");

      // Schema validation: days and limit out of range are refused.
      const badDays = (await client.callTool({ name: "top_commands", arguments: { path: "cmd", days: 0 } })) as { isError?: boolean };
      expect(badDays.isError).toBe(true);
      const badLimitLow = (await client.callTool({ name: "top_commands", arguments: { path: "cmd", limit: 0 } })) as { isError?: boolean };
      expect(badLimitLow.isError).toBe(true);
      const badLimitHigh = (await client.callTool({ name: "top_commands", arguments: { path: "cmd", limit: 101 } })) as { isError?: boolean };
      expect(badLimitHigh.isError).toBe(true);
      const badAgent = (await client.callTool({ name: "top_commands", arguments: { path: "cmd", agent: "nope" } })) as { isError?: boolean };
      expect(badAgent.isError).toBe(true);
    } finally {
      await client.close();
      await server.close();
      if (previousClaude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previousClaude;
      if (previousCodex === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previousCodex;
    }
  });
});
