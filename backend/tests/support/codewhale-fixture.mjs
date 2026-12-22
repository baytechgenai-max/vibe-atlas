/**
 * Hand-written Codewhale sessions for the tests and `infra/scripts/recap-check.mjs`, laid out as Codewhale's source
 * at tag v0.10.5 (commit fbfb047) declares them: `<home>/sessions/<id>.json` a `SavedSession`
 * (`crates/engine/src/session_manager.rs`), compact JSON with `schema_version: 2`, `metadata`, `messages` and a
 * `SessionJournal` whose entries chain from `leaf_id` through `parent_id` with `created_at` stamps
 * (`crates/runtime/src/session_tree.rs`); tool results are `role: "user"` messages with a `tool_result` block;
 * `<home>/sessions/<id>/approval_receipts.jsonl` asked / decided records (`crates/engine/src/approval_log.rs`);
 * sub-agent transcripts under `<workspace>/.codewhale/state/subagent-transcripts/<sha256(agent_id)>.jsonl`
 * (`crates/engine/src/tools/subagent/mod.rs`). Nothing was installed or run.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** Unix ms of the main story's first prompt (2026-12-20 10:00:00 UTC). */
export const T0 = Date.UTC(2026, 11, 20, 10, 0, 0);
export const MAIN_ID = "7a2d4c1e-9b3f-4e6a-8c5d-1f0e9d8c7b6a";
export const OLD_ID = "1c3e5a7b-2d4f-4a6b-9c8d-0e1f2a3b4c5d";
export const OTHER_ID = "2d4f6a8b-3e5a-4b7c-8d9e-0f1a2b3c4d5e";
export const AGENT_ID = "agent_5f1e2d3c4b6a";
export const AGENT_CALL = "call_agent_1";

const iso = (ms) => new Date(ms).toISOString();
const text = (t) => ({ type: "text", text: t });
const use = (id, name, input) => ({ type: "tool_use", id, name, input });
const result = (id, content, isError = false) => ({ type: "tool_result", tool_use_id: id, content, ...(isError ? { is_error: true } : {}) });
const asst = (blocks) => ({ role: "assistant", content: blocks });
const toolResultMsg = (block) => ({ role: "user", content: [block] });

/** A SavedSession with a journal mirroring `messages` (each message stamped). */
export function session(metadata, messages, { journal = true } = {}) {
  const out = {
    schema_version: 2,
    metadata: {
      id: metadata.id,
      title: metadata.title ?? "New Session",
      title_is_custom: metadata.title_is_custom ?? false,
      created_at: iso(metadata.created ?? T0),
      updated_at: iso(metadata.updated ?? T0),
      message_count: messages.length,
      total_tokens: 0,
      model: "deepseek-chat",
      model_provider: "deepseek",
      workspace: metadata.workspace,
      mode: "work",
      cost: {},
      cumulative_turn_secs: 0,
      archived: metadata.archived ?? false,
      spawn_depth: 0,
      ...(metadata.parent_session_id ? { parent_session_id: metadata.parent_session_id } : {}),
    },
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
  };
  if (journal) {
    const entries = [];
    let parent_id;
    for (const [i, m] of messages.entries()) {
      const id = `entry-${i + 1}`;
      entries.push({ id, ...(parent_id ? { parent_id } : {}), kind: "message", message: { role: m.role, content: m.content }, created_at: iso(m.at ?? T0), spawn_depth: 0 });
      parent_id = id;
    }
    out.journal = { entries, leaf_id: parent_id ?? null, schema_version: 1, spawn_depth: 0 };
  }
  return out;
}

/** The main story: `root` is the folder Codewhale ran in. */
export function mainStory(root) {
  const msgs = [];
  let at = T0;
  const add = (offset, message) => {
    msgs.push({ ...message, at: T0 + offset });
  };
  const abs = (...p) => path.join(root, ...p);

  add(0, { role: "user", content: [text("Make sum handle empty arguments"), text("<turn_meta>\nCurrent local date: 2026-12-20\n</turn_meta>")] });
  add(10_000, asst([use("c1", "list_dir", { path: "." })]));
  add(11_000, toolResultMsg(result("c1", "src/\n  sum.ts\n")));
  add(20_000, asst([use("c2", "read", { path: "src/sum.ts" })]));
  add(21_000, toolResultMsg(result("c2", "[lines 1-3 of 3 | 54 bytes | truncated=false]\n1: export function sum(a, b) {\n2:   return a + b;\n3: }")));

  // edit: diff with +2 -1
  add(30_000, asst([use("c3", "edit", { path: "src/sum.ts", edits: [{ oldText: "  return a + b;", newText: "  return args.reduce((s, n) => s + n, 0);\n  // empty: 0" }] })]));
  add(31_000, toolResultMsg(result("c3", "Successfully replaced 1 block(s) in src/sum.ts.\n--- a/src/sum.ts\n+++ b/src/sum.ts\n@@ -1,3 +1,4 @@\n export function sum(a, b) {\n-  return a + b;\n+  return args.reduce((s, n) => s + n, 0);\n+  // empty: 0\n }")));

  // write a new test file: Created, diff of 7 added lines
  const testContent = "import { sum } from '../src/sum';\ntest.skip('empty', () => {\n  expect(sum()).toBe(0);\n});\ntest('two', () => {\n  expect(sum(1, 2)).toBe(3);\n});\n";
  const testLines = testContent.split("\n").slice(0, -1);
  const testDiff = `--- a/tests/sum.test.ts\n+++ b/tests/sum.test.ts\n@@ -0,0 +1,${testLines.length} @@\n${testLines.map((l) => `+${l}`).join("\n")}`;
  add(40_000, asst([use("c4", "write", { path: "tests/sum.test.ts", content: testContent })]));
  add(41_000, toolResultMsg(result("c4", `Created tests/sum.test.ts (${testContent.length} bytes)\n${testDiff}`)));

  // first test run fails (exit 1)
  add(50_000, asst([use("c5", "bash", { command: "npm test", description: "Run tests" })]));
  add(51_000, toolResultMsg(result("c5", "Error: FAIL tests/sum.test.ts\nTests: 1 failed, 1 passed\n\nCommand exited with code 1", true)));

  // un-skip the test: +1 -1
  add(60_000, asst([use("c6", "edit", { path: "tests/sum.test.ts", edits: [{ oldText: "test.skip('empty'", newText: "test('empty'" }] })]));
  add(61_000, toolResultMsg(result("c6", "Successfully replaced 1 block(s) in tests/sum.test.ts.\n--- a/tests/sum.test.ts\n+++ b/tests/sum.test.ts\n@@ -1,4 +1,4 @@\n import { sum } from '../src/sum';\n-test.skip('empty', () => {\n+test('empty', () => {\n   expect(sum()).toBe(0);\n });")));

  // a failed edit (search not found)
  add(62_000, asst([use("c7", "edit", { path: "README.md", edits: [{ oldText: "no such text", newText: "x" }] })]));
  add(63_000, toolResultMsg(result("c7", "Error: Search string not found in README.md. Recovery: call `read` with path=\"README.md\".", true)));

  // second test run passes (exit 0)
  add(70_000, asst([use("c8", "bash", { command: "npm test", description: "Run tests" })]));
  add(71_000, toolResultMsg(result("c8", "PASS tests/sum.test.ts\nTests: 2 passed, 2 total")));

  // denied command: never ran
  add(80_000, asst([use("c9", "bash", { command: "rm -rf dist", description: "Clean" })]));
  add(81_000, toolResultMsg(result("c9", "Error: Tool 'bash' denied by user", true)));

  // force push fails with exit 128
  add(90_000, asst([use("c10", "bash", { command: "git push --force origin main", description: "Push" })]));
  add(91_000, toolResultMsg(result("c10", "Error: To origin\n ! [rejected]\n\nCommand exited with code 128", true)));

  // moved to background
  add(100_000, asst([use("c11", "bash", { command: "npm run dev", description: "Dev server" })]));
  add(101_000, toolResultMsg(result("c11", "Still running after 30s (last output 2s ago; building); moved to the background as shell_abc (not killed).\n\nOutput so far:\nready")));

  // timed out
  add(110_000, asst([use("c12", "bash", { command: "sleep 600", description: "Wait" })]));
  add(111_000, toolResultMsg(result("c12", "Error: Command timed out after 30 seconds", true)));

  // aborted (killed): failed, no exit code
  add(120_000, asst([use("c13", "bash", { command: "npm run build", description: "Build" })]));
  add(121_000, toolResultMsg(result("c13", "Error: partial output\n\nCommand aborted. cancelled", true)));

  // no result at all
  add(130_000, asst([use("c14", "bash", { command: "npm run lint", description: "Lint" })]));

  // apply_patch: unified diff, +2 -0
  const patch = "--- a/src/parse.ts\n+++ b/src/parse.ts\n@@ -1,2 +1,4 @@\n export {};\n+export const parse = () => 1;\n+export default parse;\n";
  add(140_000, asst([use("c15", "apply_patch", { path: "src/parse.ts", patch })]));
  add(141_000, toolResultMsg(result("c15", JSON.stringify({ success: true, files_applied: 1, files_total: 1, hunks_applied: 1, hunks_total: 1, fuzz_used: 0, touched_files: ["src/parse.ts"], file_summaries: [{ path: "src/parse.ts", hunks: 1, hunks_applied: 1, fuzz_used: 0, hunks_with_fuzz: 0, created: false, deleted: false }], message: "Applied patch" }))));

  // overwrite an existing CI file: +1 -2
  add(150_000, asst([use("c16", "write", { path: ".github/workflows/ci.yml", content: "name: ci\n" })]));
  add(151_000, toolResultMsg(result("c16", "Successfully wrote 9 bytes to .github/workflows/ci.yml\n--- a/.github/workflows/ci.yml\n+++ b/.github/workflows/ci.yml\n@@ -1,2 +1,1 @@\n-name: old\n-run: test\n+name: ci")));

  // searches and reads
  add(160_000, asst([use("c17", "grep_files", { pattern: "sum", path: "src" })]));
  add(161_000, toolResultMsg(result("c17", "src/sum.ts:1: export function sum(...args) {")));
  add(162_000, asst([use("c18", "file_search", { query: "*.ts", path: "." })]));
  add(163_000, toolResultMsg(result("c18", "src/sum.ts\nsrc/parse.ts\ntests/sum.test.ts")));

  // edit outside the folder: +1 -1
  add(170_000, asst([use("c19", "edit", { path: "../outside.txt", edits: [{ oldText: "a", newText: "b" }] })]));
  add(171_000, toolResultMsg(result("c19", `Successfully replaced 1 block(s) in ../outside.txt.\n--- a/../outside.txt\n+++ b/../outside.txt\n@@ -1 +1 @@\n-a\n+b`)));

  // sub-agent start (its transcript artifact is written by writeCodewhaleSession)
  add(180_000, asst([use(AGENT_CALL, "agent", { action: "start", prompt: "Write src/avg.ts" })]));
  add(181_000, toolResultMsg(result(AGENT_CALL, JSON.stringify({ action: "start", agent_id: AGENT_ID, status: "completed" }))));

  // execute_tools (code mode): nested receipts name two calls; their inputs are not in the session
  add(190_000, asst([use("c20", "execute_tools", { code: "return tools.read({path:'src/sum.ts'})" })]));
  add(191_000, toolResultMsg(result("c20", JSON.stringify({ success: true, body: { return: "ok" }, calls: [{ tool: "read", status: "ok", ok: true, elapsed_ms: 4 }, { tool: "write", status: "ok", ok: true, elapsed_ms: 7 }], log: [] }))));

  // a runtime-owned user message (non-authoritative provenance) and a compaction checkpoint: not prompts
  add(200_000, { role: "user", content: [text("Restored sub-agent checkpoint"), text("<turn_meta>\nInput provenance: subagent_handoff (non-authoritative)\n</turn_meta>")] });
  add(201_000, { role: "user", content: [text("Codewhale handoff note: summary"), text("<!-- codewhale.compaction-checkpoint.v1 -->")] });

  // a second genuine prompt
  add(210_000, { role: "user", content: [text("Run the tests again")] });
  add(211_000, asst([text("Done: sum handles no arguments.")]));

  return session(
    { id: MAIN_ID, title: "Handle empty arguments", created: T0, updated: T0 + 211_000, workspace: root },
    msgs,
  );
}

/** The sub-agent's transcript artifact: a header line and message records, no times. */
export function subagentTranscript(agentId = AGENT_ID, root = "") {
  const write = `export const avg = (n: number[]) => n.length;\n`;
  const lines = [
    JSON.stringify({ kind: "subagent_transcript_header", schema_version: 2, agent_id: agentId }),
    JSON.stringify({ kind: "message", index: 0, message: { role: "user", content: [text("Write src/avg.ts")] } }),
    JSON.stringify({ kind: "message", index: 1, message: asst([use("s1", "write", { path: "src/avg.ts", content: write })]) }),
    JSON.stringify({ kind: "message", index: 2, message: toolResultMsg(result("s1", `Created src/avg.ts (${write.length} bytes)\n--- a/src/avg.ts\n+++ b/src/avg.ts\n@@ -0,0 +1 @@\n+${write.trimEnd()}`)) }),
  ];
  void root;
  return lines.join("\n") + "\n";
}

/** The path a sub-agent's transcript artifact lives at, under the workspace. */
export function subagentTranscriptPath(root, agentId = AGENT_ID) {
  const digest = createHash("sha256").update(agentId, "utf8").digest("hex");
  return path.join(root, ".codewhale", "state", "subagent-transcripts", `${digest}.jsonl`);
}

/** An older session without a journal (messages only), two days before; its times come from approval receipts. */
export function oldStory(root, id = OLD_ID) {
  const at = T0 - 172_800_000;
  const msgs = [
    { role: "user", content: [text("Rename the parser")], at },
    { role: "assistant", content: [use("o1", "read", { path: "src/parse.ts" })], at: at + 10_000 },
    { role: "user", content: [result("o1", "[lines 1-1 of 1 | 10 bytes | truncated=false]\n1: export {};")], at: at + 11_000 },
    { role: "assistant", content: [use("o2", "edit", { path: "src/parse.ts", edits: [{ oldText: "export {}", newText: "export const parse = () => 1;\nexport default parse;" }] })], at: at + 20_000 },
    { role: "user", content: [result("o2", "Successfully replaced 1 block(s) in src/parse.ts.\n--- a/src/parse.ts\n+++ b/src/parse.ts\n@@ -1 +1,2 @@\n-export {}\n+export const parse = () => 1;\n+export default parse;")], at: at + 21_000 },
    { role: "assistant", content: [use("o3", "bash", { command: "npm test" })], at: at + 30_000 },
    { role: "user", content: [result("o3", "Tests: 2 passed, 2 total")], at: at + 31_000 },
  ];
  return session({ id, title: "Rename the parser", created: at, updated: at + 31_000, workspace: root }, msgs, { journal: false });
}

/** Approval receipts for the old session: one decided record per call. */
export function oldReceipts() {
  const at = T0 - 172_800_000;
  return [
    { phase: "asked", approval_id: "o2", tool_call_id: "o2", tool_name: "edit", created_at: iso(at + 19_000) },
    { phase: "decided", approval_id: "o2", tool_call_id: "o2", outcome: "approved_once", created_at: iso(at + 20_000), decided_by: "user" },
    { phase: "asked", approval_id: "o3", tool_call_id: "o3", tool_name: "bash", created_at: iso(at + 29_000) },
    { phase: "decided", approval_id: "o3", tool_call_id: "o3", outcome: "approved_once", created_at: iso(at + 30_000), decided_by: "user" },
  ];
}

/** An archived session and an empty auto-created stub: neither is listed. */
export function hiddenSessions(root) {
  return [
    session({ id: "archived-1", title: "Old work", created: T0 - 500_000, updated: T0 - 400_000, workspace: root, archived: true }, [
      { role: "user", content: [text("Archived prompt")], at: T0 - 500_000 },
      { role: "assistant", content: [text("archived")], at: T0 - 490_000 },
    ]),
    session({ id: "empty-1", title: "New Session", created: T0, updated: T0, workspace: root }, []),
  ];
}

/**
 * Writes a SavedSession to `<sessionsDir>/<metadata.id>.json`; optional `{ receipts, subagents }` write its
 * approval receipts and sub-agent transcripts (under `metadata.workspace`).
 */
export function writeCodewhaleSession(sessionsDir, saved, options = {}) {
  fs.mkdirSync(sessionsDir, { recursive: true });
  const id = saved.metadata.id;
  const file = path.join(sessionsDir, `${id}.json`);
  fs.writeFileSync(file, JSON.stringify(saved));
  if (options.receipts) {
    const dir = path.join(sessionsDir, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "approval_receipts.jsonl"), options.receipts.map((r) => JSON.stringify(r)).join("\n") + "\n");
  }
  if (options.subagents) {
    const file2 = subagentTranscriptPath(saved.metadata.workspace);
    fs.mkdirSync(path.dirname(file2), { recursive: true });
    fs.writeFileSync(file2, options.subagents);
  }
  return file;
}
