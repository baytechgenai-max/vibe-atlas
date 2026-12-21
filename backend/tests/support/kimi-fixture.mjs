/**
 * Hand-written Kimi CLI sessions for the tests and `infra/scripts/recap-check.mjs`, in the shapes Kimi CLI's source
 * writes them (github.com/MoonshotAI/kimi-cli, tag 1.52.0, commit 9ab1286): a `wire.jsonl` whose first line is
 * `{ type: "metadata", protocol_version }` and then `{ timestamp: <Unix seconds>, message: { type, payload } }` per
 * merged wire message (`TurnBegin`, `StepBegin`, `ContentPart`, `ToolCall`, `ToolResult`, `StepRetry`,
 * `SubagentEvent`, `SteerInput`, `StatusUpdate`), under `<share>/sessions/<MD5 of the folder>/<session id>/` with
 * its `state.json` and sub-agents' logs under `subagents/<agent id>/`, and `<share>/kimi.json` naming the folder.
 * Results as the tools return them: `Shell`'s "Command executed successfully." / "Command failed with exit code: N." /
 * "Command killed by timeout (Ns)", the rejection message, `diff` display blocks (changed lines with context).
 * Nothing was installed or run. Plain JavaScript.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const MAIN_ID = "6a1f3c2e-4b5d-4e6f-8a9b-0c1d2e3f4a01";
export const OLD_ID = "0e1d2c3b-0000-4000-8000-000000000002";
export const FORK_ID = "f0f0f0f0-0000-4000-8000-000000000003";
export const FG_AGENT = "a1b2c3d4";
export const BG_AGENT = "b9c8d7e6";

/** 2026-12-20 10:mm:ss UTC, in Unix seconds as Kimi CLI writes `timestamp` (`time.time()`). */
export const ts = (m, s = 0) => Date.UTC(2026, 11, 20, 10, m, s) / 1000 + 0.25;

/** Kimi CLI's sessions folder name for a work folder: the hex MD5 of its path. */
export const folderName = (dir) => createHash("md5").update(dir, "utf8").digest("hex");

const msg = (type, payload) => ({ type, payload });
const rec = (at, type, payload) => ({ timestamp: at, message: msg(type, payload) });
const call = (at, id, name, args) => rec(at, "ToolCall", { type: "function", id, function: { name, arguments: JSON.stringify(args) }, extras: null });
const ok = (message, output = "", display = []) => ({ is_error: false, output, message, display, extras: null });
const err = (message, brief, output = "") => ({ is_error: true, output, message, display: [{ type: "brief", text: brief }], extras: null });
const result = (at, id, value) => rec(at, "ToolResult", { tool_call_id: id, return_value: value });
/** A `diff` display block: changed lines with context before and after, as utils/diff.py groups them. */
const diff = (file, before, removed, added, after = []) => ({
  type: "diff",
  path: file,
  old_text: [...before, ...removed, ...after].join("\n"),
  new_text: [...before, ...added, ...after].join("\n"),
  old_start: 1,
  new_start: 1,
  is_summary: false,
});
/** A sub-agent's message as its parent's log carries it. */
const sub = (at, agentId, parent, event) => rec(at, "SubagentEvent", { parent_tool_call_id: parent, agent_id: agentId, subagent_type: "explore", event });

export const METADATA = { type: "metadata", protocol_version: "1.10" };

/** The main session: reads, edits, test runs that fail then pass, a foreground sub-agent, a retried step and the rest. */
export function mainStory(root) {
  const j = (...p) => path.join(root, ...p);
  const sum = j("src", "sum.ts");
  return [
    METADATA,
    rec(ts(0), "TurnBegin", { user_input: "Fix the rounding in sum() and run the tests" }),
    rec(ts(0, 1), "StepBegin", { n: 1 }),
    rec(ts(0, 2), "ContentPart", { type: "think", think: "Look at sum first.", encrypted: null }),
    call(ts(0, 5), "call_r1", "ReadFile", { path: "src/sum.ts" }),
    result(ts(0, 6), "call_r1", ok("1 lines read from file starting from line 1.", "     1\texport const sum = (a, b) => a + b;\n")),
    call(ts(0, 10), "call_g1", "Glob", { pattern: "**/*.ts" }),
    call(ts(0, 10), "call_g2", "Grep", { pattern: "sum", path: "src" }),
    result(ts(0, 11), "call_g1", ok("Found 2 matches for pattern `**/*.ts`.", "src/sum.ts\ntests/sum.test.ts")),
    result(ts(0, 12), "call_g2", ok("", "src/sum.ts")),
    rec(ts(0, 13), "StatusUpdate", { context_usage: 0.02, context_tokens: 2000, max_context_tokens: 262144, token_usage: null, message_id: null, plan_mode: null, mcp_status: null }),
    rec(ts(1), "StepBegin", { n: 2 }),
    call(ts(1), "call_e1", "StrReplaceFile", { path: sum, edit: { old: "export const sum = (a, b) => a + b;", new: "export const sum = (a, b) =>\n  Math.round((a + b) * 100) / 100;", replace_all: false } }),
    result(ts(1, 2), "call_e1", ok("File successfully edited. Applied 1 edit(s) with 1 total replacement(s).", "", [diff(sum, ["// sum"], ["export const sum = (a, b) => a + b;"], ["export const sum = (a, b) =>", "  Math.round((a + b) * 100) / 100;"], ["", "export default sum;"])])),
    call(ts(2), "call_s1", "Shell", { command: "npm test", timeout: 60 }),
    result(ts(2, 30), "call_s1", err("Command failed with exit code: 1.", "Failed with exit code: 1\nTests:       1 failed, 4 passed, 5 total", "FAIL tests/sum.test.ts\n  x adds floats\n\nTests:       1 failed, 4 passed, 5 total\n")),
    call(ts(3), "call_w1", "WriteFile", { path: "docs/sum.md", content: "# sum\n\nRounds to cents.\n", mode: "overwrite" }),
    result(ts(3, 1), "call_w1", ok("File successfully overwritten. Current size: 24 bytes.", "", [diff(j("docs", "sum.md"), [], [], ["# sum", "", "Rounds to cents."])])),
    call(ts(4), "call_e2", "StrReplaceFile", { path: j("tests", "sum.test.ts"), edit: [{ old: 'it("adds floats", () => {', new: 'it.skip("adds floats", () => {', replace_all: false }] }),
    result(ts(4, 1), "call_e2", ok("File successfully edited. Applied 1 edit(s) with 1 total replacement(s).", "", [diff(j("tests", "sum.test.ts"), ['describe("sum", () => {'], ['  it("adds floats", () => {'], ['  it.skip("adds floats", () => {'], ["    expect(sum(0.1, 0.2)).toBe(0.3);"])])),
    call(ts(4, 30), "call_e3", "StrReplaceFile", { path: j("src", "missing.ts"), edit: { old: "a", new: "b" } }),
    result(ts(4, 31), "call_e3", err("`" + j("src", "missing.ts") + "` does not exist.", "File not found")),
    // A foreground sub-agent's messages, forwarded into this log.
    call(ts(5, 25), "call_a1", "Agent", { description: "Look at the other helpers", prompt: "Look at the other helpers", subagent_type: "explore" }),
    sub(ts(5, 30), FG_AGENT, "call_a1", msg("TurnBegin", { user_input: "Look at the other helpers" })),
    sub(ts(5, 31), FG_AGENT, "call_a1", msg("ToolCall", { type: "function", id: "call_r1", function: { name: "ReadFile", arguments: JSON.stringify({ path: j("src", "other.ts") }) }, extras: null })),
    sub(ts(5, 32), FG_AGENT, "call_a1", msg("ToolResult", { tool_call_id: "call_r1", return_value: ok("1 lines read.", "     1\texport const other = 1;\n") })),
    sub(ts(5, 33), FG_AGENT, "call_a1", msg("ToolCall", { type: "function", id: "call_s1", function: { name: "Shell", arguments: JSON.stringify({ command: "npm test -- other", timeout: 60 }) }, extras: null })),
    sub(ts(5, 40), FG_AGENT, "call_a1", msg("ToolResult", { tool_call_id: "call_s1", return_value: ok("Command executed successfully.", "Tests:       2 passed, 2 total\n") })),
    sub(ts(5, 41), FG_AGENT, "call_a1", msg("TurnEnd", {})),
    result(ts(5, 42), "call_a1", ok("", "The other helpers look fine.")),
    call(ts(6), "call_s2", "Shell", { command: "npm test", timeout: 60 }),
    result(ts(6, 20), "call_s2", ok("Command executed successfully.", "PASS tests/sum.test.ts\n\nTests:       1 skipped, 4 passed, 5 total\n")),
    // Two changes in one block, with a context line between them.
    call(ts(7), "call_e4", "StrReplaceFile", { path: sum, edit: [{ old: "100) / 100;", new: "100) / 100; // cents" }, { old: "export default sum;", new: "export default sum; // end" }] }),
    result(ts(7, 1), "call_e4", ok("File successfully edited. Applied 2 edit(s) with 2 total replacement(s).", "", [diff(sum, ["export const sum = (a, b) =>"], ["  Math.round((a + b) * 100) / 100;", "", "export default sum;"], ["  Math.round((a + b) * 100) / 100; // cents", "", "export default sum; // end"])])),
    call(ts(8), "call_w2", "WriteFile", { path: j(".github", "workflows", "ci.yml"), content: "on: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n", mode: "overwrite" }),
    result(ts(8, 1), "call_w2", ok("File successfully overwritten. Current size: 50 bytes.", "", [diff(j(".github", "workflows", "ci.yml"), [], ["on: [push]"], ["on: push", "jobs:", "  test:", "    runs-on: ubuntu-latest"])])),
    call(ts(9), "call_s3", "Shell", { command: "git push --force origin fix", timeout: 60 }),
    result(ts(9, 4), "call_s3", ok("Command executed successfully.", "")),
    call(ts(10), "call_s4", "Shell", { command: "npm run dev", timeout: 60, run_in_background: true, description: "dev server" }),
    result(ts(10, 1), "call_s4", ok("Background task started.", "task_id: b1234567", [{ type: "brief", text: "Started b1234567" }])),
    // Declined by the person: never ran.
    call(ts(11), "call_s5", "Shell", { command: "rm -rf build", timeout: 60 }),
    result(ts(11, 5), "call_s5", err("The tool call is rejected by the user. Stop what you are doing and wait for the user to tell you how to proceed.", "Rejected by user")),
    call(ts(12), "call_s6", "Shell", { command: "sleep 999", timeout: 30 }),
    result(ts(12, 30), "call_s6", err("Command killed by timeout (30s)", "Killed by timeout (30s)")),
    // A step the model tried again: the call it streamed before the error never ran.
    rec(ts(13), "StepBegin", { n: 9 }),
    call(ts(13, 1), "call_x1", "Shell", { command: "npm run build", timeout: 60 }),
    rec(ts(13, 2), "StepRetry", { n: 9, next_attempt: 2, max_attempts: 3, wait_s: 1, error_type: "APIConnectionError", status_code: null }),
    rec(ts(13, 5), "SteerInput", { user_input: [{ type: "text", text: "also show the map" }] }),
    call(ts(14), "call_m1", "show_atlas", {}),
    result(ts(14, 1), "call_m1", ok("", [{ type: "text", text: "Opened the map." }])),
    // The session ended while this ran.
    call(ts(15), "call_s7", "Shell", { command: "npm run lint", timeout: 60 }),
  ];
}

/** The foreground sub-agent's own log (also in the parent's log: not read twice). */
export function foregroundStory(root) {
  return [
    METADATA,
    rec(ts(5, 30), "TurnBegin", { user_input: "Look at the other helpers" }),
    call(ts(5, 31), "call_r1", "ReadFile", { path: path.join(root, "src", "other.ts") }),
    result(ts(5, 32), "call_r1", ok("1 lines read.")),
  ];
}

/** A background sub-agent's log: only in `subagents/<id>/wire.jsonl`. */
export function backgroundStory(root) {
  return [
    METADATA,
    rec(ts(6, 30), "TurnBegin", { user_input: "Run the helper tests" }),
    call(ts(6, 31), "call_s1", "Shell", { command: "npm test -- helpers", timeout: 60 }),
    result(ts(6, 40), "call_s1", ok("Command executed successfully.", "Tests:       3 passed, 3 total\n")),
  ];
}

/** A session from the first wire logs (0.59): no metadata line, no diff blocks in results. */
export function oldStory(root) {
  return [
    rec(ts(0), "TurnBegin", { user_input: "Add a README" }),
    call(ts(0, 10), "old_w1", "WriteFile", { path: path.join(root, "README.md"), content: "# app\n\nRun it.\n" }),
    result(ts(0, 11), "old_w1", ok("File successfully overwritten. Current size: 15 bytes.")),
  ];
}

/** A session made by /fork: its first turn copied from the main one (times kept), then its own. */
export function forkStory(root) {
  return [
    METADATA,
    rec(ts(0), "TurnBegin", { user_input: "Fix the rounding in sum() and run the tests" }),
    call(ts(0, 5), "call_f1", "WriteFile", { path: path.join(root, "src", "forked.ts"), content: "x\n" }),
    result(ts(0, 6), "call_f1", ok("File successfully overwritten. Current size: 2 bytes.")),
    rec(ts(0, 7), "TurnEnd", {}),
    rec(ts(20), "TurnBegin", { user_input: "Now look at the docs" }),
    call(ts(20, 5), "call_f2", "ReadFile", { path: "docs/sum.md" }),
    result(ts(20, 6), "call_f2", ok("3 lines read.")),
  ];
}

const lines = (records) => records.map((r) => JSON.stringify(r)).join("\n") + "\n";

/**
 * Writes a session under `<share>/sessions/<MD5 of root>/<id>/` (wire.jsonl, context.jsonl, state.json, sub-agents'
 * logs) and names `root` in `<share>/kimi.json`; returns the wire.jsonl path.
 */
export function writeKimiSession(share, root, id, records, { state, subagents = {} } = {}) {
  const dir = path.join(share, "sessions", folderName(root), id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "wire.jsonl");
  fs.writeFileSync(file, lines(records));
  fs.writeFileSync(path.join(dir, "context.jsonl"), JSON.stringify({ role: "_system_prompt", content: "You are Kimi." }) + "\n");
  if (state) fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ version: 1, approval: { yolo: false, afk: false, auto_approve_actions: [] }, additional_dirs: [], custom_title: null, title_generated: false, title_generate_attempts: 0, plan_mode: false, wire_mtime: null, archived: false, todos: [], ...state }, null, 2));
  for (const [agentId, records] of Object.entries(subagents)) {
    const folder = path.join(dir, "subagents", agentId);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "wire.jsonl"), lines(records));
    fs.writeFileSync(path.join(folder, "meta.json"), JSON.stringify({ agent_id: agentId, subagent_type: "explore", status: "completed" }));
  }
  const meta = path.join(share, "kimi.json");
  const data = fs.existsSync(meta) ? JSON.parse(fs.readFileSync(meta, "utf8")) : { work_dirs: [] };
  if (!data.work_dirs.some((w) => w.path === root)) data.work_dirs.push({ path: root, kaos: "local", last_session_id: id });
  fs.writeFileSync(meta, JSON.stringify(data, null, 2));
  return file;
}
