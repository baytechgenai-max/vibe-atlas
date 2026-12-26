import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildTimeline,
  localDay,
  timeRange,
  timelineHtml,
  timelineMarkdown,
  timelineText,
  type ActivityTimeline,
} from "../src/activity-timeline.ts";
import { parseArgs, UsageError, HELP } from "../src/cli.ts";
import { escHtml, mdCell } from "../src/html-doc.ts";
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

async function rowsWithPaths(): Promise<SessionRow[]> {
  return (await listSessions([REPO], { env: ENV, limit: Infinity, promptCounts: true, paths: true })).rows;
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
<<<<<<< HEAD
    expect(() => parseArgs(["sessions", "--days", "2"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, weekly and projects.");
=======
    expect(() => parseArgs(["sessions", "--days", "2"], {})).toThrow("--days applies only to timeline, stats, heatmap, digest, files, report, overlaps, compare-folders, commands, compare-agents, agent-report and projects.");
>>>>>>> 8c58ca5 (agent-report: one agent's habits in a folder (top files, commands, risky commands))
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

describe("timeline as a file: Markdown and HTML", () => {
  const NOW = Date.UTC(2026, 11, 26, 12, 0, 0);
  const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
  const CLI_ENV = { ...process.env, CLAUDE_CONFIG_DIR: CONFIG, CODEX_HOME: CODEX, HOME: EMPTY, TZ: "UTC" };
  const localClock = (ms: number): string => new Date(ms).toTimeString().slice(0, 5);
  const rangeOf = (s: { start: number; end: number }): string => `${localClock(s.start)}–${localClock(s.end)}`;

  test("files are kept only when asked for: the JSON and the text are unchanged", async () => {
    const list = await rowsWithPaths();
    const plain = buildTimeline(REPO, list);
    const withFiles = buildTimeline(REPO, list, { files: true });
    for (const day of plain.days) {
      expect("files" in day).toBe(false);
      for (const s of day.sessions) expect("files" in s).toBe(false);
    }
    expect(withFiles.total).toBe(3);
    expect(withFiles.overlapCount).toBe(2);
    expect(withFiles.days[0]!.sessions[0]!.files).toEqual(["src/api/a.ts"]);
    expect(withFiles.days[0]!.sessions[1]!.files).toEqual(["lib/x.ts"]);
    expect(withFiles.days[0]!.files).toEqual(["lib/x.ts", "src/api/a.ts"]);
    expect(withFiles.days[1]!.files).toEqual(["README.md"]);
    // The terminal text is the same with or without the files list.
    expect(timelineText(withFiles, "repo")).toBe(timelineText(plain, "repo"));
  });

  test("Markdown and HTML carry the title, summary, day sections, overlap and files touched", async () => {
    const t = buildTimeline(REPO, await rowsWithPaths(), { files: true });
    const day1 = t.days[0]!;
    const day2 = t.days[1]!;
    const claude = day1.sessions[0]!;
    const codex = day1.sessions[1]!;
    const later = day2.sessions[0]!;
    const summary = "3 sessions over 2 days by 2 agents · 4 prompts · 3 files changed · 1 command · 2 overlapping sessions";
    const notes = "Files touched = files edited in the folder plus files its shell commands changed (from git).";

    const md = timelineMarkdown(t, "repo", { version: "9.9.9", home: "/Users/me", now: NOW });
    expect(md.endsWith("\n")).toBe(true);
    expect(md.startsWith("# Activity timeline in repo\n")).toBe(true);
    expect(md).toContain(`${mdCell(summary)}.`);
    expect(md).toContain(`## ${day1.date} (2 sessions)`);
    expect(md).toContain(`## ${day2.date} (1 session)`);
    expect(md).toContain("| Time | Agent | Prompts | Files changed | Commands | Overlap | Title |");
    expect(md).toContain("|---|---|--:|--:|--:|---|---|");
    expect(md).toContain(`| ${mdCell(timeRange(claude))} | Claude Code | 2 | 1 | 1 | Codex | ${mdCell(claude.title)} |`);
    expect(md).toContain(`| ${mdCell(timeRange(codex))} | Codex | 1 | 1 | 0 | Claude Code | ${mdCell(codex.title)} |`);
    expect(md).toContain(`| ${mdCell(timeRange(later))} | Claude Code | 1 | 1 | 0 | - | ${mdCell(later.title)} |`);
    expect(md).toContain("Files touched: `lib/x.ts`, `src/api/a.ts`");
    expect(md).toContain("Files touched: `README.md`");
    expect(md).toContain(mdCell(notes));
    expect(md).toContain("Overlap = another agent's session ran at the same time.");
    expect(md).toContain("Made with `vibe-atlas timeline` 9.9.9 on 2026-12-26.");
    expect(md).toContain("no prompts, file contents or command lines; tokens and keys masked; the home folder written `~`.");
    // Never prompt text or a command line.
    expect(md).not.toContain("first prompt for the overlap test");
    expect(md).not.toContain("fix the codex thing");
    expect(md).not.toContain("npm test");

    const html = timelineHtml(t, "repo", { version: "9.9.9", home: "/Users/me", now: NOW });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Activity timeline in repo</title>");
    expect(html).toContain("<h1>Activity timeline in repo</h1>");
    expect(html).toContain(`<p class="sub">${escHtml(`${summary}.`)}</p>`);
    expect(html).toContain(`<h2 id="h-day-0">${day1.date} (2 sessions)</h2>`);
    expect(html).toContain(`<h2 id="h-day-1">${day2.date} (1 session)</h2>`);
    expect(html).toContain('<th>Time</th><th>Agent</th><th class="num">Prompts</th><th class="num">Files changed</th><th class="num">Commands</th><th>Overlap</th><th>Title</th>');
    expect(html).toContain(`<tr><td>${escHtml(timeRange(claude))}</td><td>Claude Code</td><td class="num">2</td><td class="num">1</td><td class="num">1</td><td>Codex</td><td>${escHtml(claude.title)}</td></tr>`);
    expect(html).toContain(`<tr><td>${escHtml(timeRange(codex))}</td><td>Codex</td><td class="num">1</td><td class="num">1</td><td class="num">0</td><td>Claude Code</td><td>${escHtml(codex.title)}</td></tr>`);
    expect(html).toContain(`<tr><td>${escHtml(timeRange(later))}</td><td>Claude Code</td><td class="num">1</td><td class="num">1</td><td class="num">0</td><td>—</td><td>${escHtml(later.title)}</td></tr>`);
    expect(html).toContain('<p class="files"><span class="label">Files touched:</span> <code>lib/x.ts</code>, <code>src/api/a.ts</code></p>');
    expect(html).toContain('<p class="files"><span class="label">Files touched:</span> <code>README.md</code></p>');
    expect(html).toContain(`<p class="note">${escHtml(notes)}</p>`);
    expect(html).toContain(escHtml("Overlap = another agent's session ran at the same time."));
    expect(html).toContain("Made with <code>vibe-atlas timeline</code> 9.9.9 on 2026-12-26.");
    expect(html).toContain("This file loads nothing and runs no scripts.");
    // Self-contained: CSP allows only the inline stylesheet by hash; nothing external, no scripts.
    expect(html).toContain("default-src 'none'; style-src 'sha256-");
    expect(html).toContain("base-uri 'none'");
    expect(html).toContain('<meta name="referrer" content="no-referrer">');
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("<link");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("src=");
    expect(html).not.toContain("url(");
    expect(html).not.toContain("@import");
    expect(html).toContain("@media print");
    expect(html).toContain("@page{margin:16mm}");
    expect(html).toContain("break-inside:avoid");
    expect(html).not.toContain("first prompt for the overlap test");
    expect(html).not.toContain("fix the codex thing");
    expect(html).not.toContain("npm test");
  });

  test("HTML and Markdown escape markup, write the home folder as ~ and mask secrets", () => {
    const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const evil: ActivityTimeline = {
      root: "/Users/me/proj/<script>alert(1)</script>",
      agent: "auto",
      windowDays: null,
      total: 1,
      overlapCount: 1,
      ms: 1,
      days: [
        {
          date: "2026-12-20",
          files: ["/Users/me/secret/<img src=x>.ts", `tok-${token}.ts`],
          sessions: [
            {
              id: "s-1",
              agent: "claude-code",
              start: new Date(2026, 11, 20, 10, 0).getTime(),
              end: new Date(2026, 11, 20, 10, 5).getTime(),
              title: `Fix <script>alert(1)</script> & <b>x</b> at /Users/me/secret/a.ts token ${token}`,
              prompts: 1,
              toolCalls: 1,
              filesChanged: 1,
              edited: 1,
              created: 0,
              byCommands: 0,
              commands: 0,
              areas: [],
              overlap: true,
              overlapsWith: [{ id: "s-2", agent: "codex" }],
            },
          ],
        },
      ],
    };
    const html = timelineHtml(evil, evil.root, { version: "1.0.0", home: "/Users/me", now: NOW });
    expect(html).not.toContain("<script");
    expect(html).not.toContain("</script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("Activity timeline in ~/proj/&lt;script&gt;alert(1)&lt;/script&gt;</h1>");
    expect(html).toContain("Fix &lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;b&gt;x&lt;/b&gt; at ~/secret/a.ts token");
    expect(html).toContain("<code>~/secret/&lt;img src=x&gt;.ts</code>");
    expect(html).not.toContain("/Users/me");
    expect(html).not.toContain(token);
    expect(html).not.toContain("ghp_");

    const md = timelineMarkdown(evil, evil.root, { version: "1.0.0", home: "/Users/me", now: NOW });
    expect(md).not.toContain("<script>");
    // Raw markup in Markdown stays only inside the Files touched inline-code spans.
    expect(md.split("\n").filter((line) => line.includes("<img"))).toEqual(["Files touched: `~/secret/<img src=x>.ts`, `tok-***.ts`"]);
    expect(md).toContain("# Activity timeline in \\~/proj/\\<script\\>alert(1)\\</script\\>");
    expect(md).toContain("Fix \\<script\\>alert(1)\\</script\\> & \\<b\\>x\\</b\\> at \\~/secret/a.ts token");
    expect(md).toContain("`~/secret/<img src=x>.ts`");
    expect(md).not.toContain("/Users/me");
    expect(md).not.toContain(token);
    expect(md).not.toContain("ghp_");
  });

  test("empty timeline and filters: the message goes in the file, no day sections", async () => {
    const empty = buildTimeline(REPO, [], { agent: "codex", days: 7 });
    const md = timelineMarkdown(empty, "repo", { version: "9.9.9", home: "/Users/me", now: NOW });
    expect(md).toContain("# Activity timeline in repo for Codex in the last 7 days\n");
    expect(md).toContain("\nNo agent sessions found for repo for Codex in the last 7 days.\n");
    expect(md).not.toContain("## ");
    expect(md).not.toContain("| Time |");
    expect(md).toContain("Made with `vibe-atlas timeline`");

    const html = timelineHtml(empty, "repo", { version: "9.9.9", home: "/Users/me", now: NOW });
    expect(html).toContain('<p class="empty">No agent sessions found for repo for Codex in the last 7 days.</p>');
    expect(html).not.toContain('id="h-day-0"');
    expect(html).not.toContain("<table>");

    const claude = buildTimeline(REPO, await rowsWithPaths(), { agent: "claude-code", files: true });
    const filtered = timelineHtml(claude, "repo", { home: "/Users/me", now: NOW });
    expect(filtered).toContain("<title>Activity timeline in repo for Claude Code</title>");
    expect(filtered).toContain("2 sessions over 2 days by 1 agent · 3 prompts · 2 files changed · 1 command · 0 overlapping sessions");
    expect(filtered).not.toContain("<td>Codex</td>");
    expect(filtered).not.toContain("<td>Claude Code</td><td class=\"num\">1</td><td class=\"num\">1</td><td class=\"num\">0</td><td>Claude Code</td>");
    expect(timelineMarkdown(claude, "repo", { home: "/Users/me", now: NOW })).toContain("| - |");
  });

  test("CLI flags: timeline --html / --md, conflicts, file-name examples and help", () => {
    expect(parseArgs(["timeline", "some/dir", "--days", "7", "--agent", "codex", "--html", "t.html"], {})).toMatchObject({
      command: "timeline", dir: "some/dir", days: 7, agent: "codex", htmlFile: "t.html", live: false,
    });
    expect(parseArgs(["timeline", "--md", "t.md"], {})).toMatchObject({ command: "timeline", mdFile: "t.md" });
    const jsonOnly = parseArgs(["timeline", "--json"], {});
    expect(jsonOnly).toMatchObject({ command: "timeline", json: true });
    expect(jsonOnly.htmlFile).toBeUndefined();
    expect(jsonOnly.mdFile).toBeUndefined();
    expect(() => parseArgs(["timeline", "--html", "a.html", "--md", "a.md"], {})).toThrow("give one of --html and --md, once.");
    expect(() => parseArgs(["timeline", "--html", "a.html", "--json"], {})).toThrow("--json, --html and --md each write the timeline; use one.");
    expect(() => parseArgs(["timeline", "--md", "a.md", "--json"], {})).toThrow("--json, --html and --md each write the timeline; use one.");
    expect(() => parseArgs(["timeline", "--html"], {})).toThrow("--html needs a file name, such as timeline.html.");
    expect(() => parseArgs(["timeline", "--md"], {})).toThrow("--md needs a file name, such as timeline.md.");
    expect(() => parseArgs(["digest", "some/dir", "--html"], {})).toThrow("--html needs a file name, such as digest.html.");
    expect(() => parseArgs(["stats", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report, search and timeline.");
    expect(HELP).toContain("vibe-atlas timeline [dir]");
    expect(HELP).toContain("(--days N, --agent ..., --json, --html <file>,");
    expect(HELP).toContain("--md <file>). --html writes one self-contained HTML file");
    expect(HELP).toContain("and the files touched that day; --md writes");
    expect(HELP).toContain("Markdown; --json prints the same data (one of the three)");
  });

  test("CLI: timeline --html and --md write the file; --json still prints the timeline", () => {
    const outHtml = path.join(tmp, "timeline-out.html");
    const outMd = path.join(tmp, "timeline-out.md");
    const note = execFileSync(process.execPath, [CLI, "timeline", REPO, "--html", outHtml], { env: CLI_ENV, encoding: "utf8" });
    expect(note).toContain(`Wrote ${outHtml}`);
    expect(note).toContain("one self-contained HTML file");
    expect(note).toContain("the activity timeline as");
    expect(note).toContain("tokens and keys masked");

    const json = JSON.parse(execFileSync(process.execPath, [CLI, "timeline", REPO, "--json"], { env: CLI_ENV, encoding: "utf8" }));
    expect(json).toMatchObject({ total: 3, overlapCount: 2 });
    expect(json.days[0].files).toBeUndefined();
    expect(json.days[0].sessions[0].files).toBeUndefined();
    const first = json.days[0].sessions[0];
    const second = json.days[0].sessions[1];
    const html = fs.readFileSync(outHtml, "utf8");
    expect(html).toContain("<title>Activity timeline in repo</title>");
    expect(html).toContain(`<h2 id="h-day-0">${localDay(first.start)} (2 sessions)</h2>`);
    expect(html).toContain(`<h2 id="h-day-1">${localDay(json.days[1].sessions[0].start)} (1 session)</h2>`);
    expect(html).toContain(`<tr><td>${rangeOf(first)}</td><td>Claude Code</td><td class="num">2</td><td class="num">1</td><td class="num">1</td><td>Codex</td><td>${escHtml(first.title)}</td></tr>`);
    expect(html).toContain(`<tr><td>${rangeOf(second)}</td><td>Codex</td><td class="num">1</td><td class="num">1</td><td class="num">0</td><td>Claude Code</td><td>${escHtml(second.title)}</td></tr>`);
    expect(html).toContain("<code>lib/x.ts</code>, <code>src/api/a.ts</code>");
    expect(html).toContain("<code>README.md</code>");
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("first prompt for the overlap test");
    expect(html).not.toContain("fix the codex thing");
    expect(html).not.toContain("npm test");

    const noteMd = execFileSync(process.execPath, [CLI, "timeline", REPO, "--md", outMd], { env: CLI_ENV, encoding: "utf8" });
    expect(noteMd).toContain(`Wrote ${outMd}`);
    expect(noteMd).toContain("as Markdown");
    const md = fs.readFileSync(outMd, "utf8");
    expect(md.startsWith("# Activity timeline in repo\n")).toBe(true);
    expect(md).toContain("| Time | Agent | Prompts | Files changed | Commands | Overlap | Title |");
    expect(md).toContain("Files touched: `lib/x.ts`, `src/api/a.ts`");
    expect(md).toContain("Files touched: `README.md`");
    expect(md).not.toContain("first prompt for the overlap test");
    expect(md).not.toContain("fix the codex thing");
    expect(md).not.toContain("npm test");

    const bad = spawnSync(process.execPath, [CLI, "timeline", REPO, "--html", path.join(tmp, "bad-timeline.html"), "--json"], { env: CLI_ENV, encoding: "utf8" });
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain("--json, --html and --md each write the timeline; use one.");
    expect(fs.existsSync(path.join(tmp, "bad-timeline.html"))).toBe(false);
  }, 30_000);

  test.skipIf(process.platform === "win32")("CLI: a <script> in a folder name and a file path is escaped in the written files", () => {
    const repo = path.join(tmp, "xss-<script>");
    const config = path.join(tmp, "xss-timeline-claude");
    const env = { ...process.env, CLAUDE_CONFIG_DIR: config, CODEX_HOME: path.join(tmp, "xss-timeline-codex"), HOME: EMPTY, TZ: "UTC" };
    fs.mkdirSync(repo, { recursive: true });
    const folder = path.join(config, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
    fs.mkdirSync(folder, { recursive: true });
    const sid = "dddd4444-xss";
    const lines = [
      JSON.stringify({ type: "user", cwd: repo, sessionId: sid, timestamp: "2026-12-22T10:00:00.000Z", message: { role: "user", content: "fix <script>alert(1)</script> login" } }),
      JSON.stringify({ cwd: repo, sessionId: sid, timestamp: "2026-12-22T10:01:00.000Z", type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t9", name: "Edit", input: { file_path: path.join(repo, "src/<img src=x>/login.ts") } }] } }),
      JSON.stringify({ cwd: repo, sessionId: sid, timestamp: "2026-12-22T10:01:00.000Z", type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t9", content: "ok" }] }, toolUseResult: { structuredPatch: [{ lines: ["+a", "-b"] }] } }),
    ];
    fs.writeFileSync(path.join(folder, `${sid}.jsonl`), lines.join("\n") + "\n");
    const outHtml = path.join(tmp, "xss-timeline.html");
    const outMd = path.join(tmp, "xss-timeline.md");
    execFileSync(process.execPath, [CLI, "timeline", repo, "--html", outHtml], { env, encoding: "utf8" });
    execFileSync(process.execPath, [CLI, "timeline", repo, "--md", outMd], { env, encoding: "utf8" });

    const html = fs.readFileSync(outHtml, "utf8");
    expect(html).toContain("Activity timeline in xss-&lt;script&gt;");
    expect(html).toContain("src/&lt;img src=x&gt;/login.ts");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toContain("fix <script>alert(1)</script> login");

    const md = fs.readFileSync(outMd, "utf8");
    expect(md).toContain("xss-\\<script\\>");
    expect(md).toContain("1 file edited in src/\\<img src=x\\>");
    // The title's area is escaped by mdCell; the file path stays raw only inside its code span.
    for (const line of md.split("\n")) if (line.includes("<img")) expect(line.includes("\\<img") || line === "Files touched: `src/<img src=x>/login.ts`").toBe(true);
    expect(md).toContain("Files touched: `src/<img src=x>/login.ts`");
    expect(md).not.toContain("fix <script>alert(1)</script> login");
  }, 30_000);
});
