import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import {
  COPILOT_INTERRUPTED,
  COPILOT_NO_EXIT,
  COPILOT_NO_RESULT,
  COPILOT_STILL_RUNNING,
  COPILOT_STOPPED,
  copilotExitMarker,
  copilotHomes,
  findCopilotSessions,
  isCopilotSession,
  parseCopilotSession,
  workspaceFields,
} from "../src/copilot-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { removeTempDir } from "./support/tmp.ts";

// GitHub Copilot CLI (`copilot`, npm @github/copilot) keeps each session's events in
// ~/.copilot/session-state/<id>/events.jsonl, with workspace.yaml beside it (0.0.34x-0.0.37x: one
// file, session-state/<id>.jsonl). The format comes from the published package (1.0.62's app.js and
// schemas/session-events.schema.json; 0.0.345 and 0.0.370's index.js; @github/copilot-sdk 1.0.34's
// generated session-events.d.ts for 1.0.112's fields). The fixture is synthetic, in 1.0.62's shapes;
// no real Copilot CLI run was captured. The story: read, search, edit, a failing test run, a skip
// added, a passing run, a new doc, a CI file patched, a failed edit, a sub-agent that lints, a code
// edit after the last test run, a force push, a background server, a command stopped, a type check
// read later, a refused command, the person's own `!git status`, and a build that never finished.

const ROOT = path.resolve(path.sep, "work", "app");
/** `/work/app` swapped for ROOT in every string (on Windows that adds the drive letter). */
function rooted(value: unknown): unknown {
  if (typeof value === "string") return value.replaceAll("/work/app", ROOT);
  if (Array.isArray(value)) return value.map(rooted);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rooted(v)]));
  return value;
}
const rootedLines = (text: string) =>
  text
    .split("\n")
    .map((line) => (line.trim() ? JSON.stringify(rooted(JSON.parse(line))) : line))
    .join("\n");
const RAW = fs.readFileSync(path.join(import.meta.dir, "fixtures", "copilot-cli-session.jsonl"), "utf8");
const FIXTURE = rootedLines(RAW);

const at = (m: number, s = 0) => Date.UTC(2026, 11, 20, 10, m, s);
const iso = (m: number, s = 0) => new Date(at(m, s)).toISOString();
const ev = (type: string, data: Record<string, unknown>, ms: [number, number] = [0, 0], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type, data, id: `e-${type}-${ms.join("-")}-${Math.random()}`, timestamp: iso(...ms), parentId: null, ...extra });
const start = (cwd?: string) => ev("session.start", { sessionId: "aaaa1111-2222-3333-4444-555566667777", version: 1, producer: "copilot-agent", copilotVersion: "1.0.112", startTime: iso(0), ...(cwd ? { context: { cwd } } : {}) });
/** One tool call: its start and, unless `done` is null, its completion. */
const call = (id: string, toolName: string, args: unknown, done: Record<string, unknown> | null, ms: [number, number] = [1, 0], data: Record<string, unknown> = {}) =>
  [ev("tool.execution_start", { toolCallId: id, toolName, arguments: args, ...data }, ms), ...(done ? [ev("tool.execution_complete", { toolCallId: id, ...data, ...done }, [ms[0], ms[1] + 1])] : [])].join("\n");

describe("Copilot CLI session log onto the recap's touches", () => {
  const session = parseCopilotSession(FIXTURE, ROOT);
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("tools mapped: view, grep, glob, edit, bash, create, apply_patch, a failed edit, the sub-agent's calls", () => {
    expect(session.agent).toBe("copilot");
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "view:read",
      "grep:search",
      "glob:search",
      "edit:edit",
      "bash:run",
      "edit:edit",
      "bash:run",
      "create:edit",
      "apply_patch:edit",
      "edit:edit",
      // The sub-agent's, in the same log where they ran.
      "view:read",
      "bash:run",
      "edit:edit",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
      "bash:run",
    ]);
    // report_intent, task, stop_bash and read_bash are calls, not touches; the person's `!git status` is neither.
    expect(session.toolCalls).toBe(23);
    expect(session.subagents).toBe(1);
    expect(recap.source).toBe("copilot");
    expect(session.touches.some((t) => t.command === "git status")).toBe(false);
  });

  test("files, line counts from the diff Copilot CLI keeps, new file, patched CI file, failed edit", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/sum.md", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 2, 1]);
    expect(byPath["docs/sum.md"]!.created).toBe(true);
    expect(byPath["docs/sum.md"]!.added).toBe(3);
    expect(byPath["src/sum.ts"]!.created).toBe(false);
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed]).toEqual([2, 1]);
    expect(recap.failedEdits).toBe(1);
    expect(session.touches.find((t) => t.tool === "grep")!.paths).toEqual([path.join(ROOT, "src")]);
    expect(session.touches.find((t) => t.tool === "glob")!.paths).toEqual([ROOT]);
  });

  test("command outcomes: exit codes, a background server, a stopped command, one read later, a refusal, no result", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit ?? null, t.summary ?? null, !!t.background, !!t.notRun, t.resultUnknown ?? null])).toEqual([
      ["npm test", 1, "fail", false, false, null],
      ["npm test", 0, "pass", false, false, null],
      ["npm run lint", 0, null, false, false, null],
      ["git push --force origin fix", 0, null, false, false, null],
      ["npm run dev", null, null, true, false, null],
      ["sleep 999", null, null, false, false, COPILOT_STOPPED],
      ["npx tsc --noEmit", 2, null, false, false, null],
      ["rm -rf /tmp/cache", null, null, false, true, null],
      ["npm run build", null, null, false, false, COPILOT_NO_RESULT],
    ]);
    expect(recap.checks.map((c) => [c.kind, c.outcome])).toEqual([
      ["test", "fail"],
      ["test", "pass"],
      ["lint", "pass"],
      ["typecheck", "fail"],
      ["build", "unknown"],
    ]);
  });

  test("times: each call's end, the prompt, the span", () => {
    expect(session.firstPrompt).toBe(at(0, 2));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(12, 5));
    expect(session.firstCall).toBe(at(0, 4));
    expect(session.touches[0]!.at).toBe(at(0, 8));
    expect(session.touches.find((t) => t.command === "git push --force origin fix")!.at).toBe(at(6, 2));
  });

  test("the checklist: code changed after the last test run, a skip added, CI touched, a force push and rm -rf", () => {
    expect(item("tests")?.status).toBe("look");
    expect(item("tests-weakened")?.status).toBe("look");
    expect(item("sensitive")?.status).toBe("look");
    expect(item("commands")?.status).toBe("look");
  });

  test("the prompt only when asked; a skill's or autopilot's message is not the person's", () => {
    const meta: TranscriptMeta = { wantPrompt: true };
    parseCopilotSession(
      [
        start(ROOT),
        ev("user.message", { content: "Load the PDF skill", source: "skill-pdf" }, [0, 1]),
        ev("user.message", { content: "/model", source: "user" }, [0, 2]),
        ev("user.message", { content: "Add a README", source: "user" }, [0, 3]),
        ev("user.message", { content: "Continue", isAutopilotContinuation: true }, [0, 4]),
      ].join("\n"),
      ROOT,
      undefined,
      meta,
    );
    expect(meta.prompt).toBe("Add a README");
    expect(parseCopilotSession(FIXTURE, ROOT, undefined, {}).firstPrompt).toBe(at(0, 2));
  });
});

describe("Copilot CLI: the other shapes a log can hold", () => {
  test("1.0.1xx: shellExecution.exitCode, structuredContent's shell, fileEdits on a partial failure", () => {
    const patch = "*** Begin Patch\n*** Add File: src/a.ts\n+export const a = 1;\n*** Update File: src/b.ts\n@@\n-old\n+new\n*** End Patch\n";
    const session = parseCopilotSession(
      [
        start(ROOT),
        call("c1", "bash", { command: "npm test", mode: "sync" }, { success: true, shellExecution: { exitCode: 1 }, result: { content: "Tests:       1 failed, 2 passed, 3 total", structuredContent: { shellId: "4" } } }),
        call("c2", "apply_patch", patch, { success: false, error: { message: "b.ts: hunk did not apply", code: "failure" }, fileEdits: [{ kind: "create", path: path.join(ROOT, "src", "a.ts") }] }, [2, 0]),
        call("c3", "create", { path: "notes/x.md", file_text: "one\ntwo\n" }, { success: true, result: { content: "Created file notes/x.md with 8 characters" }, fileEdits: [{ kind: "create", path: path.join(ROOT, "notes", "x.md") }] }, [3, 0]),
      ].join("\n"),
      ROOT,
    );
    const [run, a, b, x] = session.touches;
    expect([run!.exit, run!.summary]).toEqual([1, "fail"]);
    expect([a!.paths[0], a!.created, a!.failed ?? false]).toEqual([path.join(ROOT, "src", "a.ts"), true, false]);
    expect([b!.paths[0], b!.failed, b!.added, b!.removed]).toEqual([path.join(ROOT, "src", "b.ts"), true, 1, 1]);
    // A relative path resolves against the session's folder.
    expect([x!.paths[0], x!.created, x!.added]).toEqual([path.join(ROOT, "notes", "x.md"), true, 2]);
  });

  test("0.0.3xx: the one-file log, str_replace_editor, `<exited with exit code N>`, sub-agents by parentToolCallId, read_bash by sessionId", () => {
    const sub = { parentToolCallId: "task-1" };
    const session = parseCopilotSession(
      [
        ev("session.start", { sessionId: "bbbb", version: 1, producer: "copilot-agent", copilotVersion: "0.0.345", startTime: iso(0) }),
        ev("user.message", { content: "fix it", attachments: [] }, [0, 1]),
        call("s1", "str_replace_editor", { command: "view", path: path.join(ROOT, "a.ts") }, { success: true, result: { content: "1. x" } }),
        call("s2", "str_replace_editor", { command: "str_replace", path: path.join(ROOT, "a.ts"), old_str: "x", new_str: "y\nz" }, { success: true, result: { content: "File updated" } }, [1, 10]),
        call("s3", "str_replace_editor", { command: "create", path: path.join(ROOT, "b.ts"), file_text: "b" }, { success: true, result: { content: "Created file" } }, [1, 20]),
        call("s4", "bash", { command: "npm test", sessionId: "main", async: false }, { success: true, result: { content: "Tests:       2 passed, 2 total\n<exited with exit code 0>" } }, [2, 0]),
        call("t1", "task", { agent_type: "general-purpose", prompt: "lint" }, null, [3, 0]),
        call("s5", "bash", { command: "npm run lint", sessionId: "lint" }, { success: true, result: { content: "<command with id: lint is still running after 30 seconds. try again with read_bash or abort it with stop_bash tool>" } }, [3, 5], sub),
        call("s6", "read_bash", { sessionId: "lint", delay: 30 }, { success: true, result: { content: "problems: 3\n<command with id: lint exited with exit code 1>" } }, [3, 40], sub),
      ].join("\n"),
      ROOT,
    );
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual(["str_replace_editor:read", "str_replace_editor:edit", "str_replace_editor:edit", "bash:run", "bash:run"]);
    expect([session.touches[1]!.added, session.touches[1]!.removed, session.touches[2]!.created]).toEqual([2, 1, true]);
    expect(session.touches.filter((t) => t.kind === "run").map((t) => [t.command, t.exit])).toEqual([
      ["npm test", 0],
      ["npm run lint", 1],
    ]);
    expect(session.subagents).toBe(1);
    expect(session.toolCalls).toBe(7);
  });

  test("a background command whose end came as a notification; one with no end; refused, cancelled, interrupted, timed out, no exit line", () => {
    const session = parseCopilotSession(
      [
        start(ROOT),
        call("b1", "bash", { command: "npm run e2e", mode: "async" }, { success: true, result: { content: "<command started in background with shellId: 9>" } }),
        ev("system.notification", { content: "<system_notification>Shell command ... exited with exit code 1</system_notification>", kind: { type: "shell_completed", shellId: "9", exitCode: 1 } }, [1, 30]),
        call("b2", "bash", { command: "npm run serve", mode: "async" }, { success: true, result: { content: "<command started in background with shellId: 10>" } }, [2, 0]),
        call("b3", "bash", { command: "npm test", mode: "sync", initial_wait: 5 }, { success: true, result: { content: "<command with shellId: 11 is still running after 5 seconds. The command is still running. Use read_bash to continue waiting for output, or stop_bash to stop it.>" } }, [3, 0]),
        call("b4", "bash", { command: "rm -rf dist" }, { success: false, error: { message: "Permission denied and could not request permission from user", code: "denied" } }, [4, 0]),
        call("b5", "bash", { command: "make" }, { success: false, error: { message: "The pending permission request was cancelled before the tool could continue.", code: "cancelled" } }, [5, 0]),
        call("b6", "bash", { command: "npm run build" }, { success: false, model: "resumed", error: { message: "The execution of this tool, or a previous tool was interrupted.", code: "interrupted" } }, [6, 0]),
        call("b7", "bash", { command: "npm run slow" }, { success: false, error: { message: "timed out", code: "timeout" } }, [7, 0]),
        call("b8", "powershell", { command: "npm run lint" }, { success: true, result: { content: "ok" } }, [8, 0]),
      ].join("\n"),
      ROOT,
    );
    expect(session.touches.map((t) => [t.command, t.exit ?? null, !!t.background, !!t.notRun, !!t.timedOut, t.resultUnknown ?? null])).toEqual([
      ["npm run e2e", 1, false, false, false, null],
      ["npm run serve", null, true, false, false, null],
      ["npm test", null, false, false, false, COPILOT_STILL_RUNNING],
      ["rm -rf dist", null, false, true, false, null],
      ["make", null, false, true, false, null],
      ["npm run build", null, false, false, false, COPILOT_INTERRUPTED],
      ["npm run slow", null, false, false, true, null],
      ["npm run lint", null, false, false, false, COPILOT_NO_EXIT],
    ]);
  });

  test("the exit code lines Copilot CLI has written", () => {
    expect(copilotExitMarker("out\n<shellId: 3 completed with exit code 0>")).toBe(0);
    expect(copilotExitMarker("out\n<exited with exit code 127>")).toBe(127);
    expect(copilotExitMarker("<command with id: x exited with exit code 2>")).toBe(2);
    expect(copilotExitMarker("<command with shellId: 4 is still running after 30 seconds.>")).toBeUndefined();
    expect(copilotExitMarker("exit code 1")).toBeUndefined();
  });

  test("/cd moves the folder relative paths resolve against", () => {
    const other = path.join(ROOT, "pkg");
    const session = parseCopilotSession([start(ROOT), ev("session.context_changed", { cwd: other }, [0, 30]), call("v", "view", { path: "index.ts" }, { success: true, result: { content: "1." } })].join("\n"), ROOT);
    expect(session.touches[0]!.paths).toEqual([path.join(other, "index.ts")]);
  });
});

describe("Copilot CLI sessions on disk", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-copilot-"));
  afterAll(() => removeTempDir(tmp));
  const repo = path.join(tmp, "app");
  const home = path.join(tmp, "copilot");
  const env = { VIBE_ATLAS_COPILOT_DIR: home, CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex"), VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), VIBE_ATLAS_GEMINI_DIR: path.join(tmp, "gemini"), VIBE_ATLAS_OPENCODE_DIR: path.join(tmp, "opencode") };
  const id = "4f7c2a91-8b3e-4d6a-9c15-2e7f0b9d3a68";
  const events = path.join(home, "session-state", id, "events.jsonl");
  const modified = new Date(at(12, 30));

  beforeAll(() => {
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    fs.mkdirSync(path.dirname(events), { recursive: true });
    fs.writeFileSync(events, RAW.replaceAll("/work/app", JSON.stringify(repo).slice(1, -1)));
    fs.writeFileSync(
      path.join(path.dirname(events), "workspace.yaml"),
      [`id: ${id}`, `cwd: ${JSON.stringify(repo)}`, `git_root: ${JSON.stringify(repo)}`, "repository: acme/app", "branch: fix", "name: Fix sum rounding and add docs", "user_named: false", "summary_count: 0", "created_at: 2026-12-20T10:00:00.000Z", "updated_at: 2026-12-20T10:12:05.000Z", ""].join("\n"),
    );
    fs.utimesSync(events, modified, modified);
    // The one-file log of 0.0.3xx does not say where it ran: not listed for any folder.
    fs.writeFileSync(path.join(home, "session-state", "cccc0000-old.jsonl"), [ev("session.start", { sessionId: "cccc0000-old", version: 1, producer: "copilot-agent", copilotVersion: "0.0.345", startTime: iso(0) }), call("o1", "bash", { command: "ls" }, { success: true, result: { content: "<exited with exit code 0>" } })].join("\n") + "\n");
    // A session started elsewhere.
    fs.mkdirSync(path.join(home, "session-state", "dddd0000"), { recursive: true });
    fs.writeFileSync(path.join(home, "session-state", "dddd0000", "events.jsonl"), start(path.join(tmp, "elsewhere")) + "\n");
    fs.utimesSync(path.join(home, "session-state", "dddd0000", "events.jsonl"), new Date(at(1)), new Date(at(1)));
  });

  test("the state folders: ours, else $COPILOT_HOME, ~/.copilot and $XDG_STATE_HOME/.copilot", () => {
    expect(copilotHomes({ VIBE_ATLAS_COPILOT_DIR: "/x" })).toEqual(["/x"]);
    const saved = process.env.VIBE_ATLAS_COPILOT_DIR;
    delete process.env.VIBE_ATLAS_COPILOT_DIR;
    try {
      expect(copilotHomes({})).toEqual([path.join(os.homedir(), ".copilot")]);
      expect(copilotHomes({ COPILOT_HOME: path.join(tmp, "ch"), XDG_STATE_HOME: path.join(tmp, "xdg") })).toEqual([path.join(tmp, "ch"), path.join(os.homedir(), ".copilot"), path.join(tmp, "xdg", ".copilot")]);
    } finally {
      process.env.VIBE_ATLAS_COPILOT_DIR = saved;
    }
  });

  test("workspace.yaml's flat fields, quoted or not", () => {
    expect(workspaceFields('id: abc\ncwd: "C:\\\\work\\\\app"\nname: \'It\'\'s done\'\nsummary: |\n  long\nbranch: main # note\n')).toEqual({ id: "abc", cwd: "C:\\work\\app", name: "It's done", branch: "main" });
  });

  test("found for its folder (from workspace.yaml), read with its sub-agent, titled by its name", async () => {
    const found = await findCopilotSessions([repo], env);
    expect(found.map((s) => [s.id, s.agent, s.cwd, s.file, s.modified])).toEqual([[id, "copilot", repo, events, modified.getTime()]]);
    const meta: TranscriptMeta = {};
    const session = await loadSession(found[0]!, repo, meta);
    expect(session.subagents).toBe(1);
    expect(meta).toEqual({ title: "Fix sum rounding and add docs", titleKind: "ai" });
    const recap = buildRecap(session, [repo]);
    expect(recap.edited.length).toBe(4);
    expect(recap.checks.slice(0, 2).map((c) => c.outcome)).toEqual(["fail", "pass"]);
  });

  test("with no workspace.yaml, the folder comes from session.start's context", async () => {
    const yaml = path.join(path.dirname(events), "workspace.yaml");
    const saved = fs.readFileSync(yaml);
    fs.rmSync(yaml);
    try {
      expect((await findCopilotSessions([repo], env)).map((s) => s.id)).toEqual([id]);
    } finally {
      fs.writeFileSync(yaml, saved);
    }
  });

  test("another folder, a subfolder and --agent: only that exact folder; the nearest one above; the newest folders", async () => {
    expect(await findCopilotSessions([path.join(tmp, "nowhere")], env)).toEqual([]);
    expect((await findSessions([repo], "copilot", env)).length).toBe(1);
    expect((await findSessions([repo], "opencode", env)).length).toBe(0);
    expect((await findSessions([repo], "auto", env))[0]!.agent).toBe("copilot");
    expect(await nearestSessionFolder(path.join(repo, "src"), "auto", env, tmp)).toBe(repo);
    const newest = await newestSessionFolders("copilot", env);
    expect(newest[0]).toEqual({ dir: repo, agent: "copilot", modified: modified.getTime() });
    expect(newest.map((n) => n.dir)).toContain(path.join(tmp, "elsewhere"));
  });

  test("sessions lists it as Copilot CLI, titled by its own name", async () => {
    const list = await listSessions([repo], { env });
    expect(list.rows.map((r) => [r.agent, r.edited, r.created, r.title])).toEqual([["copilot", 4, 1, "Fix sum rounding and add docs"]]);
    expect(sessionsText(list)).toContain("Copilot CLI");
  });

  test("the text recap names Copilot CLI and the session", async () => {
    const found = await findCopilotSessions([repo], env);
    const text = recapText(buildRecap(await loadSession(found[0]!, repo), [repo]));
    expect(text).toContain("Copilot CLI session 4f7c2a91");
    expect(text).toContain("Before you trust it");
  });

  test("a log given by path: told apart by its first line, named by its own id", async () => {
    expect(await isCopilotSession(events)).toBe(true);
    expect(await agentOfFile(events)).toBe("copilot");
    expect(await agentOfFile(path.join(home, "session-state", "cccc0000-old.jsonl"))).toBe("copilot");
    const picked = await pickSession([], events, repo);
    const session = await loadSession(picked, repo);
    expect([session.agent, session.id]).toEqual(["copilot", id]);
    const old = await loadSession(await pickSession([], path.join(home, "session-state", "cccc0000-old.jsonl"), repo), repo);
    expect([old.id, old.touches[0]!.exit]).toEqual(["cccc0000-old", 0]);
  });

  test("--agent copilot", () => {
    expect(parseArgs(["recap", "--agent", "copilot"], {}).agent).toBe("copilot");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });
});
