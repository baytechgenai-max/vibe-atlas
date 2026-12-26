/**
 * Kimi CLI sessions for `recap`: what a Kimi CLI session touched, read from its wire log.
 *
 * Kimi CLI (github.com/MoonshotAI/kimi-cli, Moonshot AI's open-source coding agent, `kimi`). Read at tag 1.52.0
 * (commit 9ab1286b8fe4e6bcd116949a27ce5e0ac3389c82, 2026-09-22, the newest release tag on 2026-12-22):
 * src/kimi_cli/share.py, metadata.py, session.py, session_state.py, session_fork.py, wire/file.py,
 * wire/types.py, wire/__init__.py (the recorder), subagents/store.py and runner.py, the tools
 * (src/kimi_cli/tools/: shell/, file/write.py, file/replace.py, file/read.py, file/glob.py, file/grep_local.py,
 * display.py, utils.py), utils/diff.py, and kosong's message and tooling types (packages/kosong). Also tag 0.59
 * (2025-11-28), the release that started the wire log. Kimi CLI was not installed or run here; the test fixtures
 * are hand-written from those sources.
 *
 * Where (since 0.59):
 *
 *     <share>/sessions/<MD5 of the work folder>/<session id>/wire.jsonl          (what happened, with times)
 *     <share>/sessions/<MD5 of the work folder>/<session id>/context.jsonl       (what the model sees next)
 *     <share>/sessions/<MD5 of the work folder>/<session id>/state.json          (title, fork marks)
 *     <share>/sessions/<MD5 of the work folder>/<session id>/subagents/<agent id>/wire.jsonl
 *     <share>/kimi.json                                                          (`work_dirs`: each folder's path)
 *
 * `<share>` is `$KIMI_SHARE_DIR` (taken as given: no `~`, a relative path from the current folder), else `~/.kimi`.
 * The folder name is the hex MD5 of the work folder's path as Kimi CLI holds it (absolute, `.` and `..` resolved,
 * symlinks not: `KaosPath.canonical`); a folder on another KAOS (ACP's remote one) is `<kaos>_<MD5>` and is not read.
 * Before 0.59 a session was one `<id>.jsonl` (the context only, no times, no results' displays): Kimi CLI moves it
 * into `<id>/context.jsonl` when it lists sessions, and with no wire log there is nothing for a recap: not read.
 *
 * `wire.jsonl`: a first line `{ type: "metadata", protocol_version }` (missing in the first versions), then one
 * `{ timestamp: <Unix seconds>, message: { type, payload } }` per wire message, merged (a streamed tool call is
 * one `ToolCall` with its whole `arguments` string):
 *
 * - `TurnBegin` `{ user_input }` (a string or content parts): the person's message; `SteerInput` likewise mid-turn;
 * - `ToolCall` `{ type: "function", id, function: { name, arguments } }` (`arguments` is a JSON string);
 * - `ToolResult` `{ tool_call_id, return_value: { is_error, output, message, display: [blocks], extras } }`;
 * - `StepBegin` `{ n }`, `StepRetry` (the model's step is tried again: its calls with no result never ran);
 * - `SubagentEvent` `{ parent_tool_call_id, agent_id, subagent_type, event: { type, payload } }`: a sub-agent's
 *   own messages, forwarded into its parent's log; each sub-agent also has its own log under `subagents/`, read
 *   only when the parent's log does not carry it (a background agent);
 * - text, thinking, status, approvals, hooks, notifications: not read.
 *
 * The tools that matter here:
 *
 * - edits: `WriteFile` `{ path, content, mode: "overwrite" | "append" }`, `StrReplaceFile` `{ path, edit: { old, new,
 *   replace_all } | [...] }`. Their result's `display` holds `{ type: "diff", path, old_text, new_text, old_start,
 *   new_start, is_summary }` blocks (changed lines with 3 lines of context; one `is_summary` block for a file over
 *   10,000 lines); line counts come from those blocks, else from the arguments (older versions keep no blocks);
 * - reads: `ReadFile` `{ path }`, `ReadMediaFile` `{ path }`; searches: `Glob` `{ pattern, directory? }`,
 *   `Grep` `{ pattern, path }`;
 * - commands: `Shell` `{ command, timeout, run_in_background }`. Its result: `is_error: false` and "Command executed
 *   successfully." only for exit code 0; "Command failed with exit code: N." (an error); "Command killed by timeout
 *   (Ns)"; "Command execution failed: ..." (an error while running it); any other error never ran it (rejected by
 *   the person, blocked by a hook, bad arguments). `output` is stdout and stderr together.
 *
 * `/fork` and `/undo` (and the web UI's fork) copy the first turns of a session into a new one, times kept, and
 * title it "Fork: ..." / "Undo: ..." with `wire_mtime` in state.json: records up to that time ran in the session
 * they came from and are skipped.
 *
 * What the log does not say, and so what a Kimi CLI recap cannot know:
 * - a call whose result never came (the session ended while it ran): "unknown", with that reason;
 * - a command's exit code when Kimi CLI hit an error running it: "unknown";
 * - whether `WriteFile` made the file: told only when the file was empty before (all its diff blocks start empty).
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its test
 * summary. Parsing is pure ({@link KimiSession}); the disk is touched only by {@link findKimiSessions},
 * {@link isKimiSession}, {@link newestKimiFolders} and {@link loadKimiSession}.
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { testSignals } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a command's outcome is unknown when Kimi CLI hit an error running it. */
export const KIMI_RUN_ERROR = "Kimi CLI reported an error while running the command, without an exit code";
/** Why a command's outcome is unknown when its result is missing. */
export const KIMI_NO_RESULT = "Kimi CLI's wire log has the call but no result (the session ended while it ran)";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

const EDIT = new Set(["WriteFile", "StrReplaceFile"]);
const READ = new Set(["ReadFile", "ReadMediaFile"]);
const SEARCH = new Set(["Glob", "Grep"]);
const RUN = new Set(["Shell"]);

/** Keeps the start and the end of a long output: a test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

/** The lines added and removed between two short texts (a diff block): a longest-common-subsequence line diff. */
export function blockLines(before: string, after: string): { added: string[]; removed: string[] } {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  // Large blocks: the lines both start and end with set aside, as elsewhere.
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

/** The text of a `user_input` (a string, or content parts). */
function inputText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map((p) => (obj(p).type === "text" && typeof obj(p).text === "string" ? (obj(p).text as string) : "")).join(" ");
}

/** A tool result's `output` as text (a string, or content parts). */
function outputText(value: unknown): string {
  return typeof value === "string" ? value : inputText(value);
}

/** One tool call, from its `ToolCall` and its `ToolResult`. */
interface Call {
  name: string;
  touch?: Touch;
  at?: number;
  /** The `return_value`, once the result came. */
  result?: Record<string, unknown>;
  /** The step was tried again before this call had a result: it never ran. */
  dropped?: boolean;
}

/** Calls of one stream (the session itself, or one sub-agent): in order, and the ones waiting for a result by id. */
interface Stream {
  calls: Call[];
  pending: Map<string, Call>;
  /** Where the current step's calls start in `calls`. */
  stepStart: number;
}

export interface KimiOptions {
  /** Unix ms: records up to this time were copied from another session (`/fork`, `/undo`) and are skipped. */
  copiedUntil?: number;
}

/**
 * Reads a Kimi CLI `wire.jsonl` record by record. Feed every line to {@link line}, then call {@link finish}.
 */
export class KimiSession {
  readonly session: ParsedSession;
  /** The sub-agents whose messages the log carried (`SubagentEvent.agent_id`). */
  readonly subagentIds = new Set<string>();
  private readonly streams = new Map<string, Stream>();
  private readonly subagentsWithCalls = new Set<string>();

  constructor(
    private readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
    private readonly options: KimiOptions = {},
  ) {
    this.session = into ?? { id: "", agent: "kimi", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "kimi";
  }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  private stream(key: string): Stream {
    let s = this.streams.get(key);
    if (!s) {
      s = { calls: [], pending: new Map(), stepStart: 0 };
      this.streams.set(key, s);
    }
    return s;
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
    const r = obj(record);
    if (r.type === "metadata") return false;
    const message = obj(r.message);
    if (typeof message.type !== "string") return false;
    const at = validTime(typeof r.timestamp === "number" && Number.isFinite(r.timestamp) ? Math.round(r.timestamp * 1000) : undefined);
    // Copied by /fork or /undo from the session it came from: it ran there.
    if (this.options.copiedUntil !== undefined && at !== undefined && at <= this.options.copiedUntil) return true;
    this.message(message.type, obj(message.payload), at, "");
    return true;
  }

  private message(type: string, payload: Record<string, unknown>, at: number | undefined, streamKey: string): void {
    switch (type) {
      case "SubagentEvent": {
        if (streamKey !== "") return;
        const id = str(payload.agent_id) ?? str(payload.parent_tool_call_id) ?? str(payload.task_tool_call_id) ?? "subagent";
        this.subagentIds.add(id);
        const event = obj(payload.event);
        if (typeof event.type === "string") this.message(event.type, obj(event.payload), at, id);
        return;
      }
      case "TurnBegin":
      case "SteerInput":
        if (streamKey === "") this.prompt(payload.user_input, at, type === "TurnBegin");
        return;
      case "StepBegin": {
        const s = this.stream(streamKey);
        s.stepStart = s.calls.length;
        return;
      }
      case "StepRetry": {
        // The step is tried again: its calls that got no result were never run.
        const s = this.stream(streamKey);
        for (const call of s.calls.slice(s.stepStart)) {
          if (call.result) continue;
          call.dropped = true;
          for (const [id, c] of s.pending) if (c === call) s.pending.delete(id);
        }
        s.stepStart = s.calls.length;
        return;
      }
      case "ToolCall": {
        const fn = obj(payload.function);
        const name = str(fn.name);
        if (!name) return;
        let args: Record<string, unknown> = {};
        if (typeof fn.arguments === "string" && fn.arguments.trim() !== "") {
          try {
            args = obj(JSON.parse(fn.arguments));
          } catch {
            args = {};
          }
        }
        this.span(at);
        const s = this.stream(streamKey);
        const call: Call = { name, at, touch: this.touchFrom(name, args) };
        s.calls.push(call);
        const id = str(payload.id);
        if (id) s.pending.set(id, call);
        if (streamKey !== "") this.subagentsWithCalls.add(streamKey);
        return;
      }
      case "ToolResult": {
        const s = this.stream(streamKey);
        const id = str(payload.tool_call_id);
        const call = id ? s.pending.get(id) : undefined;
        if (!call || !id) return;
        s.pending.delete(id);
        this.span(at);
        if (at !== undefined) call.at = at;
        call.result = obj(payload.return_value);
        return;
      }
      default:
        return;
    }
  }

  private prompt(value: unknown, at: number | undefined, first: boolean): void {
    const words = inputText(value).trim();
    if (words === "") return;
    this.span(at);
    if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
    // A slash command is the person acting, not a prompt to show.
    if (first && this.meta?.wantPrompt && this.meta.prompt === undefined && !words.startsWith("/")) this.meta.prompt = words;
  }

  private resolve(p: string): string {
    if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) return path.join(os.homedir(), p.slice(2));
    return path.resolve(this.cwd, p);
  }

  /** The touch a call's arguments describe (no outcome yet). */
  private touchFrom(name: string, args: Record<string, unknown>): Touch | undefined {
    if (EDIT.has(name)) {
      const file = str(args.path);
      if (!file) return undefined;
      const split = (value: unknown) => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);
      const added: string[] = [];
      const removed: string[] = [];
      let counts = { added: 0, removed: 0 };
      if (name === "WriteFile") {
        added.push(...split(args.content));
        counts = { added: added.length, removed: 0 };
      } else {
        const edits = Array.isArray(args.edit) ? args.edit : [args.edit];
        for (const e of edits.map(obj)) {
          const before = typeof e.old === "string" ? e.old : "";
          const after = typeof e.new === "string" ? e.new : "";
          const c = textDiffCounts(before, after);
          counts = { added: counts.added + c.added, removed: counts.removed + c.removed };
          added.push(...split(after));
          removed.push(...split(before));
        }
      }
      const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(file)], ...counts };
      setSignals(touch, added, removed);
      return touch;
    }
    if (READ.has(name)) {
      const file = str(args.path);
      return file ? { tool: name, kind: "read", paths: [this.resolve(file)] } : undefined;
    }
    if (SEARCH.has(name)) {
      const where = name === "Glob" ? str(args.directory) : str(args.path);
      return { tool: name, kind: "search", paths: [where ? this.resolve(where) : this.cwd] };
    }
    if (RUN.has(name)) {
      const command = str(args.command);
      if (!command) return undefined;
      const background = args.run_in_background === true;
      return { tool: name, kind: "run", paths: [], command, ...(background ? { background: true } : {}) };
    }
    return undefined;
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const [key, s] of this.streams) {
      for (const call of s.calls) {
        if (call.dropped) continue;
        this.session.toolCalls++;
        this.span(call.at);
        if (call.at !== undefined && (this.session.firstCall === undefined || call.at < this.session.firstCall)) this.session.firstCall = call.at;
        const touch = call.touch;
        if (!touch) continue;
        if (call.at !== undefined) touch.at = call.at;
        const failed = call.result?.is_error === true;
        if (touch.kind === "edit") {
          // An edit with no result yet (the session ended while it waited) is kept as asked, as the other readers do.
          if (failed) touch.failed = true;
          else if (call.result) this.editResult(touch, call);
        } else if (touch.kind === "read") {
          if (failed) touch.failed = true;
        } else if (touch.kind === "run") {
          this.runEnd(touch, call);
        }
        this.session.touches.push(touch);
      }
      if (key !== "" && this.subagentsWithCalls.has(key)) this.session.subagents++;
    }
    this.streams.clear();
    this.subagentsWithCalls.clear();
    this.session.cwd ??= this.cwd;
    return this.session;
  }

  /** An edit's line counts from the diff blocks Kimi CLI kept, and whether it made the file. */
  private editResult(touch: Touch, call: Call): void {
    const blocks = (Array.isArray(call.result?.display) ? (call.result!.display as unknown[]) : []).map(obj).filter((b) => b.type === "diff");
    if (blocks.length === 0 || blocks.some((b) => b.is_summary === true)) return;
    const added: string[] = [];
    const removed: string[] = [];
    for (const b of blocks) {
      const d = blockLines(typeof b.old_text === "string" ? b.old_text : "", typeof b.new_text === "string" ? b.new_text : "");
      added.push(...d.added);
      removed.push(...d.removed);
    }
    touch.added = added.length;
    touch.removed = removed.length;
    delete touch.signals;
    setSignals(touch, added, removed);
    const file = str(blocks[0]!.path);
    if (file) touch.paths = [this.resolve(file)];
    // WriteFile diffs the file as it was against what it wrote: all blocks start empty only when it held nothing.
    if (touch.tool === "WriteFile" && blocks.every((b) => b.old_text === "")) touch.created = true;
  }

  /** How a `Shell` call ended (see the top of this file). */
  private runEnd(touch: Touch, call: Call): void {
    if (touch.background) return;
    const result = call.result;
    if (!result) {
      touch.resultUnknown = KIMI_NO_RESULT;
      return;
    }
    const output = keep(outputText(result.output));
    if (result.is_error !== true) {
      runResult(touch, output, false);
      return;
    }
    const message = typeof result.message === "string" ? result.message : "";
    const code = /Command failed with exit code: (-?\d+)/.exec(message);
    if (code) {
      const exit = Number(code[1]);
      runResult(touch, `Exit code 1\n${output}`, true);
      touch.exit = exit;
      return;
    }
    if (/^Command killed by timeout\b/.test(message)) {
      Object.assign(touch, { failed: true, timedOut: true });
      return;
    }
    if (/^Command execution failed\b/.test(message)) {
      touch.resultUnknown = KIMI_RUN_ERROR;
      return;
    }
    // Rejected by the person, blocked by a hook, bad arguments: it never ran.
    touch.notRun = true;
  }
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** Parses a whole `wire.jsonl` held in memory (tests, small files). */
export function parseKimiSession(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta, options?: KimiOptions): ParsedSession {
  const parser = new KimiSession(cwd, into, meta, options);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

type Env = Record<string, string | undefined>;

/** The name Kimi CLI gives a work folder's sessions folder: the hex MD5 of its path (UTF-8). */
export function kimiFolderName(dir: string): string {
  return createHash("md5").update(dir, "utf8").digest("hex");
}

/**
 * Kimi CLI's share folder (`get_share_dir`): `$VIBE_ATLAS_KIMI_DIR` (ours, for tests and unusual installs; also taken
 * from this process's environment when `env` does not name it, so a test run that sets it once never reads the real
 * folder), else `$KIMI_SHARE_DIR` (as given; a relative path is from `cwd`), else `~/.kimi`.
 */
export function kimiShareDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): string {
  const ours = env.VIBE_ATLAS_KIMI_DIR || process.env.VIBE_ATLAS_KIMI_DIR;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  if (env.KIMI_SHARE_DIR) return p.isAbsolute(env.KIMI_SHARE_DIR) ? env.KIMI_SHARE_DIR : p.resolve(cwd, env.KIMI_SHARE_DIR);
  const home = (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();
  return p.join(home, ".kimi");
}

const SESSION_ID = /^[0-9a-zA-Z][0-9a-zA-Z_-]{3,}$/;
const MD5 = /^[0-9a-f]{32}$/;

/** A session folder's `state.json` (title, fork marks), or nothing. */
async function readState(sessionDir: string): Promise<Record<string, unknown>> {
  try {
    return obj(JSON.parse(stripBom(await fs.readFile(path.join(sessionDir, "state.json"), "utf8"))));
  } catch {
    return {};
  }
}

/** Whether a wire log holds any message (more than the metadata line). */
async function hasMessages(file: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const text = stripBom(buffer.toString("utf8", 0, bytesRead));
    return text.split("\n").some((l) => l.trim() !== "" && !/^\s*\{\s*"type"\s*:\s*"metadata"/.test(l));
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/**
 * Whether a file is a Kimi CLI wire log: its first line is the `{ "type": "metadata", "protocol_version" }` header, or
 * (the first versions, with no header) a `{ timestamp, message: { type, payload } }` record.
 */
export async function isKimiSession(file: string): Promise<boolean> {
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
    if (r.type === "metadata" && typeof r.protocol_version === "string") return true;
    const m = obj(r.message);
    return typeof r.timestamp === "number" && typeof m.type === "string" && m.payload !== null && typeof m.payload === "object";
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** One session folder as a {@link SessionFile}: its `wire.jsonl`, or nothing when it has no messages. */
async function sessionAt(sessionDir: string, cwd: string): Promise<SessionFile | undefined> {
  const file = path.join(sessionDir, "wire.jsonl");
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile() || !(await hasMessages(file))) return undefined;
  return { id: path.basename(sessionDir), file, modified: stat.mtimeMs, agent: "kimi", cwd };
}

/** The Kimi CLI sessions recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findKimiSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const share = kimiShareDir(env);
  const found = new Map<string, SessionFile>();
  for (const dir of new Set(dirs.map((d) => path.resolve(d)))) {
    const folder = path.join(share, "sessions", kimiFolderName(dir));
    for (const entry of await fs.readdir(folder).catch(() => [] as string[])) {
      if (!SESSION_ID.test(entry)) continue;
      const session = await sessionAt(path.join(folder, entry), dir);
      if (session && !found.has(session.file)) found.set(session.file, session);
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** `kimi.json`'s work folders on this machine (local ones), by the name of their sessions folder. */
async function workDirs(share: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const data = obj(JSON.parse(stripBom(await fs.readFile(path.join(share, "kimi.json"), "utf8"))));
    for (const wd of Array.isArray(data.work_dirs) ? data.work_dirs.map(obj) : []) {
      const dir = str(wd.path);
      if (dir && (wd.kaos === undefined || wd.kaos === "local")) out.set(kimiFolderName(dir), dir);
    }
  } catch {
    // No kimi.json: no folder can be named.
  }
  return out;
}

/** The folders of the newest Kimi CLI sessions on this machine (named in `kimi.json`), newest first. */
export async function newestKimiFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const share = kimiShareDir(env);
  const dirs = await workDirs(share);
  const sessions = path.join(share, "sessions");
  const newest: { dir: string; modified: number }[] = [];
  for (const name of await fs.readdir(sessions).catch(() => [] as string[])) {
    const dir = MD5.test(name) ? dirs.get(name) : undefined;
    if (!dir) continue;
    let modified = 0;
    for (const id of await fs.readdir(path.join(sessions, name)).catch(() => [] as string[])) {
      const stat = await fs.stat(path.join(sessions, name, id, "wire.jsonl")).catch(() => null);
      if (stat?.isFile() && stat.mtimeMs > modified) modified = stat.mtimeMs;
    }
    if (modified > 0) newest.push({ dir, modified });
  }
  return newest.sort((a, b) => b.modified - a.modified).slice(0, max);
}

/** Reads a Kimi CLI session (its `wire.jsonl`, and the sub-agents whose messages it does not carry). */
export async function loadKimiSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const cwd = session.cwd ?? fallbackCwd;
  const sessionDir = path.dirname(session.file);
  const state = await readState(sessionDir);
  const title = str(state.custom_title);
  const forked = title !== undefined && /^(?:Fork|Undo): /.test(title) && typeof state.wire_mtime === "number";
  const main = new KimiSession(cwd, undefined, meta, forked ? { copiedUntil: Math.round((state.wire_mtime as number) * 1000) } : {});
  await forEachLine(session.file, (line) => void main.line(line));
  const parsed = main.finish();
  parsed.id = session.id;
  if (meta && title) {
    meta.title = title.trim();
    meta.titleKind = state.title_generated === false ? "custom" : "ai";
  }
  // A background sub-agent's messages are only in its own log.
  const subagents = path.join(sessionDir, "subagents");
  for (const id of (await fs.readdir(subagents).catch(() => [] as string[])).sort()) {
    if (main.subagentIds.has(id)) continue;
    const file = path.join(subagents, id, "wire.jsonl");
    if (!(await fs.stat(file).catch(() => null))?.isFile()) continue;
    const before = parsed.toolCalls;
    const sub = new KimiSession(parsed.cwd ?? cwd, parsed);
    await forEachLine(file, (line) => void sub.line(line));
    sub.finish();
    if (parsed.toolCalls > before) parsed.subagents++;
  }
  return parsed;
}
