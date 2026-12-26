/**
 * Round 41 adversarial QA of the round-40 changes: the shared Markdown helpers (`mdCode`
 * fence/space padding, `mdCell` line-break collapse) and their use by `export --md`,
 * `compare-sessions --folder` validation and the nearest-folder fallback for a subfolder, and the
 * view's language-filter live-region announcement. Hostile inputs: backtick runs, pipes and
 * spaces at both ends of a path, CR/CRLF folder names, a transcript-path ref beside an id, and a
 * filter plus search query. Every fixture lives in a temporary HOME; no real agent folder is read.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { languageFilterAnnouncement } from "../../frontend/src/app/live-text.ts";
import { buildOverviewExport, buildSessionExport, exportMarkdownDoc } from "../src/export-doc.ts";
import { mdCode, mdCodeInline } from "../src/html-doc.ts";
import { buildTimeline, timelineMarkdown } from "../src/activity-timeline.ts";
import { buildWeekly, weeklyMarkdown } from "../src/activity-weekly.ts";
import { buildRecap, parseClaudeTranscript } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import type { SessionRow } from "../src/types.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-r40-qa-")));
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

const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
function runCli(args: string[], env: Record<string, string>): ReturnType<typeof spawnSync> {
  return spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], cwd: tmp });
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
// mdCode: GFM code spans and the padding rule

/**
 * The text a CommonMark/GFM renderer shows for one inline code span: the fence is the opening run
 * of backticks (the closing run is the next run of the same length), and when the content begins
 * and ends with a space and is not all spaces, one space is removed from each end.
 */
function codeSpanText(span: string): string {
  const open = /^`+/.exec(span)![0];
  const close = span.lastIndexOf(open);
  let content = span.slice(open.length, close);
  if (content.startsWith(" ") && content.endsWith(" ") && /[^ ]/.test(content)) content = content.slice(1, -1);
  return content;
}

describe("mdCode padding: a code span that begins and ends with a space keeps it", () => {
  const collapsed = (text: string) => text.replace(/\s*[\r\n]+\s*/g, " ");

  test("one space is padded when the text starts and ends with a space, so GFM's strip leaves the text intact", () => {
    expect(mdCode(" a ")).toBe("`  a  `");
    expect(mdCode("  a  ")).toBe("`   a   `");
    expect(mdCode(" a b ")).toBe("`  a b  `");
    // A space on one side only is kept as written: GFM strips only when both ends are spaces.
    expect(mdCode(" a")).toBe("` a`");
    expect(mdCode("a ")).toBe("`a `");
    // Text of spaces only is never stripped, so it needs no padding.
    expect(mdCode(" ")).toBe("` `");
    expect(mdCode("  ")).toBe("`  `");
    // A collapsed newline at each end leaves a leading and a trailing space too.
    expect(mdCode("\nfoo\n")).toBe("`  foo  `");
    expect(codeSpanText(mdCode("\nfoo\n"))).toBe(" foo ");
  });

  test("a tab, NBSP or ideographic space between the edge spaces is content: GFM still strips the U+0020 edges, so it pads", () => {
    // GFM's "not all spaces" test is about U+0020 only. A tab/NBSP/ideographic space is not one,
    // so "` \t `" loses its edge spaces when rendered unless the span is padded.
    for (const text of [" \t ", " \u00a0 ", " \u3000 ", " \ufeff ", " \t| "]) {
      expect(codeSpanText(mdCodeInline(text)), JSON.stringify(text)).toBe(text);
      expect(codeSpanText(mdCode(text)), JSON.stringify(text)).toBe(text.replace(/\|/g, "\\|"));
    }
    expect(mdCode(" \t ")).toBe("`  \t  `");
    expect(mdCodeInline(" \u00a0 ")).toBe("`  \u00a0  `");
    // Still no padding when the content is all U+0020 spaces: GFM leaves those alone.
    expect(mdCode("   ")).toBe("`   `");
    expect(mdCodeInline("  ")).toBe("`  `");
  });

  test("GFM's code-span rule gives back every hostile text unchanged", () => {
    const samples = [" a ", "  a  ", " a", "a ", " ", "  ", "`", "``", " a` ", " `a` ", "src/a`b.ts", "src/``double`` `tick`.ts", "```", "x", "\n a \n"];
    for (const text of samples) {
      const span = mdCode(text);
      const content = codeSpanText(span);
      expect(content, JSON.stringify(text)).toBe(collapsed(text));
      // No run as long as the fence sits inside: the span cannot close early.
      const fence = /^`+/.exec(span)![0];
      expect(content.includes(fence), JSON.stringify(text)).toBe(false);
    }
  });
});

describe("timeline --md and weekly --md: hostile paths and folder names", () => {
  test("a file path that starts and ends with a space stays one code span with its spaces", () => {
    const spaced = " a ";
    const t = buildTimeline("/repo", [row({ files: [spaced] })], { files: true, home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    const tmd = timelineMarkdown(t, "repo", { home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    const touched = tmd.split("\n").find((l) => l.startsWith("Files touched:"))!;
    expect(touched).toBe("Files touched: `  a  `");
    const w = buildWeekly("/repo", [row({ files: [spaced] })], { now: Date.UTC(2026, 11, 20), home: "/Users/me" });
    const wmd = weeklyMarkdown(w, "repo", { home: "/Users/me" });
    const line = wmd.split("\n").find((l) => l.includes("`  a  `"))!;
    expect(line).toMatch(/^\| 1 \| Claude Code \| `  a  ` \|$/);
  });

  test("a pipe is escaped only in a table cell: outside a table the backslash would show in the code span", () => {
    const piped = "src/pi|pe.ts";
    expect(mdCode(piped)).toBe("`src/pi\\|pe.ts`"); // a table cell: GFM unescapes the pipe
    expect(mdCodeInline(piped)).toBe("`src/pi|pe.ts`"); // a paragraph or bullet: no escape
    expect(mdCodeInline(" a ")).toBe("`  a  `");
    expect(mdCodeInline("")).toBe("` `");
    const t = buildTimeline("/repo", [row({ files: [piped] })], { files: true, home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    const tmd = timelineMarkdown(t, "repo", { home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    expect(tmd.split("\n").find((l) => l.startsWith("Files touched:"))).toBe("Files touched: `src/pi|pe.ts`");
    // Weekly lists files in a table, where the pipe must be escaped for the cell to survive.
    const w = buildWeekly("/repo", [row({ files: [piped] })], { now: Date.UTC(2026, 11, 20), home: "/Users/me" });
    const wmd = weeklyMarkdown(w, "repo", { home: "/Users/me" });
    expect(wmd.split("\n").find((l) => l.includes("pi"))).toBe("| 1 | Claude Code | `src/pi\\|pe.ts` |");
  });

  test("a long backtick run in a file path and in a command example gets a longer fence in both documents", () => {
    const file = "src/```three``` `one` ``two``.ts";
    const command = "echo `````five````` '`'";
    const t = buildTimeline("/repo", [row({ files: [file] })], { files: true, home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    const tmd = timelineMarkdown(t, "repo", { home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    const touched = tmd.split("\n").find((l) => l.startsWith("Files touched:"))!;
    expect(touched).toBe(`Files touched: ` + "````" + ` ${file} ` + "````");
    expect(codeSpanText(touched.slice("Files touched: ".length))).toBe(file);
    const w = buildWeekly("/repo", [row({ commands: 1, commandLines: [command] })], { now: Date.UTC(2026, 11, 20), home: "/Users/me" });
    const wmd = weeklyMarkdown(w, "repo", { home: "/Users/me" });
    const cmdLine = wmd.split("\n").find((l) => l.startsWith("| 1 | echo |"))!;
    expect(cmdLine).toContain("`````` echo `````five````` '`' ``````");
    expect(codeSpanText("`````` echo `````five````` '`' ``````")).toBe(command);
  });

  test("CR and CRLF in a folder name stay on one heading line in both documents", () => {
    const t = buildTimeline("/repo", [row()], { home: "/Users/me", now: Date.UTC(2026, 11, 20) });
    const w = buildWeekly("/repo", [row()], { now: Date.UTC(2026, 11, 20), home: "/Users/me" });
    for (const [folderName, want] of [["proj\r\nCRLF", "proj CRLF"], ["proj\rmac", "proj mac"], ["proj\nlf", "proj lf"]]) {
      const tmd = timelineMarkdown(t, folderName, { home: "/Users/me", now: Date.UTC(2026, 11, 20) });
      expect(tmd.startsWith(`# Activity timeline in ${want}\n`), JSON.stringify(folderName)).toBe(true);
      expect(tmd).not.toContain("\r");
      expect(tmd.split("\n").filter((l) => l.startsWith("# "))).toHaveLength(1);
      const wmd = weeklyMarkdown(w, folderName, { home: "/Users/me" });
      expect(wmd.startsWith(`# Weekly activity in ${want} in the last 7 days\n`), JSON.stringify(folderName)).toBe(true);
      expect(wmd).not.toContain("\r");
      expect(wmd.split("\n").filter((l) => l.startsWith("# "))).toHaveLength(1);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// export --md uses the same hardened helpers as timeline/weekly

describe("export --md: the same Markdown helpers as timeline and weekly", () => {
  test("a hostile edited file path is fenced past its longest backtick run", () => {
    const ROOT = "/Users/me/code/my-repo";
    const evil = "src/``double`` `tick` <img src=x>.ts";
    const pipedEnv = "my|dir/.env";
    const at = "2026-12-18T09:01:00.000Z";
    const edit = (id: string, relative: string, timestamp: string) => [
      JSON.stringify({ type: "assistant", cwd: ROOT, sessionId: "feed1234-5678", timestamp, message: { role: "assistant", content: [{ type: "tool_use", id, name: "Edit", input: { file_path: `${ROOT}/${relative}`, old_string: "a", new_string: "b" } }] } }),
      JSON.stringify({ type: "user", cwd: ROOT, sessionId: "feed1234-5678", timestamp, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult: { structuredPatch: [{ lines: ["+b", "-a"] }] } }),
    ];
    const text = [
      JSON.stringify({ type: "user", cwd: ROOT, sessionId: "feed1234-5678", timestamp: "2026-12-18T09:00:00.000Z", message: { role: "user", content: "hi" } }),
      ...edit("toolu_r41_1", evil, at),
      ...edit("toolu_r41_2", pipedEnv, "2026-12-18T09:02:00.000Z"),
    ].join("\n");
    const recap = buildRecap(parseClaudeTranscript(text, ROOT), [ROOT]);
    recap.review = reviewOf(recap);
    const doc = buildSessionExport(recap, { home: "/Users/me", now: Date.parse("2026-12-24T00:00:00Z") });
    expect(doc.edited.map((f) => f.path)).toContain(evil);
    expect(doc.worthALook).toContainEqual({ kind: "file", path: pipedEnv, reason: "environment / secrets file" });
    const md = exportMarkdownDoc(doc, { version: "0.1.0" });
    const line = md.split("\n").find((l) => l.startsWith("| ``` "))!;
    expect(line).toBe(`| \`\`\` ${evil} \`\`\` | 1 | 1 |  |`);
    expect(codeSpanText("```" + ` ${evil} ` + "```")).toBe(evil);
    // The old two-backtick fence let the inner `` run close the span and left <img …> as raw Markdown.
    expect(md).not.toContain("| `` src/``double`` `tick` <img src=x>.ts `` |");
    // A flagged file in a bullet is outside a table: its pipe is not escaped (no visible backslash).
    expect(md.split("\n").find((l) => l.startsWith("- `my"))).toBe(`- \`${pipedEnv}\` (environment / secrets file)`);
    expect(md).not.toContain("- `my\\|dir");
    // The tables keep the pipe escaped for GFM's cell splitter.
    expect(md).toContain(`| \`my\\|dir/.env\` | 1 | 1 |`);
  });

  test("a lone CR in the folder name stays on the overview heading line", () => {
    const root = "/tmp/repo\rCRname";
    const empty = buildOverviewExport({
      root,
      rows: [],
      stats: { root, agent: "auto", windowDays: null, total: 0, agents: [], totals: { sessions: 0, prompts: null, filesChanged: 0, commands: 0, activeDays: 0, firstActivity: null, lastActivity: null, averageSessionLengthMs: null, totalSessionMs: 0 }, busiestAgent: null, ms: 0 },
      now: 0,
    });
    const md = exportMarkdownDoc(empty);
    expect(md.startsWith("# Activity overview in repo CRname\n")).toBe(true);
    expect(md).not.toContain("\r");
    expect(md.split("\n").filter((l) => l.startsWith("# "))).toHaveLength(1);
    expect(md).toContain("No agent sessions found for repo CRname.");
  });
});

// ---------------------------------------------------------------------------------------------
// compare-sessions --folder: a subfolder, and a transcript path beside an id

describe("compare-sessions --folder: subfolder fallback", () => {
  const home = path.join(tmp, "chome");
  const repo = path.join(tmp, "repo-c");
  const proj = path.join(home, ".claude", "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
  for (const d of [repo, proj, path.join(repo, "sub"), path.join(home, ".codex")]) fs.mkdirSync(d, { recursive: true });
  const env = { ...isolatedEnv(home), TZ: "UTC" };
  const now = Date.now();
  const write = (id: string, minutesAgo: number) => {
    const file = path.join(proj, `${id}.jsonl`);
    const at = (m: number) => new Date(now - m * 60_000).toISOString();
    fs.writeFileSync(
      file,
      [
        JSON.stringify({ type: "user", cwd: repo, sessionId: id, timestamp: at(minutesAgo), message: { role: "user", content: "hi" } }),
        JSON.stringify({ type: "custom-title", sessionId: id, customTitle: `Title ${id}` }),
      ].join("\n") + "\n",
    );
    const t = new Date(now - minutesAgo * 60_000);
    fs.utimesSync(file, t, t);
    return file;
  };
  const fileA = write("solo-0001", 20);
  const fileB = write("solo-0002", 10);

  test("a transcript path for A and an id for B in a subfolder still walk up to the folder with sessions", () => {
    const res = runCli(["compare-sessions", fileA, "solo-0002", "--folder", path.join(repo, "sub"), "--json"], env);
    expect(res.status, String(res.stderr)).toBe(0);
    expect(res.stderr).toContain("No session was started in sub; using the nearest folder above with sessions:");
    expect(res.stderr).toContain(repo);
    const out = JSON.parse(String(res.stdout));
    expect(out.a.id).toBe("solo-0001");
    expect(out.b.id).toBe("solo-0002");
    // The id on the other side of the pair works the same way.
    const swapped = runCli(["compare-sessions", "solo-0001", fileB, "--folder", path.join(repo, "sub"), "--json"], env);
    expect(swapped.status, String(swapped.stderr)).toBe(0);
    expect(swapped.stderr).toContain("using the nearest folder above with sessions:");
    expect(JSON.parse(String(swapped.stdout)).b.id).toBe("solo-0002");
  }, 30_000);

  test("two transcript paths need no fallback: the subfolder is not walked up", () => {
    const res = runCli(["compare-sessions", fileA, fileB, "--folder", path.join(repo, "sub"), "--json"], env);
    expect(res.status, String(res.stderr)).toBe(0);
    expect(res.stderr).toBe("");
    expect(JSON.parse(String(res.stdout)).a.id).toBe("solo-0001");
  }, 30_000);
});

// ---------------------------------------------------------------------------------------------
// The language chip's live-region announcement with a search query still active

describe("language filter announcement: what is left on screen", () => {
  test("with no search query the round-40 wording is unchanged", () => {
    expect(languageFilterAnnouncement(null, "", 12)).toBe("Showing all files.");
    expect(languageFilterAnnouncement("Python", "", 1)).toBe("Showing only Python: 1 file matches.");
    expect(languageFilterAnnouncement("Python", "", 0)).toBe("Showing only Python: no files match.");
    expect(languageFilterAnnouncement("Python", "", 1234)).toBe("Showing only Python: 1,234 files match.");
    expect(languageFilterAnnouncement(null, "   ", 12)).toBe("Showing all files.");
  });

  test("an active search query is named, not announced as all files", () => {
    expect(languageFilterAnnouncement(null, "compaction", 3)).toBe('Showing files matching "compaction": 3 files match.');
    expect(languageFilterAnnouncement(null, "compaction", 1)).toBe('Showing files matching "compaction": 1 file matches.');
    expect(languageFilterAnnouncement(null, " nope ", 0)).toBe('Showing files matching "nope": no files match.');
    expect(languageFilterAnnouncement("TypeScript", "compaction", 2)).toBe('Showing only TypeScript matching "compaction": 2 files match.');
    expect(languageFilterAnnouncement("TypeScript", "compaction", 0)).toBe('Showing only TypeScript matching "compaction": no files match.');
  });
});
