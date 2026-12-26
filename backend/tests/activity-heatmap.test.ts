import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import {
  buildHeatmap,
  DEFAULT_HEATMAP_DAYS,
  HEATMAP_UNIT,
  heatmapLegend,
  heatmapText,
  localWeekdayHour,
  shadeOf,
  WEEKDAY_LONG,
  WEEKDAY_SHORT,
} from "../src/activity-heatmap.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore } from "../src/store.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-heatmap-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const REPO = path.join(tmp, "project");
const EMPTY = path.join(tmp, "empty");
const CONFIG = path.join(tmp, "claude");
const CODEX = path.join(tmp, "codex");
const ENV = { ...process.env, TZ: "UTC", CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX };
for (const dir of [REPO, EMPTY]) fs.mkdirSync(dir, { recursive: true });

// Four UTC days, well away from the window edges: the default 30-day window covers all of them
// (and not the 45-day-old one), a 7-day window covers day2 and day3 only, and a 2-day window
// covers none, whatever the hour the suite runs.
const pad = (n: number) => String(n).padStart(2, "0");
const nowRef = new Date();
const utcDay = (back: number) => new Date(Date.UTC(nowRef.getUTCFullYear(), nowRef.getUTCMonth(), nowRef.getUTCDate() - back));
const day1 = utcDay(10);
const day2 = utcDay(6);
const day3 = utcDay(5);
const dayOld = utcDay(45);
const stamp = (d: Date): string => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const at = (d: Date, h: number, m: number, s = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, s)).toISOString();
const mtime = (d: Date, h: number, m: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, 0));
/** The weekday index of a UTC day, Monday = 0. */
const utcWeekday = (d: Date) => (d.getUTCDay() + 6) % 7;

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

// REPO: 4 sessions in the 30-day window and 1 outside it.
// - Claude (day1, 09:15-09:30): one of two sessions in the same weekday and hour.
// - Claude (day1, 09:45-09:55): the other.
// - Codex  (day2, 14:05-14:10): one session.
// - Claude (day3, 22:10-22:20): one session.
// - Claude (45 days ago, 11:00-11:05): outside the default window.
writeClaude(
  REPO,
  "1111aaaa-heat-c1",
  [
    prompt(REPO, "1111aaaa-heat-c1", "secret prompt one", at(day1, 9, 15)),
    ...call(REPO, "1111aaaa-heat-c1", "Edit", { file_path: path.join(REPO, "src/a.ts") }, at(day1, 9, 20), patch(1, 0)),
    ...call(REPO, "1111aaaa-heat-c1", "Bash", { command: "npm test --secret" }, at(day1, 9, 30), {}),
  ],
  mtime(day1, 9, 30),
);
writeClaude(
  REPO,
  "1111bbbb-heat-c2",
  [
    prompt(REPO, "1111bbbb-heat-c2", "secret prompt two", at(day1, 9, 45)),
    ...call(REPO, "1111bbbb-heat-c2", "Edit", { file_path: path.join(REPO, "src/b.ts") }, at(day1, 9, 55), patch(1, 0)),
  ],
  mtime(day1, 9, 55),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-0000000000a1",
  day2,
  [
    ...codexHead(REPO, "019c0000-aaaa-bbbb-cccc-0000000000a1", day2, 14, 5),
    ...codexPatch("h1", day2, 14, 6, "*** Add File: src/c.ts\n+a"),
  ],
  mtime(day2, 14, 10),
);
writeClaude(
  REPO,
  "1111cccc-heat-c3",
  [
    prompt(REPO, "1111cccc-heat-c3", "secret prompt three", at(day3, 22, 10)),
    ...call(REPO, "1111cccc-heat-c3", "Edit", { file_path: path.join(REPO, "src/d.ts") }, at(day3, 22, 20), patch(1, 0)),
  ],
  mtime(day3, 22, 20),
);
writeClaude(
  REPO,
  "1111dddd-heat-old",
  [
    prompt(REPO, "1111dddd-heat-old", "secret old prompt", at(dayOld, 11, 0)),
    ...call(REPO, "1111dddd-heat-old", "Edit", { file_path: path.join(REPO, "src/old.ts") }, at(dayOld, 11, 5), patch(1, 0)),
  ],
  mtime(dayOld, 11, 5),
);

// Synthetic rows for the pure builder and the text renderer: fixed local dates (Mon-Sun) so the
// expected weekday and hour are the same in every timezone.
const baseRow = { index: 1, modified: 1000, toolCalls: 1, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "secret title", titleFrom: "edits" as const };
const SYNTH_NOW = new Date(2026, 11, 25, 12, 0).getTime();
const day = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();
const row = (over: Pick<SessionRow, "id" | "agent" | "modified"> & Partial<SessionRow>): SessionRow => ({ ...baseRow, ...over });
const span = (id: string, agent: SessionRow["agent"], d: number, h: number, m = 0, endM = 10): SessionRow =>
  row({ id, agent, start: day(d, h, m), end: day(d, h, m + endM), modified: day(d, h, m + endM) });
function synthRows(): SessionRow[] {
  return [
    span("mon-a", "claude-code", 14, 10, 15), // Mon 10:15 (Monday = 0)
    span("mon-b", "claude-code", 14, 10, 45), // Mon 10:45: same cell
    span("tue", "codex", 15, 23, 30), // Tue 23:30
    span("wed", "cursor", 16, 0, 5), // Wed 00:05
    span("thu", "codex", 17, 10, 0), // Thu 10:00
    span("fri", "claude-code", 18, 14, 0), // Fri 14:00
    // No start recorded: the scan falls back to `modified` (Sat 08:30).
    row({ id: "sat-mod", agent: "claude-code", modified: day(19, 8, 30) }),
    // Outside the 30-day window (Oct 1, 2026) and after "now" (Dec 25 13:00).
    row({ id: "oct", agent: "claude-code", start: new Date(2026, 9, 1, 10, 0).getTime(), end: new Date(2026, 9, 1, 10, 5).getTime(), modified: new Date(2026, 9, 1, 10, 5).getTime() }),
    row({ id: "future", agent: "codex", start: day(25, 13, 0), end: day(25, 13, 5), modified: day(25, 13, 5) }),
  ];
}

describe("heatmap engine", () => {
  test("counts sessions by local weekday (Mon-Sun) and hour (0-23), with totals and max", () => {
    const h = buildHeatmap(synthRows(), { now: SYNTH_NOW });
    expect(Object.keys(h).sort()).toEqual(["agent", "cells", "from", "max", "to", "totals", "unit", "windowDays"]);
    expect(h.windowDays).toBe(DEFAULT_HEATMAP_DAYS);
    expect(h.windowDays).toBe(30);
    expect(h.from).toBe(SYNTH_NOW - 30 * 86_400_000);
    expect(h.to).toBe(SYNTH_NOW);
    expect(h.agent).toBe("auto");
    expect(h.unit).toBe(HEATMAP_UNIT);
    expect(h.unit).toBe("sessions");
    expect(h.max).toBe(2);
    expect(h.cells).toEqual([
      { weekday: 0, hour: 10, count: 2 },
      { weekday: 1, hour: 23, count: 1 },
      { weekday: 2, hour: 0, count: 1 },
      { weekday: 3, hour: 10, count: 1 },
      { weekday: 4, hour: 14, count: 1 },
      { weekday: 5, hour: 8, count: 1 },
    ]);
    expect(h.totals.byWeekday).toEqual([2, 1, 1, 1, 1, 1, 0]);
    const byHour = Array<number>(24).fill(0);
    byHour[0] = 1;
    byHour[8] = 1;
    byHour[10] = 3;
    byHour[14] = 1;
    byHour[23] = 1;
    expect(h.totals.byHour).toEqual(byHour);
    expect(h.totals.total).toBe(7);
    // Every cell is in the grid, and the totals are the sums of the cells.
    expect(h.cells.reduce((sum, c) => sum + c.count, 0)).toBe(h.totals.total);
    expect(h.totals.byWeekday.reduce((a, b) => a + b, 0)).toBe(h.totals.total);
    expect(h.totals.byHour.reduce((a, b) => a + b, 0)).toBe(h.totals.total);
  });

  test("--days keeps only sessions running in the window, the same way as stats/timeline", () => {
    const week = buildHeatmap(synthRows(), { now: SYNTH_NOW, days: 7 });
    expect(week.windowDays).toBe(7);
    expect(week.from).toBe(SYNTH_NOW - 7 * 86_400_000);
    // Dec 18 12:00 onward: Fri 14:00 and Sat 08:30 only.
    expect(week.max).toBe(1);
    expect(week.cells).toEqual([
      { weekday: 4, hour: 14, count: 1 },
      { weekday: 5, hour: 8, count: 1 },
    ]);
    expect(week.totals.byWeekday).toEqual([0, 0, 0, 0, 1, 1, 0]);
    expect(week.totals.total).toBe(2);

    // Dec 22 12:00 onward: nothing (the future Dec 25 13:00 session is not counted).
    const empty = buildHeatmap(synthRows(), { now: SYNTH_NOW, days: 3 });
    expect(empty.windowDays).toBe(3);
    expect(empty.max).toBe(0);
    expect(empty.cells).toEqual([]);
    expect(empty.totals.byWeekday).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(empty.totals.byHour).toEqual(Array<number>(24).fill(0));
    expect(empty.totals.total).toBe(0);
  });

  test("--agent keeps one agent's sessions (or none)", () => {
    const codex = buildHeatmap(synthRows(), { now: SYNTH_NOW, agent: "codex" });
    expect(codex.agent).toBe("codex");
    expect(codex.max).toBe(1);
    expect(codex.cells).toEqual([
      { weekday: 1, hour: 23, count: 1 },
      { weekday: 3, hour: 10, count: 1 },
    ]);
    expect(codex.totals.byWeekday).toEqual([0, 1, 0, 1, 0, 0, 0]);
    expect(codex.totals.total).toBe(2);

    const claude = buildHeatmap(synthRows(), { now: SYNTH_NOW, agent: "claude-code" });
    expect(claude.max).toBe(2);
    expect(claude.cells).toEqual([
      { weekday: 0, hour: 10, count: 2 },
      { weekday: 4, hour: 14, count: 1 },
      { weekday: 5, hour: 8, count: 1 },
    ]);
    expect(claude.totals.total).toBe(4);

    const cursor = buildHeatmap(synthRows(), { now: SYNTH_NOW, agent: "cursor" });
    expect(cursor.cells).toEqual([{ weekday: 2, hour: 0, count: 1 }]);
    expect(cursor.totals.total).toBe(1);

    const none = buildHeatmap(synthRows(), { now: SYNTH_NOW, agent: "aider" });
    expect(none.max).toBe(0);
    expect(none.cells).toEqual([]);
    expect(none.totals.total).toBe(0);
  });

  test("is deterministic: the same rows and now give the same result", () => {
    const a = buildHeatmap(synthRows(), { now: SYNTH_NOW, agent: "claude-code", days: 30 });
    const b = buildHeatmap(synthRows(), { now: SYNTH_NOW, agent: "claude-code", days: 30 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    // Row order does not matter either.
    const reversed = buildHeatmap(synthRows().reverse(), { now: SYNTH_NOW, agent: "claude-code", days: 30 });
    expect(JSON.stringify(reversed)).toBe(JSON.stringify(a));
  });

  test("shadeOf: 0 for empty, then four shades by quartile of the busiest cell", () => {
    expect(shadeOf(0, 8)).toBe(0);
    expect(shadeOf(1, 0)).toBe(0);
    expect(shadeOf(-1, 8)).toBe(0);
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((c) => shadeOf(c, 8))).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    expect([1, 2].map((c) => shadeOf(c, 2))).toEqual([2, 4]);
    expect(shadeOf(1, 1)).toBe(4);
    expect(heatmapLegend(8)).toBe("Scale: · 0  ░ 1–2  ▒ 3–4  ▓ 5–6  █ 7–8");
    expect(heatmapLegend(2)).toBe("Scale: · 0  ▒ 1  █ 2");
    expect(heatmapLegend(1)).toBe("Scale: · 0  █ 1");
    expect(heatmapLegend(0)).toBe("Scale: · 0");
  });

  test("localWeekdayHour: Monday = 0 ... Sunday = 6, hours 0-23 in local time", () => {
    expect(localWeekdayHour(new Date(2026, 11, 14, 10, 5).getTime())).toEqual({ weekday: 0, hour: 10 });
    expect(localWeekdayHour(new Date(2026, 11, 19, 0, 0).getTime())).toEqual({ weekday: 5, hour: 0 });
    expect(localWeekdayHour(new Date(2026, 11, 20, 23, 59).getTime())).toEqual({ weekday: 6, hour: 23 });
  });
});

describe("heatmap text output", () => {
  test("7x24 grid with header, totals column and row, legend, busiest hour and weekday", () => {
    const text = heatmapText(buildHeatmap(synthRows(), { now: SYNTH_NOW }), "web");
    const lines = text.split("\n");
    expect(lines[0]).toBe("Activity heatmap in web in the last 30 days: 7 sessions by weekday and hour (local time).");
    expect(lines[1]).toBe("");
    expect(lines[2]).toBe(`        ${Array.from({ length: 24 }, (_, h) => `${pad(h)} `).join("")} Total`);
    for (let w = 0; w < 7; w++) expect(lines[3 + w]!.startsWith(`  ${WEEKDAY_SHORT[w]}  `)).toBe(true);
    // Monday: two sessions at 10:00 (the busiest cell, shade 4) and nothing else.
    const mon = lines[3]!;
    expect(mon[8 + 10 * 3]).toBe("█");
    expect(mon.slice(8, 8 + 10 * 3).replace(/[· ]/g, "")).toBe("");
    expect(mon.trimEnd().endsWith(" 2")).toBe(true);
    // Tuesday: one session at 23:00 (Wednesday 00:00 is the next row).
    const tue = lines[4]!;
    expect(tue[8 + 23 * 3]).toBe("▒");
    expect(tue.slice(8, 8 + 23 * 3).replace(/[· ]/g, "")).toBe("");
    expect(tue.trimEnd().endsWith(" 1")).toBe(true);
    // Totals row: hour 10 has 3, hour 0 has 1, hour 14 has 1, and the grand total is 7.
    const total = lines[10]!;
    expect(total.startsWith("  Total ")).toBe(true);
    expect(total.slice(8 + 10 * 3, 8 + 10 * 3 + 3)).toBe(" 3 ");
    expect(total.slice(8 + 14 * 3, 8 + 14 * 3 + 3)).toBe(" 1 ");
    expect(total.slice(8 + 0 * 3, 8 + 0 * 3 + 3)).toBe(" 1 ");
    expect(total.trimEnd().endsWith("7")).toBe(true);
    expect(lines.slice(11).join("\n")).toContain("Scale: · 0  ▒ 1  █ 2");
    expect(lines).toContain("Busiest hour: 10:00 (3 sessions).");
    expect(lines).toContain("Busiest weekday: Monday (2 sessions).");
    expect(text).toContain("Each session counts once at its local start time; sessions running in the last 30 days are counted.");
    expect(text).toContain("Counts and times only; never prompts, titles, file paths or commands.");
    // Privacy: no titles or prompts, and no secrets from the rows.
    expect(text).not.toContain("secret");
    expect(text).not.toContain("secret title");
  });

  test("agent name in the header and the singular session", () => {
    const text = heatmapText(buildHeatmap(synthRows(), { now: SYNTH_NOW, agent: "codex" }), "web");
    expect(text.startsWith("Activity heatmap in web for Codex in the last 30 days: 2 sessions by weekday and hour (local time).\n")).toBe(true);
    const one = heatmapText(buildHeatmap(synthRows(), { now: SYNTH_NOW, agent: "cursor" }), "web");
    expect(one.startsWith("Activity heatmap in web for Cursor in the last 30 days: 1 session by weekday and hour (local time).\n")).toBe(true);
    // Ties for the busiest hour and weekday go to the earliest (Tue 23 and Thu 10 both have 1; Tuesday is first).
    expect(one).toContain("Busiest hour: 00:00 (1 session).");
    expect(one).toContain("Busiest weekday: Wednesday (1 session).");
    expect(WEEKDAY_LONG[2]).toBe("Wednesday");
  });

  test("large counts keep the columns and the totals row aligned", () => {
    const rows = Array.from({ length: 120 }, (_, i) => row({ id: `big-${i}`, agent: "claude-code", start: day(14, 5, i % 60), end: day(14, 5, i % 60) + 1000, modified: day(14, 5, i % 60) + 1000 }));
    const h = buildHeatmap(rows, { now: SYNTH_NOW });
    expect(h.max).toBe(120);
    expect(h.totals.byHour[5]).toBe(120);
    expect(h.totals.total).toBe(120);
    const lines = heatmapText(h, "web").split("\n");
    // Hour 05's lane is 4 wide (3 digits + a space), in the header, the grid and the totals row.
    expect(lines[2]!.indexOf("05")).toBe(8 + 5 * 4);
    expect(lines[3]![8 + 5 * 4]).toBe("█");
    const total = lines[10]!;
    expect(total.slice(8 + 5 * 4, 8 + 5 * 4 + 4)).toBe("120 ");
    expect(total.trimEnd().endsWith("120")).toBe(true);
  });

  test("an empty window is one line: No activity in the last N days.", () => {
    expect(heatmapText(buildHeatmap(synthRows(), { now: SYNTH_NOW, days: 3 }), "web")).toBe("No activity in the last 3 days.");
    expect(heatmapText(buildHeatmap([], { now: SYNTH_NOW }), "web")).toBe("No activity in the last 30 days.");
    expect(heatmapText(buildHeatmap(synthRows(), { now: SYNTH_NOW, agent: "aider" }), "web")).toBe("No activity in the last 30 days.");
    expect(heatmapText(buildHeatmap([], { now: SYNTH_NOW, days: 1 }), "web")).toBe("No activity in the last 1 day.");
  });
});

describe("heatmap: CLI", () => {
  const cli = path.join(import.meta.dir, "..", "src", "index.ts");

  test("flags: heatmap [dir] [--days N] [--agent A] [--json]", () => {
    expect(parseArgs(["heatmap"], {})).toMatchObject({ command: "heatmap", days: 30, live: false, json: false });
    expect(parseArgs(["heatmap", "web", "--days", "7", "--agent", "codex", "--json"], {})).toMatchObject({
      command: "heatmap", dir: "web", days: 7, agent: "codex", json: true, live: false,
    });
    expect(parseArgs(["heatmap", "web", "--agent", "claude"], {})).toMatchObject({ command: "heatmap", dir: "web", agent: "claude-code" });
    expect(parseArgs(["heatmap", "--agent", "claude-code"], {})).toMatchObject({ command: "heatmap", agent: "claude-code", days: 30 });
    expect(() => parseArgs(["heatmap", "a", "b"], {})).toThrow("unexpected argument b.");
    expect(() => parseArgs(["heatmap", "--days", "0"], {})).toThrow("--days needs a whole number of days (1 or more).");
    expect(() => parseArgs(["heatmap", "--days", "x"], {})).toThrow(UsageError);
    expect(() => parseArgs(["heatmap", "--agent", "bogus"], {})).toThrow("--agent needs claude, codex");
    expect(() => parseArgs(["heatmap", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-sessions, compare-folders and file-history (name the folder with --folder <dir>).");
    expect(() => parseArgs(["heatmap", "--min-agents", "2"], {})).toThrow("--min-agents applies only to overlaps.");
    expect(() => parseArgs(["heatmap", "--open"], {})).toThrow("--open applies only to recap and sessions.");
<<<<<<< HEAD
    expect(() => parseArgs(["heatmap", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline and weekly.");
    expect(() => parseArgs(["heatmap", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands and projects.");
=======
    expect(() => parseArgs(["heatmap", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report and search.");
    expect(() => parseArgs(["heatmap", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands, projects and agent-report.");
>>>>>>> 8c58ca5 (agent-report: one agent's habits in a folder (top files, commands, risky commands))
    expect(() => parseArgs(["heatmap", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(HELP).toContain("vibe-atlas heatmap [dir]");
    expect(HELP).toContain("when your agents work");
    expect(HELP).toContain("by weekday (Mon-Sun) and hour of day");
  });

  test("CLI: the grid, the JSON object and the --agent filter on synthetic sessions", () => {
    const text = execFileSync(process.execPath, [cli, "heatmap", REPO], { env: ENV, encoding: "utf8" });
    expect(text.startsWith("Activity heatmap in project in the last 30 days: 4 sessions by weekday and hour (local time).\n")).toBe(true);
    expect(text).toContain(`  ${WEEKDAY_SHORT[utcWeekday(day1)]}  `);
    expect(text).toContain(`Busiest hour: 09:00 (2 sessions).`);
    expect(text).toContain(`Busiest weekday: ${WEEKDAY_LONG[utcWeekday(day1)]} (2 sessions).`);
    expect(text).toContain("Scale: · 0  ▒ 1  █ 2");
    expect(text.split("\n").find((l) => l.startsWith("  Total "))).toBeDefined();
    // Privacy: no prompts, command lines or titles in the output.
    expect(text).not.toContain("secret");
    expect(text).not.toContain("npm test");
    // Deterministic: the same run prints the same grid twice.
    expect(execFileSync(process.execPath, [cli, "heatmap", REPO], { env: ENV, encoding: "utf8" })).toBe(text);

    const json = JSON.parse(execFileSync(process.execPath, [cli, "heatmap", REPO, "--json"], { env: ENV, encoding: "utf8" }));
    expect(Object.keys(json).sort()).toEqual(["agent", "cells", "from", "max", "to", "totals", "unit", "windowDays"]);
    expect(json.windowDays).toBe(30);
    expect(json.to - json.from).toBe(30 * 86_400_000);
    expect(json.agent).toBe("auto");
    expect(json.unit).toBe("sessions");
    expect(json.max).toBe(2);
    const c1 = { weekday: utcWeekday(day1), hour: 9, count: 2 };
    const c2 = { weekday: utcWeekday(day2), hour: 14, count: 1 };
    const c3 = { weekday: utcWeekday(day3), hour: 22, count: 1 };
    expect(json.cells).toEqual([c1, c2, c3].sort((a, b) => a.weekday * 24 + a.hour - (b.weekday * 24 + b.hour)));
    const byWeekday = Array<number>(7).fill(0);
    byWeekday[c1.weekday]! += 2;
    byWeekday[c2.weekday]! += 1;
    byWeekday[c3.weekday]! += 1;
    const byHour = Array<number>(24).fill(0);
    byHour[9] = 2;
    byHour[14] = 1;
    byHour[22] = 1;
    expect(json.totals).toEqual({ byWeekday, byHour, total: 4 });
    expect(JSON.stringify(json)).not.toContain("secret");

    // --agent keeps one agent's sessions only.
    const codex = JSON.parse(execFileSync(process.execPath, [cli, "heatmap", REPO, "--agent", "codex", "--json"], { env: ENV, encoding: "utf8" }));
    expect(codex.agent).toBe("codex");
    expect(codex.max).toBe(1);
    expect(codex.cells).toEqual([{ weekday: utcWeekday(day2), hour: 14, count: 1 }]);
    expect(codex.totals.total).toBe(1);
    const codexText = execFileSync(process.execPath, [cli, "heatmap", REPO, "--agent", "codex"], { env: ENV, encoding: "utf8" });
    expect(codexText.startsWith("Activity heatmap in project for Codex in the last 30 days: 1 session by weekday and hour (local time).\n")).toBe(true);

    const claude = JSON.parse(execFileSync(process.execPath, [cli, "heatmap", REPO, "--agent", "claude-code", "--json"], { env: ENV, encoding: "utf8" }));
    expect(claude.agent).toBe("claude-code");
    expect(claude.max).toBe(2);
    expect(claude.totals.total).toBe(3);
    expect(claude.cells).toHaveLength(2);

    // A folder given as the working directory works the same as the positional folder.
    const cwdJson = JSON.parse(execFileSync(process.execPath, [cli, "heatmap", "--json"], { env: ENV, encoding: "utf8", cwd: REPO }));
    expect(cwdJson.totals).toEqual(json.totals);
  });

  test("CLI: --days window, empty message with exit 0, and an empty folder", () => {
    const week = JSON.parse(execFileSync(process.execPath, [cli, "heatmap", REPO, "--days", "7", "--json"], { env: ENV, encoding: "utf8" }));
    expect(week.windowDays).toBe(7);
    expect(week.to - week.from).toBe(7 * 86_400_000);
    expect(week.max).toBe(1);
    expect(week.totals.total).toBe(2);
    expect(week.cells).toEqual(
      [
        { weekday: utcWeekday(day2), hour: 14, count: 1 },
        { weekday: utcWeekday(day3), hour: 22, count: 1 },
      ].sort((a, b) => a.weekday * 24 + a.hour - (b.weekday * 24 + b.hour)),
    );
    const weekText = execFileSync(process.execPath, [cli, "heatmap", REPO, "--days", "7"], { env: ENV, encoding: "utf8" });
    expect(weekText.startsWith("Activity heatmap in project in the last 7 days: 2 sessions by weekday and hour (local time).\n")).toBe(true);

    // --days 2 leaves nothing: the empty message, exit 0, and zeros in JSON.
    const emptyText = execFileSync(process.execPath, [cli, "heatmap", REPO, "--days", "2"], { env: ENV, encoding: "utf8" });
    expect(emptyText).toBe("No activity in the last 2 days.\n");
    const emptyJson = JSON.parse(execFileSync(process.execPath, [cli, "heatmap", REPO, "--days", "2", "--json"], { env: ENV, encoding: "utf8" }));
    expect(emptyJson).toMatchObject({ windowDays: 2, agent: "auto", unit: "sessions", max: 0, cells: [], totals: { total: 0 } });
    expect(emptyJson.totals.byWeekday).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(emptyJson.totals.byHour).toEqual(Array<number>(24).fill(0));

    // A folder with no sessions is the same empty output, not an error.
    expect(execFileSync(process.execPath, [cli, "heatmap", EMPTY], { env: ENV, encoding: "utf8" })).toBe("No activity in the last 30 days.\n");
    const emptyFolderJson = JSON.parse(execFileSync(process.execPath, [cli, "heatmap", EMPTY, "--json"], { env: ENV, encoding: "utf8" }));
    expect(emptyFolderJson.totals.total).toBe(0);
    expect(emptyFolderJson.cells).toEqual([]);
    // An agent with no sessions here is the same empty output.
    expect(execFileSync(process.execPath, [cli, "heatmap", REPO, "--agent", "cursor"], { env: ENV, encoding: "utf8" })).toBe("No activity in the last 30 days.\n");
  });
});

describe("activity_heatmap (MCP)", () => {
  test("the tool is listed and returns the heatmap text", async () => {
    const previousClaude = process.env.CLAUDE_CONFIG_DIR;
    const previousCodex = process.env.CODEX_HOME;
    process.env.CLAUDE_CONFIG_DIR = CONFIG;
    process.env.CODEX_HOME = CODEX;
    const store = await AtlasStore.create(tmp, { cacheMs: 60_000 });
    const server = createServer({ store, loadUi: async () => "<html></html>" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "heatmap-test", version: "0.0.0" });
    try {
      await client.connect(clientSide);
      const { tools } = await client.listTools();
      const tool = tools.find((t) => t.name === "activity_heatmap");
      expect(tool).toBeDefined();
      expect(tool?.annotations?.readOnlyHint).toBe(true);
      expect(tool?.description).toContain("weekday");
      expect(tool?.description).toContain("hour");

      // A path relative to the workspace root (tmp) resolves like any other activity tool.
      const result = (await client.callTool({ name: "activity_heatmap", arguments: { path: "project", days: 30 } })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      expect(result.isError ?? false).toBe(false);
      const text = result.content.map((c) => c.text ?? "").join("\n");
      expect(text.startsWith("Activity heatmap in project in the last 30 days: 4 sessions by weekday and hour (local time).\n")).toBe(true);
      expect(text).toContain("Busiest hour:");
      expect(text).toContain("Busiest weekday:");
      expect(text).toContain("Scale: · 0");
      expect(text).not.toContain("secret");
      expect(text).not.toContain("npm test");

      // The local weekday and hour of a session (in this process's timezone) carry the counts.
      const local = (iso: string) => {
        const d = new Date(iso);
        return { weekday: (d.getDay() + 6) % 7, hour: d.getHours() };
      };
      const codexAt = local(at(day2, 14, 5));
      const codex = (await client.callTool({ name: "activity_heatmap", arguments: { path: REPO, agent: "codex" } })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      expect(codex.isError ?? false).toBe(false);
      const codexText = codex.content.map((c) => c.text ?? "").join("\n");
      expect(codexText.startsWith("Activity heatmap in project for Codex in the last 30 days: 1 session by weekday and hour (local time).\n")).toBe(true);
      expect(codexText).not.toContain("secret");
      // In UTC the session sits at 14:00; elsewhere local time moves it.
      const codexRow = codexText.split("\n").find((l) => l.startsWith(`  ${WEEKDAY_SHORT[codexAt.weekday]}  `))!;
      expect(codexRow).toBeDefined();
      expect(codexRow.trimEnd().endsWith("1")).toBe(true);
      expect(codexText).toContain(`Busiest weekday: ${WEEKDAY_LONG[codexAt.weekday]} (1 session).`);

      const empty = (await client.callTool({ name: "activity_heatmap", arguments: { path: REPO, days: 2 } })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      expect(empty.isError ?? false).toBe(false);
      expect(empty.content.map((c) => c.text ?? "").join("\n")).toBe("No activity in the last 2 days.");

      // A folder that does not exist is an error for the tool.
      const missing = (await client.callTool({ name: "activity_heatmap", arguments: { path: "nope" } })) as { isError?: boolean; content: { text?: string }[] };
      expect(missing.isError).toBe(true);
      expect(missing.content.map((c) => c.text ?? "").join("\n")).toContain("Directory not found");

      // Schema validation: days out of range and unknown agents are refused.
      const badDays = (await client.callTool({ name: "activity_heatmap", arguments: { path: "project", days: 0 } })) as { isError?: boolean };
      expect(badDays.isError).toBe(true);
      const badAgent = (await client.callTool({ name: "activity_heatmap", arguments: { path: "project", agent: "nope" } })) as { isError?: boolean };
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
