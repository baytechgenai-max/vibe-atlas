import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { buildFileHistory, fileHistoryText, matchesFile, normalizeFileQuery } from "../src/activity-file-history.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { createServer } from "../src/server.ts";
import { listSessions } from "../src/session-list.ts";
import { AtlasStore } from "../src/store.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-file-history-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const REPO = path.join(tmp, "repo");
const CONFIG = path.join(tmp, "claude");
const CODEX = path.join(tmp, "codex");
const EMPTY = path.join(tmp, "empty");
const ENV = { ...process.env, CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX };
const FOLDER = path.join(CONFIG, "projects", REPO.replace(/[^A-Za-z0-9]/g, "-"));
fs.mkdirSync(FOLDER, { recursive: true });
fs.mkdirSync(path.join(REPO, "src", "api"), { recursive: true });
fs.mkdirSync(path.join(REPO, "docs"), { recursive: true });
fs.mkdirSync(EMPTY, { recursive: true });

/** Local wall-clock time as an ISO string, so timestamps do not depend on the machine's timezone. */
const at = (day: number, h: number, m: number, s = 0) => new Date(2026, 11, day, h, m, s).toISOString();
const ms = (day: number, h: number, m: number, s = 0) => new Date(2026, 11, day, h, m, s).getTime();

let n = 0;
function call(session: string, name: string, input: object, timestamp: string, toolUseResult?: object): string[] {
  const id = `toolu_${++n}`;
  const base = { cwd: REPO, sessionId: session, timestamp };
  return [
    JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult }),
  ];
}
const patch = (plus: number, minus: number) => ({ structuredPatch: [{ lines: [...Array(plus).fill("+SECRET_FILE_CONTENT"), ...Array(minus).fill("-b")] }] });
const prompt = (session: string, text: string, timestamp: string) =>
  JSON.stringify({ type: "user", cwd: REPO, sessionId: session, timestamp, message: { role: "user", content: text } });

function writeClaude(id: string, lines: string[], mtime: Date): void {
  fs.writeFileSync(path.join(FOLDER, `${id}.jsonl`), lines.join("\n") + "\n");
  fs.utimesSync(path.join(FOLDER, `${id}.jsonl`), mtime, mtime);
}
function writeCodex(lines: string[], mtime: Date): void {
  const folder = path.join(CODEX, "sessions", "2026", "12", "17");
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "rollout-2026-12-17T10-08-00-019c0000-aaaa-bbbb-cccc-000000000001.jsonl");
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, mtime, mtime);
}
function codexPatch(callId: string, timestamp: string, input: string): string[] {
  return [
    JSON.stringify({ timestamp, type: "response_item", payload: { type: "custom_tool_call", call_id: callId, name: "apply_patch", input } }),
    JSON.stringify({ timestamp, type: "response_item", payload: { type: "custom_tool_call_output", call_id: callId, output: "Success" } }),
  ];
}

// Three sessions, two agents, all touching src/api/a.ts.
// Claude A (Dec 15 10:00-10:10): edits a.ts twice, reads b.ts only, edits docs/guide.md.
const A = "aaaa1111-claude-a";
writeClaude(
  A,
  [
    prompt(A, "Please update a.ts and fix the login flow", at(15, 10, 0)),
    ...call(A, "Edit", { file_path: path.join(REPO, "src/api/a.ts"), old_string: "x", new_string: "SECRET_FILE_CONTENT" }, at(15, 10, 2), patch(2, 1)),
    ...call(A, "Edit", { file_path: path.join(REPO, "src/api/a.ts"), old_string: "x", new_string: "y" }, at(15, 10, 5), patch(1, 0)),
    ...call(A, "Read", { file_path: path.join(REPO, "src/api/b.ts") }, at(15, 10, 6), { type: "text", file: { filePath: path.join(REPO, "src/api/b.ts") } }),
    ...call(A, "Edit", { file_path: path.join(REPO, "docs/guide.md"), old_string: "x", new_string: "y" }, at(15, 10, 7), patch(1, 0)),
    ...call(A, "Bash", { command: "npm test --secret COMMAND_MARKER" }, at(15, 10, 9), {}),
  ],
  new Date(2026, 11, 15, 10, 10, 0),
);

// Claude C (Dec 16 09:00-09:04): reads a.ts and b.ts only; its prompt does not name the file.
const C = "cccc3333-claude-c";
writeClaude(
  C,
  [
    prompt(C, "explain what this module does", at(16, 9, 0)),
    ...call(C, "Read", { file_path: path.join(REPO, "src/api/a.ts") }, at(16, 9, 1), { type: "text", file: { filePath: path.join(REPO, "src/api/a.ts") } }),
    ...call(C, "Read", { file_path: path.join(REPO, "src/api/b.ts") }, at(16, 9, 2), { type: "text", file: { filePath: path.join(REPO, "src/api/b.ts") } }),
  ],
  new Date(2026, 11, 16, 9, 4, 0),
);

// Codex B (Dec 17 10:08-10:15): patches a.ts, adds src/util.ts.
const B = "019c0000-aaaa-bbbb-cccc-000000000001";
writeCodex(
  [
    JSON.stringify({ timestamp: at(17, 10, 8), type: "session_meta", payload: { id: B, cwd: REPO, timestamp: at(17, 10, 8) } }),
    JSON.stringify({ timestamp: at(17, 10, 8, 10), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "refactor a.ts to use the new API" }] } }),
    ...codexPatch("p", at(17, 10, 10), `*** Begin Patch\n*** Update File: src/api/a.ts\n@@\n-x\n+y\n*** End Patch`),
    ...codexPatch("q", at(17, 10, 12), `*** Begin Patch\n*** Add File: ${path.join(REPO, "src/util.ts")}\n+u\n*** End Patch`),
  ],
  new Date(2026, 11, 17, 10, 15, 0),
);

async function rows(): Promise<SessionRow[]> {
  return (
    await listSessions([REPO], {
      env: ENV,
      limit: Infinity,
      fileEdits: true,
      paths: true,
      fileReads: true,
      prompts: true,
      promptMax: 100,
    })
  ).rows;
}

const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
function cli(args: string[], env: Record<string, string | undefined> = ENV): string {
  return execFileSync(process.execPath, [CLI, ...args], { env, encoding: "utf8" });
}

describe("file-history matching", () => {
  test("full path suffix, basename (case-sensitive) and directory prefix", () => {
    const q = (s: string, root = "/repo") => normalizeFileQuery(s, root);
    expect(matchesFile("src/api/a.ts", q("a.ts"))).toBe(true);
    expect(matchesFile("src/api/a.ts", q("api/a.ts"))).toBe(true);
    expect(matchesFile("src/api/a.ts", q("src/api/a.ts"))).toBe(true);
    expect(matchesFile("src/api/a.ts", q("rc/api/a.ts"))).toBe(false);
    expect(matchesFile("src/api/a.ts", q("A.TS"))).toBe(false);
    expect(matchesFile("src/api/a.ts", q("a.ts", "/Users/me/proj"))).toBe(true);
    // A directory prefix matches the files under it, and not a sibling that merely starts with it.
    expect(matchesFile("src/api/a.ts", q("src/api"))).toBe(true);
    expect(matchesFile("src/api/a.ts", q("src/api/"))).toBe(true);
    expect(matchesFile("src/apix.ts", q("src/api"))).toBe(false);
    expect(matchesFile("src/api", q("src/api/"))).toBe(false);
    expect(matchesFile("docs/guide.md", q("src/api"))).toBe(false);
    // Absolute paths: inside the folder made relative, outside the folder match nothing.
    expect(normalizeFileQuery("/repo/src/api/a.ts", "/repo")).toMatchObject({ relative: "src/api/a.ts", outside: false });
    expect(matchesFile("src/api/a.ts", q("/repo/src/api/a.ts"))).toBe(true);
    expect(normalizeFileQuery("/elsewhere/a.ts", "/repo")).toMatchObject({ outside: true });
    expect(matchesFile("src/api/a.ts", q("/elsewhere/a.ts"))).toBe(false);
    // ~ is expanded against the home folder.
    expect(normalizeFileQuery("~/proj/src/api/a.ts", "/Users/me/proj", "/Users/me")).toMatchObject({ relative: "src/api/a.ts", outside: false });
    // The folder itself as a directory prefix matches every file.
    expect(matchesFile("src/api/a.ts", q("/repo/", "/repo"))).toBe(true);
    // ./ and repeated slashes are dropped.
    expect(matchesFile("src/api/a.ts", q("./src//api/a.ts"))).toBe(true);
  });

  test("Windows paths: drive letters, backslashes, UNC and ~, compared case-insensitively", () => {
    const win = (s: string, root: string, home = "C:\\Users\\Ana") => normalizeFileQuery(s, root, home);
    // An absolute path inside the folder is relative, with either slash and any case on the drive.
    expect(win("C:\\proj\\src\\api\\a.ts", "C:\\proj")).toMatchObject({ relative: "src/api/a.ts", outside: false, dirOnly: false });
    expect(matchesFile("src/api/a.ts", win("C:\\proj\\src\\api\\a.ts", "C:\\proj"))).toBe(true);
    expect(win("c:/PROJ/src/api/a.ts", "C:\\Proj")).toMatchObject({ relative: "src/api/a.ts", outside: false });
    expect(matchesFile("src/api/a.ts", win("c:/PROJ/src/api/a.ts", "C:\\Proj"))).toBe(true);
    expect(win("C:\\proj\\", "C:\\proj")).toMatchObject({ relative: "", dirOnly: true, outside: false });
    expect(matchesFile("src/api/a.ts", win("C:\\proj\\", "C:\\proj"))).toBe(true);
    expect(matchesFile("src/api/a.ts", win("C:\\proj\\src\\api\\", "C:\\proj"))).toBe(true);
    expect(matchesFile("src/apix.ts", win("C:\\proj\\src\\api", "C:\\proj"))).toBe(false);
    // Outside the folder: another folder or another drive.
    expect(win("C:\\other\\a.ts", "C:\\proj")).toMatchObject({ outside: true });
    expect(win("D:\\proj\\src\\api\\a.ts", "C:\\proj")).toMatchObject({ outside: true });
    expect(win("C:\\other\\", "C:\\proj")).toMatchObject({ outside: true });
    expect(win("D:/proj/src/api/a.ts", "C:\\proj")).toMatchObject({ outside: true });
    expect(matchesFile("src/api/a.ts", win("D:\\proj\\src\\api\\a.ts", "C:\\proj"))).toBe(false);
    // ~ expanded against a Windows home, then made relative to the folder.
    expect(win("~\\proj\\src\\api\\a.ts", "C:\\Users\\Ana\\proj")).toMatchObject({ relative: "src/api/a.ts", outside: false });
    expect(matchesFile("src/api/a.ts", win("~\\proj\\src\\api\\a.ts", "C:\\Users\\Ana\\proj"))).toBe(true);
    expect(win("~\\elsewhere\\a.ts", "C:\\Users\\Ana\\proj")).toMatchObject({ outside: true });
    // UNC folders.
    expect(win("\\\\srv\\share\\proj\\src\\api\\a.ts", "\\\\srv\\share\\proj")).toMatchObject({ relative: "src/api/a.ts", outside: false });
    expect(win("\\\\other\\share\\a.ts", "\\\\srv\\share\\proj")).toMatchObject({ outside: true });
    // A Windows absolute path is not inside a POSIX folder, and the other way round.
    expect(win("C:\\proj\\src\\api\\a.ts", "/repo")).toMatchObject({ outside: true });
    expect(normalizeFileQuery("/other/a.ts", "C:\\proj", "C:\\Users\\Ana")).toMatchObject({ outside: true });
  });
});

describe("file history", () => {
  test("lists every session that touched a file across agents, oldest first", async () => {
    const history = buildFileHistory(REPO, await rows(), { path: "src/api/a.ts" });
    expect(history.total).toBe(3);
    expect(history.agentCount).toBe(2);
    expect(history.agents).toEqual(["claude-code", "codex"]);
    expect(history.firstTouched).toBe(ms(15, 10, 2));
    expect(history.lastTouched).toBe(ms(17, 10, 12));
    expect(history.sessions.map((s) => [s.id, s.agent, s.action])).toEqual([
      [A, "claude-code", "edited"],
      [C, "claude-code", "read"],
      [B, "codex", "edited"],
    ]);
    // Edited: edit counts, line counts and the last edit time.
    expect(history.sessions[0]).toMatchObject({
      id: A,
      start: ms(15, 10, 2),
      end: ms(15, 10, 9),
      action: "edited",
      edits: 2,
      added: 3,
      removed: 1,
      created: false,
      deleted: false,
      lastEdited: ms(15, 10, 5),
      files: ["src/api/a.ts"],
      prompts: ["Please update a.ts and fix the login flow"],
    });
    // Read only: no edit counts, and the prompt is left out because it does not name the file.
    expect(history.sessions[1]).toEqual({
      id: C,
      agent: "claude-code",
      start: ms(16, 9, 1),
      end: ms(16, 9, 2),
      title: "no edits; 2 files read",
      action: "read",
      files: ["src/api/a.ts"],
      prompts: [],
    });
    expect(history.sessions[2]).toMatchObject({
      id: B,
      agent: "codex",
      start: ms(17, 10, 8),
      end: ms(17, 10, 12),
      action: "edited",
      edits: 1,
      added: 1,
      removed: 1,
      prompts: ["refactor a.ts to use the new API"],
    });
  });

  test("basename match finds the same sessions; the basename is case-sensitive", async () => {
    const list = await rows();
    const byBase = buildFileHistory(REPO, list, { path: "a.ts" });
    expect(byBase.sessions.map((s) => s.id)).toEqual([A, C, B]);
    expect(byBase.path).toBe("a.ts");
    const bySuffix = buildFileHistory(REPO, list, { path: "api/a.ts" });
    expect(bySuffix.sessions.map((s) => s.id)).toEqual([A, C, B]);
    const wrongCase = buildFileHistory(REPO, list, { path: "A.TS" });
    expect(wrongCase.total).toBe(0);
    expect(fileHistoryText(wrongCase, "repo")).toBe("No session touched A.TS in repo.");
    // A file that no session touched.
    const none = buildFileHistory(REPO, list, { path: "src/nope.ts" });
    expect(none.total).toBe(0);
    expect(none.agents).toEqual([]);
    expect(none.firstTouched).toBeNull();
    expect(none.lastTouched).toBeNull();
    expect(fileHistoryText(none, "repo")).toBe("No session touched src/nope.ts in repo.");
  });

  test("directory prefix matches every file under it, and lists the matched files per session", async () => {
    const list = await rows();
    const dir = buildFileHistory(REPO, list, { path: "src/api" });
    expect(dir.sessions.map((s) => [s.id, s.action, s.files])).toEqual([
      [A, "edited", ["src/api/a.ts", "src/api/b.ts"]],
      [C, "read", ["src/api/a.ts", "src/api/b.ts"]],
      [B, "edited", ["src/api/a.ts"]],
    ]);
    // A is the only one that edited a.ts; b.ts was only read there.
    expect(dir.sessions[0]!.edits).toBe(2);
    expect(dir.sessions[1]!.edits).toBeUndefined();
    // Directory with a trailing slash matches the same.
    expect(buildFileHistory(REPO, list, { path: "src/api/" }).sessions.map((s) => s.id)).toEqual([A, C, B]);
    // Only files under docs/.
    const docs = buildFileHistory(REPO, list, { path: "docs" });
    expect(docs.sessions.map((s) => s.id)).toEqual([A]);
    expect(docs.sessions[0]).toMatchObject({ action: "edited", files: ["docs/guide.md"] });
  });

  test("--agent keeps one agent's sessions", async () => {
    const list = await rows();
    const codex = buildFileHistory(REPO, list, { path: "a.ts", agent: "codex" });
    expect(codex.agent).toBe("codex");
    expect(codex.sessions.map((s) => s.id)).toEqual([B]);
    expect(codex.agentCount).toBe(1);
    const claude = buildFileHistory(REPO, list, { path: "a.ts", agent: "claude-code" });
    expect(claude.sessions.map((s) => s.id)).toEqual([A, C]);
    expect(claude.firstTouched).toBe(ms(15, 10, 2));
    expect(claude.lastTouched).toBe(ms(16, 9, 2));
  });

  test("a session that only changed the file by a shell command counts as changed", () => {
    const base: SessionRow = { index: 1, id: "s", agent: "cursor", modified: 5000, start: 1000, end: 5000, toolCalls: 1, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 1, areas: [], title: "t", titleFrom: "edits" };
    const row: SessionRow = { ...base, files: ["src/cmd.ts"] };
    const history = buildFileHistory("/x", [row], { path: "cmd.ts" });
    expect(history.sessions[0]).toMatchObject({ id: "s", action: "changed", files: ["src/cmd.ts"], prompts: [] });
    expect(history.sessions[0]!.edits).toBeUndefined();
    expect(fileHistoryText(history, "x")).toContain("changed by a command");
  });

  test("home folder is written ~, secrets are masked and the prompt is cut to ~100 characters", () => {
    const base: SessionRow = { index: 1, id: "s", agent: "claude-code", modified: 5000, start: 1000, end: 5000, toolCalls: 1, subagents: 0, edited: 1, created: 0, outside: 1, added: 1, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" };
    const long = `please update secret.ts with ghp_abcdefghijklmnopqrstuvwxyz0123456789 ${"x".repeat(120)}`;
    const row: SessionRow = {
      ...base,
      prompt: long,
      fileEdits: [{ path: "/Users/ana/work/app/secret.ts", edits: 1, added: 1, removed: 0, created: false, deleted: false, test: false, at: 2000 }],
      prompts: undefined,
    };
    const history = buildFileHistory("/Users/ana/work/app", [row], { path: "/Users/ana/work/app/secret.ts", home: "/Users/ana" });
    expect(history.path).toBe("~/work/app/secret.ts");
    expect(history.sessions[0]!.files).toEqual(["~/work/app/secret.ts"]);
    // The prompt mentions secret.ts: masked, and short enough for a terminal line.
    expect(history.sessions[0]!.prompts).toHaveLength(1);
    expect(history.sessions[0]!.prompts[0]).not.toContain("ghp_");
    expect(history.sessions[0]!.prompts[0]!.length).toBeLessThanOrEqual(100);
    const text = fileHistoryText(history, "app");
    expect(text).toContain("~/work/app/secret.ts");
    expect(text).not.toContain("/Users/ana");
    expect(text).not.toContain("ghp_");
    // A title with the home folder in it is scrubbed too.
    const titled = buildFileHistory("/Users/ana/work/app", [{ ...row, title: "edit /Users/ana/work/app/secret.ts" }], { path: "secret.ts", home: "/Users/ana" });
    expect(titled.sessions[0]!.title).toBe("edit ~/work/app/secret.ts");
  });

  test("text: summary line, oldest first, action, agent, time, title, id and prompts", async () => {
    const history = buildFileHistory(REPO, await rows(), { path: "a.ts" });
    const text = fileHistoryText(history, "repo");
    const lines = text.split("\n");
    expect(lines[0]).toMatch(/^File history for a\.ts in repo: 3 sessions, 2 agents, first touched \d{4}-\d{2}-\d{2} \d{2}:\d{2}, last touched \d{4}-\d{2}-\d{2} \d{2}:\d{2}\.$/);
    expect(lines[1]).toBe("");
    expect(lines[2]).toContain("Claude Code");
    expect(lines[2]).toContain("edited (2 edits)");
    expect(lines[2]).toContain(A);
    expect(lines[3]).toBe("     prompt: Please update a.ts and fix the login flow");
    expect(lines[4]).toContain("read only");
    expect(lines[4]).toContain(C);
    expect(lines[5]).toContain("Codex");
    expect(lines[5]).toContain("edited (1 edit)");
    expect(lines[5]).toContain(B);
    expect(lines[6]).toBe("     prompt: refactor a.ts to use the new API");
    // Order in the text: A before C before B.
    expect(text.indexOf(A)).toBeLessThan(text.indexOf(C));
    expect(text.indexOf(C)).toBeLessThan(text.indexOf(B));
    expect(text).toContain("Touched = edited in the folder, read there but never edited (read only), or changed by a shell command (from git).");
    expect(text).toContain("Prompts are each session's recorded prompt");
    // Never file contents, commands or absolute paths.
    for (const marker of ["SECRET_FILE_CONTENT", "COMMAND_MARKER", "npm test"]) expect(text).not.toContain(marker);
    expect(text).not.toContain(tmp);
    // Directory query: the session's matched files are listed when there is more than one.
    const dirText = fileHistoryText(buildFileHistory(REPO, await rows(), { path: "src/api" }), "repo");
    expect(dirText).toContain("     files: src/api/a.ts, src/api/b.ts");
  });
});

describe("file-history CLI", () => {
  test("flags: file-history <path> [--folder <dir>] [--agent <name>] [--json]", () => {
    expect(parseArgs(["file-history", "src/a.ts", "--folder", "some/dir", "--agent", "codex", "--json"], {})).toMatchObject({
      command: "file-history",
      filePath: "src/a.ts",
      folder: "some/dir",
      dir: "some/dir",
      agent: "codex",
      json: true,
      live: false,
    });
    expect(parseArgs(["file-history", "a.ts"], {}).folder).toBeUndefined();
    expect(parseArgs(["file-history", "a.ts", "--agent", "claude"], {}).agent).toBe("claude-code");
    expect(HELP).toContain("vibe-atlas file-history <path>");
    expect(() => parseArgs(["file-history"], {})).toThrow(UsageError);
    expect(() => parseArgs(["file-history", "  "], {})).toThrow(/file-history needs a file path/);
    expect(() => parseArgs(["file-history", "a.ts", "b.ts"], {})).toThrow(/unexpected argument b\.ts/);
<<<<<<< HEAD
    expect(() => parseArgs(["file-history", "a.ts", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, weekly and projects.");
    expect(() => parseArgs(["file-history", "a.ts", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands and projects.");
=======
    expect(() => parseArgs(["file-history", "a.ts", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, agent-report and projects.");
    expect(() => parseArgs(["file-history", "a.ts", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands, projects and agent-report.");
>>>>>>> 8c58ca5 (agent-report: one agent's habits in a folder (top files, commands, risky commands))
    expect(() => parseArgs(["file-history", "a.ts", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["scan", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
    expect(() => parseArgs(["agents", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-folders and file-history (name the folder with --folder <dir>).");
  });

  test("text output: both agents' sessions in order, oldest first; no secrets or absolute paths", () => {
    const text = cli(["file-history", "a.ts", "--folder", REPO]);
    expect(text).toMatch(/^File history for a\.ts in repo: 3 sessions, 2 agents, first touched /);
    expect(text).toContain("Claude Code");
    expect(text).toContain("Codex");
    expect(text).toContain("edited (2 edits)");
    expect(text).toContain("read only");
    expect(text).toContain("Please update a.ts and fix the login flow");
    expect(text).toContain("refactor a.ts to use the new API");
    expect(text.indexOf(A)).toBeLessThan(text.indexOf(C));
    expect(text.indexOf(C)).toBeLessThan(text.indexOf(B));
    for (const marker of ["SECRET_FILE_CONTENT", "COMMAND_MARKER", "npm test"]) expect(text).not.toContain(marker);
    expect(text).not.toContain(tmp);
  });

  test("--json prints the structured object", () => {
    const out = JSON.parse(cli(["file-history", "src/api/a.ts", "--folder", REPO, "--json"])) as Record<string, unknown>;
    expect(out).toMatchObject({
      root: REPO,
      path: "src/api/a.ts",
      agent: "auto",
      total: 3,
      agentCount: 2,
      agents: ["claude-code", "codex"],
      firstTouched: ms(15, 10, 2),
      lastTouched: ms(17, 10, 12),
    });
    expect(Object.keys(out)).toEqual(["root", "path", "agent", "total", "agentCount", "agents", "firstTouched", "lastTouched", "sessions", "ms"]);
    const sessions = out.sessions as Record<string, unknown>[];
    expect(sessions.map((s) => [s.id, s.agent, s.action])).toEqual([
      [A, "claude-code", "edited"],
      [C, "claude-code", "read"],
      [B, "codex", "edited"],
    ]);
    expect(Object.keys(sessions[0]!)).toEqual(["id", "agent", "start", "end", "title", "action", "edits", "added", "removed", "created", "deleted", "lastEdited", "files", "prompts"]);
    expect(Object.keys(sessions[1]!)).toEqual(["id", "agent", "start", "end", "title", "action", "files", "prompts"]);
    const raw = JSON.stringify(out);
    for (const marker of ["SECRET_FILE_CONTENT", "COMMAND_MARKER", "npm test"]) expect(raw).not.toContain(marker);
    // Only `root` (the folder, as in the timeline and digest) names the folder's absolute path.
    expect(JSON.stringify(out.sessions)).not.toContain(tmp);
  });

  test("an absolute path inside the folder (a drive letter on Windows) matches like a relative one", () => {
    const abs = path.join(REPO, "src", "api", "a.ts");
    const out = JSON.parse(cli(["file-history", abs, "--folder", REPO, "--json"])) as { total: number; path: string; sessions: { id: string }[] };
    expect(out.total).toBe(3);
    expect(out.sessions.map((s) => s.id)).toEqual([A, C, B]);
    expect(out.path.endsWith("src/api/a.ts") || out.path.endsWith("src\\api\\a.ts")).toBe(true);
  });

  test("--agent and directory prefix filter; unknown path exits 0 with a clear message", () => {
    const codex = JSON.parse(cli(["file-history", "a.ts", "--folder", REPO, "--agent", "codex", "--json"])) as { sessions: { id: string }[]; agent: string };
    expect(codex.agent).toBe("codex");
    expect(codex.sessions.map((s) => s.id)).toEqual([B]);
    const dir = JSON.parse(cli(["file-history", "src/api", "--folder", REPO, "--json"])) as { total: number; sessions: { files: string[] }[] };
    expect(dir.total).toBe(3);
    expect(dir.sessions[0]!.files).toEqual(["src/api/a.ts", "src/api/b.ts"]);
    // No match: text and JSON both exit 0.
    expect(cli(["file-history", "src/nope.ts", "--folder", REPO])).toBe("No session touched src/nope.ts in repo.\n");
    const none = JSON.parse(cli(["file-history", "src/nope.ts", "--folder", REPO, "--json"])) as Record<string, unknown>;
    expect(none).toMatchObject({ total: 0, agentCount: 0, agents: [], firstTouched: null, lastTouched: null, sessions: [] });
    // A folder with no sessions at all: same clear message.
    expect(cli(["file-history", "a.ts", "--folder", EMPTY])).toBe("No session touched a.ts in empty.\n");
  });
});

describe("file_history (MCP)", () => {
  test("the tool is listed and answers with text and structured data", async () => {
    const previousClaude = process.env.CLAUDE_CONFIG_DIR;
    const previousCodex = process.env.CODEX_HOME;
    process.env.CLAUDE_CONFIG_DIR = CONFIG;
    process.env.CODEX_HOME = CODEX;
    const store = await AtlasStore.create(REPO, { cacheMs: 60_000 });
    const server = createServer({ store, loadUi: async () => "<html></html>" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "file-history-test", version: "0.0.0" });
    try {
      await client.connect(clientSide);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toContain("file_history");
      const result = (await client.callTool({ name: "file_history", arguments: { file: "a.ts", path: REPO } })) as {
        content: { type: string; text?: string }[];
        structuredContent?: Record<string, unknown>;
        isError?: boolean;
      };
      expect(result.isError ?? false).toBe(false);
      const text = result.content.map((c) => c.text ?? "").join("\n");
      expect(text).toMatch(/^File history for a\.ts in repo: 3 sessions, 2 agents, first touched /);
      expect(text.indexOf(A)).toBeLessThan(text.indexOf(C));
      expect(text.indexOf(C)).toBeLessThan(text.indexOf(B));
      expect(result.structuredContent).toMatchObject({ path: "a.ts", agent: "auto", total: 3, agentCount: 2, agents: ["claude-code", "codex"] });
      expect((result.structuredContent!.sessions as unknown[]).length).toBe(3);
      const codex = (await client.callTool({ name: "file_history", arguments: { file: "a.ts", path: REPO, agent: "codex" } })) as {
        structuredContent?: Record<string, unknown>;
      };
      expect(codex.structuredContent).toMatchObject({ agent: "codex", total: 1 });
      const none = (await client.callTool({ name: "file_history", arguments: { file: "src/nope.ts", path: REPO } })) as {
        content: { type: string; text?: string }[];
      };
      expect(none.content.map((c) => c.text ?? "").join("\n")).toBe("No session touched src/nope.ts in repo.");
      // An empty file argument is refused by the schema.
      const bad = (await client.callTool({ name: "file_history", arguments: { file: "   ", path: REPO } }).then((r) => (r as { isError?: boolean }).isError === true, () => true)) as boolean;
      expect(bad).toBe(true);
    } finally {
      await client.close();
      await server.close();
      if (previousClaude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previousClaude;
      if (previousCodex === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previousCodex;
    }
  }, 30_000);
});
