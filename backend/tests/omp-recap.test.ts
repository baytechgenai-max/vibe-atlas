import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { exitCodeNotice, findOmpSessions, freeformPaths, isOmpSession, loadOmpSession, newestOmpFolders, OMP_NO_RESULT, ompAgentDir, ompProfile, ompSessionDirName, ompSessionsDir, parseOmpSession } from "../src/omp-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { folderName, iso, MAIN_ID, mainStory, OLD_ID, oldStory, SLOT_BYTES, SUB_ID, subStory, titleSlot, ts, writeOmpSession } from "./support/omp-fixture.mjs";

// oh-my-pi (can1357/oh-my-pi, tag v19.8.8), a fork of pi, keeps JSONL sessions with v3 headers and a fixed-width
// title slot. The fixtures (tests/support/omp-fixture.mjs) are hand-written from its source.

const ROOT = path.resolve(path.sep, "work", "app");
const jsonl = (records: unknown[]) => records.map((r) => JSON.stringify(r)).join("\n");
const at = (m: number, s = 0) => ts(m, s);

describe("oh-my-pi session: JSONL entries onto the recap's touches", () => {
  const meta: TranscriptMeta = { wantPrompt: true };
  const text = [titleSlot("Fix sum rounding", "user").trimEnd(), JSON.stringify({ type: "session", version: 3, id: "s1", timestamp: iso(0), cwd: ROOT, title: "Fix sum rounding", titleSource: "user" }), jsonl(mainStory(ROOT))].join("\n");
  const session = parseOmpSession(text, ROOT, undefined, meta);
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("the title slot is skipped; the header names the session; one call per toolCall; the task tool is no touch", () => {
    expect(session.agent).toBe("omp");
    expect(session.cwd).toBe(ROOT);
    expect(session.toolCalls).toBe(15);
    expect(session.subagents).toBe(0);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "read:read",
      "grep:search",
      "glob:search",
      "edit:edit",
      "bash:run",
      "write:edit",
      "edit:edit",
      "edit:edit",
      "bash:run",
      "edit:edit",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
    ]);
    expect(session.touches[0]!.paths).toEqual([path.join(ROOT, "src", "sum.ts")]);
    expect(session.touches[1]!.paths).toEqual([path.join(ROOT, "src")]);
    expect(recap.source).toBe("omp");
    expect(recap.reads.files).toBe(1);
    expect(recap.reads.searches).toBe(2);
    expect([meta.title, meta.titleKind]).toEqual(["Fix sum rounding", "custom"]);
  });

  test("edits: lines from oh-my-pi's line-numbered diff, from a write's content, or from oldText/newText; a failed edit", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/sum.md", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([1, 2, 1]);
    expect([byPath["docs/sum.md"]!.added, byPath["docs/sum.md"]!.removed]).toEqual([3, 0]);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed]).toEqual([4, 1]);
    expect(session.touches.find((t) => t.paths[0]?.endsWith("sum.test.ts"))!.signals?.skipsAdded).toBe(1);
    expect(recap.failedEdits).toBe(1);
  });

  test("times from message timestamps, the first prompt", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(15));
    expect(session.touches[0]!.at).toBe(at(0, 6));
    expect(meta.prompt).toBe("Fix the rounding in sum() and run the tests");
  });

  test("outcomes: exit codes from details / the notice, a timeout, a background run, no result", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary, t.background, t.timedOut, t.resultUnknown])).toEqual([
      ["npm test", 1, "fail", undefined, undefined, undefined],
      ["npm test", 0, undefined, undefined, undefined, undefined],
      ["git push --force origin fix", 0, undefined, undefined, undefined, undefined],
      ["npm run dev", undefined, undefined, true, undefined, undefined],
      ["sleep 999", undefined, undefined, undefined, true, undefined],
      ["npm run lint", undefined, undefined, undefined, undefined, OMP_NO_RESULT],
    ]);
  });

  test("checklist: the passing run came after the last code edit; skip added, CI file, force push; lint unknown", () => {
    expect(item("tests")!.status).toBe("ok");
    expect(item("tests")!.files).toBeUndefined();
    expect(item("tests-weakened")!.detail).toContain("tests/sum.test.ts: 1 skip added");
    expect(item("sensitive")!.files).toContain(".github/workflows/ci.yml");
    expect(item("commands")!.detail).toMatch(/force push/i);
    expect(review.items.some((i) => i.status === "unknown")).toBe(true);
  });

  test("the text recap names oh-my-pi", () => {
    const text = recapText({ ...recap, review });
    expect(text).toContain("oh-my-pi session");
    expect(text).toContain("1 edit failed and changed nothing.");
  });

  test("exitCodeNotice: v19.8.8's [exit code N] and the older wording", () => {
    expect(exitCodeNotice("boom\n\n[exit code 2]")).toBe(2);
    expect(exitCodeNotice("Command exited with code 1")).toBe(1);
    expect(exitCodeNotice("Exit code: 3")).toBe(3);
    expect(exitCodeNotice("all good")).toBeUndefined();
  });

  test("a write's bytes do not count; an edit whose old text was not found fails", () => {
    const s = parseOmpSession(jsonl([{ type: "session", version: 3, id: "x", cwd: ROOT }, ...mainStory(ROOT)]), ROOT);
    expect(s.touches.find((t) => t.tool === "write")!.added).toBe(3);
    expect(s.touches.find((t) => t.paths[0]?.endsWith("missing.ts"))!.failed).toBe(true);
  });

  test("a freeform edit (apply_patch / hashline) keeps its file from the input header", () => {
    const records = [
      { type: "session", version: 3, id: "f", cwd: ROOT },
      { type: "message", id: "a", parentId: null, timestamp: iso(0), message: { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "edit", arguments: { input: "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** End Patch" } }], timestamp: at(0) } },
      { type: "message", id: "b", parentId: "a", timestamp: iso(0, 1), message: { role: "toolResult", toolCallId: "c1", toolName: "edit", content: [{ type: "text", text: "ok" }], isError: false, timestamp: at(0, 1) } },
    ];
    const s = parseOmpSession(jsonl(records), ROOT);
    expect(s.touches.map((t) => [t.paths[0], t.kind])).toEqual([[path.join(ROOT, "src", "a.ts"), "edit"]]);
    expect(freeformPaths("[src/b.ts#ab12]\nCUT 1")).toEqual(["src/b.ts"]);
  });

  test("sub-agents: their own transcript beside the parent's is read with it, each call once", () => {
    // The session file's stem is its artifacts folder.
    expect(path.basename("/x/2026-12-20T10-00-00-000Z_s1.jsonl", ".jsonl")).toBe("2026-12-20T10-00-00-000Z_s1");
  });

  test("branches: only the active branch's entries are read; a fork skips its parent's entry ids", () => {
    const base = { type: "session", version: 3, id: "b1", cwd: ROOT };
    const call = (id: string, parentId: string | null, m: number, cmd: string, toolId: string) => [
      { type: "message", id, parentId, timestamp: iso(0, m), message: { role: "assistant", content: [{ type: "toolCall", id: toolId, name: "bash", arguments: { command: cmd } }], timestamp: at(0, m) } },
      { type: "message", id: `${id}r`, parentId: id, timestamp: iso(0, m + 1), message: { role: "toolResult", toolCallId: toolId, toolName: "bash", content: [{ type: "text", text: "" }], isError: false, timestamp: at(0, m + 1) } },
    ];
    // Main branch: a -> b -> d; abandoned branch a -> c (c stuck on the old parent).
    const entries = [...call("a", null, 0, "echo one", "t1"), ...call("b", "ar", 2, "echo two", "t2"), ...call("c", "ar", 2, "echo abandoned", "t3"), ...call("d", "br", 4, "echo three", "t4")];
    const s = parseOmpSession(jsonl([base, ...entries]), ROOT);
    expect(s.touches.map((t) => t.command)).toEqual(["echo one", "echo two", "echo three"]);
    // A fork whose parent's ids are given: the copied turns (same ids) are skipped.
    const fork = parseOmpSession(jsonl([{ ...base, id: "b2", parentSession: "b1", forkTrigger: "fork" }, ...call("d", "br", 4, "echo three", "t4"), ...call("e", "dr", 6, "echo four", "t5")]), ROOT, undefined, undefined, { skipIds: new Set(["a", "ar", "b", "br", "d", "dr"]) });
    expect(fork.touches.map((t) => t.command)).toEqual(["echo four"]);
    // An automatic fork whose parent file is gone skips the prefix up to forkedAt.
    const rewind = parseOmpSession(jsonl([{ ...base, id: "b3", forkTrigger: "rewind", forkedAt: "dr" }, ...call("d", "ar", 4, "echo copied", "t4"), ...call("e", "dr", 6, "echo new", "t5")]), ROOT, undefined, undefined, { forkedAt: "dr" });
    expect(rewind.touches.map((t) => t.command)).toEqual(["echo new"]);
  });
});

describe("oh-my-pi's folders", () => {
  /** Runs `fn` without this process's VIBE_ATLAS_OMP_DIR (the preload's guard), so the env given is what counts. */
  const unguarded = <T>(fn: () => T): T => {
    const saved = process.env.VIBE_ATLAS_OMP_DIR;
    delete process.env.VIBE_ATLAS_OMP_DIR;
    try {
      return fn();
    } finally {
      process.env.VIBE_ATLAS_OMP_DIR = saved;
    }
  };

  test("the sessions folder: ~/.omp/agent/sessions, PI_CODING_AGENT_DIR, PI_CONFIG_DIR, profiles, XDG data", () => {
    unguarded(() => {
      expect(ompAgentDir({ HOME: "/home/ana" }, "linux", "/work/app")).toBe("/home/ana/.omp/agent");
      expect(ompAgentDir({ HOME: "/home/ana" }, "darwin", "/work/app")).toBe("/home/ana/.omp/agent");
      expect(ompSessionsDir({ HOME: "/home/ana" }, "linux", "/work/app")).toBe("/home/ana/.omp/agent/sessions");
      expect(ompSessionsDir({ HOME: "/home/ana", PI_CODING_AGENT_DIR: "/srv/omp" }, "linux", "/work/app")).toBe("/srv/omp/sessions");
      expect(ompSessionsDir({ HOME: "/home/ana", PI_CODING_AGENT_DIR: "rel/omp" }, "linux", "/work/app")).toBe("/work/app/rel/omp/sessions");
      // PI_CONFIG_DIR names the folder under home that holds agent/ (default .omp).
      expect(ompSessionsDir({ HOME: "/home/ana", PI_CONFIG_DIR: ".oh-my-pi" }, "linux", "/work/app")).toBe("/home/ana/.oh-my-pi/agent/sessions");
      // A named profile has its own agent folder; PI_CODING_AGENT_DIR is ignored under it.
      expect(ompSessionsDir({ HOME: "/home/ana", OMP_PROFILE: "work", PI_CODING_AGENT_DIR: "/srv/omp" }, "linux", "/work/app")).toBe("/home/ana/.omp/profiles/work/agent/sessions");
      expect(ompSessionsDir({ HOME: "/home/ana", PI_PROFILE: "work" }, "linux", "/work/app")).toBe("/home/ana/.omp/profiles/work/agent/sessions");
      expect(ompProfile({ OMP_PROFILE: "default", PI_PROFILE: "work" })).toBeUndefined();
      expect(ompProfile({ PI_PROFILE: "work" })).toBe("work");
      // XDG on macOS/Linux when $XDG_DATA_HOME/omp has been migrated to; never under an agent-dir override or a profile.
      expect(ompSessionsDir({ HOME: "/home/ana", XDG_DATA_HOME: "/xdg" }, "linux", "/work/app")).toBe("/xdg/omp/sessions");
      expect(ompSessionsDir({ HOME: "/home/ana", XDG_DATA_HOME: "/xdg" }, "darwin", "/work/app")).toBe("/xdg/omp/sessions");
      expect(ompSessionsDir({ HOME: "/home/ana", XDG_DATA_HOME: "/xdg", PI_CODING_AGENT_DIR: "/srv/omp" }, "linux", "/work/app")).toBe("/srv/omp/sessions");
      expect(ompSessionsDir({ USERPROFILE: "C:\\Users\\Ana Li" }, "win32", "C:\\work\\app")).toBe(path.win32.join("C:\\Users\\Ana Li", ".omp", "agent", "sessions"));
      expect(ompSessionsDir({ USERPROFILE: "C:\\Users\\Ana Li", PI_CONFIG_DIR: "omp" }, "win32", "C:\\work\\app")).toBe(path.win32.join("C:\\Users\\Ana Li", "omp", "agent", "sessions"));
    });
    expect(ompSessionsDir({ VIBE_ATLAS_OMP_DIR: "/scratch/omp" }, "linux", "/work/app")).toBe(path.posix.join("/scratch/omp", "sessions"));
  });

  test("the session folder name: home-relative, tmp-relative, or the dashed absolute path", () => {
    expect(ompSessionDirName("/home/ana/code/shop", "linux", "/home/ana", "/tmp")).toBe("-code-shop");
    expect(ompSessionDirName("/home/ana", "linux", "/home/ana", "/tmp")).toBe("-");
    expect(ompSessionDirName("/tmp/build/app", "linux", "/home/ana", "/tmp")).toBe("-tmp-build-app");
    expect(ompSessionDirName("/srv/work/app", "linux", "/home/ana", "/tmp")).toBe("--srv-work-app--");
    expect(ompSessionDirName("C:\\Users\\Ana\\shop", "win32", "C:\\Users\\Ana", "C:\\Users\\Ana\\AppData\\Local\\Temp")).toBe("-shop");
    expect(ompSessionDirName("D:\\src\\app", "win32", "C:\\Users\\Ana", "C:\\Users\\Ana\\AppData\\Local\\Temp")).toBe("--D--src-app--");
  });

  test("the title slot is exactly 256 bytes", () => {
    expect(Buffer.byteLength(titleSlot("Fix sum rounding", "user"), "utf8")).toBe(SLOT_BYTES);
    expect(Buffer.byteLength(titleSlot("", undefined), "utf8")).toBe(SLOT_BYTES);
  });
});

describe("oh-my-pi sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-omp-")));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, "my_repo");
  const sub = path.join(repo, "src");
  const other = path.join(tmp, "other");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  const agent = path.join(tmp, ".omp", "agent");
  const env = { VIBE_ATLAS_OMP_DIR: agent, VIBE_ATLAS_QWEN_DIR: path.join(tmp, "qwen"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex") };
  const main = writeOmpSession(agent, repo, MAIN_ID, mainStory(repo), {
    title: "Fix sum rounding, add docs and CI",
    titleSource: "auto",
    subagents: { [SUB_ID]: subStory(repo) },
  });
  fs.utimesSync(main, new Date(at(16)), new Date(at(16)));
  const old = writeOmpSession(agent, repo, OLD_ID, oldStory(repo), { titleSlot: false, stamp: "2026-12-19T10-00-00-000Z" });
  fs.utimesSync(old, new Date(at(1) + 1000), new Date(at(1) + 1000));
  const otherFile = writeOmpSession(agent, other, "019c625b-b900-7000-8000-000000000009", oldStory(other), { title: "Other", titleSource: "user" });
  fs.utimesSync(otherFile, new Date(at(0)), new Date(at(0)));
  // A file that is no session at all.
  const junk = path.join(agent, "sessions", folderName(repo), "junk.jsonl");
  fs.writeFileSync(junk, "not json\n");

  test("findOmpSessions: that folder's sessions, newest first; none for a subfolder", async () => {
    const found = await findOmpSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLD_ID]);
    expect(found.every((s) => s.agent === "omp" && s.cwd === repo)).toBe(true);
    expect(found[0]!.children).toHaveLength(1);
    expect(await findOmpSessions([sub], env)).toEqual([]);
    expect((await findOmpSessions([other], env)).map((s) => s.file)).toEqual([otherFile]);
  });

  test("findSessions reads oh-my-pi's next to the others; --agent omp narrows it", async () => {
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["omp", "omp"]);
    expect(await findSessions([repo], "qwen", env)).toEqual([]);
    expect((await findSessions([repo], "omp", env)).length).toBe(2);
    expect(parseArgs(["recap", "--agent", "omp"], {}).agent).toBe("omp");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });

  test("loadSession: the session with its sub-agent's transcript read once", async () => {
    const [latest, older] = await findSessions([repo], "omp", env);
    const meta: TranscriptMeta = {};
    const parsed = await loadSession(latest!, repo, meta);
    expect(parsed.agent).toBe("omp");
    expect(parsed.id).toBe(MAIN_ID);
    expect(parsed.toolCalls).toBe(17);
    expect(parsed.subagents).toBe(1);
    expect([meta.title, meta.titleKind]).toEqual(["Fix sum rounding, add docs and CI", "ai"]);
    const recap = buildRecap(parsed, [repo]);
    expect(recap.checks.filter((c) => c.kind === "test").map((c) => c.outcome)).toEqual(["fail", "pass", "pass"]);
    const oldParsed = await loadSession(older!, repo);
    expect(oldParsed.id).toBe(OLD_ID);
    expect(oldParsed.toolCalls).toBe(2);
    const oldRecap = buildRecap(oldParsed, [repo]);
    expect(oldRecap.edited.map((f) => [f.path, f.added, f.removed])).toEqual([["docs/guide.md", 3, 1]]);
    expect(oldRecap.checks[0]!.outcome).toBe("pass");
    // The loader called directly on a path (no children listed) still finds the sub-agent's transcript beside it.
    const direct = await loadOmpSession({ id: "x", file: main, modified: 0 }, repo);
    expect(direct.subagents).toBe(1);
    expect(direct.toolCalls).toBe(17);
  });

  test("a file given by path: oh-my-pi's (title slot or not), not Claude Code's", async () => {
    expect(await isOmpSession(main)).toBe(true);
    expect(await isOmpSession(old)).toBe(true);
    expect(await agentOfFile(main)).toBe("omp");
    // An old file with no title slot and no oh-my-pi header field is left to pi's reader when pi is present; here it is Claude Code's fallback.
    const claude = path.join(tmp, "claude.jsonl");
    fs.writeFileSync(claude, JSON.stringify({ uuid: "u1", parentUuid: null, sessionId: "s", type: "user", cwd: repo, version: "2.1.0", message: { role: "user", content: "hi" } }) + "\n");
    expect(await isOmpSession(claude)).toBe(false);
    expect(await agentOfFile(claude)).toBe("claude-code");
    const byPath = await loadSession({ id: "x", file: main, modified: 0 }, repo);
    expect(byPath.agent).toBe("omp");
    expect(byPath.subagents).toBe(1);
    // --session <path to the .jsonl>
    expect((await pickSession([], main, repo)).file).toBe(main);
  });

  test("sessions: rows for oh-my-pi, with its title; --prompts adds the person's words", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    expect(list.total).toBe(2);
    const row = list.rows.find((r) => r.id === MAIN_ID)!;
    expect(row.agent).toBe("omp");
    expect(row.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect([row.title, row.titleFrom]).toEqual(["Fix sum rounding, add docs and CI", "agent"]);
    expect(sessionsText(list)).toContain("oh-my-pi");
  });

  test("recap in a subfolder finds the folder above; the newest folders anywhere come from session headers", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
    expect((await newestOmpFolders(env)).map((f) => f.dir)).toEqual([repo, other]);
    expect((await newestSessionFolders("omp", env)).map((f) => [f.dir, f.agent])).toEqual([
      [repo, "omp"],
      [other, "omp"],
    ]);
  });
});
