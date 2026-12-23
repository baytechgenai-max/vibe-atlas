import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import {
  findGeminiSessions,
  GEMINI_NO_EXIT,
  GEMINI_NO_RESULT,
  geminiProjectHash,
  geminiShellEnd,
  isGeminiSession,
  parseGeminiSession,
  unifiedDiffLines,
} from "../src/gemini-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, recapText } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { findSessions, loadSession, nearestSessionFolder } from "../src/sessions.ts";

// Gemini CLI (google-gemini/gemini-cli, packages/core ChatRecordingService) keeps each session in
// ~/.gemini/tmp/<project>/chats/session-<time>-<id8>.jsonl: a header line, then every message
// appended whole each time it changes (a `gemini` message with its tool calls `scheduled`, then
// again with `status`, `result`, `resultDisplay` and the time each ended), tool results sent back
// as `user` messages of `functionResponse` parts, and `$set` / `$patch` / `$rewindTo` records.
// Sessions written before the change to JSONL are one JSON object (`session-....json`). The
// fixture is synthetic, in the exact shape of Gemini CLI 0.74.1's writer.

const ROOT = path.resolve(path.sep, "work", "app");
/** `/work/app` swapped for ROOT in every string (on Windows that adds the drive letter). */
function rooted(value: unknown): unknown {
  if (typeof value === "string") return value.replaceAll("/work/app", ROOT);
  if (Array.isArray(value)) return value.map(rooted);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rooted(v)]));
  return value;
}
const FIXTURE = fs
  .readFileSync(path.join(import.meta.dir, "fixtures", "gemini-cli-session.jsonl"), "utf8")
  .split("\n")
  .map((line) => (line.trim() ? JSON.stringify(rooted(JSON.parse(line))) : line))
  .join("\n");

const at = (m: number, s = 0, ms = 0) => Date.UTC(2026, 11, 20, 10, m, s, ms);
const line = (o: unknown) => JSON.stringify(o);
const header = { sessionId: "11112222-3333-4444-5555-666677778888", projectHash: "0".repeat(64), startTime: "2026-12-21T09:00:00.000Z", lastUpdated: "2026-12-21T09:00:00.000Z" };
const shell = (id: string, command: string, status: string, output?: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: "run_shell_command",
  args: { command, ...extra },
  status,
  timestamp: "2026-12-21T09:01:00.000Z",
  ...(output !== undefined ? { result: [{ functionResponse: { id, name: "run_shell_command", response: { output } } }] } : {}),
});
const oneCall = (call: unknown) =>
  [line(header), line({ id: "u", timestamp: "2026-12-21T09:00:30.000Z", type: "user", content: [{ text: "run it" }] }), line({ id: "g", timestamp: "2026-12-21T09:01:00.000Z", type: "gemini", content: "", toolCalls: [call] })].join("\n");

describe("Gemini CLI session: tool calls onto the recap's touches", () => {
  const session = parseGeminiSession(FIXTURE, ROOT);
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("each call counted once across the copies of its message; tools mapped", () => {
    expect(session.agent).toBe("gemini");
    expect(session.toolCalls).toBe(15);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual([
      "read_file:read",
      "grep_search:search",
      "glob:search",
      "list_directory:search",
      "replace:edit",
      "run_shell_command:run",
      "replace:edit",
      "run_shell_command:run",
      "write_file:edit",
      "write_file:edit",
      "replace:edit",
      "run_shell_command:run",
      "run_shell_command:run",
      "replace:edit",
    ]);
    expect(recap.source).toBe("gemini");
    expect(recap.reads.files).toBe(1);
    expect(recap.reads.searches).toBe(3);
  });

  test("files and line counts from the diff Gemini CLI kept; new files; a failed edit", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/sum.md", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 2, 2]);
    expect(byPath["docs/sum.md"]!.created).toBe(true);
    expect(byPath["docs/sum.md"]!.added).toBe(3);
    // An overwrite: the diff says what changed (+7 -1), not the 8 lines written.
    expect([byPath[".github/workflows/ci.yml"]!.added, byPath[".github/workflows/ci.yml"]!.removed]).toEqual([7, 1]);
    expect(byPath[".github/workflows/ci.yml"]!.created).toBe(false);
    expect(recap.failedEdits).toBe(1);
  });

  test("times: each call's end, the first prompt, the session's span", () => {
    expect(session.firstPrompt).toBe(at(0));
    expect(session.start).toBe(at(0));
    expect(session.end).toBe(at(12, 10));
    expect(session.touches[0]!.at).toBe(at(0, 6));
    expect(session.touches.find((t) => t.command === "git push --force origin fix")!.at).toBe(at(11, 4));
  });

  test("outcomes: the exit code from the closing lines, a test summary, a background run", () => {
    const runs = session.touches.filter((t) => t.kind === "run");
    expect(runs.map((t) => [t.command, t.exit, t.summary, t.background])).toEqual([
      ["npm test", 1, "fail", undefined],
      ["npm test", 0, "pass", undefined],
      ["git push --force origin fix", 0, undefined, undefined],
      ["npm run dev", undefined, undefined, true],
    ]);
    // A later `$patch` masked the first run's result: the result it first had is what is read.
    expect(recap.checks.map((c) => [c.outcome, c.why])).toEqual([
      ["fail", "the test runner's summary"],
      ["pass", "the test runner's summary"],
    ]);
  });

  test("checklist: tests passed but code changed after; skip added, CI file, force push", () => {
    const tests = item("tests")!;
    expect(tests.status).toBe("look");
    expect(tests.files).toEqual(["src/sum.ts"]);
    expect(item("tests-weakened")!.status).toBe("look");
    expect(item("tests-weakened")!.detail).toContain("tests/sum.test.ts: 1 skip added");
    expect(item("sensitive")!.status).toBe("look");
    expect(item("sensitive")!.files).toContain(".github/workflows/ci.yml");
    expect(item("commands")!.status).toBe("look");
    expect(item("commands")!.detail).toMatch(/force push/i);
  });

  test("the text recap names Gemini CLI", () => {
    const text = recapText({ ...recap, review });
    expect(text).toContain("Gemini CLI session");
    expect(text).toContain("1 edit failed and changed nothing.");
  });
});

describe("Gemini CLI's shell output: how a command ended", () => {
  const wrap = (s: string) => `<untrusted_context>\n${s}\n</untrusted_context>`;

  test("closing lines: Exit Code, none for 0, Signal, Error; older always-written lines", () => {
    expect(geminiShellEnd(wrap("Output: boom\nExit Code: 2\nProcess Group PGID: 9"))).toEqual({ exit: 2 });
    expect(geminiShellEnd(wrap("Output: ok\nProcess Group PGID: 9"))).toEqual({ exit: 0 });
    expect(geminiShellEnd(wrap("Output: (empty)"))).toEqual({ exit: 0 });
    expect(geminiShellEnd(wrap("Output: x\nSignal: SIGKILL\nProcess Group PGID: 9"))).toEqual({ signal: "SIGKILL" });
    expect(geminiShellEnd(wrap("Output: (empty)\nError: spawn sh ENOENT"))).toEqual({ error: true });
    expect(geminiShellEnd("Command: ls\nDirectory: (root)\nOutput: a\nError: (none)\nExit Code: 0\nSignal: (none)\nBackground PIDs: (none)\nProcess Group PGID: 7")).toEqual({ exit: 0 });
    expect(geminiShellEnd("Command: ls\nDirectory: (root)\nOutput: a\nError: (none)\nExit Code: 1\nSignal: (none)\nBackground PIDs: (none)\nProcess Group PGID: 7")).toEqual({ exit: 1 });
  });

  test("a program's own 'Exit Code:' line in the middle is not the closing line", () => {
    expect(geminiShellEnd(wrap("Output: Exit Code: 3\nall good\nProcess Group PGID: 9"))).toEqual({ exit: 0 });
  });

  test("a long output cut to its start and end keeps the closing lines", () => {
    expect(geminiShellEnd(wrap("Output too large. Showing first 8,000 and last 32,000 characters. For full output see: /tmp/x.txt\nOutput: a\n\n... [9 characters omitted] ...\n\nTests: 1 failed\nExit Code: 1\nProcess Group PGID: 4"))).toEqual({ exit: 1 });
  });

  test("background, timeout, cancelled; a summary in no known shape is unknown", () => {
    expect(geminiShellEnd(wrap("Command moved to background (PID: 5). Output hidden. Press Ctrl+B to view."))).toEqual({ background: true });
    expect(geminiShellEnd(wrap("Command was automatically cancelled because it exceeded the timeout of 5.0 minutes without output. There was no output before it was cancelled."))).toEqual({ timedOut: true });
    expect(geminiShellEnd(wrap("Command was cancelled by user before it could complete. There was no output before it was cancelled."))).toEqual({ cancelled: true });
    expect(geminiShellEnd("The tests ran; most passed.")).toBeUndefined();
  });

  test("unknown, with the reason: a summarized output, a call whose result never came", () => {
    const summarized = parseGeminiSession(oneCall(shell("c1", "npm test", "success", "The tests ran; most passed.")), ROOT);
    expect(buildRecap(summarized, [ROOT]).checks).toEqual([{ kind: "test", at: Date.parse("2026-12-21T09:01:00.000Z"), outcome: "unknown", why: GEMINI_NO_EXIT, command: "npm test" }]);
    const unfinished = parseGeminiSession(oneCall(shell("c2", "npm test", "executing")), ROOT);
    expect(buildRecap(unfinished, [ROOT]).checks.map((c) => [c.outcome, c.why])).toEqual([["unknown", GEMINI_NO_RESULT]]);
  });

  test("a call refused or cancelled never ran: not a test outcome", () => {
    const refused = parseGeminiSession(oneCall(shell("c3", "npm test", "cancelled", "[Operation Cancelled] Reason: User did not allow tool call")), ROOT);
    expect(refused.touches[0]!.notRun).toBe(true);
    expect(buildRecap(refused, [ROOT]).checks).toEqual([]);
    const denied = parseGeminiSession(oneCall({ ...shell("c4", "npm test", "error"), result: [{ functionResponse: { id: "c4", name: "run_shell_command", response: { error: "Tool execution denied by policy." } } }] }), ROOT);
    expect(denied.touches[0]!.notRun).toBe(true);
  });

  test("a failed run whose output is empty: the exit code from resultDisplay", () => {
    const s = parseGeminiSession(oneCall({ ...shell("c5", "npm test", "success", "summarized"), resultDisplay: "Command exited with code: 3" }), ROOT);
    expect(s.touches[0]!.exit).toBe(3);
  });

  test("the diff's headers are not lines: a removed '-- comment' line counts", () => {
    expect(unifiedDiffLines("--- a\tCurrent\n+++ a\tProposed\n@@ -1,2 +1,1 @@\n--- sql comment\n+x\n keep\n")).toEqual({ added: ["x"], removed: ["-- sql comment"] });
  });
});

describe("older Gemini CLI session files: one JSON object", () => {
  const legacy = JSON.stringify(
    {
      sessionId: "aaaabbbb-0000-4000-8000-000000000001",
      projectHash: geminiProjectHash(ROOT),
      startTime: "2026-01-27T07:34:00.000Z",
      lastUpdated: "2026-01-27T07:40:00.000Z",
      messages: [
        { id: "m1", timestamp: "2026-01-27T07:34:10.000Z", type: "user", content: "fix it" },
        {
          id: "m2",
          timestamp: "2026-01-27T07:35:00.000Z",
          type: "gemini",
          content: "",
          toolCalls: [
            { id: "a", name: "read_file", args: { absolute_path: path.join(ROOT, "src", "a.ts") }, status: "success", timestamp: "2026-01-27T07:35:01.000Z", result: [{ functionResponse: { id: "a", name: "read_file", response: { output: "x" } } }] },
            { id: "b", name: "search_file_content", args: { pattern: "x", path: "src" }, status: "success", timestamp: "2026-01-27T07:35:02.000Z" },
            { id: "c", name: "replace", args: { file_path: path.join(ROOT, "src", "a.ts"), old_string: "a\nb", new_string: "a\nc\nd" }, status: "success", timestamp: "2026-01-27T07:35:03.000Z" },
            shell("d", "bun test", "success", "Command: bun test\nDirectory: (root)\nOutput: bun test v1.3.4\n 3 pass\n 0 fail\nError: (none)\nExit Code: 0\nSignal: (none)\nBackground PIDs: (none)\nProcess Group PGID: 77", { directory: "." }),
          ],
          model: "gemini-2.5-pro",
        },
      ],
    },
    null,
    2,
  );

  test("read as the JSONL is: older argument names (absolute_path, path, directory) too", () => {
    const s = parseGeminiSession(legacy, ROOT);
    expect(s.touches.map((t) => `${t.tool}:${t.kind}`)).toEqual(["read_file:read", "search_file_content:search", "replace:edit", "run_shell_command:run"]);
    expect(s.touches[1]!.paths).toEqual([path.join(ROOT, "src")]);
    expect([s.touches[2]!.added, s.touches[2]!.removed]).toEqual([2, 1]);
    expect([s.touches[3]!.exit, s.touches[3]!.summary]).toEqual([0, "pass"]);
    expect(s.firstPrompt).toBe(Date.parse("2026-01-27T07:34:10.000Z"));
  });
});

describe("Gemini CLI sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-gemini-")));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, "my_repo");
  const sub = path.join(repo, "src");
  const other = path.join(tmp, "other");
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  const home = path.join(tmp, "gemini");
  const env = { VIBE_ATLAS_GEMINI_DIR: home, VIBE_ATLAS_CURSOR_DIR: path.join(tmp, "cursor"), CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex") };
  const text = FIXTURE.replaceAll(JSON.stringify(ROOT).slice(1, -1), JSON.stringify(repo).slice(1, -1));
  // The current layout: a short project name, the path in projects.json and .project_root.
  const chats = path.join(home, "tmp", "my-repo", "chats");
  fs.mkdirSync(chats, { recursive: true });
  fs.writeFileSync(path.join(home, "projects.json"), JSON.stringify({ projects: { [repo]: "my-repo" } }, null, 2));
  fs.writeFileSync(path.join(home, "tmp", "my-repo", ".project_root"), repo);
  const newer = path.join(chats, "session-2026-12-20T10-00-6c1d2a7e.jsonl");
  fs.writeFileSync(newer, text);
  fs.utimesSync(newer, new Date(at(13)), new Date(at(13)));
  // A sub-agent's session, under the parent's full session id.
  const subDir = path.join(chats, "6c1d2a7e-3f4b-4c5d-9e8f-0a1b2c3d4e5f");
  fs.mkdirSync(subDir);
  fs.writeFileSync(
    path.join(subDir, "77778888-0000-4000-8000-000000000003.jsonl"),
    [
      line({ sessionId: "77778888-0000-4000-8000-000000000003", projectHash: geminiProjectHash(repo), startTime: "2026-12-20T10:05:00.000Z", lastUpdated: "2026-12-20T10:05:00.000Z", kind: "subagent" }),
      line({ id: "s1", timestamp: "2026-12-20T10:05:00.000Z", type: "gemini", content: "", toolCalls: [{ id: "s1a", name: "read_file", args: { file_path: path.join(repo, "src", "other.ts") }, status: "success", timestamp: "2026-12-20T10:05:01.000Z" }] }),
    ].join("\n") + "\n",
  );
  // The older layout: the folder named by the path's SHA-256, one JSON object per session.
  const oldChats = path.join(home, "tmp", geminiProjectHash(repo), "chats");
  fs.mkdirSync(oldChats, { recursive: true });
  const older = path.join(oldChats, "session-2026-01-27T07-34-aaaabbbb.json");
  fs.writeFileSync(older, JSON.stringify({ sessionId: "aaaabbbb-0000-4000-8000-000000000001", projectHash: geminiProjectHash(repo), startTime: "2026-01-27T07:34:00.000Z", lastUpdated: "2026-01-27T07:40:00.000Z", messages: [] }, null, 2));
  fs.utimesSync(older, new Date(2026, 0, 27), new Date(2026, 0, 27));
  // Another project's session is not this folder's.
  fs.mkdirSync(path.join(home, "tmp", "other", "chats"), { recursive: true });
  fs.writeFileSync(path.join(home, "tmp", "other", ".project_root"), other);
  fs.writeFileSync(path.join(home, "tmp", "other", "chats", "session-2026-12-20T09-00-99999999.jsonl"), line({ ...header, sessionId: "99999999-0000-4000-8000-000000000009" }) + "\n");

  test("findGeminiSessions: both layouts, newest first, the sub-agent attached, only that folder", async () => {
    const found = await findGeminiSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual(["6c1d2a7e-3f4b-4c5d-9e8f-0a1b2c3d4e5f", "aaaabbbb-0000-4000-8000-000000000001"]);
    expect(found[0]!.agent).toBe("gemini");
    expect(found[0]!.children?.length).toBe(1);
    expect(await findGeminiSessions([sub], env)).toEqual([]);
    expect((await findGeminiSessions([other], env)).length).toBe(1);
  });

  test("a resumed old file read once, from its JSONL copy", async () => {
    const copy = `${older}l`;
    fs.writeFileSync(copy, line({ sessionId: "aaaabbbb-0000-4000-8000-000000000001", projectHash: geminiProjectHash(repo) }) + "\n");
    try {
      const files = (await findGeminiSessions([repo], env)).map((s) => path.basename(s.file));
      expect(files).toContain("session-2026-01-27T07-34-aaaabbbb.jsonl");
      expect(files).not.toContain("session-2026-01-27T07-34-aaaabbbb.json");
    } finally {
      fs.rmSync(copy);
    }
  });

  test("findSessions reads Gemini CLI's next to the others; --agent gemini narrows it", async () => {
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["gemini", "gemini"]);
    expect(await findSessions([repo], "cursor", env)).toEqual([]);
    expect((await findSessions([repo], "gemini", env)).length).toBe(2);
    expect(parseArgs(["recap", "--agent", "gemini"], {}).agent).toBe("gemini");
    expect(() => parseArgs(["recap", "--agent", "windsurf"], {})).toThrow(/claude, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continue, vscode, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid or devin/);
  });

  test("loadSession: the session, its sub-agent, and files given by path", async () => {
    const [latest] = await findSessions([repo], "gemini", env);
    const parsed = await loadSession(latest!, repo);
    expect(parsed.agent).toBe("gemini");
    expect(parsed.toolCalls).toBe(16);
    expect(parsed.subagents).toBe(1);
    expect(await isGeminiSession(newer)).toBe(true);
    expect(await isGeminiSession(older)).toBe(true);
    expect(await isGeminiSession(path.join(import.meta.dir, "fixtures", "cursor-agent-session.jsonl"))).toBe(false);
    const byPath = await loadSession({ id: "x", file: newer, modified: 0 }, repo);
    expect(byPath.agent).toBe("gemini");
    expect(buildRecap(byPath, [repo]).edited.map((f) => f.path)).toContain("src/sum.ts");
    expect((await loadSession({ id: "y", file: older, modified: 0 }, repo)).agent).toBe("gemini");
  });

  test("sessions: rows for Gemini CLI, titled by its summary; --prompts adds the person's words, not a tool response", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    expect(list.total).toBe(2);
    expect(list.rows[0]!.agent).toBe("gemini");
    expect(list.rows[0]!.prompt).toBe("Fix the rounding in sum() and run the tests");
    // Gemini CLI's own summary of the session, a model's line like Claude Code's AI title.
    expect([list.rows[0]!.title, list.rows[0]!.titleFrom]).toEqual(["Fix sum rounding, add docs and CI", "agent"]);
    expect(list.rows[0]!.start).toBe(at(0));
    expect(sessionsText(list)).toContain("Gemini CLI");
  });

  test("recap in a subfolder finds the folder above with a Gemini CLI session", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
  });
});
