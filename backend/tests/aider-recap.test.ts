import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { isAiderOwnFile, AIDER_NO_EXIT, AIDER_TEST_UNKNOWN, aiderGitDetails, confHistoryFile, editsInReply, findAiderSessions, isAiderHistory, parseAiderHistory, readAiderHistory } from "../src/aider-session.ts";
import { AGENT } from "../src/recap-export.ts";
import { countFor, listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder } from "../src/sessions.ts";
import { aiderStory, block, crlf, emptySession, olderSession, reply, started, tool, you } from "./support/aider-fixtures.ts";
import { removeTempDir } from "./support/tmp.ts";

// Aider (aider-chat) keeps every session of a repository in one file, .aider.chat.history.md at its
// top: a `# aider chat started at` header per start, `#### ` lines for what the person typed, `> `
// lines for what Aider printed (Applied edit to, Commit, ...). The format comes from Aider's public
// source (tag v0.86.2); the fixtures are synthetic. No real Aider ran and no history was captured.
// Every folder here is a temp folder, and the environment names none of a real machine's.

const ID = "1220-100000";
const ROOT = path.resolve(path.sep, "work", "app");
let tmp = "";
let repo = "";
let history = "";

beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-aider-")));
  repo = path.join(tmp, "repo");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  history = path.join(repo, ".aider.chat.history.md");
  fs.writeFileSync(history, aiderStory());
});
afterAll(() => removeTempDir(tmp));

const env = (more: Record<string, string> = {}) => ({ HOME: path.join(tmp, "home"), ...more });
const last = (text: string) => parseAiderHistory(text, ROOT).filter((s) => s.hasInput).pop()!;
const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join("/");

describe("the last session of a history onto the recap's touches", () => {
  const info = last(aiderStory());
  const session = info.session;
  const recap = buildRecap(session, [ROOT]);
  const review = reviewOf(recap);
  const item = (id: string) => review.items.find((i) => i.id === id);

  test("each header is a session; one started and closed again has no input", () => {
    const all = parseAiderHistory(aiderStory(), ROOT);
    expect(all.map((s) => [s.id, s.hasInput])).toEqual([["1219-090000", true], ["1219-180000", false], [ID, true]]);
    expect(info.id).toBe(ID);
    expect(session.start).toBe(new Date(2026, 11, 20, 10, 0, 0).getTime());
    expect(session.agent).toBe("aider");
    // Only the last session's lines: the older one's edit and commit are not here.
    expect(session.touches.some((t) => t.paths.some((p) => p.endsWith("health.js")))).toBe(false);
  });

  test("applied edits with the lines their blocks changed; new files; a commit /undo took back is gone; files read", () => {
    expect(session.touches.filter((t) => t.kind === "edit").map((t) => [rel(t.paths[0]!), t.added, t.removed, t.created === true])).toEqual([
      ["src/config.js", 2, 0, true],
      ["src/server.js", 1, 1, false],
      ["README.md", 2, 0, false],
      ["test/flaky.test.js", 1, 1, false],
    ]);
    expect(session.touches.filter((t) => t.kind === "read").map((t) => rel(t.paths[0]!))).toEqual(["src/server.js"]);
    expect(recap.edited.map((f) => f.path).sort()).toEqual(["README.md", "src/config.js", "src/server.js", "test/flaky.test.js"]);
    expect(recap.edited.find((f) => f.path === "src/config.js")?.created).toBe(true);
    expect(session.namedCommits?.map((c) => [c.hash, c.touches.map((i) => rel(session.touches[i]!.paths[0]!))])).toEqual([
      ["3f2a9c1", ["src/config.js", "src/server.js"]],
      ["5c4d3e2", ["README.md", "test/flaky.test.js"]],
    ]);
  });

  test("commands: /test outcomes from Aider's own words, no exit code anywhere, everything else not recorded", () => {
    expect(session.touches.filter((t) => t.kind === "run").map((t) => [t.tool, t.command, t.exit, t.failed === true, t.resultUnknown !== undefined])).toEqual([
      ["/test", "npm test", undefined, true, false],
      ["/test", "npm test", 0, false, false],
      ["Running", "npm run build", undefined, false, true],
      ["/run", "npm run e2e", undefined, false, true],
      ["/test", "npm test", undefined, true, false],
      ["auto-lint", "aider auto-lint", undefined, true, false],
    ]);
    expect(recap.commands).toBe(6);
    expect(recap.failedCommands).toBe(3);
    expect(recap.checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:fail", "test:pass", "build:unknown", "test:fail", "lint:fail"]);
    expect(recap.checks.find((c) => c.kind === "build")?.why).toBe(AIDER_NO_EXIT);
    expect(recap.checks[0]!.why).toMatch(/non-zero exit/);
  });

  test("the review: the last test run failed; a skip was added; code without the person asking tests", () => {
    expect(item("tests")?.status).toBe("look");
    expect(item("tests")?.detail).toMatch(/last test run failed/);
    expect(item("checks")?.status).toBe("look");
    expect(item("tests-weakened")?.status).toBe("look");
    expect(item("tests-weakened")?.files).toEqual(["test/flaky.test.js"]);
  });

  test("times: the header's, in the order of the history; no replay until git gives times", () => {
    const at = session.touches.map((t) => t.at!);
    expect(at[0]).toBe(session.start!);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(new Set(at).size).toBe(at.length);
    expect(session.untimed).toMatch(/times only the start/);
  });

  test("nothing Aider printed or the model wrote is kept", () => {
    const text = JSON.stringify(session) + JSON.stringify(recap) + recapText(recap);
    for (const leak of ["LEAK-AGENT-CHATTER", "LEAK-TOOL-OUTPUT", "LEAK-OLD-SESSION", "process.env.PORT", "0.0.0.0"]) expect(text).not.toContain(leak);
  });

  test("CRLF, as Aider writes the file on Windows", () => {
    const crlfSession = last(crlf(aiderStory())).session;
    expect(JSON.stringify(crlfSession)).toBe(JSON.stringify(session));
  });
});

describe("how the file is told apart", () => {
  test("only lines with Aider's two trailing spaces are its own: a heading or quote in a reply is not the person's or a tool's", () => {
    const text = [
      started("2026-12-20 11:00:00"),
      you("Explain the build."),
      reply("#### Build steps\n\n> Applied edit to nothing.\n\nIt compiles with tsc."),
      "",
      you("/run npm run build"),
      "",
    ].join("\n");
    const s = last(text).session;
    expect(s.touches.map((t) => t.tool)).toEqual(["/run"]);
  });

  test("a bare /test runs --test-cmd or nothing: unknown, unless its output was added to the chat (then it failed)", () => {
    const passed = last([started("2026-12-20 11:00:00"), you("/test"), ""].join("\n")).session.touches[0]!;
    expect([passed.failed, passed.resultUnknown]).toEqual([undefined, AIDER_TEST_UNKNOWN]);
    const failed = last([started("2026-12-20 11:00:00"), you("/test"), tool("Added 3 lines of output to the chat."), ""].join("\n")).session.touches[0]!;
    expect([failed.failed, failed.resultUnknown]).toEqual([true, undefined]);
    const checks = buildRecap(last([started("2026-12-20 11:00:00"), you("/test"), tool("Added 3 lines of output to the chat."), ""].join("\n")).session, [ROOT]).checks;
    expect(checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:fail"]);
  });

  test("a fix the person allowed that Aider did not ask about again passes; asked again, it does not", () => {
    const fixed = [
      started("2026-12-20 11:00:00"),
      you("Rename it."),
      reply(block("a.js", "x", "y")),
      tool("Applied edit to a.js"),
      tool("a.js:1:1: lint error"),
      tool("Attempt to fix lint errors? (Y)es/(N)o [Yes]: y"),
      reply(block("a.js", "y", "z")),
      tool("Applied edit to a.js"),
      "",
    ].join("\n");
    expect(buildRecap(last(fixed).session, [ROOT]).checks.map((c) => c.outcome)).toEqual(["fail", "pass"]);
    expect(buildRecap(last(fixed).session, [ROOT]).checks[1]!.why).toMatch(/did not ask again/);
    const again = fixed.replace("\n\n", "\n\n") + [tool("Attempt to fix lint errors? (Y)es/(N)o [Yes]: n"), ""].join("\n");
    expect(buildRecap(last(again).session, [ROOT]).checks.map((c) => c.outcome)).toEqual(["fail", "fail"]);
  });

  test("edit formats: SEARCH/REPLACE (the file name before or inside the fence), unified diff, a patch; the whole-file format has no counts", () => {
    const sr = editsInReply(`${block("a.js", "one\ntwo", "one\ntwo\nthree")}\n\n\`\`\`js\nb.js\n<<<<<<< SEARCH\nold\n=======\nnew1\nnew2\n>>>>>>> REPLACE\n\`\`\``);
    expect([...sr].map(([f, e]) => [f, e.added, e.removed])).toEqual([["a.js", 1, 0], ["b.js", 2, 1]]);
    const udiff = editsInReply("```diff\n--- a/src/x.js\n+++ b/src/x.js\n@@ -1,2 +1,3 @@\n keep\n-gone\n+here\n+and here\n```");
    expect([...udiff].map(([f, e]) => [f, e.added, e.removed])).toEqual([["src/x.js", 2, 1]]);
    const patch = editsInReply("*** Begin Patch\n*** Update File: src/y.js\n@@\n-a\n+b\n+c\n*** End Patch");
    expect([...patch].map(([f, e]) => [f, e.added, e.removed])).toEqual([["src/y.js", 2, 1]]);
    expect(editsInReply("a.js\n```js\nconst whole = 1;\n```").size).toBe(0);
    const skipped = editsInReply(block("t.test.js", "it('a', () => {", "it.skip('a', () => {"));
    expect(skipped.get("t.test.js")?.signals?.skipsAdded).toBe(1);
  });

  test("sensitive files and risky commands are the recap's usual flags", () => {
    const text = [
      started("2026-12-20 11:00:00"),
      you("Set the key and publish."),
      reply(block(".env", "KEY=", "KEY=abc")),
      tool("Applied edit to .env"),
      "",
      you("/run git push --force origin main"),
      "",
      you("!npm publish"),
      "",
    ].join("\n");
    const recap = buildRecap(last(text).session, [ROOT]);
    expect(recap.attention.map((a) => a.what)).toEqual(expect.arrayContaining([".env"]));
    expect(recap.attention.some((a) => /force/i.test(a.what) || /force|push/i.test(a.reason))).toBe(true);
    expect(recap.attention.some((a) => /publish/i.test(a.what) || /publish/i.test(a.reason))).toBe(true);
  });
});

describe("git: the commits Aider names", () => {
  test("exact line counts and commit times for the edits a commit took in, the places between spread in order", async () => {
    const session = last(aiderStory()).session;
    const commitAt = Math.floor(session.start! / 1000) + 300;
    const second = commitAt + 1200;
    const calls: string[][] = [];
    const run = async (args: string[]) => {
      calls.push(args);
      if (args.includes("3f2a9c1")) return `\x1e${commitAt}\n12\t0\tsrc/config.js\n3\t4\tsrc/server.js\n`;
      if (args.includes("5c4d3e2")) return `\x1e${second}\n5\t0\tREADME.md\n1\t1\ttest/flaky.test.js\n`;
      throw new Error("unknown revision");
    };
    expect(await aiderGitDetails(session, ROOT, run)).toBe(true);
    expect(calls.map((c) => c.at(-1))).toEqual(["3f2a9c1", "5c4d3e2"]);
    const edits = session.touches.filter((t) => t.kind === "edit");
    expect(edits.map((t) => [rel(t.paths[0]!), t.added, t.removed])).toEqual([["src/config.js", 12, 0], ["src/server.js", 3, 4], ["README.md", 5, 0], ["test/flaky.test.js", 1, 1]]);
    expect(edits[1]!.at! - edits[0]!.at!).toBeLessThan(5);
    expect(Math.floor(edits[0]!.at! / 1000)).toBe(commitAt);
    const at = session.touches.map((t) => t.at!);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The test runs between the two commits sit between their times.
    const between = session.touches.find((t) => t.kind === "run")!;
    expect(between.at!).toBeGreaterThan(edits[1]!.at!);
    expect(between.at!).toBeLessThan(edits[2]!.at!);
    expect(session.untimed).toBeUndefined();
    // A session with no end (not the file's last) stays without one: only the commits prove it ran that long.
    expect(session.end).toBeUndefined();
  });

  test("commits this repository does not have change nothing", async () => {
    const session = last(aiderStory()).session;
    const before = JSON.stringify(session);
    expect(await aiderGitDetails(session, ROOT, async () => { throw new Error("bad object"); })).toBe(false);
    expect(JSON.stringify(session)).toBe(before);
  });
});

describe("Aider's own files", () => {
  test("its history, input history and tags cache are not changes the session's commands made", () => {
    for (const own of [".aider.chat.history.md", ".aider.input.history", ".aider.llm.history", ".aider.tags.cache.v4/cache.db"]) expect(isAiderOwnFile(own)).toBe(true);
    for (const mine of [".aider.conf.yml", "src/.aider.chat.history.md", "aider.md"]) expect(isAiderOwnFile(mine)).toBe(false);
    const session = { ...last(aiderStory()).session, end: new Date(2026, 11, 20, 12, 0, 0).getTime() };
    const at = new Date(2026, 11, 20, 11, 0, 0).getTime();
    const changes = { commits: [], uncommitted: [{ path: ".aider.chat.history.md", at }, { path: ".aider.tags.cache.v4/cache.db", at }, { path: "notes.txt", at }] };
    expect(countFor(changes, session, [], false)).toEqual({ files: 1, risky: 0 });
    expect(countFor(changes, { ...session, agent: "codex" }, [], false)).toEqual({ files: 3, risky: 0 });
  });
});

describe("Aider histories on disk", () => {
  test("found at the top of the repository: one session per header with input, newest first; the last one ends at the file's last write", async () => {
    const modified = new Date(2026, 11, 20, 12, 30, 0);
    fs.utimesSync(history, modified, modified);
    const found = await findAiderSessions([repo, repo], env());
    expect(found.map((s) => [s.id, s.agent, s.cwd, s.file])).toEqual([[ID, "aider", repo, history], ["1219-090000", "aider", repo, history]]);
    expect(found[0]!.modified).toBe(modified.getTime());
    expect(found[1]!.modified).toBe(new Date(2026, 11, 19, 9, 0, 0).getTime());
    const meta: TranscriptMeta = { wantPrompt: true };
    const session = await loadSession(found[0]!, repo, meta);
    expect([session.agent, session.id, session.end]).toEqual(["aider", ID, modified.getTime()]);
    expect(meta.prompt).toBe("Make the port configurable with PORT and keep the tests green.");
    const old = await loadSession(found[1]!, repo);
    expect([old.id, old.touches.length, old.end]).toEqual(["1219-090000", 1, undefined]);
    // The copy is the caller's: what a recap adds to it does not reach the next read.
    session.touches.length = 0;
    expect((await loadSession(found[0]!, repo)).touches.length).toBeGreaterThan(0);
  });

  test("a history named by AIDER_CHAT_HISTORY_FILE or chat-history-file in the repository's .aider.conf.yml", async () => {
    const other = fs.mkdtempSync(path.join(tmp, "named-"));
    fs.writeFileSync(path.join(other, "chat.md"), [started("2026-12-18 08:00:00"), you("Ship it."), reply(block("a.js", "x", "y")), tool("Applied edit to a.js"), ""].join("\n"));
    expect(await findAiderSessions([other], env())).toEqual([]);
    expect((await findAiderSessions([other], env({ AIDER_CHAT_HISTORY_FILE: "chat.md" }))).map((s) => s.id)).toEqual(["1218-080000"]);
    fs.writeFileSync(path.join(other, ".aider.conf.yml"), "model: sonnet\nchat-history-file: 'chat.md'  # mine\n");
    expect((await findAiderSessions([other], env())).map((s) => s.id)).toEqual(["1218-080000"]);
    expect(confHistoryFile("chat-history-file: ./x/y.md\n")).toBe("./x/y.md");
    expect(confHistoryFile("model: x\n")).toBeUndefined();
  });

  test("another folder has none; --agent picks Aider's; any agent's list includes it", async () => {
    expect(await findAiderSessions([path.join(tmp, "nowhere")], env())).toEqual([]);
    expect((await findSessions([repo], "aider", env())).length).toBe(2);
    expect((await findSessions([repo], "codex", env())).length).toBe(0);
    expect((await findSessions([repo], "auto", env()))[0]!.agent).toBe("aider");
  });

  test("run in a subfolder: the nearest folder above with the history", async () => {
    expect(await nearestSessionFolder(path.join(repo, "src"), "auto", env(), tmp)).toBe(repo);
    expect(await nearestSessionFolder(path.join(tmp, "nowhere", "deep"), "aider", env(), tmp)).toBeUndefined();
  });

  test("sessions lists every session of the file, titled by its edits", async () => {
    const list = await listSessions([repo], { env: env() });
    expect(list.rows.map((r) => [r.agent, r.id, r.edited, r.created])).toEqual([["aider", ID, 4, 1], ["aider", "1219-090000", 1, 1]]);
    expect(list.rows[0]!.title).toMatch(/^4 files edited in src, /);
    expect(sessionsText(list)).toContain("Aider");
  });

  test("the text recap names Aider and the session", async () => {
    const found = await findAiderSessions([repo], env());
    const text = recapText(buildRecap(await loadSession(found[0]!, repo), [repo]));
    expect(text).toContain("Aider session 1220-100");
    expect(text).toContain("Before you trust it");
    expect(text).not.toContain("committed or undone since");
    expect(AGENT.aider).toBe("Aider");
  });

  test("a history given by path is told apart by its header, and its newest session with input is read", async () => {
    expect(await isAiderHistory(history)).toBe(true);
    expect(await agentOfFile(history)).toBe("aider");
    const plain = path.join(tmp, "notes.md");
    fs.writeFileSync(plain, "# notes\n\n#### not aider\n");
    expect(await isAiderHistory(plain)).toBe(false);
    const picked = await pickSession([], history, repo);
    const session = await loadSession(picked, repo);
    expect([session.agent, session.id]).toEqual(["aider", ID]);
    // A trailing session that was started and closed again is not the one read.
    const tail = path.join(tmp, "tail.md");
    fs.writeFileSync(tail, aiderStory() + emptySession("2026-12-21 09:00:00"));
    expect((await loadSession(await pickSession([], tail, repo), repo)).id).toBe(ID);
  });

  test("a history of many megabytes is read in one pass", async () => {
    const big = path.join(tmp, "big.md");
    const one = olderSession();
    const parts: string[] = [];
    for (let i = 0; i < 4000; i++) parts.push(started(`2026-12-${String((i % 28) + 1).padStart(2, "0")} 10:${String(i % 60).padStart(2, "0")}:00`), you(`Request ${i}`), reply("x".repeat(1000)), tool("Applied edit to src/a.js"), "");
    fs.writeFileSync(big, one + parts.join("\n"));
    expect(fs.statSync(big).size).toBeGreaterThan(4_000_000);
    const t = Date.now();
    const sections = await readAiderHistory(big, repo);
    expect(sections.length).toBe(4001);
    expect(Date.now() - t).toBeLessThan(15_000);
  });

  test("--agent aider, and the message when there is none", async () => {
    expect(parseArgs(["recap", "--agent", "aider"], {}).agent).toBe("aider");
    expect(parseArgs(["sessions", "--agent", "aider"], {}).agent).toBe("aider");
    await expect(pickSession([], undefined, repo)).rejects.toThrow(/Aider's \(.*\.aider\.chat\.history\.md\)/);
  });
});
