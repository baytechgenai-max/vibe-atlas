import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { FORGE_NO_EXIT, FORGE_NO_RESULT, FORGE_UNTIMED, ForgeConversation, forgeBaseDir, forgeDiffLines, forgePrompt, forgeShellOutput, forgeTime, forgeToolValue, findForgeSessions, isForgeDatabase, loadForgeSession, newestForgeFolders } from "../src/forge-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type ParsedSession, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { hasSqlite3 } from "./support/opencode-fixture.mjs";
import { AGENT_ID, mainStory, MAIN_ID, OLD_ID, oldStory, subagentStory, T0, writeForgeDb } from "./support/forge-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// Forge (github.com/tailcallhq/forgecode, formerly antinomyhq/forge) keeps one SQLite database for every project,
// `<base>/.forge.db` (`$FORGE_CONFIG`, else `~/forge` when it exists, else `~/.forge`): `conversations`, its `context`
// JSON holding `{ message: { text | tool } }` entries (older rows `{ text }` / `{ tool }` directly), the folder a
// conversation ran in in its system prompt's `<current_working_directory>`, and sub-agent conversations as rows named
// by a `{ aI: { conversationId } }` result value. The shapes come from tag v2.14.0 (commit 6ab58df: crates/forge_config
// reader.rs, crates/forge_domain env.rs & mcp.rs, crates/forge_repo conversation_record.rs & migrations,
// crates/forge_app operation.rs & tool_registry.rs, crates/forge_infra mcp_client.rs & executor.rs); the fixtures
// (support/forge-fixture.mjs) are written by hand, nothing was installed or run. The story: a read, a search, a patch,
// a write making a test with a skip, a failing run, the skip removed, a failed patch, a passing run, a refused rm, a
// force push, a build killed by a signal, a timed-out shell, the CI file overwritten, a semantic search, a todo and a
// sub-agent, an edit outside the folder, a removed file and a run with no result.

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-forge-")));
afterAll(() => removeTempDir(tmp));
const ROOT = path.join(tmp, "work", "app");
fs.mkdirSync(path.join(ROOT, "src"), { recursive: true });
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");

function parse(messages = mainStory(ROOT), meta?: TranscriptMeta): ParsedSession {
  const parser = new ForgeConversation(ROOT, T0, undefined, meta);
  parser.messages(messages);
  return parser.finish();
}

describe("a Forge conversation's messages onto the recap's touches", () => {
  const session = parse();
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);
  const touch = (n: number) => session.touches[n]!;

  test("tools mapped; relative paths from the folder; other tools are calls, not touches", () => {
    expect(session.agent).toBe("forge");
    expect(session.cwd).toBe(ROOT);
    // 19 tool calls (todo_write, task counted); 17 touches, the todo and the sub-agent call none.
    expect(session.toolCalls).toBe(19);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}:${t.command ?? (rel(t.paths[0] ?? ROOT) || ".")}`)).toEqual([
      "read:read:src/sum.ts",
      "fs_search:search:src",
      "patch:edit:src/sum.ts",
      "write:edit:tests/sum.test.ts",
      "shell:run:npm test",
      "patch:edit:tests/sum.test.ts",
      "patch:edit:README.md",
      "shell:run:npm test",
      "shell:run:rm -rf dist",
      "shell:run:git push --force origin main",
      "shell:run:npm run build",
      "shell:run:npm run dev",
      "write:edit:.github/workflows/ci.yml",
      "sem_search:search:.",
      "patch:edit:../outside.txt",
      "remove:edit:src/old.ts",
      "shell:run:npm run lint",
    ]);
  });

  test("line counts from Forge's diff in the result; a created write from its content; remove deletes", () => {
    expect([touch(2).added, touch(2).removed, touch(2).created]).toEqual([2, 1, undefined]);
    expect([touch(3).added, touch(3).removed, touch(3).created]).toEqual([7, 0, true]);
    expect([touch(5).added, touch(5).removed]).toEqual([1, 1]);
    expect([touch(12).added, touch(12).removed, touch(12).created]).toEqual([1, 1, undefined]);
    expect([touch(15).added, touch(15).removed, touch(15).deleted]).toEqual([0, 0, true]);
  });

  test("a failed edit did not happen", () => {
    expect(touch(6).failed).toBe(true);
    expect(recap.edited.map((f) => rel(f.path))).not.toContain("README.md");
    expect(recap.failedEdits).toBe(1);
  });

  test("a skipped test from the write is a signal, and the patch that removes the skip clears it", () => {
    expect(touch(3).signals?.skipsAdded).toBe(1);
    expect(touch(5).signals?.skipsRemoved).toBe(1);
    expect(item("tests-weakened")?.status).toBe("ok");
    const kept = parse(mainStory(ROOT).filter((m) => !JSON.stringify(m).includes('"c6"')));
    expect(reviewOf(buildRecap(kept, [ROOT])).items.find((i) => i.id === "tests-weakened")?.status).toBe("look");
  });

  test("commands: Forge's exit_code, a permission refusal, a signal kill, a timeout and no result", () => {
    expect([touch(4).exit, touch(4).failed, touch(4).summary]).toEqual([1, true, "fail"]);
    expect([touch(7).exit, touch(7).failed, touch(7).summary]).toEqual([0, undefined, "pass"]);
    expect(touch(8).notRun).toBe(true);
    expect(touch(8).exit).toBeUndefined();
    expect([touch(9).exit, touch(9).failed]).toEqual([1, true]);
    expect(touch(10).resultUnknown).toBe(FORGE_NO_EXIT);
    expect(touch(10).exit).toBeUndefined();
    expect(touch(11).timedOut).toBe(true);
    expect(touch(11).exit).toBeUndefined();
    expect(touch(16).resultUnknown).toBe(FORGE_NO_RESULT);
  });

  test("a path outside the folder is named; checks and risky commands work as for the other agents", () => {
    expect(recap.outside.map((f) => path.basename(f.path))).toEqual(["outside.txt"]);
    expect(item("commands")?.detail).toMatch(/force push/);
    expect(item("sensitive")?.files).toEqual([".github/workflows/ci.yml"]);
    expect(recap.source).toBe("forge");
  });

  test("order-only times from the created time; the session is untimed (no replay)", () => {
    expect(session.start).toBe(T0);
    expect(session.firstPrompt).toBe(T0);
    expect(session.untimed).toBe(FORGE_UNTIMED);
    expect(session.touches.map((t) => t.at)).toEqual(session.touches.map((_, i) => T0 + i));
    const noStart = new ForgeConversation(ROOT);
    noStart.messages(mainStory(ROOT));
    const plain = noStart.finish();
    expect(plain.untimed).toBe(FORGE_UNTIMED);
    expect(plain.touches.every((t) => t.at === undefined)).toBe(true);
  });

  test("the first prompt comes from the <task> wrapper, only when asked; the file attachment is no prompt", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    parse(mainStory(ROOT), meta);
    expect(meta.prompt).toBe("Make sum handle empty arguments");
    const quiet: TranscriptMeta = {};
    parse(mainStory(ROOT), quiet);
    expect(quiet.prompt).toBeUndefined();
    const late: TranscriptMeta = { wantPrompt: true };
    parse(mainStory(ROOT).slice(2), late);
    expect(late.prompt).toBeUndefined();
  });

  test("a sub-agent's conversation id is found in an aI result value", () => {
    const parser = new ForgeConversation(ROOT, T0);
    parser.messages(mainStory(ROOT));
    expect(parser.children()).toEqual([AGENT_ID]);
  });
});

describe("Forge's output text, values and times", () => {
  test("diff lines: the sign after the first |", () => {
    const diff = "1   |-  return a + b;\n  1 |+  return args.reduce((s, n) => s + n, 0);\n  2 |+  // empty: 0\n2 3 | }\n";
    expect(forgeDiffLines(diff)).toEqual({ added: ["  return args.reduce((s, n) => s + n, 0);", "  // empty: 0"], removed: ["  return a + b;"] });
    expect(forgeDiffLines("No changes applied")).toEqual({ added: [], removed: [] });
  });

  test("shell output: exit code when Forge has one, stdout and stderr; none when the process was killed", () => {
    const failed = `<shell_output\n  command="npm test"\n  shell="/bin/zsh"\n  exit_code="1"\n>\n<stdout\n  total_lines="1"\n><![CDATA[FAIL tests/sum.test.ts]]>\n</stdout>\n<stderr\n  total_lines="1"\n><![CDATA[boom]]>\n</stderr>\n</shell_output>`;
    expect(forgeShellOutput(failed)).toEqual({ exit: 1, output: "FAIL tests/sum.test.ts\nboom" });
    expect(forgeShellOutput(`<shell_output\n  command="kill -9 $$"\n  shell="/bin/zsh"\n>\n</shell_output>`)).toEqual({ output: "" });
  });

  test("tool values: text, markdown, fileDiff, pair, aI, empty", () => {
    expect(forgeToolValue({ text: "a" })).toEqual({ text: "a" });
    expect(forgeToolValue({ markdown: "# b" })).toEqual({ text: "# b" });
    expect(forgeToolValue({ fileDiff: { path: "/w/x.ts", old_text: "a", new_text: "b" } })).toEqual({ text: "[File diff: /w/x.ts]" });
    expect(forgeToolValue({ pair: [{ text: "first" }, { fileDiff: { path: "x" } }] })).toEqual({ text: "first" });
    expect(forgeToolValue({ aI: { value: "done", conversationId: AGENT_ID } })).toEqual({ text: "done", child: AGENT_ID });
    expect(forgeToolValue({ image: { url: "data:x", mime_type: "image/png" } })).toBeUndefined();
    expect(forgeToolValue("empty")).toEqual({});
  });

  test("prompts: the <task> wrapper, <system_date> taken off, attachments skipped", () => {
    expect(forgePrompt("<task>fix it</task>\n<system_date>2026-12-20</system_date>")).toBe("fix it");
    expect(forgePrompt("<file_content path=\"/x\">...</file_content>")).toBeUndefined();
    expect(forgePrompt("<system_date>2026-12-20</system_date>")).toBeUndefined();
    expect(forgePrompt("plain words")).toBe("plain words");
  });

  test("SQLite timestamps (UTC), ISO and Unix seconds/milliseconds", () => {
    expect(forgeTime("2026-12-20 10:00:00")).toBe(T0);
    expect(forgeTime("2026-12-20T10:00:00Z")).toBe(T0);
    expect(forgeTime("2026-12-20 10:00:00.500")).toBe(T0 + 500);
    expect(forgeTime(T0 / 1000)).toBe(T0);
    expect(forgeTime(T0)).toBe(T0);
    expect(forgeTime("")).toBeUndefined();
    expect(forgeTime(0)).toBeUndefined();
    expect(forgeTime(undefined)).toBeUndefined();
  });
});

describe("Forge's base folder is found the way its source finds it", () => {
  test("FORGE_CONFIG, the older ~/forge folder, then ~/.forge; the override; Windows too", async () => {
    // The preload's own variable (a missing folder) stands for the real one in every other test: set it aside here.
    const kept = process.env.VIBE_ATLAS_FORGE_DIR;
    delete process.env.VIBE_ATLAS_FORGE_DIR;
    try {
      const home = path.posix.join("/home", "ana");
      const P = path.posix;
      const W = path.win32;
      const none = () => false;
      const legacy = (dir: string) => dir === P.join(home, "forge");
      for (const platform of ["darwin", "linux"] as const) {
        expect(await forgeBaseDir({ HOME: home }, platform, none)).toBe(P.join(home, ".forge"));
        expect(await forgeBaseDir({ HOME: home }, platform, legacy)).toBe(P.join(home, "forge"));
      }
      expect(await forgeBaseDir({ HOME: home, FORGE_CONFIG: "/srv/forge" }, "linux", legacy)).toBe("/srv/forge");
      expect(await forgeBaseDir({ HOME: home, VIBE_ATLAS_FORGE_DIR: "/o" }, "darwin", legacy)).toBe("/o");
      const winHome = "C:\\Users\\Ana Li";
      expect(await forgeBaseDir({ USERPROFILE: winHome }, "win32", none)).toBe(W.join(winHome, ".forge"));
      expect(await forgeBaseDir({ USERPROFILE: winHome }, "win32", (dir) => dir === W.join(winHome, "forge"))).toBe(W.join(winHome, "forge"));
      expect(await forgeBaseDir({ USERPROFILE: winHome, FORGE_CONFIG: "D:\\forge" }, "win32", none)).toBe("D:\\forge");
    } finally {
      process.env.VIBE_ATLAS_FORGE_DIR = kept;
    }
  });

  test("the test run's own folder does not exist", async () => {
    expect(fs.existsSync(await forgeBaseDir({}))).toBe(false);
  });
});

const base = path.join(tmp, "forge");
const env = { VIBE_ATLAS_FORGE_DIR: base };
const OTHER = path.join(tmp, "work", "other");
const OTHER_ID = "5c4b3a2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d";
const STEP = 10_000;
const canRead = hasSqlite3() || !!globalThis.Bun;
let dbFile = "";

beforeAll(async () => {
  fs.mkdirSync(OTHER, { recursive: true });
  const rows: Parameters<typeof writeForgeDb>[1] = [
    { id: MAIN_ID, title: "Handle empty arguments", created: T0, updated: T0 + 180_000, messages: mainStory(ROOT) },
    // The sub-agent's conversation: its own row, initiator "agent", named by the task result; not listed.
    { id: AGENT_ID, title: "Write src/avg.ts", created: T0 + 100_000, updated: T0 + 120_000, initiator: "agent", messages: subagentStory(ROOT) },
    // An older conversation in the earlier shapes and columns, titled with a placeholder.
    { id: OLD_ID, title: "Untitled", created: T0 - 2 * 86_400_000, updated: T0 - 2 * 86_400_000, messages: oldStory(ROOT) },
    // A conversation with no messages, and one from another folder in the same database.
    { id: "empty-1", title: "x", created: T0, messages: [] },
    { id: OTHER_ID, title: "Other work", created: T0 - 3_600_000, updated: T0 - STEP, messages: oldStory(OTHER) },
  ];
  dbFile = await writeForgeDb(base, rows);
});

describe.skipIf(!canRead)("Forge's session database", () => {
  test("sessions are found by the folder their system prompt names: top-level ones with messages, newest first", async () => {
    const found = await findForgeSessions([ROOT], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLD_ID]);
    expect(found[0]).toMatchObject({ agent: "forge", file: dbFile, cwd: ROOT });
    expect(found[0]!.modified).toBe(T0 + 180_000);
    expect((await findForgeSessions([OTHER], env)).map((s) => s.id)).toEqual([OTHER_ID]);
    expect(await findForgeSessions([path.join(tmp, "nothing")], env)).toEqual([]);
  });

  test("the newest folders, from the same database's conversations", async () => {
    const folders = await newestForgeFolders(env, 10);
    expect(folders.map((f) => f.dir)).toEqual([ROOT, OTHER]);
  });

  test("a conversation is read with its sub-agent's, its title and its first prompt", async () => {
    const [found] = await findForgeSessions([ROOT], env);
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadForgeSession(found!, ROOT, meta, env);
    expect(parsed.id).toBe(MAIN_ID);
    expect(parsed.agent).toBe("forge");
    expect(parsed.toolCalls).toBe(21);
    expect(parsed.subagents).toBe(1);
    expect(parsed.start).toBe(T0);
    expect(parsed.firstPrompt).toBe(T0);
    expect(parsed.end).toBe(T0 + 180_000);
    expect(parsed.untimed).toBe(FORGE_UNTIMED);
    expect(meta).toMatchObject({ title: "Handle empty arguments", titleKind: "ai", prompt: "Make sum handle empty arguments" });
    const avg = parsed.touches.find((t) => t.kind === "edit" && rel(t.paths[0] ?? "") === "src/avg.ts");
    expect(avg).toMatchObject({ tool: "write", added: 1, removed: 0, created: true });
    const ats = parsed.touches.map((t) => t.at!);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
    // 17 of the main conversation, then the sub-agent's read (failed: no file yet) and write.
    expect(parsed.touches).toHaveLength(19);
    expect(parsed.touches[17]).toMatchObject({ tool: "read", kind: "read", failed: true });
  });

  test("a placeholder title is no title; an older database's conversation (direct entries, markdown values, path/search/content) is read", async () => {
    const found = await findForgeSessions([ROOT], env);
    const meta: TranscriptMeta = {};
    const parsed = await loadForgeSession(found[1]!, ROOT, meta, env);
    expect(meta.title).toBeUndefined();
    expect(parsed.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual(["read:read", "patch:edit", "shell:run"]);
    // No diff in the old result: the lines come from the call's arguments (search, content).
    expect([parsed.touches[1]!.added, parsed.touches[1]!.removed]).toEqual([2, 1]);
    expect(parsed.touches[2]!.exit).toBe(0);
    expect(parsed.firstPrompt).toBe(T0 - 2 * 86_400_000);
    const other = await loadForgeSession((await findForgeSessions([OTHER], env))[0]!, OTHER, undefined, env);
    expect(other.toolCalls).toBe(3);
  });

  test("sessions lists them as Forge, once each, with the title", async () => {
    const list = await listSessions([ROOT], { env, agent: "forge" });
    expect(list.rows.map((r) => r.agent)).toEqual(["forge", "forge"]);
    expect(list.rows[0]).toMatchObject({ id: MAIN_ID, subagents: 1, title: "Handle empty arguments" });
    const text = sessionsText(list);
    expect(text).toContain("Forge");
    expect(text).toContain("Handle empty arguments");
  });

  test("found next to the other agents, and from a subfolder", async () => {
    expect((await findSessions([ROOT], "auto", env)).map((s) => s.agent)).toEqual(["forge", "forge"]);
    expect(await findSessions([ROOT], "cline", env)).toEqual([]);
    expect((await newestSessionFolders("forge", env)).map((f) => f.dir)).toContain(ROOT);
    expect(await nearestSessionFolder(path.join(ROOT, "src"), "forge", env)).toBe(ROOT);
  });

  test("a .forge.db given by path is Forge's; it stands for its newest conversation, in the folder its system prompt names", async () => {
    expect(await isForgeDatabase(dbFile)).toBe(true);
    const fakeDir = path.join(tmp, "fake");
    fs.mkdirSync(fakeDir, { recursive: true });
    const fake = path.join(fakeDir, ".forge.db");
    fs.writeFileSync(fake, "not a database");
    expect(await isForgeDatabase(fake)).toBe(false);
    expect(await isForgeDatabase(path.join(tmp, "forge", "other.db"))).toBe(false);
    expect(await agentOfFile(dbFile)).toBe("forge");
    const session = await loadSession(await pickSession([], dbFile, ROOT), path.join(tmp, "elsewhere"));
    expect(session.agent).toBe("forge");
    expect(session.id).toBe(MAIN_ID);
    expect(session.cwd).toBe(ROOT);
  });

  test("the text recap names Forge and the session", async () => {
    const [found] = await findForgeSessions([ROOT], env);
    const text = recapText(buildRecap(await loadSession(found!, ROOT), [ROOT]));
    expect(text).toContain(`Forge session ${MAIN_ID.slice(0, 8)}`);
    expect(text).toContain("Before you trust it");
  });

  test("a context too broken to read is skipped, not an error; an old database without metrics is read", async () => {
    const bad = path.join(tmp, "bad");
    const badDb = await writeForgeDb(bad, [
      { id: "broken-1", title: "x", created: T0 + 5000, context: "not json" },
      { id: "old-1", title: "Old one", created: T0, messages: oldStory(ROOT) },
    ], { layout: "old" });
    const badEnv = { VIBE_ATLAS_FORGE_DIR: bad };
    const found = await findForgeSessions([ROOT], badEnv);
    expect(found.map((s) => s.id)).toEqual(["old-1"]);
    const parsed = await loadForgeSession(found[0]!, ROOT, undefined, badEnv);
    expect(parsed.toolCalls).toBe(3);
    expect(parsed.touches[0]).toMatchObject({ tool: "read", kind: "read" });
    expect(badDb.endsWith(".forge.db")).toBe(true);
  });
});

describe("the command line", () => {
  test("--agent forge", () => {
    expect(parseArgs(["recap", "--agent", "forge"], {})).toMatchObject({ command: "recap", agent: "forge" });
    expect(parseArgs(["sessions", "--agent", "forge"], {})).toMatchObject({ command: "sessions", agent: "forge" });
    expect(parseArgs(["setup", "--write", "forge"], {})).toMatchObject({ command: "setup", setupWrite: { action: "write", agent: "forge" } });
  });
});
