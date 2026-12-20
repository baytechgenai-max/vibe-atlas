import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { commandChanges } from "../src/command-changes.ts";
import { CURSOR_NO_RESULT, cursorProjectName, cursorTurnTime, findCursorSessions, isCursorTranscript, parseCursorTranscript } from "../src/cursor-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, CURSOR_LIMITS, recapText } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { findSessions, loadSession, nearestSessionFolder } from "../src/sessions.ts";

// Cursor's agent (the editor's Agent chats and the cursor-agent CLI) writes one JSONL transcript per
// conversation under ~/.cursor/projects/<folder>/agent-transcripts/<id>/<id>.jsonl. The fixture is
// synthetic, in the exact shape of those files: `{ role, message: { content: [text | tool_use] } }`
// lines and `{ type: "turn_ended", status }`, with Cursor's `<timestamp>` at the start of each
// person's message. The transcript holds no tool results, no ids and no time per call.

const ROOT = path.resolve(path.sep, "work", "app");
/** `/work/app` swapped for ROOT in every string (on Windows that adds the drive letter). */
function rooted(value: unknown): unknown {
  if (typeof value === "string") return value.replaceAll("/work/app", ROOT);
  if (Array.isArray(value)) return value.map(rooted);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rooted(v)]));
  return value;
}
const FIXTURE = fs
  .readFileSync(path.join(import.meta.dir, "fixtures", "cursor-agent-session.jsonl"), "utf8")
  .split("\n")
  .map((line) => (line.trim() ? JSON.stringify(rooted(JSON.parse(line))) : line))
  .join("\n");

const T0 = Date.UTC(2026, 11, 20, 10, 0); // Sunday, Dec 20, 2026, 6:00 PM (UTC+8)
const T1 = Date.UTC(2026, 11, 20, 10, 12);

describe("Cursor transcript: tool calls onto the recap's touches", () => {
  const session = parseCursorTranscript(FIXTURE, ROOT);
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("every tool call counted; edits, reads, searches and commands mapped", () => {
    expect(session.agent).toBe("cursor");
    expect(session.toolCalls).toBe(12);
    const kinds = session.touches.map((t) => `${t.tool}:${t.kind}`);
    expect(kinds).toEqual([
      "Read:read",
      "Grep:search",
      "Glob:search",
      "StrReplace:edit",
      "Shell:run",
      "StrReplace:edit",
      "Shell:run",
      "ApplyPatch:edit",
      "Write:edit",
      "Delete:edit",
      "StrReplace:edit",
    ]);
    expect(recap.source).toBe("cursor");
    expect(recap.commands).toBe(2);
    expect(recap.reads.files).toBe(1);
    expect(recap.reads.searches).toBe(2);
  });

  test("files and line counts: StrReplace, ApplyPatch (a new file), Write, Delete", () => {
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/sum.md", "src/old-sum.ts", "src/sum.ts", "tests/sum.test.ts"]);
    expect([byPath["src/sum.ts"]!.edits, byPath["src/sum.ts"]!.added, byPath["src/sum.ts"]!.removed]).toEqual([2, 2, 1]);
    expect(byPath["docs/sum.md"]!.created).toBe(true);
    expect(byPath["docs/sum.md"]!.added).toBe(3);
    expect(byPath[".github/workflows/ci.yml"]!.added).toBe(8);
    // Write does not say whether the file was new: it is not marked new.
    expect(byPath[".github/workflows/ci.yml"]!.created).toBe(false);
    expect(byPath["src/old-sum.ts"]!.deleted).toBe(true);
  });

  test("times: each turn's <timestamp>, calls kept in transcript order", () => {
    expect(session.firstPrompt).toBe(T0);
    expect(session.start).toBe(T0);
    const ats = session.touches.map((t) => t.at!);
    expect(ats[0]).toBe(T0);
    for (let i = 1; i < ats.length; i++) expect(ats[i]!).toBeGreaterThan(ats[i - 1]!);
    expect(session.touches.find((t) => t.tool === "ApplyPatch")!.at).toBe(T1);
    expect(session.end).toBeGreaterThanOrEqual(T1);
  });

  test("checklist: test outcome unknown, with the reason, and the edit after the run named", () => {
    expect(recap.checks).toEqual([{ kind: "test", at: T0 + 4, outcome: "unknown", why: CURSOR_NO_RESULT, command: "npm test" }]);
    const tests = item("tests")!;
    expect(tests.status).toBe("unknown");
    expect(tests.detail).toBe(`How the last test run ended is unknown: ${CURSOR_NO_RESULT}. 1 code file changed after it.`);
    expect(tests.files).toEqual(["src/sum.ts"]);
  });

  test("checklist: skip added, sensitive file, risky command, scope", () => {
    expect(item("tests-weakened")!.status).toBe("look");
    expect(item("tests-weakened")!.detail).toContain("tests/sum.test.ts: 1 skip added");
    expect(item("sensitive")!.status).toBe("look");
    expect(item("sensitive")!.files).toContain(".github/workflows/ci.yml");
    expect(item("commands")!.status).toBe("look");
    expect(item("commands")!.detail).toMatch(/force push/i);
    expect(item("scope")!.status).toBe("ok");
  });

  test("the text recap names Cursor and says what its transcript cannot tell", () => {
    const text = recapText({ ...recap, review });
    expect(text).toContain("Cursor session");
    expect(text).toContain("? Tests passed after the last code edit: How the last test run ended is unknown");
    expect(text).toContain(CURSOR_LIMITS);
  });

  test("a background command is not a test outcome; a call with no input is still counted", () => {
    const s = parseCursorTranscript(
      [
        JSON.stringify({ role: "user", message: { content: [{ type: "text", text: "<timestamp>Monday, Dec 21, 2026, 9:00 AM (UTC)</timestamp>\n<user_query>go</user_query>" }] } }),
        JSON.stringify({ role: "assistant", message: { content: [{ type: "tool_use", name: "Shell", input: { command: "npm test", is_background: true } }] } }),
        JSON.stringify({ role: "assistant", message: { content: [{ type: "tool_use", name: "Shell", input: {} }] } }),
        JSON.stringify({ type: "turn_ended", status: "aborted" }),
      ].join("\n"),
      ROOT,
    );
    expect(s.toolCalls).toBe(2);
    expect(buildRecap(s, [ROOT]).checks.map((c) => c.why)).toEqual(["it ran in the background"]);
  });
});

describe("Cursor's <timestamp>", () => {
  test("12-hour clock and UTC offsets", () => {
    expect(cursorTurnTime("<timestamp>Sunday, Dec 20, 2026, 6:00 PM (UTC+8)</timestamp>")).toBe(T0);
    expect(cursorTurnTime("<timestamp>Sunday, Dec 20, 2026, 12:05 AM (UTC)</timestamp>")).toBe(Date.UTC(2026, 11, 20, 0, 5));
    expect(cursorTurnTime("<timestamp>Sunday, Dec 20, 2026, 12:05 PM (UTC-5)</timestamp>")).toBe(Date.UTC(2026, 11, 20, 17, 5));
    expect(cursorTurnTime("<timestamp>Wednesday, Sep 9, 2026, 9:30 AM (UTC+5:30)</timestamp>")).toBe(Date.UTC(2026, 8, 9, 4, 0));
    expect(cursorTurnTime("hello")).toBeUndefined();
  });

  test("a transcript with none has no times: files changed by commands are not guessed", async () => {
    const s = parseCursorTranscript(FIXTURE.replace(/<timestamp>[^<]*<\/timestamp>/g, ""), ROOT);
    expect(s.start).toBeUndefined();
    expect(s.touches.every((t) => t.at === undefined)).toBe(true);
    const changes = await commandChanges(buildRecap(s, [ROOT]), s, ROOT, async () => "");
    expect(changes.reason).toBe("the transcript has no times to compare git with.");
  });
});

describe("Cursor sessions on disk", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-cursor-")));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, "my_repo.v2");
  const sub = path.join(repo, "src");
  fs.mkdirSync(sub, { recursive: true });
  const cursorDir = path.join(tmp, "cursor");
  const env = { VIBE_ATLAS_CURSOR_DIR: cursorDir, CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex") };
  const transcripts = path.join(cursorDir, "projects", cursorProjectName(repo), "agent-transcripts");
  const text = FIXTURE.replaceAll(JSON.stringify(ROOT).slice(1, -1), JSON.stringify(repo).slice(1, -1));
  const write = (id: string, body: string, mtime: Date) => {
    fs.mkdirSync(path.join(transcripts, id), { recursive: true });
    const file = path.join(transcripts, id, `${id}.jsonl`);
    fs.writeFileSync(file, body);
    fs.utimesSync(file, mtime, mtime);
    return file;
  };
  const newer = write("a1b2c3d4-0000-4000-8000-000000000001", text, new Date(T1 + 60_000));
  write("0f0e0d0c-0000-4000-8000-000000000002", text.split("\n").slice(0, 5).join("\n") + "\n", new Date(T0 + 30_000));
  // A Task sub-agent's calls, in the session's subagents/ folder.
  const subagents = path.join(transcripts, "a1b2c3d4-0000-4000-8000-000000000001", "subagents");
  fs.mkdirSync(subagents, { recursive: true });
  fs.writeFileSync(
    path.join(subagents, "5e5e5e5e-0000-4000-8000-000000000003.jsonl"),
    [
      JSON.stringify({ role: "user", message: { content: [{ type: "text", text: "Look for other callers" }] } }),
      JSON.stringify({ role: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { path: path.join(repo, "src", "other.ts") } }] } }),
    ].join("\n") + "\n",
  );

  test("the project folder's name: runs of other characters become one -", () => {
    expect(cursorProjectName("/Users/dev/my_repo.v2")).toBe("Users-dev-my-repo-v2");
    expect(cursorProjectName("/private/var/folders/ab/x_y/T/tmp.1")).toBe("private-var-folders-ab-x-y-T-tmp-1");
    expect(cursorProjectName("C:\\Users\\dev\\app")).toBe("C-Users-dev-app");
  });

  test("findCursorSessions: newest first, sub-agents attached, only that folder", async () => {
    const found = await findCursorSessions([repo], env);
    expect(found.map((s) => s.id)).toEqual(["a1b2c3d4-0000-4000-8000-000000000001", "0f0e0d0c-0000-4000-8000-000000000002"]);
    expect(found[0]!.agent).toBe("cursor");
    expect(found[0]!.children?.length).toBe(1);
    expect(await findCursorSessions([sub], env)).toEqual([]);
  });

  test("findSessions reads Cursor's next to the others; --agent narrows it", async () => {
    expect((await findSessions([repo], "auto", env)).map((s) => s.agent)).toEqual(["cursor", "cursor"]);
    expect(await findSessions([repo], "claude-code", env)).toEqual([]);
    expect((await findSessions([repo], "cursor", env)).length).toBe(2);
    expect(parseArgs(["recap", "--agent", "cursor"], {}).agent).toBe("cursor");
  });

  test("loadSession: the session, its sub-agent, and a file given by path", async () => {
    const [latest] = await findSessions([repo], "cursor", env);
    const parsed = await loadSession(latest!, repo);
    expect(parsed.agent).toBe("cursor");
    expect(parsed.toolCalls).toBe(13);
    expect(parsed.subagents).toBe(1);
    expect(parsed.end).toBe(latest!.modified);
    expect(await isCursorTranscript(newer)).toBe(true);
    const byPath = await loadSession({ id: "x", file: newer, modified: 0 }, repo);
    expect(byPath.agent).toBe("cursor");
    expect(buildRecap(byPath, [repo]).edited.map((f) => f.path)).toContain("src/sum.ts");
  });

  test("sessions: rows for Cursor, titled from the edits; --prompts adds the person's words", async () => {
    const list = await listSessions([repo], { env, prompts: true });
    expect(list.total).toBe(2);
    expect(list.rows[0]!.agent).toBe("cursor");
    expect(list.rows[0]!.titleFrom).toBe("edits");
    expect(list.rows[0]!.prompt).toBe("Fix the rounding in sum() and run the tests");
    expect(list.rows[0]!.start).toBe(T0);
    expect(sessionsText(list)).toContain("Cursor");
  });

  test("recap in a subfolder finds the folder above with a Cursor session", async () => {
    expect(await nearestSessionFolder(sub, "auto", env, tmp)).toBe(repo);
  });
});
