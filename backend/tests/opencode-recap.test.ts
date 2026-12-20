import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, recapText, type ParsedSession, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { findOpenCodeSessions, OPENCODE_LOST, OPENCODE_NO_RESULT, OpenCodeSession, opencodeDataDir } from "../src/opencode-session.ts";
import { immutable, inlineParams, resetSqliteReader, sqliteQuery, sqliteReader } from "../src/sqlite-read.ts";
import { besideFile, hasSqlite3, story, v1Sql, v2Sql, writeClosedDb, writeDb, writeStorage } from "./support/opencode-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// OpenCode (anomalyco/opencode, formerly sst/opencode) keeps sessions in its data folder
// (~/.local/share/opencode): JSON files under storage/ in 1.0-1.1, then opencode.db (SQLite)
// with `session` / `message` / `part` tables in 1.2-1.19 and `session_v2` / `session_message` /
// `session_part` in 2.x. The fixtures are synthetic, in the shapes of OpenCode's own schemas
// (v1.1.65 message-v2.ts and tools; v2.6.6 session-message.ts, session/sql.ts and tool plugins);
// no real OpenCode run was captured. Each story: read, search, edit, a failing test run, a skip
// added, a passing run, a new doc, a CI file patched, a failed edit, a sub-agent that lints, a
// code edit after the last test run, a force push, and commands that never finished.

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-opencode-"));
afterAll(() => removeTempDir(tmp));
const ROOT = path.join(tmp, "app");
fs.mkdirSync(ROOT, { recursive: true });
const at = (m: number, s = 0, ms = 0) => Date.UTC(2026, 11, 20, 10, m, s, ms);

/** Parses a story straight from its records, no disk. */
function parseV1(): ParsedSession {
  const v1 = story("opencode-1x-session.json", ROOT);
  const parser = new OpenCodeSession(ROOT);
  for (const s of v1.sessions) for (const m of s.messages) parser.v1(m.info, m.parts);
  return parser.finish();
}
function parseV2(): ParsedSession {
  const v2 = story("opencode-2x-session.json", ROOT);
  const parser = new OpenCodeSession(ROOT);
  for (const m of v2.messages) {
    const parts = v2.parts.filter((p: { message_id: string }) => p.message_id === m.id).map((p: { data: unknown }) => p.data);
    parser.v2(m.type, { ...m.data, content: [...parts, ...(m.data.content ?? [])] }, m.time_created);
  }
  return parser.finish();
}

describe("OpenCode 1.x messages and parts onto the recap's touches", () => {
  const session = parseV1();
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("tools mapped: read, grep, glob, edit, bash, write, apply_patch, a failed edit", () => {
    expect(session.agent).toBe("opencode");
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "read:read",
      "grep:search",
      "glob:search",
      "edit:edit",
      "bash:run",
      "edit:edit",
      "bash:run",
      "write:edit",
      "apply_patch:edit",
      "edit:edit",
      "edit:edit",
      "bash:run",
      "bash:run",
      "bash:run",
      // The sub-agent's session, read after its parent.
      "read:read",
      "bash:run",
    ]);
    // task (the sub-agent) is a call, not a touch.
    expect(session.toolCalls).toBe(17);
    expect(recap.source).toBe("opencode");
  });

  test("files, line counts from OpenCode's filediff, new file, failed edit", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/sum.md", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 2, 1]);
    expect(byPath["docs/sum.md"]!.created).toBe(true);
    expect(byPath["docs/sum.md"]!.added).toBe(3);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed]).toEqual([2, 1]);
    expect(recap.failedEdits).toBe(1);
  });

  test("outcomes from the exit code OpenCode kept, a test summary, a timeout, a call that never ended", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary ?? null, t.timedOut ?? false, t.resultUnknown ?? null])).toEqual([
      ["npm test", 1, "fail", false, null],
      ["npm test", 0, "pass", false, null],
      ["git push --force origin fix", 0, null, false, null],
      ["sleep 999", undefined, null, true, null],
      ["npm run build", undefined, null, false, OPENCODE_NO_RESULT],
      ["npm run lint", 0, null, false, null],
    ]);
    expect(recap.checks.map((c) => [c.kind, c.outcome])).toEqual([
      ["test", "fail"],
      ["test", "pass"],
      ["build", "unknown"],
      ["lint", "pass"],
    ]);
  });

  test("times: each call's end, the prompt, the span", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(12, 5));
    expect(session.touches[0]!.at).toBe(at(0, 6, 40));
    expect(session.touches.find((t) => t.command === "git push --force origin fix")!.at).toBe(at(10, 3));
  });

  test("the checklist: code changed after the last test run, a skip added, CI touched, a force push", () => {
    expect(item("tests")?.status).toBe("look");
    expect(item("tests-weakened")?.status).toBe("look");
    expect(item("sensitive")?.status).toBe("look");
    expect(item("commands")?.status).toBe("look");
  });
});

describe("OpenCode 2.x session_message rows onto the recap's touches", () => {
  const session = parseV2();
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("tools mapped: read, grep, glob, edit, shell, write, patch (two files), a failed edit", () => {
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "read:read",
      "grep:search",
      "glob:search",
      "edit:edit",
      "shell:run",
      "edit:edit",
      "shell:run",
      "write:edit",
      "patch:edit",
      "patch:edit",
      "edit:edit",
      "edit:edit",
      "shell:run",
      "shell:run",
      "shell:run",
      "shell:run",
      "shell:run",
      "shell:run",
      "read:read",
      "shell:run",
    ]);
    expect(session.toolCalls).toBe(20);
  });

  test("files and line counts from each FileDiff; added files are new; the failed edit", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/sum.md", "src/round.ts", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 2, 1]);
    expect(byPath["src/round.ts"]!.created).toBe(true);
    expect(byPath["docs/sum.md"]!.created).toBe(true);
    expect(byPath["src/sum.ts"]!.created).toBe(false);
    expect(recap.failedEdits).toBe(1);
  });

  test("shell outcomes: exit codes, background, timeout, refused, lost, still running", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit ?? null, t.summary ?? null, !!t.background, !!t.timedOut, !!t.notRun, t.resultUnknown ?? null])).toEqual([
      ["npm test", 1, "fail", false, false, false, null],
      ["npm test", 0, "pass", false, false, false, null],
      ["git push --force origin fix", 0, null, false, false, false, null],
      ["npm run dev", null, null, true, false, false, null],
      ["sleep 999", null, null, false, true, false, null],
      ["rm -rf /tmp/cache", null, null, false, false, true, null],
      ["npm run e2e", null, null, false, false, false, OPENCODE_LOST],
      ["npm run build", null, null, false, false, false, OPENCODE_NO_RESULT],
      ["npm run lint", 0, null, false, false, false, null],
    ]);
  });

  test("the checklist matches the 1.x story", () => {
    expect(item("tests")?.status).toBe("look");
    expect(item("tests-weakened")?.status).toBe("look");
    expect(item("sensitive")?.status).toBe("look");
    expect(item("commands")?.status).toBe("look");
  });

  test("a command the person ran (`!ls`) is not the agent's: 1.x's synthetic note, 2.x's shell message", () => {
    const parser = new OpenCodeSession(ROOT);
    const bash = { type: "tool", tool: "bash", callID: "c", state: { status: "completed", input: { command: "rm -rf build" }, output: "", metadata: { exit: 0 }, time: { start: at(1), end: at(1) } } };
    parser.v1({ role: "user", time: { created: at(1) } }, [{ type: "text", synthetic: true, text: "The following tool was executed by the user" }]);
    parser.v1({ role: "assistant", time: { created: at(1) } }, [bash]);
    parser.v2("shell", { command: "rm -rf build", status: "completed", exit: 0, time: { created: at(2) } });
    parser.v1({ role: "assistant", time: { created: at(3) } }, [bash]);
    const session = parser.finish();
    expect(session.touches.length).toBe(1);
    expect(session.touches[0]!.at).toBe(at(1));
    expect(session.firstPrompt).toBeUndefined();
  });

  test("a slash command is not the prompt; prompts only when asked", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const parser = new OpenCodeSession(ROOT, undefined, meta);
    parser.v2("user", { text: "/init", time: { created: at(0) } });
    parser.v2("user", { text: "Add a README", time: { created: at(1) } });
    parser.title("New session - 2026-12-20T10:00:00.000Z");
    expect(meta.prompt).toBe("Add a README");
    expect(meta.title).toBeUndefined();
    expect(parser.finish().firstPrompt).toBe(at(0));
  });
});

describe("OpenCode on disk: JSON files, 1.x tables, 2.x tables", () => {
  const data = (name: string) => path.join(tmp, name, "opencode");
  const env = (name: string) => ({ VIBE_ATLAS_OPENCODE_DIR: data(name), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini") });

  beforeAll(async () => {
    writeStorage(data("files"), story("opencode-1x-session.json", ROOT));
    await writeDb(path.join(data("v1"), "opencode.db"), v1Sql(story("opencode-1x-session.json", ROOT)));
    await writeDb(path.join(data("v2"), "opencode.db"), v2Sql(story("opencode-2x-session.json", ROOT)));
    await writeDb(path.join(data("v2-inline"), "opencode.db"), v2Sql(story("opencode-2x-session.json", ROOT), { parts: false }));
    // An upgraded install: the 1.x tables, the 2.x tables holding the same session copied over, and the old JSON files.
    writeStorage(data("upgraded"), story("opencode-1x-session.json", ROOT));
    await writeDb(path.join(data("upgraded"), "opencode.db"), v1Sql(story("opencode-1x-session.json", ROOT)));
    await writeDb(path.join(data("upgraded"), "opencode.db"), v2Sql(story("opencode-2x-session.json", ROOT)).replaceAll("ses_5d2e1b3c5ffeHj4Kq7Rn2Pw8Ty", "ses_4c1f0a2b3ffeRk7Tq2Wm9Xa1Bc"));
  });

  test("the data folder: ours, else $XDG_DATA_HOME/opencode, else ~/.local/share/opencode", () => {
    expect(opencodeDataDir({ VIBE_ATLAS_OPENCODE_DIR: "/x" })).toBe("/x");
    const saved = process.env.VIBE_ATLAS_OPENCODE_DIR;
    delete process.env.VIBE_ATLAS_OPENCODE_DIR;
    try {
      expect(opencodeDataDir({ XDG_DATA_HOME: path.join(tmp, "xdg") })).toBe(path.join(tmp, "xdg", "opencode"));
      expect(opencodeDataDir({})).toBe(path.join(os.homedir(), ".local", "share", "opencode"));
    } finally {
      process.env.VIBE_ATLAS_OPENCODE_DIR = saved;
    }
  });

  for (const [name, title, edited] of [
    ["files", "1.0-1.1 JSON files", 4],
    ["v1", "1.2-1.19 tables", 4],
    ["v2", "2.x tables with session_part", 5],
    ["v2-inline", "2.x tables before session_part", 5],
  ] as const) {
    test(`${title}: found for the folder (not the sub-agent), read with its sub-agent`, async () => {
      const found = await findOpenCodeSessions([ROOT], env(name));
      expect(found.length).toBe(1);
      expect(found[0]!.agent).toBe("opencode");
      expect(found[0]!.cwd).toBe(ROOT);
      expect(found[0]!.modified).toBe(at(12, 5));
      const meta: TranscriptMeta = {};
      const session = await loadSession(found[0]!, ROOT, meta);
      expect(session.subagents).toBe(1);
      expect(session.touches.some((t) => t.command === "npm run lint" && t.exit === 0)).toBe(true);
      expect(meta.title).toMatch(/^Fix sum rounding and add docs$/);
      const recap = buildRecap(session, [ROOT]);
      expect(recap.edited.length).toBe(edited);
      expect(recap.checks.slice(0, 2).map((c) => c.outcome)).toEqual(["fail", "pass"]);
    });
  }

  test("an upgraded install: one session, read from the 2.x tables", async () => {
    const found = await findOpenCodeSessions([ROOT], env("upgraded"));
    expect(found.map((s) => [s.id, path.basename(s.file)])).toEqual([["ses_4c1f0a2b3ffeRk7Tq2Wm9Xa1Bc", "opencode.db"]]);
    const session = await loadSession(found[0]!, ROOT);
    expect(session.touches.some((t) => t.tool === "shell")).toBe(true);
    expect(session.touches.some((t) => t.tool === "bash")).toBe(false);
  });

  test("another folder, a subfolder and --agent: only that exact folder; the nearest one above", async () => {
    expect(await findOpenCodeSessions([path.join(tmp, "elsewhere")], env("v2"))).toEqual([]);
    expect((await findSessions([ROOT], "opencode", env("v2"))).length).toBe(1);
    expect((await findSessions([ROOT], "gemini", env("v2"))).length).toBe(0);
    expect((await findSessions([ROOT], "auto", env("v2")))[0]!.agent).toBe("opencode");
    const sub = path.join(ROOT, "src");
    fs.mkdirSync(sub, { recursive: true });
    expect(await nearestSessionFolder(sub, "auto", env("v2"), tmp)).toBe(ROOT);
    const newest = await newestSessionFolders("opencode", env("v2"));
    expect(newest).toEqual([{ dir: ROOT, agent: "opencode", modified: at(12, 5) }]);
  });

  test("sessions lists it as OpenCode, titled by OpenCode's own title", async () => {
    const list = await listSessions([ROOT], { env: env("v2") });
    expect(list.rows.map((r) => [r.agent, r.edited, r.created, r.title])).toEqual([["opencode", 5, 2, "Fix sum rounding and add docs"]]);
    expect(sessionsText(list)).toContain("OpenCode");
  });

  test("the text recap names OpenCode and the session", async () => {
    const found = await findOpenCodeSessions([ROOT], env("v2"));
    const text = recapText(buildRecap(await loadSession(found[0]!, ROOT), [ROOT]));
    expect(text).toContain("OpenCode session ses_5d2e");
    expect(text).toContain("Before you trust it");
  });

  test.skipIf(!hasSqlite3())("the sqlite3 command reads the same database when Node has no SQLite of its own", async () => {
    resetSqliteReader();
    try {
      const e = { ...env("v2"), VIBE_ATLAS_SQLITE: "cli" };
      const found = await findOpenCodeSessions([ROOT], e);
      expect(found.length).toBe(1);
      const session = await loadSession(found[0]!, ROOT);
      expect(session.touches.length).toBeGreaterThan(10);
    } finally {
      resetSqliteReader();
    }
  });

  test("the sqlite3 command's parameters are quoted", () => {
    expect(inlineParams("SELECT 1 WHERE a = ? AND b IN (?, ?)", ["it's", 3, null])).toBe("SELECT 1 WHERE a = 'it''s' AND b IN (3, NULL)");
    expect(() => inlineParams("SELECT ?", [])).toThrow();
  });
});

// OpenCode keeps opencode.db in WAL mode. While it runs, `-wal` and `-shm` sit beside the file; once
// it has closed the database they are gone. macOS's own SQLite (`/usr/bin/sqlite3`, and `bun:sqlite`
// on a Mac, which loads the system library) then refuses a read-only open ("unable to open database
// file"), so those sessions were silently not listed; the other readers opened it but left a new
// `-wal` and a 32 KB `-shm` beside the person's database. Each read here must find the session and
// leave the folder as it was (same names, same sizes) and the database byte for byte the same.
describe("OpenCode's database: read whether OpenCode has it open or closed, nothing added beside it", () => {
  const dbFile = (name: string) => path.join(tmp, `db-${name}`, "opencode.db");
  const envFor = (name: string, extra: Record<string, string> = {}) => ({ VIBE_ATLAS_OPENCODE_DIR: path.dirname(dbFile(name)), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), ...extra });
  // Only on macOS is /usr/bin/sqlite3 Apple's build, the one that refuses the plain read-only open.
  const macSqlite3 = process.platform === "darwin" && fs.existsSync("/usr/bin/sqlite3");

  /** Reads the session from `file` with the reader `env` picks; the folder and the file must not change. */
  async function readUnchanged(file: string, env: Record<string, string | undefined>, kind: "bun" | "node" | "cli"): Promise<void> {
    const before = besideFile(file);
    const bytes = fs.readFileSync(file);
    resetSqliteReader();
    try {
      expect((await sqliteReader(env))?.kind).toBe(kind);
      const found = await findOpenCodeSessions([ROOT], env);
      expect(found.length).toBe(1);
      const session = await loadSession(found[0]!, ROOT);
      expect(session.touches.some((t) => t.command === "npm run lint" && t.exit === 0)).toBe(true);
      expect(besideFile(file)).toEqual(before);
      expect(fs.readFileSync(file).equals(bytes)).toBe(true);
    } finally {
      resetSqliteReader();
    }
  }

  async function closedDb(name: string): Promise<string> {
    const file = dbFile(name);
    await writeClosedDb(file, v2Sql(story("opencode-2x-session.json", ROOT)));
    expect(besideFile(file)).toEqual([`opencode.db ${fs.statSync(file).size}`]);
    return file;
  }

  test("closed, Bun's own SQLite (the system library on a Mac, which refuses the plain read-only open)", async () => {
    const name = "closed-bun";
    await readUnchanged(await closedDb(name), envFor(name), "bun");
  });

  test.skipIf(!hasSqlite3())("closed, the sqlite3 command on the PATH (skipped where there is none)", async () => {
    const name = "closed-cli";
    await readUnchanged(await closedDb(name), envFor(name, { VIBE_ATLAS_SQLITE: "cli" }), "cli");
  });

  test.skipIf(!macSqlite3)("closed, macOS's own /usr/bin/sqlite3, which refuses the plain read-only open (skipped off macOS: there /usr/bin/sqlite3 is not Apple's)", async () => {
    const name = "closed-mac-cli";
    await readUnchanged(await closedDb(name), envFor(name, { VIBE_ATLAS_SQLITE: "cli", VIBE_ATLAS_SQLITE3: "/usr/bin/sqlite3" }), "cli");
  });

  test("a query this database cannot answer fails as it is, and still adds nothing beside the file", async () => {
    const name = "closed-bad-query";
    const file = await closedDb(name);
    const before = besideFile(file);
    for (const extra of [{}, ...(hasSqlite3() ? [{ VIBE_ATLAS_SQLITE: "cli" }] : [])] as Record<string, string>[]) {
      resetSqliteReader();
      try {
        await expect(sqliteQuery(file, "SELECT nope FROM session_v2", [], envFor(name, extra))).rejects.toThrow(/no such column/);
        await expect(sqliteQuery(file, "SELECT 1 FROM no_table", [], envFor(name, extra))).rejects.toThrow(/no such table/);
      } finally {
        resetSqliteReader();
      }
      expect(besideFile(file)).toEqual(before);
    }
  });

  test("the immutable URI escapes what a URI would misread in a path", () => {
    const file = path.join(tmp, "a dir", "50% #1?.db");
    const uri = immutable(file);
    expect(uri).toStartWith("file:");
    expect(uri).toEndWith("?immutable=1");
    expect(uri.slice(0, -"?immutable=1".length)).not.toMatch(/[ #?]|%(?![0-9A-F]{2})/);
  });

  test("open (OpenCode running, its rows still only in the -wal): read through the -wal by every reader here", async () => {
    const name = "open";
    const file = dbFile(name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const sqlite = "bun:sqlite";
    const { Database } = (await import(sqlite)) as { Database: new (file: string, options: Record<string, unknown>) => { exec(sql: string): void; close(): void } };
    const writer = new Database(file, { create: true });
    try {
      writer.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
      writer.exec(v2Sql(story("opencode-2x-session.json", ROOT)));
      expect(fs.statSync(`${file}-wal`).size).toBeGreaterThan(0);
      await readUnchanged(file, envFor(name), "bun");
      if (hasSqlite3()) await readUnchanged(file, envFor(name, { VIBE_ATLAS_SQLITE: "cli" }), "cli");
      if (macSqlite3) await readUnchanged(file, envFor(name, { VIBE_ATLAS_SQLITE: "cli", VIBE_ATLAS_SQLITE3: "/usr/bin/sqlite3" }), "cli");
    } finally {
      writer.close();
    }
  });
});
