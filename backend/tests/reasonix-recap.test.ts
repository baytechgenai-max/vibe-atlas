import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import {
  findReasonixSessions,
  isReasonixSession,
  isReasonixTranscriptName,
  isReasonixUserAuthoredTurn,
  isSyntheticReasonixUserText,
  loadReasonixSession,
  newestReasonixFolders,
  parseReasonixSession,
  reasonixActivity,
  reasonixGlobalSessionDir,
  reasonixHomeDir,
  reasonixProjectSessionDir,
  reasonixStateDir,
  reasonixUserMessageText,
  reasonixWorkspaceSlug,
  REASONIX_CANCELLED,
  REASONIX_NO_RESULT,
} from "../src/reasonix-session.ts";
import { removeTempDir } from "./support/tmp.ts";

// DeepSeek Reasonix (github.com/esengine/DeepSeek-Reasonix, tag studio-v2.61.0 = v2.61.0, commit cd20bb5) writes a
// provider.Message per line in <state>/projects/<slug>/sessions/<UTC timestamp>-<model>.jsonl, a native event log
// <stem>.events.jsonl (replace/append records; 1.x's schema 2 DAG read-only) and a <name>.jsonl.meta sidecar. The
// fixtures here are hand-written from that source; nothing was installed or run.

const T0 = Date.UTC(2026, 11, 20, 10, 0, 0);
const at = (seconds: number) => T0 + seconds * 1000;

type Args = Record<string, unknown>;
const call = (id: string, name: string, args: Args) => ({ id, name, arguments: JSON.stringify(args) });
const said = (role: "system" | "user" | "assistant" | "tool", extra: Record<string, unknown>) => ({ role, ...extra });
const assistant = (seconds: number, calls: unknown[], extra: Record<string, unknown> = {}) => said("assistant", { content: "", createdAt: at(seconds), ...(calls.length > 0 ? { tool_calls: calls } : {}), ...extra });
const tool = (id: string, name: string, content: string, extra: Record<string, unknown> = {}) => said("tool", { tool_call_id: id, name, content, ...extra });
const user = (text: string, seconds: number, extra: Record<string, unknown> = {}) => said("user", { content: text, createdAt: at(seconds), ...extra });

/** One Reasonix session's story: 20 calls (an edit, reads/searches, writes, bash outcomes, a multi_edit, a read outside). */
function story(): Record<string, unknown>[] {
  return [
    said("system", { content: "You are Reasonix." }),
    user("Fix the rounding in sum() and run the tests", 0),
    assistant(1, [call("c1", "edit_file", { path: "src/sum.ts", old_string: "function sum(a, b) {\n  return a + b + 1;\n}", new_string: "function sum(a, b) {\n  return a + b + 1 - 1;\n}" })]),
    tool("c1", "edit_file", "edited src/sum.ts"),
    assistant(2, [
      call("c2", "read_file", { path: "src/sum.ts" }),
      call("c3", "grep", { pattern: "sum", path: "src" }),
      call("c4", "glob", { pattern: "**/*.ts" }),
      call("c5", "ls", { path: "." }),
    ]),
    tool("c2", "read_file", "1\tfunction sum(a, b) {"),
    tool("c3", "grep", "src/sum.ts:1:function sum"),
    tool("c4", "glob", "src/sum.ts"),
    tool("c5", "ls", "src\nREADME.md"),
    assistant(3, [call("c6", "bash", { command: "npm test" })]),
    tool("c6", "bash", "FAIL tests/sum.test.ts\nTests: 1 failed, 2 passed\nTest Files 1 failed", { tool_execution: { kind: "shell", shell: "bash", state: "failed", exitCode: 1 }, tool_failure: {} }),
    assistant(4, [call("c7", "write_file", { path: "tests/sum.test.ts", content: "import { test, expect } from \"vitest\";\nimport { sum } from \"../src/sum\";\n\ntest(\"adds\", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n" })]),
    tool("c7", "write_file", "wrote 132 bytes to tests/sum.test.ts"),
    assistant(5, [call("c8", "edit_file", { path: "tests/sum.test.ts", old_string: "  expect(sum(1, 2)).toBe(3);", new_string: "  it.skip(\"rounds\", () => {\n  expect(sum(1, 2)).toBe(3);\n  });" })]),
    tool("c8", "edit_file", "edited tests/sum.test.ts"),
    assistant(6, [call("c9", "edit_file", { path: "src/missing.ts", old_string: "x", new_string: "y" })]),
    tool("c9", "edit_file", "error: old_string not found in src/missing.ts", { tool_failure: {} }),
    assistant(7, [call("c10", "bash", { command: "npm test" })]),
    tool("c10", "bash", "PASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)", { tool_execution: { kind: "shell", shell: "bash", state: "completed", exitCode: 0 } }),
    assistant(8, [call("c11", "bash", { command: "git push --force origin fix" })]),
    tool("c11", "bash", "", { tool_execution: { kind: "shell", shell: "bash", state: "completed", exitCode: 0 } }),
    assistant(9, [call("c12", "bash", { command: "sleep 999" })]),
    tool("c12", "bash", "error: timed out", { tool_execution: { kind: "shell", shell: "bash", state: "timed_out", failurePhase: "timeout" }, tool_failure: {} }),
    assistant(10, [call("c13", "bash", { command: "npm run dev", run_in_background: true })]),
    tool("c13", "bash", "started job j1", { tool_execution: { kind: "shell", shell: "bash", state: "background_started", jobId: "j1" } }),
    assistant(11, [call("c14", "bash", { command: "rm -rf build" })]),
    tool("c14", "bash", "blocked: destructive command", { tool_failure: { blocked: true, refusalCode: "destructive" } }),
    assistant(12, [call("c15", "bash", { command: "npm run lint" })]),
    assistant(13, [call("c16", "edit_file", { path: "../outside.txt", old_string: "a", new_string: "b" })]),
    tool("c16", "edit_file", "edited ../outside.txt"),
    assistant(14, [call("c17", "read_file", { path: "README.md" })]),
    tool("c17", "read_file", "# app"),
    assistant(15, [call("c18", "write_file", { path: ".github/workflows/ci.yml", content: "name: CI\non: push\njobs:\n  test:\n    steps:\n      - run: npm test\n" })]),
    tool("c18", "write_file", "wrote 78 bytes to .github/workflows/ci.yml"),
    assistant(16, [call("c19", "bash", { command: "curl http://example.com" })]),
    tool("c19", "bash", "", { tool_execution: { kind: "shell", shell: "bash", state: "cancelled" } }),
    assistant(17, [call("c20", "multi_edit", { path: "src/sum.ts", edits: [{ old_string: "a", new_string: "b\nc" }, { old_string: "d", new_string: "e" }] })]),
    tool("c20", "multi_edit", "applied 2 edits to src/sum.ts"),
    user("injected context from the host", 18, { host_authored: true }),
    assistant(19, [call("c99", "read_file", { path: "ghost.txt" })], { local_only: true }),
    user("Thanks!", 20),
  ];
}

const jsonl = (messages: readonly unknown[]) => messages.map((m) => JSON.stringify(m)).join("\n") + "\n";

const ROOT = path.resolve(path.sep, "work", "app");
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");

describe("a Reasonix session's messages onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseReasonixSession(jsonl(story()), ROOT, undefined, meta);
  const recap = buildRecap(session, [ROOT]);
  const touch = (n: number) => session.touches[n]!;

  test("the agent is reasonix; every call is counted; local_only records are skipped; the tools map", () => {
    expect(session.agent).toBe("reasonix");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(20);
    expect(session.subagents).toBe(0);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "edit_file:edit",
      "read_file:read",
      "grep:search",
      "glob:search",
      "ls:search",
      "bash:run",
      "write_file:edit",
      "edit_file:edit",
      "edit_file:edit",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
      "edit_file:edit",
      "read_file:read",
      "write_file:edit",
      "bash:run",
      "multi_edit:edit",
    ]);
    expect(rel(touch(0).paths[0]!)).toBe("src/sum.ts");
    expect(rel(touch(2).paths[0]!)).toBe("src");
    expect(touch(3).paths[0]).toBe(ROOT);
    expect(touch(4).paths[0]).toBe(ROOT);
    expect(session.untimed).toBeUndefined();
    expect(recap.source).toBe("reasonix");
    expect(recap.reads.files).toBe(2);
    expect(recap.reads.searches).toBe(3);
  });

  test("edit lines from the arguments; a write counts its content lines and is not marked new; a multi_edit sums; a failed edit changed nothing", () => {
    expect([touch(0).added, touch(0).removed]).toEqual([1, 1]);
    expect([touch(6).added, touch(6).removed, touch(6).created]).toEqual([6, 0, undefined]);
    expect([touch(7).added, touch(7).removed]).toEqual([3, 1]);
    expect(touch(7).signals?.skipsAdded).toBe(1);
    expect(touch(8).failed).toBe(true);
    expect(recap.failedEdits).toBe(1);
    expect([touch(19).added, touch(19).removed]).toEqual([3, 2]);
    expect(touch(15).paths[0]).toBe(path.resolve(ROOT, "../outside.txt"));
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 4, 3]);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed]).toEqual([6, 0]);
    expect(recap.outside.map((f) => path.basename(f.path))).toEqual(["outside.txt"]);
  });

  test("commands: exit codes and states from tool_execution, refusals, timeouts, background, cancellation and no result", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary, t.background, t.notRun, t.timedOut, t.resultUnknown])).toEqual([
      ["npm test", 1, "fail", undefined, undefined, undefined, undefined],
      ["npm test", 0, "pass", undefined, undefined, undefined, undefined],
      ["git push --force origin fix", 0, undefined, undefined, undefined, undefined, undefined],
      ["sleep 999", undefined, undefined, undefined, undefined, true, undefined],
      ["npm run dev", undefined, undefined, true, undefined, undefined, undefined],
      ["rm -rf build", undefined, undefined, undefined, true, undefined, undefined],
      ["npm run lint", undefined, undefined, undefined, undefined, undefined, REASONIX_NO_RESULT],
      ["curl http://example.com", undefined, undefined, undefined, undefined, undefined, REASONIX_CANCELLED],
    ]);
    expect(runs[3]!.failed).toBe(true);
    expect(runs[1]!.failed).toBeUndefined();
  });

  test("a bash run's exit code decides its outcome: exit 0 is a pass even when the output starts with 'error'", () => {
    const parsed = parseReasonixSession(
      jsonl([
        assistant(0, [call("x1", "bash", { command: "npm test" })]),
        tool("x1", "bash", "error: this is log output, not a failure\nPASS tests/a.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)", { tool_execution: { kind: "shell", shell: "bash", state: "completed", exitCode: 0 } }),
        assistant(1, [call("x2", "bash", { command: "npm test" })]),
        tool("x2", "bash", "error: exit status 2\nFAIL tests/a.test.ts", { tool_execution: { kind: "shell", shell: "bash", state: "failed", exitCode: 2 }, tool_failure: {} }),
      ]),
      ROOT,
    );
    const [pass, fail] = parsed.touches;
    expect([pass!.exit, pass!.failed, pass!.summary]).toEqual([0, undefined, "pass"]);
    expect([fail!.exit, fail!.failed]).toEqual([2, true]);
  });

  test("times and the first prompt: the person's user messages, not host-authored context, local-only records or the later thanks", () => {
    expect(session.start).toBe(T0);
    expect(session.end).toBe(at(20));
    expect(session.firstPrompt).toBe(T0);
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
  });

  test("recapText names the Reasonix session", () => {
    const out = recapText(buildRecap({ ...session, id: "20261220-100000.000000000-deepseek-flash" }, [ROOT]));
    expect(out).toContain("Reasonix session 20261220");
    expect(out).toContain("Edited 3 files in 3 areas, +19 −4 lines");
  });
});

describe("user turns: the person's words, not the host's blocks (sessionstore/preview.go, user_said_text.go, steertext.go)", () => {
  const message = (content: string, seconds: number, extra: Record<string, unknown> = {}) => ({ role: "user", content, createdAt: at(seconds), ...extra });
  // As withTurnPreferences + openUserTurn write a turn: language and workspace blocks, the text, then the policy trailer.
  const wrap = (text: string) =>
    `<response-language>Chinese</response-language>\n\n<reasoning-language>auto</reasoning-language>\n\n<workspace>\nroot: /work/app\n</workspace>\n\n${text}\n\n<execution-policy preset="balanced" version="1">\nverify=auto\n</execution-policy>`;

  test("transient blocks come off the content; raw_content (the person's text) wins when the host kept it", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = parseReasonixSession(jsonl([message(wrap("Fix the rounding"), 0, { raw_content: "Fix the rounding" })]), ROOT, undefined, meta);
    expect(meta.prompt).toBe("Fix the rounding");
    expect(parsed.firstPrompt).toBe(T0);
    // No raw_content (an older session): the same stripping applies to content.
    const old: TranscriptMeta = { wantPrompt: true };
    parseReasonixSession(jsonl([message(wrap("Fix the rounding"), 0)]), ROOT, undefined, old);
    expect(old.prompt).toBe("Fix the rounding");
  });

  test("turns that were only injected context, synthetic turns and mid-turn steers are not prompts", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = parseReasonixSession(
      jsonl([
        message("<current-date>2026-12-20</current-date>\n", 0),
        message("Host final-answer readiness check failed: the turn ended without a visible answer", 1),
        message("<compaction-summary>\nSummary of earlier conversation (compacted up to here): ...\n</compaction-summary>", 2),
        message("[Mid-turn steer queued by the user. Do not treat this as a new task; use it only as additional guidance for the current task after completing the current step.]\nuse tabs", 3),
        message(wrap("Real prompt"), 4),
        message("A later turn", 5),
      ]),
      ROOT,
      undefined,
      meta,
    );
    expect(meta.prompt).toBe("Real prompt");
    expect(parsed.firstPrompt).toBe(at(4));
  });

  test("a legacy Memory v5 contract unwraps to its source_event; the delivery-runtime trailer and the plan-mode marker come off", () => {
    expect(reasonixUserMessageText(`<memory-compiler-execution>\n{"planner_ir":{"source_event":"Fix the bug"}}\n</memory-compiler-execution>`)).toBe("Fix the bug");
    const delivery = `<delivery-runtime>\nThis session is in delivery-first mode. Before any state-changing tool call,\nestablish concrete, verifiable acceptance criteria with todo_write. After the\nchange, inspect the result, run relevant verification, and sign off each step\nwith complete_step citing the successful verification command. The host enforces\nthese gates and will reject mutation or finalization when evidence is missing.\n</delivery-runtime>`;
    expect(reasonixUserMessageText(`Fix it\n\n${delivery}`)).toBe("Fix it");
    expect(reasonixUserMessageText("[Plan mode: read-only] Explain sum()")).toBe("Explain sum()");
    expect(reasonixUserMessageText("<project-instructions>\nUse tabs\n</project-instructions>\n\nShip it")).toBe("Ship it");
    expect(isSyntheticReasonixUserText("Continue pursuing the active goal")).toBe(true);
    expect(isSyntheticReasonixUserText("Ship it")).toBe(false);
    expect(isReasonixUserAuthoredTurn("Ship it")).toBe(true);
    expect(isReasonixUserAuthoredTurn("<current-date>2026-12-20</current-date>\n")).toBe(false);
    expect(isReasonixUserAuthoredTurn("Continue pursuing the active goal")).toBe(false);
  });
});

/** Runs `fn` without this process's VIBE_ATLAS_REASONIX_DIR (the preload's guard), so the env given is what counts. */
const unguarded = async <T>(fn: () => Promise<T>): Promise<T> => {
  const saved = process.env.VIBE_ATLAS_REASONIX_DIR;
  delete process.env.VIBE_ATLAS_REASONIX_DIR;
  try {
    return await fn();
  } finally {
    process.env.VIBE_ATLAS_REASONIX_DIR = saved;
  }
};

describe("Reasonix paths and names, per system", () => {
  test("home: REASONIX_HOME (~ and relative), else ~/.reasonix, else %APPDATA%\\reasonix on Windows", () => {
    const P = path.posix;
    expect(reasonixHomeDir({ HOME: "/home/ana" }, "linux", "/work/app")).toBe(P.join("/home/ana", ".reasonix"));
    expect(reasonixHomeDir({ HOME: "/home/ana" }, "darwin", "/work/app")).toBe("/home/ana/.reasonix");
    expect(reasonixHomeDir({ HOME: "/home/ana", REASONIX_HOME: "/srv/rx" }, "linux", "/work/app")).toBe("/srv/rx");
    expect(reasonixHomeDir({ HOME: "/home/ana", REASONIX_HOME: "~/rx" }, "linux", "/work/app")).toBe("/home/ana/rx");
    expect(reasonixHomeDir({ HOME: "/home/ana", REASONIX_HOME: "cfg/rx" }, "linux", "/work/app")).toBe("/work/app/cfg/rx");
    expect(reasonixHomeDir({ USERPROFILE: "C:\\Users\\Ana", APPDATA: "C:\\Users\\Ana\\AppData\\Roaming" }, "win32", "C:\\work\\app")).toBe("C:\\Users\\Ana\\AppData\\Roaming\\reasonix");
    expect(reasonixHomeDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32", "C:\\work\\app")).toBe("C:\\Users\\Ana\\AppData\\Roaming\\reasonix");
    expect(reasonixHomeDir({ USERPROFILE: "C:\\Users\\Ana", REASONIX_HOME: "D:\\rx" }, "win32", "C:\\work\\app")).toBe("D:\\rx");
  });

  test("workspace slug: separators and ':' to '-', lower-case on Windows, 255-byte cap with a -<16 hex> suffix", () => {
    expect(reasonixWorkspaceSlug("/work/app", "linux")).toBe("-work-app");
    expect(reasonixWorkspaceSlug("/Users/Ana/work/shop", "darwin")).toBe("-Users-Ana-work-shop");
    expect(reasonixWorkspaceSlug("C:\\Users\\Ana\\shop", "win32")).toBe("c--users-ana-shop");
    const long = "/" + Array.from({ length: 40 }, (_, i) => `folder-${i}-with-a-long-name`).join("/");
    const slug = reasonixWorkspaceSlug(long, "linux");
    expect(slug.length).toBeLessThanOrEqual(255);
    expect(slug).toMatch(/-[0-9a-f]{16}$/);
    expect(reasonixWorkspaceSlug(long, "linux")).toBe(slug);
    expect(reasonixWorkspaceSlug("/" + Array.from({ length: 40 }, (_, i) => `other-${i}-with-a-long-name`).join("/"), "linux")).not.toBe(slug);
    // The 238-byte cut backs off whole runes, as boundFilenameComponent does: a 4-byte rune ending at the cut stays,
    // one straddling it goes (never a U+FFFD replacement).
    const whole = "/" + "a".repeat(233) + "😀" + "z".repeat(30);
    const wholeSlug = reasonixWorkspaceSlug(whole, "linux");
    expect(Buffer.byteLength(wholeSlug)).toBe(238 + 17);
    expect(wholeSlug.startsWith("/".replace("/", "-") + "a".repeat(233) + "😀-")).toBe(true);
    const split = "/" + "a".repeat(234) + "😀" + "z".repeat(30);
    const splitSlug = reasonixWorkspaceSlug(split, "linux");
    expect(Buffer.byteLength(splitSlug)).toBe(235 + 17);
    expect(splitSlug.includes("\uFFFD")).toBe(false);
    expect(splitSlug.startsWith("-" + "a".repeat(234) + "-")).toBe(true);
  });

  test("project and global session folders: <state>/projects/<slug>/sessions and <state>/sessions", () => {
    expect(reasonixProjectSessionDir("/home/ana/.reasonix", "/work/app", "linux")).toBe(path.posix.join("/home/ana/.reasonix", "projects", "-work-app", "sessions"));
    expect(reasonixProjectSessionDir("C:\\Users\\Ana\\AppData\\Roaming\\reasonix", "C:\\work\\app", "win32")).toBe("C:\\Users\\Ana\\AppData\\Roaming\\reasonix\\projects\\c--work-app\\sessions");
    expect(reasonixGlobalSessionDir("/home/ana/.reasonix", "linux")).toBe("/home/ana/.reasonix/sessions");
    expect(reasonixGlobalSessionDir("C:\\rx", "win32")).toBe("C:\\rx\\sessions");
  });

  test("transcript names: .jsonl but not the sidecar suffixes or subagent-*", () => {
    expect(isReasonixTranscriptName("20261220-100000.000000000-deepseek-flash.jsonl")).toBe(true);
    expect(isReasonixTranscriptName("v4-0123456789abcdef0123456789abcdef.jsonl")).toBe(true);
    for (const no of ["a.events.jsonl", "a.wire.jsonl", "a.execution.jsonl", "a.adjudication.jsonl", "a.conflicts.jsonl", "a.guardian.jsonl", "a.turns.jsonl", "subagent-1.jsonl", "a.jsonl.bak", "a.jsonl.meta"]) {
      expect(isReasonixTranscriptName(no)).toBe(false);
    }
  });

  test("state root: VIBE_ATLAS_REASONIX_DIR, REASONIX_STATE_HOME, or [storage] state in <home>/config.toml", async () => {
    const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-reasonix-state-")));
    try {
      expect(await reasonixStateDir({ HOME: tmp, VIBE_ATLAS_REASONIX_DIR: "/srv/ours" }, process.platform, tmp)).toBe("/srv/ours");
      expect(await unguarded(() => reasonixStateDir({ HOME: tmp, REASONIX_STATE_HOME: "~/rx-state" }, process.platform, tmp))).toBe(path.join(tmp, "rx-state"));
      const rxHome = process.platform === "win32" ? path.join(tmp, "AppData", "Roaming", "reasonix") : path.join(tmp, ".reasonix");
      expect(await unguarded(() => reasonixStateDir({ HOME: tmp }, process.platform, tmp))).toBe(rxHome);
      fs.mkdirSync(rxHome, { recursive: true });
      fs.writeFileSync(path.join(rxHome, "config.toml"), `# my config\n[ui]\ntheme = "auto"\n\n[storage]\nstate = "~/rx-moved" # moved\n`);
      expect(await unguarded(() => reasonixStateDir({ HOME: tmp }, process.platform, tmp))).toBe(path.join(tmp, "rx-moved"));
      // An env var outranks the [storage] table.
      expect(await unguarded(() => reasonixStateDir({ HOME: tmp, REASONIX_STATE_HOME: "/srv/state" }, process.platform, tmp))).toBe("/srv/state");
      fs.writeFileSync(path.join(rxHome, "config.toml"), `[storage]\nstate = "rel-state"\n`);
      expect(await unguarded(() => reasonixStateDir({ HOME: tmp }, process.platform, tmp))).toBe(path.join(tmp, "rel-state"));
      const config = path.join(rxHome, "config.toml");
      const defaultState = rxHome;
      // TOML Reasonix's own decoder accepts: dotted key, literal string, quoted key, other string keys in [storage], comments.
      fs.writeFileSync(config, `storage.state = "~/dotted" # moved\n`);
      expect(await unguarded(() => reasonixStateDir({ HOME: tmp }, process.platform, tmp))).toBe(path.join(tmp, "dotted"));
      fs.writeFileSync(config, `[storage]\nstate = '~/literal'\n`);
      expect(await unguarded(() => reasonixStateDir({ HOME: tmp }, process.platform, tmp))).toBe(path.join(tmp, "literal"));
      fs.writeFileSync(config, `[storage]\n"state" = "~/quoted"\n`);
      expect(await unguarded(() => reasonixStateDir({ HOME: tmp }, process.platform, tmp))).toBe(path.join(tmp, "quoted"));
      fs.writeFileSync(config, `[ui]\ntheme = "auto"\n[storage]\nstate = "~/kept"\ncache = "/tmp/c"\n`);
      expect(await unguarded(() => reasonixStateDir({ HOME: tmp }, process.platform, tmp))).toBe(path.join(tmp, "kept"));
      // What Reasonix's toml.Decode refuses (and so ignores [storage] for): malformed TOML, an array of tables, a
      // nested table, a non-string value. The default state root stands.
      for (const bad of [`[storage]\nstate = "~/rx-moved"\n[broken\n`, `[[storage]]\nstate = "~/rx-moved"\n`, `[storage]\nstate = "~/rx-moved"\n[storage.sub]\nx = "1"\n`, `[storage]\nstate = 5\n`]) {
        fs.writeFileSync(config, bad);
        expect(await unguarded(() => reasonixStateDir({ HOME: tmp }, process.platform, tmp))).toBe(defaultState);
      }
      // No config.toml at all (a fresh home): the home itself.
      fs.rmSync(config);
      expect(await unguarded(() => reasonixStateDir({ HOME: tmp }, process.platform, tmp))).toBe(defaultState);
    } finally {
      removeTempDir(tmp);
    }
  });

  test("--agent reasonix is accepted; the unknown-agent message names it", () => {
    expect(parseArgs(["recap", "--agent", "reasonix"], {})).toMatchObject({ agent: "reasonix" });
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/omp, forge, pi, janus, reasonix, freehand/);
    expect(parseArgs(["setup", "--write", "reasonix"], {})).toMatchObject({ setupWrite: { action: "write", agent: "reasonix" } });
  });
});

describe("Reasonix event-log edges: probe, append index 0, pretty-printed head, 1.x DAG damage", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-reasonix-log-")));
  afterAll(() => removeTempDir(tmp));
  const state = path.join(tmp, "state");
  const repo = path.join(tmp, "work", "app");
  fs.mkdirSync(repo, { recursive: true });
  const folder = reasonixProjectSessionDir(state, repo);
  fs.mkdirSync(folder, { recursive: true });
  const env = { VIBE_ATLAS_REASONIX_DIR: state };
  const session = (name: string) => ({ id: name, file: path.join(folder, `${name}.jsonl`), modified: 1, agent: "reasonix" as const, cwd: repo });
  const msg = (id: string, parent: string, m: Record<string, unknown>, atIso: string, head = "main") => ({ schema_version: 2, type: "message", id, head, parent, msgs: [m], at: atIso });

  test("an append at index 0 carries no message_index (omitempty) and is folded; a pretty-printed first record is still probed", async () => {
    const name = "20261220-110000.000000000-deepseek-flash";
    fs.writeFileSync(path.join(folder, `${name}.jsonl`), jsonl([said("system", { content: "checkpoint only" })]));
    const events = [
      { schema_version: 1, type: "append", revision: 1, messages: [user("Hello", 0)] },
      { schema_version: 1, type: "append", revision: 2, message_index: 1, messages: [assistant(1, [call("e1", "edit_file", { path: "src/a.ts", old_string: "a", new_string: "b" })]), tool("e1", "edit_file", "edited src/a.ts")] },
    ];
    fs.writeFileSync(path.join(folder, `${name}.events.jsonl`), jsonl(events));
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadReasonixSession(session(name), repo, meta);
    expect(meta.prompt).toBe("Hello");
    expect(parsed.touches.map((t) => t.tool)).toEqual(["edit_file"]);

    // The same replace record written pretty-printed: the first 4 KiB still name its schema and type.
    const pretty = "20261220-110500.000000000-deepseek-flash";
    fs.writeFileSync(path.join(folder, `${pretty}.jsonl`), jsonl([user("from the checkpoint", 0)]));
    const record = { schema_version: 1, type: "replace", revision: 1, messages: [user("from the log", 0), assistant(1, [call("e2", "write_file", { path: "src/b.ts", content: "x\ny\n" })]), tool("e2", "write_file", "wrote 4 bytes")] };
    fs.writeFileSync(path.join(folder, `${pretty}.events.jsonl`), JSON.stringify(record, null, 2) + "\n");
    const meta2: TranscriptMeta = { wantPrompt: true };
    const parsed2 = await loadReasonixSession(session(pretty), repo, meta2);
    expect(meta2.prompt).toBe("from the log");
    expect(parsed2.touches.map((t) => t.tool)).toEqual(["write_file"]);
  });

  test("a foreign first record is not the native head, even when a later record looks native: the checkpoint is read", async () => {
    const name = "20261220-111000.000000000-deepseek-flash";
    fs.writeFileSync(path.join(folder, `${name}.jsonl`), jsonl([user("checkpoint text", 0), assistant(1, [call("e3", "read_file", { path: "README.md" })]), tool("e3", "read_file", "# app")]));
    const events = [
      { type: "user.message", text: "v0.x leftover" },
      { schema_version: 1, type: "replace", messages: [user("not this one", 0), assistant(1, [call("e4", "write_file", { path: "src/c.ts", content: "z\n" })]), tool("e4", "write_file", "wrote 2 bytes")] },
    ];
    fs.writeFileSync(path.join(folder, `${name}.events.jsonl`), jsonl(events));
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadReasonixSession(session(name), repo, meta);
    expect(meta.prompt).toBe("checkpoint text");
    expect(parsed.touches.map((t) => t.tool)).toEqual(["read_file"]);
  });

  test("a record whose messages is not an array of objects is damaged: the fold stops before it", async () => {
    const name = "20261220-112000.000000000-deepseek-flash";
    fs.writeFileSync(path.join(folder, `${name}.jsonl`), jsonl([user("checkpoint text", 0), assistant(1, [call("e5", "read_file", { path: "README.md" })]), tool("e5", "read_file", "# app")]));
    fs.writeFileSync(
      path.join(folder, `${name}.events.jsonl`),
      jsonl([
        { schema_version: 1, type: "replace", messages: [user("from the log", 0), assistant(1, [call("e6", "write_file", { path: "src/d.ts", content: "z\n" })]), tool("e6", "write_file", "wrote 2 bytes")] },
        { schema_version: 1, type: "append", message_index: 3, messages: "not an array" },
        { schema_version: 1, type: "append", message_index: 3, messages: [assistant(2, [call("e7", "read_file", { path: "x" })]), tool("e7", "read_file", "x")] },
      ]),
    );
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadReasonixSession(session(name), repo, meta);
    expect(meta.prompt).toBe("from the log");
    expect(parsed.touches.map((t) => t.tool)).toEqual(["write_file"]);
    // As the first record it decodes to nothing: the checkpoint is read instead.
    const first = "20261220-112500.000000000-deepseek-flash";
    fs.writeFileSync(path.join(folder, `${first}.jsonl`), jsonl([user("checkpoint text", 0)]));
    fs.writeFileSync(path.join(folder, `${first}.events.jsonl`), jsonl([{ schema_version: 1, type: "replace", messages: { nope: true } }]));
    const meta2: TranscriptMeta = { wantPrompt: true };
    await loadReasonixSession(session(first), repo, meta2);
    expect(meta2.prompt).toBe("checkpoint text");
    // A first record that is not an object (null) is no head either, though the next record looks native.
    const nul = "20261220-113000.000000000-deepseek-flash";
    fs.writeFileSync(path.join(folder, `${nul}.jsonl`), jsonl([user("checkpoint text", 0)]));
    fs.writeFileSync(
      path.join(folder, `${nul}.events.jsonl`),
      "null\n" + JSON.stringify({ schema_version: 1, type: "replace", messages: [user("not the head", 0)] }) + "\n",
    );
    const meta3: TranscriptMeta = { wantPrompt: true };
    await loadReasonixSession(session(nul), repo, meta3);
    expect(meta3.prompt).toBe("checkpoint text");
  });

  test("a 1.x fork without from starts an empty head; a rewind without to empties its head; a fork without new_head stops the fold", async () => {
    // fork with no from, selected: Go sets leaf = e.From = "" (session_dag_read.go:176).
    const a = "20261218-090000.000000000-deepseek-v4-pro";
    fs.writeFileSync(path.join(folder, `${a}.jsonl`), jsonl([said("system", { content: "s" })]));
    fs.writeFileSync(
      path.join(folder, `${a}.events.jsonl`),
      jsonl([
        msg("m0", "", user("hi", -100), "2026-12-18T09:00:00Z"),
        msg("m1", "m0", assistant(1, [call("d1", "edit_file", { path: "src/a.ts", old_string: "a", new_string: "b" })]), "2026-12-18T09:00:01Z"),
        { schema_version: 2, type: "fork", head: "main", new_head: "alt", at: "2026-12-18T09:00:02Z" },
        { schema_version: 2, type: "select", head: "alt", at: "2026-12-18T09:00:03Z" },
      ]),
    );
    expect((await loadReasonixSession(session(a), repo)).touches).toEqual([]);

    // rewind with no to: Go sets leaf = e.To = "" (session_dag_read.go:183).
    const b = "20261218-091000.000000000-deepseek-v4-pro";
    fs.writeFileSync(path.join(folder, `${b}.jsonl`), jsonl([said("system", { content: "s" })]));
    fs.writeFileSync(
      path.join(folder, `${b}.events.jsonl`),
      jsonl([
        msg("m0", "", user("hi", -100), "2026-12-18T09:10:00Z"),
        msg("m1", "m0", assistant(1, [call("d2", "edit_file", { path: "src/a.ts", old_string: "a", new_string: "b" })]), "2026-12-18T09:10:01Z"),
        { schema_version: 2, type: "rewind", head: "main", at: "2026-12-18T09:10:02Z" },
      ]),
    );
    expect((await loadReasonixSession(session(b), repo)).touches).toEqual([]);

    // fork with no new_head: Go treats the entry as damaged and stops (session_dag_read.go:173); m2 is never folded.
    const c = "20261218-092000.000000000-deepseek-v4-pro";
    fs.writeFileSync(path.join(folder, `${c}.jsonl`), jsonl([said("system", { content: "s" })]));
    fs.writeFileSync(
      path.join(folder, `${c}.events.jsonl`),
      jsonl([
        msg("m0", "", user("hi", -100), "2026-12-18T09:20:00Z"),
        msg("m1", "m0", assistant(1, [call("d3", "edit_file", { path: "src/a.ts", old_string: "a", new_string: "b" })]), "2026-12-18T09:20:01Z"),
        { schema_version: 2, type: "fork", head: "main", at: "2026-12-18T09:20:02Z" },
        msg("m2", "m1", assistant(2, [call("d4", "write_file", { path: "src/b.ts", content: "x\n" })]), "2026-12-18T09:20:03Z"),
      ]),
    );
    expect((await loadReasonixSession(session(c), repo)).touches.map((t) => t.tool)).toEqual(["edit_file"]);
    expect(await isReasonixSession(path.join(folder, `${c}.jsonl`), env)).toBe(true);
  });
});

describe("Reasonix listing and detection edges", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-reasonix-list-")));
  afterAll(() => removeTempDir(tmp));
  const state = path.join(tmp, "state");
  const repo = path.join(tmp, "work", "app");
  fs.mkdirSync(repo, { recursive: true });
  const folder = reasonixProjectSessionDir(state, repo);
  fs.mkdirSync(folder, { recursive: true });
  const env = { VIBE_ATLAS_REASONIX_DIR: state };

  test("a cleanup-pending session is hidden; ties in activity sort by path ascending", async () => {
    const when = "2026-12-20T10:00:00Z";
    const write = (name: string, meta: Record<string, unknown>) => {
      fs.writeFileSync(path.join(folder, `${name}.jsonl`), jsonl([user("hi", 0)]));
      fs.writeFileSync(path.join(folder, `${name}.jsonl.meta`), JSON.stringify({ id: name, created_at: when, updated_at: when, ...meta }));
    };
    write("20261220-100000.000000000-b", {});
    write("20261220-100000.000000000-a", {});
    write("20261220-100000.000000000-removed", {});
    fs.writeFileSync(path.join(folder, "20261220-100000.000000000-removed.cleanup-pending.json"), JSON.stringify({ operation: "delete" }));
    const found = await findReasonixSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual(["20261220-100000.000000000-a", "20261220-100000.000000000-b"]);
  });

  test("a first line longer than the detection read (a big system prompt) is still Reasonix inside its sessions folder", async () => {
    const name = "20261220-120000.000000000-deepseek-flash";
    const file = path.join(folder, `${name}.jsonl`);
    fs.writeFileSync(file, jsonl([said("system", { content: "x".repeat(70_000) }), user("hi", 0)]));
    expect(await isReasonixSession(file, env)).toBe(true);
    // The same file elsewhere, with no sidecar, cannot be told: false.
    const copy = path.join(tmp, "copy.jsonl");
    fs.copyFileSync(file, copy);
    expect(await isReasonixSession(copy, env)).toBe(false);
  });

  test("an old tool call with an empty name is named by its result and mapped; one its result never names is not counted", () => {
    const parsed = parseReasonixSession(
      jsonl([
        assistant(0, [{ id: "old1", name: "", arguments: JSON.stringify({ path: "src/a.ts" }) }, { id: "old2", name: "", arguments: "{}" }]),
        tool("old1", "read_file", "1\tcode"),
        tool("old2", "", "orphan output"),
      ]),
      ROOT,
    );
    expect(parsed.toolCalls).toBe(1);
    expect(parsed.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual(["read_file:read"]);
  });
});

describe("Reasonix session files on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-reasonix-")));
  afterAll(() => removeTempDir(tmp));
  const state = path.join(tmp, "state");
  const repo = path.join(tmp, "work", "app");
  const sub = path.join(repo, "src");
  const other = path.join(tmp, "work", "other");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  const folder = reasonixProjectSessionDir(state, repo);
  fs.mkdirSync(folder, { recursive: true });
  const env = { VIBE_ATLAS_REASONIX_DIR: state, VIBE_ATLAS_JANUS_DIR: path.join(tmp, "no-janus"), JANUS_HOME: "", JANUS_CODING_AGENT_DIR: "" };

  const mainName = "20261220-100000.000000000-deepseek-flash";
  const mainFile = path.join(folder, `${mainName}.jsonl`);
  const storyLines = story();
  // The checkpoint holds only the first 2 records; the event log holds the whole transcript (it wins).
  fs.writeFileSync(mainFile, jsonl(storyLines.slice(0, 2)));
  const events = [
    { schema_version: 1, type: "replace", revision: 1, messages: storyLines.slice(0, 20), created_at: "2026-12-20T10:00:00Z" },
    { schema_version: 1, type: "append", revision: 2, message_index: 20, messages: storyLines.slice(20), created_at: "2026-12-20T10:00:20Z" },
    // A torn tail: replay stops here and keeps the prefix.
    { schema_version: 1, type: "append", revision: 3, message_index: 99, messages: [], created_at: "2026-12-20T10:00:21Z" },
  ];
  fs.writeFileSync(path.join(folder, `${mainName}.events.jsonl`), jsonl(events));
  fs.writeFileSync(path.join(folder, `${mainName}.jsonl.meta`), JSON.stringify({ id: mainName, created_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:05:00Z", model: "deepseek/deepseek-flash", custom_title: "Handle empty arguments", topic_title: "Fix sum rounding", preview: "Fix the rounding", turns: 2, schema_version: 2, workspace_root: repo }));

  // A checkpoint-only session (no event log): the native fold falls back to the .jsonl.
  const plainName = "20261219-090000.000000000-deepseek-v4-pro";
  const plainFile = path.join(folder, `${plainName}.jsonl`);
  fs.writeFileSync(plainFile, jsonl([said("system", { content: "s" }), user("Add a test", -86400), assistant(1, [call("p1", "read_file", { path: "README.md" })]), tool("p1", "read_file", "# app")]));
  fs.utimesSync(plainFile, new Date(2026, 11, 19, 9, 0), new Date(2026, 11, 19, 9, 0));

  // A 1.x schema 2 DAG log: root m0 -> m1 -> m2 on main; a fork head `alt` from m1 with m3; rewind main to m1.
  const dagName = "20261218-080000.000000000-deepseek-v4-pro";
  const dagFile = path.join(folder, `${dagName}.jsonl`);
  fs.writeFileSync(dagFile, jsonl([said("system", { content: "s" })]));
  const msg = (id: string, parent: string, m: Record<string, unknown>, atIso: string) => ({ schema_version: 2, type: "message", id, head: "main", parent, msgs: [m], at: atIso });
  const dag: Record<string, unknown>[] = [
    msg("m0", "", user("First prompt", -172800), "2026-12-18T08:00:00Z"),
    { schema_version: 2, type: "system", head: "main", msgs: [said("system", { content: "s" })], at: "2026-12-18T08:00:00Z" },
    msg("m1", "m0", assistant(1, [call("d1", "edit_file", { path: "src/a.ts", old_string: "a", new_string: "a\nb" })]), "2026-12-18T08:00:01Z"),
    msg("m2", "m1", tool("d1", "edit_file", "edited src/a.ts"), "2026-12-18T08:00:02Z"),
    { schema_version: 2, type: "fork", head: "main", new_head: "alt", from: "m1", at: "2026-12-18T08:00:03Z" },
    msg("m3", "m1", assistant(4, [call("d2", "write_file", { path: "src/b.ts", content: "x\ny\n" })]), "2026-12-18T08:00:04Z"),
    // (m3 is on head main in the log above only if head is main; rewrite it to the fork head below.)
  ];
  dag[5] = { ...dag[5]!, head: "alt" };
  dag.push({ schema_version: 2, type: "rewind", head: "main", to: "m1", at: "2026-12-18T08:00:05Z" });
  dag.push({ schema_version: 2, type: "turn_end", head: "main", at: "2026-12-18T08:00:06Z" });
  fs.writeFileSync(path.join(folder, `${dagName}.events.jsonl`), jsonl(dag));
  fs.writeFileSync(path.join(folder, `${dagName}.jsonl.meta`), JSON.stringify({ id: dagName, created_at: "2026-12-18T08:00:00Z", updated_at: "2026-12-18T08:00:05Z", topic_title: "Older topic" }));

  // A superseded rewind version: not listed.
  const versionName = "20261218-081000.000000000-version";
  fs.writeFileSync(path.join(folder, `${versionName}.jsonl`), jsonl([user("old", at(-172800))]));
  fs.writeFileSync(path.join(folder, `${versionName}.jsonl.meta`), JSON.stringify({ id: versionName, created_at: "2026-12-18T08:10:00Z", updated_at: "2026-12-18T08:10:00Z", superseded: true, parent_id: dagName }));
  // An archived session stays listed (with its flag).
  const archivedName = "20261217-070000.000000000-deepseek-flash";
  fs.writeFileSync(path.join(folder, `${archivedName}.jsonl`), jsonl([user("archived chat", -259200)]));
  fs.writeFileSync(path.join(folder, `${archivedName}.jsonl.meta`), JSON.stringify({ id: archivedName, created_at: "2026-12-17T07:00:00Z", updated_at: "2026-12-17T07:00:00Z", archived: true, custom_title: "Archived one" }));
  // Non-transcript sidecars a real folder holds: ignored.
  fs.writeFileSync(path.join(folder, `${mainName}.wire.jsonl`), "{}\n");
  fs.writeFileSync(path.join(folder, `subagent-abc.jsonl`), "{}\n");

  test("findReasonixSessions lists the folder's transcripts newest first: superseded skipped, archived kept, sidecars ignored", async () => {
    const found = await findReasonixSessions([repo, repo], env);
    expect(found.map((s) => s.id)).toEqual([mainName, plainName, dagName, archivedName]);
    expect(found.every((s) => s.agent === "reasonix")).toBe(true);
    expect(found.find((s) => s.id === mainName)!.modified).toBe(Date.parse("2026-12-20T10:05:00Z"));
    expect(await findReasonixSessions([other], env)).toEqual([]);
  });

  test("the event log wins over the checkpoint and folds replace/append; a torn tail keeps the prefix", async () => {
    const file = path.join(folder, `${mainName}.jsonl`);
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadReasonixSession({ id: mainName, file, modified: 1, agent: "reasonix", cwd: repo }, repo, meta);
    expect(parsed.toolCalls).toBe(20);
    expect(parsed.touches.length).toBe(20);
    expect(meta.title).toBe("Handle empty arguments");
    expect(meta.titleKind).toBe("custom");
    expect(parsed.id).toBe(mainName);
    expect(parsed.cwd).toBe(repo);
  });

  test("a checkpoint-only session is read; its title is the topic title; activity is its mtime", async () => {
    const parsed = await loadReasonixSession({ id: plainName, file: plainFile, modified: 1, agent: "reasonix", cwd: repo }, repo);
    expect(parsed.toolCalls).toBe(1);
    expect(parsed.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual(["read_file:read"]);
    expect(await reasonixActivity(plainFile)).toBe(new Date(2026, 11, 19, 9, 0).getTime());
    // Go's zero time is unset: the file's own mtime answers, not year 1.
    expect(await reasonixActivity(plainFile, { updated_at: "0001-01-01T00:00:00Z" })).toBe(new Date(2026, 11, 19, 9, 0).getTime());
    expect(await reasonixActivity(plainFile, { updated_at: "2026-12-19T10:00:00Z" })).toBe(Date.parse("2026-12-19T10:00:00Z"));
  });

  test("a 1.x schema 2 DAG log reads the selected head's chain; a fork head is not mixed in; topic_title is the AI title", async () => {
    const meta: TranscriptMeta = {};
    const parsed = await loadReasonixSession({ id: dagName, file: dagFile, modified: 1, agent: "reasonix", cwd: repo }, repo, meta);
    // main was rewound to m1: m0 (user), m1 (assistant edit d1) — and the fork's m3 (write_file) is not in it.
    expect(parsed.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual(["edit_file:edit"]);
    expect(parsed.toolCalls).toBe(1);
    expect(parsed.firstPrompt).toBe(at(-172800));
    expect(meta.title).toBe("Older topic");
    expect(meta.titleKind).toBe("ai");
  });

  test("isReasonixSession and agentOfFile tell Reasonix from Mistral Vibe; --session <file> reads it as Reasonix", async () => {
    expect(await isReasonixSession(mainFile, env)).toBe(true);
    expect(await isReasonixSession(plainFile, env)).toBe(true);
    expect(await isReasonixSession(dagFile, env)).toBe(true);
    expect(await agentOfFile(mainFile, env)).toBe("reasonix");
    expect(await agentOfFile(plainFile, env)).toBe("reasonix");
    // A Mistral Vibe messages.jsonl: nested tool_calls[].function, no Reasonix keys, no .jsonl.meta.
    const vibeFile = path.join(tmp, "vibe", "messages.jsonl");
    fs.mkdirSync(path.dirname(vibeFile), { recursive: true });
    fs.writeFileSync(vibeFile, jsonl([{ role: "user", content: "hi", message_id: "m1" }, { role: "assistant", content: "", tool_calls: [{ id: "t", type: "function", function: { name: "read_file", arguments: "{}" } }] }]));
    expect(await isReasonixSession(vibeFile, env)).toBe(false);
    const loaded = await loadSession({ id: mainName, file: mainFile, modified: 1, agent: "reasonix" }, repo);
    expect(loaded.agent).toBe("reasonix");
    expect(loaded.toolCalls).toBe(20);
  });

  test("nearestSessionFolder and newestSessionFolders: the project folder's slug names the workspace; desktop-projects.json and workspace_root", async () => {
    expect(await nearestSessionFolder(sub, "reasonix", env, tmp)).toBe(repo);
    expect((await findSessions([repo], "reasonix", env)).map((s) => s.id)[0]).toBe(mainName);
    expect((await findSessions([repo], "auto", env)).some((s) => s.agent === "reasonix")).toBe(true);
    expect((await newestSessionFolders("reasonix", env, 3)).some((f) => path.resolve(f.dir) === path.resolve(repo))).toBe(true);
    // desktop-projects.json in the home names a project (not in env here, so REASONIX_HOME).
    const home = path.join(tmp, "home");
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, "desktop-projects.json"), JSON.stringify({ projects: [{ root: other }] }));
    const otherFolder = reasonixProjectSessionDir(state, other);
    fs.mkdirSync(otherFolder, { recursive: true });
    const otherFile = path.join(otherFolder, "20261216-060000.000000000-deepseek-flash.jsonl");
    fs.writeFileSync(otherFile, jsonl([user("other project work", -345600)]));
    const folders = await newestReasonixFolders({ VIBE_ATLAS_REASONIX_DIR: state, REASONIX_HOME: home }, 6);
    expect(folders.map((f) => f.dir)).toContain(other);
    expect(folders.map((f) => f.dir)).toContain(repo);
  });

  test("listSessions and sessionsText name the Reasonix sessions and their titles", async () => {
    const list = await listSessions([repo], { env, prompts: false });
    const text = sessionsText(list);
    expect(text).toContain("Handle empty arguments");
    expect(text).toContain("Older topic");
    expect(text).toContain("Reasonix");
    expect(JSON.stringify(list)).not.toContain("superseded");
  });
});
