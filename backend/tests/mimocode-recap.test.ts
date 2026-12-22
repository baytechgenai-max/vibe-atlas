import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { findMiMoCodeSessions, loadMiMoCodeSession, MIMOCODE_FLAVOR, MIMOCODE_NO_RESULT, newestMiMoCodeFolders, opencodeDataDir } from "../src/opencode-session.ts";
import { OLD_ID, MAIN_ID, at, mainStory, oldStory, writeMiMoDb } from "./support/mimocode-fixture.mjs";
import { resetSqliteReader } from "../src/sqlite-read.ts";
import { hasSqlite3 } from "./support/opencode-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// MiMo Code (github.com/XiaomiMiMo/MiMo-Code, Xiaomi's fork of OpenCode, tag v0.1.18, commit
// c76be68) keeps its sessions in `mimocode.db`, in its data folder ($MIMOCODE_HOME/data, else
// $XDG_DATA_HOME/mimocode, else ~/.local/share/mimocode on every platform): OpenCode 1.x's
// `session` / `message` / `part` tables, with MiMo Code's snake_case tool arguments
// (file_path, old_string, new_string, patch_text, notebook_path) and 1.x metadata. The fixture is
// synthetic, hand-written from MiMo Code's source; no MiMo Code run was captured.

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-mimocode-"));
afterAll(() => removeTempDir(tmp));
const ROOT = path.join(tmp, "app");
fs.mkdirSync(ROOT, { recursive: true });
const data = (name: string) => path.join(tmp, name, "mimocode");

describe("MiMo Code sessions onto the recap's touches", () => {
  let session: ReturnType<typeof loadMiMoCodeSession> extends Promise<infer T> ? T : never;
  let meta: TranscriptMeta;

  beforeAll(async () => {
    const dir = data("main");
    await writeMiMoDb(path.join(dir, "mimocode.db"), mainStory(ROOT), ROOT);
    const found = await findMiMoCodeSessions([ROOT], { VIBE_ATLAS_MIMOCODE_DIR: dir });
    expect(found.length).toBe(1);
    meta = {};
    session = await loadMiMoCodeSession(found[0]!, ROOT, meta);
  });

  test("tools mapped: read, grep, glob, edit, bash, multiedit, write, notebook_edit, apply_patch, a failed edit, the sub-agent's read and lint run", () => {
    expect(session.agent).toBe("mimocode");
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "read:read",
      "grep:search",
      "glob:search",
      "edit:edit",
      "bash:run",
      "multiedit:edit",
      "bash:run",
      "write:edit",
      "notebook_edit:edit",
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
    expect(session.toolCalls).toBe(18);
    expect(session.subagents).toBe(1);
  });

  test("files, line counts from MiMo Code's metadata (snake_case inputs), new file, failed edit", () => {
    const recap = buildRecap(session, [ROOT]);
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/sum.md", "notebooks/analysis.ipynb", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 3, 2]);
    expect([byPath["tests/sum.test.ts"]!.edits, byPath["tests/sum.test.ts"]!.added, byPath["tests/sum.test.ts"]!.removed]).toEqual([1, 1, 1]);
    expect(byPath["docs/sum.md"]!.created).toBe(true);
    expect(byPath["docs/sum.md"]!.added).toBe(3);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed]).toEqual([2, 1]);
    expect([byPath["notebooks/analysis.ipynb"]!.added, byPath["notebooks/analysis.ipynb"]!.removed]).toEqual([1, 1]);
    expect(recap.failedEdits).toBe(1);
  });

  test("outcomes from the exit code MiMo Code kept, a test summary, a timeout, a call that never ended", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary ?? null, t.timedOut ?? false, t.resultUnknown ?? null])).toEqual([
      ["npm test", 1, "fail", false, null],
      ["npm test", 0, "pass", false, null],
      ["git push --force origin fix", 0, null, false, null],
      ["sleep 999", undefined, null, true, null],
      ["npm run build", undefined, null, false, MIMOCODE_NO_RESULT],
      ["npm run lint", 0, null, false, null],
    ]);
    const recap = buildRecap(session, [ROOT]);
    expect(recap.checks.map((c) => [c.kind, c.outcome])).toEqual([
      ["test", "fail"],
      ["test", "pass"],
      ["build", "unknown"],
      ["lint", "pass"],
    ]);
  });

  test("times: each call's end, the prompt, the span, the title", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(12, 5));
    expect(session.touches[0]!.at).toBe(at(0, 6, 40));
    expect(session.touches.find((t) => t.command === "git push --force origin fix")!.at).toBe(at(10, 3));
    expect(meta.title).toBe("Fix sum rounding and add docs");
  });

  test("the checklist: code changed after the last test run, a skip added, CI touched, a force push", () => {
    const review = reviewOf(buildRecap(session, [ROOT]));
    const item = (id: string) => review.items.find((i) => i.id === id);
    expect(item("tests")?.status).toBe("look");
    expect(item("tests-weakened")?.status).toBe("look");
    expect(item("sensitive")?.status).toBe("look");
    expect(item("commands")?.status).toBe("look");
  });

  test("the first prompt only when asked", async () => {
    const dir = data("main");
    const found = await findMiMoCodeSessions([ROOT], { VIBE_ATLAS_MIMOCODE_DIR: dir });
    const asked: TranscriptMeta = { wantPrompt: true };
    await loadMiMoCodeSession(found[0]!, ROOT, asked);
    expect(asked.prompt).toBe("Fix the float rounding in sum and add docs");
    expect(asked.title).toBe("Fix sum rounding and add docs");
  });
});

describe("MiMo Code on disk: its data folder, the database and the listing", () => {
  const env = (name: string) => ({ VIBE_ATLAS_MIMOCODE_DIR: data(name), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini") });

  beforeAll(async () => {
    await writeMiMoDb(path.join(data("main"), "mimocode.db"), mainStory(ROOT), ROOT);
    await writeMiMoDb(path.join(data("old"), "mimocode.db"), oldStory(ROOT), ROOT);
    // An upgraded channel database: every `mimocode*.db` is read.
    await writeMiMoDb(path.join(data("channel"), "mimocode-canary.db"), mainStory(ROOT), ROOT);
  });

  test("the data folder: ours, else $MIMOCODE_HOME/data, else $XDG_DATA_HOME/mimocode, else ~/.local/share/mimocode (every platform)", () => {
    expect(opencodeDataDir({ VIBE_ATLAS_MIMOCODE_DIR: "/x" }, MIMOCODE_FLAVOR)).toBe("/x");
    const saved = process.env.VIBE_ATLAS_MIMOCODE_DIR;
    delete process.env.VIBE_ATLAS_MIMOCODE_DIR;
    try {
      expect(opencodeDataDir({ MIMOCODE_HOME: "/home/ana/.mimocode" }, MIMOCODE_FLAVOR)).toBe(path.join("/home/ana/.mimocode", "data"));
      expect(opencodeDataDir({ MIMOCODE_HOME: "/home/ana/.mimocode", VIBE_ATLAS_MIMOCODE_DIR: "/x" }, MIMOCODE_FLAVOR)).toBe("/x");
      expect(opencodeDataDir({ XDG_DATA_HOME: path.join(tmp, "xdg") }, MIMOCODE_FLAVOR)).toBe(path.join(tmp, "xdg", "mimocode"));
      expect(opencodeDataDir({ XDG_DATA_HOME: path.join(tmp, "xdg"), MIMOCODE_HOME: "/srv/mimo" }, MIMOCODE_FLAVOR)).toBe(path.join("/srv/mimo", "data"));
      expect(opencodeDataDir({ MIMOCODE_HOME: "" }, MIMOCODE_FLAVOR)).toBe(path.join(os.homedir(), ".local", "share", "mimocode"));
    } finally {
      process.env.VIBE_ATLAS_MIMOCODE_DIR = saved;
    }
  });

  test("$MIMOCODE_DB names another database file, relative to the data folder or absolute", async () => {
    const dir = path.join(tmp, "db-env", "mimocode");
    await writeMiMoDb(path.join(dir, "other.db"), oldStory(ROOT), ROOT);
    const abs = await findMiMoCodeSessions([ROOT], { VIBE_ATLAS_MIMOCODE_DIR: dir, MIMOCODE_DB: path.join(dir, "other.db") });
    expect(abs.map((s) => s.id)).toEqual([OLD_ID]);
    // A relative one is taken from the data folder (hence `other.db` above, not `mimocode/other.db`).
    const rel = await findMiMoCodeSessions([ROOT], { VIBE_ATLAS_MIMOCODE_DIR: dir, MIMOCODE_DB: "other.db" });
    expect(rel.map((s) => s.id)).toEqual([OLD_ID]);
    // ":memory:" is not a file.
    expect(await findMiMoCodeSessions([ROOT], { VIBE_ATLAS_MIMOCODE_DIR: dir, MIMOCODE_DB: ":memory:" })).toEqual([]);
  });

  test("found for the folder (not the sub-agent), read with its sub-agent, title kept", async () => {
    const found = await findMiMoCodeSessions([ROOT], env("main"));
    expect(found.length).toBe(1);
    expect(found[0]!.agent).toBe("mimocode");
    expect(found[0]!.cwd).toBe(ROOT);
    expect(found[0]!.modified).toBe(at(12, 5));
    expect(path.basename(found[0]!.file)).toBe("mimocode.db");
    const m: TranscriptMeta = {};
    const session = await loadSession(found[0]!, ROOT, m);
    expect(session.agent).toBe("mimocode");
    expect(session.subagents).toBe(1);
    expect(session.touches.some((t) => t.command === "npm run lint" && t.exit === 0)).toBe(true);
    expect(m.title).toBe("Fix sum rounding and add docs");
    expect(buildRecap(session, [ROOT]).edited.length).toBe(5);
  });

  test("a channel database (mimocode-<channel>.db) is read too", async () => {
    const found = await findMiMoCodeSessions([ROOT], env("channel"));
    expect(found.map((s) => [s.id, path.basename(s.file)])).toEqual([[MAIN_ID, "mimocode-canary.db"]]);
  });

  test("another folder, a subfolder and --agent: only that exact folder; the nearest one above; newest folders", async () => {
    expect(await findMiMoCodeSessions([path.join(tmp, "elsewhere")], env("main"))).toEqual([]);
    expect((await findSessions([ROOT], "mimocode", env("main"))).length).toBe(1);
    expect((await findSessions([ROOT], "gemini", env("main"))).length).toBe(0);
    expect((await findSessions([ROOT], "auto", env("main")))[0]!.agent).toBe("mimocode");
    const sub = path.join(ROOT, "src");
    fs.mkdirSync(sub, { recursive: true });
    expect(await nearestSessionFolder(sub, "auto", env("main"), tmp)).toBe(ROOT);
    const newest = await newestSessionFolders("mimocode", env("main"));
    expect(newest).toEqual([{ dir: ROOT, agent: "mimocode", modified: at(12, 5) }]);
    expect(await newestMiMoCodeFolders(env("main"))).toEqual([{ dir: ROOT, modified: at(12, 5) }]);
  });

  test("sessions lists it as MiMo Code, titled by MiMo Code's own title", async () => {
    const list = await listSessions([ROOT], { env: env("main") });
    expect(list.rows.map((r) => [r.agent, r.edited, r.created, r.title])).toEqual([["mimocode", 5, 1, "Fix sum rounding and add docs"]]);
    expect(sessionsText(list)).toContain("MiMo Code");
  });

  test("the text recap names MiMo Code and the session", async () => {
    const found = await findMiMoCodeSessions([ROOT], env("main"));
    const text = recapText(buildRecap(await loadSession(found[0]!, ROOT), [ROOT]));
    expect(text).toContain(`MiMo Code session ${MAIN_ID.slice(0, 8)}`);
    expect(text).toContain("Before you trust it");
  });

  test("an older session with a placeholder title: its edit is counted from the arguments, the title from the edits", async () => {
    const found = await findMiMoCodeSessions([ROOT], env("old"));
    expect(found.map((s) => s.id)).toEqual([OLD_ID]);
    const m: TranscriptMeta = {};
    const session = await loadSession(found[0]!, ROOT, m);
    expect(m.title).toBeUndefined();
    const recap = buildRecap(session, [ROOT]);
    expect(recap.edited.length).toBe(1);
    expect(recap.edited[0]!.added).toBe(3);
    const list = await listSessions([ROOT], { env: env("old") });
    expect(list.rows[0]!.agent).toBe("mimocode");
    expect(list.rows[0]!.title).toContain("edited in");
  });

  test("--agent mimocode | mimo, and an unknown agent is refused naming it", () => {
    expect(parseArgs(["recap", "--agent", "mimocode"], {}).agent).toBe("mimocode");
    expect(parseArgs(["recap", "--agent", "mimo"], {}).agent).toBe("mimocode");
    expect(parseArgs(["sessions", "--agent", "mimocode"], {}).agent).toBe("mimocode");
    expect(() => parseArgs(["recap", "--agent", "nope"], {})).toThrow(/opencode, mimocode, copilot/);
  });

  test.skipIf(!hasSqlite3())("the sqlite3 command reads the same database when Node has no SQLite of its own", async () => {
    resetSqliteReader();
    try {
      const e = { ...env("main"), VIBE_ATLAS_SQLITE: "cli" };
      const found = await findMiMoCodeSessions([ROOT], e);
      expect(found.length).toBe(1);
      const session = await loadSession(found[0]!, ROOT);
      expect(session.touches.length).toBeGreaterThan(10);
    } finally {
      resetSqliteReader();
    }
  });
});
