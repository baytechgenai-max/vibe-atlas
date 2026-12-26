import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildTimeline, localDay, timeRange, timelineText } from "../src/activity-timeline.ts";
import { parseArgs, UsageError } from "../src/cli.ts";
import { listSessions } from "../src/session-list.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-timeline-")));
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

let n = 0;
function call(session: string, name: string, input: object, at: string, toolUseResult?: object): string[] {
  const id = `toolu_${++n}`;
  const base = { cwd: REPO, sessionId: session, timestamp: at };
  return [
    JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult }),
  ];
}
const patch = (plus: number, minus: number) => ({ structuredPatch: [{ lines: [...Array(plus).fill("+a"), ...Array(minus).fill("-b")] }] });
const prompt = (session: string, text: string, at: string) =>
  JSON.stringify({ type: "user", cwd: REPO, sessionId: session, timestamp: at, message: { role: "user", content: text } });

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

// Two agents on the same day, overlapping 10:08-10:10; a third session two days later with a gap.
writeClaude(
  "aaaa1111-claude-a",
  [
    prompt("aaaa1111-claude-a", "first prompt for the overlap test", "2026-12-15T10:00:00.000Z"),
    prompt("aaaa1111-claude-a", "second prompt for the overlap test", "2026-12-15T10:02:00.000Z"),
    ...call("aaaa1111-claude-a", "Edit", { file_path: path.join(REPO, "src/api/a.ts") }, "2026-12-15T10:05:00.000Z", patch(2, 1)),
    ...call("aaaa1111-claude-a", "Bash", { command: "npm test" }, "2026-12-15T10:10:00.000Z", {}),
  ],
  new Date("2026-12-15T10:10:00Z"),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000001",
  [
    JSON.stringify({ timestamp: "2026-12-15T10:08:00.000Z", type: "session_meta", payload: { id: "019c0000-aaaa-bbbb-cccc-000000000001", cwd: REPO, timestamp: "2026-12-15T10:08:00.000Z" } }),
    JSON.stringify({ timestamp: "2026-12-15T10:08:10.000Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for the repo" }] } }),
    JSON.stringify({ timestamp: "2026-12-15T10:08:20.000Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "fix the codex thing" }] } }),
    JSON.stringify({ timestamp: "2026-12-15T10:10:00.000Z", type: "response_item", payload: { type: "custom_tool_call", call_id: "p", name: "apply_patch", input: `*** Begin Patch\n*** Add File: ${path.join(REPO, "lib/x.ts")}\n+a\n+b\n*** End Patch` } }),
    JSON.stringify({ timestamp: "2026-12-15T10:15:00.000Z", type: "response_item", payload: { type: "custom_tool_call_output", call_id: "p", output: "Success" } }),
  ],
  new Date("2026-12-15T10:15:00Z"),
);
writeClaude(
  "cccc3333-claude-c",
  [
    prompt("cccc3333-claude-c", "a later session with a gap", "2026-12-17T09:00:00.000Z"),
    ...call("cccc3333-claude-c", "Edit", { file_path: path.join(REPO, "README.md") }, "2026-12-17T09:01:00.000Z", patch(1, 0)),
  ],
  new Date("2026-12-17T09:05:00Z"),
);

async function rows(): Promise<SessionRow[]> {
  return (await listSessions([REPO], { env: ENV, limit: Infinity, promptCounts: true })).rows;
}

describe("activity timeline", () => {
  test("groups sessions by day, oldest first, and marks an overlap with another agent", async () => {
    const list = await rows();
    const t = buildTimeline(REPO, list);
    expect(t.total).toBe(3);
    expect(t.overlapCount).toBe(2);
    expect(t.windowDays).toBeNull();
    expect(t.days.map((d) => d.date)).toEqual([localDay(Date.parse("2026-12-15T10:05:00Z")), localDay(Date.parse("2026-12-17T09:01:00Z"))]);
    const first = t.days[0]!.sessions;
    expect(first.map((s) => s.agent)).toEqual(["claude-code", "codex"]);
    const claude = first[0]!;
    const codex = first[1]!;
    expect(claude).toMatchObject({ id: "aaaa1111-claude-a", prompts: 2, edited: 1, filesChanged: 1, commands: 1, overlap: true });
    expect(claude.overlapsWith).toEqual([{ id: codex.id, agent: "codex" }]);
    expect(codex).toMatchObject({ agent: "codex", prompts: 1, edited: 1, created: 1, commands: 0, overlap: true });
    expect(codex.overlapsWith).toEqual([{ id: claude.id, agent: "claude-code" }]);
    expect(claude.start).toBeLessThan(claude.end);
    // The later session has a gap: no overlap.
    const later = t.days[1]!.sessions[0]!;
    expect(later).toMatchObject({ id: "cccc3333-claude-c", overlap: false });
    expect(later.overlapsWith).toEqual([]);
  });

  test("--days keeps sessions running inside the window", async () => {
    const list = await rows();
    const now = Date.parse("2026-12-18T00:00:00Z");
    const last2 = buildTimeline(REPO, list, { days: 2, now });
    expect(last2.windowDays).toBe(2);
    expect(last2.total).toBe(1);
    expect(last2.days.flatMap((d) => d.sessions).map((s) => s.id)).toEqual(["cccc3333-claude-c"]);
    const last3 = buildTimeline(REPO, list, { days: 3, now });
    expect(last3.total).toBe(3);
    // A session that started before the window but was still running inside it is kept.
    const straddle = buildTimeline(REPO, list, { days: 1, now: Date.parse("2026-12-16T10:07:00Z") });
    expect(straddle.total).toBe(2);
    expect(straddle.days.flatMap((d) => d.sessions).map((s) => s.agent)).toEqual(["claude-code", "codex"]);
  });

  test("--agent keeps only that agent's sessions (and overlaps with it alone)", async () => {
    const list = await rows();
    const claude = buildTimeline(REPO, list, { agent: "claude-code" });
    expect(claude.agent).toBe("claude-code");
    expect(claude.total).toBe(2);
    expect(claude.overlapCount).toBe(0);
    expect(claude.days.flatMap((d) => d.sessions).every((s) => s.agent === "claude-code" && !s.overlap)).toBe(true);
    const codex = buildTimeline(REPO, list, { agent: "codex" });
    expect(codex.total).toBe(1);
    expect(codex.days[0]!.sessions[0]!.id).toBe("019c0000-aaaa-bbbb-cccc-000000000001");
  });

  test("text: day headers, time range, agent, title, counts and overlap marker", async () => {
    const t = buildTimeline(REPO, (await rows()));
    const text = timelineText(t, "repo");
    expect(text).toContain("Activity timeline in repo: 3 sessions over 2 days, oldest first.");
    expect(text).toContain(`${t.days[0]!.date}  (2 sessions)`);
    expect(text).toMatch(/10:05–10:10\s+Claude Code\s+2 prompts, 1 file changed, 1 command\s+\[overlap: Codex\]/);
    expect(text).toMatch(/10:08–10:15\s+Codex\s+1 prompt, 1 file changed, 0 commands\s+\[overlap: Claude Code\]/);
    expect(text).toContain("1 file edited in src/api");
    expect(text).toContain("1 file edited in (top level)");
    expect(text).not.toContain("first prompt for the overlap test");
    expect(text).not.toContain("fix the codex thing");
    expect(text).not.toContain("npm test");
  });

  test("text: empty timeline and filters", () => {
    const empty = buildTimeline(REPO, []);
    expect(empty.total).toBe(0);
    expect(empty.days).toEqual([]);
    expect(timelineText(empty, "repo")).toBe("No agent sessions found for repo.");
    expect(timelineText(buildTimeline(REPO, [], { agent: "codex", days: 7 }), "repo")).toBe("No agent sessions found for repo for Codex in the last 7 days.");
  });

  test("timeRange shows one clock when start and end match, and the end date across midnight", () => {
    const day = new Date(2026, 11, 15, 10, 0, 0).getTime();
    expect(timeRange({ start: day, end: day + 5 * 60_000 })).toBe("10:00–10:05");
    expect(timeRange({ start: day, end: day })).toBe("10:00");
    const next = new Date(2026, 11, 16, 0, 10, 0).getTime();
    expect(timeRange({ start: new Date(2026, 11, 15, 23, 50, 0).getTime(), end: next })).toBe("23:50–12-16 00:10");
  });

  test("prompts are null for agents whose reader does not count them", () => {
    const row: SessionRow = {
      index: 1, id: "x", agent: "cursor", start: 1000, end: 2000, modified: 2000, toolCalls: 1, subagents: 0,
      edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits",
    };
    const t = buildTimeline("/x", [row]);
    expect(t.days[0]!.sessions[0]!.prompts).toBeNull();
    expect(timelineText(t, "x")).toContain("prompts -");
  });

  test("CLI flags: timeline [folder] [--days N] [--agent <a>] [--json]", () => {
    expect(parseArgs(["timeline", "some/dir", "--days", "7", "--agent", "codex", "--json"], {})).toMatchObject({
      command: "timeline", dir: "some/dir", days: 7, agent: "codex", json: true, live: false,
    });
    expect(parseArgs(["timeline"], {}).dir).toBeUndefined();
    expect(parseArgs(["timeline", "--agent", "claude"], {}).agent).toBe("claude-code");
    expect(() => parseArgs(["timeline", "--days", "0"], {})).toThrow(UsageError);
    expect(() => parseArgs(["timeline", "--days", "x"], {})).toThrow("--days needs a whole number of days (1 or more).");
    expect(() => parseArgs(["sessions", "--days", "2"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents and projects.");
    expect(() => parseArgs(["timeline", "--agent", "nope"], {})).toThrow(UsageError);
    expect(() => parseArgs(["timeline", "--open"], {})).toThrow("--open applies only to recap and sessions.");
  });

  test("CLI: empty folder prints a clean message, --json an empty timeline", () => {
    const cli = path.join(import.meta.dir, "..", "src", "index.ts");
    const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(EMPTY, "claude"), CODEX_HOME: path.join(EMPTY, "codex") };
    const text = execFileSync(process.execPath, [cli, "timeline", EMPTY], { env, encoding: "utf8" });
    expect(text.trim()).toBe("No agent sessions found for empty.");
    const json = JSON.parse(execFileSync(process.execPath, [cli, "timeline", EMPTY, "--json"], { env, encoding: "utf8" }));
    expect(json).toMatchObject({ root: EMPTY, agent: "auto", windowDays: null, total: 0, overlapCount: 0, days: [] });
    expect(Array.isArray(json.days)).toBe(true);
  });

  test("CLI: synthetic sessions on two agents, --json shape and --days/--agent filters", () => {
    const cli = path.join(import.meta.dir, "..", "src", "index.ts");
    const json = JSON.parse(execFileSync(process.execPath, [cli, "timeline", REPO, "--json"], { env: ENV, encoding: "utf8" }));
    expect(json).toMatchObject({ root: REPO, agent: "auto", windowDays: null, total: 3, overlapCount: 2 });
    expect(json.days).toHaveLength(2);
    const claude = json.days[0].sessions[0];
    expect(claude).toMatchObject({
      id: "aaaa1111-claude-a", agent: "claude-code", title: expect.any(String), prompts: 2, toolCalls: 2,
      filesChanged: 1, edited: 1, created: 0, byCommands: 0, commands: 1, areas: ["src/api"], overlap: true,
    });
    expect(typeof claude.start).toBe("number");
    expect(typeof claude.end).toBe("number");
    expect(claude.end).toBeGreaterThan(claude.start);
    expect(claude.overlapsWith).toEqual([{ id: "019c0000-aaaa-bbbb-cccc-000000000001", agent: "codex" }]);
    const codex = json.days[0].sessions[1];
    expect(codex).toMatchObject({ agent: "codex", prompts: 1, edited: 1, created: 1, commands: 0, overlap: true });
    const onlyCodex = JSON.parse(execFileSync(process.execPath, [cli, "timeline", REPO, "--agent", "codex", "--json"], { env: ENV, encoding: "utf8" }));
    expect(onlyCodex.total).toBe(1);
    expect(onlyCodex.agent).toBe("codex");
    expect(onlyCodex.overlapCount).toBe(0);
    const text = execFileSync(process.execPath, [cli, "timeline", REPO, "--agent", "claude-code"], { env: ENV, encoding: "utf8" });
    expect(text).toContain("for Claude Code");
    expect(text).not.toContain("[overlap");
  });
});
