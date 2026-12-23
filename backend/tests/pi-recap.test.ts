import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { PI_ABORTED, PI_NO_EXIT, PI_NO_RESULT, PiSession, findPiSessions, isPiSession, loadPiSession, newestPiFolders, parsePiSession, piAgentDir, piDefaultSessionDir, piEdits, piSessionDirName, piSessionDirs } from "../src/pi-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type ParsedSession, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { FORK_ID, MAIN_ID, OLD_ID, T0, forkTail, mainStory, oldStory, ts, writePiSession } from "./support/pi-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// pi (github.com/earendil-works/pi) stores each session as JSONL: a `{ type: "session", version, id, timestamp, cwd }`
// header, then tree entries (`id`, `parentId`, `timestamp`, `type`): `message` entries (system, user, assistant with
// toolCall blocks, toolResult, bashExecution) and `session_info` (`name`). The shapes come from tag v1.11.0 (commit
// 968e938: docs/session-format.md, docs/message-types.md, src/core/tools, src/extensions/mcp); the fixtures
// (support/pi-fixture.mjs) are written by hand, nothing was installed or run. The story: read, grep / find / ls, an edit
// with pi's patch, a write making a test, a failing run, a skip added, a failed edit, a passing run, a force push,
// rm -rf, the CI file, a legacy edit, a timeout, an abort, a signal kill, a blocked command, a `!` command, a /tree side
// branch read, an edit outside the folder, the session's name and a call with no result.

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-pi-")));
afterAll(() => removeTempDir(tmp));
const ROOT = path.join(tmp, "work", "app");
fs.mkdirSync(path.join(ROOT, "src"), { recursive: true });
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");
const text = (entries: readonly unknown[]) => entries.map((e) => JSON.stringify(e)).join("\n") + "\n";

function parse(entries: readonly unknown[] = mainStory(ROOT), meta?: TranscriptMeta): ParsedSession {
  return parsePiSession(text(entries), ROOT, undefined, meta);
}

describe("a pi session's entries onto the recap's touches", () => {
  const session = parse();
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);
  const touch = (n: number) => session.touches[n]!;

  test("tools mapped; relative paths from the session's folder; other tools are calls, not touches", () => {
    expect(session.agent).toBe("pi");
    expect(session.cwd).toBe(ROOT);
    // 21 tool calls; the person's `!` command is not one.
    expect(session.toolCalls).toBe(21);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}:${t.command ?? (rel(t.paths[0] ?? ROOT) || ".")}`)).toEqual([
      "read:read:src/sum.ts",
      "grep:search:src",
      "find:search:.",
      "ls:search:.",
      "edit:edit:src/sum.ts",
      "write:edit:tests/sum.test.ts",
      "bash:run:npm test",
      "edit:edit:tests/sum.test.ts",
      "edit:edit:src/missing.ts",
      "bash:run:npm test",
      "bash:run:git push --force origin fix",
      "bash:run:rm -rf build",
      "write:edit:.github/workflows/ci.yml",
      "edit:edit:src/sum.ts",
      "bash:run:sleep 999",
      "bash:run:npm run dev",
      "bash:run:kill -9 $$",
      "bash:run:curl http://example.com",
      "bashExecution:run:git status --short",
      "read:read:README.md",
      "edit:edit:../outside.txt",
      "bash:run:npm run lint",
    ]);
  });

  test("edit lines from pi's unified patch (else from the call); a write counts its content lines; a write is not marked new", () => {
    expect([touch(4).added, touch(4).removed, touch(4).created]).toEqual([2, 1, undefined]);
    expect([touch(5).added, touch(5).removed]).toEqual([5, 0]);
    expect([touch(7).added, touch(7).removed]).toEqual([1, 1]);
    // Legacy oldText / newText at the top, no patch in the result.
    expect([touch(13).added, touch(13).removed]).toEqual([1, 1]);
    expect(touch(20).added).toBe(1);
  });

  test("a failed edit did not happen", () => {
    expect(touch(8).failed).toBe(true);
    expect(recap.edited.map((f) => rel(f.path))).not.toContain("src/missing.ts");
    expect(recap.failedEdits).toBe(1);
  });

  test("a skipped test added in a patch is a signal: tests weakened is flagged", () => {
    expect(touch(7).signals?.skipsAdded).toBe(1);
    expect(item("tests-weakened")?.status).toBe("look");
    const withoutSkip = parse(mainStory(ROOT).filter((e) => !JSON.stringify(e).includes('"call_e2"')));
    expect(reviewOf(buildRecap(withoutSkip, [ROOT])).items.find((i) => i.id === "tests-weakened")?.status).toBe("ok");
  });

  test("commands: exit codes from pi's status line, timeouts, aborts, signals, blocked calls and no result", () => {
    expect([touch(6).exit, touch(6).failed, touch(6).summary]).toEqual([1, true, "fail"]);
    expect([touch(9).exit, touch(9).failed]).toEqual([0, undefined]);
    expect([touch(14).failed, touch(14).timedOut, touch(14).exit, touch(14).resultUnknown]).toEqual([true, true, undefined, undefined]);
    expect([touch(15).resultUnknown, touch(15).failed]).toEqual([PI_ABORTED, undefined]);
    expect([touch(16).resultUnknown, touch(16).exit]).toEqual([PI_NO_EXIT, undefined]);
    expect(touch(17).notRun).toBe(true);
    expect(touch(21).resultUnknown).toBe(PI_NO_RESULT);
  });

  test("a timeout with a fractional timeout (pi 1.6.1 writes the call's own seconds: 'Command timed out after 0.5 seconds') is a timeout, not a call that never ran", () => {
    const story = [
      { type: "session", version: 3, id: "11111111-0000-4000-8000-000000000001", timestamp: "2026-12-20T10:00:00.000Z", cwd: ROOT },
      { type: "message", id: "u1", parentId: null, timestamp: "2026-12-20T10:00:01.000Z", message: { role: "user", content: "run", timestamp: ts(0) } },
      { type: "message", id: "a1", parentId: "u1", timestamp: "2026-12-20T10:00:02.000Z", message: { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "sleep 5", timeout: 0.5 } }], timestamp: ts(0, 2) } },
      { type: "message", id: "r1", parentId: "a1", timestamp: "2026-12-20T10:00:03.000Z", message: { role: "toolResult", toolCallId: "c1", toolName: "bash", content: [{ type: "text", text: "started\n\nCommand timed out after 0.5 seconds" }], isError: true, timestamp: ts(0, 3) } },
      // The background-process sentence pi appends after the timeout text (#11613).
      { type: "message", id: "a2", parentId: "r1", timestamp: "2026-12-20T10:00:04.000Z", message: { role: "assistant", content: [{ type: "toolCall", id: "c2", name: "bash", arguments: { command: "npm run dev", timeout: 2.5 } }], timestamp: ts(0, 4) } },
      { type: "message", id: "r2", parentId: "a2", timestamp: "2026-12-20T10:00:05.000Z", message: { role: "toolResult", toolCallId: "c2", toolName: "bash", content: [{ type: "text", text: "Command timed out after 2.5 seconds. The shell exited with code 0 after 1.2 seconds, but background processes it started kept writing output until the timeout." }], isError: true, timestamp: ts(0, 5) } },
    ];
    const session = parse(story);
    expect([session.touches[0]!.timedOut, session.touches[0]!.failed, session.touches[0]!.notRun]).toEqual([true, true, undefined]);
    expect([session.touches[1]!.timedOut, session.touches[1]!.failed, session.touches[1]!.notRun]).toEqual([true, true, undefined]);
  });

  test("the person's `!` command is a run touch with its exit code, not a tool call", () => {
    expect([touch(18).tool, touch(18).exit, touch(18).command]).toEqual(["bashExecution", 0, "git status --short"]);
  });

  test("a /tree side branch ran too and is read with the session", () => {
    expect(rel(touch(19).paths[0]!)).toBe("README.md");
  });

  test("a path outside the folder is named; the checks and risky commands work as for the other agents", () => {
    expect(recap.outside.map((f) => path.basename(f.path))).toEqual(["outside.txt"]);
    expect(item("commands")?.detail).toMatch(/force push/);
    expect(item("sensitive")?.files).toEqual([".github/workflows/ci.yml"]);
    expect(recap.source).toBe("pi");
  });

  test("steps have the time of their result; the session its first and last message", () => {
    expect(session.start).toBe(T0);
    expect(session.firstPrompt).toBe(T0);
    expect(touch(4).at).toBe(ts(1, 2));
    const ats = session.touches.map((t) => t.at!);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
    expect(session.end).toBe(ts(14));
  });

  test("the first prompt goes to the meta only when asked; the session's name is its title", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    parse(mainStory(ROOT), meta);
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect(meta.title).toBe("Handle empty arguments");
    expect(meta.titleKind).toBe("custom");
    const quiet: TranscriptMeta = {};
    parse(mainStory(ROOT), quiet);
    expect(quiet.prompt).toBeUndefined();
    // A slash command is not a prompt.
    const slash: TranscriptMeta = { wantPrompt: true };
    const entries = mainStory(ROOT);
    entries[1] = { ...entries[1]!, message: { ...(entries[1] as { message: Record<string, unknown> }).message, content: "/compact" } };
    parse(entries, slash);
    expect(slash.prompt).toBeUndefined();
  });

  test("piEdits reads the edits array, a JSON string, one object and legacy fields", () => {
    expect(piEdits({ edits: [{ oldText: "a", newText: "b" }] })).toEqual([{ oldText: "a", newText: "b" }]);
    expect(piEdits({ edits: JSON.stringify([{ oldText: "a", newText: "b" }]) })).toEqual([{ oldText: "a", newText: "b" }]);
    expect(piEdits({ edits: { oldText: "a", newText: "b" } })).toEqual([{ oldText: "a", newText: "b" }]);
    expect(piEdits({ oldText: "a", newText: "b" })).toEqual([{ oldText: "a", newText: "b" }]);
    expect(piEdits({ edits: "not json" })).toEqual([]);
  });

  test("recapText names the pi session and its edits", () => {
    const out = recapText(buildRecap({ ...session, id: MAIN_ID }, [ROOT]));
    expect(out).toContain(`pi session ${MAIN_ID.slice(0, 8)}`);
    expect(out).toContain("Edited 3 files in 3 areas, +13 −3 lines");
  });
});

describe("pi session files on disk", () => {
  const agentDir = path.join(tmp, "agent");
  const old = path.join(tmp, "old-work", "app");
  fs.mkdirSync(path.join(old, "src"), { recursive: true });
  // Written once, in order of mtime: the main session newest, the fork just before it, the old one days earlier.
  const oldFile = writePiSession(agentDir, old, OLD_ID, oldStory(old), { version: 0, created: ts(0), mtime: ts(0) });
  const mainFile = writePiSession(agentDir, ROOT, MAIN_ID, mainStory(ROOT), { created: ts(0), mtime: ts(16) });
  const forkFile = writePiSession(agentDir, ROOT, FORK_ID, [...mainStory(ROOT), ...forkTail(ROOT)], { created: ts(20), parentSession: mainFile, mtime: ts(21) });
  const env = { VIBE_ATLAS_PI_DIR: agentDir };

  test("piAgentDir and the session folder name, per system", () => {
    const P = path.posix;
    const W = path.win32;
    const kept = process.env.VIBE_ATLAS_PI_DIR;
    delete process.env.VIBE_ATLAS_PI_DIR;
    try {
      expect(piAgentDir({ HOME: "/home/ana" }, "darwin")).toBe(P.join("/home/ana", ".pi", "agent"));
      expect(piAgentDir({ HOME: "/home/ana" }, "linux")).toBe(P.join("/home/ana", ".pi", "agent"));
      expect(piAgentDir({ HOME: "/home/ana", PI_CODING_AGENT_DIR: "~/cfg/pi" }, "darwin")).toBe(P.join("/home/ana", "cfg", "pi"));
      expect(piAgentDir({ HOME: "/home/ana", PI_CODING_AGENT_DIR: "rel/pi" }, "darwin", "/work/app")).toBe(P.join("/work/app", "rel/pi"));
      expect(piAgentDir({ USERPROFILE: "C:\\Users\\Ana Li" }, "win32")).toBe(W.join("C:\\Users\\Ana Li", ".pi", "agent"));
      expect(piAgentDir({ USERPROFILE: "C:\\Users\\Ana Li", PI_CODING_AGENT_DIR: "~\\cfg" }, "win32")).toBe(W.join("C:\\Users\\Ana Li", "cfg"));
      expect(piAgentDir({ VIBE_ATLAS_PI_DIR: "/o" }, "darwin")).toBe("/o");
      expect(piSessionDirName("/work/app")).toBe("--work-app--");
      expect(piSessionDirName("C:\\Work\\App")).toBe("--C--Work-App--");
      expect(piDefaultSessionDir("/work/app", { HOME: "/home/ana" }, "darwin")).toBe(P.join("/home/ana", ".pi", "agent", "sessions", "--work-app--"));
    } finally {
      if (kept !== undefined) process.env.VIBE_ATLAS_PI_DIR = kept;
    }
  });

  test("findPiSessions lists the folder's sessions (by header cwd), newest first", async () => {
    const found = await findPiSessions([ROOT], env);
    expect(found.map((s) => [s.id, s.agent, s.file])).toEqual([
      [FORK_ID, "pi", forkFile],
      [MAIN_ID, "pi", mainFile],
    ]);
    expect(found.every((s) => s.cwd === ROOT)).toBe(true);
    expect((await findPiSessions([old], env)).map((s) => s.id)).toEqual([OLD_ID]);
    expect(await findPiSessions([path.join(tmp, "nowhere")], env)).toEqual([]);
  });

  test("isPiSession reads the header, not other JSONL", async () => {
    expect(await isPiSession(mainFile)).toBe(true);
    expect(await isPiSession(oldFile)).toBe(true);
    expect(await isPiSession(forkFile)).toBe(true);
    const notPi = path.join(tmp, "not-pi.jsonl");
    fs.writeFileSync(notPi, `{"type":"user","message":{"role":"user","content":"hi"}}\n`);
    expect(await isPiSession(notPi)).toBe(false);
    expect(await isPiSession(path.join(tmp, "missing.jsonl"))).toBe(false);
    expect(await agentOfFile(mainFile)).toBe("pi");
  });

  test("loadPiSession reads the main session; the old version 1 file reads too", async () => {
    const [fork, main] = await findPiSessions([ROOT], env);
    const loaded = await loadSession(main!, ROOT, { wantPrompt: true });
    expect(loaded.agent).toBe("pi");
    expect(loaded.toolCalls).toBe(21);
    expect(loaded.touches.length).toBe(22);
    const older = await loadSession((await findPiSessions([old], env))[0]!, old);
    expect(older.toolCalls).toBe(1);
    expect(older.touches[0]?.added).toBe(3);
    expect(older.id).toBe(OLD_ID);
    void fork;
  });

  test("a /fork skips the entries copied from its parent: only its own turn counts", async () => {
    const fork = (await findPiSessions([ROOT], env)).find((s) => s.id === FORK_ID)!;
    const loaded = await loadPiSession(fork, ROOT);
    expect(loaded.id).toBe(FORK_ID);
    expect(loaded.toolCalls).toBe(1);
    expect(loaded.touches.map((t) => `${t.tool}:${rel(t.paths[0] ?? ROOT)}`)).toEqual(["read:README.md"]);
    // The copied prompt is not this session's prompt either.
    const meta: TranscriptMeta = { wantPrompt: true };
    await loadPiSession(fork, ROOT, meta);
    expect(meta.prompt).toBe("Now look at the docs");
  });

  test("a custom session folder ($PI_CODING_AGENT_SESSION_DIR) holds files directly and is filtered by header cwd", async () => {
    const custom = path.join(tmp, "custom-sessions");
    fs.mkdirSync(custom, { recursive: true });
    const otherCwd = path.join(tmp, "elsewhere");
    fs.mkdirSync(otherCwd, { recursive: true });
    const otherFile = path.join(custom, `2026-12-20T09-00-00-000Z_${OLD_ID}.jsonl`);
    fs.writeFileSync(otherFile, JSON.stringify({ type: "session", version: 3, id: OLD_ID, timestamp: "2026-12-20T09:00:00.000Z", cwd: otherCwd }) + "\n" + text(oldStory(otherCwd)));
    const customEnv = { VIBE_ATLAS_PI_DIR: agentDir, PI_CODING_AGENT_SESSION_DIR: custom };
    expect((await piSessionDirs(ROOT, customEnv)).map((d) => d.custom)).toEqual([true]);
    expect(await findPiSessions([ROOT], customEnv)).toEqual([]);
    expect((await findPiSessions([otherCwd], customEnv)).map((s) => s.id)).toEqual([OLD_ID]);
  });

  test("sessionDir in the project's .pi/settings.json (and the agent directory's settings.json) is followed", async () => {
    const project = path.join(tmp, "settings-project");
    const agent2 = path.join(tmp, "agent2");
    fs.mkdirSync(path.join(project, ".pi"), { recursive: true });
    fs.mkdirSync(agent2, { recursive: true });
    fs.writeFileSync(path.join(project, ".pi", "settings.json"), JSON.stringify({ sessionDir: "local-sessions" }));
    const dir = path.join(project, "local-sessions");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `2026-12-20T10-00-00-000Z_${MAIN_ID}.jsonl`);
    fs.writeFileSync(file, JSON.stringify({ type: "session", version: 3, id: MAIN_ID, timestamp: "2026-12-20T10:00:00.000Z", cwd: project }) + "\n" + text(oldStory(project)));
    const e2 = { VIBE_ATLAS_PI_DIR: agent2 };
    expect((await piSessionDirs(project, e2)).map((d) => d.dir)).toEqual([dir]);
    expect((await findPiSessions([project], e2)).map((s) => s.id)).toEqual([MAIN_ID]);
    // The agent directory's settings.json applies when the project has none (an absolute path).
    fs.writeFileSync(path.join(agent2, "settings.json"), JSON.stringify({ sessionDir: dir }));
    const project2 = path.join(tmp, "settings-project-2");
    fs.mkdirSync(project2, { recursive: true });
    expect((await piSessionDirs(project2, e2)).map((d) => d.dir)).toEqual([dir]);
    expect(await findPiSessions([project2], e2)).toEqual([]);
  });

  test("nearestSessionFolder finds the folder above one with sessions; newestPiFolders names the folders", async () => {
    const sub = path.join(ROOT, "src");
    // A scratch home so the walk up stops inside the temp folder.
    const home = path.join(tmp, "home");
    fs.mkdirSync(home, { recursive: true });
    expect(await nearestSessionFolder(sub, "pi", env, home)).toBe(ROOT);
    const folders = await newestPiFolders(env, 6);
    expect(folders[0]).toEqual({ dir: ROOT, modified: ts(21) });
    expect(folders.map((f) => f.dir)).toContain(old);
    expect((await newestSessionFolders("pi", env, 6)).map((f) => f.dir)).toEqual(folders.map((f) => f.dir));
  });

  test("sessions list and pickSession: titled, parsed and listed as pi's", async () => {
    const list = await listSessions([ROOT], { agent: "pi", env });
    expect(list.total).toBe(2);
    const shown = sessionsText(list);
    expect(shown).toContain("Handle empty arguments");
    expect((shown.match(/\bpi\b/g) ?? []).length).toBeGreaterThanOrEqual(2);
    const files = await findSessions([ROOT], "pi", env);
    const picked = await pickSession(files, FORK_ID.slice(0, 8), ROOT);
    expect(picked.id).toBe(FORK_ID);
    const loaded = await loadSession(picked, ROOT);
    expect(loaded.agent).toBe("pi");
  });

  test("--agent pi parses; an unknown agent lists pi", () => {
    expect(parseArgs(["recap", "--agent", "pi"], {}).agent).toBe("pi");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });

  test("findSessions with --agent pi and auto", async () => {
    expect((await findSessions([ROOT], "pi", env)).map((s) => s.id)).toEqual([FORK_ID, MAIN_ID]);
    expect((await findSessions([ROOT], "auto", env)).filter((s) => s.agent === "pi").map((s) => s.id)).toEqual([FORK_ID, MAIN_ID]);
    expect(await findSessions([ROOT], "codex", env)).toEqual([]);
  });

  test("a new PiSession reads line by line; non-JSON lines and other entry types are skipped", () => {
    const parser = new PiSession(ROOT);
    expect(parser.line("not json")).toBe(false);
    expect(parser.line(JSON.stringify({ type: "session", id: MAIN_ID, timestamp: "x", cwd: ROOT }))).toBe(false);
    expect(parser.line(JSON.stringify({ type: "usage", id: "u1", parentId: null, timestamp: new Date(T0).toISOString(), kind: "cache_warm" }))).toBe(false);
    expect(parser.line(JSON.stringify({ type: "message", id: "m1", parentId: null, timestamp: new Date(T0).toISOString(), message: { role: "user", content: [{ type: "text", text: "hi" }, { type: "image", data: "", mimeType: "image/png" }], timestamp: T0 } }))).toBe(true);
    expect(parser.finish().firstPrompt).toBe(T0);
  });
});
