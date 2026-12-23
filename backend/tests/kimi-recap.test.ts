import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { blockLines, findKimiSessions, isKimiSession, KIMI_NO_RESULT, KIMI_RUN_ERROR, kimiFolderName, kimiShareDir, newestKimiFolders, parseKimiSession } from "../src/kimi-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { backgroundStory, BG_AGENT, FG_AGENT, foregroundStory, FORK_ID, forkStory, MAIN_ID, mainStory, OLD_ID, oldStory, ts, writeKimiSession } from "./support/kimi-fixture.mjs";

// Kimi CLI (MoonshotAI/kimi-cli, tag 1.52.0) records each session's wire messages in
// <share>/sessions/<MD5 of the folder>/<session id>/wire.jsonl. The fixtures (tests/support/kimi-fixture.mjs) are
// hand-written from that source.

const ROOT = path.resolve(path.sep, "work", "app");
const jsonl = (records: unknown[]) => records.map((r) => JSON.stringify(r)).join("\n");
const at = (m: number, s = 0) => Math.round(ts(m, s) * 1000);

describe("Kimi CLI session: wire messages onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseKimiSession(jsonl(mainStory(ROOT)), ROOT, undefined, meta);
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("each ToolCall is one call (a retried step's is not); tools mapped; the sub-agent's calls from its forwarded events", () => {
    expect(session.agent).toBe("kimi");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(20);
    expect(session.subagents).toBe(1);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "ReadFile:read",
      "Glob:search",
      "Grep:search",
      "StrReplaceFile:edit",
      "Shell:run",
      "WriteFile:edit",
      "StrReplaceFile:edit",
      "StrReplaceFile:edit",
      "Shell:run",
      "StrReplaceFile:edit",
      "WriteFile:edit",
      "Shell:run",
      "Shell:run",
      "Shell:run",
      "Shell:run",
      "Shell:run",
      "ReadFile:read",
      "Shell:run",
    ]);
    expect(session.touches.some((t) => t.command === "npm run build")).toBe(false);
    expect(session.touches[0]!.paths).toEqual([path.join(ROOT, "src", "sum.ts")]);
    expect(session.touches[2]!.paths).toEqual([path.join(ROOT, "src")]);
    expect(recap.source).toBe("kimi");
    expect(recap.reads.files).toBe(2);
    expect(recap.reads.searches).toBe(2);
  });

  test("files and line counts from Kimi CLI's diff blocks (context lines set aside); a new file; a failed edit", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/sum.md", "src/sum.ts", "tests/sum.test.ts"]);
    // +2 -1, then a block with two changes and a context line between them: +2 -2.
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 4, 3]);
    expect([byPath["docs/sum.md"]!.added, byPath["docs/sum.md"]!.created]).toEqual([3, true]);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed, byPath[".github/workflows/ci.yml"]!.created]).toEqual([4, 1, false]);
    expect(session.touches.find((t) => t.paths[0]?.endsWith("sum.test.ts"))!.signals?.skipsAdded).toBe(1);
    expect(recap.failedEdits).toBe(1);
  });

  test("times in Unix seconds, the first prompt (not the sub-agent's task), a steer counts as the person", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(15));
    expect(session.touches[0]!.at).toBe(at(0, 6));
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
  });

  test("outcomes: exit codes from Shell's messages, a rejected command, a timeout, a background run, no result", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary, t.background, t.notRun, t.timedOut, t.resultUnknown])).toEqual([
      ["npm test", 1, "fail", undefined, undefined, undefined, undefined],
      ["npm test", 0, undefined, undefined, undefined, undefined, undefined],
      ["git push --force origin fix", 0, undefined, undefined, undefined, undefined, undefined],
      ["npm run dev", undefined, undefined, true, undefined, undefined, undefined],
      ["rm -rf build", undefined, undefined, undefined, true, undefined, undefined],
      ["sleep 999", undefined, undefined, undefined, undefined, true, undefined],
      ["npm run lint", undefined, undefined, undefined, undefined, undefined, KIMI_NO_RESULT],
      ["npm test -- other", 0, "pass", undefined, undefined, undefined, undefined],
    ]);
  });

  test("checklist: code changed after the passing run; skip added, CI file, force push; lint unknown", () => {
    expect(item("tests")!.status).toBe("look");
    expect(item("tests")!.files).toEqual(["src/sum.ts"]);
    expect(item("tests-weakened")!.detail).toContain("tests/sum.test.ts: 1 skip added");
    expect(item("sensitive")!.files).toContain(".github/workflows/ci.yml");
    expect(item("commands")!.detail).toMatch(/force push/i);
    expect(review.items.some((i) => i.status === "unknown")).toBe(true);
  });

  test("the text recap names Kimi CLI", () => {
    const text = recapText({ ...recap, review });
    expect(text).toContain("Kimi CLI session");
    expect(text).toContain("1 edit failed and changed nothing.");
  });
});

describe("Kimi CLI's results", () => {
  const one = (value: Record<string, unknown> | null, args: Record<string, unknown> = { command: "npm test" }) => {
    const records: unknown[] = [{ timestamp: ts(0), message: { type: "ToolCall", payload: { type: "function", id: "c1", function: { name: "Shell", arguments: JSON.stringify(args) }, extras: null } } }];
    if (value) records.push({ timestamp: ts(0, 9), message: { type: "ToolResult", payload: { tool_call_id: "c1", return_value: { output: "", display: [], extras: null, ...value } } } });
    return parseKimiSession(jsonl(records), ROOT).touches[0]!;
  };

  test("a failed exit code, a signal's negative one, an error while running, a hook's block", () => {
    const failed = one({ is_error: true, message: "Command failed with exit code: 2.", output: "boom" });
    expect([failed.exit, failed.failed]).toEqual([2, true]);
    expect(one({ is_error: true, message: "Command failed with exit code: -9." }).exit).toBe(-9);
    expect(one({ is_error: true, message: "Command execution failed: [Errno 2] No such file or directory" }).resultUnknown).toBe(KIMI_RUN_ERROR);
    expect(one({ is_error: true, message: "Blocked by PreToolUse hook: no rm" }).notRun).toBe(true);
  });

  test("an output given as content parts; a tool call whose arguments are not JSON is still counted", () => {
    expect(one({ is_error: false, message: "Command executed successfully.", output: [{ type: "text", text: "Tests:       3 passed, 3 total" }] }).summary).toBe("pass");
    const records = [{ timestamp: ts(0), message: { type: "ToolCall", payload: { type: "function", id: "c1", function: { name: "Shell", arguments: "{not json" }, extras: null } } }];
    const parsed = parseKimiSession(jsonl(records), ROOT);
    expect([parsed.toolCalls, parsed.touches.length]).toEqual([1, 0]);
  });

  test("an edit from a version with no diff blocks keeps the counts from its arguments", () => {
    const parsed = parseKimiSession(jsonl(oldStory(ROOT)), ROOT);
    expect(buildRecap(parsed, [ROOT]).edited.map((f) => [f.path, f.added, f.removed])).toEqual([["README.md", 3, 0]]);
  });

  test("blockLines: a line diff of a block, context kept out", () => {
    expect(blockLines("a\nb\nc\nd", "a\nB\nc\nD")).toEqual({ added: ["B", "D"], removed: ["b", "d"] });
    expect(blockLines("", "x\ny")).toEqual({ added: ["x", "y"], removed: [] });
  });

  test("a /fork session: the records copied from the session it came from are skipped", () => {
    const parsed = parseKimiSession(jsonl(forkStory(ROOT)), ROOT, undefined, undefined, { copiedUntil: at(0, 30) });
    expect(parsed.touches.map((t) => `${t.tool}:${t.paths[0]}`)).toEqual([`ReadFile:${path.join(ROOT, "docs", "sum.md")}`]);
    expect(parsed.firstPrompt).toBe(at(20));
  });
});

describe("Kimi CLI's folders", () => {
  /** Runs `fn` without this process's VIBE_ATLAS_KIMI_DIR (the preload's guard), so the env given is what counts. */
  const unguarded = <T>(fn: () => T): T => {
    const saved = process.env.VIBE_ATLAS_KIMI_DIR;
    delete process.env.VIBE_ATLAS_KIMI_DIR;
    try {
      return fn();
    } finally {
      process.env.VIBE_ATLAS_KIMI_DIR = saved;
    }
  };

  test("the sessions folder name: the hex MD5 of the folder's path", () => {
    expect(kimiFolderName("/home/ana/app")).toMatch(/^[0-9a-f]{32}$/);
    // MD5("") and MD5("a"): the well-known values.
    expect(kimiFolderName("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(kimiFolderName("a")).toBe("0cc175b9c0f1b6a831c399e269772661");
  });

  test("the share folder: ~/.kimi, or $KIMI_SHARE_DIR as given (relative from the current folder)", () => {
    unguarded(() => {
      expect(kimiShareDir({ HOME: "/home/ana" }, "linux", "/work/app")).toBe(path.posix.join("/home/ana", ".kimi"));
      expect(kimiShareDir({ HOME: "/home/ana" }, "darwin", "/work/app")).toBe("/home/ana/.kimi");
      expect(kimiShareDir({ HOME: "/home/ana", KIMI_SHARE_DIR: "/srv/kimi" }, "linux", "/work/app")).toBe("/srv/kimi");
      expect(kimiShareDir({ HOME: "/home/ana", KIMI_SHARE_DIR: "cfg/kimi" }, "linux", "/work/app")).toBe("/work/app/cfg/kimi");
      expect(kimiShareDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32", "C:\\work\\app")).toBe(path.win32.join("C:\\Users\\Ana", ".kimi"));
      expect(kimiShareDir({ USERPROFILE: "C:\\Users\\Ana", KIMI_SHARE_DIR: "D:\\kimi" }, "win32", "C:\\work\\app")).toBe("D:\\kimi");
    });
    expect(kimiShareDir({ VIBE_ATLAS_KIMI_DIR: "/scratch/k" }, "linux")).toBe("/scratch/k");
  });
});

describe("Kimi CLI sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-kimi-")));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, "my_repo");
  const sub = path.join(repo, "src");
  const other = path.join(tmp, "other");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  const share = path.join(tmp, "kimi");
  const env = { VIBE_ATLAS_KIMI_DIR: share, VIBE_ATLAS_QWEN_DIR: path.join(tmp, "qwen"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex") };
  const main = writeKimiSession(share, repo, MAIN_ID, mainStory(repo), {
    state: { custom_title: "Fix sum rounding, add docs and CI", title_generated: true },
    subagents: { [FG_AGENT]: foregroundStory(repo), [BG_AGENT]: backgroundStory(repo) },
  });
  fs.utimesSync(main, new Date(at(16)), new Date(at(16)));
  const old = writeKimiSession(share, repo, OLD_ID, oldStory(repo));
  fs.utimesSync(old, new Date(at(1)), new Date(at(1)));
  const fork = writeKimiSession(share, repo, FORK_ID, forkStory(repo), { state: { custom_title: "Fork: Fix sum rounding", title_generated: true, wire_mtime: ts(0, 30) } });
  fs.utimesSync(fork, new Date(at(21)), new Date(at(21)));
  // A session folder with only the metadata line (started, nothing said): not a session.
  const empty = writeKimiSession(share, repo, "eeeeeeee-0000-4000-8000-000000000005", [{ type: "metadata", protocol_version: "1.10" }]);
  const otherFile = writeKimiSession(share, other, "99999999-0000-4000-8000-000000000009", oldStory(other));
  fs.utimesSync(otherFile, new Date(at(0)), new Date(at(0)));

  test("findKimiSessions: that folder's sessions, newest first; none for a subfolder; an empty one skipped", async () => {
    const found = await findKimiSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([FORK_ID, MAIN_ID, OLD_ID]);
    expect(found.every((s) => s.agent === "kimi" && s.cwd === repo)).toBe(true);
    expect(found.some((s) => s.file === empty)).toBe(false);
    expect(path.basename(path.dirname(path.dirname(main)))).toBe(kimiFolderName(repo));
    expect(await findKimiSessions([sub], env)).toEqual([]);
    expect((await findKimiSessions([other], env)).map((s) => s.file)).toEqual([otherFile]);
  });

  test("findSessions reads Kimi CLI's next to the others; --agent kimi narrows it", async () => {
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["kimi", "kimi", "kimi"]);
    expect(await findSessions([repo], "qwen", env)).toEqual([]);
    expect((await findSessions([repo], "kimi", env)).length).toBe(3);
    expect(parseArgs(["recap", "--agent", "kimi"], {}).agent).toBe("kimi");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });

  test("loadSession: the session with its foreground sub-agent once and its background one from its own log", async () => {
    const [, latest] = await findSessions([repo], "kimi", env);
    const meta: TranscriptMeta = {};
    const parsed = await loadSession(latest!, repo, meta);
    expect(parsed.agent).toBe("kimi");
    expect(parsed.toolCalls).toBe(21);
    expect(parsed.subagents).toBe(2);
    expect([meta.title, meta.titleKind]).toEqual(["Fix sum rounding, add docs and CI", "ai"]);
    const recap = buildRecap(parsed, [repo]);
    expect(recap.checks.filter((c) => c.kind === "test").map((c) => c.outcome)).toEqual(["fail", "pass", "pass", "pass"]);
  });

  test("a /fork session: only its own turn, not the copied one", async () => {
    const [forked] = await findSessions([repo], "kimi", env);
    const parsed = await loadSession(forked!, repo);
    expect(parsed.toolCalls).toBe(1);
    expect(parsed.touches.map((t) => t.tool)).toEqual(["ReadFile"]);
  });

  test("a file given by path: Kimi CLI's wire log, with or without its metadata line", async () => {
    expect(await isKimiSession(main)).toBe(true);
    expect(await isKimiSession(old)).toBe(true);
    expect(await agentOfFile(main)).toBe("kimi");
    expect(await agentOfFile(old)).toBe("kimi");
    const claude = path.join(tmp, "claude.jsonl");
    fs.writeFileSync(claude, JSON.stringify({ uuid: "u1", parentUuid: null, sessionId: "s", type: "user", cwd: repo, version: "2.1.0", message: { role: "user", content: "hi" } }) + "\n");
    expect(await isKimiSession(claude)).toBe(false);
    expect(await agentOfFile(claude)).toBe("claude-code");
    const byPath = await loadSession({ id: "x", file: main, modified: 0 }, repo);
    expect(byPath.agent).toBe("kimi");
    expect(byPath.subagents).toBe(2);
    // The file or its folder given to --session: the folder's name is the id.
    expect((await pickSession([], main, repo)).id).toBe(MAIN_ID);
    expect((await pickSession([], path.dirname(main), repo)).file).toBe(main);
  });

  test("sessions: rows for Kimi CLI, titled by its state.json title; --prompts adds the person's words", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    expect(list.total).toBe(3);
    const row = list.rows.find((r) => r.id === MAIN_ID)!;
    expect(row.agent).toBe("kimi");
    expect(row.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect([row.title, row.titleFrom]).toEqual(["Fix sum rounding, add docs and CI", "agent"]);
    expect(sessionsText(list)).toContain("Kimi CLI");
  });

  test("recap in a subfolder finds the folder above; the newest folders anywhere come from kimi.json", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
    expect((await newestKimiFolders(env)).map((f) => f.dir)).toEqual([repo, other]);
    expect((await newestSessionFolders("kimi", env)).map((f) => [f.dir, f.agent])).toEqual([
      [repo, "kimi"],
      [other, "kimi"],
    ]);
  });
});
