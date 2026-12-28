/**
 * GitHub Copilot CLI sessions for `recap`: what a Copilot CLI session (`copilot`, npm
 * `@github/copilot`) touched, read from the event log it keeps for each session.
 *
 * The log is not documented as a file format; this follows what Copilot CLI publishes:
 *
 * - `@github/copilot@1.0.62` (2026-06-13, the last release that ships its JavaScript): `app.js`
 *   (where the log is written: `session-state`, `events.jsonl`, `workspace.yaml`; how each event is
 *   emitted; the shell tool's results) and `schemas/session-events.schema.json` (every event's shape);
 *   `prebuilds/linux-x64/runtime.node` (its strings: the file tools' input schemas and results);
 * - `@github/copilot@0.0.345` (2025-10-18) and `0.0.370` (2025-12-18), `index.js` and
 *   `schemas/session-events.schema.json`: the older one-file-per-session log;
 * - `@github/copilot-sdk@1.0.34` (paired with CLI 1.0.112), `dist/generated/session-events.d.ts`:
 *   fields added since 1.0.62 (`shellExecution.exitCode`, `fileEdits`);
 * - github/copilot-cli issue #5654 (CLI 1.0.119): a script that writes a session in this layout.
 *
 * Where: `$COPILOT_HOME`, else `~/.copilot` (`--config-dir` before 1.0 named it too). Releases before
 * about 1.0 kept state in `$XDG_STATE_HOME/.copilot` when that was set; 1.0 moves it to `~/.copilot`.
 *
 *     <home>/session-state/<session id>/events.jsonl   the log (late 2025 on)
 *     <home>/session-state/<session id>/workspace.yaml { id, cwd, git_root, repository, branch,
 *                                                        name, user_named, summary, created_at, updated_at }
 *     <home>/session-state/<session id>.jsonl          the same log, one file (0.0.34x to 0.0.37x)
 *
 * Each line is an event `{ type, data, id, timestamp, parentId, agentId? }`. Those read here:
 *
 * - `session.start { sessionId, copilotVersion, startTime, context?: { cwd, gitRoot, branch } }`
 *   (`context` from about 0.0.38x; the one-file log has none, so it cannot be placed in a folder);
 *   `session.resume { context? }` and `session.context_changed { cwd }` (`/cd`) move the folder;
 * - `user.message { content, source?, isAutopilotContinuation? }`: the person's prompt when there
 *   is no `source` or it is `user` (otherwise a skill, a notification, an autopilot turn);
 * - `tool.execution_start { toolCallId, toolName, arguments }` and `tool.execution_complete
 *   { toolCallId, success, result?: { content, detailedContent }, error?: { message, code },
 *   toolTelemetry?, shellExecution?: { exitCode }, fileEdits?: [{ kind, path }], isUserRequested? }`:
 *   `error.code` is the tool's result type (`failure`, `denied` and `rejected` for a refused call,
 *   `timeout`, `interrupted` and `cancelled` for a call cut off on resume);
 * - `tool.user_requested`: a command the person ran with `!`: not the agent's, not counted;
 * - `system.notification { kind: { type: "shell_completed", shellId, exitCode? } }`: a background
 *   command ended;
 * - sub-agents (`task`): their events are in the same log, marked with `agentId` (1.0) or
 *   `data.parentToolCallId` (both name the `task` call); `subagent.started` opens one.
 *
 * The tools: `view { path, view_range? }` reads; `glob` and `grep` (`rg` before) `{ pattern, path |
 * paths }` search; `create { path, file_text }` (the file must not exist), `edit { path, old_str,
 * new_str }`, `str_replace_editor { command: view | create | str_replace | insert, path, file_text,
 * old_str, new_str }` (0.0.3xx), `apply_patch` (the patch text itself, Codex's envelope) edit;
 * `bash` / `powershell { command, mode?: sync | async, detach?, shellId?, initial_wait? }` (0.0.3xx:
 * `{ command, sessionId, async }`) run; `read_bash` / `stop_bash { shellId | sessionId }` follow a
 * command that is still running; `task { agent_type, prompt }` starts a sub-agent.
 *
 * A command's exit code: `shellExecution.exitCode` (1.0.1xx), else the line Copilot CLI closes the
 * output with: `<shellId: N completed with exit code N>` (1.0), `<exited with exit code N>` or
 * `<command with id: N exited with exit code N>` (0.0.3xx), else `toolTelemetry.metrics.exit_code`
 * (written only when it is not 0). A command still running after its wait (`<command with shellId:
 * N is still running after ...>`), or started with `mode: "async"`, ends later: its exit code is
 * then in the `read_bash` result or the `shell_completed` notification. A non-zero exit is still a
 * `success: true` result; only a refused or broken call is `success: false`.
 *
 * Unknown, with the reason: a call the log has no result for (the session ended while it ran), a
 * call cut off when the session was resumed, a command still running when the log ends, a command
 * the agent stopped (`stop_bash`), output kept without its exit code. Not read: the JSON files of
 * the first releases (`history-session-state/session_<id>_<ms>.json`, chat messages only).
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output
 * for its exit code and test summary. Parsing is pure ({@link CopilotSession}); the disk is touched
 * only by {@link findCopilotSessions}, {@link newestCopilotFolders}, {@link isCopilotSession} and
 * {@link loadCopilotSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { patchOpsIn } from "./codex-session.ts";
import { unifiedDiffLines } from "./gemini-session.ts";
import { testSignals } from "./session-checks.ts";
import { forEachLineBytes, runResult, stripBom, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a command's outcome is unknown when the log has its call and no result. */
export const COPILOT_NO_RESULT = "Copilot CLI's log has the call but no result (the session ended while it ran)";
/** Why: Copilot CLI marked the call interrupted when the session was resumed. */
export const COPILOT_INTERRUPTED = "Copilot CLI marked the command interrupted (the session stopped while it ran)";
/** Why: still running after its wait, and nothing later says how it ended. */
export const COPILOT_STILL_RUNNING = "the command was still running when Copilot CLI's log ends";
/** Why: the agent stopped it. */
export const COPILOT_STOPPED = "the agent stopped the command (stop_bash) before it exited";
/** Why: the output was kept without the line that gives the exit code. */
export const COPILOT_NO_EXIT = "Copilot CLI kept the command's output without its exit code";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function time(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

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

const EDIT = new Set(["create", "edit", "str_replace_editor", "str_replace", "insert", "apply_patch"]);
const READ = new Set(["view"]);
const SEARCH = new Set(["glob", "grep", "rg"]);
const RUN = new Set(["bash", "powershell"]);
/** Tools that read, wait for or stop a command already started. */
const READ_SHELL = new Set(["read_bash", "read_powershell"]);
const STOP_SHELL = new Set(["stop_bash", "stop_powershell"]);

/** The events whose lines are parsed; the rest (hooks, usage, binary assets, deltas) are skipped unread. */
const WANTED = new Set([
  "session.start",
  "session.resume",
  "session.context_changed",
  "session.title_changed",
  "user.message",
  "assistant.message",
  "tool.user_requested",
  "tool.execution_start",
  "tool.execution_complete",
  "system.notification",
]);

/** The exit code in the line Copilot CLI closes a command's output with (the last one). */
export function copilotExitMarker(text: string): number | undefined {
  const re = /<(?:shellId: [^<>\n]*? completed|exited|command with (?:id|shellId): [^<>\n]*? exited) with exit code (-?\d+)>/g;
  let found: number | undefined;
  for (let m = re.exec(text); m; m = re.exec(text)) found = Number(m[1]);
  return found;
}

/** The shell a still-running or background command lives in, from the line Copilot CLI wrote. */
function shellIdIn(text: string): { id: string; how: "running" | "background" } | undefined {
  const running = /<command with (?:shellId|id): ([^\s<>]+) is still running after\b/.exec(text);
  if (running) return { id: running[1]!, how: "running" };
  const background = /<command (?:started in background with shellId: ([^\s<>]+)>|with shellId: ([^\s<>]+) moved to background\b)/.exec(text);
  if (background) return { id: (background[1] ?? background[2])!, how: "background" };
  return undefined;
}

interface Call {
  id: string;
  name: string;
  args: unknown;
  start?: number;
  /** The sub-agent that made it (`agentId` / `parentToolCallId`), undefined for the session's own. */
  agent?: string;
  /** The `tool.execution_complete` data, when it came. */
  done?: Record<string, unknown>;
  end?: number;
}

/** What the log says later about a command in a shell: its exit code (and output), or that it was stopped. */
interface ShellEnd {
  exit?: number;
  output?: string;
  stopped?: boolean;
}

/**
 * Reads one Copilot CLI session log, line by line ({@link line}); {@link finish} turns the calls
 * into the recap's touches once every line is in (a command's end can come lines later).
 */
export class CopilotSession {
  readonly session: ParsedSession;
  /** The session id `session.start` names. */
  sessionId?: string;
  /** The folder `session.start` names (`context.cwd`). */
  startCwd?: string;
  private base: string;
  private prompted = false;
  private readonly calls = new Map<string, Call>();
  private readonly personCalls = new Set<string>();
  private readonly shells = new Map<string, ShellEnd>();

  constructor(
    cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.session = into ?? { id: "", agent: "copilot", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "copilot";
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

  /** One line of the log, as text. True when it was an event. */
  line(text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed.startsWith("{")) return false;
    try {
      const entry = obj(JSON.parse(trimmed));
      if (typeof entry.type !== "string") return false;
      this.event(entry);
      return true;
    } catch {
      return false;
    }
  }

  /** One line of the log, as bytes: events nobody reads here are skipped before they are decoded. */
  lineBytes(bytes: Buffer): void {
    const head = /^\s*\{"type":"([^"]+)"/.exec(bytes.toString("utf8", 0, Math.min(bytes.length, 120)));
    if (head && !WANTED.has(head[1]!)) return;
    this.line(bytes.toString("utf8"));
  }

  event(entry: Record<string, unknown>): void {
    const type = String(entry.type);
    const data = obj(entry.data);
    const at = time(entry.timestamp);
    const agent = str(entry.agentId) ?? str(data.parentToolCallId);
    switch (type) {
      case "session.start": {
        this.sessionId ??= str(data.sessionId);
        this.span(time(data.startTime) ?? at);
        const cwd = str(obj(data.context).cwd);
        if (cwd) {
          this.startCwd ??= cwd;
          this.base = cwd;
        }
        return;
      }
      case "session.resume": {
        const cwd = str(obj(data.context).cwd);
        if (cwd) this.base = cwd;
        return;
      }
      case "session.context_changed": {
        const cwd = str(data.cwd);
        if (cwd) this.base = cwd;
        return;
      }
      case "session.title_changed": {
        const title = str(data.title);
        if (this.meta && title && this.meta.titleKind === undefined) {
          this.meta.title = title.trim();
          this.meta.titleKind = "ai";
        }
        return;
      }
      case "user.message": {
        if (agent) return;
        const source = str(data.source);
        if ((source && source !== "user") || data.isAutopilotContinuation === true) return;
        const words = typeof data.content === "string" ? data.content.trim() : "";
        if (words === "") return;
        this.span(at);
        if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
        // A slash command is the person acting, not a prompt to show.
        if (this.meta?.wantPrompt && !this.prompted && !words.startsWith("/")) {
          this.meta.prompt = words;
          this.prompted = true;
        }
        return;
      }
      case "assistant.message": {
        this.span(at);
        // The calls it asks for; `tool.execution_start` follows for each that runs.
        for (const request of arr(data.toolRequests).map(obj)) {
          const id = str(request.toolCallId);
          if (!id || this.calls.has(id) || this.personCalls.has(id)) continue;
          this.calls.set(id, { id, name: str(request.name) ?? "", args: request.arguments, ...(at !== undefined ? { start: at } : {}), ...(agent ? { agent } : {}) });
        }
        return;
      }
      case "tool.user_requested": {
        const id = str(data.toolCallId);
        if (id) this.personCalls.add(id);
        return;
      }
      case "tool.execution_start": {
        const id = str(data.toolCallId);
        if (!id || this.personCalls.has(id)) return;
        const seen = this.calls.get(id);
        const call: Call = { id, name: str(data.toolName) ?? seen?.name ?? "", args: data.arguments ?? seen?.args, ...(at !== undefined ? { start: at } : seen?.start !== undefined ? { start: seen.start } : {}), ...(agent ? { agent } : seen?.agent ? { agent: seen.agent } : {}) };
        // Keep the order the calls were asked for in.
        this.calls.set(id, seen ? Object.assign(seen, call) : call);
        this.span(at);
        return;
      }
      case "tool.execution_complete": {
        const id = str(data.toolCallId);
        if (!id) return;
        if (data.isUserRequested === true || this.personCalls.has(id)) {
          this.personCalls.add(id);
          this.calls.delete(id);
          return;
        }
        const call = this.calls.get(id);
        if (!call) return;
        call.done = data;
        if (at !== undefined) call.end = at;
        this.span(at);
        return;
      }
      case "system.notification": {
        const kind = obj(data.kind);
        if (kind.type === "shell_completed" && str(kind.shellId)) {
          const end = this.shell(String(kind.shellId));
          if (num(kind.exitCode) !== undefined && end.exit === undefined) end.exit = num(kind.exitCode);
        }
        return;
      }
    }
  }

  private shell(id: string): ShellEnd {
    let end = this.shells.get(id);
    if (!end) this.shells.set(id, (end = {}));
    return end;
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    // First what `read_bash` / `stop_bash` say about commands started earlier.
    for (const call of this.calls.values()) {
      const args = obj(call.args);
      const shellId = str(args.shellId) ?? str(args.sessionId);
      if (!shellId || !call.done) continue;
      if (READ_SHELL.has(call.name)) {
        const text = resultText(call.done);
        const exit = copilotExitMarker(text);
        if (exit !== undefined) {
          const end = this.shell(shellId);
          end.exit = exit;
          end.output = `${end.output ?? ""}${text}`;
        } else if (text) {
          const end = this.shell(shellId);
          end.output = `${end.output ?? ""}${text}`;
        }
      } else if (STOP_SHELL.has(call.name) && call.done.success !== false) {
        const end = this.shell(shellId);
        if (end.exit === undefined) end.stopped = true;
      }
    }
    const agents = new Set<string>();
    for (const call of this.calls.values()) {
      this.session.toolCalls++;
      const at = call.end ?? call.start;
      this.span(call.start);
      this.span(call.end);
      if (call.start !== undefined && (this.session.firstCall === undefined || call.start < this.session.firstCall)) this.session.firstCall = call.start;
      if (call.agent) agents.add(call.agent);
      for (const touch of this.touches(call)) {
        if (at !== undefined) touch.at = at;
        this.session.touches.push(touch);
      }
    }
    this.session.subagents += agents.size;
    this.calls.clear();
    return this.session;
  }

  private touches(call: Call): Touch[] {
    const name = call.name;
    const args = obj(call.args);
    const done = call.done;
    const failed = done !== undefined && done.success === false;
    if (name === "str_replace_editor") {
      const command = str(args.command);
      if (command === "view") return this.read(name, args, failed);
      if (command === "create" || command === "str_replace" || command === "insert") return this.edit(name, command, args, done, failed);
      return [];
    }
    if (name === "apply_patch") return this.patch(name, call.args, done, failed);
    if (EDIT.has(name)) return this.edit(name, name, args, done, failed);
    if (READ.has(name)) return this.read(name, args, failed);
    if (SEARCH.has(name)) {
      const given = [...arr(args.paths), args.paths, args.path].map(str).filter((p): p is string => !!p);
      return [{ tool: name, kind: "search", paths: given.length > 0 ? [...new Set(given.map((p) => this.resolve(p)))] : [this.base] }];
    }
    if (RUN.has(name)) {
      const command = str(args.command);
      if (!command) return [];
      const touch: Touch = { tool: name, kind: "run", paths: [], command };
      this.runEnd(touch, args, done);
      return [touch];
    }
    return [];
  }

  private read(name: string, args: Record<string, unknown>, failed: boolean): Touch[] {
    const file = str(args.path);
    return file ? [{ tool: name, kind: "read", paths: [this.resolve(file)], ...(failed ? { failed: true } : {}) }] : [];
  }

  /** The files an edit changed (several for a patch), with line counts and test signals. */
  private edit(name: string, command: string, args: Record<string, unknown>, done: Record<string, unknown> | undefined, failed: boolean): Touch[] {
    const file = str(args.path);
    if (!file) return [];
    const base = { tool: name, kind: "edit" as const, paths: [this.resolve(file)], ...(failed ? { failed: true } : {}) };
    const diff = str(obj(done?.result).detailedContent);
    const lines = diff && diff.includes("@@") ? unifiedDiffLines(diff) : undefined;
    if (command === "create") {
      const written = split(args.file_text);
      const touch: Touch = { ...base, added: lines ? lines.added.length : written.length, removed: lines ? lines.removed.length : 0 };
      // `create` refuses a file that exists, so one it made is new.
      if (!failed) touch.created = true;
      return [withSignals(touch, lines?.added ?? written, lines?.removed ?? [])];
    }
    if (command === "insert") {
      const added = split(args.new_str);
      return [withSignals({ ...base, added: lines ? lines.added.length : added.length, removed: lines ? lines.removed.length : 0 }, lines?.added ?? added, lines?.removed ?? [])];
    }
    // edit, str_replace
    const before = typeof args.old_str === "string" ? args.old_str : "";
    const after = typeof args.new_str === "string" ? args.new_str : "";
    const counts = lines ? { added: lines.added.length, removed: lines.removed.length } : textDiffCounts(before, after);
    return [withSignals({ ...base, ...counts }, lines?.added ?? split(after), lines?.removed ?? split(before))];
  }

  /** `apply_patch`: the files in the patch it was given (Codex's envelope), marked by `fileEdits` when 1.0.1xx wrote them. */
  private patch(name: string, raw: unknown, done: Record<string, unknown> | undefined, failed: boolean): Touch[] {
    // A grammar tool: its arguments are the patch text itself (or, from a client that wraps it, `{ input }`).
    const given = obj(raw);
    const text = typeof raw === "string" ? raw : (str(given.input) ?? str(given.patch) ?? str(given.patchText) ?? "");
    // Paths a failed patch still wrote (1.0.1xx `fileEdits` on a partial failure).
    const committed = new Set(arr(done?.fileEdits).map((e) => str(obj(e).path)).filter((p): p is string => !!p).map((p) => this.resolve(p)));
    const out: Touch[] = [];
    for (const op of patchOpsIn(text)) {
      const target = this.resolve(op.moveTo ?? op.path);
      const notDone = failed && !committed.has(target);
      const flags = notDone ? { failed: true } : {};
      if (op.moveTo) {
        out.push({ tool: name, kind: "edit", paths: [this.resolve(op.path)], added: 0, removed: 0, deleted: true, ...flags });
        out.push({ tool: name, kind: "edit", paths: [target], added: op.added, removed: op.removed, ...(notDone ? {} : { created: true }), ...flags, ...(op.signals ? { signals: op.signals } : {}) });
        continue;
      }
      out.push({
        tool: name,
        kind: "edit",
        paths: [target],
        added: op.added,
        removed: op.removed,
        ...(op.op === "add" && !notDone ? { created: true } : {}),
        ...(op.op === "delete" ? { deleted: true } : {}),
        ...flags,
        ...(op.signals ? { signals: op.signals } : {}),
      });
    }
    return out;
  }

  /** How a command ended: its exit code and test summary, or why that is unknown. */
  private runEnd(touch: Touch, args: Record<string, unknown>, done: Record<string, unknown> | undefined): void {
    const asked = str(args.shellId) ?? str(args.sessionId);
    const background = args.mode === "async" || args.async === true || args.detach === true;
    const later = (id: string | undefined): ShellEnd | undefined => (id ? this.shells.get(id) : undefined);
    const ended = (end: ShellEnd | undefined, fallback: () => void): void => {
      if (end?.exit !== undefined) this.exited(touch, end.exit, end.output ?? "");
      else if (end?.stopped) touch.resultUnknown = COPILOT_STOPPED;
      else fallback();
    };
    if (!done) {
      // No result: a background command may still have ended later (a notification, read_bash).
      ended(later(asked), () => (touch.resultUnknown = COPILOT_NO_RESULT));
      return;
    }
    const text = resultText(done);
    const error = obj(done.error);
    if (done.success === false) {
      const code = str(error.code);
      if (code === "denied" || code === "rejected" || code === "cancelled") touch.notRun = true;
      else if (code === "interrupted") touch.resultUnknown = COPILOT_INTERRUPTED;
      else if (code === "timeout") touch.timedOut = true;
      else {
        const exit = num(obj(done.shellExecution).exitCode) ?? copilotExitMarker(text);
        if (exit !== undefined) this.exited(touch, exit, text);
        else runResult(touch, keep(text), true);
      }
      return;
    }
    const exit = num(obj(done.shellExecution).exitCode) ?? copilotExitMarker(text) ?? num(obj(obj(done.toolTelemetry).metrics).exit_code);
    if (exit !== undefined) {
      this.exited(touch, exit, text);
      return;
    }
    const shell = shellIdIn(text);
    const id = shell?.id ?? asked ?? str(obj(obj(done.result).structuredContent).shellId);
    if (shell?.how === "background" || (background && !shell)) {
      ended(later(id), () => (touch.background = true));
      return;
    }
    if (shell?.how === "running") {
      ended(later(id), () => (touch.resultUnknown = COPILOT_STILL_RUNNING));
      return;
    }
    touch.resultUnknown = COPILOT_NO_EXIT;
  }

  /** A command that ended with `exit`: its output's test summary too. */
  private exited(touch: Touch, exit: number, output: string): void {
    const text = keep(output);
    runResult(touch, exit === 0 ? text : `Exit code ${exit}\n${text}`, exit !== 0);
  }
}

/** The text of a tool result: the full one kept for display, else the one the model saw, else the error. */
function resultText(done: Record<string, unknown>): string {
  const result = obj(done.result);
  return str(result.detailedContent) ?? str(result.content) ?? str(obj(done.error).message) ?? "";
}

/** Parses a whole session log held in memory (tests, small files). */
export function parseCopilotSession(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new CopilotSession(cwd, into, meta);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

/**
 * Copilot CLI's state folders: `$VIBE_ATLAS_COPILOT_DIR` (ours, for tests and unusual installs; also
 * taken from this process's environment when `env` does not name it, so a test run that sets it
 * once never reads the real folder), else `$COPILOT_HOME`, `~/.copilot` and, for releases before
 * 1.0, `$XDG_STATE_HOME/.copilot`.
 */
export function copilotHomes(env: Record<string, string | undefined> = process.env): string[] {
  const ours = env.VIBE_ATLAS_COPILOT_DIR || process.env.VIBE_ATLAS_COPILOT_DIR;
  if (ours) return [ours];
  const homes = [env.COPILOT_HOME, path.join(os.homedir(), ".copilot"), env.XDG_STATE_HOME ? path.join(env.XDG_STATE_HOME, ".copilot") : undefined];
  return [...new Set(homes.filter((h): h is string => !!h).map((h) => path.resolve(h)))];
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** The top-level `key: value` scalars of a `workspace.yaml` (Copilot CLI writes flat YAML). */
export function workspaceFields(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    // Greedy `(.*)` then a trailing space/tab trim done by hand: `(.*?)[ \t]*\r?$` backtracked
    // through a long blank run from every position (quadratic on `cwd: a<many spaces>b`).
    const m = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(raw);
    if (!m) continue;
    let value = m[2]!.replace(/\r$/, "");
    let end = value.length;
    while (end > 0 && (value.charCodeAt(end - 1) === 32 || value.charCodeAt(end - 1) === 9)) end--;
    value = value.slice(0, end);
    if (value === "" || value === "~" || value === "null" || value === "|" || value === ">" || /^[|>][+-]?\d*$/.test(value)) continue;
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      try {
        value = JSON.parse(value) as string;
      } catch {
        value = value.slice(1, -1);
      }
    } else if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) value = value.slice(1, -1).replaceAll("''", "'");
    // `\s#` (one whitespace char) then `#`: `\s+#` backtracked through a long blank run from every position.
    else value = value.replace(/\s#.*$/, "");
    out[m[1]!] = value;
  }
  return out;
}

/** The first event of a log (`session.start`), read from its first 64 KB. */
async function firstEvent(file: string): Promise<Record<string, unknown> | undefined> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const text = stripBom(buffer.toString("utf8", 0, bytesRead));
    const newline = text.indexOf("\n");
    return obj(JSON.parse(newline >= 0 ? text.slice(0, newline) : text));
  } catch {
    return undefined;
  } finally {
    await handle?.close();
  }
}

/** Whether a file is a Copilot CLI session log: its first line is `session.start` from `copilot-agent`. */
export async function isCopilotSession(file: string): Promise<boolean> {
  const first = await firstEvent(file);
  if (!first || first.type !== "session.start") return false;
  const data = obj(first.data);
  return data.producer === "copilot-agent" || (typeof data.copilotVersion === "string" && typeof data.sessionId === "string");
}

interface Found extends SessionFile {
  /** `session-state/<id>/events.jsonl` (newer) or `session-state/<id>.jsonl`. */
  layout: "dir" | "file";
}

/** Every session log under each home, with the folder it was started in when the log or `workspace.yaml` names it. */
async function allSessions(env: Record<string, string | undefined>): Promise<Found[]> {
  const found = new Map<string, Found>();
  for (const home of copilotHomes(env)) {
    const state = path.join(home, "session-state");
    for (const entry of await fs.readdir(state, { withFileTypes: true }).catch(() => [])) {
      let file: string;
      let id: string;
      let layout: Found["layout"];
      let cwd: string | undefined;
      let modified: number | undefined;
      if (entry.isDirectory()) {
        file = path.join(state, entry.name, "events.jsonl");
        id = entry.name;
        layout = "dir";
        const yaml = workspaceFields(await fs.readFile(path.join(state, entry.name, "workspace.yaml"), "utf8").catch(() => ""));
        cwd = str(yaml.cwd);
        if (yaml.id) id = yaml.id;
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        file = path.join(state, entry.name);
        id = entry.name.slice(0, -".jsonl".length);
        layout = "file";
      } else continue;
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) continue;
      modified = stat.mtimeMs;
      if (!cwd) {
        const first = await firstEvent(file);
        if (!first || first.type !== "session.start") continue;
        cwd = str(obj(obj(first.data).context).cwd);
        id = str(obj(first.data).sessionId) ?? id;
      }
      if (!cwd) continue; // the one-file log of 0.0.3xx does not say where it ran
      const seen = found.get(id);
      if (seen && (seen.layout === "dir" || layout === "file")) continue;
      found.set(id, { id, file, modified, agent: "copilot", cwd, layout });
    }
  }
  return [...found.values()];
}

/**
 * The Copilot CLI sessions recorded for `dirs` (the folder as given and its real path), newest
 * first. Only sessions started in that exact folder; sub-agents are in the session's own log.
 */
export async function findCopilotSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const targets = [...new Set(dirs.map((d) => path.resolve(d)))];
  if (targets.length === 0) return [];
  return (await allSessions(env))
    .filter((s) => targets.some((t) => samePath(path.resolve(s.cwd!), t)))
    .sort((a, b) => b.modified - a.modified)
    .map(({ layout: _layout, ...file }) => file);
}

/** The folders of the newest Copilot CLI sessions on this machine, newest first. */
export async function newestCopilotFolders(env: Record<string, string | undefined> = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  const best = new Map<string, number>();
  for (const s of await allSessions(env)) best.set(s.cwd!, Math.max(best.get(s.cwd!) ?? 0, s.modified));
  return [...best.entries()]
    .map(([dir, modified]) => ({ dir, modified }))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, max);
}

// ---------------------------------------------------------------------------------------------
// Reading one session

/** Reads a Copilot CLI session log (its sub-agents are in it), and its title from `workspace.yaml`. */
export async function loadCopilotSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const parser = new CopilotSession(session.cwd ?? fallbackCwd, undefined, meta);
  let yaml: Record<string, string> = {};
  if (path.basename(session.file) === "events.jsonl") {
    yaml = workspaceFields(await fs.readFile(path.join(path.dirname(session.file), "workspace.yaml"), "utf8").catch(() => ""));
    const title = str(yaml.name) ?? str(yaml.summary);
    if (meta && title) {
      meta.title = title.trim();
      meta.titleKind = yaml.user_named === "true" ? "custom" : "ai";
    }
  }
  await forEachLineBytes(session.file, (line) => parser.lineBytes(line));
  const parsed = parser.finish();
  // A log given by path (`--session .../events.jsonl`) is named after its file: use the session's own id.
  parsed.id = session.id === "events" ? (parser.sessionId ?? str(yaml.id) ?? path.basename(path.dirname(session.file))) : session.id;
  if (!session.cwd && parser.startCwd) parsed.cwd = parser.startCwd;
  if (parsed.end === undefined && session.modified > 0) parsed.end = session.modified;
  return parsed;
}
