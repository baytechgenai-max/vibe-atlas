import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { geminiProjectHash } from "../src/gemini-session.ts";
import {
  findQwenSessions,
  isQwenSession,
  newestQwenFolders,
  parseQwenSession,
  QWEN_NO_EXIT,
  QWEN_NO_RESULT,
  QWEN_STOPPED,
  qwenDisplay,
  qwenHome,
  qwenProjectName,
  qwenRuntimeDirs,
} from "../src/qwen-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { envelope, iso, legacyStory, LEGACY_ID, MAIN_ID, mainStory, OLD_ID, oldStory, subagentStory, writeQwenLegacy, writeQwenSession } from "./support/qwen-fixture.mjs";

// Qwen Code (QwenLM/qwen-code, tag v0.30.9) records each session as ChatRecordingService's JSONL under
// <runtime>/projects/<project>/chats/<session id>.jsonl; before v0.4.0 it wrote Gemini CLI's older one-object format
// under tmp/<SHA-256>/chats. The fixtures (tests/support/qwen-fixture.mjs) are hand-written from that source.

const ROOT = path.resolve(path.sep, "work", "app");
const jsonl = (records: unknown[]) => records.map((r) => JSON.stringify(r)).join("\n");
const at = (m: number, s = 0) => Date.parse(iso(m, s));

describe("Qwen Code session: records onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseQwenSession(jsonl(mainStory(ROOT)), ROOT, undefined, meta);
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("each functionCall is one call; tools mapped; a /branch copy and a notification are not the session's", () => {
    expect(session.agent).toBe("qwen");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(17);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "read_file:read",
      "grep_search:search",
      "glob:search",
      "list_directory:search",
      "edit:edit",
      "run_shell_command:run",
      "write_file:edit",
      "edit:edit",
      "edit:edit",
      "run_shell_command:run",
      "edit:edit",
      "write_file:edit",
      "run_shell_command:run",
      "run_shell_command:run",
      "run_shell_command:run",
      "run_shell_command:run",
      "run_shell_command:run",
    ]);
    expect(session.touches.some((t) => t.paths.some((p) => p.endsWith("forked.ts")))).toBe(false);
    expect(recap.source).toBe("qwen");
    expect(recap.reads.files).toBe(1);
    expect(recap.reads.searches).toBe(3);
  });

  test("files and line counts from the diff Qwen Code kept (one in a display envelope); a new file; a failed edit", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/sum.md", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 3, 2]);
    expect(byPath["docs/sum.md"]!.created).toBe(true);
    expect(byPath["docs/sum.md"]!.added).toBe(3);
    // An overwrite: the diff's +4 -1, not a new file.
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed, byPath[".github/workflows/ci.yml"]!.created]).toEqual([4, 1, false]);
    // The skip came out of the enveloped display's diff.
    expect(session.touches.find((t) => t.paths[0]?.endsWith("sum.test.ts"))!.signals?.skipsAdded).toBe(1);
    expect(recap.failedEdits).toBe(1);
  });

  test("times, the prompt and Qwen Code's own title", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(12));
    expect(session.touches[0]!.at).toBe(at(0, 6));
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect([meta.title, meta.titleKind]).toEqual(["Fix sum rounding, add docs and CI", "ai"]);
  });

  test("outcomes: exit codes from the shell display, a declined command, a timeout, a background run, no result", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary, t.background, t.notRun, t.timedOut, t.resultUnknown])).toEqual([
      ["npm test", 1, "fail", undefined, undefined, undefined, undefined],
      ["npm test", 0, undefined, undefined, undefined, undefined, undefined],
      ["git push --force origin fix", 0, undefined, undefined, undefined, undefined, undefined],
      ["npm run dev", undefined, undefined, true, undefined, undefined, undefined],
      ["rm -rf build", undefined, undefined, undefined, true, undefined, undefined],
      ["sleep 999", undefined, undefined, undefined, undefined, true, undefined],
      ["npm run lint", undefined, undefined, undefined, undefined, undefined, QWEN_NO_RESULT],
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

  test("the text recap names Qwen Code", () => {
    const text = recapText({ ...recap, review });
    expect(text).toContain("Qwen Code session");
    expect(text).toContain("1 edit failed and changed nothing.");
  });
});

describe("Qwen Code's results: how a command ended without a display", () => {
  const one = (result: Record<string, unknown> | null, args: Record<string, unknown> = { command: "npm test" }) => {
    const records: unknown[] = [
      { uuid: "a", parentUuid: null, sessionId: "s", timestamp: iso(0), type: "assistant", cwd: ROOT, version: "0.30.9", message: { role: "model", parts: [{ functionCall: { id: "c1", name: "run_shell_command", args } }] } },
    ];
    if (result) records.push({ uuid: "b", parentUuid: "a", sessionId: "s", timestamp: iso(0, 9), type: "tool_result", cwd: ROOT, version: "0.30.9", ...result });
    return parseQwenSession(jsonl(records), ROOT).touches[0]!;
  };
  const response = (body: Record<string, unknown>) => ({ message: { role: "user", parts: [{ functionResponse: { id: "c1", name: "run_shell_command", response: body } }] } });
  const text = (code: string) => `Directory: (root)\nOutput (stdout and stderr combined): Tests: 2 passed, 2 total\nExecution Error: (none)\nExit Code: ${code}\nSignal: (none)\nProcess Group PGID: 7`;

  test("a sub-agent's result: the exit code from the text to the model (output, or error when it failed)", () => {
    expect(one({ ...response({ output: text("0") }), toolCallResult: { callId: "c1" } }).exit).toBe(0);
    const failed = one({ ...response({ error: text("2") }), toolCallResult: { callId: "c1" } });
    expect([failed.exit, failed.failed]).toEqual([2, true]);
  });

  test("no exit code anywhere: unknown, with the reason; a stopped run is unknown too, not 'never ran'", () => {
    expect(one({ ...response({ output: text("(none)") }), toolCallResult: { callId: "c1", status: "success" } }).resultUnknown).toBe(QWEN_NO_EXIT);
    const stopped = one({ ...response({ output: "Command was cancelled by user before it could complete." }), toolCallResult: { callId: "c1", status: "cancelled", resultDisplay: { type: "shell_result", version: 1, text: "", output: "", directory: ROOT, exitCode: null, signal: null, pid: 1, error: null, outcome: "cancelled", notices: [], truncated: false, outputFiles: [] } } });
    expect(stopped.resultUnknown).toBe(QWEN_STOPPED);
  });

  test("refused before it ran (an error with no shell output), or a start error in the display: never ran", () => {
    expect(one({ ...response({ error: "Command rejected by the permission policy." }), toolCallResult: { callId: "c1", status: "error" } }).notRun).toBe(true);
    const spawn = one({ ...response({ error: "spawn failed" }), toolCallResult: { callId: "c1", status: "error", resultDisplay: { type: "shell_result", version: 1, text: "", output: "", directory: ROOT, exitCode: null, signal: null, pid: null, error: "spawn ENOENT", outcome: "failed", notices: [], truncated: false, outputFiles: [] } } });
    expect(spawn.notRun).toBe(true);
  });

  test("a display envelope opens to the display; a broken one is no display", () => {
    const display = { type: "shell_result", exitCode: 3 };
    expect(qwenDisplay(envelope(display))).toEqual(display);
    expect(qwenDisplay({ $qwenDisplayEnvelope: 1, enc: "deflate", data: "not deflate" })).toBeUndefined();
    expect(qwenDisplay("Command exited with code: 3")).toBe("Command exited with code: 3");
  });

  test("an edit made inside exec (code mode): its display names the file", () => {
    const records = [
      { uuid: "b", parentUuid: null, sessionId: "s", timestamp: iso(1), type: "tool_result", subtype: "code_mode_tool_result", cwd: ROOT, version: "0.30.9", message: { role: "user", parts: [{ functionResponse: { id: "n1", name: "edit", response: { output: "ok" } } }] }, toolCallResult: { callId: "n1", status: "success", resultDisplay: { fileDiff: "@@ -1 +1 @@\n-a\n+b\n", fileName: "x.ts", filePath: path.join(ROOT, "src", "x.ts") } } },
    ];
    const parsed = parseQwenSession(jsonl(records), ROOT);
    expect(buildRecap(parsed, [ROOT]).edited.map((f) => [f.path, f.added, f.removed])).toEqual([["src/x.ts", 1, 1]]);
  });
});

describe("Qwen Code's folders", () => {
  /** Runs `fn` without this process's VIBE_ATLAS_QWEN_DIR (the preload's guard), so the env given is what counts. */
  const unguarded = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    const saved = process.env.VIBE_ATLAS_QWEN_DIR;
    delete process.env.VIBE_ATLAS_QWEN_DIR;
    try {
      return await fn();
    } finally {
      process.env.VIBE_ATLAS_QWEN_DIR = saved;
    }
  };

  test("the project folder name: each other character as '-', lower-cased on Windows", () => {
    expect(qwenProjectName("/home/ana/my_repo.v2", "linux")).toBe("-home-ana-my-repo-v2");
    expect(qwenProjectName("/Users/Ana/App", "darwin")).toBe("-Users-Ana-App");
    expect(qwenProjectName("C:\\Users\\Ana\\App", "win32")).toBe("c--users-ana-app");
  });

  test("the global folder: ~/.qwen, or $QWEN_HOME (~ and relative paths as Qwen Code takes them)", async () => {
    await unguarded(() => {
      expect(qwenHome({ HOME: "/home/ana" }, "linux", "/work/app")).toBe(path.posix.join("/home/ana", ".qwen"));
      expect(qwenHome({ HOME: "/home/ana", QWEN_HOME: "/srv/qwen" }, "darwin", "/work/app")).toBe("/srv/qwen");
      expect(qwenHome({ HOME: "/home/ana", QWEN_HOME: "~/q" }, "linux", "/work/app")).toBe("/home/ana/q");
      expect(qwenHome({ HOME: "/home/ana", QWEN_HOME: "cfg/q" }, "linux", "/work/app")).toBe("/work/app/cfg/q");
      expect(qwenHome({ USERPROFILE: "C:\\Users\\Ana" }, "win32", "C:\\work\\app")).toBe(path.win32.join("C:\\Users\\Ana", ".qwen"));
      expect(qwenHome({ USERPROFILE: "C:\\Users\\Ana", QWEN_HOME: "D:\\qwen" }, "win32", "C:\\work\\app")).toBe("D:\\qwen");
    });
    expect(qwenHome({ VIBE_ATLAS_QWEN_DIR: "/scratch/q" }, "linux")).toBe("/scratch/q");
  });

  test("runtime folders: $QWEN_RUNTIME_DIR, then advanced.runtimeOutputDir (project over user), then the global folder", async () => {
    const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-qwen-dirs-")));
    try {
      const home = path.join(tmp, "home");
      const project = path.join(tmp, "app");
      fs.mkdirSync(path.join(home, ".qwen"), { recursive: true });
      fs.mkdirSync(path.join(project, ".qwen"), { recursive: true });
      const global = path.join(home, ".qwen");
      await unguarded(async () => {
        expect(await qwenRuntimeDirs(project, { HOME: home, USERPROFILE: home })).toEqual([global]);
        fs.writeFileSync(path.join(global, "settings.json"), `{\n  // user\n  "advanced": { "runtimeOutputDir": "~/runtime" }\n}\n`);
        expect(await qwenRuntimeDirs(project, { HOME: home, USERPROFILE: home })).toEqual([path.join(home, "runtime"), global]);
        fs.writeFileSync(path.join(project, ".qwen", "settings.json"), JSON.stringify({ advanced: { runtimeOutputDir: "out/qwen" } }));
        expect(await qwenRuntimeDirs(project, { HOME: home, USERPROFILE: home })).toEqual([path.join(project, "out", "qwen"), global]);
        expect(await qwenRuntimeDirs(project, { HOME: home, USERPROFILE: home, QWEN_RUNTIME_DIR: path.join(tmp, "rt") })).toEqual([path.join(tmp, "rt"), path.join(project, "out", "qwen"), global]);
      });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Qwen Code sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-qwen-")));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, "my_repo");
  const sub = path.join(repo, "src");
  // Same project folder name as my_repo ('_' and '-' both become '-'): its records name another folder.
  const twin = path.join(tmp, "my-repo");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(twin, { recursive: true });
  const qwenDir = path.join(tmp, "qwen");
  const env = { VIBE_ATLAS_QWEN_DIR: qwenDir, VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex") };
  const main = writeQwenSession(qwenDir, repo, MAIN_ID, mainStory(repo), [subagentStory(repo)]);
  fs.utimesSync(main, new Date(at(13)), new Date(at(13)));
  const old = writeQwenSession(qwenDir, repo, OLD_ID, oldStory(repo));
  fs.utimesSync(old, new Date(at(1)), new Date(at(1)));
  const legacy = writeQwenLegacy(qwenDir, repo, legacyStory(repo));
  fs.utimesSync(legacy, new Date(2025, 9, 1), new Date(2025, 9, 1));
  const twinFile = writeQwenSession(qwenDir, twin, "99999999-0000-4000-8000-000000000009", oldStory(twin).map((r) => ({ ...r, sessionId: "99999999-0000-4000-8000-000000000009" })));
  fs.utimesSync(twinFile, new Date(at(0)), new Date(at(0)));

  test("findQwenSessions: the JSONL sessions with their sub-agents and the older format, newest first, only that folder", async () => {
    const found = await findQwenSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLD_ID, LEGACY_ID]);
    expect(found.every((s) => s.agent === "qwen")).toBe(true);
    expect(found[0]!.children?.length).toBe(1);
    expect(found[0]!.cwd).toBe(repo);
    expect(await findQwenSessions([sub], env)).toEqual([]);
    expect((await findQwenSessions([twin], env)).map((s) => s.file)).toEqual([twinFile]);
    expect(path.basename(path.dirname(path.dirname(legacy)))).toBe(geminiProjectHash(repo));
  });

  test("findSessions reads Qwen Code's next to the others; --agent qwen narrows it", async () => {
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["qwen", "qwen", "qwen"]);
    expect(await findSessions([repo], "gemini", env)).toEqual([]);
    expect((await findSessions([repo], "qwen", env)).length).toBe(3);
    expect(parseArgs(["recap", "--agent", "qwen"], {}).agent).toBe("qwen");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });

  test("loadSession: the session with its sub-agent; the older format through Gemini CLI's reader", async () => {
    const [latest, , oldest] = await findSessions([repo], "qwen", env);
    const parsed = await loadSession(latest!, repo);
    expect(parsed.agent).toBe("qwen");
    expect(parsed.toolCalls).toBe(19);
    expect(parsed.subagents).toBe(1);
    const recap = buildRecap(parsed, [repo]);
    expect(recap.checks.filter((c) => c.kind === "test").map((c) => c.outcome)).toEqual(["fail", "pass", "pass"]);
    const legacyParsed = await loadSession(oldest!, repo);
    expect(legacyParsed.agent).toBe("qwen");
    expect(buildRecap(legacyParsed, [repo]).edited.map((f) => [f.path, f.added, f.removed])).toEqual([["src/helper.ts", 1, 1]]);
  });

  test("a file given by path: Qwen Code's JSONL and older JSON are told from Gemini CLI's and Claude Code's", async () => {
    expect(await isQwenSession(main)).toBe(true);
    expect(await isQwenSession(legacy)).toBe(true);
    expect(await agentOfFile(main)).toBe("qwen");
    expect(await agentOfFile(legacy)).toBe("qwen");
    const claude = path.join(tmp, "claude.jsonl");
    fs.writeFileSync(claude, JSON.stringify({ uuid: "u1", parentUuid: null, sessionId: "s", type: "user", cwd: repo, version: "2.1.0", message: { role: "user", content: "hi" } }) + "\n");
    expect(await isQwenSession(claude)).toBe(false);
    const gemini = path.join(tmp, "session-gemini.json");
    fs.writeFileSync(gemini, JSON.stringify({ sessionId: "g", projectHash: "0", startTime: iso(0), lastUpdated: iso(0), messages: [{ id: "m", type: "gemini", content: "" }] }, null, 2));
    expect(await isQwenSession(gemini)).toBe(false);
    expect(await agentOfFile(gemini)).toBe("gemini");
    const byPath = await loadSession({ id: "x", file: main, modified: 0 }, repo);
    expect(byPath.agent).toBe("qwen");
    expect(byPath.subagents).toBe(1);
  });

  test("sessions: rows for Qwen Code, titled by its own title; --prompts adds the person's words", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    expect(list.total).toBe(3);
    expect(list.rows[0]!.agent).toBe("qwen");
    expect(list.rows[0]!.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect([list.rows[0]!.title, list.rows[0]!.titleFrom]).toEqual(["Fix sum rounding, add docs and CI", "agent"]);
    expect(sessionsText(list)).toContain("Qwen Code");
  });

  test("recap in a subfolder finds the folder above; the newest folders anywhere come from the records' cwd", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
    expect((await newestQwenFolders(env)).map((f) => f.dir)).toEqual([repo, twin]);
    expect((await newestSessionFolders("qwen", env)).map((f) => [f.dir, f.agent])).toEqual([
      [repo, "qwen"],
      [twin, "qwen"],
    ]);
  });
});
