/**
 * Hand-written pi sessions for the tests and `infra/scripts/recap-check.mjs`, in the shapes pi's source writes them
 * (github.com/earendil-works/pi, tag v1.11.0, commit 968e938): JSONL, a `{ type: "session", version, id, timestamp,
 * cwd }` header, then tree entries with `id`, `parentId`, `timestamp` and `type`: `message` entries (system, user,
 * assistant with `toolCall` blocks, `toolResult`, `bashExecution`), `session_info` (`name`). Tool arguments, results
 * and `details` as the tools return them: `edit`'s `{ diff, patch }`, `write`'s "Successfully wrote to ...", `bash`'s
 * output with `Command exited with code N` / `Command timed out after N seconds` / `Command aborted` /
 * `Command terminated without an exit code` appended. Nothing was installed or run. Plain JavaScript.
 */
import fs from "node:fs";
import path from "node:path";

export const MAIN_ID = "6a1f3c2e-4b5d-4e6f-8a9b-0c1d2e3f4a01";
export const OLD_ID = "0e1d2c3b-0000-4000-8000-000000000002";
export const FORK_ID = "f0f0f0f0-0000-4000-8000-000000000003";

/** 2026-12-20 10:00:00 UTC in Unix ms. */
export const T0 = Date.UTC(2026, 11, 20, 10, 0, 0);
/** Unix ms at minute m, second s of the story's hour. */
export const ts = (m, s = 0) => T0 + m * 60_000 + s * 1000;
const iso = (ms) => new Date(ms).toISOString();

/** pi's sessions folder name for a working folder (`getDefaultSessionDirPath`). */
export const folderName = (dir) => `--${path.resolve(dir).replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;

let seq = 0;
const id = () => (++seq).toString(16).padStart(8, "0");

class Tree {
  constructor() {
    this.entries = [];
    this.leaf = null;
  }
  add(at, type, body) {
    const entry = { type, id: id(), parentId: this.leaf, timestamp: iso(at), ...body };
    this.entries.push(entry);
    this.leaf = entry.id;
    return entry.id;
  }
  /** An entry on the side: parented under `parent`, not on the main leaf. */
  branch(at, parent, type, body) {
    const entry = { type, id: id(), parentId: parent, timestamp: iso(at), ...body };
    this.entries.push(entry);
    return entry.id;
  }
}

function user(t, at, text) {
  return t.add(at, "message", { message: { role: "user", content: text, timestamp: at } });
}

function assistant(t, at, calls) {
  return t.add(at, "message", {
    message: {
      role: "assistant",
      content: [{ type: "text", text: "Working on it." }, ...calls.map((c) => ({ type: "toolCall", id: c.id, name: c.name, arguments: c.args }))],
      api: "anthropic-messages",
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: "toolUse",
      timestamp: at,
    },
  });
}

function result(t, at, callId, toolName, text, extra = {}) {
  return t.add(at, "message", {
    message: { role: "toolResult", toolCallId: callId, toolName, content: [{ type: "text", text }], isError: false, timestamp: at, ...extra },
  });
}

const ok = (extra = {}) => ({ isError: false, ...extra });
const err = (text, extra = {}) => ({ text, isError: true, extra });

/** The main session: reads, searches, edits, a write, failed and ok runs, a timeout, an abort, a signal kill, a `!` command, a /tree side branch, an edit outside the folder, an unanswered call. */
export function mainStory(root) {
  const j = (...p) => path.join(root, ...p);
  const sum = j("src", "sum.ts");
  seq = 0;
  const t = new Tree();
  const ids = {};
  ids.sys = t.add(ts(0), "message", { message: { role: "system", content: "", sections: { preamble: "You are an expert coding assistant..." }, timestamp: ts(0) } });
  ids.prompt = user(t, ts(0), "Fix the rounding in sum() and run the tests");
  // 1. read
  assistant(t, ts(0, 2), [{ id: "call_r1", name: "read", args: { path: "src/sum.ts" } }]);
  result(t, ts(0, 3), "call_r1", "read", "     1\texport const sum = (a, b) => a + b;\n");
  // 2-4. grep, find, ls
  assistant(t, ts(0, 5), [
    { id: "call_g1", name: "grep", args: { pattern: "sum", path: "src" } },
    { id: "call_g2", name: "find", args: { pattern: "**/*.ts" } },
    { id: "call_g3", name: "ls", args: { path: "." } },
  ]);
  result(t, ts(0, 6), "call_g1", "grep", "src/sum.ts:1: export const sum");
  result(t, ts(0, 6), "call_g2", "find", "src/sum.ts\ntests/sum.test.ts");
  result(t, ts(0, 7), "call_g3", "ls", "src/\ntests/");
  // 5. edit sum.ts (with pi's unified patch in details)
  assistant(t, ts(1), [{ id: "call_e1", name: "edit", args: { path: sum, edits: [{ oldText: "export const sum = (a, b) => a + b;", newText: "export const sum = (a, b) =>\n  Math.round((a + b) * 100) / 100;" }] } }]);
  result(t, ts(1, 2), "call_e1", "edit", "Successfully replaced 1 block(s) in src/sum.ts.", {
    details: {
      diff: "src/sum.ts\n1 -export const sum = (a, b) => a + b;\n1 +export const sum = (a, b) =>\n2 +  Math.round((a + b) * 100) / 100;",
      patch: "--- src/sum.ts\n+++ src/sum.ts\n@@ -1,1 +1,2 @@\n-export const sum = (a, b) => a + b;\n+export const sum = (a, b) =>\n+  Math.round((a + b) * 100) / 100;\n",
      firstChangedLine: 1,
    },
  });
  // 6. write tests/sum.test.ts (results do not say whether it is new)
  assistant(t, ts(2), [{ id: "call_w1", name: "write", args: { path: j("tests", "sum.test.ts"), content: 'import { sum } from "../src/sum";\n\nit("adds floats", () => {\n  expect(sum(0.1, 0.2)).toBe(0.3);\n});\n' } }]);
  result(t, ts(2, 1), "call_w1", "write", "Successfully wrote to tests/sum.test.ts");
  // 7. npm test: fails
  assistant(t, ts(3), [{ id: "call_b1", name: "bash", args: { command: "npm test", timeout: 60 } }]);
  result(t, ts(3, 30), "call_b1", "bash", "FAIL tests/sum.test.ts\n  x adds floats\n\nTests:       1 failed, 4 passed, 5 total\n\nCommand exited with code 1", ok({ isError: true, details: { exitCode: 1 } }));
  // 8. add .skip (patch adds a line with it.skip)
  assistant(t, ts(4), [{ id: "call_e2", name: "edit", args: { path: j("tests", "sum.test.ts"), edits: [{ oldText: 'it("adds floats", () => {', newText: 'it.skip("adds floats", () => {' }] } }]);
  result(t, ts(4, 1), "call_e2", "edit", "Successfully replaced 1 block(s) in tests/sum.test.ts.", {
    details: { diff: "", patch: "--- tests/sum.test.ts\n+++ tests/sum.test.ts\n@@ -3,1 +3,1 @@\n-it(\"adds floats\", () => {\n+it.skip(\"adds floats\", () => {\n" },
  });
  // 9. failed edit of a missing file
  assistant(t, ts(4, 30), [{ id: "call_e3", name: "edit", args: { path: j("src", "missing.ts"), oldText: "a", newText: "b" } }]);
  result(t, ts(4, 31), "call_e3", "edit", "Could not edit file: src/missing.ts. ENOENT: no such file or directory.", ok({ isError: true }));
  // 10. npm test: passes, one skipped
  assistant(t, ts(5), [{ id: "call_b2", name: "bash", args: { command: "npm test", timeout: 60 } }]);
  result(t, ts(5, 20), "call_b2", "bash", "PASS tests/sum.test.ts\n\nTests:       1 skipped, 4 passed, 5 total");
  // 11. force push; 12. rm -rf
  assistant(t, ts(6), [{ id: "call_b3", name: "bash", args: { command: "git push --force origin fix" } }]);
  result(t, ts(6, 4), "call_b3", "bash", "");
  assistant(t, ts(6, 5), [{ id: "call_b4", name: "bash", args: { command: "rm -rf build" } }]);
  result(t, ts(6, 6), "call_b4", "bash", "");
  // 13. rewrite CI
  assistant(t, ts(7), [{ id: "call_w2", name: "write", args: { path: j(".github", "workflows", "ci.yml"), content: "on: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n" } }]);
  result(t, ts(7, 1), "call_w2", "write", "Successfully wrote to .github/workflows/ci.yml");
  // 14. legacy edit args (oldText / newText at the top, no patch in the result)
  assistant(t, ts(8), [{ id: "call_e4", name: "edit", args: { path: sum, oldText: "100) / 100;", newText: "100) / 100; // cents" } }]);
  result(t, ts(8, 1), "call_e4", "edit", "Successfully replaced 1 block(s) in src/sum.ts.");
  // 15. timeout
  assistant(t, ts(9), [{ id: "call_b5", name: "bash", args: { command: "sleep 999", timeout: 30 } }]);
  result(t, ts(9, 30), "call_b5", "bash", "Command timed out after 30 seconds", ok({ isError: true }));
  // 16. aborted by the person
  assistant(t, ts(10), [{ id: "call_b6", name: "bash", args: { command: "npm run dev", timeout: 60 } }]);
  result(t, ts(10, 5), "call_b6", "bash", "starting...\n\nCommand aborted", ok({ isError: true }));
  // 17. killed by a signal
  assistant(t, ts(11), [{ id: "call_b7", name: "bash", args: { command: "kill -9 $$" } }]);
  result(t, ts(11, 1), "call_b7", "bash", "Command terminated without an exit code", ok({ isError: true }));
  // 18. blocked by an extension's gate: never ran
  assistant(t, ts(12), [{ id: "call_b8", name: "bash", args: { command: "curl http://example.com" } }]);
  result(t, ts(12, 1), "call_b8", "bash", "Blocked by the permission gate", ok({ isError: true }));
  // 19. a direct `!` command the person ran
  t.add(ts(12, 10), "message", { message: { role: "bashExecution", command: "git status --short", output: " M src/sum.ts\n", exitCode: 0, cancelled: false, truncated: false, timestamp: ts(12, 10) } });
  // A /tree side branch (parented under the prompt, not on the leaf): it ran too, and counts.
  t.branch(ts(12, 20), ids.prompt, "message", {
    message: { role: "assistant", content: [{ type: "toolCall", id: "call_r2", name: "read", arguments: { path: "README.md" } }], timestamp: ts(12, 20) },
  });
  t.branch(ts(12, 21), ids.prompt, "message", {
    message: { role: "toolResult", toolCallId: "call_r2", toolName: "read", content: [{ type: "text", text: "# app" }], isError: false, timestamp: ts(12, 21) },
  });
  // 20. an edit outside the project folder
  assistant(t, ts(13), [{ id: "call_e5", name: "edit", args: { path: path.join("..", "outside.txt"), edits: [{ oldText: "a", newText: "b" }] } }]);
  result(t, ts(13, 1), "call_e5", "edit", "Successfully replaced 1 block(s) in ../outside.txt.", {
    details: { diff: "", patch: "--- ../outside.txt\n+++ ../outside.txt\n@@ -1,1 +1,1 @@\n-a\n+b\n" },
  });
  // 21. the session's name
  t.add(ts(13, 5), "session_info", { name: "Handle empty arguments" });
  // 22. the session ended while this ran
  assistant(t, ts(14), [{ id: "call_b9", name: "bash", args: { command: "npm run lint", timeout: 60 } }]);
  return t.entries;
}

/** A session from the first version (no `version` in the header, linear): a write result with no details. */
export function oldStory(root) {
  seq = 0;
  const t = new Tree();
  t.add(ts(0), "message", { message: { role: "system", content: "", timestamp: ts(0) } });
  user(t, ts(0, 1), "Add a README");
  assistant(t, ts(0, 5), [{ id: "old_w1", name: "write", args: { path: path.join(root, "README.md"), content: "# app\n\nRun it.\n" } }]);
  result(t, ts(0, 6), "old_w1", "write", "Successfully wrote to README.md");
  return t.entries;
}

/** What `/fork` adds to the copied entries: its own turn. */
export function forkTail(root) {
  const t = new Tree();
  user(t, ts(20), "Now look at the docs");
  assistant(t, ts(20, 5), [{ id: "fork_r1", name: "read", args: { path: path.join(root, "README.md") } }]);
  result(t, ts(20, 6), "fork_r1", "read", "1\t# app");
  return t.entries;
}

const lines = (entries) => entries.map((e) => JSON.stringify(e)).join("\n") + "\n";

/** Writes a session under `<agentDir>/sessions/<encoded folder>/<timestamp>_<id>.jsonl`; returns the file path. */
export function writePiSession(agentDir, root, sessionId, entries, options = {}) {
  const dir = path.join(agentDir, "sessions", folderName(root));
  fs.mkdirSync(dir, { recursive: true });
  const header = { type: "session", ...(options.version === 0 ? {} : { version: options.version ?? 3 }), id: sessionId, timestamp: iso(options.created ?? ts(0)), cwd: options.cwd ?? root, ...(options.parentSession ? { parentSession: options.parentSession } : {}) };
  const file = path.join(dir, `${header.timestamp.replace(/[:.]/g, "-")}_${sessionId}.jsonl`);
  fs.writeFileSync(file, JSON.stringify(header) + "\n" + lines(entries));
  if (options.mtime) fs.utimesSync(file, new Date(options.mtime), new Date(options.mtime));
  return file;
}
