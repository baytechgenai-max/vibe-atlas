import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildStats, statsText } from "../src/activity-stats.ts";
import { parseArgs, UsageError } from "../src/cli.ts";
import { listSessions } from "../src/session-list.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-stats-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const REPO = path.join(tmp, "repo");
const CONFIG = path.join(tmp, "claude");
const CODEX = path.join(tmp, "codex");
const EMPTY = path.join(tmp, "empty");
const ENV = { ...process.env, CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX };
const FOLDER = path.join(CONFIG, "projects", REPO.replace(/[^A-Za-z0-9]/g, "-"));
fs.mkdirSync(FOLDER, { recursive: true });
fs.mkdirSync(REPO, { recursive: true });
fs.mkdirSync(EMPTY, { recursive: true });

/** Local wall-clock time as an ISO string, so active days do not depend on the machine's timezone. */
const at = (day: number, h: number, m: number, s = 0) => new Date(2026, 11, day, h, m, s).toISOString();

let n = 0;
function call(session: string, name: string, input: object, timestamp: string, toolUseResult?: object): string[] {
  const id = `toolu_${++n}`;
  const base = { cwd: REPO, sessionId: session, timestamp };
  return [
    JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult }),
  ];
}
const patch = (plus: number, minus: number) => ({ structuredPatch: [{ lines: [...Array(plus).fill("+a"), ...Array(minus).fill("-b")] }] });
const prompt = (session: string, text: string, timestamp: string) =>
  JSON.stringify({ type: "user", cwd: REPO, sessionId: session, timestamp, message: { role: "user", content: text } });

function writeClaude(id: string, lines: string[], mtime: Date): void {
  fs.writeFileSync(path.join(FOLDER, `${id}.jsonl`), lines.join("\n") + "\n");
  fs.utimesSync(path.join(FOLDER, `${id}.jsonl`), mtime, mtime);
}
function writeCodex(id: string, lines: string[], mtime: Date): void {
  const day = path.join(CODEX, "sessions", "2026", "12", "15");
  fs.mkdirSync(day, { recursive: true });
  const file = path.join(day, `rollout-2026-12-15T10-08-00-${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, mtime, mtime);
}

// Claude Code: two sessions on two days (5 min on Dec 15, 3 min on Dec 17), 3 prompts, 2 files edited, 2 commands.
writeClaude(
  "aaaa1111-claude-a",
  [
    prompt("aaaa1111-claude-a", "first secret prompt", at(15, 10, 0)),
    prompt("aaaa1111-claude-a", "second secret prompt", at(15, 10, 2)),
    ...call("aaaa1111-claude-a", "Edit", { file_path: path.join(REPO, "src/api/a.ts") }, at(15, 10, 5), patch(2, 1)),
    ...call("aaaa1111-claude-a", "Bash", { command: "npm test --secret" }, at(15, 10, 10), {}),
  ],
  new Date(2026, 11, 15, 10, 10, 0),
);
writeClaude(
  "cccc3333-claude-c",
  [
    prompt("cccc3333-claude-c", "third secret prompt", at(17, 9, 0)),
    ...call("cccc3333-claude-c", "Edit", { file_path: path.join(REPO, "README.md") }, at(17, 9, 1), patch(1, 0)),
    ...call("cccc3333-claude-c", "Bash", { command: "npm run lint --secret" }, at(17, 9, 4), {}),
  ],
  new Date(2026, 11, 17, 9, 4, 0),
);
// Codex: one session on Dec 15 (7 min), 1 prompt, 1 file created, 0 commands.
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000001",
  [
    JSON.stringify({ timestamp: at(15, 10, 8), type: "session_meta", payload: { id: "019c0000-aaaa-bbbb-cccc-000000000001", cwd: REPO, timestamp: at(15, 10, 8) } }),
    JSON.stringify({ timestamp: at(15, 10, 8), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for the repo" }] } }),
    JSON.stringify({ timestamp: at(15, 10, 9), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "secret codex prompt" }] } }),
    JSON.stringify({ timestamp: at(15, 10, 10), type: "response_item", payload: { type: "custom_tool_call", call_id: "p", name: "apply_patch", input: `*** Begin Patch\n*** Add File: ${path.join(REPO, "lib/x.ts")}\n+a\n+b\n*** End Patch` } }),
    JSON.stringify({ timestamp: at(15, 10, 15), type: "response_item", payload: { type: "custom_tool_call_output", call_id: "p", output: "Success" } }),
  ],
  new Date(2026, 11, 15, 10, 15, 0),
);

// A second folder with a session started an hour ago, for the CLI --days filter against the real clock.
const RECENT = path.join(tmp, "recent");
const RECENT_CONFIG = path.join(tmp, "recent-claude");
const RECENT_ENV = { ...process.env, CLAUDE_CONFIG_DIR: RECENT_CONFIG, CODEX_HOME: path.join(EMPTY, "codex") };
{
  const recentFolder = path.join(RECENT_CONFIG, "projects", RECENT.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(recentFolder, { recursive: true });
  fs.mkdirSync(RECENT, { recursive: true });
  const started = new Date(Date.now() - 60 * 60_000);
  const ended = new Date(started.getTime() + 2 * 60_000);
  const sid = "bbbb2222-recent";
  fs.writeFileSync(
    path.join(recentFolder, `${sid}.jsonl`),
    [
      JSON.stringify({ type: "user", cwd: RECENT, sessionId: sid, timestamp: started.toISOString(), message: { role: "user", content: "a recent secret prompt" } }),
      ...call(sid, "Edit", { file_path: path.join(RECENT, "a.ts") }, new Date(started.getTime() + 60_000).toISOString(), patch(1, 0)),
      ...call(sid, "Edit", { file_path: path.join(RECENT, "a.ts") }, new Date(started.getTime() + 120_000).toISOString(), patch(1, 0)),
    ].join("\n") + "\n",
  );
  fs.utimesSync(path.join(recentFolder, `${sid}.jsonl`), ended, ended);
}

async function rows(): Promise<SessionRow[]> {
  return (await listSessions([REPO], { env: ENV, limit: Infinity, promptCounts: true })).rows;
}

describe("activity stats", () => {
  test("sums sessions, prompts, files, commands, active days, first/last and average length per agent", async () => {
    const s = buildStats(REPO, await rows());
    expect(s.total).toBe(3);
    expect(s.windowDays).toBeNull();
    expect(s.agent).toBe("auto");
    expect(s.agents.map((a) => a.agent)).toEqual(["claude-code", "codex"]);
    const claude = s.agents[0]!;
    expect(claude).toMatchObject({
      sessions: 2,
      prompts: 3,
      filesChanged: 2,
      commands: 2,
      activeDays: 2,
      firstActivity: new Date(2026, 11, 15, 10, 5).getTime(),
      lastActivity: new Date(2026, 11, 17, 9, 4).getTime(),
      totalSessionMs: (5 + 3) * 60_000,
      averageSessionLengthMs: 4 * 60_000,
    });
    const codex = s.agents[1]!;
    expect(codex).toMatchObject({
      sessions: 1,
      prompts: 1,
      filesChanged: 1,
      commands: 0,
      activeDays: 1,
      firstActivity: new Date(2026, 11, 15, 10, 8).getTime(),
      lastActivity: new Date(2026, 11, 15, 10, 15).getTime(),
      totalSessionMs: 7 * 60_000,
      averageSessionLengthMs: 7 * 60_000,
    });
    expect(s.busiestAgent).toBe("claude-code");
    // Totals equal the sum of the per-agent rows (active days are distinct days).
    expect(s.totals).toMatchObject({
      sessions: s.agents.reduce((n, a) => n + a.sessions, 0),
      prompts: s.agents.reduce((n, a) => n + (a.prompts ?? 0), 0),
      filesChanged: s.agents.reduce((n, a) => n + a.filesChanged, 0),
      commands: s.agents.reduce((n, a) => n + a.commands, 0),
      totalSessionMs: s.agents.reduce((n, a) => n + a.totalSessionMs, 0),
      activeDays: 2,
      firstActivity: claude.firstActivity,
      lastActivity: claude.lastActivity,
      averageSessionLengthMs: 5 * 60_000,
    });
    expect(s.totals).toEqual({ sessions: 3, prompts: 4, filesChanged: 3, commands: 2, activeDays: 2, firstActivity: new Date(2026, 11, 15, 10, 5).getTime(), lastActivity: new Date(2026, 11, 17, 9, 4).getTime(), averageSessionLengthMs: 5 * 60_000, totalSessionMs: 15 * 60_000 });
  });

  test("--days keeps sessions running inside the window", async () => {
    const list = await rows();
    const now = new Date(2026, 11, 18, 0, 0).getTime();
    const last2 = buildStats(REPO, list, { days: 2, now });
    expect(last2.windowDays).toBe(2);
    expect(last2.total).toBe(1);
    expect(last2.agents.map((a) => a.agent)).toEqual(["claude-code"]);
    expect(last2.agents[0]).toMatchObject({ sessions: 1, prompts: 1, filesChanged: 1, commands: 1, activeDays: 1, averageSessionLengthMs: 3 * 60_000 });
    expect(last2.totals).toEqual({ sessions: 1, prompts: 1, filesChanged: 1, commands: 1, activeDays: 1, firstActivity: new Date(2026, 11, 17, 9, 1).getTime(), lastActivity: new Date(2026, 11, 17, 9, 4).getTime(), averageSessionLengthMs: 3 * 60_000, totalSessionMs: 3 * 60_000 });
    const last3 = buildStats(REPO, list, { days: 3, now });
    expect(last3.total).toBe(3);
    // A session that started before the window but was still running inside it is kept.
    const straddle = buildStats(REPO, list, { days: 1, now: new Date(2026, 11, 16, 10, 7).getTime() });
    expect(straddle.total).toBe(2);
    expect(straddle.agents.map((a) => a.agent)).toEqual(["claude-code", "codex"]);
  });

  test("--agent keeps only that agent's sessions and totals", async () => {
    const list = await rows();
    const claude = buildStats(REPO, list, { agent: "claude-code" });
    expect(claude.agent).toBe("claude-code");
    expect(claude.total).toBe(2);
    expect(claude.agents.map((a) => a.agent)).toEqual(["claude-code"]);
    expect(claude.busiestAgent).toBe("claude-code");
    expect(claude.totals).toMatchObject({ sessions: 2, prompts: 3, filesChanged: 2, commands: 2, activeDays: 2 });
    const codex = buildStats(REPO, list, { agent: "codex" });
    expect(codex.total).toBe(1);
    expect(codex.agents).toHaveLength(1);
    expect(codex.totals).toMatchObject({ sessions: 1, prompts: 1, filesChanged: 1, commands: 0, activeDays: 1 });
  });

  test("text: aligned table with header, rows, totals line and busiest agent; counts and times only", async () => {
    const s = buildStats(REPO, await rows());
    const text = statsText(s, "repo");
    const lines = text.split("\n");
    expect(lines[0]).toBe("Activity stats in repo: 3 sessions across 2 agents.");
    expect(lines[1]).toBe("");
    const header = lines[2]!;
    expect(header.trim().split(/\s{2,}/)).toEqual(["agent", "sessions", "prompts", "files changed", "commands", "active days", "first activity", "last activity", "avg session"]);
    // Every row is padded to the header's columns (the agent name and the timestamps line up).
    const row = (label: string) => lines.find((l) => l.trimStart().startsWith(label))!;
    expect(row("Claude Code")).toMatch(/^\s{2}Claude Code\s+2\s+3\s+2\s+2\s+2\s+2026-12-15 10:05\s+2026-12-17 09:04\s+4 min$/);
    expect(row("Codex")).toMatch(/^\s{2}Codex\s+1\s+1\s+1\s+0\s+1\s+2026-12-15 10:08\s+2026-12-15 10:15\s+7 min$/);
    expect(row("Total")).toMatch(/^\s{2}Total\s+3\s+4\s+3\s+2\s+2\s+2026-12-15 10:05\s+2026-12-17 09:04\s+5 min$/);
    // Column widths are consistent across the header and every row.
    for (const l of [row("Claude Code"), row("Codex"), row("Total")]) {
      expect(l.indexOf("2026-")).toBe(header.indexOf("first activity"));
      expect(l.indexOf("2026-", l.indexOf("2026-") + 1)).toBe(header.indexOf("last activity"));
    }
    expect(text).toContain("Busiest agent: Claude Code (2 sessions, 3 prompts, 2 files changed, 2 commands).");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("npm test");
    expect(text).not.toContain("src/api");
    expect(text).not.toContain("README.md");
  });

  test("empty stats: text names the folder and filters, JSON zeros", () => {
    const empty = buildStats(REPO, []);
    expect(empty.total).toBe(0);
    expect(empty.agents).toEqual([]);
    expect(empty.busiestAgent).toBeNull();
    expect(empty.totals).toEqual({ sessions: 0, prompts: null, filesChanged: 0, commands: 0, activeDays: 0, firstActivity: null, lastActivity: null, averageSessionLengthMs: null, totalSessionMs: 0 });
    expect(statsText(empty, "repo")).toBe("No agent sessions found for repo.");
    expect(statsText(buildStats(REPO, [], { agent: "codex", days: 7 }), "repo")).toBe("No agent sessions found for repo for Codex in the last 7 days.");
  });

  test("prompts are null for agents whose reader does not count them, and totals sum the known ones", () => {
    const base = { index: 1, modified: 1000, toolCalls: 1, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" as const };
    const cursor: SessionRow = { ...base, id: "c", agent: "cursor", start: 1000, end: 61_000 };
    const only = buildStats("/x", [cursor]);
    expect(only.agents[0]).toMatchObject({ agent: "cursor", prompts: null, sessions: 1, averageSessionLengthMs: 60_000 });
    expect(only.totals.prompts).toBeNull();
    expect(statsText(only, "x")).toMatch(/Cursor\s+1\s+-\s+0\s+0\s+1\s+1970-01-01 00:00\s+1970-01-01 00:01\s+1 min/);
    const mixed = buildStats("/x", [cursor, { ...cursor, id: "cc", agent: "claude-code", prompts: 2 }]);
    expect(mixed.totals.prompts).toBe(2);
    expect(mixed.agents.find((a) => a.agent === "cursor")!.prompts).toBeNull();
  });

  test("busiest agent ties break on files changed, commands and agent id", () => {
    const base = { index: 1, modified: 1000, start: 1000, end: 2000, toolCalls: 0, subagents: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, areas: [], title: "t", titleFrom: "edits" as const };
    const a: SessionRow = { ...base, id: "a", agent: "codex", edited: 1, commands: 0 };
    const b: SessionRow = { ...base, id: "b", agent: "cursor", edited: 2, commands: 0 };
    expect(buildStats("/x", [a, b]).busiestAgent).toBe("cursor");
    const c: SessionRow = { ...base, id: "c", agent: "claude-code", edited: 1, commands: 1 };
    expect(buildStats("/x", [a, c]).busiestAgent).toBe("claude-code");
    expect(buildStats("/x", [a, { ...base, id: "d", agent: "cursor", edited: 1, commands: 0 }]).busiestAgent).toBe("codex");
  });

  test("CLI flags: stats [folder] [--days N] [--agent <a>] [--json]", () => {
    expect(parseArgs(["stats", "some/dir", "--days", "7", "--agent", "codex", "--json"], {})).toMatchObject({
      command: "stats", dir: "some/dir", days: 7, agent: "codex", json: true, live: false,
    });
    expect(parseArgs(["stats"], {}).dir).toBeUndefined();
    expect(parseArgs(["stats", "--agent", "claude"], {}).agent).toBe("claude-code");
    expect(() => parseArgs(["stats", "--days", "0"], {})).toThrow(UsageError);
    expect(() => parseArgs(["stats", "--days", "x"], {})).toThrow("--days needs a whole number of days (1 or more).");
    expect(() => parseArgs(["stats", "--agent", "nope"], {})).toThrow(UsageError);
<<<<<<< HEAD
    expect(() => parseArgs(["sessions", "--days", "2"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, weekly and projects.");
    expect(() => parseArgs(["scan", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
=======
    expect(() => parseArgs(["sessions", "--days", "2"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, agent-report and projects.");
    expect(() => parseArgs(["scan", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands and projects.");
>>>>>>> 8c58ca5 (agent-report: one agent's habits in a folder (top files, commands, risky commands))
    expect(() => parseArgs(["stats", "--open"], {})).toThrow("--open applies only to recap and sessions.");
    expect(() => parseArgs(["stats", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
  });

  test("CLI: empty folder prints a clean message, --json an empty stats object", () => {
    const cli = path.join(import.meta.dir, "..", "src", "index.ts");
    const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(EMPTY, "claude"), CODEX_HOME: path.join(EMPTY, "codex") };
    const text = execFileSync(process.execPath, [cli, "stats", EMPTY], { env, encoding: "utf8" });
    expect(text.trim()).toBe("No agent sessions found for empty.");
    const json = JSON.parse(execFileSync(process.execPath, [cli, "stats", EMPTY, "--json"], { env, encoding: "utf8" }));
    expect(json).toMatchObject({ root: EMPTY, agent: "auto", windowDays: null, total: 0, agents: [], busiestAgent: null });
    expect(json.totals).toEqual({ sessions: 0, prompts: null, filesChanged: 0, commands: 0, activeDays: 0, firstActivity: null, lastActivity: null, averageSessionLengthMs: null, totalSessionMs: 0 });
  });

  test("CLI: synthetic sessions on two agents, --json shape, totals equal the sum, and --days/--agent filters", () => {
    const cli = path.join(import.meta.dir, "..", "src", "index.ts");
    const json = JSON.parse(execFileSync(process.execPath, [cli, "stats", REPO, "--json"], { env: ENV, encoding: "utf8" }));
    expect(json).toMatchObject({ root: REPO, agent: "auto", windowDays: null, total: 3, busiestAgent: "claude-code" });
    expect(json.agents).toHaveLength(2);
    const claude = json.agents[0];
    expect(claude).toMatchObject({
      agent: "claude-code", sessions: 2, prompts: 3, filesChanged: 2, commands: 2, activeDays: 2,
      firstActivity: new Date(2026, 11, 15, 10, 5).getTime(), lastActivity: new Date(2026, 11, 17, 9, 4).getTime(),
      averageSessionLengthMs: 4 * 60_000, totalSessionMs: 8 * 60_000,
    });
    expect(json.agents[1]).toMatchObject({ agent: "codex", sessions: 1, prompts: 1, filesChanged: 1, commands: 0, activeDays: 1, averageSessionLengthMs: 7 * 60_000 });
    for (const key of ["sessions", "prompts", "filesChanged", "commands", "totalSessionMs"]) {
      expect(json.totals[key]).toBe(json.agents.reduce((n: number, a: Record<string, number | null>) => n + ((a[key] as number) ?? 0), 0));
    }
    expect(json.totals.activeDays).toBe(2);
    expect(json.totals.averageSessionLengthMs).toBe(Math.round(json.totals.totalSessionMs / json.totals.sessions));

    const onlyCodex = JSON.parse(execFileSync(process.execPath, [cli, "stats", REPO, "--agent", "codex", "--json"], { env: ENV, encoding: "utf8" }));
    expect(onlyCodex.total).toBe(1);
    expect(onlyCodex.agent).toBe("codex");
    expect(onlyCodex.agents.map((a: { agent: string }) => a.agent)).toEqual(["codex"]);
    expect(onlyCodex.totals).toMatchObject({ sessions: 1, prompts: 1, filesChanged: 1, commands: 0, activeDays: 1, averageSessionLengthMs: 7 * 60_000 });

    // These sessions are older than two days: --days 2 keeps none and says so.
    const none = JSON.parse(execFileSync(process.execPath, [cli, "stats", REPO, "--days", "2", "--json"], { env: ENV, encoding: "utf8" }));
    expect(none).toMatchObject({ windowDays: 2, total: 0, agents: [], busiestAgent: null });
    expect(execFileSync(process.execPath, [cli, "stats", REPO, "--days", "2"], { env: ENV, encoding: "utf8" }).trim()).toBe("No agent sessions found for repo in the last 2 days.");
    const recent = JSON.parse(execFileSync(process.execPath, [cli, "stats", RECENT, "--days", "1", "--json"], { env: RECENT_ENV, encoding: "utf8" }));
    expect(recent).toMatchObject({ windowDays: 1, total: 1, busiestAgent: "claude-code" });
    expect(recent.agents[0]).toMatchObject({ agent: "claude-code", sessions: 1, prompts: 1, filesChanged: 1, commands: 0, activeDays: 1, averageSessionLengthMs: 60_000 });
    expect(recent.totals).toMatchObject({ sessions: 1, prompts: 1, filesChanged: 1, commands: 0, activeDays: 1, averageSessionLengthMs: 60_000 });
    expect(JSON.parse(execFileSync(process.execPath, [cli, "stats", RECENT, "--json"], { env: RECENT_ENV, encoding: "utf8" })).total).toBe(1);

    const text = execFileSync(process.execPath, [cli, "stats", REPO, "--agent", "claude-code"], { env: ENV, encoding: "utf8" });
    expect(text).toContain("Activity stats in repo for Claude Code: 2 sessions across 1 agent.");
    expect(text).toContain("Busiest agent: Claude Code");
    expect(text).not.toContain("secret");
  });
});
