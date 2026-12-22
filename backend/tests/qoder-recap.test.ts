import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, parseClaudeTranscript, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import {
  findQoderSessions,
  isQoderSession,
  loadQoderSession,
  newestQoderFolders,
  qoderConfigDirName,
  qoderHomeDir,
  qoderProjectDir,
  qoderProjectSlug,
} from "../src/qoder-session.ts";
import { removeTempDir } from "./support/tmp.ts";

// Qoder CLI (@qoder-ai/qodercli 1.2.3, published 2026-12-22) keeps Claude Code's transcript format under its own
// config folder: <config>/projects/<slug>/<session-id>.jsonl, sub-agents at <session-id>/subagents/agent-<id>.jsonl.
// The fixtures here are hand-written from its npm bundle (bundle/qodercli.js) and README; nothing was installed or run.

const T0 = Date.UTC(2026, 11, 20, 10, 0, 0);
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();

const ROOT = path.resolve(path.sep, "work", "app");
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");
const SID = "5b0e7c1a-2f4d-4a6e-9c3b-7d8e9f0a1b2c";
const OLDER = "0f9e8d7c-6b5a-4a3b-8c2d-1e0f9a8b7c6d";

type Args = Record<string, unknown>;
const use = (id: string, name: string, input: Args) => ({ type: "tool_use", id, name, input });
const text = (t: string) => ({ type: "text", text: t });

interface Rec {
  uuid: string;
  parent: string | null;
  type: "user" | "assistant" | "system";
  content: unknown;
  toolUseResult?: unknown;
  extra?: Args;
}

function line(r: Rec, seconds: number, sessionId = SID, cwd = ROOT): Record<string, unknown> {
  const base = { uuid: r.uuid, parentUuid: r.parent, sessionId, cwd, timestamp: at(seconds), version: "1.2.3", userType: "external", isSidechain: false, ...(r.extra ?? {}) };
  if (r.type === "assistant") {
    return { ...base, type: "assistant", message: { id: `msg_${r.uuid}`, type: "message", role: "assistant", model: "qoder-pro", stop_reason: "tool_use", content: r.content } };
  }
  if (r.type === "system") return { ...base, type: "system", content: r.content };
  return {
    ...base,
    type: "user",
    message: { role: "user", content: r.content },
    ...(r.toolUseResult !== undefined ? { toolUseResult: r.toolUseResult } : {}),
  };
}

/** One Qoder CLI session's story: an edit, reads/searches, a failing test, a new file, a skipped test, a failed edit, tests passing, a force push, PowerShell commands, an outside edit, a CI file, a background run and a call with no result. */
function story(cwd = ROOT): Record<string, unknown>[] {
  const sumOld = "function sum(a, b) {\n  return a + b + 1;\n}\n";
  const sumNew = "function sum(a, b) {\n  return a + b;\n}\n";
  const testOld = "  expect(sum(1, 2)).toBe(3);";
  const testNew = '  it.skip("rounds", () => {\n  expect(sum(1, 2)).toBe(3);\n  });';
  const newTest = 'import { test, expect } from "vitest";\nimport { sum } from "../src/sum";\n\ntest("adds", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n';
  const ci = "name: CI\non: push\njobs:\n  test:\n    steps:\n      - run: npm test\n";
  const recs: [Rec, number][] = [
    [{ uuid: "u1", parent: null, type: "user", content: "Fix the rounding in sum() and run the tests" }, 0],
    // A host-injected turn (a slash-command echo) is not the person's prompt.
    [{ uuid: "m1", parent: "u1", type: "user", content: "<command-name>/clear</command-name>", extra: { isMeta: true } }, 0.5],
    [{ uuid: "a1", parent: "u1", type: "assistant", content: [text("I'll fix it."), use("c1", "Edit", { file_path: path.join(ROOT, "src/sum.ts"), old_string: "  return a + b + 1;", new_string: "  return a + b;", replace_all: false })] }, 1],
    [{ uuid: "r1", parent: "a1", type: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "The file src/sum.ts has been updated." }], toolUseResult: { type: "update", filePath: path.join(ROOT, "src/sum.ts"), oldString: sumOld, newString: sumNew, originalFile: sumOld, structuredPatch: [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines: [" function sum(a, b) {", "-  return a + b + 1;", "+  return a + b;", " }"] }] } }, 2],
    [{ uuid: "a2", parent: "r1", type: "assistant", content: [use("c2", "Read", { file_path: path.join(ROOT, "src/sum.ts") }), use("c3", "Grep", { pattern: "sum", path: path.join(ROOT, "src") }), use("c4", "Glob", { pattern: "**/*.ts", path: ROOT })] }, 3],
    [{ uuid: "r2", parent: "a2", type: "user", content: [{ type: "tool_result", tool_use_id: "c2", content: "     1\tfunction sum(a, b) {" }] }, 4],
    [{ uuid: "r3", parent: "a2", type: "user", content: [{ type: "tool_result", tool_use_id: "c3", content: "src/sum.ts:1:function sum" }], toolUseResult: { filenames: ["src/sum.ts"] } }, 4.1],
    [{ uuid: "r4", parent: "a2", type: "user", content: [{ type: "tool_result", tool_use_id: "c4", content: "src/sum.ts\ntests/sum.test.ts" }], toolUseResult: { filenames: ["src/sum.ts", "tests/sum.test.ts"] } }, 4.2],
    [{ uuid: "a3", parent: "r4", type: "assistant", content: [use("c5", "Bash", { command: "npm test", description: "Run tests" })] }, 5],
    [{ uuid: "r5", parent: "a3", type: "user", content: [{ type: "tool_result", tool_use_id: "c5", is_error: true, content: "Exit code 1\nFAIL tests/sum.test.ts\nTests: 1 failed, 2 passed" }], toolUseResult: { stdout: "FAIL tests/sum.test.ts\nTests: 1 failed, 2 passed", stderr: "", interrupted: false, exitCode: 1 } }, 6],
    [{ uuid: "a4", parent: "r5", type: "assistant", content: [use("c6", "Write", { file_path: path.join(ROOT, "tests/sum.test.ts"), content: newTest })] }, 7],
    [{ uuid: "r6", parent: "a4", type: "user", content: [{ type: "tool_result", tool_use_id: "c6", content: "File created successfully at: tests/sum.test.ts" }], toolUseResult: { type: "create", filePath: path.join(ROOT, "tests/sum.test.ts"), content: newTest, originalFile: null, structuredPatch: [] } }, 8],
    [{ uuid: "a5", parent: "r6", type: "assistant", content: [use("c7", "Edit", { file_path: path.join(ROOT, "tests/sum.test.ts"), old_string: testOld, new_string: testNew })] }, 9],
    [{ uuid: "r7", parent: "a5", type: "user", content: [{ type: "tool_result", tool_use_id: "c7", content: "The file tests/sum.test.ts has been updated." }], toolUseResult: { type: "update", filePath: path.join(ROOT, "tests/sum.test.ts"), oldString: testOld, newString: testNew, originalFile: testOld, structuredPatch: [{ oldStart: 5, oldLines: 1, newStart: 5, newLines: 3, lines: [`-${testOld}`, '+  it.skip("rounds", () => {', "+  expect(sum(1, 2)).toBe(3);", "+  });"] }] } }, 10],
    [{ uuid: "a6", parent: "r7", type: "assistant", content: [use("c8", "Edit", { file_path: path.join(ROOT, "src/missing.ts"), old_string: "x", new_string: "y" })] }, 11],
    [{ uuid: "r8", parent: "a6", type: "user", content: [{ type: "tool_result", tool_use_id: "c8", is_error: true, content: "<tool_use_error>String to replace not found in file.</tool_use_error>" }] }, 12],
    [{ uuid: "a7", parent: "r8", type: "assistant", content: [use("c9", "Bash", { command: "npm test" })] }, 13],
    [{ uuid: "r9", parent: "a7", type: "user", content: [{ type: "tool_result", tool_use_id: "c9", content: "PASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)" }], toolUseResult: { stdout: "PASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)", stderr: "", interrupted: false, exitCode: 0 } }, 14],
    [{ uuid: "a8", parent: "r9", type: "assistant", content: [use("c10", "Bash", { command: "git push --force origin fix" })] }, 15],
    [{ uuid: "r10", parent: "a8", type: "user", content: [{ type: "tool_result", tool_use_id: "c10", content: "" }], toolUseResult: { stdout: "", stderr: "", interrupted: false, exitCode: 0 } }, 16],
    // The shell tool on Windows: PowerShell, the same { command } input; its result text carries "Exit code N".
    [{ uuid: "a9", parent: "r10", type: "assistant", content: [use("c11", "PowerShell", { command: "npm test" })] }, 17],
    [{ uuid: "r11", parent: "a9", type: "user", content: [{ type: "tool_result", tool_use_id: "c11", content: "stdout:\nPASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)\nstderr:\n(empty)" }], toolUseResult: { stdout: "PASS tests/sum.test.ts", stderr: "", interrupted: false, exitCode: 0 } }, 18],
    [{ uuid: "a10", parent: "r11", type: "assistant", content: [use("c12", "PowerShell", { command: "npm run build" })] }, 19],
    [{ uuid: "r12", parent: "a10", type: "user", content: [{ type: "tool_result", tool_use_id: "c12", is_error: true, content: "stdout:\n(empty)\nstderr:\nBuild failed\nExit code 2" }], toolUseResult: { stdout: "", stderr: "Build failed", interrupted: false, exitCode: 2, isError: true } }, 20],
    [{ uuid: "a11", parent: "r12", type: "assistant", content: [use("c13", "Edit", { file_path: path.resolve(ROOT, "../outside.txt"), old_string: "a", new_string: "b" })] }, 21],
    [{ uuid: "r13", parent: "a11", type: "user", content: [{ type: "tool_result", tool_use_id: "c13", content: "The file ../outside.txt has been updated." }], toolUseResult: { type: "update", filePath: path.resolve(ROOT, "../outside.txt"), oldString: "a", newString: "b", originalFile: "a", structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-a", "+b"] }] } }, 22],
    [{ uuid: "a12", parent: "r13", type: "assistant", content: [use("c14", "Write", { file_path: path.join(ROOT, ".github/workflows/ci.yml"), content: ci })] }, 23],
    [{ uuid: "r14", parent: "a12", type: "user", content: [{ type: "tool_result", tool_use_id: "c14", content: "File created successfully at: .github/workflows/ci.yml" }], toolUseResult: { type: "create", filePath: path.join(ROOT, ".github/workflows/ci.yml"), content: ci, originalFile: null, structuredPatch: [] } }, 24],
    [{ uuid: "a13", parent: "r14", type: "assistant", content: [use("c15", "Bash", { command: "npm run dev", run_in_background: true })] }, 25],
    [{ uuid: "r15", parent: "a13", type: "user", content: [{ type: "tool_result", tool_use_id: "c15", content: "Command running in background with ID: bg1" }] }, 26],
    [{ uuid: "a14", parent: "r15", type: "assistant", content: [use("c16", "Bash", { command: "npm run lint" })] }, 27],
    [{ uuid: "u2", parent: "a14", type: "user", content: "Thanks!" }, 28],
  ];
  return recs.map(([r, s]) => line(r, s, SID, cwd));
}

/** The title records Qoder CLI appends (`recordSummary`, `recordAiTitle`, `recordCustomTitle`). */
const titles = [
  { type: "summary", leafUuid: "a14", summary: "Fixes the rounding in sum()" },
  { type: "ai-title", sessionId: SID, aiTitle: "Fix sum rounding" },
  { type: "custom-title", sessionId: SID, customTitle: "Handle empty arguments" },
];

const jsonl = (records: readonly unknown[]) => records.map((m) => JSON.stringify(m)).join("\n") + "\n";

describe("a Qoder CLI transcript onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseClaudeTranscript(jsonl([...story(), ...titles]), ROOT, undefined, { meta });
  session.agent = "qoder";
  session.id = SID;
  const recap = buildRecap(session, [ROOT]);
  const touch = (n: number) => session.touches[n]!;

  test("the agent is qoder; every call is counted; the tools map as Claude Code's do (PowerShell is a shell)", () => {
    expect(session.agent).toBe("qoder");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(16);
    expect(session.subagents).toBe(0);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "Edit:edit",
      "Read:read",
      "Grep:search",
      "Glob:search",
      "Bash:run",
      "Write:edit",
      "Edit:edit",
      "Edit:edit",
      "Bash:run",
      "Bash:run",
      "PowerShell:run",
      "PowerShell:run",
      "Edit:edit",
      "Write:edit",
      "Bash:run",
      "Bash:run",
    ]);
    expect(rel(touch(0).paths[0]!)).toBe("src/sum.ts");
    // A search whose result lists files (toolUseResult.filenames) records those files, as Claude Code's does.
    expect(touch(2).listed).toBe(true);
    expect(touch(2).paths.map(rel)).toEqual(["src/sum.ts"]);
    expect(touch(3).paths.map(rel)).toEqual(["src/sum.ts", "tests/sum.test.ts"]);
    expect(session.untimed).toBeUndefined();
    expect(recap.source).toBe("qoder");
    expect(recap.reads.files).toBe(2);
    expect(recap.reads.searches).toBe(2);
  });

  test("edit lines from toolUseResult's structuredPatch; a Write counts its content and is new; a skip is flagged; a failed edit changed nothing", () => {
    expect([touch(0).added, touch(0).removed]).toEqual([1, 1]);
    expect([touch(5).added, touch(5).removed, touch(5).created]).toEqual([6, 0, true]);
    expect([touch(6).added, touch(6).removed]).toEqual([3, 1]);
    expect(touch(6).signals?.skipsAdded).toBe(1);
    expect(touch(7).failed).toBe(true);
    expect(recap.failedEdits).toBe(1);
    expect([touch(12).added, touch(12).removed]).toEqual([1, 1]);
    expect([touch(13).added, touch(13).removed, touch(13).created]).toEqual([6, 0, true]);
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([1, 1, 1]);
    expect(recap.outside.map((f) => path.basename(f.path))).toEqual(["outside.txt"]);
  });

  test("commands: Bash and PowerShell exit codes and test summaries; background and a call with no result are unknown", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.tool, t.command, t.exit, t.summary, t.background, t.failed])).toEqual([
      ["Bash", "npm test", 1, "fail", undefined, true],
      ["Bash", "npm test", 0, "pass", undefined, undefined],
      ["Bash", "git push --force origin fix", 0, undefined, undefined, undefined],
      ["PowerShell", "npm test", 0, "pass", undefined, undefined],
      ["PowerShell", "npm run build", 2, undefined, undefined, true],
      ["Bash", "npm run dev", undefined, undefined, true, undefined],
      ["Bash", "npm run lint", undefined, undefined, undefined, undefined],
    ]);
    expect(recap.checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:fail", "test:pass", "test:pass", "build:fail", "lint:unknown"]);
    expect(recap.checks[3]!.why).toBe("exit code 2");
    expect(recap.checks[4]!.why).toContain("no result recorded");
  });

  test("titles: custom-title beats ai-title and summary; the first prompt is the person's words, not the meta turn or the later thanks", () => {
    expect(meta.title).toBe("Handle empty arguments");
    expect(meta.titleKind).toBe("custom");
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect(session.firstPrompt).toBe(T0);
    // start and end are the first and last timed call (Claude Code's parser: a prompt without a call is not a span).
    expect(session.start).toBe(T0 + 1000);
    expect(session.end).toBe(T0 + 27_000);
    expect(recap.attention.some((a) => a.reason === "force push")).toBe(true);
    expect(recap.attention.some((a) => a.reason === "CI configuration")).toBe(true);
  });

  test("recapText names the Qoder CLI session, the force push and the skipped test", () => {
    const out = recapText(recap);
    expect(out).toContain(`Qoder CLI session ${SID.slice(0, 8)}`);
    expect(out).toContain("git push --force origin fix  (force push)");
    expect(out).toContain("1 skip added");
    expect(out).toContain("1 edit failed and changed nothing.");
    expect(out).toContain("Edited 3 files in 3 areas");
  });
});

/** Runs `fn` without this process's VIBE_ATLAS_QODER_DIR (the preload's guard), so the env given is what counts. */
const unguarded = async <T>(fn: () => Promise<T>): Promise<T> => {
  const saved = process.env.VIBE_ATLAS_QODER_DIR;
  delete process.env.VIBE_ATLAS_QODER_DIR;
  try {
    return await fn();
  } finally {
    process.env.VIBE_ATLAS_QODER_DIR = saved;
  }
};

describe("Qoder CLI paths and names, per system", () => {
  test("home: QODER_CONFIG_DIR, else QODER_CLI_HOME or the home folder, joined with QODER_CONFIG_DIR_NAME or .qoder", async () => {
    const P = path.posix;
    await unguarded(async () => {
    expect(qoderHomeDir({ HOME: "/home/ana" }, "linux")).toBe(P.join("/home/ana", ".qoder"));
    expect(qoderHomeDir({ HOME: "/home/ana" }, "darwin")).toBe("/home/ana/.qoder");
    expect(qoderHomeDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32")).toBe("C:\\Users\\Ana\\.qoder");
    expect(qoderHomeDir({ HOME: "/home/ana", QODER_CONFIG_DIR: "/srv/qoder" }, "linux")).toBe("/srv/qoder");
    expect(qoderHomeDir({ HOME: "/home/ana", QODER_CLI_HOME: "/opt/qcli" }, "linux")).toBe(P.join("/opt/qcli", ".qoder"));
    expect(qoderHomeDir({ HOME: "/home/ana", QODER_CONFIG_DIR_NAME: "abc" }, "linux")).toBe("/home/ana/abc");
    expect(qoderHomeDir({ USERPROFILE: "C:\\Users\\Ana", QODER_CLI_HOME: "D:\\qcli", QODER_CONFIG_DIR_NAME: "cfg" }, "win32")).toBe("D:\\qcli\\cfg");
    // QODER_CONFIG_DIR wins over CLI_HOME and the folder name.
    expect(qoderHomeDir({ HOME: "/home/ana", QODER_CONFIG_DIR: "/srv/qoder", QODER_CLI_HOME: "/opt/qcli", QODER_CONFIG_DIR_NAME: "abc" }, "linux")).toBe("/srv/qoder");
    // An empty QODER_CONFIG_DIR or QODER_CLI_HOME is unset; an empty folder name is the default.
    expect(qoderHomeDir({ HOME: "/home/ana", QODER_CONFIG_DIR: "", QODER_CLI_HOME: "" }, "linux")).toBe("/home/ana/.qoder");
    expect(qoderHomeDir({ HOME: "/home/ana", QODER_CONFIG_DIR_NAME: "" }, "linux")).toBe("/home/ana/.qoder");
    });
    // VIBE_ATLAS_QODER_DIR (ours) wins, for tests and unusual installs.
    expect(qoderHomeDir({ HOME: "/home/ana", VIBE_ATLAS_QODER_DIR: "/tmp/q" }, "linux")).toBe(path.resolve("/tmp/q"));
  });

  test("the folder name: valid names kept (NFC), refused names fall back to .qoder", () => {
    expect(qoderConfigDirName({})).toBe(".qoder");
    expect(qoderConfigDirName({ QODER_CONFIG_DIR_NAME: "abc" })).toBe("abc");
    expect(qoderConfigDirName({ QODER_CONFIG_DIR_NAME: ".abc" })).toBe(".abc");
    expect(qoderConfigDirName({ QODER_CONFIG_DIR_NAME: "联想配置" })).toBe("联想配置");
    expect(qoderConfigDirName({ QODER_CONFIG_DIR_NAME: "team config" })).toBe("team config");
    expect(qoderConfigDirName({ QODER_CONFIG_DIR_NAME: "e\u0301quipe" })).toBe("équipe");
    for (const bad of [" abc", "abc ", "abc.", ".", "..", "a/b", "a@b", "NUL.txt", "CON", "com1", ".GIT", "Node_Modules", "x".repeat(65)]) {
      expect(qoderConfigDirName({ QODER_CONFIG_DIR_NAME: bad })).toBe(".qoder");
    }
    expect(qoderConfigDirName({ QODER_CONFIG_DIR_NAME: "x".repeat(64) })).toBe("x".repeat(64));
  });

  test("project slug: non-alphanumerics to '-', case kept, 200-char cap with a base-36 int32 hash suffix", () => {
    expect(qoderProjectSlug("/work/app")).toBe("-work-app");
    expect(qoderProjectSlug("/Users/ana/work/shop")).toBe("-Users-ana-work-shop");
    expect(qoderProjectSlug("C:\\Users\\Ana\\shop")).toBe("C--Users-Ana-shop");
    const long = "/" + "a".repeat(100) + "/" + "b".repeat(120) + "/app";
    const slug = qoderProjectSlug(long);
    expect(slug).toBe("-" + "a".repeat(100) + "-" + "b".repeat(98) + "-r2hool");
    expect(slug.length).toBe(207);
    expect(qoderProjectSlug(long + "x")).not.toBe(slug);
    // 200 characters of the flattened name exactly: no suffix; one more: the first 200, "-", the hash.
    expect(qoderProjectSlug("/" + "a".repeat(199))).toBe("-" + "a".repeat(199));
    expect(qoderProjectSlug("/" + "a".repeat(200))).toMatch(/^-[a]{199}-[0-9a-z]+$/);
    expect(qoderProjectSlug("/" + "a".repeat(201))).toMatch(/^-[a]{199}-[0-9a-z]+$/);
    expect(qoderProjectSlug("/" + "a".repeat(200))).not.toBe(qoderProjectSlug("/" + "a".repeat(201)));
    expect(qoderProjectDir("/home/ana/.qoder", "/work/app")).toBe(path.join("/home/ana/.qoder", "projects", "-work-app"));
  });

  test("--agent qoder is accepted; the unknown-agent message names it; setup --write qoder parses", () => {
    expect(parseArgs(["recap", "--agent", "qoder"], {})).toMatchObject({ agent: "qoder" });
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/codebuff, jcode or qoder/);
    expect(parseArgs(["setup", "--write", "qoder"], {})).toMatchObject({ setupWrite: { action: "write", agent: "qoder" } });
    expect(parseArgs(["setup", "--remove", "qoder"], {})).toMatchObject({ setupWrite: { action: "remove", agent: "qoder" } });
  });
});

describe("Qoder CLI sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-qoder-")));
  const repo = path.join(tmp, "work", "app");
  const home = path.join(tmp, "qoder-home");
  fs.mkdirSync(repo, { recursive: true });
  const env = { VIBE_ATLAS_QODER_DIR: home };
  // loadSession by path reads this process's env (agentOfFile): point the preload's guard at this scratch home.
  const savedGuard = process.env.VIBE_ATLAS_QODER_DIR;
  beforeAll(() => {
    process.env.VIBE_ATLAS_QODER_DIR = home;
  });
  afterAll(() => {
    process.env.VIBE_ATLAS_QODER_DIR = savedGuard;
    removeTempDir(tmp);
  });
  const folder = path.join(home, "projects", qoderProjectSlug(repo));
  fs.mkdirSync(path.join(folder, SID, "subagents"), { recursive: true });
  const mainFile = path.join(folder, `${SID}.jsonl`);
  const olderFile = path.join(folder, `${OLDER}.jsonl`);
  fs.writeFileSync(mainFile, jsonl([...story(repo), ...titles]));
  const subFile = path.join(folder, SID, "subagents", "agent-sub1.jsonl");
  fs.writeFileSync(
    subFile,
    jsonl([
      line({ uuid: "s1", parent: null, type: "assistant", content: [use("sc1", "Read", { file_path: path.join(ROOT, "README.md") })] }, 29, SID, ROOT),
      { ...line({ uuid: "s2", parent: "s1", type: "user", content: [{ type: "tool_result", tool_use_id: "sc1", content: "# app" }] }, 30, SID, ROOT), isSidechain: true, agentId: "sub1" },
    ]),
  );
  fs.writeFileSync(
    olderFile,
    jsonl([
      line({ uuid: "o1", parent: null, type: "user", content: "Add a test" }, -86400, OLDER, repo),
      line({ uuid: "o2", parent: "o1", type: "assistant", content: [use("oc1", "Read", { file_path: path.join(repo, "README.md") })] }, -86399, OLDER, repo),
      { type: "summary", leafUuid: "o2", summary: "Add a test" },
    ]),
  );
  // state.json beside the session folder and other files: neither listed nor taken for a transcript.
  fs.writeFileSync(path.join(folder, SID, "state.json"), JSON.stringify({ compression: {} }));
  fs.writeFileSync(path.join(folder, "notes.json"), "{}");
  const oldTime = new Date(Date.now() - 2 * 86_400_000);
  fs.utimesSync(olderFile, oldTime, oldTime);

  test("findQoderSessions lists the project's .jsonl files newest first; a folder with no sessions is empty", async () => {
    const found = await findQoderSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([SID, OLDER]);
    expect(found[0]).toMatchObject({ agent: "qoder", cwd: repo });
    expect(await findQoderSessions([path.join(tmp, "elsewhere")], env)).toEqual([]);
  });

  test("loadQoderSession reads the transcript and its sub-agent (subagents/agent-<id>.jsonl) through Claude Code's parser", async () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const loaded = await loadQoderSession({ id: SID, file: mainFile, modified: 1, agent: "qoder", cwd: repo }, repo, meta);
    expect(loaded.agent).toBe("qoder");
    expect(loaded.id).toBe(SID);
    expect(loaded.subagents).toBe(1);
    expect(loaded.toolCalls).toBe(17);
    expect(meta.title).toBe("Handle empty arguments");
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
  });

  test("isQoderSession: a transcript under <home>/projects/<slug>/; not a Claude Code transcript, not a stray file", async () => {
    expect(await isQoderSession(mainFile, env)).toBe(true);
    expect(await isQoderSession(olderFile, env)).toBe(true);
    expect(await isQoderSession(path.join(folder, "notes.json"), env)).toBe(false);
    expect(await isQoderSession(path.join(folder, SID, "state.json"), env)).toBe(false);
    expect(await isQoderSession(subFile, env)).toBe(false);
    const garbage = path.join(folder, "bad.jsonl");
    fs.writeFileSync(garbage, "not json\n");
    expect(await isQoderSession(garbage, env)).toBe(false);
    const empty = path.join(folder, "empty.jsonl");
    fs.writeFileSync(empty, "");
    expect(await isQoderSession(empty, env)).toBe(false);
    // The same Claude Code-shaped records under Claude Code's folder are Claude Code's, not Qoder's.
    const claudeHome = path.join(tmp, "claude-home");
    const claudeFile = path.join(claudeHome, "projects", qoderProjectSlug(repo), `${SID}.jsonl`);
    fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
    fs.writeFileSync(claudeFile, jsonl([...story(repo), ...titles]));
    expect(await isQoderSession(claudeFile, env)).toBe(false);
    expect(await agentOfFile(mainFile, env)).toBe("qoder");
    expect(await agentOfFile(olderFile, env)).toBe("qoder");
    expect(await agentOfFile(claudeFile, { ...env, CLAUDE_CONFIG_DIR: claudeHome })).toBe("claude-code");
  });

  test("findSessions / loadSession / agentOfFile: qoder only with --agent qoder or auto; the title and prompt come from the transcript", async () => {
    const auto = await findSessions([repo], "auto", env);
    expect(auto.filter((s) => s.agent === "qoder").map((s) => s.id)).toEqual([SID, OLDER]);
    expect((await findSessions([repo], "claude-code", env)).filter((s) => s.agent === "qoder")).toEqual([]);
    const meta: TranscriptMeta = { wantPrompt: true };
    const loaded = await loadSession({ id: SID, file: mainFile, modified: 1, agent: "qoder", cwd: repo }, repo, meta);
    expect(loaded.agent).toBe("qoder");
    expect(loaded.subagents).toBe(1);
    expect(meta.title).toBe("Handle empty arguments");
    // By path alone (no agent): recognized as Qoder's.
    const byPath = await loadSession({ id: SID, file: mainFile, modified: 1 }, repo);
    expect(byPath.agent).toBe("qoder");
    expect(byPath.toolCalls).toBe(17);
  });

  test("nearestSessionFolder: a subfolder of the repo finds the repo's Qoder session; newestSessionFolders names the folder from the transcript's cwd", async () => {
    const sub = path.join(repo, "src");
    fs.mkdirSync(sub, { recursive: true });
    expect(await unguarded(() => nearestSessionFolder(sub, "qoder", env))).toBe(repo);
    const newest = await unguarded(() => newestSessionFolders("qoder", env, 3));
    expect(newest[0]).toMatchObject({ dir: repo, agent: "qoder" });
    expect(await newestQoderFolders(env, 3)).toEqual([{ dir: repo, modified: expect.any(Number) }]);
  });

  test("listSessions / sessionsText: rows carry the Qoder CLI agent and the transcript's title", async () => {
    const list = await unguarded(() => listSessions([repo], { agent: "qoder", limit: 20, env }));
    expect(list.total).toBe(2);
    expect(list.rows.map((r) => r.agent)).toEqual(["qoder", "qoder"]);
    expect(list.rows[0]!.title).toBe("Handle empty arguments");
    expect(list.rows[1]!.title).toBe("Add a test");
    const text = sessionsText(list, "app");
    expect(text).toContain("Qoder CLI");
    expect(text).toContain("Handle empty arguments");
    const none = await unguarded(() => listSessions([path.join(tmp, "elsewhere")], { agent: "qoder", limit: 20, env }));
    expect(sessionsText(none, "elsewhere")).toContain("Codebuff, jcode or Qoder CLI session found for elsewhere");
  });
});
