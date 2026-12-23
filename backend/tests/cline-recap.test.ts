import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import {
  CLINE_CANCELLED,
  CLINE_NO_EXIT,
  CLINE_NO_RESULT,
  CLINE_STILL_RUNNING,
  clineCwd,
  clineStores,
  findClineSessions,
  isClineTaskFile,
  parseClineSession,
  replaceBlocks,
} from "../src/cline-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { removeTempDir } from "./support/tmp.ts";

// Cline (the VS Code extension saoudrizwan.claude-dev) keeps each task in
// <globalStorage>/tasks/<taskId>/: api_conversation_history.json (Anthropic messages: tool_use
// blocks and their tool_result) and ui_messages.json (what the extension showed, with times). The
// shapes come from cline/cline at tag v3.88.1 (see src/cline-session.ts); the fixture is written by
// hand from those types, no real Cline run was captured. The story: a read, a replace_in_file, a
// new test file, a failing run, a skip added, a passing run, a denied README edit, a patched CI
// file, a force push whose exit code Cline did not record, a dev server still running, a refused
// rm -rf, and a build that never got a result.

const ROOT = path.resolve(path.sep, "work", "app");
/** `/work/app` swapped for ROOT in every string (on Windows that adds the drive letter). */
const rooted = (text: string) => text.replaceAll("/work/app", JSON.stringify(ROOT).slice(1, -1));
const dir = path.join(import.meta.dir, "fixtures", "cline-task");
const API = rooted(fs.readFileSync(path.join(dir, "api_conversation_history.json"), "utf8"));
const UI = fs.readFileSync(path.join(dir, "ui_messages.json"), "utf8");

// 2026-12-20T10:00:00Z, the fixture's clock.
const BASE = Date.UTC(2026, 11, 20, 10, 0, 0);
const at = (m: number, s = 0) => BASE + (m * 60 + s) * 1000;

describe("Cline task files onto the recap's touches", () => {
  const session = parseClineSession(API, ROOT, UI);
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("tools mapped: read_file, replace_in_file, write_to_file, execute_command, apply_patch; the folder is the one the first message names", () => {
    expect(session.agent).toBe("cline");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(12);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "read_file:read",
      "replace_in_file:edit",
      "write_to_file:edit",
      "execute_command:run",
      "replace_in_file:edit",
      "execute_command:run",
      "replace_in_file:edit",
      "apply_patch:edit",
      "execute_command:run",
      "execute_command:run",
      "execute_command:run",
      "execute_command:run",
    ]);
  });

  test("files, line counts from the SEARCH/REPLACE blocks, a new file, the patched CI file, the denied edit", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "src/parser.ts", "tests/parser.test.ts"]);
    expect([byPath["src/parser.ts"]!.edits, byPath["src/parser.ts"]!.added, byPath["src/parser.ts"]!.removed, byPath["src/parser.ts"]!.created]).toEqual([1, 2, 1, false]);
    // write_to_file's four lines, then a one-line replacement
    expect([byPath["tests/parser.test.ts"]!.edits, byPath["tests/parser.test.ts"]!.added, byPath["tests/parser.test.ts"]!.removed, byPath["tests/parser.test.ts"]!.created]).toEqual([2, 5, 1, true]);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed]).toEqual([2, 1]);
    // the denied README edit changed nothing
    expect(recap.failedEdits).toBe(1);
    expect(session.touches.find((t) => t.kind === "read")!.paths).toEqual([path.join(ROOT, "src", "parser.ts")]);
  });

  test("command outcomes: exit codes, no exit code recorded, still running, refused, no result", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit ?? null, t.summary ?? null, !!t.notRun, t.resultUnknown ?? null])).toEqual([
      ["npm test", 1, "fail", false, null],
      ["npm test", 0, "pass", false, null],
      ["git push --force origin fix", null, null, false, CLINE_NO_EXIT],
      ["npm run dev", null, null, false, CLINE_STILL_RUNNING],
      ["rm -rf build", null, null, true, null],
      ["npm run build", null, null, false, CLINE_NO_RESULT],
    ]);
    expect(recap.checks.map((c) => [c.kind, c.outcome])).toEqual([
      ["test", "fail"],
      ["test", "pass"],
      ["build", "unknown"],
    ]);
  });

  test("times: the UI messages of each turn, the task, the span", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(5, 30));
    expect(session.touches[0]!.at).toBe(at(0, 5));
    expect(session.touches.find((t) => t.command === "git push --force origin fix")!.at).toBe(at(4));
  });

  test("the checklist: a skip added to the test, CI touched, a force push and rm -rf", () => {
    expect(item("tests-weakened")?.status).toBe("look");
    expect(item("sensitive")?.status).toBe("look");
    expect(item("commands")?.status).toBe("look");
  });

  test("the prompt only when asked", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    parseClineSession(API, ROOT, UI, undefined, meta);
    expect(meta.prompt).toBe("Fix the parser bug and add a test");
    const quiet: TranscriptMeta = {};
    parseClineSession(API, ROOT, UI, undefined, quiet);
    expect(quiet.prompt).toBeUndefined();
  });
});

describe("Cline: the other shapes a task can hold", () => {
  const user = (...text: string[]) => ({ role: "user", content: text.map((t) => ({ type: "text", text: t })) });
  const assistant = (text: string) => ({ role: "assistant", content: [{ type: "text", text }] });
  const env = `<environment_details>\n# Current Working Directory (${ROOT.replaceAll("\\", "/")}) Files\nx\n</environment_details>`;

  test("the XML prompt of older versions: tags in the assistant's text, results as `[tool for 'x'] Result:` text", () => {
    const api = [
      user("<task>\nmake it work\n</task>", env),
      assistant("<write_to_file>\n<path>a.ts</path>\n<content>\nline 1\nline 2 </content> kept\n</content>\n</write_to_file>"),
      user("[write_to_file for 'a.ts'] Result:\nThe content was successfully saved to a.ts."),
      assistant("<replace_in_file>\n<path>a.ts</path>\n<diff>\n<<<<<<< SEARCH\nline 1\n=======\nline one\n>>>>>>> REPLACE\n</diff>\n</replace_in_file>"),
      user("[replace_in_file for 'a.ts'] Result:\nThe tool execution failed with the following error:\n<error>\nThe SEARCH block did not match\n</error>"),
      assistant("<execute_command>\n<command>make</command>\n<requires_approval>false</requires_approval>\n</execute_command>"),
      user("[execute_command for 'make'] Result:\nCommand failed with exit code 2.\nOutput:\nmake: *** error"),
      assistant("<attempt_completion>\n<result>done</result>\n</attempt_completion>"),
    ];
    const parsed = parseClineSession(JSON.stringify(api), ROOT);
    expect(parsed.toolCalls).toBe(4);
    expect(parsed.touches.map((t) => [t.tool, t.kind, t.added ?? null, !!t.failed, t.exit ?? null])).toEqual([
      ["write_to_file", "edit", 2, false, null],
      ["replace_in_file", "edit", 1, true, null],
      ["execute_command", "run", null, true, 2],
    ]);
    expect(parsed.touches[0]!.paths).toEqual([path.join(ROOT, "a.ts")]);
  });

  test("cancelled, terminated by a signal, a command Cline named but never ran, a call the task ended on", () => {
    const call = (id: string, command: string) => ({ role: "assistant", content: [{ type: "tool_use", id, name: "execute_command", input: { command } }] });
    const result = (id: string, text: string) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: `[execute_command for 'x'] Result:\n${text}` }] }] });
    const api = [
      user("<task>t</task>", env),
      call("a", "sleep 99"),
      result("a", "Command cancelled. \nOutput captured before cancellation:\n..."),
      call("b", "./run"),
      result("b", "Command terminated by signal SIGKILL."),
      call("c", "curl x"),
      result("c", "Command execution blocked by CLINE_COMMAND_PERMISSIONS: curl is not allowed. You must try a different approach."),
      call("d", "make"),
    ];
    const runs = parseClineSession(JSON.stringify(api), ROOT).touches;
    expect(runs.map((t) => [!!t.failed, t.exit ?? null, !!t.notRun, t.resultUnknown ?? null])).toEqual([
      [false, null, false, CLINE_CANCELLED],
      [true, null, false, null],
      [false, null, true, null],
      [false, null, false, CLINE_NO_RESULT],
    ]);
  });

  test("an edit with no result did not happen; apply_patch's add and delete; search tools", () => {
    const api = [
      user("<task>t</task>", env),
      { role: "assistant", content: [{ type: "tool_use", id: "e", name: "write_to_file", input: { path: "b.ts", content: "x\n" } }] },
      user("nothing"),
      { role: "assistant", content: [{ type: "tool_use", id: "p", name: "apply_patch", input: { input: "*** Begin Patch\n*** Add File: n.ts\n+one\n+two\n*** Delete File: old.ts\n*** End Patch" } }, { type: "tool_use", id: "s", name: "search_files", input: { path: "src", regex: "x" } }, { type: "tool_use", id: "l", name: "list_files", input: { path: ".", recursive: "true" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "p", content: "[apply_patch for ''] Result:\nThe content was successfully saved to n.ts." }, { type: "tool_result", tool_use_id: "s", content: "[search_files for 'src'] Result:\nFound 0 results." }] },
    ];
    const t = parseClineSession(JSON.stringify(api), ROOT).touches;
    expect(t.map((x) => [x.tool, x.kind, x.paths.map((p) => path.relative(ROOT, p) || "."), !!x.failed, !!x.created, !!x.deleted])).toEqual([
      ["write_to_file", "edit", ["b.ts"], true, false, false],
      ["apply_patch", "edit", ["n.ts"], false, true, false],
      ["apply_patch", "edit", ["old.ts"], false, false, true],
      ["search_files", "search", ["src"], false, false, false],
      ["list_files", "search", ["."], false, false, false],
    ]);
  });

  test("SEARCH/REPLACE blocks, both marker styles; the folder in the environment details", () => {
    expect(replaceBlocks("------- SEARCH\na\nb\n=======\nc\n+++++++ REPLACE\n\n------- SEARCH\nx\n=======\n+++++++ REPLACE")).toEqual([
      { search: "a\nb", replace: "c" },
      { search: "x", replace: "" },
    ]);
    expect(replaceBlocks("<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE")).toEqual([{ search: "a", replace: "b" }]);
    expect(clineCwd("# Current Working Directory (/home/me/app) Files\n")).toBe("/home/me/app");
    expect(clineCwd("# Current Working Directory (C:/Users/me/app) Files\n")).toBe("C:/Users/me/app");
    expect(clineCwd("# Current Working Directory (Primary: app) Files\n")).toBeUndefined();
  });

  test("the storage folders: ours, else VS Code's variants per system and ~/.cline/data", () => {
    const withOurs = clineStores({ VIBE_ATLAS_CLINE_DIR: path.join("x", "store") });
    expect(withOurs).toEqual([path.join("x", "store")]);
    const saved = process.env.VIBE_ATLAS_CLINE_DIR;
    delete process.env.VIBE_ATLAS_CLINE_DIR;
    try {
      const mac = clineStores({}, "darwin").map((s) => s.split(path.sep).join("/"));
      expect(mac[0]).toMatch(/Library\/Application Support\/Code\/User\/globalStorage\/saoudrizwan\.claude-dev$/);
      expect(mac.some((s) => /\/Cursor\/User\/globalStorage\/saoudrizwan\.claude-dev$/.test(s))).toBe(true);
      expect(mac.at(-1)).toMatch(/\.cline\/data$/);
      expect(clineStores({ XDG_CONFIG_HOME: path.join("cfg") }, "linux").map((s) => s.split(path.sep).join("/"))[0]).toMatch(/cfg\/Code\/User\/globalStorage\/saoudrizwan\.claude-dev$/);
      expect(clineStores({ APPDATA: path.join("app", "data") }, "win32").map((s) => s.split(path.sep).join("/"))[0]).toMatch(/app\/data\/Code\/User\/globalStorage\/saoudrizwan\.claude-dev$/);
      expect(clineStores({ CLINE_DIR: path.join("c") }, "linux").at(-1)).toBe(path.resolve("c", "data"));
    } finally {
      if (saved !== undefined) process.env.VIBE_ATLAS_CLINE_DIR = saved;
    }
  });
});

describe("Cline tasks on disk", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-cline-"));
  afterAll(() => removeTempDir(tmp));
  const repo = path.join(tmp, "app");
  const store = path.join(tmp, "globalStorage");
  const env = { VIBE_ATLAS_CLINE_DIR: store, VIBE_ATLAS_COPILOT_DIR: path.join(tmp, "copilot"), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), VIBE_ATLAS_OPENCODE_DIR: path.join(tmp, "opencode") };
  const id = String(at(0));
  const task = path.join(store, "tasks", id);
  const apiFile = path.join(task, "api_conversation_history.json");
  const modified = new Date(at(5, 40));

  beforeAll(() => {
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    fs.mkdirSync(task, { recursive: true });
    fs.writeFileSync(apiFile, API.replaceAll(JSON.stringify(ROOT).slice(1, -1), JSON.stringify(repo).slice(1, -1)));
    fs.writeFileSync(path.join(task, "ui_messages.json"), UI);
    fs.utimesSync(apiFile, modified, modified);
    // A task started elsewhere, and one whose folder only state/taskHistory.json names.
    const other = path.join(store, "tasks", "1797760900000");
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, "api_conversation_history.json"), JSON.stringify([{ role: "user", content: [{ type: "text", text: `<task>x</task>\n# Current Working Directory (${path.join(tmp, "elsewhere").replaceAll("\\", "/")}) Files\n` }] }]));
    const viaHistory = path.join(store, "tasks", "1797760700000");
    fs.mkdirSync(viaHistory, { recursive: true });
    fs.writeFileSync(path.join(viaHistory, "ui_messages.json"), "[]");
    fs.mkdirSync(path.join(store, "state"), { recursive: true });
    fs.writeFileSync(path.join(store, "state", "taskHistory.json"), JSON.stringify([{ id: "1797760700000", ts: at(0), task: "x", cwdOnTaskInitialization: path.join(tmp, "history-folder"), tokensIn: 0, tokensOut: 0, totalCost: 0 }]));
  });

  test("found for its folder (from the first message), with the others' folders kept apart", async () => {
    const found = await findClineSessions([repo], env);
    expect(found.map((s) => [s.id, s.agent, s.file])).toEqual([[id, "cline", apiFile]]);
    expect((await findClineSessions([path.join(tmp, "history-folder")], env)).map((s) => s.id)).toEqual(["1797760700000"]);
    expect(await findClineSessions([path.join(tmp, "nowhere")], env)).toEqual([]);
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["cline"]);
    expect(await findSessions([repo], "codex", env)).toEqual([]);
  });

  test("the newest folders, and the nearest one above a subfolder", async () => {
    const folders = await newestSessionFolders("cline", env);
    expect(folders.map((f) => f.dir)).toContain(repo);
    expect(await nearestSessionFolder(path.join(repo, "src"), "auto", env)).toBe(repo);
  });

  test("sessions lists it as Cline", async () => {
    const list = await listSessions([repo], { env });
    expect(list.rows.map((r) => [r.agent, r.edited, r.created])).toEqual([["cline", 3, 1]]);
    expect(sessionsText(list)).toContain("Cline");
  });

  test("the text recap names Cline and the task", async () => {
    const found = await findClineSessions([repo], env);
    const text = recapText(buildRecap(await loadSession(found[0]!, repo), [repo]));
    expect(text).toContain(`Cline session ${id.slice(0, 8)}`);
    expect(text).toContain("Before you trust it");
  });

  test("a task given by either file or by its folder: told apart by name, named by its folder", async () => {
    expect(await isClineTaskFile(apiFile)).toBe(true);
    expect(await isClineTaskFile(path.join(task, "ui_messages.json"))).toBe(true);
    expect(await isClineTaskFile(path.join(repo, "package.json"))).toBe(false);
    expect(await agentOfFile(apiFile)).toBe("cline");
    for (const given of [apiFile, path.join(task, "ui_messages.json"), task]) {
      const session = await loadSession(await pickSession([], given, repo), repo);
      expect([session.agent, session.id, session.cwd]).toEqual(["cline", id, repo]);
    }
  });

  test("--agent cline", () => {
    expect(parseArgs(["recap", "--agent", "cline"], {}).agent).toBe("cline");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });
});
