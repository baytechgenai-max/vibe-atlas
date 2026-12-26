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
 * Cline 4.x keeps its own new sessions elsewhere (`sessions.db` and `sessions/<id>/`, SDK-shaped
 * messages): where and what is in `cline-sdk-store.ts` (tag `v4.1.30`), and what the SDK's tools
 * (`editor`, `apply_patch`, `read_files`, `search_codebase`, `run_commands`) are and return is
 * `ClineSession.sdk` below (`sdk/packages/core/src/extensions/tools/{schemas,definitions,constants}.ts`,
 * `executors/bash.ts`, `core/src/runtime/config/agent-message-codec.ts`). 4.x lists the folders above
 * as "legacy" tasks and, once one is resumed, as a session of the same id: it is listed once, as the
 * 4.x session.
 *
 * Not read: Cline's checkpoints, 3.x sub-agents (`use_subagents`), MCP tool calls and browser actions.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's result
 * for its exit code and test summary. Parsing is pure ({@link ClineSession}); the disk is touched
 * only by {@link findClineSessions}, {@link newestClineFolders}, {@link isClineTaskFile} and
 * {@link loadClineSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isSdkMessagesFile, isoMs, readSdkSession, sdkSessions } from "./cline-sdk-store.ts";
import { patchOpsIn } from "./codex-session.ts";
import { testSignals } from "./session-checks.ts";
import { runResult, stripBom, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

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
  /** 4.x: the input as the model gave it (a string or an array for some tools). */
  raw?: unknown;
  /** 4.x: when its result (else the call) was written, ms. */
  at?: number;
  /** 4.x: the SDK's tools return one result per file, command or query. */
  ops?: Op[];
  /** 4.x: the tool did not run (skipped, unknown, or it threw): `is_error` on the result block. */
  isError?: boolean;
}

/** One entry of what an SDK tool returns: `ToolOperationResult` (`core/src/extensions/tools/types.ts`). */
interface Op {
  query: string;
  result: string;
  error?: string;
  success: boolean;
}

const asOps = (value: unknown): Op[] | undefined => {
  const list = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : undefined;
  if (!list || list.length === 0 || !list.every((o) => typeof obj(o).success === "boolean")) return undefined;
  return list.map((raw) => {
    const o = obj(raw);
    const result = typeof o.result === "string" ? o.result : o.result === undefined || o.result === null ? "" : JSON.stringify(o.result);
    return { query: typeof o.query === "string" ? o.query : "", result, ...(str(o.error) ? { error: String(o.error) } : {}), success: o.success === true };
  });
};

/**
 * A 4.x `tool_result` block's content (`agent-message-codec.ts`, `persisted-tool-result-content.ts`):
 * what a tool returned is kept as is when it is a string or an array (`read_files`, `run_commands`
 * and `search_codebase` return an array of `ToolOperationResult`), else as its JSON text (`editor`
 * and `apply_patch` return one); a legacy task carried over keeps its text.
 */
function sdkResult(content: unknown): { ops?: Op[]; text: string } {
  const ops = asOps(content);
  if (ops) return { ops, text: ops.map((o) => o.error ?? o.result).join("\n") };
  if (Array.isArray(content)) return sdkResult(blockText(content));
  if (typeof content !== "string") return { text: "" };
  const head = content.trimStart()[0];
  if (head === "{" || head === "[") {
    try {
      const parsed: unknown = JSON.parse(content);
      const inner = asOps(parsed);
      if (inner) return { ops: inner, text: inner.map((o) => o.error ?? o.result).join("\n") };
      if (Array.isArray(parsed) && parsed.every((b) => obj(b).type === "text")) return { text: blockText(parsed) };
    } catch {
      // plain text that starts with a bracket
    }
  }
  return { text: content };
}

/** The text between an opening tag (matched by `open`) and `close`, or all that follows when `close` is missing. */
function between(text: string, open: RegExp, close: string): string | undefined {
  const start = open.exec(text);
  if (!start) return undefined;
  const from = start.index + start[0].length;
  const end = text.indexOf(close, from);
  return text.slice(from, end < 0 ? undefined : end);
}

/** What the person typed in a 4.x user message: its `<user_input>` / `<user_command>` wrapper and `<mode_notice>`s taken off (`shared/src/prompt/format.ts`), or a legacy `<task>`. */
export function clinePrompt(text: string): string {
  const task = between(text, /<task>\s*/, "</task>");
  if (task !== undefined) return task.trim();
  let rest = text;
  for (let start = rest.indexOf("<mode_notice>"); start !== -1; start = rest.indexOf("<mode_notice>")) {
    const end = rest.indexOf("</mode_notice>", start);
    if (end === -1) break;
    rest = rest.slice(0, start) + rest.slice(end + "</mode_notice>".length);
  }
  const input = between(rest, /<user_input\b[^>]*>/, "</user_input>");
  if (input !== undefined) return input.trim();
  const slash = /<user_command\s+slash="([^"]+)"[^>]*>/.exec(rest);
  if (slash) return `/${slash[1]} ${(between(rest, /<user_command\b[^>]*>/, "</user_command>") ?? "").trim()}`.trim();
  return rest.trim();
}

/** The paths a `read_files` call names (the SDK takes many shapes), one entry per request, `undefined` for one with no path. */
function readRequests(raw: unknown): (string | undefined)[] {
  const out: (string | undefined)[] = [];
  const add = (value: unknown): void => {
    if (typeof value === "string") {
      if (value.trim()) out.push(value);
    } else if (Array.isArray(value)) value.forEach(add);
    else {
      const o = obj(value);
      const given = str(o.path) ?? str(o.file_path) ?? str(o.filePath);
      const lists = ["files", "file_paths", "paths"].filter((k) => o[k] !== undefined);
      if (given) out.push(given);
      else if (lists.length > 0) lists.forEach((k) => add(o[k]));
      else out.push(undefined);
    }
  };
  add(raw);
  return out;
}

/** The command lines a `run_commands` call names (strings, `{ command, args }`, `{ cmd }`, or a list). */
function commandLines(raw: unknown): string[] {
  const out: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value === "string") {
      if (value.trim()) out.push(value);
    } else if (Array.isArray(value)) value.forEach(add);
    else {
      const o = obj(value);
      if (typeof o.command === "string" && o.command.trim()) {
        const args = arr(o.args).filter((a): a is string => typeof a === "string");
        out.push(args.length > 0 ? [o.command, ...args.map((a) => (/[\s"]/u.test(a) ? JSON.stringify(a) : a))].join(" ") : o.command);
      } else if (typeof o.cmd === "string") out.push(o.cmd);
      else if (o.commands !== undefined) add(o.commands);
    }
  };
  add(raw);
  return out;
}

/** A result's `query` is the command cut to 200 characters (`formatRunCommandQueryPreview`): the whole command is in the call. */
function fullCommand(query: string, given: readonly string[]): string {
  const cut = query.indexOf(" ... [command truncated:");
  if (cut < 0) return query;
  const head = query.slice(0, cut);
  return given.find((c) => c.startsWith(head)) ?? head;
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

  /**
   * A 4.x session's messages (`<id>.messages.json`): `tool_use` blocks in assistant messages and their
   * `tool_result` blocks, matched by id, with the message `ts` (ms) as the time. `person` is false for
   * a sub-agent's, whose first message is its task, not the person's prompt.
   */
  sdk(messages: unknown, person = true): void {
    const byId = new Map<string, Call>();
    arr(messages)
      .map(obj)
      .forEach((message, index) => {
        const at = num(message.ts);
        this.span(at);
        const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : arr(message.content).map(obj);
        for (const block of content) {
          if (block.type === "tool_use" && str(block.name)) {
            const call: Call = { id: str(block.id), name: String(block.name), input: obj(block.input), raw: block.input, turn: index, ...(at !== undefined ? { at } : {}) };
            this.calls.push(call);
            if (call.id) byId.set(call.id, call);
          } else if (block.type === "tool_result") {
            const call = byId.get(String(block.tool_use_id));
            if (!call) continue;
            const { ops, text } = sdkResult(block.content);
            call.result = text.replace(RESULT_HEAD, "");
            if (ops) call.ops = ops;
            if (block.is_error === true) call.isError = true;
            if (at !== undefined) call.at = at;
          } else if (person && message.role === "user" && block.type === "text" && typeof block.text === "string" && block.text.trim() !== "" && !RESULT_HEAD.test(block.text)) {
            if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
            this.firstTask ??= clinePrompt(block.text);
          }
        }
      });
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    if (this.meta?.wantPrompt && this.firstTask && this.meta.prompt === undefined) this.meta.prompt = this.firstTask.replace(/^<task>\s*|\s*<\/task>$/g, "");
    for (const call of this.calls) {
      this.session.toolCalls++;
      const at = call.at ?? this.turns.get(call.turn)?.last;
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
    const failed = call.result === undefined || call.isError === true || (call.ops ? call.ops.some((o) => !o.success) : refused(call.result));
    if (name === "editor") return this.sdkEdit(call, failed);
    if (name === "read_files") return this.sdkRead(call);
    if (name === "search_codebase") return [{ tool: name, kind: "search", paths: [this.base] }];
    if (name === "run_commands") return this.sdkRun(call);
    if (name === "apply_patch") return this.patch(name, typeof call.raw === "string" ? { input: call.raw } : input, failed);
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

  /** 4.x `editor { path, old_text?, new_text, insert_line? }`: a replacement, an insertion, or a new file (no `old_text` and no `insert_line`: the SDK refuses it for a file that exists). */
  private sdkEdit(call: Call, failed: boolean): Touch[] {
    const file = str(call.input.path) ?? str(call.input.file_path);
    if (!file) return [];
    const base = { tool: call.name, kind: "edit" as const, paths: [this.resolve(file)], ...(failed ? { failed: true } : {}) };
    const given = call.input.new_text;
    const after = typeof given === "string" ? given : "";
    const insert = call.input.insert_line !== undefined && call.input.insert_line !== null && call.input.insert_line !== "";
    if (!insert && typeof call.input.old_text === "string") {
      const counts = textDiffCounts(call.input.old_text, after);
      return [withSignals({ ...base, added: counts.added, removed: counts.removed }, split(after), split(call.input.old_text))];
    }
    const written = split(after);
    const touch: Touch = { ...base, added: written.length, removed: 0 };
    if (!insert && !failed) touch.created = true;
    return [withSignals(touch, written, [])];
  }

  /** 4.x `read_files`: one read per request; a request whose own result failed (a missing file) did not happen. */
  private sdkRead(call: Call): Touch[] {
    return readRequests(call.raw).flatMap((file, i): Touch[] => {
      if (!file) return [];
      const failed = call.result === undefined || call.isError === true || call.ops?.[i]?.success === false;
      return [{ tool: call.name, kind: "read", paths: [this.resolve(file)], ...(failed ? { failed: true } : {}) }];
    });
  }

  /** 4.x `run_commands`: one result per command; the exit code is in the `error` of a failed one (`Command exited with code N`). */
  private sdkRun(call: Call): Touch[] {
    const given = commandLines(call.raw);
    const entries = call.ops ? call.ops.map((op) => ({ command: fullCommand(op.query, given), op })) : given.map((command) => ({ command, op: undefined }));
    return entries.map(({ command, op }) => {
      const touch: Touch = { tool: call.name, kind: "run", paths: [], command };
      if (call.result === undefined) touch.resultUnknown = CLINE_NO_RESULT;
      // `is_error`: the call was skipped (plan mode refuses a command that writes), unknown, or threw; a command's own failure is in its entry.
      else if (call.isError) touch.notRun = true;
      else if (!op) touch.resultUnknown = CLINE_NO_EXIT;
      else if (op.success) runResult(touch, keep(op.result), false);
      else {
        const error = op.error ?? "";
        const code = /^Command exited with code (-?\d+)/.exec(error)?.[1];
        if (code !== undefined) runResult(touch, `Exit code ${code}\n${keep(op.result)}`, true);
        else if (/^Command terminated (?:by signal|without an exit code)/.test(error)) touch.failed = true;
        else if (/^Command timed out after/.test(error)) Object.assign(touch, { failed: true, timedOut: true });
        // `Command failed: Failed to execute command: ...` and the rest: it did not start.
        else touch.notRun = true;
      }
      return touch;
    });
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
      return JSON.parse(stripBom(text));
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
 * Cline's storage folders (each holds `tasks/` and `state/`; 4.x's own sessions are in `cline-sdk-store.ts`): `$VIBE_ATLAS_CLINE_DIR` (ours, for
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
  // Where 3.x's standalone build, and 4.x for the tasks it lists as legacy, keep `tasks/` (`$CLINE_DATA_DIR`, else `$CLINE_DIR/data`).
  stores.push(env.CLINE_DATA_DIR?.trim() || path.join(env.CLINE_DIR || path.join(home, ".cline"), "data"));
  return [...new Set(stores.map((s) => path.resolve(s)))];
}

const API_FILE = "api_conversation_history.json";
const UI_FILES = ["ui_messages.json", "claude_messages.json"];
const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Whether a file is one of a Cline task's records, by name and by its folder (`tasks/<id>/`). */
export async function isClineTaskFile(file: string): Promise<boolean> {
  // 4.x: `<sessions>/<id>/<id>.messages.json`.
  if (isSdkMessagesFile(file)) return true;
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
      return /^\s*\[\s*\{\s*"role"\s*:/.test(stripBom(buffer.toString("utf8", 0, bytesRead)));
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
      const text = stripBom(buffer.toString("utf8", 0, bytesRead)).replaceAll("\\\\", "\\");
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
    for (const item of arr(JSON.parse(stripBom(await fs.readFile(path.join(store, "state", "taskHistory.json"), "utf8"))))) {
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

/**
 * Every Cline task: 3.x's under each storage folder (with the folder it ran in when the record names
 * it) and 4.x's own sessions; a 3.x task a 4.x session has the id of was resumed there and is that session.
 * Given `dirs`, the 4.x sessions are those of these folders and have their files checked.
 */
async function allSessions(env: Record<string, string | undefined>, dirs?: readonly string[]): Promise<SessionFile[]> {
  const legacy = await legacySessions(env);
  const sdk = await sdkSessions(env, dirs, dirs !== undefined);
  return [...legacy.filter((s) => !sdk.ids.has(s.id)), ...sdk.sessions.map((s): SessionFile => ({ id: s.id, file: s.file, modified: s.modified, agent: "cline", cwd: s.cwd }))];
}

async function legacySessions(env: Record<string, string | undefined>): Promise<SessionFile[]> {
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
  return (await allSessions(env, targets)).filter((s) => targets.some((t) => samePath(path.resolve(s.cwd!), t))).sort((a, b) => b.modified - a.modified);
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
    return JSON.parse(stripBom(await fs.readFile(file, "utf8")));
  } catch {
    return undefined;
  }
}

/** Reads a Cline task: its API file and its UI file (a task given by either file reads both). */
export async function loadClineSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  if (isSdkMessagesFile(session.file)) return loadSdkSession(session, fallbackCwd, meta);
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

/** Reads a 4.x session: its messages file, its manifest (times, folder, title, prompt) and its sub-agents' messages. */
async function loadSdkSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const parts = await readSdkSession(session.file);
  const manifest = parts.manifest ?? {};
  const cwd = str(manifest.cwd) ?? session.cwd ?? fallbackCwd;
  if (meta) {
    const title = str(obj(manifest.metadata).title);
    if (title) {
      meta.title = title.trim();
      meta.titleKind = "ai";
    }
    // The prompt as the session was started with; the messages say it too, when there is no manifest.
    if (meta.wantPrompt && meta.prompt === undefined && str(manifest.prompt)) meta.prompt = clinePrompt(String(manifest.prompt));
  }
  const parser = new ClineSession(cwd, undefined, meta);
  parser.sdk(parts.messages);
  const parsed = parser.finish();
  // Sub-agents' and teammates' files sit beside it: what they edited, they edited for this session.
  for (const child of parts.children) {
    const sub = new ClineSession(cwd, parsed);
    sub.sdk(child.messages, false);
    sub.finish();
  }
  parsed.subagents = parts.children.length;
  parsed.id = path.basename(path.dirname(session.file));
  parsed.cwd = cwd;
  const started = isoMs(manifest.started_at);
  if (started !== undefined) {
    parsed.start = Math.min(parsed.start ?? started, started);
    if (parsed.firstPrompt === undefined && str(manifest.prompt)) parsed.firstPrompt = started;
  }
  // The session ends at its manifest's end or its last message; with neither, at its last write.
  const last = [parsed.end, isoMs(manifest.ended_at), parts.updated].filter((t): t is number => t !== undefined);
  if (last.length > 0) parsed.end = Math.max(...last);
  else if (session.modified > 0) parsed.end = session.modified;
  return parsed;
}
