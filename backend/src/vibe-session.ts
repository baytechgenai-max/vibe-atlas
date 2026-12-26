/**
 * Mistral Vibe sessions for `recap`: what a Mistral Vibe session touched, read from its session log.
 *
 * Mistral Vibe (github.com/mistralai/mistral-vibe, Mistral AI's open-source coding agent, the `vibe` CLI). Read at
 * tag v3.2.7 (commit c3b1461b22133d2b6154b2ad0c54ca74c6c6320b, 2026-12-18): vibe/utils/vibe_home.py,
 * vibe/core/paths/_vibe_home.py, vibe/core/config/models.py (SessionLoggingConfig, MCPStdio / MCPServer),
 * vibe/core/config/vibe_schema.py, vibe/core/config/layers/user.py and project.py, vibe/core/config/mcp_servers.py,
 * vibe/core/session/session_loader.py, session_index.py, session_interop.py, vibe/core/types.py (LLMMessage, ToolCall,
 * PersistedToolResult, SessionMetadata, ManualShellContext), vibe/core/utils/tags.py, the built-in tools under
 * vibe/core/tools/builtins/ (edit.py, write_file.py, read_file.py, grep.py, bash.py, experimental_bash.py, task.py),
 * docs/adr/0006-local-sessions.md and a generated fixture of the released format in tests/stubs/historical_session.py.
 * Mistral Vibe was not installed or run here; the test fixtures are hand-written from those sources.
 *
 * Where (legacy session logging, the default in v3.2.7):
 *
 *     <VIBE_HOME>/config.toml                                             (user config; [[mcp_servers]] lives here)
 *     <VIBE_HOME>/logs/session/session_<YYYYMMDD_HHMMSS>_<id's first 8>/  (one folder per session)
 *         meta.json                                                       (session_id, title, times, working folder...)
 *         messages.jsonl                                                  (one LLMMessage JSON per line)
 *
 * `<VIBE_HOME>` is `$VIBE_HOME` (a leading `~` expanded, a relative path resolved from where Vibe runs), else `~/.vibe`.
 * `session_logging.save_dir` in `<VIBE_HOME>/config.toml` replaces `<VIBE_HOME>/logs/session` when set, and
 * `session_logging.session_prefix` (default `session`) replaces the folder prefix. `meta.json` holds `session_id`,
 * `parent_session_id`, `title`, `title_source` (`manual` after a rename, else `auto`), `start_time` / `end_time`
 * (ISO 8601; Vibe writes them without a zone, which is then local time), `origin_directory` and
 * `environment.working_directory` (a moved session keeps both, so it is found from either), and `total_messages`.
 *
 * `messages.jsonl`: one `LLMMessage` per line, in order: `role` is `system`, `user`, `assistant` or `tool`.
 *
 * - `assistant` messages carry `tool_calls` (`[{ id, type: "function", function: { name, arguments } }]`, `arguments`
 *   a JSON string);
 * - `tool` messages answer one call by `tool_call_id` (and `name`). `content` is the text the model saw: a tool error
 *   arrives wrapped in `<tool_error>...</tool_error>`, a user cancellation or skip in `<user_cancellation>...</user_cancellation>`
 *   (vibe/core/utils/tags.py adds or strips the first known tag), a success plain. `tool_result` holds the structured
 *   result (`{ output: {...}, duration, cancelled, presentation? }`); older logs keep only `content`;
 * - `user` messages hold the person's prompt in `content` (text; `input_text` and `user_display_content` are copies for
 *   the UI); `injected` messages are the CLI's own notes, not prompts;
 * - no message carries a time (the whole session's span is `start_time` to `end_time` in `meta.json`), so the touches
 *   are in order with no per-call time (`untimed`).
 *
 * The tools that matter here (names are the class names in snake_case, `BaseTool.get_name`):
 *
 * - edits: `edit` `{ file_path, old_string, new_string, replace_all }` and `write_file` `{ file_path, content }`. Line
 *   counts come from the arguments (`old_string` to `new_string`, common start and end lines set aside; for `write_file`
 *   the lines written; a `replace_all` edit's other occurrences are not recorded, so one occurrence is counted). Whether
 *   a write made a new file is not recorded, so it is not marked created. A result tagged `<tool_error>` or
 *   `<user_cancellation>` changed nothing;
 * - reads: `read_file` `{ file_path }`;
 * - searches: `grep` `{ pattern, path }` (`path` defaults to `.`, from the session's folder);
 * - commands: `bash` `{ command, timeout? }` (the managed shell adds `background`, `timeout_seconds`). Its result
 *   `output` is `CapturedShellResult` (`{ command, shell, exit_code, stdout, stderr }`; `exit_code` is the code, 0 or not)
 *   or `ExperimentalBashResult` (`{ command, session_id, status: "running" | "completed" | "killed" | "timed_out" |
 *   "orphaned", exit_code: number | null, background, output }`). A background start has no verdict at the call. An error
 *   tag with no exit code, or a status of `killed` / `timed_out`, is failed (timed out / unknown as the text says); a
 *   cancelled call is unknown; a skipped one never ran; a call whose result never came (the session ended while it ran)
 *   is unknown;
 * - `task` `{ task, agent }` runs a sub-agent whose own work Vibe does not keep in this log: counted as a call, not as
 *   touched files; `todo`, `skill`, `web_fetch`, `web_search`, `ask_user_question` and MCP tools are counted only.
 *
 * Not read: the experimental unified runtime's journals (`logs/session/unified/<id>/journal/*.jsonl`, off by default in
 * v3.2.7 behind the `vibe_cli_target_runtime_migration` experiment) and a project's `.vibe/config.toml` unless it is
 * the user's config; Vibe 1.x single-JSON sessions.
 *
 * Parsing is pure ({@link VibeSession}); the disk is touched only by {@link findVibeSessions}, {@link isVibeSession},
 * {@link newestVibeFolders} and {@link loadVibeSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { testSignals } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a command's outcome is unknown when Mistral Vibe cancelled it before it finished. */
export const VIBE_CANCELLED = "Mistral Vibe cancelled the command before it finished";
/** Why a command's outcome is unknown when its result is missing. */
export const VIBE_NO_RESULT = "Mistral Vibe's session log has the call but no result (the session ended while it ran)";
/** Why the touches carry no per-call times (the log has none; the session's span is in meta.json). */
export const VIBE_UNTIMED = "Mistral Vibe's session log has no per-message times.";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

const EDIT = new Set(["edit", "write_file"]);
const READ = new Set(["read_file"]);
const SEARCH = new Set(["grep"]);
const RUN = new Set(["bash"]);

/** Keeps the start and the end of a long output: a test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

/** The known tags Vibe wraps a tool result's text in (`TaggedText.from_string`): the tag and the text inside. */
export function vibeTagged(text: string): { tag: string; text: string } {
  let tag = "";
  const out = text.replace(/<(user_cancellation|tool_error|vibe_stop_event|vibe_warning)>([\s\S]*?)<\/\1>/g, (_m, name: string, inner: string) => {
    if (!tag) tag = name;
    return inner;
  });
  return { tag, text: out };
}

/** A text's lines as an editor counts them: "" has none, a final newline ends the last line. */
function linesOf(text: string): string[] {
  if (text === "") return [];
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** One tool call, from its `tool_calls` entry and the `tool` message that answered it. */
interface Call {
  name: string;
  touch?: Touch;
  /** The `tool_result` object, when the message carried one. */
  result?: Record<string, unknown>;
  /** The message's text with Vibe's tag taken off. */
  content?: string;
  /** The tag Vibe wrapped the text in: `tool_error`, `user_cancellation`, or "" for a success. */
  tag?: string;
  cancelled?: boolean;
}

/**
 * Reads a Mistral Vibe `messages.jsonl` line by line. Feed every line to {@link line}, then call {@link finish}.
 */
export class VibeSession {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly pending = new Map<string, Call>();

  constructor(
    private readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.session = into ?? { id: "", agent: "vibe", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "vibe";
  }

  /** One JSONL line; false when it is not a message. */
  line(text: string): boolean {
    if (!text.trim()) return false;
    let record: unknown;
    try {
      record = JSON.parse(text);
    } catch {
      return false;
    }
    const r = obj(record);
    const role = r.role;
    if (role === "system") return true;
    if (role === "user") {
      if (r.injected === true) return true;
      const words = typeof r.content === "string" ? r.content.trim() : "";
      if (words !== "" && this.meta?.wantPrompt && this.meta.prompt === undefined && !words.startsWith("/")) this.meta.prompt = words;
      return true;
    }
    if (role === "assistant") {
      const calls = Array.isArray(r.tool_calls) ? r.tool_calls : [];
      for (const raw of calls) {
        const tc = obj(raw);
        const fn = obj(tc.function);
        const name = str(fn.name);
        if (!name) continue;
        let args: Record<string, unknown> = {};
        if (typeof fn.arguments === "string" && fn.arguments.trim() !== "") {
          try {
            args = obj(JSON.parse(fn.arguments));
          } catch {
            args = {};
          }
        }
        const call: Call = { name, touch: this.touchFrom(name, args) };
        this.calls.push(call);
        const id = str(tc.id);
        if (id) this.pending.set(id, call);
      }
      return true;
    }
    if (role === "tool") {
      const id = str(r.tool_call_id);
      const call = id ? this.pending.get(id) : undefined;
      if (!call || !id) return true;
      this.pending.delete(id);
      const content = typeof r.content === "string" ? r.content : "";
      const tagged = vibeTagged(content);
      const result = r.tool_result && typeof r.tool_result === "object" && !Array.isArray(r.tool_result) ? obj(r.tool_result) : undefined;
      call.content = tagged.text;
      call.tag = tagged.tag;
      call.result = result;
      call.cancelled = result?.cancelled === true || tagged.tag === "user_cancellation";
      return true;
    }
    return false;
  }

  private resolve(p: string): string {
    if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) return path.join(os.homedir(), p.slice(2));
    return path.resolve(this.cwd, p);
  }

  /** The touch a call's arguments describe (no outcome yet). */
  private touchFrom(name: string, args: Record<string, unknown>): Touch | undefined {
    if (EDIT.has(name)) {
      const file = str(args.file_path) ?? str(args.path);
      if (!file) return undefined;
      let touch: Touch;
      if (name === "write_file") {
        const added = linesOf(typeof args.content === "string" ? args.content : "");
        touch = { tool: name, kind: "edit", paths: [this.resolve(file)], added: added.length, removed: 0 };
        setSignals(touch, added, []);
      } else {
        const before = typeof args.old_string === "string" ? args.old_string : "";
        const after = typeof args.new_string === "string" ? args.new_string : "";
        const counts = textDiffCounts(before, after);
        touch = { tool: name, kind: "edit", paths: [this.resolve(file)], ...counts };
        setSignals(touch, linesOf(after), linesOf(before));
      }
      return touch;
    }
    if (READ.has(name)) {
      const file = str(args.file_path) ?? str(args.path);
      return file ? { tool: name, kind: "read", paths: [this.resolve(file)] } : undefined;
    }
    if (SEARCH.has(name)) {
      const where = str(args.path) ?? ".";
      return { tool: name, kind: "search", paths: [this.resolve(where)] };
    }
    if (RUN.has(name)) {
      const command = str(args.command);
      if (!command) return undefined;
      const background = args.background === true;
      return { tool: name, kind: "run", paths: [], command, ...(background ? { background: true } : {}) };
    }
    return undefined;
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const call of this.calls) {
      this.session.toolCalls++;
      const touch = call.touch;
      if (!touch) continue;
      const result = call.result;
      const out = obj(result?.output);
      if (touch.kind === "run" && (touch.background === true || out.background === true)) touch.background = true;
      const errored = call.tag === "tool_error";
      const cancelled = call.cancelled === true || call.tag === "user_cancellation";
      if (touch.kind === "edit" || touch.kind === "read") {
        if (errored || cancelled) touch.failed = true;
        if (touch.kind === "edit" && !errored && !cancelled && result) this.editResult(touch, out);
      } else if (touch.kind === "run") {
        this.runEnd(touch, call, out, errored, cancelled);
      }
      this.session.touches.push(touch);
    }
    this.calls.length = 0;
    this.pending.clear();
    this.session.cwd ??= this.cwd;
    if (this.session.touches.length > 0) this.session.untimed = VIBE_UNTIMED;
    return this.session;
  }

  /** An edit's counts, from the result's own old and new text when it carries them (else the arguments stand). */
  private editResult(touch: Touch, out: Record<string, unknown>): void {
    if (touch.tool !== "edit") return;
    const before = typeof out.old_string === "string" ? out.old_string : undefined;
    const after = typeof out.new_string === "string" ? out.new_string : undefined;
    if (before === undefined || after === undefined) return;
    const counts = textDiffCounts(before, after);
    touch.added = counts.added;
    touch.removed = counts.removed;
    delete touch.signals;
    setSignals(touch, linesOf(after), linesOf(before));
  }

  /** How a `bash` call ended (see the top of this file). */
  private runEnd(touch: Touch, call: Call, out: Record<string, unknown>, errored: boolean, cancelled: boolean): void {
    if (!call.result && call.tag === undefined) {
      touch.resultUnknown = VIBE_NO_RESULT;
      return;
    }
    if (touch.background) return;
    const text = keep(call.content ?? "");
    const status = str(out.status);
    const exit = typeof out.exit_code === "number" && Number.isFinite(out.exit_code) ? out.exit_code : undefined;
    if (exit !== undefined) {
      if (exit === 0) runResult(touch, text, errored || cancelled);
      else runResult(touch, `Exit code ${exit}\n${text}`, true);
      touch.exit = exit;
      return;
    }
    if (cancelled) {
      if (/skip/i.test(text)) touch.notRun = true;
      else touch.resultUnknown = VIBE_CANCELLED;
      return;
    }
    if (status === "timed_out") {
      touch.failed = true;
      touch.timedOut = true;
      return;
    }
    if (status === "killed") {
      touch.failed = true;
      return;
    }
    if (errored) {
      runResult(touch, text, true);
      return;
    }
    if (status === "running" || status === "orphaned") {
      touch.resultUnknown = VIBE_CANCELLED;
      return;
    }
    runResult(touch, text, false);
  }
}

/** Parses a whole `messages.jsonl` held in memory (tests, small files). */
export function parseVibeSession(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new VibeSession(cwd, into, meta);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

type Env = Record<string, string | undefined>;

/** Expands a leading `~` against `home` and resolves a relative path from `cwd` (as Python's `Path.expanduser / resolve`). */
function expandPath(p: typeof path.posix, value: string, home: string, cwd: string): string {
  const expanded = value === "~" ? home : value.startsWith("~/") || value.startsWith("~\\") ? p.join(home, ...value.slice(2).split(/[/\\]+/).filter(Boolean)) : value;
  return p.isAbsolute(expanded) ? expanded : p.resolve(cwd, expanded);
}

/** Mistral Vibe's home folder (`get_vibe_home`): `$VIBE_HOME` (a leading `~` expanded, relative from `cwd`), else `~/.vibe`. */
export function vibeHomeDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): string {
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();
  return env.VIBE_HOME ? expandPath(p, env.VIBE_HOME, home, cwd) : p.join(home, ".vibe");
}

/** `session_logging.save_dir` and `session_prefix` from a user `config.toml`, if it sets them (a light scan; errors read as unset). */
async function sessionLoggingConfig(configFile: string): Promise<{ saveDir?: string; prefix?: string }> {
  let text: string;
  try {
    text = await fs.readFile(configFile, "utf8");
  } catch {
    return {};
  }
  const out: { saveDir?: string; prefix?: string } = {};
  let section = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("[")) {
      const m = /^\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/.exec(line);
      section = m ? m[1]!.replace(/^["']|["']$/g, "") : "";
      continue;
    }
    if (section !== "session_logging") continue;
    const m = /^(save_dir|session_prefix)\s*=\s*(.+)$/.exec(line);
    if (!m) continue;
    const v = m[2]!.trim();
    const basic = /^"((?:[^"\\]|\\.)*)"/.exec(v);
    const literal = /^'([^']*)'/.exec(v);
    let value: string | undefined;
    if (literal) value = literal[1];
    else if (basic) {
      try {
        value = JSON.parse(`"${basic[1]}"`) as string;
      } catch {
        value = basic[1];
      }
    }
    if (value !== undefined && value !== "") {
      if (m[1] === "save_dir") out.saveDir = value;
      else out.prefix = value;
    }
  }
  return out;
}

/**
 * The folder Mistral Vibe writes sessions to: `$VIBE_ATLAS_VIBE_DIR` (ours, for tests and unusual installs; also taken
 * from this process's environment when `env` does not name it, so a test run that sets it once never reads the real
 * `~/.vibe`), else `session_logging.save_dir` from `<VIBE_HOME>/config.toml`, else `<VIBE_HOME>/logs/session`.
 */
export async function vibeSaveDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): Promise<string> {
  const ours = env.VIBE_ATLAS_VIBE_DIR || process.env.VIBE_ATLAS_VIBE_DIR;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();
  const vibeHome = vibeHomeDir(env, platform, cwd);
  const logging = await sessionLoggingConfig(p.join(vibeHome, "config.toml"));
  if (logging.saveDir) return expandPath(p, logging.saveDir, home, cwd);
  return p.join(vibeHome, "logs", "session");
}

async function sessionPrefix(env: Env, platform: NodeJS.Platform, cwd: string): Promise<string> {
  const p = platform === "win32" ? path.win32 : path.posix;
  const vibeHome = vibeHomeDir(env, platform, cwd);
  return (await sessionLoggingConfig(p.join(vibeHome, "config.toml"))).prefix ?? "session";
}

/** A session folder's `meta.json`, or nothing when it is missing or not a JSON object. */
async function readMeta(sessionDir: string): Promise<Record<string, unknown> | undefined> {
  try {
    const data: unknown = JSON.parse(stripBom(await fs.readFile(path.join(sessionDir, "meta.json"), "utf8")));
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** The working folder(s) a session's `meta.json` names: where it is now, and where it started when it moved. */
function metaFolders(meta: Record<string, unknown>): string[] {
  const env = obj(meta.environment);
  return [str(env.working_directory), str(meta.origin_directory)].filter((v): v is string => v !== undefined);
}

/** Whether a legacy session folder holds messages (an empty log is valid only when meta says total_messages is 0). */
async function hasMessages(file: string, meta: Record<string, unknown>): Promise<boolean> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) return false;
  if (stat.size > 0) return true;
  return meta.total_messages === 0;
}

/** One session folder as a {@link SessionFile}, when its meta and messages are there. */
async function sessionAt(sessionDir: string, id: string, meta: Record<string, unknown>, cwd: string): Promise<SessionFile | undefined> {
  const file = path.join(sessionDir, "messages.jsonl");
  if (!(await hasMessages(file, meta))) return undefined;
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) return undefined;
  return { id: str(meta.session_id) ?? id, file, modified: stat.mtimeMs, agent: "vibe", cwd };
}

async function sameFolder(a: string, b: string): Promise<boolean> {
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  if (ra === rb) return true;
  const [fa, fb] = await Promise.all([fs.realpath(ra).catch(() => ra), fs.realpath(rb).catch(() => rb)]);
  return fa === fb;
}

/** The Mistral Vibe sessions recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findVibeSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const saveDir = await vibeSaveDir(env);
  const prefix = await sessionPrefix(env, process.platform, process.cwd());
  const wanted = [...new Set(dirs.map((d) => path.resolve(d)))];
  const found = new Map<string, SessionFile>();
  for (const entry of await fs.readdir(saveDir).catch(() => [] as string[])) {
    if (!entry.startsWith(`${prefix}_`)) continue;
    const dir = path.join(saveDir, entry);
    const stat = await fs.stat(dir).catch(() => null);
    if (!stat?.isDirectory()) continue;
    const meta = await readMeta(dir);
    if (!meta) continue;
    let matched: string | undefined;
    for (const folder of metaFolders(meta)) {
      for (const want of wanted) {
        if (await sameFolder(folder, want)) {
          matched = want;
          break;
        }
      }
      if (matched) break;
    }
    if (!matched) continue;
    const session = await sessionAt(dir, entry, meta, matched);
    if (session && !found.has(session.file)) found.set(session.file, session);
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/**
 * Whether a file is a Mistral Vibe `messages.jsonl`: its first line is an `LLMMessage` (a top-level `role` of user,
 * assistant, tool or system, no Claude Code `type`, and one of Vibe's own keys).
 */
export async function isVibeSession(file: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const first = stripBom(buffer.toString("utf8", 0, bytesRead)).split("\n").find((l) => l.trim() !== "");
    if (!first) return false;
    let r: Record<string, unknown>;
    try {
      r = obj(JSON.parse(first));
    } catch {
      return false;
    }
    if (typeof r.role !== "string" || !["system", "user", "assistant", "tool"].includes(r.role)) return false;
    if (typeof r.type === "string") return false;
    return ["message_id", "tool_calls", "tool_result", "reasoning_content", "reasoning_payloads", "user_display_content", "input_text", "resources", "injected", "context_boundary", "manual_shell", "tool_call_id"].some((k) => k in r);
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** The folders of the newest Mistral Vibe sessions on this machine, newest first. */
export async function newestVibeFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const saveDir = await vibeSaveDir(env);
  const prefix = await sessionPrefix(env, process.platform, process.cwd());
  const newest = new Map<string, number>();
  for (const entry of await fs.readdir(saveDir).catch(() => [] as string[])) {
    if (!entry.startsWith(`${prefix}_`)) continue;
    const dir = path.join(saveDir, entry);
    const meta = await readMeta(dir);
    if (!meta) continue;
    const folders = metaFolders(meta);
    if (folders.length === 0) continue;
    const stat = await fs.stat(path.join(dir, "messages.jsonl")).catch(() => null);
    if (!stat?.isFile()) continue;
    const folder = folders[0]!;
    const prev = newest.get(folder) ?? 0;
    if (stat.mtimeMs > prev) newest.set(folder, stat.mtimeMs);
  }
  return [...newest.entries()]
    .map(([dir, modified]) => ({ dir, modified }))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, max);
}

function isoTime(value: unknown): number | undefined {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Reads a Mistral Vibe session: its `messages.jsonl` and the `meta.json` beside it. */
export async function loadVibeSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const sessionDir = path.dirname(session.file);
  const metadata = (await readMeta(sessionDir)) ?? {};
  const cwd = session.cwd ?? metaFolders(metadata)[0] ?? fallbackCwd;
  const parser = new VibeSession(cwd, undefined, meta);
  await forEachLine(session.file, (line) => void parser.line(line));
  const parsed = parser.finish();
  parsed.id = str(metadata.session_id) ?? session.id;
  parsed.cwd = cwd;
  const start = isoTime(metadata.start_time);
  const end = isoTime(metadata.end_time);
  if (start !== undefined) parsed.start = start;
  if (end !== undefined) parsed.end = end;
  else if (session.modified > 0 && (parsed.end === undefined || session.modified > parsed.end)) parsed.end = session.modified;
  const title = str(metadata.title);
  if (meta && title) {
    meta.title = title.trim();
    meta.titleKind = metadata.title_source === "manual" ? "custom" : "ai";
  }
  return parsed;
}
