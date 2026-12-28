/**
 * Codebuff (Freebuff, github.com/CodebuffAI/freebuff) sessions for `recap`: what a Codebuff chat touched, read from
 * its saved chat.
 *
 * Read at the public snapshot's HEAD 9d361ed (commit 9d361eda4ed457c1d095e5583a1b48cf9f6245ce, 2026-12-22, no release tag):
 * cli/src/project-files.ts,
 * cli/src/utils/config-dir.ts, utils/chat-meta.ts, chat-title.ts, chat-history.ts, run-state-storage.ts,
 * message-block-helpers.ts, sdk-event-handlers.ts, codebuff-client.ts, implementor-helpers.ts, bash-messages.ts,
 * types/chat.ts; sdk/src/agents/load-mcp-config.ts, loader in common/src/tools/params/tool/*, sdk/src/tools/
 * {change-file,apply-patch,run-terminal-command}.ts; packages/agent-runtime/src/tools/handlers/tool/*,
 * run-agent-step.ts, tools/stream-parser.ts. Codebuff was not installed or run here; the test fixtures are
 * hand-written from those sources.
 *
 * Where (the CLI's terminal chat):
 *
 *     <config>/projects/<basename of the project folder>/chats/<chatId>/chat-messages.json   (the transcript)
 *     <config>/projects/<basename of the project folder>/chats/<chatId>/run-state.json       (raw history, results)
 *     <config>/projects/<basename of the project folder>/chats/<chatId>/chat-meta.json       (summary sidecar)
 *     <config>/projects/<basename of the project folder>/chats/<chatId>/chat-title.txt       (its generated title)
 *
 * `<config>` is `$FREEBUFF_CONFIG_DIR` when set (the CLI refuses a relative one), else `~/.config/manicode`
 * (`~/.config/manicode-<env>` on a development stack; os.homedir(), XDG_CONFIG_HOME is not used). The chat id is
 * an ISO timestamp with `:` written as `-` when the chat was started (project-files.ts getCurrentChatId).
 *
 * `chat-messages.json` is a JSON array of ChatMessage: `{ id, variant: "user" | "ai" | "agent" | "error",
 * content, blocks?, timestamp }`. `content` of a `user` message is the person's prompt (blocks instead when the
 * prompt held content blocks). `timestamp` is only a time of day (formatTimestamp: Intl hour + minute, e.g.
 * "09:14"), so step times come from run-state.json. `blocks` per AI message:
 * - `text` `{ content, textType?: "reasoning" | "text" }`: commentary, not read;
 * - `tool` `{ toolCallId, toolName, input, output?, outputRaw? }`: a tool call; `output` is what the UI shows
 *   (stdout + stderr together for `run_terminal_command`, else the result formatted as YAML, or the bare
 *   `errorMessage`);
 * - `agent` `{ agentId, agentType, status, blocks? }`: one spawned sub-agent (`spawn_agents` makes these, not a
 *   tool block); its own tool calls are in its nested `blocks`;
 * - `ask-user`, `plan`, `mode-divider`, `image`, ...: not read.
 * A message whose id starts with `bash-result-` is a command the person ran themselves in the CLI (`!cmd`), not
 * the agent's: its tool block is skipped.
 *
 * `run-state.json` is the run's RunState: `{ output, traceSessionId, sessionState?: { fileContext: { projectRoot,
 * cwd, ... }, mainAgentState: { messageHistory: Message[], lastActivityAt, ... } } }`. `messageHistory` holds the
 * root agent's raw history: `user` messages with `sentAt` (Unix ms), `assistant` messages with `sentAt` and
 * `tool-call` parts (`toolCallId`, `toolName`, `input`), and `tool` messages (`toolCallId`, `toolName`,
 * `content: [{ type: "json", value }]`). That is where a tool's real result is: a command's `exitCode` (0, or N;
 * absent when the process was killed by a signal; `message` says when it timed out or was interrupted), and an
 * edit's `{ file, message }` or `{ file, errorMessage, patch? }`. Results of sub-agents' calls are not kept there,
 * only in chat-messages.json's `output` strings.
 *
 * What the tools do:
 * - `str_replace` `{ path, replacements: [{ oldString, newString }] }` (aliases old/new/old_str/... and a single
 *   top-level oldString/newString are repaired into this) and `write_file` `{ path, content }`: real edits,
 *   applied by change-file.ts (`message` "String replace applied successfully.", "Created file successfully.",
 *   "Overwrote file successfully.", or an `errorMessage` when it failed);
 * - `propose_str_replace` / `propose_write_file`: review-mode twins of the two above for the best-of-n
 *   implementor agents. They only draft a unified diff in memory (proposed-content-store) and never write the
 *   file, so they are counted as tool calls, not edits;
 * - `apply_patch` `{ operation: { type: create_file | update_file | delete_file, path, diff? } }`: applied by
 *   sdk/tools/apply-patch.ts; `{ message, applied: [{ file, action }] }` or `{ errorMessage }`;
 * - reads: `read_files` `{ paths: [path | { path, offset, limit }] }`, `read_subtree` `{ paths? }`;
 * - searches: `code_search` `{ pattern, cwd? }`, `glob` `{ pattern, cwd? }`, `list_directory` `{ path }`,
 *   `find_files` `{ prompt }`;
 * - commands: `run_terminal_command` `{ command, process_type: "SYNC" | "BACKGROUND", cwd?, timeout_seconds? }`.
 *   A BACKGROUND command's result is its start (`processId`, `backgroundProcessStatus`): not how it ended. A
 *   timed-out command returns `message` "Command timed out after N seconds. ..." with no exit code; an
 *   interrupted one "Command interrupted: ..." / "Command cancelled: ...". A spawn failure (missing folder,
 *   refused) is `{ command, errorMessage }`: it never ran.
 *
 * When run-state.json is missing or torn, a result is taken from the block's `output` string: a test run's
 * outcome can still come from its runner's summary, and an `exitCode: N` line when the output kept the JSON
 * formatted as YAML, but a command's exit code is otherwise unknown and stays so.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its test
 * summary. Parsing is pure ({@link CodebuffSession}); the disk is touched only by {@link findCodebuffSessions},
 * {@link isCodebuffSession}, {@link newestCodebuffFolders} and {@link loadCodebuffSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checksIn, testSignals, testSummary } from "./session-checks.ts";
import { runResult, stripBom, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a command's outcome is unknown when the chat has the call but no result. */
export const CODEBUFF_NO_RESULT = "Codebuff's saved chat has the call but no result (the chat ended while it ran)";
/** Why a command's outcome is unknown when its result has no exit code (killed by a signal, or not recorded). */
export const CODEBUFF_NO_EXIT = "Codebuff's result has no exit code (the command was killed by a signal, or its exit code was not recorded)";
/** Why a command's outcome is unknown when only the chat's output string is there (no run-state.json result). */
export const CODEBUFF_OUTPUT_ONLY = "Codebuff's chat keeps only the command's output, not its exit code (run-state.json is missing or has no result for it)";
/** A chat whose run-state.json keeps no times: its steps are ordered, but have no times to replay. */
export const CODEBUFF_UNTIMED = "Codebuff's saved chat keeps only the time of day (HH:MM) for each message, and no run-state times, so its steps have no times to replay.";

const CHAT_MESSAGES = "chat-messages.json";
const RUN_STATE = "run-state.json";
const CHAT_TITLE = "chat-title.txt";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Keeps the start and the end of a long output: a test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

/** The lines added and removed between two short texts: a longest-common-subsequence line diff. */
export function codebuffLineDiff(before: string, after: string): { added: string[]; removed: string[] } {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  if (a.length * b.length > 4_000_000) {
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    return { added: b.slice(head, b.length - tail), removed: a.slice(head, a.length - tail) };
  }
  const m = a.length;
  const n = b.length;
  const lcs: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const added: string[] = [];
  const removed: string[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) removed.push(a[i++]!);
    else added.push(b[j++]!);
  }
  while (i < m) removed.push(a[i++]!);
  while (j < n) added.push(b[j++]!);
  return { added, removed };
}

/** The lines a unified diff adds and removes (`+` / `-`, file headers aside). */
export function diffLineCounts(diff: string): { added: string[]; removed: string[] } {
  const added: string[] = [];
  const removed: string[] = [];
  for (const row of diff.split(/\r?\n/)) {
    if (row.startsWith("+++") || row.startsWith("---") || row.startsWith("@@") || row.startsWith("diff ") || row.startsWith("index ")) continue;
    if (row.startsWith("+")) added.push(row.slice(1));
    else if (row.startsWith("-")) removed.push(row.slice(1));
  }
  return { added, removed };
}

/** The lines of a file's text (a trailing newline closes the last line, as everywhere else). */
const linesOf = (value: unknown): string[] => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);

/** A value from Codebuff's YAML-like tool output (`key: value`, or a `|` block of indented lines). */
function extractField(output: string, key: string): string | undefined {
  const rows = output.split("\n");
  for (let i = 0; i < rows.length; i++) {
    const match = /^\s*([A-Za-z0-9_]+):\s*(.*)$/.exec(rows[i]!);
    if (!match || match[1] !== key) continue;
    const rest = match[2]!;
    if (rest.trim().startsWith("|")) {
      const baseIndent = rows[i + 1]?.match(/^\s*/)?.[0].length ?? 0;
      const acc: string[] = [];
      for (let j = i + 1; j < rows.length; j++) {
        const row = rows[j]!;
        if (row.trim().length === 0) {
          acc.push("");
          continue;
        }
        const indent = row.match(/^\s*/)?.[0].length ?? 0;
        if (indent < baseIndent) break;
        acc.push(row.slice(baseIndent));
      }
      return acc.join("\n");
    }
    let value = rest.trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1);
    return value;
  }
  return undefined;
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    if (typeof record[key] === "string") return record[key] as string;
  }
  return undefined;
}

/** `str_replace`'s replacements as the schema repairs them (aliases, a single top-level edit, a JSON string). */
function replacementsOf(input: Record<string, unknown>): { oldString: string; newString: string }[] {
  let list: unknown = input.replacements;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = undefined;
    }
  }
  if (list === undefined) list = input.replacement ?? input.replaces;
  if (Array.isArray(list) && list.length > 0 && list.every((entry) => entry !== null && typeof entry === "object")) {
    return list.map((raw) => {
      const entry = obj(raw);
      return { oldString: firstString(entry, ["oldString", "old", "old_str", "old_string"]) ?? "", newString: firstString(entry, ["newString", "new", "new_str", "new_string", "replacement"]) ?? "" };
    });
  }
  const oldString = firstString(input, ["oldString", "old", "old_str", "old_string"]);
  if (oldString === undefined) return [];
  return [{ oldString, newString: firstString(input, ["newString", "new", "new_str", "new_string", "replacement"]) ?? "" }];
}

const EDIT = new Set(["str_replace", "write_file", "apply_patch"]);
const PROPOSE = new Set(["propose_str_replace", "propose_write_file"]);
const RUN = "run_terminal_command";

const setSignals = (touch: Touch, added: readonly string[], removed: readonly string[]): void => {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
};

/** The result value of a `tool` message in run-state.json (its first JSON part). */
function resultValue(message: Record<string, unknown>): unknown {
  for (const part of arr(message.content)) {
    const p = obj(part);
    if (p.type === "json") return p.value;
  }
  return undefined;
}

/** The text of a run-state history message's content parts. */
function messageText(message: Record<string, unknown>): string {
  const content = message.content;
  if (typeof content === "string") return content;
  return arr(content)
    .map((part) => {
      const p = obj(part);
      return p.type === "text" && typeof p.text === "string" ? p.text : "";
    })
    .join("");
}

/** The prompt text of a chat message (content, or its text blocks when the prompt came as blocks). */
function promptText(message: Record<string, unknown>): string {
  const content = typeof message.content === "string" ? message.content : "";
  if (content.trim() !== "") return content;
  return arr(message.blocks)
    .map((block) => {
      const b = obj(block);
      return b.type === "text" && b.textType !== "reasoning" && typeof b.content === "string" ? b.content : "";
    })
    .join("");
}

/** What run-state.json tells the parser: the root agent's results and times. */
export interface CodebuffRunState {
  /** `sessionState.fileContext.projectRoot` (the folder the CLI opened). */
  projectRoot?: string;
  /** `sessionState.fileContext.cwd`. */
  cwd?: string;
  /** `sessionState.mainAgentState.lastActivityAt` (Unix ms). */
  lastActivityAt?: number;
  /** toolCallId → the `sentAt` of the assistant message that called it (Unix ms). */
  toolTime: Map<string, number>;
  /** toolCallId → the JSON value of its `tool` message's result. */
  results: Map<string, unknown>;
  /** User messages of the history with their `sentAt`, for the times of the prompts in chat-messages.json. */
  userMessages: { text: string; at: number }[];
  /** Every `sentAt` seen in the history (Unix ms). */
  times: number[];
}

export const emptyRunState = (): CodebuffRunState => ({ toolTime: new Map(), results: new Map(), userMessages: [], times: [] });

/** Reads the parts of run-state.json this uses. Tolerates any shape (a torn or older file gives an empty one). */
export function readRunState(value: unknown): CodebuffRunState {
  const out = emptyRunState();
  const root = obj(value);
  const sessionState = obj(root.sessionState);
  if (Object.keys(sessionState).length === 0) return out;
  const fileContext = obj(sessionState.fileContext);
  out.projectRoot = str(fileContext.projectRoot);
  out.cwd = str(fileContext.cwd);
  const main = obj(sessionState.mainAgentState);
  const lastActivityAt = validTime(typeof main.lastActivityAt === "number" ? main.lastActivityAt : undefined);
  if (lastActivityAt !== undefined) out.lastActivityAt = lastActivityAt;
  for (const raw of arr(main.messageHistory)) {
    const message = obj(raw);
    const role = str(message.role);
    const sentAt = validTime(typeof message.sentAt === "number" ? message.sentAt : undefined);
    if (role === "user") {
      if (sentAt === undefined) continue;
      const text = messageText(message).trim();
      out.times.push(sentAt);
      if (text !== "") out.userMessages.push({ text, at: sentAt });
    } else if (role === "assistant") {
      if (sentAt === undefined) continue;
      out.times.push(sentAt);
      for (const part of arr(message.content)) {
        const p = obj(part);
        if (p.type === "tool-call" && typeof p.toolCallId === "string") out.toolTime.set(p.toolCallId, sentAt);
      }
    } else if (role === "tool") {
      const id = str(message.toolCallId);
      if (!id) continue;
      const result = resultValue(message);
      if (result !== undefined) out.results.set(id, result);
    }
  }
  return out;
}

export interface CodebuffOptions {
  /** The folder the chat's paths are relative to. */
  cwd: string;
  /** What run-state.json holds (empty when the file is missing or torn). */
  runState?: CodebuffRunState;
  /** A time to count the steps up from when run-state.json has none (the chat id's time, else the file's mtime). */
  baseTime?: number;
}

/**
 * Reads a Codebuff chat's chat-messages.json, with the results and times run-state.json holds beside it.
 * Feed the messages to {@link messages}, then call {@link finish}.
 */
export class CodebuffSession {
  readonly session: ParsedSession;
  private readonly cwd: string;
  private readonly state: CodebuffRunState;
  private readonly timed: boolean;
  private cursor: number;
  private firstPromptText?: string;
  private nextUserMessage = 0;

  constructor(into?: ParsedSession, private readonly meta?: TranscriptMeta, options: CodebuffOptions = { cwd: process.cwd() }) {
    this.cwd = options.cwd;
    this.state = options.runState ?? emptyRunState();
    this.session = into ?? { id: "", agent: "codebuff", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "codebuff";
    this.session.cwd = this.cwd;
    this.timed = this.state.times.length > 0;
    const baseTime = validTime(options.baseTime);
    if (!this.timed && baseTime !== undefined) {
      this.session.start = baseTime;
      this.session.firstPrompt = baseTime;
    }
    this.cursor = (this.timed ? Math.min(...this.state.times) : baseTime ?? 0) - 1;
  }

  /** Marks a time on the session's span (a time no `Date` can represent is ignored). */
  private span(ms: number): void {
    const at = validTime(ms);
    if (at === undefined) return;
    ms = at;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  /** The next step time: the call's own when run-state.json has one, else the one after the step before. */
  private tick(candidate: number | undefined): number {
    if (this.timed) {
      const at = candidate !== undefined ? Math.max(candidate, this.cursor + 1) : this.cursor + 1;
      this.cursor = at;
      this.span(at);
      return at;
    }
    this.cursor++;
    return this.cursor;
  }

  private resolve(p: string): string {
    return path.resolve(this.cwd, p);
  }

  /** The time of a person's prompt: its matching user message in run-state.json, else a counted-up step. */
  private promptTime(text: string): number {
    if (!this.timed) return this.tick(undefined);
    const wanted = text.trim();
    for (let i = this.nextUserMessage; i < this.state.userMessages.length; i++) {
      const entry = this.state.userMessages[i]!;
      if (entry.text.includes(wanted) || wanted.includes(entry.text)) {
        this.nextUserMessage = i + 1;
        this.span(entry.at);
        return entry.at;
      }
    }
    return this.cursor + 1;
  }

  /** One person's chat message. */
  private user(message: Record<string, unknown>): void {
    const text = promptText(message).trim();
    if (text === "") return;
    const at = this.promptTime(text);
    if (this.session.firstPrompt === undefined) this.session.firstPrompt = at;
    if (this.firstPromptText === undefined && !text.startsWith("/")) this.firstPromptText = text;
    if (this.meta?.wantPrompt && this.meta.prompt === undefined && !text.startsWith("/")) this.meta.prompt = text;
    if (this.session.start === undefined || at < this.session.start) this.session.start = at;
  }

  /** One chat message's blocks, depth first (a sub-agent's nested blocks after its own place). */
  private blocks(blocks: readonly unknown[], parent: Record<string, unknown>): void {
    for (const raw of blocks) {
      const block = obj(raw);
      const type = str(block.type);
      if (type === "agent") {
        this.session.subagents++;
        if (Array.isArray(block.blocks)) this.blocks(block.blocks, parent);
      } else if (type === "tool") {
        const skip = typeof parent.id === "string" && parent.id.startsWith("bash-result-") && typeof block.toolCallId === "string" && !this.state.toolTime.has(block.toolCallId);
        if (skip) continue;
        this.tool(block);
      }
    }
  }

  /** One tool block. */
  private tool(block: Record<string, unknown>): void {
    const name = str(block.toolName);
    if (!name) return;
    this.session.toolCalls++;
    const id = str(block.toolCallId);
    const input = obj(block.input);
    const hasValue = id !== undefined && this.state.results.has(id);
    const value = hasValue ? this.state.results.get(id) : undefined;
    const output = typeof block.output === "string" ? block.output : undefined;
    const at = this.tick(id !== undefined ? this.state.toolTime.get(id) : undefined);
    const v = obj(value);
    const hasRaw = hasValue && value !== null && typeof value === "object" && !Array.isArray(value);

    if (PROPOSE.has(name)) return;
    if (EDIT.has(name)) {
      this.edit(name, input, v, hasRaw, output, at);
      return;
    }
    if (name === "read_files" || name === "read_subtree") {
      const paths: string[] = [];
      if (name === "read_files") {
        let list: unknown = input.paths;
        if (typeof list === "string") list = [list];
        for (const entry of arr(list)) {
          const p = typeof entry === "string" ? entry : str(obj(entry).path);
          if (p) paths.push(this.resolve(p));
        }
      } else {
        let list: unknown = input.paths;
        if (typeof list === "string") list = [list];
        for (const entry of arr(list)) if (typeof entry === "string" && entry.trim() !== "") paths.push(this.resolve(entry));
      }
      if (name === "read_subtree" && paths.length === 0) {
        this.session.touches.push({ tool: name, kind: "search", paths: [this.cwd], at });
        return;
      }
      if (paths.length > 0) this.session.touches.push({ tool: name, kind: "read", paths, at });
      return;
    }
    if (name === "code_search" || name === "glob" || name === "list_directory" || name === "find_files") {
      const given = name === "list_directory" ? str(input.path) : str(input.cwd);
      this.session.touches.push({ tool: name, kind: "search", paths: [this.resolve(given ?? ".")], at });
      return;
    }
    if (name === RUN) {
      const command = firstString(input, ["command", "cmd"]);
      if (!command) return;
      const backgroundInput = typeof input.process_type === "string" && input.process_type.toUpperCase() === "BACKGROUND";
      const touch: Touch = { tool: name, kind: "run", paths: [], command, at };
      if (backgroundInput) touch.background = true;
      else if (hasRaw) this.runOutcome(touch, v);
      else if (output !== undefined && output !== "") this.runFromOutput(touch, output);
      else touch.resultUnknown = CODEBUFF_NO_RESULT;
      this.session.touches.push(touch);
    }
  }

  /** A command's outcome from its run-state.json result value (see the top of this file). */
  private runOutcome(touch: Touch, value: Record<string, unknown>): void {
    if (typeof value.backgroundProcessStatus === "string" || typeof value.processId === "number") {
      touch.background = true;
      delete touch.resultUnknown;
      return;
    }
    if (typeof value.errorMessage === "string") {
      touch.notRun = true;
      return;
    }
    const stdout = typeof value.stdout === "string" ? value.stdout : "";
    const stderr = typeof value.stderr === "string" ? value.stderr : "";
    const out = keep(stdout + stderr);
    const message = typeof value.message === "string" ? value.message : undefined;
    if (typeof value.exitCode === "number") {
      const exit = value.exitCode;
      if (exit === 0) runResult(touch, out, false);
      else {
        runResult(touch, `Exit code ${exit}\n${out}`, true);
        touch.exit = exit;
      }
      return;
    }
    if (message !== undefined) {
      if (/timed out after/i.test(message)) {
        runResult(touch, `${message}\n${out}`, true);
        return;
      }
      if (/^Command (interrupted|cancelled):/i.test(message)) {
        touch.notRun = true;
        return;
      }
    }
    touch.resultUnknown = CODEBUFF_NO_EXIT;
  }

  /** A command's outcome when only chat-messages.json's output string is there (no run-state.json result). */
  private runFromOutput(touch: Touch, output: string): void {
    const text = keep(output);
    if (/^backgroundProcessStatus:/m.test(text)) {
      touch.background = true;
      return;
    }
    if (/^Command timed out after .* seconds/m.test(text)) {
      runResult(touch, text, true);
      return;
    }
    if (/^Command (interrupted|cancelled):/m.test(text)) {
      touch.notRun = true;
      return;
    }
    const exit = /(?:^|\n)exitCode:\s*(\d+)\s*(?:\n|$)/.exec(text);
    if (exit) {
      const code = Number(exit[1]);
      if (code === 0) runResult(touch, text, false);
      else {
        runResult(touch, `Exit code ${code}\n${text}`, true);
        touch.exit = code;
      }
      return;
    }
    const tests = touch.command !== undefined && checksIn(touch.command).some((c) => c.kind === "test");
    const summary = tests ? testSummary(text) : undefined;
    if (summary) {
      touch.summary = summary;
      return;
    }
    touch.resultUnknown = CODEBUFF_OUTPUT_ONLY;
  }

  /** An edit's touch, counts, signals and failure from its input and result. */
  private edit(name: string, input: Record<string, unknown>, value: Record<string, unknown>, hasRaw: boolean, output: string | undefined, at: number): void {
    // Result fields: from the run-state value when there is one, else from the chat's YAML-like output string.
    let errorMessage: string | undefined;
    let diff: string | undefined;
    let resultFile: string | undefined;
    let resultCreated = false;
    if (hasRaw) {
      resultFile = str(value.file);
      if (typeof value.errorMessage === "string") errorMessage = value.errorMessage;
      else {
        if (typeof value.message === "string") resultCreated = /^Created (?:file successfully\.?|new file)/i.test(value.message.trim());
        if (Array.isArray(value.applied) && value.applied.some((entry) => obj(entry).action === "add")) resultCreated = true;
        if (typeof value.unifiedDiff === "string" || typeof value.patch === "string") diff = (value.unifiedDiff ?? value.patch) as string;
      }
    } else if (output !== undefined) {
      const m = extractField(output, "message");
      const fm = extractField(output, "file");
      const d = extractField(output, "unifiedDiff") ?? extractField(output, "patch");
      if (fm) resultFile = fm;
      if (d) diff = d;
      if (m !== undefined) resultCreated = /^Created (?:file successfully\.?|new file)/i.test(m.trim());
      else if (/(?:^|\n)[ \t]*applied:/.test(output)) resultCreated = /(?:^|\n)[ \t]*- action:[ \t]*add\b/.test(output);
      else if (output.trim() !== "") errorMessage = output.trim();
    }

    if (name === "apply_patch") {
      this.applyPatch(input, value, hasRaw, errorMessage, resultFile, at);
      return;
    }
    const givenPath = str(input.path) ?? (typeof input.file_path === "string" ? input.file_path : undefined);
    let added: string[] = [];
    let removed: string[] = [];
    if (name === "write_file") {
      const content = firstString(input, ["content", "contents", "_content"]) ?? "";
      added = linesOf(content);
    } else {
      for (const replacement of replacementsOf(input)) {
        const d = codebuffLineDiff(replacement.oldString, replacement.newString);
        added = added.concat(d.added);
        removed = removed.concat(d.removed);
      }
      if (diff !== undefined) {
        const counted = diffLineCounts(diff);
        if (diff.trim() !== "") {
          added = counted.added;
          removed = counted.removed;
        }
      }
    }
    const file = givenPath ?? resultFile;
    if (!file) return;
    const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(file)], added: added.length, removed: removed.length, at };
    if (errorMessage !== undefined) touch.failed = true;
    else {
      if (name === "write_file" && resultCreated) touch.created = true;
      setSignals(touch, added, removed);
    }
    this.session.touches.push(touch);
  }

  /** `apply_patch`: its operation's file, counts from the diff; the result says whether it applied. */
  private applyPatch(input: Record<string, unknown>, value: Record<string, unknown>, hasRaw: boolean, errorMessage: string | undefined, resultFile: string | undefined, at: number): void {
    const operation = obj(input.operation);
    const type = str(operation.type);
    let file = str(operation.path) ?? resultFile;
    let added: string[] = [];
    let removed: string[] = [];
    if (hasRaw && Array.isArray(value.applied) && !file) {
      const first = obj(arr(value.applied)[0]);
      file = str(first.file);
    }
    if (type === "create_file") added = diffLineCounts(typeof operation.diff === "string" ? operation.diff : "").added;
    else if (type === "update_file") {
      const counted = diffLineCounts(typeof operation.diff === "string" ? operation.diff : "");
      added = counted.added;
      removed = counted.removed;
    }
    if (!file) return;
    const touch: Touch = { tool: "apply_patch", kind: "edit", paths: [this.resolve(file)], added: added.length, removed: removed.length, at };
    if (errorMessage !== undefined) touch.failed = true;
    else {
      if (type === "create_file") touch.created = true;
      if (type === "delete_file") touch.deleted = true;
      setSignals(touch, added, removed);
    }
    this.session.touches.push(touch);
  }

  /** Every chat message, in order. */
  messages(messages: readonly unknown[]): void {
    for (const raw of messages) {
      const message = obj(raw);
      const variant = str(message.variant);
      if (variant === "user") {
        this.user(message);
        continue;
      }
      if (Array.isArray(message.blocks)) this.blocks(message.blocks, message);
    }
  }

  /** The session as parsed. */
  finish(): ParsedSession {
    const last = this.state.lastActivityAt;
    if (last !== undefined) this.span(last);
    if (last === undefined && this.timed && this.state.times.length > 0) this.span(Math.max(...this.state.times));
    if (this.session.start !== undefined && this.session.end === undefined) this.session.end = this.session.start;
    if (this.session.start === undefined && this.session.end !== undefined) this.session.start = this.session.end;
    this.session.cwd ??= this.cwd;
    if (!this.timed) this.session.untimed = CODEBUFF_UNTIMED;
    if (this.meta && this.meta.title === undefined && this.firstPromptText !== undefined) {
      this.meta.title = this.firstPromptText;
      this.meta.titleKind = "ai";
    }
    return this.session;
  }
}

/** Parses a chat's messages and run-state held in memory (tests, small chats). */
export function parseCodebuffSession(messages: readonly unknown[], cwd: string, into?: ParsedSession, meta?: TranscriptMeta, runState?: unknown, baseTime?: number): ParsedSession {
  const parser = new CodebuffSession(into, meta, { cwd, runState: runState !== undefined ? readRunState(runState) : emptyRunState(), ...(baseTime !== undefined ? { baseTime } : {}) });
  parser.messages(messages);
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding chats on disk

type Env = Record<string, string | undefined>;

function platformPath(platform: NodeJS.Platform): typeof path.posix | typeof path.win32 {
  return platform === "win32" ? path.win32 : path.posix;
}

function homeDir(env: Env, platform: NodeJS.Platform): string {
  return (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();
}

/**
 * Codebuff's config folder: `$VIBE_ATLAS_CODEBUFF_DIR` (ours, for tests and unusual installs; also taken from this
 * process's environment when `env` does not name it, so a test run that sets it once never reads the real folder),
 * then `$FREEBUFF_CONFIG_DIR` (the CLI refuses a relative one, so none is returned then), else
 * `~/.config/manicode` (os.homedir(), all platforms; XDG_CONFIG_HOME is not used).
 */
export function codebuffConfigDir(env: Env = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  const ours = env.VIBE_ATLAS_CODEBUFF_DIR || process.env.VIBE_ATLAS_CODEBUFF_DIR;
  if (ours) return ours;
  const p = platformPath(platform);
  const given = env.FREEBUFF_CONFIG_DIR;
  if (given) return p.isAbsolute(given) ? given : undefined;
  return p.join(homeDir(env, platform), ".config", "manicode");
}

/** Chat ids are ISO timestamps with colons written as `-` (project-files.ts getCurrentChatId). */
const CHAT_ID_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:\.(\d{1,3}))?Z$/;

/** The time a chat id names (Unix ms), when it is Codebuff's timestamp shape. */
export function chatIdTime(id: string): number | undefined {
  const m = CHAT_ID_TIME.exec(id);
  if (!m) return undefined;
  const ms = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${(m[5] ?? "000").padEnd(3, "0")}Z`);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Whether a parsed value is chat-messages.json: an array of ChatMessage records. */
function looksLikeChatMessages(value: unknown): value is unknown[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    const m = raw as Record<string, unknown>;
    return typeof m.variant === "string" && ["ai", "user", "agent", "error"].includes(m.variant) && typeof m.timestamp === "string" && typeof m.id === "string";
  });
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(stripBom(await fs.readFile(file, "utf8")));
  } catch {
    return undefined;
  }
}

/**
 * Whether a path is a Codebuff chat: its chat folder (`chat-messages.json` inside) or that file (a JSON array of
 * ChatMessage records).
 */
export async function isCodebuffSession(file: string): Promise<boolean> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) return false;
  if (stat.isDirectory()) return isCodebuffSession(path.join(file, CHAT_MESSAGES));
  if (!stat.isFile() || path.basename(file) !== CHAT_MESSAGES) return false;
  return looksLikeChatMessages(await readJson(file));
}

/** The chat folder's last write: its chat-messages.json and run-state.json, whichever is newer. */
async function modifiedAt(chatDir: string): Promise<number> {
  let newest = 0;
  for (const name of [CHAT_MESSAGES, RUN_STATE, CHAT_TITLE]) {
    const stat = await fs.stat(path.join(chatDir, name)).catch(() => null);
    if (stat?.isFile() && stat.mtimeMs > newest) newest = stat.mtimeMs;
  }
  return newest;
}

/** One chat folder as a {@link SessionFile}, when it holds chat messages. */
async function sessionAt(chatDir: string, cwd: string | undefined): Promise<SessionFile | undefined> {
  const file = path.join(chatDir, CHAT_MESSAGES);
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile() || stat.size < 3) return undefined;
  const modified = await modifiedAt(chatDir);
  return { id: path.basename(chatDir), file, modified, agent: "codebuff", ...(cwd !== undefined ? { cwd } : {}) };
}

/** The folder a chat ran in, from run-state.json's `fileContext.projectRoot` (else `cwd`). */
async function chatRoot(chatDir: string): Promise<string | undefined> {
  const state = readRunState(await readJson(path.join(chatDir, RUN_STATE)));
  return state.projectRoot ?? state.cwd;
}

/** `recent-projects.json` in the config folder: `[{ path, lastOpened }]`. */
async function recentProjects(configDir: string): Promise<{ path: string; lastOpened: number }[]> {
  const value = await readJson(path.join(configDir, "recent-projects.json"));
  const out: { path: string; lastOpened: number }[] = [];
  for (const raw of arr(value)) {
    const entry = obj(raw);
    const p = str(entry.path);
    if (p && typeof entry.lastOpened === "number") out.push({ path: p, lastOpened: entry.lastOpened });
  }
  return out.sort((a, b) => b.lastOpened - a.lastOpened);
}

/**
 * The Codebuff chats recorded for `dirs` (the folder as given and its real path), newest first. A chat's project
 * folder is named after the basename of the folder the CLI was started in (`projects/<basename>/chats/<chatId>`);
 * its run-state.json's projectRoot, when present, must be the folder asked for (so two folders sharing a basename
 * do not mix).
 */
export async function findCodebuffSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const configDir = codebuffConfigDir(env);
  if (!configDir) return [];
  const wanted = new Map<string, string>();
  for (const dir of dirs) {
    const resolved = path.resolve(dir);
    wanted.set(resolved, dir);
    const real = await fs.realpath(resolved).catch(() => undefined);
    if (real && !wanted.has(real)) wanted.set(real, dir);
  }
  const bases = new Set([...wanted.keys()].map((d) => path.basename(d)));
  const found = new Map<string, SessionFile>();
  for (const base of bases) {
    const chats = path.join(configDir, "projects", base, "chats");
    for (const entry of await fs.readdir(chats).catch(() => [] as string[])) {
      const chatDir = path.join(chats, entry);
      const stat = await fs.stat(chatDir).catch(() => null);
      if (!stat?.isDirectory()) continue;
      const session = await sessionAt(chatDir, undefined);
      if (!session) continue;
      const root = await chatRoot(chatDir);
      let match: string | undefined;
      if (root) {
        const resolved = path.resolve(root);
        const real = await fs.realpath(resolved).catch(() => resolved);
        match = wanted.get(resolved) ?? wanted.get(real);
        if (!match) continue;
      } else {
        match = wanted.get(path.resolve([...wanted.keys()].find((d) => path.basename(d) === base)!))!;
      }
      if (!found.has(session.file)) found.set(session.file, { ...session, cwd: match });
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Codebuff chats on this machine, newest first. */
export async function newestCodebuffFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const configDir = codebuffConfigDir(env);
  if (!configDir) return [];
  const recent = await recentProjects(configDir);
  const byBase = new Map<string, string>();
  for (const entry of recent) if (!byBase.has(path.basename(entry.path))) byBase.set(path.basename(entry.path), entry.path);
  const projects = path.join(configDir, "projects");
  const newest = new Map<string, number>();
  for (const base of await fs.readdir(projects).catch(() => [] as string[])) {
    const chats = path.join(projects, base, "chats");
    for (const entry of await fs.readdir(chats).catch(() => [] as string[])) {
      const chatDir = path.join(chats, entry);
      if (!(await sessionAt(chatDir, undefined))) continue;
      const root = (await chatRoot(chatDir)) ?? byBase.get(base);
      if (!root || !path.isAbsolute(root)) continue;
      const modified = await modifiedAt(chatDir);
      if (modified <= 0) continue;
      const key = path.resolve(root);
      if ((newest.get(key) ?? 0) < modified) newest.set(key, modified);
    }
  }
  return [...newest.entries()]
    .map(([dir, modified]) => ({ dir, modified }))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, max);
}

/** Reads a Codebuff chat: its chat-messages.json, run-state.json and chat-title.txt. */
export async function loadCodebuffSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const chatDir = path.basename(session.file) === CHAT_MESSAGES ? path.dirname(session.file) : session.file;
  const messagesFile = path.basename(session.file) === CHAT_MESSAGES ? session.file : path.join(chatDir, CHAT_MESSAGES);
  const raw = await readJson(messagesFile);
  const runState = readRunState(await readJson(path.join(chatDir, RUN_STATE)));
  const cwd = session.cwd ?? runState.projectRoot ?? runState.cwd ?? fallbackCwd;
  const baseTime = chatIdTime(session.id) ?? (session.modified > 0 ? session.modified : undefined);
  const parser = new CodebuffSession(undefined, meta, { cwd, runState, ...(baseTime !== undefined ? { baseTime } : {}) });
  if (Array.isArray(raw)) parser.messages(raw);
  const parsed = parser.finish();
  parsed.id = session.id;
  let title: string | undefined;
  try {
    title = str(await fs.readFile(path.join(chatDir, CHAT_TITLE), "utf8"));
  } catch {
    title = undefined;
  }
  if (meta && title) {
    meta.title = title.trim();
    meta.titleKind = "ai";
  }
  return parsed;
}
