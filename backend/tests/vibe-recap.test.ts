import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { findVibeSessions, isVibeSession, loadVibeSession, newestVibeFolders, parseVibeSession, VIBE_CANCELLED, VIBE_NO_RESULT, VIBE_UNTIMED, vibeHomeDir, vibeSaveDir, vibeTagged } from "../src/vibe-session.ts";
import { assistant, iso, MAIN_ID, mainStory, OLD_ID, oldStory, tool, user, writeVibeSession } from "./support/vibe-fixture.mjs";

// Mistral Vibe (mistralai/mistral-vibe, tag v3.2.7) writes each session as <VIBE_HOME>/logs/session/session_<stamp>_<id>/ with
// meta.json and messages.jsonl. The fixtures (tests/support/vibe-fixture.mjs) are hand-written from that source.

const ROOT = path.resolve(path.sep, "work", "app");
const jsonl = (messages: unknown[]) => messages.map((m) => JSON.stringify(m)).join("\n");

describe("Mistral Vibe session: LLMMessage records onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseVibeSession(jsonl(mainStory(ROOT)), ROOT, undefined, meta);
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("every tool call is counted; tools mapped; a task and an MCP tool are calls only; no times in the log", () => {
    expect(session.agent).toBe("vibe");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(17);
    expect(session.subagents).toBe(0);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "read_file:read",
      "grep:search",
      "edit:edit",
      "bash:run",
      "write_file:edit",
      "edit:edit",
      "edit:edit",
      "bash:run",
      "edit:edit",
      "bash:run",
      "write_file:edit",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
    ]);
    expect(session.touches[0]!.paths).toEqual([path.join(ROOT, "src", "sum.ts")]);
    expect(session.touches[1]!.paths).toEqual([path.join(ROOT, "src")]);
    expect(session.untimed).toBe(VIBE_UNTIMED);
    expect(session.start).toBeUndefined();
    expect(session.end).toBeUndefined();
    expect(recap.source).toBe("vibe");
    expect(recap.reads.files).toBe(1);
    expect(recap.reads.searches).toBe(1);
  });

  test("files and line counts from the edit arguments (common lines set aside); a new file; a failed edit", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/sum.md", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 3, 2]);
    expect([byPath["docs/sum.md"]!.added, byPath["docs/sum.md"]!.removed]).toEqual([3, 0]);
    expect(byPath["docs/sum.md"]!.created).toBe(false);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed]).toEqual([4, 0]);
    expect([byPath["tests/sum.test.ts"]!.added, byPath["tests/sum.test.ts"]!.removed]).toEqual([1, 1]);
    expect(session.touches.find((t) => t.paths[0]?.endsWith("sum.test.ts"))!.signals?.skipsAdded).toBe(1);
    expect(session.touches.find((t) => t.paths[0]?.endsWith("missing.ts"))!.failed).toBe(true);
    expect(recap.failedEdits).toBe(1);
  });

  test("the first prompt: the person's first user message, not an injected note or a task's own text", () => {
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
  });

  test("outcomes: exit codes from bash's results; a rejected command, a timeout, a background run, no result", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary, t.background, t.notRun, t.timedOut, t.resultUnknown])).toEqual([
      ["npm test", 1, "fail", undefined, undefined, undefined, undefined],
      ["npm test", 0, "pass", undefined, undefined, undefined, undefined],
      ["git push --force origin main", 0, undefined, undefined, undefined, undefined, undefined],
      ["npm run dev", undefined, undefined, true, undefined, undefined, undefined],
      ["rm -rf build", undefined, undefined, undefined, true, undefined, undefined],
      ["sleep 999", undefined, undefined, undefined, undefined, true, undefined],
      ["npm run lint", undefined, undefined, undefined, undefined, undefined, VIBE_NO_RESULT],
    ]);
  });

  test("checklist: the log has no per-call times, so the tests item cannot say what came after; skip added, CI file, force push; lint unknown", () => {
    expect(item("tests")!.status).toBe("ok");
    expect(item("tests")!.detail).toContain("after the last code edit");
    expect(item("tests-weakened")!.detail).toContain("tests/sum.test.ts: 1 skip added");
    expect(item("sensitive")!.files).toContain(".github/workflows/ci.yml");
    expect(item("commands")!.detail).toMatch(/force push/i);
    expect(review.items.some((i) => i.status === "unknown")).toBe(true);
  });

  test("the text recap names Mistral Vibe", () => {
    const text = recapText({ ...recap, review });
    expect(text).toContain("Mistral Vibe session");
    expect(text).toContain("1 edit failed and changed nothing.");
  });
});

describe("Mistral Vibe's results", () => {
  const one = (content: string, output?: Record<string, unknown>, options: { cancelled?: boolean } = {}) => {
    const a = assistant([["bash", { command: "npm test" }]]);
    return parseVibeSession(jsonl([a, tool(a.tool_calls[0]!.id, "bash", content, output, options)]), ROOT).touches[0]!;
  };

  test("CapturedShellResult: exit_code 0 or not; an error tag with an exit code keeps the code", () => {
    expect([one("", { command: "npm test", exit_code: 0 }).exit, one("", { command: "npm test", exit_code: 0 }).failed]).toEqual([0, undefined]);
    const failed = one("<tool_error>boom</tool_error>", { command: "npm test", exit_code: 2 });
    expect([failed.exit, failed.failed]).toEqual([2, true]);
  });

  test("ExperimentalBashResult: killed, timed_out, running, orphaned", () => {
    const killed = one("<tool_error>killed</tool_error>", { status: "killed", exit_code: null, output: "" });
    expect([killed.failed, killed.timedOut, killed.exit]).toEqual([true, undefined, undefined]);
    const timed = one("", { status: "timed_out", exit_code: null, output: "" });
    expect([timed.failed, timed.timedOut]).toEqual([true, true]);
    expect(one("", { status: "running", exit_code: null, output: "" }).resultUnknown).toBe(VIBE_CANCELLED);
    expect(one("", { status: "orphaned", exit_code: null, output: "" }).resultUnknown).toBe(VIBE_CANCELLED);
  });

  test("a cancellation: a skip never ran; one that had started is unknown; an error with no code is failed", () => {
    expect(one("<user_cancellation>Tool execution skipped by user.</user_cancellation>", { cancelled: true }, { cancelled: true }).notRun).toBe(true);
    expect(one("<user_cancellation>User cancelled the operation.</user_cancellation>", { cancelled: true }, { cancelled: true }).resultUnknown).toBe(VIBE_CANCELLED);
    const errored = one("<tool_error>Command failed to start</tool_error>", { exit_code: undefined });
    expect(errored.failed).toBe(true);
  });

  test("an older log with no tool_result: the message text alone; a call with no tool message is unknown", () => {
    const a = assistant([["write_file", { file_path: path.join(ROOT, "README.md"), content: "# app\n\nRun it.\n" }]]);
    const parsed = parseVibeSession(jsonl([a, tool(a.tool_calls[0]!.id, "write_file", "File written successfully.", undefined)]), ROOT);
    expect(buildRecap(parsed, [ROOT]).edited.map((f) => [f.path, f.added, f.removed])).toEqual([["README.md", 3, 0]]);
    const b = assistant([["bash", { command: "npm test" }]]);
    expect(parseVibeSession(jsonl([b]), ROOT).touches[0]!.resultUnknown).toBe(VIBE_NO_RESULT);
  });

  test("vibeTagged: the first known tag is taken off; unknown angle brackets stay", () => {
    expect(vibeTagged("<tool_error>bad <x></tool_error>")).toEqual({ tag: "tool_error", text: "bad <x>" });
    expect(vibeTagged("plain <b>text</b>")).toEqual({ tag: "", text: "plain <b>text</b>" });
    expect(vibeTagged("<user_cancellation>stopped</user_cancellation>")).toEqual({ tag: "user_cancellation", text: "stopped" });
  });

  test("an edit with an error tag changed nothing; a write_file with a replace_all edit counts from the arguments", () => {
    const a = assistant([["edit", { file_path: path.join(ROOT, "src", "a.ts"), old_string: "x", new_string: "y", replace_all: true }]]);
    const parsed = parseVibeSession(jsonl([a, tool(a.tool_calls[0]!.id, "edit", "<tool_error>nope</tool_error>", undefined)]), ROOT);
    expect(parsed.touches[0]!.failed).toBe(true);
    const b = assistant([["edit", { file_path: path.join(ROOT, "src", "b.ts"), old_string: "a\nb", new_string: "a\nB\nc", replace_all: false }]]);
    const parsedB = parseVibeSession(jsonl([b, tool(b.tool_calls[0]!.id, "edit", "edited", { file: "x", message: "m", old_string: "a\nb", new_string: "a\nB\nc" })]), ROOT);
    expect([parsedB.touches[0]!.added, parsedB.touches[0]!.removed]).toEqual([2, 1]);
  });

  test("a user prompt that is a slash command is not shown; injected messages are not prompts", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    parseVibeSession(jsonl([user("/help"), user("note", { injected: true }), user("do the thing")]), ROOT, undefined, meta);
    expect(meta.prompt).toBe("do the thing");
  });
});

describe("Mistral Vibe's folders", () => {
  /** Runs `fn` without this process's VIBE_ATLAS_VIBE_DIR (the preload's guard), so the env given is what counts. */
  const unguarded = async <T>(fn: () => Promise<T>): Promise<T> => {
    const saved = process.env.VIBE_ATLAS_VIBE_DIR;
    delete process.env.VIBE_ATLAS_VIBE_DIR;
    try {
      return await fn();
    } finally {
      process.env.VIBE_ATLAS_VIBE_DIR = saved;
    }
  };

  test("VIBE_HOME: ~/.vibe, or $VIBE_HOME with ~ expanded and a relative path from the current folder", () => {
    expect(vibeHomeDir({ HOME: "/home/ana" }, "linux", "/work/app")).toBe(path.posix.join("/home/ana", ".vibe"));
    expect(vibeHomeDir({ HOME: "/home/ana" }, "darwin", "/work/app")).toBe("/home/ana/.vibe");
    expect(vibeHomeDir({ HOME: "/home/ana", VIBE_HOME: "/srv/vibe" }, "linux", "/work/app")).toBe("/srv/vibe");
    expect(vibeHomeDir({ HOME: "/home/ana", VIBE_HOME: "~/alt" }, "linux", "/work/app")).toBe("/home/ana/alt");
    expect(vibeHomeDir({ HOME: "/home/ana", VIBE_HOME: "cfg/vibe" }, "linux", "/work/app")).toBe("/work/app/cfg/vibe");
    expect(vibeHomeDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32", "C:\\work\\app")).toBe(path.win32.join("C:\\Users\\Ana", ".vibe"));
    expect(vibeHomeDir({ USERPROFILE: "C:\\Users\\Ana", VIBE_HOME: "D:\\vibe" }, "win32", "C:\\work\\app")).toBe("D:\\vibe");
    expect(vibeHomeDir({ VIBE_ATLAS_VIBE_DIR: "/scratch/v" }, "linux")).toBe(path.posix.join(os.homedir(), ".vibe"));
  });

  test("the save folder: <VIBE_HOME>/logs/session, or session_logging.save_dir in config.toml; VIBE_ATLAS_VIBE_DIR wins", async () => {
    const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-vibe-home-")));
    // `tmp` is a real folder, so its path shape is this host's: ask for the host platform (a Windows path
    // is not absolute to path.posix) and join expectations the same way.
    const platform: NodeJS.Platform = process.platform === "win32" ? "win32" : "linux";
    const join = platform === "win32" ? path.win32.join : path.posix.join;
    try {
      fs.mkdirSync(path.join(tmp, ".vibe"), { recursive: true });
      await unguarded(async () => {
        expect(await vibeSaveDir({ HOME: tmp }, platform, tmp)).toBe(join(tmp, ".vibe", "logs", "session"));
        fs.writeFileSync(path.join(tmp, ".vibe", "config.toml"), `# my config\nmodel = "x"\n\n[session_logging]\nsave_dir = "~/vibe-logs" # where\nsession_prefix = "chat"\n`);
        expect(await vibeSaveDir({ HOME: tmp }, platform, tmp)).toBe(join(tmp, "vibe-logs"));
        fs.writeFileSync(path.join(tmp, ".vibe", "config.toml"), `[session_logging]\nsave_dir = ''\n`);
        expect(await vibeSaveDir({ HOME: tmp }, platform, tmp)).toBe(join(tmp, ".vibe", "logs", "session"));
      });
      expect(await vibeSaveDir({ VIBE_ATLAS_VIBE_DIR: "/scratch/v" }, "linux", tmp)).toBe("/scratch/v");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Mistral Vibe sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-vibe-")));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, "my_repo");
  const sub = path.join(repo, "src");
  const other = path.join(tmp, "other");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  const save = path.join(tmp, "vibe");
  const env = { VIBE_ATLAS_VIBE_DIR: save, VIBE_ATLAS_KIMI_DIR: path.join(tmp, "kimi"), VIBE_ATLAS_QWEN_DIR: path.join(tmp, "qwen"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex") };
  const main = writeVibeSession(save, repo, MAIN_ID, mainStory(repo), { meta: { title: "Fix sum rounding, add docs and CI", title_source: "auto" } });
  fs.utimesSync(main, new Date(Date.parse(iso(16))), new Date(Date.parse(iso(16))));
  const old = writeVibeSession(save, repo, OLD_ID, oldStory(repo), { stamp: "20261219_090000", meta: { start_time: iso(0).replace("20T", "19T"), end_time: iso(1).replace("20T", "19T") } });
  fs.utimesSync(old, new Date(Date.parse(iso(1))), new Date(Date.parse(iso(1))));
  // A session folder with no messages (empty log, meta says total_messages is not 0): not a session.
  const empty = writeVibeSession(save, repo, "eeeeeeee-0000-4000-8000-000000000005", [], { meta: { total_messages: 3 } });
  // A session that moved folder: found from where it started too (origin_directory).
  const moved = writeVibeSession(save, other, "99999999-0000-4000-8000-000000000009", oldStory(other), { meta: { origin_directory: repo, environment: { working_directory: other } } });
  fs.utimesSync(moved, new Date(Date.parse(iso(0))), new Date(Date.parse(iso(0))));

  test("findVibeSessions: that folder's sessions, newest first; none for a subfolder; an empty one skipped", async () => {
    const found = await findVibeSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLD_ID, "99999999-0000-4000-8000-000000000009"]);
    expect(found.every((s) => s.agent === "vibe")).toBe(true);
    expect(found.some((s) => s.file === empty)).toBe(false);
    expect(path.basename(path.dirname(main))).toMatch(/^session_20261220_100000_/);
    expect(await findVibeSessions([sub], env)).toEqual([]);
    expect((await findVibeSessions([other], env)).map((s) => s.file)).toEqual([moved]);
  });

  test("findSessions reads Mistral Vibe's next to the others; --agent vibe narrows it", async () => {
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["vibe", "vibe", "vibe"]);
    expect(await findSessions([repo], "qwen", env)).toEqual([]);
    expect((await findSessions([repo], "vibe", env)).length).toBe(3);
    expect(parseArgs(["recap", "--agent", "vibe"], {}).agent).toBe("vibe");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });

  test("loadSession: meta.json gives the title and the span; the touches have no times of their own", async () => {
    const [latest] = await findSessions([repo], "vibe", env);
    const meta: TranscriptMeta = {};
    const parsed = await loadSession(latest!, repo, meta);
    expect(parsed.agent).toBe("vibe");
    expect(parsed.id).toBe(MAIN_ID);
    expect(parsed.toolCalls).toBe(17);
    expect([parsed.start, parsed.end]).toEqual([Date.parse(iso(0)), Date.parse(iso(15))]);
    expect([meta.title, meta.titleKind]).toEqual(["Fix sum rounding, add docs and CI", "ai"]);
    const recap = buildRecap(parsed, [repo]);
    expect(recap.checks.filter((c) => c.kind === "test").map((c) => c.outcome)).toEqual(["fail", "pass"]);
  });

  test("a manual title is the user's; a session with total_messages 0 is still a session", async () => {
    const dir = path.join(save, "session_20261218_080000_manual01");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ session_id: "manual01-0000-4000-8000-000000000000", start_time: iso(0), end_time: null, title: "My own title", title_source: "manual", environment: { working_directory: repo }, total_messages: 0 }));
    fs.writeFileSync(path.join(dir, "messages.jsonl"), "");
    const found = (await findVibeSessions([repo], env)).find((s) => s.id.startsWith("manual01"))!;
    const meta: TranscriptMeta = {};
    const parsed = await loadVibeSession(found, repo, meta);
    expect([parsed.toolCalls, parsed.touches.length, parsed.start, parsed.end]).toEqual([0, 0, Date.parse(iso(0)), found.modified]);
    expect([meta.title, meta.titleKind]).toEqual(["My own title", "custom"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("a file given by path: Mistral Vibe's messages.jsonl, by its LLMMessage shape, not Claude Code's", async () => {
    expect(await isVibeSession(main)).toBe(true);
    expect(await isVibeSession(old)).toBe(true);
    expect(await agentOfFile(main)).toBe("vibe");
    const claude = path.join(tmp, "claude.jsonl");
    fs.writeFileSync(claude, JSON.stringify({ uuid: "u1", parentUuid: null, sessionId: "s", type: "user", cwd: repo, version: "2.1.0", message: { role: "user", content: "hi" } }) + "\n");
    expect(await isVibeSession(claude)).toBe(false);
    expect(await agentOfFile(claude)).toBe("claude-code");
    const byPath = await loadSession({ id: "x", file: main, modified: 0 }, repo);
    expect([byPath.agent, byPath.id, byPath.toolCalls]).toEqual(["vibe", MAIN_ID, 17]);
    expect((await pickSession([], main, repo)).id).toBe(path.basename(path.dirname(main)));
    expect((await pickSession([], path.dirname(main), repo)).file).toBe(main);
  });

  test("sessions: rows for Mistral Vibe, titled by meta.json's title; --prompts adds the person's words", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    const row = list.rows.find((r) => r.id === MAIN_ID)!;
    expect(row.agent).toBe("vibe");
    expect(row.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect([row.title, row.titleFrom]).toEqual(["Fix sum rounding, add docs and CI", "agent"]);
    expect(sessionsText(list)).toContain("Mistral Vibe");
  });

  test("recap in a subfolder finds the folder above; the newest folders anywhere come from meta.json", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
    expect((await newestVibeFolders(env)).map((f) => f.dir)).toContain(repo);
    expect((await newestSessionFolders("vibe", env)).some((f) => f.dir === repo && f.agent === "vibe")).toBe(true);
  });
});
