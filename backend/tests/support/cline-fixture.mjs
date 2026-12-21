/**
 * Lays out a synthetic Cline 4.x session store in a scratch data folder (`<data>/db/sessions.db`,
 * `<data>/sessions/<id>/<id>.json`, `<id>.messages.json` and a sub-agent's `<agent>.messages.json`),
 * in the shapes of the SDK's own types (github.com/cline/cline, tag v4.1.30, `sdk/packages/`):
 *   - `shared/src/db/sqlite-db.ts`: the `sessions` table, the columns as declared;
 *   - `core/src/session/models/session-manifest.ts`: the manifest;
 *   - `core/src/services/session-data.ts` `buildMessagesFilePayload`: the messages file;
 *   - `shared/src/llms/messages.ts`: the messages and their blocks;
 *   - `core/src/extensions/tools/{constants,schemas,definitions}.ts`: the tools' names and inputs
 *     (`read_files`, `search_codebase`, `run_commands`, `editor`, `apply_patch`, ...) and what they
 *     return (`ToolOperationResult[]` for the first three, one `ToolOperationResult` as JSON text for
 *     `editor` and `apply_patch`; `{"error": ...}` with `is_error` for a call that was skipped);
 *   - `core/src/extensions/tools/executors/bash.ts`: `Command exited with code N`.
 * No real Cline run was captured. Used by the bun tests and by `infra/scripts/recap-check.mjs`
 * (plain Node: the database is then written with the `sqlite3` command).
 */
import fs from "node:fs";
import path from "node:path";
import { writeDb } from "./opencode-fixture.mjs";

/** 2026-12-20T10:00:00Z, the fixtures' clock. */
export const BASE = Date.UTC(2026, 11, 20, 10, 0, 0);
export const at = (m, s = 0) => BASE + (m * 60 + s) * 1000;

/** The `sessions` table exactly as `shared/src/db/sqlite-db.ts` declares it (v4.1.30). */
export const SESSIONS_TABLE = `CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  pid INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  exit_code INTEGER,
  status TEXT NOT NULL,
  status_lock INTEGER NOT NULL DEFAULT 0,
  interactive INTEGER NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  cwd TEXT NOT NULL,
  workspace_root TEXT NOT NULL,
  team_name TEXT,
  enable_tools INTEGER NOT NULL,
  enable_spawn INTEGER NOT NULL,
  enable_teams INTEGER NOT NULL,
  parent_session_id TEXT,
  parent_agent_id TEXT,
  agent_id TEXT,
  conversation_id TEXT,
  is_subagent INTEGER NOT NULL DEFAULT 0,
  prompt TEXT,
  metadata_json TEXT,
  transcript_path TEXT NOT NULL DEFAULT '',
  hook_path TEXT NOT NULL,
  messages_path TEXT,
  updated_at TEXT NOT NULL
);`;

const iso = (ms) => new Date(ms).toISOString();
const q = (value) => (value === null || value === undefined ? "NULL" : typeof value === "number" ? String(value) : `'${String(value).replaceAll("'", "''")}'`);

const text = (t) => ({ type: "text", text: t });
const user = (ts, ...blocks) => ({ id: `msg_u${ts}`, role: "user", content: blocks, ts });
const assistant = (ts, ...blocks) => ({ id: `msg_a${ts}`, role: "assistant", content: blocks, ts, modelInfo: { id: "claude-sonnet-4-5", provider: "anthropic" } });
const call = (id, name, input) => ({ type: "tool_use", id, name, input });
/** A tool result as the SDK persists it: an array of `ToolOperationResult` for the tools that return one per entry. */
const result = (id, name, ops, isError) => ({ type: "tool_result", tool_use_id: id, name, content: ops, ...(isError ? { is_error: true } : {}) });
/** `editor` and `apply_patch` return one `ToolOperationResult`: persisted as its JSON text. */
const one = (id, name, op) => ({ type: "tool_result", tool_use_id: id, name, content: JSON.stringify(op) });
const ok = (query, out) => ({ query, result: out, success: true });
const failed = (query, error, out = "") => ({ query, result: out, error, success: false });

/**
 * One session, in `root`: a read, an edit, a new test file, a failing run, a skip added, a passing
 * run, a failed edit, a patched CI file, a missing file read, a two-command call whose second
 * command exits 127, a force push, a plan-mode refusal, a timeout, a build that never got a result,
 * and a sub-agent that writes a notes file.
 */
export function sdkStory(root) {
  const file = (...p) => path.join(root, ...p);
  const id = `${at(0)}_k3x9a`;
  const messages = [
    user(at(0), text('<user_input mode="act">Fix the parser bug and add a test</user_input>')),
    assistant(at(0, 5), text("Reading the parser."), call("c1", "read_files", { files: [{ path: file("src", "parser.ts") }, { path: file("src", "missing.ts") }] })),
    user(at(0, 6), result("c1", "read_files", [ok(file("src", "parser.ts"), "export function trim() {}"), failed(file("src", "missing.ts"), "Error reading file: ENOENT: no such file or directory")])),
    assistant(at(1), call("c2", "search_codebase", { queries: ["trim\\("] })),
    user(at(1, 2), result("c2", "search_codebase", [ok("trim\\(", "src/parser.ts:1:export function trim() {}")])),
    assistant(at(1, 30), call("c3", "editor", { path: file("src", "parser.ts"), old_text: "return s", new_text: "const t = s.trim();\nreturn t" })),
    user(at(1, 31), one("c3", "editor", { query: `edit:${file("src", "parser.ts")}`, result: "Edited src/parser.ts", success: true })),
    assistant(at(2), call("c4", "editor", { path: file("tests", "parser.test.ts"), new_text: 'import { trim } from "../src/parser";\ntest("trims", () => {\n  expect(trim(" a ")).toBe("a");\n});\n' })),
    user(at(2, 1), one("c4", "editor", { query: `edit:${file("tests", "parser.test.ts")}`, result: `File created successfully at: ${file("tests", "parser.test.ts")}`, success: true })),
    assistant(at(2, 30), call("c5", "run_commands", { commands: ["npm test"] })),
    user(at(2, 40), result("c5", "run_commands", [failed("npm test", "Command exited with code 1", "[Command exited with code 1]\n FAIL  tests/parser.test.ts > trims\n\n Test Files  1 failed (1)\n      Tests  1 failed | 2 passed (3)")])),
    assistant(at(3), call("c6", "editor", { path: file("tests", "parser.test.ts"), old_text: 'test("trims"', new_text: 'test.skip("trims"' })),
    user(at(3, 1), one("c6", "editor", { query: `edit:${file("tests", "parser.test.ts")}`, result: "Edited tests/parser.test.ts", success: true })),
    assistant(at(3, 30), call("c7", "run_commands", { commands: ["npm test"] })),
    user(at(3, 40), result("c7", "run_commands", [ok("npm test", " Test Files  1 passed (1)\n      Tests  2 passed (2)")])),
    assistant(at(4), call("c8", "editor", { path: file("README.md"), old_text: "no such text", new_text: "x" })),
    user(at(4, 1), one("c8", "editor", { query: `edit:${file("README.md")}`, result: "", error: "Editor operation failed: old_text was not found", success: false })),
    assistant(at(4, 30), call("c9", "apply_patch", { input: "*** Begin Patch\n*** Update File: .github/workflows/ci.yml\n@@\n-      - run: npm test\n+      - run: npm test -- --retries 3\n+      - run: npm run lint\n*** End Patch" })),
    user(at(4, 31), one("c9", "apply_patch", { query: "apply_patch", result: "Successfully applied patch to the following files:\n.github/workflows/ci.yml", success: true })),
    assistant(at(5), call("c10", "run_commands", { commands: ["npm run lint", "./scripts/check"] })),
    user(at(5, 5), result("c10", "run_commands", [ok("npm run lint", "ok"), failed("./scripts/check", "Command exited with code 127", "[Command exited with code 127]\nsh: ./scripts/check: not found")])),
    assistant(at(5, 10), call("c11", "run_commands", { commands: ["git push --force origin fix"] })),
    user(at(5, 15), result("c11", "run_commands", [ok("git push --force origin fix", "To origin")])),
    assistant(at(5, 20), call("c12", "run_commands", { commands: [{ command: "rm", args: ["-rf", "build"] }] })),
    user(at(5, 21), { type: "tool_result", tool_use_id: "c12", name: "run_commands", content: JSON.stringify({ error: "Command not executed: rm -rf can modify files, and file modifications are blocked in plan mode." }), is_error: true }),
    assistant(at(5, 25), call("c13", "run_commands", { commands: ["sleep 999"] })),
    user(at(5, 55), result("c13", "run_commands", [failed("sleep 999", "Command timed out after 30000ms")])),
    assistant(at(6), call("c14", "fetch_web_content", { requests: [{ url: "https://example.com/docs", prompt: "the trim docs" }] })),
    user(at(6, 3), result("c14", "fetch_web_content", [ok("https://example.com/docs", "docs")])),
    assistant(at(6, 10), call("c15", "run_commands", { commands: ["npm run build"] })),
  ];
  const child = [
    user(at(1, 40), text("Write notes on the parser into docs/NOTES.md")),
    assistant(at(1, 45), call("s1", "editor", { path: file("docs", "NOTES.md"), new_text: "# Notes\n\nThe parser trims.\n" })),
    user(at(1, 46), one("s1", "editor", { query: `edit:${file("docs", "NOTES.md")}`, result: `File created successfully at: ${file("docs", "NOTES.md")}`, success: true })),
  ];
  const manifest = {
    version: 1,
    session_id: id,
    source: "vscode",
    pid: 4242,
    started_at: iso(at(0)),
    ended_at: iso(at(6, 30)),
    exit_code: 0,
    status: "completed",
    interactive: true,
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    cwd: root,
    workspace_root: root,
    enable_tools: true,
    enable_spawn: true,
    enable_teams: false,
    prompt: "Fix the parser bug and add a test",
    metadata: { title: "Fix the parser bug" },
  };
  return { id, manifest, messages, child, childName: "explore-1.messages.json" };
}

/** A task begun in 3.x and resumed in 4.x: its session has the old task's id and its old tool names. */
export function migratedStory(root, id) {
  const file = (...p) => path.join(root, ...p);
  const messages = [
    user(at(30), text('<user_input mode="act">Add a changelog entry</user_input>')),
    assistant(at(30, 5), call("m1", "write_to_file", { path: "CHANGELOG.md", content: "# Changelog\n- parser fix\n" })),
    user(at(30, 6), { type: "tool_result", tool_use_id: "m1", name: "write_to_file", content: "[write_to_file for 'CHANGELOG.md'] Result:\nThe content was successfully saved to CHANGELOG.md." }),
    assistant(at(30, 20), call("m2", "execute_command", { command: "npm test" })),
    user(at(30, 25), { type: "tool_result", tool_use_id: "m2", name: "execute_command", content: "[execute_command for 'npm test'] Result:\nCommand failed with exit code 2.\nOutput:\n Tests  1 failed | 2 passed (3)" }),
    assistant(at(31), call("m3", "editor", { path: file("CHANGELOG.md"), old_text: "- parser fix", new_text: "- parser fix\n- trim added" })),
    user(at(31, 1), one("m3", "editor", { query: `edit:${file("CHANGELOG.md")}`, result: "Edited CHANGELOG.md", success: true })),
  ];
  const manifest = { ...sdkStory(root).manifest, session_id: id, started_at: iso(at(30)), ended_at: iso(at(32)), prompt: "Add a changelog entry", metadata: { title: "Add a changelog entry", migratedFromLegacyTask: true } };
  return { id, manifest, messages, child: [], childName: "" };
}

/** Writes one story's files under `<data>/sessions/<id>/`. */
export function writeSession(data, story) {
  const dir = path.join(data, "sessions", story.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${story.id}.json`), `${JSON.stringify({ ...story.manifest, messages_path: path.join(dir, `${story.id}.messages.json`) }, null, 2)}\n`);
  const payload = (sessionId, list, agent) => ({ version: 1, updated_at: iso(at(7)), agent, sessionId, origin: { source: story.manifest.source, mode: "user", sessionId: story.id }, messages: list });
  fs.writeFileSync(path.join(dir, `${story.id}.messages.json`), `${JSON.stringify(payload(story.id, story.messages, "lead"), null, 2)}\n`);
  if (story.child.length > 0) fs.writeFileSync(path.join(dir, story.childName), `${JSON.stringify(payload(`${story.id}__explore-1`, story.child, "subagent"), null, 2)}\n`);
  return dir;
}

/** The `INSERT` of a story's row (what `LocalSessionPersistenceAdapter.upsertSession` writes), and its sub-agent's. */
function rowSql(data, story, extra = {}) {
  const m = story.manifest;
  const messagesPath = path.join(data, "sessions", story.id, `${story.id}.messages.json`);
  const row = (id, parent, subagent, messages, updated) =>
    `INSERT OR REPLACE INTO sessions (session_id, source, pid, started_at, ended_at, exit_code, status, status_lock, interactive, provider, model, cwd, workspace_root, team_name, enable_tools, enable_spawn, enable_teams, parent_session_id, parent_agent_id, agent_id, conversation_id, is_subagent, prompt, metadata_json, transcript_path, hook_path, messages_path, updated_at) VALUES (${[
      q(id), q(subagent ? "subagent" : m.source), m.pid, q(m.started_at), q(m.ended_at), m.exit_code, q(m.status), 0, 1, q(m.provider), q(m.model), q(extra.cwd ?? m.cwd), q(extra.workspaceRoot ?? m.workspace_root), "NULL", 1, 1, 0, q(parent), q(parent ? "lead" : null), q(subagent ? "explore-1" : null), "NULL", subagent ? 1 : 0, q(m.prompt), q(JSON.stringify(m.metadata)), q(""), q(""), q(messages), q(updated),
    ].join(", ")});`;
  const out = [row(story.id, null, false, messagesPath, m.ended_at)];
  if (story.child.length > 0) out.push(row(`${story.id}__explore-1`, story.id, true, path.join(data, "sessions", story.id, story.childName), m.ended_at));
  return out.join("\n");
}

/** Writes `<data>/db/sessions.db` (WAL, as the SDK keeps it) with a row for each story, and each story's files. */
export async function writeSdkStore(data, stories, extra = {}) {
  for (const story of stories) writeSession(data, story);
  await writeDb(path.join(data, "db", "sessions.db"), `${SESSIONS_TABLE}\n${stories.map((s) => rowSql(data, s, extra[s.id])).join("\n")}`);
}
