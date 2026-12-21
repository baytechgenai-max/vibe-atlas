/**
 * Hand-written Goose sessions for the tests and `infra/scripts/recap-check.mjs`, laid out as Goose's
 * `session_manager.rs` (tag v1.64.0) declares them: `sessions/sessions.db` with `sessions` and `messages`, a
 * message's `content_json` a list of blocks as `message.rs` serializes them (`text`, `toolRequest { id, toolCall: {
 * status, value: { name, arguments } } }`, `toolResponse { id, toolResult: { status, value: { content, isError?,
 * structuredContent? } } }`). Nothing was installed or run. Plain JavaScript: the database is written by bun:sqlite
 * under Bun and by the `sqlite3` command under Node (see opencode-fixture.mjs).
 */
import fs from "node:fs";
import path from "node:path";
import { writeDb } from "./opencode-fixture.mjs";

export const T0 = Math.floor(Date.UTC(2026, 11, 20, 10, 0, 0) / 1000);

const text = (t) => ({ type: "text", text: t });
const request = (id, name, args) => ({ type: "toolRequest", id, toolCall: { status: "success", value: { name, arguments: args } } });
const response = (id, value) => ({ type: "toolResponse", id, toolResult: { status: "success", value } });
const failure = (id, error) => ({ type: "toolResponse", id, toolResult: { status: "error", error, error_data: { code: -32603, message: error } } });
const ok = (t) => ({ content: [{ type: "text", text: t }], isError: false });
const bad = (t) => ({ content: [{ type: "text", text: t }], isError: true });
const shell = (t, structured, isError = false) => ({ content: [{ type: "text", text: t }], isError, structuredContent: structured });

/**
 * One turn: the model's tool calls (`[request, response]` pairs) as an assistant message and the user message that
 * carries the results, `step` seconds apart from `at`. A pair with no response leaves its call unanswered.
 */
function turn(at, pairs) {
  const out = [{ role: "assistant", created: at, content: pairs.map(([req]) => req) }];
  const answers = pairs.map(([, res]) => res).filter(Boolean);
  if (answers.length > 0) out.push({ role: "user", created: at + 2, content: answers, metadata: { userVisible: false, agentVisible: true } });
  return out;
}

/** The main session of the story (Goose 1.30+ tools): `root` is the session's working folder. */
export function currentStory(root) {
  const m = [];
  let at = T0;
  const next = (n = 10) => (at += n);
  m.push({ role: "user", created: at, content: [text("Make sum handle empty arguments")], metadata: { userVisible: true, agentVisible: true } });
  m.push(...turn(next(), [[request("t1", "developer__tree", { path: ".", depth: 2 }), response("t1", ok("src/sum.ts (3 lines)"))]]));
  m.push(...turn(next(), [[request("t2", "developer__edit", { path: "src/sum.ts", before: "return a + b;", after: "return args.reduce((s, n) => s + n, 0);\n// empty: 0" }), response("t2", ok("Edited src/sum.ts (1 lines -> 2 lines)"))]]));
  m.push(...turn(next(), [[request("t3", "developer__write", { path: "tests/sum.test.ts", content: "import { sum } from '../src/sum';\ntest.skip('empty', () => {\n  expect(sum()).toBe(0);\n});\ntest('two', () => {\n  expect(sum(1, 2)).toBe(3);\n});\n" }), response("t3", ok("Created tests/sum.test.ts (7 lines)"))]]));
  m.push(...turn(next(), [[request("t4", "developer__shell", { command: "npm test" }), response("t4", shell("FAIL tests/sum.test.ts\nTests: 1 failed, 1 passed\n\nCommand exited with code 1", { stdout: "FAIL tests/sum.test.ts\nTests: 1 failed, 1 passed\n", stderr: "", exit_code: 1 }, true))]]));
  m.push(...turn(next(), [
    [request("t5", "developer__edit", { path: path.join(root, "tests", "sum.test.ts"), before: "test.skip('empty'", after: "test('empty'" }), response("t5", ok("Edited tests/sum.test.ts (1 lines -> 1 lines)"))],
    [request("t6", "developer__edit", { path: "README.md", before: "no such text", after: "x" }), response("t6", bad("No match found for the specified text."))],
  ]));
  m.push(...turn(next(), [[request("t7", "developer__shell", { command: "npm test" }), response("t7", shell("PASS tests/sum.test.ts\nTests: 2 passed, 2 total\n", { stdout: "PASS tests/sum.test.ts\nTests: 2 passed, 2 total\n", stderr: "", exit_code: 0 }))]]));
  m.push(...turn(next(), [[request("t8", "developer__shell", { command: "rm -rf dist" }), response("t8", bad("The user has declined to run this tool. DO NOT attempt to call this tool again. If there are no alternative methods to proceed, clearly explain the situation and STOP."))]]));
  m.push(...turn(next(), [[request("t9", "developer__shell", { command: "git push --force origin main" }), response("t9", shell("To origin\n", { stdout: "To origin\n", stderr: "" }, true))]]));
  m.push(...turn(next(), [[request("t10", "developer__shell", { command: "sleep 600", timeout_secs: 5 }), response("t10", shell("\n\nCommand timed out after 5 seconds", { stdout: "", stderr: "", timed_out: true }, true))]]));
  m.push(...turn(next(), [[request("t11", "developer__shell", { command: "npm run build" })]]));
  m.push(...turn(next(), [[request("t12", "developer__write", { path: ".github/workflows/ci.yml", content: "name: ci\n" }), response("t12", ok("Wrote .github/workflows/ci.yml (1 lines)"))]]));
  m.push(...turn(next(), [
    [request("t13", "developer__read_image", { source: "docs/shot.png" }), response("t13", ok("[image]"))],
    [request("t14", "developer__read_image", { source: "https://example.com/x.png" }), response("t14", ok("[image]"))],
    [request("t15", "todo__todo_write", { content: "- [ ] docs" }), response("t15", ok("ok"))],
    [request("t16", "vibe-atlas__show_atlas", {}), response("t16", ok("map"))],
  ]));
  // A tool call Goose could not parse, a thinking block and a confirmation request: not touches.
  m.push({ role: "assistant", created: next(), content: [{ type: "thinking", thinking: "hmm", signature: "s" }, { type: "toolRequest", id: "t17", toolCall: { status: "error", error: "bad json" } }, { type: "toolConfirmationRequest", id: "t18", toolName: "developer__shell", arguments: {}, prompt: null }] });
  m.push(...turn(next(), [[request("t19", "developer__shell", { command: "npm run lint" }), response("t19", shell("ok\n", { stdout: "ok\n", stderr: "", exit_code: 0 }))]]));
  m.push(...turn(next(), [[request("t20", "summon__delegate", { instructions: "write src/avg.ts" }), response("t20", ok("done"))]]));
  m.push(...turn(next(), [[request("t21", "developer__edit", { path: "../outside.txt", before: "a", after: "b" }), response("t21", ok("Edited ../outside.txt (1 lines -> 1 lines)"))]]));
  m.push({ role: "assistant", created: next(), content: [text("Done.")] });
  return m;
}

/** The sub-agent's session (its own `sessions` row, `parent_session_id` the main one). */
export function subagentStory() {
  const at = T0 + 105;
  return [
    { role: "user", created: at, content: [text("write src/avg.ts")], metadata: { userVisible: true, agentVisible: true } },
    ...turn(at + 5, [[request("s1", "developer__write", { path: "src/avg.ts", content: "export const avg = (n: number[]) => n.length;\n" }), response("s1", ok("Created src/avg.ts (1 lines)"))]]),
  ];
}

/** An older Goose's developer extension (v1.20: `text_editor`, a shell that records no exit code, absolute paths). */
export function oldStory(root) {
  const m = [];
  let at = T0;
  const next = () => (at += 10);
  const abs = (...p) => path.join(root, ...p);
  m.push({ role: "user", created: at, content: [text("Refactor the parser")] });
  m.push(...turn(next(), [[request("o1", "developer__text_editor", { command: "view", path: abs("src", "parse.ts") }), response("o1", ok("1: export {}"))]]));
  m.push(...turn(next(), [[request("o2", "developer__text_editor", { command: "str_replace", path: abs("src", "parse.ts"), old_str: "a", new_str: "b\nc" }), response("o2", ok("Successfully edited"))]]));
  m.push(...turn(next(), [[request("o3", "developer__text_editor", { command: "write", path: abs("src", "new.ts"), file_text: "x\ny\n" }), response("o3", ok("Successfully wrote to"))]]));
  m.push(...turn(next(), [[request("o4", "developer__text_editor", { command: "insert", path: abs("src", "new.ts"), insert_line: 1, new_str: "z" }), response("o4", ok("Text has been inserted"))]]));
  m.push(...turn(next(), [[request("o5", "developer__text_editor", { command: "str_replace", path: abs("src"), diff: "--- a/lib/one.ts\n+++ b/lib/one.ts\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n+newer\n--- a/lib/two.ts\n+++ b/lib/two.ts\n@@ -1 +1 @@\n-x\n+y\n" }), response("o5", ok("Successfully applied multi-file diff"))]]));
  m.push(...turn(next(), [[request("o6", "developer__text_editor", { command: "undo_edit", path: abs("src", "new.ts") }), response("o6", ok("Undid the last edit"))]]));
  m.push(...turn(next(), [[request("o7", "developer__shell", { command: "npm test" }), response("o7", ok("Tests: 2 passed"))]]));
  m.push(...turn(next(), [[request("o8", "developer__shell", { command: "npm run slow" }), failure("o8", "Command timed out after 300 seconds")]]));
  m.push(...turn(next(), [[request("o9", "developer__text_editor", { command: "view", path: abs("src", "gone.ts") }), failure("o9", "File does not exist")]]));
  return m;
}

const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);

/**
 * SQL for `sessions/sessions.db`. `rows`: `{ id, name, cwd, created?, updated?, type?, parent?, userSet?, messages }`;
 * `layout: "old"` leaves out the columns Goose added later (`session_type`, `parent_session_id`, `user_set_name`).
 */
export function sessionsSql(rows, { layout = "current" } = {}) {
  const sql = [
    "CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);",
    "INSERT INTO schema_version (version) VALUES (18);",
    `CREATE TABLE sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT ''${layout === "current" ? ", user_set_name BOOLEAN DEFAULT FALSE, session_type TEXT NOT NULL DEFAULT 'user'" : ""}, working_dir TEXT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, extension_data TEXT DEFAULT '{}'${layout === "current" ? ", parent_session_id TEXT" : ""});`,
    "CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, message_id TEXT, session_id TEXT NOT NULL REFERENCES sessions(id), role TEXT NOT NULL, content_json TEXT NOT NULL, created_timestamp INTEGER NOT NULL, timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP, tokens INTEGER, metadata_json TEXT);",
    "CREATE INDEX idx_messages_session ON messages(session_id);",
  ];
  const stamp = (s) => new Date(s * 1000).toISOString().slice(0, 19).replace("T", " ");
  for (const r of rows) {
    const last = r.messages.length > 0 ? Math.max(...r.messages.map((m) => m.created)) : T0;
    const created = r.created ?? T0;
    const updated = r.updated ?? last;
    const cols = layout === "current" ? "id, name, user_set_name, session_type, working_dir, created_at, updated_at, parent_session_id" : "id, name, working_dir, created_at, updated_at";
    const vals = layout === "current" ? `${q(r.id)}, ${q(r.name ?? "")}, ${r.userSet ? 1 : 0}, ${q(r.type ?? "user")}, ${q(r.cwd)}, ${q(stamp(created))}, ${q(stamp(updated))}, ${q(r.parent ?? null)}` : `${q(r.id)}, ${q(r.name ?? "")}, ${q(r.cwd)}, ${q(stamp(created))}, ${q(stamp(updated))}`;
    sql.push(`INSERT INTO sessions (${cols}) VALUES (${vals});`);
    for (const [i, m] of r.messages.entries()) {
      // Goose stores seconds; a session in `ms` form exercises the millisecond rule.
      const at = r.millis ? m.created * 1000 : m.created;
      sql.push(`INSERT INTO messages (message_id, session_id, role, content_json, created_timestamp, metadata_json) VALUES (${q(`${r.id}-${i}`)}, ${q(r.id)}, ${q(m.role)}, ${q(JSON.stringify(m.content))}, ${at}, ${q(JSON.stringify(m.metadata ?? { userVisible: true, agentVisible: true }))});`);
    }
  }
  return sql.join("\n");
}

/** Writes `rows` to `<dataDir>/sessions/sessions.db`; returns the file. */
export async function writeSessions(dataDir, rows, options) {
  const file = path.join(dataDir, "sessions", "sessions.db");
  await writeDb(file, sessionsSql(rows, options));
  return file;
}

/** A legacy session file (Goose before 1.10: `sessions/<id>.jsonl`, a metadata line, then a message a line); returns the file. */
export function writeLegacy(dataDir, id, cwd, messages, { description = "Legacy chat", extra = {} } = {}) {
  const file = path.join(dataDir, "sessions", `${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const head = { description, message_count: messages.length, working_dir: cwd, schedule_id: null, ...extra };
  fs.writeFileSync(file, [JSON.stringify(head), ...messages.map((m) => JSON.stringify({ id: `m-${m.created}`, role: m.role, created: m.created, content: m.content }))].join("\n") + "\n");
  // The file stays as it was last written: its time is the session's last message.
  const last = new Date(Math.max(...messages.map((m) => m.created)) * 1000);
  fs.utimesSync(file, last, last);
  return file;
}
