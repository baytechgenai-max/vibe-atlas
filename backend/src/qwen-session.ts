/**
 * Qwen Code sessions for `recap`: what a Qwen Code session touched, read from its session file.
 *
 * Qwen Code (github.com/QwenLM/qwen-code) began as a fork of Gemini CLI. Read at tag v0.30.9
 * (commit 07cb75e1f5f832789a375628bdbe96a836738a66, 2026-12-20): `ChatRecordingService`
 * (packages/core/src/services/chatRecordingService.ts), `Storage` (packages/core/src/config/storage.ts),
 * `sanitizeCwd` (packages/core/src/utils/paths.ts), the tools (packages/core/src/tools/: tool-names.ts,
 * edit.ts, write-file.ts, read-file.ts, glob.ts, grep.ts, ls.ts, shell.ts), the display envelope
 * (packages/core/src/utils/tool-result-display-envelope.ts), sub-agent transcripts
 * (packages/core/src/agents/agent-transcript.ts) and docs/users/configuration/settings.md. Qwen Code was not
 * installed or run here; the test fixtures are hand-written from those sources.
 *
 * Where, since v0.4.0:
 *
 *     <runtime>/projects/<project>/chats/<session id>.jsonl
 *     <runtime>/projects/<project>/subagents/<session id>/agent-<id>.jsonl      (background sub-agents)
 *
 * `<runtime>` is `$QWEN_RUNTIME_DIR`, else the `advanced.runtimeOutputDir` setting, else `$QWEN_HOME`, else
 * `~/.qwen` (a leading `~` is the home folder; a relative path is taken from the project folder). `<project>`
 * is the project folder's path with every character that is not a letter or a digit turned into `-`
 * (lower-cased first on Windows), as Claude Code names its project folders. That name is lossy, so a file
 * whose records name another folder (`cwd`) is not taken for this one.
 *
 * Before v0.4.0 (checked at tags v0.0.14 to v0.3.0) Qwen Code wrote Gemini CLI's older format: one JSON object
 * per session, `~/.qwen/tmp/<SHA-256 of the project folder>/chats/session-<time>-<first 8 of the id>.json`,
 * model messages typed `qwen`. Those files are read by Gemini CLI's reader ({@link GeminiSession}).
 *
 * A `.jsonl` file is a log of records, one JSON object per line, each `{ uuid, parentUuid, sessionId,
 * timestamp, type, cwd, version, ... }`:
 *
 * - `type: "user"`: a prompt (`message: { role: "user", parts: [{ text }] }`, the words as typed in
 *   `systemPayload.displayText`); with a `subtype` (notifications, cron prompts, agent messages) or
 *   `provenance: "mod_prompt"` it is not the person typing;
 * - `type: "assistant"`: the model's turn, `message: { role: "model", parts }`, its tool calls as
 *   `{ functionCall: { id, name, args } }` parts;
 * - `type: "tool_result"`: one call's result, `message: { role: "user", parts: [{ functionResponse: { id,
 *   name, response: { output } | { error } } }] }` and `toolCallResult: { callId, status ("success",
 *   "error", "cancelled"), resultDisplay, ... }`. A `resultDisplay` over 8 KB may be stored as
 *   `{ $qwenDisplayEnvelope: 1, enc: "deflate", data: <base64 of raw DEFLATE of its JSON> }`;
 * - `type: "system"`: events (`custom_title` with `systemPayload.customTitle`, compression, rewind, ...).
 *
 * `/rewind` and compression change what the model sees next, not what already ran: every call in the file is
 * read. Records copied into a new session by `/branch` carry `forkedFrom` and ran in the session they came
 * from: they are skipped. Sub-agents' files are the same records (`isSidechain: true`), their results with no
 * `resultDisplay`.
 *
 * The tools that matter here (`replace` and `search_file_content` are older names Qwen Code still accepts):
 *
 * - edits: `write_file` `{ file_path, content }`, `edit` `{ file_path, old_string, new_string, replace_all? }`.
 *   Their `resultDisplay` is `{ fileDiff, fileName, filePath, originalContent, newContent, diffStat }`; line
 *   counts come from the unified diff, else from the arguments; a new file is told by the result
 *   ("Successfully created and wrote to new file:", "Created new file:");
 * - reads: `read_file` `{ file_path }`, `read_many_files` (older) `{ paths }`;
 * - searches: `grep_search`, `glob`, `list_directory`, each `{ path }`;
 * - commands: `run_shell_command` `{ command, directory?, is_background }`. Its `resultDisplay` is
 *   `{ type: "shell_result", exitCode, signal, outcome ("completed", "failed", "cancelled", "timed_out"),
 *   output, directory, ... }`; the model gets `Directory: ...`, `Output (stdout and stderr combined): ...`,
 *   `Execution Error: ...`, `Exit Code: N`, `Signal: ...`, `Process Group PGID: ...` (as `error` when the
 *   command failed), which is read when there is no display (sub-agents).
 *
 * What the file does not say, and so what a Qwen Code recap cannot know:
 * - a command's exit code when neither its display nor its output to the model states one: "unknown";
 * - a call whose result never came (the session ended while it ran): "unknown", with that reason;
 * - calls made from inside the `exec` tool (code mode): their results are recorded without the call, so only
 *   an edit (its display names the file) is kept.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its
 * exit code and test summary. Parsing is pure ({@link QwenSession}); the disk is touched only by
 * {@link findQwenSessions}, {@link isQwenSession}, {@link newestQwenFolders} and {@link loadQwenSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { GeminiSession, geminiProjectHash, geminiResultText, geminiShellEnd, headSessionId, readGeminiInto, unifiedDiffLines } from "./gemini-session.ts";
import { testSignals, testSummary } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";
import { blankJsonComments } from "./setup-write.ts";

/** Why a command's outcome is unknown when Qwen Code kept its result without an exit code. */
export const QWEN_NO_EXIT = "Qwen Code kept the command's result without its exit code";
/** Why a command's outcome is unknown when its result never came. */
export const QWEN_NO_RESULT = "Qwen Code's session file has the call but no result (the session ended while it ran)";
/** Why a command's outcome is unknown when the person stopped it while it ran. */
export const QWEN_STOPPED = "the command was stopped while it ran (cancelled in Qwen Code)";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

const EDIT = new Set(["write_file", "edit", "replace"]);
const READ = new Set(["read_file", "read_many_files"]);
const SEARCH = new Set(["grep_search", "search_file_content", "glob", "list_directory"]);
const RUN = new Set(["run_shell_command"]);
const ENDED = new Set(["success", "error", "cancelled"]);

function time(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Keeps the start and the end of a long output: the exit code and a test summary close it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

/**
 * A tool result's `resultDisplay` as Qwen Code shows it: a display envelope (`$qwenDisplayEnvelope`, raw
 * DEFLATE of the display's JSON, base64) is opened; anything else is returned as it is. A broken envelope
 * is no display (undefined), as Qwen Code treats it.
 */
export function qwenDisplay(value: unknown): unknown {
  const v = obj(value);
  if (v.$qwenDisplayEnvelope === undefined) return value;
  if (v.enc !== "deflate" || typeof v.data !== "string" || v.data.length > 6 * 1024 * 1024) return undefined;
  try {
    return JSON.parse(inflateRawSync(Buffer.from(v.data, "base64"), { maxOutputLength: 8 * 1024 * 1024 }).toString("utf8")) as unknown;
  } catch {
    return undefined;
  }
}

/** One tool call, from its `functionCall` and its `tool_result`. */
interface Call {
  name: string;
  touch?: Touch;
  /** The call came with its arguments (an `exec` code-mode result has none). */
  hasArgs: boolean;
  status?: string;
  at?: number;
  /** The result's text to the model (`output` or `error`), start and end kept. */
  text?: string;
  /** The result carried `response.error`. */
  errored?: boolean;
  display?: unknown;
  hasResult?: boolean;
}

/**
 * Reads a Qwen Code `.jsonl` session record by record. Feed every line to {@link line}, then call
 * {@link finish}.
 */
export class QwenSession {
  readonly session: ParsedSession;
  private readonly calls = new Map<string, Call>();
  private anonymous = 0;
  private cwd: string;

  constructor(
    cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.cwd = cwd;
    this.session = into ?? { id: "", agent: "qwen", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "qwen";
  }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  /** One JSONL line; false when it is not a record. */
  line(text: string): boolean {
    if (!text.trim()) return false;
    let record: unknown;
    try {
      record = JSON.parse(text);
    } catch {
      return false;
    }
    if (!record || typeof record !== "object" || Array.isArray(record)) return false;
    this.record(record as Record<string, unknown>);
    return true;
  }

  record(r: Record<string, unknown>): void {
    // Copied by /branch from the session it came from: it ran there.
    if (r.forkedFrom && typeof r.forkedFrom === "object") return;
    const cwd = str(r.cwd);
    if (cwd && this.session.cwd === undefined) {
      this.session.cwd = cwd;
      this.cwd = cwd;
    }
    const at = time(r.timestamp);
    const message = obj(r.message);
    const parts = Array.isArray(message.parts) ? (message.parts as unknown[]) : [];
    if (r.type === "system") {
      if (r.subtype === "custom_title") this.title(obj(r.systemPayload));
      return;
    }
    if (r.type === "user") {
      this.prompt(r, parts, at);
      return;
    }
    if (r.type === "assistant") {
      this.span(at);
      for (const part of parts) {
        const fc = obj(obj(part).functionCall);
        const name = str(fc.name);
        if (!name) continue;
        const id = str(fc.id) ?? `#${this.anonymous++}`;
        if (this.calls.has(id)) continue;
        this.calls.set(id, { name, hasArgs: true, touch: this.touchFrom(name, obj(fc.args)), at });
      }
      return;
    }
    if (r.type === "tool_result") {
      this.span(at);
      this.result(r, parts, at);
    }
  }

  /** Qwen Code's title for the session: set with /rename, or made by the model (`titleSource: "auto"`). */
  private title(payload: Record<string, unknown>): void {
    const text = str(payload.customTitle);
    if (!this.meta || !text) return;
    this.meta.title = text.trim();
    this.meta.titleKind = payload.titleSource === "auto" ? "ai" : "custom";
  }

  private prompt(r: Record<string, unknown>, parts: unknown[], at: number | undefined): void {
    // Notifications, cron prompts, agent messages, a Mod's prompt, a sub-agent's task: not the person typing.
    if (r.subtype !== undefined || r.provenance === "mod_prompt" || r.isSidechain === true) return;
    const shown = str(obj(r.systemPayload).displayText);
    const words = (shown ?? parts.map((p) => (typeof obj(p).text === "string" ? (obj(p).text as string) : "")).join("")).trim();
    if (words === "") return;
    this.span(at);
    if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
    // A slash command or `?` help is the person acting, not a prompt to show.
    if (this.meta?.wantPrompt && this.meta.prompt === undefined && !/^[/?]/.test(words)) this.meta.prompt = words;
  }

  private result(r: Record<string, unknown>, parts: unknown[], at: number | undefined): void {
    const tcr = obj(r.toolCallResult);
    const responses = parts.map((p) => obj(obj(p).functionResponse)).filter((fr) => Object.keys(fr).length > 0);
    const id = str(tcr.callId) ?? str(responses[0]?.id);
    if (!id) return;
    let call = this.calls.get(id);
    if (!call) {
      // A call made inside `exec` (code mode) is recorded with its result only.
      const name = str(responses[0]?.name) ?? "";
      call = { name, hasArgs: false };
      this.calls.set(id, call);
    }
    if (call.hasResult) return;
    call.hasResult = true;
    if (at !== undefined) call.at = at;
    const errored = responses.some((fr) => obj(fr.response).error !== undefined);
    call.errored = errored;
    call.status = str(tcr.status) ?? (errored ? "error" : "success");
    const text = geminiResultText(parts);
    if (text) call.text = keep(text);
    call.display = qwenDisplay(tcr.resultDisplay);
    if (!call.hasArgs && EDIT.has(call.name)) {
      const file = str(obj(call.display).filePath);
      if (file) call.touch = { tool: call.name, kind: "edit", paths: [path.resolve(this.cwd, file)] };
    }
  }

  /** The touch a call's arguments describe (no outcome yet). */
  private touchFrom(name: string, args: Record<string, unknown>): Touch | undefined {
    const resolve = (p: string) => path.resolve(this.cwd, p);
    if (EDIT.has(name)) {
      const file = str(args.file_path) ?? str(args.path);
      if (!file) return undefined;
      const split = (value: unknown) => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);
      let added: string[];
      let removed: string[];
      let counts: { added: number; removed: number };
      if (name === "write_file") {
        added = split(args.content);
        removed = [];
        counts = { added: added.length, removed: 0 };
      } else {
        const before = typeof args.old_string === "string" ? args.old_string : "";
        const after = typeof args.new_string === "string" ? args.new_string : "";
        counts = textDiffCounts(before, after);
        added = split(after);
        removed = split(before);
      }
      const touch: Touch = { tool: name, kind: "edit", paths: [resolve(file)], ...counts };
      setSignals(touch, added, removed);
      return touch;
    }
    if (name === "read_file") {
      const file = str(args.file_path) ?? str(args.absolute_path) ?? str(args.path);
      return file ? { tool: name, kind: "read", paths: [resolve(file)] } : undefined;
    }
    if (READ.has(name)) {
      const include = (Array.isArray(args.paths) ? args.paths : Array.isArray(args.include) ? args.include : []).map(str).filter((p): p is string => !!p);
      const plain = include.filter((p) => !/[*?[\]{}]/.test(p));
      if (plain.length === include.length && plain.length > 0) return { tool: name, kind: "read", paths: plain.map(resolve) };
      return { tool: name, kind: "search", paths: [this.cwd] };
    }
    if (SEARCH.has(name)) {
      const where = str(args.path) ?? str(args.dir_path) ?? str(args.directory);
      return { tool: name, kind: "search", paths: [where ? resolve(where) : this.cwd] };
    }
    if (RUN.has(name)) {
      const command = str(args.command);
      if (!command) return undefined;
      const background = args.is_background === true || args.is_background === "true";
      return { tool: name, kind: "run", paths: [], command, ...(background ? { background: true } : {}) };
    }
    return undefined;
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const call of this.calls.values()) {
      this.session.toolCalls++;
      this.span(call.at);
      if (call.at !== undefined && (this.session.firstCall === undefined || call.at < this.session.firstCall)) this.session.firstCall = call.at;
      const touch = call.touch;
      if (!touch) continue;
      if (call.at !== undefined) touch.at = call.at;
      const failed = call.status === "error" || call.status === "cancelled";
      if (touch.kind === "edit") {
        // An edit with no result yet (the session ended while it waited) is kept as asked, as the other readers do.
        if (failed) touch.failed = true;
        else if (call.hasResult) this.editResult(touch, call);
      } else if (touch.kind === "read") {
        if (failed) touch.failed = true;
      } else if (touch.kind === "run") {
        this.runEnd(touch, call);
      }
      this.session.touches.push(touch);
    }
    this.calls.clear();
    this.session.cwd ??= this.cwd;
    return this.session;
  }

  /** An edit's line counts from its diff, and whether it made the file. */
  private editResult(touch: Touch, call: Call): void {
    const display = obj(call.display);
    if (typeof display.fileDiff === "string" && display.fileDiffTruncated !== true) {
      const { added, removed } = unifiedDiffLines(display.fileDiff);
      touch.added = added.length;
      touch.removed = removed.length;
      delete touch.signals;
      setSignals(touch, added, removed);
    }
    if (call.text && /\b(?:Successfully created and wrote to new file|Created new file):/.test(call.text)) touch.created = true;
  }

  /** How a `run_shell_command` ended (see the top of this file). */
  private runEnd(touch: Touch, call: Call): void {
    if (touch.background) return;
    if (!call.hasResult) {
      touch.resultUnknown = QWEN_NO_RESULT;
      return;
    }
    const display = obj(call.display);
    if (display.type === "shell_result") {
      const output = keep(typeof display.output === "string" ? display.output : (call.text ?? ""));
      const code = typeof display.exitCode === "number" ? display.exitCode : undefined;
      if (display.outcome === "timed_out") {
        Object.assign(touch, { failed: true, timedOut: true });
        return;
      }
      if (display.outcome === "cancelled") {
        touch.resultUnknown = QWEN_STOPPED;
        return;
      }
      if (code !== undefined) {
        runResult(touch, code === 0 ? output : `Exit code ${code}\n${output}`, code !== 0);
        return;
      }
      if (typeof display.signal === "number") {
        touch.failed = true;
        const verdict = testSummary(output);
        if (verdict) touch.summary = verdict;
        return;
      }
      // It could not start (spawn error), or it ended with nothing to say how.
      if (str(display.error)) touch.notRun = true;
      else touch.resultUnknown = QWEN_NO_EXIT;
      return;
    }
    if (call.status === "cancelled") {
      // Declined by the person before it ran (a run that was stopped has its shell display).
      touch.notRun = true;
      return;
    }
    const text = call.text ?? "";
    const end = text ? geminiShellEnd(text) : undefined;
    if (end && "exit" in end) {
      runResult(touch, end.exit === 0 ? text : `Exit code ${end.exit}\n${text}`, end.exit !== 0);
      return;
    }
    if (end && "timedOut" in end) {
      Object.assign(touch, { failed: true, timedOut: true });
      return;
    }
    if (end && "signal" in end) {
      touch.failed = true;
      return;
    }
    if (/^Command was cancelled by user\b/.test(text.trim())) {
      touch.resultUnknown = QWEN_STOPPED;
      return;
    }
    // A tool error with no shell output: refused by policy or the person, invalid, could not start.
    if (call.status === "error") touch.notRun = true;
    else if (!ENDED.has(call.status ?? "")) touch.resultUnknown = QWEN_NO_RESULT;
    else touch.resultUnknown = QWEN_NO_EXIT;
  }
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** Parses a whole `.jsonl` session held in memory (tests, small files). */
export function parseQwenSession(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new QwenSession(cwd, into, meta);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

type Env = Record<string, string | undefined>;

/** Qwen Code's project folder name: the path with each character that is not a letter or digit as `-` (lower-cased on Windows). */
export function qwenProjectName(dir: string, platform: NodeJS.Platform = process.platform): string {
  return (platform === "win32" ? dir.toLowerCase() : dir).replace(/[^a-zA-Z0-9]/g, "-");
}

/** A path as Qwen Code's `Storage.resolvePath` takes it: `~` is the home folder, a relative path is from `cwd`. */
function resolveQwenPath(value: string, home: string, cwd: string, p: path.PlatformPath): string {
  let out = value;
  if (out === "~" || out.startsWith("~/") || out.startsWith("~\\")) out = p.join(home, ...out.slice(2).split(/[/\\]+/).filter(Boolean));
  return p.isAbsolute(out) ? out : p.resolve(cwd, out);
}

/**
 * Qwen Code's global folder (settings, and runtime data unless moved): `$VIBE_ATLAS_QWEN_DIR` (ours, for tests
 * and unusual installs; also taken from this process's environment when `env` does not name it, so a test run
 * that sets it once never reads the real folder), else `$QWEN_HOME`, else `~/.qwen`.
 */
export function qwenHome(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): string {
  const ours = env.VIBE_ATLAS_QWEN_DIR || process.env.VIBE_ATLAS_QWEN_DIR;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();
  return env.QWEN_HOME ? resolveQwenPath(env.QWEN_HOME, home, cwd, p) : p.join(home, ".qwen");
}

/** `advanced.runtimeOutputDir` from a settings.json (comments allowed, as Qwen Code strips them). */
async function runtimeSetting(file: string): Promise<string | undefined> {
  try {
    const settings = JSON.parse(blankJsonComments((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, ""))) as unknown;
    return str(obj(obj(settings).advanced).runtimeOutputDir);
  } catch {
    return undefined;
  }
}

/**
 * The folders that may hold Qwen Code's sessions for `project`, most likely first: `$QWEN_RUNTIME_DIR`, the
 * `advanced.runtimeOutputDir` setting (the project's `.qwen/settings.json` over the user's), and the global
 * folder ({@link qwenHome}), which also holds the sessions written before a runtime folder was set.
 */
export async function qwenRuntimeDirs(project: string, env: Env = process.env, platform: NodeJS.Platform = process.platform): Promise<string[]> {
  const global = qwenHome(env, platform, project);
  if (env.VIBE_ATLAS_QWEN_DIR || process.env.VIBE_ATLAS_QWEN_DIR) return [global];
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();
  const out: string[] = [];
  if (env.QWEN_RUNTIME_DIR) out.push(resolveQwenPath(env.QWEN_RUNTIME_DIR, home, project, p));
  const setting = (await runtimeSetting(p.join(project, ".qwen", "settings.json"))) ?? (await runtimeSetting(p.join(global, "settings.json")));
  if (setting) out.push(resolveQwenPath(setting, home, project, p));
  out.push(global);
  return [...new Set(out)];
}

const SESSION_FILE = /^[0-9a-fA-F-]{32,36}\.jsonl$/;
const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** The first `"cwd"` a session file names (in its first 64 KB), if any. */
async function headCwd(file: string): Promise<string | undefined> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const m = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(stripBom(buffer.toString("utf8", 0, bytesRead)));
    return m ? (JSON.parse(`"${m[1]}"`) as string) : undefined;
  } catch {
    return undefined;
  } finally {
    await handle?.close();
  }
}

/**
 * Whether a file is a Qwen Code session: a `.jsonl` log whose first records have Qwen Code's shape (a
 * `message` with Gemini-style `parts`, a `tool_result` record, or `systemPayload`), or one of the older
 * Gemini-format files with `qwen` messages. Claude Code's transcripts share `uuid` / `parentUuid` but hold
 * `message.content`, so they are not taken.
 */
export async function isQwenSession(file: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const text = stripBom(buffer.toString("utf8", 0, bytesRead));
    if (/"sessionId"\s*:/.test(text) && /"projectHash"\s*:/.test(text)) return /"type"\s*:\s*"qwen"/.test(text);
    const lines = text.split("\n");
    if (bytesRead === buffer.length) lines.pop();
    let looked = 0;
    for (const line of lines) {
      if (!line.trim()) continue;
      if (++looked > 20) break;
      let r: Record<string, unknown>;
      try {
        r = obj(JSON.parse(line));
      } catch {
        return false;
      }
      if (typeof r.uuid !== "string" || typeof r.sessionId !== "string" || !("parentUuid" in r)) return false;
      if (r.type === "tool_result" || r.systemPayload !== undefined || Array.isArray(obj(r.message).parts)) return true;
      if (obj(r.message).content !== undefined) return false;
    }
    return false;
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** The sub-agents' files of a session: `<project>/subagents/<session id>/agent-*.jsonl`. */
async function subagentFiles(projectDir: string, id: string): Promise<string[]> {
  const folder = path.join(projectDir, "subagents", id);
  const names = await fs.readdir(folder).catch(() => [] as string[]);
  return names.filter((n) => /^agent-.+\.jsonl$/.test(n)).sort().map((n) => path.join(folder, n));
}

/**
 * The Qwen Code sessions recorded for `dirs` (the folder as given and its real path), newest first: the
 * `.jsonl` sessions with their sub-agents' files in `children`, and the older Gemini-format files.
 */
export async function findQwenSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const found = new Map<string, SessionFile>();
  const targets = [...new Set(dirs.map((d) => path.resolve(d)))];
  const cwd = targets[0] ?? path.resolve(".");
  const roots = new Set<string>();
  for (const t of targets) for (const r of await qwenRuntimeDirs(t, env)) roots.add(r);
  for (const root of roots) {
    for (const name of new Set(targets.map((t) => qwenProjectName(t)))) {
      const projectDir = path.join(root, "projects", name);
      const chats = path.join(projectDir, "chats");
      for (const entry of await fs.readdir(chats).catch(() => [] as string[])) {
        if (!SESSION_FILE.test(entry)) continue;
        const file = path.join(chats, entry);
        if (found.has(file)) continue;
        const stat = await fs.stat(file).catch(() => null);
        if (!stat?.isFile()) continue;
        // The folder name is lossy (`a/b-c` and `a-b/c`): a session that names another folder is not this one's.
        const ran = await headCwd(file);
        if (ran !== undefined && !targets.some((t) => samePath(path.resolve(ran), t))) continue;
        const id = entry.slice(0, -".jsonl".length);
        const children = await subagentFiles(projectDir, id);
        found.set(file, { id, file, modified: stat.mtimeMs, agent: "qwen", cwd: ran ?? cwd, ...(children.length > 0 ? { children } : {}) });
      }
    }
    // Before v0.4.0: Gemini CLI's older format under tmp/<SHA-256 of the folder>/chats.
    for (const hash of new Set(targets.map(geminiProjectHash))) {
      const chats = path.join(root, "tmp", hash, "chats");
      for (const entry of await fs.readdir(chats).catch(() => [] as string[])) {
        if (!/^session-.+\.json$/.test(entry)) continue;
        const file = path.join(chats, entry);
        if (found.has(file)) continue;
        const stat = await fs.stat(file).catch(() => null);
        if (!stat?.isFile()) continue;
        const id = (await headSessionId(file)) ?? entry.replace(/^session-/, "").replace(/\.json$/, "");
        found.set(file, { id, file, modified: stat.mtimeMs, agent: "qwen", cwd });
      }
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Qwen Code sessions on this machine (from the `cwd` their records name), newest first. */
export async function newestQwenFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const root = qwenHome(env);
  const roots = env.QWEN_RUNTIME_DIR && !(env.VIBE_ATLAS_QWEN_DIR || process.env.VIBE_ATLAS_QWEN_DIR) ? [path.resolve(env.QWEN_RUNTIME_DIR), root] : [root];
  // Every session file, not the newest of each project folder: two folders can share a name (`a/b-c`, `a-b/c`).
  const files: { file: string; modified: number }[] = [];
  for (const r of new Set(roots)) {
    const projects = path.join(r, "projects");
    for (const name of await fs.readdir(projects).catch(() => [] as string[])) {
      const chats = path.join(projects, name, "chats");
      for (const f of await fs.readdir(chats).catch(() => [] as string[])) {
        if (!SESSION_FILE.test(f)) continue;
        const stat = await fs.stat(path.join(chats, f)).catch(() => null);
        if (stat?.isFile()) files.push({ file: path.join(chats, f), modified: stat.mtimeMs });
      }
    }
  }
  const out: { dir: string; modified: number }[] = [];
  const seen = new Set<string>();
  for (const n of files.sort((a, b) => b.modified - a.modified).slice(0, max * 4)) {
    if (out.length >= max) break;
    const dir = await headCwd(n.file);
    if (dir && !seen.has(dir)) {
      seen.add(dir);
      out.push({ dir, modified: n.modified });
    }
  }
  return out;
}

/** Reads a Qwen Code session (and its sub-agents' files), or an older Gemini-format one. */
export async function loadQwenSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const cwd = session.cwd ?? fallbackCwd;
  if (/\.json$/i.test(session.file)) {
    const old = new GeminiSession(cwd, undefined, meta, "qwen");
    await readGeminiInto(old, session.file);
    const parsed = old.finish();
    parsed.id = session.id;
    return parsed;
  }
  const main = new QwenSession(cwd, undefined, meta);
  await forEachLine(session.file, (line) => void main.line(line));
  const parsed = main.finish();
  parsed.id = session.id;
  const children = session.children ?? (await subagentFiles(path.dirname(path.dirname(session.file)), path.basename(session.file, ".jsonl")));
  for (const child of children) {
    const before = parsed.toolCalls;
    // Sub-agents' prompts are not the session's: no meta from them.
    const sub = new QwenSession(parsed.cwd ?? cwd, parsed);
    await forEachLine(child, (line) => void sub.line(line));
    sub.finish();
    if (parsed.toolCalls > before) parsed.subagents++;
  }
  return parsed;
}
