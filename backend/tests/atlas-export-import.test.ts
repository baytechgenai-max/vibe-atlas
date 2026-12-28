/**
 * Cross-format export/import: `compare-sessions --md/--html` (a session comparison as Markdown
 * or one self-contained HTML page, rendered from the same object `--json` prints) and
 * `vibe-atlas import <file.json>` (a saved JSON export — a session comparison or an export
 * document — read back, checked and rendered again as Markdown or HTML).
 * Every fixture lives in a temporary HOME; no real agent config or session folder is read.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { parseAtlasExport, importHtml, importMarkdown } from "../src/export-import.ts";
import { buildSessionsComparison, compareHtml, compareMarkdown, compareSides, type CompareSide, type SessionsComparison } from "../src/session-compare.ts";
import { VERSION } from "../src/version.ts";

/** The hash a strict CSP needs for the one inline stylesheet of an HTML document. */
function styleHash(html: string): string {
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
  return `'sha256-${createHash("sha256").update(style, "utf8").digest("base64")}'`;
}

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-export-import-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const HOME = path.join(tmp, "home");
const REPO = path.join(tmp, "repo");
const OTHER = path.join(tmp, "other");
const NONE = path.join(tmp, "none");
for (const dir of [HOME, REPO, OTHER, NONE]) fs.mkdirSync(dir, { recursive: true });
// The CLI writes the home folder as ~, any user's (on Windows the temp dir is under one).
const HOME_DIR = os.homedir().replace(/[\\/]+$/, "");
const shown = (p: string) => (p === HOME_DIR ? "~" : p.startsWith(HOME_DIR + path.sep) ? "~" + p.slice(HOME_DIR.length) : p);

/** A copy of the environment with every agent override removed and HOME/XDG/APPDATA on `home`. */
function isolatedEnv(home: string): Record<string, string> {
  const env: Record<string, string | undefined> = { ...process.env };
  const overrides =
    /^(VIBE_ATLAS_|CLAUDE_CONFIG_DIR$|CODEX_HOME$|INTERPRETER_HOME$|GEMINI_CLI_HOME$|QWEN_HOME$|QWEN_RUNTIME_DIR$|KIMI_SHARE_DIR$|CRUSH_|OPENHANDS_|OH_|PI_|JANUS_|OMP_PROFILE$|REASONIX_|FREEHAND_HOME$|CODEWHALE_HOME$|JCODE_HOME$|QODER_|QODERCN_|FACTORY_|DEVIN_SESSIONS_DIR$|CLINE_|COPILOT_HOME$|CONTINUE_GLOBAL_DIR$|GOOSE_PATH_ROOT$|FORGE_CONFIG$|FREEBUFF_CONFIG_DIR$|OPENCODE_CONFIG_DIR$|MIMOCODE_HOME$|KILO_CONFIG_DIR$|AIDER_CHAT_HISTORY_FILE$|VSCODE_PORTABLE$|FLATPAK_XDG_|ANUS_HOME$)/;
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

const ENV = { ...isolatedEnv(HOME), TZ: "UTC" };
const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
function runCli(args: string[], opts: { cwd?: string } = {}): string {
  return execFileSync(process.execPath, [CLI, ...args], { env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], cwd: opts.cwd ?? tmp });
}
function runCliFail(args: string[], opts: { cwd?: string } = {}): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI, ...args], { env: ENV, encoding: "utf8", cwd: opts.cwd ?? tmp });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}
/** The footer's date ("on 2026-12-28") can differ only across a UTC midnight between two runs. */
const normalizeDates = (text: string) => text.replace(/ on \d{4}-\d{2}-\d{2}\./g, " on DATE.");

// ---------------------------------------------------------------------------------------------
// Unit fixtures: a comparison built directly, no machine involved.

function side(overrides: Partial<CompareSide> = {}): CompareSide {
  return {
    id: "aaaa1111-0000-0000-0000-000000000000",
    agent: "claude-code",
    title: "Add the parser",
    folder: "/home/dev/repo",
    start: null,
    end: null,
    prompts: 1,
    edited: [],
    byCommands: [],
    commands: 0,
    commandList: [],
    riskyCommands: [],
    ...overrides,
  };
}

const BASE = Date.UTC(2026, 0, 1, 10, 0, 0);
function sampleComparison(): SessionsComparison {
  const a = side({
    edited: ["src/a.ts", "src/shared.ts"],
    byCommands: ["cmd-a.txt", "cmd-both.txt"],
    commands: 3,
    commandList: ["npm test", "echo API_KEY=supersecretvalue123", "rm -rf build"],
    riskyCommands: [{ command: "rm -rf build", reason: "deletes recursively" }],
    prompts: 2,
    start: BASE,
    end: BASE + 10 * 60_000,
  });
  const b = side({
    id: "bbbb2222-0000-0000-0000-000000000000",
    agent: "codex",
    title: "Finish the parser",
    edited: ["src/b.ts", "src/shared.ts"],
    byCommands: ["cmd-b.txt", "cmd-both.txt"],
    commands: 2,
    commandList: ["npm test", "npm run lint"],
    prompts: 1,
    start: BASE + 5 * 60_000,
    end: BASE + 15 * 60_000,
  });
  return buildSessionsComparison(compareSides(a, b));
}

describe("compare-sessions --md: the comparison as Markdown", () => {
  test("both sessions, their lists, the differences and the overlaps", () => {
    const md = compareMarkdown(sampleComparison(), { version: "1.2.3", now: Date.UTC(2026, 11, 28, 12), home: "/home/dev" });
    expect(md.startsWith("# Comparing A and B\n\nClaude Code session `aaaa1111` (A) vs Codex session `bbbb2222` (B)\n\n")).toBe(true);
    expect(md).toContain("## A: Claude Code session aaaa1111\n\n- **Title:** Add the parser\n- **Folder:** `~/repo`\n");
    expect(md).toMatch(/^- \*\*Time:\*\* \d{4}-\d{2}-\d{2} \d{2}:\d{2}–\d{2}:\d{2} \(10 min\)$/m);
    expect(md).toContain(
      "- **Prompts:** 2\n- **Files edited:** 2\n  - `src/a.ts`\n  - `src/shared.ts`\n- **Files changed by commands:** 2\n  - `cmd-a.txt`\n  - `cmd-both.txt`\n- **Commands run:** 3\n- **Risky commands:** 1\n  - `rm -rf build` (deletes recursively)\n\n## B: Codex session bbbb2222",
    );
    expect(md).toContain("## B: Codex session bbbb2222\n\n- **Title:** Finish the parser\n- **Folder:** `~/repo`\n");
    expect(md).toContain("## Differences\n\n### Files edited only in A (1)\n\n- `src/a.ts`\n\n### Files edited only in B (1)\n\n- `src/b.ts`\n\n### Files edited in both (1)\n\n- `src/shared.ts`\n");
    expect(md).toContain("### Files changed by commands only in A (1)\n\n- `cmd-a.txt`\n\n### Files changed by commands only in B (1)\n\n- `cmd-b.txt`\n\n### Files changed by commands in both (1)\n\n- `cmd-both.txt`\n");
    expect(md).toContain("### Commands only in A (2)\n\n- `echo API_KEY=***`\n- `rm -rf build`\n\n### Commands only in B (1)\n\n- `npm run lint`\n");
    expect(md).toContain("- **Prompts:** 2 in A, 1 in B (A has 1 more)\n- **Continuation:** no (different agent)\n");
    expect(md).toContain("## Overlaps\n\n### Files edited in both (1)\n\n- `src/shared.ts`\n\n### Files changed by commands in both (1)\n\n- `cmd-both.txt`\n\n### Commands in both (1)\n\n- `npm test`\n");
    expect(md).toMatch(/^- \*\*Time:\*\* 5 min overlapping \(both running \d{4}-\d{2}-\d{2} \d{2}:\d{2}–\d{2}:\d{2}\)$/m);
    expect(md).toContain("Files edited = files the agent's edit tools changed in the folder; files changed by commands = files git saw change during the session that no edit tool touched.");
    expect(md).toContain("Commands are secrets-masked and shortened to 90 characters; prompt text and tool outputs are never shown.");
    expect(md).toContain("Overlaps = what both sessions share: files edited in both, files changed by commands in both, masked commands both ran, and the time both were running.");
    expect(md).toContain("Made with `vibe-atlas compare-sessions` 1.2.3 on 2026-12-28. Paths, counts and masked commands only: no prompt text, tool outputs or file contents; secrets masked; the home folder written `~`.");
    expect(md.endsWith("`~`.\n")).toBe(true);
  });

  test("masks secrets in titles, folders, paths and commands even when the object holds them raw", () => {
    const a = side({
      title: "rotate ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      folder: "/home/dev/api-TOKEN=topsecret12345",
      edited: ["src/ghp_abcdefghijklmnopqrstuvwxyz0123456789.ts"],
      commandList: ['curl -H "Authorization: Bearer abcdefgh1234567890" https://example.invalid/x'],
      riskyCommands: [{ command: 'curl -H "Authorization: Bearer abcdefgh1234567890" https://example.invalid/x', reason: "pipes a download into a shell" }],
    });
    const result = buildSessionsComparison(compareSides(a, side({ id: "bbbb2222" })));
    const md = compareMarkdown(result, { now: 0, home: "/home/dev" });
    for (const secret of ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", "topsecret12345", "abcdefgh1234567890"]) expect(md).not.toContain(secret);
    // Markdown escapes the asterisks in free text: they render as ***.
    expect(md).toContain("rotate \\*\\*\\*");
    expect(md).toContain("api-TOKEN=***");
    expect(md).toContain("`src/***.ts`");
    expect(md).toContain("Authorization: *** ***");
  });

  test("no differences, no overlap and unknown times are worded plainly; empty lists show 0 and no empty bullets", () => {
    const same = buildSessionsComparison(compareSides(side({ start: BASE, end: BASE + 1000 }), side({ start: BASE, end: BASE + 1000 })));
    const md = compareMarkdown(same, { now: 0, home: "/home/dev" });
    expect(md).toContain("## Differences\n\nNo differences: the same files edited, files changed by commands, commands and prompt count.\n\n- **Prompts:** 1 in A, 1 in B (same)\n- **Continuation:** no (the same session)\n");
    expect(md).not.toContain("### Files edited only in A");
    expect(md).toContain("- **Files edited:** 0\n- **Files changed by commands:** 0\n- **Commands run:** 0\n- **Risky commands:** 0\n");
    expect(md).toContain("### Files edited in both (0)\n\n### Files changed by commands in both (0)\n\n### Commands in both (0)\n\n- **Time:**");
    const early = side({ start: 1000, end: 2000 });
    const late = side({ id: "bbbb2222", start: 3000, end: 4000 });
    expect(compareMarkdown(buildSessionsComparison(compareSides(early, late)), { now: 0 })).toContain("**Time:** none (the sessions' times do not overlap)");
    expect(compareMarkdown(buildSessionsComparison(compareSides(side({ start: null, end: null }), late)), { now: 0 })).toContain("**Time:** not known (a session has no start time)");
    // A plain `compare` result (no overlaps) has no Overlaps section.
    const plain = compareMarkdown(compareSides(early, late), { now: 0 });
    expect(plain).not.toContain("## Overlaps");
    expect(plain).toContain("- **Prompts:** 1 in A, 1 in B (same)");
  });

  test("by commands not counted: the row says so and the note is in the notes", () => {
    const a = side({ byCommandsNote: "this folder is not a git repository.", start: 1000, end: 2000 });
    const md = compareMarkdown(compareSides(a, side({ id: "bbbb2222", start: 1000, end: 2000 })), { now: 0 });
    expect(md).toContain("- **Files changed by commands:** not counted\n");
    expect(md).toContain("Files changed by commands were not counted for A: this folder is not a git repository.");
    expect(md).not.toContain("Files changed by commands were not counted for B");
  });

  test("Markdown escaping: paths and commands with markup stay on one bullet as code", () => {
    const a = side({
      title: "Fix *stars* and _underscores_ <tag>",
      edited: ["src/`odd`|name.ts", "src/a*b.ts"],
      commandList: ["echo `<tag>` && rm -rf x"],
      riskyCommands: [{ command: "rm -rf `x`", reason: "deletes recursively (wide)" }],
      start: 1000,
      end: 2000,
    });
    const md = compareMarkdown(compareSides(a, side({ id: "bbbb2222", start: 1000, end: 2000 })), { now: 0 });
    // Free text is escaped; code spans get a longer fence when the text holds backticks.
    expect(md).toContain("- **Title:** Fix \\*stars\\* and \\_underscores\\_ \\<tag\\>");
    expect(md).toContain("  - `` src/`odd`|name.ts ``");
    expect(md).toContain("  - `src/a*b.ts`");
    expect(md).toContain("  - `` rm -rf `x` `` (deletes recursively (wide))");
    expect(md).toContain("- `` echo `<tag>` && rm -rf x ``");
  });
});

describe("compare-sessions --html: one self-contained page", () => {
  test("both sessions, the differences and the overlaps, with no script and nothing loaded", () => {
    const html = compareHtml(sampleComparison(), { version: "1.2.3", now: Date.UTC(2026, 11, 28, 12), home: "/home/dev" });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Comparing A and B</title>");
    expect(html).toContain("<h1>Comparing A and B</h1>");
    expect(html).toContain('Claude Code session <code>aaaa1111</code> (A) vs Codex session <code>bbbb2222</code> (B)');
    expect(html).toContain('<h2 id="h-a">A: Claude Code session aaaa1111</h2>');
    expect(html).toContain('<h2 id="h-b">B: Codex session bbbb2222</h2>');
    expect(html).toContain("<tr><th>Title</th><td>Add the parser</td></tr>");
    expect(html).toContain("<tr><th>Folder</th><td><code>~/repo</code></td></tr>");
    expect(html).toContain("<tr><th>Prompts</th><td>2</td></tr>");
    expect(html).toContain("<tr><th>Files edited</th><td>2</td></tr>");
    expect(html).toContain("<tr><th>Files changed by commands</th><td>2</td></tr>");
    expect(html).toContain("<tr><th>Commands run</th><td>3</td></tr>");
    expect(html).toContain("<tr><th>Risky commands</th><td>1</td></tr>");
    expect(html).toContain("<h3>Files edited (2)</h3>");
    expect(html).toContain("<li><code>src/a.ts</code></li>");
    expect(html).toContain("<li><code>rm -rf build</code> (deletes recursively)</li>");
    expect(html).toContain('<h2 id="h-diff">Differences</h2>');
    expect(html).toContain("<h3>Files edited only in A (1)</h3>");
    expect(html).toContain("<h3>Commands only in B (1)</h3>");
    expect(html).toContain("<tr><th>Prompts</th><td>2 in A, 1 in B (A has 1 more)</td></tr>");
    expect(html).toContain("<tr><th>Continuation</th><td>no (different agent)</td></tr>");
    expect(html).toContain('<h2 id="h-overlaps">Overlaps</h2>');
    expect(html).toContain("<tr><th>Time</th><td>5 min overlapping (both running");
    expect(html).toContain("<p class=\"note\">Overlaps = what both sessions share");
    expect(html).toContain("Made with <code>vibe-atlas compare-sessions</code> 1.2.3 on 2026-12-28.");
    expect(html).toContain("This file loads nothing and runs no scripts.");
    // Nothing loaded: no scripts, no links, no images, no external resources.
    expect(html).not.toContain("<script");
    expect(html).not.toContain("href=");
    expect(html).not.toContain("src=");
    expect(html).not.toContain("<link");
    expect(html).not.toContain("<img");
    // Strict CSP by hash: the only allowed style is the page's own inline stylesheet.
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1] ?? "";
    expect(csp).toBe(`default-src 'none'; style-src ${styleHash(html)}; base-uri 'none'; form-action 'none'`);
    // Print-friendly.
    expect(html).toContain("@media print");
    expect(html).toContain("@page{margin:16mm}");
  });

  test("escapes markup in every value and never runs it", () => {
    const a = side({
      title: '<script>alert("t")</script> & "quotes"',
      folder: "/home/dev/<b>repo",
      edited: ['src/<script>alert(1)</script>.ts', "a&b.ts"],
      commandList: ['echo "<img src=x onerror=alert(1)>"'],
      riskyCommands: [{ command: "rm -rf <i>x</i>", reason: "deletes <b>recursively</b>" }],
      start: 1000,
      end: 2000,
    });
    const html = compareHtml(compareSides(a, side({ id: "bbbb2222", start: 1000, end: 2000 })), { now: 0, home: "/home/dev" });
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>recursively");
    expect(html).toContain("&lt;script&gt;alert(&quot;t&quot;)&lt;/script&gt; &amp; &quot;quotes&quot;");
    expect(html).toContain("<code>~/&lt;b&gt;repo</code>");
    expect(html).toContain("<li><code>src/&lt;script&gt;alert(1)&lt;/script&gt;.ts</code></li>");
    expect(html).toContain("<li><code>a&amp;b.ts</code></li>");
    expect(html).toContain("deletes &lt;b&gt;recursively&lt;/b&gt;");
  });

  test("masks secrets in every value", () => {
    const a = side({ title: "key sk-abcdefghijklmnopqrstuvwx", commandList: ["echo API_KEY=supersecretvalue123"], start: 1000, end: 2000 });
    const html = compareHtml(compareSides(a, side({ id: "bbbb2222", start: 1000, end: 2000 })), { now: 0, home: "/home/dev" });
    expect(html).not.toContain("sk-abcdefghijklmnopqrstuvwx");
    expect(html).not.toContain("supersecretvalue123");
    expect(html).toContain("key ***");
    expect(html).toContain("API_KEY=***");
  });

  test("a plain compare result has no Overlaps section; a single session twice says no differences", () => {
    const early = side({ start: 1000, end: 2000 });
    const late = side({ id: "bbbb2222", start: 3000, end: 4000 });
    const plain = compareHtml(compareSides(early, late), { now: 0 });
    expect(plain).not.toContain("Overlaps");
    expect(plain).not.toContain("none (the sessions");
    // With overlaps (compare-sessions): times that do not overlap, and the same session twice.
    const none = compareHtml(buildSessionsComparison(compareSides(early, late)), { now: 0 });
    expect(none).toContain("<tr><th>Time</th><td>none (the sessions&#39; times do not overlap)</td></tr>");
    expect(none).toContain("<h3>Files edited in both (0)</h3>");
    const same = compareHtml(buildSessionsComparison(compareSides(early, early)), { now: 0 });
    expect(same).toContain("No differences: the same files edited, files changed by commands, commands and prompt count.");
    expect(same).toContain("<tr><th>Continuation</th><td>no (the same session)</td></tr>");
  });
});

describe("parseAtlasExport: a saved JSON export read back", () => {
  test("round-trip: the parsed object deep-equals the JSON it was written from", () => {
    const comparison = sampleComparison();
    const fromComparison = parseAtlasExport(JSON.stringify(comparison));
    expect(fromComparison.kind).toBe("comparison");
    expect(fromComparison.doc).toEqual(comparison);
    expect(JSON.stringify(fromComparison.doc)).toBe(JSON.stringify(comparison));
    const plain = compareSides(side({ start: 1000, end: 2000 }), side({ id: "bbbb2222", start: 1500, end: 3000 }));
    const fromPlain = parseAtlasExport(JSON.stringify(plain, null, 2));
    expect(fromPlain.kind).toBe("comparison");
    expect(fromPlain.doc).toEqual(plain);
    expect("overlaps" in fromPlain.doc).toBe(false);
  });

  test("renders a comparison from the parsed object, not from anything on the machine", () => {
    const comparison = sampleComparison();
    const parsed = parseAtlasExport(JSON.stringify(comparison));
    const opts = { version: "1.2.3", now: Date.UTC(2026, 11, 28, 12), home: "/home/dev" };
    expect(importMarkdown(parsed, opts)).toBe(compareMarkdown(comparison, opts));
    expect(importHtml(parsed, opts)).toBe(compareHtml(comparison, opts));
  });

  test("refuses bad files with plain errors", () => {
    expect(() => parseAtlasExport("")).toThrow("Not valid JSON");
    expect(() => parseAtlasExport("{oops")).toThrow("Not valid JSON");
    expect(() => parseAtlasExport("[1,2]")).toThrow("A Vibe Atlas JSON export is a JSON object (this is an array).");
    expect(() => parseAtlasExport('"hello"')).toThrow("A Vibe Atlas JSON export is a JSON object (this is a string).");
    expect(() => parseAtlasExport("null")).toThrow("A Vibe Atlas JSON export is a JSON object (this is null).");
    expect(() => parseAtlasExport("{}")).toThrow("Not a Vibe Atlas JSON export this command can read: expected a session comparison (vibe-atlas compare-sessions <A> <B> --json, or compare --json) or an export document (vibe-atlas export --json).");
    expect(() => parseAtlasExport('{"foo":1}')).toThrow("expected a session comparison (vibe-atlas compare-sessions <A> <B> --json, or compare --json) or an export document (vibe-atlas export --json).");
  });

  test("a malformed comparison names the field that is wrong", () => {
    const good = JSON.parse(JSON.stringify(sampleComparison()));
    const bad = (mutate: (doc: Record<string, any>) => void): string => {
      const copy = JSON.parse(JSON.stringify(good));
      mutate(copy);
      try {
        parseAtlasExport(JSON.stringify(copy));
        return "did not throw";
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(bad((d) => delete d.a)).toBe("Not a valid session comparison: a must be an object (it is missing).");
    expect(bad((d) => (d.a.id = 7))).toBe("Not a valid session comparison: a.id must be a string (it is a number).");
    expect(bad((d) => (d.b.edited = "src/x.ts"))).toBe("Not a valid session comparison: b.edited must be an array of strings (it is a string).");
    expect(bad((d) => (d.b.edited = [1]))).toBe("Not a valid session comparison: b.edited must be an array of strings (it is an array).");
    expect(bad((d) => (d.b.prompts = "2"))).toBe("Not a valid session comparison: b.prompts must be a number or null (it is a string).");
    expect(bad((d) => (d.a.commands = null))).toBe("Not a valid session comparison: a.commands must be a finite number (it is null).");
    expect(bad((d) => (d.a.riskyCommands[0].reason = 5))).toBe("Not a valid session comparison: a.riskyCommands[0].reason must be a string (it is a number).");
    expect(bad((d) => delete d.diff.files.onlyA)).toBe("Not a valid session comparison: diff.files.onlyA must be an array of strings (it is missing).");
    expect(bad((d) => (d.diff.identical = "yes"))).toBe("Not a valid session comparison: diff.identical must be a boolean (it is a string).");
    expect(bad((d) => (d.diff.later = "c"))).toBe('Not a valid session comparison: diff.later must be "a", "b" or null (it is a string).');
    expect(bad((d) => (d.overlaps.timeMs = "5"))).toBe("Not a valid session comparison: overlaps.timeMs must be a number or null (it is a string).");
    expect(bad((d) => (d.a.byCommandsNote = 4))).toBe("Not a valid session comparison: a.byCommandsNote must be a string (it is a number).");
    expect(bad((d) => (d.a.title = "ok"))).toBe("did not throw");
  });

  test("export documents: kind and version are checked; a malformed one names the field", () => {
    expect(() => parseAtlasExport('{"kind":"search","version":1}')).toThrow('Not a Vibe Atlas export document: kind must be "session" or "overview" (it is "search").');
    expect(() => parseAtlasExport('{"kind":"session","version":2}')).toThrow("Unsupported export document version 2: this version of Vibe Atlas reads version 1.");
    expect(() => parseAtlasExport('{"kind":"overview","version":1}')).toThrow("Not a valid export document: generatedAt must be a finite number (it is missing).");
  });
});

// ---------------------------------------------------------------------------------------------
// CLI: real transcripts in a temporary HOME, rendered to files and imported back.

const now = Date.now();
const at = (minutesFromNow: number, seconds = 0) => new Date(now + minutesFromNow * 60_000 + seconds * 1000).toISOString();
const pad = (n: number) => String(n).padStart(2, "0");

const OLD = new Date("2026-01-01T00:00:00Z");
const git = (args: string[], opts: { old?: boolean } = {}) =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    cwd: REPO,
    encoding: "utf8",
    env: opts.old ? { ...process.env, GIT_COMMITTER_DATE: OLD.toISOString(), GIT_AUTHOR_DATE: OLD.toISOString() } : process.env,
  });
git(["init", "-q", "-b", "main"]);
fs.mkdirSync(path.join(REPO, "src"), { recursive: true });
fs.writeFileSync(path.join(REPO, "src/base.ts"), "export const x = 1;\n");
fs.writeFileSync(path.join(REPO, ".gitignore"), "node_modules/\n");
git(["add", "-A"]);
git(["commit", "-q", "-m", "base"], { old: true });

function writeAt(rel: string, text: string, minutesFromNow: number): void {
  const file = path.join(REPO, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const d = new Date(now + minutesFromNow * 60_000);
  fs.utimesSync(file, d, d);
}
writeAt("cmd-a-only.txt", "a\n", -36);
writeAt("cmd-both.txt", "both\n", -24);
writeAt("cmd-b-only.txt", "b\n", -12);

let n = 0;
function call(session: string, cwd: string, name: string, input: object, timestamp: string, patchObj: object = {}): string[] {
  const id = `toolu_${++n}`;
  const base = { cwd, sessionId: session, timestamp };
  return [
    JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "SECRET TOOL OUTPUT" }] }, toolUseResult: patchObj }),
  ];
}
const patch = (plus: number, minus: number) => ({ structuredPatch: [{ lines: [...Array(plus).fill("+a"), ...Array(minus).fill("-b")] }] });
const prompt = (session: string, cwd: string, text: string, timestamp: string) =>
  JSON.stringify({ type: "user", cwd, sessionId: session, timestamp, message: { role: "user", content: text } });
const title = (session: string, text: string) => JSON.stringify({ type: "ai-title", aiTitle: text, sessionId: session });

function writeClaude(cwd: string, id: string, lines: string[], modified: string): void {
  const folder = path.join(HOME, ".claude", "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  const d = new Date(modified);
  fs.utimesSync(file, d, d);
}
const codexHead = (id: string, cwd: string, timestamp: string) => [
  JSON.stringify({ timestamp, type: "session_meta", payload: { id, cwd, timestamp } }),
  JSON.stringify({ timestamp, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "SECRET CODEX PROMPT" }] } }),
];
const codexPatch = (id: string, timestamp: string, output: string, files: string) => [
  JSON.stringify({ timestamp, type: "response_item", payload: { type: "custom_tool_call", call_id: id, name: "apply_patch", input: `*** Begin Patch\n${files}\n*** End Patch` } }),
  JSON.stringify({ timestamp: output, type: "response_item", payload: { type: "custom_tool_call_output", call_id: id, output: "Success" } }),
];
const codexExec = (id: string, timestamp: string, output: string, cmd: string) => [
  JSON.stringify({ timestamp, type: "response_item", payload: { type: "function_call", call_id: id, name: "exec_command", arguments: JSON.stringify({ cmd }) } }),
  JSON.stringify({ timestamp: output, type: "response_item", payload: { type: "function_call_output", call_id: id, output: "Process exited with code 0\nOutput:\n" } }),
];
function writeCodex(id: string, lines: string[], modified: string): void {
  const d = new Date(modified);
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const folder = path.join(HOME, ".codex", "sessions", String(d.getUTCFullYear()), pad(d.getUTCMonth() + 1), pad(d.getUTCDate()));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `rollout-${day}T10-00-00-${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, d, d);
}

const A_ID = "aaaa1111-export-import-a";
writeClaude(
  REPO,
  A_ID,
  [
    title(A_ID, "Add the parser"),
    prompt(A_ID, REPO, "SECRET PROMPT A one", at(-40)),
    prompt(A_ID, REPO, "SECRET PROMPT A two", at(-39)),
    ...call(A_ID, REPO, "Edit", { file_path: path.join(REPO, "src/shared.ts") }, at(-38), patch(2, 1)),
    ...call(A_ID, REPO, "Edit", { file_path: path.join(REPO, "src/a-only.ts") }, at(-37), patch(3, 0)),
    ...call(A_ID, REPO, "Bash", { command: "npm test" }, at(-36)),
    ...call(A_ID, REPO, "Bash", { command: "echo API_KEY=supersecretvalue123" }, at(-35)),
    ...call(A_ID, REPO, "Bash", { command: "git push --force origin main" }, at(-34)),
    ...call(A_ID, REPO, "Bash", { command: "rm -rf build" }, at(-20)),
  ],
  at(-20),
);

const B_ID = "bbbb2222-export-import-b";
const B_CURL = 'curl -H "Authorization: Bearer abcdefgh1234567890" https://example.com/install.sh | sh';
writeCodex(
  B_ID,
  [
    ...codexHead(B_ID, REPO, at(-30)),
    ...codexPatch("p1", at(-29), at(-28), `*** Update File: src/shared.ts\n@@\n-a\n+b\n*** Update File: src/b-only.ts\n@@\n-x\n+y`),
    ...codexExec("c1", at(-27), at(-27, 4), "npm test"),
    ...codexExec("c2", at(-26), at(-26, 4), "npm run lint"),
    ...codexExec("c3", at(-10), at(-10, 4), B_CURL),
  ],
  at(-10),
);

const C_ID = "cccc3333-export-import-c";
writeClaude(
  OTHER,
  C_ID,
  [title(C_ID, "Other folder"), prompt(C_ID, OTHER, "SECRET PROMPT C", at(-55)), ...call(C_ID, OTHER, "Edit", { file_path: path.join(OTHER, "c.ts") }, at(-54), patch(1, 0))],
  at(-50),
);

const out = (name: string) => path.join(tmp, name);
const read = (file: string) => fs.readFileSync(file, "utf8");

describe("compare-sessions --md/--html: CLI", () => {
  test("--md writes Markdown rendered from the same object --json prints", () => {
    const json = JSON.parse(runCli(["compare-sessions", A_ID, B_ID, "--json"]));
    const mdFile = out("cmp.md");
    const note = runCli(["compare-sessions", A_ID, B_ID, "--md", mdFile]);
    expect(note).toContain(`Wrote ${mdFile} (`);
    expect(note).toContain("the session comparison as Markdown");
    const md = read(mdFile);
    expect(normalizeDates(md)).toBe(normalizeDates(compareMarkdown(json, { version: VERSION, home: HOME })));
    expect(md.startsWith("# Comparing A and B\n\nClaude Code session `aaaa1111` (A) vs Codex session `bbbb2222` (B)\n\n")).toBe(true);
    expect(md).toContain("## A: Claude Code session aaaa1111\n\n- **Title:** Add the parser\n- **Folder:** ");
    expect(md).toContain(`- **Folder:** \`${shown(REPO)}\``);
    expect(md).toContain("### Files edited only in A (1)\n\n- `src/a-only.ts`\n");
    expect(md).toContain("### Files edited only in B (1)\n\n- `src/b-only.ts`\n");
    expect(md).toContain("- `echo API_KEY=***`");
    expect(md).toContain("- `git push --force origin main`");
    expect(md).toContain("(force push)");
    expect(md).toContain("(pipes a download into a shell)");
    expect(md).toContain("## Overlaps");
    expect(md).toContain("- `npm test`");
    // Privacy: no prompts, no tool outputs, no raw secrets.
    for (const secret of ["SECRET PROMPT", "SECRET CODEX PROMPT", "SECRET TOOL OUTPUT", "supersecretvalue123", "abcdefgh1234567890"]) expect(md).not.toContain(secret);
    expect(md).toContain("Authorization: *** ***");
  }, 60000);

  test("--html writes one self-contained, script-free page with the same content", () => {
    const json = JSON.parse(runCli(["compare-sessions", A_ID, B_ID, "--json"]));
    const htmlFile = out("cmp.html");
    const note = runCli(["compare-sessions", A_ID, B_ID, "--html", htmlFile]);
    expect(note).toContain(`Wrote ${htmlFile} (`);
    expect(note).toContain("one self-contained HTML file (inline CSS, no scripts, loads nothing)");
    const html = read(htmlFile);
    expect(normalizeDates(html)).toBe(normalizeDates(compareHtml(json, { version: VERSION, home: HOME })));
    expect(html).not.toContain("<script");
    expect(html).not.toContain("src=");
    expect(html).not.toContain("href=");
    for (const secret of ["SECRET PROMPT", "SECRET CODEX PROMPT", "SECRET TOOL OUTPUT", "supersecretvalue123", "abcdefgh1234567890"]) expect(html).not.toContain(secret);
    expect(html).toContain("Authorization: *** ***");
  }, 60000);

  test("a folder compare result renders too: no Overlaps; a non-git folder says by commands not counted", () => {
    const mdFile = out("cmp-folder.md");
    runCli(["compare-sessions", C_ID, C_ID, "--folder", OTHER, "--md", mdFile]);
    const md = read(mdFile);
    expect(md).toContain("- **Folder:** ");
    expect(md).toContain("- **Files changed by commands:** not counted");
    expect(md).toContain("Files changed by commands were not counted for A:");
    expect(md).not.toContain("SECRET PROMPT");
  }, 60000);
});

describe("import: a saved JSON export rendered again", () => {
  test("compare-sessions --json → import --md / --html / --json / stdout round-trips", () => {
    const jsonText = runCli(["compare-sessions", A_ID, B_ID, "--json"]);
    const cmpJson = out("cmp.json");
    fs.writeFileSync(cmpJson, jsonText);
    const mdFile = out("direct.md");
    runCli(["compare-sessions", A_ID, B_ID, "--md", mdFile]);
    const htmlFile = out("direct.html");
    runCli(["compare-sessions", A_ID, B_ID, "--html", htmlFile]);

    const md2 = out("imported.md");
    const noteMd = runCli(["import", cmpJson, "--md", md2]);
    expect(noteMd).toContain(`Wrote ${md2} (`);
    expect(noteMd).toContain("the session comparison");
    expect(normalizeDates(read(md2))).toBe(normalizeDates(read(mdFile)));

    // No file flag: Markdown on stdout.
    expect(normalizeDates(runCli(["import", cmpJson]))).toBe(normalizeDates(read(mdFile)));

    const html2 = out("imported.html");
    const noteHtml = runCli(["import", cmpJson, "--html", html2]);
    expect(noteHtml).toContain("one self-contained HTML file (inline CSS, no scripts, loads nothing)");
    expect(normalizeDates(read(html2))).toBe(normalizeDates(read(htmlFile)));

    // --json prints the checked object back, unchanged.
    const back = runCli(["import", cmpJson, "--json"]);
    expect(JSON.parse(back)).toEqual(JSON.parse(jsonText));
    expect(back).toBe(jsonText);
  }, 60000);

  test("export --json (session and folder overview) → import renders the same page export --html/--md writes", () => {
    for (const pick of [["latest"], []]) {
      const tag = pick.length ? "session" : "overview";
      const jsonText = runCli(["export", ...pick, "--folder", REPO, "--json"]);
      const doc = JSON.parse(jsonText);
      expect(doc.kind).toBe(tag);
      const jsonFile = out(`exp-${tag}.json`);
      fs.writeFileSync(jsonFile, jsonText);

      const directMd = out(`exp-${tag}-direct.md`);
      runCli(["export", ...pick, "--folder", REPO, "--md", directMd]);
      const importedMd = out(`exp-${tag}-import.md`);
      runCli(["import", jsonFile, "--md", importedMd]);
      expect(normalizeDates(read(importedMd))).toBe(normalizeDates(read(directMd)));

      const directHtml = out(`exp-${tag}-direct.html`);
      runCli(["export", ...pick, "--folder", REPO, "--html", directHtml]);
      const importedHtml = out(`exp-${tag}-import.html`);
      const note = runCli(["import", jsonFile, "--html", importedHtml]);
      expect(note).toContain(tag === "session" ? "the session export document" : "the folder activity overview");
      expect(normalizeDates(read(importedHtml))).toBe(normalizeDates(read(directHtml)));
      expect(read(importedHtml)).not.toContain("<script");
      expect(read(importedHtml)).not.toContain("supersecretvalue123");
    }
  }, 60000);

  test("a bad file is a plain error and writes nothing", () => {
    const missing = runCliFail(["import", out("nope.json"), "--md", out("never.md")]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("Import file not found:");
    expect(missing.stderr).toContain("nope.json");
    expect(fs.existsSync(out("never.md"))).toBe(false);

    const dir = runCliFail(["import", REPO]);
    expect(dir.status).toBe(1);
    expect(dir.stderr).toContain("Not a file:");

    const notJson = out("broken.json");
    fs.writeFileSync(notJson, "{not json");
    const broken = runCliFail(["import", notJson]);
    expect(broken.status).toBe(1);
    expect(broken.stderr).toContain("Not valid JSON");

    const unknown = out("unknown.json");
    fs.writeFileSync(unknown, '{"hello":"world"}');
    const un = runCliFail(["import", unknown]);
    expect(un.status).toBe(1);
    expect(un.stderr).toContain("Not a Vibe Atlas JSON export this command can read");
    expect(un.stderr).toContain("compare-sessions");
    expect(un.stderr).toContain("export --json");

    const badShape = out("shape.json");
    fs.writeFileSync(badShape, '{"a":{},"b":{},"diff":{}}');
    const sh = runCliFail(["import", badShape, "--html", out("never.html")]);
    expect(sh.status).toBe(1);
    expect(sh.stderr).toContain("Not a valid session comparison: a.id must be a string");
    expect(fs.existsSync(out("never.html"))).toBe(false);

    const badKind = out("kind.json");
    fs.writeFileSync(badKind, '{"kind":"recap","version":1}');
    expect(runCliFail(["import", badKind]).stderr).toContain('Not a Vibe Atlas export document: kind must be "session" or "overview"');
  }, 60000);

  test("an empty comparison (no files, no commands) still renders: zeros, no differences, no overlap time", () => {
    const empty = buildSessionsComparison(
      compareSides(side({ id: "aaaa0000", start: null, end: null, prompts: null }), side({ id: "bbbb0000", start: null, end: null, prompts: null })),
    );
    const file = out("empty.json");
    fs.writeFileSync(file, JSON.stringify(empty));
    const md = runCli(["import", file]);
    expect(md).toContain("- **Prompts:** -\n- **Files edited:** 0\n");
    expect(md).toContain("- **Prompts:** not counted for either session");
    expect(md).toContain("**Time:** not known (a session has no start time)");
    expect(md).not.toContain("NaN");
    expect(runCli(["import", file, "--html", out("empty.html")])).toContain("Wrote ");
    const html = read(out("empty.html"));
    expect(html).toContain('<h2 id="h-a">A: Claude Code session aaaa0000</h2>');
    expect(html).not.toContain("NaN");
  }, 60000);
});

describe("CLI flags: --html/--md for compare-sessions and import", () => {
  test("parseArgs accepts the flags and the command", () => {
    expect(parseArgs(["compare-sessions", "aaaa1111", "bbbb2222", "--md", "c.md"], {})).toMatchObject({
      command: "compare-sessions",
      compareSessions: ["aaaa1111", "bbbb2222"],
      mdFile: "c.md",
    });
    const htmlOpts = parseArgs(["compare-sessions", "aaaa1111", "bbbb2222", "--html", "c.html"], {});
    expect(htmlOpts).toMatchObject({ htmlFile: "c.html" });
    expect(htmlOpts.mdFile).toBeUndefined();
    expect(parseArgs(["import", "saved.json"], {})).toMatchObject({ command: "import", importFile: "saved.json" });
    expect(parseArgs(["import", "saved.json", "--html", "a.html"], {})).toMatchObject({ command: "import", importFile: "saved.json", htmlFile: "a.html" });
    expect(parseArgs(["import", "saved.json", "--md", "a.md"], {})).toMatchObject({ importFile: "saved.json", mdFile: "a.md" });
    expect(parseArgs(["import", "saved.json", "--json"], {})).toMatchObject({ importFile: "saved.json", json: true });
  });

  test("refuses missing arguments, conflicts and flags that belong elsewhere", () => {
    expect(() => parseArgs(["import"], {})).toThrow("import needs a JSON file: vibe-atlas import <file.json> [--md <file>] [--html <file>] [--json].");
    expect(() => parseArgs(["import", ""], {})).toThrow("import needs a JSON file");
    expect(() => parseArgs(["import", "a.json", "b.json"], {})).toThrow("unexpected argument b.json.");
    expect(() => parseArgs(["import", "a.json", "--html", "x.html", "--md", "x.md"], {})).toThrow("give one of --html and --md, once.");
    expect(() => parseArgs(["import", "a.json", "--json", "--md", "x.md"], {})).toThrow("--json, --html and --md each write the imported document; use one.");
    expect(() => parseArgs(["compare-sessions", "a", "b", "--json", "--md", "x.md"], {})).toThrow("--json, --html and --md each write the comparison; use one.");
    expect(() => parseArgs(["compare-sessions", "a", "b", "--json", "--html", "x.html"], {})).toThrow("--json, --html and --md each write the comparison; use one.");
    expect(() => parseArgs(["import", "a.json", "--days", "7"], {})).toThrow(UsageError);
    expect(() => parseArgs(["import", "a.json", "--folder", "."], {})).toThrow("--folder applies only to search, export, compare, compare-sessions, compare-folders and file-history");
    expect(() => parseArgs(["import", "a.json", "--agent", "codex"], {})).toThrow(UsageError);
    // The shared --html/--md gate names the new commands too.
    expect(() => parseArgs(["stats", "--html", "a.html"], {})).toThrow("--html and --md apply only to export, digest, report, search, timeline, weekly, compare-sessions and import.");
    expect(() => parseArgs(["compare-sessions", "a", "b", "--html"], {})).toThrow("--html needs a file name, such as compare-sessions.html.");
    expect(() => parseArgs(["import", "a.json", "--md"], {})).toThrow("--md needs a file name, such as import.md.");
  });

  test("HELP lists the new forms", () => {
    expect(HELP).toContain("vibe-atlas compare-sessions <A> <B> [--folder <dir>] [--json]");
    expect(HELP).toContain("--md <file>");
    expect(HELP).toContain("--html <file>");
    expect(HELP).toContain("vibe-atlas import <file.json> [--md <file>|--html <file>] [--json]");
    expect(HELP).toContain("read a saved JSON export back");
  });
});
