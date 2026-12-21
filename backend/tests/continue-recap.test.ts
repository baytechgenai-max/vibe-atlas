import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "../src/cli.ts";
import { CONTINUE_NO_EXIT, CONTINUE_NO_OUTPUT, CONTINUE_NO_RESULT, CONTINUE_UNTIMED, ContinueSession, continueDir, continueFolder, findContinueSessions, isContinueSession, loadContinueSession, newestContinueFolders } from "../src/continue-session.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, CONTINUE_LIMITS, pickSession, recapText, type ParsedSession, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { cliStory, ideStory, writeContinue } from "./support/continue-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// Continue (continuedev/continue) keeps every chat as ~/.continue/sessions/<id>.json with sessions.json beside
// them as the index; `cn`, the extension for VS Code and the one for JetBrains write the same files. The shapes
// come from tag v1.5.45 (core/index.d.ts, core/util/{history,paths}.ts, core/tools, gui/src/redux/thunks,
// extensions/cli/src); the fixtures (support/continue-fixture.mjs) are written by hand from those types, nothing
// was installed or run. IDE story: a read, a grep, edit_existing_file, create_new_file, a failing run, a test
// skipped, a passing run, multi_edit, a failed edit, a rejected edit, a refused rm, a force push, a background
// server, a timeout, a build with no result, a remote terminal, a spawn error, ls, glob, fetch, an MCP tool, a
// create over an existing file, a thinking message repeating a call, and a call with only a `tool` message.

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-continue-"));
afterAll(() => removeTempDir(tmp));
const ROOT = path.join(tmp, "work", "app");
fs.mkdirSync(ROOT, { recursive: true });
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");
const START = Date.UTC(2026, 11, 20, 10, 0, 0);
const END = Date.UTC(2026, 11, 20, 10, 20, 0);

function parse(story: any, start: number | null = START): ParsedSession {
  const parser = new ContinueSession(ROOT, start ?? undefined);
  parser.data(story);
  return parser.session;
}

describe("a Continue chat in agent mode onto the recap's touches", () => {
  const session = parse(ideStory(ROOT));
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const touch = (n: number) => session.touches[n]!;

  test("tools mapped; the thinking message's repeated call counts once; a call with only a tool message counts", () => {
    expect(session.agent).toBe("continue");
    expect(session.cwd).toBe(ROOT);
    expect(session.id).toBe("11111111-2222-4333-8444-555555555555");
    expect(session.toolCalls).toBe(24);
    expect(session.touches.map((t) => `${t.tool}:${t.kind}:${t.command ?? (rel(t.paths[0] ?? ROOT) || ".")}`)).toEqual([
      "read_file:read:src/sum.ts",
      "grep_search:search:.",
      "edit_existing_file:edit:src/sum.ts",
      "create_new_file:edit:tests/sum.test.ts",
      "run_terminal_command:run:npm test",
      "single_find_and_replace:edit:tests/sum.test.ts",
      "run_terminal_command:run:npm test",
      "multi_edit:edit:README.md",
      "edit_existing_file:edit:docs/sum.md",
      "edit_existing_file:edit:src/index.ts",
      "run_terminal_command:run:rm -rf dist",
      "run_terminal_command:run:git push --force origin main",
      "run_terminal_command:run:npm run dev",
      "run_terminal_command:run:sleep 600",
      "run_terminal_command:run:npm run build",
      "run_terminal_command:run:npm run lint",
      "run_terminal_command:run:npm run typecheck",
      "ls:search:src",
      "file_glob_search:search:.",
      "create_new_file:edit:src/sum.ts",
      "read_file:read:package.json",
      "read_file:read:tsconfig.json",
    ]);
  });

  test("line counts: exact for a new file and for find-and-replace; none for edit_existing_file", () => {
    expect([touch(2).added, touch(2).removed]).toEqual([0, 0]);
    expect([touch(3).added, touch(3).removed, touch(3).created]).toEqual([6, 0, true]);
    expect([touch(5).added, touch(5).removed]).toEqual([1, 1]);
    // multi_edit: "# sum" gaining two lines, then "usage" for "Usage".
    expect([touch(7).added, touch(7).removed]).toEqual([3, 1]);
    expect(touch(5).signals?.skipsAdded).toBeGreaterThan(0);
  });

  test("edits that failed or were rejected changed nothing; so did a create over an existing file", () => {
    expect(touch(8).failed).toBe(true);
    expect(touch(9).failed).toBe(true);
    expect(touch(19).failed).toBe(true);
    expect(recap.failedEdits).toBe(3);
    expect(recap.edited.map((f) => `${f.path}:+${f.added}-${f.removed}`)).toEqual(["tests/sum.test.ts:+7-1", "README.md:+3-1", "src/sum.ts:+0-0"]);
  });

  test("commands: the status Continue wrote on the terminal's output says how each ended", () => {
    expect([touch(4).exit, touch(4).failed]).toEqual([1, true]);
    expect(touch(6).exit).toBe(0);
    expect(touch(10).notRun).toBe(true);
    expect(touch(11).exit).toBe(0);
    expect(touch(12).background).toBe(true);
    expect([touch(13).timedOut, touch(13).failed]).toEqual([true, true]);
    expect(touch(14).resultUnknown).toBe(CONTINUE_NO_RESULT);
    expect(touch(15).resultUnknown).toBe(CONTINUE_NO_OUTPUT);
    // Started and failed with no exit code: a failure, its code not stated.
    expect([touch(16).failed, touch(16).exit]).toEqual([true, undefined]);
  });

  test("checks: the first test run failed, the second passed; and the skipped test is flagged", () => {
    expect(recap.checks.slice(0, 2).map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:fail", "test:pass"]);
    const text = recapText(recap);
    expect(text).toContain("git push --force origin main");
    expect(text).toContain(CONTINUE_LIMITS);
    expect(review.items.map((i) => i.id)).toContain("tests-weakened");
  });

  test("no time for a step: untimed, the touches count up from the session's start", () => {
    expect(session.untimed).toBe(CONTINUE_UNTIMED);
    expect(session.touches.map((t) => t.at)).toEqual(session.touches.map((_, i) => START + i));
    expect(parse(ideStory(ROOT), null).touches.every((t) => t.at === undefined)).toBe(true);
  });
});

describe("a cn session onto the recap's touches", () => {
  const session = parse(cliStory(ROOT));
  const touch = (n: number) => session.touches[n]!;

  test("cn's tools mapped; the diff in the result gives the lines", () => {
    expect(session.touches.map((t) => `${t.tool}:${t.kind}:${t.command ?? (rel(t.paths[0] ?? ROOT) || ".")}`)).toEqual([
      "Read:read:src/sum.ts",
      "Edit:edit:src/sum.ts",
      "Write:edit:tests/new.test.ts",
      "Write:edit:tests/sum.test.ts",
      "MultiEdit:edit:README.md",
      "Bash:run:npm test",
      "Bash:run:npm test",
      "Bash:run:sleep 600",
      "Bash:run:rm -rf dist",
      "Edit:edit:src/missing.ts",
      "List:search:src",
      "Search:search:.",
      "Bash:run:echo hi",
    ]);
    expect([touch(1).added, touch(1).removed]).toEqual([1, 1]);
    // A new file: its content's lines, created; an overwrite: the diff's lines.
    expect([touch(2).added, touch(2).removed, touch(2).created]).toEqual([6, 0, true]);
    expect([touch(3).added, touch(3).removed, touch(3).created]).toEqual([2, 0, undefined]);
    expect(touch(3).signals?.skipsAdded).toBeGreaterThan(0);
    expect([touch(4).added, touch(4).removed]).toEqual([3, 2]);
    expect(touch(9).failed).toBe(true);
  });

  test("bash: an error result has its exit code; a done one has none (cn records none) and says so", () => {
    expect([touch(5).exit, touch(5).failed]).toEqual([1, true]);
    expect([touch(6).exit, touch(6).exitWhy]).toEqual([0, CONTINUE_NO_EXIT]);
    expect(touch(6).summary).toBe("pass");
    expect(touch(7).timedOut).toBe(true);
    expect(touch(8).notRun).toBe(true);
    // An error with no exit code (it would not start): never ran.
    expect(touch(12).notRun).toBe(true);
  });
});

describe("a session with nothing to read", () => {
  test("no history, history items that are not objects, calls with no name: nothing, no error", () => {
    expect(parse({}).touches).toEqual([]);
    const parser = new ContinueSession(ROOT);
    parser.data({ history: [null, 3, { message: { role: "assistant", toolCalls: [{ id: "x", function: {} }] } }, { message: { role: "tool" } }] });
    expect(parser.session.toolCalls).toBe(0);
  });

  test("a tool call whose arguments were cut off mid-stream is a call with no input", () => {
    const parser = new ContinueSession(ROOT);
    parser.data({ history: [{ message: { role: "assistant", toolCalls: [{ id: "x", function: { name: "read_file", arguments: '{"filepath": "sr' } }] } }] });
    expect(parser.session.toolCalls).toBe(1);
    expect(parser.session.touches).toEqual([]);
  });
});

describe("where Continue keeps its sessions and which folder a session names", () => {
  test("the global folder: the override, CONTINUE_GLOBAL_DIR (relative ones from the current folder), then ~/.continue", () => {
    const home = path.join(tmp, "home");
    // The preload's own variable (a missing folder) stands for the real one in every other test: set it aside here.
    const kept = process.env.VIBE_ATLAS_CONTINUE_DIR;
    delete process.env.VIBE_ATLAS_CONTINUE_DIR;
    try {
      expect(continueDir({ HOME: home })).toBe(path.join(home, ".continue"));
    } finally {
      process.env.VIBE_ATLAS_CONTINUE_DIR = kept;
    }
    expect(continueDir({ HOME: home, CONTINUE_GLOBAL_DIR: "/x/continue" })).toBe(path.resolve("/x/continue"));
    expect(continueDir({ HOME: home, CONTINUE_GLOBAL_DIR: "rel-continue" })).toBe(path.resolve("rel-continue"));
    expect(continueDir({ HOME: home, CONTINUE_GLOBAL_DIR: "/x", VIBE_ATLAS_CONTINUE_DIR: "/o" })).toBe("/o");
  });

  test("the test run's own folder is one that does not exist", () => {
    expect(fs.existsSync(continueDir({}))).toBe(false);
    expect(continueDir({}).startsWith(os.tmpdir())).toBe(true);
  });

  test("workspaceDirectory: a file URI (the extension's), a path (cn's), another scheme or nothing", () => {
    expect(continueFolder(pathToFileURL(ROOT).href)).toBe(ROOT);
    expect(continueFolder(ROOT)).toBe(ROOT);
    expect(continueFolder(`${pathToFileURL(ROOT).href}/`)).toBe(ROOT);
    expect(continueFolder("vscode-remote://ssh-remote%2Bbox/home/me/app")).toBeUndefined();
    expect(continueFolder("")).toBeUndefined();
    expect(continueFolder(undefined)).toBeUndefined();
    // VS Code writes the drive's colon percent-encoded.
    expect(continueFolder("file:///c%3A/Users/me/app")?.replace(/\\/g, "/")).toMatch(/c:\/Users\/me\/app$/i);
  });
});

const globalDir = path.join(tmp, "continue-home");
const env = { VIBE_ATLAS_CONTINUE_DIR: globalDir };
const IDE = "11111111-2222-4333-8444-555555555555";
const CLI = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const ELSEWHERE = "33333333-2222-4333-8444-555555555555";
const NOINDEX = "44444444-2222-4333-8444-555555555555";
const REMOTE = "55555555-2222-4333-8444-555555555555";
const other = path.join(tmp, "work", "elsewhere");
let ideFile = "";

beforeAll(() => {
  const ide = ideStory(ROOT);
  const cli = cliStory(ROOT);
  const elsewhere = { ...ideStory(other), title: "Elsewhere" };
  const noindex = { ...cliStory(ROOT), title: "Not in the index" };
  const remote = { ...ideStory(ROOT), workspaceDirectory: "vscode-remote://ssh-remote%2Bbox/home/me/app", title: "Remote" };
  const dir = writeContinue(globalDir, [
    { id: IDE, data: ide, created: START, modified: END },
    { id: CLI, data: cli, created: START - 86_400_000, modified: END - 86_400_000 },
    { id: ELSEWHERE, data: elsewhere, created: START - 2 * 86_400_000, modified: END - 2 * 86_400_000 },
    { id: NOINDEX, data: noindex, created: 0, modified: END - 3 * 86_400_000, indexed: false },
    { id: REMOTE, data: remote, created: START, modified: END - 4 * 86_400_000 },
  ]);
  ideFile = path.join(dir, `${IDE}.json`);
});

describe("Continue's session files", () => {
  test("sessions are found by the folder they ran in: the extension's URI and cn's path, with or without an index entry; newest first", async () => {
    const found = await findContinueSessions([ROOT], env);
    expect(found.map((s) => s.id)).toEqual([IDE, CLI, NOINDEX]);
    expect(found[0]).toMatchObject({ agent: "continue", file: ideFile, cwd: ROOT, modified: END });
    expect((await findContinueSessions([other], env)).map((s) => s.id)).toEqual([ELSEWHERE]);
    expect(await findContinueSessions([path.join(tmp, "nothing")], env)).toEqual([]);
    expect(await findContinueSessions([], env)).toEqual([]);
  });

  test("the sessions.json index is not a session; the newest folders skip a remote workspace", async () => {
    expect((await findContinueSessions([ROOT], env)).some((s) => s.id === "sessions")).toBe(false);
    const folders = await newestContinueFolders(env, 10);
    expect(folders.map((f) => f.dir)).toEqual([ROOT, ROOT, other, ROOT]);
    expect(folders[0]!.modified).toBe(END);
  });

  test("a folder with no sessions folder lists nothing", async () => {
    expect(await findContinueSessions([ROOT], { VIBE_ATLAS_CONTINUE_DIR: path.join(tmp, "nothing-here") })).toEqual([]);
  });

  test("a session is read with its title, its first prompt, when it began (the index) and when it was last saved", async () => {
    const [found] = await findContinueSessions([ROOT], env);
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadContinueSession(found!, ROOT, meta);
    expect(parsed.id).toBe(IDE);
    expect(parsed.agent).toBe("continue");
    expect(parsed.toolCalls).toBe(24);
    expect(parsed.start).toBe(START);
    expect(parsed.end).toBe(END);
    expect(parsed.firstPrompt).toBe(START);
    expect(parsed.untimed).toBe(CONTINUE_UNTIMED);
    expect(meta).toMatchObject({ title: "Handle empty arguments in sum", titleKind: "ai", prompt: "make sum handle empty arguments, then add a test" });
  });

  test("a session missing from the index has no start (so no times), and a placeholder title is not a title", async () => {
    const found = (await findContinueSessions([ROOT], env)).find((s) => s.id === NOINDEX)!;
    const meta: TranscriptMeta = {};
    const parsed = await loadContinueSession(found, ROOT, meta);
    expect(parsed.start).toBeUndefined();
    expect(parsed.touches.every((t) => t.at === undefined)).toBe(true);
    expect(meta.title).toBe("Not in the index");
    const placeholder = path.join(tmp, "continue-placeholder");
    writeContinue(placeholder, [{ id: "p1", data: { ...cliStory(ROOT), title: "New Session" }, created: START, modified: END }]);
    const [p] = await findContinueSessions([ROOT], { VIBE_ATLAS_CONTINUE_DIR: placeholder });
    const meta2: TranscriptMeta = {};
    await loadContinueSession(p!, ROOT, meta2);
    expect(meta2.title).toBeUndefined();
  });

  test("a file that is not JSON gives an empty session, not an error", async () => {
    const bad = path.join(tmp, "continue-bad");
    fs.mkdirSync(path.join(bad, "sessions"), { recursive: true });
    fs.writeFileSync(path.join(bad, "sessions", "x.json"), '{"sessionId": "x", "workspaceDirectory": ');
    fs.writeFileSync(path.join(bad, "sessions", "sessions.json"), "not json");
    const parsed = await loadContinueSession({ id: "x", file: path.join(bad, "sessions", "x.json"), modified: END, agent: "continue", cwd: ROOT }, ROOT);
    expect(parsed.touches).toEqual([]);
    expect(parsed.end).toBe(END);
    expect(parsed.cwd).toBe(ROOT);
  });

  test("sessions lists them as Continue with their titles", async () => {
    const list = await listSessions([ROOT], { env, agent: "continue" });
    expect(list.rows.map((r) => r.agent)).toEqual(["continue", "continue", "continue"]);
    expect(list.rows[0]!.edited).toBe(3);
    const text = sessionsText(list);
    expect(text).toContain("Continue");
    expect(text).toContain("Handle empty arguments in sum");
  });

  test("found next to the other agents, and from a subfolder", async () => {
    expect((await findSessions([ROOT], "auto", env)).map((s) => s.agent)).toEqual(["continue", "continue", "continue"]);
    expect(await findSessions([ROOT], "zed", env)).toEqual([]);
    expect((await newestSessionFolders("continue", env)).map((f) => f.dir)).toContain(ROOT);
    expect(await nearestSessionFolder(path.join(ROOT, "src"), "auto", env)).toBe(ROOT);
  });

  test("a session file given by path is Continue's; the index is not", async () => {
    expect(await isContinueSession(ideFile)).toBe(true);
    expect(await isContinueSession(path.join(path.dirname(ideFile), "sessions.json"))).toBe(false);
    expect(await isContinueSession(path.join(ROOT, "nothing.json"))).toBe(false);
    expect(await agentOfFile(ideFile)).toBe("continue");
    const session = await loadSession(await pickSession([], ideFile, ROOT), ROOT);
    expect(session.agent).toBe("continue");
    expect(session.id).toBe(IDE);
  });

  test("the text recap names Continue and the session", async () => {
    const [found] = await findContinueSessions([ROOT], env);
    const text = recapText(buildRecap(await loadSession(found!, ROOT), [ROOT]));
    expect(text).toContain(`Continue session ${IDE.slice(0, 8)}`);
    expect(text).toContain("Before you trust it");
  });
});

describe("the command line", () => {
  test("--agent continue", () => {
    expect(parseArgs(["recap", "--agent", "continue"], {})).toMatchObject({ command: "recap", agent: "continue" });
    expect(parseArgs(["sessions", "--agent", "continue"], {})).toMatchObject({ command: "sessions", agent: "continue" });
  });
});
