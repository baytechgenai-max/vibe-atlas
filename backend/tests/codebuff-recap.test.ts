import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { CODEBUFF_NO_EXIT, CODEBUFF_NO_RESULT, CODEBUFF_OUTPUT_ONLY, CODEBUFF_UNTIMED, chatIdTime, codebuffConfigDir, codebuffLineDiff, diffLineCounts, findCodebuffSessions, isCodebuffSession, loadCodebuffSession, newestCodebuffFolders, parseCodebuffSession, readRunState } from "../src/codebuff-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { MAIN_ID, OLD_ID, OTHER_ID, mainStory, oldStory, otherStory, ts, writeCodebuffChat } from "./support/codebuff-fixture.mjs";

// Codebuff (github.com/CodebuffAI/freebuff, public snapshot HEAD 9d361ed) keeps a chat in
// <config>/projects/<folder basename>/chats/<chatId>/chat-messages.json + run-state.json. The fixtures
// (tests/support/codebuff-fixture.mjs) are hand-written from its source.

const ROOT = path.resolve(path.sep, "work", "app");

describe("Codebuff chat: chat-messages.json and run-state.json onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const story = mainStory(ROOT);
  const session = parseCodebuffSession(story.messages, ROOT, undefined, meta, story.runState());
  const recap = buildRecap(session, [ROOT]);

  test("each tool block is one call; tools mapped in order; the person's own ! command, the proposal and the texts are not touches", () => {
    expect(session.agent).toBe("codebuff");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(19);
    expect(session.subagents).toBe(1);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "read_files:read",
      "code_search:search",
      "glob:search",
      "str_replace:edit",
      "write_file:edit",
      "run_terminal_command:run",
      "apply_patch:edit",
      "str_replace:edit",
      "write_file:edit",
      "run_terminal_command:run",
      "run_terminal_command:run",
      "run_terminal_command:run",
      "run_terminal_command:run",
      "run_terminal_command:run",
      "run_terminal_command:run",
      "run_terminal_command:run",
      "apply_patch:edit",
      "apply_patch:edit",
    ]);
    expect(session.touches[0]!.paths).toEqual([path.join(ROOT, "src", "sum.ts")]);
    expect(session.touches[1]!.paths).toEqual([ROOT]);
    expect(session.touches[2]!.paths).toEqual([ROOT]);
    expect(recap.source).toBe("codebuff");
    expect(recap.reads.files).toBe(1);
    expect(recap.reads.searches).toBe(2);
  });

  test("edits: str_replace from its replacements, write_file from its content, apply_patch from its diff; failed edits counted, not listed", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual(["docs/sum.md", "src/new.ts", "src/sub.ts", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([1, 1, 1]);
    expect([byPath["docs/sum.md"]!.added, byPath["docs/sum.md"]!.removed, byPath["docs/sum.md"]!.created]).toEqual([3, 0, true]);
    expect([byPath["tests/sum.test.ts"]!.added, byPath["tests/sum.test.ts"]!.removed, byPath["tests/sum.test.ts"]!.created]).toEqual([3, 2, false]);
    expect([byPath["src/new.ts"]!.added, byPath["src/new.ts"]!.created]).toEqual([2, true]);
    // The sub-agent's write_file: its result is only in the chat's output string (run-state holds the root's history).
    expect([byPath["src/sub.ts"]!.added, byPath["src/sub.ts"]!.created]).toEqual([2, true]);
    expect(session.touches.find((t) => t.paths[0]?.endsWith("sum.test.ts"))!.signals?.skipsAdded).toBe(1);
    expect(recap.failedEdits).toBe(2);
    expect(recap.edited.some((f) => f.path.endsWith("gone.ts") || f.path.endsWith("broken.ts"))).toBe(false);
  });

  test("times: the person's prompt and each call from run-state's sentAt; the last activity closes the session", () => {
    expect(session.firstPrompt).toBe(ts(0));
    expect(session.start).toBe(ts(0));
    expect(session.end).toBe(ts(0, 24));
    expect(session.touches[0]!.at).toBe(ts(0, 2));
    expect(session.touches[3]!.at).toBe(ts(0, 5));
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect(session.untimed).toBeUndefined();
  });

  test("outcomes: exit codes from run-state's tool results; a timeout, a background start, a missing result, a spawn failure, a signal kill", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary, t.failed, t.notRun, t.timedOut, t.background, t.resultUnknown])).toEqual([
      ["npm test", 1, undefined, true, undefined, undefined, undefined, undefined],
      ["npm test", 0, "pass", undefined, undefined, undefined, undefined, undefined],
      ["git push --force origin fix", 0, undefined, undefined, undefined, undefined, undefined, undefined],
      ["sleep 999", undefined, undefined, true, undefined, true, undefined, undefined],
      ["npm run dev", undefined, undefined, undefined, undefined, undefined, true, undefined],
      ["npm run lint", undefined, undefined, undefined, undefined, undefined, undefined, CODEBUFF_NO_RESULT],
      ["make", undefined, undefined, undefined, true, undefined, undefined, undefined],
      ["kill -9 $$", undefined, undefined, undefined, undefined, undefined, undefined, CODEBUFF_NO_EXIT],
    ]);
    expect(recap.checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:fail", "test:pass", "lint:unknown"]);
  });

  test("the text recap names Codebuff and the failed edits", () => {
    const text = recapText(recap);
    expect(text).toContain("Codebuff session");
    expect(text).toContain("2 edits failed and changed nothing.");
    expect(text).toContain("git push --force origin fix  (force push)");
  });
});

describe("Codebuff's results", () => {
  const one = (messages: unknown[], runState?: unknown) => parseCodebuffSession(messages, ROOT, undefined, undefined, runState).touches[0]!;
  const run = (id: string, input: Record<string, unknown>, value: unknown, output?: string) => ({
    messages: [{ id: "ai-1", variant: "ai", content: "", timestamp: "12:00", blocks: [{ type: "tool", toolCallId: id, toolName: "run_terminal_command", input, ...(output !== undefined ? { output } : {}) }] }],
    runState: { sessionState: { mainAgentState: { messageHistory: [{ role: "assistant", content: [{ type: "tool-call", toolCallId: id, toolName: "run_terminal_command", input }], sentAt: ts(0, 1) }, ...(value !== undefined ? [{ role: "tool", toolCallId: id, toolName: "run_terminal_command", content: [{ type: "json", value }] }] : [])] } } },
  });

  test("a command with no result in run-state is unknown, unless the chat's output says how it ended", () => {
    const missing = run("c1", { command: "npm test" }, undefined, "3 pass\n0 fail\n");
    // No run-state result, but the output string carries the runner's summary: its outcome is known, its exit code not.
    const withSummary = one(missing.messages, missing.runState);
    expect(withSummary.summary).toBe("pass");
    expect(withSummary.exit).toBeUndefined();
    // Nothing at all: unknown.
    expect(one(run("c1", { command: "npm test" }, undefined, undefined).messages, run("c1", { command: "npm test" }, undefined, undefined).runState).resultUnknown).toBe(CODEBUFF_NO_RESULT);
    // An output string with neither exitCode nor a test summary: unknown, with its own reason.
    const onlyOut = run("c1", { command: "npm run build" }, undefined, "built in 2s\n");
    expect(one(onlyOut.messages, onlyOut.runState).resultUnknown).toBe(CODEBUFF_OUTPUT_ONLY);
    // The UI's YAML formatting kept `exitCode: N` for a plain command: read it.
    const yaml = run("c1", { command: "npm run build" }, undefined, "command: npm run build\nstdout: |\n  boom\nstderr: |\n  err\nexitCode: 2\n");
    expect(one(yaml.messages, yaml.runState)).toMatchObject({ exit: 2, failed: true });
    const yamlOk = run("c1", { command: "npm run build" }, undefined, "stdout: built\nexitCode: 0\n");
    const built = one(yamlOk.messages, yamlOk.runState);
    expect([built.exit, built.failed]).toEqual([0, undefined]);
  });

  test("a timeout is read from the result's message; an interrupted command never ran; a background start is not an outcome", () => {
    const timeout = run("c1", { command: "npm test" }, { command: "npm test", stdout: "1 pass\n", message: "Command timed out after 30 seconds. For long-running work, run it with process_type BACKGROUND." });
    const timedOut = one(timeout.messages, timeout.runState);
    expect([timedOut.failed, timedOut.timedOut, timedOut.exit]).toEqual([true, true, undefined]);
    const interrupted = run("c1", { command: "npm test" }, { command: "npm test", message: "Command interrupted: the run was aborted by the user and the process was killed before it completed." });
    const aborted = one(interrupted.messages, interrupted.runState);
    expect([aborted.notRun, aborted.failed]).toEqual([true, undefined]);
    const bg = run("c1", { command: "npm test", process_type: "BACKGROUND" }, { command: "npm test", processId: 7, backgroundProcessStatus: "running" });
    const background = one(bg.messages, bg.runState);
    expect([background.background, background.resultUnknown, background.exit]).toEqual([true, undefined, undefined]);
    // Without run-state the output string still says the same two things.
    const bgOut = run("c1", { command: "npm test", process_type: "BACKGROUND" }, undefined, "command: npm test\nprocessId: 7\nbackgroundProcessStatus: running\n");
    expect(one(bgOut.messages, bgOut.runState).background).toBe(true);
    const timeoutOut = run("c1", { command: "npm test" }, undefined, "Command timed out after 30 seconds. For long-running work, run it with process_type BACKGROUND.");
    expect(one(timeoutOut.messages, timeoutOut.runState)).toMatchObject({ failed: true, timedOut: true });
  });

  test("an edit whose result is only in the chat's output string: its message, or its errorMessage", () => {
    const chat = (history: unknown[] = []) => ({ sessionState: { mainAgentState: { messageHistory: history } } });
    const failed = one([{ id: "ai-1", variant: "ai", content: "", timestamp: "12:00", blocks: [{ type: "tool", toolCallId: "e1", toolName: "str_replace", input: { path: "src/a.ts", replacements: [{ oldString: "a\nb", newString: "a\nc\nd" }] }, output: "String not found in file: a" }] }], chat());
    expect(failed).toMatchObject({ failed: true, kind: "edit" });
    const ok = one([{ id: "ai-1", variant: "ai", content: "", timestamp: "12:00", blocks: [{ type: "tool", toolCallId: "e1", toolName: "str_replace", input: { path: "src/a.ts", replacements: [{ oldString: "a\nb", newString: "a\nc\nd" }] }, output: 'file: src/a.ts\nmessage: "String replace applied successfully."' }] }], chat());
    expect([ok.failed, ok.added, ok.removed]).toEqual([undefined, 2, 1]);
    // A run-state result with unifiedDiff (an implementor's applied proposal): counts come from the diff.
    const withDiff = one([{ id: "ai-1", variant: "ai", content: "", timestamp: "12:00", blocks: [{ type: "tool", toolCallId: "e1", toolName: "str_replace", input: { path: "src/a.ts", replacements: [{ oldString: "a", newString: "b" }] } }] }], chat([{ role: "assistant", content: [{ type: "tool-call", toolCallId: "e1", toolName: "str_replace", input: {} }], sentAt: ts(0, 1) }, { role: "tool", toolCallId: "e1", toolName: "str_replace", content: [{ type: "json", value: { file: "src/a.ts", message: "String replace applied successfully.", unifiedDiff: "@@ -1,2 +1,2 @@\n-x\n-y\n+x\n+z\n+w\n" } }] }]));
    expect([withDiff.added, withDiff.removed, withDiff.failed]).toEqual([3, 2, undefined]);
  });

  test("str_replace input aliases and a single top-level edit are read as the schema repairs them", () => {
    const edit = (input: Record<string, unknown>) => one([{ id: "ai-1", variant: "ai", content: "", timestamp: "12:00", blocks: [{ type: "tool", toolCallId: "e1", toolName: "str_replace", input, output: 'file: src/a.ts\nmessage: "String replace applied successfully."' }] }], { sessionState: { mainAgentState: { messageHistory: [] } } });
    expect(edit({ path: "src/a.ts", oldString: "a\nb", newString: "a\nc\nd" })).toMatchObject({ added: 2, removed: 1 });
    expect(edit({ path: "src/a.ts", replacements: [{ old: "a", new: "b" }] })).toMatchObject({ added: 1, removed: 1 });
    expect(edit({ path: "src/a.ts", replacements: JSON.stringify([{ old_str: "x", new_str: "y\nz" }]) })).toMatchObject({ added: 2, removed: 1 });
  });

  test("a write_file without a result message still counts as an edit, created only when the result says so", () => {
    const chat = { sessionState: { mainAgentState: { messageHistory: [] } } };
    const created = one([{ id: "ai-1", variant: "ai", content: "", timestamp: "12:00", blocks: [{ type: "tool", toolCallId: "e1", toolName: "write_file", input: { path: "src/new.ts", content: "a\nb\n" }, output: 'file: src/new.ts\nmessage: "Created file successfully."' }] }], chat);
    expect(created).toMatchObject({ added: 2, removed: 0, created: true });
    const overwrote = one([{ id: "ai-1", variant: "ai", content: "", timestamp: "12:00", blocks: [{ type: "tool", toolCallId: "e1", toolName: "write_file", input: { path: "src/new.ts", content: "a\n" }, output: 'file: src/new.ts\nmessage: "Overwrote file successfully."' }] }], chat);
    expect([overwrote.added, overwrote.created]).toEqual([1, undefined]);
  });

  test("lineDiff and diffLineCounts", () => {
    expect(codebuffLineDiff("a\nb\nc\nd", "a\nB\nc\nD")).toEqual({ added: ["B", "D"], removed: ["b", "d"] });
    expect(codebuffLineDiff("", "x\ny")).toEqual({ added: ["x", "y"], removed: [] });
    expect(diffLineCounts("--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n keep\n-old\n+new\n+more\n")).toEqual({ added: ["new", "more"], removed: ["old"] });
  });

  test("a chat with no run-state.json: ordered steps counted up from the chat id's time, flagged untimed", () => {
    const story = oldStory(ROOT);
    const session = parseCodebuffSession(story.messages, ROOT, undefined, undefined, undefined, chatIdTime(OLD_ID));
    expect(session.untimed).toBe(CODEBUFF_UNTIMED);
    expect(session.start).toBe(Date.parse("2026-12-19T09:30:00.000Z"));
    expect(session.firstPrompt).toBe(session.start);
    // The touch has an order-preserving time (after the prompt), not a real one.
    expect(session.touches[0]!.at).toBe(session.start! + 1);
    expect(session.touches[0]).toMatchObject({ kind: "edit", added: 3, removed: 0 });
    // Without a base time the touches keep their order starting at 0.
    const bare = parseCodebuffSession(story.messages, ROOT);
    expect(bare.touches[0]!.at).toBe(1);
  });

  test("readRunState tolerates any shape; chatIdTime reads only the CLI's timestamp ids", () => {
    expect(readRunState(null).results.size).toBe(0);
    expect(readRunState({ sessionState: { mainAgentState: { messageHistory: "nope" } } }).times).toEqual([]);
    expect(chatIdTime("2026-12-20T12-00-00.000Z")).toBe(Date.UTC(2026, 11, 20, 12, 0, 0));
    expect(chatIdTime("not-a-chat")).toBeUndefined();
    expect(chatIdTime("2026-12-20T12:00:00.000Z")).toBeUndefined();
  });
});

describe("Codebuff's config folder", () => {
  const unguarded = <T>(fn: () => T): T => {
    const saved = process.env.VIBE_ATLAS_CODEBUFF_DIR;
    delete process.env.VIBE_ATLAS_CODEBUFF_DIR;
    try {
      return fn();
    } finally {
      process.env.VIBE_ATLAS_CODEBUFF_DIR = saved;
    }
  };

  test("$FREEBUFF_CONFIG_DIR (absolute only) else ~/.config/manicode, on each platform; ours wins", () => {
    unguarded(() => {
      expect(codebuffConfigDir({ HOME: "/home/ana" }, "linux")).toBe("/home/ana/.config/manicode");
      expect(codebuffConfigDir({ HOME: "/home/ana" }, "darwin")).toBe("/home/ana/.config/manicode");
      expect(codebuffConfigDir({ HOME: "/home/ana", XDG_CONFIG_HOME: "/x/cfg" }, "linux")).toBe("/home/ana/.config/manicode");
      expect(codebuffConfigDir({ HOME: "/home/ana", FREEBUFF_CONFIG_DIR: "/srv/manicode" }, "linux")).toBe("/srv/manicode");
      // The CLI refuses a relative FREEBUFF_CONFIG_DIR: none is read then.
      expect(codebuffConfigDir({ HOME: "/home/ana", FREEBUFF_CONFIG_DIR: "cfg/manicode" }, "linux")).toBeUndefined();
      expect(codebuffConfigDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32")).toBe("C:\\Users\\Ana\\.config\\manicode");
      expect(codebuffConfigDir({ USERPROFILE: "C:\\Users\\Ana", FREEBUFF_CONFIG_DIR: "D:\\manicode" }, "win32")).toBe("D:\\manicode");
    });
    expect(codebuffConfigDir({ VIBE_ATLAS_CODEBUFF_DIR: "/scratch/cb" }, "linux")).toBe("/scratch/cb");
  });
});

describe("Codebuff chats on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-codebuff-")));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, "my_repo");
  const sub = path.join(repo, "src");
  const other = path.join(tmp, "other");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  const store = path.join(tmp, "manicode");
  const env = { VIBE_ATLAS_CODEBUFF_DIR: store, VIBE_ATLAS_QWEN_DIR: path.join(tmp, "qwen"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex"), VIBE_ATLAS_OPENHANDS_DIR: path.join(tmp, "oh") };
  const touch = (dir: string, ms: number) => {
    for (const name of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, name), new Date(ms), new Date(ms));
  };
  const mainDir = writeCodebuffChat(store, "my_repo", MAIN_ID, mainStory(repo), { title: "Fix sum rounding" });
  touch(mainDir, ts(0, 50));
  const oldDir = writeCodebuffChat(store, "my_repo", OLD_ID, oldStory(repo));
  touch(oldDir, ts(0, 1) - 86_400_000);
  const otherDir = writeCodebuffChat(store, "other", OTHER_ID, otherStory(other));
  touch(otherDir, ts(0, 0));
  // A folder that shares the repo's basename: its chat's run-state names a different projectRoot, so it is not this repo's.
  const namesake = path.join(tmp, "elsewhere", "my_repo");
  const namesakeDir = writeCodebuffChat(store, "my_repo", "2026-12-20T13-00-00.000Z", otherStory(namesake));
  touch(namesakeDir, ts(0, 30));
  // A chat folder with nothing in it yet (the CLI makes one at each launch): not a session.
  fs.mkdirSync(path.join(store, "projects", "my_repo", "chats", "2026-12-20T14-00-00.000Z"), { recursive: true });
  // recent-projects.json: the folders the CLI opened.
  fs.writeFileSync(path.join(store, "recent-projects.json"), JSON.stringify([{ path: repo, lastOpened: 1 }, { path: other, lastOpened: 2 }]));

  test("findCodebuffSessions: that folder's chats, newest first; a namesake folder's chat is left out; a subfolder finds none", async () => {
    const found = await findCodebuffSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLD_ID]);
    expect(found.every((s) => s.agent === "codebuff" && s.cwd === repo)).toBe(true);
    expect(await findCodebuffSessions([sub], env)).toEqual([]);
    expect((await findCodebuffSessions([other], env)).map((s) => s.file)).toEqual([path.join(otherDir, "chat-messages.json")]);
  });

  test("findSessions reads Codebuff's next to the others; --agent codebuff narrows it", async () => {
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["codebuff", "codebuff"]);
    expect(await findSessions([repo], "qwen", env)).toEqual([]);
    expect((await findSessions([repo], "codebuff", env)).length).toBe(2);
    expect(parseArgs(["recap", "--agent", "codebuff"], {}).agent).toBe("codebuff");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });

  test("loadSession: the chat with its run-state results and its title from chat-title.txt", async () => {
    const [main] = await findSessions([repo], "codebuff", env);
    const meta: TranscriptMeta = {};
    const parsed = await loadSession(main!, repo, meta);
    expect(parsed.agent).toBe("codebuff");
    expect(parsed.toolCalls).toBe(19);
    expect([meta.title, meta.titleKind]).toEqual(["Fix sum rounding", "ai"]);
    expect(buildRecap(parsed, [repo]).checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:fail", "test:pass", "lint:unknown"]);
    const oldMeta: TranscriptMeta = {};
    const oldParsed = await loadCodebuffSession((await findCodebuffSessions([repo], env))[1]!, repo, oldMeta);
    // No chat-title.txt: the title is its first prompt, as OpenHands's CLI conversations title theirs.
    expect([oldParsed.toolCalls, oldParsed.touches.length, oldMeta.title, oldMeta.titleKind]).toEqual([1, 1, "Add a changelog entry", "ai"]);
  });

  test("a chat folder or its chat-messages.json given by path", async () => {
    const messagesFile = path.join(mainDir, "chat-messages.json");
    expect(await isCodebuffSession(mainDir)).toBe(true);
    expect(await isCodebuffSession(messagesFile)).toBe(true);
    expect(await isCodebuffSession(path.join(oldDir, "run-state.json"))).toBe(false);
    expect(await agentOfFile(messagesFile)).toBe("codebuff");
    expect(await agentOfFile(mainDir)).toBe("codebuff");
    const claude = path.join(tmp, "claude.jsonl");
    fs.writeFileSync(claude, JSON.stringify({ uuid: "u1", parentUuid: null, sessionId: "s", type: "user", cwd: repo, version: "2.1.0", message: { role: "user", content: "hi" } }) + "\n");
    expect(await isCodebuffSession(claude)).toBe(false);
    expect(await agentOfFile(claude)).toBe("claude-code");
    // A chat-messages.json that is not a ChatMessage[] (empty, or something else) is not Codebuff's.
    const stray = path.join(tmp, "stray");
    fs.mkdirSync(stray, { recursive: true });
    fs.writeFileSync(path.join(stray, "chat-messages.json"), "[]");
    expect(await isCodebuffSession(stray)).toBe(false);
    fs.writeFileSync(path.join(stray, "chat-messages.json"), '[{"uuid":"x","type":"user"}]');
    expect(await isCodebuffSession(stray)).toBe(false);
    const byPath = await loadSession({ id: "x", file: mainDir, modified: 0 }, repo);
    expect(byPath.agent).toBe("codebuff");
    expect(byPath.toolCalls).toBe(19);
    expect((await pickSession([], mainDir, repo)).id).toBe(MAIN_ID);
    // Ids are timestamps: the date alone ("2026-12-") is shared, a prefix past it picks one.
    expect((await pickSession(await findCodebuffSessions([repo], env), OLD_ID.slice(0, 16), repo)).id).toBe(OLD_ID);
    await expect(pickSession(await findCodebuffSessions([repo], env), "2026-12-", repo)).rejects.toThrow(/More than one session starts with/);
    expect((await pickSession([], messagesFile, repo)).file).toBe(path.join(mainDir, "chat-messages.json"));
  });

  test("sessions: rows for Codebuff, titled from chat-title.txt or the edits; --prompts adds the person's words", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    expect(list.total).toBe(2);
    const row = list.rows.find((r) => r.id === MAIN_ID)!;
    expect(row.agent).toBe("codebuff");
    expect(row.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect([row.title, row.titleFrom]).toEqual(["Fix sum rounding", "agent"]);
    expect(sessionsText(list)).toContain("Codebuff");
    const oldRow = list.rows.find((r) => r.id === OLD_ID)!;
    expect([oldRow.title, oldRow.titleFrom]).toEqual(["Add a changelog entry", "agent"]);
  });

  test("recap in a subfolder finds the folder above; the newest folders anywhere come from run-state.json's projectRoot, else recent-projects.json", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
    expect((await newestCodebuffFolders(env)).map((f) => f.dir)).toEqual([repo, namesake, other]);
    expect((await newestSessionFolders("codebuff", env)).map((f) => [f.dir, f.agent])).toEqual([
      [repo, "codebuff"],
      [namesake, "codebuff"],
      [other, "codebuff"],
    ]);
  });
});
