// Hand-written Codebuff chats, from the public snapshot at HEAD 9d361ed (9d361eda4ed457c1d095e5583a1b48cf9f6245ce, 2026-12-22): chat-messages.json (ChatMessage[]
// as the CLI's store keeps it), run-state.json (RunState with sessionState.fileContext and mainAgentState.messageHistory:
// user/assistant/tool messages with sentAt, tool-call parts and ToolResultOutput[]), chat-title.txt. They are not a
// recording: each block, result and time is written to match cli/src/types/chat.ts, cli/src/utils/sdk-event-handlers.ts,
// message-block-helpers.ts, codebuff-client.ts and sdk/src/tools/{change-file,apply-patch,run-terminal-command}.ts.
import fs from "node:fs";
import path from "node:path";

/** Chat ids are the CLI's getCurrentChatId(): an ISO time with `:` written as `-`. */
export const MAIN_ID = "2026-12-20T12-00-00.000Z";
export const OLD_ID = "2026-12-19T09-30-00.000Z";
export const OTHER_ID = "2026-12-20T08-00-00.000Z";

/** Unix ms for 2026-12-20T12:0m:0sZ. */
export const ts = (m, s = 0) => Date.UTC(2026, 11, 20, 12, m, s);
const hhmm = (ms) => `${String(new Date(ms).getUTCHours()).padStart(2, "0")}:${String(new Date(ms).getUTCMinutes()).padStart(2, "0")}`;

const json = (value) => [{ type: "json", value }];

/** A chat's messages and its run-state history built together, step by step. */
class Story {
  constructor(root) {
    this.root = root;
    this.messages = [];
    this.history = [];
    this.n = 0;
    this.at = ts(0);
  }
  tick(ms) {
    this.at = ms;
    return ms;
  }
  user(text, ms) {
    this.tick(ms);
    this.messages.push({ id: `user-${this.n++}`, variant: "user", content: text, timestamp: hhmm(ms) });
    this.history.push({ role: "user", content: [{ type: "text", text }], tags: ["USER_PROMPT"], sentAt: ms });
  }
  ai(text, ms) {
    this.tick(ms);
    this.messages.push({ id: `ai-${this.n++}`, variant: "ai", content: text, blocks: [{ type: "text", content: text, textType: "text" }], timestamp: hhmm(ms) });
    this.history.push({ role: "assistant", content: [{ type: "text", text }], sentAt: ms });
  }
  /** A tool call: its chat block (with the UI's `output` string) and its history call + result. `value` undefined = no result in history. */
  tool(toolName, input, value, ms, opts = {}) {
    this.tick(ms);
    const toolCallId = opts.id ?? `call-${++this.n}`;
    const block = { type: "tool", toolCallId, toolName, input, ...(opts.output !== undefined ? { output: opts.output } : {}) };
    if (opts.nest) {
      // A sub-agent's call: inside its agent block, in the message that holds it.
      opts.nest.blocks.push(block);
      opts.nest.subAgentCount = (opts.nest.subAgentCount ?? 0) + 1;
    } else {
      const last = this.messages[this.messages.length - 1];
      if (!last || last.variant !== "ai") {
        this.messages.push({ id: `ai-${this.n++}`, variant: "ai", content: "", blocks: [], timestamp: hhmm(ms) });
      }
      this.messages[this.messages.length - 1].blocks.push(block);
    }
    this.history.push({ role: "assistant", content: [{ type: "tool-call", toolCallId, toolName, input }], sentAt: ms });
    if (value !== undefined) this.history.push({ role: "tool", toolCallId, toolName, content: json(value) });
    return block;
  }
  /** A sub-agent block inside the last AI message; returns it for nested calls. */
  subagent(agentType, ms, prompt = "fix it") {
    const last = this.messages[this.messages.length - 1];
    const block = { type: "agent", agentId: `agent-${++this.n}`, agentName: agentType, agentType, content: "", status: "complete", initialPrompt: prompt, blocks: [] };
    last.blocks.push(block);
    return block;
  }
  runState(extra = {}) {
    return {
      output: { type: "lastMessage", value: [] },
      traceSessionId: "trace-1",
      sessionState: {
        fileContext: { projectRoot: this.root, cwd: this.root, fileTree: [], fileTokenScores: {}, knowledgeFiles: {}, agentTemplates: {}, customToolDefinitions: {}, gitChanges: {} },
        mainAgentState: { agentId: "main-agent", agentType: "base", agentContext: {}, ancestorRunIds: [], subagents: [], childRunIds: [], messageHistory: this.history, lastActivityAt: this.at, stepsRemaining: 10, creditsUsed: 0, directCreditsUsed: 0, systemPrompt: "", toolDefinitions: {}, contextTokenCount: 0 },
      },
      ...extra,
    };
  }
}

const termOut = (v) => {
  if ("errorMessage" in v) return v.errorMessage;
  if (v.processId !== undefined) return `command: ${v.command}\nprocessId: ${v.processId}\nbackgroundProcessStatus: ${v.backgroundProcessStatus}\nstdoutPath: ${v.stdoutPath ?? ""}\nstderrPath: ${v.stderrPath ?? ""}\nmessage: ${v.message ?? ""}`;
  return [v.stdout ?? "", v.stderr ?? ""].join("");
};

/**
 * The main chat: edits, reads, searches, commands (fail then pass), an apply_patch, a failed edit, a proposed edit,
 * a user-run `!` command, a timed-out command, a background command, a missing result, a sub-agent with its own edit,
 * and an interrupted one. `edit` lines:
 * - str_replace src/sum.ts: +1 -1 (rounding)
 * - write_file docs/sum.md: +3 (new)
 * - apply_patch tests/sum.test.ts: +2 -1 with a `.skip` added
 * - str_replace src/gone.ts: failed (errorMessage in run-state)
 * - propose_str_replace: a proposal, not an edit
 * - sub-agent's write_file src/sub.ts: +2
 */
export function mainStory(root) {
  const s = new Story(root);
  s.user("Fix the rounding in sum() and run the tests", ts(0));
  s.ai("I'll look at sum() first.", ts(0, 1));
  s.tool("read_files", { paths: [{ path: "src/sum.ts" }] }, [{ path: "src/sum.ts", content: "export function sum(a, b) { return a + b; }" }], ts(0, 2), { output: "- path: src/sum.ts\n  content: |\n    export function sum(a, b) { return a + b; }" });
  s.tool("code_search", { pattern: "function sum", flags: "-l" }, { stdout: "src/sum.ts\n", exitCode: 0, message: "Found 1 result" }, ts(0, 3), { output: "stdout: |\n  src/sum.ts\nstderr: \"\"\nexitCode: 0\nmessage: Found 1 result" });
  s.tool("glob", { pattern: "**/*.test.ts" }, { files: ["tests/sum.test.ts"], count: 1, message: "Found 1 file" }, ts(0, 4), { output: "files:\n  - tests/sum.test.ts\ncount: 1\nmessage: Found 1 file" });
  // str_replace: old 2 lines → new 2 lines (+1 -1: the return line changed).
  s.tool("str_replace", { path: "src/sum.ts", replacements: [{ oldString: "  const r = a + b\n  return r", newString: "  const r = Math.round((a + b) * 100) / 100\n  return r" }] }, { file: "src/sum.ts", message: "String replace applied successfully." }, ts(0, 5), { output: 'file: src/sum.ts\nmessage: "String replace applied successfully."' });
  // write_file: a new doc, 3 lines.
  s.tool("write_file", { path: "docs/sum.md", content: "# sum\n\nRounds to 2 decimals.\n" }, { file: "docs/sum.md", message: "Created file successfully." }, ts(0, 6), { output: 'file: docs/sum.md\nmessage: "Created file successfully."' });
  // run_terminal_command: tests fail.
  s.tool("run_terminal_command", { command: "npm test", process_type: "SYNC", cwd: undefined, timeout_seconds: 30 }, { command: "npm test", stdout: "1 failed\n", stderr: "", exitCode: 1 }, ts(0, 7), { output: "1 failed\n" });
  // apply_patch: update tests/sum.test.ts, +2 -1, a skip added.
  const patch = "@@ -1,2 +1,3 @@\n-import { sum } from '../src/sum'\n-test('rounds', () => {\n+import { sum } from '../src/sum'\n+test.skip('rounds', () => {\n+  expect(sum(0.1, 0.2)).toBe(0.3)\n";
  s.tool("apply_patch", { operation: { type: "update_file", path: "tests/sum.test.ts", diff: patch } }, { message: "Updated tests/sum.test.ts", applied: [{ file: "tests/sum.test.ts", action: "update" }] }, ts(0, 8), { output: "message: Updated tests/sum.test.ts\napplied:\n  - file: tests/sum.test.ts\n    action: update" });
  // A failed edit: oldString not found → errorMessage.
  s.tool("str_replace", { path: "src/gone.ts", replacements: [{ oldString: "x", newString: "y" }] }, { file: "src/gone.ts", errorMessage: "String not found in file: x" }, ts(0, 9), { output: "String not found in file: x" });
  // A proposal (implementor): never written to disk.
  s.tool("propose_str_replace", { path: "src/sum.ts", replacements: [{ oldString: "const r = a + b", newString: "const r = a + b + 0" }] }, { file: "src/sum.ts", message: "Proposed string replacement", unifiedDiff: "@@ -1 +1 @@\n-  const r = a + b\n+  const r = a + b + 0" }, ts(0, 10), { output: "file: src/sum.ts\nmessage: Proposed string replacement\nunifiedDiff: |\n  @@ -1 +1 @@\n  -  const r = a + b\n  +  const r = a + b + 0" });
  // A sub-agent (spawn_agents makes an agent block, not a tool block); its own write_file is nested inside it.
  s.ai("Let me have a helper write the sub-module.", ts(0, 11));
  const sub = s.subagent("editor-implementor", ts(0, 12));
  // The sub-agent's call is in the chat only (run-state keeps the root agent's history): its output string is all there is.
  s.tool("write_file", { path: "src/sub.ts", content: "export const a = 1\nexport const b = 2\n" }, undefined, ts(0, 13), { output: 'file: src/sub.ts\nmessage: "Created file successfully."', nest: sub });
  // The person's own `!` command: a bash-result message, not the agent's.
  s.messages.push({ id: "bash-result-user-1", variant: "ai", content: "", blocks: [{ type: "tool", toolCallId: "user-bash-1", toolName: "run_terminal_command", input: { command: "rm -rf build" }, output: "" }], timestamp: hhmm(ts(0, 14)) });
  // The agent's next commands.
  s.tool("run_terminal_command", { command: "npm test", process_type: "SYNC" }, { command: "npm test", stdout: "3 pass\n0 fail\n", stderr: "", exitCode: 0 }, ts(0, 15), { output: "3 pass\n0 fail\n" });
  s.tool("run_terminal_command", { command: "git push --force origin fix", process_type: "SYNC" }, { command: "git push --force origin fix", stdout: "forced update\n", stderr: "", exitCode: 0 }, ts(0, 16), { output: "forced update\n" });
  // Timed out: message, no exitCode.
  s.tool("run_terminal_command", { command: "sleep 999", process_type: "SYNC", timeout_seconds: 30 }, { command: "sleep 999", stdout: "", message: "Command timed out after 30 seconds. For long-running work, run it with process_type BACKGROUND, redirecting its output to a log, then read the log." }, ts(0, 17), { output: "Command timed out after 30 seconds. For long-running work, run it with process_type BACKGROUND, redirecting its output to a log, then read the log." });
  // Background: started, not how it ended.
  s.tool("run_terminal_command", { command: "npm run dev", process_type: "BACKGROUND" }, { command: "npm run dev", processId: 4242, backgroundProcessStatus: "running", stdoutPath: "/tmp/out.log", stderrPath: "/tmp/err.log", message: "Started background command." }, ts(0, 18), { output: "command: npm run dev\nprocessId: 4242\nbackgroundProcessStatus: running\nmessage: Started background command." });
  // No result (the chat ended while it ran).
  s.tool("run_terminal_command", { command: "npm run lint", process_type: "SYNC" }, undefined, ts(0, 19), { output: "" });
  // A spawn failure: never ran.
  s.tool("run_terminal_command", { command: "make", process_type: "SYNC" }, { command: "make", errorMessage: "Working directory does not exist: /work/app/nowhere" }, ts(0, 20), { output: "Working directory does not exist: /work/app/nowhere" });
  // A command killed by a signal: exitCode absent, no message.
  s.tool("run_terminal_command", { command: "kill -9 $$", process_type: "SYNC" }, { command: "kill -9 $$", stdout: "" }, ts(0, 21), { output: "" });
  // A new-file apply_patch (create_file): +2.
  s.tool("apply_patch", { operation: { type: "create_file", path: "src/new.ts", diff: "+export const n = 1\n+export const m = 2\n" } }, { message: "Created src/new.ts", applied: [{ file: "src/new.ts", action: "add" }] }, ts(0, 22), { output: "message: Created src/new.ts\napplied:\n  - file: src/new.ts\n    action: add" });
  // A failed apply_patch.
  s.tool("apply_patch", { operation: { type: "update_file", path: "src/broken.ts", diff: "@@ -1 +1 @@\n-a\n+b\n" } }, { errorMessage: "Failed to apply patch to src/broken.ts" }, ts(0, 23), { output: "Failed to apply patch to src/broken.ts" });
  s.ai("Done: tests pass now.", ts(0, 24));
  return s;
}

/** A second, older chat in the same folder: one str_replace (+3 -0). */
export function oldStory(root) {
  const s = new Story(root);
  s.user("Add a changelog entry", ts(0));
  s.ai("Adding it.", ts(0, 1));
  s.tool("str_replace", { path: "CHANGELOG.md", replacements: [{ oldString: "# Changelog\n", newString: "# Changelog\n\n## 0.1.0\n- sum() rounds to 2 decimals\n" }] }, { file: "CHANGELOG.md", message: "String replace applied successfully." }, ts(0, 2), { output: 'file: CHANGELOG.md\nmessage: "String replace applied successfully."' });
  return s;
}

/** A chat in another folder. */
export function otherStory(root) {
  const s = new Story(root);
  s.user("hi", ts(0));
  s.ai("hello", ts(0, 1));
  return s;
}

/** Writes a chat folder: chat-messages.json, run-state.json (unless null), chat-title.txt (optional). Returns its folder. */
export function writeCodebuffChat(configDir, base, id, story, options = {}) {
  const dir = path.join(configDir, "projects", base, "chats", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "chat-messages.json"), JSON.stringify(story.messages));
  if (options.runState !== null) fs.writeFileSync(path.join(dir, "run-state.json"), JSON.stringify(options.runState ?? story.runState()));
  if (options.title) fs.writeFileSync(path.join(dir, "chat-title.txt"), options.title);
  return dir;
}
