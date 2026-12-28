/**
 * pi sessions for `recap`: what a pi coding-agent session touched, read from its JSONL session file.
 *
 * pi (github.com/earendil-works/pi, the open-source terminal coding agent `pi`, formerly `@mariozechner/pi-coding-agent`)
 * was read at tag v1.11.0 (commit 968e93846beaa5c881d32ed95dd8b7be072e323f, 2026-12-21, the newest release tag on
 * 2026-12-22): packages/coding-agent/docs/{sessions,session-format,message-types,configuration,environment-variables}.md,
 * src/config.ts, src/core/session-manager.ts, src/core/settings-manager.ts, src/main.ts, the tools
 * (src/core/tools/{bash,powershell,edit,edit-diff,write,read,grep,find,ls}.ts) and the MCP config
 * (src/extensions/mcp/{config,cli,runtime}.ts). pi was not installed or run here; the test fixtures are hand-written
 * from those sources.
 *
 * Where:
 *
 *     <agent dir>/sessions/--<encoded cwd>--/<timestamp>_<session id>.jsonl
 *
 * `<agent dir>` is `$PI_CODING_AGENT_DIR` (a leading `~` is the home folder; a relative one is from the folder pi
 * starts in), else `~/.pi/agent` (docs/configuration.md; `getAgentDir`, src/config.ts). `<encoded cwd>` is the working
 * folder with its leading `/` or `\` removed and `/`, `\` and `:` turned into `-` (`getDefaultSessionDirPath`,
 * session-manager.ts). The file name's timestamp is the header time with `:` and `.` turned into `-`.
 *
 * A custom folder, when one is set, holds the session files directly (no encoded sub-folder), and pi only takes the
 * files whose header `cwd` is the folder looked for (`SessionManager.list`, `sessionCwdMatches`). In order:
 * `--session-dir` (a CLI flag, unknown here), `$PI_CODING_AGENT_SESSION_DIR` (leading `~` expanded, a relative path
 * from the working folder), the `sessionDir` setting (the project's `.pi/settings.json` over the agent directory's
 * `settings.json`; a relative path from the working folder; docs/settings.md; `getSessionDir`, settings-manager.ts),
 * else the default folder above. `--no-session` runs write nothing.
 *
 * A session file is JSONL. Its first line is the header
 * `{ type: "session", version, id, timestamp (ISO), cwd, parentSession? }` (version 1 files have no `version` and a
 * linear list). Every other line is an entry with `id`, `parentId` (a tree: `/tree` branches in place), `timestamp`
 * (ISO) and `type`:
 *
 * - `message`: `message` is an agent message: `role` `"system"` (the prompt and tools; not read), `"user"` (the
 *   person's prompt: `content` a string or `[{ type: "text", text }]`), `"assistant"` (`content` blocks: `text`,
 *   `thinking` and `toolCall { id, name, arguments }`), `"toolResult"` (`toolCallId`, `toolName`, `content` text and
 *   image blocks, `details`, `isError`) or `"bashExecution"` (a direct shell command the person ran: `command`,
 *   `output`, `exitCode`, `cancelled`; not an LLM tool result). Timestamps of messages are Unix ms.
 * - `session_info`: `{ name }` (set by `/name`, `--name` or the SDK) — the session's own title.
 * - `model_change`, `thinking_level_change`, `usage`, `compaction`, `context_edit`, `branch_summary`, `custom`,
 *   `custom_message`, `label`: state, not read.
 *
 * `/fork` writes a new session file whose header names the source in `parentSession` and copies its entries verbatim
 * (same ids, same times) before the fork's own (`SessionManager.forkFrom`). {@link loadPiSession} reads the parent's
 * entry ids and skips the copies, so the work they did is counted in the session where it ran (as Kimi CLI's `/fork`
 * copies are). In-place `/tree` branches did run: every entry in the file counts, in file order.
 *
 * The tools:
 *
 * - edits: `edit` `{ path, edits: [{ oldText, newText }] }` (older calls sent `oldText` / `newText` at the top, or
 *   `edits` as a JSON string or one object: `prepareEditArguments`). Its result's `details` is `{ diff, patch }`: `patch`
 *   is a standard unified diff, and the added and removed lines are taken from it; else they are lined up from the
 *   arguments (`textDiffCounts`). An error result is a failed edit (nothing changed). `edit` never creates the file.
 * - `write` `{ path, content }`: lines added are the content's lines. Its result (`Successfully wrote to <path>`) does
 *   not say whether the file existed, so a write is not marked new.
 * - reads: `read` `{ path, offset?, limit? }`; searches: `grep { pattern, path?, glob?, ... }`, `find { pattern,
 *   path?, limit? }`, `ls { path?, limit? }` (default the session's folder).
 * - commands: `bash` `{ command, timeout? }` and `powershell { command, timeout? }`. The result is the output, then
 *   `\n\n` and pi's status line (`appendStatus`, bash.ts): exit code 0 has none; a failure ends `Command exited with
 *   code N` (an error result); `Command timed out after Ns` (with the shell's own exit code in the sentence when the
 *   shell exited but background processes kept writing), `Command aborted` (the person stopped it) and `Command
 *   terminated without an exit code` (killed by a signal) are error results too. Any other error result (bad
 *   arguments, an extension's permission gate) never ran.
 * - `codemode`: a script's calls to MCP tools are recorded on the script's result as `nestedCalls` (`name`,
 *   `arguments`, `status`, no results); they are not read.
 *
 * What the record does not have: whether `write` made a new file; the exit code of a timed-out command (the error
 * names it only when the shell exited and background processes kept writing); the edits a `codemode` script's nested
 * MCP calls made; the files run in a `/tree` branch that was left (they did run, and are counted).
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its test
 * summary. Parsing is pure ({@link PiSession}); the disk is touched only by {@link findPiSessions},
 * {@link isPiSession}, {@link newestPiFolders} and {@link loadPiSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { unifiedDiffLines } from "./gemini-session.ts";
import { testSignals } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta, trimEndWhitespace } from "./session-recap.ts";

/** Why a command's outcome is unknown when its result never came. */
export const PI_NO_RESULT = "pi's session file has the call but no result (the session ended while it ran)";
/** Why a command's outcome is unknown when the person stopped it while it ran. */
export const PI_ABORTED = "the command was stopped while it ran (aborted in pi)";
/** Why a command's outcome is unknown when pi's shell ended without an exit code (killed by a signal). */
export const PI_NO_EXIT = "pi's shell ended without an exit code (the command was killed by a signal)";
/** The same three for Janus, which runs the pi engine (v0.3.2 ships pi 1.6.1) under its own name. */
export const JANUS_NO_RESULT = "Janus's session file has the call but no result (the session ended while it ran)";
export const JANUS_ABORTED = "the command was stopped while it ran (aborted in Janus)";
export const JANUS_NO_EXIT = "Janus's shell ended without an exit code (the command was killed by a signal)";

type Env = Record<string, string | undefined>;

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const finite = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

const EDIT = new Set(["edit", "write"]);
const READ = new Set(["read"]);
const SEARCH = new Set(["grep", "find", "ls"]);
const RUN = new Set(["bash", "powershell"]);

/** Keeps the start and the end of a long output: the status line and a test summary close it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

const split = (value: unknown): string[] => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** The words of a user message's content (a string, or text blocks). */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  return arr(content)
    .map(obj)
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("\n");
}

/** The edits an `edit` call asked for: `edits` as an array, a JSON string or one object, plus legacy top-level oldText / newText. */
export function piEdits(args: Record<string, unknown>): { oldText: string; newText: string }[] {
  let raw = args.edits;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = undefined;
    }
  }
  const list = raw && typeof raw === "object" && !Array.isArray(raw) ? [raw] : arr(raw);
  const out: { oldText: string; newText: string }[] = [];
  for (const e of list) {
    const r = obj(e);
    if (typeof r.oldText === "string" && typeof r.newText === "string") out.push({ oldText: r.oldText, newText: r.newText });
  }
  if (typeof args.oldText === "string" && typeof args.newText === "string") out.push({ oldText: args.oldText, newText: args.newText });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Reading one session

interface Result {
  text: string;
  details: Record<string, unknown>;
  isError: boolean;
  at?: number;
}

interface Call {
  id: string;
  name: string;
  args: Record<string, unknown>;
  at?: number;
  result?: Result;
}

interface ShellRun {
  command: string;
  output: string;
  exitCode?: number;
  cancelled: boolean;
  at?: number;
}

export interface PiOptions {
  /** Entry ids already in the session this one was forked from (`parentSession`, `SessionManager.forkFrom`): their work ran there. */
  skipIds?: ReadonlySet<string>;
  /** "janus" when reading a Janus session: the same pi engine format (Janus v0.3.2 ships pi 1.6.1), own app name and wording. */
  agent?: "pi" | "janus";
}

function time(entry: Record<string, unknown>, message?: Record<string, unknown>): number | undefined {
  const ms = validTime(finite(message?.timestamp));
  if (ms !== undefined) return ms;
  const iso = str(entry.timestamp);
  if (!iso) return undefined;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Reads a pi session file line by line. Feed every line to {@link line}, then call {@link finish}.
 */
export class PiSession {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly byId = new Map<string, Call>();
  /** In file order: tool calls and the person's direct shell commands. */
  private readonly order: { call?: Call; shell?: ShellRun }[] = [];
  private title: string | undefined;

  constructor(
    private readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
    private readonly options: PiOptions = {},
  ) {
    this.session = into ?? { id: "", agent: "pi", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = this.options.agent ?? "pi";
    this.session.cwd ??= cwd;
  }

  /** The app's wording for an outcome the session file does not record. */
  private get noResult(): string { return this.options.agent === "janus" ? JANUS_NO_RESULT : PI_NO_RESULT; }
  private get aborted(): string { return this.options.agent === "janus" ? JANUS_ABORTED : PI_ABORTED; }
  private get noExit(): string { return this.options.agent === "janus" ? JANUS_NO_EXIT : PI_NO_EXIT; }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  /** One JSONL line; false when it is not a session record. */
  line(text: string): boolean {
    if (!text.trim()) return false;
    let record: unknown;
    try {
      record = JSON.parse(text);
    } catch {
      return false;
    }
    const entry = obj(record);
    if (typeof entry.type !== "string") return false;
    // The header: cwd and id are read by the loader.
    if (entry.type === "session") return false;
    const id = str(entry.id);
    if (id !== undefined && this.options.skipIds?.has(id)) return true;
    if (entry.type === "session_info") {
      // `/name`, `--name` or the SDK's setSessionName: the person's own name for the session.
      if (typeof entry.name === "string" && entry.name.trim() !== "") this.title = entry.name.trim();
      return true;
    }
    if (entry.type !== "message") return false;
    const message = obj(entry.message);
    const at = time(entry, message);
    this.span(at);
    const role = message.role;
    if (role === "user") {
      const words = textOf(message.content).trim();
      if (words === "") return true;
      if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
      // A slash command is the person acting, not a prompt to show.
      if (this.meta?.wantPrompt && this.meta.prompt === undefined && !words.startsWith("/")) this.meta.prompt = words;
      return true;
    }
    if (role === "assistant") {
      for (const block of arr(message.content).map(obj)) {
        if (block.type !== "toolCall") continue;
        const callId = str(block.id) ?? "";
        const name = str(block.name);
        if (!name) continue;
        const call: Call = { id: callId, name, args: obj(block.arguments), ...(at !== undefined ? { at } : {}) };
        this.calls.push(call);
        if (callId) this.byId.set(callId, call);
        this.order.push({ call });
      }
      return true;
    }
    if (role === "toolResult") {
      const call = this.byId.get(str(message.toolCallId) ?? "");
      if (!call) return true;
      call.result = {
        text: textOf(message.content),
        details: obj(message.details),
        isError: message.isError === true,
        ...(at !== undefined ? { at } : {}),
      };
      return true;
    }
    if (role === "bashExecution") {
      const command = str(message.command);
      if (!command) return true;
      // A direct `!` command the person ran: it ran, with its exit code; not a tool call.
      const run: ShellRun = {
        command,
        output: typeof message.output === "string" ? message.output : "",
        ...(finite(message.exitCode) !== undefined ? { exitCode: finite(message.exitCode)! } : {}),
        cancelled: message.cancelled === true,
        ...(at !== undefined ? { at } : {}),
      };
      this.order.push({ shell: run });
      return true;
    }
    return true;
  }

  private resolve(given: string): string {
    if (given === "~" || given.startsWith("~/") || given.startsWith("~\\")) return path.join(os.homedir(), given.slice(2));
    return path.resolve(this.cwd, given);
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const item of this.order) {
      if (item.shell) {
        this.session.touches.push(this.shellTouch(item.shell));
        continue;
      }
      const c = item.call!;
      this.session.toolCalls++;
      if (c.at !== undefined && (this.session.firstCall === undefined || c.at < this.session.firstCall)) this.session.firstCall = c.at;
      const touch = this.touch(c);
      if (!touch) continue;
      const at = c.result?.at ?? c.at;
      if (at !== undefined) touch.at = at;
      this.session.touches.push(touch);
    }
    this.order.length = 0;
    this.calls.length = 0;
    this.byId.clear();
    if (this.meta && this.title !== undefined) {
      this.meta.title = this.title;
      this.meta.titleKind = "custom";
    }
    this.session.cwd ??= this.cwd;
    return this.session;
  }

  private shellTouch(run: ShellRun): Touch {
    const touch: Touch = { tool: "bashExecution", kind: "run", paths: [], command: run.command, ...(run.at !== undefined ? { at: run.at } : {}) };
    if (run.cancelled) {
      touch.resultUnknown = this.aborted;
      return touch;
    }
    const output = keep(run.output);
    if (run.exitCode === undefined) {
      touch.resultUnknown = this.noExit;
      return touch;
    }
    if (run.exitCode === 0) runResult(touch, output, false);
    else {
      runResult(touch, `Exit code ${run.exitCode}\n${output}`, true);
      touch.exit = run.exitCode;
    }
    return touch;
  }

  private touch(c: Call): Touch | undefined {
    const { name, args } = c;
    const r = c.result;
    if (RUN.has(name)) return this.run(c);
    if (EDIT.has(name)) {
      const given = str(args.path);
      if (!given) return undefined;
      const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(given)] };
      const edits = piEdits(args);
      let added: string[] = [];
      let removed: string[] = [];
      let counts = { added: 0, removed: 0 };
      if (name === "edit") {
        for (const e of edits) {
          const c = textDiffCounts(e.oldText, e.newText);
          counts = { added: counts.added + c.added, removed: counts.removed + c.removed };
          added.push(...split(e.newText));
          removed.push(...split(e.oldText));
        }
      } else {
        added = split(args.content);
        counts = { added: added.length, removed: 0 };
      }
      if (r && !r.isError && typeof r.details.patch === "string" && r.details.patch !== "") {
        // pi's own unified diff of the edit wins over the arguments.
        ({ added, removed } = unifiedDiffLines(r.details.patch.replace(/\r\n/g, "\n")));
        counts = { added: added.length, removed: removed.length };
      }
      Object.assign(touch, counts);
      if (r?.isError) touch.failed = true;
      setSignals(touch, added, removed);
      return touch;
    }
    if (READ.has(name)) {
      const given = str(args.path);
      if (!given) return undefined;
      return { tool: name, kind: "read", paths: [this.resolve(given)], ...(r?.isError ? { failed: true } : {}) };
    }
    if (SEARCH.has(name)) {
      const given = str(args.path);
      return { tool: name, kind: "search", paths: [given ? this.resolve(given) : this.cwd] };
    }
    return undefined;
  }

  /** How a `bash` / `powershell` call ended (see the top of this file). */
  private run(c: Call): Touch | undefined {
    const command = str(c.args.command);
    if (!command) return undefined;
    const touch: Touch = { tool: c.name, kind: "run", paths: [], command };
    const r = c.result;
    if (!r) {
      touch.resultUnknown = this.noResult;
      return touch;
    }
    if (!r.isError) {
      runResult(touch, keep(r.text), false);
      return touch;
    }
    const text = trimEndWhitespace(r.text); // linear: `/\s+$/` backtracked through a long blank run
    const exited = /\n?Command exited with code (-?\d+)$/.exec(text);
    if (exited) {
      const exit = Number(exited[1]);
      const output = text.slice(0, exited.index).replace(/\n+$/, "");
      runResult(touch, `Exit code ${exit}\n${keep(output)}`, true);
      touch.exit = exit;
      return touch;
    }
    // pi writes the call's own timeout value back (`Command timed out after ${timeout} seconds`, dist/core/tools/
    // bash.js `ShellTimeoutError`), so it can be fractional ("0.5") or in exponent form; the sentence about
    // background processes follows the seconds when the shell itself exited before the deadline (#11613).
    if (/^Command timed out after \S+ seconds/.test(text.slice(text.lastIndexOf("\n") + 1).trim())) {
      // The shell's own exit code may be named in the sentence when background processes kept writing: not a clean run.
      runResult(touch, text, true);
      touch.timedOut = true;
      return touch;
    }
    if (/^Command aborted$/.test(text.slice(text.lastIndexOf("\n") + 1).trim())) {
      touch.resultUnknown = this.aborted;
      return touch;
    }
    if (/^Command terminated without an exit code$/.test(text.slice(text.lastIndexOf("\n") + 1).trim())) {
      touch.resultUnknown = this.noExit;
      return touch;
    }
    // Bad arguments, a permission gate, no tool: it never ran.
    touch.notRun = true;
    return touch;
  }
}

/** Parses a whole pi session file held in memory (tests, small files). */
export function parsePiSession(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta, options?: PiOptions): ParsedSession {
  const parser = new PiSession(cwd, into, meta, options);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

const homeOf = (env: Env, platform: NodeJS.Platform): string => (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();

function expandTilde(p: path.PlatformPath, value: string, home: string): string {
  if (value === "~") return home;
  if (value.startsWith("~/") || value.startsWith("~\\")) return p.join(home, value.slice(2));
  return value;
}

function resolveFrom(p: path.PlatformPath, value: string, home: string, cwd: string): string {
  const expanded = expandTilde(p, value, home);
  return p.isAbsolute(expanded) ? expanded : p.resolve(cwd, expanded);
}

/**
 * pi's agent directory (`getAgentDir`, src/config.ts): `$VIBE_ATLAS_PI_DIR` (ours, for tests and unusual installs; also
 * taken from this process's environment when `env` does not name it, so a test run that sets it once never reads the
 * real `~/.pi`), else `$PI_CODING_AGENT_DIR` (a leading `~` is the home folder; a relative path is from `cwd`), else
 * `~/.pi/agent`.
 */
export function piAgentDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): string {
  const ours = env.VIBE_ATLAS_PI_DIR || process.env.VIBE_ATLAS_PI_DIR;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = homeOf(env, platform);
  const given = env.PI_CODING_AGENT_DIR;
  return given ? resolveFrom(p, given, home, cwd) : p.join(home, ".pi", "agent");
}

/** The folder name pi gives a working folder's sessions: `--<cwd with /, \ and : as ->--` (`getDefaultSessionDirPath`). */
export function piSessionDirName(cwd: string): string {
  return `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}

/** The default folder pi keeps a working folder's sessions in. */
export function piDefaultSessionDir(cwd: string, env: Env = process.env, platform: NodeJS.Platform = process.platform): string {
  const p = platform === "win32" ? path.win32 : path.posix;
  return p.join(piAgentDir(env, platform, cwd), "sessions", piSessionDirName(cwd));
}

async function readJson(file: string): Promise<Record<string, unknown> | undefined> {
  try {
    return obj(JSON.parse(stripBom(await fs.readFile(file, "utf8"))));
  } catch {
    return undefined;
  }
}

/**
 * The folders to look in for `dir`'s sessions: the custom one (`$PI_CODING_AGENT_SESSION_DIR`, else `sessionDir` in the
 * folder's `.pi/settings.json` or the agent directory's `settings.json`; a relative path from `dir`), else the default
 * `--encoded--` folder. `custom` marks a folder that holds other folders' files too (the header `cwd` is checked).
 */
export async function piSessionDirs(dir: string, env: Env = process.env, platform: NodeJS.Platform = process.platform): Promise<{ dir: string; custom: boolean }[]> {
  const p = platform === "win32" ? path.win32 : path.posix;
  const here = p.resolve(dir);
  const home = homeOf(env, platform);
  const agentDir = piAgentDir(env, platform, here);
  const envDir = str(env.PI_CODING_AGENT_SESSION_DIR);
  if (envDir) return [{ dir: resolveFrom(p, envDir, home, here), custom: true }];
  const project = str((await readJson(p.join(here, ".pi", "settings.json")))?.sessionDir);
  const global = str((await readJson(p.join(agentDir, "settings.json")))?.sessionDir);
  const setting = project ?? global;
  if (setting) return [{ dir: resolveFrom(p, setting, home, here), custom: true }];
  return [{ dir: p.join(agentDir, "sessions", piSessionDirName(here)), custom: false }];
}

export interface Header {
  id: string;
  cwd: string;
  parentSession?: string;
}

/** The first line of a pi session file when it is pi's header. */
function headerOf(line: string): Header | undefined {
  let r: Record<string, unknown>;
  try {
    r = obj(JSON.parse(line));
  } catch {
    return undefined;
  }
  if (r.type !== "session" || typeof r.id !== "string" || typeof r.timestamp !== "string" || typeof r.cwd !== "string") return undefined;
  return { id: r.id, cwd: r.cwd, ...(typeof r.parentSession === "string" ? { parentSession: r.parentSession } : {}) };
}

/** Reads a session file's header line (the header can be long: the system message is an entry, not the header). */
export async function readHeader(file: string): Promise<Header | undefined> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead === 0) return undefined;
    const text = stripBom(buffer.toString("utf8", 0, bytesRead));
    const newline = text.indexOf("\n");
    if (newline < 0 && bytesRead === buffer.length) return undefined;
    return headerOf(newline >= 0 ? text.slice(0, newline) : text);
  } catch {
    return undefined;
  } finally {
    await handle?.close();
  }
}

/** Whether a file is a pi session: its first line is the `{ type: "session", id, timestamp, cwd }` header. */
export async function isPiSession(file: string): Promise<boolean> {
  return (await readHeader(file)) !== undefined;
}

const samePath = (a: string, b: string, platform: NodeJS.Platform): boolean => {
  const p = platform === "win32" ? path.win32 : path.posix;
  return platform === "win32" ? p.resolve(a).toLowerCase() === p.resolve(b).toLowerCase() : p.resolve(a) === p.resolve(b);
};

/** The session id in a file name (`<timestamp>_<session id>.jsonl`), when the header cannot be read. */
function idFromName(name: string): string {
  const base = name.replace(/\.jsonl$/, "");
  const cut = base.indexOf("_");
  return cut >= 0 ? base.slice(cut + 1) : base;
}

/** The pi sessions recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findPiSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const found = new Map<string, SessionFile>();
  for (const dir of new Set(dirs.map((d) => path.resolve(d)))) {
    for (const { dir: sessionDir, custom } of await piSessionDirs(dir, env)) {
      for (const name of await fs.readdir(sessionDir).catch(() => [] as string[])) {
        if (!name.endsWith(".jsonl")) continue;
        const file = path.join(sessionDir, name);
        const stat = await fs.stat(file).catch(() => null);
        if (!stat?.isFile()) continue;
        const header = await readHeader(file);
        if (!header) continue;
        // A custom folder holds every folder's sessions: only this folder's, as pi lists them (`sessionCwdMatches`).
        if (custom && !samePath(header.cwd, dir, process.platform)) continue;
        if (!found.has(file)) found.set(file, { id: header.id || idFromName(name), file, modified: stat.mtimeMs, agent: "pi", cwd: dir });
      }
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** The newest session file in a folder and its header, when it has one. */
async function newestIn(dir: string): Promise<{ modified: number; header: Header } | undefined> {
  let best: { modified: number; header: Header } | undefined;
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    if (!name.endsWith(".jsonl")) continue;
    const file = path.join(dir, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    if (best && stat.mtimeMs <= best.modified) continue;
    const header = await readHeader(file);
    if (header) best = { modified: stat.mtimeMs, header };
  }
  return best;
}

/**
 * The folders of the newest pi sessions on this machine, newest first: from the agent directory's `sessions/--...--/`
 * folders (each file's header names its folder), and from a custom session folder set in
 * `$PI_CODING_AGENT_SESSION_DIR` or the agent directory's `settings.json` (an absolute path, or `~`; sessions grouped by
 * their header `cwd`). A project's own `.pi/settings.json` is not known here.
 */
export async function newestPiFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const platform = process.platform;
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = homeOf(env, platform);
  const agentDir = piAgentDir(env, platform);
  const byDir = new Map<string, { dir: string; modified: number }>();
  const consider = (dir: string, modified: number) => {
    const key = platform === "win32" ? dir.toLowerCase() : dir;
    const seen = byDir.get(key);
    if (!seen || modified > seen.modified) byDir.set(key, { dir, modified });
  };
  const sessions = p.join(agentDir, "sessions");
  for (const name of await fs.readdir(sessions).catch(() => [] as string[])) {
    if (!/^--.*--$/.test(name)) continue;
    const newest = await newestIn(p.join(sessions, name));
    if (newest && newest.header.cwd !== "") consider(newest.header.cwd, newest.modified);
  }
  const custom = str(env.PI_CODING_AGENT_SESSION_DIR) ?? str((await readJson(p.join(agentDir, "settings.json")))?.sessionDir);
  if (custom) {
    const expanded = expandTilde(p, custom, home);
    // A relative setting is from the folder pi starts in, which is not known here.
    if (p.isAbsolute(expanded)) {
      for (const name of await fs.readdir(expanded).catch(() => [] as string[])) {
        if (!name.endsWith(".jsonl")) continue;
        const file = p.join(expanded, name);
        const stat = await fs.stat(file).catch(() => null);
        if (!stat?.isFile()) continue;
        const header = await readHeader(file);
        if (header && header.cwd !== "") consider(header.cwd, stat.mtimeMs);
      }
    }
  }
  return [...byDir.values()].sort((a, b) => b.modified - a.modified).slice(0, Math.max(max, 1));
}

/** Entry ids of a session file, to skip copies made by `/fork` (`parentSession`). */
export async function entryIds(file: string): Promise<Set<string>> {
  const ids = new Set<string>();
  await forEachLine(file, (line) => {
    if (!line.trim()) return;
    let r: Record<string, unknown>;
    try {
      r = obj(JSON.parse(line));
    } catch {
      return;
    }
    if (r.type !== "session" && typeof r.id === "string") ids.add(r.id);
  }).catch(() => undefined);
  return ids;
}

/** Reads one pi session: its JSONL file, without the entries copied from the session it was forked from. */
export async function loadPiSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const head = await readHeader(session.file);
  const cwd = session.cwd ?? fallbackCwd;
  // `/fork` copies the source session's entries verbatim (same ids, same times): they ran there, not here.
  const skipIds = head?.parentSession ? await entryIds(head.parentSession) : undefined;
  const parser = new PiSession(cwd, undefined, meta, skipIds && skipIds.size > 0 ? { skipIds } : {});
  await forEachLine(session.file, (line) => void parser.line(line));
  const out = parser.finish();
  out.id = head?.id || session.id;
  if (head?.cwd) out.cwd = head.cwd;
  return out;
}
