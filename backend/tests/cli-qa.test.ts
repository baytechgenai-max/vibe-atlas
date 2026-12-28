/**
 * CLI QA hardening: strict flag values, missing values, bad `--since` dates, unknown options,
 * conflicting flags, `--limit` edges, and output masking (home folder `~`, secrets) across the
 * commands. Runs the parser in-process and the CLI against a throwaway home folder.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildTimeline, timelineText } from "../src/activity-timeline.ts";
import { buildDigest, digestHtml, digestMarkdown, digestText } from "../src/activity-digest.ts";
import { buildReport, reportHtml, reportMarkdown } from "../src/activity-report.ts";
import { HELP, parseArgs, UsageError } from "../src/cli.ts";
import { AGENT_LABELS } from "../src/sessions.ts";
import type { SessionRow } from "../src/types.ts";

function usageError(argv: string[], pattern?: RegExp): void {
  expect(() => parseArgs(argv, {})).toThrow(UsageError);
  if (pattern) expect(() => parseArgs(argv, {})).toThrow(pattern);
}

describe("CLI QA: whole-number flags are strict", () => {
  const badNumbers = ["", "abc", "1.5", "5.0", "1e3", "0x10", "+5", " 5", "5 ", "-1", "Infinity", "NaN", "1_000", "1,000"];

  test("--limit: 1 or more, decimal digits only; missing value and unsafe values rejected", () => {
    for (const value of badNumbers) usageError(["sessions", "--limit", value], /--limit needs a whole number \(1 or more\)\./);
    usageError(["sessions", "--limit"], /--limit needs a whole number/);
    usageError(["sessions", "--limit", "--json"], /--limit needs a whole number/);
    usageError(["sessions", "--limit", "0"], /--limit needs a whole number/);
    usageError(["sessions", "--limit", "99999999999999999999"], /--limit needs a whole number/);
    expect(parseArgs(["sessions", "--limit", "1"], {}).limit).toBe(1);
    expect(parseArgs(["sessions", "--limit", "05"], {}).limit).toBe(5);
    expect(parseArgs(["sessions", "--limit", String(Number.MAX_SAFE_INTEGER)], {}).limit).toBe(Number.MAX_SAFE_INTEGER);
    expect(parseArgs(["sessions", "--limit", "101"], {}).limit).toBe(101);
    expect(parseArgs(["files", "x", "--limit", "101"], {}).limit).toBe(101);
    expect(parseArgs(["search", "x", "--limit", "101"], {}).limit).toBe(101);
    // commands and projects cap --limit at 100, inclusive.
    expect(parseArgs(["commands", "--limit", "100"], {}).limit).toBe(100);
    usageError(["commands", "--limit", "101"], /--limit for commands goes from 1 to 100 \(default 20\)\./);
    expect(parseArgs(["projects", "--limit", "100"], {}).limit).toBe(100);
    usageError(["projects", "--limit", "101"], /--limit for projects needs a whole number from 1 to 100\./);
    usageError(["projects", "--limit", "1e2"], /--limit needs a whole number/);
    usageError(["files", "--limit", "0"], /--limit needs a whole number/);
  });

  test("--days: 1 to 36500, decimal digits only", () => {
    for (const value of [...badNumbers, "0", "36501", "999999"]) usageError(["timeline", "--days", value], /--days needs a whole number of days \(1 or more\)\./);
    usageError(["timeline", "--days"], /--days needs a whole number of days/);
    usageError(["timeline", "--days", "--json"], /--days needs a whole number of days/);
    expect(parseArgs(["timeline", "--days", "1"], {}).days).toBe(1);
    expect(parseArgs(["timeline", "--days", "36500"], {}).days).toBe(36500);
    expect(parseArgs(["digest"], {}).days).toBe(7);
    expect(parseArgs(["report"], {}).days).toBe(30);
  });

  test("--min-agents: 2 to 10, decimal digits only", () => {
    for (const value of [...badNumbers, "0", "1", "11", "2.5", "2e0"]) usageError(["overlaps", "--min-agents", value], /--min-agents needs a whole number from 2 to 10\./);
    usageError(["overlaps", "--min-agents"], /--min-agents needs a whole number from 2 to 10\./);
    usageError(["overlaps", "--min-agents", "--json"], /--min-agents needs a whole number from 2 to 10\./);
    expect(parseArgs(["overlaps", "--min-agents", "2"], {}).minAgents).toBe(2);
    expect(parseArgs(["overlaps", "--min-agents", "10"], {}).minAgents).toBe(10);
  });

  test("--port and --companion-port: 0 to 65535", () => {
    for (const flag of ["--port", "--companion-port"]) {
      for (const value of [...badNumbers, "65536", "70000", "4294967296"]) {
        usageError([flag, value], new RegExp(`${flag} needs a whole number from 0 to 65535\\.`));
      }
      usageError([flag], new RegExp(`${flag} needs a whole number from 0 to 65535\\.`));
      usageError([flag, "--json"], new RegExp(`${flag} needs a whole number from 0 to 65535\\.`));
    }
    expect(parseArgs(["--http", "--port", "0"], {}).port).toBe(0);
    expect(parseArgs(["--http", "--port", "65535"], {}).port).toBe(65535);
    expect(parseArgs(["--companion-port", "65535"], {}).companionPort).toBe(65535);
  });

  test("--max-files and --churn-days: 0 up to 4294967295", () => {
    for (const flag of ["--max-files", "--churn-days"] as const) {
      for (const value of [...badNumbers, "4294967296", "99999999999999999999"]) usageError([flag, value], new RegExp(`${flag} needs a non-negative whole number\\.`));
      usageError([flag], new RegExp(`${flag} needs a non-negative whole number\\.`));
      usageError([flag, "--json"], new RegExp(`${flag} needs a non-negative whole number\\.`));
    }
    expect(parseArgs(["--max-files", "0"], {}).maxFiles).toBe(0);
    expect(parseArgs(["--max-files", "4294967295"], {}).maxFiles).toBe(4294967295);
    expect(parseArgs(["--churn-days", "0"], {}).churnDays).toBe(0);
    expect(parseArgs(["--churn-days", "30"], {}).churnDays).toBe(30);
  });
});

describe("CLI QA: --since dates are checked up front", () => {
  test("bad durations and dates are usage errors at parse time", () => {
    for (const value of ["soon", "1w", "-2h", "2026-13-45", "not-a-date", "2 hours", "1.2.3d"]) {
      usageError(["recap", "--since", value], /--since needs a duration \(90m, 2h, 1d\) or a date and time/);
    }
    usageError(["recap", "--since"], /--since needs a duration/);
    usageError(["recap", "--since", "--json"], /--since needs a duration/);
    usageError(["recap", "--since", "--git"], /--since needs a duration/);
  });

  test("durations and dates still parse, and imply --git", () => {
    for (const value of ["90m", "2h", "1d", "1.5h", "30min", "2 h", "2026-12-17", "2026-12-17T09:00:00Z"]) {
      expect(parseArgs(["recap", "--since", value], {})).toMatchObject({ command: "recap", since: value, git: true });
    }
  });

  test("CLI: a bad --since exits 2 with the usage hint and prints nothing to stdout", () => {
    const bad = spawnSync(process.execPath, [CLI, "recap", "--git", "--since", "soon"], { env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(bad.status).toBe(2);
    expect(bad.stdout).toBe("");
    expect(bad.stderr).toContain('--since needs a duration (90m, 2h, 1d) or a date and time, not "soon".');
    expect(bad.stderr).toContain("Run vibe-atlas --help for usage.");
  });
});

describe("CLI QA: missing values, unknown options, conflicting flags", () => {
  test("flags that need a value do not swallow the next flag", () => {
    const cases: [string[], RegExp][] = [
      [["--root"], /--root needs a directory/],
      [["--root", "--json"], /--root needs a directory/],
      [["--folder"], /--folder needs a directory/],
      [["--folder", "--json"], /--folder needs a directory/],
      [["--session"], /--session needs a session id/],
      [["--session", "--json"], /--session needs a session id/],
      [["--export"], /--export needs a file name/],
      [["--export", "--json"], /--export needs a file name/],
      [["--html"], /--html needs a file name/],
      [["--html", "--json"], /--html needs a file name/],
      [["--md"], /--md needs a file name/],
      [["--md", "--json"], /--md needs a file name/],
      [["--base"], /--base needs a commit or branch/],
      [["--base", "--head"], /--base needs a commit or branch/],
      [["--head"], /--head needs a commit or branch/],
      [["--agent"], /--agent needs claude, codex/],
      [["--agent", "--json"], /--agent needs claude, codex/],
      [["setup", "--write"], /--write needs an agent/],
      [["setup", "--write", "--global"], /--write needs an agent/],
      [["setup", "--remove"], /--remove needs an agent/],
      [["setup", "--write", "cline", "--editor"], /--editor needs shared/],
      [["setup", "--write", "vscode", "--vscode-file"], /--vscode-file needs root/],
      [["--http", "--token"], /--token needs a value/],
      [["--http", "--token", "--port"], /--token needs a value/],
      [["--http", "--allow-origin"], /--allow-origin needs an origin/],
      [["--http", "--allow-origin", "--port", "0"], /--allow-origin needs an origin/],
    ];
    for (const [argv, pattern] of cases) usageError(argv, pattern);
    // Empty strings are missing too.
    for (const flag of ["--root", "--folder", "--session", "--export", "--html", "--md", "--allow-origin", "--token", "--limit", "--days", "--port"]) {
      usageError([flag, ""]);
    }
  });

  test("missing positional arguments", () => {
    const cases: [string[], RegExp][] = [
      [["file-history"], /file-history needs a file path/],
      [["file-history", "  "], /file-history needs a file path/],
      [["search"], /search needs a word to look for/],
      [["search", "  "], /search needs a word to look for/],
      [["compare"], /compare needs two sessions/],
      [["compare", "a"], /compare needs two sessions/],
      [["compare", " ", "b"], /compare needs two sessions/],
      [["compare-folders"], /compare-folders needs two folders/],
      [["compare-folders", "a"], /compare-folders needs two folders/],
      [["compare-folders", "a", " "], /compare-folders needs two folders/],
      [["compare-agents"], /compare-agents needs two agents/],
      [["compare-agents", "claude-code"], /compare-agents needs two agents/],
      [["compare-agents", "claude-code", " "], /compare-agents needs two agents/],
    ];
    for (const [argv, pattern] of cases) usageError(argv, pattern);
  });

  test("unknown options and unknown commands are refused", () => {
    for (const argv of [["--bogus"], ["-x"], ["--limit=5"], ["--days=2"], ["--agent=codex"], ["scan", "--bogus"], ["commands", "--nope"], ["recap", "--bogus"], ["--bogus", "--help"]]) {
      usageError(argv, /unknown option/);
    }
    for (const argv of [["deploy"], ["--", "--help"], ["scan", "a", "b"], ["commands", "a", "b"], ["agents", "x"], ["projects", "x"], ["doctor", "a", "b"], ["file-history", "a", "b"]]) {
      usageError(argv, /unknown command|unexpected argument/);
    }
    // `--help` / `--version` short-circuit what follows them, but not an unknown option before them.
    expect(parseArgs(["--help", "--bogus"], {}).help).toBe(true);
    expect(parseArgs(["--version", "--bogus"], {}).version).toBe(true);
    expect(parseArgs(["help"], {}).help).toBe(true);
  });

  test("the --html/--md missing-value example names the command even when flags come first", () => {
    usageError(["--json", "digest", "--html"], /such as digest\.html\./);
    usageError(["--json", "report", "--md"], /such as report\.md\./);
    usageError(["--json", "search", "q", "--html"], /such as search\.html\./);
    usageError(["--json", "export", "--md"], /such as export\.md\./);
    usageError(["digest", "dir", "--md"], /such as digest\.md\./);
  });

  test("everything after -- is a positional argument, not a flag", () => {
    expect(parseArgs(["search", "--", "-x"], {})).toMatchObject({ command: "search", query: "-x" });
    expect(parseArgs(["file-history", "--", "-notes.ts"], {})).toMatchObject({ command: "file-history", filePath: "-notes.ts" });
    expect(parseArgs(["scan", "--", "--json"], {})).toMatchObject({ command: "scan", dir: "--json", json: false });
    expect(parseArgs(["recap", "--since", "2h", "--"], {})).toMatchObject({ command: "recap", since: "2h", git: true });
    // `--help` after -- is a positional argument, so it is an unknown command, not help.
    usageError(["--", "--help"], /unknown command --help/);
  });

  test("conflicting flags that pick the same thing are refused, in either order", () => {
    usageError(["sessions", "--all", "--limit", "5"], /--all lists every session and --limit caps the list; use one\./);
    usageError(["sessions", "--limit", "5", "--all"], /--all lists every session and --limit caps the list; use one\./);
    expect(parseArgs(["sessions", "--all"], {}).limit).toBe(Infinity);
    expect(parseArgs(["sessions", "--limit", "5"], {}).limit).toBe(5);

    const conflicts: [string[], RegExp][] = [
      [["recap", "--markdown", "--json"], /--markdown and --json each print the whole recap; use one\./],
      [["recap", "--head", "x"], /--head needs --base/],
      [["recap", "--base", "main", "--since", "2h"], /--base reads a range of commits and --since a time window; use one\./],
      [["recap", "--git", "--session", "abcd"], /one or the other/],
      [["recap", "--git", "--agent", "codex"], /one or the other/],
      [["recap", "--since", "2h", "--session", "abcd"], /one or the other/],
      [["export", "--html", "a.html", "--md", "b.md"], /give one of --html and --md, once\./],
      [["export", "--export", "x"], /apply only to recap/],
      [["digest", "--json", "--html", "a.html"], /--json, --html and --md each write the digest; use one\./],
      [["digest", "--json", "--md", "a.md"], /--json, --html and --md each write the digest; use one\./],
      [["report", "--json", "--html", "a.html"], /--json, --html and --md each write the report; use one\./],
      [["report", "--md", "a.md", "--json"], /--json, --html and --md each write the report; use one\./],
      [["search", "q", "--json", "--html", "a.html"], /--json, --html and --md each write the search results; use one\./],
      [["search", "q", "--md", "a.md", "--json"], /--json, --html and --md each write the search results; use one\./],
      [["setup", "--write", "claude", "--remove", "claude"], /give one of --write and --remove, once\./],
      [["setup", "--write", "cursor", "--editor", "code"], /--editor is for cline/],
      [["setup", "--write", "roo", "--editor", "code"], /use it with --global/],
      [["setup", "--write", "roo", "--global", "--editor", "shared"], /--editor shared is Cline's own file/],
      [["setup", "--write", "vscode", "--vscode-file", "root", "--global"], /Use one\./],
      [["setup", "--write", "claude-code", "--global"], /--global is for cursor/],
      [["setup", "--yes", "claude-code"], /--yes, --global, --vscode-file and --editor go with setup --write/],
      [["recap", "--export", "x.html", "--html", "y.html"], /--html and --md apply only to export, digest, report, search, timeline, weekly, compare-sessions and import\./],
      [["sessions", "--folder", "."], /--folder applies only to/],
      [["scan", "--agent", "codex"], /--agent applies only to/],
      [["scan", "--days", "2"], /--days applies only to/],
      [["files", "--min-agents", "2"], /--min-agents applies only to overlaps\./],
      [["open", "--limit", "2"], /--limit applies only to/],
      [["files", "--prompts"], /--prompts and --all apply only to sessions\./],
      [["files", "--all"], /--prompts and --all apply only to sessions\./],
      [["search", "q", "--open"], /--open applies only to recap and sessions\./],
      [["scan", "--git"], /apply only to recap/],
      [["--allow-origin", "http://127.0.0.1:1"], /apply only to --http/],
      [["--http", "--allow-origin", "http://127.0.0.1:1", "--stdio"], /apply only to --http/],
    ];
    for (const [argv, pattern] of conflicts) usageError(argv, pattern);
  });
});

// ---------------------------------------------------------------------------------------------
// Output masking: a throwaway home folder, a project under it, sessions with a home path and
// secrets in their title, prompt, file paths and command lines, and the CLI run against it.

const CLI = path.join(import.meta.dir, "..", "src", "index.ts");
const GHP_A = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
const GHP_Z = "ghp_zyxwvutsrqponmlkjihgfedcba9876543210";
const SK_LIVE = "sk-live-abcdef1234567890abcd";
const API_VALUE = "supersecretvalue123";
const SECRETS = [GHP_A, GHP_Z, SK_LIVE, API_VALUE];
const OTHER_HOME = "/Users/ana";

let tmp: string;
let HOME: string;
let REPO: string;
let SIBLING: string;
let CFG: string;
let CODEX: string;
let ENV: Record<string, string>;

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

const pad = (n: number) => String(n).padStart(2, "0");
const nowRef = new Date();
const utcDay = (back: number) => new Date(Date.UTC(nowRef.getUTCFullYear(), nowRef.getUTCMonth(), nowRef.getUTCDate() - back));
const stamp = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const at = (d: Date, h: number, m: number, s = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, s)).toISOString();
const mtime = (d: Date, h: number, m: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, 0));
const day1 = utcDay(10);
const day2 = utcDay(6);
const day3 = utcDay(5);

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

function writeClaude(cwd: string, id: string, lines: string[], title: string, mtimeAt: Date): void {
  const folder = path.join(CFG, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${id}.jsonl`);
  fs.writeFileSync(file, [...lines, JSON.stringify({ type: "custom-title", customTitle: title, sessionId: id })].join("\n") + "\n");
  fs.utimesSync(file, mtimeAt, mtimeAt);
}

function writeCodex(id: string, date: Date, lines: string[], mtimeAt: Date): void {
  const folder = path.join(CODEX, "sessions", String(date.getUTCFullYear()), pad(date.getUTCMonth() + 1), pad(date.getUTCDate()));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `rollout-${stamp(date)}T10-00-00-${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, mtimeAt, mtimeAt);
}
const codexHead = (cwd: string, id: string, when: Date, h: number, m: number, text: string) => [
  JSON.stringify({ timestamp: at(when, h, m), type: "session_meta", payload: { id, cwd, timestamp: at(when, h, m) } }),
  JSON.stringify({ timestamp: at(when, h, m, 20), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } }),
];
const codexPatch = (id: string, when: Date, h: number, m: number, files: string) => [
  JSON.stringify({ timestamp: at(when, h, m), type: "response_item", payload: { type: "custom_tool_call", call_id: id, name: "apply_patch", input: `*** Begin Patch\n${files}\n*** End Patch` } }),
  JSON.stringify({ timestamp: at(when, h, m + 4), type: "response_item", payload: { type: "custom_tool_call_output", call_id: id, output: "Success" } }),
];
const codexCommand = (id: string, when: Date, h: number, m: number, cmd: string) => [
  JSON.stringify({ timestamp: at(when, h, m), type: "response_item", payload: { type: "function_call", call_id: id, name: "exec_command", arguments: JSON.stringify({ cmd }) } }),
  JSON.stringify({ timestamp: at(when, h, m + 4), type: "response_item", payload: { type: "function_call_output", call_id: id, output: "Process exited with code 0\nOutput:\n" } }),
];

const A_ID = "aaaa1111-2222-3333-4444-555566667777";
const B_ID = "bbbb2222-2222-3333-4444-555566667777";

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-cli-qa-")));
  HOME = path.join(tmp, "home");
  REPO = path.join(HOME, "work", "app");
  SIBLING = path.join(HOME, "work", "beta");
  CFG = path.join(HOME, ".claude");
  CODEX = path.join(HOME, ".codex");
  for (const dir of [HOME, REPO, SIBLING]) fs.mkdirSync(dir, { recursive: true });
  ENV = { ...isolatedEnv(HOME), TZ: "UTC", CLAUDE_CONFIG_DIR: CFG, CODEX_HOME: CODEX };

  // Claude A, day3 (newest): writes, edits, and commands carrying the home folder and secrets.
  writeClaude(
    REPO,
    A_ID,
    [
      prompt(REPO, A_ID, `auth.ts login ${GHP_A} ${OTHER_HOME}/a/auth.ts`, at(day3, 16, 0)),
      ...call(REPO, A_ID, "Edit", { file_path: path.join(REPO, "src/auth.ts"), old_string: "a", new_string: "b" }, at(day3, 16, 1), patch(3, 1)),
      ...call(REPO, A_ID, "Write", { file_path: path.join(REPO, "docs/new.md"), content: "hello" }, at(day3, 16, 2)),
      ...call(REPO, A_ID, "Bash", { command: `cd ${HOME}/work && curl -H "Authorization: Bearer ${SK_LIVE}" https://api.example.com/x && npm test` }, at(day3, 16, 3)),
      ...call(REPO, A_ID, "Bash", { command: `API_KEY=${API_VALUE} npm test` }, at(day3, 16, 4)),
      ...call(REPO, A_ID, "Bash", { command: "git status --short" }, at(day3, 16, 5)),
    ],
    `Login fix in ${OTHER_HOME}/app/src/auth.ts`,
    mtime(day3, 16, 10),
  );
  // Claude B, day2: the same file, an ordinary command.
  writeClaude(
    REPO,
    B_ID,
    [
      prompt(REPO, B_ID, "login again please", at(day2, 11, 0)),
      ...call(REPO, B_ID, "Bash", { command: "npm test" }, at(day2, 11, 1)),
      ...call(REPO, B_ID, "Edit", { file_path: path.join(REPO, "src/auth.ts"), old_string: "b", new_string: "c" }, at(day2, 11, 2), patch(2, 1)),
    ],
    `Follow-up in ${OTHER_HOME}/app/src/docs`,
    mtime(day2, 11, 5),
  );
  // Codex in the same project, day1: shares src/auth.ts with Claude.
  writeCodex(
    "019c0000-aaaa-bbbb-cccc-000000000011",
    day1,
    [
      ...codexHead(REPO, "019c0000-aaaa-bbbb-cccc-000000000011", day1, 12, 0, `codex login prompt ${GHP_Z}`),
      ...codexPatch("p1", day1, 12, 1, "*** Update File: src/auth.ts\n@@\n-a\n+b\n*** Update File: docs/codex.md\n@@\n-a\n+b"),
      ...codexCommand("c1", day1, 12, 2, `cd ${HOME}/work && npm test`),
    ],
    mtime(day1, 12, 5),
  );
  // A second project (Codex, day1) under the same home, so compare-folders shows both folders as ~.
  writeCodex(
    "019c0000-aaaa-bbbb-cccc-000000000022",
    day1,
    [
      ...codexHead(SIBLING, "019c0000-aaaa-bbbb-cccc-000000000022", day1, 11, 0, "beta login prompt"),
      ...codexPatch("q1", day1, 11, 1, "*** Update File: src/auth.ts\n@@\n-a\n+b\n*** Update File: docs/beta.md\n@@\n-a\n+b"),
    ],
    mtime(day1, 11, 5),
  );
});

afterAll(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const cliCache = new Map<string, { status: number | null; stdout: string; stderr: string }>();
/** Runs the CLI once per argument list against the throwaway home (stdin closed). */
function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const key = JSON.stringify(args);
  const hit = cliCache.get(key);
  if (hit) return hit;
  const res = spawnSync(process.execPath, [CLI, ...args], { env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], cwd: tmp });
  const out = { status: res.status, stdout: res.stdout, stderr: res.stderr };
  cliCache.set(key, out);
  return out;
}

/** The JSON output, with the documented `root` field removed so the rest can be checked for the home path. */
function withoutRoot(raw: string): { json: Record<string, unknown>; rest: string } {
  const json = JSON.parse(raw) as Record<string, unknown>;
  const root = typeof json.root === "string" ? json.root : undefined;
  return { json, rest: root ? raw.split(JSON.stringify(root)).join("") : raw };
}

function expectNoSecrets(label: string, text: string): void {
  for (const secret of SECRETS) expect(text, `${label} leaked ${secret}`).not.toContain(secret);
  expect(text, `${label} leaked a bearer token`).not.toMatch(/Bearer\s+sk-/i);
}

describe("CLI QA: digest, report and timeline scrub titles and paths in the data itself", () => {
  const start = new Date(2026, 11, 15, 10, 0).getTime();
  const end = new Date(2026, 11, 15, 10, 10).getTime();
  const now = new Date(2026, 11, 18, 0, 0).getTime();
  const row: SessionRow = {
    index: 1,
    id: "synth-home",
    agent: "claude-code",
    start,
    end,
    modified: end,
    toolCalls: 1,
    prompts: 1,
    subagents: 0,
    edited: 1,
    created: 0,
    outside: 0,
    added: 1,
    removed: 0,
    flags: 0,
    commands: 0,
    areas: [],
    title: `Work in /Users/me/secret-project/src/a.ts with ${GHP_A}`,
    titleFrom: "agent",
    files: ["/Users/me/secret-project/src/a.ts"],
  };
  const home = "/Users/me";

  test("digest: text, JSON, Markdown and HTML all write the home folder as ~ and mask secrets", () => {
    const d = buildDigest("/repo", [row], { now, home });
    for (const [label, out] of [
      ["text", digestText(d, "repo")],
      ["json", JSON.stringify(d)],
      ["md", digestMarkdown(d, "repo", { home })],
      ["html", digestHtml(d, "repo", { home })],
    ] as const) {
      expect(out, label).not.toContain("/Users/me");
      expect(out, label).not.toContain(GHP_A);
      expect(out, label).toContain("~/secret-project/src/a.ts");
    }
    expect(d.topFiles[0]!.path).toBe("~/secret-project/src/a.ts");
    expect(d.days[0]!.sessions[0]!.files).toEqual(["~/secret-project/src/a.ts"]);
    expect(d.root).toBe("/repo"); // the folder read stays as given; only titles and paths are scrubbed
  });

  test("report: JSON, Markdown and HTML all write the home folder as ~ and mask secrets", () => {
    const r = buildReport("/repo", [row], { now, home });
    for (const [label, out] of [
      ["json", JSON.stringify(r)],
      ["md", reportMarkdown(r, "repo", { home })],
      ["html", reportHtml(r, "repo", { home })],
    ] as const) {
      expect(out, label).not.toContain("/Users/me");
      expect(out, label).not.toContain(GHP_A);
      expect(out, label).toContain("~/secret-project/src/a.ts");
    }
    expect(r.sessions[0]!.files).toEqual(["~/secret-project/src/a.ts"]);
    expect(r.timeline.days[0]!.sessions[0]!.title).toContain("~/secret-project/src/a.ts");
  });

  test("timeline: text and JSON write the home folder as ~ and mask secrets in titles", () => {
    const t = buildTimeline("/repo", [row], { now, home });
    for (const [label, out] of [
      ["text", timelineText(t, "repo")],
      ["json", JSON.stringify(t)],
    ] as const) {
      expect(out, label).not.toContain("/Users/me");
      expect(out, label).not.toContain(GHP_A);
      expect(out, label).toContain("~/secret-project/src/a.ts");
    }
  });
});

describe("CLI QA: output masking across commands", () => {
  test("no command leaks a secret in its text, JSON or written files", () => {
    for (const args of [
      ["sessions", REPO, "--prompts"],
      ["sessions", REPO, "--prompts", "--json"],
      ["timeline", REPO, "--json"],
      ["stats", REPO, "--json"],
      ["heatmap", REPO, "--json"],
      ["files", REPO, "--json"],
      ["file-history", "src/auth.ts", "--folder", REPO],
      ["file-history", "src/auth.ts", "--folder", REPO, "--json"],
      ["commands", REPO, "--json"],
      ["overlaps", REPO, "--json"],
      ["digest", REPO, "--json"],
      ["report", REPO, "--json"],
      ["export", "latest", "--folder", REPO],
      ["export", "latest", "--folder", REPO, "--json"],
      ["export", "--folder", REPO, "--json"],
      ["search", "login", "--folder", REPO],
      ["search", "login", "--folder", REPO, "--json"],
      ["compare", "1", "2", "--folder", REPO, "--json"],
      ["compare-folders", REPO, SIBLING, "--json"],
      ["compare-agents", "claude-code", "codex", REPO, "--json"],
      ["projects", "--days", "30", "--json"],
      ["recap", REPO, "--json"],
      ["doctor", REPO],
    ]) {
      const res = run(args);
      expect(res.status, `${args.join(" ")}\n${res.stderr}`).toBe(0);
      expectNoSecrets(args.join(" "), res.stdout);
      expect(res.stderr, `${args.join(" ")} stderr`).toBe("");
    }
  }, 180_000);

  test("commands that promise the home folder written ~ do so in text and JSON (root excepted)", () => {
    // files: paths relative to the folder; commands: program and the masked example line.
    for (const args of [["files", REPO, "--json"], ["commands", REPO, "--json"]]) {
      const res = run(args);
      expect(res.stdout).not.toContain(HOME);
      expect(res.status).toBe(0);
    }
    expect(run(["commands", REPO, "--json"]).stdout).toContain("~/work");

    // projects: each folder under the home folder is written ~.
    const projects = JSON.parse(run(["projects", "--days", "30", "--json"]).stdout) as { projects: { folder: string; sessions: number }[] };
    expect(projects.projects.length).toBeGreaterThanOrEqual(2);
    for (const p of projects.projects) {
      expect(p.folder).not.toContain(HOME);
      expect(p.folder.startsWith("~")).toBe(true);
    }

    // timeline / stats / digest / report / overlaps / file-history: only the documented `root` is raw.
    for (const args of [
      ["timeline", REPO, "--json"],
      ["stats", REPO, "--json"],
      ["digest", REPO, "--json"],
      ["report", REPO, "--json"],
      ["overlaps", REPO, "--json"],
      ["file-history", "src/auth.ts", "--folder", REPO, "--json"],
    ]) {
      const res = run(args);
      expect(res.status, `${args.join(" ")}\n${res.stderr}`).toBe(0);
      const { rest } = withoutRoot(res.stdout);
      expect(rest, args.join(" ")).not.toContain(HOME);
      expect(rest, args.join(" ")).not.toContain(`${OTHER_HOME}/`); // scrubbed to ~
    }
    // digest/report/timeline text also write the home folder as ~.
    for (const args of [
      ["timeline", REPO],
      ["digest", REPO],
      ["report", REPO],
    ]) {
      const res = run(args);
      expect(res.status, `${args.join(" ")}\n${res.stderr}`).toBe(0);
      expect(res.stdout, args.join(" ")).not.toContain(HOME);
      expect(res.stdout, args.join(" ")).toContain("~");
      expect(res.stdout, args.join(" ")).not.toContain(`${OTHER_HOME}/`);
    }

    // compare-folders and compare-agents: scrubbed folders and files, no raw home anywhere.
    for (const args of [
      ["compare-folders", REPO, SIBLING, "--json"],
      ["compare-folders", REPO, SIBLING],
      ["compare-agents", "claude-code", "codex", REPO, "--json"],
      ["compare-agents", "claude-code", "codex", REPO],
    ]) {
      const res = run(args);
      expect(res.status, `${args.join(" ")}\n${res.stderr}`).toBe(0);
      expect(res.stdout, args.join(" ")).not.toContain(HOME);
    }
    const folders = JSON.parse(run(["compare-folders", REPO, SIBLING, "--json"]).stdout) as { a: { folder: string }; b: { folder: string } };
    expect(folders.a.folder.startsWith("~")).toBe(true);
    expect(folders.b.folder.startsWith("~")).toBe(true);

    // doctor: config paths under the home folder are written ~.
    const doctor = run(["doctor", REPO]);
    expect(doctor.status).toBe(0);
    expect(doctor.stdout).not.toContain(HOME);
    // The terminal search text and JSON keep the raw folder and snippet (only secrets are masked);
    // the shared search files scrub them (checked below).
    const searchText = run(["search", "login", "--folder", REPO]);
    expect(searchText.status).toBe(0);
    expect(searchText.stdout).toContain("login");
  }, 180_000);

  test("shareable files (export, digest, report, search --html/--md) scrub the home folder and secrets", () => {
    const out = path.join(tmp, "out");
    fs.mkdirSync(out, { recursive: true });
    const files: [string[], string][] = [
      [["export", "latest", "--folder", REPO, "--html", path.join(out, "session.html")], path.join(out, "session.html")],
      [["export", "latest", "--folder", REPO, "--md", path.join(out, "session.md")], path.join(out, "session.md")],
      [["export", "--folder", REPO, "--html", path.join(out, "overview.html")], path.join(out, "overview.html")],
      [["digest", REPO, "--md", path.join(out, "digest.md")], path.join(out, "digest.md")],
      [["report", REPO, "--html", path.join(out, "report.html")], path.join(out, "report.html")],
      [["search", "login", "--folder", REPO, "--md", path.join(out, "search.md")], path.join(out, "search.md")],
      [["search", "login", "--folder", REPO, "--html", path.join(out, "search.html")], path.join(out, "search.html")],
    ];
    for (const [args, file] of files) {
      const res = run(args);
      expect(res.status, `${args.join(" ")}\n${res.stderr}`).toBe(0);
      const body = fs.readFileSync(file, "utf8");
      expectNoSecrets(file, body);
      expect(body, file).not.toContain(HOME);
      expect(body, file).not.toContain(OTHER_HOME);
      if (file.endsWith(".html")) expect(body).not.toMatch(/https?:\/\//i);
    }
    // The terminal export (Markdown to stdout) is the same scrubbed document.
    const md = run(["export", "latest", "--folder", REPO]);
    expect(md.status).toBe(0);
    expectNoSecrets("export stdout", md.stdout);
    expect(md.stdout).not.toContain(HOME);
    expect(md.stdout).not.toContain(OTHER_HOME);
    const overview = run(["export", "--folder", REPO]);
    expect(overview.status).toBe(0);
    expectNoSecrets("export overview stdout", overview.stdout);
    expect(overview.stdout).not.toContain(HOME);
  }, 120_000);
});

describe("CLI QA: export exits on its own", () => {
  /** Spawns with stdin left open: a command that falls through to the MCP server would hang here. */
  function spawnOpenStdin(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [CLI, ...args], { env: ENV, stdio: ["pipe", "pipe", "pipe"], cwd: tmp });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
      child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error(`${args.join(" ")} did not exit with stdin open (it fell through to the MCP server?)`));
      }, 20_000);
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
  }

  test("export latest and export (overview) finish, print their document and never start stdio", async () => {
    const session = await spawnOpenStdin(["export", "latest", "--folder", REPO, "--json"]);
    expect(session.code).toBe(0);
    expect(session.stderr).toBe("");
    expect(session.stderr).not.toContain("ready on stdio");
    expect(JSON.parse(session.stdout)).toMatchObject({ kind: "session" });

    const overview = await spawnOpenStdin(["export", "--folder", REPO, "--json"]);
    expect(overview.code).toBe(0);
    expect(overview.stderr).toBe("");
    expect(overview.stderr).not.toContain("ready on stdio");
    expect(JSON.parse(overview.stdout)).toMatchObject({ kind: "overview" });
  }, 60_000);
});

describe("CLI QA: HELP's agent lists name every agent the parser takes", () => {
  const pipeLists = [...HELP.matchAll(/--agent (claude\|[a-z|-]+)/g)].map((m) => (m[1] ?? "").split("|"));

  test("the recap and sessions --agent lists: every id parseArgs accepts is listed and every listed id parses", () => {
    expect(pipeLists.length).toBe(2);
    for (const list of pipeLists) {
      for (const id of Object.keys(AGENT_LABELS)) {
        if (id === "auto") continue;
        expect(list, `${id} missing from --agent list`).toContain(id === "claude-code" ? "claude" : id);
      }
      for (const id of list) {
        const options = parseArgs(["sessions", "--agent", id], {});
        expect(String(options.agent), `--agent ${id} is in HELP but parseArgs rejects it`).toBe(id === "claude" ? "claude-code" : id);
      }
    }
  });

  test("the setup line names Qoder CLI and Qoder CLI CN, which setup prints", () => {
    const setupLine = HELP.slice(HELP.indexOf("vibe-atlas setup [dir]"), HELP.indexOf("vibe-atlas setup --write"));
    expect(setupLine).toContain("Qoder CLI, Qoder CLI CN, Factory Droid CLI, Devin CLI");
  });
});
