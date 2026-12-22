/**
 * Hand-written Mistral Vibe sessions for the tests and `infra/scripts/recap-check.mjs`, in the shapes Mistral Vibe's
 * source writes them (github.com/mistralai/mistral-vibe, tag v3.2.7, commit c3b1461): `<VIBE_HOME>/logs/session/
 * session_<YYYYMMDD_HHMMSS>_<session id's first 8>/` with `meta.json` (SessionMetadata: session_id, parent_session_id,
 * start_time, end_time, environment.working_directory, origin_directory, title, title_source, total_messages...) and
 * `messages.jsonl` (one LLMMessage per line: user / assistant with `tool_calls` [{ id, function: { name, arguments } }] /
 * tool with `tool_call_id`, `name`, `content` wrapped in `<tool_error>` or `<user_cancellation>` by TaggedText, and
 * `tool_result: { output, duration, cancelled }`). Results as the built-in tools return them: CapturedShellResult
 * (`exit_code`, `stdout`, `stderr`) and ExperimentalBashResult (`status`, `exit_code`, `output`). Nothing was installed
 * or run. Plain JavaScript.
 */
import fs from "node:fs";
import path from "node:path";

export const MAIN_ID = "7b2e4d1a-9c3f-4a5b-8d6e-1f2a3b4c5d01";
export const OLD_ID = "1a2b3c4d-0000-4000-8000-000000000002";

/** 2026-12-20 10:mm:ss UTC as ISO 8601, the way meta.json writes the session's span. */
export const iso = (m, s = 0) => new Date(Date.UTC(2026, 11, 20, 10, m, s)).toISOString();

let seq = 0;
const mid = () => `m${++seq}`;

/** A user message as LLMMessage dumps it: `content` is the prompt; `injected` messages are the CLI's own notes. */
export const user = (content, { injected = false } = {}) => ({
  role: "user",
  content,
  images: null,
  injected,
  reasoning_content: null,
  reasoning_payloads: null,
  reasoning_message_id: null,
  tool_calls: null,
  name: null,
  tool_call_id: null,
  tool_result: null,
  message_id: mid(),
  user_display_content: null,
  input_text: null,
  resources: null,
  manual_shell: null,
  context_boundary: null,
});

/** An assistant message with tool calls: `calls` is [[name, args]] (ids are `call_1`, `call_2`...). */
export function assistant(calls, content = "") {
  return {
    role: "assistant",
    content,
    images: null,
    injected: false,
    reasoning_content: null,
    reasoning_payloads: null,
    reasoning_message_id: null,
    tool_calls: calls.map(([name, args], index) => ({ id: `call_${++seq}`, index, function: { name, arguments: JSON.stringify(args) }, type: "function", presentation: null })),
    name: null,
    tool_call_id: null,
    tool_result: null,
    message_id: mid(),
    user_display_content: null,
    input_text: null,
    resources: null,
    manual_shell: null,
    context_boundary: null,
  };
}

/** The tool message answering the last call of an assistant message (`call_<n>`). */
export function tool(callId, name, content, output, { cancelled = false, duration = 0.5 } = {}) {
  return {
    role: "tool",
    content,
    images: null,
    injected: false,
    reasoning_content: null,
    reasoning_payloads: null,
    reasoning_message_id: null,
    tool_calls: null,
    name,
    tool_call_id: callId,
    tool_result: output === undefined ? null : { output, duration, cancelled, presentation: null },
    message_id: null,
    user_display_content: null,
    input_text: null,
    resources: null,
    manual_shell: null,
    context_boundary: null,
  };
}

const system = () => ({ role: "system", content: "You are Mistral Vibe.", images: null, injected: false, reasoning_content: null, reasoning_payloads: null, reasoning_message_id: null, tool_calls: null, name: null, tool_call_id: null, tool_result: null, message_id: mid(), user_display_content: null, input_text: null, resources: null, manual_shell: null, context_boundary: null });

const readResult = (file, content, lines) => ({ file_path: file, content, num_lines: lines, start_line: 1, requested_offset: null, requested_limit: 2000, total_lines: lines, was_truncated: false });
const editResult = (file, oldString, newString) => ({ file, message: `The file ${file} has been edited.`, old_string: oldString, new_string: newString });
const writeResult = (file, content) => ({ file_path: file, bytes_written: content.length, content });
/** CapturedShellResult: stdout and stderr as separate pipes, `exit_code` the code, `returncode` its deprecated alias. */
const captured = (command, exit_code, stdout, stderr = "") => ({ command, shell: "/bin/bash", exit_code, stdout, stderr, returncode: exit_code });
/** ExperimentalBashResult (the managed shell): one PTY output, `status`, `exit_code` null while unknown. */
const managed = (command, status, exit_code, output, extra = {}) => ({ command, session_id: "bash-1", status, exit_code, shell: "/bin/bash", background: false, output, next_cursor: output.length, truncated: false, output_path: "", returncode: exit_code ?? 0, ...extra });

/** The main session: reads, edits, test runs that fail then pass, a sub-agent task, a background run and the rest. */
export function mainStory(root) {
  const j = (...p) => path.join(root, ...p);
  const sum = j("src", "sum.ts");
  const sumBefore = "export const sum = (a, b) => a + b;";
  const sumAfter = "export const sum = (a, b) =>\n  Math.round((a + b) * 100) / 100;";
  const testBefore = '  it("adds floats", () => {';
  const testAfter = '  it.skip("adds floats", () => {';
  const msgs = [system(), user("Fix the rounding in sum() and run the tests")];

  let a = assistant([["read_file", { file_path: sum }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "read_file", "     1\texport const sum = (a, b) => a + b;\n", readResult(sum, "     1\texport const sum = (a, b) => a + b;\n", 1)));
  a = assistant([["grep", { pattern: "sum", path: "src" }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "grep", "src/sum.ts:1:export const sum = (a, b) => a + b;", { matches: "src/sum.ts:1:export const sum = (a, b) => a + b;", match_count: 1, pattern: "sum", was_truncated: false }));
  a = assistant([["edit", { file_path: sum, old_string: sumBefore, new_string: sumAfter, replace_all: false }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "edit", `The file ${sum} has been edited.`, editResult(sum, sumBefore, sumAfter)));
  a = assistant([["bash", { command: "npm test", timeout: 60 }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "bash", "<tool_error>Exit code 1\nFAIL tests/sum.test.ts\n  x adds floats\n\nTests:       1 failed, 4 passed, 5 total\n</tool_error>", captured("npm test", 1, "FAIL tests/sum.test.ts\n  x adds floats\n", "Tests:       1 failed, 4 passed, 5 total\n")));
  const doc = "# sum\n\nRounds to cents.\n";
  a = assistant([["write_file", { file_path: j("docs", "sum.md"), content: doc }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "write_file", `File written successfully to ${j("docs", "sum.md")}.`, writeResult(j("docs", "sum.md"), doc)));
  a = assistant([["edit", { file_path: j("tests", "sum.test.ts"), old_string: testBefore, new_string: testAfter, replace_all: false }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "edit", `The file ${j("tests", "sum.test.ts")} has been edited.`, editResult(j("tests", "sum.test.ts"), testBefore, testAfter)));
  // An edit that failed: Vibe wraps the error text in <tool_error>.
  a = assistant([["edit", { file_path: j("src", "missing.ts"), old_string: "a", new_string: "b", replace_all: false }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "edit", `<tool_error>File ${j("src", "missing.ts")} not found.</tool_error>`, undefined));
  // A sub-agent task: counted as a call; its own work is not in this log.
  a = assistant([["task", { task: "Look at the other helpers", agent: "explore" }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "task", "The other helpers look fine.", { response: "The other helpers look fine.", turns_used: 2, completed: true }));
  // An injected note is not the person's prompt.
  msgs.push(user("Note: the folder moved.", { injected: true }));
  a = assistant([["bash", { command: "npm test", timeout: 60 }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "bash", "PASS tests/sum.test.ts\n\nTests:       4 passed, 5 total\n", captured("npm test", 0, "PASS tests/sum.test.ts\n", "\nTests:       4 passed, 5 total\n")));
  // A later change to the same file, after the passing run.
  const cents = sumAfter.replace("100) / 100;", "100) / 100; // cents");
  a = assistant([["edit", { file_path: sum, old_string: sumAfter, new_string: cents, replace_all: false }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "edit", `The file ${sum} has been edited.`, editResult(sum, sumAfter, cents)));
  a = assistant([["bash", { command: "git push --force origin main", timeout: 60 }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "bash", "", captured("git push --force origin main", 0, "")));
  const ci = "on: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n";
  a = assistant([["write_file", { file_path: j(".github", "workflows", "ci.yml"), content: ci }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "write_file", `File written successfully to ${j(".github", "workflows", "ci.yml")}.`, writeResult(j(".github", "workflows", "ci.yml"), ci)));
  // Started in the background: the managed shell returns while it still runs.
  a = assistant([["bash", { command: "npm run dev", timeout: 60, background: true }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "bash", "Started in the background (bash-2).", managed("npm run dev", "running", null, "VITE ready\n", { session_id: "bash-2", background: true })));
  // Declined (skipped) by the person: never ran.
  a = assistant([["bash", { command: "rm -rf build", timeout: 60 }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "bash", "<user_cancellation>Tool execution skipped by user.</user_cancellation>", { output: {}, duration: null, cancelled: true, presentation: null }, { cancelled: true }));
  // The managed shell killed it at the timeout.
  a = assistant([["bash", { command: "sleep 999", timeout_seconds: 30, hard_timeout: true }]]);
  msgs.push(a, tool(a.tool_calls[0].id, "bash", "Exit code 124\n", managed("sleep 999", "timed_out", null, "")));
  // The session ended while this ran.
  a = assistant([["bash", { command: "npm run lint", timeout: 60 }]]);
  msgs.push(a);
  // A plain MCP tool: counted only.
  const last = assistant([["show_atlas", {}]]);
  msgs.push(last, tool(last.tool_calls[0].id, "show_atlas", "Opened the map.", { content: "Opened the map." }));
  return msgs;
}

/** A session from an older log: only the message text, no `tool_result` object. */
export function oldStory(root) {
  const readme = "# app\n\nRun it.\n";
  let a = assistant([["write_file", { file_path: path.join(root, "README.md"), content: readme }]]);
  return [user("Add a README"), a, tool(a.tool_calls[0].id, "write_file", `File written successfully to ${path.join(root, "README.md")}.`, undefined)];
}

/** The session's folder name as Vibe writes it: `session_<YYYYMMDD_HHMMSS>_<id's first 8>`. */
export const folderName = (id, stamp = "20261220_100000", prefix = "session") => `${prefix}_${stamp}_${id.slice(0, 8)}`;

/**
 * Writes a session under `<saveDir>/<folder>/` (`meta.json` and `messages.jsonl`); returns the `messages.jsonl` path.
 */
export function writeVibeSession(saveDir, root, id, messages, { stamp, prefix, meta = {} } = {}) {
  const dir = path.join(saveDir, folderName(id, stamp, prefix));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "messages.jsonl");
  fs.writeFileSync(file, messages.length === 0 ? "" : messages.map((m) => JSON.stringify(m)).join("\n") + "\n");
  const metaJson = {
    session_id: id,
    parent_session_id: null,
    start_time: iso(0),
    end_time: iso(15),
    git_commit: null,
    git_branch: "main",
    environment: { working_directory: root },
    origin_directory: root,
    username: "dev",
    child_sessions: [],
    loops: [],
    title: null,
    title_source: "auto",
    total_messages: messages.length,
    ...meta,
  };
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(metaJson, null, 2));
  return file;
}
