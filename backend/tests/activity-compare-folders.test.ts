import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { buildCompareFolders, compareFoldersText, DEFAULT_COMPARE_FOLDERS_DAYS, expandFolderInput } from "../src/activity-compare-folders.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-compare-folders-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const ALPHA = path.join(tmp, "alpha");
const BETA = path.join(tmp, "beta");
const EMPTY = path.join(tmp, "empty");
// The CLI shows a folder under the home folder as ~ (on Windows the temp dir is under it).
const HOME_DIR = os.homedir().replace(/[\\/]+$/, "");
const shown = (p: string) => (p === HOME_DIR ? "~" : p.startsWith(HOME_DIR + path.sep) ? "~" + p.slice(HOME_DIR.length) : p);
const CONFIG = path.join(tmp, "claude");
const CODEX = path.join(tmp, "codex");
const ENV = { ...process.env, TZ: "UTC", CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX };
for (const dir of [ALPHA, BETA, EMPTY]) fs.mkdirSync(dir, { recursive: true });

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
  JSON.stringify({ timestamp: at(when, h, m + 4), type: "response_item", payload: { type: "custom_tool_call_output", call_id: id, output: "Success" } }),
];

// ALPHA: 3 sessions on 3 days.
// - Claude (day1, 10:00-10:10): 1 prompt, 4 files edited, 1 command.
// - Codex (day2, 14:00-14:05): 1 prompt, 2 files edited, 0 commands.
// - Claude (day3, 16:00-16:05): 1 prompt, 1 file edited, 1 command.
writeClaude(
  ALPHA,
  "aaaa1111-claude-a1",
  [
    prompt(ALPHA, "aaaa1111-claude-a1", "alpha secret prompt", at(day1, 10, 0)),
    ...call(ALPHA, "aaaa1111-claude-a1", "Edit", { file_path: path.join(ALPHA, "src/api/a.ts") }, at(day1, 10, 2), patch(2, 1)),
    ...call(ALPHA, "aaaa1111-claude-a1", "Edit", { file_path: path.join(ALPHA, "README.md") }, at(day1, 10, 4), patch(1, 0)),
    ...call(ALPHA, "aaaa1111-claude-a1", "Edit", { file_path: path.join(ALPHA, "src/shared.ts") }, at(day1, 10, 6), patch(1, 0)),
    ...call(ALPHA, "aaaa1111-claude-a1", "Edit", { file_path: path.join(ALPHA, "lib/only-a.ts") }, at(day1, 10, 8), patch(1, 0)),
    ...call(ALPHA, "aaaa1111-claude-a1", "Bash", { command: "npm test --secret" }, at(day1, 10, 10), {}),
  ],
  mtime(day1, 10, 10),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000001",
  day2,
  [
    ...codexHead(ALPHA, "019c0000-aaaa-bbbb-cccc-000000000001", day2, 14, 0),
    ...codexPatch("p1", day2, 14, 1, `*** Update File: src/api/a.ts\n@@\n-a\n+b\n*** Update File: src/shared.ts\n@@\n-a\n+b`),
  ],
  mtime(day2, 14, 5),
);
writeClaude(
  ALPHA,
  "aaaa2222-claude-a2",
  [
    prompt(ALPHA, "aaaa2222-claude-a2", "alpha secret prompt 2", at(day3, 16, 0)),
    ...call(ALPHA, "aaaa2222-claude-a2", "Edit", { file_path: path.join(ALPHA, "src/only-a2.ts") }, at(day3, 16, 2), patch(1, 0)),
    ...call(ALPHA, "aaaa2222-claude-a2", "Bash", { command: "npm run build --secret" }, at(day3, 16, 5), {}),
  ],
  mtime(day3, 16, 5),
);

// BETA: 4 sessions, all on day1.
// - Claude (11:00-11:05): 1 prompt, 2 files edited, 1 command.
// - Codex (11:10-11:15): 1 prompt, 2 files edited, 0 commands.
// - Codex (12:00-12:05): 1 prompt, 1 new file.
// - Claude (13:00-13:05): 1 prompt, 1 file edited.
writeClaude(
  BETA,
  "bbbb1111-claude-b1",
  [
    prompt(BETA, "bbbb1111-claude-b1", "beta secret prompt", at(day1, 11, 0)),
    ...call(BETA, "bbbb1111-claude-b1", "Edit", { file_path: path.join(BETA, "src/shared.ts") }, at(day1, 11, 2), patch(1, 0)),
    ...call(BETA, "bbbb1111-claude-b1", "Edit", { file_path: path.join(BETA, "src/api/a.ts") }, at(day1, 11, 4), patch(1, 0)),
    ...call(BETA, "bbbb1111-claude-b1", "Bash", { command: "npm run lint --secret" }, at(day1, 11, 5), {}),
  ],
  mtime(day1, 11, 5),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000002",
  day1,
  [
    ...codexHead(BETA, "019c0000-aaaa-bbbb-cccc-000000000002", day1, 11, 10),
    ...codexPatch("q1", day1, 11, 11, `*** Update File: README.md\n@@\n-a\n+b\n*** Update File: src/api/a.ts\n@@\n-a\n+b`),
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
const SYNTH_A = { root: "/Users/me/projects/alpha", rows: synthA() };
const SYNTH_B = { root: "/Users/me/projects/beta", rows: synthB() };

describe("compare-folders engine", () => {
  test("totals per folder, deltas with which side is larger, agents, and shared files", () => {
    const r = buildCompareFolders(SYNTH_A, SYNTH_B, { now: SYNTH_NOW, home: "/Users/me" });
    expect(Object.keys(r).sort()).toEqual(["a", "b", "delta", "from", "sharedFiles", "to", "windowDays"]);
    expect(r.windowDays).toBe(DEFAULT_COMPARE_FOLDERS_DAYS);
    expect(r.windowDays).toBe(30);
    expect(r.from).toBe(SYNTH_NOW - 30 * 86_400_000);
    expect(r.to).toBe(SYNTH_NOW);

    // A: 3 sessions (the October one is out of the window), prompts 4, 4 distinct files edited, commands 3, 2 active days.
    expect(r.a).toEqual({
      folder: "~/projects/alpha",
      sessions: 3,
      prompts: 4,
      filesEdited: 4,
      commands: 3,
      activeDays: 2,
      agents: [
        { agent: "claude-code", sessions: 2 },
        { agent: "codex", sessions: 1 },
      ],
    });
    // B: 4 sessions, prompts 4, 3 files, 1 command, 2 active days; Codex did the most.
    expect(r.b).toEqual({
      folder: "~/projects/beta",
      sessions: 4,
      prompts: 4,
      filesEdited: 3,
      commands: 1,
      activeDays: 2,
      agents: [
        { agent: "codex", sessions: 3 },
        { agent: "claude-code", sessions: 1 },
      ],
    });

    // Deltas are A - B; larger names the folder with more, null on ties.
    expect(r.delta).toEqual({
      sessions: -1,
      prompts: 0,
      filesEdited: 1,
      commands: 2,
      activeDays: 0,
      larger: { sessions: "b", prompts: null, filesEdited: "a", commands: "a", activeDays: null },
    });

    // Files edited in both: src/a.ts (2 sessions in A, 2 in B) and src/shared.ts (1 in A, 2 in B).
    expect(r.sharedFiles).toEqual([
      { path: "src/a.ts", sessionsA: 2, sessionsB: 2 },
      { path: "src/shared.ts", sessionsA: 1, sessionsB: 2 },
    ]);
  });

  test("--days window keeps only sessions in the period, the same way as stats", () => {
    const two = buildCompareFolders(SYNTH_A, SYNTH_B, { now: SYNTH_NOW, days: 2, home: "/Users/me" });
    expect(two.windowDays).toBe(2);
    expect(two.from).toBe(SYNTH_NOW - 2 * 86_400_000);
    // Only Dec 16 09:00-09:05 (A) and Dec 17 (B) are inside the 2-day window.
    expect(two.a).toMatchObject({ sessions: 1, prompts: 1, filesEdited: 1, commands: 2, activeDays: 1, agents: [{ agent: "claude-code", sessions: 1 }] });
    expect(two.b).toMatchObject({ sessions: 2, prompts: 2, filesEdited: 2, commands: 0, activeDays: 1, agents: [{ agent: "codex", sessions: 2 }] });
    expect(two.delta).toEqual({
      sessions: -1,
      prompts: -1,
      filesEdited: -1,
      commands: 2,
      activeDays: 0,
      larger: { sessions: "b", prompts: "b", filesEdited: "b", commands: "a", activeDays: null },
    });
    expect(two.sharedFiles).toEqual([]);

    // A 1-day window (Dec 17 onward) leaves A empty: zeros, not an error.
    const one = buildCompareFolders(SYNTH_A, SYNTH_B, { now: SYNTH_NOW, days: 1, home: "/Users/me" });
    expect(one.a).toEqual({ folder: "~/projects/alpha", sessions: 0, prompts: null, filesEdited: 0, commands: 0, activeDays: 0, agents: [] });
    expect(one.delta.prompts).toBeNull();
    expect(one.delta.larger.prompts).toBeNull();
    expect(one.b.sessions).toBe(2);
  });

  test("an empty folder is zeros, and prompts are null when a folder's readers do not count them", () => {
    const empty = buildCompareFolders({ root: "/Users/me/empty", rows: [] }, { root: "/Users/me/empty2", rows: [] }, { now: SYNTH_NOW, days: 30, home: "/Users/me" });
    expect(empty.a).toEqual({ folder: "~/empty", sessions: 0, prompts: null, filesEdited: 0, commands: 0, activeDays: 0, agents: [] });
    expect(empty.b.sessions).toBe(0);
    expect(empty.delta).toEqual({
      sessions: 0,
      prompts: null,
      filesEdited: 0,
      commands: 0,
      activeDays: 0,
      larger: { sessions: null, prompts: null, filesEdited: null, commands: null, activeDays: null },
    });
    expect(empty.sharedFiles).toEqual([]);

    // Cursor rows have no prompt count: prompts is null for that folder and so is the delta.
    const cursor = row({ id: "c", agent: "cursor", start: day(15, 10, 0), end: day(15, 10, 5), edited: 1, commands: 1, fileEdits: fileEdits("src/a.ts") });
    const mixed = buildCompareFolders({ root: "/Users/me/cur", rows: [cursor] }, SYNTH_B, { now: SYNTH_NOW, home: "/Users/me" });
    expect(mixed.a.prompts).toBeNull();
    expect(mixed.b.prompts).toBe(4);
    expect(mixed.delta.prompts).toBeNull();
    expect(mixed.delta.larger.prompts).toBeNull();
    // Cursor's file still counts as edited and shared.
    expect(mixed.sharedFiles).toEqual([{ path: "src/a.ts", sessionsA: 1, sessionsB: 2 }]);
  });

  test("duplicate paths in one session count once, and separators are normalized for shared files", () => {
    const a = row({ id: "a", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 5), prompts: 1, edited: 2, commands: 0, fileEdits: fileEdits("src\\a.ts", "./src/a.ts") });
    const b = row({ id: "b", agent: "codex", start: day(15, 11, 0), end: day(15, 11, 5), prompts: 1, edited: 1, commands: 0, fileEdits: fileEdits("src/a.ts") });
    const r = buildCompareFolders({ root: "/Users/me/a", rows: [a] }, { root: "/Users/me/b", rows: [b] }, { now: SYNTH_NOW, home: "/Users/me" });
    expect(r.a.filesEdited).toBe(1);
    expect(r.b.filesEdited).toBe(1);
    expect(r.sharedFiles).toEqual([{ path: "src/a.ts", sessionsA: 1, sessionsB: 1 }]);
  });

  test("home folder is written ~ in folder names and paths, and secrets are masked", () => {
    const a = row({ id: "a", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 5), prompts: 1, edited: 1, commands: 0, fileEdits: fileEdits("/Users/me/secret-project/src/a.ts") });
    const b = row({ id: "b", agent: "codex", start: day(15, 11, 0), end: day(15, 11, 5), prompts: 1, edited: 1, commands: 0, fileEdits: fileEdits("/Users/me/secret-project/src/a.ts") });
    const r = buildCompareFolders({ root: "/Users/me/secret-project", rows: [a] }, { root: "/Users/me/other", rows: [b] }, { now: SYNTH_NOW, home: "/Users/me" });
    expect(r.a.folder).toBe("~/secret-project");
    expect(r.b.folder).toBe("~/other");
    expect(r.sharedFiles[0]!.path).toBe("~/secret-project/src/a.ts");
    const text = compareFoldersText(r);
    expect(text).not.toContain("/Users/me");
    expect(text).toContain("~/secret-project");
    expect(text).toContain("~/secret-project/src/a.ts");
  });

  test("expandFolderInput: ~ and ~/ become the home folder, anything else stays as written", () => {
    expect(expandFolderInput("~", "/Users/me")).toBe("/Users/me");
    expect(expandFolderInput("~/projects/web", "/Users/me")).toBe(path.join("/Users/me", "projects", "web"));
    expect(expandFolderInput("~/projects/web", "/Users/me/")).toBe(path.join("/Users/me", "projects", "web"));
    expect(expandFolderInput("~\\projects\\web", "/Users/me")).toBe(path.join("/Users/me", "projects", "web"));
    expect(expandFolderInput("~\\", "/Users/me")).toBe(path.join("/Users/me"));
    expect(expandFolderInput("./web", "/Users/me")).toBe("./web");
    expect(expandFolderInput("/abs/web", "/Users/me")).toBe("/abs/web");
  });
});

describe("compare-folders text output", () => {
  test("header, aligned table, agents and shared files", () => {
    const r = buildCompareFolders(SYNTH_A, SYNTH_B, { now: SYNTH_NOW, home: "/Users/me" });
    const text = compareFoldersText(r);
    expect(text.startsWith("Comparing A and B in the last 30 days.\n  A  ~/projects/alpha\n  B  ~/projects/beta\n")).toBe(true);
    expect(text).toMatch(/  metric\s+A\s+B\s+delta\s+larger/);
    expect(text).toMatch(/  sessions\s+3\s+4\s+-1\s+B/);
    expect(text).toMatch(/  prompts\s+4\s+4\s+0\s+-/);
    expect(text).toMatch(/  files edited\s+4\s+3\s+\+1\s+A/);
    expect(text).toMatch(/  commands\s+3\s+1\s+\+2\s+A/);
    expect(text).toMatch(/  active days\s+2\s+2\s+0\s+-/);
    expect(text).toContain("Agents seen\n  A  Claude Code 2, Codex 1\n  B  Codex 3, Claude Code 1\n");
    expect(text).toContain("Shared files (edited in both folders): 2");
    expect(text).toMatch(/  sessions A\s+sessions B\s+path/);
    expect(text).toMatch(/  2\s+2\s+src\/a\.ts/);
    expect(text).toMatch(/  1\s+2\s+src\/shared\.ts/);
    expect(text).toContain("Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).");
    expect(text).toContain("Deltas are A - B; larger names the folder with more, \"-\" when equal or not counted. Counts and file paths only; the home folder is written ~.");
    expect(text).not.toContain("only-a");
    expect(text).not.toContain("only-b");
    expect(text).not.toContain("/Users/me");
  });

  test("empty shared files print none; empty folders show zeros", () => {
    const r = buildCompareFolders({ root: "/Users/me/empty", rows: [] }, { root: "/Users/me/other", rows: [] }, { now: SYNTH_NOW, days: 7, home: "/Users/me" });
    const text = compareFoldersText(r);
    expect(text.startsWith("Comparing A and B in the last 7 days.\n  A  ~/empty\n  B  ~/other\n")).toBe(true);
    expect(text).toMatch(/  sessions\s+0\s+0\s+0\s+-/);
    expect(text).toMatch(/  prompts\s+-\s+-\s+-\s+-/);
    expect(text).toContain("Agents seen\n  A  none\n  B  none\n");
    expect(text).toContain("Shared files (edited in both folders): 0\n  none\n");
  });
});

describe("compare-folders: CLI", () => {
  const cli = path.join(import.meta.dir, "..", "src", "index.ts");

  test("flags: compare-folders <A> <B> [--days N] [--folder <dir>] [--json]", () => {
    expect(parseArgs(["compare-folders", "alpha", "beta", "--days", "7", "--json"], {})).toMatchObject({
      command: "compare-folders", compareFolders: ["alpha", "beta"], days: 7, json: true, live: false,
    });
    expect(parseArgs(["compare-folders", "alpha", "beta"], {})).toMatchObject({ command: "compare-folders", days: 30, live: false });
    expect(parseArgs(["compare-folders", "alpha", "beta", "--folder", "projects"], {})).toMatchObject({ folder: "projects", days: 30 });
    expect(() => parseArgs(["compare-folders"], {})).toThrow("compare-folders needs two folders: vibe-atlas compare-folders <A> <B> [--days N] [--json].");
    expect(() => parseArgs(["compare-folders", "alpha"], {})).toThrow(UsageError);
    expect(() => parseArgs(["compare-folders", "alpha", " "], {})).toThrow(UsageError);
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "gamma"], {})).toThrow("unexpected argument gamma.");
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "--days", "0"], {})).toThrow("--days needs a whole number of days (1 or more).");
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "--days", "x"], {})).toThrow(UsageError);
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "--min-agents", "2"], {})).toThrow("--min-agents applies only to overlaps.");
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "--open"], {})).toThrow("--open applies only to recap and sessions.");
<<<<<<< HEAD
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline and weekly.");
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands and projects.");
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["agents", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, weekly and projects.");
=======
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report and search.");
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands, projects and agent-report.");
    expect(() => parseArgs(["compare-folders", "alpha", "beta", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["agents", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, agent-report and projects.");
>>>>>>> 8c58ca5 (agent-report: one agent's habits in a folder (top files, commands, risky commands))
    expect(() => parseArgs(["agents", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-folders and file-history (name the folder with --folder <dir>).");
    expect(HELP).toContain("vibe-atlas compare-folders <A> <B> [--days N] [--json]");
    expect(HELP).toContain("compare two folders' agent activity side by side");
  });

  test("CLI: two synthetic folders print the table and the JSON object", () => {
    const text = execFileSync(process.execPath, [cli, "compare-folders", ALPHA, BETA], { env: ENV, encoding: "utf8" });
    expect(text.startsWith("Comparing A and B in the last 30 days.\n")).toBe(true);
    expect(text).toContain(`  A  ${shown(ALPHA)}\n  B  ${shown(BETA)}\n`);
    expect(text).toMatch(/  sessions\s+3\s+4\s+-1\s+B/);
    expect(text).toMatch(/  prompts\s+3\s+4\s+-1\s+B/);
    expect(text).toMatch(/  files edited\s+5\s+5\s+0\s+-/);
    expect(text).toMatch(/  commands\s+2\s+1\s+\+1\s+A/);
    expect(text).toMatch(/  active days\s+3\s+1\s+\+2\s+A/);
    expect(text).toContain("Agents seen\n  A  Claude Code 2, Codex 1\n  B  Claude Code 2, Codex 2\n");
    expect(text).toContain("Shared files (edited in both folders): 3");
    expect(text).toMatch(/  2\s+2\s+src\/api\/a\.ts/);
    expect(text).toMatch(/  2\s+1\s+src\/shared\.ts/);
    expect(text).toMatch(/  1\s+1\s+README\.md/);
    // Privacy: no prompt text, no command lines.
    expect(text).not.toContain("secret");
    expect(text).not.toContain("npm test");
    expect(text).not.toContain("npm run lint");

    const json = JSON.parse(execFileSync(process.execPath, [cli, "compare-folders", ALPHA, BETA, "--json"], { env: ENV, encoding: "utf8" }));
    expect(Object.keys(json).sort()).toEqual(["a", "b", "delta", "from", "sharedFiles", "to", "windowDays"]);
    expect(json).toMatchObject({ windowDays: 30 });
    expect(json.to - json.from).toBe(30 * 86_400_000);
    expect(Object.keys(json.a).sort()).toEqual(["activeDays", "agents", "commands", "filesEdited", "folder", "prompts", "sessions"]);
    expect(json.a).toEqual({
      folder: shown(ALPHA),
      sessions: 3,
      prompts: 3,
      filesEdited: 5,
      commands: 2,
      activeDays: 3,
      agents: [
        { agent: "claude-code", sessions: 2 },
        { agent: "codex", sessions: 1 },
      ],
    });
    expect(json.b).toEqual({
      folder: shown(BETA),
      sessions: 4,
      prompts: 4,
      filesEdited: 5,
      commands: 1,
      activeDays: 1,
      agents: [
        { agent: "claude-code", sessions: 2 },
        { agent: "codex", sessions: 2 },
      ],
    });
    expect(json.delta).toEqual({
      sessions: -1,
      prompts: -1,
      filesEdited: 0,
      commands: 1,
      activeDays: 2,
      larger: { sessions: "b", prompts: "b", filesEdited: null, commands: "a", activeDays: "a" },
    });
    expect(json.sharedFiles).toEqual([
      { path: "src/api/a.ts", sessionsA: 2, sessionsB: 2 },
      { path: "src/shared.ts", sessionsA: 2, sessionsB: 1 },
      { path: "README.md", sessionsA: 1, sessionsB: 1 },
    ]);
    expect(JSON.stringify(json)).not.toContain("secret");
    expect(JSON.stringify(json)).not.toContain("npm test");
  });

  test("CLI: --days 7 keeps only ALPHA's newer sessions (BETA becomes zeros); --days 2 is empty", () => {
    const week = JSON.parse(execFileSync(process.execPath, [cli, "compare-folders", ALPHA, BETA, "--days", "7", "--json"], { env: ENV, encoding: "utf8" }));
    expect(week).toMatchObject({ windowDays: 7 });
    expect(week.a).toMatchObject({ sessions: 2, prompts: 2, filesEdited: 3, commands: 1, activeDays: 2 });
    // Codex edited two files in its session, Claude one and ran a command: tie on sessions, Codex first.
    expect(week.a.agents).toEqual([
      { agent: "codex", sessions: 1 },
      { agent: "claude-code", sessions: 1 },
    ]);
    expect(week.b).toEqual({ folder: shown(BETA), sessions: 0, prompts: null, filesEdited: 0, commands: 0, activeDays: 0, agents: [] });
    expect(week.delta.prompts).toBeNull();
    expect(week.sharedFiles).toEqual([]);
    const weekText = execFileSync(process.execPath, [cli, "compare-folders", ALPHA, BETA, "--days", "7"], { env: ENV, encoding: "utf8" });
    expect(weekText).toContain("Comparing A and B in the last 7 days.");
    expect(weekText).toMatch(/  sessions\s+2\s+0\s+\+2\s+A/);
    expect(weekText).toContain("Agents seen\n  A  Codex 1, Claude Code 1\n  B  none\n");
    expect(weekText).toContain("Shared files (edited in both folders): 0\n  none\n");

    const empty = JSON.parse(execFileSync(process.execPath, [cli, "compare-folders", ALPHA, BETA, "--days", "2", "--json"], { env: ENV, encoding: "utf8" }));
    expect(empty.a).toMatchObject({ sessions: 0, prompts: null, filesEdited: 0, commands: 0, activeDays: 0, agents: [] });
    expect(empty.b).toMatchObject({ sessions: 0, prompts: null, filesEdited: 0, commands: 0, activeDays: 0, agents: [] });
    expect(empty.sharedFiles).toEqual([]);
  });

  test("CLI: relative folders, --folder, empty folder, and missing folder errors exit 1", () => {
    // Relative paths resolve against --folder (here the temp root).
    const rel = JSON.parse(execFileSync(process.execPath, [cli, "compare-folders", "alpha", "beta", "--folder", tmp, "--json"], { env: ENV, encoding: "utf8" }));
    expect(rel.a.sessions).toBe(3);
    expect(rel.b.sessions).toBe(4);
    expect(rel.a.folder).toBe(shown(ALPHA));
    // Relative paths resolve against the working directory without --folder.
    const cwdRel = JSON.parse(execFileSync(process.execPath, [cli, "compare-folders", "alpha", "beta", "--json"], { env: ENV, encoding: "utf8", cwd: tmp }));
    expect(cwdRel.a.folder).toBe(shown(ALPHA));

    // A folder that exists with no sessions is zeros, not an error.
    const emptyJson = JSON.parse(execFileSync(process.execPath, [cli, "compare-folders", ALPHA, EMPTY, "--json"], { env: ENV, encoding: "utf8" }));
    expect(emptyJson.b).toEqual({ folder: shown(EMPTY), sessions: 0, prompts: null, filesEdited: 0, commands: 0, activeDays: 0, agents: [] });

    // Missing folders: clear error on stderr, exit status 1.
    const missingB = spawnSync(process.execPath, [cli, "compare-folders", ALPHA, path.join(tmp, "nope")], { env: ENV, encoding: "utf8" });
    expect(missingB.status).toBe(1);
    expect(missingB.stderr).toContain("vibe-atlas: Folder B not found:");
    expect(missingB.stderr).toContain("nope");
    const missingA = spawnSync(process.execPath, [cli, "compare-folders", path.join(tmp, "gone"), BETA], { env: ENV, encoding: "utf8" });
    expect(missingA.status).toBe(1);
    expect(missingA.stderr).toContain("vibe-atlas: Folder A not found:");
    expect(missingA.stderr).toContain("gone");
    // A file is not a folder.
    const file = path.join(tmp, "file.txt");
    fs.writeFileSync(file, "x\n");
    const notDir = spawnSync(process.execPath, [cli, "compare-folders", ALPHA, file], { env: ENV, encoding: "utf8" });
    expect(notDir.status).toBe(1);
    expect(notDir.stderr).toContain("vibe-atlas: Not a folder:");
  });
});

describe("compare_folders (MCP)", () => {
  test("the tool is listed and compares two folders", async () => {
    const previousClaude = process.env.CLAUDE_CONFIG_DIR;
    const previousCodex = process.env.CODEX_HOME;
    process.env.CLAUDE_CONFIG_DIR = CONFIG;
    process.env.CODEX_HOME = CODEX;
    const store = await AtlasStore.create(tmp, { cacheMs: 60_000 });
    const server = createServer({ store, loadUi: async () => "<html></html>" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "compare-folders-test", version: "0.0.0" });
    try {
      await client.connect(clientSide);
      const { tools } = await client.listTools();
      const tool = tools.find((t) => t.name === "compare_folders");
      expect(tool).toBeDefined();
      expect(tool?.annotations?.readOnlyHint).toBe(true);

      // Relative paths resolve against the workspace root (tmp).
      const result = (await client.callTool({ name: "compare_folders", arguments: { a: "alpha", b: "beta", days: 30 } })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      expect(result.isError ?? false).toBe(false);
      const text = result.content.map((c) => c.text ?? "").join("\n");
      expect(text).toContain("Comparing A and B in the last 30 days.");
      expect(text).toMatch(/  sessions\s+3\s+4\s+-1\s+B/);
      expect(text).toContain("Shared files (edited in both folders): 3");
      expect(text).toMatch(/  2\s+2\s+src\/api\/a\.ts/);
      expect(text).not.toContain("secret");
      expect(text).not.toContain("npm test");

      // Absolute paths inside the root work too; a 7-day window leaves BETA at zeros.
      const week = (await client.callTool({ name: "compare_folders", arguments: { a: ALPHA, b: BETA, days: 7 } })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      expect(week.isError ?? false).toBe(false);
      const weekText = week.content.map((c) => c.text ?? "").join("\n");
      expect(weekText).toMatch(/  sessions\s+2\s+0\s+\+2\s+A/);
      expect(weekText).toContain("Shared files (edited in both folders): 0");

      // A folder that does not exist is an error for the tool.
      const missing = (await client.callTool({ name: "compare_folders", arguments: { a: "alpha", b: "nope" } })) as { isError?: boolean; content: { text?: string }[] };
      expect(missing.isError).toBe(true);
      expect(missing.content.map((c) => c.text ?? "").join("\n")).toContain("Directory not found");

      // Schema validation: blank folders and days out of range are refused.
      const blank = (await client.callTool({ name: "compare_folders", arguments: { a: " ", b: "beta" } })) as { isError?: boolean };
      expect(blank.isError).toBe(true);
      const badDays = (await client.callTool({ name: "compare_folders", arguments: { a: "alpha", b: "beta", days: 0 } })) as { isError?: boolean };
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
