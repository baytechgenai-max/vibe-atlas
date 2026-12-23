import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import {
  FREEHAND_NO_EXIT,
  FREEHAND_NO_RESULT,
  FREEHAND_RUN_ERROR,
  FREEHAND_UNTIMED,
  findFreeHandSessions,
  freehandHome,
  isFreeHandSession,
  loadFreeHandSession,
  newestFreeHandFolders,
  parseFreeHandJournal,
  parseFreeHandTranscript,
  userText,
} from "../src/freehand-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { anthropicItems, chatItems, CHAT_ID, created, MAIN_ID, mainStory, OLD_ID, oldStory, responsesItems, T0, ts, writeFreeHandSession } from "./support/freehand-fixture.mjs";

// FreeHand (github.com/microsoft/FreeHand at commit e8dfbed, 2026-12-21) keeps a session in
// ~/.freehand/sessions/<id>/ (session.json, config.json, transcript.json, log/journal.jsonl, log/outputs/). The fixtures
// (tests/support/freehand-fixture.mjs) are hand-written from src/freehand/session.py, runtime/agent.py,
// runtime/providers.py and export.py.

const ROOT = path.resolve(path.sep, "work", "app");
const at = (m: number, s = 0) => Math.round(ts(m, s) * 1000);

/** The main story's journal as JSONL text, with the output files behind a map for the test summaries. */
function mainJournal() {
  const outputs: Record<string, string> = {
    "/out/t001_c1.txt": "$ npm test\n5 pass\n2 fail\n",
    "/out/t001_c2.txt": "$ npm test\n7 pass\n0 fail\n",
  };
  const records: Record<string, unknown>[] = [
    { ts: ts(0, 0), turn: 1, kind: "user", text: `<context>\n<environment>\ncwd: ${ROOT}\n</environment>\n</context>\n\nFix the rounding in sum() and run the tests`, images: 0 },
    { ts: ts(0, 1), turn: 1, kind: "assistant", text: "Let me look at the tests." },
    { ts: ts(0, 2), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ command: "npm test" }) },
    { ts: ts(0, 2) + 0.5, turn: 1, kind: "tool_result", tool: "bash", exit_code: 1, killed: false, duration_s: 0.5, chars: 16, output: "/out/t001_c1.txt" },
    { ts: ts(0, 3), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ command: "cat src/sum.ts" }) },
    { ts: ts(0, 3) + 0.5, turn: 1, kind: "tool_result", tool: "bash", exit_code: 0, killed: false, duration_s: 0.5, chars: 30, output: "/out/other.txt" },
    { ts: ts(0, 4), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ command: "npm test" }) },
    { ts: ts(0, 4) + 0.5, turn: 1, kind: "tool_result", tool: "bash", exit_code: 0, killed: false, duration_s: 0.5, chars: 13, output: "/out/t001_c2.txt" },
    { ts: ts(0, 5), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ command: "git push --force origin fix" }) },
    { ts: ts(0, 5) + 0.5, turn: 1, kind: "tool_result", tool: "bash", exit_code: 0, killed: false, duration_s: 0.5, chars: 0, output: "/out/empty.txt" },
    { ts: ts(0, 6), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ command: "rm -rf build" }) },
    { ts: ts(0, 6) + 0.5, turn: 1, kind: "tool_result", tool: "bash", exit_code: 0, killed: false, duration_s: 0.5, chars: 0, output: "/out/empty.txt" },
    // Missing `command`: invalid arguments, nothing ran, no tool_result.
    { ts: ts(0, 7), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ timeout_s: 5 }) },
    { ts: ts(0, 8), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ command: "sleep 999" }) },
    { ts: ts(0, 8) + 0.5, turn: 1, kind: "tool_result", tool: "bash", exit_code: -9, killed: true, duration_s: 120, chars: 0, output: "/out/empty.txt" },
    { ts: ts(0, 9), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ command: "npm run lint" }) },
    { ts: ts(0, 9) + 0.5, turn: 1, kind: "tool_error", tool: "bash", error: "bash: the tool call failed (OSError: [Errno 7] Argument list too long)" },
    { ts: ts(0, 10), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ command: "make" }) },
  ];
  return { text: records.map((r) => JSON.stringify(r)).join("\n") + "\n", outputs };
}

describe("FreeHand session: the journal onto the recap's touches", () => {
  const journal = mainJournal();
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseFreeHandJournal(journal.text, ROOT, undefined, meta, { readOutput: (file) => journal.outputs[file] });
  const recap = buildRecap(session, [ROOT]);

  test("each tool_call is one call; only bash with a command is a touch; invalid arguments make none", () => {
    expect(session.agent).toBe("freehand");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(9);
    expect(session.subagents).toBe(0);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual(Array(8).fill("bash:run"));
    expect(session.touches.map((t) => t.command)).toEqual(["npm test", "cat src/sum.ts", "npm test", "git push --force origin fix", "rm -rf build", "sleep 999", "npm run lint", "make"]);
    expect(recap.source).toBe("freehand");
    expect(recap.commands).toBe(8);
  });

  test("outcomes: exit codes from the journal, test summaries from the output file, a timeout, an error, a missing result", () => {
    expect(session.touches.map((t) => [t.exit, t.summary, t.failed, t.notRun, t.timedOut, t.resultUnknown])).toEqual([
      [1, "fail", true, undefined, undefined, undefined],
      [0, undefined, undefined, undefined, undefined, undefined],
      [0, "pass", undefined, undefined, undefined, undefined],
      [0, undefined, undefined, undefined, undefined, undefined],
      [0, undefined, undefined, undefined, undefined, undefined],
      [undefined, undefined, true, undefined, true, undefined],
      [undefined, undefined, undefined, undefined, undefined, FREEHAND_RUN_ERROR],
      [undefined, undefined, undefined, undefined, undefined, FREEHAND_NO_RESULT],
    ]);
    expect(recap.checks.filter((c) => c.kind === "test").map((c) => c.outcome)).toEqual(["fail", "pass"]);
    expect(session.untimed).toBeUndefined();
  });

  test("times from the journal; the first prompt without its context block; a later prompt is not the title", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(0, 10));
    expect(session.touches[0]!.at).toBe(at(0, 2));
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect(meta.title).toBe("Fix the rounding in sum() and run the tests");
    expect(userText("<context>\nx\n</context>\n\nhello\nworld")).toBe("hello\nworld");
    expect(userText("plain text")).toBe("plain text");
  });

  test("the text recap names FreeHand and flags the force push", () => {
    const text = recapText(recap);
    expect(text).toContain("FreeHand session");
    expect(text).toContain("git push --force origin fix  (force push)");
    expect(text).toContain("No files edited with bash commands.");
  });

  test("a rewind takes back the message it names and everything after it", () => {
    const records = [
      { ts: ts(0, 0), turn: 1, kind: "user", text: "first" },
      { ts: ts(0, 1), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ command: "echo one" }) },
      { ts: ts(0, 1) + 0.5, turn: 1, kind: "tool_result", tool: "bash", exit_code: 0, killed: false, output: "/out/a.txt" },
      { ts: ts(0, 2), turn: 1, kind: "user", text: "second" },
      { ts: ts(0, 3), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ command: "npm test" }) },
      { ts: ts(0, 3) + 0.5, turn: 1, kind: "tool_result", tool: "bash", exit_code: 1, killed: false, output: "/out/b.txt" },
      { ts: ts(0, 4), turn: 1, kind: "rewind", users: 1 },
      { ts: ts(0, 5), turn: 1, kind: "user", text: "third" },
      { ts: ts(0, 6), turn: 1, kind: "tool_call", tool: "bash", args: JSON.stringify({ command: "git status" }) },
      { ts: ts(0, 6) + 0.5, turn: 1, kind: "tool_result", tool: "bash", exit_code: 0, killed: false, output: "/out/c.txt" },
    ];
    const parsed = parseFreeHandJournal(records.map((r) => JSON.stringify(r)).join("\n"), ROOT);
    expect(parsed.touches.map((t) => t.command)).toEqual(["echo one", "git status"]);
    expect(parsed.toolCalls).toBe(2);
    expect(parsed.firstPrompt).toBe(at(0));
    // context_only is shared context, not a prompt; queued is a person's message.
    const withContext = parseFreeHandJournal(
      [
        { ts: ts(0, 0), kind: "user", text: "shared note", context_only: true },
        { ts: ts(0, 1), kind: "user", text: "/model x" },
        { ts: ts(0, 2), kind: "user", text: "real prompt", queued: true },
      ]
        .map((r) => JSON.stringify(r))
        .join("\n"),
      ROOT,
      undefined,
      { wantPrompt: true },
    );
    expect(withContext.firstPrompt).toBe(at(0, 1));
  });

  test("a legacy finish call is counted and makes no touch; truncated arguments make none", () => {
    const parsed = parseFreeHandJournal(
      [
        { ts: ts(0, 0), kind: "user", text: "hi" },
        { ts: ts(0, 1), kind: "tool_call", tool: "finish", args: JSON.stringify({ summary: "done" }) },
        { ts: ts(0, 2), kind: "tool_call", tool: "bash", args: '{"command": "echo ' },
      ]
        .map((r) => JSON.stringify(r))
        .join("\n"),
      ROOT,
    );
    expect(parsed.toolCalls).toBe(2);
    expect(parsed.touches).toEqual([]);
  });
});

describe("FreeHand transcripts (when there is no journal)", () => {
  test("Responses items: runs and exit tails, the first prompt, and no times", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = parseFreeHandTranscript({ items: responsesItems(mainStory(ROOT)) }, ROOT, undefined, meta);
    expect(parsed.toolCalls).toBe(9);
    expect(parsed.touches.map((t) => t.command)).toEqual(["npm test", "cat src/sum.ts", "npm test", "git push --force origin fix", "rm -rf build", "sleep 999", "npm run lint", "make"]);
    expect(parsed.touches.map((t) => [t.exit, t.summary, t.failed, t.timedOut, t.resultUnknown])).toEqual([
      [1, "fail", true, undefined, undefined],
      [0, undefined, undefined, undefined, undefined],
      [0, "pass", undefined, undefined, undefined],
      [0, undefined, undefined, undefined, undefined],
      [0, undefined, undefined, undefined, undefined],
      [undefined, undefined, true, true, undefined],
      [undefined, undefined, undefined, undefined, FREEHAND_NO_EXIT],
      [undefined, undefined, undefined, undefined, FREEHAND_NO_RESULT],
    ]);
    expect(parsed.untimed).toBe(FREEHAND_UNTIMED);
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect(meta.title).toBe("Fix the rounding in sum() and run the tests");
    expect(buildRecap(parsed, [ROOT]).checks.filter((c) => c.kind === "test").map((c) => c.outcome)).toEqual(["fail", "pass"]);
  });

  test("Anthropic content blocks: tool_use and tool_result pair by id", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = parseFreeHandTranscript(anthropicItems(oldStory(ROOT)), ROOT, undefined, meta);
    expect(parsed.toolCalls).toBe(2);
    expect(parsed.touches.map((t) => [t.command, t.exit, t.summary, t.failed])).toEqual([
      ["npm test", 1, "fail", true],
      ["cat CHANGELOG.md", 0, undefined, undefined],
    ]);
    expect(meta.prompt).toBe("Add a changelog");
    expect(meta.title).toBe("Add a changelog");
  });

  test("Chat Completions messages: tool_calls and tool messages pair by id", () => {
    const parsed = parseFreeHandTranscript(chatItems(oldStory(ROOT)), ROOT);
    expect(parsed.toolCalls).toBe(2);
    expect(parsed.touches.map((t) => [t.command, t.exit, t.summary])).toEqual([
      ["npm test", 1, "fail"],
      ["cat CHANGELOG.md", 0, undefined],
    ]);
  });

  test("a result with no exit tail is unknown; a killed tail is a timeout", () => {
    const parsed = parseFreeHandTranscript(
      [
        { type: "message", role: "user", content: [{ type: "input_text", text: "go" }] },
        { type: "function_call", call_id: "c1", name: "bash", arguments: JSON.stringify({ command: "npm test" }) },
        { type: "function_call_output", call_id: "c1", output: "2 passed" },
        { type: "function_call", call_id: "c2", name: "bash", arguments: JSON.stringify({ command: "sleep 9" }) },
        { type: "function_call_output", call_id: "c2", output: "[killed after 120s timeout]" },
      ],
      ROOT,
    );
    expect(parsed.touches.map((t) => [t.command, t.resultUnknown, t.timedOut, t.failed])).toEqual([
      ["npm test", FREEHAND_NO_EXIT, undefined, undefined],
      ["sleep 9", undefined, true, true],
    ]);
  });
});

describe("FreeHand's home and folders", () => {
  /** Runs `fn` without this process's VIBE_ATLAS_FREEHAND_DIR (the preload's guard), so the env given is what counts. */
  const unguarded = <T>(fn: () => T): T => {
    const saved = process.env.VIBE_ATLAS_FREEHAND_DIR;
    delete process.env.VIBE_ATLAS_FREEHAND_DIR;
    try {
      return fn();
    } finally {
      process.env.VIBE_ATLAS_FREEHAND_DIR = saved;
    }
  };

  test("$FREEHAND_HOME (as given, relative from cwd) or ~/.freehand, per platform", () => {
    unguarded(() => {
      expect(freehandHome({ HOME: "/home/ana" }, "linux", "/work/app")).toBe("/home/ana/.freehand");
      expect(freehandHome({ HOME: "/home/ana", FREEHAND_HOME: "/srv/fh" }, "linux", "/work/app")).toBe("/srv/fh");
      expect(freehandHome({ HOME: "/home/ana", FREEHAND_HOME: "cfg/fh" }, "linux", "/work/app")).toBe("/work/app/cfg/fh");
      expect(freehandHome({ USERPROFILE: "C:\\Users\\Ana" }, "win32", "C:\\work\\app")).toBe("C:\\Users\\Ana\\.freehand");
      expect(freehandHome({ USERPROFILE: "C:\\Users\\Ana", FREEHAND_HOME: "D:\\fh" }, "win32", "C:\\work\\app")).toBe("D:\\fh");
    });
    expect(freehandHome({ VIBE_ATLAS_FREEHAND_DIR: "/scratch/fh" }, "linux")).toBe("/scratch/fh");
  });
});

describe("FreeHand sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-freehand-")));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, "my_repo");
  const sub = path.join(repo, "src");
  const other = path.join(tmp, "other");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  const store = path.join(tmp, "freehand");
  const env = { VIBE_ATLAS_FREEHAND_DIR: store, VIBE_ATLAS_QWEN_DIR: path.join(tmp, "qwen"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex") };
  const mainDir = writeFreeHandSession(store, MAIN_ID, { cwd: repo, story: mainStory(repo), title: "Fix sum rounding", modified: T0 + 50 * 60_000 });
  writeFreeHandSession(store, OLD_ID, { cwd: repo, story: oldStory(repo), format: "anthropic", transcriptOnly: true, created: "2026-12-19T09:00:00+0000", modified: T0 - 86_400_000 });
  const otherDir = writeFreeHandSession(store, CHAT_ID, { cwd: other, story: oldStory(other), format: "chat", transcriptOnly: true, modified: T0 - 2 * 86_400_000 });

  test("findFreeHandSessions: that folder's sessions, newest first; a subfolder finds none; project and cwd count", async () => {
    const found = await findFreeHandSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLD_ID]);
    expect(found.every((s) => s.agent === "freehand" && s.cwd === repo)).toBe(true);
    expect(await findFreeHandSessions([sub], env)).toEqual([]);
    expect((await findFreeHandSessions([other], env)).map((s) => s.file)).toEqual([otherDir]);
    // A session started in a worktree names both its cwd and its project: either folder finds it.
    const wt = path.join(tmp, "wt");
    fs.mkdirSync(wt, { recursive: true });
    const wtDir = writeFreeHandSession(store, "20261221-110000-0f0f0f", { cwd: wt, story: [], modified: T0 + 60 * 60_000 });
    const info = JSON.parse(fs.readFileSync(path.join(wtDir, "session.json"), "utf8"));
    fs.writeFileSync(path.join(wtDir, "session.json"), JSON.stringify({ ...info, project: repo }, null, 1) + "\n", "utf8");
    expect((await findFreeHandSessions([repo], env)).map((s) => s.id)).toContain("20261221-110000-0f0f0f");
    expect((await findFreeHandSessions([wt], env)).map((s) => s.id)).toEqual(["20261221-110000-0f0f0f"]);
    fs.rmSync(wtDir, { recursive: true, force: true });
  });

  test("findSessions reads FreeHand's next to the others; --agent freehand narrows it", async () => {
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["freehand", "freehand"]);
    expect(await findSessions([repo], "qwen", env)).toEqual([]);
    expect((await findSessions([repo], "freehand", env)).length).toBe(2);
    expect(parseArgs(["recap", "--agent", "freehand"], {}).agent).toBe("freehand");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });

  test("loadSession: the journal with its output files and the session.json title; a transcript-only session is untimed", async () => {
    const [main, old] = await findSessions([repo], "freehand", env);
    const meta: TranscriptMeta = {};
    const parsed = await loadSession(main!, repo, meta);
    expect(parsed.agent).toBe("freehand");
    expect(parsed.toolCalls).toBe(9);
    expect([meta.title, meta.titleKind]).toEqual(["Fix sum rounding", "ai"]);
    expect(buildRecap(parsed, [repo]).checks.filter((c) => c.kind === "test").map((c) => c.outcome)).toEqual(["fail", "pass"]);
    expect(parsed.untimed).toBeUndefined();

    const oldMeta: TranscriptMeta = {};
    const oldParsed = await loadFreeHandSession(old!, repo, oldMeta);
    expect(oldParsed.toolCalls).toBe(2);
    expect(oldParsed.touches.map((t) => [t.command, t.exit, t.summary])).toEqual([
      ["npm test", 1, "fail"],
      ["cat CHANGELOG.md", 0, undefined],
    ]);
    expect(oldParsed.untimed).toBe(FREEHAND_UNTIMED);
    expect(oldParsed.start).toBe(Date.parse("2026-12-19T09:00:00+0000"));
    expect(oldParsed.firstPrompt).toBe(oldParsed.start);
    expect([oldMeta.title, oldMeta.titleKind]).toEqual(["Add a changelog", "ai"]);
    expect(Date.parse(created(0))).toBe(T0);
  });

  test("a session folder or its files given by path", async () => {
    const transcriptFile = path.join(mainDir, "transcript.json");
    const journalFile = path.join(mainDir, "log", "journal.jsonl");
    expect(await isFreeHandSession(mainDir)).toBe(true);
    expect(await isFreeHandSession(transcriptFile)).toBe(true);
    expect(await isFreeHandSession(journalFile)).toBe(true);
    expect(await isFreeHandSession(path.join(mainDir, "session.json"))).toBe(true);
    expect(await agentOfFile(transcriptFile)).toBe("freehand");
    expect(await agentOfFile(journalFile)).toBe("freehand");
    expect(await agentOfFile(mainDir)).toBe("freehand");
    // A session folder with no transcript or journal is not one.
    const empty = path.join(store, "sessions", "20261221-000000-eeeeee");
    fs.mkdirSync(empty, { recursive: true });
    fs.writeFileSync(path.join(empty, "session.json"), JSON.stringify({ id: "20261221-000000-eeeeee", cwd: repo, created: created(0) }));
    expect(await isFreeHandSession(empty)).toBe(false);
    fs.rmSync(empty, { recursive: true, force: true });
    // Other agents' files are not FreeHand's.
    const claude = path.join(tmp, "claude.jsonl");
    fs.writeFileSync(claude, JSON.stringify({ uuid: "u1", parentUuid: null, sessionId: "s", type: "user", cwd: repo, version: "2.1.0", message: { role: "user", content: "hi" } }) + "\n");
    expect(await isFreeHandSession(claude)).toBe(false);
    expect(await agentOfFile(claude)).toBe("claude-code");
    const byPath = await loadSession({ id: "x", file: mainDir, modified: 0 }, repo);
    expect(byPath.agent).toBe("freehand");
    expect(byPath.toolCalls).toBe(9);
    expect((await pickSession([], mainDir, repo)).id).toBe(MAIN_ID);
    expect((await pickSession([], transcriptFile, repo)).file).toBe(mainDir);
    expect((await pickSession([], journalFile, repo)).file).toBe(mainDir);
  });

  test("sessions: rows for FreeHand, titled from session.json or the first prompt; --prompts adds the person's words", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    expect(list.total).toBe(2);
    const row = list.rows.find((r) => r.id === MAIN_ID)!;
    expect(row.agent).toBe("freehand");
    expect(row.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect([row.title, row.titleFrom]).toEqual(["Fix sum rounding", "agent"]);
    expect(row.commands).toBe(8);
    expect(sessionsText(list)).toContain("FreeHand");
    const oldRow = list.rows.find((r) => r.id === OLD_ID)!;
    expect(oldRow.title).toBe("Add a changelog");
    // The chat-format transcript on disk (other folder) loads too.
    const loaded = await loadFreeHandSession((await findSessions([other], "freehand", env))[0]!, other);
    expect(loaded.touches.map((t) => t.command)).toEqual(["npm test", "cat CHANGELOG.md"]);
  });

  test("recap in a subfolder finds the folder above; the newest folders anywhere come from session.json", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
    expect((await newestFreeHandFolders(env, 6)).map((f) => f.dir).slice(0, 2)).toEqual([repo, other]);
    expect((await newestSessionFolders("freehand", env)).map((f) => [f.dir, f.agent])).toEqual([
      [repo, "freehand"],
      [other, "freehand"],
    ]);
    expect((await pickSession(await findSessions([repo], "freehand", env), "latest", repo, undefined, "FreeHand")).id).toBe(MAIN_ID);
  });
});

