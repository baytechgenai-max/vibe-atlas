import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type ParsedSession, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { decodeThread, findZedSessions, isZedThreadsDb, loadZedSession, newestZedFolders, ZED_NO_EXIT, ZED_NO_RESULT, ZED_STOPPED, ZED_UNTIMED, zedDataDir, ZedThread, zedThreadsDb } from "../src/zed-session.ts";
import { hasSqlite3 } from "./support/opencode-fixture.mjs";
import { hasZstd, writeThreads, zedStory, zstdOf } from "./support/zed-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// Zed (zed-industries/zed) keeps agent threads in threads/threads.db under its data folder: a `threads`
// table of id, summary, updated_at, data_type (zstd, or json in older rows), data (the thread's JSON), then
// parent_id, folder_paths and created_at. The shapes come from tag v1.33.0 (crates/agent/src/{db,thread,
// legacy_thread}.rs, tools/*.rs, crates/language_model_core) and v0.230.0 (the older edit_file); the
// fixtures (fixtures/zed-*.json, written by support/zed-story.mjs) are written by hand from those types,
// nothing was installed or run. The story: a read, a grep, an edit_file, a write_file making a test, a
// failing run, a test skipped, a passing run, a failed edit, a refused rm, a force push with no exit code, a
// stopped dev server, a timeout, a build with no result, move / delete / copy, a CI file overwritten, the
// v0.230 edit_file, an edit whose edits arrived as a string, fetch / web search / a sub-agent / an MCP tool,
// a sandbox permission refused, a failed read, Resume and Compaction messages, and a lint that passed.

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-zed-"));
afterAll(() => removeTempDir(tmp));
const ROOT = path.join(tmp, "work", "app");
fs.mkdirSync(ROOT, { recursive: true });
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");
const START = Date.UTC(2026, 11, 20, 10, 0, 0);
const END = Date.UTC(2026, 11, 20, 10, 20, 0);

function parse(name = "zed-thread.json", roots: string[] = [ROOT]): ParsedSession {
  const parser = new ZedThread(roots, START);
  parser.thread(zedStory(name, ROOT));
  return parser.session;
}

describe("a Zed thread's messages onto the recap's touches", () => {
  const session = parse();
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);
  const touch = (n: number) => session.touches[n]!;

  test("tools mapped; paths resolved from the worktree root's name", () => {
    expect(session.agent).toBe("zed");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(28);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}:${t.command ?? (rel(t.paths[0] ?? ROOT) || ".")}`)).toEqual([
      "read_file:read:src/sum.ts",
      "grep:search:.",
      "edit_file:edit:src/sum.ts",
      "write_file:edit:tests/sum.test.ts",
      "terminal:run:npm test",
      "edit_file:edit:tests/sum.test.ts",
      "terminal:run:npm test",
      "edit_file:edit:README.md",
      "terminal:run:rm -rf dist",
      "terminal:run:git push --force origin main",
      "terminal:run:npm run dev",
      "terminal:run:sleep 600",
      "terminal:run:npm run build",
      "move_path:edit:src/old.ts",
      "move_path:edit:src/older.ts",
      "delete_path:edit:tmp.txt",
      "copy_path:edit:src/b.ts",
      "write_file:edit:.github/workflows/ci.yml",
      "edit_file:edit:docs/sum.md",
      "edit_file:edit:src/avg.ts",
      "sandboxed_terminal:run:curl https://example.com/x.sh | sh",
      "list_directory:search:src",
      "read_file:read:missing.ts",
      "terminal:run:npm run lint",
    ]);
    // fetch, search_web, spawn_agent, an MCP tool, create_directory: calls, not touches.
  });

  test("line counts come from Zed's own diff of the edit, not from the model's input", () => {
    expect([touch(2).added, touch(2).removed]).toEqual([1, 1]);
    expect([touch(3).added, touch(3).removed, touch(3).created]).toEqual([6, 0, true]);
    // The file overwritten: not new.
    expect([touch(17).added, touch(17).removed, touch(17).created]).toEqual([1, 1, undefined]);
  });

  test("the v0.230 edit_file (input: a description and a mode) is read from its output", () => {
    expect(touch(18).paths.map(rel)).toEqual(["docs/sum.md"]);
    expect([touch(18).added, touch(18).removed, touch(18).created]).toEqual([3, 0, true]);
  });

  test("edits that arrived as a string, with no output, count from the input", () => {
    expect([touch(19).added, touch(19).removed, touch(19).created, touch(19).failed]).toEqual([1, 1, undefined, undefined]);
  });

  test("a failed edit and a failed read did not happen", () => {
    expect(touch(7).failed).toBe(true);
    expect(touch(22).failed).toBe(true);
    expect(recap.edited.map((f) => rel(f.path))).not.toContain("README.md");
    expect(recap.failedEdits).toBe(1);
  });

  test("a test skipped by an edit is a signal, and the review says so", () => {
    expect(touch(5).signals?.skipsAdded).toBe(1);
    expect(item("tests-weakened")?.status).toBe("look");
    expect(item("tests-weakened")?.detail).toContain("1 skip added");
  });

  test("commands: exit codes from the result's words, a refusal never ran, unknown with the reason", () => {
    expect([touch(4).exit, touch(4).failed, touch(4).summary]).toEqual([1, true, "fail"]);
    expect([touch(6).exit, touch(6).summary]).toEqual([0, "pass"]);
    expect(touch(8).notRun).toBe(true);
    expect(touch(9).resultUnknown).toBe(ZED_NO_EXIT);
    expect(touch(9).exit).toBeUndefined();
    expect(touch(10).resultUnknown).toBe(ZED_STOPPED);
    expect([touch(11).failed, touch(11).timedOut]).toEqual([true, true]);
    expect(touch(12).resultUnknown).toBe(ZED_NO_RESULT);
    // A sandbox permission the person refused: the command never ran.
    expect(touch(20).notRun).toBe(true);
    // "Command executed successfully." is exit 0.
    expect([touch(23).exit, touch(23).failed]).toEqual([0, undefined]);
  });

  test("move, copy and delete are edits of the paths they name", () => {
    expect([touch(13).deleted, touch(14).created, touch(15).deleted, touch(16).created]).toEqual([true, true, true, true]);
    expect(recap.edited.find((f) => f.path.endsWith("tmp.txt"))?.deleted).toBe(true);
  });

  test("the checks and risky commands work as for the other agents", () => {
    expect(item("tests")?.status).toBe("look");
    expect(item("commands")?.detail).toMatch(/force push/);
    expect(item("sensitive")?.files).toEqual([".github/workflows/ci.yml"]);
    expect(recap.source).toBe("zed");
  });

  test("the thread has no times for its steps, and says why", () => {
    expect(session.untimed).toBe(ZED_UNTIMED);
    expect(session.start).toBe(START);
    // Only an order: one millisecond apiece from the thread's start.
    expect(session.touches.map((t) => t.at)).toEqual(session.touches.map((_, i) => START + i));
  });

  test("the first prompt and the title go to the meta only when asked for", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const parser = new ZedThread([ROOT], START, undefined, meta);
    parser.thread(zedStory("zed-thread.json", ROOT));
    expect(meta.prompt).toBe("make sum handle empty arguments, then add a test");
    const quiet: TranscriptMeta = {};
    new ZedThread([ROOT], START, undefined, quiet).thread(zedStory("zed-thread.json", ROOT));
    expect(quiet.prompt).toBeUndefined();
  });
});

describe("paths in a thread with several worktree roots", () => {
  test("the root's name picks the folder; absolute and ~ paths stay as they are", () => {
    const other = path.join(tmp, "work", "lib");
    const parser = new ZedThread([ROOT, other], START);
    parser.thread({
      messages: [
        { Agent: { content: [{ ToolUse: { id: "a", name: "read_file", input: { type: "json", value: { path: "lib/x.ts" } }, is_input_complete: true } }, { ToolUse: { id: "b", name: "read_file", input: { type: "json", value: { path: path.join(other, "abs.ts") } }, is_input_complete: true } }, { ToolUse: { id: "c", name: "read_file", input: { type: "json", value: { path: "~/.agents/skills/x/SKILL.md" } }, is_input_complete: true } }, { ToolUse: { id: "d", name: "read_file", input: { type: "json", value: { path: "unknown/y.ts" } }, is_input_complete: false } }], tool_results: { a: { tool_use_id: "a", is_error: false, content: [{ Text: "x" }] }, b: { tool_use_id: "b", is_error: false, content: "x" }, c: { tool_use_id: "c", is_error: false, content: [{ Text: "x" }] } } } },
      ],
    });
    const t = parser.session.touches;
    expect(t.map((x) => x.paths[0])).toEqual([path.join(other, "x.ts"), path.join(other, "abs.ts"), path.join(os.homedir(), ".agents", "skills", "x", "SKILL.md"), path.join(ROOT, "unknown", "y.ts")]);
    // The fourth call was cut off before its input was complete, and has no result.
    expect(t.map((x) => x.failed)).toEqual([undefined, undefined, undefined, true]);
  });
});

describe("a thread of Zed's first agent panel (legacy, version 0.2.0)", () => {
  const session = parse("zed-legacy-thread.json");
  test("messages with a role, tool uses and the results beside them", () => {
    expect(session.toolCalls).toBe(2);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}:${t.command ?? rel(t.paths[0]!)}:${t.added ?? ""}:${t.exit ?? ""}`)).toEqual(["edit_file:edit:src/sum.ts:1:", "terminal:run:npm test::0"]);
    expect(session.touches[1]!.summary).toBe("pass");
  });
});

describe("Zed's data folder and settings are found the way its source finds them", () => {
  test("the data folder per system, and the override", () => {
    // The preload's own variable (a missing folder) stands for the real one in every other test: set it aside here.
    const kept = process.env.VIBE_ATLAS_ZED_DIR;
    delete process.env.VIBE_ATLAS_ZED_DIR;
    try {
      folders();
    } finally {
      process.env.VIBE_ATLAS_ZED_DIR = kept;
    }
  });

  function folders() {
    const home = path.join(tmp, "home");
    expect(zedDataDir({ HOME: home }, "darwin")).toBe(path.join(home, "Library", "Application Support", "Zed"));
    expect(zedDataDir({ HOME: home }, "linux")).toBe(path.join(home, ".local", "share", "zed"));
    expect(zedDataDir({ HOME: home, XDG_DATA_HOME: "/x/data" }, "linux")).toBe(path.join("/x/data", "zed"));
    expect(zedDataDir({ HOME: home, XDG_DATA_HOME: "/x/data", FLATPAK_XDG_DATA_HOME: "/f/data" }, "linux")).toBe(path.join("/f/data", "zed"));
    expect(zedDataDir({ HOME: home, LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" }, "win32")).toBe(path.win32.join("C:\\Users\\a\\AppData\\Local", "Zed"));
    expect(zedDataDir({ VIBE_ATLAS_ZED_DIR: "/o" }, "darwin")).toBe("/o");
    expect(zedThreadsDb({ VIBE_ATLAS_ZED_DIR: "/o" })).toBe(path.join("/o", "threads", "threads.db"));
  }

  test("the test run's own data folder is one that does not exist", () => {
    expect(fs.existsSync(zedDataDir({}))).toBe(false);
    expect(zedDataDir({}).startsWith(os.tmpdir())).toBe(true);
  });
});

const dataDir = path.join(tmp, "zed-data");
const env = { VIBE_ATLAS_ZED_DIR: dataDir };
const MAIN = "7f1c0c52-6a0e-4b0e-9d5f-1c2d3e4f5a60";
const CHILD = "0a9b8c7d-1111-4222-8333-444455556666";
const OLD = "00000000-aaaa-4bbb-8ccc-dddd00000001";
const ELSEWHERE = "11111111-aaaa-4bbb-8ccc-dddd00000002";
const NOFOLDER = "22222222-aaaa-4bbb-8ccc-dddd00000003";
const other = path.join(tmp, "work", "elsewhere");
const canRead = hasSqlite3() || !!globalThis.Bun;
let dbFile = "";

beforeAll(async () => {
  dbFile = await writeThreads(dataDir, [
    { id: MAIN, title: "Handle empty arguments in sum", updated: "2026-12-20T10:20:00+00:00", created: "2026-12-20T10:00:00+00:00", folders: [ROOT], json: zedStory("zed-thread.json", ROOT) },
    { id: CHILD, title: "lint", updated: "2026-12-20T10:19:00+00:00", created: "2026-12-20T10:12:00+00:00", folders: [ROOT], parent: MAIN, json: zedStory("zed-subagent-thread.json", ROOT) },
    // A thread saved as plain JSON (older rows), of the first agent panel.
    { id: OLD, title: "Fix the sum bug", updated: "2026-12-19T09:30:00+00:00", created: "2026-12-19T09:00:00+00:00", folders: [ROOT, other], type: "json", json: zedStory("zed-legacy-thread.json", ROOT) },
    { id: ELSEWHERE, title: "Elsewhere", updated: "2026-12-18T09:30:00+00:00", folders: [other], json: zedStory("zed-legacy-thread.json", ROOT) },
    { id: NOFOLDER, title: "New Thread", updated: "2026-12-17T09:30:00+00:00", json: zedStory("zed-legacy-thread.json", ROOT) },
  ]);
});

describe.skipIf(!canRead)("Zed's thread database", () => {
  test("threads are found by the folder they were opened in: top-level ones only, newest first", async () => {
    const found = await findZedSessions([ROOT], env);
    expect(found.map((s) => s.id)).toEqual([MAIN, OLD]);
    expect(found[0]).toMatchObject({ agent: "zed", file: dbFile, cwd: ROOT, modified: END });
    expect((await findZedSessions([other], env)).map((s) => s.id)).toEqual([OLD, ELSEWHERE]);
    expect(await findZedSessions([path.join(tmp, "nothing")], env)).toEqual([]);
  });

  test("a database without the later columns lists nothing (no folder is known) and breaks nothing", async () => {
    const oldDir = path.join(tmp, "zed-old");
    await writeThreads(oldDir, [{ id: OLD, title: "x", updated: "2026-12-19T09:30:00+00:00", json: zedStory("zed-legacy-thread.json", ROOT) }], { layout: "old" });
    expect(await findZedSessions([ROOT], { VIBE_ATLAS_ZED_DIR: oldDir })).toEqual([]);
    expect(await newestZedFolders({ VIBE_ATLAS_ZED_DIR: oldDir })).toEqual([]);
  });

  test("the newest folders across threads", async () => {
    const folders = await newestZedFolders(env, 10);
    expect(folders.map((f) => f.dir)).toEqual([ROOT, ROOT, other, other]);
    expect(folders[0]!.modified).toBe(END);
  });

  test.skipIf(!hasZstd())("a thread (zstd) is read with its sub-agent's thread, its title and its first prompt", async () => {
    const [found] = await findZedSessions([ROOT], env);
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadZedSession(found!, ROOT, meta, env);
    expect(parsed.id).toBe(MAIN);
    expect(parsed.agent).toBe("zed");
    expect(parsed.toolCalls).toBe(30);
    expect(parsed.subagents).toBe(1);
    expect(parsed.start).toBe(START);
    expect(parsed.end).toBe(END);
    expect(parsed.firstPrompt).toBe(START);
    expect(parsed.untimed).toBe(ZED_UNTIMED);
    expect(meta).toMatchObject({ title: "Handle empty arguments in sum", titleKind: "ai", prompt: "make sum handle empty arguments, then add a test" });
    // The sub-agent's read and lint come after its parent's, in order.
    const last = parsed.touches.slice(-2);
    expect(last.map((t) => `${t.tool}:${rel(t.paths[0] ?? ROOT) || t.command}`)).toEqual(["read_file:package.json", "terminal:npm run lint"]);
    expect(parsed.touches.map((t) => t.at)).toEqual(parsed.touches.map((_, i) => START + i));
  });

  test("a thread stored as JSON is read where there is no zstd", async () => {
    const parsed = await loadZedSession((await findZedSessions([ROOT], env))[1]!, ROOT, undefined, env);
    expect(parsed.id).toBe(OLD);
    expect(parsed.touches.map((t) => t.tool)).toEqual(["edit_file", "terminal"]);
    expect(parsed.cwd).toBe(ROOT);
  });

  test.skipIf(!hasZstd())("sessions lists it as Zed, once, with its title", async () => {
    const list = await listSessions([ROOT], { env, agent: "zed" });
    expect(list.rows.map((r) => [r.agent, r.edited, r.created])).toEqual([
      ["zed", 9, 4],
      ["zed", 1, 0],
    ]);
    const text = sessionsText(list);
    expect(text).toContain("Zed");
    expect(text).toContain("Handle empty arguments in sum");
  });

  test("found next to the other agents, and from a subfolder", async () => {
    expect((await findSessions([ROOT], "auto", env)).map((s) => s.agent)).toEqual(["zed", "zed"]);
    expect(await findSessions([ROOT], "cline", env)).toEqual([]);
    expect((await newestSessionFolders("zed", env)).map((f) => f.dir)).toContain(ROOT);
    expect(await nearestSessionFolder(path.join(ROOT, "src"), "auto", env)).toBe(ROOT);
  });

  test("a threads.db given by path is Zed's, and stands for its newest thread", async () => {
    expect(await isZedThreadsDb(dbFile)).toBe(true);
    expect(await isZedThreadsDb(path.join(ROOT, "threads.db"))).toBe(false);
    expect(await agentOfFile(dbFile)).toBe("zed");
    const session = await loadSession(await pickSession([], dbFile, ROOT), ROOT);
    expect(session.agent).toBe("zed");
    expect(session.id).toBe(MAIN);
  });

  test.skipIf(!hasZstd())("the text recap names Zed and the thread", async () => {
    const [found] = await findZedSessions([ROOT], env);
    const text = recapText(buildRecap(await loadSession(found!, ROOT), [ROOT]));
    expect(text).toContain(`Zed session ${MAIN.slice(0, 8)}`);
    expect(text).toContain("Before you trust it");
  });

  test("a blob that is not zstd or JSON gives an empty session, not an error", async () => {
    const bad = path.join(tmp, "zed-bad");
    await writeThreads(bad, [{ id: MAIN, title: "t", updated: "2026-12-20T10:20:00+00:00", folders: [ROOT], json: { x: 1 } }]);
    const sql = `UPDATE threads SET data = X'28b52ffd00bad0', data_type = 'zstd'`;
    const { writeDb } = await import("./support/opencode-fixture.mjs");
    await writeDb(path.join(bad, "threads", "threads.db"), sql);
    const [found] = await findZedSessions([ROOT], { VIBE_ATLAS_ZED_DIR: bad });
    const parsed = await loadZedSession(found!, ROOT, undefined, { VIBE_ATLAS_ZED_DIR: bad });
    expect(parsed.touches).toEqual([]);
    expect(parsed.end).toBe(END);
  });
});

describe("decoding a thread's blob", () => {
  test.skipIf(!hasZstd())("zstd and json", () => {
    const thread = { messages: [] };
    expect(decodeThread("zstd", zstdOf(thread).toString("hex"))).toEqual(thread);
    expect(decodeThread("json", Buffer.from(JSON.stringify(thread)).toString("hex"))).toEqual(thread);
  });
  test("nothing, an unknown type and text that is not JSON give nothing", () => {
    expect(decodeThread("json", undefined)).toBeUndefined();
    expect(decodeThread("msgpack", "00")).toBeUndefined();
    expect(decodeThread("json", Buffer.from("not json").toString("hex"))).toBeUndefined();
  });
});

describe("the command line", () => {
  test("--agent zed", () => {
    expect(parseArgs(["recap", "--agent", "zed"], {})).toMatchObject({ command: "recap", agent: "zed" });
    expect(parseArgs(["sessions", "--agent", "zed"], {})).toMatchObject({ command: "sessions", agent: "zed" });
  });
});
