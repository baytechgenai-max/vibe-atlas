/**
 * GitHub Copilot Chat in VS Code (agent mode) for `recap`: what a chat session in VS Code's chat view touched,
 * read from the chat session files VS Code keeps in its user data folder.
 *
 * VS Code does not document the format; this follows its public source: github.com/microsoft/vscode at tag
 * 1.151.1 (5333c1d) and github.com/microsoft/vscode-copilot-chat at tag v0.43.2026040705 (8b43cd3). Neither
 * VS Code nor Copilot was installed or run; the fixtures are written by hand from those types.
 *
 * Where the sessions are
 * - `src/vs/workbench/contrib/chat/common/model/chatSessionStore.ts`: one file per session, named by the session
 *   id, in `<user data>/User/workspaceStorage/<workspace id>/chatSessions/` (the window's workspace), or in
 *   `<user data>/User/globalStorage/emptyWindowChatSessions/` for a window with no folder (earlier VS Code:
 *   `workspaceStorage/no-workspace/chatSessions`). Before VS Code 1.109 the file is `<id>.json` (the whole
 *   session, rewritten at each save); from 1.109 it is `<id>.jsonl` (an append log, below). The store reads the
 *   log first and falls back to the flat file (`readSessionFromLocation`), so both are read here, the log first.
 * - `src/vs/platform/storage/electron-main/storageMain.ts` (`WorkspaceStorageMain`): `workspace.json` beside the
 *   workspace's `state.vscdb` holds `{ "folder": "<folder URI>" }` or, for a multi-root workspace,
 *   `{ "workspace": "<.code-workspace URI>" }`. That names the folder of a session. (The session index with
 *   titles, `chat.ChatSessionStore.index`, lives in `state.vscdb`, SQLite; it is not read: a title is the
 *   session's `customTitle`, else the first prompt.)
 * - `src/vs/platform/environment/node/userDataPath.ts`: `<user data>` is `<product nameShort>` under
 *   `~/Library/Application Support` (macOS), `%APPDATA%` (Windows) or `$XDG_CONFIG_HOME` or `~/.config` (Linux):
 *   `Code`, `Code - Insiders`, `Code - OSS`, and in VSCodium's build `VSCodium` and `VSCodium - Insiders`
 *   (nameShort from their product.json). `VSCODE_PORTABLE` puts it in `<portable>/user-data`; `--user-data-dir`
 *   moves it and is not known here. Cursor, which has its own recap, is not read.
 *
 * The log (`.../model/objectMutationLog.ts`, `chatSessionOperationLog.ts`): one JSON entry per line. The first is
 * `{ kind: 0, v: <the whole session> }`; then `{ kind: 1, k: <path>, v }` sets the value at a path of keys and
 * indexes (`["requests", 3, "modelState"]`), `{ kind: 3, k }` deletes one, and `{ kind: 2, k, v?: [...], i? }`
 * pushes items onto the array at the path after cutting it to `i` items when `i` is given. A new first entry
 * (compaction) replaces the file after 512 entries. A last line torn by a crash is skipped.
 *
 * The session (`chatModel.ts` `ISerializableChatData`, version 3; versions 1 and 2 have the same requests):
 * `{ version, sessionId, creationDate, customTitle?, requests: [...], workingDirectory? (a URI string; set for
 * sessions of the agents window), ... }`. A request is `{ requestId, timestamp (ms), message: { text, parts } or
 * a string, isSystemInitiated?, shouldBeRemovedOnSend?: { requestId, afterUndoStop? }, response: [...parts],
 * modelState?: { value, completedAt? }, elapsedMs?, ... }`; `modelState.value` is the enum Pending 0, Complete 1,
 * Cancelled 2, Failed 3, NeedsInput 4. A response part is a markdown string object (no `kind`) or has a `kind`
 * (`SerializedChatResponsePart`): `toolInvocationSerialized`, `textEditGroup`, `notebookEditGroup`,
 * `externalEdit`, `workspaceEdit`, `undoStop`, `thinking`, ...
 *
 * What a tool call holds (`chatService.ts` `IChatToolInvocationSerialized`, `chatToolInvocation.ts` `toJSON`):
 * `{ toolId, toolCallId, invocationMessage, pastTenseMessage (markdown whose file links are `[](file:///path#a-b)`;
 * the words are localized, the links are not), isConfirmed (a `ConfirmedReason`: `{ type }` with Denied 0,
 * ConfirmationNotNeeded 1, Setting 2, LmServicePerTool 3, UserAction 4, Skipped 5; older: a boolean),
 * resultError (a string or true), resultDetails (a list of URIs or Locations for a search; the input and
 * output of an MCP tool), summary ({ kind: read | edit | search | failed | skipped | denied | blockedByHook |
 * incomplete ... }), toolSpecificData, startedAt and completedAt (ms), subAgentInvocationId }`. The tool's own
 * input is not kept (only what a tool puts in its messages and `toolSpecificData`), so:
 * - the terminal tool (`run_in_terminal`, `terminalToolIds.ts`) has `toolSpecificData: { kind: "terminal",
 *   commandLine: { original, toolEdited?, userEdited? }, isBackground?, terminalCommandState: { exitCode?,
 *   timestamp, duration }, terminalCommandOutput: { text } }`. The command that ran is `userEdited ?? toolEdited
 *   ?? original` (`runInTerminalTool.ts`). A command the person cancelled gets exit code -1 there.
 * - Copilot's file tools (`vscode-copilot-chat` `src/extension/tools/node/*.tsx`; ids from `package.json`
 *   `languageModelTools`: `copilot_readFile`, `copilot_listDirectory`, `copilot_replaceString`,
 *   `copilot_multiReplaceString`, `copilot_insertEdit`, `copilot_createFile`, `copilot_applyPatch`,
 *   `copilot_editNotebook`, `copilot_findFiles`, `copilot_findTextInFiles`, `copilot_searchCodebase`, ...) name
 *   the file in their messages through `formatUriForFileWidget` (`[](file:///...#start-end)`).
 * - The edits themselves are response parts, not part of the tool call: the edit tools stream
 *   `{ kind: "textEditGroup", uri, edits: TextEdit[][], done }` (`IChatTextEditGroup`; a TextEdit is `{ range:
 *   { startLineNumber, startColumn, endLineNumber, endColumn }, text }`) after their tool call. These are what
 *   the recap counts; a call that failed (a `resultError`, a refusal, `summary` failed) added none. Also read:
 *   `notebookEditGroup`, `externalEdit` (`{ editKind: create | delete | rename | edit, uri, originalUri?, diff? }`)
 *   and `workspaceEdit` (`{ edits: [{ oldResource?, newResource? }] }`).
 *
 * What VS Code's record does not have: the text an edit replaced (a TextEdit has the range and the new text, so
 * removed lines are the lines the range covers, an approximation), whether the person kept or undid an edit in
 * the editor afterwards (only a restored checkpoint is recorded: a request with `shouldBeRemovedOnSend`, whose
 * edits are marked as not happening), the output of a file read, and the time of an edit (it takes the time of
 * the edit tool that made it, else counts on from the last timed step of its request). A command's time and
 * exit code are VS Code's own and only exist when VS Code's shell integration saw the command end.
 *
 * Parsing is pure ({@link VsCodeChat}); the disk is touched only by {@link findVsCodeSessions},
 * {@link newestVsCodeFolders} and {@link loadVsCodeSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { testSignals } from "./session-checks.ts";
import { runResult, stripBom, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why the touches carry no real times. */
export const VSCODE_UNTIMED = "VS Code's chat record times only each request, not its steps (the steps here carry no time of their own), so its edits have no times to replay.";
/** Why a command's outcome is unknown when its call has no finished result. */
export const VSCODE_NO_RESULT = "VS Code's record has the command but it did not finish there (the chat stopped while it ran)";
/** Why a command's outcome is unknown when VS Code saw no exit code. */
export const VSCODE_NO_EXIT = "VS Code recorded the command without an exit code (its shell integration did not see it end)";
/** Why a command's outcome is unknown when the person cancelled it. */
export const VSCODE_CANCELLED = "the command was cancelled in VS Code before it ended (VS Code records exit code -1 for that)";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

/** Lines in a text as an editor counts them: "" has none, a final newline ends the last line. */
function lines(text: string): string[] {
  if (text === "") return [];
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

/** Keeps the start and the end of a long output: the exit code and a test summary close it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

function withSignals(touch: Touch, added: readonly string[], removed: readonly string[]): Touch {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
  return touch;
}

// ---------------------------------------------------------------------------------------------
// The append log

/**
 * A session file of VS Code 1.109 or later (`.jsonl`) replayed to the session it holds: the first entry sets it,
 * the others change it (see the top of this file). Entries that do not apply (a path that is not there, a line
 * that is not JSON, such as the last one when VS Code was killed while writing) are skipped. Undefined when
 * there is no first entry.
 */
export function replayLog(text: string): unknown {
  let state: unknown;
  // Own properties only: a key named `__proto__`, `constructor` or `prototype` in the log must not
  // walk into Object.prototype (`["__proto__", "x"]` did: the write became Object.prototype.x).
  const own = (at: Record<string | number, unknown> | undefined, key: string | number): unknown =>
    at !== undefined && at !== null && Object.prototype.hasOwnProperty.call(at, key) ? at[key] : undefined;
  const parent = (root: unknown, keys: (string | number)[]): Record<string | number, unknown> | undefined => {
    let at = root as Record<string | number, unknown> | undefined;
    for (const key of keys.slice(0, -1)) {
      const next = own(at, key);
      if (next === null || typeof next !== "object") return undefined;
      at = next as Record<string | number, unknown>;
    }
    return at;
  };
  // A write to a key named `__proto__` defines an own property (a plain assignment would set the
  // object's prototype instead).
  const set = (at: Record<string | number, unknown>, key: string | number, value: unknown): void => {
    if (key === "__proto__") Object.defineProperty(at, key, { value, writable: true, enumerable: true, configurable: true });
    else at[key] = value;
  };
  for (const line of stripBom(text).split("\n")) {
    if (line.trim() === "") continue;
    let entry: Record<string, unknown>;
    try {
      entry = obj(JSON.parse(line));
    } catch {
      continue;
    }
    const keys = arr(entry.k).filter((k): k is string | number => typeof k === "string" || typeof k === "number");
    if (entry.kind === 0) {
      state = entry.v;
      continue;
    }
    if (state === undefined || keys.length === 0 || keys.length !== arr(entry.k).length) continue;
    const at = parent(state, keys);
    if (!at || typeof at !== "object") continue;
    const last = keys[keys.length - 1]!;
    if (entry.kind === 1) {
      set(at, last, entry.v);
    } else if (entry.kind === 3) {
      if (Array.isArray(at)) (at as unknown[])[last as number] = undefined;
      else if (Object.prototype.hasOwnProperty.call(at, last)) delete at[last];
    } else if (entry.kind === 2) {
      const current = own(at, last);
      const list = Array.isArray(current) ? current : [];
      const cut = num(entry.i);
      if (cut !== undefined && cut >= 0) list.length = Math.min(list.length, cut);
      for (const item of arr(entry.v)) list.push(item);
      set(at, last, list);
    }
  }
  return state;
}

// ---------------------------------------------------------------------------------------------
// URIs

/** The path module of a system: `win32` maps as Windows does (backslashes, a drive letter), whatever system this runs on (the tests use it on every system). */
const pathOf = (platform: NodeJS.Platform): path.PlatformPath => (platform === "win32" ? path.win32 : path.posix);

/**
 * A URI's path as the system's own path, the way `URI.fsPath` maps it (`vs/base/common/uri.ts`): `/c:/Users/a` (a drive
 * letter, written in lower case, its colon percent-encoded in the string form: `file:///c%3A/Users/a`) is `C:\Users\a` on
 * Windows (VS Code's lower-case letter is made upper case, as the system gives it elsewhere in Atlas); a path with a
 * host (`//server/share/x`) is a UNC path. A path that is not absolute here is kept as written.
 */
function systemPath(uriPath: string, authority: string | undefined, platform: NodeJS.Platform): string | undefined {
  const P = pathOf(platform);
  let p = uriPath;
  if (authority && authority.toLowerCase() !== "localhost") p = `//${authority}${p}`;
  else if (/^\/[a-zA-Z]:/.test(p)) p = p.charAt(1).toUpperCase() + p.slice(2);
  if (p === "" || p === "/") return undefined;
  return P.isAbsolute(p) ? P.resolve(p) : p;
}

/** A path from a `file:` URI string (`file:///c%3A/x`, with a fragment or a query); undefined for another scheme. */
export function fileUriPath(uri: string, platform: NodeJS.Platform = process.platform): string | undefined {
  const m = /^file:\/\/([^/?#]*)(\/[^?#]*)?/i.exec(uri.trim());
  if (!m) return undefined;
  let p: string;
  try {
    p = decodeURIComponent(m[2] ?? "");
    // A drive colon encoded twice (`c%253A`) by a writer that encoded the string form again.
    if (/^\/[a-zA-Z]%3a/i.test(p)) p = decodeURIComponent(p);
  } catch {
    return undefined;
  }
  let host: string | undefined;
  try {
    host = m[1] ? decodeURIComponent(m[1]) : undefined;
  } catch {
    return undefined;
  }
  return systemPath(p, host, platform);
}

/** A path from a serialized URI (`{ $mid: 1, scheme, path, fsPath? }`), a `Location` (`{ uri, range }`) or a URI string; undefined unless it is a local file. */
export function uriPath(value: unknown, platform: NodeJS.Platform = process.platform): string | undefined {
  if (typeof value === "string") return fileUriPath(value, platform);
  const o = obj(value);
  if (o.uri !== undefined && o.scheme === undefined) return uriPath(o.uri, platform);
  if (o.scheme !== "file") return undefined;
  const p = str(o.path);
  return p ? systemPath(p, str(o.authority), platform) : undefined;
}

/** The files a markdown message links (`[](file:///path#3-9)`), in order, without repeats. */
export function linkedFiles(message: unknown, platform: NodeJS.Platform = process.platform): string[] {
  const text = typeof message === "string" ? message : (str(obj(message).value) ?? "");
  const out: string[] = [];
  for (const m of text.matchAll(/\]\((file:\/\/[^)\s]*)\)/gi)) {
    const p = fileUriPath(m[1]!, platform);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// One session

// The edit tools (copilot_replaceString, _multiReplaceString, _insertEdit, _createFile, _applyPatch, _editNotebook, vscode_editFile) are calls only: their edits are the response parts after them.
const CREATE_TOOLS = new Set(["copilot_createFile", "copilot_createNewJupyterNotebook"]);
const READ_TOOLS = new Set(["copilot_readFile", "copilot_viewImage"]);
const SEARCH_TOOLS = new Set(["copilot_searchCodebase", "copilot_findFiles", "copilot_findTextInFiles", "copilot_searchWorkspaceSymbols", "copilot_getErrors", "copilot_getChangedFiles", "copilot_findTestFiles", "copilot_getSearchResults", "copilot_listDirectory", "copilot_readProjectStructure", "copilot_testFailure"]);
const RUN_TOOLS = new Set(["run_in_terminal"]);
const SUBAGENT_TOOLS = new Set(["runSubagent", "execution_subagent", "search_subagent"]);
/** A summary that says the call did not do its work. */
const NOT_DONE = new Set(["failed", "skipped", "denied", "blockedByHook", "incomplete"]);
const DENIED = 0;
const SKIPPED = 5;

/** What a person's decision on a call was: it never ran when they refused it (or the harness did). */
function refused(part: Record<string, unknown>): boolean {
  const c = part.isConfirmed;
  if (c === false) return true;
  const type = num(obj(c).type);
  return type === DENIED || type === SKIPPED;
}

export class VsCodeChat {
  readonly session: ParsedSession;
  private readonly roots: string[];
  /** The last time known in the request being read: steps with no time of their own come after it. */
  private cursor = 0;
  private timed = false;

  /**
   * @param roots - the workspace's folders; the first is the folder a search with no path of its own is counted in
   */
  constructor(
    roots: readonly string[],
    private readonly meta?: TranscriptMeta,
  ) {
    this.roots = roots.map((r) => path.resolve(r));
    this.session = { id: "", agent: "vscode", cwd: this.roots[0], toolCalls: 0, subagents: 0, touches: [] };
  }

  private get home(): string {
    return this.roots[0] ?? process.cwd();
  }

  /** Reads a session: its requests, each with the parts of its response, in order. */
  chat(data: unknown): void {
    const chat = obj(data);
    const requests = arr(chat.requests).map(obj);
    const title = str(chat.customTitle) ?? str(chat.computedTitle);
    if (this.meta && title) {
      this.meta.title = title.trim();
      this.meta.titleKind = "custom";
    }
    const created = num(chat.creationDate);
    const first = requests.map((r) => num(r.timestamp)).find((t): t is number => t !== undefined);
    const start = first ?? created;
    if (start !== undefined) this.session.start = start;
    let ended: number | undefined;
    for (const request of requests) {
      const end = this.request(request);
      if (end !== undefined && (ended === undefined || end > ended)) ended = end;
    }
    if (ended !== undefined) this.session.end = ended;
    if (!this.timed && this.session.touches.length > 0) this.session.untimed = VSCODE_UNTIMED;
  }

  /** One request and its response; returns when it ended, when known. */
  private request(r: Record<string, unknown>): number | undefined {
    const at = num(r.timestamp);
    const message = typeof r.message === "string" ? r.message : (str(obj(r.message).text) ?? "");
    if (r.isSystemInitiated !== true) {
      if (at !== undefined && this.session.firstPrompt === undefined) this.session.firstPrompt = at;
      if (this.meta?.wantPrompt && this.meta.prompt === undefined && message.trim() !== "") this.meta.prompt = message.trim();
    }
    this.cursor = at ?? this.cursor;
    // A request the person took back (a restored checkpoint) has its edits undone: all of them, or those after an undo stop.
    const removal = r.shouldBeRemovedOnSend;
    const disabled: { afterUndoStop?: string } | undefined = removal === true || r.isHidden === true ? {} : removal && typeof removal === "object" ? { afterUndoStop: str(obj(removal).afterUndoStop) } : undefined;
    let undone = disabled !== undefined && disabled.afterUndoStop === undefined;
    // The edit tool (or file creation) whose call came last: the edits that follow are its.
    let lastTool: { id: string; at?: number; files: string[]; failed: boolean } | undefined;
    for (const item of arr(r.response)) {
      const part = obj(item);
      switch (part.kind) {
        case "toolInvocationSerialized":
          lastTool = this.tool(part);
          break;
        case "undoStop":
          if (disabled?.afterUndoStop !== undefined && part.id === disabled.afterUndoStop) undone = true;
          break;
        case "textEditGroup":
          this.textEdits(part, lastTool, undone);
          break;
        case "notebookEditGroup": {
          const file = uriPath(part.uri);
          if (file) this.push({ tool: lastTool?.id ?? "notebookEdit", kind: "edit", paths: [file], added: 0, removed: 0, ...(undone ? { failed: true } : {}) }, lastTool?.at);
          break;
        }
        case "externalEdit":
          this.externalEdit(part, undone);
          break;
        case "workspaceEdit":
          this.workspaceEdit(part, undone);
          break;
        default:
          break;
      }
    }
    const state = obj(r.modelState);
    return num(state.completedAt) ?? (at !== undefined && num(r.elapsedMs) !== undefined ? at + (num(r.elapsedMs) as number) : undefined);
  }

  /** Adds a touch at its own time or after the last one known. */
  private push(touch: Touch, own?: number): void {
    if (own !== undefined) {
      touch.at = own;
      this.timed = true;
      if (own > this.cursor) this.cursor = own;
    } else {
      touch.at = ++this.cursor;
    }
    this.session.touches.push(touch);
  }

  /** A tool call: counted, and a touch for the kinds of call that touch something. Returns what the edits that follow need. */
  private tool(part: Record<string, unknown>): { id: string; at?: number; files: string[]; failed: boolean } {
    const id = str(part.toolId) ?? "";
    this.session.toolCalls++;
    const data = obj(part.toolSpecificData);
    if (SUBAGENT_TOOLS.has(id) || data.kind === "subagent") this.session.subagents++;
    const summary = str(obj(part.summary).kind);
    const failed = refused(part) || (part.resultError !== undefined && part.resultError !== false && part.resultError !== null && part.resultError !== "") || (summary !== undefined && NOT_DONE.has(summary));
    const files = [...linkedFiles(part.pastTenseMessage), ...linkedFiles(part.invocationMessage)].filter((f, i, all) => all.indexOf(f) === i);
    const state = obj(data.terminalCommandState);
    const own = num(part.completedAt) ?? num(part.startedAt);
    const at = num(state.timestamp) !== undefined ? (state.timestamp as number) + (num(state.duration) ?? 0) : own;
    const known = { id, at: own, files, failed };
    if (data.kind === "terminal" || RUN_TOOLS.has(id)) {
      const touch = this.run(part, data, summary, at);
      if (touch) this.push(touch.touch, touch.at);
      return known;
    }
    if (READ_TOOLS.has(id)) {
      const file = files[0] ?? linkedFiles(obj(arr(obj(part.summary).resources)[0]).uri)[0] ?? uriPath(obj(arr(obj(part.summary).resources)[0]).uri);
      if (file) this.push({ tool: id, kind: "read", paths: [file], ...(failed ? { failed: true } : {}) }, own);
      return known;
    }
    if (SEARCH_TOOLS.has(id)) {
      const found = arr(part.resultDetails)
        .map((d) => uriPath(d))
        .filter((p): p is string => p !== undefined)
        .filter((p, i, all) => all.indexOf(p) === i)
        .slice(0, 200);
      if (id === "copilot_listDirectory") this.push({ tool: id, kind: "search", paths: [files[0] ?? this.home] }, own);
      else if (found.length > 0 && !failed) this.push({ tool: id, kind: "search", paths: found, listed: true }, own);
      else this.push({ tool: id, kind: "search", paths: [this.home] }, own);
      return known;
    }
    // Edit tools leave their edits as response parts after the call; the other tools (tasks, fetch, memory, an MCP server's tool, a sub-agent) are calls with no file the record names.
    return known;
  }

  /** A terminal command: what was run, how it ended, from VS Code's own record of the command. */
  private run(part: Record<string, unknown>, data: Record<string, unknown>, summary: string | undefined, at: number | undefined): { touch: Touch; at: number | undefined } | undefined {
    const line = obj(data.commandLine);
    const command = str(line.userEdited) ?? str(line.toolEdited) ?? str(line.original) ?? str(data.command);
    if (!command) return undefined;
    const touch: Touch = { tool: str(part.toolId) ?? "run_in_terminal", kind: "run", paths: [], command: command.trim() };
    if (data.isBackground === true) touch.background = true;
    const state = obj(data.terminalCommandState);
    const exit = num(state.exitCode);
    const output = str(obj(data.terminalCommandOutput).text) ?? "";
    if (refused(part)) {
      touch.notRun = true;
    } else if (exit === -1) {
      touch.resultUnknown = VSCODE_CANCELLED;
    } else if (exit !== undefined) {
      runResult(touch, exit === 0 ? keep(output) : `Exit code ${exit}\n${keep(output)}`, exit !== 0);
      // A background command's result says nothing of how it ended.
      if (touch.background) delete touch.exit;
    } else if (summary === "incomplete") {
      touch.resultUnknown = VSCODE_NO_RESULT;
    } else if (part.resultError !== undefined && part.resultError !== false && part.resultError !== null && part.resultError !== "") {
      // An error with no command state: VS Code did not run it (an auto-approve rule, a shell that would not start).
      touch.notRun = true;
    } else if (!touch.background) {
      touch.resultUnknown = VSCODE_NO_EXIT;
    }
    return { touch, at };
  }

  /** A `textEditGroup`: the file's edits as lines added and removed. */
  private textEdits(part: Record<string, unknown>, tool: { id: string; at?: number; files: string[]; failed: boolean } | undefined, undone: boolean): void {
    const file = uriPath(part.uri);
    if (!file) return;
    const batches = arr(part.edits).map(arr);
    const created = tool !== undefined && CREATE_TOOLS.has(tool.id) && (tool.files.length === 0 || tool.files.includes(file));
    let added = 0;
    let removed = 0;
    const addedLines: string[] = [];
    let edits = 0;
    for (const batch of batches) {
      for (const e of batch) {
        const edit = obj(e);
        const range = obj(edit.range);
        const text = typeof edit.text === "string" ? edit.text : "";
        const startLine = num(range.startLineNumber);
        const endLine = num(range.endLineNumber);
        if (startLine === undefined || endLine === undefined) continue;
        edits++;
        const startColumn = num(range.startColumn) ?? 1;
        const endColumn = num(range.endColumn) ?? 1;
        const nonEmpty = endLine !== startLine || endColumn !== startColumn;
        const new_ = lines(text);
        addedLines.push(...new_);
        if (created) {
          added += new_.length;
          continue;
        }
        if (nonEmpty) {
          // A range that ends at the start of a line does not cover that line.
          removed += endLine > startLine && endColumn === 1 ? endLine - startLine : endLine - startLine + 1;
          added += new_.length;
        } else if (text.includes("\n")) {
          added += new_.length;
        } else if (text !== "") {
          // Text typed into a line: that line changed.
          added += 1;
          if (startColumn > 1) removed += 1;
        }
      }
    }
    if (edits === 0 && !created) return;
    const touch: Touch = { tool: tool?.id ?? "textEdit", kind: "edit", paths: [file], added, removed };
    if (created) touch.created = true;
    if (undone) touch.failed = true;
    this.push(withSignals(touch, addedLines, []), tool?.at);
  }

  /** `externalEdit`: a file operation the agent made outside the editor's text edits, with its own diff counts. */
  private externalEdit(part: Record<string, unknown>, undone: boolean): void {
    const file = uriPath(part.uri);
    if (!file) return;
    const kind = str(part.editKind);
    const flags = undone ? { failed: true } : {};
    if (kind === "delete") {
      this.push({ tool: "externalEdit", kind: "edit", paths: [file], added: 0, removed: 0, deleted: true, ...flags });
      return;
    }
    if (kind === "rename") {
      const from = uriPath(part.originalUri);
      if (from) this.push({ tool: "externalEdit", kind: "edit", paths: [from], added: 0, removed: 0, deleted: true, ...flags });
      this.push({ tool: "externalEdit", kind: "edit", paths: [file], added: 0, removed: 0, created: true, ...flags });
      return;
    }
    const diff = obj(part.diff);
    this.push({ tool: "externalEdit", kind: "edit", paths: [file], added: num(diff.added) ?? 0, removed: num(diff.removed) ?? 0, ...(kind === "create" ? { created: true } : {}), ...flags });
  }

  /** `workspaceEdit`: files created, deleted or renamed. */
  private workspaceEdit(part: Record<string, unknown>, undone: boolean): void {
    const flags = undone ? { failed: true } : {};
    for (const e of arr(part.edits)) {
      const from = uriPath(obj(e).oldResource);
      const to = uriPath(obj(e).newResource);
      if (from) this.push({ tool: "workspaceEdit", kind: "edit", paths: [from], added: 0, removed: 0, deleted: true, ...flags });
      if (to) this.push({ tool: "workspaceEdit", kind: "edit", paths: [to], added: 0, removed: 0, created: true, ...flags });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Where the sessions are

/** The editors read: their `<product nameShort>` folder names, Cursor's own source left out. */
const EDITORS = ["Code", "Code - Insiders", "Code - OSS", "VSCodium", "VSCodium - Insiders"];

/**
 * The user data folders of the editors that keep Copilot Chat sessions: `$VIBE_ATLAS_VSCODE_DIR` (ours, for
 * tests and unusual installs: one or more folders, separated as `PATH` is; also taken from this process's
 * environment when `env` does not name it, so a test run that sets it once never reads the real folders),
 * else per system as VS Code's `userDataPath.ts` does, plus `VSCODE_PORTABLE`'s and the Flatpak builds'.
 */
export function vscodeUserDirs(env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string[] {
  const ours = env.VIBE_ATLAS_VSCODE_DIR || process.env.VIBE_ATLAS_VSCODE_DIR;
  if (ours) return ours.split(path.delimiter).filter((p) => p !== "");
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const out: string[] = [];
  if (env.VSCODE_PORTABLE) out.push(path.join(env.VSCODE_PORTABLE, "user-data"));
  if (platform === "darwin") {
    for (const e of EDITORS) out.push(path.join(home, "Library", "Application Support", e));
  } else if (platform === "win32") {
    const base = env.APPDATA || path.win32.join(home, "AppData", "Roaming");
    for (const e of EDITORS) out.push(path.win32.join(base, e));
  } else {
    const base = env.XDG_CONFIG_HOME || path.join(home, ".config");
    for (const e of EDITORS) out.push(path.join(base, e));
    out.push(path.join(home, ".var", "app", "com.visualstudio.code", "config", "Code"), path.join(home, ".var", "app", "com.vscodium.codium", "config", "VSCodium"));
  }
  return out;
}

const warned = new Set<string>();
function warnOnce(message: string): void {
  if (warned.has(message)) return;
  warned.add(message);
  process.stderr.write(`Vibe Atlas: ${message}\n`);
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** JSON with comments and trailing commas (a `.code-workspace` file), as plain JSON text. */
function plainJson(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inString) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

/** The folders a workspace storage folder is for, from its `workspace.json` (a folder, or a `.code-workspace` file's folders). */
export async function workspaceFolders(storageDir: string): Promise<string[]> {
  let meta: Record<string, unknown>;
  try {
    meta = obj(JSON.parse(stripBom(await fs.readFile(path.join(storageDir, "workspace.json"), "utf8"))));
  } catch {
    return [];
  }
  const folder = str(meta.folder);
  if (folder) {
    const p = fileUriPath(folder);
    return p ? [p] : [];
  }
  const config = str(meta.workspace);
  const configPath = config ? fileUriPath(config) : undefined;
  if (!configPath) return [];
  const base = path.dirname(configPath);
  try {
    const parsed = obj(JSON.parse(plainJson(stripBom(await fs.readFile(configPath, "utf8")))));
    const out: string[] = [];
    for (const f of arr(parsed.folders)) {
      const o = obj(f);
      const p = str(o.uri) ? fileUriPath(o.uri as string) : str(o.path) ? (path.isAbsolute(o.path as string) ? path.resolve(o.path as string) : path.resolve(base, o.path as string)) : undefined;
      if (p) out.push(p);
    }
    if (out.length > 0) return out;
  } catch {
    // an unreadable workspace file: its own folder stands for it
  }
  return [base];
}

interface ChatFile {
  id: string;
  file: string;
  modified: number;
  size: number;
}

/** The session files of a `chatSessions` folder: one per session id, the append log before the flat file. */
async function chatFiles(dir: string): Promise<ChatFile[]> {
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const byId = new Map<string, ChatFile>();
  for (const name of names) {
    const ext = name.endsWith(".jsonl") ? ".jsonl" : name.endsWith(".json") ? ".json" : "";
    if (!ext) continue;
    const id = name.slice(0, -ext.length);
    if (byId.has(id) && ext === ".json") continue;
    const stat = await fs.stat(path.join(dir, name)).catch(() => null);
    if (!stat?.isFile() || stat.size === 0) continue;
    byId.set(id, { id, file: path.join(dir, name), modified: stat.mtimeMs, size: stat.size });
  }
  return [...byId.values()];
}

/** A chat folder with the folders its window had (none for a window without one). */
interface ChatDir {
  dir: string;
  folders: string[];
}

async function chatDirs(env: Record<string, string | undefined>): Promise<ChatDir[]> {
  const out: ChatDir[] = [];
  for (const user of vscodeUserDirs(env)) {
    const storage = path.join(user, "User", "workspaceStorage");
    for (const hash of await fs.readdir(storage).catch(() => [] as string[])) {
      const dir = path.join(storage, hash, "chatSessions");
      if (!(await fs.stat(dir).catch(() => null))?.isDirectory()) continue;
      out.push({ dir, folders: await workspaceFolders(path.join(storage, hash)) });
    }
    const empty = path.join(user, "User", "globalStorage", "emptyWindowChatSessions");
    if ((await fs.stat(empty).catch(() => null))?.isDirectory()) out.push({ dir: empty, folders: [] });
  }
  return out;
}

/** The folder a session of a window with none was started in, from its `workingDirectory` (set for the agents window), read from the file's text. */
async function workingDirectory(file: string, size: number): Promise<string | undefined> {
  if (size > 16 * 1024 * 1024) return undefined;
  const text = await fs.readFile(file, "utf8").catch(() => "");
  let found: string | undefined;
  for (const m of text.matchAll(/"workingDirectory"\s*:\s*"(file:[^"]*)"|"k"\s*:\s*\["workingDirectory"\]\s*,\s*"v"\s*:\s*"(file:[^"]*)"/g)) found = m[1] ?? m[2];
  return found ? fileUriPath(found) : undefined;
}

/**
 * The Copilot Chat sessions recorded for `dirs` (the folder as given and its real path), newest first: sessions of
 * a VS Code window whose folder, or one of the folders of its workspace, is one of them.
 */
export async function findVsCodeSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const targets = [...new Set(dirs.map((d) => path.resolve(d)))];
  if (targets.length === 0) return [];
  const out: SessionFile[] = [];
  for (const { dir, folders } of await chatDirs(env)) {
    const matched = folders.map((f) => path.resolve(f)).find((f) => targets.some((t) => samePath(f, t)));
    if (folders.length > 0 && !matched) continue;
    for (const f of await chatFiles(dir)) {
      const cwd = matched ?? (await workingDirectory(f.file, f.size));
      if (!cwd || !targets.some((t) => samePath(path.resolve(cwd), t))) continue;
      out.push({ id: f.id, file: f.file, modified: f.modified, agent: "vscode", cwd: path.resolve(cwd) });
    }
  }
  return out.sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Copilot Chat sessions on this machine, newest first. */
export async function newestVsCodeFolders(env: Record<string, string | undefined> = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  const rows: { dir: string; modified: number }[] = [];
  for (const { dir, folders } of await chatDirs(env)) {
    if (folders.length === 0) continue;
    const newest = (await chatFiles(dir)).reduce((a, f) => Math.max(a, f.modified), 0);
    if (newest > 0) for (const folder of folders) rows.push({ dir: path.resolve(folder), modified: newest });
  }
  return rows.sort((a, b) => b.modified - a.modified).slice(0, max);
}

/** Whether a file given by path is a VS Code chat session: in a `chatSessions` folder, `.jsonl` starting with the log's first entry, or `.json` holding requests. */
export async function isVsCodeChatFile(file: string): Promise<boolean> {
  const folder = path.basename(path.dirname(file));
  if (folder !== "chatSessions" && folder !== "emptyWindowChatSessions" && folder !== "transferredChatSessions") return false;
  const ext = path.extname(file);
  if (ext !== ".jsonl" && ext !== ".json") return false;
  const handle = await fs.open(file, "r").catch(() => null);
  if (!handle) return false;
  try {
    const head = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(head, 0, 4096, 0);
    const text = stripBom(head.toString("utf8", 0, bytesRead));
    if (ext === ".jsonl") return /^\s*\{\s*"kind"\s*:\s*0\s*,\s*"v"\s*:\s*\{/.test(text);
    return /^\s*\{/.test(text) && /"(requests|sessionId|creationDate)"\s*:/.test(text);
  } catch {
    return false;
  } finally {
    await handle.close();
  }
}

/** Larger session files are not read. */
const MAX_FILE = 512 * 1024 * 1024;

/** Reads one session file. `session.cwd` is the window's folder; without it the file's own workspace folder (or `workingDirectory`) is looked up. */
export async function loadVsCodeSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const file = session.file;
  const empty = (cwd: string): ParsedSession => ({ id: session.id, agent: "vscode", cwd, toolCalls: 0, subagents: 0, touches: [], ...(session.modified > 0 ? { end: session.modified } : {}) });
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) return empty(session.cwd ?? fallbackCwd);
  let roots: string[] = session.cwd ? [session.cwd] : [];
  if (roots.length === 0) {
    roots = await workspaceFolders(path.dirname(path.dirname(file)));
    if (roots.length === 0) {
      const wd = await workingDirectory(file, stat.size);
      if (wd) roots = [wd];
    }
  }
  if (roots.length === 0) roots = [fallbackCwd];
  if (stat.size > MAX_FILE) {
    warnOnce(`a VS Code chat session file is over ${MAX_FILE / (1024 * 1024)} MB; it is not read.`);
    return empty(roots[0]!);
  }
  const text = await fs.readFile(file, "utf8").catch(() => "");
  let data: unknown;
  try {
    data = file.endsWith(".jsonl") ? replayLog(text) : JSON.parse(stripBom(text));
  } catch {
    warnOnce("a VS Code chat session file is not JSON; it is skipped.");
    return empty(roots[0]!);
  }
  const parser = new VsCodeChat(roots, meta);
  parser.chat(data);
  const parsed = parser.session;
  parsed.id = session.id;
  if (parsed.end === undefined && session.modified > 0) parsed.end = session.modified;
  // Steps with no time of their own count up one millisecond apiece: keep the end after them.
  const last = parsed.touches.reduce((a, t) => Math.max(a, t.at ?? 0), 0);
  if (last > 0 && (parsed.end === undefined || parsed.end < last)) parsed.end = last;
  return parsed;
}
