import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { JANUS_ABORTED, JANUS_NO_EXIT, JANUS_NO_RESULT, findJanusSessions, isJanusSession, janusAgentDir, janusDefaultSessionDir, janusSessionDirs, janusSessionDirName, loadJanusSession, newestJanusFolders, parsePiSession } from "../src/janus-session.ts";
import { writePiSession as writePiSessionTo } from "./support/pi-fixture.mjs";
import { FORK_ID, MAIN_ID, OLD_ID, T0, forkTail, mainStory, oldStory, ts } from "./support/pi-fixture.mjs";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type ParsedSession, type TranscriptMeta } from "../src/session-recap.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { removeTempDir } from "./support/tmp.ts";

// Janus (github.com/janus-sh/Janus, v0.3.2, commit acf2763) is a wrapper around the pi coding-agent engine 1.6.1: its
// sessions are pi's JSONL format (header + tree entries, `/fork` copies by `parentSession`, `/tree` branches in place),
// only the paths differ (~/.janus/agent, JANUS_HOME, JANUS_CODING_AGENT_DIR, JANUS_CODING_AGENT_SESSION_DIR, the
// .janus/settings.json sessionDir). The session files here are the pi fixture (hand-written from pi 1.6.1 sources);
// nothing was installed or run.

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-janus-")));
afterAll(() => removeTempDir(tmp));
const ROOT = path.join(tmp, "work", "app");
fs.mkdirSync(path.join(ROOT, "src"), { recursive: true });
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");
const text = (entries: readonly unknown[]) => entries.map((e) => JSON.stringify(e)).join("\n") + "\n";

function parse(entries: readonly unknown[] = mainStory(ROOT), meta?: TranscriptMeta): ParsedSession {
  return parsePiSession(text(entries), ROOT, undefined, meta, { agent: "janus" });
}

describe("a Janus session's entries onto the recap's touches (the pi engine format)", () => {
  const session = parse();
  const recap = buildRecap(session, [ROOT]);
  const touch = (n: number) => session.touches[n]!;

  test("the agent is janus; the same tools map as for pi", () => {
    expect(session.agent).toBe("janus");
    expect(session.cwd).toBe(ROOT);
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
    expect(recap.source).toBe("janus");
  });

  test("edit lines from the engine's unified patch; a write counts its content lines; a failed edit did not happen", () => {
    expect([touch(4).added, touch(4).removed, touch(4).created]).toEqual([2, 1, undefined]);
    expect([touch(5).added, touch(5).removed]).toEqual([5, 0]);
    expect(touch(8).failed).toBe(true);
    expect(recap.failedEdits).toBe(1);
    expect(touch(7).signals?.skipsAdded).toBe(1);
  });

  test("commands: exit codes from the engine's status line, timeouts, aborts, signals, blocked calls and no result, worded for Janus", () => {
    expect([touch(6).exit, touch(6).failed, touch(6).summary]).toEqual([1, true, "fail"]);
    expect([touch(14).failed, touch(14).timedOut, touch(14).exit]).toEqual([true, true, undefined]);
    expect([touch(15).resultUnknown, touch(15).failed]).toEqual([JANUS_ABORTED, undefined]);
    expect([touch(16).resultUnknown, touch(16).exit]).toEqual([JANUS_NO_EXIT, undefined]);
    expect(touch(17).notRun).toBe(true);
    expect(touch(21).resultUnknown).toBe(JANUS_NO_RESULT);
    // Not pi's wording.
    expect(JANUS_NO_RESULT).not.toContain("pi's");
    expect(JANUS_NO_RESULT).toContain("Janus's");
  });

  test("the person's `!` command, a /tree side branch, paths outside the folder, times and the title", () => {
    expect([touch(18).tool, touch(18).exit, touch(18).command]).toEqual(["bashExecution", 0, "git status --short"]);
    expect(rel(touch(19).paths[0]!)).toBe("README.md");
    expect(recap.outside.map((f) => path.basename(f.path))).toEqual(["outside.txt"]);
    expect(session.start).toBe(T0);
    expect(session.end).toBe(ts(14));
    const meta: TranscriptMeta = { wantPrompt: true };
    parse(mainStory(ROOT), meta);
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect(meta.title).toBe("Handle empty arguments");
    expect(meta.titleKind).toBe("custom");
  });

  test("recapText names the Janus session and its edits", () => {
    const out = recapText(buildRecap({ ...session, id: MAIN_ID }, [ROOT]));
    expect(out).toContain(`Janus session ${MAIN_ID.slice(0, 8)}`);
    expect(out).toContain("Edited 3 files in 3 areas, +13 −3 lines");
  });
});

describe("Janus session files on disk", () => {
  const agentDir = path.join(tmp, "janus-agent");
  const old = path.join(tmp, "old-work", "app");
  fs.mkdirSync(path.join(old, "src"), { recursive: true });
  const oldFile = writePiSessionTo(agentDir, old, OLD_ID, oldStory(old), { version: 0, created: ts(0), mtime: ts(0) });
  const mainFile = writePiSessionTo(agentDir, ROOT, MAIN_ID, mainStory(ROOT), { created: ts(0), mtime: ts(16) });
  const forkFile = writePiSessionTo(agentDir, ROOT, FORK_ID, [...mainStory(ROOT), ...forkTail(ROOT)], { created: ts(20), parentSession: mainFile, mtime: ts(21) });
  const env = { VIBE_ATLAS_JANUS_DIR: agentDir };
  // A pi session in pi's own folder: the same header, told apart by its folder.
  const piDir = path.join(tmp, "pi-agent");
  const piFile = writePiSessionTo(piDir, ROOT, "99999999-0000-4000-8000-000000000009", oldStory(ROOT), { version: 0, created: ts(0), mtime: ts(1) });

  test("janusAgentDir and the session folder name, per system", () => {
    const P = path.posix;
    const W = path.win32;
    const kept = process.env.VIBE_ATLAS_JANUS_DIR;
    delete process.env.VIBE_ATLAS_JANUS_DIR;
    try {
      expect(janusAgentDir({ HOME: "/home/ana" }, "darwin")).toBe(P.join("/home/ana", ".janus", "agent"));
      expect(janusAgentDir({ HOME: "/home/ana" }, "linux")).toBe(P.join("/home/ana", ".janus", "agent"));
      expect(janusAgentDir({ HOME: "/home/ana", JANUS_HOME: "/srv/jh" }, "linux")).toBe(P.join("/srv/jh", "agent"));
      expect(janusAgentDir({ HOME: "/home/ana", JANUS_HOME: "~/jh" }, "darwin")).toBe(P.join("/home/ana", "jh", "agent"));
      expect(janusAgentDir({ HOME: "/home/ana", JANUS_HOME: "rel/jh" }, "darwin", "/work/app")).toBe(P.join("/work/app", "rel/jh", "agent"));
      // The old ANUS_HOME is adopted when JANUS_HOME is unset; JANUS_HOME wins.
      expect(janusAgentDir({ HOME: "/home/ana", ANUS_HOME: "/srv/old" }, "linux")).toBe(P.join("/srv/old", "agent"));
      expect(janusAgentDir({ HOME: "/home/ana", ANUS_HOME: "/srv/old", JANUS_HOME: "/srv/jh" }, "linux")).toBe(P.join("/srv/jh", "agent"));
      // JANUS_CODING_AGENT_DIR replaces the agent directory (also over JANUS_HOME).
      expect(janusAgentDir({ HOME: "/home/ana", JANUS_HOME: "/srv/jh", JANUS_CODING_AGENT_DIR: "/srv/janus" }, "linux")).toBe("/srv/janus");
      expect(janusAgentDir({ HOME: "/home/ana", JANUS_CODING_AGENT_DIR: "~/cfg/janus" }, "darwin")).toBe(P.join("/home/ana", "cfg", "janus"));
      expect(janusAgentDir({ HOME: "/home/ana", JANUS_CODING_AGENT_DIR: "rel/janus" }, "darwin", "/work/app")).toBe(P.join("/work/app", "rel/janus"));
      expect(janusAgentDir({ USERPROFILE: "C:\\Users\\Ana Li" }, "win32")).toBe(W.join("C:\\Users\\Ana Li", ".janus", "agent"));
      expect(janusAgentDir({ USERPROFILE: "C:\\Users\\Ana Li", JANUS_HOME: "D:\\jh" }, "win32")).toBe(W.join("D:\\jh", "agent"));
      expect(janusAgentDir({ USERPROFILE: "C:\\Users\\Ana Li", JANUS_CODING_AGENT_DIR: "~\\cfg" }, "win32")).toBe(W.join("C:\\Users\\Ana Li", "cfg"));
      // An empty JANUS_CODING_AGENT_DIR is defined, so Janus's `??` keeps it; the pi engine then treats "" as unset and
      // falls back to the OS home (~/.janus/agent), not JANUS_HOME (lib/main.mjs; pi dist/config.js getAgentDir).
      expect(janusAgentDir({ HOME: "/home/ana", JANUS_HOME: "/srv/jh", JANUS_CODING_AGENT_DIR: "" }, "linux")).toBe(P.join("/home/ana", ".janus", "agent"));
      // An empty JANUS_HOME (or old ANUS_HOME) is defined too: Janus's home is "" and the agent dir "agent", from cwd.
      expect(janusAgentDir({ HOME: "/home/ana", JANUS_HOME: "" }, "linux", "/work/app")).toBe(P.join("/work/app", "agent"));
      expect(janusAgentDir({ HOME: "/home/ana", ANUS_HOME: "" }, "linux", "/work/app")).toBe(P.join("/work/app", "agent"));
      expect(janusAgentDir({ USERPROFILE: "C:\\Users\\Ana Li", JANUS_HOME: "" }, "win32", "D:\\work")).toBe(W.join("D:\\work", "agent"));
      expect(janusAgentDir({ VIBE_ATLAS_JANUS_DIR: "/o" }, "darwin")).toBe("/o");
      expect(janusSessionDirName("/work/app")).toBe("--work-app--");
      expect(janusSessionDirName("C:\\Work\\App")).toBe("--C--Work-App--");
      expect(janusDefaultSessionDir("/work/app", { HOME: "/home/ana" }, "darwin")).toBe(P.join("/home/ana", ".janus", "agent", "sessions", "--work-app--"));
    } finally {
      if (kept !== undefined) process.env.VIBE_ATLAS_JANUS_DIR = kept;
    }
  });

  test("findJanusSessions lists the folder's sessions (by header cwd), newest first; the fork is its own session", async () => {
    const found = await findJanusSessions([ROOT], env);
    expect(found.map((s) => [s.id, s.agent, s.file])).toEqual([
      [FORK_ID, "janus", forkFile],
      [MAIN_ID, "janus", mainFile],
    ]);
    expect(found.every((s) => s.cwd === ROOT)).toBe(true);
    expect((await findJanusSessions([old], env)).map((s) => s.id)).toEqual([OLD_ID]);
    expect(await findJanusSessions([path.join(tmp, "nowhere")], env)).toEqual([]);
  });

  test("isJanusSession and agentOfFile tell a Janus file from a pi file (same header) by its folder", async () => {
    expect(await isJanusSession(mainFile, env)).toBe(true);
    expect(await isJanusSession(oldFile, env)).toBe(true);
    expect(await isJanusSession(forkFile, env)).toBe(true);
    expect(await isJanusSession(piFile, env)).toBe(false);
    const notSession = path.join(tmp, "not-janus.jsonl");
    fs.writeFileSync(notSession, `{"type":"user","message":{"role":"user","content":"hi"}}\n`);
    expect(await isJanusSession(notSession, env)).toBe(false);
    expect(await isJanusSession(path.join(tmp, "missing.jsonl"), env)).toBe(false);
    expect(await agentOfFile(mainFile, env)).toBe("janus");
    expect(await agentOfFile(piFile, { ...env, VIBE_ATLAS_PI_DIR: piDir })).toBe("pi");
  });

  test("loadJanusSession reads the main session; the old version 1 file reads too; a /fork skips the copied entries", async () => {
    const main = (await findJanusSessions([ROOT], env)).find((s) => s.id === MAIN_ID)!;
    const loaded = await loadSession(main, ROOT, { wantPrompt: true });
    expect(loaded.agent).toBe("janus");
    expect(loaded.toolCalls).toBe(21);
    expect(loaded.touches.length).toBe(22);
    const older = await loadSession((await findJanusSessions([old], env))[0]!, old);
    expect(older.toolCalls).toBe(1);
    expect(older.touches[0]?.added).toBe(3);
    expect(older.id).toBe(OLD_ID);
    const fork = (await findJanusSessions([ROOT], env)).find((s) => s.id === FORK_ID)!;
    const forked = await loadJanusSession(fork, ROOT);
    expect(forked.agent).toBe("janus");
    expect(forked.id).toBe(FORK_ID);
    expect(forked.toolCalls).toBe(1);
    expect(forked.touches.map((t) => `${t.tool}:${rel(t.paths[0] ?? ROOT)}`)).toEqual(["read:README.md"]);
    const meta: TranscriptMeta = { wantPrompt: true };
    await loadJanusSession(fork, ROOT, meta);
    expect(meta.prompt).toBe("Now look at the docs");
  });

  test("a custom session folder ($JANUS_CODING_AGENT_SESSION_DIR) holds files directly and is filtered by header cwd", async () => {
    const custom = path.join(tmp, "custom-sessions");
    fs.mkdirSync(custom, { recursive: true });
    const otherCwd = path.join(tmp, "elsewhere");
    fs.mkdirSync(otherCwd, { recursive: true });
    const otherFile = path.join(custom, `2026-12-20T09-00-00-000Z_${OLD_ID}.jsonl`);
    fs.writeFileSync(otherFile, JSON.stringify({ type: "session", version: 3, id: OLD_ID, timestamp: "2026-12-20T09:00:00.000Z", cwd: otherCwd }) + "\n" + text(oldStory(otherCwd)));
    const customEnv = { VIBE_ATLAS_JANUS_DIR: agentDir, JANUS_CODING_AGENT_SESSION_DIR: custom };
    expect((await janusSessionDirs(ROOT, customEnv)).map((d) => d.custom)).toEqual([true]);
    expect(await findJanusSessions([ROOT], customEnv)).toEqual([]);
    expect((await findJanusSessions([otherCwd], customEnv)).map((s) => s.id)).toEqual([OLD_ID]);
    expect(await isJanusSession(otherFile, customEnv)).toBe(true);
  });

  test("sessionDir in the project's .janus/settings.json (and the agent directory's settings.json) is followed", async () => {
    const project = path.join(tmp, "settings-project");
    const agent2 = path.join(tmp, "agent2");
    fs.mkdirSync(path.join(project, ".janus"), { recursive: true });
    fs.mkdirSync(agent2, { recursive: true });
    fs.writeFileSync(path.join(project, ".janus", "settings.json"), JSON.stringify({ sessionDir: "local-sessions" }));
    const dir = path.join(project, "local-sessions");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `2026-12-20T10-00-00-000Z_${MAIN_ID}.jsonl`);
    fs.writeFileSync(file, JSON.stringify({ type: "session", version: 3, id: MAIN_ID, timestamp: "2026-12-20T10:00:00.000Z", cwd: project }) + "\n" + text(oldStory(project)));
    const e2 = { VIBE_ATLAS_JANUS_DIR: agent2 };
    expect((await janusSessionDirs(project, e2)).map((d) => d.dir)).toEqual([dir]);
    expect((await findJanusSessions([project], e2)).map((s) => s.id)).toEqual([MAIN_ID]);
    fs.writeFileSync(path.join(agent2, "settings.json"), JSON.stringify({ sessionDir: dir }));
    const project2 = path.join(tmp, "settings-project-2");
    fs.mkdirSync(project2, { recursive: true });
    expect((await janusSessionDirs(project2, e2)).map((d) => d.dir)).toEqual([dir]);
    expect(await findJanusSessions([project2], e2)).toEqual([]);
  });

  test("--session: a file in a project's own .janus/settings.json sessionDir (relative or shared) or a relative $JANUS_CODING_AGENT_SESSION_DIR is Janus's, resolved from the header cwd", async () => {
    const e3 = { VIBE_ATLAS_JANUS_DIR: path.join(tmp, "agent3"), VIBE_ATLAS_PI_DIR: path.join(tmp, "pi-agent-3") };
    const project = path.join(tmp, "own-settings-project");
    fs.mkdirSync(path.join(project, ".janus"), { recursive: true });
    fs.writeFileSync(path.join(project, ".janus", "settings.json"), JSON.stringify({ sessionDir: "janus-sessions" }));
    const dir = path.join(project, "janus-sessions");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `2026-12-20T11-00-00-000Z_${MAIN_ID}.jsonl`);
    fs.writeFileSync(file, JSON.stringify({ type: "session", version: 3, id: MAIN_ID, timestamp: "2026-12-20T11:00:00.000Z", cwd: project }) + "\n" + text(oldStory(project)));
    expect(await isJanusSession(file, e3)).toBe(true);
    expect(await agentOfFile(file, e3)).toBe("janus");
    // An absolute sessionDir in the project's settings, in a folder that is not under the project.
    const shared = path.join(tmp, "shared-janus-sessions");
    fs.mkdirSync(shared, { recursive: true });
    fs.writeFileSync(path.join(project, ".janus", "settings.json"), JSON.stringify({ sessionDir: shared }));
    const sharedFile = path.join(shared, `2026-12-20T11-05-00-000Z_${OLD_ID}.jsonl`);
    fs.writeFileSync(sharedFile, JSON.stringify({ type: "session", version: 3, id: OLD_ID, timestamp: "2026-12-20T11:05:00.000Z", cwd: project }) + "\n" + text(oldStory(project)));
    expect(await isJanusSession(sharedFile, e3)).toBe(true);
    // A file in that folder whose header names another folder is not Janus's (pi lists by header cwd too).
    const elsewhere = path.join(tmp, "somewhere-else");
    fs.mkdirSync(elsewhere, { recursive: true });
    const otherFile = path.join(shared, `2026-12-20T11-06-00-000Z_99999999-0000-4000-8000-000000000009.jsonl`);
    fs.writeFileSync(otherFile, JSON.stringify({ type: "session", version: 3, id: "99999999-0000-4000-8000-000000000009", timestamp: "2026-12-20T11:06:00.000Z", cwd: elsewhere }) + "\n");
    expect(await isJanusSession(otherFile, e3)).toBe(false);
    // A relative JANUS_CODING_AGENT_SESSION_DIR (from the folder Janus started in = the header cwd), no project settings.
    const relProject = path.join(tmp, "relative-env-project");
    const relDir = path.join(relProject, "rel-sessions");
    fs.mkdirSync(relDir, { recursive: true });
    const relFile = path.join(relDir, `2026-12-20T11-10-00-000Z_${FORK_ID}.jsonl`);
    fs.writeFileSync(relFile, JSON.stringify({ type: "session", version: 3, id: FORK_ID, timestamp: "2026-12-20T11:10:00.000Z", cwd: relProject }) + "\n" + text(oldStory(relProject)));
    expect(await isJanusSession(relFile, { ...e3, JANUS_CODING_AGENT_SESSION_DIR: "rel-sessions" })).toBe(true);
  });

  test("nearestSessionFolder finds the folder above one with Janus sessions; newestJanusFolders names the folders", async () => {
    const sub = path.join(ROOT, "src");
    const home = path.join(tmp, "home");
    fs.mkdirSync(home, { recursive: true });
    expect(await nearestSessionFolder(sub, "janus", env, home)).toBe(ROOT);
    const folders = await newestJanusFolders(env, 6);
    expect(folders[0]).toEqual({ dir: ROOT, modified: ts(21) });
    expect(folders.map((f) => f.dir)).toContain(old);
    expect((await newestSessionFolders("janus", env, 6)).map((f) => f.dir)).toEqual(folders.map((f) => f.dir));
  });

  test("sessions list and pickSession: titled, parsed and listed as Janus's", async () => {
    const list = await listSessions([ROOT], { agent: "janus", env });
    expect(list.total).toBe(2);
    const shown = sessionsText(list);
    expect(shown).toContain("Handle empty arguments");
    expect(shown).toContain("Janus");
    const files = await findSessions([ROOT], "janus", env);
    const picked = await pickSession(files, FORK_ID.slice(0, 8), ROOT);
    expect(picked.id).toBe(FORK_ID);
    const loaded = await loadSession(picked, ROOT);
    expect(loaded.agent).toBe("janus");
  });

  test("--agent janus parses; an unknown agent lists janus; findSessions with --agent janus and auto", async () => {
    expect(parseArgs(["recap", "--agent", "janus"], {}).agent).toBe("janus");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
    expect((await findSessions([ROOT], "janus", env)).map((s) => s.id)).toEqual([FORK_ID, MAIN_ID]);
    expect((await findSessions([ROOT], "auto", env)).filter((s) => s.agent === "janus").map((s) => s.id)).toEqual([FORK_ID, MAIN_ID]);
    expect(await findSessions([ROOT], "codex", env)).toEqual([]);
  });
});
