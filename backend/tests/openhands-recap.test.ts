import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { lineDiff, findOpenHandsSessions, isOpenHandsSession, loadOpenHandsSession, newestOpenHandsFolders, OPENHANDS_NO_RESULT, OPENHANDS_RUNNING, openhandsConversationDirs, parseOpenHandsSession } from "../src/openhands-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { guiStory, iso, MAIN_ID, mainStory, OLD_ID, oldStory, OTHER_ID, writeOpenHandsConversation } from "./support/openhands-fixture.mjs";

// OpenHands (github.com/All-Hands-AI/OpenHands, tag v1.58.0; agent-server 1.73.1 from OpenHands/software-agent-sdk, tag
// v1.73.1; OpenHands CLI, tag 1.16.0) saves a conversation as <conversations>/<id hex>/ with base_state.json,
// meta.json (Agent Canvas) and events/event-00000-<id>.json. The fixtures (tests/support/openhands-fixture.mjs) are
// hand-written from those sources.

const ROOT = path.resolve(path.sep, "work", "app");
const at = (m: number, s = 0) => Date.parse(iso(m, s));

describe("OpenHands session: events onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseOpenHandsSession(mainStory(ROOT), ROOT, undefined, meta);
  const recap = buildRecap(session, [ROOT]);

  test("each ActionEvent is one call; tools mapped in order; ignored events are not calls", () => {
    expect(session.agent).toBe("openhands");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(21);
    expect(session.subagents).toBe(0);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "file_editor:edit",
      "file_editor:read",
      "grep:search",
      "glob:search",
      "file_editor:edit",
      "file_editor:edit",
      "file_editor:edit",
      "terminal:run",
      "terminal:run",
      "file_editor:edit",
      "terminal:run",
      "terminal:run",
      "terminal:run",
      "terminal:run",
      "terminal:run",
      "terminal:run",
      "apply_patch:edit",
      "apply_patch:edit",
      "terminal:run",
      "terminal:run",
    ]);
    expect(session.touches[0]!.paths).toEqual([path.join(ROOT, "src", "sum.ts")]);
    expect(session.touches[2]!.paths).toEqual([ROOT]);
    expect(session.touches[3]!.paths).toEqual([path.join(ROOT, "src")]);
    expect(recap.source).toBe("openhands");
    expect(recap.reads.files).toBe(1);
    expect(recap.reads.searches).toBe(2);
  });

  test("edits: lines from the whole file before and after, new files, the patch, a failed edit", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "README.md", "docs/sum.md", "src/new.ts", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([1, 1, 1]);
    expect([byPath["docs/sum.md"]!.added, byPath["docs/sum.md"]!.removed, byPath["docs/sum.md"]!.created]).toEqual([3, 0, true]);
    expect([byPath["tests/sum.test.ts"]!.added, byPath["tests/sum.test.ts"]!.removed]).toEqual([2, 1]);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed, byPath[".github/workflows/ci.yml"]!.created]).toEqual([3, 0, false]);
    expect([byPath["src/new.ts"]!.added, byPath["src/new.ts"]!.created]).toEqual([2, true]);
    expect([byPath["README.md"]!.added, byPath["README.md"]!.removed]).toEqual([1, 1]);
    expect(session.touches.find((t) => t.paths[0]?.endsWith("sum.test.ts"))!.signals?.skipsAdded).toBe(1);
    expect(recap.failedEdits).toBe(1);
    expect(recap.edited.some((f) => f.path.endsWith("broken.ts"))).toBe(false);
  });

  test("times from the event timestamps; the first prompt; the agent's message is not a prompt", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(0, 40));
    expect(session.touches[0]!.at).toBe(at(0, 3));
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
  });

  test("outcomes: exit codes from the terminal result, a timeout, a rejection, a bad call, a missing result, a running command", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary, t.failed, t.notRun, t.timedOut, t.resultUnknown])).toEqual([
      ["npm test", 1, "fail", true, undefined, undefined, undefined],
      ["npm test", 0, "pass", undefined, undefined, undefined, undefined],
      ["git push --force origin fix", 0, undefined, undefined, undefined, undefined, undefined],
      ["rm -rf build", undefined, undefined, undefined, true, undefined, undefined],
      ["sleep 999", undefined, undefined, true, undefined, true, undefined],
      ["npm run lint", undefined, undefined, undefined, undefined, undefined, OPENHANDS_NO_RESULT],
      ["{'a': 1}", undefined, undefined, undefined, true, undefined, undefined],
      ["make", undefined, undefined, undefined, undefined, undefined, OPENHANDS_RUNNING],
      ["echo hi", undefined, undefined, undefined, true, undefined, undefined],
      ["npm test -- other", 0, "pass", undefined, undefined, undefined, undefined],
    ]);
    expect(recap.checks.filter((c) => c.kind === "test").map((c) => c.outcome)).toEqual(["fail", "pass", "pass"]);
  });

  test("the text recap names OpenHands and the failed edit", () => {
    const text = recapText(recap);
    expect(text).toContain("OpenHands session");
    expect(text).toContain("1 edit failed and changed nothing.");
  });
});

describe("OpenHands's results", () => {
  const one = (events: unknown[]) => parseOpenHandsSession(events, ROOT).touches[0]!;
  const terminal = (obs: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => {
    const a = { id: "a1", timestamp: iso(0, 1), source: "agent", kind: "ActionEvent", thought: [], action: { kind: "TerminalAction", command: "npm test", is_input: false, timeout: null, reset: false }, tool_name: "terminal", tool_call_id: "c1", tool_call: {}, llm_response_id: "r", security_risk: "UNKNOWN", ...extra };
    const events: unknown[] = [a];
    if (obs) events.push({ id: "o1", timestamp: iso(0, 2), source: "environment", kind: "ObservationEvent", tool_name: "terminal", tool_call_id: "c1", action_id: "a1", observation: obs });
    return one(events);
  };

  test("a command with no result is unknown; an error with an exit code is a failure; a null exit code never ran", () => {
    expect(terminal(null).resultUnknown).toBe(OPENHANDS_NO_RESULT);
    const failed = terminal({ kind: "TerminalObservation", content: [{ type: "text", text: "boom" }], is_error: true, command: "npm test", exit_code: 2, metadata: { exit_code: 2 } });
    expect([failed.exit, failed.failed]).toEqual([2, true]);
    const bad = terminal({ kind: "TerminalObservation", content: [{ type: "text", text: "Cannot execute multiple commands at once." }], is_error: true, command: "npm test", exit_code: null, metadata: { exit_code: -1 } });
    expect(bad.notRun).toBe(true);
    const lost = terminal({ kind: "TerminalObservation", content: [{ type: "text", text: "tmux error" }], is_error: true, command: "npm test", exit_code: -1, metadata: { exit_code: -1 } });
    expect(lost.resultUnknown).toContain("terminal failed");
  });

  test("an edit whose result is missing keeps its counts from the call; a view error did not read", () => {
    const edit = one([
      { id: "a1", timestamp: iso(0, 1), source: "agent", kind: "ActionEvent", thought: [], action: { kind: "FileEditorAction", command: "str_replace", path: "src/a.ts", old_str: "a\nb", new_str: "a\nc\nd" }, tool_name: "file_editor", tool_call_id: "c1", tool_call: {}, llm_response_id: "r", security_risk: "UNKNOWN" },
    ]);
    expect([edit.added, edit.removed, edit.failed]).toEqual([2, 1, undefined]);
    const read = one([
      { id: "a1", timestamp: iso(0, 1), source: "agent", kind: "ActionEvent", thought: [], action: { kind: "FileEditorAction", command: "view", path: "src/a.ts" }, tool_name: "file_editor", tool_call_id: "c1", tool_call: {}, llm_response_id: "r", security_risk: "UNKNOWN" },
      { id: "o1", timestamp: iso(0, 2), source: "environment", kind: "ObservationEvent", tool_name: "file_editor", tool_call_id: "c1", action_id: "a1", observation: { kind: "FileEditorObservation", content: [], is_error: true, command: "view" } },
    ]);
    expect(read.failed).toBe(true);
  });

  test("apply_patch without commit.changes counts the patch's + and - lines; delete is marked", () => {
    const a = { id: "a1", timestamp: iso(0, 1), source: "agent", kind: "ActionEvent", thought: [], action: { kind: "ApplyPatchAction", patch: "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-old\n+new\n+more\n*** Delete File: src/b.ts\n-gone\n*** End Patch" }, tool_name: "apply_patch", tool_call_id: "c1", tool_call: {}, llm_response_id: "r", security_risk: "UNKNOWN" };
    const parsed = parseOpenHandsSession([a], ROOT);
    expect(parsed.touches.map((t) => [t.paths[0], t.added, t.removed, t.deleted])).toEqual([
      [path.join(ROOT, "src", "a.ts"), 2, 1, undefined],
      [path.join(ROOT, "src", "b.ts"), 0, 1, true],
    ]);
  });

  test("an old conversation with no file content in the result keeps the counts from the arguments", () => {
    const parsed = parseOpenHandsSession(oldStory(ROOT), ROOT);
    expect(buildRecap(parsed, [ROOT]).edited.map((f) => [f.path, f.added, f.removed, f.created])).toEqual([["CHANGELOG.md", 3, 0, true]]);
  });

  test("lineDiff: a line diff, common lines set aside", () => {
    expect(lineDiff("a\nb\nc\nd", "a\nB\nc\nD")).toEqual({ added: ["B", "D"], removed: ["b", "d"] });
    expect(lineDiff("", "x\ny")).toEqual({ added: ["x", "y"], removed: [] });
  });
});

describe("OpenHands's folders", () => {
  /** Runs `fn` without this process's VIBE_ATLAS_OPENHANDS_DIR (the preload's guard), so the env given is what counts. */
  const unguarded = <T>(fn: () => T): T => {
    const saved = process.env.VIBE_ATLAS_OPENHANDS_DIR;
    delete process.env.VIBE_ATLAS_OPENHANDS_DIR;
    try {
      return fn();
    } finally {
      process.env.VIBE_ATLAS_OPENHANDS_DIR = saved;
    }
  };

  test("the CLI's and Agent Canvas's conversation folders, per platform", () => {
    unguarded(() => {
      expect(openhandsConversationDirs({ HOME: "/home/ana" }, "linux", "/work/app")).toEqual(["/home/ana/.openhands/conversations", "/home/ana/.openhands/agent-canvas/dev_conversations", "/home/ana/.openhands/agent-canvas/conversations"]);
      expect(openhandsConversationDirs({ HOME: "/home/ana", OPENHANDS_PERSISTENCE_DIR: "/srv/oh" }, "linux", "/work/app")[0]).toBe("/srv/oh/conversations");
      expect(openhandsConversationDirs({ HOME: "/home/ana", OPENHANDS_PERSISTENCE_DIR: "oh" }, "linux", "/work/app")[0]).toBe("/work/app/oh/conversations");
      expect(openhandsConversationDirs({ HOME: "/home/ana", OPENHANDS_CONVERSATIONS_DIR: "/srv/conv" }, "linux", "/work/app")[0]).toBe("/srv/conv");
      expect(openhandsConversationDirs({ HOME: "/home/ana", OH_CONVERSATIONS_PATH: "/srv/canvas" }, "linux", "/work/app")).toEqual(["/home/ana/.openhands/conversations", "/srv/canvas"]);
      expect(openhandsConversationDirs({ HOME: "/home/ana", OH_CANVAS_SAFE_STATE_DIR: "/srv/state" }, "linux", "/work/app")).toEqual(["/home/ana/.openhands/conversations", "/srv/state/dev_conversations", "/home/ana/.openhands/agent-canvas/conversations"]);
      expect(openhandsConversationDirs({ USERPROFILE: "C:\\Users\\Ana" }, "win32", "C:\\work\\app")).toEqual(["C:\\Users\\Ana\\.openhands\\conversations", "C:\\Users\\Ana\\.openhands\\agent-canvas\\dev_conversations", "C:\\Users\\Ana\\.openhands\\agent-canvas\\conversations"]);
      expect(openhandsConversationDirs({ USERPROFILE: "C:\\Users\\Ana", OPENHANDS_PERSISTENCE_DIR: "D:\\oh" }, "win32", "C:\\work\\app")[0]).toBe("D:\\oh\\conversations");
    });
    expect(openhandsConversationDirs({ VIBE_ATLAS_OPENHANDS_DIR: "/scratch/oh" }, "linux")).toEqual(["/scratch/oh"]);
  });
});

describe("OpenHands conversations on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-openhands-")));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, "my_repo");
  const sub = path.join(repo, "src");
  const other = path.join(tmp, "other");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  const store = path.join(tmp, "openhands");
  const env = { VIBE_ATLAS_OPENHANDS_DIR: store, VIBE_ATLAS_QWEN_DIR: path.join(tmp, "qwen"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex") };
  const touchEvents = (dir: string, ms: number) => {
    for (const name of fs.readdirSync(path.join(dir, "events"))) fs.utimesSync(path.join(dir, "events", name), new Date(ms), new Date(ms));
  };
  const mainDir = writeOpenHandsConversation(store, MAIN_ID, mainStory(repo), { cwd: repo, title: "Fix sum rounding" });
  touchEvents(mainDir, at(0, 50));
  const guiDir = writeOpenHandsConversation(store, "3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e", guiStory(), { workspace: { kind: "DockerExecutionWorkspace", working_dir: "/workspace" }, tags: { workspace: repo }, title: "List the files" });
  touchEvents(guiDir, at(0, 45));
  const oldDir = writeOpenHandsConversation(store, OLD_ID, oldStory(repo), { cwd: repo });
  touchEvents(oldDir, at(0, 1));
  const otherDir = writeOpenHandsConversation(store, OTHER_ID, oldStory(other), { cwd: other });
  touchEvents(otherDir, at(0, 0));

  test("findOpenHandsSessions: that folder's conversations, newest first; a subfolder finds none; the workspace tag counts", async () => {
    const found = await findOpenHandsSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, "3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e", OLD_ID]);
    expect(found.every((s) => s.agent === "openhands" && s.cwd === repo)).toBe(true);
    expect(await findOpenHandsSessions([sub], env)).toEqual([]);
    expect((await findOpenHandsSessions([other], env)).map((s) => s.file)).toEqual([otherDir]);
  });

  test("findSessions reads OpenHands's next to the others; --agent openhands narrows it", async () => {
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["openhands", "openhands", "openhands"]);
    expect(await findSessions([repo], "qwen", env)).toEqual([]);
    expect((await findSessions([repo], "openhands", env)).length).toBe(3);
    expect(parseArgs(["recap", "--agent", "openhands"], {}).agent).toBe("openhands");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });

  test("loadSession: the events with their results, and the title from meta.json", async () => {
    const [main, gui] = await findSessions([repo], "openhands", env);
    const meta: TranscriptMeta = {};
    const parsed = await loadSession(main!, repo, meta);
    expect(parsed.agent).toBe("openhands");
    expect(parsed.toolCalls).toBe(21);
    expect([meta.title, meta.titleKind]).toEqual(["Fix sum rounding", "ai"]);
    expect(buildRecap(parsed, [repo]).checks.filter((c) => c.kind === "test").map((c) => c.outcome)).toEqual(["fail", "pass", "pass"]);
    const guiMeta: TranscriptMeta = {};
    const guiParsed = await loadOpenHandsSession(gui!, repo, guiMeta);
    expect([guiParsed.toolCalls, guiParsed.touches.length, guiMeta.title]).toEqual([1, 1, "List the files"]);
  });

  test("a conversation folder or one of its event files given by path", async () => {
    const eventFile = path.join(mainDir, "events", fs.readdirSync(path.join(mainDir, "events")).sort()[0]!);
    expect(await isOpenHandsSession(mainDir)).toBe(true);
    expect(await isOpenHandsSession(eventFile)).toBe(true);
    expect(await agentOfFile(eventFile)).toBe("openhands");
    expect(await agentOfFile(mainDir)).toBe("openhands");
    const claude = path.join(tmp, "claude.jsonl");
    fs.writeFileSync(claude, JSON.stringify({ uuid: "u1", parentUuid: null, sessionId: "s", type: "user", cwd: repo, version: "2.1.0", message: { role: "user", content: "hi" } }) + "\n");
    expect(await isOpenHandsSession(claude)).toBe(false);
    expect(await agentOfFile(claude)).toBe("claude-code");
    const byPath = await loadSession({ id: "x", file: mainDir, modified: 0 }, repo);
    expect(byPath.agent).toBe("openhands");
    expect(byPath.toolCalls).toBe(21);
    expect((await pickSession([], mainDir, repo)).id).toBe(MAIN_ID);
    expect((await pickSession([], eventFile, repo)).file).toBe(mainDir);
  });

  test("sessions: rows for OpenHands, titled from meta.json or the first prompt; --prompts adds the person's words", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    expect(list.total).toBe(3);
    const row = list.rows.find((r) => r.id === MAIN_ID)!;
    expect(row.agent).toBe("openhands");
    expect(row.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect([row.title, row.titleFrom]).toEqual(["Fix sum rounding", "agent"]);
    expect(sessionsText(list)).toContain("OpenHands");
    const oldRow = list.rows.find((r) => r.id === OLD_ID)!;
    expect(oldRow.title).toBe("Add a changelog");
  });

  test("recap in a subfolder finds the folder above; the newest folders anywhere come from the conversations", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
    expect((await newestOpenHandsFolders(env)).map((f) => f.dir)).toEqual([repo, other]);
    expect((await newestSessionFolders("openhands", env)).map((f) => [f.dir, f.agent])).toEqual([
      [repo, "openhands"],
      [other, "openhands"],
    ]);
  });
});
