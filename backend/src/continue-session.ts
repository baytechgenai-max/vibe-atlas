/**
 * Continue sessions for `recap`: what a chat in Continue (continue.dev: the VS Code and JetBrains extensions, and its
 * `cn` command line) touched, read from the session files Continue itself keeps.
 *
 * Continue does not document the format; this follows its public source (github.com/continuedev/continue), read at
 * tag v1.5.45 (core, `cn` and gui) and, for the extension's newest release, tag v2.1.0-vscode, where the files named
 * here read the same. Continue was not installed or run.
 *
 * - `core/util/paths.ts`: the global folder is `$CONTINUE_GLOBAL_DIR` (a relative one is taken from the current
 *   folder) or `~/.continue`; sessions are `<global>/sessions/<sessionId>.json`, with `sessions.json` beside them as
 *   the index (`getSessionsFolderPath`, `getSessionFilePath`, `getSessionsListPath`). `cn` writes the same files
 *   (`extensions/cli/src/session.ts`, `$CONTINUE_GLOBAL_DIR` or `~/.continue`, through the same `HistoryManager`).
 * - `core/util/history.ts` `HistoryManager.save`: the file is `{ sessionId, title, workspaceDirectory, history,
 *   mode?, chatModelTitle?, usage? }` in that key order, rewritten at each save (it holds the last state); the
 *   index is a list of `{ sessionId, title, dateCreated (Date.now() as a string), workspaceDirectory, messageCount }`
 *   (`BaseSessionMetadata`, `core/index.d.ts`). The extension's `workspaceDirectory` is the first workspace folder as a
 *   URI (`file:///...`, `ContinueGUIWebviewViewProvider.ts` `workspaceFolders.map(uri.toString())`); `cn`'s is
 *   `process.cwd()`.
 * - `core/index.d.ts`: `history` is a list of `ChatHistoryItem { message, contextItems, toolCallStates?, ... }`.
 *   `message.role` is user, assistant, thinking, system or tool. An assistant message has `toolCalls`
 *   (`{ id, type: "function", function: { name, arguments (a JSON string) } }`) and its item has `toolCallStates`
 *   (`{ toolCallId, toolCall, status, parsedArgs, processedArgs?, output?: ContextItem[] }`); `status` is
 *   generating, generated, calling, errored, done or canceled. The extension also adds a `tool` message
 *   (`{ role: "tool", content, toolCallId }`) after each result (`gui/src/redux/thunks/streamResponseAfterToolCall.ts`).
 *   `cn` keeps the result in the state's `output` (`extensions/cli/src/services/ChatHistoryService.ts` `addToolResult`).
 * - Agent mode's built-in tools, `core/tools/builtIn.ts` and `core/tools/definitions/*.ts`: `edit_existing_file
 *   { filepath, changes }` (the changes are a snippet with `// ... existing code ...` placeholders; Continue's apply
 *   step merges them into the file, and the merged file is not saved in the session), `create_new_file { filepath,
 *   contents }`, `single_find_and_replace { filepath, old_string, new_string, replace_all? }`, `multi_edit
 *   { filepath, edits: [{ old_string, new_string }] }`, `read_file { filepath }`, `read_file_range`, `ls
 *   { dirPath }`, `grep_search`, `file_glob_search`, `run_terminal_command { command, waitForCompletion? }`,
 *   `fetch_url_content`, `search_web`, `view_diff`, `codebase`, `read_currently_open_file`. `cn` has its own:
 *   `Edit { file_path, old_string, new_string }`, `MultiEdit`, `Write { filepath, content }`, `Read { filepath }`,
 *   `List { dirpath }`, `Search`, `Bash { command }`, `Fetch`, `Diff` (`extensions/cli/src/tools/*.ts`).
 * - Results. The extension's edit tools answer through the apply step (`gui/src/redux/thunks/handleApplyStateUpdate.ts`):
 *   `Successfully edited <path>` on success, `Failed to edit <path>...` or an `Apply Error` item when it fails; a
 *   person who rejects the edit leaves the call `canceled`. A tool that throws gives an item named `Tool Call Error`
 *   (`callToolById.ts`) and status `errored`. A terminal command's item carries a `status` of its own
 *   (`core/tools/implementations/runTerminalCommand.ts`): `Command completed`, `Command failed with exit code N`,
 *   `Command timed out` (2 minutes), `Command is running in the background...`, `Command failed with: <error>`,
 *   `Command executed` (a remote window: no output is captured). `cn` results are text: `Successfully edited
 *   <path>\nDiff:\n<unified diff>` (Edit, MultiEdit, and Write over an existing file), `Successfully created file:
 *   <path>`, and for `Bash` the output, `Error (exit code N): <stderr>` as an `errored` result (a non-zero exit is an
 *   error only when the command also wrote to stderr, so a `done` result states no exit code), or
 *   `[Command timed out after N seconds of no output]`. A call the person refused, or a security policy blocked, is
 *   `canceled` (`Permission denied by user`, `Command blocked by security policy`).
 *
 * What Continue's record does not have: a time for each step (the index has when the session was created, the file
 * when it was last saved, so the recap has no replay), the lines `edit_existing_file` changed (only the model's
 * snippet), and an exit code in `cn`'s successful results. A session saved by an extension with no workspace folder
 * is not found from a folder (its `workspaceDirectory` is empty).
 *
 * Parsing is pure ({@link ContinueSession}); the disk is touched only by {@link findContinueSessions},
 * {@link newestContinueFolders}, {@link isContinueSession} and {@link loadContinueSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unifiedDiffLines } from "./gemini-session.ts";
import { testSignals } from "./session-checks.ts";
import { runResult, stripBom, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a Continue session has no replay. */
export const CONTINUE_UNTIMED = "Continue's session record keeps no time for each step (only when the session was created and last saved), so its edits have no times to replay.";
/** A command (or edit) whose call is in the record without a result. */
export const CONTINUE_NO_RESULT = "Continue's record has the call but no result (the session was saved while it ran, or it was stopped)";
/** A command in a remote window: Continue starts it in the editor's terminal and captures nothing. */
export const CONTINUE_NO_OUTPUT = "Continue ran the command in the editor's terminal (a remote window), which it does not read back";
/** Continue could not read the terminal. */
export const CONTINUE_NO_TERMINAL = "Continue could not read the terminal's output here";
/** Continue's `cn` does not record the exit code of a command that exited non-zero without writing to stderr. */
export const CONTINUE_NO_EXIT = "the record has the command as done with no exit code (cn reports a non-zero exit as an error only when the command also wrote to stderr)";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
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

/** A message's text: a string, or the text parts of a list of parts. */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  return arr(content)
    .map((part) => (typeof obj(part).text === "string" ? (obj(part).text as string) : ""))
    .filter((t) => t !== "")
    .join("\n");
}

/**
 * The folder a session's `workspaceDirectory` names: the extension writes a URI (`file:///home/me/app`,
 * `file:///c%3A/Users/me/app`), `cn` a path. Another scheme (a remote window) names no folder here.
 */
export function continueFolder(raw: unknown): string | undefined {
  const value = str(raw)?.trim();
  if (!value) return undefined;
  if (/^file:\/\//i.test(value)) {
    try {
      return path.resolve(fileURLToPath(value));
    } catch {
      let p = value.replace(/^file:\/\/[^/]*/i, "");
      try {
        p = decodeURIComponent(p);
      } catch {
        // keep it as it is
      }
      if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
      return path.resolve(p);
    }
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]+:\/\//.test(value)) return undefined;
  return path.resolve(value);
}

interface Result {
  /** The result's text: the outputs' contents, or the `tool` message. */
  text: string;
  status?: string;
  /** The `status` of the last output item that has one (a terminal command's). */
  itemStatus?: string;
}

interface Call {
  name: string;
  input: Record<string, unknown>;
  result?: Result;
}

/** Tool names, as Continue's extension spells them and as `cn` does (lower-cased). */
const EDIT_EXISTING = new Set(["edit_existing_file"]);
const CREATE = new Set(["create_new_file", "write"]);
const REPLACE = new Set(["single_find_and_replace", "edit"]);
const MULTI = new Set(["multi_edit", "multiedit"]);
const READ = new Set(["read_file", "read_file_range", "read"]);
const LIST = new Set(["ls", "list"]);
const SEARCH = new Set(["grep_search", "file_glob_search", "codebase", "search", "view_repo_map", "view_subdirectory"]);
const RUN = new Set(["run_terminal_command", "bash"]);

/** A result no tool produced: a refusal, a thrown error. */
const NOT_DONE = /^(Permission denied by user|Command blocked by security policy|Error executing tool |Error checking permissions for )|failed with the message:/;

/** The placeholder title Continue and `cn` give a session until it has one. */
const PLACEHOLDER_TITLE = /^(new session|untitled session)?$/i;

export class ContinueSession {
  readonly session: ParsedSession;
  private readonly base: number | undefined;
  private tick = 0;

  /**
   * @param cwd - the folder the session ran in (its `workspaceDirectory`)
   * @param start - when the session was created, which the untimed touches count up from
   */
  constructor(
    private readonly cwd: string,
    start?: number,
    private readonly meta?: TranscriptMeta,
  ) {
    this.base = start;
    this.session = { id: "", agent: "continue", cwd, toolCalls: 0, subagents: 0, touches: [], untimed: CONTINUE_UNTIMED };
    if (start !== undefined) {
      this.session.start = start;
      // Continue ran from its start; the person's first message is not timed.
      this.session.firstPrompt = start;
    }
  }

  private resolve(given: string): string {
    if (given === "~" || given.startsWith("~/") || given.startsWith("~\\")) return path.join(os.homedir(), given.slice(1));
    return path.resolve(this.cwd, given);
  }

  /** Reads a session file's JSON. */
  data(data: unknown): void {
    const session = obj(data);
    const id = str(session.sessionId);
    if (id) this.session.id = id;
    const results = new Map<string, Result>();
    const items = arr(session.history).map(obj);
    // First the results, by the call they answer: the state's own output (and status), else the `tool` message.
    for (const item of items) {
      for (const raw of arr(item.toolCallStates)) {
        const state = obj(raw);
        const callId = str(state.toolCallId) ?? str(obj(state.toolCall).id);
        if (!callId) continue;
        const outputs = arr(state.output).map(obj);
        const text = outputs.map((o) => (typeof o.content === "string" ? o.content : "")).filter((t) => t !== "").join("\n");
        const itemStatus = [...outputs].reverse().map((o) => str(o.status)).find((s) => s !== undefined);
        results.set(callId, { text, ...(str(state.status) ? { status: state.status as string } : {}), ...(itemStatus ? { itemStatus } : {}) });
      }
    }
    for (const item of items) {
      const message = obj(item.message);
      if (message.role !== "tool") continue;
      const callId = str(message.toolCallId);
      if (!callId) continue;
      const text = contentText(message.content);
      const known = results.get(callId);
      if (!known) results.set(callId, { text });
      else if (known.text === "") known.text = text;
    }
    const seen = new Set<string>();
    for (const item of items) {
      const message = obj(item.message);
      if (message.role === "user") {
        this.prompt(contentText(message.content));
        continue;
      }
      if (message.role !== "assistant" && message.role !== "thinking") continue;
      const calls: { id?: string; name: string; args: unknown; given: string | undefined }[] = [];
      for (const raw of arr(item.toolCallStates)) {
        const state = obj(raw);
        const fn = obj(obj(state.toolCall).function);
        const name = str(fn.name);
        const id = str(state.toolCallId) ?? str(obj(state.toolCall).id);
        if (name) calls.push({ ...(id ? { id } : {}), name, args: state.parsedArgs, given: typeof fn.arguments === "string" ? fn.arguments : undefined });
      }
      for (const raw of arr(message.toolCalls)) {
        const call = obj(raw);
        const fn = obj(call.function);
        const name = str(fn.name);
        const id = str(call.id);
        if (name && !(id && calls.some((c) => c.id === id))) calls.push({ ...(id ? { id } : {}), name, args: undefined, given: typeof fn.arguments === "string" ? fn.arguments : undefined });
      }
      for (const c of calls) {
        if (c.id) {
          if (seen.has(c.id)) continue;
          seen.add(c.id);
        }
        let input = obj(c.args);
        if (Object.keys(input).length === 0 && c.given) {
          try {
            input = obj(JSON.parse(c.given));
          } catch {
            // arguments cut off mid-stream
          }
        }
        const result = c.id ? results.get(c.id) : undefined;
        this.add({ name: c.name, input, ...(result ? { result } : {}) });
      }
    }
  }

  private prompt(text: string): void {
    if (this.meta?.wantPrompt && this.meta.prompt === undefined && text.trim() !== "") this.meta.prompt = text.trim();
  }

  private add(call: Call): void {
    this.session.toolCalls++;
    for (const touch of this.touches(call)) {
      if (this.base !== undefined) touch.at = this.base + this.tick++;
      this.session.touches.push(touch);
    }
  }

  /** Whether the call did what it asked: it finished (or has a result and no state), and the result is not a refusal or an error. */
  private happened(call: Call): boolean {
    const r = call.result;
    if (!r) return false;
    if (r.status !== undefined) return r.status === "done";
    return !NOT_DONE.test(r.text.trimStart());
  }

  private touches(call: Call): Touch[] {
    const name = call.name.toLowerCase();
    const { input } = call;
    const failed = !this.happened(call);
    const file = str(input.filepath) ?? str(input.file_path) ?? str(input.path);
    if (EDIT_EXISTING.has(name) || CREATE.has(name) || REPLACE.has(name) || MULTI.has(name)) return file ? this.edit(call, name, this.resolve(file), failed) : [];
    if (READ.has(name)) return file ? [{ tool: call.name, kind: "read", paths: [this.resolve(file)], ...(failed ? { failed: true } : {}) }] : [];
    if (LIST.has(name)) {
      const given = str(input.dirPath) ?? str(input.dirpath);
      return [{ tool: call.name, kind: "search", paths: [given ? this.resolve(given) : this.cwd] }];
    }
    if (SEARCH.has(name)) return [{ tool: call.name, kind: "search", paths: [this.cwd] }];
    if (RUN.has(name)) {
      const command = str(input.command);
      if (!command) return [];
      const touch: Touch = { tool: call.name, kind: "run", paths: [], command };
      if (input.waitForCompletion === false) touch.background = true;
      else this.runEnd(touch, call);
      return [touch];
    }
    // fetch_url_content, search_web, view_diff, read_currently_open_file, Skills, Subagent, an MCP server's tool: a call, no file the record names.
    return [];
  }

  /** The lines of the diff `cn` printed after `Diff:` in a result, if any. */
  private resultDiff(call: Call): { added: string[]; removed: string[] } | undefined {
    const text = call.result?.text ?? "";
    const at = text.indexOf("\nDiff:\n");
    return at < 0 ? undefined : unifiedDiffLines(text.slice(at + "\nDiff:\n".length));
  }

  private edit(call: Call, name: string, file: string, failed: boolean): Touch[] {
    const { input } = call;
    const base = { tool: call.name, kind: "edit" as const, paths: [file], ...(failed ? { failed: true as const } : {}) };
    if (EDIT_EXISTING.has(name)) return [{ ...base, added: 0, removed: 0 }];
    if (CREATE.has(name)) {
      const content = typeof input.contents === "string" ? input.contents : typeof input.content === "string" ? input.content : "";
      const diff = this.resultDiff(call);
      // `cn`'s Write prints a diff when it overwrote a file, and "Successfully created file" when it made one.
      if (diff && !failed) return [withSignals({ ...base, added: diff.added.length, removed: diff.removed.length }, diff.added, diff.removed)];
      const lines = split(content);
      return [withSignals({ ...base, added: lines.length, removed: 0, ...(failed ? {} : { created: true }) }, lines, [])];
    }
    const diff = failed ? undefined : this.resultDiff(call);
    if (diff) return [withSignals({ ...base, added: diff.added.length, removed: diff.removed.length }, diff.added, diff.removed)];
    const edits = MULTI.has(name)
      ? arr(input.edits).map((e) => ({ old: str(obj(e).old_string) ?? "", new: typeof obj(e).new_string === "string" ? (obj(e).new_string as string) : "" }))
      : [{ old: typeof input.old_string === "string" ? input.old_string : "", new: typeof input.new_string === "string" ? input.new_string : "" }];
    const added: string[] = [];
    const removed: string[] = [];
    let plus = 0;
    let minus = 0;
    for (const e of edits) {
      const counts = textDiffCounts(e.old, e.new);
      plus += counts.added;
      minus += counts.removed;
      added.push(...split(e.new));
      removed.push(...split(e.old));
    }
    return [withSignals({ ...base, added: plus, removed: minus }, added, removed)];
  }

  /** How a command ended: the extension's status on its output item, or `cn`'s result text. */
  private runEnd(touch: Touch, call: Call): void {
    const r = call.result;
    if (!r || r.status === "generating" || r.status === "generated" || r.status === "calling") {
      touch.resultUnknown = CONTINUE_NO_RESULT;
      return;
    }
    if (r.status === "canceled") {
      touch.notRun = true;
      return;
    }
    const text = keep(r.text);
    const status = r.itemStatus?.trim();
    if (r.status === "errored" || (r.status === undefined && NOT_DONE.test(r.text.trimStart()))) {
      // `Error executing tool Bash: Error (exit code N): <stderr>` is a command that ran and failed; the others never ran.
      const code = /\bexit code (-?\d+)/i.exec(r.text.slice(0, 600));
      if (code) runResult(touch, `Exit code ${code[1]}\n${text}`, true);
      else touch.notRun = true;
      return;
    }
    if (status !== undefined) {
      if (/^Command is running in the background/i.test(status)) {
        touch.background = true;
        return;
      }
      if (/^Command timed out/i.test(status)) {
        Object.assign(touch, { failed: true, timedOut: true });
        return;
      }
      const failed = /^Command failed with exit code (-?\d+)/i.exec(status);
      if (failed) {
        runResult(touch, `Exit code ${failed[1]}\n${text}`, true);
        return;
      }
      if (/^Command completed/i.test(status)) {
        runResult(touch, text, false);
        return;
      }
      if (/^Command executed$/i.test(status)) {
        touch.resultUnknown = CONTINUE_NO_OUTPUT;
        return;
      }
      if (/^Command failed$/i.test(status) || /Terminal output not available/i.test(r.text)) {
        touch.resultUnknown = CONTINUE_NO_TERMINAL;
        return;
      }
      if (/^Command failed with:/i.test(status)) {
        // It started and failed in a way with no exit code (a spawn error, a signal): a failure, no code.
        runResult(touch, `${status}\n${text}`, true);
        return;
      }
    }
    if (/\[Timeout: process killed after|\[Command timed out after/.test(r.text)) {
      Object.assign(touch, { failed: true, timedOut: true });
      return;
    }
    // `cn`'s done result: the output; its exit code is not recorded.
    runResult(touch, text, false);
    touch.exitWhy = CONTINUE_NO_EXIT;
  }
}

// ---------------------------------------------------------------------------------------------
// Where the sessions are

/**
 * Continue's global folder: `$VIBE_ATLAS_CONTINUE_DIR` (ours, for tests and unusual installs; also taken from this
 * process's environment when `env` does not name it, so a test run that sets it once never reads the real folder),
 * then `$CONTINUE_GLOBAL_DIR` (a relative one is taken from the current folder, as Continue does), else `~/.continue`.
 */
export function continueDir(env: Record<string, string | undefined> = process.env): string {
  if (env.VIBE_ATLAS_CONTINUE_DIR) return env.VIBE_ATLAS_CONTINUE_DIR;
  if (env.CONTINUE_GLOBAL_DIR) return path.resolve(env.CONTINUE_GLOBAL_DIR);
  if (process.env.VIBE_ATLAS_CONTINUE_DIR) return process.env.VIBE_ATLAS_CONTINUE_DIR;
  return path.join(env.HOME || env.USERPROFILE || os.homedir(), ".continue");
}

/** The folder of the session files (`sessions` in the global folder). */
export function continueSessionsDir(env: Record<string, string | undefined> = process.env): string {
  return path.join(continueDir(env), "sessions");
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

interface IndexEntry {
  title?: string;
  created?: number;
  folder?: string;
}

/** `sessions.json` beside the session files: sessionId to what the index knows (the old format, with `session_id`, is set aside, as Continue does). */
async function readIndex(dir: string): Promise<Map<string, IndexEntry>> {
  const out = new Map<string, IndexEntry>();
  let list: unknown;
  try {
    list = JSON.parse(stripBom(await fs.readFile(path.join(dir, "sessions.json"), "utf8")));
  } catch {
    return out;
  }
  for (const raw of arr(list)) {
    const e = obj(raw);
    const id = str(e.sessionId);
    if (!id) continue;
    const created = Number(e.dateCreated);
    out.set(id, { ...(str(e.title) ? { title: e.title as string } : {}), ...(Number.isFinite(created) && created > 0 ? { created } : {}), ...(typeof e.workspaceDirectory === "string" ? { folder: e.workspaceDirectory } : {}) });
  }
  return out;
}

/** The first bytes of a session file: `sessionId`, `title` and `workspaceDirectory` come before the history. */
async function head(file: string): Promise<string | undefined> {
  const handle = await fs.open(file, "r").catch(() => null);
  if (!handle) return undefined;
  try {
    const buffer = Buffer.alloc(16 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return stripBom(buffer.toString("utf8", 0, bytesRead));
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

function headField(text: string, key: string): string | undefined {
  const m = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(text);
  if (!m) return undefined;
  try {
    return JSON.parse(`"${m[1]}"`) as string;
  } catch {
    return undefined;
  }
}

interface Listed {
  id: string;
  file: string;
  modified: number;
  /** The folder the session ran in, when it names one. */
  cwd?: string;
}

/** Every session file in the folder, newest first, with its folder. */
async function listed(env: Record<string, string | undefined>, max?: number): Promise<Listed[]> {
  const dir = continueSessionsDir(env);
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json") && n !== "sessions.json");
  const stats = (
    await Promise.all(
      names.map(async (n) => {
        const stat = await fs.stat(path.join(dir, n)).catch(() => null);
        return stat?.isFile() ? { name: n, modified: stat.mtimeMs } : null;
      }),
    )
  )
    .filter((s): s is { name: string; modified: number } => s !== null)
    .sort((a, b) => b.modified - a.modified)
    .slice(0, max);
  const index = await readIndex(dir);
  const out: Listed[] = [];
  for (const s of stats) {
    const file = path.join(dir, s.name);
    const id = s.name.slice(0, -".json".length);
    const text = await head(file);
    const folder = continueFolder((text ? headField(text, "workspaceDirectory") : undefined) ?? index.get(id)?.folder);
    out.push({ id, file, modified: s.modified, ...(folder ? { cwd: folder } : {}) });
  }
  return out;
}

/** The Continue sessions recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findContinueSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const targets = [...new Set(dirs.map((d) => path.resolve(d)))];
  if (targets.length === 0) return [];
  const out: SessionFile[] = [];
  for (const s of await listed(env)) {
    if (s.cwd && targets.some((t) => samePath(s.cwd!, t))) out.push({ id: s.id, file: s.file, modified: s.modified, agent: "continue", cwd: s.cwd });
  }
  return out;
}

/** The folders of the newest Continue sessions on this machine, newest first. */
export async function newestContinueFolders(env: Record<string, string | undefined> = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  return (await listed(env, max)).filter((s) => s.cwd !== undefined).map((s) => ({ dir: s.cwd!, modified: s.modified }));
}

/** Whether a file given by path is a Continue session (a `<id>.json` with `sessionId` and `workspaceDirectory` before the history). */
export async function isContinueSession(file: string): Promise<boolean> {
  if (!file.endsWith(".json") || path.basename(file) === "sessions.json") return false;
  const text = await head(file);
  return text !== undefined && /^\s*\{\s*"sessionId"\s*:/.test(text) && /"workspaceDirectory"\s*:/.test(text);
}

/** Reads one session file. */
export async function loadContinueSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const empty = (cwd: string): ParsedSession => ({ id: session.id, agent: "continue", cwd, toolCalls: 0, subagents: 0, touches: [], untimed: CONTINUE_UNTIMED, ...(session.modified > 0 ? { end: session.modified } : {}) });
  let data: Record<string, unknown>;
  try {
    data = obj(JSON.parse(stripBom(await fs.readFile(session.file, "utf8"))));
  } catch {
    return empty(session.cwd ?? fallbackCwd);
  }
  const id = str(data.sessionId) ?? session.id.replace(/\.json$/, "");
  const entry = (await readIndex(path.dirname(session.file))).get(id);
  const cwd = continueFolder(data.workspaceDirectory) ?? session.cwd ?? fallbackCwd;
  const parser = new ContinueSession(cwd, entry?.created, meta);
  parser.data(data);
  const parsed = parser.session;
  parsed.id = id;
  if (session.modified > 0) parsed.end = session.modified;
  const title = str(data.title) ?? entry?.title;
  if (meta && title && !PLACEHOLDER_TITLE.test(title.trim())) {
    meta.title = title.trim();
    meta.titleKind = "ai";
  }
  // Touches count up from the start one millisecond apiece: keep the end after them.
  const last = parsed.touches[parsed.touches.length - 1]?.at;
  if (last !== undefined && (parsed.end === undefined || parsed.end < last)) parsed.end = last;
  return parsed;
}
