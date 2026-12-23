import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type ParsedSession, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { fileUriPath, findVsCodeSessions, isVsCodeChatFile, linkedFiles, loadVsCodeSession, newestVsCodeFolders, replayLog, uriPath, VSCODE_CANCELLED, VSCODE_NO_EXIT, VSCODE_NO_RESULT, VSCODE_UNTIMED, vscodeUserDirs, VsCodeChat, workspaceFolders } from "../src/vscode-chat-session.ts";
import { fileUri, oldStory, START, t, toLog, uriJson, vscodeStory, writeChatFile, writeEmptyWindowFile } from "./support/vscode-story.mjs";
import { removeTempDir } from "./support/tmp.ts";

// GitHub Copilot Chat in VS Code keeps each chat session in <user data>/User/workspaceStorage/<workspace id>/chatSessions
// (workspace.json beside it names the folder): <id>.json before VS Code 1.109, <id>.jsonl, an append log, after. The
// shapes come from microsoft/vscode tag 1.151.1 (chatSessionStore.ts, chatModel.ts, chatService.ts,
// chatSessionOperationLog.ts, objectMutationLog.ts, storageMain.ts, userDataPath.ts) and microsoft/vscode-copilot-chat tag
// v0.43.2026040705 (tool ids, tool messages); the fixtures (support/vscode-story.mjs) are written by hand from those
// types, nothing was installed or run. The story: a read, a search that listed files, an edit, a file created with a
// skipped test, a failing run, a fixed test, a passing run, a failed edit, a refused rm, a force push with no exit code,
// a background dev server, a cancelled run, an unfinished run, a command the person edited, a directory listing, a
// rename, a delete, a create, a notebook edit, a sub-agent, fetch / an MCP tool, a multi-file edit; then a request taken
// back, a request taken back after an undo stop, and a system-made one.

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-vscode-"));
afterAll(() => removeTempDir(tmp));
const ROOT = path.join(tmp, "work", "app");
fs.mkdirSync(ROOT, { recursive: true });
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");
const same = (a: string | undefined, b: string) => (process.platform === "win32" ? a?.toLowerCase() === b.toLowerCase() : a === b);

function parse(story: unknown = vscodeStory(ROOT), meta?: TranscriptMeta): ParsedSession {
  const parser = new VsCodeChat([ROOT], meta);
  parser.chat(story);
  return parser.session;
}

describe("a chat session's requests onto the recap's touches", () => {
  const session = parse();
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);
  const touch = (n: number) => session.touches[n]!;

  test("tools mapped by their ids; edits come from the edit parts, not the calls", () => {
    expect(session.agent).toBe("vscode");
    expect(same(session.cwd, ROOT)).toBe(true);
    expect(session.toolCalls).toBe(27);
    expect(session.subagents).toBe(1);
    expect(session.touches.map((x) => `${x.tool}:${x.kind}:${x.command ?? (rel(x.paths[0] ?? ROOT) || ".")}`)).toEqual([
      "copilot_readFile:read:src/sum.ts",
      "copilot_findTextInFiles:search:src/sum.ts",
      "copilot_replaceString:edit:src/sum.ts",
      "copilot_createFile:edit:tests/sum.test.ts",
      "run_in_terminal:run:npm test",
      "copilot_replaceString:edit:tests/sum.test.ts",
      "run_in_terminal:run:npm test",
      "run_in_terminal:run:rm -rf dist",
      "run_in_terminal:run:git push --force origin main",
      "run_in_terminal:run:npm run dev",
      "run_in_terminal:run:sleep 600",
      "run_in_terminal:run:npm run build",
      "run_in_terminal:run:npm run lint",
      "copilot_listDirectory:search:src",
      "workspaceEdit:edit:src/old.ts",
      "workspaceEdit:edit:src/older.ts",
      "externalEdit:edit:tmp.txt",
      "externalEdit:edit:docs/sum.md",
      "copilot_editNotebook:edit:analysis.ipynb",
      "copilot_readFile:read:package.json",
      "run_in_terminal:run:git status --short",
      "copilot_multiReplaceString:edit:src/avg.ts",
      "copilot_multiReplaceString:edit:src/main.ts",
      "copilot_replaceString:edit:src/sum.ts",
      "run_in_terminal:run:npm test",
      "copilot_replaceString:edit:src/a.ts",
      "copilot_replaceString:edit:src/b.ts",
      "copilot_readFile:read:src/sum.ts",
    ]);
    // The failed replaceString (an error, no edits), fetch, the MCP tool and the sub-agent call: calls, no touch.
  });

  test("a search that listed files names them once; one that did not names the folder", () => {
    expect(touch(1).listed).toBe(true);
    expect(touch(1).paths.map(rel)).toEqual(["src/sum.ts", "src/main.ts"]);
    expect(touch(13).listed).toBeUndefined();
    expect(touch(13).paths.map(rel)).toEqual(["src"]);
  });

  test("line counts come from the text edits' ranges and texts", () => {
    // Lines 3 to 5 replaced by two lines.
    expect([touch(2).added, touch(2).removed, touch(2).created]).toEqual([2, 3, undefined]);
    // A created file: all its lines, nothing removed.
    expect([touch(3).added, touch(3).removed, touch(3).created]).toEqual([6, 0, true]);
    expect([touch(5).added, touch(5).removed]).toEqual([1, 1]);
    // A line inserted at the top.
    expect([touch(22).added, touch(22).removed]).toEqual([1, 0]);
  });

  test("the file operations: rename, delete, create with a diff, a notebook", () => {
    expect([touch(14).deleted, touch(15).created, touch(16).deleted, touch(17).created, touch(17).added]).toEqual([true, true, true, true, 3]);
    expect(touch(18).paths.map(rel)).toEqual(["analysis.ipynb"]);
    expect(recap.edited.find((f) => f.path.endsWith("tmp.txt"))?.deleted).toBe(true);
  });

  test("a test skipped by a created file is a signal, and the review says so", () => {
    expect(touch(3).signals?.skipsAdded).toBe(1);
    expect(item("tests-weakened")?.status).toBe("look");
    expect(item("tests-weakened")?.detail).toContain("1 skip added");
  });

  test("commands: VS Code's own exit codes and output; a refusal never ran; unknown with the reason", () => {
    expect([touch(4).exit, touch(4).failed, touch(4).summary]).toEqual([1, true, "fail"]);
    expect([touch(6).exit, touch(6).summary]).toEqual([0, "pass"]);
    expect(touch(7).notRun).toBe(true);
    expect(touch(8).resultUnknown).toBe(VSCODE_NO_EXIT);
    expect(touch(8).exit).toBeUndefined();
    expect([touch(9).background, touch(9).exit, touch(9).resultUnknown]).toEqual([true, undefined, undefined]);
    expect(touch(10).resultUnknown).toBe(VSCODE_CANCELLED);
    expect(touch(11).resultUnknown).toBe(VSCODE_NO_RESULT);
    // The command that ran is the one the person edited it to.
    expect([touch(12).command, touch(12).exit]).toEqual(["npm run lint", 0]);
  });

  test("a sub-agent's own steps are in the session after its call", () => {
    expect(touch(19).paths.map(rel)).toEqual(["package.json"]);
    expect([touch(20).command, touch(20).exit]).toEqual(["git status --short", 0]);
  });

  test("a request taken back has its edits marked as not happening; its runs still ran", () => {
    expect(touch(23).failed).toBe(true);
    expect(touch(24).exit).toBe(0);
    // Taken back after an undo stop: what came before the stop stays.
    expect([touch(25).failed, touch(26).failed]).toEqual([undefined, true]);
    const edited = recap.edited.map((f) => f.path.split(path.sep).join("/"));
    expect(edited).toContain("src/a.ts");
    expect(edited).not.toContain("src/b.ts");
  });

  test("the checks and risky commands work as for the other agents", () => {
    expect(item("tests")?.status).toBe("look");
    expect(item("commands")?.detail).toMatch(/force push/);
    expect(recap.source).toBe("vscode");
  });

  test("times: a step's own, a command's from VS Code, an edit's from its tool; the rest follow", () => {
    expect(session.untimed).toBeUndefined();
    expect(session.start).toBe(t(0));
    expect(session.firstPrompt).toBe(t(0));
    expect(session.end).toBe(t(1700));
    expect(touch(0).at).toBe(t(6));
    // The terminal's timestamp and duration (30 s + 1.5 s).
    expect(touch(4).at).toBe(t(30) + 1500);
    // An edit has the time of the tool that made it.
    expect(touch(2).at).toBe(t(11));
    // A rename, a delete and a create have no tool of their own: one millisecond after the last time known.
    expect(touch(14).at).toBe(t(171) + 1);
    expect(touch(15).at).toBe(t(171) + 2);
  });

  test("the first prompt and the title go to the meta only when asked for", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    parse(vscodeStory(ROOT), meta);
    // The system-made request is not a prompt; the first one is.
    expect(meta).toMatchObject({ title: "Handle empty arguments in sum", titleKind: "custom", prompt: "make sum handle empty arguments, then add a test" });
    const quiet: TranscriptMeta = {};
    parse(vscodeStory(ROOT), quiet);
    expect(quiet.prompt).toBeUndefined();
  });
});

describe("a session of VS Code before 1.109 (version 2, string messages, no times)", () => {
  const session = parse(oldStory(ROOT));
  test("the same parts, an old terminal call, a refused read", () => {
    expect(session.toolCalls).toBe(3);
    expect(session.touches.map((x) => `${x.tool}:${x.kind}:${x.command ?? rel(x.paths[0]!)}:${x.added ?? ""}:${x.failed ?? ""}`)).toEqual([
      "copilot_insertEdit:edit:src/sum.ts:1:",
      "run_in_terminal:run:npm test::",
      "copilot_readFile:read:secret.env::true",
    ]);
    // The old shape has the command and no exit code.
    expect(session.touches[1]!.resultUnknown).toBe(VSCODE_NO_EXIT);
  });

  test("only the request has a time, so the steps are untimed, and the title is the computed one", () => {
    expect(session.untimed).toBe(VSCODE_UNTIMED);
    expect(session.start).toBe(t(-90000));
    const meta: TranscriptMeta = {};
    parse(oldStory(ROOT), meta);
    expect(meta.title).toBe("Fix the sum bug");
  });
});

describe("the append log", () => {
  const chat = vscodeStory(ROOT);
  const log = toLog(chat);

  test("replays to the session it holds: set, push, cut back with i, delete, a path that is not there, a torn last line", () => {
    const replayed = replayLog(log) as Record<string, unknown>;
    expect(replayed.scratch).toBeUndefined();
    expect(JSON.parse(JSON.stringify(replayed))).toEqual(JSON.parse(JSON.stringify(chat)));
  });

  test("parses to the same touches as the flat file", () => {
    const flat = parse(chat);
    const fromLog = parse(replayLog(log));
    expect(fromLog.touches).toEqual(flat.touches);
    expect([fromLog.toolCalls, fromLog.subagents, fromLog.start, fromLog.end]).toEqual([flat.toolCalls, flat.subagents, flat.start, flat.end]);
  });

  test("a file with no first entry, or nothing in it, has no session", () => {
    expect(replayLog('{"kind":1,"k":["a"],"v":1}\n')).toBeUndefined();
    expect(replayLog("")).toBeUndefined();
    expect(replayLog("not json\n")).toBeUndefined();
  });

  test("a compacted log (a second first entry) replaces what came before", () => {
    const text = `${JSON.stringify({ kind: 0, v: { requests: [{ x: 1 }] } })}\n${JSON.stringify({ kind: 0, v: { requests: [] } })}\n`;
    expect(replayLog(text)).toEqual({ requests: [] });
  });
});

describe("URIs", () => {
  test("serialized URIs, Locations and strings give local paths; other schemes give nothing", () => {
    const file = path.join(ROOT, "src", "a b.ts");
    expect(uriPath(uriJson(file))).toBe(file);
    expect(uriPath({ uri: uriJson(file), range: {} })).toBe(file);
    expect(uriPath(fileUri(file))).toBe(file);
    expect(uriPath({ $mid: 1, scheme: "vscode-remote", authority: "ssh-remote+h", path: "/x" })).toBeUndefined();
    expect(uriPath({ $mid: 1, scheme: "untitled", path: "Untitled-1" })).toBeUndefined();
    expect(uriPath(undefined)).toBeUndefined();
    expect(fileUriPath("https://example.com/x")).toBeUndefined();
  });

  test("a drive letter (written in lower case, its colon encoded once) is C:\\... on Windows and left alone elsewhere", () => {
    const win = (...p: string[]) => path.win32.join("C:\\", ...p);
    expect(fileUriPath("file:///c%3A/Users/a/app/x.ts#3-9", "win32")).toBe(win("Users", "a", "app", "x.ts"));
    expect(fileUriPath("file:///c%3a/Users/a/app/x.ts", "win32")).toBe(win("Users", "a", "app", "x.ts"));
    expect(fileUriPath("file:///d:/w/My%20Files/y%28z%29.ts?x=1", "win32")).toBe(path.win32.join("D:\\", "w", "My Files", "y(z).ts"));
    expect(fileUriPath("file:///C:/Users/a/x.ts", "win32")).toBe(win("Users", "a", "x.ts"));
    // A writer that encoded the string form a second time (`c%253A`).
    expect(fileUriPath("file:///c%253A/Users/a/x.ts", "win32")).toBe(win("Users", "a", "x.ts"));
    // The serialized form (`path` decoded, a lower-case drive letter).
    expect(uriPath({ $mid: 1, scheme: "file", path: "/d:/w/y.ts" }, "win32")).toBe(path.win32.join("D:\\", "w", "y.ts"));
    expect(uriPath({ uri: { $mid: 1, scheme: "file", path: "/c:/Users/a/x.ts" }, range: {} }, "win32")).toBe(win("Users", "a", "x.ts"));
    // A UNC path: the host is the server.
    expect(fileUriPath("file://server/share/x.ts", "win32")).toBe(path.win32.resolve("//server/share/x.ts"));
    expect(uriPath({ $mid: 1, scheme: "file", authority: "server", path: "/share/x.ts" }, "win32")).toBe(path.win32.resolve("//server/share/x.ts"));
    // Elsewhere the drive path is not one of this system's and is kept, its letter upper case.
    expect(fileUriPath("file:///c%3A/Users/a/app/x.ts#3-9", "linux")).toBe("C:/Users/a/app/x.ts");
    expect(fileUriPath("file:///c%3A/Users/a/app/x.ts#3-9", "darwin")).toBe("C:/Users/a/app/x.ts");
    // A path with a bad escape or with no path is nothing.
    expect(fileUriPath("file:///c%3", "win32")).toBeUndefined();
    expect(fileUriPath("file:///", "win32")).toBeUndefined();
  });

  test("the fixture's URI strings, the way the reader maps them on this system and on Windows", () => {
    // `fileUri` writes `file:///c%3A/...` for a drive path, as VS Code does (never `%253A`).
    expect(fileUri("C:\\Users\\a\\app\\x y.ts")).toBe("file:///c%3A/Users/a/app/x%20y.ts");
    expect(fileUriPath(fileUri("C:\\Users\\a\\app\\x y.ts"), "win32")).toBe(path.win32.join("C:\\", "Users", "a", "app", "x y.ts"));
    expect(fileUriPath(fileUri("D:\\w\\a (b)\\x.ts"), "win32")).toBe(path.win32.join("D:\\", "w", "a (b)", "x.ts"));
    expect(uriPath(uriJson("D:\\w\\x.ts"), "win32")).toBe(path.win32.join("D:\\", "w", "x.ts"));
    // This system's own temp folder round-trips.
    expect(fileUriPath(fileUri(path.join(ROOT, "src", "sum.ts")))).toBe(path.join(ROOT, "src", "sum.ts"));
  });

  test("a message's file links, with their line ranges and encoded characters", () => {
    const file = path.join(ROOT, "src", "a b.ts");
    expect(linkedFiles({ value: `Read [](${fileUri(file)}#1-40), lines 1 to 40 and [](${fileUri(file)}) again, [x](https://e.com)` })).toEqual([file]);
    expect(linkedFiles("Reading [](file:///x/y.ts)")).toEqual([path.resolve("/x/y.ts")]);
    // The links of a Windows session, read as Windows maps them.
    expect(linkedFiles({ value: "Read [](file:///c%3A/Users/a/app/src/a%20b.ts#1-40), lines 1 to 40" }, "win32")).toEqual([path.win32.join("C:\\", "Users", "a", "app", "src", "a b.ts")]);
    expect(linkedFiles(undefined)).toEqual([]);
  });
});

describe("the user data folders are found the way VS Code's source finds them", () => {
  const home = path.join(tmp, "home");
  function folders() {
    expect(vscodeUserDirs({ HOME: home }, "darwin")).toEqual(["Code", "Code - Insiders", "Code - OSS", "VSCodium", "VSCodium - Insiders"].map((e) => path.join(home, "Library", "Application Support", e)));
    const linux = vscodeUserDirs({ HOME: home, XDG_CONFIG_HOME: "/x/config" }, "linux");
    expect(linux.slice(0, 2)).toEqual([path.join("/x/config", "Code"), path.join("/x/config", "Code - Insiders")]);
    expect(vscodeUserDirs({ HOME: home }, "linux")[0]).toBe(path.join(home, ".config", "Code"));
    expect(linux.some((d) => d.includes("com.visualstudio.code"))).toBe(true);
    expect(vscodeUserDirs({ HOME: home, APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "win32")[0]).toBe(path.win32.join("C:\\Users\\a\\AppData\\Roaming", "Code"));
    expect(vscodeUserDirs({ HOME: home, VSCODE_PORTABLE: "/p" }, "darwin")[0]).toBe(path.join("/p", "user-data"));
    expect(vscodeUserDirs({ VIBE_ATLAS_VSCODE_DIR: ["/a", "/b"].join(path.delimiter) }, "darwin")).toEqual(["/a", "/b"]);
  }
  test("per system, and the override", () => {
    // The preload's own variable (a missing folder) stands for the real ones in every other test: set it aside here.
    const kept = process.env.VIBE_ATLAS_VSCODE_DIR;
    delete process.env.VIBE_ATLAS_VSCODE_DIR;
    try {
      folders();
    } finally {
      process.env.VIBE_ATLAS_VSCODE_DIR = kept;
    }
  });

  test("the test run's own folder is one that does not exist, and Cursor is not among the editors", () => {
    const own = vscodeUserDirs({});
    expect(own.length).toBe(1);
    expect(fs.existsSync(own[0]!)).toBe(false);
    expect(own[0]!.startsWith(os.tmpdir())).toBe(true);
    expect(vscodeUserDirs({ HOME: home }, "darwin").some((d) => /cursor/i.test(d))).toBe(false);
  });
});

// A machine's worth of editors: VS Code with a folder, a multi-root workspace and a window with no folder; Insiders with another folder.
const code = path.join(tmp, "data", "Code");
const insiders = path.join(tmp, "data", "Code - Insiders");
const env = { VIBE_ATLAS_VSCODE_DIR: [code, insiders].join(path.delimiter) };
const other = path.join(tmp, "work", "elsewhere");
const MAIN = "6f0c3c1e-7a3d-4c31-9a0e-0c1f5d2f1111";
const OLD = "0d9f0a40-0000-4000-8000-000000000002";
let mainFile = "";
let oldFile = "";
let teamFile = "";
let globalFile = "";

beforeAll(() => {
  fs.mkdirSync(other, { recursive: true });
  // The flat file of an earlier VS Code beside the log of this one with the same id: the log is read.
  writeChatFile(code, "aaa111", `${MAIN}.json`, JSON.stringify({ ...vscodeStory(ROOT), requests: [] }), { folder: fileUri(ROOT) });
  mainFile = writeChatFile(code, "aaa111", `${MAIN}.jsonl`, toLog(vscodeStory(ROOT)));
  oldFile = writeChatFile(code, "aaa111", `${OLD}.json`, JSON.stringify(oldStory(ROOT)));
  fs.writeFileSync(path.join(code, "User", "workspaceStorage", "aaa111", "chatSessions", "empty.jsonl"), "");
  fs.writeFileSync(path.join(code, "User", "workspaceStorage", "aaa111", "chatSessions", "notes.txt"), "x");
  const day = (d: number) => new Date(Date.UTC(2026, 11, d, 12));
  fs.utimesSync(mainFile, day(20), day(20));
  fs.utimesSync(oldFile, day(19), day(19));
  // A multi-root workspace: its .code-workspace file (JSONC) lists the folders.
  const team = path.join(tmp, "work", "team.code-workspace");
  fs.writeFileSync(team, `// my team\n{\n  "folders": [\n    { "path": "app" }, // the app\n    { "path": "elsewhere", /* more */ },\n  ],\n}\n`);
  teamFile = writeChatFile(code, "bbb222", "team-session.jsonl", toLog(vscodeStory(ROOT)), { workspace: fileUri(team) });
  fs.utimesSync(teamFile, day(21), day(21));
  // Insiders: a window on another folder.
  const insFile = writeChatFile(insiders, "ccc333", "ins-session.jsonl", toLog(vscodeStory(other)), { folder: fileUri(other) });
  fs.utimesSync(insFile, day(18), day(18));
  // A window with no folder: only a session that names its working directory can be placed.
  globalFile = writeEmptyWindowFile(code, "global-1.jsonl", toLog({ ...vscodeStory(ROOT), workingDirectory: fileUri(ROOT) }));
  fs.utimesSync(globalFile, day(17), day(17));
  writeEmptyWindowFile(code, "global-2.jsonl", toLog(vscodeStory(ROOT)));
  // A workspace storage folder with no workspace.json, and one whose workspace.json is not JSON.
  writeChatFile(code, "ddd444", "orphan.jsonl", toLog(vscodeStory(ROOT)));
  writeChatFile(code, "eee555", "bad.jsonl", toLog(vscodeStory(ROOT)));
  fs.writeFileSync(path.join(code, "User", "workspaceStorage", "eee555", "workspace.json"), "{not json");
});

describe("VS Code's chat session files", () => {
  test("sessions are found by the folder of their window, newest first: the log before the flat file, multi-root and working-directory sessions included", async () => {
    const found = await findVsCodeSessions([ROOT], env);
    expect(found.map((s) => s.id)).toEqual(["team-session", MAIN, OLD, "global-1"]);
    expect(found[0]).toMatchObject({ agent: "vscode", file: teamFile });
    expect(found.every((s) => same(s.cwd, ROOT))).toBe(true);
    expect(found[1]!.file).toBe(mainFile);
    expect((await findVsCodeSessions([other], env)).map((s) => s.id)).toEqual(["team-session", "ins-session"]);
    expect(await findVsCodeSessions([path.join(tmp, "nothing")], env)).toEqual([]);
  });

  test("a folder is not found from a window with none, an unreadable workspace.json or no workspace.json", async () => {
    const ids = (await findVsCodeSessions([ROOT], env)).map((s) => s.id);
    expect(ids).not.toContain("global-2");
    expect(ids).not.toContain("orphan");
    expect(ids).not.toContain("bad");
  });

  test("workspace.json names a folder, or the folders of a workspace file with comments and trailing commas", async () => {
    expect(await workspaceFolders(path.join(code, "User", "workspaceStorage", "aaa111"))).toEqual([ROOT]);
    expect(await workspaceFolders(path.join(code, "User", "workspaceStorage", "bbb222"))).toEqual([ROOT, other]);
    expect(await workspaceFolders(path.join(code, "User", "workspaceStorage", "ddd444"))).toEqual([]);
    expect(await workspaceFolders(path.join(code, "User", "workspaceStorage", "eee555"))).toEqual([]);
  });

  test("the newest folders across the editors", async () => {
    const found = await newestVsCodeFolders(env, 10);
    expect(found.map((f) => f.dir)).toEqual([ROOT, other, ROOT, other]);
    expect(found[0]!.modified).toBe(Date.UTC(2026, 11, 21, 12));
  });

  test("a session is read with its title and first prompt, and its steps carry the times VS Code kept", async () => {
    const [, main] = await findVsCodeSessions([ROOT], env);
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadVsCodeSession(main!, ROOT, meta);
    expect(parsed.id).toBe(MAIN);
    expect(parsed.agent).toBe("vscode");
    expect(parsed.toolCalls).toBe(27);
    expect(parsed.start).toBe(START);
    expect(parsed.end).toBe(t(1700));
    expect(parsed.untimed).toBeUndefined();
    expect(meta).toMatchObject({ title: "Handle empty arguments in sum", prompt: "make sum handle empty arguments, then add a test" });
    expect(parsed.touches.length).toBe(28);
  });

  test("a flat file of an earlier VS Code is read the same way", async () => {
    const [, , old] = await findVsCodeSessions([ROOT], env);
    const parsed = await loadVsCodeSession(old!, ROOT);
    expect(parsed.id).toBe(OLD);
    expect(parsed.touches.map((x) => x.tool)).toEqual(["copilot_insertEdit", "run_in_terminal", "copilot_readFile"]);
    expect(parsed.untimed).toBe(VSCODE_UNTIMED);
    // The file's last write stands for the end when the session has none.
    expect(parsed.end).toBe(Date.UTC(2026, 11, 19, 12));
  });

  test("a window with no folder: the working directory the session names stands for it", async () => {
    const found = (await findVsCodeSessions([ROOT], env)).find((s) => s.id === "global-1")!;
    expect(found.file).toBe(globalFile);
    expect(same((await loadVsCodeSession(found, other)).cwd, ROOT)).toBe(true);
  });

  test("a file given by path takes its folder from its workspace", async () => {
    const parsed = await loadVsCodeSession({ id: MAIN, file: mainFile, modified: 1 }, other);
    expect(same(parsed.cwd, ROOT)).toBe(true);
  });

  test("sessions lists them as VS Code Copilot Chat, with the title", async () => {
    const list = await listSessions([ROOT], { env, agent: "vscode" });
    expect(list.rows.length).toBe(4);
    expect(list.rows.every((r) => r.agent === "vscode")).toBe(true);
    const text = sessionsText(list);
    expect(text).toContain("VS Code Copilot Chat");
    expect(text).toContain("Handle empty arguments in sum");
  });

  test("found next to the other agents, and from a subfolder", async () => {
    expect((await findSessions([ROOT], "auto", env)).map((s) => s.agent)).toEqual(["vscode", "vscode", "vscode", "vscode"]);
    expect(await findSessions([ROOT], "cline", env)).toEqual([]);
    expect((await newestSessionFolders("vscode", env)).map((f) => f.dir)).toContain(ROOT);
    expect(await nearestSessionFolder(path.join(ROOT, "src"), "auto", env)).toBe(ROOT);
  });

  test("a session file given by path is VS Code's, and read by its folder", async () => {
    expect(await isVsCodeChatFile(mainFile)).toBe(true);
    expect(await isVsCodeChatFile(oldFile)).toBe(true);
    expect(await isVsCodeChatFile(globalFile)).toBe(true);
    expect(await agentOfFile(mainFile)).toBe("vscode");
    expect(await agentOfFile(oldFile)).toBe("vscode");
    // The same content outside a chat folder is not recognized by its place.
    const loose = path.join(tmp, "loose.jsonl");
    fs.copyFileSync(mainFile, loose);
    expect(await isVsCodeChatFile(loose)).toBe(false);
    expect(await isVsCodeChatFile(path.join(tmp, "missing", "chatSessions", "x.jsonl"))).toBe(false);
    const picked = await pickSession([], mainFile, ROOT);
    expect(picked.id).toBe(MAIN);
    const session = await loadSession(picked, ROOT);
    expect(session.agent).toBe("vscode");
    expect(session.toolCalls).toBe(27);
    expect((await pickSession([], oldFile, ROOT)).id).toBe(OLD);
  });

  test("the text recap names VS Code Copilot Chat", async () => {
    const [found] = await findVsCodeSessions([ROOT], env);
    const text = recapText(buildRecap(await loadSession(found!, ROOT), [ROOT]));
    expect(text).toContain(`VS Code Copilot Chat session ${found!.id.slice(0, 8)}`);
    expect(text).toContain("Before you trust it");
  });

  test("a file that is not JSON, or a session with nothing in it, gives an empty session, not an error", async () => {
    const bad = writeChatFile(path.join(tmp, "data", "Bad"), "h", "bad.json", "{ not json");
    const parsed = await loadVsCodeSession({ id: "bad", file: bad, modified: 5, agent: "vscode", cwd: ROOT }, ROOT);
    expect(parsed.touches).toEqual([]);
    expect(parsed.end).toBe(5);
    const gone = await loadVsCodeSession({ id: "gone", file: path.join(tmp, "nope.json"), modified: 0 }, ROOT);
    expect(gone.touches).toEqual([]);
  });
});

describe("the command line", () => {
  test("--agent vscode", () => {
    expect(parseArgs(["recap", "--agent", "vscode"], {})).toMatchObject({ command: "recap", agent: "vscode" });
    expect(parseArgs(["sessions", "--agent", "vscode"], {})).toMatchObject({ command: "sessions", agent: "vscode" });
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });
});
