import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import {
  CODEWHALE_NO_RESULT,
  codewhaleHomeDir,
  codewhaleSessionsDir,
  codewhaleTime,
  findCodewhaleSessions,
  isCodewhaleSession,
  loadCodewhaleSession,
  mutationCounts,
  newestCodewhaleFolders,
  parseCodewhaleSession,
  unifiedDiffCounts,
} from "../src/codewhale-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { AGENT_ID, MAIN_ID, OLD_ID, OTHER_ID, T0, hiddenSessions, mainStory, oldReceipts, oldStory, subagentTranscript, writeCodewhaleSession } from "./support/codewhale-fixture.mjs";

// Codewhale (codewhale-hq/Codewhale, tag v0.10.5) saves each session as `<home>/sessions/<id>.json` (a SavedSession
// with messages and a journal) and sub-agent transcripts under the workspace. The fixtures
// (tests/support/codewhale-fixture.mjs) are hand-written from that source.

const ROOT = path.resolve(path.sep, "work", "app");
const ms = (n: number) => T0 + n;

describe("Codewhale session: saved messages and journal onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseCodewhaleSession(mainStory(ROOT), ROOT, undefined, meta);
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("every tool_use is a call (plus the nested execute_tools receipts); tools mapped", () => {
    expect(session.agent).toBe("codewhale");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(23);
    expect(session.subagents).toBe(0);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "list_dir:search",
      "read:read",
      "edit:edit",
      "write:edit",
      "bash:run",
      "edit:edit",
      "edit:edit",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
      "apply_patch:edit",
      "write:edit",
      "grep_files:search",
      "file_search:search",
      "edit:edit",
    ]);
    expect(session.touches[0]!.paths).toEqual([ROOT]);
    expect(session.touches[1]!.paths).toEqual([path.join(ROOT, "src", "sum.ts")]);
    expect(session.touches[16]!.paths).toEqual([path.join(ROOT, "src")]);
    expect(session.touches[17]!.paths).toEqual([ROOT]);
    expect(recap.source).toBe("codewhale");
    expect(recap.reads.files).toBe(1);
    expect(recap.reads.searches).toBe(3);
  });

  test("files and line counts from the diff in each result (a created file; a failed edit changed nothing)", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "src/parse.ts", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([1, 2, 1]);
    expect([byPath["tests/sum.test.ts"]!.edits, byPath["tests/sum.test.ts"]!.added, byPath["tests/sum.test.ts"]!.removed, byPath["tests/sum.test.ts"]!.created]).toEqual([2, 8, 1, true]);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed, byPath[".github/workflows/ci.yml"]!.created]).toEqual([1, 2, false]);
    expect([byPath["src/parse.ts"]!.added, byPath["src/parse.ts"]!.removed]).toEqual([2, 0]);
    expect(session.touches[3]!.signals?.skipsAdded).toBe(1);
    expect(session.touches[5]!.signals?.skipsRemoved).toBe(1);
    expect(recap.failedEdits).toBe(1);
    expect(session.touches[6]!.failed).toBe(true);
    expect(recap.outside.map((f) => f.path)).toEqual([path.join(path.dirname(ROOT), "outside.txt")]);
  });

  test("times from the journal's active path, the first prompt (turn_meta stripped), not engine-owned messages", () => {
    expect(session.firstPrompt).toBe(T0);
    expect(session.start).toBe(T0);
    expect(session.end).toBe(ms(211_000));
    expect(session.firstCall).toBe(ms(10_000));
    expect(session.touches[0]!.at).toBe(ms(11_000));
    expect(session.touches[1]!.at).toBe(ms(21_000));
    expect(meta.prompt).toBe("Make sum handle empty arguments");
  });

  test("outcomes: exit codes, a denied command, a background run, a timeout, an abort, no result", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary, t.background, t.notRun, t.timedOut, t.failed, t.resultUnknown])).toEqual([
      ["npm test", 1, "fail", undefined, undefined, undefined, true, undefined],
      ["npm test", 0, "pass", undefined, undefined, undefined, undefined, undefined],
      ["rm -rf dist", undefined, undefined, undefined, true, undefined, undefined, undefined],
      ["git push --force origin main", 128, undefined, undefined, undefined, undefined, true, undefined],
      ["npm run dev", undefined, undefined, true, undefined, undefined, undefined, undefined],
      ["sleep 600", undefined, undefined, undefined, undefined, true, true, undefined],
      ["npm run build", undefined, undefined, undefined, undefined, undefined, true, undefined],
      ["npm run lint", undefined, undefined, undefined, undefined, undefined, undefined, CODEWHALE_NO_RESULT],
    ]);
  });

  test("checklist: code changed after the last passing test; CI file, force push, unknown checks", () => {
    expect(item("tests")!.status).toBe("look");
    expect(item("tests")!.files).toEqual(["src/parse.ts"]);
    expect(item("sensitive")!.files).toContain(".github/workflows/ci.yml");
    expect(item("commands")!.detail).toMatch(/force push/i);
    expect(item("checks")!.detail).toContain("lint unknown");
    expect(item("checks")!.detail).toContain("build failed");
  });

  test("the text recap names Codewhale", () => {
    const text = recapText({ ...recap, review });
    expect(text).toContain("Codewhale session");
    expect(text).toContain("1 edit failed and changed nothing.");
    const none = parseCodewhaleSession({ metadata: {}, messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] }, ROOT);
    expect(recapText({ ...buildRecap(none, [ROOT]), review: reviewOf(buildRecap(none, [ROOT])) })).toContain("No files edited with write, edit or apply_patch.");
  });
});

describe("Codewhale's results", () => {
  const one = (value: Record<string, unknown>, args: Record<string, unknown> = { command: "npm test" }) => {
    const messages = [
      { role: "assistant", content: [{ type: "tool_use", id: "c1", name: "bash", input: args }], at: T0 },
      ...(value.result === undefined ? [] : [{ role: "user", content: [value.result], at: T0 + 1_000 }]),
    ];
    return parseCodewhaleSession({ metadata: { workspace: ROOT, created_at: new Date(T0).toISOString(), updated_at: new Date(T0 + 1_000).toISOString() }, messages, ...(value.journal ? { journal: value.journal } : {}) }, ROOT).touches[0]!;
  };

  test("bash: a success has exit 0; a refusal is notRun; errors without a status line fall back", () => {
    expect(one({ result: { type: "tool_result", tool_use_id: "c1", content: "Tests: 2 passed" } }).exit).toBe(0);
    const denied = one({ result: { type: "tool_result", tool_use_id: "c1", content: "Error: Tool 'bash' was denied: blocked by policy", is_error: true } });
    expect([denied.notRun, denied.failed]).toEqual([true, undefined]);
    const validation = one({ result: { type: "tool_result", tool_use_id: "c1", content: "Error: Invalid input for tool 'bash': bad\nTool validation feedback: {\"side_effect_status\":\"not_started\"}", is_error: true } });
    expect(validation.notRun).toBe(true);
    const old = one({ result: { type: "tool_result", tool_use_id: "c1", content: "[approval] This tool call required approval and was approved by the user before execution.\n\nPASS\n\nCommand exited with code 2", is_error: true } });
    expect([old.exit, old.failed]).toEqual([2, true]);
  });

  test("edit/write bodies: a truncated diff's totals, a created file's line count, no diff from the input", () => {
    const big = "Successfully replaced 1 block(s) in src/a.ts.\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,1 @@\n-a\n+b\n... (diff truncated: showing 12 of 400 lines; +210/-190 changed lines total)";
    expect(mutationCounts(big, "edit", {})).toEqual({ added: 210, removed: 190 });
    const created = "Created src/new.ts (900 bytes)\n--- a/src/new.ts\n+++ b/src/new.ts\n@@ -0,0 +1,3 @@\n+a\n... (diff truncated: created file has 40 lines, 900 bytes; showing 3 of 42 diff lines)";
    expect(mutationCounts(created, "write", { content: "a\n".repeat(40) })).toEqual({ added: 40, removed: 0 });
    expect(mutationCounts("Successfully wrote 9 bytes to a.ts", "write", { path: "a.ts", content: "a\nb\nc\n" })).toEqual({ added: 3, removed: 0 });
    expect(unifiedDiffCounts("--- a/x\n+++ b/x\n@@ -1,3 +1,2 @@\n one\n--- two\n+++ three\n+four")).toEqual({ added: 2, removed: 1 });
  });

  test("write created detection and an edit with legacy search/replace keys", () => {
    const messages = [
      { role: "assistant", content: [{ type: "tool_use", id: "w1", name: "write", input: { path: "n.txt", content: "x\ny\n" } }], at: T0 },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "w1", content: "Created n.txt (4 bytes)\n--- a/n.txt\n+++ b/n.txt\n@@ -0,0 +1,2 @@\n+x\n+y" }], at: T0 + 1000 },
      { role: "assistant", content: [{ type: "tool_use", id: "e1", name: "edit_file", input: { path: "n.txt", search: "x", replace: "z\nw" } }], at: T0 + 2000 },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "e1", content: "Successfully replaced 1 block(s) in n.txt.\n--- a/n.txt\n+++ b/n.txt\n@@ -1,2 +1,3 @@\n-x\n+z\n+w\n y" }], at: T0 + 3000 },
    ];
    const parsed = parseCodewhaleSession({ metadata: { workspace: ROOT }, messages }, ROOT);
    expect(parsed.touches[0]).toMatchObject({ tool: "write", created: true, added: 2, removed: 0 });
    expect(parsed.touches[1]).toMatchObject({ tool: "edit_file", added: 2, removed: 1 });
  });

  test("journal: the active path is the transcript (a dead branch is not read)", () => {
    const messages = [
      { role: "user", content: [{ type: "text", text: "first" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "a1", name: "read", input: { path: "a.ts" } }] },
      { role: "assistant", content: [{ type: "tool_use", id: "a2", name: "read", input: { path: "dead.ts" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "a1", content: "ok" }] },
    ];
    const journal = {
      schema_version: 1,
      leaf_id: "e3",
      entries: [
        { id: "e0", kind: "message", message: messages[0], created_at: new Date(T0).toISOString() },
        { id: "e1", parent_id: "e0", kind: "message", message: messages[1], created_at: new Date(T0 + 1000).toISOString() },
        { id: "e2", parent_id: "e1", kind: "message", message: messages[2], created_at: new Date(T0 + 2000).toISOString() },
        { id: "e3", parent_id: "e1", kind: "message", message: messages[3], created_at: new Date(T0 + 3000).toISOString() },
      ],
    };
    const parsed = parseCodewhaleSession({ metadata: { workspace: ROOT, created_at: new Date(T0).toISOString(), updated_at: new Date(T0 + 3000).toISOString() }, messages, journal }, ROOT);
    expect(parsed.touches.map((t) => t.paths[0])).toEqual([path.join(ROOT, "a.ts")]);
    expect(parsed.touches[0]!.at).toBe(T0 + 3000);
    expect(parsed.firstPrompt).toBe(T0);
  });

  test("RFC 3339 times with nanoseconds parse", () => {
    expect(codewhaleTime("2026-12-20T10:00:10.123456789Z")).toBe(Date.parse("2026-12-20T10:00:10.123Z"));
    expect(codewhaleTime("not a time")).toBeUndefined();
  });
});

describe("Codewhale's home and sessions folder", () => {
  /** Runs `fn` without this process's VIBE_ATLAS_CODEWHALE_DIR (the preload's guard), so the env given is what counts. */
  const unguarded = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    const saved = process.env.VIBE_ATLAS_CODEWHALE_DIR;
    delete process.env.VIBE_ATLAS_CODEWHALE_DIR;
    try {
      return await fn();
    } finally {
      process.env.VIBE_ATLAS_CODEWHALE_DIR = saved;
    }
  };

  test("home: ~/.codewhale, $CODEWHALE_HOME (absolute, ~ expanded; a relative one is refused), HOME then USERPROFILE", async () => {
    const posix = path.posix;
    const win = path.win32;
    await unguarded(() => {
      expect(codewhaleHomeDir({ HOME: "/home/ana" }, "linux")).toBe("/home/ana/.codewhale");
      expect(codewhaleHomeDir({ HOME: "/home/ana" }, "darwin")).toBe("/home/ana/.codewhale");
      expect(codewhaleHomeDir({ HOME: "/home/ana", USERPROFILE: "C:\\x" }, "linux")).toBe("/home/ana/.codewhale");
      expect(codewhaleHomeDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32")).toBe(win.join("C:\\Users\\Ana", ".codewhale"));
      expect(codewhaleHomeDir({ HOMEDRIVE: "C:", HOMEPATH: "\\Users\\Ana" }, "win32")).toBe(win.join("C:\\Users\\Ana", ".codewhale"));
      expect(codewhaleHomeDir({ HOME: "/home/ana", CODEWHALE_HOME: "/srv/cw" }, "linux")).toBe("/srv/cw");
      expect(codewhaleHomeDir({ HOME: "/home/ana", CODEWHALE_HOME: "~/cw" }, "linux")).toBe(posix.join("/home/ana", "cw"));
      expect(codewhaleHomeDir({ HOME: "/home/ana", CODEWHALE_HOME: "relative/cw" }, "linux")).toBeUndefined();
      expect(codewhaleHomeDir({ HOME: "/home/ana", CODEWHALE_HOME: "  " }, "linux")).toBe("/home/ana/.codewhale");
      expect(codewhaleHomeDir({ USERPROFILE: "C:\\Users\\Ana", CODEWHALE_HOME: "D:\\cw" }, "win32")).toBe("D:\\cw");
      expect(codewhaleHomeDir({ USERPROFILE: "C:\\Users\\Ana", CODEWHALE_HOME: "~\\cw" }, "win32")).toBe(win.join("C:\\Users\\Ana", "cw"));
    });
    expect(codewhaleHomeDir({ VIBE_ATLAS_CODEWHALE_DIR: "/scratch/cw", HOME: "/home/ana" }, "linux")).toBe("/scratch/cw");
  });

  test("sessions folder: <home>/sessions; the legacy ~/.deepseek/sessions only when ~/.codewhale/sessions is absent", async () => {
    const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-cw-home-")));
    try {
      await unguarded(async () => {
        const home = path.join(tmp, "home");
        fs.mkdirSync(path.join(home, ".deepseek", "sessions"), { recursive: true });
        expect(await codewhaleSessionsDir({ HOME: home }, process.platform)).toBe(path.join(home, ".deepseek", "sessions"));
        fs.mkdirSync(path.join(home, ".codewhale", "sessions"), { recursive: true });
        expect(await codewhaleSessionsDir({ HOME: home }, process.platform)).toBe(path.join(home, ".codewhale", "sessions"));
        // An explicit CODEWHALE_HOME never falls back to the legacy folder.
        expect(await codewhaleSessionsDir({ HOME: home, CODEWHALE_HOME: path.join(tmp, "explicit") }, process.platform)).toBe(path.join(tmp, "explicit", "sessions"));
      });
      expect(await codewhaleSessionsDir({ VIBE_ATLAS_CODEWHALE_DIR: path.join(tmp, "ours") }, process.platform)).toBe(path.join(tmp, "ours", "sessions"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Codewhale sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-codewhale-")));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, "my_repo");
  const sub = path.join(repo, "src");
  const other = path.join(tmp, "other");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  const home = path.join(tmp, "codewhale");
  const sessionsDir = path.join(home, "sessions");
  const env = {
    VIBE_ATLAS_CODEWHALE_DIR: home,
    CLAUDE_CONFIG_DIR: path.join(tmp, "claude"),
    CODEX_HOME: path.join(tmp, "codex"),
    VIBE_ATLAS_KIMI_DIR: path.join(tmp, "kimi"),
    VIBE_ATLAS_CRUSH_DATA: path.join(tmp, "crush-data"),
    VIBE_ATLAS_CRUSH_CONFIG: path.join(tmp, "crush-config"),
    VIBE_ATLAS_OPENHANDS_DIR: path.join(tmp, "openhands"),
  };
  const mainFile = writeCodewhaleSession(sessionsDir, mainStory(repo), { subagents: subagentTranscript(AGENT_ID, repo) });
  const oldFile = writeCodewhaleSession(sessionsDir, oldStory(repo), { receipts: oldReceipts() });
  for (const hidden of hiddenSessions(repo)) writeCodewhaleSession(sessionsDir, hidden);
  const otherFile = writeCodewhaleSession(sessionsDir, oldStory(other, OTHER_ID));

  test("findCodewhaleSessions: that folder's sessions, newest first; archived and empty stubs skipped", async () => {
    const found = await findCodewhaleSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLD_ID]);
    expect(found.every((s) => s.agent === "codewhale" && s.cwd === repo)).toBe(true);
    expect(found[0]!.modified).toBe(ms(211_000));
    expect(await findCodewhaleSessions([sub], env)).toEqual([]);
    expect((await findCodewhaleSessions([other], env)).map((s) => s.file)).toEqual([otherFile]);
    expect(await newestCodewhaleFolders(env)).toEqual([
      { dir: repo, modified: ms(211_000) },
      { dir: other, modified: T0 - 172_800_000 + 31_000 },
    ]);
  });

  test("findSessions reads Codewhale's next to the others; --agent codewhale narrows it", async () => {
    expect((await findSessions([repo], "codewhale", env)).map((s) => s.id)).toEqual([MAIN_ID, OLD_ID]);
    expect(await findSessions([repo], "qwen", env)).toEqual([]);
    expect(parseArgs(["recap", "--agent", "codewhale"], {}).agent).toBe("codewhale");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });

  test("loadSession: the journal's times, the sub-agent's transcript artifact read with its parent", async () => {
    const [latest] = await findSessions([repo], "codewhale", env);
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadSession(latest!, repo, meta);
    expect(parsed.agent).toBe("codewhale");
    expect(parsed.id).toBe(MAIN_ID);
    expect(parsed.toolCalls).toBe(24);
    expect(parsed.subagents).toBe(1);
    expect([meta.title, meta.titleKind]).toEqual(["Handle empty arguments", "ai"]);
    expect(meta.prompt).toBe("Make sum handle empty arguments");
    const recap = buildRecap(parsed, [repo]);
    expect(recap.edited.find((f) => f.path === "src/avg.ts")).toMatchObject({ added: 1, removed: 0, created: true });
    expect(recap.checks.filter((c) => c.kind === "test").map((c) => c.outcome)).toEqual(["fail", "pass"]);
  });

  test("an older session without a journal: messages only, times from approval receipts", async () => {
    const [, older] = await findSessions([repo], "codewhale", env);
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadSession(older!, repo, meta);
    expect(parsed.toolCalls).toBe(3);
    expect(parsed.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual(["read:read", "edit:edit", "bash:run"]);
    expect(parsed.touches[1]!.at).toBe(T0 - 172_800_000 + 20_000);
    expect(parsed.touches[2]!.at).toBe(T0 - 172_800_000 + 30_000);
    expect(parsed.touches[2]!.exit).toBe(0);
    expect([meta.title, meta.titleKind, meta.prompt]).toEqual(["Rename the parser", "ai", "Rename the parser"]);
  });

  test("a file given by path: Codewhale's saved session", async () => {
    expect(await isCodewhaleSession(mainFile)).toBe(true);
    expect(await isCodewhaleSession(oldFile)).toBe(true);
    expect(await agentOfFile(mainFile)).toBe("codewhale");
    expect(await agentOfFile(oldFile)).toBe("codewhale");
    const otherJson = path.join(tmp, "other.json");
    fs.writeFileSync(otherJson, JSON.stringify({ hello: "world" }));
    expect(await isCodewhaleSession(otherJson)).toBe(false);
    expect(await agentOfFile(otherJson)).toBe("claude-code");
    const byPath = await loadSession({ id: "x", file: mainFile, modified: 0 }, repo);
    expect(byPath.agent).toBe("codewhale");
    expect(byPath.id).toBe(MAIN_ID);
    expect(byPath.subagents).toBe(1);
    expect((await pickSession([], mainFile, repo)).file).toBe(mainFile);
  });

  test("sessions: rows for Codewhale, titled by the session's title; --prompts adds the person's words", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    expect(list.total).toBe(2);
    const row = list.rows.find((r) => r.id === MAIN_ID)!;
    expect(row.agent).toBe("codewhale");
    expect(row.prompt).toBe("Make sum handle empty arguments");
    expect([row.title, row.titleFrom]).toEqual(["Handle empty arguments", "agent"]);
    expect(sessionsText(list)).toContain("Codewhale");
  });

  test("recap in a subfolder finds the folder above; the newest folders anywhere come from the sessions", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
    expect((await newestCodewhaleFolders(env)).map((f) => f.dir)).toEqual([repo, other]);
    expect((await newestSessionFolders("codewhale", env)).map((f) => [f.dir, f.agent])).toEqual([
      [repo, "codewhale"],
      [other, "codewhale"],
    ]);
  });

  test("a broken session file reads as empty instead of failing", async () => {
    const broken = path.join(tmp, "broken.json");
    fs.writeFileSync(broken, "{not json");
    const parsed = await loadCodewhaleSession({ id: "broken", file: broken, modified: 5, agent: "codewhale" }, repo);
    expect([parsed.id, parsed.toolCalls, parsed.touches.length, parsed.agent]).toEqual(["broken", 0, 0, "codewhale"]);
  });
});
