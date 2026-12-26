/**
 * Codex sessions for `recap`: what a Codex session edited, read from its rollout files.
 *
 * Codex writes each session as JSONL under `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl`
 * (default `~/.codex`), filed by date, not by folder: the first line (`session_meta`) names the
 * folder (`cwd`). Sub-agents get their own file whose `session_meta` names the parent
 * (`parent_thread_id`).
 *
 * Open Interpreter (github.com/openinterpreter/openinterpreter, tag `rust-v0.0.71`, commit
 * `cc09c2e`) is a distribution fork of Codex and keeps this rollout format: its home is
 * `$INTERPRETER_HOME` or `~/.openinterpreter` (`CODEX_HOME` is deliberately ignored,
 * `codex-rs/utils/home-dir/src/lib.rs`), with the same `sessions/YYYY/MM/DD/rollout-*.jsonl`
 * files (`codex-rs/rollout/src/recorder.rs`, `rollout_file_name.rs`) and the same tool names
 * (`apply_patch`, `exec_command`; `codex-rs/core/src/tools/handlers/`). Both agents therefore use
 * this one reader, told apart by the home folder their sessions live in.
 *
 * Codex edits files with `apply_patch`, whose input is a patch envelope:
 *
 *     *** Begin Patch
 *     *** Update File: src/app.ts      (or Add File / Delete File; Update may add "*** Move to: x")
 *     @@
 *     -old line
 *     +new line
 *     *** End Patch
 *
 * The envelope turns up in different places depending on the Codex version and surface. It counts
 * as an edit only where it is the input of `apply_patch`:
 * - a `custom_tool_call` named `apply_patch` whose `input` is the envelope itself;
 * - a `function_call` (`apply_patch` with `{ input }`, `shell` with `{ command: ["apply_patch", ...] }`,
 *   `exec_command` with `{ cmd: "apply_patch <<'EOF' ... EOF" }`) whose `arguments` is JSON text;
 * - a `local_shell_call` whose `action.command` is an argument list;
 * - a `custom_tool_call` named `exec` (or a `js` function) running a script that holds the envelope
 *   in a string literal and calls `tools.apply_patch(...)`: there the newlines are escaped (`\n`),
 *   once or more, and are decoded before parsing. This last shape is the one in the Codex Desktop
 *   sessions this was built against.
 * In a shell command, the envelope must follow `apply_patch` as its heredoc (`apply_patch <<'EOF'`)
 * or its quoted argument: a command that writes a patch into a file (`cat > doc.md <<'EOF'`, a
 * how-to with an example patch) edits that file, which git then shows, not the files the example
 * names. In a script, an envelope outside the scripts' commands counts when the script calls
 * `apply_patch(`.
 * A patch whose result says it failed verification changed nothing, as Codex checks the whole
 * patch before writing. Files are counted from the envelopes; when a session has none, the
 * `FileChange` items Codex logs as events (`event_msg` / `item_completed`) are used instead.
 *
 * Codex logs no file reads or searches as such (it reads with shell commands), so a Codex recap
 * has edits and commands, not reads. Only structure is read: paths, line counts, command lines for
 * the risk rules. Parsing is pure ({@link CodexTranscript}); the disk is touched only by
 * {@link findCodexSessions} and {@link loadCodexSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { forEachLineBytes, runResult, stripBom, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";
import { exitCodeIn, testSignals, type TestSignals } from "./session-checks.ts";

/** One file operation of an `apply_patch` envelope. */
export interface PatchOp {
  op: "add" | "update" | "delete";
  /** As written in the patch (absolute or relative to the call's working folder). */
  path: string;
  /** `*** Move to:` on an update: the file's new path. */
  moveTo?: string;
  added: number;
  removed: number;
  /** Skip markers and assertions on the lines it adds and removes (counts only). */
  signals?: TestSignals;
}

const BEGIN = "*** Begin Patch";
const END = "*** End Patch";

/** Undoes one level of JavaScript / JSON string escaping. */
export function unescapeOnce(text: string): string {
  return text.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, c: string) => {
    if (c.length > 1) return String.fromCharCode(parseInt(c.slice(1), 16));
    switch (c) {
      case "n": return "\n";
      case "r": return "\r";
      case "t": return "\t";
      case "b": return "\b";
      case "f": return "\f";
      case "v": return "\v";
      case "0": return "\0";
      default: return c;
    }
  });
}

/**
 * The patch envelopes in a piece of text, decoded to plain lines. An envelope starts where
 * `*** Begin Patch` opens a line or a string (not inside a patch line: a `+*** Begin Patch` is
 * a file's content, such as a test fixture being added) and ends at the first `*** End Patch`
 * that opens a line, or at the end of the text. When the newline after `*** Begin Patch` is
 * escaped (the envelope sits in a string literal, perhaps a string inside a string), it is
 * decoded as many times as it takes.
 */
export function findPatchEnvelopes(text: string, accept?: (text: string, begin: number) => boolean): string[] {
  const found: string[] = [];
  let from = 0;
  while (from < text.length) {
    const begin = text.indexOf(BEGIN, from);
    if (begin < 0) break;
    from = begin + BEGIN.length;
    if (accept && !accept(text, begin)) continue;
    const before = begin === 0 ? "" : text[begin - 1]!;
    const escapedBefore = before === "n" && begin >= 2 && text[begin - 2] === "\\";
    if (before !== "" && before !== "\n" && before !== "\r" && before !== '"' && before !== "'" && before !== "`" && !escapedBefore) continue;
    // How the newline after the marker is written: a real newline, or "\n", "\\n" ... escaped once per level.
    const head = text.slice(from, from + 40);
    const escaped = /^(?:\\+r)?(\\+)n/.exec(head);
    if (!escaped && !/^\r?\n/.test(head)) continue;
    const newline = escaped ? `${escaped[1]}n` : "\n";
    // The end marker opens a line written the same way.
    let end = -1;
    for (let at = text.indexOf(END, from); at >= 0; at = text.indexOf(END, at + END.length)) {
      if (text.slice(Math.max(0, at - newline.length), at) === newline || (newline === "\n" && text[at - 1] === "\r")) {
        end = at + END.length;
        break;
      }
    }
    let body = text.slice(begin, end < 0 ? text.length : end);
    for (let level = 0; level < 4 && !/^\*\*\* Begin Patch\r?\n/.test(body); level++) body = unescapeOnce(body);
    if (/^\*\*\* Begin Patch\r?\n/.test(body)) found.push(body);
    if (end > 0) from = end;
  }
  return found;
}

/** The file operations of one decoded envelope, with the lines each adds and removes. */
export function parsePatch(envelope: string): PatchOp[] {
  const ops: PatchOp[] = [];
  const lines = new Map<PatchOp, { added: string[]; removed: string[] }>();
  let current: PatchOp | undefined;
  const start = (op: PatchOp["op"], file: string) => {
    current = { op, path: file.trim(), added: 0, removed: 0 };
    if (current.path) {
      ops.push(current);
      lines.set(current, { added: [], removed: [] });
    } else current = undefined;
  };
  for (const raw of envelope.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line === END) break;
    if (line.startsWith("*** Add File: ")) start("add", line.slice(14));
    else if (line.startsWith("*** Update File: ")) start("update", line.slice(17));
    else if (line.startsWith("*** Delete File: ")) start("delete", line.slice(17));
    else if (line.startsWith("*** Move to: ") && current) current.moveTo = line.slice(13).trim() || undefined;
    else if (!current || line.startsWith("***") || line.startsWith("@@")) continue;
    else if (line.startsWith("+")) {
      current.added++;
      lines.get(current)!.added.push(line.slice(1));
    } else if (line.startsWith("-")) {
      current.removed++;
      lines.get(current)!.removed.push(line.slice(1));
    }
  }
  for (const op of ops) {
    const { added, removed } = lines.get(op)!;
    const signals = testSignals(added, removed);
    if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) op.signals = signals;
  }
  return ops;
}

/** Every file operation in every envelope in `text` (those `accept` takes, when given). */
export function patchOpsIn(text: string, accept?: (text: string, begin: number) => boolean): PatchOp[] {
  if (!text.includes(BEGIN)) return [];
  return findPatchEnvelopes(text, accept).flatMap(parsePatch);
}

/**
 * The end of a shell command that hands what follows to `apply_patch`: a heredoc
 * (`apply_patch <<'EOF'` and its newline, escaped or not) or an opening quote.
 */
const APPLY_PATCH_INPUT = /\bapply_patch\s*(?:<<-?\s*(['"]?)[\w.-]+\1[ \t]*(?:\\+r)?(?:\r?\n|\\+n)|\$?['"`])$/;

/** Whether the envelope at `begin` in a shell command is the input of `apply_patch`. */
export function isApplyPatchInput(text: string, begin: number): boolean {
  return APPLY_PATCH_INPUT.test(text.slice(Math.max(0, begin - 200), begin));
}

/** `cmd: "..."` string literals in a script, as written. */
const SCRIPT_CMD = /["']?\bcmd["']?\s*:\s*("(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|`[^`]*`)/g;

/**
 * The file operations of the patches one tool argument string hands to `apply_patch`: in the
 * commands it holds (a script's `cmd` literals, or the string as a command), only envelopes that
 * are `apply_patch`'s input; elsewhere in a script, every envelope when it calls `apply_patch(`.
 */
export function patchOpsInCall(text: string): PatchOp[] {
  if (!text.includes(BEGIN)) return [];
  const ops = scriptCommands(text).flatMap((command) => patchOpsIn(command, isApplyPatchInput));
  const rest = text.replace(SCRIPT_CMD, "cmd: ''");
  if (/\bapply_patch\s*\(/.test(rest)) return [...ops, ...patchOpsIn(rest)];
  return [...ops, ...patchOpsIn(rest, isApplyPatchInput)];
}

/** Every string in a value (arguments are objects, arrays, strings), at most `max` of them. */
function strings(value: unknown, out: string[] = [], max = 200): string[] {
  if (out.length >= max) return out;
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out, max);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out, max);
  return out;
}

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);

function time(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** An argument list as one command line: `bash -lc "x"` is `x`. */
function argvCommand(argv: unknown): string | undefined {
  if (!Array.isArray(argv) || !argv.every((a) => typeof a === "string")) return undefined;
  const list = argv as string[];
  if (list.length >= 3 && /(^|\/)(ba|z|da)?sh$/.test(list[0]!) && /^-\w*c$/.test(list[1]!)) return list[2];
  return list.join(" ") || undefined;
}

/** `cmd: "..."` values in a script (Codex's `exec` tool calls `tools.exec_command({ cmd })`). */
function scriptCommands(code: string): string[] {
  const out: string[] = [];
  const re = new RegExp(SCRIPT_CMD.source, "g");
  for (let m = re.exec(code); m; m = re.exec(code)) out.push(unescapeOnce(m[1]!.slice(1, -1)));
  return out;
}

/** A command that only runs `apply_patch` (perhaps after a `cd`): an edit, not a shell command. */
const ONLY_APPLY_PATCH = /^\s*(cd\s+[^;&|]+(&&|;)\s*)?apply_patch\b/;

/** Replaces each envelope in a command with `<patch>`, for the risk rules and printing. */
function withoutPatches(command: string): string {
  return command.replace(/\*\*\* Begin Patch[\s\S]*?(\*\*\* End Patch|$)/g, "<patch>");
}

/** Whether a tool result says the patch was refused (Codex verifies the whole patch before writing). */
function patchFailed(output: string, dedicated: boolean): boolean {
  if (/apply_patch verification failed|failed to apply patch|invalid patch|invalid hunk/i.test(output)) return true;
  if (!dedicated) return false;
  // A dedicated apply_patch call (or a command that only runs it) reports an exit code.
  try {
    const parsed = JSON.parse(output) as { metadata?: { exit_code?: unknown } };
    if (typeof parsed?.metadata?.exit_code === "number") return parsed.metadata.exit_code !== 0;
  } catch {
    // plain text
  }
  const code = /(?:exited with code|exit code:?)\s*(\d+)/i.exec(output);
  if (code) return code[1] !== "0";
  return /^(error|apply_patch: error)\b/i.test(output.trim());
}

/** The text of a tool result: a string, or a list of `{ type, text }` parts. */
function outputText(output: unknown): string {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) return output.map((p) => (p && typeof p === "object" ? str((p as { text?: unknown }).text) ?? "" : "")).join("\n");
  if (output && typeof output === "object") return outputText((output as { content?: unknown; output?: unknown }).content ?? (output as { output?: unknown }).output);
  return "";
}

interface PendingCall {
  edits: Touch[];
  dedicated: boolean;
  /** The shell commands the call ran: how they ended comes with the output (one command only). */
  runs: Touch[];
  /** A `write_stdin` poll of a command still running: its output may say how that command ended. */
  polls?: Touch;
}

/** "Process running with session ID N": the command goes on; `write_stdin` with that `session_id` reads on. */
const RUNNING = /Process running with session ID (\d+)/i;

/** How a Codex command ended, from its output: `metadata.exit_code`, "Process exited with code N" or "Exit code: N". */
function codexRunResult(touch: Touch, output: string): void {
  // Still running: Codex hands back a session to poll; the end is in a `write_stdin` call's output.
  if (RUNNING.test(output.slice(0, 400))) return;
  let code: number | undefined;
  try {
    const parsed = JSON.parse(output) as { metadata?: { exit_code?: unknown }; output?: unknown };
    if (typeof parsed?.metadata?.exit_code === "number") {
      code = parsed.metadata.exit_code;
      if (typeof parsed.output === "string") output = parsed.output;
    }
  } catch {
    // plain text
  }
  code ??= exitCodeIn(output);
  if (code === undefined) {
    // Never started: Codex could not spawn it ("exec_command failed: CreateProcess ..."), or the person said no.
    if (/^\s*(?:exec_command failed\b|[^\n]*\brejected by user\b)/i.test(output)) touch.notRun = true;
    return;
  }
  // Same rules as a Claude Code result: an exit code, and a test runner's own summary.
  runResult(touch, code === 0 ? output : `Exit code ${code}\n${output}`, code !== 0);
}

/** Lines added and removed by a unified diff (`+++` / `---` headers set aside). */
function unifiedCounts(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) added++;
    else if (line.startsWith("-") && !line.startsWith("---")) removed++;
  }
  return { added, removed };
}

/** Quick test before JSON.parse: the lines a recap needs carry one of these. */
const WANTED = ['"session_meta"', '"turn_context"', '"function_call', '"custom_tool_call', '"local_shell_call"', '"FileChange"'];
const WANTED_BYTES = WANTED.map((w) => Buffer.from(w));
const B_FUNCTION_OUTPUT = Buffer.from('"function_call_output"');
const B_CUSTOM_OUTPUT = Buffer.from('"custom_tool_call_output"');
const B_CALL_ID = Buffer.from('"call_id":"');
const B_USER_MESSAGE = Buffer.from('"user_message"');
const B_TIMESTAMP = Buffer.from('"timestamp":"');
const B_ROLE_USER = Buffer.from('"role":"user"');
const B_MESSAGE = Buffer.from('"message"');

/**
 * Parses a Codex rollout one line at a time (rollouts reach hundreds of MB, so the file is never
 * held whole). Feed every line to {@link line}, then call {@link finish}.
 */
export class CodexTranscript {
  readonly session: ParsedSession;
  /** Folder of the current turn: relative paths and commands resolve against it. */
  private cwd: string | undefined;
  private readonly pending = new Map<string, PendingCall>();
  /**
   * Commands still running, by the session ID Codex gave them. A long command (a test suite) ends
   * in the output of a later `write_stdin` poll, not in its own: without this its exit code and
   * test summary were never read (about 1 command in 12 in the rollouts this was checked against).
   */
  private readonly running = new Map<string, Touch>();
  private readonly fileChanges: Touch[] = [];
  private envelopeEdits = 0;
  /** `session_meta.parent_thread_id`: this rollout is a sub-agent's. */
  parent?: string;
  /** Prompt texts already counted. */
  private readonly countedPrompts = new Set<string>();

  /** @param meta - collects the first prompt when it asks for one (`wantPrompt`); Codex's titles live in its session index. */
  constructor(private readonly fallbackCwd: string, into?: ParsedSession, private readonly meta?: TranscriptMeta, agent: CodexLikeAgent = "codex") {
    this.session = into ?? { id: "", agent, toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = agent;
  }

  /** A person's prompt text: a `user_message` event, or a user message item that is not the injected context. */
  private promptSaid(text: string): string | undefined {
    if (!text.includes('"user_message"') && !(text.includes('"role":"user"') && text.includes('"message"'))) return undefined;
    let entry: { type?: unknown; payload?: Record<string, unknown> };
    try {
      entry = JSON.parse(text);
    } catch {
      return undefined;
    }
    const payload = entry?.payload ?? {};
    let said: string | undefined;
    if (entry.type === "event_msg" && payload.type === "user_message") said = str(payload.message);
    else if (entry.type === "response_item" && payload.type === "message" && payload.role === "user") said = outputText(payload.content);
    said = said?.trim();
    // Codex sends the folder's AGENTS.md and an <environment_context> block as user messages first.
    if (!said || said.startsWith("<") || /^#\s*AGENTS\.md\b/i.test(said)) return undefined;
    return said;
  }

  /** The first prompt: a `user_message` event, or a user message item that is not the injected context. */
  private promptLine(text: string, meta: TranscriptMeta): void {
    const said = this.promptSaid(text);
    if (said !== undefined) meta.prompt = said;
  }

  /** Counts a person's prompt once: a turn can appear as both an event and a user message item. */
  private countPrompt(said: string, line: string): void {
    const key = `${line.match(/"timestamp":"([^"]+)"/)?.[1] ?? ""}\u0000${said}`;
    if (this.countedPrompts.has(key)) return;
    this.countedPrompts.add(key);
    this.session.prompts = (this.session.prompts ?? 0) + 1;
  }

  /**
   * One line as bytes: decoded only when it can matter (a wanted entry type, or the first prompt
   * when asked for). A tool's output is skipped from its bytes unless it answers a patch.
   */
  bytes(line: Buffer): void {
    const has = (needle: Buffer) => line.indexOf(needle) >= 0;
    const userLine = has(B_USER_MESSAGE) || (has(B_ROLE_USER) && has(B_MESSAGE));
    const prompt = this.meta?.wantPrompt && this.meta.prompt === undefined && userLine;
    // A person's message: its time bounds the session, and a real prompt is counted.
    if (userLine) {
      const at = line.indexOf(B_TIMESTAMP);
      if (at >= 0) {
        const from = at + B_TIMESTAMP.length;
        this.prompted(time(line.toString("latin1", from, line.indexOf(34, from))));
      }
      const text = line.toString("utf8");
      const said = this.promptSaid(text);
      if (said !== undefined) this.countPrompt(said, text);
    }
    if (!prompt) {
      if (!WANTED_BYTES.some(has)) return;
      if (has(B_FUNCTION_OUTPUT) || has(B_CUSTOM_OUTPUT)) {
        const at = line.indexOf(B_CALL_ID);
        if (at < 0) return;
        const from = at + B_CALL_ID.length;
        if (!this.pending.has(line.toString("latin1", from, line.indexOf(34, from)))) return;
      }
    }
    const end = line.length > 0 && line[line.length - 1] === 13 ? line.length - 1 : line.length;
    this.line(line.toString("utf8", 0, end));
  }

  private prompted(at: number | undefined): void {
    if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
  }

  line(text: string): void {
    if (this.meta?.wantPrompt && this.meta.prompt === undefined) this.promptLine(text, this.meta);
    const userLine = text.includes('"user_message"') || (text.includes('"role":"user"') && text.includes('"message"'));
    if (userLine) {
      this.prompted(time(text.match(/"timestamp":"([^"]+)"/)?.[1]));
      const said = this.promptSaid(text);
      if (said !== undefined) this.countPrompt(said, text);
    }
    if (!WANTED.some((w) => text.includes(w))) return;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(text);
    } catch {
      return;
    }
    if (!entry || typeof entry !== "object") return;
    const payload = (entry.payload && typeof entry.payload === "object" ? entry.payload : {}) as Record<string, unknown>;
    const at = time(entry.timestamp);
    const span = (ms: number | undefined) => {
      if (ms === undefined) return;
      this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
      this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
    };
    if (entry.type === "session_meta") {
      if (!this.session.id) this.session.id = str(payload.id) ?? "";
      const cwd = str(payload.cwd);
      if (cwd) {
        this.cwd ??= cwd;
        this.session.cwd ??= cwd;
      }
      this.parent = str(payload.parent_thread_id);
      span(time(payload.timestamp) ?? at);
      return;
    }
    if (entry.type === "turn_context") {
      this.cwd = str(payload.cwd) ?? this.cwd;
      this.session.cwd ??= this.cwd;
      return;
    }
    if (entry.type === "event_msg" && payload.type === "item_completed") {
      if (this.fileChange(payload.item, at)) span(at);
      return;
    }
    if (entry.type !== "response_item") return;
    const kind = payload.type;
    if (kind === "function_call_output" || kind === "custom_tool_call_output") {
      const id = str(payload.call_id);
      const call = id ? this.pending.get(id) : undefined;
      if (!call) return;
      this.pending.delete(id!);
      const text = outputText(payload.output);
      const failed = call.edits.length > 0 && patchFailed(text, call.dedicated);
      for (const touch of call.edits) {
        if (at !== undefined) touch.at = at;
        if (failed) touch.failed = true;
      }
      // A script running several commands reports one result: it says nothing of each one.
      const run = call.polls ?? (call.runs.length === 1 ? call.runs[0]! : undefined);
      if (run) {
        const still = RUNNING.exec(text.slice(0, 400));
        if (still) this.running.set(still[1]!, run);
        else {
          for (const [sid, waiting] of this.running) if (waiting === run) this.running.delete(sid);
          codexRunResult(run, text);
        }
      }
      span(at);
      return;
    }
    if (kind !== "function_call" && kind !== "custom_tool_call" && kind !== "local_shell_call") return;
    this.session.toolCalls++;
    span(at);
    if (at !== undefined && (this.session.firstCall === undefined || at < this.session.firstCall)) this.session.firstCall = at;
    const name = str(payload.name) ?? (kind === "local_shell_call" ? "shell" : "");
    let args: unknown;
    let commands: string[] = [];
    if (kind === "function_call") {
      const raw = typeof payload.arguments === "string" ? payload.arguments : "";
      try {
        args = JSON.parse(raw);
      } catch {
        args = raw;
      }
    } else if (kind === "custom_tool_call") {
      args = typeof payload.input === "string" ? payload.input : "";
    } else {
      args = payload.action;
    }
    const given = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
    const workdir = str(given.workdir) ?? str(given.working_directory) ?? str(given.cwd) ?? this.cwd ?? this.fallbackCwd;
    // What the call ran in a shell, for the command count and the risk rules.
    if (name === "exec_command") commands = [str(given.cmd) ?? ""].filter(Boolean);
    else if (kind === "local_shell_call" || name === "shell" || name === "container.exec" || name === "shell_command") {
      commands = [str(given.command) ?? argvCommand(given.command) ?? ""].filter(Boolean);
    } else if (typeof args === "string" && name !== "apply_patch") commands = scriptCommands(args);
    else if (typeof given.code === "string") commands = scriptCommands(given.code);

    // Patches handed to apply_patch: the apply_patch tool's input, or a call whose argument list
    // runs apply_patch; else only envelopes a command or script gives to apply_patch.
    const argv = Array.isArray(given.command) ? given.command : undefined;
    const runsApplyPatch = name === "apply_patch" || (typeof argv?.[0] === "string" && /(^|\/)apply_patch$/.test(argv[0]));
    const ops = strings(args).flatMap((text) => (runsApplyPatch ? patchOpsIn(text) : patchOpsInCall(text)));
    const dedicated = name === "apply_patch" || (commands.length > 0 && commands.every((c) => ONLY_APPLY_PATCH.test(c)));
    const edits: Touch[] = [];
    for (const op of ops) {
      const file = path.resolve(workdir, op.path);
      if (op.moveTo) {
        edits.push({ tool: "apply_patch", kind: "edit", paths: [file], added: 0, removed: 0, deleted: true });
        edits.push({ tool: "apply_patch", kind: "edit", paths: [path.resolve(workdir, op.moveTo)], added: op.added, removed: op.removed, created: true });
      } else {
        edits.push({
          tool: "apply_patch",
          kind: "edit",
          paths: [file],
          added: op.added,
          removed: op.removed,
          created: op.op === "add",
          ...(op.op === "delete" ? { deleted: true } : {}),
          ...(op.signals ? { signals: op.signals } : {}),
        });
      }
    }
    for (const touch of edits) {
      touch.at = at;
      this.session.touches.push(touch);
    }
    this.envelopeEdits += edits.length;
    const runs: Touch[] = [];
    for (const command of commands) {
      if (ops.length > 0 && ONLY_APPLY_PATCH.test(command)) continue;
      const run: Touch = { at, tool: name || "shell", kind: "run", paths: [], command: withoutPatches(command) };
      runs.push(run);
      this.session.touches.push(run);
    }
    const id = str(payload.call_id);
    if (id && (edits.length > 0 || runs.length > 0)) this.pending.set(id, { edits, dedicated, runs });
    else if (id && name === "write_stdin") {
      const polled = this.running.get(String(given.session_id ?? ""));
      if (polled) this.pending.set(id, { edits, dedicated, runs, polls: polled });
    }
  }

  /** A `FileChange` item: kept aside, used only when the session has no envelopes. True when it was one. */
  private fileChange(item: unknown, at: number | undefined): boolean {
    const it = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    if (it.type !== "FileChange" || (it.status !== undefined && it.status !== "completed")) return false;
    const changes = it.changes && typeof it.changes === "object" ? (it.changes as Record<string, unknown>) : {};
    const base = this.cwd ?? this.fallbackCwd;
    for (const [file, change] of Object.entries(changes)) {
      const c = change && typeof change === "object" ? (change as Record<string, unknown>) : {};
      const type = String(c.type ?? "");
      const counts = typeof c.unified_diff === "string" ? unifiedCounts(c.unified_diff) : { added: typeof c.content === "string" ? c.content.split("\n").filter((l, i, a) => l !== "" || i < a.length - 1).length : 0, removed: 0 };
      const moved = str(c.move_path);
      const touch: Touch = { at, tool: "apply_patch", kind: "edit", paths: [path.resolve(base, moved ?? file)], ...counts, created: type === "add" || type === "create" || !!moved };
      if (type === "delete" || type === "remove") touch.deleted = true;
      if (moved) this.fileChanges.push({ at, tool: "apply_patch", kind: "edit", paths: [path.resolve(base, file)], added: 0, removed: 0, deleted: true });
      this.fileChanges.push(touch);
    }
    return true;
  }

  finish(): ParsedSession {
    if (this.envelopeEdits === 0 && this.fileChanges.length > 0) this.session.touches.push(...this.fileChanges);
    return this.session;
  }
}

/** Parses a whole rollout held in memory (tests, small files). */
export function parseCodexTranscript(text: string, fallbackCwd: string, into?: ParsedSession, agent: CodexLikeAgent = "codex"): ParsedSession {
  const parser = new CodexTranscript(fallbackCwd, into, undefined, agent);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

/** The two agents that read Codex's rollout format. */
export type CodexLikeAgent = "codex" | "open-interpreter";

/** Codex's home folder: `$CODEX_HOME`, else `~/.codex`. */
export function codexHome(env: Record<string, string | undefined> = process.env): string {
  return env.CODEX_HOME || path.join(os.homedir(), ".codex");
}

/**
 * Open Interpreter's home folder: `$INTERPRETER_HOME` as given, else `~/.openinterpreter`
 * (`codex-rs/utils/home-dir/src/lib.rs`, tag `rust-v0.0.71`: `CODEX_HOME` is deliberately ignored).
 */
export function openInterpreterHome(env: Record<string, string | undefined> = process.env): string {
  return env.INTERPRETER_HOME || path.join(os.homedir(), ".openinterpreter");
}

/** The home folder of one of the Codex-format agents. */
export function codexLikeHome(agent: CodexLikeAgent, env: Record<string, string | undefined> = process.env): string {
  return agent === "open-interpreter" ? openInterpreterHome(env) : codexHome(env);
}

/** Most rollout files whose first line is read when looking for a folder's sessions (newest first). */
const MAX_HEADS = 2000;

interface Head {
  id?: string;
  cwd?: string;
  parent?: string;
}

/** The `session_meta` on a rollout's first line (at most 1 MB is read). */
export async function readCodexHead(file: string): Promise<Head | null> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const chunks: Buffer[] = [];
    let total = 0;
    while (total < 1_048_576) {
      const buffer = Buffer.alloc(65_536);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, total);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      const newline = chunk.indexOf(10);
      chunks.push(newline >= 0 ? chunk.subarray(0, newline) : chunk);
      total += bytesRead;
      if (newline >= 0) break;
    }
    const entry = JSON.parse(stripBom(Buffer.concat(chunks).toString("utf8"))) as { type?: unknown; payload?: Record<string, unknown> };
    if (entry?.type !== "session_meta" || !entry.payload) return null;
    return { id: str(entry.payload.id), cwd: str(entry.payload.cwd), parent: str(entry.payload.parent_thread_id) };
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

async function rolloutFiles(dir: string, depth = 0, out: string[] = []): Promise<string[]> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && depth < 4) await rolloutFiles(full, depth + 1, out);
    else if (entry.isFile() && entry.name.endsWith(".jsonl")) out.push(full);
  }
  return out;
}

const within = (dir: string, roots: readonly string[]) =>
  roots.some((root) => {
    const rel = path.relative(path.resolve(root), path.resolve(dir));
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  });

/**
 * The Codex sessions that ran in `dirs` (or a folder inside them), newest first, each with its
 * sub-agents' rollouts in `children`. Sub-agent rollouts are not listed on their own.
 */
export async function findCodexSessions(
  dirs: readonly string[],
  env: Record<string, string | undefined> = process.env,
  /** Only sessions that ran in one of `dirs` itself, not in a folder inside it. */
  exact = false,
  agent: CodexLikeAgent = "codex",
): Promise<SessionFile[]> {
  const files = await rolloutFiles(path.join(codexLikeHome(agent, env), "sessions"));
  const stats = (
    await Promise.all(files.map(async (file) => ({ file, stat: await fs.stat(file).catch(() => null) })))
  ).filter((f): f is { file: string; stat: import("node:fs").Stats } => !!f.stat?.isFile());
  stats.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  const sessions: SessionFile[] = [];
  const children = new Map<string, string[]>();
  for (const { file, stat } of stats.slice(0, MAX_HEADS)) {
    const head = await readCodexHead(file);
    if (!head) continue;
    if (head.parent) {
      children.set(head.parent, [...(children.get(head.parent) ?? []), file]);
      continue;
    }
    if (!head.cwd || !(exact ? dirs.some((d) => path.resolve(d) === path.resolve(head.cwd!)) : within(head.cwd, dirs))) continue;
    const id = head.id ?? /([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/i.exec(file)?.[1] ?? path.basename(file, ".jsonl");
    sessions.push({ id, file, modified: stat.mtimeMs, agent, cwd: head.cwd });
  }
  for (const session of sessions) {
    const kids = children.get(session.id);
    if (kids) session.children = kids.sort();
  }
  return sessions;
}

async function feed(file: string, parser: CodexTranscript): Promise<void> {
  await forEachLineBytes(file, (line) => parser.bytes(line));
}

/** Whether a rollout file sits under Open Interpreter's `sessions/` folder (its home, not Codex's). */
export function isOpenInterpreterSessionFile(file: string, env: Record<string, string | undefined> = process.env): boolean {
  return within(file, [path.join(openInterpreterHome(env), "sessions")]);
}

/** Reads a Codex (or Open Interpreter) session and its sub-agents' rollouts, streaming each file. */
export async function loadCodexSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, agent: CodexLikeAgent = "codex"): Promise<ParsedSession> {
  const main = new CodexTranscript(fallbackCwd, undefined, meta, agent);
  await feed(session.file, main);
  const parsed = main.finish();
  parsed.id = session.id;
  for (const child of session.children ?? []) {
    const before = parsed.toolCalls;
    const sub = new CodexTranscript(parsed.cwd ?? fallbackCwd, parsed, undefined, agent);
    await feed(child, sub);
    sub.finish();
    // A sub-agent's own session_meta must not replace the parent's folder or id.
    if (parsed.toolCalls > before) parsed.subagents++;
  }
  parsed.id = session.id;
  return parsed;
}
