/**
 * Synthetic Continue session files, written by hand from Continue's own types (continuedev/continue tag v1.5.45:
 * core/index.d.ts `Session`, `ChatHistoryItem`, `ToolCallState`; core/util/history.ts; core/tools/definitions and
 * implementations; gui/src/redux/thunks; extensions/cli/src). Nothing was captured from a real Continue. Used by
 * the bun tests and by `infra/scripts/recap-check.mjs` (plain Node).
 *
 * `ideStory(dir)`: an agent-mode chat in the VS Code extension (tool names like edit_existing_file, results
 * with the extension's `status` on the terminal's output item, a `tool` message after each result).
 * `cliStory(dir)`: a `cn` session (Read / Edit / Write / Bash, results as text in the call's state).
 * `writeContinue(globalDir, rows)`: lays them out as `<globalDir>/sessions/<id>.json` plus the `sessions.json` index.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const item = (message, extra = {}) => ({ message, contextItems: [], ...extra });
const user = (text) => item({ role: "user", content: text }, { editorState: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] } });
const state = (id, name, args, status, output) => ({
  toolCallId: id,
  toolCall: { id, type: "function", function: { name, arguments: JSON.stringify(args) } },
  status,
  parsedArgs: args,
  ...(output ? { output } : {}),
});
const assistant = (text, states) => item({ role: "assistant", content: text, toolCalls: states.map((s) => s.toolCall) }, { toolCallStates: states });
const toolMessage = (id, content) => item({ role: "tool", content, toolCallId: id });
const out = (content, status) => [{ name: "Terminal", description: "Terminal command output", content, ...(status ? { status } : {}) }];
const result = (content, name = "Tool Result") => [{ name, description: "Tool output", content }];

/** A call and the `tool` message that answers it, as the extension records them. */
function step(id, name, args, status, output, text = "") {
  const s = state(id, name, args, status, output);
  const content = (output ?? []).map((o) => o.content).join("\n");
  return [assistant(text, [s]), toolMessage(id, content)];
}

const SUM = "export function sum(a: number, b: number) {\n  return a + b;\n}\n";
const TEST = 'import { expect, test } from "vitest";\nimport { sum } from "../src/sum";\n\ntest("adds", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n';

/** An agent-mode chat in the VS Code extension. `dir` is the project folder. */
export function ideStory(dir) {
  const abs = (p) => path.join(dir, p);
  const history = [
    user("make sum handle empty arguments, then add a test"),
    ...step("c1", "read_file", { filepath: "src/sum.ts" }, "done", result(SUM, "sum.ts")),
    ...step("c2", "grep_search", { query: "sum(" }, "done", result("src/sum.ts:1: export function sum(")),
    ...step("c3", "edit_existing_file", { filepath: "src/sum.ts", changes: "export function sum(a: number, b: number) {\n  return (a ?? 0) + (b ?? 0);\n}" }, "done", result(`Successfully edited ${abs("src/sum.ts")}`, "Edit Success")),
    ...step("c4", "create_new_file", { filepath: "tests/sum.test.ts", contents: TEST }, "done", result("File created successfuly", "sum.test.ts")),
    ...step("c5", "run_terminal_command", { command: "npm test" }, "done", out("FAIL tests/sum.test.ts\n1 failed", "Command failed with exit code 1")),
    ...step("c6", "single_find_and_replace", { filepath: "tests/sum.test.ts", old_string: 'test("adds"', new_string: 'test.skip("adds"' }, "done", result(`Successfully edited ${abs("tests/sum.test.ts")}`, "Edit Success")),
    ...step("c7", "run_terminal_command", { command: "npm test" }, "done", out("Tests 1 skipped (1)", "Command completed")),
    ...step("c8", "multi_edit", { filepath: "README.md", edits: [{ old_string: "# sum", new_string: "# sum\n\nAdds two numbers." }, { old_string: "usage", new_string: "Usage" }] }, "done", result(`Successfully edited ${abs("README.md")}`, "Edit Success")),
    ...step("c9", "edit_existing_file", { filepath: "docs/sum.md", changes: "# sum" }, "errored", result(`Failed to edit ${abs("docs/sum.md")}. To continue working with the file, read it again`, "Edit Failed")),
    ...step("c10", "edit_existing_file", { filepath: "src/index.ts", changes: "export * from './sum'" }, "canceled"),
    ...step("c11", "run_terminal_command", { command: "rm -rf dist" }, "canceled"),
    ...step("c12", "run_terminal_command", { command: "git push --force origin main" }, "done", out("Everything up-to-date", "Command completed")),
    ...step("c13", "run_terminal_command", { command: "npm run dev", waitForCompletion: false }, "done", out("Command is running in the background...", "Command is running in the background...")),
    ...step("c14", "run_terminal_command", { command: "sleep 600" }, "done", out("\n[Timeout: process killed after 2 minutes]\n", "Command timed out")),
    // Saved while the build ran: the call has no output yet.
    assistant("", [state("c15", "run_terminal_command", { command: "npm run build" }, "calling")]),
    ...step("c16", "run_terminal_command", { command: "npm run lint" }, "done", out("Command executed in remote terminal. Output capture is not yet available for remote environments.", "Command executed")),
    ...step("c17", "run_terminal_command", { command: "npm run typecheck" }, "done", out("spawn ENOENT", "Command failed with: spawn ENOENT")),
    ...step("c18", "ls", { dirPath: "src" }, "done", result("sum.ts\nindex.ts")),
    ...step("c19", "file_glob_search", { pattern: "**/*.ts" }, "done", result("src/sum.ts")),
    ...step("c20", "fetch_url_content", { url: "https://example.com/docs" }, "done", result("docs")),
    ...step("c21", "vibe-atlas_show_atlas", { dir: dir }, "done", result("The map is at http://localhost:7777")),
    ...step("c22", "create_new_file", { filepath: "src/sum.ts", contents: "x" }, "errored", [{ name: "Tool Call Error", description: "Tool Call Failed", content: "create_new_file failed with the message: File src/sum.ts already exists. Use the edit tool to edit this file\n\nPlease try something else or request further instructions." }]),
    // A thinking message carries the call the assistant message repeats: one call.
    item({ role: "thinking", content: "check the config", toolCalls: [{ id: "c23", type: "function", function: { name: "read_file", arguments: JSON.stringify({ filepath: "package.json" }) } }] }),
    ...step("c23", "read_file", { filepath: "package.json" }, "done", result("{}")),
    // A result kept only as a `tool` message, the call's arguments only as a string (no state).
    item({ role: "assistant", content: "", toolCalls: [{ id: "c24", type: "function", function: { name: "read_file", arguments: JSON.stringify({ filepath: "tsconfig.json" }) } }] }),
    toolMessage("c24", "{}"),
    item({ role: "assistant", content: "Done: sum treats a missing argument as zero." }),
  ];
  return { sessionId: "11111111-2222-4333-8444-555555555555", title: "Handle empty arguments in sum", workspaceDirectory: pathToFileURL(dir).href, history, mode: "agent", chatModelTitle: "Claude" };
}

/** A `cn` session. `dir` is the folder it ran in. */
export function cliStory(dir) {
  const abs = (p) => path.join(dir, p);
  const bash = (id, command, status, text) => step(id, "Bash", { command }, status, result(text));
  const history = [
    user("fix the failing sum test"),
    ...step("k1", "Read", { filepath: "src/sum.ts" }, "done", result(SUM)),
    ...step("k2", "Edit", { file_path: "src/sum.ts", old_string: "return a + b;", new_string: "return (a ?? 0) + (b ?? 0);" }, "done", result(`Successfully edited ${abs("src/sum.ts")}\nDiff:\n--- ${abs("src/sum.ts")}\n+++ ${abs("src/sum.ts")}\n@@ -1,3 +1,3 @@\n export function sum(a: number, b: number) {\n-  return a + b;\n+  return (a ?? 0) + (b ?? 0);\n }\n`)),
    ...step("k3", "Write", { filepath: "tests/new.test.ts", content: TEST }, "done", result("Successfully created file: tests/new.test.ts")),
    ...step("k4", "Write", { filepath: "tests/sum.test.ts", content: TEST + "\ntest.skip(\"x\", () => {});\n" }, "done", result(`Successfully wrote to file: tests/sum.test.ts\nDiff:\n--- tests/sum.test.ts\n+++ tests/sum.test.ts\n@@ -4,3 +4,5 @@\n test("adds", () => {\n   expect(sum(1, 2)).toBe(3);\n });\n+\n+test.skip("x", () => {});\n`)),
    ...step("k5", "MultiEdit", { file_path: "README.md", edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d\ne" }] }, "done", result(`Successfully edited ${abs("README.md")} with 2 edits\nDiff:\n--- README.md\n+++ README.md\n@@ -1,2 +1,3 @@\n-a\n-c\n+b\n+d\n+e\n`)),
    ...bash("k6", "npm test", "errored", "Error executing tool Bash: Error (exit code 1): FAIL tests/sum.test.ts"),
    ...bash("k7", "npm test", "done", "PASS tests/sum.test.ts\nTests: 2 passed, 2 total"),
    ...bash("k8", "sleep 600", "done", "\n\n[Command timed out after 120 seconds of no output]"),
    ...bash("k9", "rm -rf dist", "canceled", "Permission denied by user"),
    ...step("k10", "Edit", { file_path: "src/missing.ts", old_string: "a", new_string: "b" }, "errored", result("Error executing tool Edit: Error: file does not exist: src/missing.ts")),
    ...step("k11", "List", { dirpath: "src" }, "done", result("sum.ts")),
    ...step("k12", "Search", { pattern: "sum" }, "done", result("src/sum.ts")),
    ...bash("k13", "echo hi", "errored", "Error executing tool Bash: Error: spawn ENOENT"),
    item({ role: "assistant", content: "The sum test passes." }),
  ];
  return { sessionId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", title: "Fix the failing sum test", workspaceDirectory: dir, history, usage: { totalCost: 0.01, promptTokens: 10, completionTokens: 5 } };
}

/**
 * Writes `rows` (`{ id, data (a session's JSON), created (Date.now() when it began), modified (file time, ms), indexed? (false: left out of sessions.json) }`)
 * to `<globalDir>/sessions/<id>.json` and the index `sessions.json`. The id is set on the data; the keys keep Continue's order.
 */
export function writeContinue(globalDir, rows) {
  const dir = path.join(globalDir, "sessions");
  fs.mkdirSync(dir, { recursive: true });
  const index = [];
  for (const r of rows) {
    const d = r.data;
    const ordered = { sessionId: r.id, title: d.title, workspaceDirectory: d.workspaceDirectory, history: d.history, ...(d.mode ? { mode: d.mode } : {}), ...(d.usage ? { usage: d.usage } : {}) };
    const file = path.join(dir, `${r.id}.json`);
    fs.writeFileSync(file, JSON.stringify(ordered, undefined, 2));
    if (r.modified !== undefined) fs.utimesSync(file, new Date(r.modified), new Date(r.modified));
    if (r.indexed !== false) index.push({ sessionId: r.id, title: d.title, dateCreated: String(r.created), workspaceDirectory: d.workspaceDirectory, messageCount: d.history.filter((h) => h.message.role === "assistant").length });
  }
  fs.writeFileSync(path.join(dir, "sessions.json"), JSON.stringify(index, undefined, 2));
  return dir;
}
