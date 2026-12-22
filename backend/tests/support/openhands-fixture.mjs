// Hand-written OpenHands conversations, from the event models of software-agent-sdk 1.73.1 (openhands-sdk:
// MessageEvent, ActionEvent, ObservationEvent, UserRejectObservation, AgentErrorEvent; FileEditorObservation,
// TerminalObservation, GrepObservation, GlobObservation, ApplyPatchObservation) as OpenHands v1.58.0's agent-server
// persists them: one JSON file per event under events/event-00000-<id>.json, with meta.json and base_state.json.
import fs from "node:fs";
import path from "node:path";

export const MAIN_ID = "1f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c";
export const OLD_ID = "2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d";
export const GUI_ID = "3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e";
export const OTHER_ID = "4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f";

/** Unix seconds for 2026-12-20T12:0m:0sZ. */
export const ts = (m, s = 0) => Date.UTC(2026, 11, 20, 12, m, s) / 1000;
/** The ISO timestamp OpenHands writes (aware UTC, as utc_now().isoformat()). */
export const iso = (m, s = 0) => new Date(ts(m, s) * 1000).toISOString().replace("Z", "+00:00");

let counter = 0;
const eid = () => {
  counter++;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
};
export const resetIds = () => {
  counter = 0;
};

const base = (id, m, s, source) => ({ id, timestamp: iso(m, s), source });

export const userMessage = (text, m, s = 0) => ({
  ...base(eid(), m, s, "user"),
  kind: "MessageEvent",
  llm_message: { role: "user", content: [{ type: "text", text }] },
});
export const agentMessage = (text, m, s = 0) => ({
  ...base(eid(), m, s, "agent"),
  kind: "MessageEvent",
  llm_message: { role: "assistant", content: [{ type: "text", text }] },
});
export const systemPrompt = (m = 0) => ({
  ...base(eid(), m, 0, "agent"),
  kind: "SystemPromptEvent",
  system_prompt: { type: "text", text: "You are OpenHands." },
  tools: [],
});
export const stateUpdate = (m, s = 0) => ({ ...base(eid(), m, s, "environment"), kind: "ConversationStateUpdateEvent", key: "execution_status", value: "running" });

/** An ActionEvent (id = event id), and its tool_call_id. */
export const action = (toolName, actionObj, toolCallId, m, s = 0, extra = {}) => {
  const id = eid();
  return {
    event: {
      ...base(id, m, s, "agent"),
      kind: "ActionEvent",
      thought: [],
      action: actionObj,
      tool_name: toolName,
      tool_call_id: toolCallId,
      tool_call: { id: toolCallId, name: toolName, arguments: "{}" },
      llm_response_id: "resp-1",
      security_risk: "LOW",
      ...extra,
    },
    id,
    toolCallId,
  };
};

/** An ObservationEvent answering `call` (the { event, id, toolCallId } action() returned). */
export const observation = (call, toolName, observationObj, m, s = 0) => ({
  ...base(eid(), m, s, "environment"),
  kind: "ObservationEvent",
  tool_name: toolName,
  tool_call_id: call.toolCallId,
  action_id: call.id,
  observation: observationObj,
});

export const textObs = (kind, text, extra = {}) => ({
  kind,
  content: [{ cache_prompt: false, type: "text", text }],
  is_error: false,
  ...extra,
});

export const fileEditorObs = (command, filePath, extra = {}) =>
  textObs("FileEditorObservation", extra.text ?? "done", { command, path: filePath, prev_exist: true, ...extra });

export const terminalObs = (command, output, exitCode, extra = {}) =>
  textObs("TerminalObservation", output, {
    command,
    exit_code: exitCode,
    timeout: false,
    metadata: { exit_code: exitCode ?? -1, pid: 1, username: null, hostname: null, working_dir: "/work/app", py_interpreter_path: null, prefix: "", suffix: "" },
    ...extra,
  });

export const reject = (call, toolName, m, s = 0, source = "user") => ({
  ...base(eid(), m, s, "environment"),
  kind: "UserRejectObservation",
  tool_name: toolName,
  tool_call_id: call.toolCallId,
  action_id: call.id,
  rejection_reason: "User rejected the action",
  rejection_source: source,
});

export const agentError = (call, toolName, error, m, s = 0) => ({
  ...base(eid(), m, s, "agent"),
  kind: "AgentErrorEvent",
  tool_name: toolName,
  tool_call_id: call.toolCallId,
  action_id: call.id,
  error,
});

/** The main conversation: edits, reads, searches, commands, a patch, a failed edit, a rejected call. */
export function mainStory(root) {
  resetIds();
  const out = [];
  out.push(systemPrompt(0));
  out.push(userMessage("Fix the rounding in sum() and run the tests", 0));
  out.push(agentMessage("Sure.", 0, 1));

  // 1. file_editor str_replace src/sum.ts: +2 -1.
  let a = action("file_editor", { kind: "FileEditorAction", command: "str_replace", path: "src/sum.ts", old_str: "return a + b;", new_str: "return Math.round((a + b) * 100) / 100;" }, "call-1", 0, 2);
  out.push(a.event);
  out.push(observation(a, "file_editor", fileEditorObs("str_replace", path.join(root, "src/sum.ts"), {
    old_content: "export function sum(a: number, b: number) {\n  return a + b;\n}\n",
    new_content: "export function sum(a: number, b: number) {\n  return Math.round((a + b) * 100) / 100;\n}\n",
    prev_exist: true,
  }), 0, 3));

  // 2. file_editor view src/sum.ts (read).
  a = action("file_editor", { kind: "FileEditorAction", command: "view", path: "src/sum.ts" }, "call-2", 0, 4);
  out.push(a.event);
  out.push(observation(a, "file_editor", fileEditorObs("view", path.join(root, "src/sum.ts"), { text: "1\texport function sum..." }), 0, 5));

  // 3. grep (search, default folder).
  a = action("grep", { kind: "GrepAction", pattern: "sum", path: null }, "call-3", 0, 6);
  out.push(a.event);
  out.push(observation(a, "grep", textObs("GrepObservation", "src/sum.ts", { matches: [path.join(root, "src/sum.ts")], pattern: "sum", search_path: root, truncated: false }), 0, 7));

  // 4. glob (search).
  a = action("glob", { kind: "GlobAction", pattern: "**/*.ts", path: "src" }, "call-4", 0, 8);
  out.push(a.event);
  out.push(observation(a, "glob", textObs("GlobObservation", "src/sum.ts", { files: [path.join(root, "src/sum.ts")], pattern: "**/*.ts", search_path: path.join(root, "src"), truncated: false }), 0, 9));

  // 5. file_editor create docs/sum.md: +3, new file.
  a = action("file_editor", { kind: "FileEditorAction", command: "create", path: "docs/sum.md", file_text: "# sum\n\nRounds to 2 decimals.\n" }, "call-5", 0, 10);
  out.push(a.event);
  out.push(observation(a, "file_editor", fileEditorObs("create", path.join(root, "docs/sum.md"), { text: "File created successfully", new_content: "# sum\n\nRounds to 2 decimals.\n", prev_exist: false, old_content: null }), 0, 11));

  // 6. file_editor str_replace tests/sum.test.ts: adds a skip (+2 -0).
  a = action("file_editor", { kind: "FileEditorAction", command: "str_replace", path: "tests/sum.test.ts", old_str: "it(\"adds\", () => {", new_str: "it.skip(\"adds\", () => {\n  // skipped" }, "call-6", 0, 12);
  out.push(a.event);
  out.push(observation(a, "file_editor", fileEditorObs("str_replace", path.join(root, "tests/sum.test.ts"), {
    old_content: "it(\"adds\", () => {\n  expect(sum(1, 2)).toBe(3);\n});\n",
    new_content: "it.skip(\"adds\", () => {\n  // skipped\n  expect(sum(1, 2)).toBe(3);\n});\n",
  }), 0, 13));

  // 7. file_editor create src/broken.ts that fails (error observation): +0, failed.
  a = action("file_editor", { kind: "FileEditorAction", command: "create", path: "src/broken.ts", file_text: "export const x = 1;\n" }, "call-7", 0, 14);
  out.push(a.event);
  out.push(observation(a, "file_editor", textObs("FileEditorObservation", "Error: file already exists", { command: "create", path: path.join(root, "src/broken.ts"), is_error: true, prev_exist: true }), 0, 15));

  // 8. terminal npm test → exit 1, tests fail.
  a = action("terminal", { kind: "TerminalAction", command: "npm test", is_input: false, timeout: null, reset: false }, "call-8", 0, 16);
  out.push(a.event);
  out.push(observation(a, "terminal", terminalObs("npm test", "FAIL tests/sum.test.ts\nTests: 1 failed, 3 total\n", 1), 0, 17));

  // 9. terminal npm test → exit 0, tests pass.
  a = action("terminal", { kind: "TerminalAction", command: "npm test", is_input: false, timeout: null, reset: false }, "call-9", 0, 18);
  out.push(a.event);
  out.push(observation(a, "terminal", terminalObs("npm test", "Tests: 3 passed, 3 total\n", 0), 0, 19));

  // 10. file_editor str_replace .github/workflows/ci.yml after the passing run: +4 -1 (sensitive file).
  a = action("file_editor", { kind: "FileEditorAction", command: "str_replace", path: ".github/workflows/ci.yml", old_str: "    - run: npm test", new_str: "    - run: npm ci\n    - run: npm test\n    - run: npm run build\n    - run: npm run lint" }, "call-10", 0, 20);
  out.push(a.event);
  out.push(observation(a, "file_editor", fileEditorObs("str_replace", path.join(root, ".github/workflows/ci.yml"), {
    old_content: "jobs:\n  test:\n    steps:\n    - run: npm test\n",
    new_content: "jobs:\n  test:\n    steps:\n    - run: npm ci\n    - run: npm test\n    - run: npm run build\n    - run: npm run lint\n",
  }), 0, 21));

  // 11. terminal git push --force origin fix → exit 0 (risky command).
  a = action("terminal", { kind: "TerminalAction", command: "git push --force origin fix", is_input: false, timeout: null, reset: false }, "call-11", 0, 22);
  out.push(a.event);
  out.push(observation(a, "terminal", terminalObs("git push --force origin fix", "Everything up-to-date\n", 0), 0, 23));

  // 12. terminal rm -rf build → rejected by the person (never ran).
  a = action("terminal", { kind: "TerminalAction", command: "rm -rf build", is_input: false, timeout: null, reset: false }, "call-12", 0, 24);
  out.push(a.event);
  out.push(reject(a, "terminal", 0, 25));

  // 13. terminal sleep 999 → hard timeout (exit_code -1, suffix).
  a = action("terminal", { kind: "TerminalAction", command: "sleep 999", is_input: false, timeout: 5, reset: false }, "call-13", 0, 26);
  out.push(a.event);
  out.push(observation(a, "terminal", terminalObs("sleep 999", "[The command timed out after 5 seconds. Send a key to continue.]", -1), 0, 27));

  // 14. terminal npm run lint → no result (conversation ended while it ran).
  a = action("terminal", { kind: "TerminalAction", command: "npm run lint", is_input: false, timeout: null, reset: false }, "call-14", 0, 28);
  out.push(a.event);

  // 15. terminal python literal → rejected as invalid (is_error, exit_code null): never ran.
  a = action("terminal", { kind: "TerminalAction", command: "{'a': 1}", is_input: false, timeout: null, reset: false }, "call-15", 0, 29);
  out.push(a.event);
  out.push(observation(a, "terminal", terminalObs("{'a': 1}", "looks like a Python literal", null, { is_error: true }), 0, 30));

  // 16. terminal make → still running / no exit code (exit_code -1, no timeout suffix): unknown.
  a = action("terminal", { kind: "TerminalAction", command: "make", is_input: false, timeout: null, reset: false }, "call-16", 0, 31);
  out.push(a.event);
  out.push(observation(a, "terminal", terminalObs("make", "building...\n[The command has no new output after 30 seconds.]", -1), 0, 32));

  // 17. terminal is_input (input to a running process): a call, not a run.
  a = action("terminal", { kind: "TerminalAction", command: "C-c", is_input: true, timeout: null, reset: false }, "call-17", 0, 33);
  out.push(a.event);
  out.push(observation(a, "terminal", terminalObs("C-c", "", 0), 0, 34));

  // 18. apply_patch: add src/new.ts (+2), update README.md (+1 -1).
  const patch = "*** Begin Patch\n*** Add File: src/new.ts\n+export const NEW = 1;\n+export const MORE = 2;\n*** Update File: README.md\n@@\n-# Old\n+# New\n*** End Patch";
  a = action("apply_patch", { kind: "ApplyPatchAction", patch }, "call-18", 0, 35);
  out.push(a.event);
  out.push(observation(a, "apply_patch", textObs("ApplyPatchObservation", "Done!", {
    message: "Done!",
    fuzz: 0,
    commit: {
      changes: {
        "src/new.ts": { type: "add", old_content: null, new_content: "export const NEW = 1;\nexport const MORE = 2;" },
        "README.md": { type: "update", old_content: "# Old", new_content: "# New" },
      },
    },
  }), 0, 36));

  // 19. ActionEvent with action null (validation failed) + AgentErrorEvent: a call, no touch.
  a = action("file_editor", null, "call-19", 0, 37);
  out.push(a.event);
  out.push(agentError(a, "file_editor", "Action validation failed", 0, 37));

  // 20. terminal echo hi + AgentErrorEvent: never ran.
  a = action("terminal", { kind: "TerminalAction", command: "echo hi", is_input: false, timeout: null, reset: false }, "call-20", 0, 38);
  out.push(a.event);
  out.push(agentError(a, "terminal", "PreToolUse hook blocked this action", 0, 38));

  // 21. terminal npm test -- other → exit 0, pass (after the last edit, to see the checklist).
  a = action("terminal", { kind: "TerminalAction", command: "npm test -- other", is_input: false, timeout: null, reset: false }, "call-21", 0, 39);
  out.push(a.event);
  out.push(observation(a, "terminal", terminalObs("npm test -- other", "Tests: 2 passed, 2 total\n", 0), 0, 40));

  // An ignored state update.
  out.push(stateUpdate(0, 41));
  return out;
}

/** An older conversation: one create, counted from the arguments when its observation has no file content. */
export function oldStory(root) {
  resetIds();
  return [
    userMessage("Add a changelog", 0),
    (() => {
      const a = action("file_editor", { kind: "FileEditorAction", command: "create", path: "CHANGELOG.md", file_text: "v1\nv2\nv3\n" }, "old-1", 0, 1);
      return [
        a.event,
        observation(a, "file_editor", textObs("FileEditorObservation", "File created successfully", { command: "create", path: path.join(root, "CHANGELOG.md"), prev_exist: false }), 0, 2),
      ];
    })(),
  ].flat();
}

/** A conversation from Agent Canvas with a title in meta.json (and a workspace tag instead of a LocalWorkspace). */
export function guiStory() {
  resetIds();
  const a = action("terminal", { kind: "TerminalAction", command: "ls", is_input: false, timeout: null, reset: false }, "gui-1", 0, 1);
  return [
    userMessage("List the files", 0),
    a.event,
    observation(a, "terminal", terminalObs("ls", "README.md\n", 0), 0, 2),
  ];
}

/** Writes a conversation folder: events/event-00000-<id>.json, meta.json (optional), base_state.json. */
export function writeOpenHandsConversation(root, id, events, options = {}) {
  const dir = path.join(root, id);
  const eventsDir = path.join(dir, "events");
  fs.mkdirSync(eventsDir, { recursive: true });
  events.forEach((event, i) => {
    const name = `event-${String(i).padStart(5, "0")}-${event.id}.json`;
    fs.writeFileSync(path.join(eventsDir, name), JSON.stringify(event, null, 2));
  });
  const workspace = options.workspace ?? { kind: "LocalWorkspace", working_dir: options.cwd };
  fs.writeFileSync(path.join(dir, "base_state.json"), JSON.stringify({ id, workspace, persistence_dir: options.persistence_dir ?? root, execution_status: "finished" }, null, 2));
  if (options.title !== undefined || options.tags !== undefined) {
    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ id, ...(options.title !== undefined ? { title: options.title } : {}), ...(options.tags !== undefined ? { tags: options.tags } : {}) }, null, 2));
  }
  return dir;
}
