import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildDigest, digestHtml, digestMarkdown, digestText } from "../src/activity-digest.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { listSessions } from "../src/session-list.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-digest-")));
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

/** Local wall-clock time as an ISO string, so days do not depend on the machine's timezone. */
const at = (day: number, h: number, m: number, s = 0) => new Date(2026, 11, day, h, m, s).toISOString();

let n = 0;
function call(session: string, name: string, input: object, timestamp: string, toolUseResult?: object): string[] {
  return callIn(REPO, session, name, input, timestamp, toolUseResult);
}
function callIn(cwd: string, session: string, name: string, input: object, timestamp: string, toolUseResult?: object): string[] {
  const id = `toolu_${++n}`;
  const base = { cwd, sessionId: session, timestamp };
  return [
    JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult }),
  ];
}
const patch = (plus: number, minus: number) => ({ structuredPatch: [{ lines: [...Array(plus).fill("+a"), ...Array(minus).fill("-b")] }] });
const prompt = (session: string, text: string, timestamp: string) =>
  JSON.stringify({ type: "user", cwd: REPO, sessionId: session, timestamp, message: { role: "user", content: text } });

function writeClaude(id: string, lines: string[], mtime: Date, config = CONFIG, cwd = REPO): void {
  const folder = path.join(config, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${id}.jsonl`), lines.join("\n") + "\n");
  fs.utimesSync(path.join(folder, `${id}.jsonl`), mtime, mtime);
}
function writeCodex(id: string, day: number, lines: string[], mtime: Date): void {
  const folder = path.join(CODEX, "sessions", "2026", "12", String(day).padStart(2, "0"));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `rollout-2026-12-${String(day).padStart(2, "0")}T10-00-00-${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, mtime, mtime);
}

// Three days, two agents. Day 1 has both agents (Claude edits src/api/a.ts and README.md, Codex
// creates lib/x.ts and updates src/api/a.ts); day 2 is Claude again on both files; day 3 is Codex
// on lib/x.ts and a new src/util.ts.
writeClaude(
  "aaaa1111-claude-a",
  [
    prompt("aaaa1111-claude-a", "first secret prompt", at(15, 10, 0)),
    prompt("aaaa1111-claude-a", "second secret prompt", at(15, 10, 2)),
    ...call("aaaa1111-claude-a", "Edit", { file_path: path.join(REPO, "src/api/a.ts") }, at(15, 10, 5), patch(2, 1)),
    ...call("aaaa1111-claude-a", "Edit", { file_path: path.join(REPO, "README.md") }, at(15, 10, 6), patch(1, 0)),
    ...call("aaaa1111-claude-a", "Bash", { command: "npm test --secret" }, at(15, 10, 10), {}),
  ],
  new Date(2026, 11, 15, 10, 10, 0),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000001",
  15,
  [
    JSON.stringify({ timestamp: at(15, 10, 8), type: "session_meta", payload: { id: "019c0000-aaaa-bbbb-cccc-000000000001", cwd: REPO, timestamp: at(15, 10, 8) } }),
    JSON.stringify({ timestamp: at(15, 10, 8, 10), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for the repo" }] } }),
    JSON.stringify({ timestamp: at(15, 10, 8, 20), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "secret codex prompt" }] } }),
    JSON.stringify({
      timestamp: at(15, 10, 10),
      type: "response_item",
      payload: {
        type: "custom_tool_call",
        call_id: "p",
        name: "apply_patch",
        input: `*** Begin Patch\n*** Add File: ${path.join(REPO, "lib/x.ts")}\n+a\n+b\n*** Update File: src/api/a.ts\n@@\n-a\n+b\n*** End Patch`,
      },
    }),
    JSON.stringify({ timestamp: at(15, 10, 15), type: "response_item", payload: { type: "custom_tool_call_output", call_id: "p", output: "Success" } }),
  ],
  new Date(2026, 11, 15, 10, 15, 0),
);
writeClaude(
  "dddd4444-claude-d",
  [
    prompt("dddd4444-claude-d", "third secret prompt", at(16, 9, 0)),
    ...call("dddd4444-claude-d", "Edit", { file_path: path.join(REPO, "src/api/a.ts") }, at(16, 9, 1), patch(1, 0)),
    ...call("dddd4444-claude-d", "Edit", { file_path: path.join(REPO, "README.md") }, at(16, 9, 2), patch(1, 0)),
    ...call("dddd4444-claude-d", "Bash", { command: "npm run lint --secret" }, at(16, 9, 4), {}),
  ],
  new Date(2026, 11, 16, 9, 4, 0),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000002",
  17,
  [
    JSON.stringify({ timestamp: at(17, 11, 0), type: "session_meta", payload: { id: "019c0000-aaaa-bbbb-cccc-000000000002", cwd: REPO, timestamp: at(17, 11, 0) } }),
    JSON.stringify({ timestamp: at(17, 11, 0, 10), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "fourth secret prompt" }] } }),
    JSON.stringify({
      timestamp: at(17, 11, 1),
      type: "response_item",
      payload: {
        type: "custom_tool_call",
        call_id: "q",
        name: "apply_patch",
        input: `*** Begin Patch\n*** Add File: ${path.join(REPO, "src/util.ts")}\n+export const u = 1;\n*** Update File: lib/x.ts\n@@\n-a\n+b\n*** End Patch`,
      },
    }),
    JSON.stringify({ timestamp: at(17, 11, 5), type: "response_item", payload: { type: "custom_tool_call_output", call_id: "q", output: "Success" } }),
  ],
  new Date(2026, 11, 17, 11, 5, 0),
);

// A second folder with a session started an hour ago, for the CLI default window and --days.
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
      ...callIn(RECENT, sid, "Edit", { file_path: path.join(RECENT, "a.ts") }, new Date(started.getTime() + 60_000).toISOString(), patch(1, 0)),
      ...callIn(RECENT, sid, "Edit", { file_path: path.join(RECENT, "a.ts") }, new Date(started.getTime() + 120_000).toISOString(), patch(1, 0)),
    ].join("\n") + "\n",
  );
  fs.utimesSync(path.join(recentFolder, `${sid}.jsonl`), ended, ended);
}

async function rows(): Promise<SessionRow[]> {
  return (await listSessions([REPO], { env: ENV, limit: Infinity, promptCounts: true, paths: true })).rows;
}

const NOW = new Date(2026, 11, 18, 0, 0).getTime();

describe("activity digest", () => {
  test("groups sessions by day with the files touched that day, totals per agent and top files", async () => {
    const d = buildDigest(REPO, await rows(), { now: NOW });
    expect(d.root).toBe(REPO);
    expect(d.agent).toBe("auto");
    expect(d.windowDays).toBe(7);
    expect(d.from).toBe(NOW - 7 * 86_400_000);
    expect(d.to).toBe(NOW);
    expect(d.total).toBe(4);

    // Days: local days the sessions started on, oldest first.
    expect(d.days.map((day) => day.date)).toEqual([
      new Date(2026, 11, 15, 12).toISOString().slice(0, 10),
      new Date(2026, 11, 16, 12).toISOString().slice(0, 10),
      new Date(2026, 11, 17, 12).toISOString().slice(0, 10),
    ]);
    const [d1, d2, d3] = d.days;
    expect(d1!.sessions.map((s) => s.agent)).toEqual(["claude-code", "codex"]);
    expect(d1!.sessions[0]).toEqual({
      id: "aaaa1111-claude-a",
      agent: "claude-code",
      start: new Date(2026, 11, 15, 10, 5).getTime(),
      end: new Date(2026, 11, 15, 10, 10).getTime(),
      title: d1!.sessions[0]!.title,
      prompts: 2,
      filesChanged: 2,
      commands: 1,
      files: ["README.md", "src/api/a.ts"],
    });
    expect(d1!.sessions[0]!.title).toContain("files edited");
    expect(d1!.sessions[1]).toMatchObject({
      id: "019c0000-aaaa-bbbb-cccc-000000000001",
      agent: "codex",
      start: new Date(2026, 11, 15, 10, 8).getTime(),
      end: new Date(2026, 11, 15, 10, 15).getTime(),
      prompts: 1,
      filesChanged: 2,
      commands: 0,
      files: ["lib/x.ts", "src/api/a.ts"],
    });
    expect(d1!.files).toEqual(["README.md", "lib/x.ts", "src/api/a.ts"]);
    expect(d2!.sessions.map((s) => s.id)).toEqual(["dddd4444-claude-d"]);
    expect(d2!.sessions[0]).toMatchObject({ prompts: 1, filesChanged: 2, commands: 1, files: ["README.md", "src/api/a.ts"] });
    expect(d2!.files).toEqual(["README.md", "src/api/a.ts"]);
    expect(d3!.sessions.map((s) => s.id)).toEqual(["019c0000-aaaa-bbbb-cccc-000000000002"]);
    expect(d3!.sessions[0]).toMatchObject({ prompts: 1, filesChanged: 2, commands: 0, files: ["lib/x.ts", "src/util.ts"] });
    expect(d3!.files).toEqual(["lib/x.ts", "src/util.ts"]);

    // Per-agent totals for the period, busiest first (same rows as stats).
    expect(d.agents.map((a) => a.agent)).toEqual(["claude-code", "codex"]);
    expect(d.agents[0]).toMatchObject({
      agent: "claude-code",
      sessions: 2,
      prompts: 3,
      filesChanged: 4,
      commands: 2,
      activeDays: 2,
      totalSessionMs: 8 * 60_000,
      averageSessionLengthMs: 4 * 60_000,
      firstActivity: new Date(2026, 11, 15, 10, 5).getTime(),
      lastActivity: new Date(2026, 11, 16, 9, 4).getTime(),
    });
    expect(d.agents[1]).toMatchObject({
      agent: "codex",
      sessions: 2,
      prompts: 2,
      filesChanged: 4,
      commands: 0,
      activeDays: 2,
      totalSessionMs: 12 * 60_000,
      averageSessionLengthMs: 6 * 60_000,
      firstActivity: new Date(2026, 11, 15, 10, 8).getTime(),
      lastActivity: new Date(2026, 11, 17, 11, 5).getTime(),
    });

    // Top files: most sessions first, then path; agents that touched it, sorted.
    expect(d.topFiles).toEqual([
      { path: "src/api/a.ts", touches: 3, agents: ["claude-code", "codex"] },
      { path: "README.md", touches: 2, agents: ["claude-code"] },
      { path: "lib/x.ts", touches: 2, agents: ["codex"] },
      { path: "src/util.ts", touches: 1, agents: ["codex"] },
    ]);
    expect(buildDigest(REPO, await rows(), { now: NOW, top: 2 }).topFiles.map((f) => f.path)).toEqual(["src/api/a.ts", "README.md"]);
  });

  test("totals equal the sums of the agent rows and of the days", async () => {
    const d = buildDigest(REPO, await rows(), { now: NOW });
    for (const key of ["sessions", "prompts", "filesChanged", "commands", "totalSessionMs"] as const) {
      expect(d.totals[key]).toBe(d.agents.reduce((sum, a) => sum + ((a[key] as number | null) ?? 0), 0));
    }
    expect(d.totals).toMatchObject({
      sessions: 4,
      prompts: 5,
      filesChanged: 8,
      commands: 2,
      activeDays: 3,
      totalSessionMs: 20 * 60_000,
      averageSessionLengthMs: 5 * 60_000,
      firstActivity: new Date(2026, 11, 15, 10, 5).getTime(),
      lastActivity: new Date(2026, 11, 17, 11, 5).getTime(),
    });
    const sessions = d.days.flatMap((day) => day.sessions);
    expect(sessions).toHaveLength(d.total);
    expect(sessions.reduce((sum, s) => sum + s.filesChanged, 0)).toBe(d.totals.filesChanged);
    expect(sessions.reduce((sum, s) => sum + s.commands, 0)).toBe(d.totals.commands);
    expect(d.totals.prompts).toBe(5);
    expect(sessions.reduce((sum, s) => sum + (s.prompts ?? 0), 0)).toBe(5);
    // The top files' touches equal the sessions' file counts (a session counts once per file).
    expect(d.topFiles.reduce((sum, f) => sum + f.touches, 0)).toBe(sessions.reduce((sum, s) => sum + s.files.length, 0));
  });

  test("--days keeps sessions intersecting the window (default 7 days)", async () => {
    const list = await rows();
    // Default: the last 7 days; sessions older than that fall out.
    const old = buildDigest(REPO, list, { now: new Date(2026, 11, 30, 0, 0).getTime() });
    expect(old.windowDays).toBe(7);
    expect(old.total).toBe(0);
    expect(old.days).toEqual([]);
    expect(old.agents).toEqual([]);
    expect(old.topFiles).toEqual([]);

    const last2 = buildDigest(REPO, list, { days: 2, now: NOW });
    expect(last2.windowDays).toBe(2);
    expect(last2.total).toBe(2);
    expect(last2.days.map((day) => day.sessions.map((s) => s.id))).toEqual([["dddd4444-claude-d"], ["019c0000-aaaa-bbbb-cccc-000000000002"]]);
    expect(last2.totals).toMatchObject({ sessions: 2, prompts: 2, filesChanged: 4, commands: 1, activeDays: 2, totalSessionMs: 8 * 60_000 });
    expect(last2.topFiles).toEqual([
      { path: "README.md", touches: 1, agents: ["claude-code"] },
      { path: "lib/x.ts", touches: 1, agents: ["codex"] },
      { path: "src/api/a.ts", touches: 1, agents: ["claude-code"] },
      { path: "src/util.ts", touches: 1, agents: ["codex"] },
    ]);

    const last1 = buildDigest(REPO, list, { days: 1, now: NOW });
    expect(last1.total).toBe(1);
    expect(last1.days.flatMap((day) => day.sessions).map((s) => s.id)).toEqual(["019c0000-aaaa-bbbb-cccc-000000000002"]);
    expect(last1.agents.map((a) => a.agent)).toEqual(["codex"]);

    // A session that started before the window but was still running inside it is kept.
    const straddle = buildDigest(REPO, list, { days: 1, now: new Date(2026, 11, 15, 10, 9).getTime() });
    expect(straddle.days.flatMap((day) => day.sessions).map((s) => s.id)).toEqual(["aaaa1111-claude-a", "019c0000-aaaa-bbbb-cccc-000000000001"]);
  });

  test("--agent keeps only that agent's sessions, totals, files and top files", async () => {
    const list = await rows();
    const claude = buildDigest(REPO, list, { agent: "claude-code", now: NOW });
    expect(claude.agent).toBe("claude-code");
    expect(claude.total).toBe(2);
    expect(claude.days.map((day) => day.sessions.map((s) => s.agent))).toEqual([["claude-code"], ["claude-code"]]);
    expect(claude.days.flatMap((day) => day.files)).toEqual(["README.md", "src/api/a.ts", "README.md", "src/api/a.ts"]);
    expect(claude.agents.map((a) => a.agent)).toEqual(["claude-code"]);
    expect(claude.totals).toMatchObject({ sessions: 2, prompts: 3, filesChanged: 4, commands: 2, activeDays: 2 });
    expect(claude.topFiles).toEqual([
      { path: "README.md", touches: 2, agents: ["claude-code"] },
      { path: "src/api/a.ts", touches: 2, agents: ["claude-code"] },
    ]);

    const codex = buildDigest(REPO, list, { agent: "codex", now: NOW });
    expect(codex.total).toBe(2);
    expect(codex.days.map((day) => day.sessions.map((s) => s.agent))).toEqual([["codex"], ["codex"]]);
    expect(codex.totals).toMatchObject({ sessions: 2, prompts: 2, filesChanged: 4, commands: 0, activeDays: 2 });
    expect(codex.topFiles).toEqual([
      { path: "lib/x.ts", touches: 2, agents: ["codex"] },
      { path: "src/api/a.ts", touches: 1, agents: ["codex"] },
      { path: "src/util.ts", touches: 1, agents: ["codex"] },
    ]);
  });

  test("text: Markdown-ish day sections, files touched, totals and top files; no prompt text or command lines", async () => {
    const d = buildDigest(REPO, await rows(), { now: NOW });
    const text = digestText(d, "repo");
    const lines = text.split("\n");
    expect(lines[0]).toBe("Activity digest in repo in the last 7 days: 4 sessions over 3 days by 2 agents.");
    const d1 = new Date(2026, 11, 15, 12).toISOString().slice(0, 10);
    const d2 = new Date(2026, 11, 16, 12).toISOString().slice(0, 10);
    const d3 = new Date(2026, 11, 17, 12).toISOString().slice(0, 10);
    expect(text).toContain(`## ${d1} (2 sessions)`);
    expect(text).toContain(`## ${d2} (1 session)`);
    expect(text).toContain(`## ${d3} (1 session)`);
    expect(text).toMatch(new RegExp(`- 10:05–10:10\\s+Claude Code\\s+2 prompts, 2 files changed, 1 command\\s+${d.days[0]!.sessions[0]!.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    expect(text).toMatch(/- 10:08–10:15\s+Codex\s+1 prompt, 2 files changed, 0 commands\s+/);
    expect(text).toContain("Files touched: README.md, lib/x.ts, src/api/a.ts");
    expect(text).toContain("Files touched: README.md, src/api/a.ts");
    expect(text).toContain("Files touched: lib/x.ts, src/util.ts");
    expect(text).toContain("## Totals by agent");
    expect(text).toContain("- Claude Code: 2 sessions, 3 prompts, 4 files changed, 2 commands");
    expect(text).toContain("- Codex: 2 sessions, 2 prompts, 4 files changed, 0 commands");
    expect(text).toContain("- Total: 4 sessions, 5 prompts, 8 files changed, 2 commands");
    expect(text).toContain("## Top files");
    expect(text).toContain("- src/api/a.ts: 3 sessions (Claude Code, Codex)");
    expect(text).toContain("- README.md: 2 sessions (Claude Code)");
    expect(text).toContain("- lib/x.ts: 2 sessions (Codex)");
    expect(text).toContain("- src/util.ts: 1 session (Codex)");
    // Privacy: file paths, counts, times and titles are shown; prompt text and command lines never.
    expect(text).not.toContain("secret");
    expect(text).not.toContain("npm test");
    expect(text).not.toContain("npm run lint");
    expect(text).not.toContain("AGENTS.md instructions");
    expect(JSON.stringify(d)).not.toContain("secret");
    expect(JSON.stringify(d)).not.toContain("npm test");
  });

  test("empty digest: zeroed JSON and the folder/filter wording in text", () => {
    const now = new Date(2026, 11, 18, 0, 0).getTime();
    const empty = buildDigest(REPO, [], { now });
    expect(empty).toMatchObject({ root: REPO, agent: "auto", windowDays: 7, from: now - 7 * 86_400_000, to: now, total: 0, days: [], agents: [], topFiles: [] });
    expect(empty.totals).toEqual({
      sessions: 0,
      prompts: null,
      filesChanged: 0,
      commands: 0,
      activeDays: 0,
      firstActivity: null,
      lastActivity: null,
      averageSessionLengthMs: null,
      totalSessionMs: 0,
    });
    expect(digestText(empty, "repo")).toBe("No agent sessions found for repo in the last 7 days.");
    expect(digestText(buildDigest(REPO, [], { agent: "codex", days: 2, now }), "repo")).toBe("No agent sessions found for repo for Codex in the last 2 days.");
  });

  test("prompts are null for agents whose reader does not count them", () => {
    const base = { index: 1, modified: 1000, toolCalls: 1, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" as const };
    const cursor: SessionRow = { ...base, id: "c", agent: "cursor", start: 1000, end: 61_000, files: ["src/x.ts"] };
    const d = buildDigest("/x", [cursor], { now: 100_000 });
    expect(d.total).toBe(1);
    expect(d.days[0]!.sessions[0]).toMatchObject({ agent: "cursor", prompts: null, filesChanged: 0, commands: 0, files: ["src/x.ts"] });
    expect(d.agents[0]).toMatchObject({ agent: "cursor", prompts: null, sessions: 1 });
    expect(d.totals.prompts).toBeNull();
    expect(d.topFiles).toEqual([{ path: "src/x.ts", touches: 1, agents: ["cursor"] }]);
    expect(digestText(d, "x")).toMatch(/Cursor\s+prompts -, 0 files changed, 0 commands/);
    expect(digestText(d, "x")).toContain("- Cursor: 1 session, 0 files changed, 0 commands");
    expect(digestText(d, "x")).toContain("- Total: 1 session, 0 files changed, 0 commands");
  });

  test("listSessions paths: true adds edited and command-changed files; default rows have none", async () => {
    const repo = path.join(tmp, "git-repo");
    fs.mkdirSync(repo);
    const OLD = "2026-01-01T00:00:00Z";
    const git = (args: string[], env: Record<string, string> = {}) =>
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, ...env } });
    const write = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
      fs.writeFileSync(path.join(repo, rel), text);
    };
    git(["init", "-q", "-b", "main"]);
    write("src/app.ts", "a\n");
    write("package.json", "{}\n");
    write("old.txt", "x\n");
    git(["add", "-A"]);
    git(["commit", "-q", "-m", "base"], { GIT_COMMITTER_DATE: OLD, GIT_AUTHOR_DATE: OLD });
    const now = Date.now();
    write("src/app.ts", "b\n");
    write("package.json", '{"a":1}\n');
    write("gen/out.ts", "x\n");
    fs.rmSync(path.join(repo, "old.txt"));
    const run = async (args: string[]) => git(args);
    const iso = (ms: number) => new Date(ms).toISOString();
    const config = path.join(tmp, "git-claude");
    const env = { ...process.env, CLAUDE_CONFIG_DIR: config, CODEX_HOME: path.join(EMPTY, "codex") };
    writeClaude(
      "eeee5555-git",
      [
        ...callIn(repo, "eeee5555-git", "Edit", { file_path: path.join(repo, "src/app.ts") }, iso(now - 60_000), patch(1, 1)),
        ...callIn(repo, "eeee5555-git", "Bash", { command: "npm install" }, iso(now - 30_000), {}),
      ],
      new Date(now),
      config,
      repo,
    );
    const withPaths = await listSessions([repo], { env, git: run, paths: true, promptCounts: true });
    expect(withPaths.rows[0]).toMatchObject({ edited: 1, byCommands: 2 });
    expect(withPaths.rows[0]!.files).toEqual(["gen/out.ts", "package.json", "src/app.ts"]);
    expect(withPaths.rows[0]!.files!.length).toBe(withPaths.rows[0]!.edited + withPaths.rows[0]!.byCommands!);
    const plain = await listSessions([repo], { env, git: run });
    expect(plain.rows[0]!.files).toBeUndefined();

    // The digest picks those paths up for the day and the top files.
    const d = buildDigest(repo, withPaths.rows, { now, days: 7 });
    expect(d.total).toBe(1);
    expect(d.days[0]!.files).toEqual(["gen/out.ts", "package.json", "src/app.ts"]);
    expect(d.topFiles.map((f) => f.path)).toEqual(["gen/out.ts", "package.json", "src/app.ts"]);
    expect(d.totals.filesChanged).toBe(3);
    expect(digestText(d, "git-repo")).toContain("Files touched: gen/out.ts, package.json, src/app.ts");
  });

  test("CLI flags: digest [folder] [--days N] [--agent <a>] [--json]", () => {
    expect(parseArgs(["digest", "some/dir", "--days", "3", "--agent", "codex", "--json"], {})).toMatchObject({
      command: "digest", dir: "some/dir", days: 3, agent: "codex", json: true, live: false,
    });
    // The default period is seven days.
    expect(parseArgs(["digest"], {})).toMatchObject({ command: "digest", days: 7 });
    expect(parseArgs(["digest", "some/dir"], {})).toMatchObject({ command: "digest", dir: "some/dir", days: 7 });
    expect(parseArgs(["digest", "--agent", "claude"], {}).agent).toBe("claude-code");
    expect(() => parseArgs(["digest", "--days", "0"], {})).toThrow(UsageError);
    expect(() => parseArgs(["digest", "--days", "x"], {})).toThrow("--days needs a whole number of days (1 or more).");
    expect(() => parseArgs(["digest", "--agent", "nope"], {})).toThrow(UsageError);
<<<<<<< HEAD
    expect(() => parseArgs(["sessions", "--days", "2"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, weekly and projects.");
    expect(() => parseArgs(["scan", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
=======
    expect(() => parseArgs(["sessions", "--days", "2"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, agent-report and projects.");
    expect(() => parseArgs(["scan", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands and projects.");
>>>>>>> 8c58ca5 (agent-report: one agent's habits in a folder (top files, commands, risky commands))
    expect(() => parseArgs(["digest", "--open"], {})).toThrow("--open applies only to recap and sessions.");
    expect(() => parseArgs(["digest", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["digest", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands, projects and agent-report.");
  });

  test("CLI: empty folder prints a clean message, --json an empty digest", () => {
    const cli = path.join(import.meta.dir, "..", "src", "index.ts");
    const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(EMPTY, "claude"), CODEX_HOME: path.join(EMPTY, "codex") };
    const text = execFileSync(process.execPath, [cli, "digest", EMPTY], { env, encoding: "utf8" });
    expect(text.trim()).toBe("No agent sessions found for empty in the last 7 days.");
    const json = JSON.parse(execFileSync(process.execPath, [cli, "digest", EMPTY, "--json"], { env, encoding: "utf8" }));
    expect(json).toMatchObject({ root: EMPTY, agent: "auto", windowDays: 7, total: 0, days: [], agents: [], topFiles: [] });
    expect(json.to - json.from).toBe(7 * 86_400_000);
    expect(json.totals).toEqual({
      sessions: 0,
      prompts: null,
      filesChanged: 0,
      commands: 0,
      activeDays: 0,
      firstActivity: null,
      lastActivity: null,
      averageSessionLengthMs: null,
      totalSessionMs: 0,
    });
  });

  test("CLI: synthetic sessions over 3 days on two agents, JSON shape, totals equal sums, --days/--agent filters", () => {
    const cli = path.join(import.meta.dir, "..", "src", "index.ts");
    const json = JSON.parse(execFileSync(process.execPath, [cli, "digest", REPO, "--days", "30", "--json"], { env: ENV, encoding: "utf8" }));
    expect(json).toMatchObject({ root: REPO, agent: "auto", windowDays: 30, total: 4 });
    expect(json.to - json.from).toBe(30 * 86_400_000);
    expect(json.days).toHaveLength(3);
    expect(json.days.map((d: { sessions: unknown[] }) => d.sessions.length)).toEqual([2, 1, 1]);
    for (const day of json.days) {
      for (const s of day.sessions) {
        expect(Object.keys(s).sort()).toEqual(["agent", "commands", "end", "files", "filesChanged", "id", "prompts", "start", "title"]);
        expect(s.start).toBeLessThanOrEqual(s.end);
        expect(s.files).toHaveLength(s.filesChanged);
      }
    }
    expect(json.agents.map((a: { agent: string }) => a.agent)).toEqual(["claude-code", "codex"]);
    for (const key of ["sessions", "prompts", "filesChanged", "commands", "totalSessionMs"]) {
      expect(json.totals[key]).toBe(json.agents.reduce((n: number, a: Record<string, number | null>) => n + ((a[key] as number) ?? 0), 0));
    }
    expect(json.totals.sessions).toBe(json.days.reduce((n: number, d: { sessions: unknown[] }) => n + d.sessions.length, 0));
    expect(json.topFiles).toEqual([
      { path: "src/api/a.ts", touches: 3, agents: ["claude-code", "codex"] },
      { path: "README.md", touches: 2, agents: ["claude-code"] },
      { path: "lib/x.ts", touches: 2, agents: ["codex"] },
      { path: "src/util.ts", touches: 1, agents: ["codex"] },
    ]);

    const onlyCodex = JSON.parse(execFileSync(process.execPath, [cli, "digest", REPO, "--days", "30", "--agent", "codex", "--json"], { env: ENV, encoding: "utf8" }));
    expect(onlyCodex.agent).toBe("codex");
    expect(onlyCodex.total).toBe(2);
    expect(onlyCodex.agents.map((a: { agent: string }) => a.agent)).toEqual(["codex"]);
    expect(onlyCodex.totals).toMatchObject({ sessions: 2, prompts: 2, filesChanged: 4, commands: 0, activeDays: 2 });
    expect(onlyCodex.topFiles.map((f: { path: string }) => f.path)).toEqual(["lib/x.ts", "src/api/a.ts", "src/util.ts"]);

    // These sessions are older than two days: --days 2 keeps none and says so.
    const none = JSON.parse(execFileSync(process.execPath, [cli, "digest", REPO, "--days", "2", "--json"], { env: ENV, encoding: "utf8" }));
    expect(none).toMatchObject({ windowDays: 2, total: 0, days: [], agents: [], topFiles: [] });
    expect(execFileSync(process.execPath, [cli, "digest", REPO, "--days", "2"], { env: ENV, encoding: "utf8" }).trim()).toBe("No agent sessions found for repo in the last 2 days.");

    // Default window (7 days) against the real clock, on a session started an hour ago.
    const recent = JSON.parse(execFileSync(process.execPath, [cli, "digest", RECENT, "--json"], { env: RECENT_ENV, encoding: "utf8" }));
    expect(recent).toMatchObject({ windowDays: 7, total: 1, agent: "auto" });
    expect(recent.days).toHaveLength(1);
    expect(recent.days[0].sessions[0]).toMatchObject({ agent: "claude-code", prompts: 1, filesChanged: 1, commands: 0, files: ["a.ts"] });
    expect(recent.days[0].files).toEqual(["a.ts"]);
    expect(recent.agents[0]).toMatchObject({ agent: "claude-code", sessions: 1, prompts: 1, filesChanged: 1, commands: 0, activeDays: 1 });
    expect(recent.topFiles).toEqual([{ path: "a.ts", touches: 1, agents: ["claude-code"] }]);
    const recent1 = JSON.parse(execFileSync(process.execPath, [cli, "digest", RECENT, "--days", "1", "--json"], { env: RECENT_ENV, encoding: "utf8" }));
    expect(recent1).toMatchObject({ windowDays: 1, total: 1 });

    const text = execFileSync(process.execPath, [cli, "digest", REPO, "--days", "30", "--agent", "claude-code"], { env: ENV, encoding: "utf8" });
    expect(text).toContain("Activity digest in repo for Claude Code in the last 30 days: 2 sessions over 2 days by 1 agent.");
    expect(text).toContain("## Totals by agent");
    expect(text).toContain("- Claude Code: 2 sessions, 3 prompts, 4 files changed, 2 commands");
    expect(text).toContain("- Total: 2 sessions, 3 prompts, 4 files changed, 2 commands");
    expect(text).toContain("- src/api/a.ts: 2 sessions (Claude Code)");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("npm test");
  }, 30000);
});

// A synthetic digest for the file renderers: two agents over two days, one file name and one
// title carrying <script>, counts known.
const SYNTH_ROOT = "/Users/me/repo";
const SYNTH_NOW = new Date(2026, 11, 18, 0, 0).getTime();
function synthRows(): SessionRow[] {
  const base = { index: 1, modified: 1000, toolCalls: 1, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" as const };
  return [
    {
      ...base,
      index: 1,
      id: "synth-claude",
      agent: "claude-code",
      start: new Date(2026, 11, 15, 10, 5).getTime(),
      end: new Date(2026, 11, 15, 10, 10).getTime(),
      title: "Edited <script>alert(1)</script> and friends",
      prompts: 2,
      edited: 2,
      commands: 1,
      files: ["README.md", "src/<script>alert(1).ts"],
    },
    {
      ...base,
      index: 2,
      id: "synth-codex",
      agent: "codex",
      start: new Date(2026, 11, 15, 10, 8).getTime(),
      end: new Date(2026, 11, 15, 10, 15).getTime(),
      title: "Codex <b>title</b>",
      prompts: 1,
      edited: 1,
      files: ["src/<script>alert(1).ts"],
    },
    {
      ...base,
      index: 3,
      id: "synth-claude-2",
      agent: "claude-code",
      start: new Date(2026, 11, 16, 9, 0).getTime(),
      end: new Date(2026, 11, 16, 9, 4).getTime(),
      title: "Edited README",
      prompts: 0,
      edited: 1,
      files: ["README.md"],
    },
  ];
}

describe("digest as a file: HTML and Markdown", () => {
  const D1 = new Date(2026, 11, 15, 12).toISOString().slice(0, 10);
  const D2 = new Date(2026, 11, 16, 12).toISOString().slice(0, 10);

  test("HTML: title with folder and period, day headings and counts, totals and top files tables", () => {
    const d = buildDigest(SYNTH_ROOT, synthRows(), { now: SYNTH_NOW });
    const html = digestHtml(d, "repo", { version: "9.9.9", home: "/Users/me" });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Activity digest in repo in the last 7 days</title>");
    expect(html).toContain("<h1>Activity digest in repo in the last 7 days</h1>");
    expect(html).toContain("3 sessions over 2 days by 2 agents · 3 prompts · 4 files changed · 1 command.");
    // Day headings and their session counts, oldest first.
    expect(html).toContain(`<h2 id="h-day-0">${D1} (2 sessions)</h2>`);
    expect(html).toContain(`<h2 id="h-day-1">${D2} (1 session)</h2>`);
    expect(html.indexOf(D1)).toBeLessThan(html.indexOf(D2));
    expect(html).toContain("10:05–10:10");
    expect(html).toContain("Claude Code");
    expect(html).toContain("Codex");
    // Files touched that day.
    expect(html).toContain("Files touched:");
    expect(html).toContain("<code>README.md</code>");
    // Per-agent totals table with a Total row.
    expect(html).toContain('<h2 id="h-agents">Totals by agent</h2>');
    expect(html).toMatch(/<tr><td>Claude Code<\/td><td class="num">2<\/td><td class="num">2<\/td><td class="num">3<\/td><td class="num">1<\/td><td class="num">2<\/td><\/tr>/);
    expect(html).toMatch(/<tr><td>Codex<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">0<\/td><td class="num">1<\/td><\/tr>/);
    expect(html).toContain('<tr><td><b>Total</b></td><td class="num"><b>3</b></td><td class="num"><b>3</b></td><td class="num"><b>4</b></td><td class="num"><b>1</b></td><td class="num"><b>2</b></td></tr>');
    // Top files table: most sessions first, ties by path; the agents that touched each.
    expect(html).toContain('<h2 id="h-top-files">Top files</h2>');
    expect(html).toContain('<td class="path">README.md</td><td class="num">2</td><td>Claude Code</td>');
    expect(html).toContain('<td class="path">src/&lt;script&gt;alert(1).ts</td><td class="num">2</td><td>Claude Code, Codex</td>');
    // Footer names the tool and version.
    expect(html).toContain("Made with <code>vibe-atlas digest</code> 9.9.9 on 2026-12-18.");
  });

  test("HTML: escapes <script> and other markup in file names and titles, and loads nothing", () => {
    const d = buildDigest(SYNTH_ROOT, synthRows(), { now: SYNTH_NOW });
    const html = digestHtml(d, "repo", { version: "1.0.0", home: "/Users/me" });
    expect(html).not.toContain("<script");
    expect(html).not.toContain("</script");
    expect(html).not.toContain("<b>title</b>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("src/&lt;script&gt;alert(1).ts");
    expect(html).toContain("Codex &lt;b&gt;title&lt;/b&gt;");
    // No external URLs, links, images, imports or script: the page loads nothing.
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("<link");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("src=");
    expect(html).not.toContain("url(");
    expect(html).not.toContain("@import");
    expect(html).toContain("default-src 'none'; style-src 'sha256-");
    expect(html).toContain("base-uri 'none'");
    expect(html).toContain('<meta name="referrer" content="no-referrer">');
    // Print-friendly: a print stylesheet with page margins and rows kept whole.
    expect(html).toContain("@media print");
    expect(html).toContain("@page{margin:16mm}");
    expect(html).toContain("break-inside:avoid");
  });

  test("Markdown: title, day sections, totals and top files tables; no prompts or commands", () => {
    const d = buildDigest(SYNTH_ROOT, synthRows(), { now: SYNTH_NOW });
    const md = digestMarkdown(d, "repo", { version: "9.9.9", home: "/Users/me" });
    expect(md.endsWith("\n")).toBe(true);
    expect(md.startsWith("# Activity digest in repo in the last 7 days\n")).toBe(true);
    expect(md).toContain("3 sessions over 2 days by 2 agents · 3 prompts · 4 files changed · 1 command.");
    expect(md).toContain(`## ${D1} (2 sessions)`);
    expect(md).toContain(`## ${D2} (1 session)`);
    expect(md).toContain("| Time | Agent | Prompts | Files changed | Commands | Title |");
    expect(md).toContain("| 10:05–10:10 | Claude Code | 2 | 2 | 1 | Edited \\<script\\>alert(1)\\</script\\> and friends |");
    expect(md).toContain("Files touched: `README.md`, `src/<script>alert(1).ts`");
    expect(md).toContain("## Totals by agent");
    expect(md).toContain("| Claude Code | 2 | 2 | 3 | 1 | 2 |");
    expect(md).toContain("| Codex | 1 | 1 | 1 | 0 | 1 |");
    expect(md).toContain("| **Total** | **3** | **3** | **4** | **1** | **2** |");
    expect(md).toContain("## Top files");
    expect(md).toContain("| 1 | `README.md` | 2 | Claude Code |");
    expect(md).toContain("| 2 | `src/<script>alert(1).ts` | 2 | Claude Code, Codex |");
    expect(md).toContain("Made with `vibe-atlas digest` 9.9.9 on 2026-12-18.");
    expect(md).not.toContain("secret");
  });

  test("home folder is written ~ in titles and paths, and secrets are masked", () => {
    const base = { index: 1, modified: 1000, toolCalls: 1, subagents: 0, edited: 1, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], titleFrom: "edits" as const };
    const row: SessionRow = {
      ...base,
      id: "home",
      agent: "claude-code",
      start: new Date(2026, 11, 15, 10, 0).getTime(),
      end: new Date(2026, 11, 15, 10, 5).getTime(),
      title: "Edited /Users/me/secret-project/src/a.ts with token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      prompts: 1,
      files: ["/Users/me/secret-project/src/a.ts"],
    };
    const d = buildDigest("/Users/me/secret-project", [row], { now: SYNTH_NOW });
    for (const out of [digestHtml(d, "secret-project", { home: "/Users/me" }), digestMarkdown(d, "secret-project", { home: "/Users/me" })]) {
      expect(out).not.toContain("/Users/me");
      expect(out).toContain("~/secret-project/src/a.ts");
      expect(out).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
      expect(out).toMatch(/token (\\\*\\\*\\\*|\*\*\*)/);
    }
  });

  test("empty digest: the folder/filter message in HTML and Markdown, no tables", () => {
    const now = new Date(2026, 11, 18, 0, 0).getTime();
    const empty = buildDigest(REPO, [], { agent: "codex", days: 2, now });
    const html = digestHtml(empty, "repo", { home: "/Users/me" });
    expect(html).toContain("<title>Activity digest in repo for Codex in the last 2 days</title>");
    expect(html).toContain('<p class="empty">No agent sessions found for repo for Codex in the last 2 days.</p>');
    expect(html).not.toContain("<table>");
    const md = digestMarkdown(empty, "repo", { home: "/Users/me" });
    expect(md.startsWith("# Activity digest in repo for Codex in the last 2 days\n")).toBe(true);
    expect(md).toContain("No agent sessions found for repo for Codex in the last 2 days.");
    expect(md).not.toContain("| Time |");
    expect(md).toContain("Made with `vibe-atlas digest`");
  });

  test("CLI flags: digest --html / --md, and conflicts", () => {
    expect(parseArgs(["digest", "some/dir", "--days", "3", "--agent", "codex", "--html", "digest.html"], {})).toMatchObject({
      command: "digest", dir: "some/dir", days: 3, agent: "codex", htmlFile: "digest.html", live: false,
    });
    expect(parseArgs(["digest", "--md", "digest.md"], {})).toMatchObject({ command: "digest", mdFile: "digest.md", days: 7, live: false });
    expect(() => parseArgs(["digest", "--html", "a.html", "--md", "a.md"], {})).toThrow("give one of --html and --md, once.");
    expect(() => parseArgs(["digest", "--html", "a.html", "--json"], {})).toThrow(UsageError);
    expect(() => parseArgs(["digest", "--html", "a.html", "--json"], {})).toThrow("--json, --html and --md each write the digest; use one.");
    expect(() => parseArgs(["digest", "--md", "a.md", "--json"], {})).toThrow("--json, --html and --md each write the digest; use one.");
    expect(() => parseArgs(["digest", "--html"], {})).toThrow("--html needs a file name, such as digest.html.");
    expect(() => parseArgs(["digest", "--md"], {})).toThrow("--md needs a file name, such as digest.md.");
    const jsonOnly = parseArgs(["digest", "--json"], {});
    expect(jsonOnly).toMatchObject({ command: "digest", json: true });
    expect(jsonOnly.htmlFile).toBeUndefined();
    expect(jsonOnly.mdFile).toBeUndefined();
    expect(HELP).toContain("--html <file>, --md <file>");
  });

  test("CLI: --html writes a self-contained page and --md writes Markdown from the same digest; --json still works", () => {
    const cli = path.join(import.meta.dir, "..", "src", "index.ts");
    const outHtml = path.join(tmp, "digest-out.html");
    const outMd = path.join(tmp, "digest-out.md");
    const note = execFileSync(process.execPath, [cli, "digest", REPO, "--days", "30", "--html", outHtml], { env: ENV, encoding: "utf8" });
    expect(note).toContain(`Wrote ${outHtml}`);
    expect(note).toContain("one self-contained HTML file");
    expect(note).toContain("no prompts, file contents or command lines");
    const html = fs.readFileSync(outHtml, "utf8");
    expect(html).toContain("<title>Activity digest in repo in the last 30 days</title>");
    expect(html).toContain("4 sessions over 3 days by 2 agents");
    expect(html).toContain("(2 sessions)");
    expect(html).toContain('<h2 id="h-agents">Totals by agent</h2>');
    expect(html).toContain('<h2 id="h-top-files">Top files</h2>');
    expect(html).toContain("src/api/a.ts");
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("secret");
    expect(html).not.toContain("npm test");
    expect(html).not.toContain(REPO);

    const noteMd = execFileSync(process.execPath, [cli, "digest", REPO, "--days", "30", "--agent", "codex", "--md", outMd], { env: ENV, encoding: "utf8" });
    expect(noteMd).toContain(`Wrote ${outMd}`);
    expect(noteMd).toContain("as Markdown");
    const md = fs.readFileSync(outMd, "utf8");
    expect(md).toContain("# Activity digest in repo for Codex in the last 30 days");
    expect(md).toContain("## Totals by agent");
    expect(md).toContain("| Codex | 2 | 2 | 4 | 0 | 2 |");
    expect(md).toContain("## Top files");
    expect(md).not.toContain("secret");
    expect(md).not.toContain("npm test");

    // --json keeps printing the digest; it cannot be combined with --html or --md.
    const json = JSON.parse(execFileSync(process.execPath, [cli, "digest", REPO, "--days", "30", "--json"], { env: ENV, encoding: "utf8" }));
    expect(json).toMatchObject({ total: 4, windowDays: 30 });
    const bad = spawnSync(process.execPath, [cli, "digest", REPO, "--days", "30", "--html", path.join(tmp, "bad.html"), "--json"], { env: ENV, encoding: "utf8" });
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain("--json, --html and --md each write the digest; use one.");
    expect(fs.existsSync(path.join(tmp, "bad.html"))).toBe(false);
  }, 30000);

  test("CLI: a file name with <script> is escaped in the written HTML and Markdown", () => {
    const cli = path.join(import.meta.dir, "..", "src", "index.ts");
    const repo = path.join(tmp, "xss-repo");
    const config = path.join(tmp, "xss-claude");
    const env = { ...process.env, CLAUDE_CONFIG_DIR: config, CODEX_HOME: path.join(EMPTY, "codex") };
    fs.mkdirSync(repo, { recursive: true });
    const started = new Date(Date.now() - 2 * 60_000);
    const ended = new Date(started.getTime() + 60_000);
    const sid = "ffff6666-xss";
    writeClaude(
      sid,
      [
        JSON.stringify({ type: "user", cwd: repo, sessionId: sid, timestamp: started.toISOString(), message: { role: "user", content: "top secret prompt" } }),
        ...callIn(repo, sid, "Edit", { file_path: path.join(repo, "src/<script>alert(1).ts") }, new Date(started.getTime() + 30_000).toISOString(), patch(1, 0)),
        ...callIn(repo, sid, "Bash", { command: "npm test --secret" }, new Date(started.getTime() + 40_000).toISOString(), {}),
      ],
      ended,
      config,
      repo,
    );
    const outHtml = path.join(tmp, "xss.html");
    execFileSync(process.execPath, [cli, "digest", repo, "--html", outHtml], { env, encoding: "utf8" });
    const html = fs.readFileSync(outHtml, "utf8");
    expect(html).toContain("Activity digest in xss-repo in the last 7 days");
    expect(html).toContain("(1 session)");
    expect(html).toContain("src/&lt;script&gt;alert(1).ts");
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("secret");
    expect(html).not.toContain("top secret prompt");

    const outMd = path.join(tmp, "xss.md");
    execFileSync(process.execPath, [cli, "digest", repo, "--md", outMd], { env, encoding: "utf8" });
    const md = fs.readFileSync(outMd, "utf8");
    expect(md).toContain("# Activity digest in xss-repo in the last 7 days");
    expect(md).toContain("src/<script>alert(1).ts");
    expect(md).not.toContain("secret");
    expect(md).not.toContain("top secret prompt");
  }, 30000);

  test("CLI: empty folder writes the message to --html and --md files", () => {
    const cli = path.join(import.meta.dir, "..", "src", "index.ts");
    const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(EMPTY, "claude"), CODEX_HOME: path.join(EMPTY, "codex") };
    const outHtml = path.join(tmp, "empty.html");
    const outMd = path.join(tmp, "empty.md");
    execFileSync(process.execPath, [cli, "digest", EMPTY, "--html", outHtml], { env, encoding: "utf8" });
    execFileSync(process.execPath, [cli, "digest", EMPTY, "--md", outMd], { env, encoding: "utf8" });
    expect(fs.readFileSync(outHtml, "utf8")).toContain("No agent sessions found for empty in the last 7 days.");
    expect(fs.readFileSync(outMd, "utf8")).toContain("No agent sessions found for empty in the last 7 days.");
  }, 30000);
});
