// Hand-built VS Code Copilot Chat sessions, written from the types in microsoft/vscode at tag 1.151.1
// (chatModel.ts, chatService.ts, chatSessionOperationLog.ts, objectMutationLog.ts) and microsoft/vscode-copilot-chat at
// v0.43.2026040705 (tool ids from package.json, messages from src/extension/tools/node/*.tsx). Nothing was installed or run.
import fs from "node:fs";
import path from "node:path";

export const START = Date.UTC(2026, 11, 20, 10, 0, 0);
export const t = (seconds) => START + seconds * 1000;
export const END = t(1200);

const drive = (p) => /^[a-zA-Z]:/.test(p);
const slashes = (p) => p.replace(/\\/g, "/");

/** `file:///path` as VS Code's `URI.toString()` writes it (a drive letter in lower case, its colon encoded). */
export function fileUri(p) {
  const q = slashes(p);
  const encode = (x) => encodeURI(x).replace(/\(/g, "%28").replace(/\)/g, "%29");
  // The drive colon is encoded once (`%3A`); encoding the whole string would encode its percent sign too.
  return `file://${drive(q) ? `/${q[0].toLowerCase()}%3A${encode(q.slice(2))}` : encode(q)}`;
}

/** The `URI#toJSON` shape. */
export function uriJson(p) {
  const q = slashes(p);
  return { $mid: 1, path: drive(q) ? `/${q[0].toLowerCase()}:${q.slice(2)}` : q, scheme: "file" };
}

const md = (value) => ({ value, supportThemeIcons: false, supportHtml: false });
const link = (p, range = "") => `[](${fileUri(p)}${range})`;

let callId = 0;
/** A serialized tool call (`IChatToolInvocationSerialized`). */
function tool(toolId, o = {}) {
  const id = o.callId ?? `call_${++callId}`;
  return {
    kind: "toolInvocationSerialized",
    invocationMessage: md(o.message ?? toolId),
    pastTenseMessage: o.past === null ? undefined : md(o.past ?? o.message ?? toolId),
    isConfirmed: o.confirmed ?? { type: 1 },
    isComplete: true,
    source: { type: "internal", label: "Built-In" },
    resultError: o.error,
    resultDetails: o.details,
    toolSpecificData: o.data,
    toolCallId: id,
    toolId,
    ...(o.sub ? { subAgentInvocationId: o.sub } : {}),
    ...(o.summary ? { summary: o.summary } : {}),
    ...(o.at !== undefined ? { startedAt: t(o.at), completedAt: t(o.at + (o.took ?? 1)) } : {}),
  };
}

const terminal = (command, o = {}) =>
  tool("run_in_terminal", {
    message: "Running command",
    past: "Ran command",
    ...o,
    data: {
      kind: "terminal",
      commandLine: { original: command, ...(o.userEdited ? { userEdited: o.userEdited } : {}), ...(o.toolEdited ? { toolEdited: o.toolEdited } : {}) },
      language: "sh",
      ...(o.background ? { isBackground: true } : {}),
      ...(o.exit !== undefined ? { terminalCommandState: { exitCode: o.exit, timestamp: t(o.at ?? 0), duration: o.duration ?? 1500 } } : {}),
      ...(o.output !== undefined ? { terminalCommandOutput: { text: o.output, lineCount: o.output.split("\n").length } } : {}),
    },
  });

const range = (a, b, c, d) => ({ startLineNumber: a, startColumn: b, endLineNumber: c, endColumn: d });
const textEdit = (file, edits) => ({ kind: "textEditGroup", uri: uriJson(file), edits, done: true });

function request(n, text, startSeconds, parts, extra = {}) {
  return {
    requestId: `request_${n}`,
    timestamp: t(startSeconds),
    message: { text, parts: [{ range: { start: 0, endExclusive: text.length }, editorRange: range(1, 1, 1, text.length + 1), text, kind: "text" }] },
    variableData: { variables: [] },
    response: parts,
    responseId: `response_${n}`,
    modelState: { value: 1, completedAt: t(startSeconds + 400) },
    modelId: "copilot/gpt-5",
    modeInfo: { kind: "agent", isBuiltin: true },
    ...extra,
  };
}

/**
 * One session (version 3, `ISerializableChatData`): a read, a search that listed files, an edit, a file created with a
 * skipped test, a failing run, a fixed test, a passing run, a failed edit, a refused rm, a force push with no exit
 * code, a dev server in the background, a cancelled run, an unfinished run, a command the person edited, a directory
 * listing, a rename, a delete, a create, a notebook edit, a sub-agent with its own steps, fetch and an MCP tool, a
 * multi-file edit; then three requests that were taken back or system-made.
 */
export function vscodeStory(root) {
  callId = 0;
  const f = (...p) => path.join(root, ...p);
  const parts1 = [
    md("I'll look at the sum function first."),
    { kind: "thinking", value: "reading", id: "think-1" },
    tool("copilot_readFile", { at: 5, message: `Reading ${link(f("src", "sum.ts"), "#1-40")}, lines 1 to 40`, past: `Read ${link(f("src", "sum.ts"), "#1-40")}, lines 1 to 40` }),
    tool("copilot_findTextInFiles", {
      at: 8,
      message: "Searching text for `sum`",
      details: [
        { uri: uriJson(f("src", "sum.ts")), range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 4 } },
        { uri: uriJson(f("src", "main.ts")), range: { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 4 } },
        { uri: uriJson(f("src", "sum.ts")), range: { startLineNumber: 9, startColumn: 1, endLineNumber: 9, endColumn: 4 } },
      ],
    }),
    tool("copilot_replaceString", { at: 10, message: `Replacing 3 lines in ${link(f("src", "sum.ts"))}`, past: `Edited ${link(f("src", "sum.ts"))}` }),
    // Lines 3 to 5 (3 lines) replaced by 2.
    textEdit(f("src", "sum.ts"), [[{ range: range(3, 1, 5, 2), text: "  if (xs.length === 0) return 0;\n  return xs.reduce((a, b) => a + b, 0);" }]]),
    tool("copilot_createFile", { at: 20, message: `Creating ${link(f("tests", "sum.test.ts"))}`, past: `Created ${link(f("tests", "sum.test.ts"))}` }),
    textEdit(f("tests", "sum.test.ts"), [
      [],
      [{ range: range(1, 1, 1, 1), text: 'import { sum } from "../src/sum";\ndescribe("sum", () => {\n  it("adds", () => expect(sum([1, 2])).toBe(3));\n  it.skip("handles empty", () => expect(sum([])).toBe(0));\n});\n// end\n' }],
    ]),
    terminal("npm test", { at: 30, exit: 1, output: "FAIL tests/sum.test.ts\nTests:       1 failed, 1 total\n" }),
    tool("copilot_replaceString", { at: 40, message: `Replacing 1 line in ${link(f("tests", "sum.test.ts"))}` }),
    textEdit(f("tests", "sum.test.ts"), [[{ range: range(4, 1, 4, 62), text: '  it("handles empty", () => expect(sum([])).toBe(0));' }]]),
    terminal("npm test", { at: 50, exit: 0, output: "Tests:       2 passed, 2 total\n" }),
    // A failed edit: the tool gave an error, no edits were streamed.
    tool("copilot_replaceString", { at: 60, message: `Replacing 1 line in ${link(f("README.md"))}`, error: "Could not find matching text to replace" }),
    terminal("rm -rf dist", { at: 70, confirmed: { type: 0, source: "user" } }),
    terminal("git push --force origin main", { at: 80 }),
    terminal("npm run dev", { at: 90, background: true }),
    terminal("sleep 600", { at: 100, exit: -1, duration: 30000 }),
    terminal("npm run build", { at: 150, summary: { kind: "incomplete" } }),
    terminal("npm test -- --watch", { at: 160, userEdited: "npm run lint", exit: 0, output: "" }),
    tool("copilot_listDirectory", { at: 170, message: `Reading ${link(f("src"))}`, past: `Read ${link(f("src"))}` }),
    { kind: "workspaceEdit", edits: [{ oldResource: uriJson(f("src", "old.ts")), newResource: uriJson(f("src", "older.ts")) }] },
    { kind: "externalEdit", editKind: "delete", uri: uriJson(f("tmp.txt")) },
    { kind: "externalEdit", editKind: "create", uri: uriJson(f("docs", "sum.md")), diff: { added: 3, removed: 0 } },
    tool("copilot_editNotebook", { at: 180, message: "Editing notebook" }),
    { kind: "notebookEditGroup", uri: uriJson(f("analysis.ipynb")), edits: [[{ editType: 1, index: 0 }]], done: true },
    tool("runSubagent", { at: 190, took: 60, callId: "sub-1", message: "Running subagent", data: { kind: "subagent", description: "check lint", agentName: "Explore" } }),
    tool("copilot_readFile", { at: 195, sub: "sub-1", message: `Reading ${link(f("package.json"), "#1-30")}` }),
    { ...terminal("git status --short", { at: 200, exit: 0, output: " M src/sum.ts\n" }), subAgentInvocationId: "sub-1" },
    tool("copilot_fetchWebPage", { at: 260, message: "Fetching https://example.com/docs" }),
    tool("mcp_github_search_issues", { at: 265, message: "Running search_issues", details: { input: '{"q":"sum"}', output: [{ type: "embed", isText: true, value: "[]" }] } }),
    tool("copilot_multiReplaceString", { at: 270, message: "Replacing 2 lines in 2 files" }),
    textEdit(f("src", "avg.ts"), [[{ range: range(2, 1, 2, 20), text: "  return sum(xs) / n;" }]]),
    textEdit(f("src", "main.ts"), [[{ range: range(1, 1, 1, 1), text: 'import { avg } from "./avg";\n' }]]),
    md("Done: sum handles empty arrays."),
  ];
  const parts2 = [
    tool("copilot_replaceString", { at: 1310, message: `Replacing ${link(f("src", "sum.ts"))}` }),
    textEdit(f("src", "sum.ts"), [[{ range: range(1, 1, 1, 1), text: "// rewritten\n" }]]),
    terminal("npm test", { at: 1320, exit: 0, output: "Tests: 2 passed, 2 total\n" }),
  ];
  const parts3 = [
    tool("copilot_replaceString", { at: 1410 }),
    textEdit(f("src", "a.ts"), [[{ range: range(1, 1, 1, 1), text: "a\n" }]]),
    { kind: "undoStop", id: "stop-1" },
    tool("copilot_replaceString", { at: 1420 }),
    textEdit(f("src", "b.ts"), [[{ range: range(1, 1, 1, 1), text: "b\n" }]]),
  ];
  return {
    version: 3,
    sessionId: "6f0c3c1e-7a3d-4c31-9a0e-0c1f5d2f1111",
    creationDate: START - 1000,
    customTitle: "Handle empty arguments in sum",
    initialLocation: "panel",
    responderUsername: "GitHub Copilot",
    requests: [
      request(1, "make sum handle empty arguments, then add a test", 0, parts1, { modelState: { value: 1, completedAt: END } }),
      request(2, "rewrite it", 1300, parts2, { shouldBeRemovedOnSend: { requestId: "request_2" } }),
      request(3, "add a and b", 1400, parts3, { shouldBeRemovedOnSend: { requestId: "request_3", afterUndoStop: "stop-1" }, modelState: { value: 2, completedAt: t(1500) } }),
      request(4, "summarize the conversation", 1600, [md("Summary"), tool("copilot_readFile", { at: 1601, message: `Reading ${link(f("src", "sum.ts"))}` })], { isSystemInitiated: true, modelState: { value: 1, completedAt: t(1700) } }),
    ],
  };
}

/** A session of VS Code before 1.109 (`<id>.json`, version 2): string messages, no times for the steps, a boolean `isConfirmed`, a terminal call in the old shape. */
export function oldStory(root) {
  const f = (...p) => path.join(root, ...p);
  return {
    version: 2,
    sessionId: "0d9f0a40-0000-4000-8000-000000000002",
    creationDate: t(-90000),
    computedTitle: "Fix the sum bug",
    initialLocation: "panel",
    responderUsername: "GitHub Copilot",
    requests: [
      {
        requestId: "request_a",
        timestamp: t(-90000),
        message: "fix the sum bug",
        variableData: { variables: [] },
        response: [
          md("Looking."),
          tool("copilot_insertEdit", { confirmed: true, message: `Editing ${link(f("src", "sum.ts"))}` }),
          textEdit(f("src", "sum.ts"), [[{ range: range(2, 1, 2, 10), text: "return 0;" }]]),
          { ...tool("run_in_terminal", { confirmed: true }), toolSpecificData: { kind: "terminal", command: "npm test", language: "sh" } },
          tool("copilot_readFile", { confirmed: false, message: `Reading ${link(f("secret.env"))}` }),
        ],
      },
    ],
  };
}

/**
 * The session as the append log VS Code 1.109+ writes it: the first entry holds the session with no requests; each request
 * is pushed (its response empty), then the response parts are pushed and values set the way `objectMutationLog.ts` does
 * (a part cut back with `i`, a set, a delete), ending in a line torn as a crash leaves it.
 */
export function toLog(chat, { torn = true } = {}) {
  const lines = [];
  const entry = (e) => lines.push(JSON.stringify(e));
  entry({ kind: 0, v: { ...chat, requests: [], customTitle: undefined, scratch: { n: 1 } } });
  entry({ kind: 1, k: ["customTitle"], v: chat.customTitle });
  entry({ kind: 3, k: ["scratch"] });
  chat.requests.forEach((r, i) => {
    entry({ kind: 2, k: ["requests"], v: [{ ...r, response: [], modelState: { value: 0 } }] });
    const half = Math.ceil(r.response.length / 2);
    entry({ kind: 2, k: ["requests", i, "response"], v: r.response.slice(0, half) });
    // A part that was changed after it was pushed is set; one that was cut is pushed again from index `i`.
    entry({ kind: 2, k: ["requests", i, "response"], v: [{ kind: "thinking", value: "discarded" }] });
    entry({ kind: 2, k: ["requests", i, "response"], v: r.response.slice(half), i: half });
    if (r.response.length > 0) entry({ kind: 1, k: ["requests", i, "response", 0], v: r.response[0] });
    entry({ kind: 1, k: ["requests", i, "modelState"], v: r.modelState });
    if (r.shouldBeRemovedOnSend) entry({ kind: 1, k: ["requests", i, "shouldBeRemovedOnSend"], v: r.shouldBeRemovedOnSend });
  });
  // An entry for a path that is not there is skipped.
  entry({ kind: 1, k: ["requests", 99, "modelState"], v: { value: 1 } });
  return lines.join("\n") + "\n" + (torn ? '{"kind":1,"k":["requests",0,"mod' : "");
}

/** Writes a session file into `<user data>/User/workspaceStorage/<hash>/chatSessions` and (given a folder) its workspace.json. */
export function writeChatFile(userData, hash, name, text, workspace) {
  const dir = path.join(userData, "User", "workspaceStorage", hash);
  fs.mkdirSync(path.join(dir, "chatSessions"), { recursive: true });
  if (workspace) fs.writeFileSync(path.join(dir, "workspace.json"), JSON.stringify(workspace, null, 2));
  const file = path.join(dir, "chatSessions", name);
  fs.writeFileSync(file, text);
  return file;
}

/** A window with no folder: `<user data>/User/globalStorage/emptyWindowChatSessions`. */
export function writeEmptyWindowFile(userData, name, text) {
  const dir = path.join(userData, "User", "globalStorage", "emptyWindowChatSessions");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}
