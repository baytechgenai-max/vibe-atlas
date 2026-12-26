import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFiles, DEFAULT_FILE_LIMIT, filesText } from "../src/activity-files.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { listSessions } from "../src/session-list.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-files-")));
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
  const folder = path.join(CODEX, "sessions", "2026", "12", "15");
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `rollout-2026-12-15T10-08-00-019c0000-aaaa-bbbb-cccc-000000000001.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, mtime, mtime);
}
function codexPatch(callId: string, timestamp: string, input: string): string[] {
  return [
    JSON.stringify({ timestamp, type: "response_item", payload: { type: "custom_tool_call", call_id: callId, name: "apply_patch", input } }),
    JSON.stringify({ timestamp, type: "response_item", payload: { type: "custom_tool_call_output", call_id: callId, output: "Success" } }),
  ];
}

// Three sessions, two agents.
// Claude A (Dec 15 10:00-10:10): a.ts twice, README.md, src/old.ts.
const A = "aaaa1111-claude-a";
writeClaude(
  A,
  [
    prompt(A, "PROMPT_MARKER first secret prompt", at(15, 10, 0)),
    ...call(A, "Edit", { file_path: path.join(REPO, "src/api/a.ts"), old_string: "x", new_string: "SECRET_FILE_CONTENT" }, at(15, 10, 2), patch(2, 1)),
    ...call(A, "Edit", { file_path: path.join(REPO, "src/api/a.ts"), old_string: "x", new_string: "y" }, at(15, 10, 5), patch(1, 0)),
    ...call(A, "Edit", { file_path: path.join(REPO, "README.md"), old_string: "x", new_string: "y" }, at(15, 10, 6), patch(1, 0)),
    ...call(A, "Edit", { file_path: path.join(REPO, "src/old.ts"), old_string: "x", new_string: "y" }, at(15, 10, 2), patch(1, 1)),
    ...call(A, "Bash", { command: "npm test --secret COMMAND_MARKER" }, at(15, 10, 9), {}),
  ],
  new Date(2026, 11, 15, 10, 10, 0),
);

// Codex B (Dec 15 10:08-10:15): a.ts once, lib/x.ts (new), src/util.ts (new, then edited again).
const B = "019c0000-aaaa-bbbb-cccc-000000000001";
writeCodex(
  [
    JSON.stringify({ timestamp: at(15, 10, 8), type: "session_meta", payload: { id: B, cwd: REPO, timestamp: at(15, 10, 8) } }),
    JSON.stringify({ timestamp: at(15, 10, 8, 10), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "CODEX_PROMPT_MARKER secret prompt" }] } }),
    ...codexPatch(
      "p",
      at(15, 10, 10),
      `*** Begin Patch\n*** Update File: src/api/a.ts\n@@\n-x\n+y\n*** Add File: ${path.join(REPO, "lib/x.ts")}\n+a\n+b\n*** End Patch`,
    ),
    ...codexPatch("q", at(15, 10, 12), `*** Begin Patch\n*** Add File: ${path.join(REPO, "src/util.ts")}\n+u\n*** End Patch`),
    ...codexPatch("r", at(15, 10, 13), `*** Begin Patch\n*** Update File: src/util.ts\n@@\n-u\n+v\n+w\n*** End Patch`),
  ],
  new Date(2026, 11, 15, 10, 15, 0),
);

// Claude C (Dec 17 09:00-09:04): a.ts, README.md, docs/guide.md.
const C = "cccc3333-claude-c";
writeClaude(
  C,
  [
    prompt(C, "PROMPT_MARKER third secret prompt", at(17, 9, 0)),
    ...call(C, "Edit", { file_path: path.join(REPO, "README.md"), old_string: "x", new_string: "y" }, at(17, 9, 1), patch(1, 0)),
    ...call(C, "Edit", { file_path: path.join(REPO, "src/api/a.ts"), old_string: "x", new_string: "y" }, at(17, 9, 2), patch(1, 0)),
    ...call(C, "Edit", { file_path: path.join(REPO, "docs/guide.md"), old_string: "x", new_string: "y" }, at(17, 9, 3), patch(1, 0)),
  ],
  new Date(2026, 11, 17, 9, 4, 0),
);

// A folder with one recent session (an hour ago, two edits to recent.ts) and one 500 days old (old.ts),
// for the CLI --days filter against the real clock.
const MIXED = path.join(tmp, "mixed");
const MIXED_CONFIG = path.join(tmp, "mixed-claude");
const MIXED_ENV = { ...process.env, CLAUDE_CONFIG_DIR: MIXED_CONFIG, CODEX_HOME: path.join(EMPTY, "codex") };
{
  const folder = path.join(MIXED_CONFIG, "projects", MIXED.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(MIXED, { recursive: true });
  const now = Date.now();
  const recentStart = now - 60 * 60_000;
  const recentId = "bbbb2222-recent";
  fs.writeFileSync(
    path.join(folder, `${recentId}.jsonl`),
    [
      JSON.stringify({ type: "user", cwd: MIXED, sessionId: recentId, timestamp: new Date(recentStart).toISOString(), message: { role: "user", content: "RECENT_PROMPT_MARKER" } }),
      ...call(recentId, "Edit", { file_path: path.join(MIXED, "recent.ts") }, new Date(recentStart + 60_000).toISOString(), patch(1, 0)),
      ...call(recentId, "Edit", { file_path: path.join(MIXED, "recent.ts") }, new Date(recentStart + 120_000).toISOString(), patch(1, 0)),
    ].join("\n") + "\n",
  );
  fs.utimesSync(path.join(folder, `${recentId}.jsonl`), new Date(recentStart + 180_000), new Date(recentStart + 180_000));
  const oldStart = now - 500 * 86_400_000;
  const oldId = "dddd4444-old";
  fs.writeFileSync(
    path.join(folder, `${oldId}.jsonl`),
    [
      JSON.stringify({ type: "user", cwd: MIXED, sessionId: oldId, timestamp: new Date(oldStart).toISOString(), message: { role: "user", content: "OLD_PROMPT_MARKER" } }),
      ...call(oldId, "Edit", { file_path: path.join(MIXED, "old.ts") }, new Date(oldStart + 60_000).toISOString(), patch(1, 0)),
    ].join("\n") + "\n",
  );
  fs.utimesSync(path.join(folder, `${oldId}.jsonl`), new Date(oldStart + 120_000), new Date(oldStart + 120_000));
}

async function rows(): Promise<SessionRow[]> {
  return (await listSessions([REPO], { env: ENV, limit: Infinity, fileEdits: true })).rows;
}

const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
function cli(args: string[], env: Record<string, string | undefined> = ENV): string {
  return execFileSync(process.execPath, [CLI, ...args], { env, encoding: "utf8" });
}

const ORDER = ["src/api/a.ts", "README.md", "src/util.ts", "docs/guide.md", "lib/x.ts", "src/old.ts"];

describe("files ranking", () => {
  test("ranks files edited across sessions by edits, newest first on ties, sessions counted once each", async () => {
    const list = await rows();
    expect(list).toHaveLength(3);
    expect(list.map((r) => r.fileEdits?.length)).toEqual([3, 3, 3]);
    const r = buildFiles(REPO, list);
    expect(r.total).toBe(3);
    expect(r.windowDays).toBeNull();
    expect(r.agent).toBe("auto");
    expect(r.limit).toBe(DEFAULT_FILE_LIMIT);
    expect(r.limit).toBe(20);
    expect(r.fileCount).toBe(6);
    expect(r.files.map((f) => f.path)).toEqual(ORDER);
    expect(r.files.map((f) => [f.edits, f.sessions])).toEqual([
      [4, 3],
      [2, 2],
      [2, 1],
      [1, 1],
      [1, 1],
      [1, 1],
    ]);
    // Ties on edits go to the most recently edited file.
    expect(r.files.map((f) => f.lastEdited)).toEqual([ms(17, 9, 2), ms(17, 9, 1), ms(15, 10, 13), ms(17, 9, 3), ms(15, 10, 10), ms(15, 10, 2)]);
    expect(r.files[0]).toEqual({
      path: "src/api/a.ts",
      edits: 4,
      sessions: 3,
      added: 5,
      removed: 2,
      created: false,
      deleted: false,
      test: false,
      lastEdited: ms(17, 9, 2),
    });
    expect(r.files[2]).toEqual({
      path: "src/util.ts",
      edits: 2,
      sessions: 1,
      added: 3,
      removed: 1,
      created: true,
      deleted: false,
      test: false,
      lastEdited: ms(15, 10, 13),
    });
    expect(r.files.find((f) => f.path === "lib/x.ts")).toMatchObject({ edits: 1, sessions: 1, added: 2, created: true });
  });

  test("--limit keeps the top N and reports how many files there were", async () => {
    const list = await rows();
    const two = buildFiles(REPO, list, { limit: 2 });
    expect(two.files.map((f) => f.path)).toEqual(["src/api/a.ts", "README.md"]);
    expect(two.fileCount).toBe(6);
    expect(two.limit).toBe(2);
    const none = buildFiles(REPO, list, { limit: 0 });
    expect(none.files).toEqual([]);
    expect(none.fileCount).toBe(6);
  });

  test("--days keeps sessions running inside the window", async () => {
    const list = await rows();
    const now = new Date(2026, 11, 18, 0, 0).getTime();
    const last2 = buildFiles(REPO, list, { days: 2, now });
    expect(last2.windowDays).toBe(2);
    expect(last2.total).toBe(1);
    expect(last2.fileCount).toBe(3);
    // Same one edit each: newest first.
    expect(last2.files.map((f) => f.path)).toEqual(["docs/guide.md", "src/api/a.ts", "README.md"]);
    expect(last2.files.map((f) => [f.edits, f.sessions])).toEqual([[1, 1], [1, 1], [1, 1]]);
    const last3 = buildFiles(REPO, list, { days: 3, now });
    expect(last3.total).toBe(3);
    expect(last3.fileCount).toBe(6);
    // A session that started before the window but was still running inside it is kept.
    const straddle = buildFiles(REPO, list, { days: 1, now: new Date(2026, 11, 16, 10, 7).getTime() });
    expect(straddle.total).toBe(2);
    expect(straddle.files.map((f) => f.path)).toEqual(["src/api/a.ts", "src/util.ts", "lib/x.ts", "README.md", "src/old.ts"]);
    expect(straddle.files[0]).toMatchObject({ edits: 3, sessions: 2 });
  });

  test("--agent keeps only that agent's sessions", async () => {
    const list = await rows();
    const codex = buildFiles(REPO, list, { agent: "codex" });
    expect(codex.agent).toBe("codex");
    expect(codex.total).toBe(1);
    expect(codex.files.map((f) => f.path)).toEqual(["src/util.ts", "lib/x.ts", "src/api/a.ts"]);
    expect(codex.files[0]).toMatchObject({ edits: 2, sessions: 1 });
    expect(codex.files[2]).toMatchObject({ edits: 1, sessions: 1 });
    const claude = buildFiles(REPO, list, { agent: "claude-code" });
    expect(claude.total).toBe(2);
    expect(claude.files.map((f) => f.path)).toEqual(["src/api/a.ts", "README.md", "docs/guide.md", "src/old.ts"]);
    expect(claude.files[0]).toMatchObject({ edits: 3, sessions: 2 });
    // Both filters together: Codex's recent session only.
    const both = buildFiles(REPO, list, { agent: "codex", days: 2, now: new Date(2026, 11, 18, 0, 0).getTime() });
    expect(both.total).toBe(0);
    expect(both.files).toEqual([]);
  });

  test("empty: no sessions, or sessions that edited nothing", () => {
    const empty = buildFiles(REPO, []);
    expect(empty.total).toBe(0);
    expect(empty.files).toEqual([]);
    expect(empty.fileCount).toBe(0);
    expect(filesText(empty, "repo")).toBe("No agent sessions found for repo.");
    expect(filesText(buildFiles(REPO, [], { agent: "codex", days: 7 }), "repo")).toBe("No agent sessions found for repo for Codex in the last 7 days.");
    const base: SessionRow = { index: 1, id: "s", agent: "cursor", modified: 1000, start: 1000, end: 2000, toolCalls: 0, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" };
    const noEdits = buildFiles("/x", [base]);
    expect(noEdits.total).toBe(1);
    expect(noEdits.files).toEqual([]);
    expect(filesText(noEdits, "x")).toBe("No files edited in x (1 session).");
  });

  test("paths are scrubbed: a home folder is written ~, and secrets are masked", () => {
    const base: SessionRow = { index: 1, id: "s", agent: "claude-code", modified: 5000, start: 1000, end: 5000, toolCalls: 2, subagents: 0, edited: 2, created: 0, outside: 2, added: 2, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" };
    const row: SessionRow = {
      ...base,
      fileEdits: [
        { path: "/Users/ana/work/app/secret.ts", edits: 1, added: 1, removed: 0, created: false, deleted: false, test: false, at: 2000 },
        { path: "/Users/ana/ghp_abcdefghijklmnopqrstuvwxyz0123456789.ts", edits: 1, added: 1, removed: 0, created: false, deleted: false, test: false, at: 3000 },
      ],
    };
    const r = buildFiles("/Users/ana/work/app", [row], { home: "/Users/ana" });
    // Same edits: the later edit is first.
    expect(r.files.map((f) => f.path)).toEqual(["~/***.ts", "~/work/app/secret.ts"]);
    expect(r.files[0]!.path).not.toContain("ghp_");
    expect(r.files[1]!.path).toBe("~/work/app/secret.ts");
    // Without an edit time, the session's end stands in.
    const noAt: SessionRow = { ...row, fileEdits: [{ path: "src/a.ts", edits: 1, added: 0, removed: 0, created: false, deleted: false, test: false }] };
    expect(buildFiles("/x", [noAt]).files[0]!.lastEdited).toBe(5000);
  });

  test("text: numbered table with edits, sessions and path; no prompts, commands, secrets or absolute paths", async () => {
    const r = buildFiles(REPO, await rows());
    const text = filesText(r, "repo");
    const lines = text.split("\n");
    expect(lines[0]).toBe("Files edited most in repo: 6 files across 3 sessions.");
    expect(lines[1]).toBe("");
    expect(lines[2]).toBe("  #  edits  sessions  path");
    expect(lines[3]).toMatch(/^\s{2}1\s+4\s+3\s+src\/api\/a\.ts$/);
    expect(lines[4]).toMatch(/^\s{2}2\s+2\s+2\s+README\.md$/);
    expect(lines[5]).toMatch(/^\s{2}3\s+2\s+1\s+src\/util\.ts$/);
    expect(lines[6]).toMatch(/^\s{2}4\s+1\s+1\s+docs\/guide\.md$/);
    expect(lines[7]).toMatch(/^\s{2}5\s+1\s+1\s+lib\/x\.ts$/);
    expect(lines[8]).toMatch(/^\s{2}6\s+1\s+1\s+src\/old\.ts$/);
    expect(text).toContain("Ranked by edits; ties: most recently edited first.");
    for (const marker of ["PROMPT_MARKER", "CODEX_PROMPT_MARKER", "COMMAND_MARKER", "SECRET_FILE_CONTENT", "npm test"]) expect(text).not.toContain(marker);
    expect(text).not.toContain(tmp);
    // With a limit, says how many more there are.
    const limited = filesText(buildFiles(REPO, await rows(), { limit: 2 }), "repo");
    expect(limited).toContain("4 more files not shown (--limit <n>).");
    // Filtered: the agent and window in the header.
    const filtered = filesText(buildFiles(REPO, await rows(), { agent: "codex", days: 7, now: new Date(2026, 11, 18, 0, 0).getTime() }), "repo");
    expect(filtered).toStartWith("Files edited most in repo for Codex in the last 7 days: 3 files across 1 session.");
  });

  test("CLI flags: files [folder] [--days N] [--agent <a>] [--limit N] [--json]", () => {
    expect(parseArgs(["files", "some/dir", "--days", "7", "--agent", "codex", "--limit", "5", "--json"], {})).toMatchObject({
      command: "files",
      dir: "some/dir",
      days: 7,
      agent: "codex",
      limit: 5,
      json: true,
      live: false,
    });
    expect(parseArgs(["files"], {}).dir).toBeUndefined();
    expect(parseArgs(["files", "."], {}).dir).toBe(".");
    expect(parseArgs(["files", ".", "--agent", "claude"], {}).agent).toBe("claude-code");
    expect(HELP).toContain("vibe-atlas files [dir]");
    expect(() => parseArgs(["files", "--days", "0"], {})).toThrow(UsageError);
    expect(() => parseArgs(["files", "--limit", "0"], {})).toThrow(UsageError);
    expect(() => parseArgs(["files", "--agent", "nope"], {})).toThrow(UsageError);
    expect(() => parseArgs(["files", ".", "--folder", "."], {})).toThrow(/--folder applies only to search/);
    expect(() => parseArgs(["files", ".", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["files", ".", "--all"], {})).toThrow("--prompts and --all apply only to sessions.");
<<<<<<< HEAD
    expect(() => parseArgs(["sessions", "--days", "2"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, weekly and projects.");
    expect(() => parseArgs(["scan", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
    expect(() => parseArgs(["open", "x", "--limit", "3"], {})).toThrow("--limit applies only to sessions, search, files, commands and projects.");
=======
    expect(() => parseArgs(["sessions", "--days", "2"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, agent-report and projects.");
    expect(() => parseArgs(["scan", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands and projects.");
    expect(() => parseArgs(["open", "x", "--limit", "3"], {})).toThrow("--limit applies only to sessions, search, files, commands, projects and agent-report.");
>>>>>>> 8c58ca5 (agent-report: one agent's habits in a folder (top files, commands, risky commands))
  });
});

describe("files CLI", () => {
  test("default output is the numbered table; no prompts, commands or secrets", () => {
    const text = cli(["files", REPO]);
    expect(text).toStartWith("Files edited most in repo: 6 files across 3 sessions.\n");
    expect(text).toContain("src/api/a.ts");
    expect(text).toMatch(/^\s+1\s+4\s+3\s+src\/api\/a\.ts$/m);
    expect(text).toMatch(/^\s+6\s+1\s+1\s+src\/old\.ts$/m);
    for (const marker of ["PROMPT_MARKER", "CODEX_PROMPT_MARKER", "COMMAND_MARKER", "SECRET_FILE_CONTENT", "npm test"]) expect(text).not.toContain(marker);
    expect(text).not.toContain(tmp);
  });

  test("--json prints an array with paths, counts and the last edit time", () => {
    const out = JSON.parse(cli(["files", REPO, "--json"])) as unknown;
    expect(Array.isArray(out)).toBe(true);
    const files = out as Record<string, unknown>[];
    expect(files).toHaveLength(6);
    expect(files.map((f) => f.path)).toEqual(ORDER);
    expect(files[0]).toEqual({
      path: "src/api/a.ts",
      edits: 4,
      sessions: 3,
      added: 5,
      removed: 2,
      created: false,
      deleted: false,
      test: false,
      lastEdited: ms(17, 9, 2),
    });
    expect(Object.keys(files[0]!)).toEqual(["path", "edits", "sessions", "added", "removed", "created", "deleted", "test", "lastEdited"]);
    const text = JSON.stringify(out);
    for (const marker of ["PROMPT_MARKER", "CODEX_PROMPT_MARKER", "COMMAND_MARKER", "SECRET_FILE_CONTENT", "npm test"]) expect(text).not.toContain(marker);
    expect(text).not.toContain(tmp);
  });

  test("--limit, --agent and --days filter", () => {
    const two = JSON.parse(cli(["files", REPO, "--limit", "2", "--json"])) as { path: string }[];
    expect(two.map((f) => f.path)).toEqual(["src/api/a.ts", "README.md"]);
    const codex = JSON.parse(cli(["files", REPO, "--agent", "codex", "--json"])) as { path: string; edits: number }[];
    expect(codex.map((f) => [f.path, f.edits])).toEqual([
      ["src/util.ts", 2],
      ["lib/x.ts", 1],
      ["src/api/a.ts", 1],
    ]);
    const recent = JSON.parse(cli(["files", MIXED, "--days", "7", "--json"], MIXED_ENV)) as { path: string; edits: number }[];
    expect(recent.map((f) => [f.path, f.edits])).toEqual([["recent.ts", 2]]);
    const all = JSON.parse(cli(["files", MIXED, "--json"], MIXED_ENV)) as { path: string }[];
    expect(all.map((f) => f.path)).toEqual(["recent.ts", "old.ts"]);
    const daysText = cli(["files", MIXED, "--days", "7"], MIXED_ENV);
    expect(daysText).toStartWith("Files edited most in mixed in the last 7 days: 1 file across 1 session.");
    expect(daysText).not.toContain("old.ts");
  });

  test("empty folder: message in text, [] in JSON", () => {
    expect(cli(["files", EMPTY])).toBe("No agent sessions found for empty.\n");
    expect(cli(["files", EMPTY, "--json"])).toBe("[]\n");
    expect(cli(["files", EMPTY, "--agent", "codex", "--days", "7"])).toBe("No agent sessions found for empty for Codex in the last 7 days.\n");
  });
});
