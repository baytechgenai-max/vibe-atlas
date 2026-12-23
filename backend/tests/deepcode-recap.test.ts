import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { DEEPCODE_NO_RESULT, deepcodeDir, deepcodeProjectCode, findDeepCodeSessions, isDeepCodeSession, newestDeepCodeFolders, parseDeepCodeSession } from "../src/deepcode-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { mainStory, MAIN_ID, OLD_ID, oldStory, OTHER_ID, ts, writeDeepCodeSession } from "./support/deepcode-fixture.mjs";

// Deep Code CLI (lessweb/deepcode-cli, tag v0.7.2, commit 09e1e49) keeps each session as a JSONL of SessionMessages
// under ~/.deepcode/projects/<project-code>/<session-id>.jsonl with sessions-index.json beside it. The fixtures
// (tests/support/deepcode-fixture.mjs) are hand-written from that source.

const ROOT = path.resolve(path.sep, "work", "app");
const jsonl = (records: unknown[]) => records.map((r) => JSON.stringify(r)).join("\n");
const at = (m: number, s = 0) => Math.round(ts(m, s) * 1000);

describe("Deep Code CLI session: JSONL messages onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseDeepCodeSession(jsonl(mainStory(ROOT)), ROOT, undefined, meta);
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("each tool call is one call; tools mapped; AskUserQuestion, UpdatePlan and MCP calls counted but not touches", () => {
    expect(session.agent).toBe("deepcode");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(17);
    expect(session.subagents).toBe(0);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "read:read",
      "edit:edit",
      "bash:run",
      "write:edit",
      "bash:run",
      "edit:edit",
      "edit:edit",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
      "edit:edit",
      "read:read",
      "bash:run",
    ]);
    expect(session.touches[0]!.paths).toEqual([path.join(ROOT, "src", "sum.ts")]);
    expect(recap.source).toBe("deepcode");
    expect(recap.reads.files).toBe(2);
  });

  test("files and line counts from the diff details; an edit's file from the snippet a read registered; a new file; a failed edit", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/sum.md", "src/sum.ts", "tests/sum.test.ts"]);
    // snippet_id s1 registered by the read; counts from diff_details (+2 -1).
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([1, 2, 1]);
    expect([byPath["docs/sum.md"]!.added, byPath["docs/sum.md"]!.created]).toEqual([3, true]);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed, byPath[".github/workflows/ci.yml"]!.created]).toEqual([1, 1, false]);
    expect(session.touches.find((t) => t.paths[0]?.endsWith("sum.test.ts"))!.signals?.skipsAdded).toBe(1);
    expect(recap.failedEdits).toBe(1);
    // The failed edit changed nothing and is not an edited file.
    expect(recap.edited.some((f) => f.path.endsWith("README.md"))).toBe(false);
  });

  test("times from createTime / updateTime; the first prompt, not the compaction summary or the tool follow-up", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(0, 35));
    expect(session.touches[0]!.at).toBe(at(0, 2));
    expect(session.touches[1]!.at).toBe(at(0, 4));
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
  });

  test("outcomes: exit codes from bash's metadata, a refused command, a timeout, a background run, no result", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary, t.background, t.notRun, t.timedOut, t.resultUnknown])).toEqual([
      ["npm test", 1, "fail", undefined, undefined, undefined, undefined],
      ["npm test", 0, "pass", undefined, undefined, undefined, undefined],
      ["git push --force origin fix", 0, undefined, undefined, undefined, undefined, undefined],
      ["npm run dev", undefined, undefined, true, undefined, undefined, undefined],
      ["rm -rf build", undefined, undefined, undefined, true, undefined, undefined],
      ["sleep 999", undefined, undefined, undefined, undefined, true, undefined],
      ["npm run lint", undefined, undefined, undefined, undefined, undefined, DEEPCODE_NO_RESULT],
    ]);
  });

  test("checklist: the passing run came after the last code edit; skip added, CI file, force push; lint unknown", () => {
    expect(item("tests")!.status).toBe("ok");
    expect(item("tests")!.detail).toContain("2 test runs in all");
    expect(item("tests-weakened")!.detail).toContain("tests/sum.test.ts: 1 skip added");
    expect(item("sensitive")!.files).toContain(".github/workflows/ci.yml");
    expect(item("commands")!.detail).toMatch(/force push/i);
    expect(review.items.some((i) => i.status === "unknown")).toBe(true);
  });

  test("the text recap names Deep Code CLI", () => {
    const text = recapText({ ...recap, review });
    expect(text).toContain("Deep Code CLI session");
    expect(text).toContain("1 edit failed and changed nothing.");
  });
});

describe("Deep Code CLI's results", () => {
  const one = (result: Record<string, unknown> | null, args: Record<string, unknown> = { command: "npm test" }) => {
    const c = { id: "call_x", name: "bash", args };
    const out: unknown[] = [
      { id: "u", sessionId: "s", role: "user", content: "go", contentParams: null, messageParams: null, compacted: false, visible: true, createTime: new Date(ts(0) * 1000).toISOString(), updateTime: new Date(ts(0) * 1000).toISOString() },
      { id: "a", sessionId: "s", role: "assistant", content: null, contentParams: null, messageParams: { tool_calls: [{ id: c.id, type: "function", function: { name: "bash", arguments: JSON.stringify(args) } }] }, compacted: false, visible: false, createTime: new Date(ts(0, 1) * 1000).toISOString(), updateTime: new Date(ts(0, 1) * 1000).toISOString() },
    ];
    if (result) out.push({ id: "t", sessionId: "s", role: "tool", content: JSON.stringify(result), contentParams: null, messageParams: { tool_call_id: c.id }, compacted: false, visible: true, createTime: new Date(ts(0, 2) * 1000).toISOString(), updateTime: new Date(ts(0, 2) * 1000).toISOString() });
    return parseDeepCodeSession(jsonl(out), ROOT).touches[0]!;
  };

  test("failed exit code, timeout, refused call, an error without an exit code", () => {
    const failed = one({ ok: false, name: "bash", output: "boom", error: "Command failed with exit code 2." });
    expect([failed.exit, failed.failed]).toEqual([2, true]);
    expect(one({ ok: false, name: "bash", error: "Command failed with exit code -9." }).exit).toBe(-9);
    expect(one({ ok: false, name: "bash", error: "Command timed out.", metadata: { exitCode: null, timedOut: true } }).timedOut).toBe(true);
    expect(one({ ok: false, name: "bash", error: "User denied the required permission for this tool call." }).notRun).toBe(true);
    expect(one({ ok: false, name: "bash", error: "The user has not authorized this tool call yet." }).notRun).toBe(true);
    const signal = one({ ok: false, name: "bash", error: "Command terminated by signal SIGKILL." });
    expect([signal.failed, signal.exit]).toEqual([true, undefined]);
    // Not the executor's JSON envelope (an older log): the text is the output; ok is unknown, so not an error.
    const plain = parseDeepCodeSession(
      jsonl([
        { id: "a", sessionId: "s", role: "assistant", messageParams: { tool_calls: [{ id: "c1", type: "function", function: { name: "bash", arguments: '{"command":"npm test"}' } }] }, createTime: "2026-12-20T12:00:00.000Z" },
        { id: "t", sessionId: "s", role: "tool", content: "Tests:       3 passed, 3 total", messageParams: { tool_call_id: "c1" }, createTime: "2026-12-20T12:00:01.000Z" },
      ]),
      ROOT,
    ).touches[0]!;
    expect([plain.exit, plain.summary]).toEqual([0, "pass"]);
  });

  test("a tool call whose arguments are not JSON is still counted; unknown roles and malformed lines skipped", () => {
    const parsed = parseDeepCodeSession(
      jsonl([
        { id: "a", sessionId: "s", role: "assistant", messageParams: { tool_calls: [{ id: "c1", type: "function", function: { name: "bash", arguments: "{not json" } }] }, createTime: "2026-12-20T12:00:00.000Z" },
        { id: "b", sessionId: "s", role: "tool", messageParams: null, createTime: "2026-12-20T12:00:01.000Z" },
      ]) + "\n{broken\n",
      ROOT,
    );
    expect([parsed.toolCalls, parsed.touches.length]).toEqual([1, 0]);
  });

  test("an edit with no diff details keeps the counts from old_string / new_string; write lines from the content", () => {
    const story = oldStory(ROOT);
    const parsed = parseDeepCodeSession(jsonl(story), ROOT);
    expect(buildRecap(parsed, [ROOT]).edited.map((f) => [f.path, f.added, f.removed, f.created])).toEqual([["README.md", 3, 0, true]]);
    // A write whose metadata says update is not marked created.
    const update = story.filter((m) => m.role !== "tool" || !String(m.content).includes('"create"'));
    const parsedUpdate = parseDeepCodeSession(jsonl(update), ROOT);
    expect(buildRecap(parsedUpdate, [ROOT]).edited[0]!.created).toBe(false);
  });
});

describe("Deep Code CLI's folders", () => {
  const unguarded = <T>(fn: () => T): T => {
    const saved = process.env.VIBE_ATLAS_DEEPCODE_DIR;
    delete process.env.VIBE_ATLAS_DEEPCODE_DIR;
    try {
      return fn();
    } finally {
      process.env.VIBE_ATLAS_DEEPCODE_DIR = saved;
    }
  };

  test("the project folder name: the path with separators as -, : removed; over 64 characters a hash suffix (getProjectCode)", () => {
    expect(deepcodeProjectCode("/home/ana/app", "linux", (p) => path.posix.resolve(p))).toBe("-home-ana-app");
    expect(deepcodeProjectCode("C:\\work\\shop", "win32", (p) => path.win32.resolve(p))).toBe("C-work-shop");
    const long = "/home/ana/" + "x".repeat(60) + "/app";
    const hash = createHash("sha256").update(long, "utf8").digest("hex").slice(0, 16);
    expect(deepcodeProjectCode(long, "linux", (p) => path.posix.resolve(p))).toBe(`app-${hash}`);
    // win32 hashes the lowercased resolved path.
    const winLong = "C:\\Users\\Ana\\" + "y".repeat(60) + "\\App";
    const winNormalized = path.win32.resolve(winLong).toLowerCase();
    const winHash = createHash("sha256").update(winNormalized, "utf8").digest("hex").slice(0, 16);
    expect(deepcodeProjectCode(winLong, "win32", (p) => path.win32.resolve(p))).toBe(`App-${winHash}`);
    // A long folder name keeps its first 47 characters; a name that sanitizes to nothing becomes "project".
    expect(deepcodeProjectCode("/" + "z".repeat(80), "linux", (p) => path.posix.resolve(p))).toBe(`${"z".repeat(47)}-${createHash("sha256").update("/" + "z".repeat(80), "utf8").digest("hex").slice(0, 16)}`);
    expect(deepcodeProjectCode("/x/" + "?".repeat(70), "linux", (p) => path.posix.resolve(p))).toBe(`project-${createHash("sha256").update("/x/" + "?".repeat(70), "utf8").digest("hex").slice(0, 16)}`);
  });

  test("the home folder: ~/.deepcode on every platform; VIBE_ATLAS_DEEPCODE_DIR overrides it", () => {
    unguarded(() => {
      expect(deepcodeDir({ HOME: "/home/ana" }, "linux")).toBe(path.posix.join("/home/ana", ".deepcode"));
      expect(deepcodeDir({ HOME: "/home/ana" }, "darwin")).toBe("/home/ana/.deepcode");
      expect(deepcodeDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32")).toBe(path.win32.join("C:\\Users\\Ana", ".deepcode"));
    });
    expect(deepcodeDir({ VIBE_ATLAS_DEEPCODE_DIR: "/scratch/d" }, "linux")).toBe("/scratch/d");
  });
});

describe("Deep Code CLI sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-deepcode-")));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, "my_repo");
  const sub = path.join(repo, "src");
  const other = path.join(tmp, "other");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  const home = path.join(tmp, "deepcode-home");
  const code = deepcodeProjectCode(repo, process.platform, (p) => path.resolve(p));
  const env = { VIBE_ATLAS_DEEPCODE_DIR: home, CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex") };
  const main = writeDeepCodeSession(home, repo, MAIN_ID, mainStory(repo), { code, index: { summary: "Fix sum rounding, add docs and CI", status: "completed" } });
  fs.utimesSync(main, new Date(at(0, 40)), new Date(at(0, 40)));
  const old = writeDeepCodeSession(home, repo, OLD_ID, oldStory(repo), { code });
  fs.utimesSync(old, new Date(at(0, 5) - 86_400_000), new Date(at(0, 5) - 86_400_000));
  // A file with no messages (only blank lines): skipped.
  const empty = path.join(path.dirname(main), "eeeeeeee-0000-4000-8000-000000000005.jsonl");
  fs.writeFileSync(empty, "\n\n");
  const otherFile = writeDeepCodeSession(home, other, OTHER_ID, oldStory(other), { code: deepcodeProjectCode(other, process.platform, (p) => path.resolve(p)) });
  fs.utimesSync(otherFile, new Date(at(0, 1)), new Date(at(0, 1)));

  test("findDeepCodeSessions: that folder's sessions, newest first; none for a subfolder", async () => {
    const found = await findDeepCodeSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLD_ID]);
    expect(found.every((s) => s.agent === "deepcode" && s.cwd === repo)).toBe(true);
    expect(found.some((s) => s.file === empty)).toBe(false);
    expect(path.basename(path.dirname(main))).toBe(code);
    expect(await findDeepCodeSessions([sub], env)).toEqual([]);
    expect((await findDeepCodeSessions([other], env)).map((s) => s.file)).toEqual([otherFile]);
  });

  test("findSessions reads Deep Code's next to the others; --agent deepcode narrows it", async () => {
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["deepcode", "deepcode"]);
    expect(await findSessions([repo], "qwen", env)).toEqual([]);
    expect((await findSessions([repo], "deepcode", env)).length).toBe(2);
    expect(parseArgs(["recap", "--agent", "deepcode"], {}).agent).toBe("deepcode");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });

  test("loadSession: messages with the title from sessions-index.json; the recap's checks", async () => {
    const [latest] = await findSessions([repo], "deepcode", env);
    const meta: TranscriptMeta = {};
    const parsed = await loadSession(latest!, repo, meta);
    expect(parsed.agent).toBe("deepcode");
    expect(parsed.toolCalls).toBe(17);
    expect(parsed.touches.find((t) => t.tool === "edit")!.paths).toEqual([path.join(repo, "src", "sum.ts")]);
    expect([meta.title, meta.titleKind]).toEqual(["Fix sum rounding, add docs and CI", "ai"]);
    const recap = buildRecap(parsed, [repo]);
    expect(recap.checks.filter((c) => c.kind === "test").map((c) => `${c.command}:${c.outcome}`)).toEqual(["npm test:fail", "npm test:pass"]);
  });

  test("a file given by path: Deep Code's JSONL, and a Claude Code JSONL is not mistaken for it", async () => {
    expect(await isDeepCodeSession(main)).toBe(true);
    expect(await agentOfFile(main)).toBe("deepcode");
    const claude = path.join(tmp, "claude.jsonl");
    fs.writeFileSync(claude, JSON.stringify({ uuid: "u1", parentUuid: null, sessionId: "s", type: "user", cwd: repo, version: "2.1.0", timestamp: "2026-12-20T12:00:00.000Z", message: { role: "user", content: "hi" } }) + "\n");
    expect(await isDeepCodeSession(claude)).toBe(false);
    expect(await agentOfFile(claude)).toBe("claude-code");
    const byPath = await loadSession({ id: "x", file: main, modified: 0 }, repo);
    expect(byPath.agent).toBe("deepcode");
    expect(byPath.toolCalls).toBe(17);
    expect((await pickSession([], main, repo)).id).toBe(MAIN_ID);
  });

  test("sessions: rows for Deep Code CLI, titled by the index summary; --prompts adds the person's words", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    expect(list.total).toBe(2);
    const row = list.rows.find((r) => r.id === MAIN_ID)!;
    expect(row.agent).toBe("deepcode");
    expect(row.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect([row.title, row.titleFrom]).toEqual(["Fix sum rounding, add docs and CI", "agent"]);
    expect(sessionsText(list)).toContain("Deep Code CLI");
  });

  test("recap in a subfolder finds the folder above; newest folders anywhere come from sessions-index.json originalPath", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
    expect((await newestDeepCodeFolders(env)).map((f) => f.dir)).toEqual([repo, other]);
    expect((await newestSessionFolders("deepcode", env)).map((f) => [f.dir, f.agent])).toEqual([
      [repo, "deepcode"],
      [other, "deepcode"],
    ]);
  });
});
