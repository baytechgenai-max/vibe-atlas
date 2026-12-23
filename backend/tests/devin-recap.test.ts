import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type ParsedSession, type TranscriptMeta } from "../src/session-recap.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import {
  canonicalDevinTool,
  devinCliDir,
  devinDataDir,
  devinDbFile,
  devinSessionsDir,
  DEVIN_NO_RESULT,
  findDevinSessions,
  isDevinSession,
  loadDevinSession,
  newestDevinFolders,
  parseDevinLog,
} from "../src/devin-session.ts";
import { HIDDEN_ID, logText, MAIN_ID, mainStory, metaJson, OLDER_ID, olderStory, hiddenStory, T0, writeDevinDb, writeFileStore } from "./support/devin-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// Devin CLI (`devin` 3000.18.2, published 2026-12-23) keeps sessions in `<data>/cli/sessions.db` (SQLite) or, with
// DEVIN_SESSION_STORE=files, in `<data>/cli/sessions/<id>/meta.json` + `log.jsonl`. The fixtures are hand-written from
// the binary's schema and the files the CLI wrote in a scratch HOME; nothing was installed for them.

const ROOT = path.resolve(path.sep, "work", "app");
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");

describe("a Devin CLI session onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const story = mainStory(ROOT);
  const session: ParsedSession = parseDevinLog(logText(story, { torn: true }), ROOT, undefined, meta, { workingDirectory: ROOT, title: story.title, subagentHeads: [40] });
  session.id = MAIN_ID;
  const recap = buildRecap(session, [ROOT]);
  const touch = (n: number) => session.touches[n]!;

  test("every call is counted once; the tools map to edits, reads, searches and shell commands; a subagent's chain and a compaction copy are not counted twice", () => {
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(19);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "edit:edit",
      "read:read",
      "grep:search",
      "glob:search",
      "exec:run",
      "write:edit",
      "edit:edit",
      "edit:edit",
      "exec:run",
      "exec:run",
      "exec:run",
      "exec:run",
      "exec:run",
      "edit:edit",
      "write:edit",
      "apply_patch:edit",
      "notebook_edit:edit",
    ]);
    expect(rel(touch(0).paths[0]!)).toBe("src/sum.ts");
    expect(touch(2).paths.map(rel)).toEqual(["src"]);
    expect(touch(3).paths).toEqual([ROOT]);
    expect(recap.reads.files).toBe(1);
    expect(recap.reads.searches).toBe(2);
    expect(canonicalDevinTool("exec")).toBe("bash");
    expect(canonicalDevinTool("shell_command")).toBe("bash");
    expect(canonicalDevinTool("mcp__github__list_issues")).toBe("mcp__github__list_issues");
  });

  test("edit lines from old_string/new_string and content; write is new; a skip is flagged; apply_patch is parsed; a failed edit changed nothing; an outside edit is outside", () => {
    expect([touch(0).added, touch(0).removed]).toEqual([1, 1]);
    expect([touch(5).added, touch(5).removed, touch(5).created]).toEqual([6, 0, true]);
    expect([touch(6).added, touch(6).removed]).toEqual([3, 1]);
    expect(touch(6).signals?.skipsAdded).toBe(1);
    expect(touch(7).failed).toBe(true);
    expect(recap.failedEdits).toBe(1);
    expect([touch(15).added, touch(15).removed]).toEqual([1, 1]);
    expect([touch(16).added, touch(16).removed]).toEqual([2, 0]);
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "nb.ipynb", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 2, 2]);
    expect(recap.outside.map((f) => path.basename(f.path))).toEqual(["outside.txt"]);
  });

  test("exec results: exit codes from JSON and from text, test summaries; a background run and a call with no result are unknown", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.tool, t.command, t.exit, t.summary, t.background, t.failed])).toEqual([
      ["exec", "npm test", 1, "fail", undefined, true],
      ["exec", "npm test", 0, "pass", undefined, undefined],
      ["exec", "git push --force origin fix", 0, undefined, undefined, undefined],
      ["exec", "npm run build", 2, undefined, undefined, true],
      ["exec", "npm run dev", undefined, undefined, true, undefined],
      ["exec", "npm run lint", undefined, undefined, undefined, undefined],
    ]);
    expect(runs[5]!.resultUnknown).toBe(DEVIN_NO_RESULT);
    expect(recap.checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:fail", "test:pass", "build:fail", "lint:unknown"]);
    expect(recap.checks[2]!.why).toBe("exit code 2");
    expect(recap.checks[3]!.why).toContain("no result");
    expect(recap.attention.some((a) => a.reason === "force push")).toBe(true);
    expect(recap.attention.some((a) => a.reason === "CI configuration")).toBe(true);
  });

  test("titles and the first prompt: the session's title, the person's words (is_user_input), not injected context or a later thanks", () => {
    expect(meta.title).toBe("Handle empty arguments");
    expect(meta.titleKind).toBe("ai");
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    // Devin stores Unix seconds, so the 0.5 s mark lands on T0.
    expect(session.firstPrompt).toBe(T0);
    expect(session.firstCall).toBe(T0 + 1000);
    expect(session.start).toBe(T0);
    expect(session.end).toBe(T0 + 31000);
  });

  test("recapText names the Devin CLI session, the force push and the skipped test", () => {
    const out = recapText(recap);
    expect(out).toContain(`Devin CLI session ${MAIN_ID.slice(0, 8)}`);
    expect(out).toContain("git push --force origin fix  (force push)");
    expect(out).toContain("1 skip added");
    expect(out).toContain("1 edit failed and changed nothing.");
    expect(out).toContain("Edited 4 files in 4 areas");
  });

  test("a session with no title falls back to the first prompt; a session with no nodes is empty; torn lines and other line kinds are skipped", () => {
    const m: TranscriptMeta = {};
    parseDevinLog(logText(olderStory(ROOT)), ROOT, undefined, m, { workingDirectory: ROOT, title: "Older Devin topic" });
    expect(m.title).toBe("Older Devin topic");
    const m2: TranscriptMeta = {};
    const parsed = parseDevinLog(JSON.stringify({ kind: "node", at: 1, node: { id: 0, message: { message_id: "u1", role: "user", content: "hello there", metadata: { is_user_input: true } } } }) + "\n", ROOT, undefined, m2);
    expect(m2.title).toBe("hello there");
    expect(m2.titleKind).toBe("ai");
    expect(parsed.toolCalls).toBe(0);
    expect(parsed.touches).toEqual([]);
    // The subagent's chain (head 40) is not the conversation.
    const onlySub = parseDevinLog(logText({ ...mainStory(ROOT), nodes: mainStory(ROOT).nodes.filter((n: { node_id: number }) => n.node_id >= 40) }), ROOT, undefined, undefined, { subagentHeads: [40] });
    expect(onlySub.toolCalls).toBe(0);
  });
});

/** Runs `fn` without this process's VIBE_ATLAS_DEVIN_DIR (the preload's guard), so the env given is what counts. */
const unguarded = async <T>(fn: () => Promise<T>): Promise<T> => {
  const saved = process.env.VIBE_ATLAS_DEVIN_DIR;
  delete process.env.VIBE_ATLAS_DEVIN_DIR;
  try {
    return await fn();
  } finally {
    if (saved !== undefined) process.env.VIBE_ATLAS_DEVIN_DIR = saved;
    else delete process.env.VIBE_ATLAS_DEVIN_DIR;
  }
};

describe("Devin CLI paths and names, per system", () => {
  test("data folder, cli folder, database and sessions: ~/.local/share/devin; DEVIN_SESSIONS_DIR, XDG_DATA_HOME and APPDATA move it", async () => {
    const P = path.posix;
    await unguarded(async () => {
      expect(devinDataDir({ HOME: "/home/ana" }, "linux")).toBe(P.join("/home/ana", ".local", "share", "devin"));
      expect(devinDataDir({ HOME: "/home/ana" }, "darwin")).toBe("/home/ana/.local/share/devin");
      expect(devinDataDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32")).toBe("C:\\Users\\Ana\\AppData\\Roaming\\devin");
      expect(devinDataDir({ USERPROFILE: "C:\\Users\\Ana", APPDATA: "D:\\Roaming" }, "win32")).toBe("D:\\Roaming\\devin");
      expect(devinDataDir({ HOME: "/home/ana", XDG_DATA_HOME: "/data" }, "linux")).toBe("/data/devin");
      expect(devinDataDir({ HOME: "/home/ana", DEVIN_SESSIONS_DIR: "/srv/devin" }, "linux")).toBe("/srv/devin");
      expect(devinDataDir({ HOME: "/home/ana", DEVIN_SESSIONS_DIR: "" }, "linux")).toBe("/home/ana/.local/share/devin");
      // Resolved and NFC-normalized, as the override is a path like any other.
      expect(devinDataDir({ HOME: "/home/ana", DEVIN_SESSIONS_DIR: "/srv/e\u0301quipe" }, "linux")).toBe("/srv/\u00e9quipe");
      expect(devinDataDir({ HOME: "/home/ana", DEVIN_SESSIONS_DIR: "rel/devin" }, "linux")).toBe(P.resolve("rel/devin"));
      // Our own override wins over both.
      expect(devinDataDir({ HOME: "/home/ana", VIBE_ATLAS_DEVIN_DIR: "/tmp/ours", DEVIN_SESSIONS_DIR: "/srv/devin" }, "linux")).toBe(path.resolve("/tmp/ours"));
      expect(devinCliDir({ HOME: "/home/ana" }, "linux")).toBe("/home/ana/.local/share/devin/cli");
      expect(devinDbFile({ HOME: "/home/ana" }, "linux")).toBe("/home/ana/.local/share/devin/cli/sessions.db");
      expect(devinSessionsDir({ HOME: "/home/ana" }, "linux")).toBe("/home/ana/.local/share/devin/cli/sessions");
      expect(devinSessionsDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32")).toBe("C:\\Users\\Ana\\AppData\\Roaming\\devin\\cli\\sessions");
      expect(devinDbFile({ HOME: "/home/ana", DEVIN_SESSIONS_DIR: "/srv/devin" }, "linux")).toBe("/srv/devin/cli/sessions.db");
      expect(devinSessionsDir({ HOME: "/home/ana", XDG_DATA_HOME: "/data" }, "darwin")).toBe("/data/devin/cli/sessions");
    });
  });

  test("--agent devin is accepted; the unknown-agent message names it; setup --write devin parses", () => {
    expect(parseArgs(["recap", "--agent", "devin"], {})).toMatchObject({ agent: "devin" });
    expect(() => parseArgs(["recap", "--agent", "trae"], {})).toThrow(/codebuff, jcode, qoder, qodercn, droid or devin/);
    expect(parseArgs(["setup", "--write", "devin"], {})).toMatchObject({ setupWrite: { action: "write", agent: "devin" } });
    expect(parseArgs(["setup", "--remove", "devin"], {})).toMatchObject({ setupWrite: { action: "remove", agent: "devin" } });
  });
});

describe("Devin CLI sessions on disk: the file store (DEVIN_SESSION_STORE=files)", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-devin-")));
  const repo = path.join(tmp, "work", "app");
  const home = path.join(tmp, "devin-home");
  fs.mkdirSync(repo, { recursive: true });
  const env = { VIBE_ATLAS_DEVIN_DIR: home };
  const savedGuard = process.env.VIBE_ATLAS_DEVIN_DIR;
  beforeAll(() => {
    process.env.VIBE_ATLAS_DEVIN_DIR = home;
  });
  afterAll(() => {
    if (savedGuard !== undefined) process.env.VIBE_ATLAS_DEVIN_DIR = savedGuard;
    else delete process.env.VIBE_ATLAS_DEVIN_DIR;
    removeTempDir(tmp);
  });
  const mainDir = writeFileStore(home, mainStory(repo), { torn: true });
  const olderDir = writeFileStore(home, olderStory(repo));
  const mainLog = path.join(mainDir, "log.jsonl");
  const mainMeta = path.join(mainDir, "meta.json");
  const olderLog = path.join(olderDir, "log.jsonl");
  const oldTime = new Date(Date.now() - 2 * 86_400_000);
  fs.utimesSync(olderLog, oldTime, oldTime);
  // Things beside the sessions that are not sessions.
  fs.mkdirSync(path.join(home, "cli", "sessions", "not-a-session"), { recursive: true });
  fs.writeFileSync(path.join(home, "cli", "sessions", "not-a-session", "notes.json"), "{}");

  test("findDevinSessions lists the folder's sessions newest first; a folder with no sessions is empty", async () => {
    const found = await findDevinSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLDER_ID]);
    expect(found[0]).toMatchObject({ agent: "devin", cwd: repo, file: mainLog });
    expect(await findDevinSessions([path.join(tmp, "elsewhere")], env)).toEqual([]);
  });

  test("loadDevinSession reads the log and meta: tool calls, title, prompt; light still counts edits", async () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const loaded = await loadDevinSession({ id: MAIN_ID, file: mainLog, modified: 1, agent: "devin", cwd: repo }, repo, meta);
    expect(loaded.agent).toBe("devin");
    expect(loaded.id).toBe(MAIN_ID);
    expect(loaded.toolCalls).toBe(19);
    expect(loaded.subagents).toBe(0);
    expect(meta.title).toBe("Handle empty arguments");
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    const light = await loadDevinSession({ id: MAIN_ID, file: mainLog, modified: 1, agent: "devin", cwd: repo }, repo, undefined, true);
    expect(light.toolCalls).toBe(19);
    expect(light.touches.filter((t) => t.kind === "edit").length).toBe(8);
  });

  test("isDevinSession: a session's log.jsonl or meta.json under <data>/cli/sessions/<id>; not other files or a stray copy; agentOfFile tells it", async () => {
    expect(await isDevinSession(mainLog, env)).toBe(true);
    expect(await isDevinSession(mainMeta, env)).toBe(true);
    expect(await isDevinSession(path.join(mainDir, "window_tools.json"), env)).toBe(false);
    expect(await isDevinSession(path.join(home, "cli", "sessions", "not-a-session", "notes.json"), env)).toBe(false);
    const stray = path.join(tmp, "stray", "log.jsonl");
    fs.mkdirSync(path.dirname(stray), { recursive: true });
    fs.writeFileSync(stray, logText(olderStory(repo)));
    fs.writeFileSync(path.join(path.dirname(stray), "meta.json"), metaJson(olderStory(repo)));
    expect(await isDevinSession(stray, env)).toBe(false);
    expect(await agentOfFile(mainLog, env)).toBe("devin");
    expect(await agentOfFile(mainMeta, env)).toBe("devin");
    expect(await agentOfFile(stray, env)).toBe("claude-code");
  });

  test("findSessions / loadSession / agentOfFile: devin only with --agent devin or auto; a session folder or log.jsonl by path", async () => {
    const auto = await findSessions([repo], "auto", env);
    expect(auto.filter((s) => s.agent === "devin").map((s) => s.id)).toEqual([MAIN_ID, OLDER_ID]);
    expect((await findSessions([repo], "claude-code", env)).filter((s) => s.agent === "devin")).toEqual([]);
    const meta: TranscriptMeta = { wantPrompt: true };
    const loaded = await loadSession({ id: MAIN_ID, file: mainLog, modified: 1, agent: "devin", cwd: repo }, repo, meta);
    expect(loaded.agent).toBe("devin");
    expect(loaded.toolCalls).toBe(19);
    expect(meta.title).toBe("Handle empty arguments");
    // By path alone (no agent): recognized as Devin CLI's.
    const byPath = await loadSession({ id: MAIN_ID, file: mainLog, modified: 1 }, repo);
    expect(byPath.agent).toBe("devin");
    expect(byPath.toolCalls).toBe(19);
    // The session's folder given to pickSession: its log.jsonl stands for it.
    const picked = await pickSession(await findDevinSessions([repo], env), mainDir, repo);
    expect(picked.id).toBe(MAIN_ID);
    expect(picked.file).toBe(mainLog);
  });

  test("nearestSessionFolder finds the repo's session from a subfolder; newestSessionFolders names the folder", async () => {
    const sub = path.join(repo, "src");
    fs.mkdirSync(sub, { recursive: true });
    expect(await unguarded(() => nearestSessionFolder(sub, "devin", env))).toBe(repo);
    const newest = await unguarded(() => newestSessionFolders("devin", env, 3));
    expect(newest[0]).toMatchObject({ dir: repo, agent: "devin" });
    expect((await newestDevinFolders(env, 3))[0]).toMatchObject({ dir: repo });
  });

  test("listSessions / sessionsText: rows carry the Devin CLI agent and the session's title", async () => {
    const list = await unguarded(() => listSessions([repo], { agent: "devin", limit: 20, env }));
    expect(list.total).toBe(2);
    expect(list.rows.map((r) => r.agent)).toEqual(["devin", "devin"]);
    expect(list.rows[0]!.title).toBe("Handle empty arguments");
    expect(list.rows[1]!.title).toBe("Older Devin topic");
    const text = sessionsText(list, "app");
    expect(text).toContain("Devin CLI");
    expect(text).toContain("Handle empty arguments");
    const none = await unguarded(() => listSessions([path.join(tmp, "elsewhere")], { agent: "devin", limit: 20, env }));
    expect(sessionsText(none, "elsewhere")).toContain("Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session found for elsewhere");
  });

  test("DEVIN_SESSIONS_DIR moves the data folder (cli/sessions under it); XDG_DATA_HOME/devin too", async () => {
    const moved = path.join(tmp, "moved-data");
    writeFileStore(moved, olderStory(repo));
    expect(await unguarded(() => findDevinSessions([repo], { DEVIN_SESSIONS_DIR: moved }))).toMatchObject([{ id: OLDER_ID, agent: "devin" }]);
    expect(await unguarded(() => isDevinSession(path.join(moved, "cli", "sessions", OLDER_ID, "log.jsonl"), { DEVIN_SESSIONS_DIR: moved }))).toBe(true);
    const xdg = path.join(tmp, "xdg-data");
    writeFileStore(path.join(xdg, "devin"), olderStory(repo));
    // Windows keeps Devin's data under %APPDATA%\devin (docs), everywhere else $XDG_DATA_HOME/devin.
    const xdgEnv = process.platform === "win32" ? { APPDATA: xdg } : { XDG_DATA_HOME: xdg };
    expect(await unguarded(() => findDevinSessions([repo], xdgEnv))).toMatchObject([{ id: OLDER_ID, agent: "devin" }]);
  });
});

describe("Devin CLI sessions on disk: the SQLite store (sessions.db, the default)", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-devin-db-")));
  const repo = path.join(tmp, "work", "app");
  const home = path.join(tmp, "devin-db-home");
  fs.mkdirSync(repo, { recursive: true });
  const env = { VIBE_ATLAS_DEVIN_DIR: home };
  const savedGuard = process.env.VIBE_ATLAS_DEVIN_DIR;
  let db = "";
  beforeAll(async () => {
    process.env.VIBE_ATLAS_DEVIN_DIR = home;
    db = await writeDevinDb(home, [mainStory(repo), olderStory(repo)], [hiddenStory(repo)]);
  });
  afterAll(() => {
    if (savedGuard !== undefined) process.env.VIBE_ATLAS_DEVIN_DIR = savedGuard;
    else delete process.env.VIBE_ATLAS_DEVIN_DIR;
    removeTempDir(tmp);
  });

  test("findDevinSessions reads the sessions table: non-hidden sessions for the folder, newest first", async () => {
    const found = await findDevinSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLDER_ID]);
    expect(found.map((s) => s.id)).not.toContain(HIDDEN_ID);
    expect(found[0]).toMatchObject({ agent: "devin", cwd: repo, file: db });
    expect(await findDevinSessions([path.join(tmp, "elsewhere")], env)).toEqual([]);
  });

  test("loadDevinSession reads message_nodes: same story; a subagent's chain is excluded; the database by path is the newest session", async () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const loaded = await loadDevinSession({ id: MAIN_ID, file: db, modified: 1, agent: "devin", cwd: repo }, repo, meta);
    expect(loaded.agent).toBe("devin");
    expect(loaded.id).toBe(MAIN_ID);
    expect(loaded.toolCalls).toBe(19);
    expect(loaded.touches.filter((t) => t.kind === "edit").length).toBe(8);
    expect(meta.title).toBe("Handle empty arguments");
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect(buildRecap(loaded, [repo]).checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:fail", "test:pass", "build:fail", "lint:unknown"]);
    // The database given by path: the newest non-hidden session (main's last activity is later).
    const newest = await loadDevinSession({ id: "sessions.db", file: db, modified: 1 }, repo);
    expect(newest.id).toBe(MAIN_ID);
    expect(newest.toolCalls).toBe(19);
    // The older session by id.
    const older = await loadDevinSession({ id: OLDER_ID, file: db, modified: 1, agent: "devin" }, repo);
    expect(older.id).toBe(OLDER_ID);
    expect(older.toolCalls).toBe(1);
    expect(older.touches.map((t) => t.kind)).toEqual(["read"]);
  });

  test("isDevinSession / agentOfFile / findSessions / newestDevinFolders / listSessions work for the database", async () => {
    expect(await isDevinSession(db, env)).toBe(true);
    expect(await agentOfFile(db, env)).toBe("devin");
    const auto = await findSessions([repo], "auto", env);
    expect(auto.filter((s) => s.agent === "devin").map((s) => s.id)).toEqual([MAIN_ID, OLDER_ID]);
    expect(await unguarded(() => newestDevinFolders(env, 3))).toMatchObject([{ dir: repo }]);
    const list = await unguarded(() => listSessions([repo], { agent: "devin", limit: 20, env }));
    expect(list.rows.map((r) => r.title)).toEqual(["Handle empty arguments", "Older Devin topic"]);
    const sub = path.join(repo, "src");
    fs.mkdirSync(sub, { recursive: true });
    expect(await unguarded(() => nearestSessionFolder(sub, "devin", env))).toBe(repo);
    // A file that is not a Devin database.
    const other = path.join(tmp, "other.db");
    fs.writeFileSync(other, "not sqlite");
    expect(await isDevinSession(other, env)).toBe(false);
  });

  test("both stores at once: a session present in both is listed once; the file store wins", async () => {
    const bothHome = path.join(tmp, "both-home");
    await writeDevinDb(bothHome, [mainStory(repo)]);
    writeFileStore(bothHome, olderStory(repo));
    const found = await unguarded(() => findDevinSessions([repo], { VIBE_ATLAS_DEVIN_DIR: bothHome }));
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLDER_ID]);
    const older = found.find((s) => s.id === OLDER_ID)!;
    expect(older.file).toContain("log.jsonl");
  });
});
