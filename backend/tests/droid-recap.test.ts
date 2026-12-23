import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, recapText, type ParsedSession, type TranscriptMeta } from "../src/session-recap.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { canonicalDroidTool, droidHomeDir, droidSessionsDir, findDroidSessions, isDroidSession, loadDroidSession, newestDroidFolders, parseDroidTranscript } from "../src/droid-session.ts";
import { removeTempDir } from "./support/tmp.ts";

// Factory Droid CLI (@factory/cli 1.40.0, published 2026-12-23) keeps JSONL transcripts under ~/.factory/sessions:
// a session_start summary line, then { type: "message", message } records with Anthropic-shaped content blocks.
// The fixtures here are hand-written from its npm package, binary strings, SDK types and docs; nothing was installed or run.

const T0 = Date.UTC(2026, 11, 20, 10, 0, 0);
const at = (seconds: number) => T0 + seconds * 1000;

const ROOT = path.resolve(path.sep, "work", "app");
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");
const SID = "5b0e7c1a-2f4d-4a6e-9c3b-7d8e9f0a1b2c";
const OLDER = "0f9e8d7c-6b5a-4a3b-8c2d-1e0f9a8b7c6d";

type Args = Record<string, unknown>;
const use = (id: string, name: string, input: Args) => ({ type: "tool_use", id, name, input });
const text = (t: string) => ({ type: "text", text: t });
const jsonl = (records: unknown[]) => records.map((r) => JSON.stringify(r)).join("\n") + "\n";

const start = (cwd: string, extra: Args = {}) => ({ type: "session_start", sessionId: SID, cwd, title: "Handle empty arguments", isSessionTitleManuallySet: true, ...extra });
const msg = (role: "user" | "assistant" | "system" | "tool", content: unknown[], seconds: number, extra: Args = {}) => ({
  type: "message",
  message: { id: `m_${role}_${seconds}`, role, content, createdAt: at(seconds), updatedAt: at(seconds), ...extra },
});
const result = (id: string, content: unknown, seconds: number, { isError, legacy }: { isError?: boolean; legacy?: boolean } = {}) =>
  msg(
    "user",
    [{ type: "tool_result", ...(legacy ? { tool_use_id: id, is_error: isError === true } : { toolUseId: id, isError: isError === true }), content }],
    seconds,
  );

/** One Factory Droid session's story: an edit, reads/searches, a failing test, a new file, a skipped test, a failed edit, tests passing, a force push, a failing build, a background run, a call with no result, an outside edit, a CI file, an ApplyPatch, and records that are not the conversation. */
function story(cwd = ROOT): unknown[] {
  const testOld = "  expect(sum(1, 2)).toBe(3);";
  const testNew = '  it.skip("rounds", () => {\n  expect(sum(1, 2)).toBe(3);\n  });';
  const newTest = 'import { test, expect } from "vitest";\nimport { sum } from "../src/sum";\n\ntest("adds", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n';
  const ci = "name: CI\non: push\njobs:\n  test:\n    steps:\n      - run: npm test\n";
  const patch = "*** Begin Patch\n*** Update File: src/sum.ts\n@@\n-  return a + b + 1;\n+  return a + b;\n*** End Patch";
  return [
    start(cwd),
    // Context the CLI injected, a note shown to the person only, and a hook run logged as a message: none is the prompt.
    msg("user", [text("<system-reminder>workspace state</system-reminder>")], 0, { visibility: "llm_only" }),
    msg("user", [text("You ran a tool")], 0.1, { visibility: "user_only" }),
    msg("user", [text("hook echo")], 0.2, { hookEventName: "PreToolUse" }),
    msg("user", [text("Fix the rounding in sum() and run the tests")], 0.5),
    msg("assistant", [text("I'll fix it."), use("c1", "Edit", { file_path: "src/sum.ts", old_str: "  return a + b + 1;", new_str: "  return a + b;", change_all: false })], 1),
    result("c1", "Updated src/sum.ts", 2),
    msg("assistant", [use("c2", "Read", { file_path: "src/sum.ts" }), use("c3", "Grep", { pattern: "sum", path: "src", output_mode: "content" }), use("c4", "Glob", { patterns: ["**/*.ts"], folder: "." })], 3),
    result("c2", "     1\tfunction sum(a, b) {", 4),
    // The older spelling (snake_case) is read too.
    result("c3", "src/sum.ts:1:function sum", 4.1, { legacy: true }),
    result("c4", "src/sum.ts\ntests/sum.test.ts", 4.2, { legacy: true }),
    msg("assistant", [use("c5", "Execute", { command: "npm test", summary: "Run the test suite", timeout: 60 })], 5),
    result("c5", "Exit code 1\nFAIL tests/sum.test.ts\nTests: 1 failed, 2 passed", 6, { isError: true }),
    msg("assistant", [use("c6", "Create", { file_path: "tests/sum.test.ts", content: newTest })], 7),
    result("c6", "Created tests/sum.test.ts", 8),
    msg("assistant", [use("c7", "Edit", { file_path: "tests/sum.test.ts", old_str: testOld, new_str: testNew })], 9),
    result("c7", "Updated tests/sum.test.ts", 10),
    msg("assistant", [use("c8", "Edit", { file_path: "src/missing.ts", old_str: "x", new_str: "y" })], 11),
    result("c8", "old_str not found in src/missing.ts", 12, { isError: true }),
    msg("assistant", [use("c9", "Execute", { command: "npm test" })], 13),
    result("c9", "PASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)", 14),
    msg("assistant", [use("c10", "Execute", { command: "git push --force origin fix" })], 15),
    result("c10", "", 16),
    msg("assistant", [use("c11", "Execute", { command: "npm run build" })], 17),
    result("c11", "error TS2322: Type 'string' is not assignable to type 'number'.\nExit code 2", 18, { isError: true }),
    msg("assistant", [use("c12", "Execute", { command: "npm run dev", summary: "Start the dev server", fireAndForget: true })], 19),
    result("c12", "Started in background (pid 4242)", 20),
    msg("assistant", [use("c13", "Execute", { command: "npm run lint" })], 21),
    msg("assistant", [use("c14", "Edit", { file_path: path.join(path.dirname(ROOT), "outside.txt"), old_str: "a", new_str: "b" })], 22),
    result("c14", "Updated outside.txt", 23),
    msg("assistant", [use("c15", "Create", { file_path: ".github/workflows/ci.yml", content: ci })], 24),
    result("c15", "Created .github/workflows/ci.yml", 25),
    msg("assistant", [use("c16", "ApplyPatch", { patch })], 26),
    result("c16", "Applied patch", 27),
    // A later thank-you is not the first prompt.
    msg("user", [text("thanks")], 28),
    { type: "agent_turn_outcome", sessionId: SID, reason: "completed", createdAt: at(29) },
    { type: "compaction_state", sessionId: SID, createdAt: at(30) },
    { type: "message_reaction", sessionId: SID },
  ];
}

describe("a Factory Droid transcript onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const session: ParsedSession = parseDroidTranscript(jsonl(story()), ROOT, undefined, meta);
  session.id = SID;
  const recap = buildRecap(session, [ROOT]);
  const touch = (n: number) => session.touches[n]!;

  test("every call is counted; the tools map to edits, reads, searches and shell commands", () => {
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(16);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "Edit:edit",
      "Read:read",
      "Grep:search",
      "Glob:search",
      "Execute:run",
      "Create:edit",
      "Edit:edit",
      "Edit:edit",
      "Execute:run",
      "Execute:run",
      "Execute:run",
      "Execute:run",
      "Execute:run",
      "Edit:edit",
      "Create:edit",
      "ApplyPatch:edit",
    ]);
    expect(rel(touch(0).paths[0]!)).toBe("src/sum.ts");
    expect(touch(2).paths.map(rel)).toEqual(["src"]);
    expect(touch(3).paths).toEqual([ROOT]);
    expect(recap.reads.files).toBe(1);
    expect(recap.reads.searches).toBe(2);
    expect(canonicalDroidTool("Execute")).toBe("bash");
    expect(canonicalDroidTool("FetchUrl")).toBe("FetchUrl");
  });

  test("edit lines from old_str/new_str and content; a Create is new; a skip is flagged; ApplyPatch is parsed; a failed edit changed nothing", () => {
    expect([touch(0).added, touch(0).removed]).toEqual([1, 1]);
    expect([touch(5).added, touch(5).removed, touch(5).created]).toEqual([6, 0, true]);
    expect([touch(6).added, touch(6).removed]).toEqual([3, 1]);
    expect(touch(6).signals?.skipsAdded).toBe(1);
    expect(touch(7).failed).toBe(true);
    expect(recap.failedEdits).toBe(1);
    expect([touch(15).added, touch(15).removed]).toEqual([1, 1]);
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 2, 2]);
    expect(recap.outside.map((f) => path.basename(f.path))).toEqual(["outside.txt"]);
  });

  test("Execute results: exit codes and test summaries; a background run and a call with no result are unknown", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.tool, t.command, t.exit, t.summary, t.background, t.failed])).toEqual([
      ["Execute", "npm test", 1, "fail", undefined, true],
      ["Execute", "npm test", 0, "pass", undefined, undefined],
      ["Execute", "git push --force origin fix", 0, undefined, undefined, undefined],
      ["Execute", "npm run build", 2, undefined, undefined, true],
      ["Execute", "npm run dev", undefined, undefined, true, undefined],
      ["Execute", "npm run lint", undefined, undefined, undefined, undefined],
    ]);
    expect(recap.checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:fail", "test:pass", "build:fail", "lint:unknown"]);
    expect(recap.checks[2]!.why).toBe("exit code 2");
    expect(recap.checks[3]!.why).toContain("no result");
    expect(recap.attention.some((a) => a.reason === "force push")).toBe(true);
    expect(recap.attention.some((a) => a.reason === "CI configuration")).toBe(true);
  });

  test("titles and the first prompt: the session_start title (custom when manual), the person's words, not injected or hook messages", () => {
    expect(meta.title).toBe("Handle empty arguments");
    expect(meta.titleKind).toBe("custom");
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect(session.firstPrompt).toBe(at(0.5));
    expect(session.firstCall).toBe(at(1));
    // Spans are over the results (as jcode's parser): the first result at 2 s, the last at 27 s.
    expect(session.start).toBe(at(2));
    expect(session.end).toBe(at(27));
  });

  test("recapText names the Factory Droid CLI session, the force push and the skipped test", () => {
    const out = recapText(recap);
    expect(out).toContain(`Factory Droid CLI session ${SID.slice(0, 8)}`);
    expect(out).toContain("git push --force origin fix  (force push)");
    expect(out).toContain("1 skip added");
    expect(out).toContain("1 edit failed and changed nothing.");
    expect(out).toContain("Edited 3 files in 3 areas");
  });

  test("a generated title is the session_start title; a session with no title falls back to the first prompt; torn lines are skipped", () => {
    const generated = parseDroidTranscript(jsonl([start(ROOT, { isSessionTitleManuallySet: false, title: "Auto title" }), msg("user", [text("hello")], 0)]), ROOT, undefined, { wantPrompt: true });
    const meta2: TranscriptMeta = {};
    parseDroidTranscript(jsonl([start(ROOT, { title: undefined }), msg("user", [text("hello there")], 0)]), ROOT, undefined, meta2);
    expect(meta2.title).toBe("hello there");
    expect(meta2.titleKind).toBe("ai");
    const m: TranscriptMeta = {};
    parseDroidTranscript(jsonl([start(ROOT, { isSessionTitleManuallySet: false, title: "Auto title" })]), ROOT, undefined, m);
    expect(m.title).toBe("Auto title");
    expect(m.titleKind).toBe("ai");
    expect(generated.toolCalls).toBe(0);
    // A torn last line and a foreign line are skipped, not fatal.
    const torn = jsonl([start(ROOT), msg("user", [text("hi")], 0), msg("assistant", [use("t1", "Read", { file_path: "a.txt" })], 1), result("t1", "x", 2)]) + '{"type":"message","message":{"id":"x","role":"assistant","content":[{"type":"tool_use","id":"t2","name":"Edit","input":{"file_path":"a.txt","old_str":"a","new_str":"b"}}]}';
    const parsed = parseDroidTranscript(torn, ROOT);
    expect(parsed.toolCalls).toBe(1);
    expect(parsed.touches[0]!.kind).toBe("read");
  });
});

describe("Factory Droid transcripts in the daemon's current shapes (SDK 0.12.0)", () => {
  /** A tool message: role "tool", one tool_result block (the daemon's carrier; older transcripts used role "user"). */
  const toolResult = (id: string, content: unknown, seconds: number, isError = false) =>
    msg("tool", [{ type: "tool_result", toolUseId: id, content, isError }], seconds);
  const parse = (records: unknown[], meta?: TranscriptMeta) => parseDroidTranscript(jsonl(records), ROOT, undefined, meta);

  test("tool results in role \"tool\" messages are matched: Execute exit codes, test summaries, a failed edit", () => {
    const session = parse([
      start(ROOT),
      msg("user", [text("Fix the rounding and run the tests")], 0.5),
      msg("assistant", [use("c1", "Execute", { command: "npm test", summary: "Run the test suite" })], 1),
      toolResult("c1", "Exit code 1\nFAIL tests/sum.test.ts\nTests: 1 failed, 2 passed", 2, true),
      msg("assistant", [use("c2", "Edit", { file_path: "src/sum.ts", old_str: "return a + b + 1;", new_str: "return a + b;" })], 3),
      toolResult("c2", "old_str not found in src/sum.ts", 4, true),
      msg("assistant", [use("c3", "Execute", { command: "npm test" })], 5),
      toolResult("c3", "PASS tests/sum.test.ts\n     Tests  2 passed (2)", 6),
      msg("assistant", [use("c4", "Read", { file_path: "README.md" })], 7),
      // A tool message is not a person's prompt: it must not become the title or the first prompt.
      toolResult("c4", "You ran a tool", 8),
    ]);
    const meta: TranscriptMeta = { wantPrompt: true };
    parse([start(ROOT, { title: undefined }), msg("user", [text("Fix the rounding")], 0.5), msg("assistant", [use("c1", "Read", { file_path: "a.ts" })], 1), toolResult("c1", "x", 2)], meta);
    expect(meta.prompt).toBe("Fix the rounding");
    expect(session.touches.map((t) => `${t.tool}:${t.kind}:${t.exit}:${t.failed}:${t.summary}`)).toEqual([
      "Execute:run:1:true:fail",
      "Edit:edit:undefined:true:undefined",
      "Execute:run:0:undefined:pass",
      "Read:read:undefined:undefined:undefined",
    ]);
    const recap = buildRecap(session, [ROOT]);
    expect(recap.checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:fail", "test:pass"]);
    expect(recap.failedEdits).toBe(1);
  });

  test("Execute: fireAndForget is a background run while it is still going; a run that finished during launch reports its exit code", () => {
    const session = parse([
      start(ROOT),
      msg("assistant", [use("c1", "Execute", { command: "npm run dev", summary: "Start the dev server", fireAndForget: true })], 1),
      result("c1", 'Started background job. exitCode: null, pid: 4242, outputFile: /tmp/dev.log', 2),
      msg("assistant", [use("c2", "Execute", { command: "npm test", summary: "Run the test suite", fireAndForget: true })], 3),
      result("c2", '{"output":"PASS tests/sum.test.ts\\nTests 2 passed","exitCode":0}', 4),
      msg("assistant", [use("c3", "Execute", { command: "npm test", summary: "Run the test suite", fireAndForget: true })], 5),
      result("c3", '{"output":"FAIL tests/sum.test.ts","exitCode":1}', 6),
      // The serialized launch receipt of a job still running.
      msg("assistant", [use("c4", "Execute", { command: "npm run dev", summary: "Start the dev server", fireAndForget: true })], 7),
      result("c4", '{"output":"Started npm run dev","exitCode":null,"pid":77,"outputFile":"/tmp/dev.log"}', 8),
      // A timeout resolves with exitCode: null and signal TIMEOUT.
      msg("assistant", [use("c5", "Execute", { command: "npm run build", timeout: 10 })], 9),
      result("c5", '{"output":"building","exitCode":null,"signal":"TIMEOUT"}', 10),
    ]);
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.background, t.exit, t.failed, t.timedOut, t.summary])).toEqual([
      ["npm run dev", true, undefined, undefined, undefined, undefined],
      ["npm test", undefined, 0, undefined, undefined, "pass"],
      ["npm test", undefined, 1, true, undefined, "fail"],
      ["npm run dev", true, undefined, undefined, undefined, undefined],
      ["npm run build", undefined, undefined, true, true, undefined],
    ]);
    const recap = buildRecap(session, [ROOT]);
    expect(recap.checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:pass", "test:fail", "build:fail"]);
  });

  test("Execute exit codes in the UI's and the serialized shapes, even when the result is not flagged isError", () => {
    const session = parse([
      start(ROOT),
      msg("assistant", [use("c1", "Execute", { command: "npm run build" })], 1),
      result("c1", "Command failed (exit code: 3)\nerror TS2322", 2),
      msg("assistant", [use("c2", "Execute", { command: "npm run lint" })], 3),
      result("c2", '{"output":"2 problems","exitCode":2}', 4),
      msg("assistant", [use("c3", "Execute", { command: "npm test" })], 5),
      result("c3", "Exit code 0\nTests 2 passed (2)", 6),
    ]);
    expect(session.touches.map((t) => [t.exit, t.failed])).toEqual([
      [3, true],
      [2, true],
      [0, undefined],
    ]);
  });

  test("Glob reads `folder`, LS reads `directory_path`; the older `path` spelling still works", () => {
    const session = parse([
      start(ROOT),
      msg(
        "assistant",
        [
          use("c1", "Glob", { patterns: ["**/*.ts"], folder: "src" }),
          use("c2", "LS", { directory_path: "docs" }),
          use("c3", "Glob", { pattern: "**/*.ts", path: "lib" }),
          use("c4", "LS", {}),
        ],
        1,
      ),
      result("c1", "src/a.ts", 2),
      result("c2", "README.md", 2),
      result("c3", "lib/b.ts", 2),
      result("c4", "x", 2),
    ]);
    expect(session.touches.map((t) => rel(t.paths[0]!))).toEqual(["src", "docs", "lib", ""]);
  });

  test("Create: a failed write made nothing; overwriting a file the session already read is a replacement, not a new file", () => {
    const session = parse([
      start(ROOT),
      msg("assistant", [use("c1", "Create", { file_path: "src/new.ts", content: "a\nb\n" })], 1),
      result("c1", "Created src/new.ts", 2),
      msg("assistant", [use("c2", "Create", { file_path: "src/nope.ts", content: "x\n" })], 3),
      result("c2", "permission denied", 4, { isError: true }),
      msg("assistant", [use("c3", "Read", { file_path: "src/existing.ts" })], 5),
      result("c3", "old contents", 6),
      msg("assistant", [use("c4", "Create", { file_path: "src/existing.ts", content: "new\n" })], 7),
      result("c4", "Wrote src/existing.ts", 8),
    ]);
    expect(session.touches.map((t) => [t.tool, rel(t.paths[0]!), t.created, t.failed])).toEqual([
      ["Create", "src/new.ts", true, undefined],
      ["Create", "src/nope.ts", undefined, true],
      ["Read", "src/existing.ts", undefined, undefined],
      ["Create", "src/existing.ts", undefined, undefined],
    ]);
  });

  test("a failed ApplyPatch add is not a created file; the patch may be in `input` with `file_path`", () => {
    const patch = "*** Begin Patch\n*** Add File: src/added.ts\n+export const a = 1;\n*** End Patch";
    const session = parse([
      start(ROOT),
      msg("assistant", [use("c1", "ApplyPatch", { file_path: path.join(ROOT, "src/added.ts"), input: patch })], 1),
      result("c1", "Success. Updated the following files:\nA src/added.ts", 2),
      msg("assistant", [use("c2", "ApplyPatch", { file_path: path.join(ROOT, "src/denied.ts"), patch: "*** Begin Patch\n*** Add File: src/denied.ts\n+x\n*** End Patch" })], 3),
      result("c2", "patch refused", 4, { isError: true }),
    ]);
    expect(session.touches.map((t) => [rel(t.paths[0]!), t.added, t.created, t.failed])).toEqual([
      ["src/added.ts", 1, true, undefined],
      ["src/denied.ts", 1, undefined, true],
    ]);
  });

  test("not the person's prompt: systemNotice, hiddenFromUserViews, literalText (an automation's event) and sender (another session)", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const session = parse(
      [
        start(ROOT, { title: undefined }),
        msg("user", [text("Provider error notice")], 0, { systemNotice: true }),
        msg("user", [text("Hidden row")], 0.1, { hiddenFromUserViews: true }),
        msg("user", [text("Automation event")], 0.2, { literalText: true }),
        msg("user", [text("Message from another session")], 0.3, { sender: { kind: "agent", title: "Other", sessionId: "s" } }),
        msg("user", [text("Thanks, now add the test")], 0.4, { visibility: "both", userMessageSource: "cli" }),
      ],
      meta,
    );
    expect(meta.prompt).toBe("Thanks, now add the test");
    expect(session.firstPrompt).toBe(at(0.4));
  });
});

/** Runs `fn` without this process's VIBE_ATLAS_DROID_DIR (the preload's guard), so the env given is what counts. */
const unguarded = async <T>(fn: () => Promise<T>): Promise<T> => {
  const saved = process.env.VIBE_ATLAS_DROID_DIR;
  delete process.env.VIBE_ATLAS_DROID_DIR;
  try {
    return await fn();
  } finally {
    process.env.VIBE_ATLAS_DROID_DIR = saved;
  }
};

describe("Factory Droid CLI paths and names, per system", () => {
  test("home and sessions folder: ~/.factory and ~/.factory/sessions; FACTORY_HOME_OVERRIDE and FACTORY_SESSIONS_HOME move them", async () => {
    const P = path.posix;
    await unguarded(async () => {
      expect(droidHomeDir({ HOME: "/home/ana" }, "linux")).toBe(P.join("/home/ana", ".factory"));
      expect(droidHomeDir({ HOME: "/home/ana" }, "darwin")).toBe("/home/ana/.factory");
      expect(droidHomeDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32")).toBe("C:\\Users\\Ana\\.factory");
      // FACTORY_HOME_OVERRIDE replaces the user home the .factory folder hangs under (the SDK's droidStore joins
      // .factory under FACTORY_HOME_OVERRIDE || HOME), so the home is <override>/.factory.
      expect(droidHomeDir({ HOME: "/home/ana", FACTORY_HOME_OVERRIDE: "/srv/droid" }, "linux")).toBe("/srv/droid/.factory");
      expect(droidHomeDir({ HOME: "/home/ana", FACTORY_HOME_OVERRIDE: "" }, "linux")).toBe("/home/ana/.factory");
      // Resolved and NFC-normalized, as the override is a path like any other.
      expect(droidHomeDir({ HOME: "/home/ana", FACTORY_HOME_OVERRIDE: "/srv/e\u0301quipe" }, "linux")).toBe("/srv/\u00e9quipe/.factory");
      expect(droidHomeDir({ HOME: "/home/ana", FACTORY_HOME_OVERRIDE: "rel/droid" }, "linux")).toBe(P.join(P.resolve("rel/droid"), ".factory"));
      // Windows reads environment names case-insensitively (the SDK's `variable`).
      expect(droidHomeDir({ USERPROFILE: "C:\\Users\\Ana", Factory_Home_Override: "D:\\droid" }, "win32")).toBe("D:\\droid\\.factory");
      expect(droidSessionsDir({ USERPROFILE: "C:\\Users\\Ana", factory_sessions_home: "D:\\s" }, "win32")).toBe("D:\\s");
      expect(droidSessionsDir({ HOME: "/home/ana" }, "linux")).toBe("/home/ana/.factory/sessions");
      expect(droidSessionsDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32")).toBe("C:\\Users\\Ana\\.factory\\sessions");
      expect(droidSessionsDir({ HOME: "/home/ana", FACTORY_HOME_OVERRIDE: "/srv/droid" }, "linux")).toBe("/srv/droid/.factory/sessions");
      expect(droidSessionsDir({ HOME: "/home/ana", FACTORY_SESSIONS_HOME: "/var/droid-sessions" }, "linux")).toBe("/var/droid-sessions");
      expect(droidSessionsDir({ HOME: "/home/ana", FACTORY_SESSIONS_HOME: "" }, "linux")).toBe("/home/ana/.factory/sessions");
      // Our own override wins over both.
      expect(droidHomeDir({ HOME: "/home/ana", VIBE_ATLAS_DROID_DIR: "/tmp/ours", FACTORY_HOME_OVERRIDE: "/srv/droid" }, "linux")).toBe(path.resolve("/tmp/ours"));
    });
  });

  test("--agent droid is accepted; the unknown-agent message names it; setup --write droid parses", () => {
    expect(parseArgs(["recap", "--agent", "droid"], {})).toMatchObject({ agent: "droid" });
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/codebuff, jcode, qoder, qodercn, droid or devin/);
    expect(parseArgs(["setup", "--write", "droid"], {})).toMatchObject({ setupWrite: { action: "write", agent: "droid" } });
    expect(parseArgs(["setup", "--remove", "droid"], {})).toMatchObject({ setupWrite: { action: "remove", agent: "droid" } });
  });
});

describe("Factory Droid CLI sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-droid-")));
  const repo = path.join(tmp, "work", "app");
  const home = path.join(tmp, "droid-home");
  fs.mkdirSync(repo, { recursive: true });
  const env = { VIBE_ATLAS_DROID_DIR: home };
  // loadSession by path reads this process's env (agentOfFile): point the preload's guard at this scratch home.
  const savedGuard = process.env.VIBE_ATLAS_DROID_DIR;
  beforeAll(() => {
    process.env.VIBE_ATLAS_DROID_DIR = home;
  });
  afterAll(() => {
    process.env.VIBE_ATLAS_DROID_DIR = savedGuard;
    removeTempDir(tmp);
  });
  // The project folder is a sanitised name; the reader matches the summary line's cwd, so the name here is arbitrary.
  const folder = path.join(home, "sessions", repo.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  const mainFile = path.join(folder, `${SID}.jsonl`);
  const olderFile = path.join(home, "sessions", `${OLDER}.jsonl`); // the older flat layout
  fs.writeFileSync(mainFile, jsonl(story(repo)));
  fs.writeFileSync(
    olderFile,
    jsonl([
      { type: "session_start", sessionId: OLDER, cwd: repo, title: "Older Droid topic" },
      msg("user", [text("Add a test")], -86400),
      msg("assistant", [use("oc1", "Read", { file_path: "README.md" })], -86399),
      result("oc1", "# app", -86398),
    ]),
  );
  // Files beside the transcripts that are not sessions: a settings file, notes, a foreign JSONL, an empty file.
  fs.writeFileSync(path.join(folder, `${SID}.settings.json`), JSON.stringify({ model: "claude-sonnet-4", tokenUsage: {} }));
  fs.writeFileSync(path.join(folder, "notes.json"), "{}");
  fs.writeFileSync(path.join(folder, "foreign.jsonl"), jsonl([{ type: "message", message: { id: "x", role: "user", content: [] } }]));
  fs.writeFileSync(path.join(folder, "empty.jsonl"), "");
  const oldTime = new Date(Date.now() - 2 * 86_400_000);
  fs.utimesSync(olderFile, oldTime, oldTime);

  test("findDroidSessions lists the folder's transcripts (nested and flat) newest first; a folder with no sessions is empty", async () => {
    const found = await findDroidSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([SID, OLDER]);
    expect(found[0]).toMatchObject({ agent: "droid", cwd: repo });
    expect(await findDroidSessions([path.join(tmp, "elsewhere")], env)).toEqual([]);
  });

  test("loadDroidSession reads the transcript: tool calls, title and prompt", async () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const loaded = await loadDroidSession({ id: SID, file: mainFile, modified: 1, agent: "droid", cwd: repo }, repo, meta);
    expect(loaded.agent).toBe("droid");
    expect(loaded.id).toBe(SID);
    expect(loaded.toolCalls).toBe(16);
    expect(loaded.subagents).toBe(0);
    expect(meta.title).toBe("Handle empty arguments");
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    // light (the session list): edits still counted, command results not read.
    const light = await loadDroidSession({ id: SID, file: mainFile, modified: 1, agent: "droid", cwd: repo }, repo, undefined, true);
    expect(light.toolCalls).toBe(16);
    expect(light.touches.filter((t) => t.kind === "edit").length).toBe(7);
  });

  test("isDroidSession: a session_start transcript in <sessions>/ or one folder below; not a settings file, a foreign JSONL, an empty file or a Claude Code transcript", async () => {
    expect(await isDroidSession(mainFile, env)).toBe(true);
    expect(await isDroidSession(olderFile, env)).toBe(true);
    expect(await isDroidSession(path.join(folder, `${SID}.settings.json`), env)).toBe(false);
    expect(await isDroidSession(path.join(folder, "notes.json"), env)).toBe(false);
    expect(await isDroidSession(path.join(folder, "foreign.jsonl"), env)).toBe(false);
    expect(await isDroidSession(path.join(folder, "empty.jsonl"), env)).toBe(false);
    // A transcript copied outside the sessions folder is not Factory Droid's (its first line is still session_start).
    const stray = path.join(tmp, "stray.jsonl");
    fs.writeFileSync(stray, jsonl(story(repo)));
    expect(await isDroidSession(stray, env)).toBe(false);
    expect(await agentOfFile(mainFile, env)).toBe("droid");
    expect(await agentOfFile(olderFile, env)).toBe("droid");
    expect(await agentOfFile(stray, env)).toBe("claude-code");
  });

  test("findSessions / loadSession / agentOfFile: droid only with --agent droid or auto", async () => {
    const auto = await findSessions([repo], "auto", env);
    expect(auto.filter((s) => s.agent === "droid").map((s) => s.id)).toEqual([SID, OLDER]);
    expect((await findSessions([repo], "claude-code", env)).filter((s) => s.agent === "droid")).toEqual([]);
    const meta: TranscriptMeta = { wantPrompt: true };
    const loaded = await loadSession({ id: SID, file: mainFile, modified: 1, agent: "droid", cwd: repo }, repo, meta);
    expect(loaded.agent).toBe("droid");
    expect(loaded.toolCalls).toBe(16);
    expect(meta.title).toBe("Handle empty arguments");
    // By path alone (no agent): recognized as Factory Droid's.
    const byPath = await loadSession({ id: SID, file: mainFile, modified: 1 }, repo);
    expect(byPath.agent).toBe("droid");
    expect(byPath.toolCalls).toBe(16);
  });

  test("nearestSessionFolder finds the repo's session from a subfolder; newestSessionFolders names the folder from the summary line", async () => {
    const sub = path.join(repo, "src");
    fs.mkdirSync(sub, { recursive: true });
    expect(await unguarded(() => nearestSessionFolder(sub, "droid", env))).toBe(repo);
    const newest = await unguarded(() => newestSessionFolders("droid", env, 3));
    expect(newest[0]).toMatchObject({ dir: repo, agent: "droid" });
    expect(await newestDroidFolders(env, 3)).toEqual([{ dir: repo, modified: expect.any(Number) }]);
  });

  test("FACTORY_SESSIONS_HOME moves the sessions folder (when our own override is unset)", async () => {
    const moved = path.join(tmp, "moved-sessions");
    fs.mkdirSync(path.join(moved, "p"), { recursive: true });
    const file = path.join(moved, "p", `${SID}.jsonl`);
    fs.writeFileSync(file, jsonl(story(repo)));
    const movedEnv = { FACTORY_SESSIONS_HOME: moved };
    expect(await unguarded(() => findDroidSessions([repo], movedEnv))).toMatchObject([{ id: SID, agent: "droid" }]);
    expect(await unguarded(() => isDroidSession(file, movedEnv))).toBe(true);
  });

  test("listSessions / sessionsText: rows carry the Factory Droid CLI agent and the transcript's title", async () => {
    const list = await unguarded(() => listSessions([repo], { agent: "droid", limit: 20, env }));
    expect(list.total).toBe(2);
    expect(list.rows.map((r) => r.agent)).toEqual(["droid", "droid"]);
    expect(list.rows[0]!.title).toBe("Handle empty arguments");
    expect(list.rows[1]!.title).toBe("Older Droid topic");
    const text = sessionsText(list, "app");
    expect(text).toContain("Factory Droid CLI");
    expect(text).toContain("Handle empty arguments");
    const none = await unguarded(() => listSessions([path.join(tmp, "elsewhere")], { agent: "droid", limit: 20, env }));
    expect(sessionsText(none, "elsewhere")).toContain("Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session found for elsewhere");
  });

  test("a file with a session_start line but no message records is still listed and read as an empty session", async () => {
    const empty = path.join(folder, "11111111-2222-4333-8444-555555555555.jsonl");
    fs.writeFileSync(empty, jsonl([start(repo, { title: "Empty session" })]));
    const found = await findDroidSessions([repo], env);
    expect(found.map((s) => s.id)).toContain("11111111-2222-4333-8444-555555555555");
    const loaded = await loadDroidSession({ id: "11111111-2222-4333-8444-555555555555", file: empty, modified: 1, agent: "droid", cwd: repo }, repo);
    expect(loaded.toolCalls).toBe(0);
    expect(loaded.touches).toEqual([]);
  });
});
