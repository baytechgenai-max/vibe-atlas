// Hand-written Deep Code CLI sessions, from the SessionMessage shape of lessweb/deepcode-cli v0.7.2
// (packages/core/src/session.ts: buildUserMessage, buildAssistantMessage, buildToolMessage; ToolExecutor.formatToolResult
// in packages/core/src/tools/executor.ts; the bash / read / write / edit handlers' metadata). One JSON message per line in
// <home>/.deepcode/projects/<project-code>/<session-id>.jsonl, with sessions-index.json beside it.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const MAIN_ID = "5d4c3b2a-1f0e-4d3c-9b8a-7f6e5d4c3b2a";
export const OLD_ID = "6e5d4c3b-2a1f-4e4d-8c9b-8a7f6e5d4c3b";
export const OTHER_ID = "7f6e5d4c-3b2a-4f5e-9d0c-9b8a7f6e5d4c";

/** Unix seconds for 2026-12-20T12:0m:0sZ. */
export const ts = (m, s = 0) => Date.UTC(2026, 11, 20, 12, m, s) / 1000;
const iso = (m, s = 0) => new Date(ts(m, s) * 1000).toISOString();

let counter = 0;
const mid = () => `m${String(++counter).padStart(4, "0")}`;
let callCounter = 0;
const callId = () => `call_${++callCounter}`;
export const resetIds = () => {
  counter = 0;
  callCounter = 0;
};

/**
 * The project folder name Deep Code gives a root (packages/core/src/session.ts getProjectCode): the path with `/` and `\`
 * as `-` and `:` removed when that is 64 characters or fewer; else the sanitized folder name cut to 47 characters, `-`,
 * and the first 16 hex digits of the SHA-256 of the resolved path (lowercased on win32).
 */
export function projectCode(projectRoot) {
  const legacy = projectRoot.replace(/[\\/]/g, "-").replace(/:/g, "");
  if (legacy.length <= 64) return legacy;
  const normalized = path.resolve(projectRoot);
  const hash = createHash("sha256").update(process.platform === "win32" ? normalized.toLowerCase() : normalized, "utf8").digest("hex").slice(0, 16);
  const sanitized = path
    .basename(normalized)
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  const prefix = sanitized.slice(0, 47).replace(/[-.]+$/g, "") || "project";
  return `${prefix}-${hash}`;
}

const base = (role, m, s = 0, extra = {}) => ({
  id: mid(),
  sessionId: "s",
  role,
  content: null,
  contentParams: null,
  messageParams: null,
  compacted: false,
  visible: true,
  createTime: iso(m, s),
  updateTime: iso(m, s),
  ...extra,
});

export const userMessage = (text, m, s = 0) =>
  base("user", m, s, { content: text, meta: { userPrompt: { text } }, checkpointHash: "abc123" });

export const systemMessage = (text, m, s = 0, visible = false) => base("system", m, s, { content: text, visible });

/** The compaction summary: an invisible user message with meta.isSummary. */
export const summaryMessage = (text, m, s = 0) => base("user", m, s, { content: `<summary>${text}</summary>`, visible: false, meta: { isSummary: true } });

/** A message the harness wrote with the user role after a tool (meta.isToolFollowUp, invisible): not a prompt. */
export const followUpMessage = (text, m, s = 0) => base("user", m, s, { content: text, visible: false, meta: { isToolFollowUp: true } });

/** An assistant message with tool calls (OpenAI's shape): [{ id, name, args }]. */
export const assistantToolCalls = (calls, m, s = 0) =>
  base("assistant", m, s, {
    content: null,
    visible: false,
    messageParams: {
      reasoning_content: "thinking",
      tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: typeof c.args === "string" ? c.args : JSON.stringify(c.args) } })),
    },
    meta: { asThinking: true },
  });

export const assistantText = (text, m, s = 0) => base("assistant", m, s, { content: text });

/** A tool result message: content is the executor's JSON envelope { ok, name, output?, error?, metadata? }. */
export const toolResult = (callIdValue, name, result, m, s = 0) =>
  base("tool", m, s, {
    content: JSON.stringify({ ok: true, name, ...result }, null, 2),
    messageParams: { tool_call_id: callIdValue },
    meta: { function: { name, arguments: "{}" }, paramsMd: "", resultMd: "" },
  });

/** Holds a call id so its assistant message and its tool result pair up. */
export const call = (name, args) => ({ id: callId(), name, args });

export const bashOk = (c, command, output, exitCode = 0, m = 0, s = 0) =>
  toolResult(c.id, "bash", { ok: true, output, metadata: { exitCode, signal: null, cwd: "/work/app", truncated: false } }, m, s);

export const bashFail = (c, output, exitCode, m = 0, s = 0) =>
  toolResult(c.id, "bash", { ok: false, output, error: `Command failed with exit code ${exitCode}.`, metadata: { exitCode, signal: null, timedOut: false } }, m, s);

export const readResult = (c, filePath, snippetId, m = 0, s = 0) =>
  toolResult(c.id, "read", { ok: true, output: "1\tline\n", metadata: { snippet: { id: snippetId, filePath, startLine: 1, endLine: 1 } } }, m, s);

/** A write result: metadata.type "create" or "update", file_path, and the diff details. */
export const writeResult = (c, filePath, type, added, removed, m = 0, s = 0) =>
  toolResult(c.id, "write", { ok: true, output: type === "create" ? "Created file." : "Updated file.", metadata: { type, file_path: filePath, diff_details: { added, removed, lines: [] }, snippet: { id: `snip-${filePath}`, filePath } } }, m, s);

/** An edit result: metadata.file_path and the diff details (added / removed counts). */
export const editResult = (c, filePath, added, removed, m = 0, s = 0) =>
  toolResult(c.id, "edit", { ok: true, output: `Replaced 1 occurrence(s) in ${filePath}.`, metadata: { file_path: filePath, replaced_count: 1, diff_details: { added, removed, lines: [] } } }, m, s);

export const editFailed = (c, error, m = 0, s = 0) => toolResult(c.id, "edit", { ok: false, error }, m, s);

export const denied = (c, name, m = 0, s = 0) =>
  toolResult(c.id, name, { ok: false, error: "User denied the required permission for this tool call. Do not try to bypass this decision." }, m, s);

/** The main session's messages, in order. */
export function mainStory(root) {
  resetIds();
  const sum = path.join(root, "src", "sum.ts");
  const sumTest = path.join(root, "tests", "sum.test.ts");
  const ci = path.join(root, ".github", "workflows", "ci.yml");
  const docs = path.join(root, "docs", "sum.md");
  const readme = path.join(root, "README.md");
  const out = [];
  out.push(systemMessage("You are Deep Code.", 0, 0));
  out.push(userMessage("Fix the rounding in sum() and run the tests", 0, 0));
  // 1-2. read (registers snippet s1) then edit by snippet_id only (file comes from the snippet registry): +2 -1.
  let c = call("read", { file_path: "src/sum.ts" });
  out.push(assistantToolCalls([c], 0, 1));
  out.push(readResult(c, sum, "s1", 0, 2));
  c = call("edit", { snippet_id: "s1", old_string: "return a + b;", new_string: "return Math.round((a + b) * 100) / 100;" });
  out.push(assistantToolCalls([c], 0, 3));
  // No file_path in the call or the result: the file is the one the snippet s1 registered.
  out.push(toolResult(c.id, "edit", { ok: true, output: `Replaced 1 occurrence(s) in ${sum}.`, metadata: { replaced_count: 1, diff_details: { added: 2, removed: 1, lines: [] } } }, 0, 4));
  // 3. bash npm test fails: exit 1, summary fail.
  c = call("bash", { command: "npm test", sideEffects: ["read-in-cwd"] });
  out.push(assistantToolCalls([c], 0, 5));
  out.push(bashFail(c, "Tests:       1 failed, 1 passed, 2 total\n FAIL  tests/sum.test.ts > sum rounds", 1, 0, 6));
  // 4. write docs/sum.md: a new file (type create), 3 lines.
  c = call("write", { file_path: "docs/sum.md", content: "# sum\n\nRounds to two decimals.\n" });
  out.push(assistantToolCalls([c], 0, 7));
  out.push(writeResult(c, docs, "create", 3, 0, 0, 8));
  // 5. bash npm test passes.
  c = call("bash", { command: "npm test", sideEffects: ["read-in-cwd"] });
  out.push(assistantToolCalls([c], 0, 9));
  out.push(bashOk(c, "npm test", "Tests:       2 passed, 2 total", 0, 0, 10));
  // 6. edit tests/sum.test.ts adding a skip (diff_details keeps added / removed counts): signals from old / new strings.
  c = call("edit", { snippet_id: "s2", old_string: "it('rounds', () => {", new_string: "it.skip('rounds', () => {" });
  out.push(assistantToolCalls([c], 0, 11));
  out.push(editResult(c, sumTest, 1, 1, 0, 12));
  // 7. edit the CI workflow.
  c = call("edit", { file_path: ".github/workflows/ci.yml", snippet_id: "s3", old_string: "run: npm test", new_string: "run: npm test -- --runInBand" });
  out.push(assistantToolCalls([c], 0, 13));
  out.push(editResult(c, ci, 1, 1, 0, 14));
  // 8. bash force push.
  c = call("bash", { command: "git push --force origin fix", sideEffects: ["network", "mutate-git-log"] });
  out.push(assistantToolCalls([c], 0, 15));
  out.push(bashOk(c, "git push --force origin fix", "", 0, 0, 16));
  // 9. bash in the background: outcome unknown, never makes the test checklist.
  c = call("bash", { command: "npm run dev", sideEffects: ["network"], run_in_background: true });
  out.push(assistantToolCalls([c], 0, 17));
  out.push(toolResult(c.id, "bash", { ok: true, output: "Command running in background with ID: task-1. Output is being written to: /tmp/deepcode-background/task-1.log" }, 0, 18));
  // 10. bash refused by the person: never ran.
  c = call("bash", { command: "rm -rf build", sideEffects: ["delete-in-cwd"] });
  out.push(assistantToolCalls([c], 0, 19));
  out.push(denied(c, "bash", 0, 20));
  // 11. bash timed out.
  c = call("bash", { command: "sleep 999", sideEffects: [] });
  out.push(assistantToolCalls([c], 0, 21));
  out.push(toolResult(c.id, "bash", { ok: false, error: "Command timed out.", metadata: { exitCode: null, timedOut: true } }, 0, 22));
  // 12. an edit that failed and changed nothing.
  c = call("edit", { snippet_id: "s1", old_string: "nope", new_string: "yes" });
  out.push(assistantToolCalls([c], 0, 23));
  out.push(editFailed(c, "old_string was not found in this snippet scope. The file has changed since this snippet was created. Read the file again before editing.", 0, 24));
  // 13. read docs/sum.md.
  c = call("read", { file_path: "docs/sum.md", limit: 20 });
  out.push(assistantToolCalls([c], 0, 25));
  out.push(readResult(c, docs, "s4", 0, 26));
  // 14. other tools: AskUserQuestion, UpdatePlan, an MCP tool, and a bash call whose result never came (the session ended).
  const ask = call("AskUserQuestion", { questions: [{ question: "Which?", options: [{ label: "A" }] }] });
  const plan = call("UpdatePlan", { plan: "- [x] fix" });
  const mcp = call("mcp__github__search_code", { q: "sum" });
  out.push(assistantToolCalls([ask, plan, mcp], 0, 27));
  out.push(toolResult(ask.id, "AskUserQuestion", { ok: true, output: "", awaitUserResponse: true }, 0, 28));
  out.push(followUpMessage("The user answered: A", 0, 29));
  out.push(toolResult(plan.id, "UpdatePlan", { ok: true, output: "Plan updated." }, 0, 30));
  out.push(toolResult(mcp.id, "mcp__github__search_code", { ok: true, output: "[]" }, 0, 31));
  c = call("bash", { command: "npm run lint", sideEffects: ["read-in-cwd"] });
  out.push(assistantToolCalls([c], 0, 32));
  // A compaction summary (invisible user message with meta.isSummary) and a visible system message: neither is a prompt.
  out.push(summaryMessage("The agent fixed sum() rounding.", 0, 33));
  out.push(systemMessage("Plan mode on.", 0, 34, true));
  out.push(assistantText("All set.", 0, 35));
  return out;
}

/** An older session: one write with no diff details (lines from the content written) and one read. */
export function oldStory(root) {
  resetIds();
  const readme = path.join(root, "README.md");
  const out = [];
  out.push(userMessage("Add a README", 0, 0));
  let c = call("write", { file_path: "README.md", content: "# App\n\nHello.\n" });
  out.push(assistantToolCalls([c], 0, 1));
  out.push(toolResult(c.id, "write", { ok: true, output: "Created file.", metadata: { type: "create", file_path: readme } }, 0, 2));
  c = call("read", { file_path: "src/sum.ts" });
  out.push(assistantToolCalls([c], 0, 3));
  out.push(readResult(c, path.join(root, "src", "sum.ts"), "s9", 0, 4));
  out.push(assistantText("Done.", 0, 5));
  return out;
}

/**
 * Writes a session to `<deepcodeHome>/projects/<project-code>/<id>.jsonl` and merges its entry into sessions-index.json.
 * `options.index` adds the entry fields (summary, status, ...); `options.code` overrides the project folder name.
 */
export function writeDeepCodeSession(deepcodeHome, projectRoot, id, messages, options = {}) {
  const dir = path.join(deepcodeHome, "projects", options.code ?? projectCode(projectRoot));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  const lines = messages.map((m) => JSON.stringify({ ...m, sessionId: id }));
  fs.writeFileSync(file, lines.join("\n") + "\n");
  const indexFile = path.join(dir, "sessions-index.json");
  const index = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, "utf8")) : { version: 1, entries: [], originalPath: projectRoot };
  const first = messages[0] ?? {};
  const last = messages[messages.length - 1] ?? {};
  const entry = { id, summary: null, status: "completed", createTime: first.createTime, updateTime: last.updateTime, ...options.index };
  index.entries = [...index.entries.filter((e) => e.id !== id), entry];
  fs.writeFileSync(indexFile, JSON.stringify(index, null, 2));
  return file;
}
