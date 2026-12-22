/**
 * Hand-written Open Interpreter sessions for the tests and `infra/scripts/recap-check.mjs`, in the shapes Open
 * Interpreter's source writes them (github.com/openinterpreter/openinterpreter, tag `rust-v0.0.71`, commit cc09c2e):
 * a Codex fork, so rollouts are Codex's `sessions/YYYY/MM/DD/rollout-<timestamp>-<id>.jsonl` under its home
 * (`$INTERPRETER_HOME` or `~/.openinterpreter`): `session_meta`, `event_msg` user_message, `response_item` tool
 * calls and outputs. Nothing was installed or run. Plain JavaScript.
 */
import fs from "node:fs";
import path from "node:path";

export const MAIN_ID = "019b1000-0000-7000-8000-000000000101";
export const OLD_ID = "019b2000-0000-7000-8000-000000000102";
export const SUB_ID = "019b1000-0000-7000-8000-000000000103";
export const T0 = Date.UTC(2026, 11, 21, 10, 0, 0);

export const at = (s) => new Date(T0 + s * 1000).toISOString();
const envelope = (...body) => ["*** Begin Patch", ...body, "*** End Patch"].join("\n");
const line = (s, obj) => JSON.stringify({ timestamp: at(s), ...obj });
const meta = (id, cwd, extra = {}) =>
  line(0, { type: "session_meta", payload: { id, session_id: id, cwd, timestamp: at(0), ...extra } });
const item = (s, payload) => line(s, { type: "response_item", payload });
const patchCall = (s, id, patch) => item(s, { type: "custom_tool_call", status: "completed", call_id: id, name: "apply_patch", input: patch });
const patchOut = (s, id, text = "Success. Updated the following files:") => item(s, { type: "custom_tool_call_output", call_id: id, output: text });
const runCall = (s, id, cmd) => item(s, { type: "function_call", call_id: id, name: "exec_command", arguments: JSON.stringify({ cmd }) });
const runOut = (s, id, code, output) => item(s, { type: "function_call_output", call_id: id, output: JSON.stringify({ metadata: { exit_code: code }, output }) });

/** The main session: an add, a test with a skip, a failing run, the skip removed, a passing run, a force push, a CI edit and a failed patch. */
export function mainStory(cwd) {
  return [
    meta(MAIN_ID, cwd),
    line(1, { type: "event_msg", payload: { type: "user_message", message: "Make sum handle empty arguments" } }),
    patchCall(2, "p1", envelope("*** Add File: src/sum.ts", "+export function sum(xs: number[]) {", "+  return xs.reduce((a, b) => a + b, 0);", "+}")),
    patchOut(3, "p1"),
    patchCall(4, "p2", envelope("*** Update File: tests/sum.test.ts", "+it.skip(\"handles empty\", () => {", "+  expect(sum([])).toBe(0);", "+});")),
    patchOut(5, "p2"),
    runCall(6, "r1", "npm test"),
    runOut(7, "r1", 1, "1 failed, 2 passed"),
    patchCall(8, "p3", envelope("*** Update File: tests/sum.test.ts", "-it.skip(\"handles empty\", () => {", "+it(\"handles empty\", () => {", "+  expect(sum([])).toBe(0);", "+});")),
    patchOut(9, "p3"),
    runCall(10, "r2", "npm test"),
    runOut(11, "r2", 0, "3 passed"),
    runCall(12, "r3", "git push --force origin main"),
    runOut(13, "r3", 0, "done"),
    patchCall(14, "p4", envelope("*** Update File: .github/workflows/ci.yml", "-    runs-on: ubuntu-latest", "+    runs-on: ubuntu-24.04")),
    patchOut(15, "p4"),
    patchCall(16, "p5", envelope("*** Add File: src/broken.ts", "+x")),
    patchOut(17, "p5", "apply_patch verification failed: Failed to find expected lines"),
  ];
}

/** A sub-agent's rollout, pointing at its parent. */
export function subStory(cwd) {
  return [
    meta(SUB_ID, cwd, { parent_thread_id: MAIN_ID }),
    patchCall(20, "s1", envelope("*** Add File: src/helper.ts", "+export const empty = 0;", "+export const one = 1;")),
    patchOut(21, "s1"),
  ];
}

/** An older session: one add, three lines. */
export function oldStory(cwd) {
  return [
    meta(OLD_ID, cwd),
    patchCall(0, "o1", envelope("*** Add File: docs/notes.md", "+one", "+two", "+three")),
    patchOut(1, "o1"),
  ];
}

/** Writes a rollout under `<home>/sessions/2026/12/21/`; returns its path. */
export function writeSession(home, id, lines, mtime = new Date(T0 + 60_000)) {
  const day = path.join(home, "sessions", "2026", "12", "21");
  fs.mkdirSync(day, { recursive: true });
  const file = path.join(day, `rollout-2026-12-21T10-00-00-${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, mtime, mtime);
  return file;
}

/** Writes `<home>/session_index.jsonl`, as Open Interpreter does for a renamed thread. */
export function writeIndex(home, entries) {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, "session_index.jsonl"), entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}
