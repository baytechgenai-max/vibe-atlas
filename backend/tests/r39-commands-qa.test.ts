/**
 * Round 40 adversarial QA of the round-39 commands: `timeline --html/--md`, `sessions --csv`,
 * `weekly`, `agent-report` and `compare-sessions`. Hostile inputs: empty and session-less
 * folders, malformed and huge transcripts, timezone / Sunday-Monday / month-year edges, CSV
 * fields with quotes, commas, newlines and unicode, HTML and Markdown escaping of markup and
 * backticks, missing or ambiguous ids, and flag validation. Every fixture lives in a temporary
 * HOME; no real agent config or session folder is read.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildTimeline, timelineHtml, timelineMarkdown } from "../src/activity-timeline.ts";
import { buildWeekly, weeklyHtml, weeklyMarkdown } from "../src/activity-weekly.ts";
import { parseArgs } from "../src/cli.ts";
import { mdCell, mdCode } from "../src/html-doc.ts";
import { pickSessionById, type SessionCandidate } from "../src/session-compare.ts";
import { csvField, csvRecord, sessionsCsv } from "../src/session-csv.ts";
import type { SessionList } from "../src/session-list.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-r39-qa-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A copy of the environment with every agent override removed and HOME/XDG/APPDATA on `home`. */
function isolatedEnv(home: string): Record<string, string> {
  const env: Record<string, string | undefined> = { ...process.env };
  const overrides =
    /^(VIBE_ATLAS_|CLAUDE_CONFIG_DIR$|CODEX_HOME$|INTERPRETER_HOME$|GEMINI_CLI_HOME$|QWEN_HOME$|QWEN_RUNTIME_DIR$|KIMI_SHARE_DIR$|CRUSH_|OPENHANDS_|OH_|PI_|JANUS_|OMP_PROFILE$|REASONIX_|FREEHAND_HOME$|CODEWHALE_HOME$|JCODE_HOME$|QODER_|QODERCN_|FACTORY_|DEVIN_SESSIONS_DIR$|CLINE_|COPILOT_HOME$|CONTINUE_GLOBAL_DIR$|GOOSE_PATH_ROOT$|FORGE_CONFIG$|FREEBUFF_CONFIG_DIR$|OPENCODE_CONFIG_DIR$|MIMOCODE_HOME$|KILO_CONFIG_DIR$|AIDER_CHAT_HISTORY_FILE$|VSCODE_PORTABLE$|FLATPAK_XDG_)/;
  for (const key of Object.keys(env)) if (overrides.test(key)) delete env[key];
  const root = path.parse(home).root;
  return {
    ...(env as Record<string, string>),
    HOME: home,
    USERPROFILE: home,
    HOMEDRIVE: root.replace(/[\\/]+$/, ""),
    HOMEPATH: home.slice(root.length),
    APPDATA: path.join(home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(home, "AppData", "Local"),
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
  };
}

// The CLI writes the home folder as ~, any user's (on Windows the temp dir is under one).
const HOME_DIR = os.homedir().replace(/[\\/]+$/, "");
const shown = (p: string) => (p === HOME_DIR ? "~" : p.startsWith(HOME_DIR + path.sep) ? "~" + p.slice(HOME_DIR.length) : p);

const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
function runCli(args: string[], opts: { env?: Record<string, string>; cwd?: string } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    env: opts.env ?? { ...isolatedEnv(path.join(tmp, "home-default")), TZ: "UTC" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    cwd: opts.cwd ?? tmp,
  });
}

function row(over: Partial<SessionRow> = {}): SessionRow {
  return {
    index: 1,
    id: "session-1",
    agent: "claude-code",
    start: Date.UTC(2026, 11, 15, 10, 0),
    end: Date.UTC(2026, 11, 15, 10, 5),
    modified: Date.UTC(2026, 11, 15, 10, 5),
    toolCalls: 1,
    subagents: 0,
    edited: 1,
    created: 0,
    outside: 0,
    added: 1,
    removed: 0,
    flags: 0,
    commands: 0,
    areas: [],
    title: "Work",
    titleFrom: "agent",
    ...over,
  };
}

// ---------------------------------------------------------------------------------------------
// Markdown: code spans with backticks, carriage returns

describe("Markdown escaping: backtick runs and stray CR (timeline, weekly)", () => {
  /** The backtick run an inline code span opens with. */
  const opener = (span: string): number => /^`+/.exec(span)?.[0].length ?? 0;

  test("mdCode picks a fence longer than every backtick run in the text", () => {
    expect(mdCode("src/a.ts")).toBe("`src/a.ts`");
    expect(mdCode("")).toBe("` `"); // an empty code span, not two stray backticks
    expect(mdCode("src/a`b.ts")).toBe("`` src/a`b.ts ``");
    const two = mdCode("src/``double`` `tick`.ts");
    expect(opener(two)).toBe(3);
    expect(two).toBe("``` src/``double`` `tick`.ts ```");
    // No run as long as the fence sits inside: a GFM code span closes at the first run of its own length.
    const inner = two.slice(opener(two), two.length - opener(two));
    expect(inner).not.toContain("`".repeat(opener(two)));
    const three = mdCode("echo '<script>alert(1)</script>' ```x```");
    expect(opener(three)).toBe(4);
    expect(three).toBe("```` echo '<script>alert(1)</script>' ```x``` ````");
    expect(mdCode("src/pipe|bar.ts")).toBe("`src/pipe\\|bar.ts`");
  });

  test("mdCell and mdCode collapse a lone carriage return too, not only LF", () => {
    expect(mdCell("proj\rCRname")).toBe("proj CRname");
    expect(mdCell("a\r\nb")).toBe("a b");
    expect(mdCode("a\rb")).toBe("`a b`");
  });

  test("timeline Markdown keeps a double-backtick file path in one code span", () => {
    const evil = "src/``double`` `tick` <img src=x onerror=alert(1)>.ts";
    const t = buildTimeline("/repo", [row({ files: [evil] })], { files: true, home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    const md = timelineMarkdown(t, "repo", { home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    const line = md.split("\n").find((l) => l.startsWith("Files touched:"))!;
    expect(line).toBe("Files touched: ``` src/``double`` `tick` <img src=x onerror=alert(1)>.ts ```");
  });

  test("weekly Markdown keeps a triple-backtick command example in one code span", () => {
    const rows = [row({ commandLines: ["echo '<script>alert(1)</script>' ```x```"], commands: 1 })];
    const w = buildWeekly("/repo", rows, { now: Date.UTC(2026, 11, 20), home: "/Users/me" });
    const md = weeklyMarkdown(w, "repo", { home: "/Users/me" });
    const line = md.split("\n").find((l) => l.startsWith("| 1 | echo |"))!;
    expect(line).toBe("| 1 | echo | 1 | 1 | ```` echo '<script>alert(1)</script>' ```x``` ```` |");
  });

  test("a folder name with a carriage return stays on one Markdown heading line", () => {
    const t = buildTimeline("/repo", [row()], { home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    const tmd = timelineMarkdown(t, "proj\rCRname", { home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    expect(tmd.startsWith("# Activity timeline in proj CRname\n")).toBe(true);
    expect(tmd).not.toContain("\r");
    const w = buildWeekly("/repo", [row()], { now: Date.UTC(2026, 11, 20), home: "/Users/me" });
    const wmd = weeklyMarkdown(w, "proj\rCRname", { home: "/Users/me" });
    expect(wmd.startsWith("# Weekly activity in proj CRname in the last 7 days\n")).toBe(true);
    expect(wmd).not.toContain("\r");
  });

  test("hostile filenames, titles and command examples stay escaped in HTML", () => {
    const evilTitle = `Fix <script>alert("x")</script> & 'q' at /Users/me/secret/a.ts token ghp_abcdefghijklmnopqrstuvwxyz0123456789`;
    const evilFile = `src/</td><script>alert(1)</script> & "q".ts`;
    const t = buildTimeline("/repo", [row({ title: evilTitle, files: [evilFile] })], { files: true, home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    const th = timelineHtml(t, `proj<script>&"'`, { version: "1.0.0", home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    expect(th).not.toMatch(/<script/i);
    expect(th).not.toContain("</td><script");
    expect(th).not.toContain("/Users/me");
    expect(th).not.toContain("ghp_");
    expect(th).toContain("<h1>Activity timeline in proj&lt;script&gt;&amp;&quot;&#39;</h1>");
    expect(th).toContain("src/&lt;/td&gt;&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;q&quot;.ts");
    expect(th).toContain("Fix &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39; at ~/secret/a.ts token");

    const w = buildWeekly("/repo", [row({ title: evilTitle, files: [evilFile], commandLines: [`echo '</td><script>alert(1)</script>' & "q"`], commands: 1 })], { now: Date.UTC(2026, 11, 20), home: "/Users/me" });
    const wh = weeklyHtml(w, `proj<script>&"'`, { version: "1.0.0", home: "/Users/me" });
    expect(wh).not.toMatch(/<script/i);
    expect(wh).not.toContain("</td><script");
    expect(wh).not.toContain("/Users/me");
    expect(wh).toContain("proj&lt;script&gt;&amp;&quot;&#39;");
    expect(wh).toContain("echo &#39;&lt;/td&gt;&lt;script&gt;alert(1)&lt;/script&gt;&#39; &amp; &quot;q&quot;");
  });
});

// ---------------------------------------------------------------------------------------------
// compare-sessions: folder validation and ambiguous ids

describe("compare-sessions: scratch folders and ids", () => {
  const home = path.join(tmp, "chome");
  const aRepo = path.join(tmp, "repo-a");
  const bRepo = path.join(tmp, "repo-b");
  const claude = path.join(home, ".claude");
  const codex = path.join(home, ".codex");
  const projA = path.join(claude, "projects", aRepo.replace(/[^A-Za-z0-9]/g, "-"));
  const projB = path.join(claude, "projects", bRepo.replace(/[^A-Za-z0-9]/g, "-"));
  for (const d of [aRepo, bRepo, projA, projB, path.join(aRepo, "sub"), codex]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(tmp, "not-a-folder.txt"), "hello\n");
  const env = { ...isolatedEnv(home), TZ: "UTC" };
  const now = Date.now();
  const lines = (id: string, cwd: string, minutesAgo: number) => [
    JSON.stringify({ type: "user", cwd, sessionId: id, timestamp: new Date(now - minutesAgo * 60_000).toISOString(), message: { role: "user", content: "hi" } }),
    JSON.stringify({ type: "custom-title", sessionId: id, customTitle: `Title ${id}` }),
  ];
  const write = (folder: string, id: string, cwd: string, minutesAgo: number) => {
    const file = path.join(folder, `${id}.jsonl`);
    fs.writeFileSync(file, lines(id, cwd, minutesAgo).join("\n") + "\n");
    const t = new Date(now - minutesAgo * 60_000);
    fs.utimesSync(file, t, t);
  };
  // Two sessions share one id in different folders; two more share a 6-character prefix.
  write(projA, "dup-0001", aRepo, 30);
  write(projB, "dup-0001", bRepo, 20);
  write(projA, "pref-aaa", aRepo, 15);
  write(projB, "pref-bbb", bRepo, 10);
  write(projA, "solo-0001", aRepo, 12);

  test("a missing --folder is reported as a missing folder, not as a session scan", () => {
    const missing = path.join(aRepo, "does-not-exist");
    const res = runCli(["compare-sessions", "solo-0001", "solo-0001", "--folder", missing], { env });
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toContain("Folder not found:");
    expect(res.stderr).toContain("compare-sessions");
    expect(res.stderr).not.toContain("Recaps read Claude Code");
    // A real subfolder of a folder with sessions still falls back to the nearest folder above.
    const sub = runCli(["compare-sessions", "solo-0001", "solo-0001", "--folder", path.join(aRepo, "sub")], { env });
    expect(sub.status).toBe(0);
    expect(sub.stderr).toContain("using the nearest folder above with sessions:");
  });

  test("a --folder that is a file is refused instead of walking up to its parent", () => {
    const res = runCli(["compare-sessions", "dup-0001", "solo-0001", "--folder", path.join(tmp, "not-a-folder.txt")], { env });
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toContain("Not a folder:");
    expect(res.stderr).not.toContain("using the nearest folder above");
    // The file sits in tmp, far from either repo: nothing was compared.
    expect(res.stderr).not.toContain("Comparing A and B");
  });

  test("an exact id in two folders says to pass --folder, and lists both folders", () => {
    const res = runCli(["compare-sessions", "dup-0001", "solo-0001"], { env });
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toContain('More than one session has the id "dup-0001" (session A)');
    expect(res.stderr).toContain("Pass --folder <dir>");
    expect(res.stderr).not.toContain("Use a longer id");
    expect(res.stderr).toContain("repo-a"); // each match names its folder
    expect(res.stderr).toContain("repo-b");
    // --folder picks the one in that folder.
    const picked = runCli(["compare-sessions", "dup-0001", "solo-0001", "--folder", aRepo, "--json"], { env });
    expect(picked.status).toBe(0);
    expect(JSON.parse(picked.stdout).a.folder).toBe(shown(aRepo));
  });

  test("an ambiguous prefix lists each match's folder so it can be told apart", () => {
    const res = runCli(["compare-sessions", "pref", "solo-0001"], { env });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('More than one session starts with "pref" (session A). Use a longer id or pass --folder <dir>:');
    expect(res.stderr).toContain("pref-aaa");
    expect(res.stderr).toContain("pref-bbb");
    expect(res.stderr).toContain("repo-a");
    expect(res.stderr).toContain("repo-b");
  });

  test("pickSessionById: duplicate ids never suggest a longer id; the unknown listing is unchanged", () => {
    const candidate = (id: string, root: string, modified = 0): SessionCandidate => ({ session: { id, file: `${root}/${id}.jsonl`, modified, agent: "claude-code" }, root });
    const dup = [candidate("same-id", "/Users/me/one", 2), candidate("same-id", "/Users/me/two", 1)];
    expect(() => pickSessionById(dup, "same-id", "A")).toThrow('More than one session has the id "same-id" (session A). Pass --folder <dir> to pick the folder:');
    expect(() => pickSessionById(dup, "same-id", "A")).not.toThrow("Use a longer id");
    // The home prefix of a match's folder is written ~, like every compare-sessions path.
    expect(() => pickSessionById(dup, "same-id", "A")).toThrow("  ~/one");
    expect(() => pickSessionById(dup, "same-id", "A")).toThrow("  ~/two");
    expect(() => pickSessionById([candidate("aaaa1111", "/Users/me/a")], "zzzz", "B")).toThrow(
      'No session matches "zzzz" (session B) on this machine. Check an id from vibe-atlas sessions or search, or pass --folder <dir>. Newest sessions:\n  aaaa1111  1970-01-01 00:00  Claude Code',
    );
  });
});

// ---------------------------------------------------------------------------------------------
// agent-report: --agent is not one of its flags

describe("agent-report flags", () => {
  test("--agent is refused as a flag for agent-report, not reported as a missing agent", () => {
    const flagError = "--agent applies only to recap, sessions, timeline, search, stats, heatmap, export, digest, files, report, file-history, commands, weekly and projects.";
    expect(() => parseArgs(["agent-report", "--agent", "codex"], {})).toThrow(flagError);
    expect(() => parseArgs(["agent-report", "--agent", "codex", "."], {})).toThrow(flagError);
    expect(() => parseArgs(["agent-report", "claude-code", "--agent", "codex"], {})).toThrow(flagError);
    // Without --agent, the positional agent is still required and the flag rules stay as they were.
    expect(() => parseArgs(["agent-report"], {})).toThrow("agent-report needs an agent: vibe-atlas agent-report <agent> [folder] [--days N] [--limit N] [--json].");
    expect(parseArgs(["agent-report", "Claude Code", "some/dir", "--days", "7", "--limit", "5", "--json"], {})).toMatchObject({
      command: "agent-report",
      agentReport: "Claude Code",
      dir: "some/dir",
      days: 7,
      limit: 5,
      json: true,
    });
  });
});

// ---------------------------------------------------------------------------------------------
// sessions --csv: hostile fields

describe("sessions --csv: hostile fields and CRLF", () => {
  /** A small RFC 4180 reader: quoted fields, doubled quotes, CRLF / LF record separators. */
  function parseCsv(text: string): string[][] {
    const records: string[][] = [];
    let record: string[] = [];
    let field = "";
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i]!;
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else quoted = false;
        } else field += c;
      } else if (c === '"') quoted = true;
      else if (c === ",") {
        record.push(field);
        field = "";
      } else if (c === "\r" && text[i + 1] === "\n") {
        record.push(field);
        records.push(record);
        record = [];
        field = "";
        i++;
      } else if (c === "\n") throw new Error("bare LF outside a quoted field");
      else field += c;
    }
    if (field !== "" || record.length > 0) throw new Error("record not terminated by CRLF");
    return records;
  }

  test("csvField and csvRecord quote quotes, commas, CR, LF and keep unicode", () => {
    expect(csvField('say "hi", twice')).toBe('"say ""hi"", twice"');
    expect(csvField("line1\nline2")).toBe('"line1\nline2"');
    expect(csvField("crlf\r\nend")).toBe('"crlf\r\nend"');
    expect(csvField("cr\rend")).toBe('"cr\rend"');
    expect(csvField("日本語, 😀, café")).toBe('"日本語, 😀, café"');
    expect(csvField("日本語 😀 café")).toBe("日本語 😀 café");
    expect(csvField(null)).toBe("");
    expect(csvField(undefined)).toBe("");
    expect(csvField(0)).toBe("0");
    expect(csvRecord(["a", 'b"c', "d,e", null, 3])).toBe('a,"b""c","d,e",,3');
  });

  test("sessionsCsv round-trips hostile titles, ids and unicode with CRLF after every record", () => {
    const list: SessionList = {
      root: "/repo",
      total: 2,
      ms: 0,
      rows: [
        row({ id: `we"ird,id\n日本_😀`, title: `Q: "x", y\nline two\r\nline three & <b> — café`, prompts: 0, edited: 2, byCommands: 1, commands: 3 }),
        row({ id: "plain", title: "plain title", prompts: undefined }),
      ],
    };
    const csv = sessionsCsv(list, { home: "/Users/me" });
    expect(csv.endsWith("\r\n")).toBe(true);
    const records = parseCsv(csv);
    expect(records).toHaveLength(3);
    expect(records[0]).toEqual(["id", "agent", "title", "started", "ended", "prompts", "files", "commands"]);
    // Fields stay as written, newlines (LF and CRLF) included, inside the quoted field.
    expect(records[1]!.slice(0, 3)).toEqual([`we"ird,id\n日本_😀`, "claude-code", `Q: "x", y\nline two\r\nline three & <b> — café`]);
    expect(records[1]!.slice(5)).toEqual(["0", "3", "3"]);
    expect(records[2]![5]).toBe("");
  });

  test("CLI: a hostile session id and title still parse as CSV; empty folder is the header alone", () => {
    const home = path.join(tmp, "csvhome");
    const repo = path.join(tmp, "csvrepo");
    const claude = path.join(home, ".claude");
    const proj = path.join(claude, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
    const emptyRepo = path.join(tmp, "csv-empty");
    for (const d of [repo, proj, emptyRepo, path.join(home, ".codex")]) fs.mkdirSync(d, { recursive: true });
    // Windows file names cannot hold a double quote; the quote and newline cases are unit-tested above.
    const id = `id,comma_日本_😀`;
    const now = Date.now();
    const file = path.join(proj, `${id}.jsonl`);
    fs.writeFileSync(
      file,
      [
        JSON.stringify({ type: "user", cwd: repo, sessionId: id, timestamp: new Date(now - 60_000).toISOString(), message: { role: "user", content: "hi" } }),
        JSON.stringify({ type: "assistant", cwd: repo, sessionId: id, timestamp: new Date(now - 50_000).toISOString(), message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "echo ok" } }] } }),
        JSON.stringify({ type: "user", cwd: repo, sessionId: id, timestamp: new Date(now - 40_000).toISOString(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] }, toolUseResult: {} }),
        JSON.stringify({ type: "custom-title", sessionId: id, customTitle: `Fix "a, b" & café 😀 \`tick\`` }),
      ].join("\n") + "\n",
    );
    fs.utimesSync(file, new Date(now - 30_000), new Date(now - 30_000));
    const env = { ...isolatedEnv(home), TZ: "UTC" };
    const res = runCli(["sessions", repo, "--csv"], { env });
    expect(res.status).toBe(0);
    const records = parseCsv(res.stdout);
    expect(records).toHaveLength(2);
    expect(records[1]![0]).toBe(id);
    expect(records[1]![2]).toBe(`Fix "a, b" & café 😀 \`tick\``);
    expect(records[1]!.slice(5)).toEqual(["1", "0", "1"]);
    const empty = runCli(["sessions", emptyRepo, "--csv"], { env });
    expect(empty.status).toBe(0);
    expect(empty.stdout).toBe("id,agent,title,started,ended,prompts,files,commands\r\n");
    expect(empty.stderr).toBe("");
  });
});

// ---------------------------------------------------------------------------------------------
// Timezones, Sunday/Monday and year boundaries

describe("weekly and timeline across timezones and year/Sunday-Monday edges", () => {
  const weeklyUrl = pathToFileURL(path.join(import.meta.dir, "..", "src", "activity-weekly.ts")).href;
  const timelineUrl = pathToFileURL(path.join(import.meta.dir, "..", "src", "activity-timeline.ts")).href;
  // Thursday 2026-12-31 23:50Z -> Friday 2027-01-01 00:10Z; Sunday 2027-01-03 23:50Z -> Monday
  // 00:10Z; Monday 2027-01-04 00:20Z -> 00:30Z. "now" is Monday 2027-01-04 12:00Z.
  const rows = [
    row({ id: "year-edge", start: Date.parse("2026-12-31T23:50:00Z"), end: Date.parse("2027-01-01T00:10:00Z"), modified: Date.parse("2027-01-01T00:10:00Z") }),
    row({ id: "sunday-night", start: Date.parse("2027-01-03T23:50:00Z"), end: Date.parse("2027-01-04T00:10:00Z"), modified: Date.parse("2027-01-04T00:10:00Z") }),
    row({ id: "monday-morning", start: Date.parse("2027-01-04T00:20:00Z"), end: Date.parse("2027-01-04T00:30:00Z"), modified: Date.parse("2027-01-04T00:30:00Z") }),
  ];
  const NOW = Date.parse("2027-01-04T12:00:00Z");

  function inTz(tz: string) {
    const code = `
      import { buildWeekly, localWeekday } from ${JSON.stringify(weeklyUrl)};
      import { buildTimeline, timeRange } from ${JSON.stringify(timelineUrl)};
      const rows = JSON.parse(process.env.ROWS);
      const now = Number(process.env.NOW);
      const w = buildWeekly("/repo", rows, { now, days: 7, home: "/Users/me" });
      const t = buildTimeline("/repo", rows, { now, days: 7, home: "/Users/me" });
      console.log(JSON.stringify({
        days: w.days.map((d) => ({ date: d.date, weekday: d.weekday, sessions: d.sessions })),
        busiestDay: w.highlights.busiestDay,
        busiestWeekday: w.highlights.busiestWeekday,
        busiestHour: w.highlights.busiestHour,
        timelineDays: t.days.map((d) => ({ date: d.date, ids: d.sessions.map((s) => s.id) })),
        ranges: Object.fromEntries(t.days.flatMap((d) => d.sessions).map((s) => [s.id, timeRange(s)])),
        weekdays: [localWeekday(new Date(2026, 11, 27, 12).getTime()), localWeekday(new Date(2026, 11, 28, 12).getTime())],
      }));`;
    const r = spawnSync(process.execPath, ["-e", code], { env: { ...process.env, TZ: tz, ROWS: JSON.stringify(rows), NOW: String(NOW) }, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`bun -e failed for ${tz}: ${r.stderr}`);
    return JSON.parse(r.stdout);
  }

  test("UTC: Thursday year-end, Sunday night and Monday morning land on three local days", () => {
    const r = inTz("UTC");
    expect(r.days).toEqual([
      { date: "2026-12-31", weekday: 3, sessions: 1 },
      { date: "2027-01-03", weekday: 6, sessions: 1 },
      { date: "2027-01-04", weekday: 0, sessions: 1 },
    ]);
    expect(r.busiestDay).toEqual({ date: "2026-12-31", sessions: 1 }); // ties: earliest date
    expect(r.busiestWeekday).toEqual({ weekday: 0, sessions: 1 }); // ties: earliest in the ISO week (Monday first)
    expect(r.busiestHour).toEqual({ hour: 23, sessions: 2 });
    expect(r.timelineDays).toEqual([
      { date: "2026-12-31", ids: ["year-edge"] },
      { date: "2027-01-03", ids: ["sunday-night"] },
      { date: "2027-01-04", ids: ["monday-morning"] },
    ]);
    expect(r.ranges["year-edge"]).toBe("23:50–01-01 00:10");
    expect(r.ranges["sunday-night"]).toBe("23:50–01-04 00:10");
    expect(r.weekdays).toEqual([6, 0]); // Sunday = 6, Monday = 0 (ISO order)
  });

  test.skipIf(process.platform === "win32")("Pacific/Kiritimati (+14): the UTC year-end and Sunday night are already the next day", () => {
    const r = inTz("Pacific/Kiritimati");
    expect(r.days).toEqual([
      { date: "2027-01-01", weekday: 4, sessions: 1 },
      { date: "2027-01-04", weekday: 0, sessions: 2 },
    ]);
    expect(r.busiestDay).toEqual({ date: "2027-01-04", sessions: 2 });
    expect(r.busiestWeekday).toEqual({ weekday: 0, sessions: 2 });
    expect(r.busiestHour).toEqual({ hour: 13, sessions: 2 });
    expect(r.timelineDays.map((d: { date: string }) => d.date)).toEqual(["2027-01-01", "2027-01-04"]);
    expect(r.ranges["year-edge"]).toBe("13:50–14:10");
    expect(r.ranges["sunday-night"]).toBe("13:50–14:10");
    expect(r.weekdays).toEqual([6, 0]);
  });

  // IANA zone names via TZ are not reliable on Windows; UTC runs there.
  test.skipIf(process.platform === "win32")("Pacific/Niue (-11) and America/Los_Angeles (-8): late UTC Sunday stays on Sunday", () => {
    const niue = inTz("Pacific/Niue");
    expect(niue.days).toEqual([
      { date: "2026-12-31", weekday: 3, sessions: 1 },
      { date: "2027-01-03", weekday: 6, sessions: 2 },
    ]);
    expect(niue.busiestDay).toEqual({ date: "2027-01-03", sessions: 2 });
    expect(niue.busiestWeekday).toEqual({ weekday: 6, sessions: 2 });
    expect(niue.busiestHour).toEqual({ hour: 12, sessions: 2 });
    expect(niue.ranges["sunday-night"]).toBe("12:50–13:10");
    const la = inTz("America/Los_Angeles");
    expect(la.days).toEqual([
      { date: "2026-12-31", weekday: 3, sessions: 1 },
      { date: "2027-01-03", weekday: 6, sessions: 2 },
    ]);
    expect(la.busiestWeekday).toEqual({ weekday: 6, sessions: 2 });
    expect(la.busiestHour).toEqual({ hour: 15, sessions: 2 });
    expect(la.ranges["year-edge"]).toBe("15:50–16:10");
  });
});

// ---------------------------------------------------------------------------------------------
// Malformed and large transcripts through the round-39 commands

describe("malformed and large transcripts survive timeline, weekly, CSV and agent-report", () => {
  test("garbage, binary, truncated and huge sessions are listed, counted and never break the output", () => {
    const home = path.join(tmp, "mhome");
    const repo = path.join(tmp, "mrepo");
    const claude = path.join(home, ".claude");
    const proj = path.join(claude, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
    for (const d of [repo, proj, path.join(home, ".codex")]) fs.mkdirSync(d, { recursive: true });
    const env = { ...isolatedEnv(home), TZ: "UTC" };
    const now = Date.now();
    const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
    const write = (id: string, lines: string[], minAgo: number) => {
      const file = path.join(proj, `${id}.jsonl`);
      fs.writeFileSync(file, lines.join("\n") + (lines.length ? "\n" : ""));
      const t = new Date(now - minAgo * 60_000);
      fs.utimesSync(file, t, t);
    };
    write("garbage-0001", ["not json {{{", "][[["], 90);
    write("empty-0001", [], 80);
    fs.writeFileSync(path.join(proj, "binary-0001.jsonl"), Buffer.from([0, 1, 2, 255, 254, 10, 123, 125, 10]));
    fs.utimesSync(path.join(proj, "binary-0001.jsonl"), new Date(now - 70 * 60_000), new Date(now - 70 * 60_000));
    write(
      "types-0001",
      [
        "null",
        "42",
        JSON.stringify({ type: "user", cwd: 42, sessionId: 7, timestamp: "nope", message: null }),
        JSON.stringify({ type: "assistant", timestamp: at(60), message: { content: [null, { type: "tool_use", id: 5, name: 7, input: null }, { type: "tool_use", id: "t", name: "Bash", input: { command: 123 } }] } }),
        JSON.stringify({ type: "user", timestamp: at(59), message: { content: [{ type: "tool_result", tool_use_id: "t", content: null }] }, toolUseResult: [null, "x"] }),
        JSON.stringify({ type: "custom-title", sessionId: "types-0001", customTitle: 42 }),
        JSON.stringify({ type: "ai-title", sessionId: "types-0001", aiTitle: "Types survivor" }),
      ],
      60,
    );
    write("trunc-0001", [JSON.stringify({ type: "user", cwd: repo, sessionId: "trunc-0001", timestamp: at(50), message: { role: "user", content: "hi" } }), '{"type":"assistant","timestamp":"' + at(49) + '","message":{"content":[{"type":"tool_use"'], 50);
    // A huge transcript: a 1.5 MB single line, a 100 KB command line and 400 tool calls.
    const huge: string[] = [JSON.stringify({ type: "user", cwd: repo, sessionId: "huge-0001", timestamp: at(40), message: { role: "user", content: "huge" } })];
    const id0 = "toolu_big";
    huge.push(JSON.stringify({ type: "assistant", cwd: repo, sessionId: "huge-0001", timestamp: at(39), message: { role: "assistant", content: [{ type: "tool_use", id: id0, name: "Read", input: { file_path: path.join(repo, "big.txt") } }] } }));
    huge.push(JSON.stringify({ type: "user", cwd: repo, sessionId: "huge-0001", timestamp: at(39), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id0, content: "ok" }] }, toolUseResult: { type: "text", file: { content: "A".repeat(1_500_000) } } }));
    for (let i = 0; i < 400; i++) {
      const tid = `toolu_${i}`;
      const t = at(39 - i * 0.005);
      huge.push(JSON.stringify({ type: "assistant", cwd: repo, sessionId: "huge-0001", timestamp: t, message: { role: "assistant", content: [{ type: "tool_use", id: tid, name: "Bash", input: { command: i === 0 ? `echo ${"b".repeat(100_000)}` : `npm run step-${i % 7}` } }] } }));
      huge.push(JSON.stringify({ type: "user", cwd: repo, sessionId: "huge-0001", timestamp: t, message: { role: "user", content: [{ type: "tool_result", tool_use_id: tid, content: "ok" }] }, toolUseResult: {} }));
    }
    huge.push(JSON.stringify({ type: "custom-title", sessionId: "huge-0001", customTitle: "Huge " + "Z".repeat(5000) }));
    write("huge-0001", huge, 39);

    // CSV: 6 records, hostile/garbage sessions included, parseable (no bare LF outside quotes).
    const csv = runCli(["sessions", repo, "--csv"], { env });
    expect(csv.status).toBe(0);
    expect(csv.stderr).toBe("");
    expect(csv.stdout.endsWith("\r\n")).toBe(true);
    const ids = csv.stdout.split("\r\n").slice(1, -1).map((line) => line.split(",")[0]);
    expect(ids).toHaveLength(6);
    expect(ids).toEqual(expect.arrayContaining(["garbage-0001", "empty-0001", "binary-0001", "types-0001", "trunc-0001", "huge-0001"]));
    const hugeLine = csv.stdout.split("\r\n").find((l) => l.startsWith("huge-0001,"))!;
    expect(hugeLine).toContain(",1,0,400"); // prompts, files, commands
    expect(hugeLine.length).toBeLessThan(400);

    // Timeline JSON, HTML and Markdown: six sessions, markup escaped, huge line truncated.
    const tl = runCli(["timeline", repo, "--json"], { env });
    expect(tl.status).toBe(0);
    const tj = JSON.parse(tl.stdout);
    expect(tj.total).toBe(6);
    expect(tj.days.flatMap((d: { sessions: { id: string }[] }) => d.sessions).map((s: { id: string }) => s.id)).toEqual(expect.arrayContaining(["garbage-0001", "huge-0001", "types-0001"]));
    const htmlFile = path.join(tmp, "m-timeline.html");
    const mdFile = path.join(tmp, "m-timeline.md");
    expect(runCli(["timeline", repo, "--html", htmlFile], { env }).status).toBe(0);
    expect(runCli(["timeline", repo, "--md", mdFile], { env }).status).toBe(0);
    expect(fs.readFileSync(htmlFile, "utf8")).not.toMatch(/<script/i);
    expect(fs.statSync(htmlFile).size).toBeLessThan(200_000);

    // Weekly and agent-report: the huge session's long command is cut, counts agree with the CSV.
    const wk = runCli(["weekly", repo, "--json"], { env });
    expect(wk.status).toBe(0);
    const wj = JSON.parse(wk.stdout);
    expect(wj.total).toBe(6);
    expect(wj.totals.commands).toBe(400);
    expect(wj.commandsTotal).toBe(400);
    for (const c of wj.topCommands) expect(c.example.length).toBeLessThanOrEqual(90);
    const whtml = path.join(tmp, "m-weekly.html");
    const wmd = path.join(tmp, "m-weekly.md");
    expect(runCli(["weekly", repo, "--html", whtml], { env }).status).toBe(0);
    expect(runCli(["weekly", repo, "--md", wmd], { env }).status).toBe(0);
    expect(fs.readFileSync(whtml, "utf8")).not.toMatch(/<script/i);
    expect(fs.readFileSync(wmd, "utf8").length).toBeLessThan(100_000);
    const ar = runCli(["agent-report", "claude-code", repo, "--json"], { env });
    expect(ar.status).toBe(0);
    const aj = JSON.parse(ar.stdout);
    expect(aj.sessions).toBe(6);
    expect(aj.commands).toBe(400);
    expect(aj.topCommands.reduce((n: number, c: { count: number }) => n + c.count, 0)).toBe(400);
    for (const c of aj.topCommands) expect(c.example.length).toBeLessThanOrEqual(90);

    // compare-sessions with two malformed sessions still compares (no start times, no crash).
    const cs = runCli(["compare-sessions", "garbage-0001", "trunc-0001", "--json"], { env });
    expect(cs.status).toBe(0);
    const cj = JSON.parse(cs.stdout);
    expect(cj.a.id).toBe("garbage-0001");
    expect(cj.overlaps.timeMs).toBeNull();
  }, 60_000);
});
