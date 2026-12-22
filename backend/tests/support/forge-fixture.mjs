/**
 * Hand-written Forge conversations for the tests and `infra/scripts/recap-check.mjs`, laid out as Forge's source at tag
 * v2.14.0 (commit 6ab58df3d8f11ce52c8d182359f4c76e74f29c0f) declares them: `<base>/.forge.db` with `conversations`
 * (crates/forge_repo/src/database/migrations), `context` as `ContextRecord` holds it with `{ message: { text | tool } }`
 * entries (older rows store the variant directly), Forge's tool outputs (`<file_diff>` with its diff lines,
 * `<shell_output exit_code>`, `<permission_denied>`, `<tool_call_error>`; crates/forge_app/src/operation.rs), and a
 * sub-agent's conversation named by a `{ aI: { value, conversationId } }` result value. Nothing was installed or run.
 * Plain JavaScript: the database is written by bun:sqlite under Bun and by the `sqlite3` command under Node.
 */
import fs from "node:fs";
import path from "node:path";
import { writeDb } from "./opencode-fixture.mjs";

const DAY = 86_400_000;
/** 2026-12-20T10:00:00Z in milliseconds. */
export const T0 = Date.UTC(2026, 11, 20, 10, 0, 0);
export const MAIN_ID = "3f6c2a9e-4b7d-4c1e-9a3f-2d8b5e0c7a11";
export const OLD_ID = "0b9e8d7c-6a5f-4e3d-8c2b-1a0f9e8d7c6b";
export const AGENT_ID = "7a1d2b3c-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

/** A SQLite timestamp as Diesel writes a UTC NaiveDateTime. */
export function ts(ms) {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

const textEntry = (role, content, extra = {}) => ({ message: { text: { role, content, ...extra } } });
const callEntry = (calls) => ({ message: { text: { role: "Assistant", content: "", tool_calls: calls.map(([id, name, args]) => ({ name, call_id: id, arguments: args })) } } });
const resultEntry = (id, name, output, { error = false, values } = {}) => ({ message: { tool: { name, call_id: id, output: { is_error: error, values: values ?? [{ text: output }] } } } });
const systemEntry = (cwd, inner = true) => {
  const entry = { text: { role: "System", content: `<system_information>\n<operating_system>macos</operating_system>\n<current_working_directory>${cwd}</current_working_directory>\n</system_information>` } };
  return inner ? { message: entry } : entry;
};
const legacyText = (role, content) => ({ text: { role, content } });
const legacyCall = (calls) => ({ text: { role: "Assistant", content: "", tool_calls: calls.map(([id, name, args]) => ({ name, call_id: id, arguments: args })) } });
const legacyResult = (id, name, values, error = false) => ({ tool: { name, call_id: id, output: { is_error: error, values } } });

const shellOut = (command, exit, stdout = "", stderr = "") =>
  `<shell_output\n  command="${command}"\n  shell="/bin/zsh"${exit === undefined ? "" : `\n  exit_code="${exit}"`}\n>\n` +
  (stdout ? `<stdout\n  total_lines="${stdout.split("\n").length}"\n><![CDATA[${stdout}]]>\n</stdout>\n` : "") +
  (stderr ? `<stderr\n  total_lines="${stderr.split("\n").length}"\n><![CDATA[${stderr}]]>\n</stderr>\n` : "") +
  `</shell_output>`;
const errorOut = (cause) => `<tool_call_error>\n<cause><![CDATA[${cause}]]></cause>\n<reflection>Review the error.</reflection>\n</tool_call_error>`;
const permissionOut = `<permission_denied><![CDATA[User has denied the permission to execute this tool]]></permission_denied>`;

/** The main conversation of the story: `root` is the folder Forge ran in. */
export function mainStory(root) {
  const abs = (...p) => path.join(root, ...p);
  const testFile = "import { sum } from '../src/sum';\ntest.skip('empty', () => {\n  expect(sum()).toBe(0);\n});\ntest('two', () => {\n  expect(sum(1, 2)).toBe(3);\n});\n";
  const out = [];
  out.push(systemEntry(root));
  out.push(textEntry("User", `<task>Make sum handle empty arguments</task>\n<system_date>2026-12-20</system_date>`));
  out.push(callEntry([["c1", "read", { file_path: "src/sum.ts" }]]));
  out.push(resultEntry("c1", "read", `<file\n  path="${abs("src", "sum.ts")}"\n  display_lines="1-3"\n  total_lines="3"\n><![CDATA[1:export function sum(a, b) {\n2:  return a + b;\n3:}]]>\n</file>`));
  out.push(callEntry([["c2", "fs_search", { pattern: "sum", path: "src", output_mode: "files_with_matches" }]]));
  out.push(resultEntry("c2", "fs_search", `<search_results\n  path="src"\n  total_lines="1"\n><![CDATA[src/sum.ts]]>\n</search_results>`));
  out.push(callEntry([["c3", "patch", { file_path: abs("src", "sum.ts"), old_string: "  return a + b;", new_string: "  return args.reduce((s, n) => s + n, 0);\n  // empty: 0" }]]));
  out.push(resultEntry("c3", "patch", `<file_diff\n  path="${abs("src", "sum.ts")}"\n  total_lines="4"\n><![CDATA[1   |-  return a + b;\n  1 |+  return args.reduce((s, n) => s + n, 0);\n  2 |+  // empty: 0\n2 3 | }\n]]>\n</file_diff>`));
  out.push(callEntry([["c4", "write", { file_path: "tests/sum.test.ts", content: testFile }]]));
  out.push(resultEntry("c4", "write", `<file_created\n  path="${abs("tests", "sum.test.ts")}"\n  total_lines="7"\n>\n</file_created>`));
  out.push(callEntry([["c5", "shell", { command: "npm test", description: "Run tests" }]]));
  out.push(resultEntry("c5", "shell", shellOut("npm test", 1, "FAIL tests/sum.test.ts\nTests: 1 failed, 1 passed")));
  out.push(callEntry([["c6", "patch", { file_path: abs("tests", "sum.test.ts"), old_string: "test.skip('empty'", new_string: "test('empty'" }]]));
  out.push(resultEntry("c6", "patch", `<file_diff\n  path="${abs("tests", "sum.test.ts")}"\n  total_lines="7"\n><![CDATA[2   |-test.skip('empty', () => {\n  2 |+test('empty', () => {\n3 3 |   expect(sum()).toBe(0);\n]]>\n</file_diff>`));
  out.push(callEntry([["c7", "patch", { file_path: "README.md", old_string: "no such text", new_string: "x" }]]));
  out.push(resultEntry("c7", "patch", errorOut("old_string not found in file. Make sure it matches exactly, including whitespace and line breaks."), { error: true }));
  out.push(callEntry([["c8", "shell", { command: "npm test", description: "Run tests" }]]));
  out.push(resultEntry("c8", "shell", shellOut("npm test", 0, "PASS tests/sum.test.ts\nTests: 2 passed, 2 total")));
  out.push(callEntry([["c9", "shell", { command: "rm -rf dist" }]]));
  out.push(resultEntry("c9", "shell", permissionOut));
  out.push(callEntry([["c10", "shell", { command: "git push --force origin main" }]]));
  out.push(resultEntry("c10", "shell", shellOut("git push --force origin main", 1, "To origin\n ! [rejected] main -> main (forced update)", "error: failed to push some refs")));
  out.push(callEntry([["c11", "shell", { command: "npm run build" }]]));
  out.push(resultEntry("c11", "shell", shellOut("npm run build", undefined, "building...")));
  out.push(callEntry([["c12", "shell", { command: "npm run dev" }]]));
  out.push(resultEntry("c12", "shell", errorOut("Tool 'shell' timed out after 5 minutes"), { error: true }));
  out.push(callEntry([["c13", "write", { file_path: ".github/workflows/ci.yml", content: "name: ci\n", overwrite: true }]]));
  out.push(resultEntry("c13", "write", `<file_overwritten\n  path="${abs(".github", "workflows", "ci.yml")}"\n  total_lines="1"\n>\n<file_diff><![CDATA[1   |-name: old\n  1 |+name: ci\n]]></file_diff>\n</file_overwritten>`));
  out.push(callEntry([["c14", "sem_search", { queries: [{ query: "sum of numbers", use_case: "find the sum function implementation" }] }]]));
  out.push(resultEntry("c14", "sem_search", `<sem_search_results><query_result query="sum of numbers" results="1"><file path="${abs("src", "sum.ts")}">1:export function sum(a, b) {</file></query_result></sem_search_results>`));
  out.push(callEntry([["c15", "todo_write", { todos: [{ content: "docs", status: "pending" }] }]]));
  out.push(resultEntry("c15", "todo_write", `<todos_updated changes="1"><todo status="pending" change="added">docs</todo></todos_updated>`));
  out.push(callEntry([["c16", "task", { agent_id: "sage", tasks: ["Write src/avg.ts"] }]]));
  out.push(resultEntry("c16", "task", "", { values: [{ aI: { value: `<task_completed task="Write src/avg.ts"><output>wrote src/avg.ts</output></task_completed>`, conversationId: AGENT_ID } }] }));
  out.push(callEntry([["c17", "patch", { file_path: "../outside.txt", old_string: "a", new_string: "b" }]]));
  out.push(resultEntry("c17", "patch", `<file_diff\n  path="${path.join(path.dirname(root), "outside.txt")}"\n  total_lines="1"\n><![CDATA[1   |-a\n  1 |+b\n]]>\n</file_diff>`));
  out.push(callEntry([["c18", "remove", { path: abs("src", "old.ts") }]]));
  out.push(resultEntry("c18", "remove", `<file_removed\n  path="src/old.ts"\n  status="completed"\n>\n</file_removed>`));
  out.push(callEntry([["c19", "shell", { command: "npm run lint" }]]));
  // c19 has no result: the session ended while it ran.
  out.push(textEntry("Assistant", "Done: sum handles no arguments. Should I add docs?"));
  return out;
}

/** The sub-agent's conversation (named by c16's result): it read and wrote a file. */
export function subagentStory(root) {
  const abs = path.join(root, "src", "avg.ts");
  return [
    { message: { text: { role: "System", content: "You are a sub-agent." } } },
    textEntry("User", "<task>Write src/avg.ts</task>\n<system_date>2026-12-20</system_date>"),
    callEntry([["s1", "read", { file_path: abs }]]),
    resultEntry("s1", "read", errorOut("Failed to read file: No such file or directory"), { error: true }),
    callEntry([["s2", "write", { file_path: "src/avg.ts", content: "export const avg = (n: number[]) => n.length;\n" }]]),
    resultEntry("s2", "write", `<file_created\n  path="${abs}"\n  total_lines="1"\n>\n</file_created>`),
  ];
}

/**
 * An older conversation (two days before), in the earlier on-disk shapes: the direct `{ text }` / `{ tool }` entries,
 * a `{ markdown }` tool value, and `path` / `search` / `content` arguments on `patch`.
 */
export function oldStory(root, shift = -2 * DAY) {
  const abs = path.join(root, "src", "parse.ts");
  return [
    legacyText("System", `<system_information>\n<current_working_directory>${root}</current_working_directory>\n</system_information>`),
    legacyText("User", `<task>Rename the parser</task>\n<system_date>2026-12-18</system_date>`),
    legacyCall([["o1", "read", { path: "src/parse.ts" }]]),
    legacyResult("o1", "read", [{ markdown: `<file\n  path="${abs}"\n><![CDATA[1:export {}]]>\n</file>` }]),
    legacyCall([["o2", "patch", { path: abs, search: "export {}", content: "export const parse = () => 1;\nexport default parse;", operation: "replace" }]]),
    // No diff in the result: the line counts come from the call's arguments.
    legacyResult("o2", "patch", [{ markdown: "Content replaced." }]),
    legacyCall([["o3", "shell", { command: "npm test" }]]),
    legacyResult("o3", "shell", [{ text: shellOut("npm test", 0, "all good") }]),
  ];
}

const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);

/**
 * SQL for `.forge.db`. `rows`: `{ id, title?, context?, messages?, created?, updated?, initiator? }`;
 * `layout: "old"` is the first migration's columns (no `metrics`).
 */
export function forgeSql(rows, { layout = "current" } = {}) {
  const current = layout === "current";
  const sql = [
    `CREATE TABLE conversations (conversation_id TEXT PRIMARY KEY NOT NULL, title TEXT, workspace_id BIGINT NOT NULL, context TEXT, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP${current ? ", metrics TEXT" : ""});`,
  ];
  for (const r of rows) {
    const context =
      r.context !== undefined
        ? typeof r.context === "string"
          ? r.context
          : JSON.stringify(r.context)
        : JSON.stringify({ conversation_id: r.id, ...(r.initiator ? { initiator: r.initiator } : {}), messages: r.messages ?? [] });
    const created = ts(r.created ?? T0);
    const updated = r.updated === undefined ? created : ts(r.updated);
    const cols = `conversation_id, title, workspace_id, context, created_at, updated_at${current ? ", metrics" : ""}`;
    const vals = `${q(r.id)}, ${q(r.title ?? null)}, 12345, ${q(context)}, ${q(created)}, ${q(updated)}${current ? ", NULL" : ""}`;
    sql.push(`INSERT INTO conversations (${cols}) VALUES (${vals});`);
  }
  return sql.join("\n");
}

/** Writes `rows` to `<baseDir>/.forge.db`; returns the file. */
export async function writeForgeDb(baseDir, rows, options) {
  const file = path.join(baseDir, ".forge.db");
  await writeDb(file, forgeSql(rows, options));
  return file;
}

/** Creates a folder; handy for tests that need a project folder on disk. */
export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
