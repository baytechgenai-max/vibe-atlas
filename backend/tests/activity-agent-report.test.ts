import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  agentReportText,
  buildAgentReport,
  DEFAULT_AGENT_REPORT_LIMIT,
  MAX_AGENT_REPORT_LIMIT,
} from "../src/activity-agent-report.ts";
import { resolveReportAgent, validAgentNames } from "../src/activity-compare-agents.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-agent-report-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const PROJECT = path.join(tmp, "proj");
const EMPTY = path.join(tmp, "empty");
// The CLI shows a folder under the home folder as ~ (on Windows the temp dir is under it).
const HOME_DIR = os.homedir().replace(/[\\/]+$/, "");
const shown = (p: string) => (p === HOME_DIR ? "~" : p.startsWith(HOME_DIR + path.sep) ? "~" + p.slice(HOME_DIR.length) : p);
// showHome (the "Folder not found" / "Not a folder" errors) writes every path with forward slashes.
const shownHome = (p: string) => shown(p).replace(/\\/g, "/");
const CONFIG = path.join(tmp, "claude");
const CODEX = path.join(tmp, "codex");
const ENV = { ...process.env, TZ: "UTC", CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX };
for (const dir of [PROJECT, EMPTY]) fs.mkdirSync(dir, { recursive: true });

// Three UTC days, well away from the window edges: a 7-day window covers day2 and day3 only, a
// 2-day window covers none, whatever the machine's timezone or the hour the suite runs. The old
// session (40 days back) is left out by --days 7 and kept by the all-time default.
const pad = (n: number) => String(n).padStart(2, "0");
const nowRef = new Date();
const utcDay = (back: number) => new Date(Date.UTC(nowRef.getUTCFullYear(), nowRef.getUTCMonth(), nowRef.getUTCDate() - back));
const day1 = utcDay(10);
const day2 = utcDay(6);
const day3 = utcDay(5);
const oldDay = utcDay(40);
const stamp = (d: Date): string => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const at = (d: Date, h: number, m: number, s = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, s)).toISOString();
const mtime = (d: Date, h: number, m: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, 0));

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
const bash = (cwd: string, session: string, command: string, timestamp: string) => call(cwd, session, "Bash", { command }, timestamp, {});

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

// PROJECT, 4 sessions:
// - Claude c1 (day1, 10:02-10:10): 1 prompt; edits src/a.ts twice and README.md; runs npm test,
//   git push --force, a curl with a bearer token, and rm -rf under a /Users/me path.
// - Claude c2 (day3, 16:02-16:05): 1 prompt; edits src/a.ts; runs npm test, npm run build, sudo
//   and a tool under /Users/me/bin.
// - Claude c-old (40 days ago): 1 prompt; edits old.ts; runs npm test; rm -rf as root.
// - Codex x1 (day2, 12:00-12:05): 1 prompt; patches src/shared.ts; runs npm test and ls.
writeClaude(
  PROJECT,
  "aaaa1111-claude-c1",
  [
    prompt(PROJECT, "aaaa1111-claude-c1", "secret prompt one", at(day1, 10, 0)),
    ...call(PROJECT, "aaaa1111-claude-c1", "Edit", { file_path: path.join(PROJECT, "src/a.ts") }, at(day1, 10, 1), patch(2, 1)),
    ...call(PROJECT, "aaaa1111-claude-c1", "Edit", { file_path: path.join(PROJECT, "src/a.ts") }, at(day1, 10, 2), patch(1, 0)),
    ...call(PROJECT, "aaaa1111-claude-c1", "Edit", { file_path: path.join(PROJECT, "README.md") }, at(day1, 10, 3), patch(1, 0)),
    ...bash(PROJECT, "aaaa1111-claude-c1", "npm test", at(day1, 10, 4)),
    ...bash(PROJECT, "aaaa1111-claude-c1", "git push --force origin main", at(day1, 10, 5)),
    ...bash(PROJECT, "aaaa1111-claude-c1", 'curl -H "Authorization: Bearer sk-abcdef1234567890abcd" https://api.example.com/x', at(day1, 10, 6)),
    ...bash(PROJECT, "aaaa1111-claude-c1", "rm -rf /Users/me/scratch/build", at(day1, 10, 7)),
  ],
  mtime(day1, 10, 10),
);
writeClaude(
  PROJECT,
  "aaaa2222-claude-c2",
  [
    prompt(PROJECT, "aaaa2222-claude-c2", "secret prompt two", at(day3, 16, 0)),
    ...call(PROJECT, "aaaa2222-claude-c2", "Edit", { file_path: path.join(PROJECT, "src/a.ts") }, at(day3, 16, 1), patch(1, 0)),
    ...bash(PROJECT, "aaaa2222-claude-c2", "npm test", at(day3, 16, 2)),
    ...bash(PROJECT, "aaaa2222-claude-c2", "npm run build", at(day3, 16, 3)),
    ...bash(PROJECT, "aaaa2222-claude-c2", "sudo apt-get update", at(day3, 16, 4)),
    ...bash(PROJECT, "aaaa2222-claude-c2", "/Users/me/bin/tool --flag", at(day3, 16, 5)),
  ],
  mtime(day3, 16, 5),
);
writeClaude(
  PROJECT,
  "aaaa3333-claude-old",
  [
    prompt(PROJECT, "aaaa3333-claude-old", "secret prompt old", at(oldDay, 9, 0)),
    ...call(PROJECT, "aaaa3333-claude-old", "Edit", { file_path: path.join(PROJECT, "old.ts") }, at(oldDay, 9, 1), patch(1, 0)),
    ...bash(PROJECT, "aaaa3333-claude-old", "npm test", at(oldDay, 9, 2)),
    ...bash(PROJECT, "aaaa3333-claude-old", "sudo rm -rf build", at(oldDay, 9, 3)),
  ],
  mtime(oldDay, 9, 5),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-0000000000aa",
  day2,
  [
    ...codexHead(PROJECT, "019c0000-aaaa-bbbb-cccc-0000000000aa", day2, 12, 0),
    JSON.stringify({
      timestamp: at(day2, 12, 1),
      type: "response_item",
      payload: { type: "custom_tool_call", call_id: "p1", name: "apply_patch", input: "*** Begin Patch\n*** Update File: src/shared.ts\n@@\n-a\n+b\n*** End Patch" },
    }),
    JSON.stringify({ timestamp: at(day2, 12, 1, 30), type: "response_item", payload: { type: "custom_tool_call_output", call_id: "p1", output: "Success" } }),
    ...codexCommand("c1", day2, 12, 2, "npm test"),
    ...codexCommand("c2", day2, 12, 3, "ls -la /Users/me/notes"),
  ],
  mtime(day2, 12, 5),
);

// Synthetic rows for the pure builder and the text renderer.
const baseRow = { index: 1, modified: 1000, toolCalls: 1, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" as const };
const SYNTH_NOW = new Date(2026, 11, 18, 0, 0).getTime();
const day = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();
const fileEdits = (...items: (string | [string, number])[]) =>
  items.map((it) => {
    const [p, edits] = typeof it === "string" ? [it, 1] : it;
    return { path: p, edits: edits!, added: 1, removed: 0, created: false, deleted: false, test: false };
  });
const row = (over: Pick<SessionRow, "id" | "agent" | "start" | "end"> & Partial<SessionRow>): SessionRow => ({ ...baseRow, ...over });
function synthRows(): SessionRow[] {
  return [
    // Claude Code: 2 sessions in the 30-day window, 1 old one in October.
    row({
      index: 1,
      id: "c1",
      agent: "claude-code",
      start: day(15, 10, 0),
      end: day(15, 10, 10),
      prompts: 2,
      commands: 4,
      fileEdits: fileEdits(["src/a.ts", 2], "README.md"),
      commandLines: ["npm test", "npm test", "git status", "/Users/me/bin/tool --flag"],
      riskyCommands: [
        { command: "git push --force origin main", reason: "force push" },
        { command: "git push --force origin main", reason: "force push" },
        { command: "rm -rf /Users/me/scratch/build", reason: "deletes recursively" },
      ],
    }),
    row({
      index: 2,
      id: "c2",
      agent: "claude-code",
      start: day(16, 9, 0),
      end: day(16, 9, 20),
      prompts: 1,
      commands: 2,
      fileEdits: fileEdits("src\\a.ts", "lib/only-a.ts"),
      commandLines: ["npm run build", "git push --force origin main"],
      riskyCommands: [{ command: "git push --force origin main", reason: "force push" }],
    }),
    row({
      index: 3,
      id: "c-old",
      agent: "claude-code",
      start: new Date(2026, 9, 1, 10, 0).getTime(),
      end: new Date(2026, 9, 1, 10, 5).getTime(),
      prompts: 5,
      commands: 1,
      fileEdits: fileEdits("old.ts"),
      commandLines: ["npm test"],
      riskyCommands: [{ command: "sudo rm -rf /", reason: "deletes recursively" }],
    }),
    // Codex: 1 session, no risky commands.
    row({
      index: 4,
      id: "x1",
      agent: "codex",
      start: day(15, 14, 0),
      end: day(15, 14, 6),
      prompts: 1,
      commands: 2,
      fileEdits: fileEdits("src/a.ts", "src/shared.ts"),
      commandLines: ["npm test", "ls -la /Users/me"],
    }),
    // Cursor: its reader does not count prompts, so prompts is null.
    row({
      index: 5,
      id: "u1",
      agent: "cursor",
      start: day(17, 12, 0),
      end: day(17, 12, 5),
      commands: 1,
      fileEdits: fileEdits("src/only-cursor.ts"),
      commandLines: ["pytest"],
    }),
  ];
}
const SYNTH_ROOT = "/Users/me/projects/alpha";
const SYNTH_ROWS = synthRows();

describe("agent-report engine", () => {
  test("all time: one agent's sessions, active days, prompts, files, commands, risky commands and first/last activity", () => {
    const r = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "claude-code", { now: SYNTH_NOW, home: "/Users/me" });
    expect(Object.keys(r).sort()).toEqual([
      "activeDays", "agent", "commands", "filesEdited", "firstActivity", "from", "label", "lastActivity",
      "limit", "ms", "prompts", "riskyCommands", "riskyTotal", "root", "sessions", "to", "topCommands",
      "topFiles", "windowDays",
    ]);
    expect(r.root).toBe("~/projects/alpha");
    expect(r.agent).toBe("claude-code");
    expect(r.label).toBe("Claude Code");
    expect(r.windowDays).toBeNull();
    expect(r.from).toBeNull();
    expect(r.to).toBe(SYNTH_NOW);
    expect(r.sessions).toBe(3);
    expect(r.activeDays).toBe(3);
    expect(r.prompts).toBe(8);
    expect(r.filesEdited).toBe(4);
    expect(r.commands).toBe(7);
    expect(r.firstActivity).toBe(new Date(2026, 9, 1, 10, 0).getTime());
    expect(r.lastActivity).toBe(day(16, 9, 20));
    expect(r.limit).toBe(DEFAULT_AGENT_REPORT_LIMIT);
    // Sessions first, then edits, then path: a.ts (2 sessions, 3 edits), README.md, lib/only-a.ts, old.ts.
    expect(r.topFiles).toEqual([
      { path: "src/a.ts", sessions: 2, edits: 3 },
      { path: "README.md", sessions: 1, edits: 1 },
      { path: "lib/only-a.ts", sessions: 1, edits: 1 },
      { path: "old.ts", sessions: 1, edits: 1 },
    ]);
    // npm: "npm test" x3 (c1 twice, c-old once) and "npm run build" x1 (c2), 3 sessions; git: 2 lines, 2 sessions.
    expect(r.topCommands).toEqual([
      { program: "npm", count: 4, sessions: 3, example: "npm test" },
      { program: "git", count: 2, sessions: 2, example: "git status" },
      { program: "~/bin/tool", count: 1, sessions: 1, example: "~/bin/tool --flag" },
    ]);
    // force push: 3 runs in 2 sessions; the two rm -rf commands differ, so they are two rows.
    expect(r.riskyTotal).toBe(3);
    expect(r.riskyCommands).toEqual([
      { command: "git push --force origin main", reason: "force push", count: 3, sessions: 2 },
      { command: "rm -rf ~/scratch/build", reason: "deletes recursively", count: 1, sessions: 1 },
      { command: "sudo rm -rf /", reason: "deletes recursively", count: 1, sessions: 1 },
    ]);
    // Other agents' sessions are left out; paths scrubbed (home ~, secrets masked).
    const text = JSON.stringify(r);
    expect(text).not.toContain("/Users/me");
    expect(text).not.toContain("src\\a.ts");
    expect(text).not.toContain("src/shared.ts");
    expect(text).not.toContain("pytest");
  });

  test("--days keeps only sessions in the period, for every count and list", () => {
    const r = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "claude-code", { now: SYNTH_NOW, days: 30, home: "/Users/me" });
    expect(r.windowDays).toBe(30);
    expect(r.from).toBe(SYNTH_NOW - 30 * 86_400_000);
    expect(r.to).toBe(SYNTH_NOW);
    expect(r.sessions).toBe(2);
    expect(r.activeDays).toBe(2);
    expect(r.prompts).toBe(3);
    expect(r.filesEdited).toBe(3);
    expect(r.commands).toBe(6);
    expect(r.firstActivity).toBe(day(15, 10, 0));
    expect(r.lastActivity).toBe(day(16, 9, 20));
    expect(r.topFiles).toEqual([
      { path: "src/a.ts", sessions: 2, edits: 3 },
      { path: "README.md", sessions: 1, edits: 1 },
      { path: "lib/only-a.ts", sessions: 1, edits: 1 },
    ]);
    expect(r.topCommands).toEqual([
      { program: "npm", count: 3, sessions: 2, example: "npm test" },
      { program: "git", count: 2, sessions: 2, example: "git status" },
      { program: "~/bin/tool", count: 1, sessions: 1, example: "~/bin/tool --flag" },
    ]);
    expect(r.riskyTotal).toBe(2);
    expect(r.riskyCommands).toEqual([
      { command: "git push --force origin main", reason: "force push", count: 3, sessions: 2 },
      { command: "rm -rf ~/scratch/build", reason: "deletes recursively", count: 1, sessions: 1 },
    ]);

    // A 1-day window (Dec 17 onward) keeps no Claude Code session.
    const none = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "claude-code", { now: SYNTH_NOW, days: 1, home: "/Users/me" });
    expect(none.sessions).toBe(0);
    expect(none.prompts).toBeNull();
    expect(none.filesEdited).toBe(0);
    expect(none.commands).toBe(0);
    expect(none.firstActivity).toBeNull();
    expect(none.lastActivity).toBeNull();
    expect(none.topFiles).toEqual([]);
    expect(none.topCommands).toEqual([]);
    expect(none.riskyCommands).toEqual([]);
    expect(none.riskyTotal).toBe(0);
    expect(none.windowDays).toBe(1);
  });

  test("--limit caps each list, while filesEdited, commands and riskyTotal still count everything", () => {
    const r = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "claude-code", { now: SYNTH_NOW, days: 30, home: "/Users/me", limit: 1 });
    expect(r.limit).toBe(1);
    expect(r.filesEdited).toBe(3);
    expect(r.topFiles).toEqual([{ path: "src/a.ts", sessions: 2, edits: 3 }]);
    expect(r.commands).toBe(6);
    expect(r.topCommands).toEqual([{ program: "npm", count: 3, sessions: 2, example: "npm test" }]);
    expect(r.riskyTotal).toBe(2);
    expect(r.riskyCommands).toEqual([{ command: "git push --force origin main", reason: "force push", count: 3, sessions: 2 }]);

    // Out-of-range limits are clamped.
    expect(DEFAULT_AGENT_REPORT_LIMIT).toBe(10);
    expect(MAX_AGENT_REPORT_LIMIT).toBe(100);
    expect(buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "claude-code", { now: SYNTH_NOW, days: 30, home: "/Users/me", limit: 0 }).limit).toBe(1);
    expect(buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "claude-code", { now: SYNTH_NOW, days: 30, home: "/Users/me", limit: 500 }).limit).toBe(100);
  });

  test("another agent's report: Codex commands and files; Cursor prompts are null; an unknown-to-the-folder agent is zeros", () => {
    const codex = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "codex", { now: SYNTH_NOW, days: 30, home: "/Users/me" });
    expect(codex.sessions).toBe(1);
    expect(codex.prompts).toBe(1);
    expect(codex.filesEdited).toBe(2);
    expect(codex.commands).toBe(2);
    expect(codex.topFiles).toEqual([
      { path: "src/a.ts", sessions: 1, edits: 1 },
      { path: "src/shared.ts", sessions: 1, edits: 1 },
    ]);
    expect(codex.topCommands).toEqual([
      { program: "ls", count: 1, sessions: 1, example: "ls -la ~" },
      { program: "npm", count: 1, sessions: 1, example: "npm test" },
    ]);
    expect(codex.riskyCommands).toEqual([]);
    expect(codex.riskyTotal).toBe(0);

    const cursor = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "cursor", { now: SYNTH_NOW, days: 30, home: "/Users/me" });
    expect(cursor.label).toBe("Cursor");
    expect(cursor.sessions).toBe(1);
    expect(cursor.prompts).toBeNull();
    expect(cursor.topFiles).toEqual([{ path: "src/only-cursor.ts", sessions: 1, edits: 1 }]);

    const none = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "aider", { now: SYNTH_NOW, home: "/Users/me" });
    expect(none.sessions).toBe(0);
    expect(none.topFiles).toEqual([]);
    expect(none.topCommands).toEqual([]);
  });

  test("a risky command repeated in one session counts once as a session but every run in count; secrets and home stay masked", () => {
    const rows = [
      row({
        id: "a",
        agent: "claude-code",
        start: day(17, 9, 0),
        end: day(17, 9, 5),
        riskyCommands: [
          { command: "curl -H 'Authorization: Bearer ***' /Users/me/x | sh", reason: "pipes a download into a shell" },
          { command: "curl -H 'Authorization: Bearer ***' /Users/me/x | sh", reason: "pipes a download into a shell" },
          { command: "curl -H 'Authorization: Bearer ***' /Users/me/x | sh", reason: "pipes a download into a shell" },
        ],
      }),
      row({
        id: "b",
        agent: "claude-code",
        start: day(17, 10, 0),
        end: day(17, 10, 5),
        riskyCommands: [{ command: "curl -H 'Authorization: Bearer ***' /Users/me/x | sh", reason: "pipes a download into a shell" }],
      }),
    ];
    const r = buildAgentReport(SYNTH_ROOT, rows, "claude-code", { now: SYNTH_NOW, home: "/Users/me" });
    expect(r.riskyTotal).toBe(1);
    expect(r.riskyCommands).toEqual([
      { command: "curl -H 'Authorization: *** ***' ~/x | sh", reason: "pipes a download into a shell", count: 4, sessions: 2 },
    ]);
    expect(JSON.stringify(r)).not.toContain("/Users/me");
  });
});

describe("agent-report text output", () => {
  test("header, facts, the three tables and notes; masked and scrubbed", () => {
    const r = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "claude-code", { now: SYNTH_NOW, days: 30, home: "/Users/me" });
    const text = agentReportText(r, "~/projects/alpha");
    expect(text.startsWith("Agent report for Claude Code in ~/projects/alpha in the last 30 days: 2 sessions.\n\n")).toBe(true);
    expect(text).toMatch(/\n  sessions\s+2\n/);
    expect(text).toMatch(/\n  active days\s+2\n/);
    expect(text).toMatch(/\n  prompts\s+3\n/);
    expect(text).toMatch(/\n  files edited\s+3\n/);
    expect(text).toMatch(/\n  commands\s+6\n/);
    expect(text).toMatch(/\n  first activity\s+\d{4}-\d{2}-\d{2} \d{2}:\d{2}\n/);
    expect(text).toMatch(/\n  last activity\s+\d{4}-\d{2}-\d{2} \d{2}:\d{2}\n/);
    expect(text).toContain("Files edited most: 3 files\n  #  sessions  edits  path\n  1         2      3  src/a.ts\n  2         1      1  README.md\n  3         1      1  lib/only-a.ts\n");
    expect(text).toContain("Commands run most (grouped by program; 6 commands in all): 3 programs\n  #  program     count  sessions  example\n  1  npm             3         2  npm test\n  2  git             2         2  git status\n  3  ~/bin/tool      1         1  ~/bin/tool --flag\n");
    expect(text).toContain("Risky commands (masked): 2\n  #  count  sessions  command                       reason\n  1      3         2  git push --force origin main  force push\n  2      1         1  rm -rf ~/scratch/build        deletes recursively\n");
    expect(text).toContain("Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).");
    expect(text).toContain("Commands are grouped by their first word (the program name, after leading NAME=value assignments); ranked by count, then name.");
    expect(text).toContain("Examples and risky commands are masked: secrets are masked and the home folder is written ~.");
    expect(text).not.toContain("/Users/me");
    expect(text).not.toContain("secret prompt");
  });

  test("all time, --limit notes, none rows, prompts dash and the empty messages", () => {
    const all = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "claude-code", { now: SYNTH_NOW, home: "/Users/me" });
    const text = agentReportText(all, "alpha");
    expect(text.startsWith("Agent report for Claude Code in alpha: 3 sessions.\n\n")).toBe(true);
    expect(text).toContain("Files edited most: 4 files");

    const lim = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "claude-code", { now: SYNTH_NOW, days: 30, home: "/Users/me", limit: 1 });
    const limText = agentReportText(lim, "alpha");
    expect(limText).toContain("Files edited most (top 1 of 3): 1 file\n");
    expect(limText).toContain("Commands run most (grouped by program; 6 commands in all): 1 program\n");
    expect(limText).toContain("Risky commands (masked): 2 (top 1 shown)\n");

    const cursor = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "cursor", { now: SYNTH_NOW, days: 30, home: "/Users/me" });
    const cursorText = agentReportText(cursor, "alpha");
    expect(cursorText).toMatch(/\n  prompts\s+-\n/);
    expect(cursorText).toContain("Risky commands (masked): 0\n  none\n");

    const none = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "aider", { now: SYNTH_NOW, home: "/Users/me" });
    expect(agentReportText(none, "~/projects/alpha")).toBe("No Aider sessions found in ~/projects/alpha.");
    const noneWindow = buildAgentReport(SYNTH_ROOT, SYNTH_ROWS, "claude-code", { now: SYNTH_NOW, days: 1, home: "/Users/me" });
    expect(agentReportText(noneWindow, "~/projects/alpha")).toBe("No Claude Code sessions found in ~/projects/alpha in the last 1 day.");
  });
});

describe("resolveReportAgent", () => {
  test("ids and names, any case; unknown lists the valid ones; auto is refused", () => {
    expect(resolveReportAgent("claude-code")).toBe("claude-code");
    expect(resolveReportAgent("Claude Code")).toBe("claude-code");
    expect(resolveReportAgent("  codex ")).toBe("codex");
    expect(resolveReportAgent("CODEX")).toBe("codex");
    expect(resolveReportAgent("Factory Droid CLI")).toBe("droid");
    let message = "";
    try {
      resolveReportAgent("nope");
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('Unknown agent "nope". Choose an agent id (or a name like "Claude Code"): ');
    expect(message).toContain(validAgentNames());
    expect(() => resolveReportAgent("auto")).toThrow('"auto" means every agent, not one. Choose an agent id');
    expect(() => resolveReportAgent("")).toThrow('Unknown agent "".');
  });
});

describe("agent-report: CLI", () => {
  const cli = path.join(import.meta.dir, "..", "src", "index.ts");

  test("flags: agent-report <agent> [folder] [--days N] [--limit N] [--json]", () => {
    expect(parseArgs(["agent-report", "claude-code"], {})).toMatchObject({ command: "agent-report", agentReport: "claude-code", json: false, live: false });
    expect(parseArgs(["agent-report", "claude-code"], {}).days).toBeUndefined();
    expect(parseArgs(["agent-report", "codex", "web", "--days", "7", "--limit", "5", "--json"], {})).toMatchObject({
      command: "agent-report", agentReport: "codex", dir: "web", days: 7, limit: 5, json: true, live: false,
    });
    expect(parseArgs(["agent-report", "claude-code", "--limit", "100"], {})).toMatchObject({ limit: 100 });
    expect(() => parseArgs(["agent-report"], {})).toThrow("agent-report needs an agent: vibe-atlas agent-report <agent> [folder] [--days N] [--limit N] [--json].");
    expect(() => parseArgs(["agent-report", " "], {})).toThrow(UsageError);
    expect(() => parseArgs(["agent-report", "claude-code", "proj", "extra"], {})).toThrow("unexpected argument extra.");
    expect(() => parseArgs(["agent-report", "claude-code", "--days", "0"], {})).toThrow("--days needs a whole number of days (1 or more).");
    expect(() => parseArgs(["agent-report", "claude-code", "--days", "x"], {})).toThrow(UsageError);
    expect(() => parseArgs(["agent-report", "claude-code", "--limit", "0"], {})).toThrow("--limit needs a whole number (1 or more).");
    expect(() => parseArgs(["agent-report", "claude-code", "--limit", "101"], {})).toThrow("--limit for agent-report needs a whole number from 1 to 100 (default 10).");
    expect(() => parseArgs(["agent-report", "claude-code", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
    expect(() => parseArgs(["agent-report", "claude-code", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-sessions, compare-folders and file-history (name the folder with --folder <dir>).");
    expect(() => parseArgs(["agent-report", "claude-code", "--min-agents", "2"], {})).toThrow("--min-agents applies only to overlaps.");
    expect(() => parseArgs(["agent-report", "claude-code", "--open"], {})).toThrow("--open applies only to recap and sessions.");
    expect(() => parseArgs(["agent-report", "claude-code", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline, weekly, compare-sessions and import.");
    expect(() => parseArgs(["agent-report", "claude-code", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["agents", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands, projects and agent-report.");
    expect(HELP).toContain("vibe-atlas agent-report <agent> [folder] [--days N] [--limit N] [--json]");
    expect(HELP).toContain("one agent's habits in a folder");
  });

  test("CLI: a synthetic folder prints the report and the JSON object, masked", () => {
    const text = execFileSync(process.execPath, [cli, "agent-report", "claude-code", PROJECT], { env: ENV, encoding: "utf8" });
    expect(text.startsWith(`Agent report for Claude Code in ${shown(PROJECT)}: 3 sessions.\n\n`)).toBe(true);
    expect(text).toMatch(/\n  sessions\s+3\n/);
    expect(text).toMatch(/\n  active days\s+3\n/);
    expect(text).toMatch(/\n  prompts\s+3\n/);
    expect(text).toMatch(/\n  files edited\s+3\n/);
    expect(text).toMatch(/\n  commands\s+10\n/);
    expect(text).toContain("  1         2      3  src/a.ts\n  2         1      1  README.md\n  3         1      1  old.ts\n");
    expect(text).toContain("  1  npm             4         3  npm test\n  2  sudo            2         2  sudo apt-get update\n  3  curl            1         1  curl -H \"Authorization: *** ***\" https://api.example.com/x\n  4  git             1         1  git push --force origin main\n  5  rm              1         1  rm -rf ~/scratch/build\n  6  ~/bin/tool      1         1  ~/bin/tool --flag\n");
    expect(text).toContain("Risky commands (masked): 4\n");
    expect(text).toMatch(/  1\s+1\s+1  rm -rf ~\/scratch\/build\s+deletes recursively\n/);
    expect(text).toMatch(/git push --force origin main\s+force push\n/);
    expect(text).toMatch(/sudo apt-get update\s+runs as root\n/);
    expect(text).toMatch(/sudo rm -rf build\s+deletes recursively\n/);
    expect(text).not.toContain("/Users/me");
    expect(text).not.toContain("sk-abcdef");
    expect(text).not.toContain("secret prompt");
    expect(text).not.toContain("src/shared.ts");

    const json = JSON.parse(execFileSync(process.execPath, [cli, "agent-report", "Claude Code", PROJECT, "--json"], { env: ENV, encoding: "utf8" }));
    expect(Object.keys(json).sort()).toEqual([
      "activeDays", "agent", "commands", "filesEdited", "firstActivity", "from", "label", "lastActivity",
      "limit", "ms", "prompts", "riskyCommands", "riskyTotal", "root", "sessions", "to", "topCommands",
      "topFiles", "windowDays",
    ]);
    expect(json).toMatchObject({
      agent: "claude-code",
      label: "Claude Code",
      windowDays: null,
      from: null,
      sessions: 3,
      activeDays: 3,
      prompts: 3,
      filesEdited: 3,
      commands: 10,
      limit: 10,
      riskyTotal: 4,
    });
    expect(json.topFiles).toEqual([
      { path: "src/a.ts", sessions: 2, edits: 3 },
      { path: "README.md", sessions: 1, edits: 1 },
      { path: "old.ts", sessions: 1, edits: 1 },
    ]);
    expect(json.topCommands).toEqual([
      { program: "npm", count: 4, sessions: 3, example: "npm test" },
      { program: "sudo", count: 2, sessions: 2, example: "sudo apt-get update" },
      { program: "curl", count: 1, sessions: 1, example: "curl -H \"Authorization: *** ***\" https://api.example.com/x" },
      { program: "git", count: 1, sessions: 1, example: "git push --force origin main" },
      { program: "rm", count: 1, sessions: 1, example: "rm -rf ~/scratch/build" },
      { program: "~/bin/tool", count: 1, sessions: 1, example: "~/bin/tool --flag" },
    ]);
    const risky = json.riskyCommands as { command: string; reason: string; count: number; sessions: number }[];
    expect(risky.map((r) => [r.command, r.reason])).toEqual([
      ["rm -rf ~/scratch/build", "deletes recursively"],
      ["sudo rm -rf build", "deletes recursively"],
      ["git push --force origin main", "force push"],
      ["sudo apt-get update", "runs as root"],
    ]);
    expect(JSON.stringify(json)).not.toContain("/Users/me");
    expect(JSON.stringify(json)).not.toContain("sk-abcdef");
    expect(JSON.stringify(json)).not.toContain("secret prompt");
  });

  test("CLI: --days 7 leaves out the old session, --days 2 is empty, --limit caps the lists", () => {
    const week = JSON.parse(execFileSync(process.execPath, [cli, "agent-report", "claude-code", PROJECT, "--days", "7", "--json"], { env: ENV, encoding: "utf8" }));
    expect(week).toMatchObject({ windowDays: 7, sessions: 1, activeDays: 1, prompts: 1, filesEdited: 1, commands: 4, riskyTotal: 1 });
    expect(week.from).toBe(week.to - 7 * 86_400_000);
    expect(week.topFiles).toEqual([{ path: "src/a.ts", sessions: 1, edits: 1 }]);
    expect(week.topCommands).toEqual([
      { program: "npm", count: 2, sessions: 1, example: "npm test" },
      { program: "sudo", count: 1, sessions: 1, example: "sudo apt-get update" },
      { program: "~/bin/tool", count: 1, sessions: 1, example: "~/bin/tool --flag" },
    ]);
    expect(week.riskyCommands).toEqual([{ command: "sudo apt-get update", reason: "runs as root", count: 1, sessions: 1 }]);

    const weekText = execFileSync(process.execPath, [cli, "agent-report", "claude-code", PROJECT, "--days", "7"], { env: ENV, encoding: "utf8" });
    expect(weekText.startsWith(`Agent report for Claude Code in ${shown(PROJECT)} in the last 7 days: 1 session.\n\n`)).toBe(true);
    expect(weekText).not.toContain("old.ts");

    const two = spawnSync(process.execPath, [cli, "agent-report", "claude-code", PROJECT, "--days", "2"], { env: ENV, encoding: "utf8" });
    expect(two.status).toBe(0);
    expect(two.stdout).toBe(`No Claude Code sessions found in ${shown(PROJECT)} in the last 2 days.\n`);
    const twoJson = JSON.parse(execFileSync(process.execPath, [cli, "agent-report", "claude-code", PROJECT, "--days", "2", "--json"], { env: ENV, encoding: "utf8" }));
    expect(twoJson).toMatchObject({ sessions: 0, prompts: null, filesEdited: 0, commands: 0, riskyTotal: 0, topFiles: [], topCommands: [], riskyCommands: [] });

    const limited = JSON.parse(execFileSync(process.execPath, [cli, "agent-report", "claude-code", PROJECT, "--limit", "1", "--json"], { env: ENV, encoding: "utf8" }));
    expect(limited.limit).toBe(1);
    expect(limited.filesEdited).toBe(3);
    expect(limited.topFiles).toEqual([{ path: "src/a.ts", sessions: 2, edits: 3 }]);
    expect(limited.topCommands).toEqual([{ program: "npm", count: 4, sessions: 3, example: "npm test" }]);
    expect(limited.riskyTotal).toBe(4);
    expect(limited.riskyCommands.length).toBe(1);
  }, 30_000); // five or more CLI spawns: 5 s is not enough under load

  test("CLI: another agent's report (Codex), an agent with no sessions (zeros), an empty folder", () => {
    const codex = JSON.parse(execFileSync(process.execPath, [cli, "agent-report", "codex", PROJECT, "--json"], { env: ENV, encoding: "utf8" }));
    expect(codex).toMatchObject({ agent: "codex", label: "Codex", sessions: 1, prompts: 1, filesEdited: 1, commands: 2, riskyTotal: 0 });
    expect(codex.topFiles).toEqual([{ path: "src/shared.ts", sessions: 1, edits: 1 }]);
    expect(codex.topCommands.map((c: { program: string }) => c.program)).toEqual(["ls", "npm"]);

    const provider = spawnSync(process.execPath, [cli, "agent-report", "aider", PROJECT], { env: ENV, encoding: "utf8" });
    expect(provider.status).toBe(0);
    expect(provider.stdout).toBe(`No Aider sessions found in ${shown(PROJECT)}.\n`);
    const providerJson = JSON.parse(execFileSync(process.execPath, [cli, "agent-report", "aider", PROJECT, "--json"], { env: ENV, encoding: "utf8" }));
    expect(providerJson).toMatchObject({ agent: "aider", sessions: 0, activeDays: 0, prompts: null, filesEdited: 0, commands: 0, firstActivity: null, lastActivity: null, riskyTotal: 0 });

    const empty = spawnSync(process.execPath, [cli, "agent-report", "claude-code", EMPTY], { env: ENV, encoding: "utf8" });
    expect(empty.status).toBe(0);
    expect(empty.stdout).toBe(`No Claude Code sessions found in ${shown(EMPTY)}.\n`);
  });

  test("CLI: an unknown agent and a missing folder are errors (exit 1)", () => {
    const unknown = spawnSync(process.execPath, [cli, "agent-report", "nope", PROJECT], { env: ENV, encoding: "utf8" });
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain('vibe-atlas: Unknown agent "nope". Choose an agent id');
    expect(unknown.stderr).toContain(validAgentNames());
    const auto = spawnSync(process.execPath, [cli, "agent-report", "auto", PROJECT], { env: ENV, encoding: "utf8" });
    expect(auto.status).toBe(1);
    expect(auto.stderr).toContain('"auto" means every agent, not one');
    const missing = spawnSync(process.execPath, [cli, "agent-report", "claude-code", path.join(tmp, "missing")], { env: ENV, encoding: "utf8" });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain(`Folder not found: ${shownHome(path.join(tmp, "missing"))}. Check the path in vibe-atlas agent-report <agent> [folder].`);
    const file = path.join(tmp, "file.txt");
    fs.writeFileSync(file, "x");
    const notDir = spawnSync(process.execPath, [cli, "agent-report", "claude-code", file], { env: ENV, encoding: "utf8" });
    expect(notDir.status).toBe(1);
    expect(notDir.stderr).toContain(`Not a folder: ${shownHome(file)}.`);
  });
});
