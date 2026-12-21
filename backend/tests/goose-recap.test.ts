import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { findGooseSessions, GOOSE_NO_EXIT, GOOSE_NO_RESULT, gooseDataDir, GooseConversation, gooseSessionsDb, gooseTime, isGooseSessionFile, loadGooseSession, newestGooseFolders, splitToolName } from "../src/goose-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type ParsedSession, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { hasSqlite3 } from "./support/opencode-fixture.mjs";
import { currentStory, oldStory, subagentStory, T0, writeLegacy, writeSessions } from "./support/goose-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// Goose (github.com/block/goose) keeps sessions in sessions/sessions.db under its data folder: a `sessions` table
// (id, name, working_dir, session_type, parent_session_id, times) and a `messages` table whose content_json is a
// list of blocks (text, toolRequest, toolResponse...). The shapes come from tag v1.64.0 (crates/goose/src/session,
// crates/oi-kit-provider-types/src/conversation, agents/platform_extensions/developer) and v1.20.0 (the older
// text_editor); the fixtures (support/goose-fixture.mjs) are written by hand from those types, nothing was
// installed or run. The story: a tree, an edit, a write making a test with a skip, a failing run, the skip removed
// with an absolute path, a failed edit, a passing run, a declined rm, a force push killed with no exit code, a
// timeout, a build with no result, a CI file overwritten, images read, other extensions' tools, an unparsable call,
// a lint that passed, a sub-agent writing a file, and an edit outside the folder.

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-goose-"));
afterAll(() => removeTempDir(tmp));
const ROOT = path.join(tmp, "work", "app");
fs.mkdirSync(ROOT, { recursive: true });
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");

function parse(messages = currentStory(ROOT), meta?: TranscriptMeta): ParsedSession {
  const parser = new GooseConversation(ROOT, undefined, meta);
  parser.messages(messages);
  return parser.session;
}

describe("a Goose session's messages onto the recap's touches", () => {
  const session = parse();
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);
  const touch = (n: number) => session.touches[n]!;

  test("tools mapped; relative paths from the session's folder; other extensions' tools are calls, not touches", () => {
    expect(session.agent).toBe("goose");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(19);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}:${t.command ?? (rel(t.paths[0] ?? ROOT) || ".")}`)).toEqual([
      "tree:search:.",
      "edit:edit:src/sum.ts",
      "write:edit:tests/sum.test.ts",
      "shell:run:npm test",
      "edit:edit:tests/sum.test.ts",
      "edit:edit:README.md",
      "shell:run:npm test",
      "shell:run:rm -rf dist",
      "shell:run:git push --force origin main",
      "shell:run:sleep 600",
      "shell:run:npm run build",
      "write:edit:.github/workflows/ci.yml",
      "read_image:read:docs/shot.png",
      "shell:run:npm run lint",
      "edit:edit:../outside.txt",
    ]);
    // todo, the Vibe Atlas tool, an unparsable call, summon: counted, not touches.
  });

  test("line counts: an edit from its before and after, a write from its content; Created means new", () => {
    expect([touch(1).added, touch(1).removed, touch(1).created]).toEqual([2, 1, undefined]);
    expect([touch(2).added, touch(2).removed, touch(2).created]).toEqual([7, 0, true]);
    expect([touch(11).added, touch(11).removed, touch(11).created]).toEqual([1, 0, undefined]);
  });

  test("a failed edit did not happen", () => {
    expect(touch(5).failed).toBe(true);
    expect(recap.edited.map((f) => rel(f.path))).not.toContain("README.md");
    expect(recap.failedEdits).toBe(1);
  });

  test("a test skipped by a write is a signal; the review says so while the skip stays, and not once an edit removes it", () => {
    expect(touch(2).signals?.skipsAdded).toBe(1);
    expect(touch(4).signals?.skipsRemoved).toBe(1);
    expect(item("tests-weakened")?.status).toBe("ok");
    const kept = parse(currentStory(ROOT).filter((m) => !JSON.stringify(m.content).includes('"t5"')));
    expect(reviewOf(buildRecap(kept, [ROOT])).items.find((i) => i.id === "tests-weakened")?.status).toBe("look");
  });

  test("commands: exit codes from the result's structured output, a declined one never ran, unknown with the reason", () => {
    expect([touch(3).exit, touch(3).failed, touch(3).summary]).toEqual([1, true, "fail"]);
    expect([touch(6).exit, touch(6).summary]).toEqual([0, "pass"]);
    expect(touch(7).notRun).toBe(true);
    // Killed: Goose's answer has no exit code.
    expect(touch(8).resultUnknown).toBe(GOOSE_NO_EXIT);
    expect(touch(8).exit).toBeUndefined();
    expect([touch(9).failed, touch(9).timedOut]).toEqual([true, true]);
    expect(touch(10).resultUnknown).toBe(GOOSE_NO_RESULT);
    expect([touch(13).exit, touch(13).failed]).toEqual([0, undefined]);
  });

  test("an image from a URL is not a file; a path outside the folder is named", () => {
    expect(session.touches.some((t) => t.paths.some((p) => p.includes("example.com")))).toBe(false);
    expect(recap.outside.map((f) => path.basename(f.path))).toEqual(["outside.txt"]);
  });

  test("the checks and risky commands work as for the other agents", () => {
    // The last test run passed and no code was edited after it.
    expect(item("tests")?.status).toBe("ok");
    expect(item("commands")?.detail).toMatch(/force push/);
    expect(item("sensitive")?.files).toEqual([".github/workflows/ci.yml"]);
    expect(recap.source).toBe("goose");
  });

  test("steps have the time of their result; the session its first and last message", () => {
    expect(session.start).toBe(T0 * 1000);
    expect(session.firstPrompt).toBe(T0 * 1000);
    expect(touch(1).at).toBe((T0 + 22) * 1000);
    expect(session.untimed).toBeUndefined();
    const ats = session.touches.map((t) => t.at!);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
    expect(session.end).toBeGreaterThan(ats[ats.length - 1]!);
  });

  test("the first prompt goes to the meta only when asked for; compaction's hidden messages are not prompts", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    parse(currentStory(ROOT), meta);
    expect(meta.prompt).toBe("Make sum handle empty arguments");
    const quiet: TranscriptMeta = {};
    parse(currentStory(ROOT), quiet);
    expect(quiet.prompt).toBeUndefined();
    const hidden: TranscriptMeta = { wantPrompt: true };
    parse([{ role: "user", created: T0, content: [{ type: "text", text: "summary of the earlier work" }], metadata: { userVisible: false, agentVisible: true } }, ...currentStory(ROOT)], hidden);
    expect(hidden.prompt).toBe("Make sum handle empty arguments");
  });
});

describe("an older Goose (the developer extension's text_editor and a shell with no exit code)", () => {
  const session = parse(oldStory(ROOT));
  test("view, write, str_replace, insert, a multi-file diff and undo are read from their input", () => {
    expect(session.touches.map((t) => `${t.tool}:${t.kind}:${t.command ?? rel(t.paths[0] ?? ROOT)}:${t.added ?? ""}:${t.removed ?? ""}`)).toEqual([
      "text_editor view:read:src/parse.ts::",
      "text_editor str_replace:edit:src/parse.ts:2:1",
      "text_editor write:edit:src/new.ts:2:0",
      "text_editor insert:edit:src/new.ts:1:0",
      // The diff's paths are relative to `path`, here the folder src.
      "text_editor str_replace:edit:src/lib/one.ts:2:1",
      "text_editor str_replace:edit:src/lib/two.ts:1:1",
      "text_editor undo_edit:edit:src/new.ts:0:0",
      "shell:run:npm test::",
      "shell:run:npm run slow::",
      "text_editor view:read:src/gone.ts::",
    ]);
  });

  test("the shell's text says nothing of an exit code; its failures are errors", () => {
    const run = session.touches.filter((t) => t.kind === "run");
    expect(run[0]!.resultUnknown).toBe(GOOSE_NO_EXIT);
    expect([run[1]!.failed, run[1]!.timedOut]).toEqual([true, true]);
    // An error result for a read: it did not happen.
    expect(session.touches[session.touches.length - 1]!.failed).toBe(true);
  });
});

describe("tool names and times", () => {
  test("<extension>__<tool>, split at the first double underscore", () => {
    expect(splitToolName("developer__shell")).toEqual({ extension: "developer", tool: "shell" });
    expect(splitToolName("ext_a__ext_b__secret")).toEqual({ extension: "ext_a", tool: "ext_b__secret" });
    expect(splitToolName("shell")).toEqual({ extension: undefined, tool: "shell" });
  });

  test("a developer tool of another extension, or with no prefix, is not a touch", () => {
    const parser = new GooseConversation(ROOT);
    parser.messages([{ role: "assistant", created: T0, content: [{ type: "toolRequest", id: "x", toolCall: { status: "success", value: { name: "notes__write", arguments: { path: "a.md", content: "x" } } } }, { type: "toolRequest", id: "y", toolCall: { status: "success", value: { name: "shell", arguments: { command: "ls" } } } }] }]);
    expect(parser.session.toolCalls).toBe(2);
    expect(parser.session.touches).toEqual([]);
  });

  test("seconds, milliseconds and the text forms Goose writes", () => {
    expect(gooseTime(1_766_224_800)).toBe(1_766_224_800_000);
    expect(gooseTime(1_766_224_800_000)).toBe(1_766_224_800_000);
    expect(gooseTime("2026-12-20 10:00:00")).toBe(Date.UTC(2026, 11, 20, 10, 0, 0));
    expect(gooseTime("2026-12-20T10:00:00Z")).toBe(Date.UTC(2026, 11, 20, 10, 0, 0));
    expect(gooseTime("2026-12-20 18:00:00+08:00")).toBe(Date.UTC(2026, 11, 20, 10, 0, 0));
    expect(gooseTime("2026-12-20T10:00:00.5-02:30")).toBe(Date.UTC(2026, 11, 20, 12, 30, 0, 500));
    expect(gooseTime("")).toBeUndefined();
    expect(gooseTime(undefined)).toBeUndefined();
  });
});

describe("Goose's data folder is found the way its source finds it", () => {
  test("the data folder per system, GOOSE_PATH_ROOT, and the override", () => {
    // The preload's own variable (a missing folder) stands for the real one in every other test: set it aside here.
    const kept = process.env.VIBE_ATLAS_GOOSE_DIR;
    delete process.env.VIBE_ATLAS_GOOSE_DIR;
    try {
      const home = path.join(tmp, "home");
      // macOS and Linux paths are posix paths on every host, Windows CI included.
      const P = path.posix;
      for (const platform of ["darwin", "linux"] as const) expect(gooseDataDir({ HOME: home }, platform)).toBe(P.join(home, ".local", "share", "goose"));
      expect(gooseDataDir({ HOME: home, XDG_DATA_HOME: "/x/data" }, "linux")).toBe(P.join("/x/data", "goose"));
      expect(gooseDataDir({ HOME: home, XDG_DATA_HOME: "rel" }, "linux")).toBe(P.join(home, ".local", "share", "goose"));
      expect(gooseDataDir({ HOME: home, APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "win32")).toBe(path.win32.join("C:\\Users\\a\\AppData\\Roaming", "Block", "goose", "data"));
      expect(gooseDataDir({ HOME: home, GOOSE_PATH_ROOT: "/srv/goose" }, "linux")).toBe(P.join("/srv/goose", "data"));
      // Goose ignores a GOOSE_PATH_ROOT that is not absolute.
      expect(gooseDataDir({ HOME: home, GOOSE_PATH_ROOT: "rel" }, "linux")).toBe(P.join(home, ".local", "share", "goose"));
      expect(gooseDataDir({ VIBE_ATLAS_GOOSE_DIR: "/o" }, "darwin")).toBe("/o");
      expect(gooseSessionsDb({ VIBE_ATLAS_GOOSE_DIR: "/o" })).toBe(path.join("/o", "sessions", "sessions.db"));
    } finally {
      process.env.VIBE_ATLAS_GOOSE_DIR = kept;
    }
  });

  test("the test run's own data folder is one that does not exist", () => {
    expect(fs.existsSync(gooseDataDir({}))).toBe(false);
    expect(gooseDataDir({}).startsWith(os.tmpdir())).toBe(true);
  });
});

const dataDir = path.join(tmp, "goose-data");
const env = { VIBE_ATLAS_GOOSE_DIR: dataDir };
const other = path.join(tmp, "work", "elsewhere");
const MAIN = "20261220_1";
const canRead = hasSqlite3() || !!globalThis.Bun;
let dbFile = "";

beforeAll(async () => {
  const story = currentStory(ROOT);
  const last = Math.max(...story.map((m) => m.created));
  dbFile = await writeSessions(dataDir, [
    { id: MAIN, name: "Handle empty arguments", cwd: ROOT, created: T0, messages: story },
    // A sub-agent's session (summon): read with its parent, never listed.
    { id: "20261220_1_sub", name: "write src/avg.ts", cwd: ROOT, type: "sub_agent", parent: MAIN, messages: subagentStory() },
    // An internal session, an empty one, and one in another folder.
    { id: "hidden1", name: "naming", cwd: ROOT, type: "hidden", messages: oldStory(ROOT) },
    { id: "empty1", name: "", cwd: ROOT, messages: [] },
    { id: "20261219_2", name: "New Chat", cwd: other, messages: oldStory(other), updated: last - 1000 },
    // An older session in the same folder, its times in milliseconds, named by the person.
    { id: "20261218_1", name: "Refactor the parser", userSet: true, cwd: ROOT, created: T0 - 86_400 * 2, millis: true, messages: oldStory(ROOT).map((m) => ({ ...m, created: m.created - 86_400 * 2 })) },
  ]);
  // Legacy files: one the database imported (same id), one it does not hold, one with no working folder.
  writeLegacy(dataDir, MAIN, ROOT, story.slice(0, 2));
  writeLegacy(dataDir, "20250310_2", ROOT, oldStory(ROOT).map((m) => ({ ...m, created: m.created - 86_400 * 300 })), { description: "Legacy chat" });
  fs.writeFileSync(path.join(dataDir, "sessions", "20240101_000000.jsonl"), `${JSON.stringify({ description: "old", message_count: 0 })}\n`);
});

describe.skipIf(!canRead)("Goose's session database", () => {
  test("sessions are found by their working folder: top-level user ones with messages, newest first; legacy files only when not imported", async () => {
    const found = await findGooseSessions([ROOT], env);
    expect(found.map((s) => s.id)).toEqual([MAIN, "20261218_1", "20250310_2"]);
    expect(found[0]).toMatchObject({ agent: "goose", file: dbFile, cwd: ROOT, modified: Math.max(...currentStory(ROOT).map((m) => m.created)) * 1000 });
    expect(found[2]!.file.endsWith("20250310_2.jsonl")).toBe(true);
    expect((await findGooseSessions([other], env)).map((s) => s.id)).toEqual(["20261219_2"]);
    expect(await findGooseSessions([path.join(tmp, "nothing")], env)).toEqual([]);
  });

  test("a database without the later columns still lists its sessions", async () => {
    const oldDir = path.join(tmp, "goose-old");
    await writeSessions(oldDir, [{ id: "20250801_1", name: "Old schema", cwd: ROOT, messages: oldStory(ROOT) }], { layout: "old" });
    const found = await findGooseSessions([ROOT], { VIBE_ATLAS_GOOSE_DIR: oldDir });
    expect(found.map((s) => s.id)).toEqual(["20250801_1"]);
    const parsed = await loadGooseSession(found[0]!, ROOT, undefined, { VIBE_ATLAS_GOOSE_DIR: oldDir });
    expect(parsed.toolCalls).toBe(9);
  });

  test("the newest folders across sessions", async () => {
    const folders = await newestGooseFolders(env, 10);
    expect(folders.map((f) => f.dir).sort()).toEqual([ROOT, ROOT, other].sort());
  });

  test("a session is read with its sub-agent's session, its title and its first prompt", async () => {
    const [found] = await findGooseSessions([ROOT], env);
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadGooseSession(found!, ROOT, meta, env);
    expect(parsed.id).toBe(MAIN);
    expect(parsed.agent).toBe("goose");
    expect(parsed.toolCalls).toBe(20);
    expect(parsed.subagents).toBe(1);
    expect(parsed.start).toBe(T0 * 1000);
    expect(parsed.firstPrompt).toBe(T0 * 1000);
    expect(meta).toMatchObject({ title: "Handle empty arguments", titleKind: "ai", prompt: "Make sum handle empty arguments" });
    expect(parsed.touches.some((t) => rel(t.paths[0] ?? "") === "src/avg.ts" && t.created === true)).toBe(true);
    const ats = parsed.touches.map((t) => t.at!);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
  });

  test("a session the person named is a custom title; a placeholder name is no title; milliseconds are read", async () => {
    const found = await findGooseSessions([ROOT], env);
    const meta: TranscriptMeta = {};
    const parsed = await loadGooseSession(found[1]!, ROOT, meta, env);
    expect(meta).toMatchObject({ title: "Refactor the parser", titleKind: "custom" });
    expect(parsed.start).toBe((T0 - 86_400 * 2) * 1000);
    const none: TranscriptMeta = {};
    await loadGooseSession((await findGooseSessions([other], env))[0]!, other, none, env);
    expect(none.title).toBeUndefined();
  });

  test("a legacy session file is read like a database one", async () => {
    const found = await findGooseSessions([ROOT], env);
    const meta: TranscriptMeta = {};
    const parsed = await loadGooseSession(found[2]!, ROOT, meta, env);
    expect(parsed.id).toBe("20250310_2");
    expect(parsed.toolCalls).toBe(9);
    expect(meta).toMatchObject({ title: "Legacy chat", titleKind: "ai" });
  });

  test("sessions lists them as Goose, once each, with the title", async () => {
    const list = await listSessions([ROOT], { env, agent: "goose" });
    expect(list.rows.map((r) => r.agent)).toEqual(["goose", "goose", "goose"]);
    expect(list.rows[0]).toMatchObject({ id: MAIN, edited: 4, created: 2, commands: 7, outside: 1, subagents: 1, title: "Handle empty arguments" });
    const text = sessionsText(list);
    expect(text).toContain("Goose");
    expect(text).toContain("Handle empty arguments");
  });

  test("found next to the other agents, and from a subfolder", async () => {
    expect((await findSessions([ROOT], "auto", env)).map((s) => s.agent)).toEqual(["goose", "goose", "goose"]);
    expect(await findSessions([ROOT], "cline", env)).toEqual([]);
    expect((await newestSessionFolders("goose", env)).map((f) => f.dir)).toContain(ROOT);
    expect(await nearestSessionFolder(path.join(ROOT, "src"), "auto", env)).toBe(ROOT);
  });

  test("a sessions.db or legacy file given by path is Goose's; the database stands for its newest session", async () => {
    expect(await isGooseSessionFile(dbFile)).toBe(true);
    expect(await isGooseSessionFile(path.join(ROOT, "sessions.db"))).toBe(false);
    const legacy = path.join(dataDir, "sessions", "20250310_2.jsonl");
    expect(await isGooseSessionFile(legacy)).toBe(true);
    // No working folder and no message count: not Goose's metadata.
    expect(await isGooseSessionFile(path.join(dataDir, "sessions", "20240101_000000.jsonl"))).toBe(false);
    expect(await agentOfFile(dbFile)).toBe("goose");
    expect(await agentOfFile(legacy)).toBe("goose");
    const session = await loadSession(await pickSession([], dbFile, ROOT), ROOT);
    expect(session.agent).toBe("goose");
    expect(session.id).toBe(MAIN);
  });

  test("the text recap names Goose and the session", async () => {
    const [found] = await findGooseSessions([ROOT], env);
    const text = recapText(buildRecap(await loadSession(found!, ROOT), [ROOT]));
    expect(text).toContain(`Goose session ${MAIN}`.slice(0, 20));
    expect(text).toContain("Before you trust it");
  });

  test("a message too broken to read is skipped, not an error", async () => {
    const bad = path.join(tmp, "goose-bad");
    await writeSessions(bad, [{ id: "20261220_9", name: "x", cwd: ROOT, messages: [{ role: "user", created: T0, content: [{ type: "text", text: "hi" }] }] }]);
    const { writeDb } = await import("./support/opencode-fixture.mjs");
    await writeDb(path.join(bad, "sessions", "sessions.db"), `INSERT INTO messages (session_id, role, content_json, created_timestamp) VALUES ('20261220_9', 'assistant', 'not json', ${T0 + 5});`);
    const [found] = await findGooseSessions([ROOT], { VIBE_ATLAS_GOOSE_DIR: bad });
    const parsed = await loadGooseSession(found!, ROOT, undefined, { VIBE_ATLAS_GOOSE_DIR: bad });
    expect(parsed.touches).toEqual([]);
    expect(parsed.id).toBe("20261220_9");
  });
});

describe("the command line", () => {
  test("--agent goose", () => {
    expect(parseArgs(["recap", "--agent", "goose"], {})).toMatchObject({ command: "recap", agent: "goose" });
    expect(parseArgs(["sessions", "--agent", "goose"], {})).toMatchObject({ command: "sessions", agent: "goose" });
  });
});
