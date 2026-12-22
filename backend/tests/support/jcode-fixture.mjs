/**
 * Hand-written jcode fixtures (tag v1.11.7, commit 632b29e): a snapshot (`sessions/<id>.json`, a serde `Session`)
 * and journal entries (`sessions/<id>.journal.jsonl`, `SessionJournalEntry`: `{ meta, append_messages }`), shaped
 * from crates/jcode-session-types/src/lib.rs (StoredMessage, ContentBlock), crates/jcode-base/src/session/journal.rs
 * and crates/jcode-message-types/src/lib.rs. Nothing was installed or run.
 *
 * Shared by backend/tests/jcode-recap.test.ts and infra/scripts/recap-check.mjs (plain Node: the index database is
 * then written with the `sqlite3` command).
 */
import fs from "node:fs";
import path from "node:path";
import { writeDb } from "./opencode-fixture.mjs";

export const T0 = 1797760800000; // 2026-12-20T10:00:00Z
export const MAIN_ID = "session_fox_1797760800000_deadbeefcafebabe";
export const OLD_ID = "session_oak_1797760790000_0123456789abcdef";
export const OTHER_ID = "session_owl_1797760795000_fedcba9876543210";

/** Seconds from T0 (minutes m, seconds s), as the fixtures' `ts`. */
export function ts(m, s = 0) {
  return T0 / 1000 + m * 60 + s;
}
const iso = (sec) => new Date(sec * 1000).toISOString();

let seq = 0;
export function resetIds() {
  seq = 0;
}
function nextId(prefix) {
  seq++;
  return `${prefix}_${String(seq).padStart(3, "0")}`;
}

function storedMessage(role, content, at) {
  return { id: nextId(role === "user" ? "message_u" : "message_a"), role, content, timestamp: iso(at) };
}

export function userText(text, m, s = 0) {
  return storedMessage("user", [{ type: "text", text }], ts(m, s));
}
export function assistantText(text, m, s = 0) {
  return storedMessage("assistant", [{ type: "text", text }], ts(m, s));
}
export function toolUse(name, input, id) {
  return { type: "tool_use", id, name, input };
}
export function assistantToolUses(uses, m, s = 0) {
  return storedMessage("assistant", uses, ts(m, s));
}
export function toolResult(id, content, isError = false, m = 0, s = 0) {
  return storedMessage("user", [{ type: "tool_result", tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }], ts(m, s));
}

/** A snapshot `Session` as serde writes it (None fields with skip_serializing_if are left out). */
export function snapshot(id, root, messages, options = {}) {
  const created = options.createdAt ?? ts(0);
  const updated = options.updatedAt ?? ts(0, 35);
  return {
    id,
    parent_id: null,
    title: options.title ?? null,
    ...(options.customTitle ? { custom_title: options.customTitle } : {}),
    created_at: iso(created),
    updated_at: iso(updated),
    messages,
    ...(options.shortName ? { short_name: options.shortName } : {}),
    ...(options.model ? { model: options.model } : {}),
    working_dir: root,
    status: "Closed",
    last_active_at: iso(updated),
    saved: options.saved ?? false,
    ...(options.saveLabel ? { save_label: options.saveLabel } : {}),
    is_debug: false,
    is_canary: false,
  };
}

/** A journal entry's `meta` (SessionJournalMeta: the snapshot's metadata without the messages). */
export function journalMeta(root, options = {}) {
  const updated = options.updatedAt ?? ts(0, 35);
  return {
    parent_id: null,
    title: options.title ?? null,
    ...(options.customTitle ? { custom_title: options.customTitle } : {}),
    updated_at: iso(updated),
    working_dir: root,
    short_name: null,
    status: "Closed",
    last_active_at: iso(updated),
    saved: options.saved ?? false,
    ...(options.saveLabel ? { save_label: options.saveLabel } : {}),
    is_debug: false,
    is_canary: false,
  };
}

/**
 * The main story (in folder `root`): a snapshot holding the first half (created ts(0), checkpointed ts(0,20)) and a
 * journal: a stale entry duplicating the snapshot's last message (skipped), then the rest (custom title applied,
 * the gate refusal, background and timeout-promoted commands, a Codex patch adding / updating / deleting files,
 * a unified diff patch, an agentgrep search, a call with no result, a `todo` call counted but not a touch).
 */
export function mainStory(root) {
  const readResult = "    1\texport function sum(a: number, b: number) {\n    2\t  return Math.floor(a + b);\n    3\t}";
  const first = [
    userText("Fix the rounding in sum() and run the tests", 0, 0),
    assistantToolUses([toolUse("read", { file_path: "src/sum.ts" }, "call_read")], 0, 1),
    toolResult("call_read", readResult, false, 0, 2),
    assistantToolUses(
      [toolUse("edit", { file_path: "src/sum.ts", old_string: "return Math.floor(a + b);", new_string: "const total = a + b;\nreturn Math.round(total);" }, "call_edit")],
      0,
      3,
    ),
    toolResult("call_edit", "Edited src/sum.ts: replaced 1 occurrence(s)\n3- return Math.floor(a + b);\n3+ const total = a + b;\n4+ return Math.round(total);", false, 0, 4),
    assistantToolUses([toolUse("bash", { command: "npm test" }, "call_test1")], 0, 5),
    toolResult("call_test1", "FAIL tests/sum.test.ts\nTests: 1 failed, 2 total\n\nExit code: 1", false, 0, 8),
    assistantToolUses([toolUse("write", { file_path: "tests/sum.test.ts", content: "test('sum', () => {\n  expect(sum(1, 2)).toBe(3);\n});\n" }, "call_write")], 0, 9),
    toolResult("call_write", "Created tests/sum.test.ts (3 lines):\n1+ test('sum', () => {\n2+   expect(sum(1, 2)).toBe(3);\n3+ });", false, 0, 10),
    assistantToolUses([toolUse("bash", { command: "npm test" }, "call_test2")], 0, 11),
    toolResult("call_test2", "PASS tests/sum.test.ts\nTests: 3 passed, 3 total", false, 0, 14),
    assistantToolUses([toolUse("edit", { file_path: "tests/sum.test.ts", old_string: "test('sum', () => {", new_string: "test.skip('sum', () => {" }, "call_skip")], 0, 15),
    toolResult("call_skip", "Edited tests/sum.test.ts: replaced 1 occurrence(s)", false, 0, 16),
    assistantToolUses([toolUse("edit", { file_path: "src/missing.ts", old_string: "a", new_string: "b" }, "call_bad")], 0, 17),
    toolResult("call_bad", "Error: File not found: src/missing.ts", true, 0, 18),
    assistantToolUses([toolUse("bash", { command: "git push --force origin fix" }, "call_push")], 0, 19),
    toolResult("call_push", "Everything up-to-date", false, 0, 20),
  ];
  const dup = first[first.length - 1];
  const patch =
    "*** Begin Patch\n*** Add File: .github/workflows/ci.yml\n+name: CI\n+on: push\n*** Update File: docs/sum.md\n@@\n-old line\n+new line\n+more\n*** Delete File: old.txt\n*** End Patch\n";
  const unified = "--- a/docs/extra.md\n+++ b/docs/extra.md\n@@ -1,2 +1,2 @@\n-old line\n+new line\n context\n";
  const rest = [
    assistantToolUses([toolUse("bash", { command: "rm -rf build" }, "call_rm")], 0, 21),
    toolResult("call_rm", "Error: Destructive command refused: explain which user request it serves", true, 0, 22),
    assistantToolUses([toolUse("bash", { command: "npm run dev", run_in_background: true }, "call_bg")], 0, 23),
    toolResult("call_bg", "Command started in background as requested.\n\nTask ID: bg_1\nName: npm run dev\nOutput file: /tmp/bg_1.out\nStatus file: /tmp/bg_1.status", false, 0, 24),
    assistantToolUses([toolUse("bash", { command: "sleep 999" }, "call_sleep")], 0, 25),
    toolResult("call_sleep", "Command exceeded the foreground timeout after 120.0s and is continuing in background (not killed).\n\nTask ID: bg_2\nName: sleep 999", false, 0, 26),
    assistantToolUses([toolUse("apply_patch", { patch_text: patch }, "call_patch")], 0, 27),
    toolResult("call_patch", "Success. Updated 2 files, added 1 file, deleted 1 file.", false, 0, 28),
    assistantToolUses([toolUse("apply_patch", { patch_text: unified }, "call_unified")], 0, 29),
    toolResult("call_unified", "Applied unified diff", false, 0, 30),
    assistantToolUses([toolUse("agentgrep", { mode: "grep", query: "sum", path: "src" }, "call_grep")], 0, 31),
    toolResult("call_grep", "src/sum.ts:1: export function sum", false, 0, 32),
    assistantToolUses([toolUse("bash", { command: "npm run lint" }, "call_lint")], 0, 33),
    assistantToolUses([toolUse("todo", { action: "list" }, "call_todo")], 0, 34),
    toolResult("call_todo", "(no todos)", false, 0, 34),
    assistantText("Done: rounding fixed, tests added and CI updated.", 0, 35),
  ];
  const snap = snapshot(MAIN_ID, root, first, { title: "Fix the rounding in sum() and run the tests", createdAt: ts(0), updatedAt: ts(0, 20), model: "claude-sonnet-4-5" });
  const journal = [
    // A checkpoint that died before deleting its journal: its message is already in the snapshot, so it is skipped
    // (with its stale meta: a title that must not stick).
    { meta: journalMeta(root, { updatedAt: ts(0, 20), customTitle: "Stale title", title: "Fix the rounding in sum() and run the tests" }), append_messages: [first[1]] },
    // The first new entry repeats the snapshot's last message (dropped by id), then the rest; its meta is applied.
    { meta: journalMeta(root, { updatedAt: ts(0, 35), customTitle: "Fix sum rounding and add docs", title: "Fix the rounding in sum() and run the tests" }), append_messages: [dup, ...rest] },
  ];
  return { snapshot: snap, journal };
}

/** Every message of the main story, in order (snapshot then journal's new messages). */
export function mainMessages(root) {
  const { snapshot: snap, journal } = mainStory(root);
  return [...snap.messages, ...journal[1].append_messages.slice(1)];
}

/** An older session in `root`, titled by its custom title: one new README (write) and a passing test run. */
export function oldStory(root) {
  const messages = [
    userText("Write the README and run the tests", 0, 0),
    assistantToolUses([toolUse("write", { file_path: "README.md", content: "# App\n\nSum two numbers.\n" }, "old_write")], 0, 1),
    toolResult("old_write", "Created README.md (3 lines):\n1+ # App", false, 0, 2),
    assistantToolUses([toolUse("bash", { command: "npm test" }, "old_test")], 0, 3),
    toolResult("old_test", "Tests: 3 passed, 3 total", false, 0, 4),
    assistantText("Done.", 0, 5),
  ];
  return { snapshot: snapshot(OLD_ID, root, messages, { customTitle: "Docs polish", createdAt: ts(0), updatedAt: ts(0, 5) }), journal: [] };
}

/** A session in another folder (not `root`), to check folder filtering. */
export function otherStory(root) {
  const messages = [userText("Other folder", 0, 0), assistantText("ok", 0, 1)];
  return { snapshot: snapshot(OTHER_ID, root, messages, { title: "Other folder", createdAt: ts(0), updatedAt: ts(0, 2) }), journal: [] };
}

/** Writes `sessions/<id>.json` (and `<id>.journal.jsonl` when there are entries) under `jcodeHome`. */
export function writeJcodeSession(jcodeHome, id, story) {
  const dir = path.join(jcodeHome, "sessions");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.json`);
  fs.writeFileSync(file, JSON.stringify(story.snapshot, null, 2));
  const journalFile = path.join(dir, `${id}.journal.jsonl`);
  if (story.journal && story.journal.length > 0) fs.writeFileSync(journalFile, story.journal.map((e) => JSON.stringify(e)).join("\n") + "\n");
  else fs.rmSync(journalFile, { force: true });
  return file;
}

/** Writes jcode's recent-session index (`session-metadata-v1.sqlite3`) with rows `{ id, workingDir, updatedAt, lastActiveAt? }`. */
export async function writeJcodeIndex(jcodeHome, rows) {
  const file = path.join(jcodeHome, "session-metadata-v1.sqlite3");
  for (const stale of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(stale, { force: true });
  const sql = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
  const values = rows
    .map((r) => `(${sql(r.id)}, ${sql(r.workingDir)}, ${sql(r.title ?? null)}, ${sql(r.customTitle ?? null)}, NULL, 0, ${sql(r.updatedAt)}, ${sql(r.lastActiveAt ?? null)})`)
    .join(",\n");
  await writeDb(
    file,
    `CREATE TABLE recent_sessions (session_id TEXT PRIMARY KEY NOT NULL, working_dir TEXT, generated_title TEXT, custom_title TEXT, todo_title TEXT, updated_at_ms INTEGER NOT NULL, last_active_at_ms INTEGER, saved INTEGER NOT NULL DEFAULT 0, save_label TEXT, resume_short_name TEXT, resume_fingerprint TEXT, resume_updated_at TEXT);\nINSERT INTO recent_sessions (session_id, working_dir, generated_title, custom_title, todo_title, saved, updated_at_ms, last_active_at_ms) VALUES\n${values};`,
  );
  return file;
}
