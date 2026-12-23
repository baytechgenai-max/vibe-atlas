import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { JCODE_NO_RESULT, JcodeSession, findJcodeSessions, isJcodeSession, jcodeDir, jcodeSessionsDir, loadJcodeSession, newestJcodeFolders, parseJcodeSession } from "../src/jcode-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { MAIN_ID, OLD_ID, OTHER_ID, assistantText, assistantToolUses, journalMeta, mainStory, oldStory, otherStory, resetIds, snapshot, toolResult, toolUse, ts, userText, writeJcodeIndex, writeJcodeSession } from "./support/jcode-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// jcode (github.com/1jehuang/jcode, MIT) keeps each session as a JSON snapshot at ~/.jcode/sessions/<id>.json (or
// $JCODE_HOME/sessions), with an append-only journal <id>.journal.jsonl replayed over it, and a recent-session index
// (session-metadata-v1.sqlite3) ordering them by COALESCE(last_active_at_ms, updated_at_ms). The shapes come from tag
// v1.11.7 (commit 632b29e: crates/jcode-storage, crates/jcode-base/src/session/{persistence,journal,storage_paths}.rs,
// crates/jcode-session-types, crates/jcode-message-types, crates/jcode-app-core/src/tool); the fixtures
// (tests/support/jcode-fixture.mjs) are hand-written, nothing was installed or run.

const ROOT = path.resolve(path.sep, "work", "app");
const at = (m: number, s = 0) => Math.round(ts(m, s) * 1000);
const json = (v: unknown) => JSON.stringify(v);

describe("a jcode session's snapshot onto the recap's touches", () => {
  const story = mainStory(ROOT);
  const meta: TranscriptMeta = { wantPrompt: true };
  const session = parseJcodeSession(json(story.snapshot), ROOT, undefined, meta);
  const recap = buildRecap(session, [ROOT]);

  test("tools mapped; the snapshot alone holds the first eight calls; paths from the working folder", () => {
    expect(session.agent).toBe("jcode");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(8);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual(["read:read", "edit:edit", "bash:run", "write:edit", "bash:run", "edit:edit", "edit:edit", "bash:run"]);
    expect(session.touches[0]!.paths).toEqual([path.join(ROOT, "src", "sum.ts")]);
    expect(recap.source).toBe("jcode");
    expect(recap.reads.files).toBe(1);
  });

  test("line counts from the edit arguments; a write is marked new by its result text; a failed edit changed nothing", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual(["src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([1, 2, 1]);
    expect([byPath["tests/sum.test.ts"]!.added, byPath["tests/sum.test.ts"]!.removed, byPath["tests/sum.test.ts"]!.created]).toEqual([4, 1, true]);
    expect(byPath["tests/sum.test.ts"]!.signals?.skipsAdded).toBe(1);
    // The failed edit is counted and left out of the edited files.
    expect(recap.failedEdits).toBe(1);
    expect(session.touches[6]!.failed).toBe(true);
  });

  test("times from message timestamps; the first prompt, not a slash command or a reminder", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(0, 20));
    expect(session.touches[0]!.at).toBe(at(0, 2));
    expect(session.touches[1]!.at).toBe(at(0,4));
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
  });

  test("the generated title is the snapshot's `title` (kind ai)", () => {
    const m: TranscriptMeta = {};
    parseJcodeSession(json(story.snapshot), ROOT, undefined, m);
    expect([m.title, m.titleKind]).toEqual(["Fix the rounding in sum() and run the tests", "ai"]);
  });

  test("test runs: the runner's summary and jcode's appended `Exit code: N`", () => {
    expect(session.touches[2]!.exit).toBe(1);
    expect(session.touches[2]!.summary).toBe("fail");
    expect(session.touches[4]!.exit).toBe(0);
    expect(session.touches[4]!.summary).toBe("pass");
    expect(recap.checks.filter((c) => c.kind === "test").map((c) => `${c.command}:${c.outcome}`)).toEqual(["npm test:fail", "npm test:pass"]);
  });
});

describe("jcode's journal, patches and command outcomes", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-jcode-one-")));
  afterAll(() => removeTempDir(tmp));
  const home = path.join(tmp, "jcode-home");
  const story = mainStory(ROOT);
  const file = writeJcodeSession(home, MAIN_ID, story);
  const meta: TranscriptMeta = { wantPrompt: true };

  test("loadJcodeSession replays the journal: stale prefix skipped, duplicate ids dropped, meta applied; all calls and touches", async () => {
    const parsed = await loadJcodeSession({ id: MAIN_ID, file, modified: 0, agent: "jcode", cwd: ROOT }, ROOT, meta);
    expect(parsed.toolCalls).toBe(16);
    expect(parsed.touches.map((t) => `${t.tool}:${t.kind}:${t.command ?? (path.relative(ROOT, t.paths[0] ?? ROOT).split(path.sep).join("/") || ".")}`)).toEqual([
      "read:read:src/sum.ts",
      "edit:edit:src/sum.ts",
      "bash:run:npm test",
      "write:edit:tests/sum.test.ts",
      "bash:run:npm test",
      "edit:edit:tests/sum.test.ts",
      "edit:edit:src/missing.ts",
      "bash:run:git push --force origin fix",
      "bash:run:rm -rf build",
      "bash:run:npm run dev",
      "bash:run:sleep 999",
      "apply_patch:edit:.github/workflows/ci.yml",
      "apply_patch:edit:docs/sum.md",
      "apply_patch:edit:old.txt",
      "apply_patch:edit:docs/extra.md",
      "agentgrep:search:src",
      "bash:run:npm run lint",
    ]);
    // The journal's custom title wins over the snapshot's generated one; the stale entry's title was skipped.
    expect([meta.title, meta.titleKind]).toEqual(["Fix sum rounding and add docs", "custom"]);
    expect(parsed.start).toBe(at(0));
    expect(parsed.end).toBe(at(0, 35));
  });

  test("the full story: edited files, patches (add / update / delete / unified), the search, the failed edit", async () => {
    const parsed = await loadJcodeSession({ id: MAIN_ID, file, modified: 0, agent: "jcode", cwd: ROOT }, ROOT);
    const recap = buildRecap(parsed, [ROOT]);
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/extra.md", "docs/sum.md", "old.txt", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed, byPath[".github/workflows/ci.yml"]!.created]).toEqual([2, 0, true]);
    expect([byPath["docs/sum.md"]!.added, byPath["docs/sum.md"]!.removed]).toEqual([2, 1]);
    expect(byPath["old.txt"]!.deleted).toBe(true);
    expect([byPath["docs/extra.md"]!.added, byPath["docs/extra.md"]!.removed]).toEqual([1, 1]);
    expect(recap.reads.searches).toBe(1);
    expect(recap.failedEdits).toBe(1);
    expect(recap.edited.some((f) => f.path === "src/missing.ts")).toBe(false);
  });

  test("outcomes: exit codes, gate refusal (not run), background starts and timeout promotions (unknown), a call with no result", async () => {
    const parsed = await loadJcodeSession({ id: MAIN_ID, file, modified: 0, agent: "jcode", cwd: ROOT }, ROOT);
    const runs = parsed.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary, t.background, t.notRun, t.resultUnknown])).toEqual([
      ["npm test", 1, "fail", undefined, undefined, undefined],
      ["npm test", 0, "pass", undefined, undefined, undefined],
      ["git push --force origin fix", 0, undefined, undefined, undefined, undefined],
      ["rm -rf build", undefined, undefined, undefined, true, undefined],
      ["npm run dev", undefined, undefined, true, undefined, undefined],
      ["sleep 999", undefined, undefined, true, undefined, undefined],
      ["npm run lint", undefined, undefined, undefined, undefined, JCODE_NO_RESULT],
    ]);
  });

  test("checklist: the passing run came after the last code edit; skip added, CI file, force push; lint unknown", async () => {
    const parsed = await loadJcodeSession({ id: MAIN_ID, file, modified: 0, agent: "jcode", cwd: ROOT }, ROOT);
    const recap = buildRecap(parsed, [ROOT]);
    const review = reviewOf(recap);
    const item = (id: string) => review.items.find((i) => i.id === id);
    expect(item("tests")!.status).toBe("ok");
    expect(item("tests")!.detail).toContain("2 test runs in all");
    expect(item("tests-weakened")!.detail).toContain("tests/sum.test.ts: 1 skip added");
    expect(item("sensitive")!.files).toContain(".github/workflows/ci.yml");
    expect(item("commands")!.detail).toMatch(/force push/i);
    expect(review.items.some((i) => i.status === "unknown")).toBe(true);
    const text = recapText({ ...recap, review });
    expect(text).toContain("jcode session");
    expect(text).toContain("1 edit failed and changed nothing.");
  });
});

describe("jcode's message shapes", () => {
  const parse = (messages: unknown[], meta?: TranscriptMeta) => {
    resetIds();
    return parseJcodeSession(json(snapshot("session_t", ROOT, messages, { title: "Test" })), ROOT, undefined, meta);
  };

  test("a reminder, a display_role system message and legacy envelopes are not prompts; a slash command is skipped for the prompt", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = parse(
      [
        userText("<system-reminder>\n# Session Context\n</system-reminder>", 0, 0),
        { ...userText("background notice", 0, 1), display_role: "background_task" },
        userText("DM from fox: hello", 0, 2),
        userText("**Background task started** `bg_1` · `npm run dev`\n\nStarted", 0, 3),
        userText("⚠ File activity: edited src/a.ts", 0, 4),
        userText("/model gpt-5", 0, 5),
        // A tool result with an attached image's label text beside it is still not a prompt.
        { ...toolResult("call_prev", "ok", false, 0, 5), content: [{ type: "tool_result", tool_use_id: "call_prev", content: "ok" }, { type: "text", text: "[Attached image associated with the preceding tool result: shot]" }] },
        userText("Fix the bug", 0, 6),
      ],
      meta,
    );
    expect(parsed.touches.length).toBe(0);
    expect(meta.prompt).toBe("Fix the bug");
    // The slash command is the person acting too: the first prompt time is its timestamp.
    expect(parsed.firstPrompt).toBe(at(0, 5));
  });

  test("an assistant's several tool_use blocks are several calls; a tool_result pairs by tool_use_id; unknown roles are skipped", () => {
    resetIds();
    const messages = [
      userText("go", 0, 0),
      assistantToolUses([toolUse("read", { file_path: "a.ts" }, "c1"), toolUse("read", { file_path: "b.ts" }, "c2")], 0, 1),
      toolResult("c1", "1\tconst a = 1;", false, 0, 2),
      toolResult("c2", "Error: File not found: b.ts", true, 0, 3),
      { id: "message_x", role: "system", content: [{ type: "text", text: "nope" }], timestamp: new Date(at(0, 4)).toISOString() },
      { type: "message", role: "user", content: "not a stored message" },
    ];
    const parsed = parseJcodeSession(json(snapshot("session_t", ROOT, messages, { title: "T" })), ROOT);
    expect(parsed.toolCalls).toBe(2);
    expect(parsed.touches.map((t) => [t.tool, t.failed])).toEqual([
      ["read", undefined],
      ["read", true],
    ]);
  });

  test("bash: an exit code appended as `\\n\\nExit code: N`, a skip, a gate refusal, empty success; a legacy `multiedit`/`patch` name resolves", () => {
    const run = (result: { content: string; isError?: boolean } | null, name = "bash", input: Record<string, unknown> = { command: "npm test" }) => {
      resetIds();
      const messages: unknown[] = [
        userText("go", 0, 0),
        assistantToolUses([toolUse(name, input, "c1")], 0, 1),
      ];
      if (result) messages.push(toolResult("c1", result.content, result.isError === true, 0, 2));
      return parseJcodeSession(json(snapshot("session_t", ROOT, messages, { title: "T" })), ROOT);
    };
    const failed = run({ content: "FAIL\nTests: 1 failed, 1 total\n\nExit code: 2" });
    expect([failed.touches[0]!.exit, failed.touches[0]!.failed, failed.touches[0]!.summary]).toEqual([2, true, "fail"]);
    expect(run({ content: "Command completed successfully (no output)" }).touches[0]!.exit).toBe(0);
    expect(run({ content: "[Skipped: user interrupted]", isError: true }).touches[0]!.notRun).toBe(true);
    const refused = run({ content: "Error: Destructive command refused", isError: true }).touches[0]!;
    expect([refused.notRun, refused.exit]).toEqual([true, undefined]);
    // A call with no result is unknown.
    expect(run(null).touches[0]!.resultUnknown).toBe(JCODE_NO_RESULT);
    // Legacy names: multiedit is edit, patch is apply_patch.
    const legacyEdit = run({ content: "Edited a.ts: replaced 1 occurrence(s)" }, "multiedit", { file_path: "a.ts", edits: [{ old_string: "a", new_string: "b" }] });
    expect(legacyEdit.touches[0]).toMatchObject({ tool: "edit", kind: "edit", added: 1, removed: 1 });
    const legacyPatch = run({ content: "ok" }, "patch", { patch_text: "*** Begin Patch\n*** Add File: new.txt\n+one\n*** End Patch" });
    expect(legacyPatch.touches[0]).toMatchObject({ tool: "apply_patch", kind: "edit", created: true, added: 1 });
  });

  test("an edit given `old_string`/`new_string` at the top level, a write whose result says Updated, a failed patch", () => {
    resetIds();
    const messages = [
      userText("go", 0, 0),
      assistantToolUses([toolUse("edit", { file_path: "src/a.ts", old_string: "x", new_string: "y\nz" }, "c1")], 0, 1),
      toolResult("c1", "Edited src/a.ts: replaced 1 occurrence(s)", false, 0, 2),
      assistantToolUses([toolUse("write", { file_path: "src/b.ts", content: "one\ntwo\n" }, "c2")], 0, 3),
      toolResult("c2", "Updated src/b.ts (2 lines)\n1+ one", false, 0, 4),
      assistantToolUses([toolUse("apply_patch", { patch_text: "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** End Patch" }, "c3")], 0, 5),
      toolResult("c3", "Error: Failed to find context 'x' in src/a.ts", true, 0, 6),
    ];
    const parsed = parseJcodeSession(json(snapshot("session_t", ROOT, messages, { title: "T" })), ROOT);
    const recap = buildRecap(parsed, [ROOT]);
    expect(recap.edited.map((f) => [f.path, f.added, f.removed, f.created])).toEqual([
      ["src/a.ts", 2, 1, false],
      ["src/b.ts", 2, 0, false],
    ]);
    expect(recap.failedEdits).toBe(1);
  });
});

describe("jcode's folders and index", () => {
  const unguarded = <T>(fn: () => T): T => {
    const saved = process.env.VIBE_ATLAS_JCODE_DIR;
    delete process.env.VIBE_ATLAS_JCODE_DIR;
    try {
      return fn();
    } finally {
      process.env.VIBE_ATLAS_JCODE_DIR = saved;
    }
  };

  test("the home folder: $JCODE_HOME else ~/.jcode on every platform; VIBE_ATLAS_JCODE_DIR overrides both", () => {
    unguarded(() => {
      expect(jcodeDir({ HOME: "/home/ana" }, "linux")).toBe(path.posix.join("/home/ana", ".jcode"));
      expect(jcodeDir({ HOME: "/home/ana" }, "darwin")).toBe("/home/ana/.jcode");
      expect(jcodeDir({ USERPROFILE: "C:\\Users\\Ana" }, "win32")).toBe(path.win32.join("C:\\Users\\Ana", ".jcode"));
      expect(jcodeDir({ HOME: "/home/ana", JCODE_HOME: "/srv/jc" }, "linux")).toBe("/srv/jc");
      expect(jcodeDir({ USERPROFILE: "C:\\Users\\Ana", JCODE_HOME: "D:\\jc" }, "win32")).toBe("D:\\jc");
      expect(jcodeSessionsDir({ HOME: "/home/ana" }, "darwin")).toBe("/home/ana/.jcode/sessions");
      expect(jcodeSessionsDir({ HOME: "/home/ana", JCODE_HOME: "/srv/jc" }, "linux")).toBe("/srv/jc/sessions");
    });
    expect(jcodeDir({ VIBE_ATLAS_JCODE_DIR: "/scratch/j", JCODE_HOME: "/srv/jc" }, "linux")).toBe("/scratch/j");
  });

  test("sessions: JCODE_HOME is used as given; sessions/<id>.json and .journal.jsonl live under it", async () => {
    const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-jcode-home-")));
    try {
      const repo = path.join(tmp, "repo");
      const home = path.join(tmp, "jc");
      fs.mkdirSync(repo, { recursive: true });
      const file = writeJcodeSession(home, MAIN_ID, mainStory(repo));
      expect(path.dirname(file)).toBe(path.join(home, "sessions"));
      expect(fs.existsSync(path.join(home, "sessions", `${MAIN_ID}.journal.jsonl`))).toBe(true);
      const saved = process.env.VIBE_ATLAS_JCODE_DIR;
      delete process.env.VIBE_ATLAS_JCODE_DIR;
      try {
        const found = await findJcodeSessions([repo], { JCODE_HOME: home, HOME: path.join(tmp, "no-home") });
        expect(found.map((s) => [s.id, s.agent, s.cwd])).toEqual([[MAIN_ID, "jcode", repo]]);
      } finally {
        process.env.VIBE_ATLAS_JCODE_DIR = saved;
      }
    } finally {
      removeTempDir(tmp);
    }
  });

  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-jcode-")));
  afterAll(() => removeTempDir(tmp));
  const repo = path.join(tmp, "my_repo");
  const sub = path.join(repo, "src");
  const other = path.join(tmp, "other");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  const home = path.join(tmp, "jcode-home");
  const env = { VIBE_ATLAS_JCODE_DIR: home, CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex"), HOME: tmp, USERPROFILE: tmp };
  const main = writeJcodeSession(home, MAIN_ID, mainStory(repo));
  const old = writeJcodeSession(home, OLD_ID, oldStory(repo));
  const otherFile = writeJcodeSession(home, OTHER_ID, otherStory(other));
  // File times equal and old, so ordering comes from the snapshots' times (and later from the index).
  for (const f of [main, old, otherFile]) fs.utimesSync(f, new Date(at(-100)), new Date(at(-100)));
  fs.utimesSync(path.join(path.dirname(main), `${MAIN_ID}.journal.jsonl`), new Date(at(-100)), new Date(at(-100)));
  // A snapshot that is not jcode's (another tool's JSON): skipped.
  fs.writeFileSync(path.join(home, "sessions", "not-jcode.json"), JSON.stringify({ id: "x", schema_version: 1, metadata: {}, messages: "nope" }));

  test("findJcodeSessions without an index: that folder's sessions from their working_dir, newest first; none for a subfolder", async () => {
    const found = await findJcodeSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLD_ID]);
    expect(found.every((s) => s.agent === "jcode" && s.cwd === repo)).toBe(true);
    expect(await findJcodeSessions([sub], env)).toEqual([]);
    expect((await findJcodeSessions([other], env)).map((s) => s.file)).toEqual([otherFile]);
    expect((await newestJcodeFolders(env)).map((f) => f.dir)).toEqual([repo, other]);
  });

  test("findSessions reads jcode's next to the others; --agent jcode narrows it; a journal path is recognised too", async () => {
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["jcode", "jcode"]);
    expect(await findSessions([repo], "qwen", env)).toEqual([]);
    expect((await findSessions([repo], "jcode", env)).length).toBe(2);
    expect(parseArgs(["recap", "--agent", "jcode"], {}).agent).toBe("jcode");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
    expect(await isJcodeSession(main)).toBe(true);
    expect(await isJcodeSession(path.join(path.dirname(main), `${MAIN_ID}.journal.jsonl`))).toBe(true);
    expect(await isJcodeSession(path.join(home, "sessions", "not-jcode.json"))).toBe(false);
    expect(await agentOfFile(main)).toBe("jcode");
    const claude = path.join(tmp, "claude.jsonl");
    fs.writeFileSync(claude, JSON.stringify({ uuid: "u1", parentUuid: null, sessionId: "s", type: "user", cwd: repo, version: "2.1.0", timestamp: "2026-12-20T12:00:00.000Z", message: { role: "user", content: "hi" } }) + "\n");
    expect(await isJcodeSession(claude)).toBe(false);
    expect(await agentOfFile(claude)).toBe("claude-code");
  });

  test("loadSession: the journal's custom title; the older session's custom title; the recap's checks", async () => {
    const [latest, older] = await findSessions([repo], "jcode", env);
    const meta: TranscriptMeta = {};
    const parsed = await loadSession(latest!, repo, meta);
    expect(parsed.agent).toBe("jcode");
    expect(parsed.toolCalls).toBe(16);
    expect([meta.title, meta.titleKind]).toEqual(["Fix sum rounding and add docs", "custom"]);
    const oldMeta: TranscriptMeta = {};
    const parsedOld = await loadSession(older!, repo, oldMeta);
    expect([oldMeta.title, oldMeta.titleKind]).toEqual(["Docs polish", "custom"]);
    expect(buildRecap(parsedOld, [repo]).edited.map((f) => [f.path, f.added, f.created])).toEqual([["README.md", 3, true]]);
    // A journal path loads the snapshot beside it.
    const viaJournal = await loadSession({ id: MAIN_ID, file: path.join(path.dirname(main), `${MAIN_ID}.journal.jsonl`), modified: 0 }, repo);
    expect(viaJournal.toolCalls).toBe(16);
    expect((await pickSession([], main, repo)).id).toBe(MAIN_ID);
  });

  test("sessions: rows for jcode, titled by its custom title; --prompts adds the person's words", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    expect(list.total).toBe(2);
    const row = list.rows.find((r) => r.id === MAIN_ID)!;
    expect(row.agent).toBe("jcode");
    expect(row.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect([row.title, row.titleFrom]).toEqual(["Fix sum rounding and add docs", "agent"]);
    expect(sessionsText(list)).toContain("jcode");
    expect(sessionsText({ ...list, rows: [], total: 0 })).toContain("Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session found");
  });

  test("recap in a subfolder finds the folder above; newest folders anywhere name the sessions' working_dir", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
    expect((await newestSessionFolders("jcode", env)).map((f) => [f.dir, f.agent])).toEqual([
      [repo, "jcode"],
      [other, "jcode"],
    ]);
  });

  test("the recent-session index (session-metadata-v1.sqlite3) is used when present: working_dir and COALESCE(last_active_at_ms, updated_at_ms) order", async () => {
    const indexHome = path.join(tmp, "jcode-indexed");
    fs.mkdirSync(path.join(indexHome, "sessions"), { recursive: true });
    const m = writeJcodeSession(indexHome, MAIN_ID, mainStory(repo));
    const o = writeJcodeSession(indexHome, OLD_ID, oldStory(repo));
    const x = writeJcodeSession(indexHome, OTHER_ID, otherStory(other));
    for (const f of [m, o, x]) fs.utimesSync(f, new Date(at(-100)), new Date(at(-100)));
    fs.utimesSync(path.join(path.dirname(m), `${MAIN_ID}.journal.jsonl`), new Date(at(-100)), new Date(at(-100)));
    // The index says OTHER's session ran in `repo` (newest) and gives MAIN a later last_active_at than its snapshot.
    await writeJcodeIndex(indexHome, [
      { id: OTHER_ID, workingDir: repo, updatedAt: ts(0, 1), lastActiveAt: ts(0, 50) },
      { id: MAIN_ID, workingDir: repo, updatedAt: ts(0, 35) },
      { id: OLD_ID, workingDir: repo, updatedAt: ts(0, 5) },
    ]);
    const envIndexed = { ...env, VIBE_ATLAS_JCODE_DIR: indexHome };
    const found = await findJcodeSessions([repo], envIndexed);
    expect(found.map((s) => s.id)).toEqual([OTHER_ID, MAIN_ID, OLD_ID]);
    expect(found.every((s) => s.cwd === repo)).toBe(true);
    // newestJcodeFolders: `other` has no indexed row pointing at it now, so only `repo` is named.
    expect((await newestJcodeFolders(envIndexed)).map((f) => f.dir)).toEqual([repo]);
    // The snapshot beside the indexed session still loads its own working_dir when loaded by path.
    const loaded = await loadSession({ id: OTHER_ID, file: x, modified: 0 }, repo);
    expect(loaded.cwd).toBe(other);
  });
});

// --- round-20 QA additions: jcode's own load semantics, edge by edge ---------------------------------------------

describe("jcode QA: message provenance and titles", () => {
  test("display_role jarvis_user is a person's prompt; system, background_task and file_activity are not", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    resetIds();
    const parsed = parseJcodeSession(
      JSON.stringify(
        snapshot("session_t", ROOT, [
          { ...userText("internal note", 0, 0), display_role: "system" },
          { ...userText("task card", 0, 0), display_role: "background_task" },
          { ...userText("edited a file", 0, 0), display_role: "file_activity" },
          { ...userText("Spoken request: fix the build", 0, 1), display_role: "jarvis_user" },
          userText("Second prompt", 0, 2),
        ], { title: "T" }),
      ),
      ROOT,
      undefined,
      meta,
    );
    expect(meta.prompt).toBe("Spoken request: fix the build");
    expect(parsed.firstPrompt).toBe(at(0, 1));
  });

  test("title precedence: custom_title, save_label only when saved, generated title, then the first real user prompt", () => {
    const title = (opts: Record<string, unknown>, messages?: unknown[]) => {
      resetIds();
      const m: TranscriptMeta = {};
      parseJcodeSession(
        JSON.stringify(snapshot("session_t", ROOT, messages ?? [userText("/model gpt-5", 0, 0), userText("  Fix the rounding  ", 0, 1), assistantText("ok", 0, 2)], opts)),
        ROOT,
        undefined,
        m,
      );
      return [m.title, m.titleKind];
    };
    expect(title({ customTitle: "Renamed", saved: true, saveLabel: "Bookmark", title: "Generated" })).toEqual(["Renamed", "custom"]);
    expect(title({ saved: true, saveLabel: "Bookmark", title: "Generated" })).toEqual(["Bookmark", "custom"]);
    expect(title({ saved: false, saveLabel: "Bookmark", title: "Generated" })).toEqual(["Generated", "ai"]);
    // No title at all: the first real user prompt (not a slash command, not a reminder or envelope).
    expect(title({ title: null })).toEqual(["Fix the rounding", "ai"]);
    expect(
      title({ title: null }, [userText("<system-reminder>x</system-reminder>", 0, 0), userText("[Scheduled task]\nrun", 0, 1), userText("DM from fox: hi", 0, 2), assistantText("ok", 0, 3)]),
    ).toEqual([undefined, undefined]);
  });

  test("duplicate message ids inside a snapshot are dropped, keeping the first (jcode's load repairs them)", () => {
    resetIds();
    const prompt = userText("go", 0, 0);
    const call = assistantToolUses([toolUse("bash", { command: "npm test" }, "c1")], 0, 1);
    const res = toolResult("c1", "Tests: 2 passed, 2 total", false, 0, 2);
    const parsed = parseJcodeSession(JSON.stringify(snapshot("session_t", ROOT, [prompt, call, res, call, res], { title: "T" })), ROOT);
    expect(parsed.toolCalls).toBe(1);
    expect(parsed.touches.length).toBe(1);
    expect(parsed.touches[0]!.resultUnknown).toBeUndefined();
    expect(parsed.touches[0]!.exit).toBe(0);
  });
});

describe("jcode QA: journal meta replaces, meta-only entries, journal-only sessions", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-jcode-qa-")));
  afterAll(() => removeTempDir(tmp));
  const repo = path.join(tmp, "repo");
  fs.mkdirSync(repo, { recursive: true });
  const msgs = [userText("Build the parser", 0, 0), assistantText("ok", 0, 1)];
  const id = "session_fox_1797760900000_aaaaaaaaaaaaaaaa";

  test("a journal entry's meta replaces the snapshot's: a cleared custom title, save_label and title do not stick", () => {
    const snap = snapshot(id, repo, msgs, { customTitle: "Old name", saved: true, saveLabel: "Old label", title: "Generated title", updatedAt: ts(0, 1) });
    const step = (entries: Record<string, unknown>[]) => {
      const m: TranscriptMeta = {};
      const parser = new JcodeSession(repo, undefined, m);
      parser.snapshot(snap);
      for (const e of entries) parser.journalEntry(e);
      parser.finish();
      return [m.title, m.titleKind];
    };
    // custom_title omitted from the journal meta = cleared (jcode's apply_journal_meta sets it to None): save_label shows.
    const clearedCustom = { meta: journalMeta(repo, { updatedAt: ts(0, 2), saved: true, saveLabel: "Old label" }), append_messages: [assistantText("two", 0, 2)] };
    expect(step([clearedCustom])).toEqual(["Old label", "custom"]);
    // saved false: save_label no longer counts; the generated title shows.
    const unsaved = { meta: journalMeta(repo, { updatedAt: ts(0, 3), saved: false, title: "Generated title" }), append_messages: [assistantText("three", 0, 3)] };
    expect(step([clearedCustom, unsaved])).toEqual(["Generated title", "ai"]);
    // title null: the generated title is cleared too; the first real prompt is the title.
    const untitled = { meta: { ...journalMeta(repo, { updatedAt: ts(0, 4), saved: false }), title: null }, append_messages: [assistantText("four", 0, 4)] };
    expect(step([clearedCustom, unsaved, untitled])).toEqual(["Build the parser", "ai"]);
    // save_label cleared while saved stays true: the generated title shows.
    const unlabeled = { meta: journalMeta(repo, { updatedAt: ts(0, 5), saved: true, title: "Generated title" }), append_messages: [assistantText("five", 0, 5)] };
    expect(step([unlabeled])).toEqual(["Generated title", "ai"]);
  });

  test("a meta-only journal entry (no messages) newer than the snapshot is applied; an older one is a stale prefix and skipped", async () => {
    const home = path.join(tmp, "jcode-meta");
    const dir = path.join(home, "sessions");
    fs.mkdirSync(dir, { recursive: true });
    const snap = snapshot(id, repo, msgs, { title: "Generated title", updatedAt: ts(0, 5) });
    const file = path.join(dir, `${id}.json`);
    fs.writeFileSync(file, JSON.stringify(snap));
    const stale = { meta: journalMeta(repo, { updatedAt: ts(0, 5), customTitle: "Stale rename" }) };
    const fresh = { meta: journalMeta(repo, { updatedAt: ts(0, 9), customTitle: "Renamed later" }) };
    fs.writeFileSync(path.join(dir, `${id}.journal.jsonl`), `${JSON.stringify(stale)}\n${JSON.stringify(fresh)}\n`);
    const meta: TranscriptMeta = {};
    const parsed = await loadJcodeSession({ id, file, modified: 0, agent: "jcode", cwd: repo }, repo, meta);
    expect([meta.title, meta.titleKind]).toEqual(["Renamed later", "custom"]);
    expect(parsed.end).toBe(at(0, 9));
    expect(parsed.toolCalls).toBe(0);
  });

  test("a session with only a journal (no snapshot on disk) replays from the journal", async () => {
    const home = path.join(tmp, "jcode-journal-only");
    const dir = path.join(home, "sessions");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}.json`);
    const call = assistantToolUses([toolUse("write", { file_path: "src/new.ts", content: "one\ntwo\n" }, "c1")], 0, 1);
    const res = toolResult("c1", "Created src/new.ts (2 lines):\n1+ one\n2+ two", false, 0, 2);
    const entry = { meta: journalMeta(repo, { updatedAt: ts(0, 2), customTitle: "Journal only" }), append_messages: [userText("Make a file", 0, 0), call, res] };
    fs.writeFileSync(path.join(dir, `${id}.journal.jsonl`), JSON.stringify(entry) + "\n");
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadJcodeSession({ id, file, modified: 0, agent: "jcode", cwd: repo }, repo, meta);
    expect(parsed.toolCalls).toBe(1);
    expect(parsed.touches[0]).toMatchObject({ tool: "write", kind: "edit", created: true, added: 2 });
    expect([meta.title, meta.prompt]).toEqual(["Journal only", "Make a file"]);
  });

  test(".bak and .corrupt files are ignored; a corrupt or unreadable index falls back to the snapshots", async () => {
    const home = path.join(tmp, "jcode-junk");
    const good = writeJcodeSession(home, MAIN_ID, mainStory(repo));
    const dir = path.dirname(good);
    // jcode's own backups and corrupt journals beside the snapshot.
    fs.copyFileSync(good, `${good}.bak`);
    fs.writeFileSync(path.join(dir, `${MAIN_ID}.corrupt.jsonl`), "{not json\n");
    fs.writeFileSync(path.join(dir, "session_stray_1797760900000_bbbbbbbbbbbbbbbb.json.bak"), JSON.stringify(snapshot("session_stray_1797760900000_bbbbbbbbbbbbbbbb", repo, msgs, { title: "Stray" })));
    const env = { VIBE_ATLAS_JCODE_DIR: home, HOME: tmp, USERPROFILE: tmp };
    expect((await findJcodeSessions([repo], env)).map((s) => s.id)).toEqual([MAIN_ID]);
    expect(await isJcodeSession(`${good}.bak`)).toBe(false);
    expect(await isJcodeSession(path.join(dir, `${MAIN_ID}.corrupt.jsonl`))).toBe(false);
    // An index that is not a database at all, and one without the recent_sessions table: both fall back to snapshots.
    for (const junk of ["this is not sqlite", "CREATE TABLE other (x INTEGER);"]) {
      const db = path.join(home, "session-metadata-v1.sqlite3");
      for (const f of [db, `${db}-wal`, `${db}-shm`]) fs.rmSync(f, { force: true });
      if (junk.startsWith("CREATE")) {
        const { writeDb } = await import("./support/opencode-fixture.mjs");
        await writeDb(db, junk);
      } else {
        fs.writeFileSync(db, junk);
      }
      expect((await findJcodeSessions([repo], env)).map((s) => s.id)).toEqual([MAIN_ID]);
    }
  });
});

describe("jcode QA: path building per platform", () => {
  test("Windows home and sessions folder are built with path.win32; Linux and macOS with path.posix", () => {
    const saved = process.env.VIBE_ATLAS_JCODE_DIR;
    delete process.env.VIBE_ATLAS_JCODE_DIR;
    try {
      expect(jcodeDir({ USERPROFILE: "C:\\Users\\Ana Li" }, "win32")).toBe(path.win32.join("C:\\Users\\Ana Li", ".jcode"));
      expect(jcodeSessionsDir({ USERPROFILE: "C:\\Users\\Ana Li" }, "win32")).toBe("C:\\Users\\Ana Li\\.jcode\\sessions");
      expect(jcodeSessionsDir({ USERPROFILE: "C:\\Users\\Ana Li", JCODE_HOME: "D:\\jc" }, "win32")).toBe("D:\\jc\\sessions");
      expect(jcodeDir({ HOME: "/home/ana" }, "linux")).toBe(path.posix.join("/home/ana", ".jcode"));
      expect(jcodeSessionsDir({ HOME: "/home/ana", JCODE_HOME: "/srv/jc" }, "darwin")).toBe("/srv/jc/sessions");
    } finally {
      if (saved !== undefined) process.env.VIBE_ATLAS_JCODE_DIR = saved;
    }
  });
});
