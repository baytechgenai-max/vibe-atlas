import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, parseClaudeTranscript, recapText, type SessionFile, type TranscriptMeta } from "../src/session-recap.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import {
  findQodercnSessions,
  isQodercnSession,
  loadQodercnSession,
  newestQodercnFolders,
  qodercnConfigDirName,
  qodercnHomeDir,
  qodercnProjectDir,
  qodercnProjectSlug,
} from "../src/qodercn-session.ts";
import { qoderProjectDir, qoderProjectSlug } from "../src/qoder-session.ts";
import { removeTempDir } from "./support/tmp.ts";

// Qoder CLI CN (@qodercn-ai/qoderclicn 1.2.3, published 2026-12-22) is Qoder CLI's program with the CN brand
// table: it keeps Claude Code's transcript format under its own user config folder (~/.qoder-cn):
// <config>/projects/<slug>/<session-id>.jsonl, sub-agents at <session-id>/subagents/agent-<id>.jsonl.
// The fixtures here are hand-written from its npm bundle (bundle/qoderclicn.js); nothing was installed or run.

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

/** One Qoder CLI CN session's story: an edit, reads/searches, a failing test, a new file, a skipped test, a failed edit, tests passing, a force push, PowerShell commands, an outside edit, a CI file, a background run and a call with no result. */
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

/** The title records Qoder CLI CN appends (`recordSummary`, `recordAiTitle`, `recordCustomTitle`). */
const titles = [
  { type: "summary", leafUuid: "a14", summary: "Fixes the rounding in sum()" },
  { type: "ai-title", sessionId: SID, aiTitle: "Fix sum rounding" },
  { type: "custom-title", sessionId: SID, customTitle: "Handle empty arguments" },
];

const jsonl = (records: readonly unknown[]) => records.map((m) => JSON.stringify(m)).join("\n") + "\n";

describe("a Qoder CLI CN transcript onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseClaudeTranscript(jsonl([...story(), ...titles]), ROOT, undefined, { meta });
  session.agent = "qodercn";
  session.id = SID;
  const recap = buildRecap(session, [ROOT]);
  const touch = (n: number) => session.touches[n]!;

  test("the agent is qodercn; every call is counted; the tools map as Claude Code's do (PowerShell is a shell)", () => {
    expect(session.agent).toBe("qodercn");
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
    expect(recap.source).toBe("qodercn");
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

  test("recapText names the Qoder CLI CN session, the force push and the skipped test", () => {
    const out = recapText(recap);
    expect(out).toContain(`Qoder CLI CN session ${SID.slice(0, 8)}`);
    expect(out).toContain("git push --force origin fix  (force push)");
    expect(out).toContain("1 skip added");
    expect(out).toContain("1 edit failed and changed nothing.");
    expect(out).toContain("Edited 3 files in 3 areas");
  });
});

/** Runs `fn` without this process's VIBE_ATLAS_QODERCN_DIR (the preload's guard), so the env given is what counts. */
const unguarded = async <T>(fn: () => Promise<T>): Promise<T> => {
  const saved = process.env.VIBE_ATLAS_QODERCN_DIR;
  delete process.env.VIBE_ATLAS_QODERCN_DIR;
  try {
    return await fn();
  } finally {
    process.env.VIBE_ATLAS_QODERCN_DIR = saved;
  }
};

describe("Qoder CLI CN paths and names, per system", () => {
  test("home: QODERCN_CONFIG_DIR, else QODERCN_CLI_HOME or the home folder, joined with QODERCN_CONFIG_DIR_NAME or .qoder-cn", async () => {
    const P = path.posix;
    await unguarded(async () => {
      expect(qodercnHomeDir({ HOME: "/home/ana" }, "linux")).toBe(P.join("/home/ana", ".qoder-cn"));
      expect(qodercnHomeDir({ HOME: "/home/ana" }, "darwin")).toBe("/home/ana/.qoder-cn");
      expect(qodercnHomeDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32")).toBe("C:\\Users\\Ana\\.qoder-cn");
      expect(qodercnHomeDir({ HOME: "/home/ana", QODERCN_CONFIG_DIR: "/srv/qodercn" }, "linux")).toBe("/srv/qodercn");
      expect(qodercnHomeDir({ HOME: "/home/ana", QODERCN_CLI_HOME: "/opt/qcn" }, "linux")).toBe(P.join("/opt/qcn", ".qoder-cn"));
      expect(qodercnHomeDir({ HOME: "/home/ana", QODERCN_CONFIG_DIR_NAME: "abc" }, "linux")).toBe("/home/ana/abc");
      expect(qodercnHomeDir({ USERPROFILE: "C:\\Users\\Ana", QODERCN_CLI_HOME: "D:\\qcn", QODERCN_CONFIG_DIR_NAME: "cfg" }, "win32")).toBe("D:\\qcn\\cfg");
      // QODERCN_CONFIG_DIR wins over CLI_HOME and the folder name.
      expect(qodercnHomeDir({ HOME: "/home/ana", QODERCN_CONFIG_DIR: "/srv/qodercn", QODERCN_CLI_HOME: "/opt/qcn", QODERCN_CONFIG_DIR_NAME: "abc" }, "linux")).toBe("/srv/qodercn");
      // An empty QODERCN_CONFIG_DIR or QODERCN_CLI_HOME is unset; an empty folder name is the default.
      expect(qodercnHomeDir({ HOME: "/home/ana", QODERCN_CONFIG_DIR: "", QODERCN_CLI_HOME: "" }, "linux")).toBe("/home/ana/.qoder-cn");
      expect(qodercnHomeDir({ HOME: "/home/ana", QODERCN_CONFIG_DIR_NAME: "" }, "linux")).toBe("/home/ana/.qoder-cn");
      // Qoder CLI's variables do not move it: the two builds have separate homes.
      expect(qodercnHomeDir({ HOME: "/home/ana", QODER_CONFIG_DIR: "/srv/qoder", QODER_CLI_HOME: "/opt/qcli", QODER_CONFIG_DIR_NAME: "qcfg" }, "linux")).toBe("/home/ana/.qoder-cn");
      // Paths are NFC-normalized, as the CN bundle's `si()` does (a decomposed accent in QODERCN_CONFIG_DIR or QODERCN_CLI_HOME).
      expect(qodercnHomeDir({ HOME: "/home/ana", QODERCN_CONFIG_DIR: "/srv/e\u0301quipe" }, "linux")).toBe("/srv/\u00e9quipe");
      expect(qodercnHomeDir({ HOME: "/home/ana", QODERCN_CLI_HOME: "/opt/e\u0301quipe" }, "linux")).toBe("/opt/\u00e9quipe/.qoder-cn");
      // A relative QODERCN_CONFIG_DIR is resolved from the current folder; a relative QODERCN_CLI_HOME is joined as given.
      expect(qodercnHomeDir({ HOME: "/home/ana", QODERCN_CONFIG_DIR: "rel/cfg" }, "linux")).toBe(P.resolve("rel/cfg"));
      expect(qodercnHomeDir({ HOME: "/home/ana", QODERCN_CLI_HOME: "rel/base", QODERCN_CONFIG_DIR_NAME: "cfg" }, "linux")).toBe(P.join("rel/base", "cfg"));
    });
    // VIBE_ATLAS_QODERCN_DIR (ours) wins, for tests and unusual installs; it is NFC-normalized too.
    expect(qodercnHomeDir({ HOME: "/home/ana", VIBE_ATLAS_QODERCN_DIR: "/tmp/q" }, "linux")).toBe(path.resolve("/tmp/q"));
    expect(qodercnHomeDir({ HOME: "/home/ana", VIBE_ATLAS_QODERCN_DIR: "/tmp/e\u0301quipe" }, "linux")).toBe(path.resolve("/tmp/\u00e9quipe"));
  });

  test("the folder name: valid names kept (NFC), refused names fall back to .qoder-cn", () => {
    expect(qodercnConfigDirName({})).toBe(".qoder-cn");
    expect(qodercnConfigDirName({ QODERCN_CONFIG_DIR_NAME: "abc" })).toBe("abc");
    expect(qodercnConfigDirName({ QODERCN_CONFIG_DIR_NAME: ".abc" })).toBe(".abc");
    expect(qodercnConfigDirName({ QODERCN_CONFIG_DIR_NAME: "联想配置" })).toBe("联想配置");
    expect(qodercnConfigDirName({ QODERCN_CONFIG_DIR_NAME: "team config" })).toBe("team config");
    expect(qodercnConfigDirName({ QODERCN_CONFIG_DIR_NAME: "e\u0301quipe" })).toBe("équipe");
    for (const bad of [" abc", "abc ", "abc.", ".", "..", "a/b", "a@b", "NUL.txt", "CON", "com1", ".GIT", "Node_Modules", "x".repeat(65)]) {
      expect(qodercnConfigDirName({ QODERCN_CONFIG_DIR_NAME: bad })).toBe(".qoder-cn");
    }
    expect(qodercnConfigDirName({ QODERCN_CONFIG_DIR_NAME: "x".repeat(64) })).toBe("x".repeat(64));
    // Qoder CLI's folder-name variable does not apply to the CN build.
    expect(qodercnConfigDirName({ QODER_CONFIG_DIR_NAME: "abc" })).toBe(".qoder-cn");
  });

  test("project slug: non-alphanumerics to '-', case kept, 200-char cap with a base-36 int32 hash suffix", () => {
    expect(qodercnProjectSlug("/work/app")).toBe("-work-app");
    expect(qodercnProjectSlug("/Users/ana/work/shop")).toBe("-Users-ana-work-shop");
    expect(qodercnProjectSlug("C:\\Users\\Ana\\shop")).toBe("C--Users-Ana-shop");
    const long = "/" + "a".repeat(100) + "/" + "b".repeat(120) + "/app";
    const slug = qodercnProjectSlug(long);
    expect(slug).toBe("-" + "a".repeat(100) + "-" + "b".repeat(98) + "-r2hool");
    expect(slug.length).toBe(207);
    expect(qodercnProjectSlug(long + "x")).not.toBe(slug);
    // 200 characters of the flattened name exactly: no suffix; one more: the first 200, "-", the hash.
    expect(qodercnProjectSlug("/" + "a".repeat(199))).toBe("-" + "a".repeat(199));
    expect(qodercnProjectSlug("/" + "a".repeat(200))).toMatch(/^-[a]{199}-[0-9a-z]+$/);
    expect(qodercnProjectSlug("/" + "a".repeat(201))).toMatch(/^-[a]{199}-[0-9a-z]+$/);
    expect(qodercnProjectSlug("/" + "a".repeat(200))).not.toBe(qodercnProjectSlug("/" + "a".repeat(201)));
    expect(qodercnProjectDir("/home/ana/.qoder-cn", "/work/app")).toBe(path.join("/home/ana/.qoder-cn", "projects", "-work-app"));
    // The CN build is the same program: its project folder name is Qoder CLI's, character for character.
    expect(qodercnProjectSlug(long)).toBe(qoderProjectSlug(long));
    expect(qoderProjectDir("/home/ana/.qoder", "/work/app")).toBe(path.join("/home/ana/.qoder", "projects", qodercnProjectSlug("/work/app")));
  });

  test("--agent qodercn is accepted; the unknown-agent message names it; setup --write qodercn parses", () => {
    expect(parseArgs(["recap", "--agent", "qodercn"], {})).toMatchObject({ agent: "qodercn" });
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/codebuff, jcode, qoder, qodercn, droid or devin/);
    expect(parseArgs(["setup", "--write", "qodercn"], {})).toMatchObject({ setupWrite: { action: "write", agent: "qodercn" } });
    expect(parseArgs(["setup", "--remove", "qodercn"], {})).toMatchObject({ setupWrite: { action: "remove", agent: "qodercn" } });
  });
});

describe("Qoder CLI CN sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-qodercn-")));
  const repo = path.join(tmp, "work", "app");
  const home = path.join(tmp, "qodercn-home");
  fs.mkdirSync(repo, { recursive: true });
  const env = { VIBE_ATLAS_QODERCN_DIR: home };
  // loadSession by path reads this process's env (agentOfFile): point the preload's guard at this scratch home.
  const savedGuard = process.env.VIBE_ATLAS_QODERCN_DIR;
  beforeAll(() => {
    process.env.VIBE_ATLAS_QODERCN_DIR = home;
  });
  afterAll(() => {
    process.env.VIBE_ATLAS_QODERCN_DIR = savedGuard;
    removeTempDir(tmp);
  });
  const folder = path.join(home, "projects", qodercnProjectSlug(repo));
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

  test("findQodercnSessions lists the project's .jsonl files newest first; a folder with no sessions is empty", async () => {
    const found = await findQodercnSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([SID, OLDER]);
    expect(found[0]).toMatchObject({ agent: "qodercn", cwd: repo });
    expect(await findQodercnSessions([path.join(tmp, "elsewhere")], env)).toEqual([]);
  });

  test("loadQodercnSession reads the transcript and its sub-agent (subagents/agent-<id>.jsonl) through Claude Code's parser", async () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const loaded = await loadQodercnSession({ id: SID, file: mainFile, modified: 1, agent: "qodercn", cwd: repo }, repo, meta);
    expect(loaded.agent).toBe("qodercn");
    expect(loaded.id).toBe(SID);
    expect(loaded.subagents).toBe(1);
    expect(loaded.toolCalls).toBe(17);
    expect(meta.title).toBe("Handle empty arguments");
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
  });

  test("isQodercnSession: a transcript under <home>/projects/<slug>/; not a Claude Code transcript, not a stray file", async () => {
    expect(await isQodercnSession(mainFile, env)).toBe(true);
    expect(await isQodercnSession(olderFile, env)).toBe(true);
    expect(await isQodercnSession(path.join(folder, "notes.json"), env)).toBe(false);
    expect(await isQodercnSession(path.join(folder, SID, "state.json"), env)).toBe(false);
    expect(await isQodercnSession(subFile, env)).toBe(false);
    const garbage = path.join(folder, "bad.jsonl");
    fs.writeFileSync(garbage, "not json\n");
    expect(await isQodercnSession(garbage, env)).toBe(false);
    const empty = path.join(folder, "empty.jsonl");
    fs.writeFileSync(empty, "");
    expect(await isQodercnSession(empty, env)).toBe(false);
    // The same Claude Code-shaped records under Claude Code's folder are Claude Code's, not Qoder CLI CN's.
    const claudeHome = path.join(tmp, "claude-home");
    const claudeFile = path.join(claudeHome, "projects", qodercnProjectSlug(repo), `${SID}.jsonl`);
    fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
    fs.writeFileSync(claudeFile, jsonl([...story(repo), ...titles]));
    expect(await isQodercnSession(claudeFile, env)).toBe(false);
    expect(await agentOfFile(mainFile, env)).toBe("qodercn");
    expect(await agentOfFile(olderFile, env)).toBe("qodercn");
    expect(await agentOfFile(claudeFile, { ...env, CLAUDE_CONFIG_DIR: claudeHome })).toBe("claude-code");
    // A Qoder CLI session (under ~/.qoder/projects) is Qoder CLI's, not Qoder CLI CN's; the two homes are separate.
    const qoderHome = path.join(tmp, "qoder-home");
    const qoderFile = path.join(qoderHome, "projects", qoderProjectSlug(repo), `${SID}.jsonl`);
    fs.mkdirSync(path.dirname(qoderFile), { recursive: true });
    fs.writeFileSync(qoderFile, jsonl([...story(repo), ...titles]));
    expect(await agentOfFile(qoderFile, { VIBE_ATLAS_QODER_DIR: qoderHome, VIBE_ATLAS_QODERCN_DIR: home })).toBe("qoder");
    expect(await agentOfFile(mainFile, { VIBE_ATLAS_QODER_DIR: qoderHome, VIBE_ATLAS_QODERCN_DIR: home })).toBe("qodercn");
  });

  test("findSessions / loadSession / agentOfFile: qodercn only with --agent qodercn or auto; the title and prompt come from the transcript", async () => {
    const auto = await findSessions([repo], "auto", env);
    expect(auto.filter((s) => s.agent === "qodercn").map((s) => s.id)).toEqual([SID, OLDER]);
    expect((await findSessions([repo], "claude-code", env)).filter((s) => s.agent === "qodercn")).toEqual([]);
    expect((await findSessions([repo], "qoder", env)).filter((s) => s.agent === "qodercn")).toEqual([]);
    const meta: TranscriptMeta = { wantPrompt: true };
    const loaded = await loadSession({ id: SID, file: mainFile, modified: 1, agent: "qodercn", cwd: repo }, repo, meta);
    expect(loaded.agent).toBe("qodercn");
    expect(loaded.subagents).toBe(1);
    expect(meta.title).toBe("Handle empty arguments");
    // By path alone (no agent): recognized as Qoder CLI CN's.
    const byPath = await loadSession({ id: SID, file: mainFile, modified: 1 }, repo);
    expect(byPath.agent).toBe("qodercn");
    expect(byPath.toolCalls).toBe(17);
  });

  test("nearestSessionFolder: a subfolder of the repo finds the repo's Qoder CLI CN session; newestSessionFolders names the folder from the transcript's cwd", async () => {
    const sub = path.join(repo, "src");
    fs.mkdirSync(sub, { recursive: true });
    expect(await unguarded(() => nearestSessionFolder(sub, "qodercn", env))).toBe(repo);
    const newest = await unguarded(() => newestSessionFolders("qodercn", env, 3));
    expect(newest[0]).toMatchObject({ dir: repo, agent: "qodercn" });
    expect(await newestQodercnFolders(env, 3)).toEqual([{ dir: repo, modified: expect.any(Number) }]);
  });

  test("listSessions / sessionsText: rows carry the Qoder CLI CN agent and the transcript's title", async () => {
    const list = await unguarded(() => listSessions([repo], { agent: "qodercn", limit: 20, env }));
    expect(list.total).toBe(2);
    expect(list.rows.map((r) => r.agent)).toEqual(["qodercn", "qodercn"]);
    expect(list.rows[0]!.title).toBe("Handle empty arguments");
    expect(list.rows[1]!.title).toBe("Add a test");
    const text = sessionsText(list, "app");
    expect(text).toContain("Qoder CLI CN");
    expect(text).toContain("Handle empty arguments");
    const none = await unguarded(() => listSessions([path.join(tmp, "elsewhere")], { agent: "qodercn", limit: 20, env }));
    expect(sessionsText(none, "elsewhere")).toContain("Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session found for elsewhere");
  });
});

// Qoder CLI CN's transcript writer (the same as Qoder CLI 1.2.3) opens a resumed, forked or relocated transcript with
// cached metadata records (no `uuid`), allows a record up to 8 MB, and skips a torn line (a crash mid-write) rather
// than failing the session.
describe("Qoder CLI CN transcript edges: metadata-first files, long first records, torn lines", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-qodercn-edges-")));
  const repo = path.join(tmp, "work", "app");
  const home = path.join(tmp, "qodercn-home");
  const env = { VIBE_ATLAS_QODERCN_DIR: home };
  const folder = path.join(home, "projects", qodercnProjectSlug(repo));
  fs.mkdirSync(folder, { recursive: true });
  const savedGuard = process.env.VIBE_ATLAS_QODERCN_DIR;
  beforeAll(() => {
    process.env.VIBE_ATLAS_QODERCN_DIR = home;
  });
  afterAll(() => {
    process.env.VIBE_ATLAS_QODERCN_DIR = savedGuard;
    removeTempDir(tmp);
  });
  const ids = (s: SessionFile[]) => s.map((f) => f.id);
  const msg = (uuid: string, seconds: number, content: unknown, type: "user" | "assistant", sid: string) => {
    const base = { uuid, parentUuid: null, sessionId: sid, cwd: repo, timestamp: at(seconds), version: "1.2.3", userType: "external", isSidechain: false, type };
    return type === "assistant"
      ? { ...base, message: { id: `msg_${uuid}`, type: "message", role: "assistant", model: "qoder-pro", stop_reason: "tool_use", content } }
      : { ...base, message: { role: "user", content } };
  };
  const prompt = (uuid: string, text: string, seconds: number, sid: string) => msg(uuid, seconds, text, "user", sid);
  const call = (uuid: string, id: string, name: string, input: Args, seconds: number, sid: string) => msg(uuid, seconds, [use(id, name, input)], "assistant", sid);
  const result = (uuid: string, id: string, seconds: number, sid: string, extra: Args = {}) => ({ ...msg(uuid, seconds, [{ type: "tool_result", tool_use_id: id, content: "ok" }], "user", sid), ...extra });

  // 1. A file that opens with the cached metadata records (no uuid).
  const META = "6a1b2c3d-4e5f-4a7b-8c9d-0e1f2a3b4c5d";
  const metaFirst = jsonl([
    { type: "custom-title", sessionId: META, customTitle: "Resumed after relocate" },
    { type: "workspace-directories", sessionId: META, directories: [repo, path.join(tmp, "extra")] },
    { type: "runtime-config", sessionId: META, timestamp: T0, model: "qoder-pro" },
    { type: "mode", sessionId: META, mode: "normal" },
    { type: "tag", sessionId: META, tag: "release" },
    { type: "relocated", sessionId: META, relocatedCwd: repo },
    { type: "worktree-state", sessionId: META, worktreeSession: null },
    { type: "token-stats", sessionId: META, promptTokenCount: 1200, timestamp: T0 },
    { type: "content-replacement", sessionId: META, replacements: [] },
    { type: "file-history-snapshot", messageId: "mu1", snapshot: { trackedFileBackups: {} }, isSnapshotUpdate: false },
    { type: "active-leaf", sessionId: META, leafUuid: "ma1", explicit: false, timestamp: T0 },
    { type: "last-prompt", sessionId: META, lastPrompt: "Fix the rounding" },
    prompt("mu1", "Fix the rounding", 0, META),
    call("ma1", "mc1", "Read", { file_path: path.join(repo, "src/sum.ts") }, 1, META),
    result("mr1", "mc1", 2, META),
  ]);
  fs.writeFileSync(path.join(folder, `${META}.jsonl`), metaFirst);
  // 2. A file that opens with a `summary` record (no uuid either).
  const SUM = "7b2c3d4e-5f6a-4b8c-9d0e-1f2a3b4c5d6e";
  fs.writeFileSync(
    path.join(folder, `${SUM}.jsonl`),
    jsonl([
      { type: "summary", leafUuid: "su2", summary: "Summary first" },
      prompt("su1", "Add a test", -600, SUM),
      call("sa1", "sc1", "Read", { file_path: path.join(repo, "README.md") }, -599, SUM),
      result("sr1", "sc1", -598, SUM),
    ]),
  );
  // 3. A first user record over 64 KB (a large pasted prompt).
  const BIG = "8c3d4e5f-6a7b-4c9d-8e1f-2a3b4c5d6e7f";
  fs.writeFileSync(
    path.join(folder, `${BIG}.jsonl`),
    jsonl([
      prompt("bu1", "x".repeat(150_000), -1200, BIG),
      call("ba1", "bc1", "Read", { file_path: path.join(repo, "README.md") }, -1199, BIG),
      result("br1", "bc1", -1198, BIG),
    ]),
  );
  // 4. A torn first line (crash mid-write) before the real records.
  const TORN = "9d4e5f6a-7b8c-4d0e-9f2a-3b4c5d6e7f8a";
  fs.writeFileSync(
    path.join(folder, `${TORN}.jsonl`),
    `{"type":"user","uuid":"torn","sessionId":"${TORN}","message":{"role":"user","con` + "\n" + jsonl([prompt("tu1", "Continue", -1800, TORN), call("ta1", "tc1", "Read", { file_path: path.join(repo, "README.md") }, -1799, TORN), result("tr1", "tc1", -1798, TORN)]),
  );

  test("a metadata-first transcript (no uuid on its first lines) is listed, recognized and read", async () => {
    const found = await findQodercnSessions([repo], env);
    expect(ids(found).sort()).toEqual([META, SUM, BIG, TORN].sort());
    const metaFile = path.join(folder, `${META}.jsonl`);
    expect(await isQodercnSession(metaFile, env)).toBe(true);
    expect(await agentOfFile(metaFile, env)).toBe("qodercn");
    const meta: TranscriptMeta = { wantPrompt: true };
    const loaded = await loadQodercnSession({ id: META, file: metaFile, modified: 1, agent: "qodercn", cwd: repo }, repo, meta);
    expect(loaded.agent).toBe("qodercn");
    expect(loaded.toolCalls).toBe(1);
    expect(meta.title).toBe("Resumed after relocate");
    expect(meta.prompt).toBe("Fix the rounding");
  });

  test("a transcript opening with a summary record is listed and read", async () => {
    const sumFile = path.join(folder, `${SUM}.jsonl`);
    expect(await isQodercnSession(sumFile, env)).toBe(true);
    const meta: TranscriptMeta = {};
    const loaded = await loadQodercnSession({ id: SUM, file: sumFile, modified: 1, agent: "qodercn", cwd: repo }, repo, meta);
    expect(loaded.toolCalls).toBe(1);
    expect(meta.title).toBe("Summary first");
  });

  test("a first record over 64 KB (a large pasted prompt) does not hide the session", async () => {
    const bigFile = path.join(folder, `${BIG}.jsonl`);
    expect(await isQodercnSession(bigFile, env)).toBe(true);
    const loaded = await loadQodercnSession({ id: BIG, file: bigFile, modified: 1, agent: "qodercn", cwd: repo }, repo);
    expect(loaded.toolCalls).toBe(1);
  });

  test("a torn first line is skipped, not fatal: the session is still listed and read", async () => {
    const tornFile = path.join(folder, `${TORN}.jsonl`);
    expect(await isQodercnSession(tornFile, env)).toBe(true);
    const loaded = await loadQodercnSession({ id: TORN, file: tornFile, modified: 1, agent: "qodercn", cwd: repo }, repo);
    expect(loaded.toolCalls).toBe(1);
  });

  test("a file with no message record (only metadata, or a foreign JSONL) is not a session", async () => {
    const onlyMeta = path.join(folder, "only-meta.jsonl");
    fs.writeFileSync(onlyMeta, jsonl([{ type: "custom-title", sessionId: "only-meta", customTitle: "Empty" }]));
    expect(await isQodercnSession(onlyMeta, env)).toBe(false);
    const foreign = path.join(folder, "foreign.jsonl");
    fs.writeFileSync(foreign, jsonl([{ type: "user", uuid: "f1", timestamp: at(0), message: { role: "user", content: "hi" }, sessionId: "f" }, { hello: "world" }]));
    // A Claude Code-shaped record under the CN folder is Qoder CLI CN's (the folder is the only tell), so a
    // foreign record *after* one is still a session; a file of only foreign records is not.
    expect(await isQodercnSession(foreign, env)).toBe(true);
    const noRecords = path.join(folder, "no-records.jsonl");
    fs.writeFileSync(noRecords, jsonl([{ hello: "world" }, { foo: 1 }]));
    expect(await isQodercnSession(noRecords, env)).toBe(false);
  });
});

describe("Qoder CLI CN shell results: PowerShell exit codes and non-file tools", () => {
  const ROOT2 = path.resolve(path.sep, "work", "qodercn-shell");
  const SID2 = "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
  const rec = (uuid: string, type: "user" | "assistant", content: unknown, extra: Args = {}, seconds = 0) => {
    const base = { uuid, parentUuid: null, sessionId: SID2, cwd: ROOT2, timestamp: at(seconds), version: "1.2.3", userType: "external", isSidechain: false, ...extra };
    return type === "assistant"
      ? { ...base, type, message: { id: `msg_${uuid}`, type: "message", role: "assistant", model: "qoder-pro", stop_reason: "tool_use", content } }
      : { ...base, type, message: { role: "user", content } };
  };
  const long = Array.from({ length: 120 }, (_, i) => `compiling module ${i} ................ ok`).join("\n");
  const records = [
    rec("q1", "user", "Build it and run the tests", {}, 0),
    // PowerShell: failed, long stdout, "Exit code 2" at the END of the result text; the number is also in toolUseResult.
    rec("qa1", "assistant", [use("pc1", "PowerShell", { command: "npm run build" })], {}, 1),
    rec(
      "qr1",
      "user",
      [{ type: "tool_result", tool_use_id: "pc1", is_error: true, content: `stdout:\n${long}\nstderr:\n(empty)\nExit code 2` }],
      { toolUseResult: { stdout: long, stderr: "", interrupted: false, exitCode: 2, isError: true } },
      2,
    ),
    // PowerShell: interrupted by a signal with exit code 0 reported in toolUseResult: not a passing test run.
    rec("qa2", "assistant", [use("pc2", "PowerShell", { command: "npm test" })], {}, 3),
    rec(
      "qr2",
      "user",
      [{ type: "tool_result", tool_use_id: "pc2", is_error: true, content: "stdout:\n(empty)\nstderr:\n(empty)\nSignal: SIGTERM" }],
      { toolUseResult: { stdout: "", stderr: "", interrupted: true, exitCode: 0, isError: true } },
      4,
    ),
    // Bash (the CN build's Bash result also carries a numeric exitCode): failing test, short output.
    rec("qa3", "assistant", [use("bc1", "Bash", { command: "npm test" })], {}, 5),
    rec(
      "qr3",
      "user",
      [{ type: "tool_result", tool_use_id: "bc1", is_error: true, content: "Exit code 1\nFAIL tests/sum.test.ts\nTests: 1 failed, 2 passed" }],
      { toolUseResult: { stdout: "FAIL tests/sum.test.ts\nTests: 1 failed, 2 passed", stderr: "", interrupted: false, exitCode: 1 } },
      6,
    ),
    // Tools with no file or command: counted as calls, never touches; the AskUserQuestion answer is not the prompt.
    rec("qa4", "assistant", [use("t1", "TodoWrite", { todos: [{ content: "Fix sum", status: "in_progress", activeForm: "Fixing sum" }] }), use("t2", "TaskCreate", { subject: "Fix sum", description: "rounding", activeForm: "Fixing" })], {}, 7),
    rec("qr4", "user", [{ type: "tool_result", tool_use_id: "t1", content: "Todos have been modified successfully." }, { type: "tool_result", tool_use_id: "t2", content: "Task #1 created successfully: Fix sum" }], {}, 8),
    rec("qa5", "assistant", [use("t3", "AskUserQuestion", { questions: [{ question: "Which test runner?", header: "Runner", options: [{ label: "bun", description: "bun test" }], multiSelect: false }] })], {}, 9),
    rec("qr5", "user", [{ type: "tool_result", tool_use_id: "t3", content: 'User has answered your questions: "Which test runner?"="bun".' }], {}, 10),
    rec("qa6", "assistant", [use("t4", "Agent", { description: "Explore", prompt: "Find the tests", subagent_type: "Explore" }), use("t5", "SendMessage", { to: "agent-1", message: "done?" })], {}, 11),
    rec("qr6", "user", [{ type: "tool_result", tool_use_id: "t4", content: "Done" }, { type: "tool_result", tool_use_id: "t5", content: "sent" }], {}, 12),
    rec("q2", "user", "Thanks!", {}, 13),
  ];
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseClaudeTranscript(jsonl(records), ROOT2, undefined, { meta });
  session.agent = "qodercn";
  const recap = buildRecap(session, [ROOT2]);
  const runs = session.touches.filter((t) => t.kind === "run");

  test("a failed PowerShell run with long output keeps its exit code from toolUseResult: a failed build, not a vanished check", () => {
    expect(runs.map((t) => [t.tool, t.command, t.exit, t.failed, t.notRun])).toEqual([
      ["PowerShell", "npm run build", 2, true, undefined],
      ["PowerShell", "npm test", undefined, true, true],
      ["Bash", "npm test", 1, true, undefined],
    ]);
    expect(recap.checks.map((c) => `${c.kind}:${c.outcome}:${c.why}`)).toEqual(["build:fail:exit code 2", "test:fail:the test runner's summary"]);
  });

  test("TodoWrite, TaskCreate, AskUserQuestion, Agent and SendMessage are counted, never touches; the answer is not the first prompt", () => {
    expect(session.toolCalls).toBe(8);
    expect(session.touches.length).toBe(3);
    expect(meta.prompt).toBe("Build it and run the tests");
  });
});

describe("Qoder CLI CN sub-agent PowerShell results (no toolUseResult)", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-qodercn-subps-")));
  const repo = path.join(tmp, "work", "app");
  const home = path.join(tmp, "qodercn-home");
  const folder = path.join(home, "projects", qodercnProjectSlug(repo));
  const SID = "b2c3d4e5-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
  fs.mkdirSync(path.join(folder, SID, "subagents"), { recursive: true });
  const base = (uuid: string, seconds: number, extra: Args = {}) => ({ uuid, parentUuid: null, sessionId: SID, cwd: repo, timestamp: at(seconds), version: "1.2.3", userType: "external", isSidechain: false, ...extra });
  const main = [
    { ...base("u1", 0), type: "user", message: { role: "user", content: "Build the app" } },
    { ...base("a1", 1), type: "assistant", message: { id: "m1", type: "message", role: "assistant", model: "qoder-pro", stop_reason: "tool_use", content: [use("c1", "Read", { file_path: path.join(repo, "package.json") })] } },
    { ...base("r1", 2), type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "{}" }] } },
  ];
  fs.writeFileSync(path.join(folder, `${SID}.jsonl`), jsonl(main));
  // Sub-agent transcripts carry no toolUseResult: the exit code is only in the result text, at the end.
  const long = Array.from({ length: 120 }, (_, i) => `compiling module ${i} ................ ok`).join("\n");
  const sub = [
    { ...base("s1", 3, { isSidechain: true, agentId: "sub1" }), type: "assistant", message: { id: "m2", type: "message", role: "assistant", model: "qoder-pro", stop_reason: "tool_use", content: [use("sc1", "PowerShell", { command: "npm run build" })] } },
    { ...base("s2", 4, { isSidechain: true, agentId: "sub1" }), type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "sc1", is_error: true, content: `stdout:\n${long}\nstderr:\n(empty)\nExit code 2` }] } },
  ];
  fs.writeFileSync(path.join(folder, SID, "subagents", "agent-sub1.jsonl"), jsonl(sub));
  afterAll(() => removeTempDir(tmp));

  test("a sub-agent's failed PowerShell run with long output is a failed build with exit code 2", async () => {
    const loaded = await loadQodercnSession({ id: SID, file: path.join(folder, `${SID}.jsonl`), modified: 1, agent: "qodercn", cwd: repo }, repo);
    const recap = buildRecap(loaded, [repo]);
    const run = loaded.touches.find((t) => t.kind === "run")!;
    expect([run.tool, run.command, run.exit, run.failed, run.notRun]).toEqual(["PowerShell", "npm run build", 2, true, undefined]);
    expect(recap.checks.map((c) => `${c.kind}:${c.outcome}:${c.why}`)).toEqual(["build:fail:exit code 2"]);
  });
});

// The CN build's working folder is `realpathSync(...).normalize("NFC")`, so the project slug is taken from the NFC
// spelling and a decomposed folder is the same project; the CLI's listing only takes session files named
// `[A-Za-z0-9][A-Za-z0-9._-]*` without `..`, and its reader skips record kinds it does not know.
describe("Qoder CLI CN path and listing edges: NFC slugs, session file names, newer record kinds", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-qodercn-nfc-")));
  const home = path.join(tmp, "jos\u00e9", ".qoder-cn");
  const homeNfd = path.join(tmp, "jose\u0301", ".qoder-cn");
  const repo = path.join(tmp, "work", "Caf\u00e9");
  const repoNfd = path.join(tmp, "work", "Cafe\u0301");
  const SID = "c3d4e5f6-7a8b-4c9d-8e0f-1a2b3c4d5e6f";
  const NEWER = "d4e5f6a7-8b9c-4d0e-9f1a-2b3c4d5e6f7a";
  fs.mkdirSync(repo, { recursive: true });
  const folder = path.join(home, "projects", qodercnProjectSlug(repo));
  fs.mkdirSync(folder, { recursive: true });
  const msg = (uuid: string, sid: string) => JSON.stringify({ uuid, parentUuid: null, sessionId: sid, cwd: repo, timestamp: at(0), version: "1.2.3", userType: "external", isSidechain: false, type: "user", message: { role: "user", content: "hi" } });
  fs.writeFileSync(path.join(folder, `${SID}.jsonl`), msg("u1", SID) + "\n");
  // A newer CLI's record kind first: the bundle's reader skips unknown kinds; the session still reads.
  fs.writeFileSync(path.join(folder, `${NEWER}.jsonl`), jsonl([{ type: "future-metadata", sessionId: NEWER, x: 1 }, JSON.parse(msg("u2", NEWER))]));
  // Names the CLI's listing refuses, and one it keeps.
  for (const name of [".hidden", "bad name", "a..b"]) fs.writeFileSync(path.join(folder, `${name}.jsonl`), msg("u3", name));
  fs.writeFileSync(path.join(folder, "notes.jsonl"), msg("u4", "notes"));
  const envHome = { HOME: path.join(tmp, "jose\u0301") };
  afterAll(() => removeTempDir(tmp));

  test("the project slug is the CLI's: taken from the NFC spelling, so a decomposed folder maps to the same folder", () => {
    expect(qodercnProjectSlug("/work/Caf\u00e9")).toBe("-work-Caf-");
    expect(qodercnProjectSlug("/work/Cafe\u0301")).toBe("-work-Caf-");
    const long = "/" + "a".repeat(150) + "/Caf\u00e9/" + "b".repeat(60);
    expect(qodercnProjectSlug(long.normalize("NFD"))).toBe(qodercnProjectSlug(long));
  });

  test("findQodercnSessions finds the session from the NFC or the decomposed spelling of the folder, and from an NFC or decomposed home", async () => {
    const env = { VIBE_ATLAS_QODERCN_DIR: home };
    expect((await findQodercnSessions([repo], env)).map((s) => s.id).sort()).toEqual([SID, NEWER, "notes"].sort());
    expect((await findQodercnSessions([repoNfd], env)).map((s) => s.id).sort()).toEqual([SID, NEWER, "notes"].sort());
    // HOME as the OS spells it (decomposed) is NFC-normalized like the CN bundle's si(): the session is still found.
    expect((await unguarded(() => findQodercnSessions([repo], envHome))).map((s) => s.id).sort()).toEqual([SID, NEWER, "notes"].sort());
    // VIBE_ATLAS_QODERCN_DIR given decomposed points at the same home.
    expect((await unguarded(() => findQodercnSessions([repo], { VIBE_ATLAS_QODERCN_DIR: homeNfd }))).map((s) => s.id).sort()).toEqual([SID, NEWER, "notes"].sort());
    // QODERCN_CONFIG_DIR_NAME moves the home too (the CN build uses the name as its user config folder).
    expect((await unguarded(() => findQodercnSessions([repo], { HOME: path.join(tmp, "jose\u0301"), QODERCN_CONFIG_DIR_NAME: ".qoder-cn" }))).map((s) => s.id).sort()).toEqual([SID, NEWER, "notes"].sort());
  });

  test("isQodercnSession compares paths NFC-normalized: a decomposed spelling of the same file is Qoder CLI CN's", async () => {
    const file = path.join(folder, `${SID}.jsonl`);
    expect(await isQodercnSession(file, { VIBE_ATLAS_QODERCN_DIR: home })).toBe(true);
    expect(await unguarded(() => isQodercnSession(file, { VIBE_ATLAS_QODERCN_DIR: homeNfd }))).toBe(true);
    expect(await unguarded(() => isQodercnSession(file, envHome))).toBe(true);
    // On a file system that treats the two spellings as one file (macOS), the decomposed path is the same file.
    if (fs.existsSync(file.normalize("NFD"))) {
      expect(await unguarded(() => isQodercnSession(file.normalize("NFD"), envHome))).toBe(true);
      expect(await unguarded(() => agentOfFile(file.normalize("NFD"), envHome))).toBe("qodercn");
    }
    expect(await unguarded(() => agentOfFile(file, envHome))).toBe("qodercn");
  });

  test("the CLI's listing takes only session-named .jsonl files (no leading dot, no space, no '..')", async () => {
    const env = { VIBE_ATLAS_QODERCN_DIR: home };
    for (const name of [".hidden", "bad name", "a..b"]) {
      expect(await isQodercnSession(path.join(folder, `${name}.jsonl`), env)).toBe(false);
    }
    expect(await isQodercnSession(path.join(folder, "notes.jsonl"), env)).toBe(true);
  });

  test("a record kind the CLI's reader does not know at the front is skipped, not fatal", async () => {
    const env = { VIBE_ATLAS_QODERCN_DIR: home };
    const file = path.join(folder, `${NEWER}.jsonl`);
    expect(await isQodercnSession(file, env)).toBe(true);
    expect(await agentOfFile(file, env)).toBe("qodercn");
    // A JSONL of records with no `type` at all is still no session.
    const plain = path.join(folder, "plain.jsonl");
    fs.writeFileSync(plain, jsonl([{ hello: "world" }, { foo: 1 }]));
    expect(await isQodercnSession(plain, env)).toBe(false);
  });
});

// The CN build's PowerShell result text is `stdout:\n…\nstderr:\n…\nExit code N` — the code is at the END, after the
// output (which can itself quote an exit code), and the CLI adds footer lines after it (`Signal: X`,
// `[Command was interrupted]`, `Full output (…) saved to: …`). A user entry holding parallel tool results carries
// `toolUseResult` as an array in block order: each block reads its own.
describe("Qoder CLI CN shell results: PowerShell tail footers and parallel tool results (toolUseResult array)", () => {
  const ROOT3 = path.resolve(path.sep, "work", "qodercn-shell2");
  const SID3 = "e5f6a7b8-9c0d-4e1f-8a2b-3c4d5e6f7a8b";
  const long = Array.from({ length: 80 }, (_, i) => `compiling module ${i} ................ ok`).join("\n");
  const rec = (uuid: string, type: "user" | "assistant", content: unknown, extra: Args = {}, seconds = 0) => {
    const base = { uuid, parentUuid: null, sessionId: SID3, cwd: ROOT3, timestamp: at(seconds), version: "1.2.3", userType: "external", isSidechain: false, ...extra };
    return type === "assistant"
      ? { ...base, type, message: { id: `msg_${uuid}`, type: "message", role: "assistant", model: "qoder-pro", stop_reason: "tool_use", content } }
      : { ...base, type, message: { role: "user", content } };
  };
  const ps = (uuid: string, id: string, content: string, seconds: number, extra: Args = {}) =>
    rec(uuid, "user", [{ type: "tool_result", tool_use_id: id, is_error: true, content }], extra, seconds);
  const records = [
    rec("u1", "user", "Build it", {}, 0),
    // A sub-agent's text (no toolUseResult): stdout quotes "Exit code 3", the real code at the end is 2.
    rec("a1", "assistant", [use("p1", "PowerShell", { command: "npm run build" })], {}, 1),
    ps("r1", "p1", `stdout:\nExit code 3\n${long}\nstderr:\n(empty)\nExit code 2`, 2),
    // The code followed by the CLI's footer lines: Signal, interrupted, saved output.
    rec("a2", "assistant", [use("p2", "PowerShell", { command: "npm run build" })], {}, 3),
    ps("r2", "p2", `stdout:\n${long}\nstderr:\n(empty)\nExit code 2\nSignal: SIGTERM`, 4),
    rec("a3", "assistant", [use("p3", "PowerShell", { command: "npm run build" })], {}, 5),
    ps("r3", "p3", `stdout:\n${long}\nstderr:\n(empty)\nExit code 2\n[Command was interrupted]`, 6),
    rec("a4", "assistant", [use("p4", "PowerShell", { command: "npm run build" })], {}, 7),
    ps("r4", "p4", `stdout:\n${long}\nstderr:\n(empty)\nExit code 2\nFull output (1.2 MB) saved to: /tmp/qodercn/output.txt`, 8),
    // Killed by a signal only: stdout ends with a line that reads like an exit code, but there is none.
    rec("a5", "assistant", [use("p5", "PowerShell", { command: "npm run build" })], {}, 9),
    ps("r5", "p5", `stdout:\n${long}\nExit code 3\nstderr:\n(empty)\nSignal: SIGKILL`, 10),
    // Parallel calls in one assistant message: one user entry, two tool_result blocks, toolUseResult an array.
    rec("a6", "assistant", [use("p6", "PowerShell", { command: "npm run build" }), use("g6", "Grep", { pattern: "sum", path: ROOT3 }), use("e6", "Edit", { file_path: path.join(ROOT3, "src/sum.ts"), old_string: "a", new_string: "b" })], {}, 11),
    rec(
      "r6",
      "user",
      [
        { type: "tool_result", tool_use_id: "p6", is_error: true, content: `stdout:\n${long}\nstderr:\n(empty)\nExit code 2` },
        { type: "tool_result", tool_use_id: "g6", content: "src/sum.ts:1:function sum" },
        { type: "tool_result", tool_use_id: "e6", content: "The file src/sum.ts has been updated." },
      ],
      {
        toolUseResult: [
          { stdout: long, stderr: "", interrupted: false, exitCode: 2, isError: true },
          { filenames: ["src/sum.ts", "tests/sum.test.ts"] },
          { type: "update", filePath: path.join(ROOT3, "src/sum.ts"), oldString: "a", newString: "b", originalFile: "a", structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 3, lines: ["-a", "+b", "+c", "+d"] }] },
        ],
      },
      12,
    ),
  ];
  const session = parseClaudeTranscript(jsonl(records), ROOT3);
  session.agent = "qodercn";
  const runs = session.touches.filter((t) => t.kind === "run");

  test("PowerShell reads the exit code at the end, past the CLI's footer lines, not an exit code quoted in the output", () => {
    expect(runs.map((t) => [t.command, t.exit, t.failed, t.notRun])).toEqual([
      ["npm run build", 2, true, undefined],
      ["npm run build", 2, true, undefined],
      ["npm run build", 2, true, undefined],
      ["npm run build", 2, true, undefined],
      ["npm run build", undefined, true, true],
      ["npm run build", 2, true, undefined],
    ]);
  });

  test("parallel tool results: each block reads its own toolUseResult (PowerShell exit code, Grep files, Edit patch)", () => {
    const grep = session.touches.find((t) => t.tool === "Grep")!;
    expect(grep.listed).toBe(true);
    expect(grep.paths.map((p) => path.relative(ROOT3, p).split(path.sep).join("/"))).toEqual(["src/sum.ts", "tests/sum.test.ts"]);
    const edit = session.touches.find((t) => t.tool === "Edit")!;
    expect([edit.added, edit.removed]).toEqual([3, 1]);
  });
});
