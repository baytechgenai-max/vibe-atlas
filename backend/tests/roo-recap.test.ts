import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { findClineSessions, isClineTaskFile } from "../src/cline-session.ts";
import { rooBlocks, rooCwd, findKiloSessions, findRooSessions, isRooTaskFile, kiloStores, loadRooSession, newestKiloFolders, newestRooFolders, parseRooSession, rooNoExit, rooNoResult, rooStillRunning, rooStores } from "../src/roo-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { hasSqlite3, story, v1Sql, writeDb } from "./support/opencode-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// Roo Code (rooveterinaryinc.roo-cline) keeps each task in <globalStorage>/tasks/<taskId>/:
// api_conversation_history.json (Anthropic messages, each with a `ts`: native tool_use blocks and
// their tool_result), ui_messages.json, history_item.json. Kilo Code's earlier extension used the same
// layout; Kilo 7 keeps sessions in kilo.db with OpenCode 1.x's shapes. The shapes come from
// RooCodeInc/Roo-Code v3.54.0 / v3.35.0 and Kilo-Org/kilocode v7.10.0 (see src/roo-session.ts); the
// fixtures are written by hand from those types, nothing was installed or run. The native story: a read,
// an apply_diff, a new test file, a failing run, a skip added through `edit` (the result carrying
// approval feedback), a passing run, a denied README edit, a patched CI file, a force push whose exit
// code Roo did not record, a dev server still running, a refused rm -rf, a timed-out and a signalled
// command, a failed edit and read, an edit_file creating a file, search tools, a skipped new_task and a
// build with no result.

const ROOT = path.resolve(path.sep, "work", "app");
const rooted = (text: string) => text.replaceAll("/work/app", JSON.stringify(ROOT).slice(1, -1));
const fixtures = path.join(import.meta.dir, "fixtures");
const API = rooted(fs.readFileSync(path.join(fixtures, "roo-task", "api_conversation_history.json"), "utf8"));
const UI = fs.readFileSync(path.join(fixtures, "roo-task", "ui_messages.json"), "utf8");
const XML = rooted(fs.readFileSync(path.join(fixtures, "roo-xml-task", "api_conversation_history.json"), "utf8"));

const BASE = Date.UTC(2026, 11, 20, 10, 0, 0);
const at = (m: number, s = 0) => BASE + (m * 60 + s) * 1000;
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");

describe("Roo Code native tool calls onto the recap's touches", () => {
  const session = parseRooSession(API, ROOT, UI);
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("tools mapped; the folder is the one the first message names", () => {
    expect(session.agent).toBe("roo");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(21);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}:${rel(t.paths[0] ?? ROOT) || "."}`)).toEqual([
      "read_file:read:src/sum.ts",
      "apply_diff:edit:src/sum.ts",
      "write_to_file:edit:tests/sum.test.ts",
      "execute_command:run:.",
      "edit:edit:tests/sum.test.ts",
      "execute_command:run:.",
      "apply_diff:edit:README.md",
      "apply_patch:edit:.github/workflows/ci.yml",
      "execute_command:run:.",
      "execute_command:run:.",
      "execute_command:run:.",
      "execute_command:run:.",
      "execute_command:run:.",
      "edit:edit:src/missing.ts",
      "read_file:read:src/gone.ts",
      "edit_file:edit:docs/notes.md",
      "search_files:search:src",
      "list_files:search:.",
      "execute_command:run:.",
    ]);
  });

  test("files, line counts from the SEARCH/REPLACE blocks, new files told by the result, the denied and failed edits", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/notes.md", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed, byPath["src/sum.ts"]!.created]).toEqual([1, 1, 1, false]);
    // write_to_file's six lines (operation: created), then a one-line replacement
    expect([byPath["tests/sum.test.ts"]!.edits, byPath["tests/sum.test.ts"]!.added, byPath["tests/sum.test.ts"]!.removed, byPath["tests/sum.test.ts"]!.created]).toEqual([2, 7, 1, true]);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.created]).toEqual([5, true]);
    expect([byPath["docs/notes.md"]!.added, byPath["docs/notes.md"]!.created]).toEqual([2, true]);
    // the denied README edit and the edit with no match changed nothing
    expect(recap.failedEdits).toBe(2);
    expect(session.touches.filter((t) => t.kind === "read").map((t) => [rel(t.paths[0]!), !!t.failed])).toEqual([
      ["src/sum.ts", false],
      ["src/gone.ts", true],
    ]);
  });

  test("command outcomes: exit codes, no exit code recorded, still running, refused, timed out, signalled, no result", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit ?? null, t.summary ?? null, !!t.notRun, !!t.timedOut, !!t.failed, t.resultUnknown ?? null])).toEqual([
      ["npm test", 1, "fail", false, false, true, null],
      ["npm test", 0, "pass", false, false, false, null],
      ["git push --force origin main", null, null, false, false, false, rooNoExit("roo")],
      ["npm run dev", null, null, false, false, false, rooStillRunning()],
      ["rm -rf build", null, null, true, false, false, null],
      ["sleep 999", null, null, false, true, true, null],
      ["make", null, null, false, false, true, null],
      ["npm run build", null, null, false, false, false, rooNoResult("roo")],
    ]);
    expect(recap.checks.slice(0, 2).map((c) => [c.kind, c.outcome])).toEqual([
      ["test", "fail"],
      ["test", "pass"],
    ]);
  });

  test("times: the ts of each message (a result's, for its call), the span, the first prompt", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(12, 2));
    expect(session.touches[0]!.at).toBe(at(0, 6));
    expect(session.touches.find((t) => t.command === "git push --force origin main")!.at).toBe(at(8, 40));
  });

  test("the checklist: a skip added to the test, CI touched, a force push and rm -rf", () => {
    expect(item("tests-weakened")?.status).toBe("look");
    expect(item("sensitive")?.status).toBe("look");
    expect(item("commands")?.status).toBe("look");
  });

  test("the prompt only when asked", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    parseRooSession(API, ROOT, UI, undefined, meta);
    expect(meta.prompt).toBe("Fix the float rounding in sum and add docs");
    const quiet: TranscriptMeta = {};
    parseRooSession(API, ROOT, UI, undefined, quiet);
    expect(quiet.prompt).toBeUndefined();
  });

  test("with no UI file the API file's own times serve", () => {
    const alone = parseRooSession(API, ROOT);
    expect([alone.start, alone.end, alone.firstPrompt]).toEqual([at(0), at(12), at(0)]);
  });
});

describe("Roo Code: the XML era and the other tools", () => {
  test("XML tags in the assistant's text, results as `[tool for 'x'] Result:` and a text block, several files in one call", () => {
    const parsed = parseRooSession(XML, ROOT);
    expect(parsed.toolCalls).toBe(8);
    expect(parsed.touches.map((t) => [t.tool, t.paths[0] ? rel(t.paths[0]) : ".", t.added ?? null, t.removed ?? null, !!t.failed, !!t.created, t.exit ?? null])).toEqual([
      ["read_file", "src/a.ts", null, null, false, false, null],
      ["read_file", "src/gone.ts", null, null, true, false, null],
      ["apply_diff", "src/a.ts", 2, 1, false, false, null],
      ["insert_content", "docs/api.md", 3, 0, false, true, null],
      ["search_and_replace", "src/b.ts", 2, 1, false, false, null],
      ["apply_diff", "src/a.ts", 1, 1, false, false, null],
      ["apply_diff", "src/b.ts", 1, 1, true, false, null],
      ["write_to_file", "src/c.ts", 2, 0, false, true, null],
      ["execute_command", ".", null, null, false, false, 0],
    ]);
    expect(parsed.firstPrompt).toBe(Date.UTC(2026, 11, 19, 15, 0, 0));
  });

  test("search_replace, edit_file over an existing file, no change needed, an approval that comes with feedback, tools that touch nothing", () => {
    const user = (ts: number, ...blocks: unknown[]) => ({ role: "user", ts, content: blocks });
    const use = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });
    const res = (id: string, content: string) => ({ type: "tool_result", tool_use_id: id, content });
    const env = `<environment_details>\n# Current Workspace Directory (${ROOT.replaceAll("\\", "/")}) Files\nx\n</environment_details>`;
    const api = [
      user(1, { type: "text", text: "<task>t</task>" }, { type: "text", text: env }),
      { role: "assistant", ts: 2, content: [use("a", "search_replace", { file_path: "a.ts", old_string: "x\ny", new_string: "x\nz\nw" }), use("b", "edit_file", { file_path: "b.ts", old_string: "same", new_string: "same" }), use("c", "write_file", { path: "c.ts", content: "1\n2\n3\n" }), use("d", "ask_followup_question", { question: "?" }), use("e", "switch_mode", { mode_slug: "debug" })] },
      user(3, res("a", JSON.stringify({ status: "approved", feedback: "yes" }) + "\n\n" + JSON.stringify({ path: "a.ts", operation: "modified" })), res("b", "No changes needed for 'b.ts'"), res("c", JSON.stringify({ path: "c.ts", operation: "created" })), res("d", "<answer>x</answer>"), res("e", "Switched")),
      { role: "assistant", ts: 4, content: [use("f", "edit_file", { file_path: "d.ts", old_string: "a", new_string: "b" })] },
      user(5, res("f", "Failed to read file: /x/d.ts\n\n<error_details>\nRead error: ENOENT\n</error_details>")),
    ];
    const parsed = parseRooSession(JSON.stringify(api), ROOT);
    expect(parsed.toolCalls).toBe(6);
    expect(parsed.touches.map((t) => [t.tool, rel(t.paths[0]!), t.added ?? null, t.removed ?? null, !!t.failed, !!t.created])).toEqual([
      ["search_replace", "a.ts", 2, 1, false, false],
      ["edit_file", "b.ts", 0, 0, false, false],
      ["write_file", "c.ts", 3, 0, false, true],
      ["edit_file", "d.ts", 1, 1, true, false],
    ]);
  });

  test("a call the task ended on, a skipped call, a reasoning item between messages", () => {
    const api = [
      { role: "user", ts: 1, content: [{ type: "text", text: "<task>t</task>" }] },
      { type: "reasoning", summary: [], ts: 2 },
      { role: "assistant", ts: 3, content: [{ type: "tool_use", id: "a", name: "write_to_file", input: { path: "x.ts", content: "a\n" } }, { type: "tool_use", id: "b", name: "write_to_file", input: { path: "y.ts", content: "a\n" } }] },
      { role: "user", ts: 4, content: [{ type: "tool_result", tool_use_id: "a", content: "Skipping tool [write_to_file for 'x.ts'] due to user rejecting a previous tool.", is_error: true }] },
    ];
    const parsed = parseRooSession(JSON.stringify(api), ROOT);
    expect(parsed.touches.map((t) => [rel(t.paths[0]!), !!t.failed])).toEqual([
      ["x.ts", true],
      ["y.ts", true],
    ]);
  });

  test("SEARCH/REPLACE blocks carry Roo's :start_line: and ------- lines; the folder in the environment details", () => {
    expect(rooBlocks("<<<<<<< SEARCH\n:start_line:3\n-------\na\nb\n=======\nc\n>>>>>>> REPLACE\n\n<<<<<<< SEARCH\n:start_line:9\n-------\nx\n=======\n>>>>>>> REPLACE")).toEqual([
      { search: "a\nb", replace: "c" },
      { search: "x", replace: "" },
    ]);
    expect(rooCwd("# Current Workspace Directory (/home/me/app) Files\n")).toBe("/home/me/app");
    expect(rooCwd("# Current Workspace Directory (C:/Users/me/app) Files\n")).toBe("C:/Users/me/app");
    expect(rooCwd("# Current Working Directory (/old/app) Files\n")).toBe("/old/app");
    expect(rooCwd("# Current Workspace Directory (Primary: app) Files\n")).toBeUndefined();
  });

  test("the storage folders: ours, else each editor's globalStorage per system, and the Roo CLI's", () => {
    expect(rooStores({ VIBE_ATLAS_ROO_DIR: path.join("x", "store") })).toEqual([path.join("x", "store")]);
    expect(kiloStores({ VIBE_ATLAS_KILO_DIR: path.join("x", "kilo") })).toEqual([path.join("x", "kilo")]);
    const saved = [process.env.VIBE_ATLAS_ROO_DIR, process.env.VIBE_ATLAS_KILO_DIR];
    delete process.env.VIBE_ATLAS_ROO_DIR;
    delete process.env.VIBE_ATLAS_KILO_DIR;
    try {
      const posix = (list: string[]) => list.map((s) => s.split(path.sep).join("/"));
      const mac = posix(rooStores({}, "darwin"));
      expect(mac[0]).toMatch(/Library\/Application Support\/Code\/User\/globalStorage\/rooveterinaryinc\.roo-cline$/);
      expect(mac.some((s) => /\/Windsurf\/User\/globalStorage\/rooveterinaryinc\.roo-cline$/.test(s))).toBe(true);
      expect(mac.at(-1)).toMatch(/\.vscode-mock\/global-storage$/);
      expect(posix(rooStores({ XDG_CONFIG_HOME: "cfg" }, "linux"))[0]).toMatch(/cfg\/Code\/User\/globalStorage\/rooveterinaryinc\.roo-cline$/);
      expect(posix(rooStores({ APPDATA: path.join("app", "data") }, "win32"))[0]).toMatch(/app\/data\/Code\/User\/globalStorage\/rooveterinaryinc\.roo-cline$/);
      expect(posix(kiloStores({}, "darwin"))[0]).toMatch(/Library\/Application Support\/Code\/User\/globalStorage\/kilocode\.kilo-code$/);
      expect(posix(kiloStores({ XDG_CONFIG_HOME: "cfg" }, "linux")).some((s) => /cfg\/VSCodium\/User\/globalStorage\/kilocode\.kilo-code$/.test(s))).toBe(true);
    } finally {
      if (saved[0] !== undefined) process.env.VIBE_ATLAS_ROO_DIR = saved[0];
      if (saved[1] !== undefined) process.env.VIBE_ATLAS_KILO_DIR = saved[1];
    }
  });
});

describe("Roo Code tasks on disk", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-roo-"));
  afterAll(() => removeTempDir(tmp));
  const repo = path.join(tmp, "app");
  const store = path.join(tmp, "globalStorage");
  const none = path.join(tmp, "none");
  const env = { VIBE_ATLAS_ROO_DIR: store, VIBE_ATLAS_KILO_DIR: none, VIBE_ATLAS_CLINE_DIR: none, VIBE_ATLAS_COPILOT_DIR: path.join(tmp, "copilot"), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), VIBE_ATLAS_OPENCODE_DIR: path.join(tmp, "opencode") };
  const id = "0193f0a1-7c2e-7b11-9a53-4d6e8f0a1b22";
  const childId = "0193f0a2-1111-7b11-9a53-4d6e8f0a1b33";
  const task = path.join(store, "tasks", id);
  const apiFile = path.join(task, "api_conversation_history.json");
  const modified = new Date(at(12, 30));
  const local = (text: string) => text.replaceAll(JSON.stringify(ROOT).slice(1, -1), JSON.stringify(repo).slice(1, -1));

  beforeAll(() => {
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    fs.mkdirSync(task, { recursive: true });
    fs.writeFileSync(apiFile, local(API));
    fs.writeFileSync(path.join(task, "ui_messages.json"), UI);
    fs.utimesSync(apiFile, modified, modified);
    // Its folder is in the history item, which names no child.
    fs.writeFileSync(path.join(task, "history_item.json"), JSON.stringify({ id, number: 1, ts: at(12), task: "Fix the float rounding", tokensIn: 0, tokensOut: 0, totalCost: 0, workspace: repo, childIds: [childId] }));
    // A task it delegated: its own folder, `parentTaskId` of its history item; it wrote one file.
    const child = path.join(store, "tasks", childId);
    fs.mkdirSync(child, { recursive: true });
    const childApi = [
      { role: "user", ts: at(13), content: [{ type: "text", text: `<task>Add a changelog</task>` }, { type: "text", text: `<environment_details>\n# Current Workspace Directory (${repo.replaceAll("\\", "/")}) Files\nx\n</environment_details>` }] },
      { role: "assistant", ts: at(13, 5), content: [{ type: "tool_use", id: "c1", name: "write_to_file", input: { path: "CHANGELOG.md", content: "# Changes\n- rounding\n" } }] },
      { role: "user", ts: at(13, 9), content: [{ type: "tool_result", tool_use_id: "c1", content: JSON.stringify({ path: "CHANGELOG.md", operation: "created" }) }] },
    ];
    fs.writeFileSync(path.join(child, "api_conversation_history.json"), JSON.stringify(childApi));
    fs.writeFileSync(path.join(child, "history_item.json"), JSON.stringify({ id: childId, rootTaskId: id, parentTaskId: id, number: 2, ts: at(13), task: "Add a changelog", tokensIn: 0, tokensOut: 0, totalCost: 0, workspace: repo }));
    // A task started elsewhere with no history item (older versions kept their history in VS Code's own state): the folder is in its first message.
    const other = path.join(store, "tasks", "0193f0a3-2222-7b11-9a53-4d6e8f0a1b44");
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, "api_conversation_history.json"), JSON.stringify([{ role: "user", ts: at(1), content: [{ type: "text", text: `<task>x</task>` }, { type: "text", text: `# Current Workspace Directory (${path.join(tmp, "elsewhere").replaceAll("\\", "/")}) Files\n` }] }]));
    // A task whose folder only `_index.json` names.
    const viaIndex = path.join(store, "tasks", "0193f0a4-3333-7b11-9a53-4d6e8f0a1b55");
    fs.mkdirSync(viaIndex, { recursive: true });
    fs.writeFileSync(path.join(viaIndex, "api_conversation_history.json"), "[]");
    fs.writeFileSync(path.join(store, "tasks", "_index.json"), JSON.stringify({ version: 1, entries: [{ id: "0193f0a4-3333-7b11-9a53-4d6e8f0a1b55", ts: at(0), task: "x", number: 3, tokensIn: 0, tokensOut: 0, totalCost: 0, workspace: path.join(tmp, "index-folder") }] }));
  });

  test("found for its folder (its history item), the delegated task read with it and not listed, the others' folders kept apart", async () => {
    const found = await findRooSessions([repo], env);
    expect(found.map((s) => [s.id, s.agent, s.file, s.children?.length])).toEqual([[id, "roo", apiFile, 1]]);
    expect((await findRooSessions([path.join(tmp, "elsewhere")], env)).map((s) => s.id)).toEqual(["0193f0a3-2222-7b11-9a53-4d6e8f0a1b44"]);
    expect((await findRooSessions([path.join(tmp, "index-folder")], env)).map((s) => s.id)).toEqual(["0193f0a4-3333-7b11-9a53-4d6e8f0a1b55"]);
    expect(await findRooSessions([path.join(tmp, "nowhere")], env)).toEqual([]);
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["roo"]);
    expect(await findSessions([repo], "cline", env)).toEqual([]);
    expect(await findClineSessions([repo], env)).toEqual([]);
  });

  test("the newest folders, and the nearest one above a subfolder", async () => {
    expect((await newestRooFolders(env)).map((f) => f.dir)).toContain(repo);
    expect((await newestSessionFolders("roo", env)).map((f) => f.dir)).toContain(repo);
    expect(await nearestSessionFolder(path.join(repo, "src"), "auto", env)).toBe(repo);
  });

  test("the delegated task is a sub-agent: its edit is the session's", async () => {
    const [found] = await findRooSessions([repo], env);
    const parsed = await loadSession(found!, repo);
    expect([parsed.agent, parsed.id, parsed.cwd, parsed.subagents, parsed.toolCalls]).toEqual(["roo", id, repo, 1, 22]);
    expect(parsed.touches.some((t) => t.paths[0] === path.join(repo, "CHANGELOG.md") && t.created)).toBe(true);
    // the same from the file, with no listing: the storage's history names the child
    const byFile = await loadRooSession({ id: "api_conversation_history.json", file: apiFile, modified: 0 }, repo);
    expect([byFile.id, byFile.subagents, byFile.toolCalls]).toEqual([id, 1, 22]);
  });

  test("sessions lists it as Roo Code, once", async () => {
    const list = await listSessions([repo], { env });
    expect(list.rows.map((r) => [r.agent, r.edited, r.created])).toEqual([["roo", 5, 4]]);
    expect(sessionsText(list)).toContain("Roo Code");
  });

  test("the text recap names Roo Code and the task", async () => {
    const [found] = await findRooSessions([repo], env);
    const text = recapText(buildRecap(await loadSession(found!, repo), [repo]));
    expect(text).toContain(`Roo Code session ${id.slice(0, 8)}`);
    expect(text).toContain("Before you trust it");
  });

  test("a task given by either file or by its folder: told from a Cline task by its folder or its first message", async () => {
    expect(await isRooTaskFile(apiFile, env)).toBe("roo");
    expect(await isRooTaskFile(path.join(task, "ui_messages.json"), env)).toBe("roo");
    expect(await isRooTaskFile(path.join(repo, "package.json"), env)).toBeUndefined();
    expect(await agentOfFile(apiFile)).toBe("roo");
    // Cline's own file name, but not Cline's: a Roo task copied elsewhere is told by what it holds, a Cline task is not Roo's.
    const copy = path.join(tmp, "copy", "tasks", "x");
    fs.mkdirSync(copy, { recursive: true });
    fs.writeFileSync(path.join(copy, "api_conversation_history.json"), local(API));
    expect(await isRooTaskFile(path.join(copy, "api_conversation_history.json"), env)).toBe("roo");
    const cline = path.join(tmp, "clinecopy", "tasks", "1797760800000");
    fs.mkdirSync(cline, { recursive: true });
    fs.writeFileSync(path.join(cline, "api_conversation_history.json"), JSON.stringify([{ role: "user", content: [{ type: "text", text: "<task>x</task>\n# Current Working Directory (/a/b) Files\n" }] }]));
    expect(await isRooTaskFile(path.join(cline, "api_conversation_history.json"), env)).toBeUndefined();
    expect(await isClineTaskFile(path.join(cline, "api_conversation_history.json"))).toBe(true);
    expect(await agentOfFile(path.join(cline, "api_conversation_history.json"))).toBe("cline");
    for (const given of [apiFile, path.join(task, "ui_messages.json"), task]) {
      const session = await loadSession(await pickSession([], given, repo), repo);
      expect([session.agent, session.id, session.cwd]).toEqual(["roo", id, repo]);
    }
  });

  test("--agent roo and --agent kilo", () => {
    expect(parseArgs(["recap", "--agent", "roo"], {}).agent).toBe("roo");
    expect(parseArgs(["sessions", "--agent", "kilo"], {}).agent).toBe("kilo");
  });
});

describe("Kilo Code: the earlier extension's tasks and Kilo 7's kilo.db", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-kilo-"));
  afterAll(() => removeTempDir(tmp));
  const repo = path.join(tmp, "app");
  const kilo = path.join(tmp, "kilo-data");
  const other = path.join(tmp, "other");
  const env = { VIBE_ATLAS_KILO_DIR: kilo, VIBE_ATLAS_ROO_DIR: path.join(tmp, "none"), VIBE_ATLAS_CLINE_DIR: path.join(tmp, "none"), VIBE_ATLAS_COPILOT_DIR: path.join(tmp, "copilot"), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), VIBE_ATLAS_OPENCODE_DIR: path.join(tmp, "opencode") };
  const legacyId = "0193e000-aaaa-7b11-9a53-4d6e8f0a1b66";
  const legacyApi = path.join(kilo, "tasks", legacyId, "api_conversation_history.json");
  const dbSession = "ses_0kilo7a1b2cd3Ef4Gh5Jk6Lm7N";
  const local = (text: string) => text.replaceAll(JSON.stringify(ROOT).slice(1, -1), JSON.stringify(repo).slice(1, -1));
  // `agentOfFile` and `loadSession` take no env: they read this process's.
  const saved = process.env.VIBE_ATLAS_KILO_DIR;
  afterAll(() => {
    if (saved === undefined) delete process.env.VIBE_ATLAS_KILO_DIR;
    else process.env.VIBE_ATLAS_KILO_DIR = saved;
  });

  beforeAll(async () => {
    process.env.VIBE_ATLAS_KILO_DIR = kilo;
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    fs.mkdirSync(path.dirname(legacyApi), { recursive: true });
    fs.writeFileSync(legacyApi, local(API));
    fs.utimesSync(legacyApi, new Date(at(1, 0)), new Date(at(1, 0)));
    fs.writeFileSync(path.join(path.dirname(legacyApi), "history_item.json"), JSON.stringify({ id: legacyId, number: 1, ts: at(0), task: "old", tokensIn: 0, tokensOut: 0, totalCost: 0, workspace: repo }));
    await writeDb(path.join(kilo, "kilo.db"), v1Sql(story("kilo-7x-session.json", repo)));
    // a Kilo 7 session in another folder
    const elsewhere = story("kilo-7x-session.json", other);
    elsewhere.sessions = [{ ...elsewhere.sessions[0], info: { ...elsewhere.sessions[0].info, id: "ses_0kilo7zzzzzzzzzzzzzzzzzzzz" }, messages: [] }];
    elsewhere.project.id = "1".repeat(40);
    elsewhere.sessions[0].info.projectID = elsewhere.project.id;
    await writeDb(path.join(kilo, "kilo-dev.db"), v1Sql(elsewhere));
  });

  test("a Kilo 7 session: the OpenCode 1.x shapes, `<shell_metadata>` for a timeout and an abort, a sub-agent's session", async () => {
    const found = (await findKiloSessions([repo], env)).filter((s) => s.file.endsWith("kilo.db"));
    expect(found.map((s) => [s.id, s.agent])).toEqual([[dbSession, "kilo"]]);
    const parsed = await loadSession(found[0]!, repo);
    expect([parsed.agent, parsed.id, parsed.subagents, parsed.toolCalls]).toEqual(["kilo", dbSession, 1, 12]);
    expect(parsed.touches.filter((t) => t.kind === "edit").map((t) => [rel2(t.paths[0]!), !!t.created])).toEqual([
      ["src/sum.ts", false],
      ["tests/sum.test.ts", true],
      ["tests/sum.test.ts", false],
      [".github/workflows/ci.yml", true],
      ["docs/api.md", true],
    ]);
    expect(parsed.touches.filter((t) => t.kind === "run").map((t) => [t.command, t.exit ?? null, !!t.timedOut, !!t.notRun, t.resultUnknown ?? null])).toEqual([
      ["npm test", 1, false, false, null],
      ["npm test", 0, false, false, null],
      ["sleep 999", null, true, false, null],
      ["npm run dev", null, false, true, null],
      ["npm run build", null, false, false, expect.stringContaining("no result")],
    ]);
    function rel2(p: string) {
      return path.relative(repo, p).split(path.sep).join("/");
    }
  });

  test("the earlier extension's task is a Kilo Code session too; both are listed, newest first, in another database file only the right folder's", async () => {
    const all = await findKiloSessions([repo], env);
    expect(all.map((s) => [s.agent, s.id])).toEqual([
      ["kilo", dbSession],
      ["kilo", legacyId],
    ]);
    expect((await findKiloSessions([other], env)).map((s) => s.id)).toEqual(["ses_0kilo7zzzzzzzzzzzzzzzzzzzz"]);
    const legacy = await loadSession(all[1]!, repo);
    expect([legacy.agent, legacy.id, legacy.toolCalls]).toEqual(["kilo", legacyId, 21]);
    expect(legacy.touches.find((t) => t.kind === "run")!.resultUnknown).toBeUndefined();
    expect(legacy.touches.find((t) => t.command === "git push --force origin main")!.resultUnknown).toBe(rooNoExit("kilo"));
    expect(rooNoResult("kilo")).toContain("Kilo Code");
  });

  test("the newest folders and the nearest folder; the earlier task's file told as Kilo's by its folder", async () => {
    expect((await newestKiloFolders(env)).map((f) => f.dir)).toEqual(expect.arrayContaining([repo, other]));
    expect((await newestSessionFolders("kilo", env)).map((f) => f.dir)).toContain(repo);
    expect(await nearestSessionFolder(path.join(repo, "src"), "auto", env)).toBe(repo);
    expect(await isRooTaskFile(legacyApi, env)).toBe("kilo");
    expect(await agentOfFile(legacyApi)).toBe("kilo");
    expect((await findSessions([repo], "roo", env)).length).toBe(0);
  });

  test.skipIf(!hasSqlite3() && !globalThis.Bun)("sessions and the text recap say Kilo Code", async () => {
    const list = await listSessions([repo], { env });
    expect(list.rows.map((r) => r.agent)).toEqual(["kilo", "kilo"]);
    expect(sessionsText(list)).toContain("Kilo Code");
    const found = await findKiloSessions([repo], env);
    const text = recapText(buildRecap(await loadSession(found[0]!, repo), [repo]));
    expect(text).toContain("Kilo Code session");
  });

  test("a Kilo task given by path is not Roo's", async () => {
    const session = await loadSession(await pickSession([], path.dirname(legacyApi), repo), repo);
    expect([session.agent, session.id]).toEqual(["kilo", legacyId]);
  });
});
