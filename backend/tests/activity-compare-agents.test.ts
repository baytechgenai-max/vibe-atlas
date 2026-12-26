import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { buildCompareAgents, compareAgentsText, DEFAULT_COMPARE_AGENTS_DAYS, DEFAULT_TOP_FILES, resolveAgentName, validAgentNames } from "../src/activity-compare-agents.ts";
import { AGENT_LIST } from "../src/agent-list.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-compare-agents-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const PROJECT = path.join(tmp, "proj");
const EMPTY = path.join(tmp, "empty");
// The CLI shows a folder under the home folder as ~ (on Windows the temp dir is under it).
const HOME_DIR = os.homedir().replace(/[\\/]+$/, "");
const shown = (p: string) => (p === HOME_DIR ? "~" : p.startsWith(HOME_DIR + path.sep) ? "~" + p.slice(HOME_DIR.length) : p);
const CONFIG = path.join(tmp, "claude");
const CODEX = path.join(tmp, "codex");
const ENV = { ...process.env, TZ: "UTC", CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX };
for (const dir of [PROJECT, EMPTY]) fs.mkdirSync(dir, { recursive: true });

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
const codexPatch = (id: string, when: Date, h: number, m: number, files: string) => [
  JSON.stringify({ timestamp: at(when, h, m), type: "response_item", payload: { type: "custom_tool_call", call_id: id, name: "apply_patch", input: `*** Begin Patch\n${files}\n*** End Patch` } }),
  JSON.stringify({ timestamp: at(when, h, m + 5), type: "response_item", payload: { type: "custom_tool_call_output", call_id: id, output: "Success" } }),
];

// PROJECT: sessions from two agents.
// Claude Code:
// Claude Code counts a session's span from its first tool call: c1 is 10:02-10:10 (8 min), c2 is 16:02-16:10 (8 min).
// - c1 (day1): 1 prompt, 3 files edited (src/a.ts, README.md, src/shared.ts), 1 command, 4 tool calls.
// - c2 (day3): 1 prompt, 1 file edited (src/a.ts), 1 command, 2 tool calls.
// Codex:
// - x1 (day2, 14:00-14:06, 6 min): 1 prompt, 2 files edited (src/a.ts, src/shared.ts), 0 commands, 1 tool call.
writeClaude(
  PROJECT,
  "aaaa1111-claude-c1",
  [
    prompt(PROJECT, "aaaa1111-claude-c1", "secret claude prompt", at(day1, 10, 0)),
    ...call(PROJECT, "aaaa1111-claude-c1", "Edit", { file_path: path.join(PROJECT, "src/a.ts") }, at(day1, 10, 2), patch(2, 1)),
    ...call(PROJECT, "aaaa1111-claude-c1", "Edit", { file_path: path.join(PROJECT, "README.md") }, at(day1, 10, 4), patch(1, 0)),
    ...call(PROJECT, "aaaa1111-claude-c1", "Edit", { file_path: path.join(PROJECT, "src/shared.ts") }, at(day1, 10, 6), patch(1, 0)),
    ...call(PROJECT, "aaaa1111-claude-c1", "Bash", { command: "npm test --secret" }, at(day1, 10, 10), {}),
  ],
  mtime(day1, 10, 10),
);
writeClaude(
  PROJECT,
  "aaaa2222-claude-c2",
  [
    prompt(PROJECT, "aaaa2222-claude-c2", "secret claude prompt 2", at(day3, 16, 0)),
    ...call(PROJECT, "aaaa2222-claude-c2", "Edit", { file_path: path.join(PROJECT, "src/a.ts") }, at(day3, 16, 2), patch(1, 0)),
    ...call(PROJECT, "aaaa2222-claude-c2", "Bash", { command: "npm run build --secret" }, at(day3, 16, 10), {}),
  ],
  mtime(day3, 16, 10),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000001",
  day2,
  [
    ...codexHead(PROJECT, "019c0000-aaaa-bbbb-cccc-000000000001", day2, 14, 0),
    ...codexPatch("p1", day2, 14, 1, `*** Update File: src/a.ts\n@@\n-a\n+b\n*** Update File: src/shared.ts\n@@\n-a\n+b`),
  ],
  mtime(day2, 14, 5),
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
    // Claude Code: 2 sessions in the window (10 min, 20 min), 1 old one in October.
    row({ index: 1, id: "c1", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 10), prompts: 2, commands: 1, toolCalls: 6, edited: 3, fileEdits: fileEdits(["src/a.ts", 2], "README.md", "src/shared.ts") }),
    row({ index: 2, id: "c2", agent: "claude-code", start: day(16, 9, 0), end: day(16, 9, 20), prompts: 1, commands: 2, toolCalls: 3, edited: 2, fileEdits: fileEdits("src/a.ts", "lib/only-a.ts") }),
    row({ index: 3, id: "c-old", agent: "claude-code", start: new Date(2026, 9, 1, 10, 0).getTime(), end: new Date(2026, 9, 1, 10, 5).getTime(), prompts: 5, commands: 1, toolCalls: 9, edited: 1, fileEdits: fileEdits("old.ts") }),
    // Codex: 3 sessions in the window (6, 10, 14 min).
    row({ index: 4, id: "x1", agent: "codex", start: day(15, 14, 0), end: day(15, 14, 6), prompts: 1, commands: 0, toolCalls: 2, edited: 2, fileEdits: fileEdits("src/a.ts", "src/shared.ts") }),
    row({ index: 5, id: "x2", agent: "codex", start: day(17, 10, 0), end: day(17, 10, 10), prompts: 1, commands: 0, toolCalls: 4, edited: 2, fileEdits: fileEdits("src/a.ts", "src/shared.ts") }),
    row({ index: 6, id: "x3", agent: "codex", start: day(17, 11, 0), end: day(17, 11, 14), prompts: 1, commands: 0, toolCalls: 1, edited: 1, fileEdits: fileEdits("src/only-b.ts") }),
  ];
}
const SYNTH_ROOT = "/Users/me/projects/alpha";
const SYNTH_ROWS = synthRows();

describe("compare-agents engine", () => {
  test("totals per agent, deltas with which side is larger, top files, and shared files", () => {
    const r = buildCompareAgents(SYNTH_ROOT, SYNTH_ROWS, "claude-code", "codex", { now: SYNTH_NOW, home: "/Users/me" });
    expect(Object.keys(r).sort()).toEqual(["a", "b", "delta", "from", "sharedFiles", "to", "windowDays"]);
    expect(r.windowDays).toBe(DEFAULT_COMPARE_AGENTS_DAYS);
    expect(r.windowDays).toBe(30);
    expect(r.from).toBe(SYNTH_NOW - 30 * 86_400_000);
    expect(r.to).toBe(SYNTH_NOW);

    // Claude Code: 2 sessions (the October one is out), prompts 3, 4 files edited, 3 commands,
    // 2 active days, 9 tool calls, avg session (10 + 20) / 2 = 15 min.
    expect(r.a).toEqual({
      agent: "claude-code",
      label: "Claude Code",
      sessions: 2,
      prompts: 3,
      filesEdited: 4,
      commands: 3,
      activeDays: 2,
      toolCalls: 9,
      averageSessionLengthMs: 900_000,
      topFiles: [
        { path: "src/a.ts", sessions: 2, edits: 3 },
        { path: "README.md", sessions: 1, edits: 1 },
        { path: "lib/only-a.ts", sessions: 1, edits: 1 },
        { path: "src/shared.ts", sessions: 1, edits: 1 },
      ],
    });
    // Codex: 3 sessions, prompts 3, 3 files, 0 commands, 2 active days, 7 tool calls, avg 10 min.
    expect(r.b).toEqual({
      agent: "codex",
      label: "Codex",
      sessions: 3,
      prompts: 3,
      filesEdited: 3,
      commands: 0,
      activeDays: 2,
      toolCalls: 7,
      averageSessionLengthMs: 600_000,
      topFiles: [
        { path: "src/a.ts", sessions: 2, edits: 2 },
        { path: "src/shared.ts", sessions: 2, edits: 2 },
        { path: "src/only-b.ts", sessions: 1, edits: 1 },
      ],
    });

    // Deltas are A - B; larger names the agent with more, null on ties.
    expect(r.delta).toEqual({
      sessions: -1,
      prompts: 0,
      filesEdited: 1,
      commands: 3,
      activeDays: 0,
      toolCalls: 2,
      averageSessionLengthMs: 300_000,
      larger: { sessions: "b", prompts: null, filesEdited: "a", commands: "a", activeDays: null, toolCalls: "a", averageSessionLengthMs: "a" },
    });

    // Files edited by both: src/a.ts (2 sessions each) and src/shared.ts (1 in A, 2 in B).
    expect(r.sharedFiles).toEqual([
      { path: "src/a.ts", sessionsA: 2, sessionsB: 2 },
      { path: "src/shared.ts", sessionsA: 1, sessionsB: 2 },
    ]);
  });

  test("top files are capped (default 5, or the top option), by sessions then edits then path", () => {
    expect(DEFAULT_TOP_FILES).toBe(5);
    const many = ["f1.ts", "f2.ts", "f3.ts", "f4.ts", "f5.ts", "f6.ts", "f0.ts"].map((f, i) =>
      row({ index: i + 1, id: `m${i}`, agent: "claude-code", start: day(15, 10, i), end: day(15, 10, i + 1), prompts: 1, commands: 0, toolCalls: 1, edited: 1, fileEdits: fileEdits(f) }),
    );
    // Every file has 1 session and 1 edit: ties break by path.
    const all = buildCompareAgents("/Users/me/p", many, "claude-code", "codex", { now: SYNTH_NOW, home: "/Users/me" });
    expect(all.a.filesEdited).toBe(7);
    expect(all.a.topFiles.map((f) => f.path)).toEqual(["f0.ts", "f1.ts", "f2.ts", "f3.ts", "f4.ts"]);
    const two = buildCompareAgents("/Users/me/p", many, "claude-code", "codex", { now: SYNTH_NOW, home: "/Users/me", top: 2 });
    expect(two.a.topFiles.map((f) => f.path)).toEqual(["f0.ts", "f1.ts"]);
    // More edits for the same sessions ranks higher.
    const withEdits = [row({ id: "e1", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 1), prompts: 1, commands: 0, toolCalls: 1, edited: 2, fileEdits: fileEdits("a.ts", ["b.ts", 3]) })];
    const order = buildCompareAgents("/Users/me/p", withEdits, "claude-code", "codex", { now: SYNTH_NOW, home: "/Users/me" });
    expect(order.a.topFiles.map((f) => f.path)).toEqual(["b.ts", "a.ts"]);
    expect(order.a.topFiles[0]).toEqual({ path: "b.ts", sessions: 1, edits: 3 });
  });

  test("--days window keeps only sessions in the period, the same way as stats", () => {
    const two = buildCompareAgents(SYNTH_ROOT, SYNTH_ROWS, "claude-code", "codex", { now: SYNTH_NOW, days: 2, home: "/Users/me" });
    expect(two.windowDays).toBe(2);
    expect(two.from).toBe(SYNTH_NOW - 2 * 86_400_000);
    // Only Dec 16 09:00-09:20 (Claude) and Dec 17 (Codex x2, x3) are inside the 2-day window.
    expect(two.a).toMatchObject({ sessions: 1, prompts: 1, filesEdited: 2, commands: 2, activeDays: 1, toolCalls: 3, averageSessionLengthMs: 1_200_000 });
    expect(two.a.topFiles).toEqual([
      { path: "lib/only-a.ts", sessions: 1, edits: 1 },
      { path: "src/a.ts", sessions: 1, edits: 1 },
    ]);
    expect(two.b).toMatchObject({ sessions: 2, prompts: 2, filesEdited: 3, commands: 0, activeDays: 1, toolCalls: 5, averageSessionLengthMs: 720_000 });
    expect(two.delta).toEqual({
      sessions: -1,
      prompts: -1,
      filesEdited: -1,
      commands: 2,
      activeDays: 0,
      toolCalls: -2,
      averageSessionLengthMs: 480_000,
      larger: { sessions: "b", prompts: "b", filesEdited: "b", commands: "a", activeDays: null, toolCalls: "b", averageSessionLengthMs: "a" },
    });
    expect(two.sharedFiles).toEqual([{ path: "src/a.ts", sessionsA: 1, sessionsB: 1 }]);

    // A 1-day window (Dec 17 onward) leaves Claude Code empty: zeros, not an error.
    const one = buildCompareAgents(SYNTH_ROOT, SYNTH_ROWS, "claude-code", "codex", { now: SYNTH_NOW, days: 1, home: "/Users/me" });
    expect(one.a).toEqual({
      agent: "claude-code",
      label: "Claude Code",
      sessions: 0,
      prompts: null,
      filesEdited: 0,
      commands: 0,
      activeDays: 0,
      toolCalls: 0,
      averageSessionLengthMs: null,
      topFiles: [],
    });
    expect(one.delta.prompts).toBeNull();
    expect(one.delta.averageSessionLengthMs).toBeNull();
    expect(one.delta.larger.prompts).toBeNull();
    expect(one.delta.larger.averageSessionLengthMs).toBeNull();
    expect(one.b.sessions).toBe(2);
  });

  test("no sessions is zeros for both agents, not an error", () => {
    const empty = buildCompareAgents("/Users/me/empty", [], "claude-code", "codex", { now: SYNTH_NOW, days: 30, home: "/Users/me" });
    expect(empty.a).toEqual({ agent: "claude-code", label: "Claude Code", sessions: 0, prompts: null, filesEdited: 0, commands: 0, activeDays: 0, toolCalls: 0, averageSessionLengthMs: null, topFiles: [] });
    expect(empty.b).toEqual({ agent: "codex", label: "Codex", sessions: 0, prompts: null, filesEdited: 0, commands: 0, activeDays: 0, toolCalls: 0, averageSessionLengthMs: null, topFiles: [] });
    expect(empty.delta).toEqual({
      sessions: 0,
      prompts: null,
      filesEdited: 0,
      commands: 0,
      activeDays: 0,
      toolCalls: 0,
      averageSessionLengthMs: null,
      larger: { sessions: null, prompts: null, filesEdited: null, commands: null, activeDays: null, toolCalls: null, averageSessionLengthMs: null },
    });
    expect(empty.sharedFiles).toEqual([]);
    expect(empty.windowDays).toBe(30);
  });

  test("prompts are null when that agent's reader does not count them (Cursor)", () => {
    const rows = [
      row({ id: "cur", agent: "cursor", start: day(15, 10, 0), end: day(15, 10, 5), commands: 1, toolCalls: 2, edited: 1, fileEdits: fileEdits("src/a.ts") }),
      row({ id: "cx", agent: "codex", start: day(15, 11, 0), end: day(15, 11, 5), prompts: 1, commands: 0, toolCalls: 1, edited: 1, fileEdits: fileEdits("src/a.ts") }),
    ];
    const r = buildCompareAgents("/Users/me/p", rows, "cursor", "codex", { now: SYNTH_NOW, home: "/Users/me" });
    expect(r.a.prompts).toBeNull();
    expect(r.b.prompts).toBe(1);
    expect(r.delta.prompts).toBeNull();
    expect(r.delta.larger.prompts).toBeNull();
    // Cursor's file still counts as edited and shared, and its tool calls and length are reported.
    expect(r.a.toolCalls).toBe(2);
    expect(r.a.averageSessionLengthMs).toBe(300_000);
    expect(r.sharedFiles).toEqual([{ path: "src/a.ts", sessionsA: 1, sessionsB: 1 }]);
  });

  test("duplicate paths in one session count once for sessions, and separators are normalized", () => {
    const rows = [
      row({ id: "a", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 5), prompts: 1, commands: 0, toolCalls: 1, edited: 2, fileEdits: fileEdits(["src\\a.ts", 1], ["./src/a.ts", 2]) }),
      row({ id: "b", agent: "codex", start: day(15, 11, 0), end: day(15, 11, 5), prompts: 1, commands: 0, toolCalls: 1, edited: 1, fileEdits: fileEdits("src/a.ts") }),
    ];
    const r = buildCompareAgents("/Users/me/p", rows, "claude-code", "codex", { now: SYNTH_NOW, home: "/Users/me" });
    expect(r.a.filesEdited).toBe(1);
    expect(r.a.topFiles).toEqual([{ path: "src/a.ts", sessions: 1, edits: 3 }]);
    expect(r.b.filesEdited).toBe(1);
    expect(r.sharedFiles).toEqual([{ path: "src/a.ts", sessionsA: 1, sessionsB: 1 }]);
  });

  test("home folder is written ~ in paths, and secrets are masked", () => {
    const rows = [
      row({ id: "a", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 5), prompts: 1, commands: 0, toolCalls: 1, edited: 1, fileEdits: fileEdits("/Users/me/secret-project/src/a.ts") }),
      row({ id: "b", agent: "codex", start: day(15, 11, 0), end: day(15, 11, 5), prompts: 1, commands: 0, toolCalls: 1, edited: 1, fileEdits: fileEdits("/Users/me/secret-project/src/a.ts") }),
    ];
    const r = buildCompareAgents("/Users/me/secret-project", rows, "claude-code", "codex", { now: SYNTH_NOW, home: "/Users/me" });
    expect(r.a.topFiles[0]!.path).toBe("~/secret-project/src/a.ts");
    expect(r.sharedFiles[0]!.path).toBe("~/secret-project/src/a.ts");
    const text = compareAgentsText(r, "~/secret-project");
    expect(text).not.toContain("/Users/me");
    expect(text).toContain("~/secret-project/src/a.ts");
  });

  test("resolveAgentName: ids and names, any case; unknown lists the valid ones; auto is refused", () => {
    expect(resolveAgentName("claude-code", "A")).toBe("claude-code");
    expect(resolveAgentName("Claude Code", "A")).toBe("claude-code");
    expect(resolveAgentName("  codex ", "B")).toBe("codex");
    expect(resolveAgentName("CODEX", "B")).toBe("codex");
    expect(resolveAgentName("open-interpreter", "A")).toBe("open-interpreter");
    expect(resolveAgentName("Factory Droid CLI", "B")).toBe("droid");
    const valid = validAgentNames();
    expect(valid).toBe(AGENT_LIST.join(", "));
    expect(valid.startsWith("claude-code, codex, open-interpreter, ")).toBe(true);
    expect(valid.endsWith(", devin")).toBe(true);
    expect(valid).not.toContain("auto");

    let message = "";
    try {
      resolveAgentName("nope", "B");
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe(`Unknown agent "nope" for B. Choose an agent id (or a name like "Claude Code"): ${valid}.`);
    expect(message).toContain("claude-code");
    expect(message).toContain("codex");
    expect(message).toContain("gemini");
    expect(message).toContain("devin");
    expect(() => resolveAgentName("auto", "A")).toThrow('"auto" means every agent, not one (agent A).');
    expect(() => resolveAgentName("", "A")).toThrow(`Unknown agent "" for A.`);
  });
});

describe("compare-agents text output", () => {
  test("header, aligned table, top files and shared files", () => {
    const r = buildCompareAgents(SYNTH_ROOT, SYNTH_ROWS, "claude-code", "codex", { now: SYNTH_NOW, home: "/Users/me" });
    const text = compareAgentsText(r, "~/projects/alpha");
    expect(text.startsWith("Comparing Claude Code (A) and Codex (B) in ~/projects/alpha over the last 30 days.\n  A  Claude Code\n  B  Codex\n")).toBe(true);
    expect(text).toMatch(/  metric\s+A\s+B\s+delta\s+larger/);
    expect(text).toMatch(/  sessions\s+2\s+3\s+-1\s+B/);
    expect(text).toMatch(/  prompts\s+3\s+3\s+0\s+-/);
    expect(text).toMatch(/  files edited\s+4\s+3\s+\+1\s+A/);
    expect(text).toMatch(/  commands\s+3\s+0\s+\+3\s+A/);
    expect(text).toMatch(/  active days\s+2\s+2\s+0\s+-/);
    expect(text).toMatch(/  tool calls\s+9\s+7\s+\+2\s+A/);
    expect(text).toMatch(/  avg session\s+15 min\s+10 min\s+\+5 min\s+A/);
    expect(text).toContain("Top files (ranked by sessions, then edits)\n  A  Claude Code (4 files edited)\n");
    expect(text).toContain("    sessions  edits  path\n           2      3  src/a.ts\n           1      1  README.md\n           1      1  lib/only-a.ts\n           1      1  src/shared.ts\n  B  Codex (3 files edited)\n");
    expect(text).toContain("           2      2  src/a.ts\n           2      2  src/shared.ts\n           1      1  src/only-b.ts\n");
    expect(text).toContain("Shared files (edited by both): 2");
    expect(text).toMatch(/  sessions A\s+sessions B\s+path/);
    expect(text).toMatch(/  2\s+2\s+src\/a\.ts/);
    expect(text).toMatch(/  1\s+2\s+src\/shared\.ts/);
    expect(text).toContain("Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).");
    expect(text).toContain('Deltas are A - B; larger names the agent with more, "-" when equal or not counted. Counts, agent names and file paths only; the home folder is written ~.');
    // The shared files are only the two edited by both; each agent's own top files stay in its own list.
    expect(text.split("Shared files")[1]).not.toContain("only-b");
    expect(text).not.toContain("/Users/me");

    // Without a folder the header simply leaves it out.
    expect(compareAgentsText(r).startsWith("Comparing Claude Code (A) and Codex (B) over the last 30 days.\n")).toBe(true);
  });

  test("empty period shows zeros, no top files and no shared files", () => {
    const r = buildCompareAgents("/Users/me/empty", [], "claude-code", "codex", { now: SYNTH_NOW, days: 7, home: "/Users/me" });
    const text = compareAgentsText(r, "~/empty");
    expect(text.startsWith("Comparing Claude Code (A) and Codex (B) in ~/empty over the last 7 days.\n  A  Claude Code\n  B  Codex\n")).toBe(true);
    expect(text).toMatch(/  sessions\s+0\s+0\s+0\s+-/);
    expect(text).toMatch(/  prompts\s+-\s+-\s+-\s+-/);
    expect(text).toMatch(/  files edited\s+0\s+0\s+0\s+-/);
    expect(text).toMatch(/  commands\s+0\s+0\s+0\s+-/);
    expect(text).toMatch(/  active days\s+0\s+0\s+0\s+-/);
    expect(text).toMatch(/  tool calls\s+0\s+0\s+0\s+-/);
    expect(text).toMatch(/  avg session\s+-\s+-\s+-\s+-/);
    expect(text).toContain("Top files (ranked by sessions, then edits)\n  A  Claude Code\n    none\n  B  Codex\n    none\n");
    expect(text).toContain("Shared files (edited by both): 0\n  none\n");
  });
});

describe("compare-agents: CLI", () => {
  const cli = path.join(import.meta.dir, "..", "src", "index.ts");

  test("flags: compare-agents <A> <B> [folder] [--days N] [--json]", () => {
    expect(parseArgs(["compare-agents", "claude-code", "codex", "--days", "7", "--json"], {})).toMatchObject({
      command: "compare-agents", compareAgents: ["claude-code", "codex"], days: 7, json: true, live: false,
    });
    expect(parseArgs(["compare-agents", "claude-code", "codex"], {})).toMatchObject({ command: "compare-agents", days: 30, live: false });
    expect(parseArgs(["compare-agents", "claude-code", "codex", "proj"], {})).toMatchObject({ compareAgents: ["claude-code", "codex"], dir: "proj", days: 30 });
    expect(() => parseArgs(["compare-agents"], {})).toThrow("compare-agents needs two agents: vibe-atlas compare-agents <A> <B> [folder] [--days N] [--json].");
    expect(() => parseArgs(["compare-agents", "claude-code"], {})).toThrow(UsageError);
    expect(() => parseArgs(["compare-agents", "claude-code", " "], {})).toThrow(UsageError);
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "proj", "extra"], {})).toThrow("unexpected argument extra.");
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--days", "0"], {})).toThrow("--days needs a whole number of days (1 or more).");
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--days", "x"], {})).toThrow(UsageError);
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-folders and file-history (name the folder with --folder <dir>).");
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--min-agents", "2"], {})).toThrow("--min-agents applies only to overlaps.");
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--open"], {})).toThrow("--open applies only to recap and sessions.");
<<<<<<< HEAD
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline and weekly.");
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands and projects.");
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["agents", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, weekly and projects.");
=======
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report and search.");
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands, projects and agent-report.");
    expect(() => parseArgs(["compare-agents", "claude-code", "codex", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["agents", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, agent-report and projects.");
>>>>>>> 8c58ca5 (agent-report: one agent's habits in a folder (top files, commands, risky commands))
    expect(() => parseArgs(["agents", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-folders and file-history (name the folder with --folder <dir>).");
    expect(HELP).toContain("vibe-atlas compare-agents <A> <B> [folder] [--days N] [--json]");
    expect(HELP).toContain("compare two agents' activity side by side in a folder over a");
  });

  test("CLI: a synthetic folder prints the table and the JSON object", () => {
    const text = execFileSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", PROJECT], { env: ENV, encoding: "utf8" });
    expect(text.startsWith("Comparing Claude Code (A) and Codex (B) in ")).toBe(true);
    expect(text).toContain(`in ${shown(PROJECT)} over the last 30 days.\n  A  Claude Code\n  B  Codex\n`);
    expect(text).toMatch(/  sessions\s+2\s+1\s+\+1\s+A/);
    expect(text).toMatch(/  prompts\s+2\s+1\s+\+1\s+A/);
    expect(text).toMatch(/  files edited\s+3\s+2\s+\+1\s+A/);
    expect(text).toMatch(/  commands\s+2\s+0\s+\+2\s+A/);
    expect(text).toMatch(/  active days\s+2\s+1\s+\+1\s+A/);
    expect(text).toMatch(/  tool calls\s+6\s+1\s+\+5\s+A/);
    expect(text).toMatch(/  avg session\s+8 min\s+6 min\s+\+2 min\s+A/);
    expect(text).toContain("  A  Claude Code (3 files edited)\n    sessions  edits  path\n           2      2  src/a.ts\n           1      1  README.md\n           1      1  src/shared.ts\n");
    expect(text).toContain("  B  Codex (2 files edited)\n    sessions  edits  path\n           1      1  src/a.ts\n           1      1  src/shared.ts\n");
    expect(text).toContain("Shared files (edited by both): 2");
    expect(text).toMatch(/  2\s+1\s+src\/a\.ts/);
    expect(text).toMatch(/  1\s+1\s+src\/shared\.ts/);
    // Privacy: no prompt text, no command lines.
    expect(text).not.toContain("secret");
    expect(text).not.toContain("npm test");
    expect(text).not.toContain("npm run build");

    const json = JSON.parse(execFileSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", PROJECT, "--json"], { env: ENV, encoding: "utf8" }));
    expect(Object.keys(json).sort()).toEqual(["a", "b", "delta", "from", "sharedFiles", "to", "windowDays"]);
    expect(json).toMatchObject({ windowDays: 30 });
    expect(json.to - json.from).toBe(30 * 86_400_000);
    expect(Object.keys(json.a).sort()).toEqual(["activeDays", "agent", "averageSessionLengthMs", "commands", "filesEdited", "label", "prompts", "sessions", "toolCalls", "topFiles"]);
    expect(json.a).toEqual({
      agent: "claude-code",
      label: "Claude Code",
      sessions: 2,
      prompts: 2,
      filesEdited: 3,
      commands: 2,
      activeDays: 2,
      toolCalls: 6,
      averageSessionLengthMs: 480_000,
      topFiles: [
        { path: "src/a.ts", sessions: 2, edits: 2 },
        { path: "README.md", sessions: 1, edits: 1 },
        { path: "src/shared.ts", sessions: 1, edits: 1 },
      ],
    });
    expect(json.b).toEqual({
      agent: "codex",
      label: "Codex",
      sessions: 1,
      prompts: 1,
      filesEdited: 2,
      commands: 0,
      activeDays: 1,
      toolCalls: 1,
      averageSessionLengthMs: 360_000,
      topFiles: [
        { path: "src/a.ts", sessions: 1, edits: 1 },
        { path: "src/shared.ts", sessions: 1, edits: 1 },
      ],
    });
    expect(json.delta).toEqual({
      sessions: 1,
      prompts: 1,
      filesEdited: 1,
      commands: 2,
      activeDays: 1,
      toolCalls: 5,
      averageSessionLengthMs: 120_000,
      larger: { sessions: "a", prompts: "a", filesEdited: "a", commands: "a", activeDays: "a", toolCalls: "a", averageSessionLengthMs: "a" },
    });
    expect(json.sharedFiles).toEqual([
      { path: "src/a.ts", sessionsA: 2, sessionsB: 1 },
      { path: "src/shared.ts", sessionsA: 1, sessionsB: 1 },
    ]);
    expect(JSON.stringify(json)).not.toContain("secret");
    expect(JSON.stringify(json)).not.toContain("npm test");
  });

  test("CLI: agent names work, --days 7 keeps only newer sessions, --days 2 is empty", () => {
    // Names (any case) resolve to the same agents as ids.
    const byName = JSON.parse(execFileSync(process.execPath, [cli, "compare-agents", "Claude Code", "Codex", PROJECT, "--json"], { env: ENV, encoding: "utf8" }));
    expect(byName.a.agent).toBe("claude-code");
    expect(byName.b.agent).toBe("codex");
    expect(byName.a.sessions).toBe(2);

    // 7-day window: day2 (Codex) and day3 (Claude c2) stay; c1 on day1 drops out.
    const week = JSON.parse(execFileSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", PROJECT, "--days", "7", "--json"], { env: ENV, encoding: "utf8" }));
    expect(week).toMatchObject({ windowDays: 7 });
    expect(week.a).toMatchObject({ sessions: 1, prompts: 1, filesEdited: 1, commands: 1, activeDays: 1, toolCalls: 2, averageSessionLengthMs: 480_000 });
    expect(week.a.topFiles).toEqual([{ path: "src/a.ts", sessions: 1, edits: 1 }]);
    expect(week.b).toMatchObject({ sessions: 1, prompts: 1, filesEdited: 2, commands: 0, activeDays: 1, toolCalls: 1, averageSessionLengthMs: 360_000 });
    expect(week.delta).toEqual({
      sessions: 0,
      prompts: 0,
      filesEdited: -1,
      commands: 1,
      activeDays: 0,
      toolCalls: 1,
      averageSessionLengthMs: 120_000,
      larger: { sessions: null, prompts: null, filesEdited: "b", commands: "a", activeDays: null, toolCalls: "a", averageSessionLengthMs: "a" },
    });
    expect(week.sharedFiles).toEqual([{ path: "src/a.ts", sessionsA: 1, sessionsB: 1 }]);
    const weekText = execFileSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", PROJECT, "--days", "7"], { env: ENV, encoding: "utf8" });
    expect(weekText).toContain("over the last 7 days.");
    expect(weekText).toMatch(/  sessions\s+1\s+1\s+0\s+-/);
    expect(weekText).toMatch(/  avg session\s+8 min\s+6 min\s+\+2 min\s+A/);

    // 2-day window: nothing is left, both agents are zeros.
    const empty = JSON.parse(execFileSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", PROJECT, "--days", "2", "--json"], { env: ENV, encoding: "utf8" }));
    expect(empty.a).toMatchObject({ sessions: 0, prompts: null, filesEdited: 0, commands: 0, activeDays: 0, toolCalls: 0, averageSessionLengthMs: null, topFiles: [] });
    expect(empty.b).toMatchObject({ sessions: 0, prompts: null, filesEdited: 0, commands: 0, activeDays: 0, toolCalls: 0, averageSessionLengthMs: null, topFiles: [] });
    expect(empty.sharedFiles).toEqual([]);
  });

  test("CLI: folder defaults to the current directory, relative paths resolve, empty folder is zeros", () => {
    const here = JSON.parse(execFileSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", "--json"], { env: ENV, encoding: "utf8", cwd: PROJECT }));
    expect(here.a.sessions).toBe(2);
    expect(here.b.sessions).toBe(1);
    const rel = JSON.parse(execFileSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", "proj", "--json"], { env: ENV, encoding: "utf8", cwd: tmp }));
    expect(rel.a.sessions).toBe(2);
    const relText = execFileSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", "proj"], { env: ENV, encoding: "utf8", cwd: tmp });
    expect(relText).toContain(`in ${shown(PROJECT)} over the last 30 days.`);

    // A folder that exists with no sessions is zeros, not an error.
    const emptyJson = JSON.parse(execFileSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", EMPTY, "--json"], { env: ENV, encoding: "utf8" }));
    expect(emptyJson.a).toMatchObject({ sessions: 0, prompts: null, filesEdited: 0, commands: 0, activeDays: 0, toolCalls: 0, averageSessionLengthMs: null, topFiles: [] });
    expect(emptyJson.b).toMatchObject({ sessions: 0, prompts: null, topFiles: [] });
    const emptyText = execFileSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", EMPTY], { env: ENV, encoding: "utf8" });
    expect(emptyText).toContain("Shared files (edited by both): 0\n  none\n");
  });

  test("CLI: unknown agent and missing folder exit 1 with clear errors", () => {
    const unknownA = spawnSync(process.execPath, [cli, "compare-agents", "nope", "codex", PROJECT], { env: ENV, encoding: "utf8" });
    expect(unknownA.status).toBe(1);
    expect(unknownA.stderr).toContain('vibe-atlas: Unknown agent "nope" for A.');
    expect(unknownA.stderr).toContain(validAgentNames());
    expect(unknownA.stdout).toBe("");
    const unknownB = spawnSync(process.execPath, [cli, "compare-agents", "claude-code", "gpt-5", PROJECT], { env: ENV, encoding: "utf8" });
    expect(unknownB.status).toBe(1);
    expect(unknownB.stderr).toContain('vibe-atlas: Unknown agent "gpt-5" for B.');
    expect(unknownB.stderr).toContain("Choose an agent id");
    const auto = spawnSync(process.execPath, [cli, "compare-agents", "auto", "codex", PROJECT], { env: ENV, encoding: "utf8" });
    expect(auto.status).toBe(1);
    expect(auto.stderr).toContain('"auto" means every agent, not one (agent A).');
    expect(auto.stderr).toContain("claude-code");

    const missing = spawnSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", path.join(tmp, "nope")], { env: ENV, encoding: "utf8" });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("vibe-atlas: Folder not found:");
    expect(missing.stderr).toContain("nope");
    // A file is not a folder.
    const file = path.join(tmp, "file.txt");
    fs.writeFileSync(file, "x\n");
    const notDir = spawnSync(process.execPath, [cli, "compare-agents", "claude-code", "codex", file], { env: ENV, encoding: "utf8" });
    expect(notDir.status).toBe(1);
    expect(notDir.stderr).toContain("vibe-atlas: Not a folder:");
  });
});

describe("compare_agents (MCP)", () => {
  test("the tool is listed and compares two agents", async () => {
    const previousClaude = process.env.CLAUDE_CONFIG_DIR;
    const previousCodex = process.env.CODEX_HOME;
    process.env.CLAUDE_CONFIG_DIR = CONFIG;
    process.env.CODEX_HOME = CODEX;
    const store = await AtlasStore.create(tmp, { cacheMs: 60_000 });
    const server = createServer({ store, loadUi: async () => "<html></html>" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "compare-agents-test", version: "0.0.0" });
    try {
      await client.connect(clientSide);
      const { tools } = await client.listTools();
      const tool = tools.find((t) => t.name === "compare_agents");
      expect(tool).toBeDefined();
      expect(tool?.annotations?.readOnlyHint).toBe(true);

      // Relative folder path resolves against the workspace root (tmp).
      const result = (await client.callTool({ name: "compare_agents", arguments: { path: "proj", a: "claude-code", b: "codex", days: 30 } })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      expect(result.isError ?? false).toBe(false);
      const text = result.content.map((c) => c.text ?? "").join("\n");
      expect(text).toContain("Comparing Claude Code (A) and Codex (B) in ");
      expect(text).toMatch(/  sessions\s+2\s+1\s+\+1\s+A/);
      expect(text).toMatch(/  tool calls\s+6\s+1\s+\+5\s+A/);
      expect(text).toContain("Shared files (edited by both): 2");
      expect(text).toMatch(/  2\s+1\s+src\/a\.ts/);
      expect(text).not.toContain("secret");
      expect(text).not.toContain("npm test");

      // Agent names work too; a 7-day window leaves one session each.
      const week = (await client.callTool({ name: "compare_agents", arguments: { path: PROJECT, a: "Claude Code", b: "Codex", days: 7 } })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      expect(week.isError ?? false).toBe(false);
      const weekText = week.content.map((c) => c.text ?? "").join("\n");
      expect(weekText).toContain("over the last 7 days.");
      expect(weekText).toMatch(/  sessions\s+1\s+1\s+0\s+-/);

      // An empty folder with no sessions is zeros, not an error.
      const empty = (await client.callTool({ name: "compare_agents", arguments: { path: "empty", a: "gemini", b: "cursor" } })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      expect(empty.isError ?? false).toBe(false);
      const emptyText = empty.content.map((c) => c.text ?? "").join("\n");
      expect(emptyText).toMatch(/  sessions\s+0\s+0\s+0\s+-/);
      expect(emptyText).toContain("Shared files (edited by both): 0");

      // An unknown agent is an error listing the valid ones.
      const unknown = (await client.callTool({ name: "compare_agents", arguments: { path: "proj", a: "claude-code", b: "nope" } })) as { isError?: boolean; content: { text?: string }[] };
      expect(unknown.isError).toBe(true);
      const unknownText = unknown.content.map((c) => c.text ?? "").join("\n");
      expect(unknownText).toContain('Unknown agent "nope" for B.');
      expect(unknownText).toContain(validAgentNames());

      // A folder that does not exist is an error for the tool.
      const missing = (await client.callTool({ name: "compare_agents", arguments: { path: "nope", a: "claude-code", b: "codex" } })) as { isError?: boolean; content: { text?: string }[] };
      expect(missing.isError).toBe(true);
      expect(missing.content.map((c) => c.text ?? "").join("\n")).toContain("Directory not found");

      // Schema validation: blank agents and days out of range are refused.
      const blank = (await client.callTool({ name: "compare_agents", arguments: { path: "proj", a: " ", b: "codex" } })) as { isError?: boolean };
      expect(blank.isError).toBe(true);
      const badDays = (await client.callTool({ name: "compare_agents", arguments: { path: "proj", a: "claude-code", b: "codex", days: 0 } })) as { isError?: boolean };
      expect(badDays.isError).toBe(true);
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
