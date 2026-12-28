import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildWeekly, DEFAULT_WEEKLY_DAYS, DEFAULT_WEEKLY_TOP_COMMANDS, DEFAULT_WEEKLY_TOP_FILES, localWeekday, weeklyHtml, weeklyMarkdown, weeklyText } from "../src/activity-weekly.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-weekly-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const CMD = path.join(tmp, "cmd");
const EMPTY = path.join(tmp, "empty");
const CONFIG = path.join(tmp, "claude");
const CODEX = path.join(tmp, "codex");
const ENV = { ...process.env, TZ: "UTC", CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX };
for (const dir of [CMD, EMPTY]) fs.mkdirSync(dir, { recursive: true });

// Two UTC days well away from the window edges plus a session 45 minutes ago: the default
// 7-day window covers day2 and the recent session, a 30-day window adds day1, and a 2-day
// window keeps only the recent one, whatever the machine's timezone or the hour the suite runs.
const pad = (n: number) => String(n).padStart(2, "0");
const nowRef = new Date();
const utcDay = (back: number) => new Date(Date.UTC(nowRef.getUTCFullYear(), nowRef.getUTCMonth(), nowRef.getUTCDate() - back));
const day1 = utcDay(10);
const day2 = utcDay(6);
const stamp = (d: Date): string => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const at = (d: Date, h: number, m: number, s = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, s)).toISOString();
const mtime = (d: Date, h: number, m: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, 0));
const HOME_FWD = os.homedir().replace(/\\/g, "/");

let n = 0;
function call(cwd: string, session: string, name: string, input: object, timestamp: string, toolUseResult?: object): string[] {
  const id = `toolu_${++n}`;
  const base = { cwd, sessionId: session, timestamp };
  return [
    JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult: toolUseResult ?? {} }),
  ];
}
const patch = (plus: number, minus: number) => ({ structuredPatch: [{ lines: [...Array(plus).fill("+a"), ...Array(minus).fill("-b")] }] });
const prompt = (cwd: string, session: string, text: string, timestamp: string) =>
  JSON.stringify({ type: "user", cwd, sessionId: session, timestamp, message: { role: "user", content: text } });
const bash = (cwd: string, session: string, command: string, timestamp: string) => call(cwd, session, "Bash", { command }, timestamp);

function writeClaude(cwd: string, id: string, lines: string[], mtimeAt: Date, config = CONFIG): void {
  const folder = path.join(config, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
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
const codexCommand = (id: string, when: Date, h: number, m: number, cmd: string) => [
  JSON.stringify({ timestamp: at(when, h, m), type: "response_item", payload: { type: "function_call", call_id: id, name: "exec_command", arguments: JSON.stringify({ cmd }) } }),
  JSON.stringify({ timestamp: at(when, h, m), type: "response_item", payload: { type: "function_call_output", call_id: id, output: "Process exited with code 0\nOutput:\n" } }),
];
const codexPatch = (id: string, when: Date, h: number, m: number, file: string) => [
  JSON.stringify({ timestamp: at(when, h, m), type: "response_item", payload: { type: "custom_tool_call", call_id: id, name: "apply_patch", input: `*** Begin Patch\n*** Add File: ${file}\n+a\n*** End Patch` } }),
  JSON.stringify({ timestamp: at(when, h, m, 2), type: "response_item", payload: { type: "custom_tool_call_output", call_id: id, output: "Success" } }),
];

// CMD, 4 sessions:
// - c1 (day1, 10:00-10:10): edits src/a.ts; npm test; git status; curl with a bearer token.
// - c2 (day2, 11:00-11:05): edits src/a.ts and README.md; git status; bun test; npm run build
//   behind an API_KEY assignment.
// - x1 (day2, 12:00-12:05): Codex; adds lib/x.ts; npm test; ls of a file under the home folder;
//   git log.
// - c3 (45 minutes ago, 2 min): edits README.md; npm test.
writeClaude(
  CMD,
  "wwww1111-claude-c1",
  [
    prompt(CMD, "wwww1111-claude-c1", "secret prompt one", at(day1, 10, 0)),
    ...call(CMD, "wwww1111-claude-c1", "Edit", { file_path: path.join(CMD, "src/a.ts") }, at(day1, 10, 1), patch(2, 1)),
    ...bash(CMD, "wwww1111-claude-c1", "npm test", at(day1, 10, 2)),
    ...bash(CMD, "wwww1111-claude-c1", "git status --short", at(day1, 10, 3)),
    ...bash(CMD, "wwww1111-claude-c1", 'curl -H "Authorization: Bearer sk-abcdef1234567890abcd" https://api.example.com/items', at(day1, 10, 4)),
  ],
  mtime(day1, 10, 10),
);
writeClaude(
  CMD,
  "wwww2222-claude-c2",
  [
    prompt(CMD, "wwww2222-claude-c2", "secret prompt two", at(day2, 11, 0)),
    ...call(CMD, "wwww2222-claude-c2", "Edit", { file_path: path.join(CMD, "src/a.ts") }, at(day2, 11, 1), patch(1, 0)),
    ...call(CMD, "wwww2222-claude-c2", "Edit", { file_path: path.join(CMD, "README.md") }, at(day2, 11, 2), patch(1, 0)),
    ...bash(CMD, "wwww2222-claude-c2", "git status --short", at(day2, 11, 3)),
    ...bash(CMD, "wwww2222-claude-c2", "bun test", at(day2, 11, 3)),
    ...bash(CMD, "wwww2222-claude-c2", "API_KEY=sk-live-abcdef1234567890abcd npm run build", at(day2, 11, 4)),
  ],
  mtime(day2, 11, 5),
);
writeCodex(
  "019c0000-aaaa-bbbb-cccc-000000000021",
  day2,
  [
    ...codexHead(CMD, "019c0000-aaaa-bbbb-cccc-000000000021", day2, 12, 0),
    ...codexPatch("p1", day2, 12, 1, path.join(CMD, "lib/x.ts")),
    ...codexCommand("c1", day2, 12, 2, "npm test"),
    ...codexCommand("c2", day2, 12, 3, `ls -la ${HOME_FWD}/notes`),
    ...codexCommand("c3", day2, 12, 4, "git log --oneline -3"),
  ],
  mtime(day2, 12, 5),
);
{
  const started = new Date(Date.now() - 45 * 60_000);
  const ended = new Date(started.getTime() + 2 * 60_000);
  const sid = "wwww3333-recent";
  writeClaude(
    CMD,
    sid,
    [
      prompt(CMD, sid, "secret recent prompt", started.toISOString()),
      ...call(CMD, sid, "Edit", { file_path: path.join(CMD, "README.md") }, new Date(started.getTime() + 60_000).toISOString(), patch(1, 0)),
      ...bash(CMD, sid, "npm test", new Date(started.getTime() + 90_000).toISOString()),
    ],
    ended,
  );
}

// Synthetic rows for the pure builder: two agents over three days, one file touched by both.
const baseRow = { index: 1, modified: 1000, toolCalls: 1, subagents: 0, edited: 0, created: 0, outside: 0, added: 0, removed: 0, flags: 0, commands: 0, areas: [], title: "t", titleFrom: "edits" as const };
const SYNTH_NOW = new Date(2026, 11, 18, 0, 0).getTime();
const day = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();
const wd = (d: number) => (new Date(2026, 11, d, 12).getDay() + 6) % 7;
const row = (over: Pick<SessionRow, "id" | "agent" | "start" | "end"> & Partial<SessionRow>): SessionRow => ({ ...baseRow, ...over });
function synth(): SessionRow[] {
  return [
    // Claude 1: Dec 15, 10 min, 2 prompts, edits README.md and src/a.ts, npm test twice.
    row({ index: 1, id: "r1", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 10), title: "Edited src/a.ts", prompts: 2, edited: 2, commands: 2, commandLines: ["npm test", "npm test"], files: ["README.md", "src/a.ts", "src/a.ts"] }),
    // Codex 1: Dec 15, 7 min, 1 prompt, edits src/a.ts (+1 by command), gen/out.ts.
    row({ index: 2, id: "r2", agent: "codex", start: day(15, 10, 8), end: day(15, 10, 15), title: "apply_patch src/a.ts", prompts: 1, edited: 1, byCommands: 1, files: ["src/a.ts", "gen/out.ts"] }),
    // Claude 2: Dec 16, 4 min, 0 prompts, edits README.md, git status.
    row({ index: 3, id: "r3", agent: "claude-code", start: day(16, 9, 0), end: day(16, 9, 4), title: "Edited README.md", prompts: 0, edited: 1, commands: 1, commandLines: ["git status"], files: ["README.md"] }),
    // Claude 3: Dec 16, 6 min, 1 prompt, read src/a.ts only.
    row({ index: 4, id: "r5", agent: "claude-code", start: day(16, 14, 0), end: day(16, 14, 6), title: "Read src/a.ts", prompts: 1, commandLines: [], files: [] }),
    // Codex 2: Dec 17, 5 min, 1 prompt, edits lib/x.ts and src/a.ts (+1 by command), npm run lint.
    row({ index: 5, id: "r4", agent: "codex", start: day(17, 11, 0), end: day(17, 11, 5), title: "Edited lib/x.ts", prompts: 1, edited: 1, byCommands: 1, commands: 1, commandLines: ["npm run lint"], files: ["lib/x.ts", "src/a.ts"] }),
    // Outside the 7-day window (October 1, 2026).
    row({ index: 6, id: "r6", agent: "claude-code", start: new Date(2026, 9, 1, 10, 0).getTime(), end: new Date(2026, 9, 1, 10, 5).getTime(), title: "Old work", prompts: 5, edited: 1, commands: 1, commandLines: ["npm test"], files: ["src/old.ts"] }),
  ];
}

describe("weekly engine", () => {
  test("per-day counts, agents seen, files touched, top commands and highlights", () => {
    const w = buildWeekly("/repo", synth(), { now: SYNTH_NOW, home: "/Users/me" });
    expect(Object.keys(w)).toEqual(["root", "agent", "windowDays", "from", "to", "total", "days", "agents", "totals", "commandsTotal", "topCommands", "topFiles", "highlights", "ms"]);
    expect(w.root).toBe("/repo");
    expect(w.agent).toBe("auto");
    expect(w.windowDays).toBe(DEFAULT_WEEKLY_DAYS);
    expect(w.windowDays).toBe(7);
    expect(w.from).toBe(SYNTH_NOW - 7 * 86_400_000);
    expect(w.to).toBe(SYNTH_NOW);
    expect(w.total).toBe(5);

    // Days oldest first: sessions, agents seen that day, prompts, files touched, commands, active time.
    expect(w.days).toEqual([
      { date: "2026-12-15", weekday: wd(15), sessions: 2, agents: ["claude-code", "codex"], prompts: 3, filesChanged: 4, filesTouched: 3, commands: 2, activeMs: 17 * 60_000 },
      { date: "2026-12-16", weekday: wd(16), sessions: 2, agents: ["claude-code"], prompts: 1, filesChanged: 1, filesTouched: 1, commands: 1, activeMs: 10 * 60_000 },
      { date: "2026-12-17", weekday: wd(17), sessions: 1, agents: ["codex"], prompts: 1, filesChanged: 2, filesTouched: 2, commands: 1, activeMs: 5 * 60_000 },
    ]);

    // Agents seen, busiest first (sessions, then files changed, commands, id).
    expect(w.agents).toEqual([
      { agent: "claude-code", sessions: 3, days: 2, prompts: 3, filesChanged: 3, filesTouched: 2, commands: 3 },
      { agent: "codex", sessions: 2, days: 2, prompts: 2, filesChanged: 4, filesTouched: 3, commands: 1 },
    ]);

    // Totals equal the sums of the agents and of the days; active days and files touched are distinct.
    expect(w.totals).toEqual({
      sessions: 5,
      prompts: 5,
      filesChanged: 7,
      filesTouched: 4,
      commands: 4,
      activeDays: 3,
      totalSessionMs: 32 * 60_000,
      averageSessionLengthMs: Math.round((32 * 60_000) / 5),
      firstActivity: day(15, 10, 0),
      lastActivity: day(17, 11, 5),
    });
    expect(w.totals.sessions).toBe(w.agents.reduce((sum, a) => sum + a.sessions, 0));
    expect(w.totals.commands).toBe(w.agents.reduce((sum, a) => sum + a.commands, 0));
    expect(w.totals.filesChanged).toBe(w.agents.reduce((sum, a) => sum + a.filesChanged, 0));
    expect(w.totals.sessions).toBe(w.days.reduce((sum, d) => sum + d.sessions, 0));
    // A file touched on two days counts once per day and once in the total (src/a.ts is on all 3 days).
    expect(w.totals.filesTouched).toBe(4);

    // Top commands: the `commands` ranking (count, then name); sessions count once per program.
    expect(w.commandsTotal).toBe(4);
    expect(w.topCommands).toEqual([
      { program: "npm", count: 3, sessions: 2, example: "npm test" },
      { program: "git", count: 1, sessions: 1, example: "git status" },
    ]);

    // Top files: most sessions first, ties by path, with the agents that touched each.
    expect(w.topFiles).toEqual([
      { path: "src/a.ts", touches: 3, agents: ["claude-code", "codex"] },
      { path: "README.md", touches: 2, agents: ["claude-code"] },
      { path: "gen/out.ts", touches: 1, agents: ["codex"] },
      { path: "lib/x.ts", touches: 1, agents: ["codex"] },
    ]);

    // Highlights.
    expect(w.highlights).toEqual({
      busiestDay: { date: "2026-12-15", sessions: 2 },
      busiestWeekday: { weekday: wd(15), sessions: 2 },
      busiestHour: { hour: 10, sessions: 2 },
      busiestAgent: { agent: "claude-code", sessions: 3 },
      topCommand: { program: "npm", count: 3 },
      topFile: { path: "src/a.ts", touches: 3 },
      longestSession: { id: "r1", agent: "claude-code", title: "Edited src/a.ts", durationMs: 10 * 60_000 },
    });

    // The October session is outside the window.
    expect(JSON.stringify(w)).not.toContain("src/old.ts");
    expect(w.totals.prompts).toBe(5);
  });

  test("--days keeps only sessions intersecting the window (default 7 days)", () => {
    // Dec 16 00:00 onward: r1, r2 and r6 are out; r3, r5 and r4 are in.
    const two = buildWeekly("/repo", synth(), { days: 2, now: SYNTH_NOW, home: "/Users/me" });
    expect(two.windowDays).toBe(2);
    expect(two.from).toBe(SYNTH_NOW - 2 * 86_400_000);
    expect(two.total).toBe(3);
    expect(two.days.map((d) => [d.date, d.sessions])).toEqual([["2026-12-16", 2], ["2026-12-17", 1]]);
    expect(two.agents.map((a) => [a.agent, a.sessions])).toEqual([["claude-code", 2], ["codex", 1]]);
    expect(two.topFiles).toEqual([
      { path: "README.md", touches: 1, agents: ["claude-code"] },
      { path: "lib/x.ts", touches: 1, agents: ["codex"] },
      { path: "src/a.ts", touches: 1, agents: ["codex"] },
    ]);
    expect(two.commandsTotal).toBe(2);

    // A 1-day window (Dec 17 onward): r4 only.
    const one = buildWeekly("/repo", synth(), { days: 1, now: SYNTH_NOW, home: "/Users/me" });
    expect(one.total).toBe(1);
    expect(one.days.map((d) => d.date)).toEqual(["2026-12-17"]);
    expect(one.highlights).toEqual({
      busiestDay: { date: "2026-12-17", sessions: 1 },
      busiestWeekday: { weekday: wd(17), sessions: 1 },
      busiestHour: { hour: 11, sessions: 1 },
      busiestAgent: { agent: "codex", sessions: 1 },
      topCommand: { program: "npm", count: 1 },
      topFile: { path: "lib/x.ts", touches: 1 },
      longestSession: { id: "r4", agent: "codex", title: "Edited lib/x.ts", durationMs: 5 * 60_000 },
    });

    // A session that started before the window but was still running inside it is kept.
    const straddle = buildWeekly("/repo", synth(), { days: 1, now: day(15, 10, 9), home: "/Users/me" });
    expect(straddle.total).toBe(2);
    expect(straddle.days[0]!.sessions).toBe(2);
  });

  test("--agent keeps only that agent's sessions, days, files and commands", () => {
    const codex = buildWeekly("/repo", synth(), { agent: "codex", now: SYNTH_NOW, home: "/Users/me" });
    expect(codex.agent).toBe("codex");
    expect(codex.total).toBe(2);
    expect(codex.days.map((d) => d.date)).toEqual(["2026-12-15", "2026-12-17"]);
    expect(codex.agents).toEqual([{ agent: "codex", sessions: 2, days: 2, prompts: 2, filesChanged: 4, filesTouched: 3, commands: 1 }]);
    expect(codex.totals).toMatchObject({ sessions: 2, prompts: 2, filesChanged: 4, filesTouched: 3, commands: 1, activeDays: 2 });
    expect(codex.commandsTotal).toBe(1);
    expect(codex.topCommands).toEqual([{ program: "npm", count: 1, sessions: 1, example: "npm run lint" }]);
    expect(codex.topFiles).toEqual([
      { path: "src/a.ts", touches: 2, agents: ["codex"] },
      { path: "gen/out.ts", touches: 1, agents: ["codex"] },
      { path: "lib/x.ts", touches: 1, agents: ["codex"] },
    ]);
    expect(codex.highlights.busiestAgent).toEqual({ agent: "codex", sessions: 2 });
    expect(codex.highlights.longestSession).toMatchObject({ id: "r2", durationMs: 7 * 60_000 });

    const claude = buildWeekly("/repo", synth(), { agent: "claude-code", now: SYNTH_NOW, home: "/Users/me" });
    expect(claude.total).toBe(3);
    expect(claude.topCommands).toEqual([{ program: "npm", count: 2, sessions: 1, example: "npm test" }, { program: "git", count: 1, sessions: 1, example: "git status" }]);
    expect(claude.topFiles).toEqual([
      { path: "README.md", touches: 2, agents: ["claude-code"] },
      { path: "src/a.ts", touches: 1, agents: ["claude-code"] },
    ]);

    const none = buildWeekly("/repo", synth(), { agent: "aider", now: SYNTH_NOW, home: "/Users/me" });
    expect(none.total).toBe(0);
    expect(none.days).toEqual([]);
    expect(none.agents).toEqual([]);
    expect(none.topFiles).toEqual([]);
    expect(none.topCommands).toEqual([]);
    expect(none.commandsTotal).toBe(0);
  });

  test("topFiles and topCommands cap the lists while the totals still count everything", () => {
    expect(DEFAULT_WEEKLY_TOP_FILES).toBe(5);
    expect(DEFAULT_WEEKLY_TOP_COMMANDS).toBe(5);
    const one = buildWeekly("/repo", synth(), { now: SYNTH_NOW, home: "/Users/me", topFiles: 1, topCommands: 1 });
    expect(one.topFiles).toEqual([{ path: "src/a.ts", touches: 3, agents: ["claude-code", "codex"] }]);
    expect(one.totals.filesTouched).toBe(4);
    expect(one.topCommands).toEqual([{ program: "npm", count: 3, sessions: 2, example: "npm test" }]);
    expect(one.commandsTotal).toBe(4);
    expect(one.highlights.topCommand).toEqual({ program: "npm", count: 3 });
    expect(one.highlights.topFile).toEqual({ path: "src/a.ts", touches: 3 });
    const zero = buildWeekly("/repo", synth(), { now: SYNTH_NOW, home: "/Users/me", topFiles: 0, topCommands: 0 });
    expect(zero.topFiles).toEqual([]);
    expect(zero.topCommands).toEqual([]);
    expect(zero.highlights.topCommand).toBeNull();
    expect(zero.highlights.topFile).toBeNull();
    expect(zero.commandsTotal).toBe(4);
  });

  test("highlights break ties predictably: earliest day, weekday and hour, earliest longest session", () => {
    // Two days with one session each: Tuesday Dec 15 comes first; the 9:00 and 10:00 starts tie on 1.
    const tie = buildWeekly(
      "/repo",
      [
        row({ id: "b", agent: "claude-code", start: day(16, 10, 0), end: day(16, 10, 5), title: "B" }),
        row({ id: "a", agent: "claude-code", start: day(15, 9, 0), end: day(15, 9, 5), title: "A" }),
        row({ id: "c", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 5), title: "C" }),
      ],
      { now: SYNTH_NOW, home: "/Users/me" },
    );
    expect(tie.highlights.busiestDay).toEqual({ date: "2026-12-15", sessions: 2 });
    expect(tie.highlights.busiestWeekday).toEqual({ weekday: wd(15), sessions: 2 });
    expect(tie.highlights.busiestHour).toEqual({ hour: 10, sessions: 2 });
    // A 5-minute session on Dec 15 at 9:00 ties both Dec 15 sessions at 5 min: earliest start wins,
    // and with two on the same start the smaller id wins.
    expect(tie.highlights.longestSession).toEqual({ id: "a", agent: "claude-code", title: "A", durationMs: 5 * 60_000 });
    const sameStart = buildWeekly(
      "/repo",
      [
        row({ id: "zz", agent: "claude-code", start: day(15, 9, 0), end: day(15, 9, 5), title: "Z" }),
        row({ id: "aa", agent: "codex", start: day(15, 9, 0), end: day(15, 9, 5), title: "A" }),
      ],
      { now: SYNTH_NOW, home: "/Users/me" },
    );
    expect(sameStart.highlights.longestSession).toEqual({ id: "aa", agent: "codex", title: "A", durationMs: 5 * 60_000 });
  });

  test("prompts are null for agents whose reader does not count them; files dedupe within a session", () => {
    const cursor = row({ id: "c", agent: "cursor", start: day(17, 10, 0), end: day(17, 10, 1), files: ["src/x.ts", "src/x.ts"], commandLines: [] });
    const w = buildWeekly("/repo", [cursor], { now: SYNTH_NOW, home: "/Users/me" });
    expect(w.total).toBe(1);
    expect(w.days[0]).toMatchObject({ prompts: null, filesTouched: 1, filesChanged: 0 });
    expect(w.agents[0]).toMatchObject({ agent: "cursor", prompts: null, filesTouched: 1 });
    expect(w.totals.prompts).toBeNull();
    expect(w.totals.filesTouched).toBe(1);
    expect(w.topFiles).toEqual([{ path: "src/x.ts", touches: 1, agents: ["cursor"] }]);
    // One session with a prompt count and one without: prompts sums the one that has a count.
    const mixed = buildWeekly(
      "/repo",
      [cursor, row({ id: "d", agent: "codex", start: day(17, 11, 0), end: day(17, 11, 1), prompts: 2, files: ["src/x.ts"] })],
      { now: SYNTH_NOW, home: "/Users/me" },
    );
    const d17 = mixed.days.find((d) => d.date === "2026-12-17")!;
    expect(d17.prompts).toBe(2);
    expect(mixed.totals.prompts).toBe(2);
    expect(d17.filesTouched).toBe(1);
    expect(mixed.topFiles).toEqual([{ path: "src/x.ts", touches: 2, agents: ["codex", "cursor"] }]);
  });

  test("masks paths, command examples and titles: home written ~, secrets masked, in JSON too", () => {
    const r = row({
      id: "m1",
      agent: "claude-code",
      start: day(15, 10, 0),
      end: day(15, 10, 5),
      title: "Edited /Users/me/secret-project/src/a.ts with token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      edited: 1,
      commands: 2,
      files: ["/Users/me/secret-project/src/a.ts"],
      commandLines: ["cat /Users/me/.env", 'curl -H "Authorization: Bearer sk-abcdef1234567890abcd" https://api.example.com/items'],
    });
    const w = buildWeekly("/repo", [r], { now: SYNTH_NOW, home: "/Users/me" });
    expect(w.topFiles).toEqual([{ path: "~/secret-project/src/a.ts", touches: 1, agents: ["claude-code"] }]);
    expect(w.highlights.topFile).toEqual({ path: "~/secret-project/src/a.ts", touches: 1 });
    expect(w.topCommands).toEqual([
      { program: "cat", count: 1, sessions: 1, example: "cat ~/.env" },
      { program: "curl", count: 1, sessions: 1, example: 'curl -H "Authorization: *** ***" https://api.example.com/items' },
    ]);
    expect(w.highlights.longestSession!.title).toContain("~/secret-project/src/a.ts");
    expect(w.highlights.longestSession!.title).toMatch(/token \*\*\*/);
    const json = JSON.stringify(w);
    expect(json).not.toContain("/Users/me");
    expect(json).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(json).not.toContain("sk-abcdef");
    expect(json).not.toContain("Bearer sk");
  });

  test("empty window: zeroed JSON and null highlights", () => {
    const empty = buildWeekly("/repo", [], { agent: "codex", days: 2, now: SYNTH_NOW, home: "/Users/me" });
    expect(empty).toMatchObject({ root: "/repo", agent: "codex", windowDays: 2, from: SYNTH_NOW - 2 * 86_400_000, to: SYNTH_NOW, total: 0, days: [], agents: [], commandsTotal: 0, topCommands: [], topFiles: [] });
    expect(empty.totals).toEqual({
      sessions: 0,
      prompts: null,
      filesChanged: 0,
      filesTouched: 0,
      commands: 0,
      activeDays: 0,
      totalSessionMs: 0,
      averageSessionLengthMs: null,
      firstActivity: null,
      lastActivity: null,
    });
    expect(empty.highlights).toEqual({ busiestDay: null, busiestWeekday: null, busiestHour: null, busiestAgent: null, topCommand: null, topFile: null, longestSession: null });
    expect(localWeekday(new Date(2026, 11, 15, 12).getTime())).toBe(wd(15));
  });
});


describe("weekly text", () => {
  test("header, day and agent tables, files touched, top commands and highlights; no prompts or secrets", () => {
    const w = buildWeekly("/repo", synth(), { now: SYNTH_NOW, home: "/Users/me" });
    const text = weeklyText(w, "repo");
    const lines = text.split("\n");
    expect(lines[0]).toBe("Weekly activity in repo in the last 7 days: 5 sessions over 3 days by 2 agents.");
    expect(text).toContain("By day");
    expect(text).toMatch(/  date\s+day\s+sessions\s+agents\s+prompts\s+files touched\s+commands\s+active\n/);
    expect(text).toMatch(/  2026-12-15\s+\w{3}\s+2\s+Claude Code, Codex\s+3\s+3\s+2\s+17 min\n/);
    expect(text).toMatch(/  2026-12-16\s+\w{3}\s+2\s+Claude Code\s+1\s+1\s+1\s+10 min\n/);
    expect(text).toMatch(/  2026-12-17\s+\w{3}\s+1\s+Codex\s+1\s+2\s+1\s+5 min\n/);
    expect(text).toMatch(/  Total\s+5\s+2\s+5\s+4\s+4\s+32 min\n/);
    expect(text).toContain("Agents seen");
    expect(text).toMatch(/  agent\s+sessions\s+days\s+prompts\s+files touched\s+commands\n/);
    expect(text).toMatch(/  Claude Code\s+3\s+2\s+3\s+2\s+3\n/);
    expect(text).toMatch(/  Codex\s+2\s+2\s+2\s+3\s+1\n/);
    expect(text).toContain("Files touched: 4 files");
    expect(text).toMatch(/  sessions  agents\s+path\n/);
    expect(text).toMatch(/  3\s+Claude Code, Codex\s+src\/a\.ts\n/);
    expect(text).toMatch(/  2\s+Claude Code\s+README\.md\n/);
    expect(text).toContain("Top commands: 4 commands, top 2 programs");
    expect(text).toMatch(/  #\s+program\s+count\s+sessions\s+example\n/);
    expect(text).toMatch(/  1\s+npm\s+3\s+2\s+npm test\n/);
    expect(text).toMatch(/  2\s+git\s+1\s+1\s+git status\n/);
    expect(text).toContain("Highlights");
    expect(text).toMatch(/  Busiest day: 2026-12-15 \(\w{3}\), 2 sessions\./);
    expect(text).toMatch(/  Busiest weekday: \w+day, 2 sessions\./);
    expect(text).toContain("  Busiest hour: 10:00, 2 sessions.");
    expect(text).toContain("  Busiest agent: Claude Code, 3 sessions.");
    expect(text).toContain("  Top command: npm, 3 runs.");
    expect(text).toContain("  Top file: src/a.ts, 3 sessions.");
    expect(text).toContain('  Longest session: Claude Code, 10 min, "Edited src/a.ts".');
    expect(text).toContain("Files touched = files edited in the folder plus files its shell commands changed (from git)");
    expect(text).toContain("Prompts are counted where the transcript records them");
    expect(text).toContain("Command examples are masked");
    expect(text).not.toContain("secret prompt");
  });

  test("agent filter in the header, singular wording and the empty message", () => {
    const codex = buildWeekly("/repo", synth(), { agent: "codex", now: SYNTH_NOW, home: "/Users/me" });
    const text = weeklyText(codex, "repo");
    expect(text.startsWith("Weekly activity in repo for Codex in the last 7 days: 2 sessions over 2 days by 1 agent.\n")).toBe(true);
    expect(text).toContain("Top commands: 1 command, top 1 program");
    expect(text).toMatch(/  1\s+npm\s+1\s+1\s+npm run lint\n/);
    expect(text).not.toContain("git status");
    expect(text).not.toMatch(/  Claude Code\s+\d/);

    const empty = buildWeekly("/repo", [], { agent: "codex", days: 2, now: SYNTH_NOW });
    expect(weeklyText(empty, "repo")).toBe("No agent sessions found for repo for Codex in the last 2 days.");
    expect(weeklyText(buildWeekly("/repo", [], { now: SYNTH_NOW }), "repo")).toBe("No agent sessions found for repo in the last 7 days.");
    // A session with no prompt count prints "-".
    const cursor = buildWeekly("/repo", [row({ id: "c", agent: "cursor", start: day(17, 10, 0), end: day(17, 10, 1), files: ["src/x.ts"] })], { now: SYNTH_NOW, home: "/Users/me" });
    const ctext = weeklyText(cursor, "repo");
    expect(ctext).toMatch(/  2026-12-17\s+\w{3}\s+1\s+Cursor\s+-\s+1\s+0\s+1 min\n/);
    expect(ctext).toMatch(/  Cursor\s+1\s+1\s+-\s+1\s+0\n/);
  });

  test("cut lists say how many are shown; no files or commands read as none", () => {
    const cut = buildWeekly("/repo", synth(), { now: SYNTH_NOW, home: "/Users/me", topFiles: 2, topCommands: 1 });
    const text = weeklyText(cut, "repo");
    expect(text).toContain("Files touched: 4 files, top 2 shown");
    expect(text).toContain("Top commands: 4 commands, top 1 program");
    expect(text).toMatch(/  2\s+Claude Code\s+README\.md\n/);
    expect(text).not.toContain("gen/out.ts");

    const bare = buildWeekly(
      "/repo",
      [row({ id: "b", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 5), title: "B", files: [] })],
      { now: SYNTH_NOW, home: "/Users/me" },
    );
    const btext = weeklyText(bare, "repo");
    expect(btext).toContain("Files touched: none");
    expect(btext).toContain("Top commands: 0 commands");
    expect(btext).not.toContain("Top file:");
    expect(btext).not.toContain("Top command:");
    expect(btext).toContain("Longest session: Claude Code, 5 min, \"B\".");
  });
});

// Rows carrying markup in a file name and in the longest session's title, under a home folder.
function xssRows(): SessionRow[] {
  return [
    row({ index: 1, id: "x1", agent: "claude-code", start: day(15, 10, 0), end: day(15, 10, 10), title: "Edited <script>alert(1)</script> and friends", prompts: 2, edited: 1, commands: 1, commandLines: ["npm test"], files: ["src/<script>alert(1).ts", "/Users/me/private/a.ts"] }),
    row({ index: 2, id: "x2", agent: "codex", start: day(16, 9, 0), end: day(16, 9, 4), title: "Codex <b>title</b>", prompts: 1, edited: 1, files: ["README.md"] }),
  ];
}

describe("weekly as a file: HTML and Markdown", () => {
  const D1 = new Date(2026, 11, 15, 12).toISOString().slice(0, 10);
  const D2 = new Date(2026, 11, 16, 12).toISOString().slice(0, 10);

  test("HTML: title, summary, the five sections, escaped markup, masked home, loads nothing", () => {
    const w = buildWeekly("/Users/me/secret-project", xssRows(), { now: SYNTH_NOW, home: "/Users/me" });
    const html = weeklyHtml(w, "secret-project", { version: "9.9.9", home: "/Users/me" });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Weekly activity in secret-project in the last 7 days</title>");
    expect(html).toContain("<h1>Weekly activity in secret-project in the last 7 days</h1>");
    expect(html).toContain('<p class="sub">2 sessions over 2 days by 2 agents · 3 prompts · 3 files touched · 1 command.</p>');
    expect(html).toContain('<h2 id="h-days">By day</h2>');
    expect(html).toContain(`<td>${D1}</td><td>${new Date(2026, 11, 15, 12).toLocaleDateString("en-US", { weekday: "short" })}</td>`);
    expect(html).toContain(`<td>${D2}</td>`);
    expect(html).toContain('<h2 id="h-agents">Agents seen</h2>');
    expect(html).toMatch(/<tr><td>Claude Code<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">2<\/td><td class="num">2<\/td><td class="num">1<\/td><\/tr>/);
    expect(html).toMatch(/<tr><td>Codex<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">0<\/td><\/tr>/);
    expect(html).toContain('<h2 id="h-files">Files touched</h2>');
    expect(html).toContain('<tr><td class="num">1</td><td>Codex</td><td class="path">README.md</td></tr>');
    expect(html).toContain('<tr><td class="num">1</td><td>Claude Code</td><td class="path">src/&lt;script&gt;alert(1).ts</td></tr>');
    expect(html).toContain('<tr><td class="num">1</td><td>Claude Code</td><td class="path">~/private/a.ts</td></tr>');
    expect(html).toContain('<h2 id="h-commands">Top commands</h2>');
    expect(html).toContain('<td>npm</td><td class="num">1</td><td class="num">1</td><td class="path">npm test</td>');
    expect(html).toContain('<h2 id="h-highlights">Highlights</h2>');
    expect(html).toContain("<li>Busiest day: ");
    expect(html).toContain("<li>Longest session: Claude Code, 10 min, &quot;Edited &lt;script&gt;alert(1)&lt;/script&gt; and friends&quot;.</li>");
    expect(html).toContain("Made with <code>vibe-atlas weekly</code> 9.9.9 on 2026-12-18.");
    expect(html).not.toContain("/Users/me");
    expect(html).not.toContain("secret prompt");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("</script");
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
    expect(html).toContain("This file loads nothing and runs no scripts.");
  });

  test("Markdown: title, summary, section tables, highlights and footer; escaped markup and masked home", () => {
    const w = buildWeekly("/Users/me/secret-project", xssRows(), { now: SYNTH_NOW, home: "/Users/me" });
    const md = weeklyMarkdown(w, "secret-project", { version: "9.9.9", home: "/Users/me" });
    expect(md.endsWith("\n")).toBe(true);
    expect(md.startsWith("# Weekly activity in secret-project in the last 7 days\n")).toBe(true);
    expect(md).toContain("2 sessions over 2 days by 2 agents · 3 prompts · 3 files touched · 1 command.");
    expect(md).toContain("## By day");
    expect(md).toContain("| Date | Day | Sessions | Agents | Prompts | Files touched | Commands | Active |");
    expect(md).toContain(`| ${D1} | `);
    expect(md).toContain("| **Total** |  | **2** | **2** | **3** | **3** | **1** | **14 min** |");
    expect(md).toContain("## Agents seen");
    expect(md).toContain("| Claude Code | 1 | 1 | 2 | 2 | 1 |");
    expect(md).toContain("| Codex | 1 | 1 | 1 | 1 | 0 |");
    expect(md).toContain("## Files touched");
    expect(md).toContain("| 1 | Codex | `README.md` |");
    expect(md).toContain("| 1 | Claude Code | `src/<script>alert(1).ts` |");
    expect(md).toContain("| 1 | Claude Code | `~/private/a.ts` |");
    expect(md).toContain("## Top commands");
    expect(md).toContain("| 1 | npm | 1 | 1 | `npm test` |");
    expect(md).toContain("## Highlights");
    expect(md).toContain('- Busiest day: ');
    expect(md).toContain('- Longest session: Claude Code, 10 min, "Edited \\<script\\>alert(1)\\</script\\> and friends".');
    expect(md).toContain("Made with `vibe-atlas weekly` 9.9.9 on 2026-12-18.");
    expect(md).not.toContain("/Users/me");
  });

  test("empty window: the folder/filter message in HTML and Markdown, no tables", () => {
    const empty = buildWeekly("/repo", [], { agent: "codex", days: 2, now: SYNTH_NOW });
    const html = weeklyHtml(empty, "repo", { home: "/Users/me" });
    expect(html).toContain("<title>Weekly activity in repo for Codex in the last 2 days</title>");
    expect(html).toContain('<p class="empty">No agent sessions found for repo for Codex in the last 2 days.</p>');
    expect(html).not.toContain("<table>");
    const md = weeklyMarkdown(empty, "repo", { home: "/Users/me" });
    expect(md.startsWith("# Weekly activity in repo for Codex in the last 2 days\n")).toBe(true);
    expect(md).toContain("No agent sessions found for repo for Codex in the last 2 days.");
    expect(md).not.toContain("## By day");
    expect(md).toContain("Made with `vibe-atlas weekly`");
  });
});

describe("weekly: CLI", () => {
  const cli = path.join(import.meta.dir, "..", "src", "index.ts");

  test("flags: weekly [folder] [--days N] [--agent A] [--json] [--html <file>|--md <file>]", () => {
    expect(parseArgs(["weekly"], {})).toMatchObject({ command: "weekly", days: 7, json: false, live: false });
    expect(parseArgs(["weekly", "web", "--days", "14", "--agent", "codex", "--json"], {})).toMatchObject({
      command: "weekly", dir: "web", days: 14, agent: "codex", json: true, live: false,
    });
    expect(parseArgs(["weekly", "--html", "weekly.html"], {})).toMatchObject({ command: "weekly", days: 7, htmlFile: "weekly.html", live: false });
    expect(parseArgs(["weekly", "web", "--md", "weekly.md"], {})).toMatchObject({ command: "weekly", dir: "web", days: 7, mdFile: "weekly.md", live: false });
    expect(parseArgs(["weekly", "--agent", "claude"], {})).toMatchObject({ command: "weekly", agent: "claude-code", days: 7 });

    expect(() => parseArgs(["weekly", "a", "b"], {})).toThrow("unexpected argument b.");
    expect(() => parseArgs(["weekly", "--days", "0"], {})).toThrow("--days needs a whole number of days (1 or more).");
    expect(() => parseArgs(["weekly", "--days", "x"], {})).toThrow(UsageError);
    expect(() => parseArgs(["weekly", "--agent", "nope"], {})).toThrow(UsageError);
    expect(() => parseArgs(["weekly", "--html"], {})).toThrow("--html needs a file name, such as weekly.html.");
    expect(() => parseArgs(["weekly", "--md"], {})).toThrow("--md needs a file name, such as weekly.md.");
    expect(() => parseArgs(["weekly", "--html", "a.html", "--md", "a.md"], {})).toThrow("give one of --html and --md, once.");
    expect(() => parseArgs(["weekly", "--html", "a.html", "--json"], {})).toThrow("--json, --html and --md each write the weekly summary; use one.");
    expect(() => parseArgs(["weekly", "--md", "a.md", "--json"], {})).toThrow("--json, --html and --md each write the weekly summary; use one.");
    expect(() => parseArgs(["weekly", "--open"], {})).toThrow("--open applies only to recap and sessions.");
    expect(() => parseArgs(["weekly", "--limit", "5"], {})).toThrow("--limit applies only to sessions, search, files, commands, projects and agent-report.");
    expect(() => parseArgs(["weekly", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-sessions, compare-folders and file-history (name the folder with --folder <dir>).");
    expect(() => parseArgs(["weekly", "--min-agents", "2"], {})).toThrow("--min-agents applies only to overlaps.");
    expect(() => parseArgs(["weekly", "--prompts"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["weekly", "--all"], {})).toThrow("--prompts and --all apply only to sessions.");
    expect(() => parseArgs(["scan", "--days", "7"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, weekly, agent-report and projects.");
    expect(() => parseArgs(["scan", "--agent", "codex"], {})).toThrow("--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.");
    expect(() => parseArgs(["scan", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline, weekly, compare-sessions and import.");
    expect(HELP).toContain("vibe-atlas weekly [dir]");
    expect(HELP).toContain("this week at a glance");
  });

  test("CLI: synthetic folder prints the summary and the JSON object in the default 7-day window", () => {
    const text = execFileSync(process.execPath, [cli, "weekly", CMD], { env: ENV, encoding: "utf8" });
    expect(text.startsWith("Weekly activity in cmd in the last 7 days: 3 sessions over 2 days by 2 agents.\n")).toBe(true);
    expect(text).toContain("By day");
    expect(text).toContain("Agents seen");
    expect(text).toContain("Files touched: 3 files");
    expect(text).toContain("Top commands: 7 commands, top 4 programs");
    expect(text).toMatch(/\n {2}1\s+npm\s+3\s+3\s+npm test\n/);
    expect(text).toContain("Highlights");
    expect(text).toContain("  Busiest agent: Claude Code, 2 sessions.");
    expect(text).toContain("  Top command: npm, 3 runs.");
    expect(text).toContain("  Top file: README.md, 2 sessions.");
    expect(text).toContain("  Longest session: Codex, 4 min,");
    expect(text).toContain("ls -la ~/notes");
    // Privacy: prompts, raw tokens and the home folder never show.
    expect(text).not.toContain("secret prompt");
    expect(text).not.toContain("sk-abcdef");
    expect(text).not.toContain("sk-live");
    expect(text).not.toContain("Authorization: Bearer");
    expect(text).not.toContain("Bearer sk");
    expect(text).not.toContain(HOME_FWD);

    const json = JSON.parse(execFileSync(process.execPath, [cli, "weekly", CMD, "--json"], { env: ENV, encoding: "utf8" }));
    expect(Object.keys(json)).toEqual(["root", "agent", "windowDays", "from", "to", "total", "days", "agents", "totals", "commandsTotal", "topCommands", "topFiles", "highlights", "ms"]);
    expect(json).toMatchObject({ root: CMD, windowDays: 7, agent: "auto", total: 3, commandsTotal: 7 });
    expect(json.to - json.from).toBe(7 * 86_400_000);
    expect(json.days).toHaveLength(2);
    expect(json.days[0]).toMatchObject({ date: stamp(day2), sessions: 2, agents: ["claude-code", "codex"], prompts: 2, filesTouched: 3, commands: 6, activeMs: 7 * 60_000 });
    expect(json.days[1]).toMatchObject({ sessions: 1, agents: ["claude-code"], prompts: 1, filesChanged: 1, filesTouched: 1, commands: 1, activeMs: 30_000 });
    expect(json.agents).toEqual([
      { agent: "claude-code", sessions: 2, days: 2, prompts: 2, filesChanged: 3, filesTouched: 2, commands: 4 },
      { agent: "codex", sessions: 1, days: 1, prompts: 1, filesChanged: 1, filesTouched: 1, commands: 3 },
    ]);
    expect(json.totals).toMatchObject({ sessions: 3, prompts: 3, filesChanged: 4, filesTouched: 3, commands: 7, activeDays: 2, totalSessionMs: 450_000, averageSessionLengthMs: 150_000 });
    expect(json.totals.sessions).toBe(json.agents.reduce((sum: number, a: { sessions: number }) => sum + a.sessions, 0));
    expect(json.totals.sessions).toBe(json.days.reduce((sum: number, d: { sessions: number }) => sum + d.sessions, 0));
    expect(json.topCommands).toEqual([
      { program: "npm", count: 3, sessions: 3, example: "npm test" },
      { program: "git", count: 2, sessions: 2, example: "git log --oneline -3" },
      { program: "bun", count: 1, sessions: 1, example: "bun test" },
      { program: "ls", count: 1, sessions: 1, example: "ls -la ~/notes" },
    ]);
    expect(json.topFiles).toEqual([
      { path: "README.md", touches: 2, agents: ["claude-code"] },
      { path: "lib/x.ts", touches: 1, agents: ["codex"] },
      { path: "src/a.ts", touches: 1, agents: ["claude-code"] },
    ]);
    expect(json.highlights.busiestDay).toEqual({ date: stamp(day2), sessions: 2 });
    expect(json.highlights.busiestAgent).toEqual({ agent: "claude-code", sessions: 2 });
    expect(json.highlights.topCommand).toEqual({ program: "npm", count: 3 });
    expect(json.highlights.topFile).toEqual({ path: "README.md", touches: 2 });
    expect(json.highlights.longestSession).toMatchObject({ id: "019c0000-aaaa-bbbb-cccc-000000000021", agent: "codex", durationMs: 4 * 60_000 });
    expect(json.highlights.busiestHour.hour).toBeGreaterThanOrEqual(0);
    expect(json.highlights.busiestHour.hour).toBeLessThanOrEqual(23);
    const serialized = JSON.stringify(json);
    expect(serialized).not.toContain("secret prompt");
    expect(serialized).not.toContain("sk-abcdef");
    expect(serialized).not.toContain("sk-live");
    expect(serialized).not.toContain("Bearer sk");
    expect(serialized).not.toContain(HOME_FWD);
  }, 30000);

  test("CLI: --days and --agent filter the summary, and empty windows print the empty message", () => {
    // 30 days: adds day1's session (3 days with sessions, 4 sessions).
    const month = JSON.parse(execFileSync(process.execPath, [cli, "weekly", CMD, "--days", "30", "--json"], { env: ENV, encoding: "utf8" }));
    expect(month).toMatchObject({ windowDays: 30, total: 4, commandsTotal: 10 });
    expect(month.totals).toMatchObject({ activeDays: 3, prompts: 4, sessions: 4 });
    expect(month.days).toHaveLength(3);
    expect(month.agents).toEqual([
      { agent: "claude-code", sessions: 3, days: 3, prompts: 3, filesChanged: 4, filesTouched: 2, commands: 7 },
      { agent: "codex", sessions: 1, days: 1, prompts: 1, filesChanged: 1, filesTouched: 1, commands: 3 },
    ]);
    const monthText = execFileSync(process.execPath, [cli, "weekly", CMD, "--days", "30"], { env: ENV, encoding: "utf8" });
    expect(monthText.startsWith("Weekly activity in cmd in the last 30 days: 4 sessions over 3 days by 2 agents.\n")).toBe(true);

    // 2 days: only the session started 45 minutes ago.
    const two = JSON.parse(execFileSync(process.execPath, [cli, "weekly", CMD, "--days", "2", "--json"], { env: ENV, encoding: "utf8" }));
    expect(two).toMatchObject({ windowDays: 2, total: 1, commandsTotal: 1 });
    expect(two.totals).toMatchObject({ activeDays: 1, sessions: 1, prompts: 1, commands: 1, filesChanged: 1, filesTouched: 1 });
    expect(two.days).toHaveLength(1);
    expect(two.agents).toEqual([{ agent: "claude-code", sessions: 1, days: 1, prompts: 1, filesChanged: 1, filesTouched: 1, commands: 1 }]);
    expect(two.topFiles).toEqual([{ path: "README.md", touches: 1, agents: ["claude-code"] }]);
    expect(two.topCommands).toEqual([{ program: "npm", count: 1, sessions: 1, example: "npm test" }]);

    // --agent codex: one session (x1), its own commands and file.
    const codex = JSON.parse(execFileSync(process.execPath, [cli, "weekly", CMD, "--agent", "codex", "--json"], { env: ENV, encoding: "utf8" }));
    expect(codex).toMatchObject({ agent: "codex", total: 1, commandsTotal: 3 });
    expect(codex.totals).toMatchObject({ activeDays: 1, sessions: 1, prompts: 1, filesChanged: 1, filesTouched: 1, commands: 3 });
    expect(codex.agents).toEqual([{ agent: "codex", sessions: 1, days: 1, prompts: 1, filesChanged: 1, filesTouched: 1, commands: 3 }]);
    expect(codex.topCommands.map((c: { program: string }) => c.program)).toEqual(["git", "ls", "npm"]);
    expect(codex.topFiles).toEqual([{ path: "lib/x.ts", touches: 1, agents: ["codex"] }]);
    const codexText = execFileSync(process.execPath, [cli, "weekly", CMD, "--agent", "codex"], { env: ENV, encoding: "utf8" });
    expect(codexText.startsWith("Weekly activity in cmd for Codex in the last 7 days: 1 session over 1 day by 1 agent.\n")).toBe(true);
    expect(codexText).not.toMatch(/  Claude Code\s+\d/);

    // --days 2 --agent codex: nothing.
    const none = spawnSync(process.execPath, [cli, "weekly", CMD, "--days", "2", "--agent", "codex"], { env: ENV, encoding: "utf8" });
    expect(none.status).toBe(0);
    expect(none.stdout).toBe("No agent sessions found for cmd for Codex in the last 2 days.\n");
    const noneJson = JSON.parse(execFileSync(process.execPath, [cli, "weekly", CMD, "--days", "2", "--agent", "codex", "--json"], { env: ENV, encoding: "utf8" }));
    expect(noneJson).toMatchObject({ agent: "codex", windowDays: 2, total: 0, days: [], agents: [], topCommands: [], topFiles: [] });
  }, 30000);

  test("CLI: --html writes a self-contained page and --md Markdown from the same summary; --json conflicts", () => {
    const outHtml = path.join(tmp, "weekly-out.html");
    const outMd = path.join(tmp, "weekly-out.md");
    const note = execFileSync(process.execPath, [cli, "weekly", CMD, "--html", outHtml], { env: ENV, encoding: "utf8" });
    expect(note).toContain(`Wrote ${outHtml}`);
    expect(note).toContain("the weekly activity summary as one self-contained HTML file");
    expect(note).toContain("no prompts, titles, file contents or other command lines");
    const html = fs.readFileSync(outHtml, "utf8");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Weekly activity in cmd in the last 7 days</title>");
    expect(html).toContain('<h2 id="h-days">By day</h2>');
    expect(html).toContain('<h2 id="h-agents">Agents seen</h2>');
    expect(html).toContain('<h2 id="h-files">Files touched</h2>');
    expect(html).toContain('<h2 id="h-commands">Top commands</h2>');
    expect(html).toContain('<h2 id="h-highlights">Highlights</h2>');
    expect(html).toContain("README.md");
    expect(html).toContain("npm test");
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("secret prompt");
    expect(html).not.toContain("sk-abcdef");
    expect(html).not.toContain(CMD);

    const noteMd = execFileSync(process.execPath, [cli, "weekly", CMD, "--days", "30", "--agent", "codex", "--md", outMd], { env: ENV, encoding: "utf8" });
    expect(noteMd).toContain(`Wrote ${outMd}`);
    expect(noteMd).toContain("as Markdown");
    const md = fs.readFileSync(outMd, "utf8");
    expect(md.startsWith("# Weekly activity in cmd for Codex in the last 30 days\n")).toBe(true);
    expect(md).toContain("## By day");
    expect(md).toContain("## Agents seen");
    expect(md).toContain("| Codex | 1 | 1 | 1 | 1 | 3 |");
    expect(md).toContain("## Files touched");
    expect(md).toContain("| 1 | Codex | `lib/x.ts` |");
    expect(md).toContain("## Top commands");
    expect(md).toContain("## Highlights");
    expect(md).not.toContain("secret prompt");
    expect(md).not.toContain("sk-abcdef");
    expect(md).not.toMatch(/\| Claude Code \|/);

    const bad = spawnSync(process.execPath, [cli, "weekly", CMD, "--html", path.join(tmp, "bad-weekly.html"), "--json"], { env: ENV, encoding: "utf8" });
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain("--json, --html and --md each write the weekly summary; use one.");
    expect(fs.existsSync(path.join(tmp, "bad-weekly.html"))).toBe(false);
  }, 30000);

  test("CLI: empty folder prints the empty message, exits 0, and a missing folder is an error", () => {
    const emptyText = execFileSync(process.execPath, [cli, "weekly", EMPTY], { env: ENV, encoding: "utf8" });
    expect(emptyText).toBe("No agent sessions found for empty in the last 7 days.\n");
    const emptyJson = JSON.parse(execFileSync(process.execPath, [cli, "weekly", EMPTY, "--json"], { env: ENV, encoding: "utf8" }));
    expect(emptyJson).toMatchObject({ root: EMPTY, windowDays: 7, agent: "auto", total: 0, days: [], agents: [], commandsTotal: 0, topCommands: [], topFiles: [] });
    expect(emptyJson.totals).toMatchObject({ sessions: 0, prompts: null, filesTouched: 0, averageSessionLengthMs: null });
    expect(emptyJson.highlights).toEqual({ busiestDay: null, busiestWeekday: null, busiestHour: null, busiestAgent: null, topCommand: null, topFile: null, longestSession: null });

    const outHtml = path.join(tmp, "empty-weekly.html");
    const outMd = path.join(tmp, "empty-weekly.md");
    execFileSync(process.execPath, [cli, "weekly", EMPTY, "--html", outHtml], { env: ENV, encoding: "utf8" });
    execFileSync(process.execPath, [cli, "weekly", EMPTY, "--md", outMd], { env: ENV, encoding: "utf8" });
    expect(fs.readFileSync(outHtml, "utf8")).toContain("No agent sessions found for empty in the last 7 days.");
    expect(fs.readFileSync(outMd, "utf8")).toContain("No agent sessions found for empty in the last 7 days.");

    const missing = spawnSync(process.execPath, [cli, "weekly", path.join(tmp, "nope")], { env: ENV, encoding: "utf8" });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("Directory not found");
  }, 30000);

  test("CLI: a <script> file name is escaped in the written HTML and stays safe in Markdown", () => {
    const repo = path.join(tmp, "xss-repo");
    const config = path.join(tmp, "xss-claude");
    const env = { ...process.env, TZ: "UTC", CLAUDE_CONFIG_DIR: config, CODEX_HOME: path.join(EMPTY, "codex") };
    fs.mkdirSync(repo, { recursive: true });
    const started = new Date(Date.now() - 2 * 60_000);
    const ended = new Date(started.getTime() + 60_000);
    const sid = "ffff6666-xss";
    writeClaude(
      repo,
      sid,
      [
        prompt(repo, sid, "top secret prompt", started.toISOString()),
        ...call(repo, sid, "Edit", { file_path: path.join(repo, "src/<script>alert(1).ts") }, new Date(started.getTime() + 30_000).toISOString(), patch(1, 0)),
        ...bash(repo, sid, "npm test --secret", new Date(started.getTime() + 40_000).toISOString()),
      ],
      ended,
      config,
    );
    const outHtml = path.join(tmp, "xss-weekly.html");
    execFileSync(process.execPath, [cli, "weekly", repo, "--html", outHtml], { env, encoding: "utf8" });
    const html = fs.readFileSync(outHtml, "utf8");
    expect(html).toContain("Weekly activity in xss-repo in the last 7 days");
    expect(html).toContain("src/&lt;script&gt;alert(1).ts");
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).toContain("npm test --secret");
    expect(html).not.toContain("top secret prompt");
    expect(html).not.toContain("secret prompt");

    const outMd = path.join(tmp, "xss-weekly.md");
    execFileSync(process.execPath, [cli, "weekly", repo, "--md", outMd], { env, encoding: "utf8" });
    const md = fs.readFileSync(outMd, "utf8");
    expect(md).toContain("# Weekly activity in xss-repo in the last 7 days");
    expect(md).toContain("src/<script>alert(1).ts");
    expect(md).not.toContain("top secret prompt");
    expect(md).not.toContain("secret prompt");
  }, 30000);
});
