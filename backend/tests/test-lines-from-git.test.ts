import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { attachCommandChanges } from "../src/command-changes.ts";
import { gitRunner } from "../src/recap-run.ts";
import { buildRecap, gitSession, parseClaudeTranscript, parseDiffLines, type GitRunner, type ParsedSession } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";

// "Tests not weakened" for test files no edit tool touched (a `sed -i`, or anything in
// `recap --git`): their lines come from git's diff over the session's range. Before 2026-12-20 the
// item said "unknown" for every such file, even where git could show the lines.

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-test-lines-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const OLD = new Date("2026-01-01T00:00:00Z");
const SPEC = 'import { expect, it } from "bun:test";\n\nit("adds", () => {\n  expect(1 + 1).toBe(2);\n  expect(2 + 2).toBe(4);\n});\n';

/** A repository whose first commit (long ago) has a source file and two test files. */
function repoWithTests(name: string) {
  const repo = path.join(tmp, name);
  fs.mkdirSync(repo);
  const old = { ...process.env, GIT_COMMITTER_DATE: OLD.toISOString(), GIT_AUTHOR_DATE: OLD.toISOString() };
  const git = (args: string[], env: NodeJS.ProcessEnv = process.env) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8", env });
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  };
  git(["init", "-q", "-b", "main"]);
  write("src/add.ts", "export const add = (a: number, b: number) => a + b;\n");
  write("tests/add.test.ts", SPEC);
  write("tests/sum spec.test.ts", SPEC);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "base"], old);
  return { repo, git, write, read: (rel: string) => fs.readFileSync(path.join(repo, rel), "utf8") };
}

/** A Claude Code transcript from `start` to `end`: one Edit of src/add.ts, then the shell commands, the last at `end`. */
function session(repo: string, start: number, end: number, commands: string[]): ParsedSession {
  const iso = (ms: number) => new Date(ms).toISOString();
  const line = (id: string, name: string, input: object, ms: number) => [
    JSON.stringify({ type: "assistant", timestamp: iso(ms), cwd: repo, sessionId: "s1", message: { content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ type: "user", timestamp: iso(ms), cwd: repo, sessionId: "s1", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult: name === "Edit" ? { structuredPatch: [{ lines: ["-a + b", "+a + b + 0"] }] } : {} }),
  ];
  const text = [
    ...line("e", "Edit", { file_path: path.join(repo, "src/add.ts"), old_string: "a + b", new_string: "a + b + 0" }, start),
    ...commands.flatMap((command, i) => line(`c${i}`, "Bash", { command }, end - (commands.length - 1 - i) * 60_000)),
  ].join("\n");
  return parseClaudeTranscript(text, repo);
}

const weakened = (recap: ReturnType<typeof buildRecap>) => reviewOf(recap).items.find((i) => i.id === "tests-weakened")!;

describe("test files changed by commands: lines read from git", () => {
  test("a skip added with sed (uncommitted) and an assertion removed with sed then committed: look, with counts", async () => {
    const { repo, git, write, read } = repoWithTests("sed");
    const end = Date.now();
    const start = end - 10 * 60_000;
    write("src/add.ts", "export const add = (a: number, b: number) => a + b + 0;\n");
    // `sed -i 's/it(/it.skip(/' tests/add.test.ts`, as the shell would leave it: not committed.
    write("tests/add.test.ts", read("tests/add.test.ts").replace('it("adds"', 'it.skip("adds"'));
    // `sed -i '/2 + 2/d' "tests/sum spec.test.ts" && git commit -am ...`: in a commit made in the session.
    write("tests/sum spec.test.ts", read("tests/sum spec.test.ts").replace("  expect(2 + 2).toBe(4);\n", ""));
    git(["commit", "-q", "-m", "trim", "--", "tests/sum spec.test.ts"]);
    const s = session(repo, start, end, [`sed -i 's/it(/it.skip(/' tests/add.test.ts`, `sed -i '/2 + 2/d' "tests/sum spec.test.ts" && git commit -am trim`]);
    const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, gitRunner(repo));
    expect(recap.byCommands!.files.map((f) => f.path).sort()).toEqual(["tests/add.test.ts", "tests/sum spec.test.ts"]);
    const item = weakened(recap);
    expect(item.status).toBe("look"); // "unknown" before
    expect(item.detail).toContain("tests/add.test.ts: 1 skip added");
    expect(item.detail).toContain("tests/sum spec.test.ts: 1 assertion fewer (1 removed, 0 added)");
    expect(item.files!.sort()).toEqual(["tests/add.test.ts", "tests/sum spec.test.ts"]);
  });

  test("a test file a command changed without weakening it: ok, not unknown; unknown only when git cannot show the lines", async () => {
    const { repo, write, read } = repoWithTests("sed-clean");
    const end = Date.now();
    const start = end - 10 * 60_000;
    write("tests/add.test.ts", read("tests/add.test.ts").replace("  expect(2 + 2).toBe(4);\n", "  expect(2 + 2).toBe(4);\n  expect(3 + 3).toBe(6);\n"));
    const s = session(repo, start, end, [`sed -i 's/x/y/' tests/add.test.ts`]);
    const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, gitRunner(repo));
    expect(weakened(recap).status).toBe("ok");
    // Git answers everything but a diff with lines: the item cannot vouch, and says so.
    const real = gitRunner(repo);
    const noLines: GitRunner = (args) => (args.includes("-U0") ? Promise.reject(new Error("fatal: no diff")) : real(args));
    const blind = await attachCommandChanges(buildRecap(s, [repo]), s, repo, noLines);
    expect(blind.byCommands!.files.map((f) => f.path)).toEqual(["tests/add.test.ts"]);
    expect(weakened(blind).status).toBe("unknown");
  });
});

describe("recap --git: test files' lines from git", () => {
  test("uncommitted, committed in the window and untracked test files are all read", async () => {
    const { repo, git, write, read } = repoWithTests("git-mode");
    const since = Date.now() - 60 * 60_000;
    write("tests/add.test.ts", read("tests/add.test.ts").replace('it("adds"', 'it.skip("adds"'));
    write("tests/sum spec.test.ts", read("tests/sum spec.test.ts").replace("  expect(2 + 2).toBe(4);\n", ""));
    git(["commit", "-q", "-m", "trim", "--", "tests/sum spec.test.ts"]);
    write("tests/new.test.ts", 'it.only("focus", () => {\n  expect(true).toBe(true);\n});\n');
    const recap = buildRecap(await gitSession(repo, gitRunner(repo), { since }), [repo]);
    const item = weakened(recap);
    expect(item.status).toBe("look"); // "unknown" before
    expect(item.detail).toContain("tests/add.test.ts: 1 skip added");
    expect(item.detail).toContain("tests/sum spec.test.ts: 1 assertion fewer (1 removed, 0 added)");
    expect(item.detail).toContain("tests/new.test.ts: 1 .only focus added");
  });

  test("uncommitted only, nothing weakened: ok", async () => {
    const { repo, write, read } = repoWithTests("git-clean");
    write("tests/add.test.ts", `${read("tests/add.test.ts")}\nit("subtracts", () => {\n  expect(2 - 1).toBe(1);\n});\n`);
    const recap = buildRecap(await gitSession(repo, gitRunner(repo)), [repo]);
    expect(weakened(recap).status).toBe("ok");
  });
});

describe("parseDiffLines", () => {
  test("reads -U0 hunks per file across commits; paths with spaces, quotes and new or binary files", () => {
    const text = [
      "diff --git a/tests/a.test.ts b/tests/a.test.ts",
      "index 1..2 100644",
      "--- a/tests/a.test.ts",
      "+++ b/tests/a.test.ts",
      "@@ -3 +3 @@",
      '-it("x", () => {',
      '+it.skip("x", () => {',
      "diff --git a/tests/sum spec.test.ts b/tests/sum spec.test.ts",
      "--- a/tests/sum spec.test.ts\t",
      "+++ b/tests/sum spec.test.ts\t",
      "@@ -5 +4,0 @@",
      "--- a dashed line removed",
      "diff --git a/tests/gone.test.ts b/tests/gone.test.ts",
      "deleted file mode 100644",
      "--- a/tests/gone.test.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-expect(1).toBe(1);",
      'diff --git "a/tests/t\\tab.test.ts" "b/tests/t\\tab.test.ts"',
      "Binary files a/tests/t\ttab.test.ts and \"b/tests/t\\tab.test.ts\" differ",
      "diff --git a/tests/a.test.ts b/tests/a.test.ts",
      "--- a/tests/a.test.ts",
      "+++ b/tests/a.test.ts",
      "@@ -9,0 +10 @@",
      "+  expect(2).toBe(2);",
      "\\ No newline at end of file",
    ].join("\n");
    const lines = parseDiffLines(text);
    expect(lines.get("tests/a.test.ts")).toEqual({ added: ['it.skip("x", () => {', "  expect(2).toBe(2);"], removed: ['it("x", () => {'] });
    expect(lines.get("tests/sum spec.test.ts")).toEqual({ added: [], removed: ["-- a dashed line removed"] });
    expect(lines.get("tests/gone.test.ts")).toEqual({ added: [], removed: ["expect(1).toBe(1);"] });
    expect(lines.get("tests/t\tab.test.ts")?.binary).toBe(true);
  });
});
