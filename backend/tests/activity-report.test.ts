import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildReport, DEFAULT_REPORT_DAYS, reportHtml, reportMarkdown } from "../src/activity-report.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-report-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const REPO = path.join(tmp, "report-repo");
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
const D1 = stamp(day1);
const D2 = stamp(day2);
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

// Two days, two agents. Day 1: Claude edits src/api/a.ts and README.md (2 prompts, 1 command) and
// Codex adds lib/x.ts and updates src/api/a.ts (1 prompt); day 2: Claude edits src/api/a.ts and
// README.md again (1 prompt, 1 command).
writeClaude(
  "aaaa1111-claude-a",
  [
    prompt("aaaa1111-claude-a", "first secret prompt", at(day1, 10, 0)),
    prompt("aaaa1111-claude-a", "second secret prompt", at(day1, 10, 2)),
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
    JSON.stringify({ timestamp: at(day1, 10, 8, 10), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for the repo" }] } }),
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
    ...call(REPO, "dddd4444-claude-d", "Bash", { command: "npm run lint --secret" }, at(day2, 9, 4), {}),
  ],
  new Date(day2.getFullYear(), day2.getMonth(), day2.getDate(), 9, 4, 0),
);

// A synthetic report for the renderers: two agents over two days, one file name and one title
// carrying <script>, counts known. Times are local, so the days do not depend on the timezone.
const SYNTH_ROOT = "/Users/me/repo";
const SYNTH_NOW = new Date(2026, 11, 18, 0, 0).getTime();
const SD1 = stamp(new Date(2026, 11, 15));
const SD2 = stamp(new Date(2026, 11, 16));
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

describe("activity report: combined object", () => {
  test("combines stats, timeline, top files and sessions from the same rows; default 30 days", () => {
    const r = buildReport(SYNTH_ROOT, synthRows(), { now: SYNTH_NOW });
    expect(r.root).toBe(SYNTH_ROOT);
    expect(r.agent).toBe("auto");
    expect(r.windowDays).toBe(DEFAULT_REPORT_DAYS);
    expect(r.windowDays).toBe(30);
    expect(r.from).toBe(SYNTH_NOW - 30 * 86_400_000);
    expect(r.to).toBe(SYNTH_NOW);
    expect(r.total).toBe(3);

    // Totals per agent (the stats rows): Claude Code 2 sessions, Codex 1.
    expect(r.stats.agents.map((a) => a.agent)).toEqual(["claude-code", "codex"]);
    expect(r.stats.agents[0]).toMatchObject({ agent: "claude-code", sessions: 2, prompts: 2, filesChanged: 3, commands: 1, activeDays: 2, totalSessionMs: 9 * 60_000, averageSessionLengthMs: 270_000 });
    expect(r.stats.agents[1]).toMatchObject({ agent: "codex", sessions: 1, prompts: 1, filesChanged: 1, commands: 0, activeDays: 1, totalSessionMs: 7 * 60_000, averageSessionLengthMs: 420_000 });
    expect(r.stats.totals).toMatchObject({ sessions: 3, prompts: 3, filesChanged: 4, commands: 1, activeDays: 2, totalSessionMs: 16 * 60_000, averageSessionLengthMs: 320_000 });
    expect(r.stats.busiestAgent).toBe("claude-code");
    expect(r.stats.windowDays).toBe(30);

    // Day-by-day timeline, oldest first: 2 sessions on day 1 (both agents, overlapping), 1 on day 2.
    expect(r.timeline.days.map((d) => d.date)).toEqual([SD1, SD2]);
    expect(r.timeline.days.map((d) => d.sessions.length)).toEqual([2, 1]);
    expect(r.timeline.days[0]!.sessions.map((s) => s.agent)).toEqual(["claude-code", "codex"]);
    expect(r.timeline.total).toBe(3);
    expect(r.timeline.overlapCount).toBe(2);

    // Top files from the digest: most sessions first, then path.
    expect(r.topFiles).toEqual([
      { path: "README.md", touches: 2, agents: ["claude-code"] },
      { path: "src/<script>alert(1).ts", touches: 2, agents: ["claude-code", "codex"] },
    ]);

    // Sessions list, oldest first, with the fields the report shows.
    expect(r.sessions.map((s) => s.id)).toEqual(["synth-claude", "synth-codex", "synth-claude-2"]);
    expect(r.sessions[0]).toEqual({
      id: "synth-claude",
      agent: "claude-code",
      date: SD1,
      time: "10:05–10:10",
      start: new Date(2026, 11, 15, 10, 5).getTime(),
      end: new Date(2026, 11, 15, 10, 10).getTime(),
      title: "Edited <script>alert(1)</script> and friends",
      prompts: 2,
      filesChanged: 2,
      commands: 1,
      files: ["README.md", "src/<script>alert(1).ts"],
    });
    expect(r.sessions[1]).toMatchObject({ id: "synth-codex", agent: "codex", date: SD1, time: "10:08–10:15", prompts: 1, filesChanged: 1, commands: 0, files: ["src/<script>alert(1).ts"] });
    expect(r.sessions[2]).toMatchObject({ id: "synth-claude-2", agent: "claude-code", date: SD2, time: "09:00–09:04", prompts: 0, filesChanged: 1, commands: 0, files: ["README.md"] });

    // The sections agree with one another.
    expect(r.total).toBe(r.stats.total);
    expect(r.total).toBe(r.timeline.total);
    expect(r.total).toBe(r.sessions.length);
    expect(r.timeline.days.reduce((sum, d) => sum + d.sessions.length, 0)).toBe(r.total);
    for (const key of ["sessions", "prompts", "filesChanged", "commands", "totalSessionMs"] as const) {
      expect(r.stats.totals[key]).toBe(r.stats.agents.reduce((sum, a) => sum + ((a[key] as number | null) ?? 0), 0));
    }
    expect(r.sessions.reduce((sum, s) => sum + s.filesChanged, 0)).toBe(r.stats.totals.filesChanged);
    expect(r.sessions.reduce((sum, s) => sum + s.commands, 0)).toBe(r.stats.totals.commands);
    expect(r.topFiles.reduce((sum, f) => sum + f.touches, 0)).toBe(r.sessions.reduce((sum, s) => sum + s.files.length, 0));
  });

  test("--days and --agent filter every section the same way", () => {
    const rows = synthRows();
    const last2 = buildReport(SYNTH_ROOT, rows, { now: SYNTH_NOW, days: 2 });
    expect(last2.windowDays).toBe(2);
    expect(last2.from).toBe(SYNTH_NOW - 2 * 86_400_000);
    expect(last2.total).toBe(1);
    expect(last2.stats.agents.map((a) => a.agent)).toEqual(["claude-code"]);
    expect(last2.timeline.days.map((d) => d.date)).toEqual([SD2]);
    expect(last2.topFiles).toEqual([{ path: "README.md", touches: 1, agents: ["claude-code"] }]);
    expect(last2.sessions.map((s) => s.id)).toEqual(["synth-claude-2"]);

    const none = buildReport(SYNTH_ROOT, rows, { now: SYNTH_NOW, days: 1 });
    expect(none).toMatchObject({ total: 0, topFiles: [], sessions: [] });
    expect(none.stats.agents).toEqual([]);
    expect(none.timeline.days).toEqual([]);

    const codex = buildReport(SYNTH_ROOT, rows, { now: SYNTH_NOW, agent: "codex" });
    expect(codex.agent).toBe("codex");
    expect(codex.total).toBe(1);
    expect(codex.stats.agents.map((a) => a.agent)).toEqual(["codex"]);
    expect(codex.timeline.days.map((d) => d.date)).toEqual([SD1]);
    expect(codex.topFiles).toEqual([{ path: "src/<script>alert(1).ts", touches: 1, agents: ["codex"] }]);
    expect(codex.sessions.map((s) => s.id)).toEqual(["synth-codex"]);
    expect(codex.sessions[0]!.prompts).toBe(1);
  });

  test("prompts are null for agents whose reader does not count them", () => {
    const base = { index: 1, modified: 1000, toolCalls: 1, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" as const };
    const cursor: SessionRow = { ...base, id: "c", agent: "cursor", start: 1000, end: 61_000, files: ["src/x.ts"] };
    const r = buildReport("/x", [cursor], { now: 100_000 });
    expect(r.total).toBe(1);
    expect(r.stats.totals.prompts).toBeNull();
    expect(r.sessions[0]).toMatchObject({ agent: "cursor", prompts: null, files: ["src/x.ts"] });
    const md = reportMarkdown(r, "x", { home: "/Users/me" });
    expect(md).toContain("| Cursor | 1 | - | 0 | 0 | 1 | 1 min |");
    expect(md).toContain("| **Total** | **1** | **-** | **0** | **0** | **1** | **1 min** |");
    expect(md).toContain("| 1970-01-01 | 1 | Cursor | - | 0 | 0 |");
    const html = reportHtml(r, "x", { home: "/Users/me" });
    expect(html).toMatch(/<tr><td>Cursor<\/td><td class="num">1<\/td><td class="num">-<\/td><td class="num">0<\/td><td class="num">0<\/td><td class="num">1<\/td><td class="num">1 min<\/td><\/tr>/);
  });
});

describe("activity report: Markdown and HTML", () => {
  test("Markdown: header, totals table, timeline days oldest first, top files and sessions", () => {
    const r = buildReport(SYNTH_ROOT, synthRows(), { now: SYNTH_NOW });
    const md = reportMarkdown(r, "repo", { version: "9.9.9", home: "/Users/me" });
    expect(md.endsWith("\n")).toBe(true);
    expect(md.startsWith("# Activity report in repo in the last 30 days\n")).toBe(true);
    expect(md).toContain("3 sessions over 2 days by 2 agents · 3 prompts · 4 files changed · 1 command.");

    expect(md).toContain("## Totals by agent");
    expect(md).toContain("| Agent | Sessions | Prompts | Files changed | Commands | Active days | Avg session |");
    expect(md).toContain("| Claude Code | 2 | 2 | 3 | 1 | 2 | 5 min |");
    expect(md).toContain("| Codex | 1 | 1 | 1 | 0 | 1 | 7 min |");
    expect(md).toContain("| **Total** | **3** | **3** | **4** | **1** | **2** | **5 min** |");

    expect(md).toContain("## Timeline");
    expect(md).toContain("| Date | Sessions | Agents | Prompts | Files changed | Commands |");
    expect(md).toContain(`| ${SD1} | 2 | Claude Code, Codex | 3 | 3 | 1 |`);
    expect(md).toContain(`| ${SD2} | 1 | Claude Code | 0 | 1 | 0 |`);
    expect(md.indexOf(SD1)).toBeLessThan(md.indexOf(SD2));

    expect(md).toContain("## Top files");
    expect(md).toContain("| 1 | `README.md` | 2 | Claude Code |");
    expect(md).toContain("| 2 | `src/<script>alert(1).ts` | 2 | Claude Code, Codex |");

    expect(md).toContain("## Sessions");
    expect(md).toContain("| Time | Agent | Title | Prompts | Files changed | Commands |");
    expect(md).toContain(`| ${SD1} 10:05–10:10 | Claude Code | Edited \\<script\\>alert(1)\\</script\\> and friends | 2 | 2 | 1 |`);
    expect(md).toContain(`| ${SD1} 10:08–10:15 | Codex | Codex \\<b\\>title\\</b\\> | 1 | 1 | 0 |`);
    expect(md).toContain(`| ${SD2} 09:00–09:04 | Claude Code | Edited README | 0 | 1 | 0 |`);
    // Sessions in order: oldest first, and after the top files.
    expect(md.indexOf(SD1)).toBeLessThan(md.indexOf(SD2));
    expect(md.indexOf("## Top files")).toBeLessThan(md.indexOf("## Sessions"));
    expect(md).toContain("Made with `vibe-atlas report` 9.9.9 on 2026-12-18.");
    expect(md).not.toContain("secret");
  });

  test("Markdown: agent filter in the header", () => {
    const r = buildReport(SYNTH_ROOT, synthRows(), { now: SYNTH_NOW, agent: "codex" });
    const md = reportMarkdown(r, "repo", { home: "/Users/me" });
    expect(md.startsWith("# Activity report in repo for Codex in the last 30 days\n")).toBe(true);
    expect(md).toContain("1 session over 1 day by 1 agent · 1 prompt · 1 file changed · 0 commands.");
    expect(md).toContain("| Codex | 1 | 1 | 1 | 0 | 1 | 7 min |");
    expect(md).not.toContain("| Claude Code |");
    expect(md).not.toContain("| Claude Code,");
  });

  test("HTML: self-contained, escaped, print-friendly page with every section", () => {
    const r = buildReport(SYNTH_ROOT, synthRows(), { now: SYNTH_NOW });
    const html = reportHtml(r, "repo", { version: "9.9.9", home: "/Users/me" });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Activity report in repo in the last 30 days</title>");
    expect(html).toContain("<h1>Activity report in repo in the last 30 days</h1>");
    expect(html).toContain("3 sessions over 2 days by 2 agents · 3 prompts · 4 files changed · 1 command.");

    // Totals per agent with a Total row.
    expect(html).toContain('<h2 id="h-agents">Totals by agent</h2>');
    expect(html).toMatch(/<tr><td>Claude Code<\/td><td class="num">2<\/td><td class="num">2<\/td><td class="num">3<\/td><td class="num">1<\/td><td class="num">2<\/td><td class="num">5 min<\/td><\/tr>/);
    expect(html).toMatch(/<tr><td>Codex<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">0<\/td><td class="num">1<\/td><td class="num">7 min<\/td><\/tr>/);
    expect(html).toContain('<tr><td><b>Total</b></td><td class="num"><b>3</b></td><td class="num"><b>3</b></td><td class="num"><b>4</b></td><td class="num"><b>1</b></td><td class="num"><b>2</b></td><td class="num"><b>5 min</b></td></tr>');

    // Timeline: one row per day, oldest first.
    expect(html).toContain('<h2 id="h-timeline">Timeline</h2>');
    expect(html).toContain(`<tr><td>${SD1}</td><td class="num">2</td><td>Claude Code, Codex</td><td class="num">3</td><td class="num">3</td><td class="num">1</td></tr>`);
    expect(html).toContain(`<tr><td>${SD2}</td><td class="num">1</td><td>Claude Code</td><td class="num">0</td><td class="num">1</td><td class="num">0</td></tr>`);
    expect(html.indexOf(SD1)).toBeLessThan(html.indexOf(SD2));

    // Top files, paths escaped.
    expect(html).toContain('<h2 id="h-top-files">Top files</h2>');
    expect(html).toContain('<td class="path">README.md</td><td class="num">2</td><td>Claude Code</td>');
    expect(html).toContain('<td class="path">src/&lt;script&gt;alert(1).ts</td><td class="num">2</td><td>Claude Code, Codex</td>');
    expect(html.indexOf("README.md")).toBeLessThan(html.indexOf("src/&lt;script&gt;alert(1).ts"));

    // Sessions list: time, agent, title, prompts, files changed, commands.
    expect(html).toContain('<h2 id="h-sessions">Sessions</h2>');
    expect(html).toContain(`<tr><td>${SD1} 10:05–10:10</td><td>Claude Code</td><td>Edited &lt;script&gt;alert(1)&lt;/script&gt; and friends</td><td class="num">2</td><td class="num">2</td><td class="num">1</td></tr>`);
    expect(html).toContain(`<tr><td>${SD1} 10:08–10:15</td><td>Codex</td><td>Codex &lt;b&gt;title&lt;/b&gt;</td><td class="num">1</td><td class="num">1</td><td class="num">0</td></tr>`);
    expect(html).toContain(`<tr><td>${SD2} 09:00–09:04</td><td>Claude Code</td><td>Edited README</td><td class="num">0</td><td class="num">1</td><td class="num">0</td></tr>`);

    // Nothing runs, nothing loads.
    expect(html).not.toContain("<script");
    expect(html).not.toContain("</script");
    expect(html).not.toContain("<b>title</b>");
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("<link");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("src=");
    expect(html).not.toContain("url(");
    expect(html).not.toContain("@import");
    expect(html).toContain("default-src 'none'; style-src 'sha256-");
    expect(html).toContain("base-uri 'none'");
    expect(html).toContain('<meta name="referrer" content="no-referrer">');
    expect(html).toContain("@media print");
    expect(html).toContain("@page{margin:16mm}");
    expect(html).toContain("break-inside:avoid");
    expect(html).toContain("Made with <code>vibe-atlas report</code> 9.9.9 on 2026-12-18.");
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
    const r = buildReport("/Users/me/secret-project", [row], { now: SYNTH_NOW });
    for (const out of [reportHtml(r, "secret-project", { home: "/Users/me" }), reportMarkdown(r, "secret-project", { home: "/Users/me" })]) {
      expect(out).not.toContain("/Users/me");
      expect(out).toContain("~/secret-project/src/a.ts");
      expect(out).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
      expect(out).toMatch(/token (\\\*\\\*\\\*|\*\*\*)/);
    }
  });

  test("empty report: zeroed JSON and the folder/filter message in Markdown and HTML, no tables", () => {
    const now = new Date(2026, 11, 18, 0, 0).getTime();
    const empty = buildReport(REPO, [], { agent: "codex", days: 2, now });
    expect(empty).toMatchObject({ root: REPO, agent: "codex", windowDays: 2, from: now - 2 * 86_400_000, to: now, total: 0, topFiles: [], sessions: [] });
    expect(empty.stats.agents).toEqual([]);
    expect(empty.timeline.days).toEqual([]);
    expect(empty.stats.totals).toEqual({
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

    const md = reportMarkdown(empty, "repo", { home: "/Users/me" });
    expect(md.startsWith("# Activity report in repo for Codex in the last 2 days\n")).toBe(true);
    expect(md).toContain("No agent sessions found for repo for Codex in the last 2 days.");
    expect(md).not.toContain("| Time |");
    expect(md).not.toContain("## Totals by agent");
    expect(md).toContain("Made with `vibe-atlas report`");

    const html = reportHtml(empty, "repo", { home: "/Users/me" });
    expect(html).toContain("<title>Activity report in repo for Codex in the last 2 days</title>");
    expect(html).toContain('<p class="empty">No agent sessions found for repo for Codex in the last 2 days.</p>');
    expect(html).not.toContain("<table>");
    expect(html).not.toContain("h-timeline");
  });
});

describe("activity report: CLI", () => {
  const cli = path.join(import.meta.dir, "..", "src", "index.ts");

  test("flags: report [folder] [--days N] [--agent <a>] [--html FILE | --md FILE] [--json]", () => {
    expect(parseArgs(["report", "some/dir", "--days", "7", "--agent", "codex", "--json"], {})).toMatchObject({
      command: "report", dir: "some/dir", days: 7, agent: "codex", json: true, live: false,
    });
    // The default period is thirty days.
    expect(parseArgs(["report"], {})).toMatchObject({ command: "report", days: 30, live: false });
    expect(parseArgs(["report", "some/dir"], {})).toMatchObject({ command: "report", dir: "some/dir", days: 30 });
    expect(parseArgs(["report", "--agent", "claude"], {}).agent).toBe("claude-code");
    expect(parseArgs(["report", "--html", "report.html"], {})).toMatchObject({ command: "report", htmlFile: "report.html", days: 30 });
    expect(parseArgs(["report", "--md", "report.md"], {})).toMatchObject({ command: "report", mdFile: "report.md", days: 30 });

    expect(() => parseArgs(["report", "--days", "0"], {})).toThrow(UsageError);
    expect(() => parseArgs(["report", "--days", "x"], {})).toThrow("--days needs a whole number of days (1 or more).");
    expect(() => parseArgs(["report", "--agent", "nope"], {})).toThrow(UsageError);
    expect(() => parseArgs(["report", "--html", "a.html", "--md", "a.md"], {})).toThrow("give one of --html and --md, once.");
    expect(() => parseArgs(["report", "--html", "a.html", "--json"], {})).toThrow("--json, --html and --md each write the report; use one.");
    expect(() => parseArgs(["report", "--md", "a.md", "--json"], {})).toThrow("--json, --html and --md each write the report; use one.");
    expect(() => parseArgs(["report", "--html"], {})).toThrow("--html needs a file name, such as report.html.");
    expect(() => parseArgs(["report", "--md"], {})).toThrow("--md needs a file name, such as report.md.");
    expect(() => parseArgs(["report", "--open"], {})).toThrow("--open applies only to recap and sessions.");
    expect(() => parseArgs(["report", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["report", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands, projects and agent-report.");
    expect(() => parseArgs(["report", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-folders and file-history (name the folder with --folder <dir>).");
    expect(() => parseArgs(["report", "a", "b"], {})).toThrow("unexpected argument b.");
<<<<<<< HEAD
    expect(() => parseArgs(["scan", "--html", "x.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline and weekly.");
    expect(() => parseArgs(["agents", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents and projects.");
=======
    expect(() => parseArgs(["scan", "--html", "x.html"], {})).toThrow("--html and --md apply only to export, digest, report and search.");
    expect(() => parseArgs(["agents", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, agent-report and projects.");
>>>>>>> 8c58ca5 (agent-report: one agent's habits in a folder (top files, commands, risky commands))
    expect(() => parseArgs(["agents", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands and projects.");
    const jsonOnly = parseArgs(["report", "--json"], {});
    expect(jsonOnly).toMatchObject({ command: "report", json: true, days: 30 });
    expect(jsonOnly.htmlFile).toBeUndefined();
    expect(jsonOnly.mdFile).toBeUndefined();
    expect(HELP).toContain("vibe-atlas report [dir]");
    expect(HELP).toContain("default the\n                                  last 30 days");
  });

  test("CLI: synthetic folder on two agents and two days renders Markdown, HTML and JSON", () => {
    const md = execFileSync(process.execPath, [cli, "report", REPO], { env: ENV, encoding: "utf8" });
    expect(md.startsWith("# Activity report in report-repo in the last 30 days\n")).toBe(true);
    expect(md).toContain("3 sessions over 2 days by 2 agents · 4 prompts · 6 files changed · 2 commands.");
    expect(md).toContain("## Totals by agent");
    expect(md).toContain("| Claude Code | 2 | 3 | 4 | 2 | 2 | 4 min |");
    expect(md).toContain("| Codex | 1 | 1 | 2 | 0 | 1 | 7 min |");
    expect(md).toContain("| **Total** | **3** | **4** | **6** | **2** | **2** | **5 min** |");
    expect(md).toContain("## Timeline");
    expect(md).toContain(`| ${D1} | 2 | Claude Code, Codex | 3 | 4 | 1 |`);
    expect(md).toContain(`| ${D2} | 1 | Claude Code | 1 | 2 | 1 |`);
    expect(md.indexOf(D1)).toBeLessThan(md.indexOf(D2));
    expect(md).toContain("## Top files");
    expect(md).toContain("| 1 | `src/api/a.ts` | 3 | Claude Code, Codex |");
    expect(md).toContain("| 2 | `README.md` | 2 | Claude Code |");
    expect(md).toContain("| 3 | `lib/x.ts` | 1 | Codex |");
    expect(md).toContain("## Sessions");
    expect(md).toContain(`| ${D1} 10:05–10:10 | Claude Code |`);
    expect(md).toContain(`| ${D1} 10:08–10:15 | Codex |`);
    expect(md).toContain(`| ${D2} 09:01–09:04 | Claude Code |`);
    expect(md).toContain("Made with `vibe-atlas report`");
    // Privacy: no prompt text, no command lines, no absolute path.
    expect(md).not.toContain("secret");
    expect(md).not.toContain("npm test");
    expect(md).not.toContain("npm run lint");
    expect(md).not.toContain("AGENTS.md instructions");
    expect(md).not.toContain(REPO);

    // JSON: the combined object.
    const json = JSON.parse(execFileSync(process.execPath, [cli, "report", REPO, "--json"], { env: ENV, encoding: "utf8" }));
    expect(json).toMatchObject({ root: REPO, agent: "auto", windowDays: 30, total: 3 });
    expect(json.to - json.from).toBe(30 * 86_400_000);
    expect(Object.keys(json).sort()).toEqual(["agent", "from", "ms", "root", "sessions", "stats", "timeline", "to", "topFiles", "total", "windowDays"]);
    expect(json.stats.agents.map((a: { agent: string }) => a.agent)).toEqual(["claude-code", "codex"]);
    expect(json.stats.totals).toMatchObject({ sessions: 3, prompts: 4, filesChanged: 6, commands: 2, activeDays: 2 });
    expect(json.stats.windowDays).toBe(30);
    expect(json.timeline.days.map((d: { date: string }) => d.date)).toEqual([D1, D2]);
    expect(json.timeline.days.map((d: { sessions: unknown[] }) => d.sessions.length)).toEqual([2, 1]);
    expect(json.topFiles).toEqual([
      { path: "src/api/a.ts", touches: 3, agents: ["claude-code", "codex"] },
      { path: "README.md", touches: 2, agents: ["claude-code"] },
      { path: "lib/x.ts", touches: 1, agents: ["codex"] },
    ]);
    expect(json.sessions).toHaveLength(3);
    for (const s of json.sessions) {
      expect(Object.keys(s).sort()).toEqual(["agent", "commands", "date", "end", "files", "filesChanged", "id", "prompts", "start", "time", "title"]);
      expect(s.start).toBeLessThanOrEqual(s.end);
      expect(s.files).toHaveLength(s.filesChanged);
    }
    expect(json.sessions.map((s: { agent: string }) => s.agent)).toEqual(["claude-code", "codex", "claude-code"]);
    expect(json.sessions[0]).toMatchObject({ date: D1, time: "10:05–10:10", prompts: 2, filesChanged: 2, commands: 1, files: ["README.md", "src/api/a.ts"] });
    expect(json.sessions[1]).toMatchObject({ agent: "codex", date: D1, time: "10:08–10:15", prompts: 1, filesChanged: 2, commands: 0, files: ["lib/x.ts", "src/api/a.ts"] });
    expect(json.sessions[2]).toMatchObject({ date: D2, time: "09:01–09:04", prompts: 1, filesChanged: 2, commands: 1 });
    expect(json.totals).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain("secret");
    expect(JSON.stringify(json)).not.toContain("npm test");

    // --agent keeps one agent in every section; --days 10 covers both days; --days 3 covers none.
    const codex = JSON.parse(execFileSync(process.execPath, [cli, "report", REPO, "--agent", "codex", "--json"], { env: ENV, encoding: "utf8" }));
    expect(codex.agent).toBe("codex");
    expect(codex.total).toBe(1);
    expect(codex.stats.agents.map((a: { agent: string }) => a.agent)).toEqual(["codex"]);
    expect(codex.timeline.days).toHaveLength(1);
    expect(codex.topFiles.map((f: { path: string }) => f.path)).toEqual(["lib/x.ts", "src/api/a.ts"]);
    expect(codex.sessions.map((s: { agent: string }) => s.agent)).toEqual(["codex"]);
    const codexText = execFileSync(process.execPath, [cli, "report", REPO, "--agent", "codex"], { env: ENV, encoding: "utf8" });
    expect(codexText.startsWith("# Activity report in report-repo for Codex in the last 30 days\n")).toBe(true);
    expect(codexText).toContain("1 session over 1 day by 1 agent · 1 prompt · 2 files changed · 0 commands.");
    expect(codexText).not.toContain("| Claude Code |");
    expect(codexText).not.toContain("| Claude Code,");

    const ten = JSON.parse(execFileSync(process.execPath, [cli, "report", REPO, "--days", "10", "--json"], { env: ENV, encoding: "utf8" }));
    expect(ten).toMatchObject({ windowDays: 10, total: 3 });
    const three = JSON.parse(execFileSync(process.execPath, [cli, "report", REPO, "--days", "3", "--json"], { env: ENV, encoding: "utf8" }));
    expect(three).toMatchObject({ windowDays: 3, total: 0, topFiles: [], sessions: [] });
    expect(execFileSync(process.execPath, [cli, "report", REPO, "--days", "3"], { env: ENV, encoding: "utf8" })).toContain(
      "No agent sessions found for report-repo in the last 3 days.",
    );
  }, 30000);

  test("CLI: --md writes the stdout Markdown, --html writes a self-contained page; --json conflicts", () => {
    const outMd = path.join(tmp, "report-out.md");
    const outHtml = path.join(tmp, "report-out.html");
    const stdoutMd = execFileSync(process.execPath, [cli, "report", REPO], { env: ENV, encoding: "utf8" });
    const noteMd = execFileSync(process.execPath, [cli, "report", REPO, "--md", outMd], { env: ENV, encoding: "utf8" });
    expect(noteMd).toContain(`Wrote ${outMd}`);
    expect(noteMd).toContain("as Markdown");
    expect(noteMd).toContain("no prompts, file contents or command lines");
    expect(fs.readFileSync(outMd, "utf8")).toBe(stdoutMd);

    const noteHtml = execFileSync(process.execPath, [cli, "report", REPO, "--html", outHtml], { env: ENV, encoding: "utf8" });
    expect(noteHtml).toContain(`Wrote ${outHtml}`);
    expect(noteHtml).toContain("one self-contained HTML file");
    const html = fs.readFileSync(outHtml, "utf8");
    expect(html).toContain("<title>Activity report in report-repo in the last 30 days</title>");
    expect(html).toContain("3 sessions over 2 days by 2 agents");
    expect(html).toContain('<h2 id="h-agents">Totals by agent</h2>');
    expect(html).toContain('<h2 id="h-timeline">Timeline</h2>');
    expect(html).toContain('<h2 id="h-top-files">Top files</h2>');
    expect(html).toContain('<h2 id="h-sessions">Sessions</h2>');
    expect(html).toContain(`<tr><td>${D1}</td><td class="num">2</td><td>Claude Code, Codex</td>`);
    expect(html).toContain('<td class="path">src/api/a.ts</td><td class="num">3</td><td>Claude Code, Codex</td>');
    expect(html).toContain(`<tr><td>${D2} 09:01–09:04</td><td>Claude Code</td>`);
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("secret");
    expect(html).not.toContain("npm test");
    expect(html).not.toContain(REPO);

    const bad = spawnSync(process.execPath, [cli, "report", REPO, "--html", path.join(tmp, "bad.html"), "--json"], { env: ENV, encoding: "utf8" });
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain("--json, --html and --md each write the report; use one.");
    expect(fs.existsSync(path.join(tmp, "bad.html"))).toBe(false);
  }, 30000);

  test("CLI: a file name with <script> is escaped in the written HTML and Markdown", () => {
    const repo = path.join(tmp, "xss-repo");
    const config = path.join(tmp, "xss-claude");
    const env = { ...process.env, TZ: "UTC", CLAUDE_CONFIG_DIR: config, CODEX_HOME: path.join(EMPTY, "codex") };
    fs.mkdirSync(repo, { recursive: true });
    const started = new Date(Date.now() - 2 * 60_000);
    const ended = new Date(started.getTime() + 60_000);
    const sid = "ffff6666-xss";
    writeClaude(
      sid,
      [
        JSON.stringify({ type: "user", cwd: repo, sessionId: sid, timestamp: started.toISOString(), message: { role: "user", content: "top secret prompt" } }),
        ...call(repo, sid, "Edit", { file_path: path.join(repo, "src/<script>alert(1).ts") }, new Date(started.getTime() + 30_000).toISOString(), patch(1, 0)),
        ...call(repo, sid, "Bash", { command: "npm test --secret" }, new Date(started.getTime() + 40_000).toISOString(), {}),
      ],
      ended,
      config,
      repo,
    );
    const outHtml = path.join(tmp, "xss.html");
    execFileSync(process.execPath, [cli, "report", repo, "--html", outHtml], { env, encoding: "utf8" });
    const html = fs.readFileSync(outHtml, "utf8");
    expect(html).toContain("Activity report in xss-repo in the last 30 days");
    expect(html).toContain('<td class="path">src/&lt;script&gt;alert(1).ts</td>');
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("secret");
    expect(html).not.toContain("top secret prompt");
    expect(html).not.toContain("npm test");

    const outMd = path.join(tmp, "xss.md");
    execFileSync(process.execPath, [cli, "report", repo, "--md", outMd], { env, encoding: "utf8" });
    const md = fs.readFileSync(outMd, "utf8");
    expect(md).toContain("# Activity report in xss-repo in the last 30 days");
    expect(md).toContain("`src/<script>alert(1).ts`");
    expect(md).not.toContain("secret");
    expect(md).not.toContain("top secret prompt");
    expect(md).not.toContain("npm test");
  }, 30000);

  test("CLI: empty folder prints a clean message, --json an empty report, --html/--md the message", () => {
    const env = { ...process.env, TZ: "UTC", CLAUDE_CONFIG_DIR: path.join(EMPTY, "claude"), CODEX_HOME: path.join(EMPTY, "codex") };
    const text = execFileSync(process.execPath, [cli, "report", EMPTY], { env, encoding: "utf8" });
    expect(text).toContain("# Activity report in empty in the last 30 days");
    expect(text).toContain("No agent sessions found for empty in the last 30 days.");
    expect(text).not.toContain("| Time |");

    const json = JSON.parse(execFileSync(process.execPath, [cli, "report", EMPTY, "--json"], { env, encoding: "utf8" }));
    expect(json).toMatchObject({ root: EMPTY, agent: "auto", windowDays: 30, total: 0, topFiles: [], sessions: [] });
    expect(json.to - json.from).toBe(30 * 86_400_000);
    expect(json.stats.agents).toEqual([]);
    expect(json.timeline.days).toEqual([]);
    expect(json.stats.totals.sessions).toBe(0);

    const outHtml = path.join(tmp, "empty.html");
    const outMd = path.join(tmp, "empty.md");
    execFileSync(process.execPath, [cli, "report", EMPTY, "--html", outHtml], { env, encoding: "utf8" });
    execFileSync(process.execPath, [cli, "report", EMPTY, "--md", outMd], { env, encoding: "utf8" });
    const html = fs.readFileSync(outHtml, "utf8");
    expect(html).toContain("No agent sessions found for empty in the last 30 days.");
    expect(html).not.toContain("<table>");
    expect(fs.readFileSync(outMd, "utf8")).toContain("No agent sessions found for empty in the last 30 days.");
  }, 30000);
});
