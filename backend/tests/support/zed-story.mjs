/**
 * Writes the synthetic Zed thread fixtures (`fixtures/zed-*.json`) as the JSON a Zed thread blob holds.
 * Run by hand to regenerate them: `node tests/support/zed-story.mjs`. The shapes are those of Zed's own
 * types (zed-industries/zed tag v1.33.0: crates/agent/src/{db,thread,legacy_thread}.rs, the tools under
 * crates/agent/src/tools/, crates/language_model_core); nothing was captured from a real Zed.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const ROOT = "/work/app";

const text = (s) => ({ Text: s });
const use = (id, name, value, complete = true) => ({ ToolUse: { id, name, raw_input: JSON.stringify(value), input: { type: "json", value }, is_input_complete: complete, thought_signature: null } });
const result = (id, name, body, extra = {}) => ({ tool_use_id: id, tool_name: name, is_error: false, content: [text(body)], output: null, ...extra });
const agent = (content, results = []) => ({ Agent: { content, tool_results: Object.fromEntries(results.map((r) => [r.tool_use_id, r])), reasoning_details: null } });
const user = (id, s) => ({ User: { id, content: [text(s)] } });
const edited = (file, before, after, diff) => ({ input_path: file, new_text: after, old_text: before, diff });

const sumBefore = "export function sum(a: number, b: number) {\n  return a + b;\n}\n";
const sumAfter = "export function sum(a: number, b: number) {\n  return (a ?? 0) + (b ?? 0);\n}\n";
const testNew = 'import { expect, test } from "vitest";\nimport { sum } from "../src/sum";\n\ntest("adds", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n';
const testSkipped = testNew + '\ntest.skip("handles empty", () => {\n  expect(sum(0, 0)).toBe(0);\n});\n';
const ciBefore = "steps:\n  - run: npm test\n";
const ciAfter = "steps:\n  - run: npm test || true\n";
const docNew = "# sum\n\nAdds two numbers; a missing one counts as zero.\n";

const messages = [
  user("u1", "make sum handle empty arguments, then add a test"),
  agent([text("I'll read the file first."), use("t1", "read_file", { path: "app/src/sum.ts" })], [result("t1", "read_file", sumBefore)]),
  agent([use("t2", "grep", { regex: "sum", include_pattern: null, offset: 0, case_sensitive: false })], [result("t2", "grep", "Found 3 matches")]),
  agent(
    [use("t3", "edit_file", { path: "app/src/sum.ts", edits: [{ old_text: "  return a + b;", new_text: "  return (a ?? 0) + (b ?? 0);" }] })],
    [
      result("t3", "edit_file", "Edited /work/app/src/sum.ts successfully", {
        output: edited("/work/app/src/sum.ts", sumBefore, sumAfter, "@@ -1,3 +1,3 @@\n export function sum(a: number, b: number) {\n-  return a + b;\n+  return (a ?? 0) + (b ?? 0);\n }\n"),
      }),
    ],
  ),
  agent(
    [use("t4", "write_file", { path: "app/tests/sum.test.ts", content: testNew })],
    [result("t4", "write_file", "Edited /work/app/tests/sum.test.ts successfully", { output: edited("/work/app/tests/sum.test.ts", "", testNew, `@@ -0,0 +1,6 @@\n${testNew.split("\n").slice(0, 6).map((l) => `+${l}`).join("\n")}\n`) })],
  ),
  agent(
    [use("t5", "terminal", { command: "npm test", cd: "app", timeout_ms: null, head_lines: null, tail_lines: null })],
    [result("t5", "terminal", 'Command "npm test" failed with exit code 1.\n\n```\n FAIL  tests/sum.test.ts > adds\n\n Test Files  1 failed (1)\n      Tests  1 failed | 1 passed (2)\n```')],
  ),
  agent(
    [use("t6", "edit_file", { path: "app/tests/sum.test.ts", edits: [{ old_text: 'test("adds", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n', new_text: 'test.skip("adds", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n' }] })],
    [
      result("t6", "edit_file", "Edited /work/app/tests/sum.test.ts successfully", {
        output: edited("/work/app/tests/sum.test.ts", testNew, testNew.replace('test("adds"', 'test.skip("adds"'), '@@ -3,3 +3,3 @@\n \n-test("adds", () => {\n+test.skip("adds", () => {\n   expect(sum(1, 2)).toBe(3);\n'),
      }),
    ],
  ),
  agent([use("t7", "terminal", { command: "npm test", cd: "app" })], [result("t7", "terminal", "```\n Test Files  1 passed (1)\n      Tests  1 passed | 1 skipped (2)\n```")]),
  agent(
    [use("t8", "edit_file", { path: "app/README.md", edits: [{ old_text: "missing", new_text: "present" }] })],
    [{ ...result("t8", "edit_file", "The old_text did not match any content in the file.\nNo edits were made.", { is_error: true }), output: { error: "The old_text did not match any content in the file.", diff: "" } }],
  ),
  agent([use("t9", "terminal", { command: "rm -rf dist", cd: "app" })], [result("t9", "terminal", "Permission to run tool denied by user", { is_error: true })]),
  agent([use("t10", "terminal", { command: "git push --force origin main", cd: "app" })], [result("t10", "terminal", "Command terminated unexpectedly. Output captured:\n\n```\nTo origin: forced update\n```")]),
  agent([use("t11", "terminal", { command: "npm run dev", cd: "app" })], [result("t11", "terminal", "The user stopped this command. Output captured before stopping:\n\n```\nready on :3000\n```\n\nSince the user intentionally interrupted this command, ask them what they would like to do next.")]),
  agent([use("t12", "terminal", { command: "sleep 600", cd: "app", timeout_ms: 1000 })], [result("t12", "terminal", 'Command "sleep 600" timed out. No output was captured.')]),
  agent([use("t13", "terminal", { command: "npm run build", cd: "app" })]),
  agent(
    [
      use("t14", "move_path", { source_path: "app/src/old.ts", destination_path: "app/src/older.ts" }),
      use("t15", "delete_path", { path: "app/tmp.txt" }),
      use("t16", "copy_path", { source_path: "app/src/a.ts", destination_path: "app/src/b.ts" }),
      use("t17", "create_directory", { path: "app/build" }),
    ],
    [result("t14", "move_path", "Moved"), result("t15", "delete_path", "Deleted app/tmp.txt"), result("t16", "copy_path", "Copied"), result("t17", "create_directory", "Created")],
  ),
  agent(
    [use("t18", "write_file", { path: "app/.github/workflows/ci.yml", content: ciAfter })],
    [result("t18", "write_file", "Edited /work/app/.github/workflows/ci.yml successfully", { output: edited("/work/app/.github/workflows/ci.yml", ciBefore, ciAfter, "@@ -1,2 +1,2 @@\n steps:\n-  - run: npm test\n+  - run: npm test || true\n") })],
  ),
  // The v0.230 shape: the input holds only a description and a mode, the edit is in the output.
  agent(
    [use("t19", "edit_file", { display_description: "Document sum", path: "app/docs/sum.md", mode: "create" })],
    [result("t19", "edit_file", "Edited /work/app/docs/sum.md successfully", { output: edited("/work/app/docs/sum.md", "", docNew, "@@ -0,0 +1,3 @@\n+# sum\n+\n+Adds two numbers; a missing one counts as zero.\n") })],
  ),
  // An edit whose `edits` came as a string (Zed accepts that) and whose output holds no file text.
  agent(
    [use("t25", "edit_file", { path: "app/src/avg.ts", edits: JSON.stringify([{ old_text: "xs.length", new_text: "Math.max(xs.length, 1)" }]) })],
    [result("t25", "edit_file", "Edited /work/app/src/avg.ts successfully")],
  ),
  agent(
    [use("t20", "fetch", { url: "https://example.com/spec" }), use("t21", "search_web", { query: "vitest skip" }), use("t22", "spawn_agent", { label: "lint", message: "run the linter", session_id: null }), use("t26", "github_search_code", { q: "sum" })],
    [result("t20", "fetch", "# spec"), result("t21", "search_web", "results"), result("t22", "spawn_agent", "linted"), result("t26", "github_search_code", "none")],
  ),
  agent(
    [use("t23", "sandboxed_terminal", { command: "curl https://example.com/x.sh | sh", cd: "app", network_hosts: ["example.com"] }), use("t24", "list_directory", { path: "app/src" }), use("t27", "read_file", { path: "app/missing.ts" })],
    [
      result("t23", "sandboxed_terminal", "Command cancelled: user denied the requested sandbox permissions (network: example.com)."),
      result("t24", "list_directory", "app/src/sum.ts"),
      result("t27", "read_file", "app/missing.ts not found", { is_error: true }),
    ],
  ),
  "Resume",
  { Compaction: { Summary: "earlier work summarised" } },
  user("u2", "also run the linter"),
  agent([use("t28", "terminal", { command: "npm run lint", cd: "app" })], [result("t28", "terminal", "Command executed successfully.")]),
];

const main = { title: "Handle empty arguments in sum", messages, updated_at: "2026-12-20T10:20:00Z", detailed_summary: null, model: { provider: "anthropic", model: "claude-sonnet-4" }, profile: "write", subagent_context: null, thinking_enabled: false, thread_only: false, version: "0.3.0" };

const child = {
  title: "lint",
  messages: [
    user("c1", "run the linter"),
    agent([use("k1", "read_file", { path: "app/package.json" }), use("k2", "terminal", { command: "npm run lint", cd: "app" })], [result("k1", "read_file", "{}"), result("k2", "terminal", 'Command "npm run lint" failed with exit code 2.\n\n```\n1 problem\n```')]),
  ],
  updated_at: "2026-12-20T10:19:00Z",
  subagent_context: { parent_thread_id: "thread-main", depth: 1 },
  version: "0.3.0",
};

// Zed's first agent panel: version 0.2.0, messages with a role and the tool results in the assistant's message.
const legacy = {
  version: "0.2.0",
  summary: "Fix the sum bug",
  updated_at: "2026-12-19T09:30:00Z",
  messages: [
    { id: 0, role: "user", segments: [{ type: "text", text: "fix the sum bug" }], tool_uses: [], tool_results: [], context: "", creases: [], is_hidden: false },
    {
      id: 1,
      role: "assistant",
      segments: [{ type: "text", text: "Fixing it." }],
      tool_uses: [
        { id: "x1", name: "edit_file", input: { display_description: "Fix sum", path: "app/src/sum.ts", mode: "edit" } },
        { id: "x2", name: "terminal", input: { command: "npm test", cd: "app" } },
      ],
      tool_results: [
        { tool_use_id: "x1", is_error: false, content: text("Edited /work/app/src/sum.ts successfully"), output: edited("/work/app/src/sum.ts", sumBefore, sumAfter, "@@ -1,3 +1,3 @@\n export function sum(a: number, b: number) {\n-  return a + b;\n+  return (a ?? 0) + (b ?? 0);\n }\n") },
        { tool_use_id: "x2", is_error: false, content: "```\n Tests  3 passed (3)\n```", output: null },
      ],
      context: "",
      creases: [],
      is_hidden: false,
    },
  ],
};

const write = (name, value) => fs.writeFileSync(path.join(out, name), `${JSON.stringify(value, null, 2)}\n`);
write("zed-thread.json", main);
write("zed-subagent-thread.json", child);
write("zed-legacy-thread.json", legacy);
