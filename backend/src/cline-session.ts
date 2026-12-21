/**
 * Cline sessions for `recap`: what a Cline task (the VS Code extension `saoudrizwan.claude-dev`,
 * and the standalone/CLI build that shares its storage) touched, read from the files Cline keeps
 * for each task.
 *
 * The layout and shapes come from Cline's public source, github.com/cline/cline, tag `v3.88.1`
 * (commit 4bb93ee, 2026-06-07, the last release before the SDK rewrite that 4.x moved tasks to):
 *
 * - `apps/vscode/src/core/storage/disk.ts`: `GlobalFileNames` (`api_conversation_history.json`,
 *   `ui_messages.json`, `task_metadata.json`), `ensureTaskDirectoryExists` = `<globalStorage>/tasks/<taskId>`,
 *   `getTaskHistoryStateFilePath` = `<globalStorage>/state/taskHistory.json`; `claude_messages.json`
 *   is the older name of the UI file;
 * - `apps/vscode/src/shared/ExtensionMessage.ts`: `ClineMessage` (`ts`, `type`, `ask`/`say`, `text`,
 *   `conversationHistoryIndex`), `ClineSayTool` (`tool`: `newFileCreated`, `editedExistingFile`, ...);
 * - `apps/vscode/src/shared/HistoryItem.ts`: `cwdOnTaskInitialization`, `task`, `ts`;
 * - `apps/vscode/src/shared/tools.ts`: `ClineDefaultTool` (the tool names);
 * - `apps/vscode/src/core/task/tools/utils/ToolResultUtils.ts`: a result is the user message block
 *   `{ type: "tool_result", tool_use_id, content }` (or, without an id, a text block) whose text is
 *   `<description> Result:\n<result>`, the description `[<tool> for '<path>']`;
 * - `apps/vscode/src/integrations/terminal/CommandOrchestrator.ts`: a command's result opens with `Command executed successfully (exit code 0).`,
 *   `Command failed with exit code N.`, `Command terminated by signal S.`, `Command executed.` (no
 *   exit code known), `Command is still running in the user's terminal.` or `Command cancelled.`;
 * - `apps/vscode/src/core/prompts/responses.ts`: `toolDenied` (`The user denied this operation.`),
 *   `toolError`, `fileEditWithoutUserChanges` (`The content was successfully saved to ...`);
 * - `apps/vscode/src/core/task/ToolExecutor.ts`: `Skipping tool due to user rejecting a previous tool.`;
 * - `apps/vscode/src/core/task/message-state.ts`: every UI message gets `conversationHistoryIndex` =
 *   the index of the last API message when it was added (the user message the assistant answers), so
 *   the assistant message at index `i` is the one UI messages with index `i - 1` belong to;
 * - `apps/vscode/src/core/task/index.ts` (`getEnvironmentDetails`): the first user message holds
 *   `# Current Working Directory (<folder>) Files`;
 * - `apps/vscode/src/standalone/vscode-context.ts`: the standalone/CLI build keeps the same files in
 *   `$CLINE_DIR/data` (`~/.cline/data`).
 *
 * Where: VS Code's `<user data>/User/globalStorage/saoudrizwan.claude-dev` (user data: macOS
 * `~/Library/Application Support/Code`, Linux `$XDG_CONFIG_HOME` or `~/.config` + `/Code`, Windows
 * `%APPDATA%\Code`; also `Code - Insiders`, `VSCodium`, `Cursor`, `Windsurf`), and `~/.cline/data`:
 *
 *     <storage>/tasks/<taskId>/api_conversation_history.json   Anthropic messages: what the model asked for and got
 *     <storage>/tasks/<taskId>/ui_messages.json                what the extension showed (with times)
 *     <storage>/state/taskHistory.json                         [{ id, ts, task, cwdOnTaskInitialization, ... }]
 *
 * The API file's assistant messages hold the calls: `tool_use { id, name, input }` blocks (native
 * tool calls, the default in 3.88), or the XML tags of the older prompt (`<write_to_file><path>..`).
 * Edits: `write_to_file { path, content }` (the lines written; a file Cline's own UI message calls
 * `newFileCreated` is new), `replace_in_file { path, diff }` (SEARCH/REPLACE blocks), `apply_patch
 * { input }`, `new_rule`. Reads: `read_file`. Searches: `search_files`, `list_files`,
 * `list_code_definition_names`. Commands: `execute_command { command }`, with the exit code Cline
 * writes at the head of the result, or "not recorded" (`Command executed.`, still running,
 * cancelled, no result). Times come from the UI file (the API file has none).
 *
 * Not read: Cline 4.x's own sessions (`~/.cline/data/sessions`, a SQLite store the SDK keeps; 4.x
 * only reads the folders above as "legacy" tasks), Cline's checkpoints, a task's sub-agents
 * (`use_subagents`), MCP tool calls and browser actions.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's result
 * for its exit code and test summary. Parsing is pure ({@link ClineSession}); the disk is touched
 * only by {@link findClineSessions}, {@link newestClineFolders}, {@link isClineTaskFile} and
 * {@link loadClineSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { patchOpsIn } from "./codex-session.ts";
import { testSignals } from "./session-checks.ts";
import { runResult, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a command's outcome is unknown when the record has its call and no result. */
export const CLINE_NO_RESULT = "Cline's record has the call but no result (the task stopped while it ran)";
/** Why: Cline wrote `Command executed.` with no exit code (its terminal integration did not report one). */
export const CLINE_NO_EXIT = "Cline recorded the command without its exit code";
/** Why: the result says the command was still running. */
export const CLINE_STILL_RUNNING = "the command was still running in the terminal when Cline took its result";
/** Why: the command was cancelled from the UI. */
export const CLINE_CANCELLED = "the command was cancelled before it ended";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const split = (value: unknown): string[] => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);

/** Keeps the start and the end of a long output: the exit code and a test summary close it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

function withSignals(touch: Touch, added: readonly string[], removed: readonly string[]): Touch {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
  return touch;
}

/** `ClineDefaultTool` names that change a file. */
const EDIT = new Set(["write_to_file", "replace_in_file", "new_rule"]);
const READ = new Set(["read_file"]);
const SEARCH = new Set(["search_files", "list_files", "list_code_definition_names"]);
const RUN = new Set(["execute_command"]);
/** Every `ClineDefaultTool`: the XML tags the older prompt used for a call. */
const TOOLS = new Set([
  "ask_followup_question",
  "attempt_completion",
  "execute_command",
  "replace_in_file",
  "read_file",
  "write_to_file",
  "search_files",
  "list_files",
  "list_code_definition_names",
  "browser_action",
  "use_mcp_tool",
  "access_mcp_resource",
  "load_mcp_documentation",
  "new_task",
  "plan_mode_respond",
  "act_mode_respond",
  "focus_chain",
  "web_fetch",
  "web_search",
  "condense",
  "summarize_task",
  "report_bug",
  "new_rule",
  "apply_patch",
  "generate_explanation",
  "use_skill",
  "use_subagents",
]);

interface Call {
  /** `tool_use.id`; none for a call read from XML. */
  id?: string;
  name: string;
  input: Record<string, unknown>;
  /** The index of the assistant message in the API file. */
  turn: number;
  /** The result text, without Cline's `[tool for 'x'] Result:` heading. */
  result?: string;
}

/** The text of a result block's content: a string or text blocks. */
function blockText(content: unknown): string {
  if (typeof content === "string") return content;
  return arr(content)
    .map((b) => (obj(b).type === "text" ? (str(obj(b).text) ?? "") : ""))
    .join("\n");
}

/** `[write_to_file for 'a.ts'] Result:\n...`: the heading Cline puts on a result, and what follows it. */
const RESULT_HEAD = /^\[([a-z_]+)(?: for [\s\S]*?)?\] Result:[ \t]*\n?/;

/** The calls an assistant message writes as XML (the older prompt): `<tool><param>value</param></tool>`. */
function xmlCalls(text: string, turn: number): Call[] {
  const out: Call[] = [];
  const open = /<([a-z_]+)>/g;
  let at = 0;
  for (let m = open.exec(text); m; m = open.exec(text)) {
    const name = m[1]!;
    if (!TOOLS.has(name) || m.index < at) continue;
    const close = text.indexOf(`</${name}>`, open.lastIndex);
    const body = text.slice(open.lastIndex, close < 0 ? text.length : close);
    at = close < 0 ? text.length : close + name.length + 3;
    const input: Record<string, unknown> = {};
    for (const key of ["path", "content", "diff", "command", "regex", "file_pattern", "input", "requires_approval"]) {
      const start = body.indexOf(`<${key}>`);
      if (start < 0) continue;
      const from = start + key.length + 2;
      // File text may hold the closing tag itself: the last one closes it, as Cline's own parser reads it.
      const end = key === "content" || key === "diff" || key === "input" ? body.lastIndexOf(`</${key}>`) : body.indexOf(`</${key}>`, from);
      input[key] = body.slice(from, end < from ? body.length : end).replace(/^\n/, "").replace(/\n$/, "");
    }
    out.push({ name, input, turn });
  }
  return out;
}

/** The SEARCH/REPLACE blocks of a `replace_in_file` diff: the text each searched for and put in its place. */
export function replaceBlocks(diff: string): { search: string; replace: string }[] {
  const out: { search: string; replace: string }[] = [];
  let part: "none" | "search" | "replace" = "none";
  let search: string[] = [];
  let replace: string[] = [];
  const flush = () => {
    out.push({ search: search.join("\n"), replace: replace.join("\n") });
    search = [];
    replace = [];
  };
  for (const line of diff.split("\n")) {
    if (/^(?:-{3,}|<{3,}) SEARCH\s*>?\s*$/.test(line)) {
      if (part === "replace") flush();
      part = "search";
    } else if (part === "search" && /^={3,}\s*$/.test(line)) part = "replace";
    else if (part === "replace" && /^(?:\+{3,}|>{3,}) REPLACE\s*$/.test(line)) {
      flush();
      part = "none";
    } else if (part === "search") search.push(line);
    else if (part === "replace") replace.push(line);
  }
  if (part === "replace") flush();
  return out;
}

/** A tool result that says the tool did not do its work: an error, a refusal, a call skipped after one. */
function refused(text: string): boolean {
  return /^(?:The tool execution failed with the following error:|The user denied this operation\.|Skipping tool due to user rejecting|Tool was interrupted and not executed|Access to [\s\S]{1,500} is blocked by the \.clineignore)/.test(text.trimStart());
}

export class ClineSession {
  readonly session: ParsedSession;
  /** The folder `# Current Working Directory (...)` names. */
  startCwd?: string;
  private base: string;
  private readonly calls: Call[] = [];
  /** Per assistant message: the paths the UI called new files, and when its UI messages were written. */
  private readonly created = new Map<number, Set<string>>();
  private readonly turns = new Map<number, { first: number; last: number }>();
  private firstTask?: string;

  constructor(
    cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.session = into ?? { id: "", agent: "cline", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "cline";
    this.session.cwd ??= cwd;
    this.base = cwd;
  }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  private resolve(p: string): string {
    return path.resolve(this.base, p);
  }

  /** `ui_messages.json`: the times, the task, and which files Cline reported as newly created. */
  ui(messages: unknown): void {
    for (const raw of arr(messages)) {
      const m = obj(raw);
      const at = num(m.ts);
      this.span(at);
      if (at === undefined) continue;
      if (m.type === "say" && m.say === "task") {
        if (this.session.firstPrompt === undefined || at < this.session.firstPrompt) this.session.firstPrompt = at;
        this.firstTask ??= typeof m.text === "string" ? m.text : undefined;
      }
      const index = num(m.conversationHistoryIndex);
      if (index !== undefined) {
        // The assistant message answering the user message at `index` is the next one.
        const turn = this.turns.get(index + 1);
        if (!turn) this.turns.set(index + 1, { first: at, last: at });
        else {
          turn.first = Math.min(turn.first, at);
          turn.last = Math.max(turn.last, at);
        }
        if ((m.say === "tool" || m.ask === "tool") && typeof m.text === "string" && m.text.startsWith("{")) {
          try {
            const tool = obj(JSON.parse(m.text));
            const file = str(tool.path);
            if (file && tool.tool === "newFileCreated") {
              let set = this.created.get(index + 1);
              if (!set) this.created.set(index + 1, (set = new Set()));
              set.add(file);
            }
          } catch {
            // a partial message's text may be cut off
          }
        }
      }
    }
  }

  /** `api_conversation_history.json`: the calls and their results. */
  api(messages: unknown): void {
    const list = arr(messages).map(obj);
    list.forEach((message, index) => {
      const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : arr(message.content).map(obj);
      if (message.role === "assistant") {
        for (const block of content) {
          if (block.type === "tool_use" && str(block.name)) this.calls.push({ id: str(block.id), name: String(block.name), input: obj(block.input), turn: index });
          else if (block.type === "text" && typeof block.text === "string" && block.text.includes("<")) this.calls.push(...xmlCalls(block.text, index));
        }
        return;
      }
      if (message.role !== "user") return;
      // The results of the assistant message before this one.
      const mine = this.calls.filter((c) => c.turn === index - 1 && c.result === undefined);
      if (mine.length === 0) return;
      const headed: { name: string; text: string }[] = [];
      for (const block of content) {
        if (block.type === "tool_result") {
          const text = blockText(block.content).replace(RESULT_HEAD, "");
          const call = mine.find((c) => c.id !== undefined && c.id === block.tool_use_id);
          if (call) call.result = text;
        } else if (block.type === "text" && typeof block.text === "string") {
          const head = RESULT_HEAD.exec(block.text);
          if (head) headed.push({ name: head[1]!, text: block.text.slice(head[0].length) });
        }
      }
      // A call with no `tool_use_id` result (an XML call, or the id lost): its result is the text
      // block headed `[tool ...] Result:`, in order.
      for (const call of mine) {
        if (call.result !== undefined) continue;
        const at = headed.findIndex((h) => h.name === call.name);
        if (at >= 0) call.result = headed.splice(at, 1)[0]!.text;
      }
    });
    // The first message of the API file is the task, when the UI file is not there to say.
    const first = obj(list[0]);
    const text = typeof first.content === "string" ? first.content : arr(first.content).map((b) => str(obj(b).text) ?? "").join("\n");
    this.firstTask ??= /<task>\s*([\s\S]*?)\s*<\/task>/.exec(text)?.[1];
    const cwd = clineCwd(text);
    if (cwd) {
      this.startCwd = cwd;
      this.base = cwd;
    }
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    if (this.meta?.wantPrompt && this.firstTask && this.meta.prompt === undefined) this.meta.prompt = this.firstTask.replace(/^<task>\s*|\s*<\/task>$/g, "");
    for (const call of this.calls) {
      this.session.toolCalls++;
      const at = this.turns.get(call.turn)?.last;
      if (at !== undefined && (this.session.firstCall === undefined || at < this.session.firstCall)) this.session.firstCall = at;
      for (const touch of this.touches(call)) {
        if (at !== undefined) touch.at = at;
        this.session.touches.push(touch);
      }
    }
    this.calls.length = 0;
    return this.session;
  }

  private touches(call: Call): Touch[] {
    const { name, input } = call;
    // A call with no result did not finish: nothing was written or read that the record shows.
    const failed = call.result === undefined || refused(call.result);
    if (name === "apply_patch") return this.patch(name, input, failed);
    if (EDIT.has(name)) return this.edit(call, failed);
    if (READ.has(name)) {
      const file = str(input.path);
      return file ? [{ tool: name, kind: "read", paths: [this.resolve(file)], ...(failed ? { failed: true } : {}) }] : [];
    }
    if (SEARCH.has(name)) {
      const given = str(input.path);
      return [{ tool: name, kind: "search", paths: [given ? this.resolve(given) : this.base] }];
    }
    if (RUN.has(name)) {
      const command = str(input.command);
      if (!command) return [];
      const touch: Touch = { tool: name, kind: "run", paths: [], command };
      this.runEnd(touch, call.result);
      return [touch];
    }
    return [];
  }

  private edit(call: Call, failed: boolean): Touch[] {
    const file = str(call.input.path);
    if (!file) return [];
    const base = { tool: call.name, kind: "edit" as const, paths: [this.resolve(file)], ...(failed ? { failed: true } : {}) };
    if (call.name === "replace_in_file") {
      let added = 0;
      let removed = 0;
      const plus: string[] = [];
      const minus: string[] = [];
      for (const block of replaceBlocks(typeof call.input.diff === "string" ? call.input.diff : "")) {
        const counts = textDiffCounts(block.search, block.replace);
        added += counts.added;
        removed += counts.removed;
        plus.push(...split(block.replace));
        minus.push(...split(block.search));
      }
      return [withSignals({ ...base, added, removed }, plus, minus)];
    }
    // write_to_file, new_rule: the whole file as written. Cline's record does not hold the file it
    // replaced, so none of its lines count as removed.
    const written = split(call.input.content);
    const touch: Touch = { ...base, added: written.length, removed: 0 };
    if (!failed && this.created.get(call.turn)?.has(file)) touch.created = true;
    return [withSignals(touch, written, [])];
  }

  private patch(name: string, input: Record<string, unknown>, failed: boolean): Touch[] {
    const text = str(input.input) ?? str(input.patch) ?? "";
    const out: Touch[] = [];
    for (const op of patchOpsIn(text)) {
      const target = this.resolve(op.moveTo ?? op.path);
      const flags = failed ? { failed: true } : {};
      if (op.moveTo) {
        out.push({ tool: name, kind: "edit", paths: [this.resolve(op.path)], added: 0, removed: 0, deleted: true, ...flags });
        out.push({ tool: name, kind: "edit", paths: [target], added: op.added, removed: op.removed, ...(failed ? {} : { created: true }), ...flags, ...(op.signals ? { signals: op.signals } : {}) });
        continue;
      }
      out.push({
        tool: name,
        kind: "edit",
        paths: [target],
        added: op.added,
        removed: op.removed,
        ...(op.op === "add" && !failed ? { created: true } : {}),
        ...(op.op === "delete" ? { deleted: true } : {}),
        ...flags,
        ...(op.signals ? { signals: op.signals } : {}),
      });
    }
    return out;
  }

  /** How a command ended: the exit code its result states, or why that is unknown. */
  private runEnd(touch: Touch, result: string | undefined): void {
    if (result === undefined) {
      touch.resultUnknown = CLINE_NO_RESULT;
      return;
    }
    const text = result.trimStart();
    if (refused(text) || /^Command execution blocked by CLINE_COMMAND_PERMISSIONS/.test(text)) {
      touch.notRun = true;
      return;
    }
    const exit = /^Command executed successfully \(exit code 0\)\./.test(text) ? 0 : num(Number(/^Command failed with exit code (\d+)\./.exec(text)?.[1] ?? Number.NaN));
    if (exit !== undefined) {
      const output = /\nOutput:\n([\s\S]*)$/.exec(text)?.[1] ?? "";
      runResult(touch, exit === 0 ? keep(output) : `Exit code ${exit}\n${keep(output)}`, exit !== 0);
      return;
    }
    if (/^Command terminated by signal /.test(text)) {
      // It ran and was killed: a failure with no exit code.
      touch.failed = true;
      return;
    }
    if (/^Command cancelled\./.test(text)) touch.resultUnknown = CLINE_CANCELLED;
    else if (/^Command is still running in the user's terminal\./.test(text)) touch.resultUnknown = CLINE_STILL_RUNNING;
    // `Command executed.` is what Cline writes when its terminal integration reported no exit code.
    else touch.resultUnknown = CLINE_NO_EXIT;
  }
}

/** The folder `# Current Working Directory (<folder>) Files` of a first user message names. */
export function clineCwd(text: string): string | undefined {
  const m = /# Current Working Directory \(((?:\/|[A-Za-z]:[\\/]|\\\\)[^)\n]*)\) Files/.exec(text);
  return m?.[1];
}

/** Parses a task held in memory: the API file's JSON and, when there is one, the UI file's. */
export function parseClineSession(apiJson: string, cwd: string, uiJson?: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new ClineSession(cwd, into, meta);
  const parse = (text: string): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      return [];
    }
  };
  if (uiJson !== undefined) parser.ui(parse(uiJson));
  parser.api(parse(apiJson));
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

/** The extension's id: its folder under VS Code's `globalStorage`. */
const EXTENSION_ID = "saoudrizwan.claude-dev";

/**
 * Cline's storage folders (each holds `tasks/` and `state/`): `$VIBE_ATLAS_CLINE_DIR` (ours, for
 * tests and unusual installs; also taken from this process's environment when `env` does not name
 * it, so a test run that sets it once never reads the real folders), else VS Code's, VS Code
 * Insiders', VSCodium's, Cursor's and Windsurf's `User/globalStorage/saoudrizwan.claude-dev`, and
 * the standalone build's `$CLINE_DIR/data` (`~/.cline/data`).
 */
export function clineStores(env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string[] {
  const ours = env.VIBE_ATLAS_CLINE_DIR || process.env.VIBE_ATLAS_CLINE_DIR;
  if (ours) return [ours];
  const home = os.homedir();
  const userData =
    platform === "darwin"
      ? path.join(home, "Library", "Application Support")
      : platform === "win32"
        ? (env.APPDATA ?? path.join(home, "AppData", "Roaming"))
        : (env.XDG_CONFIG_HOME ?? path.join(home, ".config"));
  const stores = ["Code", "Code - Insiders", "VSCodium", "Cursor", "Windsurf"].map((product) => path.join(userData, product, "User", "globalStorage", EXTENSION_ID));
  stores.push(path.join(env.CLINE_DIR || path.join(home, ".cline"), "data"));
  return [...new Set(stores.map((s) => path.resolve(s)))];
}

const API_FILE = "api_conversation_history.json";
const UI_FILES = ["ui_messages.json", "claude_messages.json"];
const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Whether a file is one of a Cline task's records, by name and by its folder (`tasks/<id>/`). */
export async function isClineTaskFile(file: string): Promise<boolean> {
  const name = path.basename(file);
  if (name !== API_FILE && !UI_FILES.includes(name)) return false;
  if (path.basename(path.dirname(path.dirname(file))) === "tasks") return true;
  // A copy elsewhere: the API file is an array of `{ role, content }`.
  if (name !== API_FILE) return false;
  try {
    const handle = await fs.open(file, "r");
    try {
      const buffer = Buffer.alloc(4096);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return /^\s*\[\s*\{\s*"role"\s*:/.test(buffer.toString("utf8", 0, bytesRead));
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

/** The folder a task ran in: the first user message's environment details, else `state/taskHistory.json`. */
async function taskCwd(apiFile: string, history: Map<string, string>, id: string): Promise<string | undefined> {
  try {
    const handle = await fs.open(apiFile, "r");
    try {
      const buffer = Buffer.alloc(128 * 1024);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      // The text is JSON: a Windows path's backslashes are doubled in it.
      const text = buffer.toString("utf8", 0, bytesRead).replaceAll("\\\\", "\\");
      const cwd = clineCwd(text);
      if (cwd) return cwd;
    } finally {
      await handle.close();
    }
  } catch {
    // fall through to the task history
  }
  return history.get(id);
}

async function historyCwds(store: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    for (const item of arr(JSON.parse(await fs.readFile(path.join(store, "state", "taskHistory.json"), "utf8")))) {
      const given = obj(item);
      const id = str(given.id);
      const cwd = str(given.cwdOnTaskInitialization);
      if (id && cwd) out.set(id, cwd);
    }
  } catch {
    // none, or not readable
  }
  return out;
}

/** Every task under each storage folder, with the folder it ran in when the record names it. */
async function allSessions(env: Record<string, string | undefined>): Promise<SessionFile[]> {
  const found = new Map<string, SessionFile>();
  for (const store of clineStores(env)) {
    const history = await historyCwds(store);
    for (const entry of await fs.readdir(path.join(store, "tasks"), { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(store, "tasks", entry.name);
      const files = [API_FILE, ...UI_FILES].map((n) => path.join(dir, n));
      const stats = await Promise.all(files.map((f) => fs.stat(f).catch(() => null)));
      const present = files.map((file, i) => ({ file, stat: stats[i] })).filter((f): f is { file: string; stat: NonNullable<(typeof stats)[number]> } => !!f.stat?.isFile());
      if (present.length === 0) continue;
      const apiFile = present.find((f) => path.basename(f.file) === API_FILE)?.file ?? present[0]!.file;
      const modified = Math.max(...present.map((f) => f.stat.mtimeMs));
      const cwd = await taskCwd(apiFile, history, entry.name);
      if (!cwd) continue;
      const seen = found.get(entry.name);
      if (seen && seen.modified >= modified) continue;
      found.set(entry.name, { id: entry.name, file: apiFile, modified, agent: "cline", cwd });
    }
  }
  return [...found.values()];
}

/** The Cline tasks recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findClineSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const targets = [...new Set(dirs.map((d) => path.resolve(d)))];
  if (targets.length === 0) return [];
  return (await allSessions(env)).filter((s) => targets.some((t) => samePath(path.resolve(s.cwd!), t))).sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Cline tasks on this machine, newest first. */
export async function newestClineFolders(env: Record<string, string | undefined> = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  const best = new Map<string, number>();
  for (const s of await allSessions(env)) best.set(s.cwd!, Math.max(best.get(s.cwd!) ?? 0, s.modified));
  return [...best.entries()]
    .map(([dir, modified]) => ({ dir, modified }))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, max);
}

// ---------------------------------------------------------------------------------------------
// Reading one task

async function readJson(file: string): Promise<unknown> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile() || stat.size > 512 * 1024 * 1024) return undefined;
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return undefined;
  }
}

/** Reads a Cline task: its API file and its UI file (a task given by either file reads both). */
export async function loadClineSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const dir = path.dirname(session.file);
  const parser = new ClineSession(session.cwd ?? fallbackCwd, undefined, meta);
  let uiTime: number | undefined;
  for (const name of UI_FILES) {
    const ui = await readJson(path.join(dir, name));
    if (ui === undefined) continue;
    parser.ui(ui);
    uiTime = (await fs.stat(path.join(dir, name)).catch(() => null))?.mtimeMs;
    break;
  }
  parser.api(await readJson(path.join(dir, API_FILE)));
  const parsed = parser.finish();
  // A task given by path is named after its file: the folder name is its id (the ms it began).
  parsed.id = /^(?:api_conversation_history|ui_messages|claude_messages)\.json$/.test(session.id) ? path.basename(dir) : session.id;
  // The folder the first message names is where its tools ran.
  if (parser.startCwd) parsed.cwd = parser.startCwd;
  if (parsed.start === undefined) {
    const began = Number(path.basename(dir));
    if (Number.isFinite(began) && began > 1_000_000_000_000) parsed.start = began;
  }
  if (parsed.end === undefined) parsed.end = uiTime ?? (session.modified > 0 ? session.modified : undefined);
  return parsed;
}
