/**
 * Hand-written Devin CLI sessions for the tests and `infra/scripts/recap-check.mjs`, laid out as `devin` 3000.18.2
 * writes them (its SQLite schema and `session_files` folder store, read from the published binary; see
 * `backend/src/devin-session.ts`): `<data>/cli/sessions.db` with `sessions`, `message_nodes`, `subagent_heads`, or
 * `<data>/cli/sessions/<id>/meta.json` + `log.jsonl` with `DEVIN_SESSION_STORE=files`. Nothing was installed or run
 * for these fixtures. Plain JavaScript: the database is written by bun:sqlite under Bun and by the `sqlite3` command
 * under Node.
 */
import fs from "node:fs";
import path from "node:path";
import { writeDb } from "./opencode-fixture.mjs";

/** 2026-12-20T10:00:00Z in milliseconds; Devin stores Unix seconds. */
export const T0 = Date.UTC(2026, 11, 20, 10, 0, 0);
const sec = (seconds) => Math.floor((T0 + seconds * 1000) / 1000);

export const MAIN_ID = "brisk-otter";
export const OLDER_ID = "calm-heron";
export const HIDDEN_ID = "quiet-summarizer";
export const SUBAGENT_HEAD = 40;

const msg = (id, role, content, extra = {}) => ({ message_id: id, role, content, ...extra });
const assistant = (id, text, calls) => msg(id, "assistant", text, calls && calls.length ? { tool_calls: calls.map(([cid, name, args]) => ({ id: cid, name, arguments_json: JSON.stringify(args), is_custom_tool_call: false })) } : {});
const result = (id, toolCallId, content, extra = {}) => msg(id, "tool", content, { tool_call_id: toolCallId, ...extra });
const userInput = (id, text) => msg(id, "user", text, { metadata: { is_user_input: true, created_at: new Date(T0).toISOString(), telemetry: { source: "user", operation: "unknown" } } });

/** One message node: `[nodeId, parentId, message, seconds, metadata?]`. */
const node = (id, parent, message, seconds, metadata = null) => ({ node_id: id, parent_id: parent, message, at: sec(seconds), metadata });

/**
 * The main session's story: a read, an edit, searches, a failing test, a new file, a skipped test, a failed edit,
 * tests passing, a force push, a failing build, a background run, a call with no result, an outside edit, a CI file,
 * an apply_patch, an MCP tool, a subagent, a notebook edit, a duplicate node from compaction, and a subagent's own
 * chain in the same forest. `root` is the folder Devin ran in.
 */
export function mainStory(root) {
  const testOld = "  expect(sum(1, 2)).toBe(3);";
  const testNew = '  it.skip("rounds", () => {\n  expect(sum(1, 2)).toBe(3);\n  });';
  const newTest = 'import { test, expect } from "vitest";\nimport { sum } from "../src/sum";\n\ntest("adds", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n';
  const ci = "name: CI\non: push\njobs:\n  test:\n    steps:\n      - run: npm test\n";
  const patch = "*** Begin Patch\n*** Update File: src/sum.ts\n@@\n-  return a + b + 1;\n+  return a + b;\n*** End Patch";
  const nodes = [
    node(0, null, msg("m0", "system", "<system_info>\nCurrent workspace directories:\n  " + root + " (cwd)\n</system_info>"), 0),
    // Injected context (is_user_input false): not the prompt.
    node(1, 0, msg("m1", "user", "<context>workspace state</context>", { metadata: { is_user_input: false } }), 0.1),
    node(2, 1, userInput("m2", "Fix the rounding in sum() and run the tests"), 0.5),
    node(3, 2, msg("m3", "system", "You are Devin, an interactive command line agent from Cognition."), 0.6),
    node(4, 3, assistant("m4", "I'll fix it.", [["c1", "edit", { file_path: "src/sum.ts", old_string: "  return a + b + 1;", new_string: "  return a + b;" }]]), 1),
    node(5, 4, result("m5", "c1", "Edited src/sum.ts"), 2),
    node(6, 5, assistant("m6", "", [["c2", "read", { file_path: "src/sum.ts" }], ["c3", "grep", { pattern: "sum", path: "src", output_mode: "content" }], ["c4", "glob", { pattern: "**/*.ts", path: "." }]]), 3),
    node(7, 6, result("m7", "c2", "     1\tfunction sum(a, b) {"), 4),
    node(8, 7, result("m8", "c3", "src/sum.ts:1:function sum"), 4.1),
    node(9, 8, result("m9", "c4", "src/sum.ts\ntests/sum.test.ts"), 4.2),
    node(10, 9, assistant("m10", "", [["c5", "exec", { command: "npm test", timeout: 60000 }]]), 5),
    node(11, 10, result("m11", "c5", JSON.stringify({ output: "FAIL tests/sum.test.ts\nTests: 1 failed, 2 passed", exit_code: 1, shell_id: "sh1", is_error: true })), 6),
    node(12, 11, assistant("m12", "", [["c6", "write", { file_path: "tests/sum.test.ts", content: newTest }]]), 7),
    node(13, 12, result("m13", "c6", "Wrote tests/sum.test.ts"), 8),
    node(14, 13, assistant("m14", "", [["c7", "edit", { file_path: "tests/sum.test.ts", old_string: testOld, new_string: testNew, replace_all: false }]]), 9),
    node(15, 14, result("m15", "c7", "Edited tests/sum.test.ts"), 10),
    node(16, 15, assistant("m16", "", [["c8", "edit", { file_path: "src/missing.ts", old_string: "x", new_string: "y" }]]), 11),
    node(17, 16, result("m17", "c8", JSON.stringify({ is_error: true, output: "String not unique in file." })), 12),
    node(18, 17, assistant("m18", "", [["c9", "exec", { command: "npm test" }]]), 13),
    node(19, 18, result("m19", "c9", JSON.stringify({ output: "PASS tests/sum.test.ts\nTest Files  1 passed (1)\n     Tests  2 passed (2)", exit_code: 0 })), 14),
    node(20, 19, assistant("m20", "", [["c10", "exec", { command: "git push --force origin fix" }]]), 15),
    node(21, 20, result("m21", "c10", JSON.stringify({ output: "", exit_code: 0 })), 16),
    node(22, 21, assistant("m22", "", [["c11", "exec", { command: "npm run build" }]]), 17),
    node(23, 22, result("m23", "c11", "error TS2322: Type 'string' is not assignable to type 'number'.\nExit code: 2"), 18),
    node(24, 23, assistant("m24", "", [["c12", "exec", { command: "npm run dev", run_in_background: true }]]), 19),
    node(25, 24, result("m25", "c12", "Started background shell"), 20),
    node(26, 25, assistant("m26", "", [["c13", "exec", { command: "npm run lint" }]]), 21),
    node(27, 26, assistant("m27", "", [["c14", "edit", { file_path: path.join(path.dirname(root), "outside.txt"), old_string: "a", new_string: "b" }]]), 22),
    node(28, 27, result("m28", "c14", "Edited outside.txt"), 23),
    node(29, 28, assistant("m29", "", [["c15", "write", { file_path: ".github/workflows/ci.yml", content: ci }]]), 24),
    node(30, 29, result("m30", "c15", "Wrote .github/workflows/ci.yml"), 25),
    node(31, 30, assistant("m31", "", [["c16", "apply_patch", { patch }]]), 26),
    node(32, 31, result("m32", "c16", "Applied patch"), 27),
    node(33, 32, assistant("m33", "", [["c17", "mcp__github__list_issues", { repo: "acme/app" }], ["c18", "run_subagent", { prompt: "look", is_background: false }], ["c19", "notebook_edit", { notebook_path: "nb.ipynb", cell_number: 1, new_source: "print(1)\nprint(2)" }]]), 28),
    node(34, 33, result("m34", "c17", "[]"), 29),
    node(35, 34, result("m35", "c18", "Subagent done"), 29.5),
    node(36, 35, result("m36", "c19", "Edited nb.ipynb"), 30),
    node(37, 36, userInput("m37", "thanks"), 31),
    // Compaction rewrote the tail: this repeats message m4 (same message_id, prior_node_ids), so it is read once.
    node(38, 37, { ...assistant("m4", "I'll fix it.", [["c1", "edit", { file_path: "src/sum.ts", old_string: "  return a + b + 1;", new_string: "  return a + b;" }]]), message_id: "m4" }, 32, { summarized_from: null, num_tokens_preceding: null, is_system_prefix: null, extensions: { "compact/prior_node_ids": [4] } }),
    // A subagent's own chain in the same forest (its head is in subagent_heads): not the main conversation.
    node(40, null, assistant("sub0", "", [["c90", "exec", { command: "rm -rf /tmp/scratch" }]]), 33),
    node(41, 40, result("sub1", "c90", JSON.stringify({ output: "", exit_code: 0 })), 34),
  ];
  return { id: MAIN_ID, title: "Handle empty arguments", cwd: root, nodes, subagentHeads: [{ agent_id: "explore", chain_node_id: SUBAGENT_HEAD }] };
}

/** The older session: one prompt and a read. */
export function olderStory(root) {
  return {
    id: OLDER_ID,
    title: "Older Devin topic",
    cwd: root,
    nodes: [
      node(0, null, userInput("o0", "Add a test"), sec(-86400)),
      node(1, 0, assistant("o1", "", [["oc1", "read", { file_path: "README.md" }]]), -86399),
      node(2, 1, result("o2", "oc1", "# app"), -86398),
    ],
    subagentHeads: [],
  };
}

/** A hidden helper session (the summarizer): its sessions row has hidden = 1 and is skipped. */
export function hiddenStory(root) {
  return {
    id: HIDDEN_ID,
    title: "Summary",
    cwd: root,
    nodes: [node(0, null, assistant("h0", "", [["hc1", "exec", { command: "git status" }]]), 0), node(1, 0, result("h1", "hc1", JSON.stringify({ output: "", exit_code: 0 })), 1)],
    subagentHeads: [],
  };
}

/** `log.jsonl` text for a story: `kind: "node"` lines, with noise lines the reader skips, and a torn last line. */
export function logText(story, { torn = false, noise = true } = {}) {
  const lines = [];
  for (const n of story.nodes) {
    if (noise && n.node_id === 4) {
      lines.push(JSON.stringify({ kind: "started_at", at: n.at }));
      lines.push(JSON.stringify({ kind: "tool_call_update", at: n.at, tool_call_id: "c1", status: "completed" }));
      lines.push(JSON.stringify({ kind: "tool_call_state", at: n.at, tool_call_id: "c1", tool_call_json: { toolCallId: "c1", title: "Edit src/sum.ts" } }));
    }
    lines.push(JSON.stringify({ kind: "node", at: n.at, node: { id: n.node_id, parent_id: n.parent_id, metadata: n.metadata, message: n.message } }));
  }
  if (torn) lines.push('{"kind":"node","at":1,"node":{"id":99,"message":{"role":"assistant"');
  return lines.join("\n") + "\n";
}

/** `meta.json` text for a story. */
export function metaJson(story, extra = {}) {
  return JSON.stringify(
    {
      v: 1,
      id: story.id,
      working_directory: story.cwd,
      backend_type: "windsurf",
      model: "",
      agent_mode: "accept-edits",
      created_at: story.nodes.length > 0 ? story.nodes[0].at : sec(0),
      last_activity_at: story.nodes.length > 0 ? story.nodes[story.nodes.length - 1].at : sec(0),
      title: story.title,
      hidden: false,
      main_chain_id: 0,
      cogs_json: "[]",
      workspace_dirs: [],
      has_user_input: true,
      metadata: { total_credit_cost: 0, total_acu_cost: 0.0, client_meta: {} },
      subagent_heads: story.subagentHeads,
      ...extra,
    },
    null,
    2,
  );
}

/** Writes a story into the file store under `<data>/cli/sessions/<id>/`. */
export function writeFileStore(dataDir, story, opts = {}) {
  const dir = path.join(dataDir, "cli", "sessions", story.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "meta.json"), metaJson(story, opts.meta ?? {}));
  fs.writeFileSync(path.join(dir, "log.jsonl"), logText(story, opts));
  fs.writeFileSync(path.join(dir, "window_tools.json"), "[]");
  return dir;
}

const q = (value) => (value === null || value === undefined ? "NULL" : typeof value === "number" ? String(value) : `'${String(value).replaceAll("'", "''")}'`);

/** SQL for Devin CLI's `sessions.db` (the migrations the binary carries: V1..V21, final shape). */
export function dbSql(stories, { hidden = [] } = {}) {
  const out = [];
  out.push(`CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  working_directory TEXT NOT NULL,
  backend_type TEXT NOT NULL,
  model TEXT NOT NULL,
  agent_mode TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  title TEXT,
  main_chain_id INTEGER,
  shell_last_seen_index INTEGER DEFAULT 0,
  cogs_json TEXT,
  workspace_dirs TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  metadata TEXT
);`);
  out.push(`CREATE TABLE message_nodes (
  row_id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  node_id INTEGER NOT NULL,
  parent_node_id INTEGER,
  chat_message TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  metadata TEXT,
  UNIQUE(session_id, node_id)
);`);
  out.push(`CREATE TABLE subagent_heads (
  session_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  chain_node_id INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, agent_id)
);`);
  out.push(`CREATE TABLE app_state (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);`);
  out.push(`CREATE TABLE prompt_history (id INTEGER PRIMARY KEY AUTOINCREMENT, content TEXT NOT NULL, timestamp INTEGER NOT NULL, session_id TEXT NOT NULL, is_shell INTEGER NOT NULL DEFAULT 0);`);
  out.push(`CREATE TABLE tool_call_state (session_id TEXT NOT NULL, tool_call_id TEXT NOT NULL, tool_call_json TEXT, tool_call_update_json TEXT, source_node_ids TEXT, PRIMARY KEY (session_id, tool_call_id));`);
  const add = (s, isHidden) => {
    const first = s.nodes[0]?.at ?? sec(0);
    const last = s.nodes[s.nodes.length - 1]?.at ?? first;
    out.push(`INSERT INTO sessions (id, working_directory, backend_type, model, agent_mode, created_at, last_activity_at, title, main_chain_id, cogs_json, workspace_dirs, hidden, metadata) VALUES (${[q(s.id), q(s.cwd), q("windsurf"), q(""), q("accept-edits"), first, last, q(s.title), 0, q("[]"), q("[]"), isHidden ? 1 : 0, q(JSON.stringify({ total_credit_cost: 0 }))].join(", ")});`);
    for (const n of s.nodes) {
      out.push(`INSERT INTO message_nodes (session_id, node_id, parent_node_id, chat_message, created_at, metadata) VALUES (${[q(s.id), n.node_id, n.parent_id === null ? "NULL" : n.parent_id, q(JSON.stringify(n.message)), n.at, n.metadata === null ? "NULL" : q(JSON.stringify(n.metadata))].join(", ")});`);
    }
    for (const h of s.subagentHeads ?? []) {
      out.push(`INSERT INTO subagent_heads (session_id, agent_id, chain_node_id, updated_at) VALUES (${[q(s.id), q(h.agent_id), h.chain_node_id, last].join(", ")});`);
    }
  };
  for (const s of stories) add(s, false);
  for (const s of hidden) add(s, true);
  return out.join("\n");
}

/** Writes `<data>/cli/sessions.db` with the stories. */
export async function writeDevinDb(dataDir, stories, hidden = []) {
  const file = path.join(dataDir, "cli", "sessions.db");
  await writeDb(file, dbSql(stories, { hidden }));
  return file;
}
