/**
 * Roo Code and Kilo Code sessions for `recap`: what a Roo Code task (the VS Code extension
 * `rooveterinaryinc.roo-cline`) or a Kilo Code session (`kilocode.kilo-code`) touched, read from the
 * files each keeps. Both are descendants of Cline whose tool names, message shapes and result texts
 * have moved on from it; the Cline reader (`cline-session.ts`) is not reused for them, this file
 * reads their own shapes.
 *
 * The layout and shapes come from the public source, read at these tags (nothing was installed or run):
 *
 * - Roo Code, github.com/RooCodeInc/Roo-Code, tag `v3.54.0` (commit 27001b2, 2026-05-15, the newest
 *   tag) and, for the XML tool era that is still in old task folders, tag `v3.35.0` (commit bb39bdb,
 *   2025-12-01). Under `src/`: `shared/globalFileNames.ts` (`api_conversation_history.json`,
 *   `ui_messages.json`, `history_item.json`, `_index.json`), `utils/storage.ts` (`getTaskDirectoryPath`
 *   = `<globalStorage>/tasks/<taskId>`; the `customStoragePath` setting replaces `<globalStorage>`),
 *   `core/task-persistence/{apiMessages,taskMessages,TaskHistoryStore}.ts` (the API file is an array of
 *   Anthropic messages each with its own `ts`; `<globalStorage>/tasks/_index.json` is
 *   `{ version: 1, entries: HistoryItem[] }` and `tasks/<id>/history_item.json` one item),
 *   `packages/types/src/{history,message,tool}.ts` (`HistoryItem`: `id`, `rootTaskId`, `parentTaskId`,
 *   `ts`, `task`, `workspace`, `mode`; `ClineMessage`: `ts`, `type`, `say` / `ask`, `text`,
 *   `conversationHistoryIndex`; the tool names), `core/prompts/tools/native-tools/*.ts` and
 *   `core/assistant-message/{NativeToolCallParser,presentAssistantMessage}.ts` (native tool calls are
 *   `tool_use { id, name, input }` blocks, the model's own name kept: `write_to_file { path, content }`,
 *   `apply_diff { path, diff }` with SEARCH/REPLACE blocks that carry a `:start_line:` line and a `-------`
 *   rule, `edit` and its alias `search_and_replace` and `search_replace { file_path, old_string,
 *   new_string }`, `edit_file { file_path, old_string, new_string }` (an empty `old_string` creates),
 *   `apply_patch { patch }` (Codex's envelope), `read_file { path, mode?, offset?, limit? }`,
 *   `search_files { path, regex }`, `list_files { path }`, `codebase_search { query }`, `execute_command
 *   { command, cwd?, timeout? }`, `new_task`, `update_todo_list`; results are `tool_result { tool_use_id,
 *   content, is_error? }` blocks in the next user message), `core/prompts/responses.ts` (`toolDenied` /
 *   `toolError` / `toolApprovedWithFeedback` are JSON with a `status`), `integrations/editor/DiffViewProvider.ts`
 *   (`pushToolWriteResult`: an edit's result is JSON `{ path, operation: "created" | "modified", ... }`, in
 *   the XML era `<file_write_result>` with the same `operation`), `core/tools/{WriteToFile,ApplyDiff,Edit,
 *   SearchReplace,EditFile,ApplyPatch,ReadFile,ExecuteCommand}Tool.ts` (the failure and refusal texts and a
 *   command's result: `Command executed in terminal within working directory '<dir>'. Exit code: N` with
 *   `Command execution was not successful, inspect the cause and adjust as needed.` before a non-zero code,
 *   `Process terminated by signal S`, `Exit code: <undefined, notify user>`, `Command is still running in
 *   terminal ...`, the user-timeout text, and a long output's `Command executed in '<dir>'. Exit code: N`
 *   with the output persisted), `core/environment/getEnvironmentDetails.ts` (the first user message holds
 *   `# Current Workspace Directory (<folder>) Files`), `apps/cli` and `packages/vscode-shim/src/utils/paths.ts`
 *   (the Roo CLI keeps the same layout in `~/.vscode-mock/global-storage`). At v3.35.0 (`core/tools/
 *   {InsertContent,SearchAndReplace,MultiApplyDiff}Tool.ts`, `assistant-message/presentAssistantMessage.ts`):
 *   the older XML protocol writes calls as tags in the assistant's text (`<apply_diff><path>..</path>
 *   <diff>..</diff></apply_diff>`, `<insert_content>` with `<path>`, `<line>`, `<content>`, `<search_and_replace>`
 *   with `<path>` and `<operations>` JSON) and each result as two text blocks, `[tool for 'x'] Result:` and the
 *   text. 3.54 has native calls only.
 * - Kilo Code, github.com/Kilo-Org/kilocode, tag `v7.10.0` (commit e615748, 2026-12-18, the newest tag).
 *   Kilo 7 rewrote the extension on the Kilo CLI, a fork of OpenCode: sessions are rows of
 *   `$XDG_DATA_HOME/kilo/kilo.db` (`packages/core/src/global.ts`, `packages/opencode/src/storage/db.ts`,
 *   `packages/core/src/session/sql.ts`) with OpenCode's 1.x shapes, read by `opencode-session.ts` (see its
 *   `KILO_FLAVOR`). The tasks of the earlier extension (4.x to 5.x, a Roo Code fork) stay where they were,
 *   `<globalStorage>/tasks/<id>/` in `kilocode.kilo-code`'s folder (`packages/kilo-vscode/src/legacy-migration/
 *   {task-store.ts,sessions/migrate.ts,sessions/lib/*}`: it reads `api_conversation_history.json` and
 *   `ui_messages.json` with Roo's `ApiMessage` type, `history_item.json` and `tasks/_index.json` for the
 *   workspace; its history otherwise lives in VS Code's own state database, not read here) and are read here
 *   as Roo tasks; `roo-import/service.ts` there lists the Roo folders (`rooveterinaryinc.roo-cline`,
 *   `rooveterinaryinc.roo-code`, `rooveterinaryinc.roo-code-nightly`, `roovscode.roo-cline`, `roovscode.roo-code`).
 *   The old Kilo extension's own tool result texts are not in that source: they are assumed to be Roo's.
 *
 * Where: VS Code's `<user data>/User/globalStorage/<extension id>` (macOS `~/Library/Application Support/Code`,
 * Linux `$XDG_CONFIG_HOME` or `~/.config`, Windows `%APPDATA%`; also `Code - Insiders`, `VSCodium`, `Cursor`,
 * `Windsurf`), and for Roo `~/.vscode-mock/global-storage` (its CLI):
 *
 *     <storage>/tasks/<taskId>/api_conversation_history.json   Anthropic messages with `ts`: the calls and their results
 *     <storage>/tasks/<taskId>/ui_messages.json                what the extension showed (with times)
 *     <storage>/tasks/<taskId>/history_item.json               { id, ts, task, workspace, parentTaskId, ... }
 *     <storage>/tasks/_index.json                              { version: 1, entries: [history items] }
 *
 * A task Roo delegates with `new_task` is a task of its own with `parentTaskId` in its history item: it is
 * read with its parent (as a sub-agent), not listed. The folder is `workspace` of the history item, else the
 * first user message's `# Current Workspace Directory (...)`.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's result for its
 * exit code and test summary. Parsing is pure ({@link RooSession}); the disk is touched only by
 * {@link findRooSessions}, {@link newestRooFolders}, {@link isRooTaskFile}, {@link loadRooSession} and the
 * Kilo counterparts.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { patchOpsIn } from "./codex-session.ts";
import { findOpenCodeSessions, KILO_FLAVOR, loadOpenCodeSession, newestOpenCodeFolders } from "./opencode-session.ts";
import { testSignals } from "./session-checks.ts";
import { runResult, stripBom, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Which product's task folders these are: Roo Code, or Kilo Code's earlier extension. */
export type RooFamily = "roo" | "kilo";
const LABEL: Record<RooFamily, string> = { roo: "Roo Code", kilo: "Kilo Code" };

/** Why a command's outcome is unknown when the record has its call and no result. */
export const rooNoResult = (family: RooFamily = "roo"): string => `${LABEL[family]}'s record has the call but no result (the task stopped while it ran)`;
/** Why: the result states no exit code (its terminal integration reported none). */
export const rooNoExit = (family: RooFamily = "roo"): string => `${LABEL[family]} recorded the command without its exit code`;
/** Why: the result says the command was still running. */
export const rooStillRunning = (): string => "the command was still running in the terminal when its result was taken";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const split = (value: unknown): string[] => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);
const esc = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Keeps the start and the end of a long output: the exit code and a test summary close it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

function withSignals(touch: Touch, added: readonly string[], removed: readonly string[]): Touch {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
  return touch;
}

const EDIT = new Set(["write_to_file", "write_file", "apply_diff", "apply_patch", "edit", "edit_file", "search_replace", "search_and_replace", "insert_content"]);
const READ = new Set(["read_file"]);
const SEARCH = new Set(["search_files", "list_files", "list_code_definition_names", "codebase_search"]);
const RUN = new Set(["execute_command"]);
/** Every tool name: the XML tags of the older prompt that open a call. */
const TOOLS = new Set([
  ...EDIT,
  ...READ,
  ...SEARCH,
  ...RUN,
  "read_command_output",
  "ask_followup_question",
  "attempt_completion",
  "browser_action",
  "use_mcp_tool",
  "access_mcp_resource",
  "switch_mode",
  "new_task",
  "update_todo_list",
  "run_slash_command",
  "generate_image",
  "fetch_instructions",
  "skill",
]);

interface Call {
  /** `tool_use.id`; none for a call read from XML. */
  id?: string;
  name: string;
  input: Record<string, unknown>;
  /** The index of the assistant message in the API file. */
  turn: number;
  /** The result text (without the `[tool for 'x'] Result:` heading of the XML era). */
  result?: string;
  /** `is_error` on the result block: the call was skipped. */
  isError?: boolean;
  /** When its result (else the call) was written, ms. */
  at?: number;
  /** XML era: the files of a multi-file `<args>` (`read_file`, `apply_diff`). */
  files?: { path: string; diff?: string }[];
}

/** `[write_to_file for 'a.ts'] Result:` (the XML era's heading), and what follows it in the same block. */
const RESULT_HEAD = /^\[([a-z_]+)(?: for [\s\S]*?)?\] Result:[ \t]*\n?([\s\S]*)$/;

/** The text of a result block's content: a string or text blocks. */
function blockText(content: unknown): string {
  if (typeof content === "string") return content;
  return arr(content)
    .map((b) => (obj(b).type === "text" ? (str(obj(b).text) ?? "") : ""))
    .join("\n");
}

/** Roo's `{"status":"approved","feedback":...}` line (and the blank line after it) put before a tool's own result. */
function unwrap(text: string): string {
  return text.replace(/^\{"status":"approved"[^\n]*\}\n+/, "");
}

/** A result that says the tool did not do its work: an error, a refusal, a call skipped after one. */
function refused(text: string): boolean {
  const t = text.trimStart();
  return (
    /^\{\s*"status"\s*:\s*"(?:denied|error)"/.test(t) ||
    /^(?:The user denied this operation\.|Changes were rejected by the user\.|Delete operation was rejected by the user\.|Changes to [\s\S]{1,300} (?:were|was) not approved by user|Skipping tool [\s\S]{0,300}due to user rejecting a previous tool|Tool [\s\S]{0,300}was interrupted and not executed|Unable to apply diffs? to file|File does not exist at path|Failed to read file|Invalid tool call|Roo tried to use|<error_details>)/.test(t)
  );
}

/** A write that changed nothing (`No changes needed for 'x'`). */
const NO_CHANGE = /^No changes needed for /;

/** The SEARCH/REPLACE blocks of an `apply_diff`: the text each searched for and put in its place (Roo's `:start_line:` and `-------` lines are not content). */
export function rooBlocks(diff: string): { search: string; replace: string }[] {
  const out: { search: string; replace: string }[] = [];
  let part: "none" | "meta" | "search" | "replace" = "none";
  let search: string[] = [];
  let replace: string[] = [];
  for (const line of diff.split("\n")) {
    if (part === "none" || part === "replace") {
      if (/^<{3,} SEARCH\s*$/.test(line)) {
        if (part === "replace") out.push({ search: search.join("\n"), replace: replace.join("\n") });
        search = [];
        replace = [];
        part = "meta";
        continue;
      }
    }
    if (part === "meta") {
      if (/^:(?:start|end)_line:\s*\d*\s*$/.test(line)) continue;
      part = "search";
      if (/^-{3,}\s*$/.test(line)) continue;
    }
    if (part === "search" && /^={3,}\s*$/.test(line)) part = "replace";
    else if (part === "replace" && /^>{3,} REPLACE\s*$/.test(line)) {
      out.push({ search: search.join("\n"), replace: replace.join("\n") });
      search = [];
      replace = [];
      part = "none";
    } else if (part === "search") search.push(line);
    else if (part === "replace") replace.push(line);
  }
  if (part === "replace") out.push({ search: search.join("\n"), replace: replace.join("\n") });
  return out;
}

/** The folder `# Current Workspace Directory (<folder>) Files` of a first user message names. */
export function rooCwd(text: string): string | undefined {
  const m = /# Current (?:Workspace|Working) Directory \(((?:\/|[A-Za-z]:[\\/]|\\\\)[^)\n]*)\) Files/.exec(text);
  return m?.[1];
}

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
    // `<args><file><path>x</path>...</file></args>`: several files in one call (`read_file`, `apply_diff`).
    const args = /<args>([\s\S]*)<\/args>/.exec(body)?.[1];
    const rest = args === undefined ? body : body.replace(/<args>[\s\S]*<\/args>/, "");
    for (const key of ["path", "content", "diff", "command", "regex", "file_pattern", "patch", "line", "operations", "cwd", "query"]) {
      const start = rest.indexOf(`<${key}>`);
      if (start < 0) continue;
      const from = start + key.length + 2;
      // File text may hold the closing tag itself: the last one closes it.
      const end = key === "content" || key === "diff" || key === "patch" || key === "operations" ? rest.lastIndexOf(`</${key}>`) : rest.indexOf(`</${key}>`, from);
      input[key] = rest.slice(from, end < from ? rest.length : end).replace(/^\n/, "").replace(/\n$/, "");
    }
    const call: Call = { name, input, turn };
    if (args !== undefined && input.path === undefined) {
      const files: { path: string; diff?: string }[] = [];
      for (const file of args.matchAll(/<file>([\s\S]*?)<\/file>/g)) {
        const p = /<path>([\s\S]*?)<\/path>/.exec(file[1]!)?.[1]?.trim();
        if (!p) continue;
        const diffs = [...file[1]!.matchAll(/<diff>([\s\S]*?)<\/diff>/g)].map((d) => /<content>([\s\S]*?)<\/content>/.exec(d[1]!)?.[1] ?? d[1]!);
        files.push({ path: p, ...(diffs.length > 0 ? { diff: diffs.join("\n") } : {}) });
      }
      call.files = files;
    }
    out.push(call);
  }
  return out;
}

export class RooSession {
  readonly session: ParsedSession;
  /** The folder `# Current Workspace Directory (...)` names. */
  startCwd?: string;
  private base: string;
  private readonly calls: Call[] = [];
  /** Per assistant message: when its UI messages were written (the fallback when the API file has no `ts`). */
  private readonly turns = new Map<number, number>();
  private firstTask?: string;

  constructor(
    private readonly family: RooFamily,
    cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.session = into ?? { id: "", agent: family, toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = family;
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

  /** `ui_messages.json`: the times, the task, and the time of each turn when the API file has none. */
  ui(messages: unknown): void {
    arr(messages).forEach((raw, i) => {
      const m = obj(raw);
      const at = num(m.ts);
      this.span(at);
      if (at === undefined) return;
      // The task is the first message: `say("text", task)` (`core/task/Task.ts` `startTask`).
      if (m.type === "say" && (m.say === "task" || (i === 0 && m.say === "text"))) {
        if (this.session.firstPrompt === undefined || at < this.session.firstPrompt) this.session.firstPrompt = at;
        this.firstTask ??= typeof m.text === "string" ? m.text : undefined;
      }
      const index = num(m.conversationHistoryIndex);
      // The assistant message answering the user message at `index` is the next one.
      if (index !== undefined) this.turns.set(index + 1, Math.max(this.turns.get(index + 1) ?? at, at));
    });
  }

  /** `api_conversation_history.json`: the calls and their results. */
  api(messages: unknown): void {
    const list = arr(messages).map(obj);
    const byId = new Map<string, Call>();
    let sawUser = false;
    list.forEach((message, index) => {
      const at = num(message.ts);
      this.span(at);
      // Reasoning items (`type: "reasoning"`) carry no role.
      if (message.role !== "assistant" && message.role !== "user") return;
      const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : arr(message.content).map(obj);
      if (message.role === "assistant") {
        for (const block of content) {
          if (block.type === "tool_use" && str(block.name)) {
            const call: Call = { id: str(block.id), name: String(block.name), input: obj(block.input), turn: index, ...(at !== undefined ? { at } : {}) };
            this.calls.push(call);
            if (call.id) byId.set(call.id, call);
          } else if (block.type === "text" && typeof block.text === "string" && block.text.includes("<") && message.isSummary !== true) {
            for (const call of xmlCalls(block.text, index)) this.calls.push({ ...call, ...(at !== undefined ? { at } : {}) });
          }
        }
        return;
      }
      // A user message: the results of the assistant message before it, or the person's own text.
      const results = content.filter((b) => b.type === "tool_result");
      const texts = content.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => String(b.text));
      const headed = texts.some((t) => RESULT_HEAD.test(t));
      if (!sawUser && results.length === 0 && !headed && message.isSummary !== true) {
        sawUser = true;
        if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
        const joined = texts.join("\n");
        this.firstTask ??= /<task>\s*([\s\S]*?)\s*<\/task>/.exec(joined)?.[1];
        const cwd = rooCwd(joined);
        if (cwd) {
          this.startCwd = cwd;
          this.base = cwd;
        }
      }
      for (const block of results) {
        const call = byId.get(String(block.tool_use_id));
        if (!call) continue;
        call.result = unwrap(blockText(block.content));
        if (block.is_error === true) call.isError = true;
        if (at !== undefined) call.at = at;
      }
      if (headed) {
        // XML era: a text block `[tool for 'x'] Result:` and, next to it, a block with the result.
        const mine = this.calls.filter((c) => c.turn === index - 1 && c.id === undefined && c.result === undefined);
        const found: { name: string; text: string }[] = [];
        for (let i = 0; i < texts.length; i++) {
          const head = RESULT_HEAD.exec(texts[i]!);
          if (!head) continue;
          let body = head[2]!;
          const next = texts[i + 1];
          if (body === "" && next !== undefined && !RESULT_HEAD.test(next) && !/^\s*<environment_details>/.test(next)) {
            body = next;
            i++;
          }
          found.push({ name: head[1]!, text: unwrap(body) });
        }
        for (const call of mine) {
          const k = found.findIndex((f) => f.name === call.name);
          if (k < 0) continue;
          call.result = found.splice(k, 1)[0]!.text;
          if (at !== undefined) call.at = at;
        }
      }
    });
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    if (this.meta?.wantPrompt && this.firstTask && this.meta.prompt === undefined) this.meta.prompt = this.firstTask.replace(/^<task>\s*|\s*<\/task>$/g, "");
    for (const call of this.calls) {
      this.session.toolCalls++;
      const at = call.at ?? this.turns.get(call.turn);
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
    const failed = call.result === undefined || call.isError === true || refused(call.result);
    if (EDIT.has(name)) return this.edit(call, failed);
    if (READ.has(name)) return this.read(call);
    if (SEARCH.has(name)) {
      const given = str(input.path);
      return [{ tool: name, kind: "search", paths: [given ? this.resolve(given) : this.base] }];
    }
    if (RUN.has(name)) {
      const command = str(input.command);
      if (!command) return [];
      const touch: Touch = { tool: name, kind: "run", paths: [], command };
      this.runEnd(touch, call.result, call.isError === true);
      return [touch];
    }
    return [];
  }

  /** `read_file { path }` (3.4x and later: one file a call) or `{ files: [{ path }] }` / XML `<args>`: one read per file, a file whose own part of the result is an error did not happen. */
  private read(call: Call): Touch[] {
    const given = arr(call.input.files).map((f) => str(obj(f).path)).filter((p): p is string => !!p);
    const paths = call.files ? call.files.map((f) => f.path) : given.length > 0 ? given : str(call.input.path) ? [String(call.input.path)] : [];
    const result = call.result;
    const whole = result === undefined || call.isError === true || refused(result) || (paths.length === 1 && /^Error: /.test(result.trimStart()));
    // Several files: `File: <path>\n<text>` or `File: <path>\nError: ...` blocks, apart by `---`; the XML era's `<file><path>x</path><error>`.
    const blocks = result === undefined ? [] : result.split("\n\n---\n\n");
    return paths.map((file, i): Touch => {
      const err = new RegExp(`<path>${esc(file)}</path>\\s*<error>`).test(result ?? "") || /^File: [^\n]*\nError: /.test(blocks[i] ?? "");
      return { tool: call.name, kind: "read", paths: [this.resolve(file)], ...(whole || err ? { failed: true } : {}) };
    });
  }

  private edit(call: Call, failed: boolean): Touch[] {
    const { name, input } = call;
    if (name === "apply_patch") return this.patch(call, failed);
    const given = call.files && call.name === "apply_diff" ? call.files : undefined;
    if (given) {
      // The XML era's multi-file `apply_diff`: a file whose own message in the result says it failed did not change.
      return given.flatMap((f) => this.editOne(call, f.path, failed || this.fileFailed(call.result, f.path), { diff: f.diff }));
    }
    const file = str(input.file_path) ?? str(input.path);
    if (!file) return [];
    return this.editOne(call, file, failed, input);
  }

  private fileFailed(result: string | undefined, file: string): boolean {
    if (result === undefined) return true;
    return new RegExp(`(?:Changes to ${esc(file)} (?:were|was) not approved|Unable to apply diffs? to file: [^\\n]*${esc(path.basename(file))}|Error processing ${esc(file)})`).test(result);
  }

  /** One file's edit: what the call's input says was written, kept as a failed touch when the result says it was not. */
  private editOne(call: Call, file: string, failed: boolean, input: Record<string, unknown>): Touch[] {
    const { name } = call;
    const base = { tool: name, kind: "edit" as const, paths: [this.resolve(file)], ...(failed ? { failed: true } : {}) };
    const noChange = !failed && call.result !== undefined && NO_CHANGE.test(call.result.trimStart());
    const created = !failed && call.result !== undefined && (/"operation"\s*:\s*"created"/.test(call.result) || /<operation>created<\/operation>/.test(call.result));
    const done = (touch: Touch, added: readonly string[], removed: readonly string[]): Touch[] => {
      if (noChange) return [{ ...base, added: 0, removed: 0 }];
      if (created) touch.created = true;
      return [withSignals(touch, added, removed)];
    };
    if (name === "apply_diff") {
      let added = 0;
      let removed = 0;
      const plus: string[] = [];
      const minus: string[] = [];
      for (const block of rooBlocks(typeof input.diff === "string" ? input.diff : "")) {
        const counts = textDiffCounts(block.search, block.replace);
        added += counts.added;
        removed += counts.removed;
        plus.push(...split(block.replace));
        minus.push(...split(block.search));
      }
      return done({ ...base, added, removed }, plus, minus);
    }
    if (name === "edit" || name === "search_replace" || name === "edit_file" || (name === "search_and_replace" && typeof input.old_string === "string")) {
      const before = typeof input.old_string === "string" ? input.old_string : "";
      const after = typeof input.new_string === "string" ? input.new_string : "";
      // An empty `old_string` is a new file's whole content (`edit_file`): a trailing newline ends its last line.
      const counts = before === "" ? { added: split(after).length, removed: 0 } : textDiffCounts(before, after);
      // `edit_file` with an empty `old_string` creates the file.
      const creates = name === "edit_file" && before === "" && !failed;
      const touch: Touch = { ...base, added: counts.added, removed: counts.removed };
      if (creates && !noChange) touch.created = true;
      return done(touch, split(after), split(before));
    }
    if (name === "search_and_replace") {
      // 3.2x-3.3x: `{ path, operations: [{ search, replace }] }` (JSON text in the XML era).
      let ops: unknown = input.operations;
      if (typeof ops === "string") {
        try {
          ops = JSON.parse(ops);
        } catch {
          ops = [];
        }
      }
      let added = 0;
      let removed = 0;
      const plus: string[] = [];
      const minus: string[] = [];
      for (const raw of arr(ops)) {
        const op = obj(raw);
        const before = typeof op.search === "string" ? op.search : "";
        const after = typeof op.replace === "string" ? op.replace : "";
        const counts = textDiffCounts(before, after);
        added += counts.added;
        removed += counts.removed;
        plus.push(...split(after));
        minus.push(...split(before));
      }
      return done({ ...base, added, removed }, plus, minus);
    }
    if (name === "insert_content") {
      const written = split(input.content);
      return done({ ...base, added: written.length, removed: 0 }, written, []);
    }
    // write_to_file / write_file: the whole file as written. The record does not hold the file it
    // replaced, so none of its lines count as removed.
    const written = split(input.content);
    return done({ ...base, added: written.length, removed: 0 }, written, []);
  }

  private patch(call: Call, failed: boolean): Touch[] {
    const text = str(call.input.patch) ?? str(call.input.input) ?? "";
    const out: Touch[] = [];
    for (const op of patchOpsIn(text)) {
      const target = this.resolve(op.moveTo ?? op.path);
      const flags = failed ? { failed: true } : {};
      if (op.moveTo) {
        out.push({ tool: call.name, kind: "edit", paths: [this.resolve(op.path)], added: 0, removed: 0, deleted: true, ...flags });
        out.push({ tool: call.name, kind: "edit", paths: [target], added: op.added, removed: op.removed, ...(failed ? {} : { created: true }), ...flags, ...(op.signals ? { signals: op.signals } : {}) });
        continue;
      }
      out.push({
        tool: call.name,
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
  private runEnd(touch: Touch, result: string | undefined, isError: boolean): void {
    if (result === undefined) {
      touch.resultUnknown = rooNoResult(this.family);
      return;
    }
    const text = result.trimStart();
    // Refused, skipped after a refusal, or never started (no such folder, no shell integration).
    if (isError || refused(text) || /^Working directory '[\s\S]*' does not exist\./.test(text) || /^Command failed to execute in terminal due to a shell integration error/.test(text) || /^\{\s*"status"\s*:\s*"error"/.test(text)) {
      touch.notRun = true;
      return;
    }
    if (/^The command was terminated after exceeding a user-configured/.test(text)) {
      Object.assign(touch, { failed: true, timedOut: true });
      return;
    }
    if (/^Command executed in /.test(text)) {
      // The header, before the output (`Output:`), or before a long output's preview.
      const header = text.split(/\nOutput:|\n\nOutput \(/, 1)[0]!;
      const code = /Exit code: (-?\d+)/.exec(header)?.[1];
      if (code !== undefined) {
        const exit = Number(code);
        const output = /\nOutput:\n([\s\S]*)$/.exec(text)?.[1] ?? /\nPreview:\n([\s\S]*)$/.exec(text)?.[1] ?? "";
        runResult(touch, exit === 0 ? keep(output) : `Exit code ${exit}\n${keep(output)}`, exit !== 0);
        return;
      }
      // Killed by a signal: it ran and failed, with no exit code.
      if (/Process terminated by signal /.test(header)) {
        touch.failed = true;
        return;
      }
      // `Exit code: <undefined, notify user>`: its terminal integration reported none.
      touch.resultUnknown = rooNoExit(this.family);
      return;
    }
    if (/^Command is still running in terminal/.test(text)) touch.resultUnknown = rooStillRunning();
    else touch.resultUnknown = rooNoExit(this.family);
  }
}

/** Parses a task held in memory: the API file's JSON and, when there is one, the UI file's. */
export function parseRooSession(apiJson: string, cwd: string, uiJson?: string, into?: ParsedSession, meta?: TranscriptMeta, family: RooFamily = "roo"): ParsedSession {
  const parser = new RooSession(family, cwd, into, meta);
  const parse = (text: string): unknown => {
    try {
      return JSON.parse(stripBom(text));
    } catch {
      return [];
    }
  };
  if (uiJson !== undefined) parser.ui(parse(uiJson));
  parser.api(parse(apiJson));
  const parsed = parser.finish();
  if (parser.startCwd) parsed.cwd = parser.startCwd;
  return parsed;
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

/** The extensions' ids: their folders under VS Code's `globalStorage`. */
const ROO_IDS = ["rooveterinaryinc.roo-cline", "rooveterinaryinc.roo-code", "rooveterinaryinc.roo-code-nightly", "roovscode.roo-cline", "roovscode.roo-code"];
const KILO_IDS = ["kilocode.kilo-code"];
const EDITORS = ["Code", "Code - Insiders", "VSCodium", "Cursor", "Windsurf"];

function userData(env: Record<string, string | undefined>, platform: NodeJS.Platform): string {
  const home = os.homedir();
  return platform === "darwin" ? path.join(home, "Library", "Application Support") : platform === "win32" ? (env.APPDATA ?? path.join(home, "AppData", "Roaming")) : (env.XDG_CONFIG_HOME ?? path.join(home, ".config"));
}

/**
 * The storage folders (each holds `tasks/`) of Roo Code: `$VIBE_ATLAS_ROO_DIR` (ours, for tests and unusual
 * installs; also taken from this process's environment when `env` does not name it, so a test run that sets
 * it once never reads the real folders), else VS Code's, VS Code Insiders', VSCodium's, Cursor's and Windsurf's
 * `User/globalStorage/<extension id>`, and the Roo CLI's `~/.vscode-mock/global-storage`. The `customStoragePath`
 * setting of the extension (a folder of the person's choosing) is VS Code's own setting and is not read.
 */
export function rooStores(env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string[] {
  const ours = env.VIBE_ATLAS_ROO_DIR || process.env.VIBE_ATLAS_ROO_DIR;
  if (ours) return [ours];
  const data = userData(env, platform);
  const stores = EDITORS.flatMap((editor) => ROO_IDS.map((id) => path.join(data, editor, "User", "globalStorage", id)));
  stores.push(path.join(os.homedir(), ".vscode-mock", "global-storage"));
  return [...new Set(stores.map((s) => path.resolve(s)))];
}

/** The storage folders of the earlier Kilo Code extension: `$VIBE_ATLAS_KILO_DIR`, else `kilocode.kilo-code` in each editor's `globalStorage`. */
export function kiloStores(env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string[] {
  const ours = env.VIBE_ATLAS_KILO_DIR || process.env.VIBE_ATLAS_KILO_DIR;
  if (ours) return [ours];
  const data = userData(env, platform);
  return [...new Set(EDITORS.flatMap((editor) => KILO_IDS.map((id) => path.join(data, editor, "User", "globalStorage", id))).map((s) => path.resolve(s)))];
}

const API_FILE = "api_conversation_history.json";
const UI_FILE = "ui_messages.json";
const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

async function readHead(file: string, bytes: number): Promise<string> {
  try {
    const handle = await fs.open(file, "r");
    try {
      const buffer = Buffer.alloc(bytes);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return stripBom(buffer.toString("utf8", 0, bytesRead));
    } finally {
      await handle.close();
    }
  } catch {
    return "";
  }
}


/**
 * Whose task file this is, when it was given by path: `tasks/<id>/api_conversation_history.json` (or the UI
 * file) under a Roo Code or Kilo Code storage folder, told by the folder, else (a copy elsewhere) an API file
 * whose first message has a `ts` or the Roo family's `# Current Workspace Directory`, which Cline's 3.x files
 * do not have. Undefined for anything else, a Cline task included.
 */
export async function isRooTaskFile(file: string, env: Record<string, string | undefined> = process.env): Promise<RooFamily | undefined> {
  const name = path.basename(file);
  if (name !== API_FILE && name !== UI_FILE) return undefined;
  const task = path.dirname(file);
  if (path.basename(path.dirname(task)) !== "tasks") return undefined;
  const storage = path.dirname(path.dirname(task));
  if (rooStores(env).some((s) => samePath(path.resolve(s), path.resolve(storage)))) return "roo";
  if (kiloStores(env).some((s) => samePath(path.resolve(s), path.resolve(storage)))) return "kilo";
  const lower = file.toLowerCase().split(path.sep).join("/");
  if (lower.includes("/kilocode.kilo-code/")) return "kilo";
  if (/\/(?:rooveterinaryinc|roovscode)\.roo-[a-z-]+\//.test(lower) || lower.includes("/.vscode-mock/")) return "roo";
  if (await fs.stat(path.join(task, "history_item.json")).then((s) => s.isFile(), () => false)) return "roo";
  if (name !== API_FILE) return undefined;
  const head = await readHead(file, 64 * 1024);
  if (!/^\s*\[\s*\{\s*"role"\s*:/.test(head) && !/^\s*\[\s*\{[^\n]*"role"\s*:/.test(head)) return undefined;
  return /# Current Workspace Directory \(/.test(head) || /"ts"\s*:\s*\d{12,}/.test(head) ? "roo" : undefined;
}

interface Item {
  workspace?: string;
  parent?: string;
}

async function readJson(file: string): Promise<unknown> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile() || stat.size > 512 * 1024 * 1024) return undefined;
  try {
    return JSON.parse(stripBom(await fs.readFile(file, "utf8")));
  } catch {
    return undefined;
  }
}

/** A history item (`history_item.json`, or an entry of `_index.json`): the folder and the parent task. */
function item(value: unknown): Item {
  const given = obj(value);
  return { ...(str(given.workspace) ? { workspace: String(given.workspace) } : {}), ...(str(given.parentTaskId) ? { parent: String(given.parentTaskId) } : {}) };
}

/** `tasks/_index.json` (`{ version: 1, entries }`) and, for a task it lacks, its `history_item.json`. */
async function history(tasksDir: string, ids: readonly string[]): Promise<Map<string, Item>> {
  const out = new Map<string, Item>();
  for (const entry of arr(obj(await readJson(path.join(tasksDir, "_index.json"))).entries)) {
    const id = str(obj(entry).id);
    if (id) out.set(id, item(entry));
  }
  for (const id of ids) {
    if (out.has(id)) continue;
    const one = await readJson(path.join(tasksDir, id, "history_item.json"));
    if (one !== undefined) out.set(id, item(one));
  }
  return out;
}

async function taskIds(tasksDir: string): Promise<string[]> {
  const entries = await fs.readdir(tasksDir, { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isDirectory() && !e.name.startsWith("_") && !e.name.startsWith(".")).map((e) => e.name);
}

/** The folders of a task and its descendants' API files (a task delegated with `new_task` has the delegating one as `parentTaskId`). */
function descendants(items: ReadonlyMap<string, Item>, id: string, tasksDir: string): string[] {
  const out: string[] = [];
  const seen = new Set([id]);
  const queue = [id];
  for (let i = 0; i < queue.length && out.length < 200; i++) {
    for (const [child, it] of [...items.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (it.parent !== queue[i] || seen.has(child)) continue;
      seen.add(child);
      queue.push(child);
      out.push(path.join(tasksDir, child, API_FILE));
    }
  }
  return out;
}

/** The first user message's folder, else the history item's. */
async function taskCwd(apiFile: string, workspace: string | undefined): Promise<string | undefined> {
  // The text is JSON: a Windows path's backslashes are doubled in it.
  const text = (await readHead(apiFile, 128 * 1024)).replaceAll("\\\\", "\\");
  return workspace ?? rooCwd(text);
}

/** Every task of a family's storage folders that is not a delegated child, with the folder it ran in (tasks that name none are left out). */
async function allTasks(stores: readonly string[], agent: RooFamily): Promise<SessionFile[]> {
  const found = new Map<string, SessionFile>();
  for (const store of stores) {
    const tasksDir = path.join(store, "tasks");
    const ids = await taskIds(tasksDir);
    if (ids.length === 0) continue;
    const items = await history(tasksDir, ids);
    const known = new Set(ids);
    for (const id of ids) {
      const it = items.get(id);
      // A delegated child is read with its parent.
      if (it?.parent && known.has(it.parent)) continue;
      const apiFile = path.join(tasksDir, id, API_FILE);
      const uiFile = path.join(tasksDir, id, UI_FILE);
      const stats = await Promise.all([apiFile, uiFile].map((f) => fs.stat(f).catch(() => null)));
      if (!stats[0]?.isFile()) continue;
      const modified = Math.max(stats[0].mtimeMs, stats[1]?.isFile() ? stats[1].mtimeMs : 0);
      const cwd = await taskCwd(apiFile, it?.workspace);
      if (!cwd) continue;
      const seen = found.get(id);
      if (seen && seen.modified >= modified) continue;
      const kids = descendants(items, id, tasksDir);
      found.set(id, { id, file: apiFile, modified, agent, cwd, ...(kids.length > 0 ? { children: kids } : {}) });
    }
  }
  return [...found.values()];
}

/** The Roo Code tasks recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findRooSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const targets = [...new Set(dirs.map((d) => path.resolve(d)))];
  if (targets.length === 0) return [];
  return (await allTasks(rooStores(env), "roo")).filter((s) => targets.some((t) => samePath(path.resolve(s.cwd!), t))).sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Roo Code tasks on this machine, newest first. */
export async function newestRooFolders(env: Record<string, string | undefined> = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  return newest(await allTasks(rooStores(env), "roo"), max);
}

function newest(sessions: readonly SessionFile[], max: number): { dir: string; modified: number }[] {
  const best = new Map<string, number>();
  for (const s of sessions) best.set(s.cwd!, Math.max(best.get(s.cwd!) ?? 0, s.modified));
  return [...best.entries()]
    .map(([dir, modified]) => ({ dir, modified }))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, max);
}

/** The Kilo Code sessions recorded for `dirs`: Kilo 7's (`kilo.db`) and the earlier extension's tasks, newest first. */
export async function findKiloSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const targets = [...new Set(dirs.map((d) => path.resolve(d)))];
  if (targets.length === 0) return [];
  const legacy = (await allTasks(kiloStores(env), "kilo")).filter((s) => targets.some((t) => samePath(path.resolve(s.cwd!), t)));
  const current = await findOpenCodeSessions(dirs, env, KILO_FLAVOR);
  return [...current, ...legacy].sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Kilo Code sessions on this machine, newest first. */
export async function newestKiloFolders(env: Record<string, string | undefined> = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  const legacy = await allTasks(kiloStores(env), "kilo");
  const current = await newestOpenCodeFolders(env, max, KILO_FLAVOR);
  return newest([...legacy, ...current.map((c): SessionFile => ({ id: "", file: "", modified: c.modified, cwd: c.dir }))], max);
}

// ---------------------------------------------------------------------------------------------
// Reading one task

/** Reads a Roo Code (or earlier Kilo Code) task: its API file, its UI file, and the tasks it delegated, as sub-agents. */
export async function loadRooSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, family: RooFamily = "roo"): Promise<ParsedSession> {
  const dir = path.dirname(session.file);
  const cwd = session.cwd ?? fallbackCwd;
  const parser = new RooSession(family, cwd, undefined, meta);
  let uiTime: number | undefined;
  const ui = await readJson(path.join(dir, UI_FILE));
  if (ui !== undefined) {
    parser.ui(ui);
    uiTime = (await fs.stat(path.join(dir, UI_FILE)).catch(() => null))?.mtimeMs;
  }
  parser.api(await readJson(path.join(dir, API_FILE)));
  const parsed = parser.finish();
  // A task given by path is named after its file: the folder name is its id.
  parsed.id = /^(?:api_conversation_history|ui_messages)\.json$/.test(session.id) ? path.basename(dir) : session.id;
  // The folder the first message names is where its tools ran.
  if (parser.startCwd) parsed.cwd = parser.startCwd;
  // The tasks it delegated: from the listing, else (a task given by path) from the storage's history.
  let children = session.children;
  if (!children) {
    const tasksDir = path.dirname(dir);
    if (path.basename(tasksDir) === "tasks") children = descendants(await history(tasksDir, await taskIds(tasksDir)), path.basename(dir), tasksDir);
  }
  for (const file of children ?? []) {
    const before = parsed.toolCalls;
    const sub = new RooSession(family, parsed.cwd ?? cwd, parsed);
    const kidUi = await readJson(path.join(path.dirname(file), UI_FILE));
    if (kidUi !== undefined) sub.ui(kidUi);
    sub.api(await readJson(file));
    sub.finish();
    if (parsed.toolCalls > before) parsed.subagents++;
  }
  if (parsed.end === undefined) parsed.end = uiTime ?? (session.modified > 0 ? session.modified : undefined);
  return parsed;
}

/** Reads a Kilo Code session: a row set of `kilo.db` (Kilo 7), or a task of the earlier extension. */
export async function loadKiloSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, env: Record<string, string | undefined> = process.env): Promise<ParsedSession> {
  const name = path.basename(session.file);
  if (name === API_FILE || name === UI_FILE) return loadRooSession(session, fallbackCwd, meta, "kilo");
  return loadOpenCodeSession(session, fallbackCwd, meta, env, KILO_FLAVOR);
}
