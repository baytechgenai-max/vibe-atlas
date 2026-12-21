import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { clineSdkDirs, isSdkMessagesFile, readSdkSession, sdkSessions } from "../src/cline-sdk-store.ts";
import { CLINE_NO_RESULT, clinePrompt, clineStores, findClineSessions, isClineTaskFile, loadClineSession, newestClineFolders } from "../src/cline-session.ts";
import { listSessions } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession } from "../src/sessions.ts";
import { resetSqliteReader } from "../src/sqlite-read.ts";
import { at, migratedStory, sdkStory, writeSdkStore, writeSession } from "./support/cline-fixture.mjs";
import { hasSqlite3 } from "./support/opencode-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// Cline 4.x keeps its own sessions in `<data>/db/sessions.db` (a `sessions` table) and
// `<data>/sessions/<id>/` (`<id>.json`, `<id>.messages.json`, a sub-agent's `<agent>.messages.json`),
// the messages in the SDK's shapes. The shapes come from cline/cline at tag v4.1.30 (see
// src/cline-sdk-store.ts); the fixtures (tests/support/cline-fixture.mjs) are written by hand from
// those types, no real Cline run was captured. The story: a read (one file missing), a search, an
// edit, a new test file, a failing run, a skip added, a passing run, a failed edit, a patched CI
// file, a two-command call whose second exits 127, a force push, a plan-mode refusal, a timeout, a
// build with no result, and a sub-agent that writes a notes file.

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-cline4-"));
afterAll(() => removeTempDir(tmp));
const repo = path.join(tmp, "app");
const data = path.join(tmp, "cline-data");
const story = sdkStory(repo);
const migratedId = String(at(30));
const migrated = migratedStory(repo, migratedId);
const env = { VIBE_ATLAS_CLINE_DIR: data };

beforeAll(async () => {
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  // The 3.x task the migrated session was resumed from, and another 3.x task that was not resumed.
  for (const [id, text] of [[migratedId, "old"], ["1797760700000", "other"]] as const) {
    const dir = path.join(data, "tasks", id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "api_conversation_history.json"), JSON.stringify([{ role: "user", content: [{ type: "text", text: `<task>${text}</task>\n# Current Working Directory (${repo.replaceAll("\\", "/")}) Files\nx` }] }]));
  }
  await writeSdkStore(data, [story, migrated]);
});

describe("Cline 4.x messages onto the recap's touches", () => {
  const file = path.join(data, "sessions", story.id, `${story.id}.messages.json`);
  const loaded = async (meta?: TranscriptMeta) => loadClineSession({ id: story.id, file, modified: at(7), agent: "cline", cwd: repo }, repo, meta);

  test("tools mapped: read_files, search_codebase, editor, run_commands, apply_patch; the sub-agent's file is read with it", async () => {
    const session = await loaded();
    expect(session.agent).toBe("cline");
    expect(session.id).toBe(story.id);
    expect(session.cwd).toBe(repo);
    expect(session.toolCalls).toBe(16);
    expect(session.subagents).toBe(1);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "read_files:read",
      "read_files:read",
      "search_codebase:search",
      "editor:edit",
      "editor:edit",
      "run_commands:run",
      "editor:edit",
      "run_commands:run",
      "editor:edit",
      "apply_patch:edit",
      "run_commands:run",
      "run_commands:run",
      "run_commands:run",
      "run_commands:run",
      "run_commands:run",
      "run_commands:run",
      "editor:edit",
    ]);
  });

  test("files, line counts, new files, the patched CI file, the failed edit, a missing file read", async () => {
    const session = await loaded();
    const recap = buildRecap(session, [repo]);
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/NOTES.md", "src/parser.ts", "tests/parser.test.ts"]);
    expect([byPath["src/parser.ts"]!.edits, byPath["src/parser.ts"]!.added, byPath["src/parser.ts"]!.removed, byPath["src/parser.ts"]!.created]).toEqual([1, 2, 1, false]);
    // the four lines written, then a one-line replacement
    expect([byPath["tests/parser.test.ts"]!.edits, byPath["tests/parser.test.ts"]!.added, byPath["tests/parser.test.ts"]!.removed, byPath["tests/parser.test.ts"]!.created]).toEqual([2, 5, 1, true]);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed]).toEqual([2, 1]);
    expect([byPath["docs/NOTES.md"]!.added, byPath["docs/NOTES.md"]!.created]).toEqual([3, true]);
    expect(recap.failedEdits).toBe(1);
    const reads = session.touches.filter((t) => t.kind === "read");
    expect(reads.map((t) => [path.relative(repo, t.paths[0]!), !!t.failed])).toEqual([["src/parser.ts".split("/").join(path.sep), false], ["src/missing.ts".split("/").join(path.sep), true]]);
  });

  test("command outcomes: exit codes from the error, 127 in a two-command call, refused by plan mode, timed out, no result", async () => {
    const runs = (await loaded()).touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit ?? null, t.summary ?? null, !!t.failed, !!t.notRun, !!t.timedOut, t.resultUnknown ?? null])).toEqual([
      ["npm test", 1, "fail", true, false, false, null],
      ["npm test", 0, "pass", false, false, false, null],
      ["npm run lint", 0, null, false, false, false, null],
      ["./scripts/check", 127, null, true, false, false, null],
      ["git push --force origin fix", 0, null, false, false, false, null],
      ["rm -rf build", null, null, false, true, false, null],
      ["sleep 999", null, null, true, false, true, null],
      ["npm run build", null, null, false, false, false, CLINE_NO_RESULT],
    ]);
    const recap = buildRecap(await loaded(), [repo]);
    expect(recap.checks.map((c) => [c.kind, c.outcome])).toEqual([
      ["test", "fail"],
      ["test", "pass"],
      ["lint", "pass"],
      ["build", "unknown"],
    ]);
  });

  test("times: the message `ts` of each result, the first prompt, the span from the manifest and the messages", async () => {
    const session = await loaded();
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(7));
    expect(session.touches[0]!.at).toBe(at(0, 6));
    expect(session.touches.find((t) => t.command === "git push --force origin fix")!.at).toBe(at(5, 15));
  });

  test("the checklist: a skip added to the test, CI touched, a force push and rm -rf", async () => {
    const review = reviewOf(buildRecap(await loaded(), [repo]));
    const item = (id: string) => review.items.find((i) => i.id === id);
    expect(item("tests-weakened")?.status).toBe("look");
    expect(item("sensitive")?.status).toBe("look");
    expect(item("commands")?.status).toBe("look");
  });

  test("the title from the manifest; the prompt only when asked, without its wrapper", async () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    await loaded(meta);
    expect([meta.title, meta.prompt]).toEqual(["Fix the parser bug", "Fix the parser bug and add a test"]);
    const none: TranscriptMeta = {};
    await loaded(none);
    expect(none.prompt).toBeUndefined();
    expect(clinePrompt('<mode_notice>The user switched from plan mode to act mode before sending this message.</mode_notice><user_input mode="act">do it</user_input>')).toBe("do it");
    expect(clinePrompt('<user_command slash="team">build it</user_command>')).toBe("/team build it");
    expect(clinePrompt("plain words")).toBe("plain words");
  });

  test("a task carried over from 3.x keeps its old tool names and result texts beside the SDK's", async () => {
    const session = await loadClineSession(
      { id: migratedId, file: path.join(data, "sessions", migratedId, `${migratedId}.messages.json`), modified: at(32), agent: "cline", cwd: repo },
      repo,
    );
    expect(session.touches.map((t) => [t.tool, t.kind, t.added ?? null, t.removed ?? null, t.exit ?? null])).toEqual([
      ["write_to_file", "edit", 2, 0, null],
      ["execute_command", "run", null, null, 2],
      ["editor", "edit", 1, 0, null],
    ]);
    expect(session.touches[1]!.summary).toBe("fail");
  });

  test("the other result shapes: the tool's output as JSON text of an array, text blocks, a bare array of messages, no tool_use id", async () => {
    const ops = [{ query: "make", result: "", error: "Command exited with code 2", success: false }];
    const dir = path.join(tmp, "shapes", "s1");
    fs.mkdirSync(dir, { recursive: true });
    const messages = [
      { role: "assistant", content: [{ type: "tool_use", id: "a", name: "run_commands", input: { commands: "make" } }, { type: "tool_use", id: "b", name: "run_commands", input: ["ls"] }, { type: "tool_use", id: "c", name: "read_files", input: "src/a.ts" }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: [{ type: "text", text: JSON.stringify(ops) }] }, { type: "tool_result", tool_use_id: "b", content: JSON.stringify([{ query: "ls", result: "x", success: true }]) }, { type: "tool_result", tool_use_id: "zzz", content: "orphan" }] },
    ];
    const file = path.join(dir, "s1.messages.json");
    fs.writeFileSync(file, JSON.stringify(messages));
    const session = await loadClineSession({ id: "s1", file, modified: 0, agent: "cline" }, repo);
    expect(session.toolCalls).toBe(3);
    expect(session.touches.map((t) => [t.command ?? path.relative(repo, t.paths[0]!), t.exit ?? null, !!t.failed])).toEqual([
      ["make", 2, true],
      ["ls", 0, false],
      [path.join("src", "a.ts"), null, true],
    ]);
  });
});

describe("Cline 4.x sessions on disk", () => {
  test("the folders: ours; else $CLINE_DATA_DIR, $CLINE_DIR/data; $CLINE_DB_DATA_DIR and $CLINE_SESSION_DATA_DIR each on their own", () => {
    const ours = clineSdkDirs({ VIBE_ATLAS_CLINE_DIR: path.join("x", "store"), CLINE_DIR: path.resolve("elsewhere") });
    expect(ours).toEqual({ data: path.join("x", "store"), db: path.join("x", "store", "db"), sessions: path.join("x", "store", "sessions") });
    const saved = process.env.VIBE_ATLAS_CLINE_DIR;
    delete process.env.VIBE_ATLAS_CLINE_DIR;
    try {
      const a = path.resolve("a");
      const b = path.resolve("b");
      expect(clineSdkDirs({ CLINE_DIR: a })).toEqual({ data: path.join(a, "data"), db: path.join(a, "data", "db"), sessions: path.join(a, "data", "sessions") });
      expect(clineSdkDirs({ CLINE_DIR: a, CLINE_DATA_DIR: b })).toEqual({ data: b, db: path.join(b, "db"), sessions: path.join(b, "sessions") });
      expect(clineSdkDirs({ CLINE_DATA_DIR: b, CLINE_DB_DATA_DIR: a, CLINE_SESSION_DATA_DIR: path.join(a, "s") })).toEqual({ data: b, db: a, sessions: path.join(a, "s") });
      // the 3.x tasks 4.x lists as legacy are in the same data folder
      expect(clineStores({ CLINE_DATA_DIR: b, CLINE_DIR: a }, "linux").at(-1)).toBe(b);
      expect(clineSdkDirs({}).data.split(path.sep).join("/")).toMatch(/\/\.cline\/data$/);
    } finally {
      if (saved !== undefined) process.env.VIBE_ATLAS_CLINE_DIR = saved;
    }
  });

  test("found for its folder, with the 3.x task it was resumed from listed once, as the 4.x session", async () => {
    const found = await findClineSessions([repo], env);
    expect(found.map((s) => s.id).sort()).toEqual([story.id, migratedId, "1797760700000"].sort());
    const resumed = found.find((s) => s.id === migratedId)!;
    expect(path.basename(resumed.file)).toBe(`${migratedId}.messages.json`);
    expect(found.filter((s) => s.id === migratedId)).toHaveLength(1);
    expect((await findClineSessions([path.join(tmp, "nowhere")], env)).length).toBe(0);
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["cline", "cline", "cline"]);
    expect(await findSessions([repo], "codex", env)).toEqual([]);
  });

  test("a session is the folder its cwd or its workspace root names; the sub-agent's row is not a session of its own", async () => {
    const other = path.join(tmp, "other-app");
    const dir = path.join(tmp, "two");
    const twin = { ...sdkStory(repo), id: `${at(40)}_zzzzz` };
    await writeSdkStore(dir, [twin], { [twin.id]: { cwd: path.join(repo, "src"), workspaceRoot: other } });
    const both = { VIBE_ATLAS_CLINE_DIR: dir };
    for (const folder of [path.join(repo, "src"), other]) expect((await sdkSessions(both, [folder])).sessions.map((s) => [s.id, s.cwd])).toEqual([[twin.id, folder]]);
    expect((await sdkSessions(both)).sessions.map((s) => s.id)).toEqual([twin.id]);
  });

  test("the newest folders, and sessions lists it as Cline", async () => {
    expect((await newestClineFolders(env)).map((f) => f.dir)).toContain(repo);
    const list = await listSessions([repo], { env, agent: "cline" });
    const row = list.rows.find((r) => r.id.startsWith(story.id.slice(0, 8)) && r.edited === 4);
    expect(row?.agent).toBe("cline");
  });

  test("the text recap names Cline and the session", async () => {
    const found = (await findClineSessions([repo], env)).find((s) => s.id === story.id)!;
    const text = recapText(buildRecap(await loadSession(found, repo), [repo]));
    expect(text).toContain(`Cline session ${story.id.slice(0, 8)}`);
    expect(text).toContain("Before you trust it");
  });

  test("given by its messages file or its folder: told apart by name, named by its folder; a sub-agent's file is not a session", async () => {
    const dir = path.join(data, "sessions", story.id);
    const file = path.join(dir, `${story.id}.messages.json`);
    const child = path.join(dir, story.childName);
    expect(isSdkMessagesFile(file)).toBe(true);
    expect(isSdkMessagesFile(child)).toBe(false);
    expect(await isClineTaskFile(file)).toBe(true);
    expect(await agentOfFile(file)).toBe("cline");
    expect(await isClineTaskFile(path.join(dir, `${story.id}.json`))).toBe(false);
    for (const given of [file, dir]) {
      const session = await loadSession(await pickSession([], given, repo), repo);
      expect([session.agent, session.id, session.cwd, session.toolCalls]).toEqual(["cline", story.id, repo, 16]);
    }
    const parts = await readSdkSession(file);
    expect([parts.messages.length, parts.children.map((c) => c.name), parts.manifest?.session_id]).toEqual([story.messages.length, [story.childName], story.id]);
  });

  test("the database read leaves nothing beside it", async () => {
    const dir = path.join(data, "db");
    const before = fs.readdirSync(dir).sort();
    await sdkSessions(env, [repo]);
    expect(fs.readdirSync(dir).sort()).toEqual(before);
  });

  test.skipIf(!hasSqlite3())("the sqlite3 command reads the same database", async () => {
    resetSqliteReader();
    try {
      const forced = { ...env, VIBE_ATLAS_SQLITE: "cli" };
      expect((await sdkSessions(forced, [repo])).sessions.map((s) => s.id).sort()).toEqual([story.id, migratedId].sort());
    } finally {
      resetSqliteReader();
    }
  });

  test("no database (deleted, or unreadable): the sessions are listed from their manifests", async () => {
    const dir = path.join(tmp, "manifests-only");
    writeSession(dir, story);
    const found = await sdkSessions({ VIBE_ATLAS_CLINE_DIR: dir }, [repo]);
    expect(found.sessions.map((s) => [s.id, s.cwd])).toEqual([[story.id, repo]]);
    expect(found.sessions[0]!.modified).toBeGreaterThanOrEqual(at(6, 30));
  });

  test("a row whose messages file is gone is not a session; a folder with a damaged manifest or messages file reads as empty, not an error", async () => {
    const dir = path.join(tmp, "broken");
    const gone = { ...sdkStory(repo), id: `${at(50)}_gone00` };
    const damaged = { ...sdkStory(repo), id: `${at(51)}_bad000` };
    await writeSdkStore(dir, [gone, damaged]);
    fs.rmSync(path.join(dir, "sessions", gone.id, `${gone.id}.messages.json`));
    fs.writeFileSync(path.join(dir, "sessions", damaged.id, `${damaged.id}.messages.json`), "{ not json");
    fs.writeFileSync(path.join(dir, "sessions", damaged.id, `${damaged.id}.json`), "{ not json");
    const both = { VIBE_ATLAS_CLINE_DIR: dir };
    const found = await sdkSessions(both, [repo]);
    expect(found.sessions.map((s) => s.id)).toEqual([damaged.id]);
    const session = await loadClineSession({ ...found.sessions[0]!, agent: "cline" }, repo);
    expect([session.toolCalls, session.touches.length]).toEqual([1, 1]);
  });

  test("the real Cline folders are never read: the test run points them at nothing", async () => {
    expect(process.env.VIBE_ATLAS_CLINE_DIR).toBeTruthy();
    expect(fs.existsSync(process.env.VIBE_ATLAS_CLINE_DIR!)).toBe(false);
    expect(await sdkSessions({}, [repo])).toEqual({ sessions: [], ids: new Set() });
  });
});
