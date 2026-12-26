import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { buildOverlaps, overlapsText, SAME_HOUR_MS } from "../src/activity-overlaps.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-overlaps-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const REPO = path.join(tmp, "overlaps-repo");
const CONFIG = path.join(tmp, "claude");
const CODEX = path.join(tmp, "codex");
const EMPTY = path.join(tmp, "empty");
// The child CLI runs with TZ=UTC: `bun test` runs this file in UTC, so both agree on local days and times.
const ENV = { ...process.env, TZ: "UTC", CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX };
fs.mkdirSync(REPO, { recursive: true });
fs.mkdirSync(EMPTY, { recursive: true });

// Two local days, some days before today so the default 30-day window always covers them and a
// 3-day window never does, whatever the machine's timezone or the hour the suite runs.
const today = new Date();
const day1 = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 5);
const day2 = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 4);
const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Local wall-clock time on one of the fixture days, as an ISO string. */
const at = (d: Date, h: number, m: number, s = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, s).toISOString();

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
const prompt = (session: string, text: string, timestamp: string) =>
  JSON.stringify({ type: "user", cwd: REPO, sessionId: session, timestamp, message: { role: "user", content: text } });

function writeClaude(id: string, lines: string[], mtime: Date, config = CONFIG, cwd = REPO): void {
  const folder = path.join(config, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${id}.jsonl`), lines.join("\n") + "\n");
  fs.utimesSync(path.join(folder, `${id}.jsonl`), mtime, mtime);
}
function writeCodex(id: string, date: Date, lines: string[], mtime: Date): void {
  const folder = path.join(CODEX, "sessions", String(date.getFullYear()), pad(date.getMonth() + 1), pad(date.getDate()));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `rollout-${stamp(date)}T10-00-00-${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, mtime, mtime);
}

// Day 1: Claude (10:00-10:10) edits src/api/a.ts and README.md; Codex (10:08-10:15) edits
// src/api/a.ts and lib/x.ts — the two sessions overlap, and both touch a.ts.
// Day 2: Claude (09:01-09:04) edits src/api/a.ts, README.md and lib/x.ts; Codex (14:00-14:05)
// edits README.md — hours apart from Claude's session, so no overlap on README.md or lib/x.ts.
writeClaude(
  "aaaa1111-claude-a",
  [
    prompt("aaaa1111-claude-a", "first secret prompt", at(day1, 10, 0)),
    ...call(REPO, "aaaa1111-claude-a", "Edit", { file_path: path.join(REPO, "src/api/a.ts") }, at(day1, 10, 5), patch(2, 1)),
    ...call(REPO, "aaaa1111-claude-a", "Edit", { file_path: path.join(REPO, "README.md") }, at(day1, 10, 6), patch(1, 0)),
    ...call(REPO, "aaaa1111-claude-a", "Bash", { command: "npm test --secret" }, at(day1, 10, 10), {}),
  ],
  new Date(day1.getFullYear(), day1.getMonth(), day1.getDate(), 10, 10, 0),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000001",
  day1,
  [
    JSON.stringify({ timestamp: at(day1, 10, 8), type: "session_meta", payload: { id: "019c0000-aaaa-bbbb-cccc-000000000001", cwd: REPO, timestamp: at(day1, 10, 8) } }),
    JSON.stringify({ timestamp: at(day1, 10, 8, 20), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "secret codex prompt" }] } }),
    JSON.stringify({
      timestamp: at(day1, 10, 10),
      type: "response_item",
      payload: {
        type: "custom_tool_call",
        call_id: "p",
        name: "apply_patch",
        input: `*** Begin Patch\n*** Add File: ${path.join(REPO, "lib/x.ts")}\n+a\n+b\n*** Update File: src/api/a.ts\n@@\n-a\n+b\n*** End Patch`,
      },
    }),
    JSON.stringify({ timestamp: at(day1, 10, 15), type: "response_item", payload: { type: "custom_tool_call_output", call_id: "p", output: "Success" } }),
  ],
  new Date(day1.getFullYear(), day1.getMonth(), day1.getDate(), 10, 15, 0),
);
writeClaude(
  "dddd4444-claude-d",
  [
    prompt("dddd4444-claude-d", "third secret prompt", at(day2, 9, 0)),
    ...call(REPO, "dddd4444-claude-d", "Edit", { file_path: path.join(REPO, "src/api/a.ts") }, at(day2, 9, 1), patch(1, 0)),
    ...call(REPO, "dddd4444-claude-d", "Edit", { file_path: path.join(REPO, "README.md") }, at(day2, 9, 2), patch(1, 0)),
    ...call(REPO, "dddd4444-claude-d", "Edit", { file_path: path.join(REPO, "lib/x.ts") }, at(day2, 9, 3), patch(1, 0)),
    ...call(REPO, "dddd4444-claude-d", "Bash", { command: "npm run lint --secret" }, at(day2, 9, 4), {}),
  ],
  new Date(day2.getFullYear(), day2.getMonth(), day2.getDate(), 9, 4, 0),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000002",
  day2,
  [
    JSON.stringify({ timestamp: at(day2, 14, 0), type: "session_meta", payload: { id: "019c0000-aaaa-bbbb-cccc-000000000002", cwd: REPO, timestamp: at(day2, 14, 0) } }),
    JSON.stringify({
      timestamp: at(day2, 14, 2),
      type: "response_item",
      payload: {
        type: "custom_tool_call",
        call_id: "q",
        name: "apply_patch",
        input: `*** Begin Patch\n*** Update File: README.md\n@@\n-a\n+b\n*** End Patch`,
      },
    }),
    JSON.stringify({ timestamp: at(day2, 14, 5), type: "response_item", payload: { type: "custom_tool_call_output", call_id: "q", output: "Success" } }),
  ],
  new Date(day2.getFullYear(), day2.getMonth(), day2.getDate(), 14, 5, 0),
);

// Synthetic rows for the pure builder and the text renderer. Two agents (and one Cursor session
// on day 1 for the three-agent case), three files, times in local ms.
const SYNTH_ROOT = "/Users/me/repo";
const SYNTH_NOW = new Date(2026, 11, 18, 0, 0).getTime();
const baseRow = { index: 1, modified: 1000, toolCalls: 1, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" as const };
function synthRows(): SessionRow[] {
  const day = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();
  return [
    { ...baseRow, index: 1, id: "s-claude-1", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 10), files: ["README.md", "src/a.ts", "docs/notes.md"] },
    { ...baseRow, index: 2, id: "s-codex-1", agent: "codex", start: day(15, 10, 8), end: day(15, 10, 15), files: ["lib/x.ts", "src/a.ts"] },
    { ...baseRow, index: 3, id: "s-cursor-1", agent: "cursor", start: day(16, 11, 0), end: day(16, 11, 5), files: ["src/a.ts"] },
    // 25 minutes after Claude's day-1 session ended: no interval overlap, but within the same hour.
    { ...baseRow, index: 4, id: "s-cursor-2", agent: "cursor", start: day(15, 10, 35), end: day(15, 10, 40), files: ["docs/notes.md"] },
    // Same agents as README.md, a day later: far apart, not overlapping.
    { ...baseRow, index: 5, id: "s-claude-2", agent: "claude-code", start: day(16, 9, 0), end: day(16, 9, 5), files: ["README.md", "lib/x.ts"] },
    { ...baseRow, index: 6, id: "s-codex-2", agent: "codex", start: day(16, 14, 0), end: day(16, 14, 5), files: ["README.md", "lib/x.ts"] },
    // Only one agent: never listed, even with minAgents 2.
    { ...baseRow, index: 7, id: "s-solo", agent: "gemini", start: day(16, 12, 0), end: day(16, 12, 5), files: ["solo.txt"] },
    // Outside the 30-day window (October 1, 2026).
    { ...baseRow, index: 8, id: "s-old", agent: "claude-code", start: new Date(2026, 9, 1, 10, 0).getTime(), end: new Date(2026, 9, 1, 10, 5).getTime(), files: ["old.txt"] },
    { ...baseRow, index: 9, id: "s-old-2", agent: "codex", start: new Date(2026, 9, 1, 10, 1).getTime(), end: new Date(2026, 9, 1, 10, 6).getTime(), files: ["old.txt"] },
  ];
}

describe("overlaps engine", () => {
  test("ranks files touched by 2+ agents by agents then touches, flags overlapping sessions", () => {
    const r = buildOverlaps(SYNTH_ROOT, synthRows(), { now: SYNTH_NOW, home: "/Users/me" });
    expect(r.root).toBe(SYNTH_ROOT);
    expect(r.windowDays).toBe(30);
    expect(r.minAgents).toBe(2);
    expect(r.from).toBe(SYNTH_NOW - 30 * 86_400_000);
    expect(r.to).toBe(SYNTH_NOW);
    expect(r.total).toBe(7); // the two old sessions fall outside the 30-day window
    expect(r.fileCount).toBe(4);
    expect(r.overlappingCount).toBe(2);

    // Ranked by agents (3 first), then touches (3 before 2), then path.
    expect(r.files.map((f) => f.path)).toEqual(["src/a.ts", "README.md", "lib/x.ts", "docs/notes.md"]);
    const [a, readme, x, notes] = r.files;

    // src/a.ts: three agents, 3 touches, Claude and Codex overlapped on day 1.
    expect(a!.agentCount).toBe(3);
    expect(a!.touches).toBe(3);
    expect(a!.overlapping).toBe(true);
    expect(a!.agents.map((g) => g.agent)).toEqual(["claude-code", "codex", "cursor"]);
    expect(a!.agents[0]).toEqual({
      agent: "claude-code",
      sessions: 1,
      firstTouch: new Date(2026, 11, 15, 10, 0).getTime(),
      lastTouch: new Date(2026, 11, 15, 10, 10).getTime(),
    });
    expect(a!.agents[1]).toMatchObject({ agent: "codex", sessions: 1 });
    expect(a!.agents[2]).toMatchObject({ agent: "cursor", sessions: 1 });
    expect(a!.firstTouch).toBe(new Date(2026, 11, 15, 10, 0).getTime());
    expect(a!.lastTouch).toBe(new Date(2026, 11, 16, 11, 5).getTime());

    // README.md: two agents, 3 touches, all days/hours apart -> not overlapping.
    expect(readme).toMatchObject({ agentCount: 2, touches: 3, overlapping: false });
    expect(readme!.agents.map((g) => [g.agent, g.sessions])).toEqual([["claude-code", 2], ["codex", 1]]);
    expect(readme!.agents[0]!.firstTouch).toBe(new Date(2026, 11, 15, 10, 0).getTime());
    expect(readme!.agents[0]!.lastTouch).toBe(new Date(2026, 11, 16, 9, 5).getTime());

    // lib/x.ts: Codex on day 1 and day 2, Claude on day 2 at 09:00-09:05, Codex at 14:00-14:05
    // -> almost five hours apart, not overlapping.
    expect(x).toMatchObject({ agentCount: 2, touches: 3, overlapping: false });

    // docs/notes.md: sessions don't intersect, but they touched 25 minutes apart (same hour).
    expect(notes).toMatchObject({ agentCount: 2, touches: 2, overlapping: true });
    expect(SAME_HOUR_MS).toBe(3_600_000);

    // The one-agent file and the out-of-window file are not listed.
    expect(r.files.some((f) => f.path === "solo.txt" || f.path === "old.txt")).toBe(false);
  });

  test("--min-agents filters by the number of different agents", () => {
    const rows = synthRows();
    const two = buildOverlaps(SYNTH_ROOT, rows, { now: SYNTH_NOW, minAgents: 2 });
    expect(two.files).toHaveLength(4);
    const three = buildOverlaps(SYNTH_ROOT, rows, { now: SYNTH_NOW, minAgents: 3 });
    expect(three.minAgents).toBe(3);
    expect(three.files.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(three.overlappingCount).toBe(1);
    const ten = buildOverlaps(SYNTH_ROOT, rows, { now: SYNTH_NOW, minAgents: 10 });
    expect(ten.files).toEqual([]);
    expect(ten.fileCount).toBe(0);
    expect(ten.overlappingCount).toBe(0);
    expect(() => buildOverlaps(SYNTH_ROOT, rows, { now: SYNTH_NOW, minAgents: 1 })).toThrow("--min-agents needs a whole number from 2 to 10.");
    expect(() => buildOverlaps(SYNTH_ROOT, rows, { now: SYNTH_NOW, minAgents: 11 })).toThrow("--min-agents needs a whole number from 2 to 10.");
    expect(() => buildOverlaps(SYNTH_ROOT, rows, { now: SYNTH_NOW, minAgents: 2.5 })).toThrow("--min-agents needs a whole number from 2 to 10.");
  });

  test("--days keeps only sessions in the window, the same way as digest and report", () => {
    const rows = synthRows();
    // Both days are 2-3 days before SYNTH_NOW (2026-12-15/16 vs 2026-12-18): a 3-day window covers them.
    const three = buildOverlaps(SYNTH_ROOT, rows, { now: SYNTH_NOW, days: 3 });
    expect(three.windowDays).toBe(3);
    expect(three.files.map((f) => f.path)).toEqual(["src/a.ts", "README.md", "lib/x.ts", "docs/notes.md"]);
    // A 1-day window (2026-12-17 onward) leaves no sessions at all.
    const one = buildOverlaps(SYNTH_ROOT, rows, { now: SYNTH_NOW, days: 1 });
    expect(one.total).toBe(0);
    expect(one.files).toEqual([]);
    expect(overlapsText(one, "repo")).toBe("no file was touched by 2+ agents in the last 1 day");
  });

  test("a session that touches a file twice in the rows still counts once per session", () => {
    const rows: SessionRow[] = [
      { ...baseRow, index: 1, id: "a", agent: "claude-code", start: 1000, end: 2000, files: ["x.ts", "x.ts"] },
      { ...baseRow, index: 2, id: "b", agent: "codex", start: 5_000_000, end: 5_001_000, files: ["x.ts"] },
    ];
    const r = buildOverlaps("/x", rows, { now: 10_000_000, days: 1 });
    expect(r.files[0]).toMatchObject({ path: "x.ts", touches: 2, agentCount: 2, overlapping: false });
    expect(r.files[0]!.agents.map((g) => g.sessions)).toEqual([1, 1]);
  });

  test("home folder is written ~ in paths and secrets are masked", () => {
    const rows: SessionRow[] = [
      { ...baseRow, index: 1, id: "a", agent: "claude-code", start: 1000, end: 2000, files: ["/Users/me/secret-project/src/a.ts"] },
      { ...baseRow, index: 2, id: "b", agent: "codex", start: 3000, end: 4000, files: ["/Users/me/secret-project/src/a.ts"] },
    ];
    const r = buildOverlaps("/Users/me/secret-project", rows, { now: 10_000, days: 1, home: "/Users/me" });
    expect(r.files[0]!.path).toBe("~/secret-project/src/a.ts");
    const text = overlapsText(r, "secret-project");
    expect(text).not.toContain("/Users/me");
    expect(text).toContain("~/secret-project/src/a.ts");
  });
});

describe("overlaps text output", () => {
  test("summary, table and per-agent detail", () => {
    const r = buildOverlaps(SYNTH_ROOT, synthRows(), { now: SYNTH_NOW, home: "/Users/me" });
    const text = overlapsText(r, "repo");
    expect(text.startsWith("Files touched by 2+ agents in repo in the last 30 days.\n")).toBe(true);
    expect(text).toContain("4 files touched by 2+ agents, 2 overlapping.");
    expect(text).toMatch(/  #\s+agents\s+touches\s+overlap\s+first\s+last\s+path/);
    expect(text).toMatch(/  1\s+3\s+3\s+yes\s+2026-12-15 10:00\s+2026-12-16 11:05\s+src\/a\.ts/);
    expect(text).toMatch(/  2\s+2\s+3\s+no\s+2026-12-15 10:00\s+2026-12-16 14:05\s+README\.md/);
    expect(text).toMatch(/  3\s+2\s+3\s+no\s+2026-12-15 10:08\s+2026-12-16 14:05\s+lib\/x\.ts/);
    expect(text).toMatch(/  4\s+2\s+2\s+yes\s+2026-12-15 10:00\s+2026-12-15 10:40\s+docs\/notes\.md/);
    expect(text).toContain("Agents per file:");
    expect(text).toContain("  src/a.ts  [overlap]");
    expect(text).toContain("    Claude Code: 1 session, 2026-12-15 10:00 – 2026-12-15 10:10");
    expect(text).toContain("    Codex: 1 session, 2026-12-15 10:08 – 2026-12-15 10:15");
    expect(text).toContain("    Cursor: 1 session, 2026-12-16 11:00 – 2026-12-16 11:05");
    expect(text).toContain("    Claude Code: 2 sessions, 2026-12-15 10:00 – 2026-12-16 09:05");
    expect(text).toContain("Overlapping = two agents' sessions that touched the file ran at the same time or within the same hour.");
    expect(text).not.toContain("solo.txt");
    expect(text).not.toContain("secret");
  });

  test("empty result prints the exact message, with the threshold and the window", () => {
    const rows: SessionRow[] = [{ ...baseRow, index: 1, id: "a", agent: "claude-code", start: 1000, end: 2000, files: ["x.ts"] }];
    expect(overlapsText(buildOverlaps("/x", rows, { now: 10_000, days: 30 }), "x")).toBe("no file was touched by 2+ agents in the last 30 days");
    expect(overlapsText(buildOverlaps("/x", [], { now: 10_000, days: 7 }), "x")).toBe("no file was touched by 2+ agents in the last 7 days");
    expect(overlapsText(buildOverlaps("/x", rows, { now: 10_000, days: 7, minAgents: 3 }), "x")).toBe("no file was touched by 3+ agents in the last 7 days");
  });
});

describe("overlaps: CLI", () => {
  const cli = path.join(import.meta.dir, "..", "src", "index.ts");

  test("flags: overlaps [folder] [--days N] [--min-agents N] [--json]", () => {
    expect(parseArgs(["overlaps", "some/dir", "--days", "7", "--min-agents", "3", "--json"], {})).toMatchObject({
      command: "overlaps", dir: "some/dir", days: 7, minAgents: 3, json: true, live: false,
    });
    // Defaults: 30 days, 2 agents.
    expect(parseArgs(["overlaps"], {})).toMatchObject({ command: "overlaps", days: 30, live: false });
    expect(parseArgs(["overlaps"], {}).minAgents).toBeUndefined();
    expect(parseArgs(["overlaps", "--min-agents", "2"], {}).minAgents).toBe(2);
    expect(parseArgs(["overlaps", "--min-agents", "10"], {}).minAgents).toBe(10);

    expect(() => parseArgs(["overlaps", "--days", "0"], {})).toThrow(UsageError);
    expect(() => parseArgs(["overlaps", "--min-agents", "1"], {})).toThrow("--min-agents needs a whole number from 2 to 10.");
    expect(() => parseArgs(["overlaps", "--min-agents", "11"], {})).toThrow("--min-agents needs a whole number from 2 to 10.");
    expect(() => parseArgs(["overlaps", "--min-agents", "x"], {})).toThrow("--min-agents needs a whole number from 2 to 10.");
    expect(() => parseArgs(["overlaps", "--min-agents", "2.5"], {})).toThrow("--min-agents needs a whole number from 2 to 10.");
    expect(() => parseArgs(["overlaps", "--min-agents"], {})).toThrow("--min-agents needs a whole number from 2 to 10.");
    expect(() => parseArgs(["files", "--min-agents", "2"], {})).toThrow("--min-agents applies only to overlaps.");
    expect(() => parseArgs(["agents", "--min-agents", "2"], {})).toThrow("--min-agents applies only to overlaps.");
    expect(() => parseArgs(["overlaps", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
    expect(() => parseArgs(["overlaps", "--open"], {})).toThrow("--open applies only to recap and sessions.");
    expect(() => parseArgs(["overlaps", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline and weekly.");
    expect(() => parseArgs(["overlaps", "a", "b"], {})).toThrow("unexpected argument b.");
<<<<<<< HEAD
    expect(() => parseArgs(["agents", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, weekly and projects.");
=======
    expect(() => parseArgs(["agents", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, agent-report and projects.");
>>>>>>> 8c58ca5 (agent-report: one agent's habits in a folder (top files, commands, risky commands))
    expect(HELP).toContain("vibe-atlas overlaps [dir]");
    expect(HELP).toContain("--min-agents 2-10");
  });

  test("CLI: synthetic folder on two agents and two days prints the table and the JSON object", () => {
    const text = execFileSync(process.execPath, [cli, "overlaps", REPO], { env: ENV, encoding: "utf8" });
    expect(text.startsWith("Files touched by 2+ agents in overlaps-repo in the last 30 days.\n")).toBe(true);
    expect(text).toContain("3 files touched by 2+ agents, 1 overlapping.");
    expect(text).toMatch(/  1\s+2\s+3\s+no\s+/);
    expect(text).toMatch(/  2\s+2\s+3\s+yes\s+/);
    expect(text).toMatch(/  3\s+2\s+2\s+no\s+/);
    expect(text).toContain("src/api/a.ts");
    expect(text).toContain("README.md");
    expect(text).toContain("lib/x.ts");
    expect(text).toContain("  src/api/a.ts  [overlap]");
    expect(text).toContain("    Claude Code: 2 sessions,");
    expect(text).toContain(`    Codex: 1 session, ${stamp(day1)} 10:08 – ${stamp(day1)} 10:15`);
    expect(text).not.toContain("  README.md  [overlap]");
    expect(text).not.toContain("  lib/x.ts  [overlap]");
    // Privacy: no prompt text, no command lines, no absolute path.
    expect(text).not.toContain("secret");
    expect(text).not.toContain("npm test");
    expect(text).not.toContain(REPO);

    // Ranking: README.md and src/api/a.ts tie on agents (2) and touches (3), path first; then lib/x.ts (2 touches).
    const detail = text.slice(text.indexOf("Agents per file:"));
    expect(detail.indexOf("README.md")).toBeLessThan(detail.indexOf("src/api/a.ts"));
    expect(detail.indexOf("src/api/a.ts")).toBeLessThan(detail.indexOf("lib/x.ts"));

    // JSON: one object with the window, threshold, totals and the ranked files.
    const json = JSON.parse(execFileSync(process.execPath, [cli, "overlaps", REPO, "--json"], { env: ENV, encoding: "utf8" }));
    expect(Object.keys(json).sort()).toEqual(["fileCount", "files", "from", "minAgents", "ms", "overlappingCount", "root", "to", "total", "windowDays"]);
    expect(json).toMatchObject({ root: REPO, windowDays: 30, minAgents: 2, total: 4, fileCount: 3, overlappingCount: 1 });
    expect(json.to - json.from).toBe(30 * 86_400_000);
    expect(json.files.map((f: { path: string }) => f.path)).toEqual(["README.md", "src/api/a.ts", "lib/x.ts"]);
    for (const f of json.files) {
      expect(Object.keys(f).sort()).toEqual(["agentCount", "agents", "firstTouch", "lastTouch", "overlapping", "path", "touches"]);
      for (const g of f.agents) expect(Object.keys(g).sort()).toEqual(["agent", "firstTouch", "lastTouch", "sessions"]);
      expect(f.agentCount).toBe(f.agents.length);
      expect(f.touches).toBe(f.agents.reduce((sum: number, g: { sessions: number }) => sum + g.sessions, 0));
      expect(f.firstTouch).toBeLessThanOrEqual(f.lastTouch);
    }
    const local = (d: Date, h: number, m: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
    expect(json.files[0]).toMatchObject({ path: "README.md", agentCount: 2, touches: 3, overlapping: false });
    expect(json.files[1]).toMatchObject({ path: "src/api/a.ts", agentCount: 2, touches: 3, overlapping: true });
    expect(json.files[1].agents).toEqual([
      { agent: "claude-code", sessions: 2, firstTouch: local(day1, 10, 5), lastTouch: local(day2, 9, 4) },
      { agent: "codex", sessions: 1, firstTouch: local(day1, 10, 8), lastTouch: local(day1, 10, 15) },
    ]);
    expect(json.files[2]).toMatchObject({ path: "lib/x.ts", agentCount: 2, touches: 2, overlapping: false });
    expect(JSON.stringify(json)).not.toContain("secret");
    expect(JSON.stringify(json)).not.toContain("npm test");
    expect(JSON.stringify(json.files)).not.toContain(REPO);

    // --min-agents 3 keeps only the file all three... here two agents at most, so nothing is left.
    const none = execFileSync(process.execPath, [cli, "overlaps", REPO, "--min-agents", "3"], { env: ENV, encoding: "utf8" });
    expect(none).toBe("no file was touched by 3+ agents in the last 30 days\n");
    const noneJson = JSON.parse(execFileSync(process.execPath, [cli, "overlaps", REPO, "--min-agents", "3", "--json"], { env: ENV, encoding: "utf8" }));
    expect(noneJson).toMatchObject({ minAgents: 3, files: [], fileCount: 0, overlappingCount: 0 });

    // --days 3 is before both fixture days: no sessions, empty message.
    const short = execFileSync(process.execPath, [cli, "overlaps", REPO, "--days", "3"], { env: ENV, encoding: "utf8" });
    expect(short).toBe("no file was touched by 2+ agents in the last 3 days\n");
    const shortJson = JSON.parse(execFileSync(process.execPath, [cli, "overlaps", REPO, "--days", "3", "--json"], { env: ENV, encoding: "utf8" }));
    expect(shortJson).toMatchObject({ windowDays: 3, total: 0, files: [], fileCount: 0, overlappingCount: 0 });

    // An empty folder says the same.
    const empty = execFileSync(process.execPath, [cli, "overlaps", EMPTY], { env: ENV, encoding: "utf8" });
    expect(empty).toBe("no file was touched by 2+ agents in the last 30 days\n");
  });
});

describe("agent_overlaps (MCP)", () => {
  test("the tool is listed and reports a folder's shared files", async () => {
    const previousClaude = process.env.CLAUDE_CONFIG_DIR;
    const previousCodex = process.env.CODEX_HOME;
    process.env.CLAUDE_CONFIG_DIR = CONFIG;
    process.env.CODEX_HOME = CODEX;
    const store = await AtlasStore.create(REPO, { cacheMs: 60_000 });
    const server = createServer({ store, loadUi: async () => "<html></html>" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "overlaps-test", version: "0.0.0" });
    try {
      await client.connect(clientSide);
      const { tools } = await client.listTools();
      const tool = tools.find((t) => t.name === "agent_overlaps");
      expect(tool).toBeDefined();
      expect(tool?.annotations?.readOnlyHint).toBe(true);
      const result = (await client.callTool({ name: "agent_overlaps", arguments: { path: REPO, days: 30 } })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      expect(result.isError ?? false).toBe(false);
      const text = result.content.map((c) => c.text ?? "").join("\n");
      expect(text).toContain("3 files touched by 2+ agents, 1 overlapping.");
      expect(text).toContain("src/api/a.ts");
      expect(text).toContain("README.md");
      expect(text).not.toContain("secret");

      const three = (await client.callTool({ name: "agent_overlaps", arguments: { path: REPO, days: 30, min_agents: 3 } })) as {
        content: { type: string; text?: string }[];
      };
      expect(three.content.map((c) => c.text ?? "").join("\n")).toBe("no file was touched by 3+ agents in the last 30 days");

      const short = (await client.callTool({ name: "agent_overlaps", arguments: { path: REPO, days: 3 } })) as {
        content: { type: string; text?: string }[];
      };
      expect(short.content.map((c) => c.text ?? "").join("\n")).toBe("no file was touched by 2+ agents in the last 3 days");

      // Schema validation: min_agents must be 2-10.
      const bad = (await client.callTool({ name: "agent_overlaps", arguments: { path: REPO, min_agents: 1 } })) as { isError?: boolean; content: { text?: string }[] };
      expect(bad.isError).toBe(true);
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
