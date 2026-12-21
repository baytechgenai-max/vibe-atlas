/**
 * Hand-written Qwen Code sessions for the tests and `infra/scripts/recap-check.mjs`, in the shapes Qwen Code's source
 * writes them (github.com/QwenLM/qwen-code, tag v0.30.9): `ChatRecordingService` records (`{ uuid, parentUuid,
 * sessionId, timestamp, type, cwd, version, message?, toolCallResult?, systemPayload? }`, one per line) under
 * `<qwen>/projects/<project>/chats/<session id>.jsonl`, sub-agents' transcripts under `subagents/<session id>/`, a
 * `resultDisplay` over 8 KB in Qwen Code's `$qwenDisplayEnvelope` (raw DEFLATE, base64), and the older format (Gemini
 * CLI's one JSON object with `qwen` messages) under `<qwen>/tmp/<SHA-256 of the folder>/chats/`. Nothing was
 * installed or run. Plain JavaScript.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { deflateRawSync } from "node:zlib";

export const MAIN_ID = "5f0c2a1e-7b3d-4c21-9a0e-0c1f5d2f7a01";
export const OLD_ID = "0e1d2c3b-0000-4000-8000-000000000002";
export const LEGACY_ID = "aaaabbbb-0000-4000-8000-000000000003";

/** 2026-12-20 10:mm:ss UTC, as Qwen Code writes it. */
export const iso = (m, s = 0) => new Date(Date.UTC(2026, 11, 20, 10, m, s)).toISOString();

/** Qwen Code's project folder name: every character that is not a letter or digit as `-` (lower-cased first on Windows). */
export const projectName = (dir) => (process.platform === "win32" ? dir.toLowerCase() : dir).replace(/[^a-zA-Z0-9]/g, "-");

/** A display stored as Qwen Code stores one over 8 KB. */
export const envelope = (display) => ({ $qwenDisplayEnvelope: 1, enc: "deflate", data: deflateRawSync(Buffer.from(JSON.stringify(display))).toString("base64") });

/** A unified diff of one hunk, as Qwen Code's createPatch writes it. */
const diff = (name, removed, added) =>
  [`Index: ${name}`, "===================================================================", `--- ${name}\tOriginal`, `+++ ${name}\tWritten`, `@@ -1,${removed.length} +1,${added.length} @@`, ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`), ""].join("\n");

const shellText = (dir, output, code) => [`Directory: ${dir}`, `Output (stdout and stderr combined): ${output || "(empty)"}`, "Execution Error: (none)", `Exit Code: ${code}`, "Signal: (none)", "Process Group PGID: 4242"].join("\n");
const shellDisplay = (dir, output, code, outcome = code === 0 ? "completed" : "failed") => ({
  type: "shell_result",
  version: 1,
  text: code === 0 ? output : `Command exited with code: ${code}`,
  output,
  directory: dir,
  exitCode: code,
  signal: null,
  pid: 4242,
  error: null,
  outcome,
  notices: [],
  truncated: false,
  outputFiles: [],
});

/**
 * Builds records with `uuid` / `parentUuid` chained in order. `rec(type, at, fields)`.
 */
function recorder(sessionId, cwd, extra = {}) {
  let last = null;
  let n = 0;
  const out = [];
  const rec = (type, at, fields = {}) => {
    const uuid = `${sessionId.slice(0, 8)}-r${String(++n).padStart(3, "0")}`;
    out.push({ uuid, parentUuid: last, sessionId, timestamp: at, type, cwd, version: "0.30.9", gitBranch: "main", ...extra, ...fields });
    last = uuid;
  };
  const call = (at, calls) => rec("assistant", at, { model: "qwen3-coder-plus", message: { role: "model", parts: calls.map(([id, name, args]) => ({ functionCall: { id, name, args } })) } });
  const result = (at, id, name, { output, error, status, display } = {}) =>
    rec("tool_result", at, {
      message: { role: "user", parts: [{ functionResponse: { id, name, response: error !== undefined ? { error } : { output: output ?? "" } } }] },
      toolCallResult: { callId: id, status: status ?? (error !== undefined ? "error" : "success"), ...(display !== undefined ? { resultDisplay: display } : {}), executionStatus: "completed" },
    });
  const prompt = (at, text, fields = {}) => rec("user", at, { message: { role: "user", parts: [{ text }] }, systemPayload: { displayText: text, hookContext: "" }, ...fields });
  return { out, rec, call, result, prompt };
}

/** The main session: reads, edits (one in an envelope), test runs that fail then pass, and the rest. */
export function mainStory(root) {
  const j = (...p) => path.join(root, ...p);
  const { out, rec, call, result, prompt } = recorder(MAIN_ID, root);
  rec("system", iso(0), { subtype: "session_model", systemPayload: { model: "qwen3-coder-plus" } });
  prompt(iso(0), "Fix the rounding in sum() and run the tests");
  call(iso(0, 5), [["call_r1", "read_file", { file_path: j("src", "sum.ts") }]]);
  result(iso(0, 6), "call_r1", "read_file", { output: "export const sum = (a, b) => a + b;\n" });
  call(iso(0, 10), [
    ["call_g1", "grep_search", { pattern: "sum", path: j("src") }],
    ["call_g2", "glob", { pattern: "**/*.ts" }],
    ["call_l1", "list_directory", { path: j("tests") }],
  ]);
  result(iso(0, 11), "call_g1", "grep_search", { output: "Found 1 match" });
  result(iso(0, 11), "call_g2", "glob", { output: "Found 2 files" });
  result(iso(0, 12), "call_l1", "list_directory", { output: "sum.test.ts" });
  call(iso(1), [["call_e1", "edit", { file_path: j("src", "sum.ts"), old_string: "export const sum = (a, b) => a + b;", new_string: "export const sum = (a, b) =>\n  Math.round((a + b) * 100) / 100;" }]]);
  result(iso(1, 2), "call_e1", "edit", {
    output: `The file: ${j("src", "sum.ts")} has been updated.`,
    display: { fileDiff: diff("sum.ts", ["export const sum = (a, b) => a + b;"], ["export const sum = (a, b) =>", "  Math.round((a + b) * 100) / 100;"]), fileName: "sum.ts", filePath: j("src", "sum.ts"), originalContent: "export const sum = (a, b) => a + b;\n", newContent: "export const sum = (a, b) =>\n  Math.round((a + b) * 100) / 100;\n" },
  });
  call(iso(2), [["call_s1", "run_shell_command", { command: "npm test", is_background: false }]]);
  const failOut = "FAIL tests/sum.test.ts\n  x adds floats\n\nTests:       1 failed, 4 passed, 5 total";
  result(iso(2, 30), "call_s1", "run_shell_command", { error: shellText(root, failOut, 1), status: "error", display: shellDisplay(root, failOut, 1) });
  call(iso(3), [["call_w1", "write_file", { file_path: j("docs", "sum.md"), content: "# sum\n\nRounds to cents.\n" }]]);
  result(iso(3, 1), "call_w1", "write_file", {
    output: `Successfully created and wrote to new file: ${j("docs", "sum.md")}.`,
    display: { fileDiff: diff("sum.md", [], ["# sum", "", "Rounds to cents."]).replace("@@ -1,0 +1,3 @@", "@@ -0,0 +1,3 @@"), fileName: "sum.md", filePath: j("docs", "sum.md"), originalContent: "", newContent: "# sum\n\nRounds to cents.\n" },
  });
  // A test skipped; its display stored in an envelope, as Qwen Code stores a large one.
  call(iso(4), [["call_e2", "edit", { file_path: j("tests", "sum.test.ts"), old_string: "it(\"adds floats\", () => {", new_string: "it.skip(\"adds floats\", () => {" }]]);
  result(iso(4, 1), "call_e2", "edit", {
    output: `The file: ${j("tests", "sum.test.ts")} has been updated.`,
    display: envelope({ fileDiff: diff("sum.test.ts", ['it("adds floats", () => {'], ['it.skip("adds floats", () => {']), fileName: "sum.test.ts", filePath: j("tests", "sum.test.ts"), originalContent: "x".repeat(9000), newContent: "y".repeat(9000) }),
  });
  call(iso(4, 30), [["call_e3", "edit", { file_path: j("src", "missing.ts"), old_string: "a", new_string: "b" }]]);
  result(iso(4, 31), "call_e3", "edit", { error: "Failed to edit, could not find the string to replace." });
  call(iso(5), [["call_s2", "run_shell_command", { command: "npm test", is_background: false }]]);
  const passOut = "PASS tests/sum.test.ts\n\nTests:       1 skipped, 4 passed, 5 total";
  result(iso(5, 20), "call_s2", "run_shell_command", { output: shellText(root, passOut, 0), display: shellDisplay(root, passOut, 0) });
  call(iso(6), [["call_e4", "edit", { file_path: j("src", "sum.ts"), old_string: "100) / 100;", new_string: "100) / 100; // cents" }]]);
  result(iso(6, 1), "call_e4", "edit", { output: `The file: ${j("src", "sum.ts")} has been updated.`, display: { fileDiff: diff("sum.ts", ["  Math.round((a + b) * 100) / 100;"], ["  Math.round((a + b) * 100) / 100; // cents"]), fileName: "sum.ts", filePath: j("src", "sum.ts"), originalContent: "", newContent: "" } });
  call(iso(7), [["call_w2", "write_file", { file_path: j(".github", "workflows", "ci.yml"), content: "on: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n" }]]);
  result(iso(7, 1), "call_w2", "write_file", { output: `Successfully overwrote file: ${j(".github", "workflows", "ci.yml")}.`, display: { fileDiff: diff("ci.yml", ["on: [push]"], ["on: push", "jobs:", "  test:", "    runs-on: ubuntu-latest"]), fileName: "ci.yml", filePath: j(".github", "workflows", "ci.yml"), originalContent: "on: [push]\n", newContent: "" } });
  call(iso(8), [["call_s3", "run_shell_command", { command: "git push --force origin fix", is_background: false }]]);
  result(iso(8, 4), "call_s3", "run_shell_command", { output: shellText(root, "", 0), display: shellDisplay(root, "", 0) });
  call(iso(9), [["call_s4", "run_shell_command", { command: "npm run dev", is_background: true }]]);
  result(iso(9, 1), "call_s4", "run_shell_command", { output: "Background command started. PID: 5151" });
  // Declined by the person: never ran.
  call(iso(10), [["call_s5", "run_shell_command", { command: "rm -rf build", is_background: false }]]);
  result(iso(10, 5), "call_s5", "run_shell_command", { error: "[Operation Cancelled] Reason: User did not allow tool call", status: "cancelled" });
  call(iso(11), [["call_s6", "run_shell_command", { command: "sleep 999", is_background: false }]]);
  result(iso(11, 30), "call_s6", "run_shell_command", { error: "Command timed out", status: "error", display: { ...shellDisplay(root, "", null, "timed_out"), exitCode: null, error: "Command timed out after 30000ms" } });
  // Copied from another session by /branch: it ran there.
  rec("assistant", iso(11, 40), { forkedFrom: { sessionId: "ffff0000-0000-4000-8000-000000000000", messageUuid: "x" }, message: { role: "model", parts: [{ functionCall: { id: "call_f1", name: "write_file", args: { file_path: j("src", "forked.ts"), content: "x\n" } } }] } });
  // Not the person typing.
  rec("user", iso(11, 50), { subtype: "notification", provenance: "system", message: { role: "user", parts: [{ text: "Background task finished" }] }, systemPayload: { displayText: "Background task finished" } });
  rec("system", iso(11, 55), { subtype: "custom_title", systemPayload: { customTitle: "Fix sum rounding, add docs and CI", titleSource: "auto" } });
  // The session ended while this ran.
  call(iso(12), [["call_s7", "run_shell_command", { command: "npm run lint", is_background: false }]]);
  return out;
}

/** A background sub-agent's transcript (`isSidechain`): its results carry no display. */
export function subagentStory(root) {
  const { out, call, result, prompt } = recorder(MAIN_ID, root, { agentId: "explore-7f3c", agentName: "Explore", isSidechain: true });
  prompt(iso(5, 30), "Look at the other helpers");
  call(iso(5, 31), [["sub_r1", "read_file", { file_path: path.join(root, "src", "other.ts") }]]);
  result(iso(5, 32), "sub_r1", "read_file", { output: "export const other = 1;\n" });
  call(iso(5, 33), [["sub_s1", "run_shell_command", { command: "npm test -- other", is_background: false }]]);
  result(iso(5, 40), "sub_s1", "run_shell_command", { output: shellText(root, "Tests:       2 passed, 2 total", 0) });
  return out;
}

/** An older session (v0.4 to v0.30 shape), picked by --session. */
export function oldStory(root) {
  const { out, call, result, prompt } = recorder(OLD_ID, root);
  prompt(iso(0), "Add a README");
  call(iso(0, 10), [["old_w1", "write_file", { file_path: path.join(root, "README.md"), content: "# app\n" }]]);
  result(iso(0, 11), "old_w1", "write_file", { output: `Successfully created and wrote to new file: ${path.join(root, "README.md")}.` });
  return out;
}

/** A session written before v0.4.0: Gemini CLI's older format, model messages typed `qwen`. */
export function legacyStory(root) {
  return {
    sessionId: LEGACY_ID,
    projectHash: createHash("sha256").update(root).digest("hex"),
    startTime: "2025-10-01T08:00:00.000Z",
    lastUpdated: "2025-10-01T08:05:00.000Z",
    messages: [
      { id: "m1", timestamp: "2025-10-01T08:00:00.000Z", type: "user", content: "Rename the helper" },
      {
        id: "m2",
        timestamp: "2025-10-01T08:01:00.000Z",
        type: "qwen",
        content: "",
        toolCalls: [{ id: "edit-1", name: "edit", args: { file_path: path.join(root, "src", "helper.ts"), old_string: "helper", new_string: "sumHelper" }, status: "success", timestamp: "2025-10-01T08:01:05.000Z", result: [{ functionResponse: { id: "edit-1", name: "edit", response: { output: "The file has been updated." } } }] }],
      },
    ],
  };
}

const lines = (records) => records.map((r) => JSON.stringify(r)).join("\n") + "\n";

/** Writes a session (and its sub-agents) under `<qwenDir>/projects/<project>/`; returns the session file. */
export function writeQwenSession(qwenDir, root, id, records, subagents = []) {
  const project = path.join(qwenDir, "projects", projectName(root));
  fs.mkdirSync(path.join(project, "chats"), { recursive: true });
  const file = path.join(project, "chats", `${id}.jsonl`);
  fs.writeFileSync(file, lines(records));
  subagents.forEach((records, i) => {
    const folder = path.join(project, "subagents", id);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `agent-explore-${i + 1}.jsonl`), lines(records));
  });
  return file;
}

/** Writes an older (pre-v0.4.0) session under `<qwenDir>/tmp/<SHA-256 of the folder>/chats/`; returns the file. */
export function writeQwenLegacy(qwenDir, root, story) {
  const chats = path.join(qwenDir, "tmp", createHash("sha256").update(root).digest("hex"), "chats");
  fs.mkdirSync(chats, { recursive: true });
  const file = path.join(chats, `session-2025-10-01T08-00-${story.sessionId.slice(0, 8)}.json`);
  fs.writeFileSync(file, JSON.stringify(story, null, 2));
  return file;
}
