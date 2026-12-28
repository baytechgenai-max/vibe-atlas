/**
 * Session recap: what a coding agent touched in one session, read from the agent's own transcript.
 *
 * Live mode shows changes while you watch. An agent that runs for an hour while you are away
 * leaves nothing on the map but corner flags. Claude Code keeps every session as JSONL under
 * `~/.claude/projects/<folder>/<session>.jsonl` (sub-agents under `<session>/subagents/`), so the
 * whole session can be summed up afterwards, with no hook and nothing running at the time:
 * the files it edited and created (and how many lines), where in the tree, what it read and
 * searched, edits outside the folder, files worth a second look (CI, dependencies, secrets,
 * the agent's own instructions and permissions) and shell commands that push, delete or publish.
 *
 * Only documented transcript fields are read: `type`, `timestamp`, `cwd`, `sessionId`,
 * `message.content[]` blocks (`tool_use` with `id`, `name`, `input`; `tool_result` with
 * `tool_use_id`, `is_error`) and `toolUseResult` (`type: "create"`, `structuredPatch`,
 * `filenames`). Unknown lines are skipped. Parsing is pure; the file system is touched only by
 * {@link findClaudeSessions} and {@link loadClaudeSession}.
 */
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addSignals, checksIn, executedText, exitCodeIn, isTestPath, patchLines, testSignals, testSummary, type CheckKind, type Outcome, type TestSignals } from "./session-checks.ts";
import { commitsMadeIn, logEach, type Arrived } from "./session-commits.ts";
import { reviewOf, reviewText, type Review } from "./session-review.ts";
import { rangeNotes, rangeText, type RangeInfo } from "./git-range.ts";

/** The agents whose transcripts a recap reads. */
export type Agent = "claude-code" | "codex" | "open-interpreter" | "cursor" | "gemini" | "opencode" | "mimocode" | "copilot" | "cline" | "roo" | "kilo" | "aider" | "zed" | "continue" | "vscode" | "goose" | "qwen" | "kimi" | "crush" | "openhands" | "codewhale" | "omp" | "forge" | "pi" | "janus" | "reasonix" | "freehand" | "deepcode" | "vibe" | "amazon-q" | "codebuff" | "jcode" | "qoder" | "qodercn" | "droid" | "devin";

/** What a tool call did, as far as the recap is concerned. */
export type TouchKind = "edit" | "read" | "search" | "run";

export interface Touch {
  /** Unix ms of the result (or the call when the result has none). */
  at?: number;
  tool: string;
  kind: TouchKind;
  /** Absolute paths (edits, reads), or the searched paths for a search. */
  paths: string[];
  added?: number;
  removed?: number;
  /** `Write` reported a new file. */
  created?: boolean;
  /** The tool result was an error: the edit or read did not happen. */
  failed?: boolean;
  /** `Bash`: the command line. */
  command?: string;
  /** A search whose result listed files: `paths` are those files, not the searched folder. */
  listed?: boolean;
  /** An edit that deleted the file (Codex's `*** Delete File:`). */
  deleted?: boolean;
  /** A command: the exit code its result states (0 for a Claude Code result that is not an error). */
  exit?: number;
  /** A command: it was started in the background, so its result says nothing of how it ended. */
  background?: boolean;
  /**
   * A command whose result the transcript does not hold (Cursor's): why its outcome is unknown.
   * Its checks are "unknown" with this reason, never a pass or a failure.
   */
  resultUnknown?: string;
  /** A command: it never ran (refused by a person or the harness, or interrupted). */
  notRun?: boolean;
  /** A command: its result says it timed out. */
  timedOut?: boolean;
  /** A command that runs tests: pass or fail from the test runner's closing summary in its output. */
  summary?: Outcome;
  /** An edit: skip markers and assertions on the lines it added and removed (counts only). */
  signals?: TestSignals;
  /**
   * A command that is a check the agent itself ran, whose line does not say which kind (Aider's
   * `/test`, `/lint` and auto-lint / auto-test): the kind, for the checks list.
   */
  checkKind?: CheckKind;
  /** How the outcome is known when it is not from an exit code the log states (Aider's: no exit code is recorded, the outcome is read from what Aider wrote). */
  exitWhy?: string;
}

export interface ParsedSession {
  id: string;
  /** Set by `gitSession`: the changes come from git, not from an agent's transcript. */
  source?: "git";
  /** Set by `gitRangeSession` (`recap --git --base`): the commits of a pull request, base to head. */
  range?: RangeInfo;
  /** Whose transcript this is (Claude Code when unset). */
  agent?: Agent;
  since?: number;
  /** Folder the session ran in (`cwd` of its first entry). */
  cwd?: string;
  start?: number;
  end?: number;
  /**
   * The earliest message from the person (a prompt, a slash command): the agent did nothing before
   * it, so files and commits older than it are not the session's (see `commandChanges`).
   */
  firstPrompt?: number;
  /** The first tool call, when `start` can be earlier (Codex's session header). */
  firstCall?: number;
  /** Every tool call, any tool. */
  toolCalls: number;
  /** Prompts typed by the person, where the reader counts them (Claude Code, Codex, Open Interpreter); absent for readers that do not. */
  prompts?: number;
  subagents: number;
  touches: Touch[];
  /**
   * Commits the agent's own log names (Aider's `Commit <hash> <message>` after an edit): each with
   * the indexes of the edit touches it took in, for `aiderGitDetails` (exact line counts and times
   * from git, when the repository has them).
   */
  namedCommits?: { hash: string; message: string; touches: number[] }[];
  /** Why the touches carry no real times (Aider's history times only a session's start): their `at` only keeps their order, so there is no replay. */
  untimed?: string;
}

export const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const READ_TOOLS = new Set(["Read", "NotebookRead"]);
const SEARCH_TOOLS = new Set(["Grep", "Glob", "LS"]);
const RUN_TOOLS = new Set(["Bash", "PowerShell"]);

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);

function time(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Lines added and removed by a `structuredPatch` (Claude Code's Edit and Write results). */
export function patchCounts(patch: unknown): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  if (!Array.isArray(patch)) return { added, removed };
  for (const hunk of patch) {
    const lines = (hunk as { lines?: unknown })?.lines;
    if (!Array.isArray(lines)) continue;
    for (const line of lines) {
      if (typeof line !== "string") continue;
      if (line.startsWith("+")) added++;
      else if (line.startsWith("-")) removed++;
    }
  }
  return { added, removed };
}

interface PendingCall {
  touch: Touch;
  /** The call's input, for line counts when the result carries no patch. */
  input: unknown;
}

/** Lines in a text as an editor counts them: "" has none, a final newline ends the last line. */
function lineCount(text: string): number {
  if (text === "") return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/** Lines added and removed going from `before` to `after`, the lines both start and end with set aside. */
export function textDiffCounts(before: string, after: string): { added: number; removed: number } {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { added: b.length - head - tail, removed: a.length - head - tail };
}

/**
 * Lines an edit changed, from the call's own input: for results that carry no `structuredPatch`.
 * Sub-agents' transcripts are written that way (no `toolUseResult` at all), so without this every
 * sub-agent edit read "+0 −0". Edit: `old_string` → `new_string` (lines they share at either end
 * set aside); MultiEdit: the sum over `edits`; Write and NotebookEdit: the lines written (what a
 * replaced file held is not in the input, so nothing counts as removed).
 */
export function inputCounts(tool: string, input: unknown): { added: number; removed: number } | null {
  const given = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  if (tool === "Edit") return textDiffCounts(text(given.old_string), text(given.new_string));
  if (tool === "MultiEdit" && Array.isArray(given.edits)) {
    const total = { added: 0, removed: 0 };
    for (const edit of given.edits) {
      const e = edit && typeof edit === "object" ? (edit as Record<string, unknown>) : {};
      const counts = textDiffCounts(text(e.old_string), text(e.new_string));
      total.added += counts.added;
      total.removed += counts.removed;
    }
    return total;
  }
  if (tool === "Write") return { added: lineCount(text(given.content)), removed: 0 };
  if (tool === "NotebookEdit") return { added: lineCount(text(given.new_source)), removed: 0 };
  return null;
}

/**
 * What a transcript says about the session besides its tool calls: the title the agent gave it
 * and, only when asked for (`wantPrompt`), the first prompt. Filled by {@link ClaudeTranscript} and
 * `CodexTranscript` when passed one; the recap itself never reads either.
 */
export interface TranscriptMeta {
  /** Collect {@link prompt} (off by default: a prompt is the user's own words). */
  wantPrompt?: boolean;
  /** The agent's own title for the session: Claude Code's `/rename`, its AI title, an old summary line; Codex's thread name. */
  title?: string;
  titleKind?: "custom" | "ai" | "summary";
  /** The first prompt typed in the session, as written (mask and shorten before showing it). */
  prompt?: string;
}

export interface ParseOptions {
  /**
   * Skip what a session list does not need: the results of reads, searches and commands are not
   * parsed (only their time is taken), so a read's file content never goes through `JSON.parse`.
   * Edits, failures of edits, commands and times are the same as a full parse; searches do not
   * list the files they found.
   */
  light?: boolean;
  meta?: TranscriptMeta;
}

const TITLE_RANK = { summary: 0, ai: 1, custom: 2 } as const;

/** A prompt typed by the person: not a tool result, not a command's echo or a system note. */
function promptText(entry: Record<string, unknown>): string | undefined {
  if (entry.type !== "user" || entry.isMeta === true || entry.isSidechain === true || entry.isCompactSummary === true) return undefined;
  const content = (entry.message as { content?: unknown } | undefined)?.content;
  let text: string | undefined;
  if (typeof content === "string") text = content;
  else if (Array.isArray(content)) {
    if (content.some((b) => (b as { type?: unknown })?.type === "tool_result")) return undefined;
    text = content.map((b) => ((b as { type?: unknown })?.type === "text" ? str((b as { text?: unknown }).text) ?? "" : "")).join(" ");
  }
  text = text?.trim();
  if (!text || text.startsWith("<") || text.startsWith("Caveat:") || text.startsWith("[Request interrupted")) return undefined;
  return text;
}

const TOOL_USE_ID = /"tool_use_id":"([^"]+)"/g;
/** Whether `needle` sits in `buf` at `at`. */
const startsAt = (buf: Buffer, needle: Buffer, at: number) => at + needle.length <= buf.length && buf.compare(needle, 0, needle.length, at, at + needle.length) === 0;
const B_TOOL_ = Buffer.from('"tool_');
const B_USE_END = Buffer.from('use"');
const B_RESULT_END = Buffer.from('result"');
const B_TOOL_USE_ID = Buffer.from('"tool_use_id":"');
const B_TIMESTAMP = Buffer.from('"timestamp":"');
const B_CWD = Buffer.from('"cwd"');
const B_AI_TITLE = Buffer.from('"ai-title"');
const B_CUSTOM_TITLE = Buffer.from('"custom-title"');
const B_SUMMARY = Buffer.from('"type":"summary"');
const B_USER = Buffer.from('"type":"user"');
const TIMESTAMP = /"timestamp":"([^"]+)"/;

/**
 * Parses a Claude Code transcript one line at a time (a main session or a sub-agent's; main
 * sessions reach hundreds of MB, so the file is never held whole). Feed every line to
 * {@link line}, then take {@link session}. Lines that are not JSON, or carry no tool call or
 * result, are skipped without a word: transcripts mix many entry types.
 */
export class ClaudeTranscript {
  readonly session: ParsedSession;
  private readonly pending = new Map<string, PendingCall>();
  /** Prompts already counted, so the byte pass and the line pass never count one twice. */
  private readonly countedPrompts = new Set<string>();

  /** @param fallbackCwd - folder relative paths resolve against when an entry carries no `cwd`. */
  constructor(private readonly fallbackCwd: string, into?: ParsedSession, private readonly options: ParseOptions = {}) {
    this.session = into ?? { id: "", toolCalls: 0, subagents: 0, touches: [] };
  }

  /** A message from the person (a `user` entry that is not a tool result): its time bounds the session. */
  private prompted(at: number | undefined): void {
    if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
  }

  /** Counts a real prompt (not a tool result, a meta note, a command echo or a sub-agent's message), once. */
  private countPrompt(line: string): void {
    if (line.includes('"isSidechain":true') || line.includes('"isMeta":true') || line.includes('"isCompactSummary":true')) return;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (!entry || typeof entry !== "object") return;
    const text = promptText(entry);
    if (!text) return;
    const key = `${TIMESTAMP.exec(line)?.[1] ?? ""}\u0000${text}`;
    if (this.countedPrompts.has(key)) return;
    this.countedPrompts.add(key);
    this.session.prompts = (this.session.prompts ?? 0) + 1;
  }

  private span(at: number | undefined): void {
    if (at === undefined) return;
    const session = this.session;
    session.start = session.start === undefined ? at : Math.min(session.start, at);
    session.end = session.end === undefined ? at : Math.max(session.end, at);
  }

  /** Title and prompt lines (cheap tests first: most lines are neither). */
  private metaLine(line: string, meta: TranscriptMeta): void {
    const titled = line.length < 4_000 && (line.includes('"ai-title"') || line.includes('"custom-title"') || line.includes('"type":"summary"'));
    const prompted = meta.wantPrompt && meta.prompt === undefined && line.includes('"type":"user"');
    if (!titled && !prompted) return;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (!entry || typeof entry !== "object") return;
    const found: [keyof typeof TITLE_RANK, unknown] | undefined =
      entry.type === "custom-title" ? ["custom", entry.customTitle] : entry.type === "ai-title" ? ["ai", entry.aiTitle] : entry.type === "summary" ? ["summary", entry.summary] : undefined;
    if (found && str(found[1])) {
      // The newest title of the best kind wins: a rename beats the AI title, which beats a summary.
      if (meta.titleKind === undefined || TITLE_RANK[found[0]] >= TITLE_RANK[meta.titleKind]) {
        meta.title = str(found[1])!.trim();
        meta.titleKind = found[0];
      }
    }
    if (prompted) {
      const text = promptText(entry);
      if (text) meta.prompt = text;
    }
  }

  /**
   * One line as bytes: decides from the bytes whether the line is needed and decodes only those
   * (see {@link forEachLineBytes}). The light parse answers results of reads and commands from
   * their bytes too: their id, to drop the pending call, and their time.
   */
  bytes(line: Buffer): void {
    const has = (needle: Buffer) => line.indexOf(needle) >= 0;
    // One scan for `"tool_`, then look at what follows: a call (`"tool_use"`), a result (`"tool_result"`).
    let use = false;
    let result = false;
    for (let at = line.indexOf(B_TOOL_); at >= 0 && !use; at = line.indexOf(B_TOOL_, at + B_TOOL_.length)) {
      const rest = at + B_TOOL_.length;
      if (startsAt(line, B_USE_END, rest)) use = true;
      else if (startsAt(line, B_RESULT_END, rest)) result = true;
    }
    if (use) return this.line(line.toString("utf8"));
    if (result) {
      if (this.options.light) {
        let wanted = false;
        for (let at = line.indexOf(B_TOOL_USE_ID); at >= 0; at = line.indexOf(B_TOOL_USE_ID, at + B_TOOL_USE_ID.length)) {
          const from = at + B_TOOL_USE_ID.length;
          const id = line.toString("latin1", from, line.indexOf(34, from));
          if (this.pending.get(id)?.touch.kind === "edit") wanted = true;
          else this.pending.delete(id);
        }
        if (!wanted) {
          const at = line.indexOf(B_TIMESTAMP);
          if (at >= 0) {
            const from = at + B_TIMESTAMP.length;
            this.span(time(line.toString("latin1", from, line.indexOf(34, from))));
          }
          return;
        }
      }
      return this.line(line.toString("utf8"));
    }
    // Neither a call nor a result: needed only for the folder (once), a title, or the first prompt.
    // A person's message: its time bounds the session and it counts as a prompt.
    if (has(B_USER)) {
      const at = line.indexOf(B_TIMESTAMP);
      if (at >= 0) {
        const from = at + B_TIMESTAMP.length;
        this.prompted(time(line.toString("latin1", from, line.indexOf(34, from))));
      }
      this.countPrompt(line.toString("utf8"));
    }
    const meta = this.options.meta;
    if (
      (!this.session.cwd && has(B_CWD)) ||
      // Title lines are short (`{"type":"ai-title","aiTitle":...}`): longer lines are never searched for one.
      (meta && line.length < 4_000 && (has(B_AI_TITLE) || has(B_CUSTOM_TITLE) || has(B_SUMMARY))) ||
      (meta?.wantPrompt && meta.prompt === undefined && has(B_USER))
    ) {
      this.line(line.toString("utf8"));
    }
  }

  line(line: string): void {
    const session = this.session;
    // Most lines are messages, attachments and bookkeeping: skip them before paying for JSON.parse.
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) {
      if (line.includes('"type":"user"')) {
        this.prompted(time(line.match(TIMESTAMP)?.[1]));
        this.countPrompt(line);
      }
      if (!session.cwd && line.includes('"cwd"')) {
        try { session.cwd = str(JSON.parse(line).cwd) ?? session.cwd; } catch { /* not JSON */ }
      }
      if (this.options.meta) this.metaLine(line, this.options.meta);
      return;
    }
    if (this.options.light && !line.includes('"tool_use"')) {
      // Results only: parse the line only when it answers an edit (its patch, or its failure).
      let wanted = false;
      for (const m of line.matchAll(TOOL_USE_ID)) {
        if (this.pending.get(m[1]!)?.touch.kind === "edit") wanted = true;
        else this.pending.delete(m[1]!);
      }
      if (!wanted) {
        this.span(time(TIMESTAMP.exec(line)?.[1]));
        return;
      }
    }
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (!entry || typeof entry !== "object") return;
    // Tool calls are in assistant entries and results in user entries. Claude Code (recent versions) also
    // writes an \`api-request-blob\` entry after each call, holding the same message (same tool_use
    // ids; seen in 2.1.346-2.1.351): reading it too counted every call, command, edit and line twice.
    if (typeof entry.type === "string" && entry.type !== "assistant" && entry.type !== "user") return;
    const at = time(entry.timestamp);
    this.span(at);
    if (!session.id) session.id = str(entry.sessionId) ?? "";
    const cwd = str(entry.cwd) ?? session.cwd ?? this.fallbackCwd;
    if (!session.cwd && str(entry.cwd)) session.cwd = str(entry.cwd);
    const message = entry.message as { content?: unknown } | undefined;
    const blocks = Array.isArray(message?.content) ? (message!.content as Record<string, unknown>[]) : [];
    const resultCount = blocks.filter((b) => b && typeof b === "object" && b.type === "tool_result").length;
    let resultIndex = 0;
    for (const block of blocks) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "tool_use") {
        session.toolCalls++;
        const touch = touchFor(str(block.name) ?? "", block.input, cwd);
        if (!touch) continue;
        touch.at = at;
        session.touches.push(touch);
        const id = str(block.id);
        if (id) this.pending.set(id, { touch, input: this.options.light && touch.kind !== "edit" ? undefined : block.input });
      } else if (block.type === "tool_result") {
        // Parallel tool calls put several results in one user entry, with `toolUseResult` an array in block order
        // (Qoder CLI's `HO`, and recent Claude Code): take this block's own.
        const result = blockResult(entry.toolUseResult, resultIndex++, resultCount);
        const id = str(block.tool_use_id);
        const call = id ? this.pending.get(id) : undefined;
        if (!call) continue;
        this.pending.delete(id!);
        if (at !== undefined) call.touch.at = at;
        if (call.touch.kind === "run") {
          // A failed Bash call's `toolUseResult` is a string too ("Error: Exit code 1\n..."): a second place for the exit code.
          // Qoder CLI's Bash and PowerShell results also carry a numeric `exitCode` there (PowerShell appends
          // "Exit code N" at the END of the result text, after its output).
          runResult(call.touch, resultText(block.content), block.is_error === true, typeof result === "string" ? result : undefined, numericExitCode(result));
          continue;
        }
        if (block.is_error === true) {
          call.touch.failed = true;
          continue;
        }
        const patched = applyResult(call.touch, result, cwd);
        if (call.touch.kind === "edit" && !patched) {
          const counts = inputCounts(call.touch.tool, call.input);
          if (counts) {
            call.touch.added = counts.added;
            call.touch.removed = counts.removed;
          }
          const lines = inputLines(call.touch.tool, call.input);
          if (lines) setSignals(call.touch, lines.added, lines.removed);
          // Claude Code's Write refuses a file that exists and was not read first in the session,
          // so a Write of a path nothing touched before it made the file.
          if (call.touch.tool === "Write" && call.touch.created === undefined) {
            const file = call.touch.paths[0];
            call.touch.created = !session.touches.some((t) => t !== call.touch && !t.failed && (t.kind === "read" || t.kind === "edit") && t.paths[0] === file && (t.at ?? 0) <= (call.touch.at ?? 0));
          }
        }
      }
    }
  }
}

/**
 * Parses a whole transcript held in memory (tests, small files). See {@link ClaudeTranscript}.
 * @param text - the JSONL text.
 * @param fallbackCwd - folder relative paths resolve against when an entry carries no `cwd`.
 */
export function parseClaudeTranscript(text: string, fallbackCwd: string, into?: ParsedSession, options: ParseOptions = {}): ParsedSession {
  const parser = new ClaudeTranscript(fallbackCwd, into, options);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  return parser.session;
}

/** The text of a tool result's `content`: a string, or `{ type: "text", text }` parts. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => (p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : "")).join("\n");
  return "";
}

/**
 * Error results of a call that never started: a person or a rule refused it, a hook blocked it,
 * the tool was not there, the input was rejected, or it was interrupted before it ran. These are
 * the shapes Claude Code writes (`<tool_use_error>`, "[Tool call interrupted", "The user doesn't
 * want to proceed", "Permission to use Bash ... has been denied", "PreToolUse:Bash hook error").
 */
const NOT_STARTED = /^\s*(?:<tool_use_error>|\[(?:Tool call|Request) interrupted|The user doesn't want to|Permission to use\b|Claude requested permissions|PreToolUse:|No such tool available|InputValidationError\b)/i;

/**
 * What a command prints when it ran and failed, for an error result that states no exit code:
 * a package manager's or a shell's own failure lines, a Python traceback.
 */
const RAN_AND_FAILED = /^(?:npm (?:ERR!|error)|error: script ".*" exited with code|.*\bELIFECYCLE\b|.*: command not found|Traceback \(most recent call last\):)/m;

/**
 * One `tool_result` block's `toolUseResult`: a user entry with several results (parallel tool calls) carries an
 * array in block order (Qoder CLI's `HO`, recent Claude Code); a single result is the value itself. An array that
 * does not line up with the blocks is left as it was.
 */
function blockResult(result: unknown, index: number, count: number): unknown {
  return count > 1 && Array.isArray(result) ? result[index] : result;
}

/** A shell result's numeric `exitCode` in `toolUseResult` (Qoder CLI writes it for Bash and PowerShell; 0 with an error is a signal, not an exit code). */
function numericExitCode(result: unknown): number | undefined {
  if (!result || typeof result !== "object" || Array.isArray(result)) return undefined;
  const code = (result as { exitCode?: unknown }).exitCode;
  return typeof code === "number" && Number.isInteger(code) && code > 0 ? code : undefined;
}

/**
 * An exit code at the end of a result: Qoder CLI's PowerShell result text ends with "Exit code N" after its
 * stdout and stderr, followed only by its own footer lines ("Signal: X", "[Command was interrupted]",
 * "Full output (...) saved to: ..."). Read from the end, skipping those footers: output before them can quote an
 * exit code of its own, and a run that only has a "Signal:" footer has no exit code.
 */
function tailExitCode(text: string): number | undefined {
  const lines = text.slice(-1000).split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (line === "" || /^Signal: /.test(line) || line === "[Command was interrupted]" || /^Full output \(.*\) saved to: /.test(line)) continue;
    const m = /^(?:Error:[ \t]*)?Exit code:?[ \t]+(\d+)\b/.exec(line);
    return m ? Number(m[1]) : undefined;
  }
  return undefined;
}

/**
 * How a command ended, from its result. Claude Code marks a non-zero exit as an error and writes
 * "Exit code N" first (in `toolUseResult`, "Error: Exit code N"). An error result is also used for
 * a call that never started (refused, blocked, interrupted): that one did not run and is no check.
 * An error result with no exit code ran and failed when its output says so: a test runner's
 * summary, or a failure line of npm or the shell. Anything else did not run (the safe side: a
 * refusal is never reported as a failed test run).
 * Qoder CLI's PowerShell result text puts its exit code at the END ("Exit code N", after stdout and stderr), so
 * for that tool the tail is read before the head (the output can quote an exit code of its own).
 * A command that runs tests also gets the test runner's own verdict from the end of its output.
 * @param also - another copy of the result that may state the exit code (Claude Code's `toolUseResult` string).
 * @param exitCode - the result's numeric exit code when it has one (Qoder CLI's `toolUseResult.exitCode`).
 */
export function runResult(touch: Touch, text: string, isError: boolean, also?: string, exitCode?: number): void {
  if (touch.background) return;
  const tests = touch.command !== undefined && checksIn(touch.command).some((c) => c.kind === "test");
  const verdict = tests ? testSummary(text) : undefined;
  if (isError) {
    touch.failed = true;
    const head = exitCodeIn(text) ?? (also !== undefined ? exitCodeIn(also) : undefined);
    const code = (exitCode !== undefined && exitCode > 0 ? exitCode : undefined) ?? (touch.tool === "PowerShell" ? tailExitCode(text) ?? head : head ?? tailExitCode(text));
    if (code !== undefined) touch.exit = code;
    else if (NOT_STARTED.test(text)) touch.notRun = true;
    else if (/timed out/i.test(text.slice(0, 300))) touch.timedOut = true;
    // Ran and failed, its exit code not stated: `failed` without `exit` (see `checkRuns`).
    else if (!verdict && !RAN_AND_FAILED.test(text.slice(0, 4_000))) touch.notRun = true;
  } else {
    touch.exit = 0;
  }
  if (verdict) touch.summary = verdict;
}

/** Keeps an edit's test signals when there are any (the lines themselves are dropped). */
function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** The lines an edit's input adds and removes, when its result carries no patch. */
function inputLines(tool: string, input: unknown): { added: string[]; removed: string[] } | null {
  const given = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const split = (value: unknown) => (typeof value === "string" && value !== "" ? value.split("\n") : []);
  if (tool === "Edit") return { added: split(given.new_string), removed: split(given.old_string) };
  if (tool === "MultiEdit" && Array.isArray(given.edits)) {
    const out = { added: [] as string[], removed: [] as string[] };
    for (const edit of given.edits) {
      const e = edit && typeof edit === "object" ? (edit as Record<string, unknown>) : {};
      out.added.push(...split(e.new_string));
      out.removed.push(...split(e.old_string));
    }
    return out;
  }
  if (tool === "Write") return { added: split(given.content), removed: [] };
  return null;
}

function touchFor(tool: string, input: unknown, cwd: string): Touch | null {
  const given = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const at = (p: string) => path.resolve(cwd, p);
  if (EDIT_TOOLS.has(tool) || READ_TOOLS.has(tool)) {
    const file = str(given.file_path) ?? str(given.notebook_path);
    if (!file) return null;
    return { tool, kind: EDIT_TOOLS.has(tool) ? "edit" : "read", paths: [at(file)] };
  }
  if (SEARCH_TOOLS.has(tool)) return { tool, kind: "search", paths: [at(str(given.path) ?? cwd)] };
  if (RUN_TOOLS.has(tool)) {
    const command = str(given.command);
    return command ? { tool, kind: "run", paths: [], command, ...(given.run_in_background === true ? { background: true } : {}) } : null;
  }
  return null;
}

/** Most files a single search result adds to the read set. */
const MAX_SEARCH_FILES = 16;

/**
 * Reads what a tool result says. For an edit, returns whether it carried its own line counts
 * (`structuredPatch`, or a new file's content); when not, the caller counts from the input.
 */
function applyResult(touch: Touch, result: unknown, cwd: string): boolean {
  if (!result || typeof result !== "object") return false;
  const r = result as Record<string, unknown>;
  if (touch.kind === "edit") {
    if (r.type === "create") touch.created = true;
    else if (r.type === "update") touch.created = false;
    if (!Array.isArray(r.structuredPatch) && !(touch.created && typeof r.content === "string")) return false;
    const counts = patchCounts(r.structuredPatch);
    const lines = patchLines(r.structuredPatch);
    if (touch.created && counts.added === 0 && typeof r.content === "string") {
      // A new file's patch can be empty; count its lines instead.
      counts.added = r.content === "" ? 0 : r.content.split("\n").length - (r.content.endsWith("\n") ? 1 : 0);
      lines.added = r.content.split("\n");
    }
    setSignals(touch, lines.added, lines.removed);
    touch.added = counts.added;
    touch.removed = counts.removed;
    return true;
  } else if (touch.kind === "search" && Array.isArray(r.filenames)) {
    const files = (r.filenames as unknown[]).map(str).filter((f): f is string => !!f).slice(0, MAX_SEARCH_FILES);
    if (files.length > 0) {
      touch.paths = files.map((f) => path.resolve(cwd, f));
      touch.listed = true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Any agent: what changed according to git

/** Parses `--since`: a duration like `90m`, `2h`, `1d`, or a date/time `Date.parse` understands. Unix ms. */
export function parseSince(value: string, now = Date.now()): number {
  const bad = () => new Error(`--since needs a duration (90m, 2h, 1d) or a date and time, not "${value}".`);
  const rel = /^(\d+(?:\.\d+)?)\s*(m|min|h|d)$/i.exec(value.trim());
  if (rel) {
    const unit = rel[2]!.toLowerCase();
    const ms = Number(rel[1]) * (unit === "d" ? 86_400_000 : unit === "h" ? 3_600_000 : 60_000);
    const at = now - ms;
    // A duration too large for a date (e.g. 400 nines of days) would format as "NaN-NaN-NaN": refuse it.
    if (!Number.isFinite(at) || Math.abs(at) > 8.64e15) throw bad();
    return at;
  }
  const at = Date.parse(value);
  if (Number.isNaN(at)) throw bad();
  return at;
}

export type GitRunner = (args: string[]) => Promise<string>;

const C_ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };

/**
 * A path as git prints it in line output, unquoted. Git writes a path in double quotes with C
 * escapes when it holds a tab, a newline, a double quote or a backslash, and also, unless
 * `core.quotepath=off` (which `gitRunner` in `recap-run.ts` sets), every byte over 0x7f as an
 * octal escape: `"src/\346\226\207.ts"` is `src/文.ts`. A path not in quotes is returned as is.
 */
export function unquoteGitPath(text: string): string {
  if (text.length < 2 || text[0] !== '"' || text[text.length - 1] !== '"') return text;
  const chars = Array.from(text.slice(1, -1));
  const bytes: number[] = [];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (c !== "\\") {
      bytes.push(...Buffer.from(c, "utf8"));
      continue;
    }
    const next = chars[++i];
    if (next === undefined) break;
    if (/[0-7]/.test(next)) {
      let octal = next;
      while (octal.length < 3 && /[0-7]/.test(chars[i + 1] ?? "")) octal += chars[++i];
      bytes.push(parseInt(octal, 8) & 0xff);
    } else bytes.push(C_ESCAPES[next] ?? next.charCodeAt(0));
  }
  return Buffer.from(bytes).toString("utf8");
}

/** `git diff --numstat` style lines: "added\tremoved\tpath" ("-" for binary). Renames keep the new path; quoted paths are unquoted. */
export function parseNumstat(text: string): { path: string; added: number; removed: number }[] {
  const out: { path: string; added: number; removed: number }[] = [];
  for (const line of text.split("\n")) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    if (!m) continue;
    let file = unquoteGitPath(m[3]!);
    // "dir/{old => new}/f" or "old => new"
    const brace = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(file);
    if (brace) file = `${brace[1]}${brace[3]}${brace[4]}`.replace(/\/\//g, "/");
    else if (file.includes(" => ")) file = file.split(" => ")[1]!;
    out.push({ path: file, added: m[1] === "-" ? 0 : Number(m[1]), removed: m[2] === "-" ? 0 : Number(m[2]) });
  }
  return out;
}

/** The `+` and `-` lines of one file in a diff; `binary` when git shows no lines for it. */
export interface DiffLines {
  added: string[];
  removed: string[];
  binary?: boolean;
}

/** Flags for a diff whose lines are read: no context, no colour or external diff tool, `a/` and `b/` prefixes whatever the config says. */
export const LINE_DIFF = ["-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--relative", "--src-prefix=a/", "--dst-prefix=b/"];

/** A path in a `---` / `+++` / `Binary files` line, without its `a/` or `b/` prefix (and the tab git adds after a path with a space). */
function diffPath(text: string): string {
  return unquoteGitPath(text.replace(/\t$/, "")).replace(/^[ab]\//, "");
}

/** Parses `git diff -U0` or `git log -p -U0` output: each file's added and removed lines (summed over commits). */
export function parseDiffLines(text: string): Map<string, DiffLines> {
  const out = new Map<string, DiffLines>();
  const entry = (rel: string) => {
    let e = out.get(rel);
    if (!e) out.set(rel, (e = { added: [], removed: [] }));
    return e;
  };
  let current: DiffLines | undefined;
  let header = false;
  let minus = "";
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      current = undefined;
      header = true;
      minus = "";
      continue;
    }
    if (header) {
      if (line.startsWith("--- ")) minus = line.slice(4);
      else if (line.startsWith("+++ ")) {
        const plus = line.slice(4);
        current = entry(diffPath(plus === "/dev/null" ? minus : plus));
      } else if (line.startsWith("Binary files ")) {
        const m = /^Binary files (.+) and (.+) differ$/.exec(line);
        if (m) entry(diffPath(m[2] === "/dev/null" ? m[1]! : m[2]!)).binary = true;
      } else if (line.startsWith("@@")) header = false;
      continue;
    }
    if (!current || line.startsWith("@@")) continue;
    if (line.startsWith("+")) current.added.push(line.slice(1));
    else if (line.startsWith("-")) current.removed.push(line.slice(1));
  }
  return out;
}

/** Which changes of each test file to read (paths relative to the root, as git prints them). */
export interface TestLineSources {
  /** Changed in these commits (made in the session), or in the commits dated in this window when there is no usable reflog. */
  committed?: { paths: readonly string[]; commits: readonly string[] | { since: number; until?: number } };
  /** Changed and uncommitted, against HEAD. */
  uncommitted?: readonly string[];
  /** New with no commit to compare with (untracked, or a repository with no commit yet): every line is added. */
  created?: readonly string[];
}

/**
 * Test signals of test files changed without an edit the recap can read (a `sed -i`, a script, or
 * any change in `recap --git`), from git's own diff of just those files over the session's range.
 * A file is in the result (zero counts included) only when all its changes could be read: a git
 * failure or a binary diff leaves it out, and the checklist then says it cannot tell.
 */
export async function testSignalsFromGit(root: string, run: GitRunner, sources: TestLineSources): Promise<Map<string, TestSignals>> {
  const lines = new Map<string, DiffLines>();
  const failed = new Set<string>();
  const wanted = new Set<string>();
  const merge = (found: Map<string, DiffLines>, asked: readonly string[]) => {
    const ask = new Set(asked);
    for (const [rel, d] of found) {
      if (!ask.has(rel)) continue;
      if (d.binary) failed.add(rel);
      const e = lines.get(rel) ?? { added: [], removed: [] };
      e.added.push(...d.added);
      e.removed.push(...d.removed);
      lines.set(rel, e);
    }
  };
  const specs = (paths: readonly string[]) => paths.map((p) => `:(literal)${p}`);
  const committed = sources.committed;
  if (committed && committed.paths.length > 0) {
    committed.paths.forEach((p) => wanted.add(p));
    try {
      let text = "";
      const c = committed.commits;
      if (Array.isArray(c)) {
        for (let i = 0; i < c.length; i += 200) text += await run(["log", "--no-walk=unsorted", "-p", "--format=", ...LINE_DIFF, ...c.slice(i, i + 200), "--", ...specs(committed.paths)]);
      } else {
        const window = c as { since: number; until?: number };
        const dates = [`--since=@${Math.floor(window.since / 1000)}`, ...(window.until !== undefined ? [`--until=@${Math.ceil(window.until / 1000)}`] : [])];
        text = await run(["log", ...dates, "-p", "--format=", ...LINE_DIFF, "--", ...specs(committed.paths)]);
      }
      merge(parseDiffLines(text), committed.paths);
    } catch {
      committed.paths.forEach((p) => failed.add(p));
    }
  }
  if (sources.uncommitted && sources.uncommitted.length > 0) {
    sources.uncommitted.forEach((p) => wanted.add(p));
    try {
      merge(parseDiffLines(await run(["diff", "HEAD", ...LINE_DIFF, "--", ...specs(sources.uncommitted)])), sources.uncommitted);
    } catch {
      sources.uncommitted.forEach((p) => failed.add(p));
    }
  }
  for (const rel of sources.created ?? []) {
    wanted.add(rel);
    try {
      const file = path.join(root, rel);
      const st = await fs.stat(file);
      if (!st.isFile() || st.size > 2_000_000) throw new Error("not a readable file");
      const text = await fs.readFile(file, "utf8");
      const e = lines.get(rel) ?? { added: [], removed: [] };
      e.added.push(...text.split("\n"));
      lines.set(rel, e);
    } catch {
      failed.add(rel);
    }
  }
  const out = new Map<string, TestSignals>();
  for (const rel of wanted) {
    if (failed.has(rel)) continue;
    const d = lines.get(rel) ?? { added: [], removed: [] };
    out.set(rel, testSignals(d.added, d.removed));
  }
  return out;
}

/**
 * The changes git sees in `root`, as a session: uncommitted work (staged, unstaged and untracked
 * files), plus, with `since`, the commits made since then. Works for any agent, or a person.
 * Paths are relative to `root`, also when it is a folder inside the repository (`--relative`).
 */
export async function gitSession(root: string, run: GitRunner, opts: { since?: number; now?: number } = {}): Promise<ParsedSession> {
  const files = new Map<string, { added: number; removed: number; created: boolean }>();
  const add = (rel: string, added: number, removed: number, created = false) => {
    const f = files.get(rel) ?? { added: 0, removed: 0, created: false };
    f.added += added;
    f.removed += removed;
    f.created ||= created;
    files.set(rel, f);
  };
  const head = (await run(["rev-parse", "--verify", "--quiet", "HEAD"]).catch(() => "")).trim();
  const hasHead = head !== "";
  // Where each file's changes are, to read the lines of the test files among them.
  const committed = new Set<string>();
  const uncommitted = new Set<string>();
  const untracked = new Set<string>();
  let commits: readonly string[] | { since: number } = [];
  if (opts.since !== undefined && hasHead) {
    const after = `@${Math.floor(opts.since / 1000)}`;
    // Commits made here since then, by HEAD's reflog; pulled and cloned ones are not (`session-commits.ts`).
    const { kept } = await commitsMadeIn(run, head, opts.since, opts.now ?? Date.now());
    commits = kept ?? { since: opts.since };
    const log = async (args: string[]) => (kept ? (kept.length > 0 ? await logEach(run, kept, args) : "") : await run(["log", `--since=${after}`, ...args]));
    for (const f of parseNumstat(await log(["--numstat", "--format=", "--no-renames", "--relative"]))) {
      add(f.path, f.added, f.removed);
      committed.add(f.path);
    }
    for (const p of (await log(["--diff-filter=A", "--name-only", "--format=", "--no-renames", "--relative"])).split("\n").filter(Boolean)) {
      add(unquoteGitPath(p), 0, 0, true);
    }
  }
  if (hasHead) {
    for (const f of parseNumstat(await run(["diff", "HEAD", "--numstat", "--no-renames", "--relative"]))) {
      add(f.path, f.added, f.removed);
      uncommitted.add(f.path);
    }
  }
  for (const p of (await run(["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean)) {
    untracked.add(p);
    let lines = 0;
    try {
      const st = await fs.stat(path.join(root, p));
      if (st.isFile() && st.size <= 2_000_000) lines = (await fs.readFile(path.join(root, p), "utf8")).split("\n").filter((l, i, a) => l !== "" || i < a.length - 1).length;
    } catch {
      // vanished or unreadable
    }
    add(p, lines, 0, true);
  }
  // Test files: their lines from git, so "Tests not weakened" can count skips and assertions.
  const tests = [...files.keys()].filter((rel) => isTestPath(rel));
  const signals =
    tests.length > 0
      ? await testSignalsFromGit(root, run, {
          committed: { paths: tests.filter((rel) => committed.has(rel)), commits },
          uncommitted: tests.filter((rel) => uncommitted.has(rel)),
          created: tests.filter((rel) => untracked.has(rel)),
        })
      : new Map<string, TestSignals>();
  const now = opts.now ?? Date.now();
  return {
    id: "git",
    source: "git",
    ...(opts.since !== undefined ? { since: opts.since } : {}),
    cwd: root,
    start: opts.since,
    end: now,
    toolCalls: 0,
    subagents: 0,
    touches: [...files].map(([rel, f]) => ({
      tool: "git",
      kind: "edit" as const,
      paths: [path.join(root, rel)],
      added: f.added,
      removed: f.removed,
      created: f.created,
      ...(signals.has(rel) ? { signals: signals.get(rel)! } : {}),
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

/** Claude Code's config folder: `$CLAUDE_CONFIG_DIR`, else `~/.claude`. */
export function claudeConfigDir(env: Record<string, string | undefined> = process.env): string {
  return env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
}

/** Claude Code names a project's transcript folder after its path, with every character that is not a letter or digit turned into `-`. */
export function projectFolderName(dir: string): string {
  return dir.replace(/[^A-Za-z0-9]/g, "-");
}

export interface SessionFile {
  id: string;
  file: string;
  /** Unix ms of the last write. */
  modified: number;
  /** Whose transcript it is (Claude Code when unset). */
  agent?: Agent;
  /** Codex (and Open Interpreter): sub-agents' rollout files, read with the session. */
  children?: string[];
  /** Codex (and Open Interpreter): the folder the session ran in. */
  cwd?: string;
}

/**
 * The Claude Code sessions recorded for `dirs` (the folder as given and its real path; they
 * differ under symlinks such as macOS's /tmp), newest first.
 */
export async function findClaudeSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const projects = path.join(claudeConfigDir(env), "projects");
  const found = new Map<string, SessionFile>();
  for (const name of new Set(dirs.map(projectFolderName))) {
    const folder = path.join(projects, name);
    let entries: string[];
    try {
      entries = await fs.readdir(folder);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.endsWith(".jsonl")) continue;
      const file = path.join(folder, entry);
      try {
        const stat = await fs.stat(file);
        if (stat.isFile()) found.set(file, { id: entry.slice(0, -".jsonl".length), file, modified: stat.mtimeMs, agent: "claude-code" });
      } catch {
        // removed while listing
      }
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** Whether a folder is a FreeHand session folder (`session.json` with `cwd` and `created`, and a transcript or journal). */
/** Whether a file is a jcode session snapshot (or its journal, with the snapshot beside it): its head has id, created_at, updated_at and messages. */
async function isJcodeFile(file: string): Promise<boolean> {
  const snapshot = file.endsWith(".journal.jsonl") ? `${file.slice(0, -".journal.jsonl".length)}.json` : file;
  if (!snapshot.endsWith(".json")) return false;
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(snapshot, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const head = stripBom(buffer.toString("utf8", 0, bytesRead));
    return /^\s*\{\s*"id"\s*:\s*"/.test(head) && /"created_at"\s*:\s*"/.test(head) && /"updated_at"\s*:\s*"/.test(head) && /"messages"\s*:\s*\[/.test(head);
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

async function isFreeHandFolder(dir: string): Promise<boolean> {
  let info: Record<string, unknown>;
  try {
    const data = JSON.parse(stripBom(await fs.readFile(path.join(dir, "session.json"), "utf8")));
    if (!data || typeof data !== "object" || Array.isArray(data)) return false;
    info = data as Record<string, unknown>;
  } catch {
    return false;
  }
  if (typeof info.cwd !== "string" || typeof info.created !== "string") return false;
  const exists = async (p: string) => (await fs.stat(p).catch(() => null))?.isFile() === true;
  return (await exists(path.join(dir, "transcript.json"))) || (await exists(path.join(dir, "log", "journal.jsonl")));
}

/** A session picked by its number in `vibe-atlas sessions` (1 = the newest): one to three digits. */
export function isSessionIndex(wanted: string): boolean {
  return /^[1-9]\d{0,2}$/.test(wanted);
}

/**
 * Picks a session: `undefined` or `latest` = the newest; `1`-`999` = that one in the newest-first
 * list `vibe-atlas sessions` prints; otherwise an id, an id prefix of at least 4 characters, or a
 * path to a `.jsonl` file. Throws with the newest few listed when
 * nothing matches.
 */
export async function pickSession(
  sessions: readonly SessionFile[],
  wanted: string | undefined,
  dir: string,
  /** How to recap from git where this is called from (the CLI's flags, or the MCP tool's arguments). */
  gitHint = "vibe-atlas recap --git --since 2h",
  /** Whose sessions were looked for, for the message when there are none. */
  agents = "Claude Code",
): Promise<SessionFile> {
  if (wanted && wanted !== "latest" && (wanted.endsWith(".jsonl") || wanted.includes(path.sep))) {
    const file = path.resolve(wanted);
    const stat = await fs.stat(file).catch(() => null);
    // A Cline task's folder (`tasks/<id>`): its API file stands for the task; a Cline 4.x session's
    // folder (`sessions/<id>`): its `<id>.messages.json`; a Kimi CLI session's folder: its `wire.jsonl`.
    if (stat?.isDirectory()) {
      for (const inside of [path.join(file, "api_conversation_history.json"), path.join(file, `${path.basename(file)}.messages.json`), path.join(file, "wire.jsonl"), path.join(file, "messages.jsonl"), path.join(file, "chat-messages.json")]) {
        const innerStat = await fs.stat(inside).catch(() => null);
        if (innerStat?.isFile()) return { id: path.basename(file), file: inside, modified: innerStat.mtimeMs };
      }
      // A Devin CLI file-store session's folder (`meta.json` and `log.jsonl`): the folder is the session.
      const devinLog = path.join(file, "log.jsonl");
      const devinLogStat = await fs.stat(devinLog).catch(() => null);
      if (devinLogStat?.isFile() && (await fs.stat(path.join(file, "meta.json")).catch(() => null))?.isFile()) return { id: path.basename(file), file: devinLog, modified: devinLogStat.mtimeMs };
      // An OpenHands conversation's folder (`events/event-*.json`): the folder is the session.
      const events = await fs.readdir(path.join(file, "events")).catch(() => [] as string[]);
      if (events.some((name) => /^event-\d+-.+\.json$/.test(name))) return { id: path.basename(file), file, modified: stat.mtimeMs };
      // A FreeHand session's folder (`session.json` with `cwd` and `created`): the folder is the session.
      if (await isFreeHandFolder(file)) return { id: path.basename(file), file, modified: stat.mtimeMs };
    }
    if (!stat?.isFile()) throw new Error(`Session file not found: ${file}`);
    const chatSession = /^(chatSessions|emptyWindowChatSessions)$/.test(path.basename(path.dirname(file)));
    // Kimi CLI names its log `wire.jsonl` inside the session's folder: the folder is the id.
    if (path.basename(file) === "wire.jsonl" || path.basename(file) === "messages.jsonl") return { id: path.basename(path.dirname(file)), file, modified: stat.mtimeMs };
    // Codebuff names a chat's transcript `chat-messages.json` inside its folder: the folder is the id.
    if (path.basename(file) === "chat-messages.json") return { id: path.basename(path.dirname(file)), file, modified: stat.mtimeMs };
    // An OpenHands event file (`events/event-00000-<id>.json`): its conversation's folder is the session.
    if (/^event-\d+-.+\.json$/.test(path.basename(file)) && path.basename(path.dirname(file)) === "events") {
      const folder = path.dirname(path.dirname(file));
      return { id: path.basename(folder), file: folder, modified: stat.mtimeMs };
    }
    // A FreeHand session's file (`transcript.json`, `log/journal.jsonl`, `session.json`): its folder is the session.
    if (["transcript.json", "journal.jsonl", "session.json"].includes(path.basename(file))) {
      const folder = path.basename(file) === "journal.jsonl" ? path.dirname(path.dirname(file)) : path.dirname(file);
      if (await isFreeHandFolder(folder)) return { id: path.basename(folder), file: folder, modified: stat.mtimeMs };
    }
    // jcode names a session's snapshot `<id>.json` (and its journal `<id>.journal.jsonl`): the id is the name before `.json`.
    if ((path.basename(file).endsWith(".json") || path.basename(file).endsWith(".journal.jsonl")) && (await isJcodeFile(file))) {
      return { id: path.basename(file).replace(/\.journal\.jsonl$/, "").replace(/\.json$/, ""), file, modified: stat.mtimeMs };
    }
    // Codex and Open Interpreter name rollouts `rollout-<time>-<uuid>.jsonl`: the uuid is the session id
    // (as findCodexSessions derives it), so a rollout given by path is the same session as by id.
    const rollout = path.basename(file).startsWith("rollout-") ? /([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/i.exec(path.basename(file)) : null;
    if (rollout) return { id: rollout[1]!, file, modified: stat.mtimeMs };
    return { id: path.basename(file, ".jsonl").replace(chatSession ? /\.json$/ : /\.messages\.json$/, ""), file, modified: stat.mtimeMs };
  }
  if (sessions.length === 0) {
    throw new Error(
      `No ${agents} session found for ${dir}. Recaps read Claude Code's transcripts ` +
        `(${path.join("~", ".claude", "projects")}), Codex's (${path.join("~", ".codex", "sessions")}), Open Interpreter's (${path.join("~", ".openinterpreter", "sessions")}, or $INTERPRETER_HOME), Cursor's ` +
        `(${path.join("~", ".cursor", "projects")}), Gemini CLI's (${path.join("~", ".gemini", "tmp")}), OpenCode's (${path.join("~", ".local", "share", "opencode")}), MiMo Code's (${path.join("~", ".local", "share", "mimocode", "mimocode.db")}, or $MIMOCODE_HOME/data, $MIMOCODE_DB), Copilot CLI's (${path.join("~", ".copilot", "session-state")}), Cline's (${path.join("~", ".cline", "data", "sessions")} for 4.x; ${path.join("~", ".cline", "data", "tasks")} or VS Code's globalStorage/saoudrizwan.claude-dev/tasks for 3.x), Roo Code's (VS Code's globalStorage/rooveterinaryinc.roo-cline/tasks), Kilo Code's (${path.join("~", ".local", "share", "kilo", "kilo.db")} for 7.x; VS Code's globalStorage/kilocode.kilo-code/tasks before it), Aider's (${path.join("<repository>", ".aider.chat.history.md")}), Zed's (${path.join("~", "Library", "Application Support", "Zed", "threads", "threads.db")} on macOS; ${path.join("~", ".local", "share", "zed", "threads", "threads.db")} on Linux; ${path.join("%LOCALAPPDATA%", "Zed", "threads", "threads.db")} on Windows), Continue's (${path.join("~", ".continue", "sessions")}, or $CONTINUE_GLOBAL_DIR/sessions) and VS Code Copilot Chat's (${path.join("<VS Code user data>", "User", "workspaceStorage", "<workspace>", "chatSessions")}; Code, Insiders and VSCodium), Goose's (${path.join("~", ".local", "share", "goose", "sessions", "sessions.db")} on macOS and Linux; ${path.join("%APPDATA%", "Block", "goose", "data", "sessions", "sessions.db")} on Windows), Qwen Code's (${path.join("~", ".qwen", "projects", "<project>", "chats")}, or $QWEN_HOME, $QWEN_RUNTIME_DIR), Kimi CLI's (${path.join("~", ".kimi", "sessions")}, or $KIMI_SHARE_DIR), Crush's (${path.join("<project>", ".crush", "crush.db")}, or the data folder Crush's projects.json names), OpenHands's (${path.join("~", ".openhands", "conversations")} for the CLI, or $OPENHANDS_CONVERSATIONS_DIR, $OPENHANDS_PERSISTENCE_DIR; ${path.join("~", ".openhands", "agent-canvas", "dev_conversations")} or conversations for Agent Canvas, or $OH_CONVERSATIONS_PATH) and Deep Code CLI's (${path.join("~", ".deepcode", "projects", "<project>", "<session>.jsonl")}) and Codewhale's (${path.join("~", ".codewhale", "sessions")}, or $CODEWHALE_HOME/sessions) and oh-my-pi's (${path.join("~", ".omp", "agent", "sessions")}, or $PI_CODING_AGENT_DIR, $PI_CONFIG_DIR) and Forge's (${path.join("~", ".forge", ".forge.db")}, or the folder $FORGE_CONFIG names; one database for every project, a session found by the folder it ran in) and pi's (${path.join("~", ".pi", "agent", "sessions")}, or $PI_CODING_AGENT_DIR, $PI_CODING_AGENT_SESSION_DIR, the sessionDir setting) and Janus's (${path.join("~", ".janus", "agent", "sessions")}, or $JANUS_HOME, $JANUS_CODING_AGENT_DIR, $JANUS_CODING_AGENT_SESSION_DIR, the sessionDir setting) and Reasonix's (${path.join("~", ".reasonix", "projects", "<workspace>", "sessions")}, or $REASONIX_HOME, $REASONIX_STATE_HOME, [storage] state in config.toml) and FreeHand's (${path.join("~", ".freehand", "sessions")}, or $FREEHAND_HOME/sessions) and Mistral Vibe's (${path.join("~", ".vibe", "logs", "session")}, or $VIBE_HOME) and Amazon Q CLI's (${path.join("~", "Library", "Application Support", "amazon-q", "data.sqlite3")} on macOS; ${path.join("~", ".local", "share", "amazon-q", "data.sqlite3")} on Linux; ${path.join("%LOCALAPPDATA%", "amazon-q", "data.sqlite3")} on Windows) and Codebuff's (${path.join("~", ".config", "manicode", "projects", "<project>", "chats")}, or $FREEBUFF_CONFIG_DIR) and jcode's (${path.join("~", ".jcode", "sessions", "<session>.json")}, or $JCODE_HOME/sessions) and Qoder CLI's (${path.join("~", ".qoder", "projects", "<project>", "<session>.jsonl")}, or $QODER_CONFIG_DIR, $QODER_CLI_HOME, $QODER_CONFIG_DIR_NAME) and Qoder CLI CN's (${path.join("~", ".qoder-cn", "projects", "<project>", "<session>.jsonl")}, or $QODERCN_CONFIG_DIR, $QODERCN_CLI_HOME, $QODERCN_CONFIG_DIR_NAME) and Factory Droid CLI's (${path.join("~", ".factory", "sessions", "<project>", "<session>.jsonl")}, or $FACTORY_HOME_OVERRIDE (the user home it hangs under: <override>/.factory), $FACTORY_SESSIONS_HOME) and Devin CLI's (${path.join("~", ".local", "share", "devin", "cli", "sessions.db")}, or $DEVIN_SESSIONS_DIR, $XDG_DATA_HOME; with DEVIN_SESSION_STORE=files, ${path.join("~", ".local", "share", "devin", "cli", "sessions", "<session>", "log.jsonl")}; run it in the folder the agent was started in, or pass --session <path to a session file>. ` +
        `For any other agent (Windsurf, ...), recap from git instead: ${gitHint}`,
    );
  }
  if (!wanted || wanted === "latest") return sessions[0]!;
  // `3`: the third newest, as `vibe-atlas sessions` numbers them (ids need 4+ characters).
  if (isSessionIndex(wanted)) {
    const picked = sessions[Number(wanted) - 1];
    if (picked) return picked;
    throw new Error(`There ${sessions.length === 1 ? "is 1 session" : `are ${sessions.length} sessions`} for ${dir}, so there is no #${Number(wanted)}. Run vibe-atlas sessions to list them.`);
  }
  const matches = wanted.length >= 4 ? sessions.filter((s) => s.id.startsWith(wanted)) : [];
  if (matches.length === 1) return matches[0]!;
  const list = sessions.slice(0, 5).map((s) => `  ${s.id.slice(0, 8)}  ${new Date(s.modified).toISOString().slice(0, 16).replace("T", " ")}`).join("\n");
  throw new Error(`${matches.length > 1 ? "More than one session starts with" : "No session matches"} "${wanted}". Newest sessions here:\n${list}`);
}

/**
 * Text without a leading UTF-8 byte order mark: a file saved by an editor on Windows can start
 * with one, and `JSON.parse` refuses it (the whole first line of a transcript would be lost).
 */
export const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** `text` without trailing whitespace. A loop, not `replace(/\s+$/, "")`: that retries from every
 * position of a long whitespace run and took seconds on a 100,000-character one. */
export function trimEndWhitespace(text: string): string {
  let end = text.length;
  while (end > 0) {
    const c = text.charCodeAt(end - 1);
    if (c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12 || (c > 127 && /\s/.test(text[end - 1]!))) end--;
    else break;
  }
  return end === text.length ? text : text.slice(0, end);
}

/**
 * Cline / Roo's `<task>…</task>` wrapper taken off a prompt: `<task>` and the whitespace after it
 * at the start, the whitespace before `</task>` and `</task>` at the end (a final newline after it
 * is kept). The regex it replaces (an optional `<task>` prefix, then whitespace and `</task>` at
 * the end) was quadratic on a long whitespace run with no `</task>` at the end.
 */
export function stripTaskWrapper(text: string): string {
  let out = text;
  if (out.startsWith("<task>")) {
    out = out.slice("<task>".length);
    let i = 0;
    while (i < out.length && /\s/.test(out[i]!)) i++;
    out = out.slice(i);
  }
  // `$` in the old pattern also matched before one final `\n`.
  const tail = out.endsWith("</task>") ? out.length : out.endsWith("</task>\n") ? out.length - 1 : -1;
  if (tail < 0) return out;
  const end = tail - "</task>".length;
  let start = end;
  while (start > 0 && /\s/.test(out[start - 1]!)) start--;
  return out.slice(0, start) + out.slice(tail);
}

/**
 * A timestamp as JavaScript ms, or undefined when it is not a time a `Date` can represent
 * (±8.64e15 ms; beyond that `toISOString` throws "Invalid Date"). For numeric timestamps read
 * from a transcript, which can hold anything.
 */
export const validTime = (ms: number | undefined): number | undefined => (ms !== undefined && Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? ms : undefined);

/** Drops times a `Date` cannot represent from a parsed session (a malformed numeric timestamp in a transcript). */
export function sanitizeTimes(session: ParsedSession): ParsedSession {
  if (session.start !== undefined && validTime(session.start) === undefined) delete session.start;
  if (session.end !== undefined && validTime(session.end) === undefined) delete session.end;
  if (session.firstPrompt !== undefined && validTime(session.firstPrompt) === undefined) delete session.firstPrompt;
  if (session.firstCall !== undefined && validTime(session.firstCall) === undefined) delete session.firstCall;
  for (const touch of session.touches) if (touch.at !== undefined && validTime(touch.at) === undefined) delete touch.at;
  return session;
}

const BOM_BYTES = Buffer.from([0xef, 0xbb, 0xbf]);

/**
 * Calls `onLine` with the bytes of every line of a file (no newline), streaming it in 1 MiB
 * chunks: transcripts reach hundreds of MB, and a line can be several MB on its own (a long file
 * read). Lines are not decoded here: most of a transcript is never needed as text, and turning
 * gigabytes into strings is most of the cost of reading it. A line is only valid during the call.
 * A UTF-8 byte order mark at the start of the file is dropped from the first line.
 */
export async function forEachLineBytes(file: string, onLine: (line: Buffer) => void): Promise<void> {
  const stream = createReadStream(file, { highWaterMark: 1 << 20 });
  let parts: Buffer[] = [];
  let first = true;
  const emit = (line: Buffer) => {
    if (first) {
      first = false;
      if (line.length >= BOM_BYTES.length && line.compare(BOM_BYTES, 0, 3, 0, 3) === 0) line = line.subarray(3);
    }
    onLine(line);
  };
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    let newline = chunk.indexOf(10);
    if (newline < 0) {
      parts.push(chunk);
      continue;
    }
    emit(parts.length > 0 ? Buffer.concat([...parts, chunk.subarray(0, newline)]) : chunk.subarray(0, newline));
    parts = [];
    let from = newline + 1;
    while ((newline = chunk.indexOf(10, from)) >= 0) {
      emit(chunk.subarray(from, newline));
      from = newline + 1;
    }
    if (from < chunk.length) parts.push(chunk.subarray(from));
  }
  if (parts.length > 0) emit(Buffer.concat(parts));
}

/** Calls `onLine` for every line of a file, as text (UTF-8; a trailing `\r` kept). */
export async function forEachLine(file: string, onLine: (line: string) => void): Promise<void> {
  await forEachLineBytes(file, (line) => onLine(line.toString("utf8")));
}

/** Reads a session and its sub-agents' transcripts (`<session>/subagents/*.jsonl`), streaming each file. */
export async function loadClaudeSession(session: SessionFile, fallbackCwd: string, options: ParseOptions = {}): Promise<ParsedSession> {
  const main = new ClaudeTranscript(fallbackCwd, undefined, options);
  await forEachLineBytes(session.file, (line) => main.bytes(line));
  const parsed = main.session;
  // The file name is the id `--session` matches; a resumed session's entries may carry another.
  parsed.id = session.id;
  const subDir = path.join(session.file.slice(0, -".jsonl".length), "subagents");
  let subs: string[] = [];
  try {
    subs = (await fs.readdir(subDir)).filter((f) => f.endsWith(".jsonl")).sort();
  } catch {
    // no sub-agents
  }
  for (const sub of subs) {
    const before = parsed.toolCalls;
    // Sub-agents' titles and prompts are not the session's: no meta from them.
    const child = new ClaudeTranscript(parsed.cwd ?? fallbackCwd, parsed, { light: options.light });
    await forEachLineBytes(path.join(subDir, sub), (line) => child.bytes(line));
    if (parsed.toolCalls > before) parsed.subagents++;
  }
  return parsed;
}

// ---------------------------------------------------------------------------------------------
// The recap

export interface RecapFile {
  /** Relative to the root; absolute (with `~` for the home folder) when outside it. */
  path: string;
  edits: number;
  tools: string[];
  added: number;
  removed: number;
  created: boolean;
  /** Last successful edit, Unix ms. */
  at?: number;
  /** Why this file deserves a second look, if it does. */
  risk?: string;
  /** Still uncommitted now (known only for files inside a git root). */
  dirty?: boolean;
  /** The last edit deleted the file. */
  deleted?: boolean;
  /** Changed by commands: the change is in a commit made during the session (else uncommitted). */
  committed?: boolean;
  /** Changed by commands: the first command of the session that names the file (or a package manager's, for manifests), masked. */
  by?: string;
  /** How `by` was found: the command names the file, or it is a package manager and the file a manifest or lockfile. */
  byRule?: "named" | "package-manager";
  /** A test file (by its path: `*.test.ts`, `tests/`, `test_*.py`, `*_test.go`, ...). */
  test?: boolean;
  /** Edited files: skip markers and assertions the edits added and removed, summed (counts only). */
  signals?: TestSignals;
}

/** One run of a check (tests, a build, a type check, a linter) and how it ended. */
export interface CheckRun {
  kind: CheckKind;
  at?: number;
  outcome: Outcome;
  /** How the outcome is known, or why it is not. */
  why: string;
  /** The command, at most 90 characters, secrets masked (terminal and JSON only; never exported). */
  command: string;
}

export interface Recap {
  /** Where the recap came from: an agent's transcripts, or git for any agent (`recap --git`). */
  source: Agent | "git";
  /** `git` source: the start of the window, when `--since` was given. */
  since?: number;
  /** `git` source: the pull request's range, when `--base` was given (`git-range.ts`). */
  range?: RangeInfo;
  session: string;
  start?: number;
  end?: number;
  toolCalls: number;
  subagents: number;
  root: string;
  /** Edited files inside the root, most lines changed first. */
  edited: RecapFile[];
  /** Edited files outside the root. */
  outside: RecapFile[];
  /** Where the edits landed: area (one or two folder levels) → files, lines. */
  areas: { area: string; files: number; added: number; removed: number }[];
  reads: { files: number; searches: number; outsideFiles: number; areas: { area: string; files: number }[] };
  /**
   * Edits and commands that deserve a second look. Commands are grouped by reason: `what` is the
   * first one, `count` how many there were when more than one.
   */
  attention: { what: string; reason: string; count?: number }[];
  commands: number;
  /** Commands whose result states a non-zero exit code. */
  failedCommands: number;
  /** Every run of a test, build, type check or linter, in time order. */
  checks: CheckRun[];
  failedEdits: number;
  /** Inside the root, read but never edited (for the map). */
  readOnly: string[];
  /**
   * Files git shows changed during the session that no edit tool touched: changed by the
   * session's shell commands, most likely (see `command-changes.ts`). Absent when not worked out
   * (not a git folder, a git recap); `reason` says why when it could not be.
   */
  byCommands?: CommandChanges;
  /**
   * The review checklist ("Before you trust it"), set once the recap is complete (after
   * {@link byCommands}); the text, the exports and `--json` carry it. See `session-review.ts`.
   */
  review?: Review;
}

export interface CommandChanges {
  files: RecapFile[];
  /** Start and end of the window looked at, Unix ms. */
  from?: number;
  to?: number;
  /** Uncommitted files last changed before the session began: left out. */
  before: number;
  /** Uncommitted files last changed after the session ended: left out. */
  after: number;
  /**
   * Uncommitted deletions no command of the session names, in a folder that changed during or
   * after it: they may predate the session (a deleted file has no time), so they are not listed.
   */
  unsure?: string[];
  /** Why it could not be worked out, when it could not. */
  reason?: string;
  /**
   * Commits that reached HEAD during the session without being made in it (a `git pull` by the
   * agent, a checkout, a clone), by HEAD's reflog: not listed, their changes are someone else's
   * work brought in (see `session-commits.ts`).
   */
  arrived?: Arrived;
  /** Set when commits could not be told apart by the reflog and were picked by date: why. */
  commitsNote?: string;
}

/** Why an edited file deserves a second look, or undefined. `rel` uses forward slashes. */
export function riskOf(rel: string): string | undefined {
  const p = rel.replace(/\\/g, "/");
  const base = p.split("/").pop()!.toLowerCase();
  if (/^\.github\/workflows\/|^\.gitlab-ci\.ya?ml$|^\.circleci\/|(^|\/)jenkinsfile$|^azure-pipelines\.ya?ml$|^\.buildkite\//i.test(p)) return "CI configuration";
  if (/^\.env($|\.)/.test(base) && !/\.(example|sample|template)$/.test(base)) return "environment / secrets file";
  if (/\.(pem|key|p12|pfx)$/.test(base) || /^id_(rsa|ed25519|ecdsa)/.test(base) || base === ".npmrc" || base === ".pypirc" || /^credentials/.test(base)) return "credentials";
  if (/(^|\/)(claude\.md|agents\.md|gemini\.md|\.cursorrules)$/i.test(p) || /(^|\/)\.claude\/(settings|commands|agents|hooks)/.test(p) || /(^|\/)\.cursor\/rules/.test(p) || base === ".mcp.json") {
    return "the agent's own instructions or permissions";
  }
  if (/^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|cargo\.lock|go\.sum|gemfile\.lock|composer\.lock|uv\.lock)$/.test(base)) return "lockfile";
  if (/^(package\.json|requirements[\w.-]*\.txt|pyproject\.toml|cargo\.toml|go\.mod|gemfile|composer\.json)$/.test(base)) return "dependencies";
  if (/(^|\/)(\.husky|\.git)\//.test(p) || base === ".pre-commit-config.yaml") return "git hooks";
  if (/^dockerfile|^docker-compose|\.tf$|(^|\/)k8s\//.test(base) || /(^|\/)(terraform|helm)\//.test(p)) return "infrastructure";
  if (/(^|\/)migrations?\//.test(p)) return "database migration";
  return undefined;
}

const COMMAND_RISKS: [RegExp, string][] = [
  [/\bgit\s+push\b[^;&|]*(\s--force\b|\s-f\b|\s--force-with-lease\b)/, "force push"],
  [/\bgit\s+push\b/, "pushes to a remote"],
  [/\bgit\s+reset\s+--hard\b|\bgit\s+clean\s+-\w*f|\bgit\s+checkout\s+--\s|\bgit\s+restore\s/, "discards changes"],
  [/\bgit\s+commit\b[^;&|]*--no-verify\b/, "skips git hooks"],
  [/\brm\s+(-\w*r\w*f|-\w*f\w*r|-r\s+-f|-f\s+-r|--recursive)\b/, "deletes recursively"],
  [/\b(npm|pnpm|yarn|bun)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b|\bgem\s+push\b/, "publishes a package"],
  [/\bsudo\b/, "runs as root"],
  [/\b(curl|wget)\b[^|;]*\|\s*(sudo\s+)?(ba|z)?sh\b/, "pipes a download into a shell"],
  [/\bchmod\s+(-R\s+)?777\b/, "opens permissions to everyone"],
  [/\b(drop\s+(table|database)|truncate\s+table)\b/i, "drops data"],
];

/** Why a shell command deserves a second look, or undefined. */
export function commandRisk(command: string): string | undefined {
  return riskyPart(command)?.reason;
}

/** The reason and where in the command the risky part starts. */
export function riskyPart(command: string): { reason: string; index: number } | undefined {
  // Only what the shell runs: a heredoc written into a file, or a `python -c` script, is not run here.
  const text = executedText(command);
  for (const [pattern, reason] of COMMAND_RISKS) {
    const match = pattern.exec(text);
    if (match) return { reason, index: match.index };
  }
  return undefined;
}

const SECRET_NAME = String.raw`[A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|PASS|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIALS?|AUTHORIZATION)[A-Za-z0-9_]*`;
/** A secret-named header or field written with a hyphen: `x-api-key`, `x-auth-token`, `client-secret`. */
// Bounded: an unbounded `[A-Za-z0-9_-]*` on both sides spanned a long `a-a-a-…` run (quadratic).
const HYPHEN_SECRET_NAME = String.raw`[A-Za-z0-9_-]{0,31}(?:API|AUTH|ACCESS|REFRESH|SESSION|BEARER|SECRET|PRIVATE|CLIENT)[-_](?:KEY|TOKEN|SECRET|PASS|PASSWORD)[A-Za-z0-9_-]{0,31}`;
/** A masked span is a string, or a function of the match (the opaque-string rule checks it first). */
type SecretReplacement = string | ((match: string) => string);
const SECRET_PATTERNS: [RegExp, SecretReplacement][] = [
  // Authorization: Bearer x / Basic x (first, so the header rule below cannot mask only the word).
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 ***"],
  // NAME=value and NAME: value where the name says it is a secret (env assignments, headers, JSON).
  [new RegExp(String.raw`\b(${SECRET_NAME})(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s'";&|]+)`, "gi"), "$1$2***"],
  // Header and field names written with a hyphen: `x-api-key: v`, `x-auth-token: v`, `api-key=v`.
  [new RegExp(String.raw`\b(${HYPHEN_SECRET_NAME})(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s'";&|]+)`, "gi"), "$1$2***"],
  // --token x, --password=x, -p x after a secret-named flag.
  [/(--?(?:token|password|passwd|pass|secret|api-?key|access-?key|auth)(?:=|\s+))("[^"]*"|'[^']*'|[^\s'";&|]+)/gi, "$1***"],
  // `curl -u user:pass` / `--user user:pass`: the argument holds a colon (`docker run -u 1000` is left).
  [/(\s(?:-u|--user)(?:\s+|=))("[^"]*:[^"]*"|'[^']*:[^']*'|[^\s"':]+:[^\s"']+)/gi, "$1***"],
  // Credentials in a URL: scheme://user:pass@host. The scheme is bounded (real ones are short): an
  // unbounded `[a-z0-9+.-]*` was quadratic on a long run like `a-a-a-…` with no `://` after it.
  [/(\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@]+:)[^\s@/]+@/gi, "$1***@"],
  // A PEM private key block: masked to its END line, or to the end of the text when cut short.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, "***"],
  // Well-known key shapes: sk-… and Stripe sk_live_/rk_live_/whsec_…, GitHub gh?_/github_pat_,
  // Slack xox?- and xapp-, AWS access key ids (AKIA, ASIA, …), npm_, GitLab gl*-…, Google AIza…,
  // Hugging Face hf_, Shopify shp*, Square sq0*, and JWTs.
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}|\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|\bwhsec_[A-Za-z0-9]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bxapp-[0-9A-Z]-[A-Z0-9-]{10,}|\b(?:AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|APKA|AUKS|ASCA)[0-9A-Z]{16}\b|\bnpm_[A-Za-z0-9]{20,}|\bgl(?:pat|oas|rt|dt|cbt|soat|ft|imt|agent)-[A-Za-z0-9_-]{16,}|\bAIza[0-9A-Za-z_-]{30,}|\bhf_[A-Za-z0-9]{20,}|\bshp(?:at|ss|ca|pa)_[0-9a-fA-F]{32}\b|\bsq0(?:atp|csp)-[0-9A-Za-z_-]{20,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, "***"],
  // Any other long opaque string (40+ hex or base64-ish characters), masked only when it holds a
  // digit and a letter. One greedy pass over the run: the lookaheads this replaces re-scanned the
  // rest of the run from every boundary inside it (quadratic on `a-a-a-…`).
  [/[A-Za-z0-9+/_-]{40,}={0,2}/g, (match) => (/\d/.test(match) && /[A-Za-z]/.test(match) ? "***" : match)],
];

/**
 * Masks what looks like a secret in a command line before it is printed: values of secret-named
 * variables, flags and headers, URL passwords, well-known key formats and long opaque strings.
 * A recap may be pasted into a chat or an issue; a token in a flagged `curl` must not go with it.
 */
export function redactSecrets(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = typeof replacement === "string" ? out.replace(pattern, replacement) : out.replace(pattern, replacement as (substring: string, ...args: string[]) => string);
  }
  return out;
}

/**
 * At most 90 characters of a command, secrets masked, showing the risky part when it starts late
 * in a long line.
 */
export function commandSnippet(command: string, index = 0, max = 90): string {
  const raw = command.replace(/\s+/g, " ").trim();
  const line = redactSecrets(raw);
  // Masking shortens the line; move the match index by the same amount, roughly.
  index = Math.max(0, index - (raw.length - line.length));
  if (line.length <= max) return line;
  // Whitespace collapsing shifts the index a little; start a few characters early to keep the match.
  const start = index > 30 ? Math.min(line.length - max + 1, Math.max(0, index - 12)) : 0;
  const head = start > 0 ? "…" : "";
  const body = line.slice(start, start + max - head.length - 1);
  return `${head}${body}${start + body.length < line.length ? "…" : ""}`;
}

/** `rel` (forward slashes) when `file` is inside one of `roots`, else undefined. */
export function inside(file: string, roots: readonly string[]): string | undefined {
  for (const root of roots) {
    const rel = path.relative(root, file);
    if (rel === "") return ".";
    // Compare the first segment, not a prefix: `..cache/x` is a folder inside the root (as store.isInside).
    if (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) return rel.split(path.sep).join("/");
  }
  return undefined;
}

/**
 * `file` with the home folder written `~`: the home itself is `~`, a file inside it `~/...` (or
 * `~\...`), keeping `file`'s own separators. Windows paths compare case-insensitively and with
 * either slash, as Windows does: `C:/Users/ana/x` is inside home `C:\Users\ana`.
 */
export function tilde(file: string, home = os.homedir()): string {
  if (!home) return file;
  const bare = home.replace(/[\\/]+$/, "");
  if (!bare) return file;
  const windows = (p: string) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\");
  const win = windows(file) || windows(home);
  const norm = (p: string) => (win ? p.replace(/\//g, "\\").toLowerCase() : p);
  const f = norm(file);
  const h = norm(bare);
  if (f === h) return "~";
  // A boundary is either slash, so `/Users/a/x` works on any host (Windows real paths fold to `\`).
  const after = f.startsWith(h) ? f.slice(h.length) : "";
  if (win ? after.startsWith("\\") : after.startsWith("/")) return `~${file.slice(bare.length)}`;
  return file;
}

/** The folders every path shares (`a/b` for `a/b/x.ts` and `a/b/c/y.ts`), or "". */
function commonFolder(paths: readonly string[]): string {
  if (paths.length === 0) return "";
  let common = paths[0]!.split("/").slice(0, -1);
  for (const p of paths) {
    const parts = p.split("/").slice(0, -1);
    let i = 0;
    while (i < common.length && i < parts.length && common[i] === parts[i]) i++;
    common = common.slice(0, i);
  }
  return common.join("/");
}

/**
 * Groups paths by area: below the folder they all share, the next folder down (`src/api`), or
 * the shared folder itself for files directly in it (`(top level)` at the root).
 */
function groupAreas<T extends { path: string }>(items: readonly T[]): { area: string; items: T[] }[] {
  const common = commonFolder(items.map((i) => i.path));
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const rest = (common ? item.path.slice(common.length + 1) : item.path).split("/");
    const area = rest.length === 1 ? common || "(top level)" : [common, rest[0]].filter(Boolean).join("/");
    groups.set(area, [...(groups.get(area) ?? []), item]);
  }
  return [...groups].map(([area, list]) => ({ area, items: list }));
}

/**
 * Sums a parsed session up for `roots` (the folder as given and its real path).
 * @param dirty - for files in the current scan (relative paths), whether each is uncommitted
 *   now; marks each edited file. Files the scan does not hold (deleted, past the file cap, not
 *   in git) get no mark.
 */
export function buildRecap(session: ParsedSession, roots: readonly string[], dirty?: ReadonlyMap<string, boolean>): Recap {
  const editedIn = new Map<string, RecapFile>();
  const editedOut = new Map<string, RecapFile>();
  const read = new Set<string>();
  let outsideReads = 0;
  let searches = 0;
  let commands = 0;
  let failedEdits = 0;
  const attention: Recap["attention"] = [];
  /** Risky commands grouped by reason: the first one as the example, and how many. */
  const risky = new Map<string, { what: string; count: number }>();
  const checks: CheckRun[] = [];
  let failedCommands = 0;
  for (const touch of session.touches) {
    if (touch.kind === "run") {
      commands++;
      if ((touch.exit !== undefined && touch.exit !== 0) || (touch.failed && touch.exit === undefined && !touch.notRun && !touch.timedOut)) failedCommands++;
      if (touch.command && !touch.notRun) checks.push(...checkRuns(touch));
      const found = touch.command ? riskyPart(touch.command) : undefined;
      if (found) {
        const reason = found.reason;
        const group = risky.get(reason) ?? { what: commandSnippet(executedText(touch.command!), found.index), count: 0 };
        group.count++;
        risky.set(reason, group);
      }
      continue;
    }
    if (touch.failed) {
      if (touch.kind === "edit") failedEdits++;
      continue;
    }
    if (touch.kind === "search") searches++;
    for (const file of touch.paths) {
      const rel = inside(file, roots);
      if (touch.kind === "edit") {
        const map = rel ? editedIn : editedOut;
        const key = rel ?? tilde(file);
        const entry = map.get(key) ?? { path: key, edits: 0, tools: [], added: 0, removed: 0, created: false };
        entry.edits++;
        if (!entry.tools.includes(touch.tool)) entry.tools.push(touch.tool);
        entry.added += touch.added ?? 0;
        entry.removed += touch.removed ?? 0;
        if (touch.created && entry.edits === 1) entry.created = true;
        if (touch.deleted) entry.deleted = true;
        else if (entry.deleted) delete entry.deleted;
        if (touch.signals) entry.signals = addSignals(entry.signals, touch.signals);
        if (touch.at !== undefined) entry.at = Math.max(entry.at ?? 0, touch.at);
        map.set(key, entry);
      } else if (touch.kind === "read" || touch.listed) {
        // A search that listed no files names only the folder it searched: not a file read.
        if (rel && rel !== ".") read.add(rel);
        else if (!rel) outsideReads++;
      }
    }
  }
  const byLines = (a: RecapFile, b: RecapFile) => b.added + b.removed - (a.added + a.removed) || a.path.localeCompare(b.path);
  const edited = [...editedIn.values()].sort(byLines);
  for (const file of edited) {
    file.risk = riskOf(file.path);
    if (isTestPath(file.path)) file.test = true;
    const now = dirty?.get(file.path);
    if (now !== undefined) file.dirty = now;
  }
  const outside = [...editedOut.values()].sort(byLines);
  for (const file of outside) file.risk = "outside this folder";
  const fileAttention = [...outside, ...edited.filter((f) => f.risk)].map((f) => ({ what: f.path, reason: f.risk! }));
  const areas = groupAreas(edited)
    .map(({ area, items }) => ({
      area,
      files: items.length,
      added: items.reduce((n, f) => n + f.added, 0),
      removed: items.reduce((n, f) => n + f.removed, 0),
    }))
    .sort((a, b) => b.files - a.files || b.added + b.removed - (a.added + a.removed) || a.area.localeCompare(b.area));
  const readOnly = [...read].filter((rel) => !editedIn.has(rel)).sort();
  const readAreas = groupAreas([...read].map((p) => ({ path: p })))
    .map(({ area, items }) => ({ area, files: items.length }))
    .sort((a, b) => b.files - a.files || a.area.localeCompare(b.area));
  return {
    source: session.source ?? session.agent ?? "claude-code",
    ...(session.since !== undefined ? { since: session.since } : {}),
    ...(session.range ? { range: session.range } : {}),
    session: session.id,
    start: session.start,
    end: session.end,
    toolCalls: session.toolCalls,
    subagents: session.subagents,
    root: roots[0] ?? "",
    edited,
    outside,
    areas,
    reads: { files: read.size, searches, outsideFiles: outsideReads, areas: readAreas },
    attention: [
      ...fileAttention,
      ...attention,
      ...[...risky].map(([reason, g]) => (g.count > 1 ? { what: g.what, reason, count: g.count } : { what: g.what, reason })),
    ],
    commands,
    failedCommands,
    checks,
    failedEdits,
    readOnly,
  };
}

/**
 * The checks one command ran and how each ended: the test runner's summary when there is one,
 * else the exit code when it is the check's own (nothing but `&&` after it), else unknown, with
 * the reason in words.
 */
export function checkRuns(touch: Touch): CheckRun[] {
  let found = checksIn(touch.command ?? "");
  // The agent's own check (Aider's /test, /lint, auto-lint): its kind is known, the command line may not say.
  if (found.length === 0 && touch.checkKind) found = [{ kind: touch.checkKind, exitIsCheck: true }];
  if (found.length === 0) return [];
  const command = commandSnippet(executedText(touch.command!));
  const sure = found.filter((c) => c.exitIsCheck).length;
  return found.map(({ kind, exitIsCheck }): CheckRun => {
    const run = (outcome: Outcome, why: string): CheckRun => ({ kind, ...(touch.at !== undefined ? { at: touch.at } : {}), outcome, why, command });
    if (touch.background) return run("unknown", "it ran in the background");
    if (touch.resultUnknown && touch.exit === undefined) return run("unknown", touch.resultUnknown);
    if (touch.timedOut) return run("fail", "it timed out");
    if (kind === "test" && touch.summary) return run(touch.summary, "the test runner's summary");
    if (touch.exit === undefined) {
      // An error result that ran (see `runResult`): a non-zero exit, its code not stated.
      if (touch.failed && exitIsCheck && sure <= 1) return run("fail", touch.exitWhy ?? "its result is marked as an error");
      return run("unknown", touch.failed ? "its result is marked as an error, and the line does not say which part failed" : "no result recorded");
    }
    if (!exitIsCheck) return run("unknown", "a pipe, ; or || after it hides its exit code");
    if (touch.exit === 0) return run("pass", touch.exitWhy ?? "exit code 0");
    // Several checks chained with &&: one of them failed, the line does not say which.
    if (sure > 1) return run("unknown", `one of ${sure} checks on the line failed (exit code ${touch.exit})`);
    return run("fail", `exit code ${touch.exit}`);
  });
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function clock(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const lines = (f: { added: number; removed: number }) => `+${f.added} −${f.removed}`;

const AGENT_NAMES: Record<Agent, string> = { "claude-code": "Claude Code", codex: "Codex", "open-interpreter": "Open Interpreter", cursor: "Cursor", gemini: "Gemini CLI", opencode: "OpenCode", mimocode: "MiMo Code", copilot: "Copilot CLI", cline: "Cline", roo: "Roo Code", kilo: "Kilo Code", aider: "Aider", zed: "Zed", continue: "Continue", vscode: "VS Code Copilot Chat", goose: "Goose", qwen: "Qwen Code", kimi: "Kimi CLI", crush: "Crush", openhands: "OpenHands", codewhale: "Codewhale", omp: "oh-my-pi", forge: "Forge", pi: "pi", janus: "Janus", reasonix: "Reasonix", freehand: "FreeHand", deepcode: "Deep Code CLI", vibe: "Mistral Vibe", "amazon-q": "Amazon Q CLI", codebuff: "Codebuff", jcode: "jcode", qoder: "Qoder CLI", qodercn: "Qoder CLI CN", droid: "Factory Droid CLI", devin: "Devin CLI" };

/** What a Continue recap cannot say, printed under it: its session file keeps what the model sent for an edit, not the result. */
export const CONTINUE_LIMITS =
  "Continue's session file keeps what the model sent for an edit, not the result: edit_existing_file is counted as made with no line counts (git shows what changed), and a terminal command's outcome is what Continue recorded for it.";

/** What a Cursor recap cannot say, printed under it: its transcript holds the calls, not their results. */
export const CURSOR_LIMITS =
  "Cursor's transcript records each tool call but not its result: edits are counted as made (git shows what changed), and whether commands and test runs passed is unknown.";

/** What the closing line says about commits: ones pulled in, not listed; or why commits were picked by date. */
export function commitsText(by: Pick<CommandChanges, "arrived" | "commitsNote">): string {
  const a = by.arrived;
  const arrived = a
    ? ` Not listed: ${a.more ? `more than ${plural(a.commits, "commit")}` : plural(a.commits, "commit")} that reached this repository during the session by git ${a.how.join(", ") || "moving HEAD"} (HEAD's reflog): changes brought in, not made in the session.`
    : "";
  const note = by.commitsNote ? ` ${by.commitsNote[0]!.toUpperCase()}${by.commitsNote.slice(1)}` : "";
  return arrived + note;
}

/** The closing line: what the recap can and cannot say about files changed by shell commands. */
function commandChangesNote(by: CommandChanges | undefined): string {
  if (!by) return "Shell commands can change files too; the map's corner flags show every uncommitted file.";
  if (by.reason) return `Files changed by shell commands are not listed: ${by.reason} The map's corner flags show every uncommitted file.`;
  const left = [
    by.before > 0 ? `${plural(by.before, "file")} already uncommitted before the session` : "",
    by.after > 0 ? `${plural(by.after, "file")} changed after it ended` : "",
  ].filter(Boolean);
  const unsure = by.unsure ?? [];
  const shown = unsure.slice(0, 3).join(", ") + (unsure.length > 3 ? `, +${unsure.length - 3} more` : "");
  const leftOut =
    (left.length > 0 ? ` Left out: ${left.join(" and ")}.` : "") +
    (unsure.length > 0
      ? ` Not listed, uncertain: ${plural(unsure.length, "deleted file")} no command of the session names (${shown}); a deleted file has no time, so ${unsure.length === 1 ? "it" : "they"} may have been deleted before the session.`
      : "") +
    commitsText(by);
  if (by.files.length === 0) return `Git shows no other file changed during the session: the edit tools account for every change.${leftOut}`;
  // Git compares with the last commit: a file already changed before the session counts that too.
  const counts = by.files.some((f) => !f.committed && !f.created && !f.deleted)
    ? " Their line counts are git's, against the last commit: they include any change a file already had, uncommitted, before the session."
    : "";
  return (
    "Those files changed in git during the session (uncommitted, or in a commit made then) with no edit tool touching them: " +
    `a shell command most likely changed them, but you or another program could have too.${counts}${leftOut}`
  );
}

/** The recap as text for a terminal: what was touched, where, and what deserves a look. */
export function recapText(recap: Recap, maxFiles = 12): string {
  const out: string[] = [];
  const when =
    recap.start !== undefined && recap.end !== undefined
      ? `, ${clock(recap.start)} → ${clock(recap.end).slice(clock(recap.end).slice(0, 10) === clock(recap.start).slice(0, 10) ? 11 : 0)} (${duration(recap.end - recap.start)})`
      : "";
  const subs = recap.subagents > 0 ? ` incl. ${plural(recap.subagents, "sub-agent")}` : "";
  if (recap.source === "git") {
    out.push(
      recap.range
        ? `${rangeText(recap.range)}, by any agent or person:`
        : recap.since !== undefined
        ? `Changes in git since ${clock(recap.since)} (commits and uncommitted work), by any agent or person:`
        : "Uncommitted changes in git (by any agent or person):",
    );
  } else {
    // jcode ids start `session_<name>_<time>_<hex>`: the part after `session_` names the session.
    const shownId = recap.source === "jcode" && recap.session.startsWith("session_") ? recap.session.slice("session_".length) : recap.session;
    out.push(`${AGENT_NAMES[recap.source]} session ${shownId.slice(0, 8)}${when}: ${plural(recap.toolCalls, "tool call")}${subs}.`);
  }
  if (recap.range) out.push(...rangeNotes(recap.range));
  out.push("");
  const review = reviewText(recap.review ?? reviewOf(recap));
  if (review.length > 0) out.push(...review, "");
  if (recap.edited.length === 0 && recap.outside.length === 0) {
    out.push(recap.source === "git" ? "No changed files." : `No files edited with ${recap.source === "codex" || recap.source === "open-interpreter" ? "apply_patch" : recap.source === "cursor" ? "StrReplace, Write, ApplyPatch or Delete" : recap.source === "gemini" ? "write_file or replace" : recap.source === "qwen" ? "write_file or edit" : recap.source === "kimi" ? "WriteFile or StrReplaceFile" : recap.source === "crush" ? "edit, multiedit or write" : recap.source === "openhands" ? "file_editor or apply_patch" : recap.source === "deepcode" ? "edit or write" : recap.source === "vibe" ? "edit or write_file" : recap.source === "amazon-q" ? "fs_write" : recap.source === "codewhale" ? "write, edit or apply_patch" : recap.source === "omp" ? "edit or write" : recap.source === "forge" ? "write, patch or multi_patch" : recap.source === "pi" || recap.source === "janus" ? "edit or write" : recap.source === "reasonix" ? "edit_file, multi_edit or write_file" : recap.source === "freehand" ? "bash commands" : recap.source === "mimocode" ? "edit, write, multiedit, apply_patch or notebook_edit" : recap.source === "opencode" ? "edit, write or patch" : recap.source === "copilot" ? "create, edit or apply_patch" : recap.source === "jcode" ? "edit, write or apply_patch" : recap.source === "cline" ? "write_to_file, replace_in_file or apply_patch" : recap.source === "roo" ? "write_to_file, apply_diff, edit, edit_file or apply_patch" : recap.source === "kilo" ? "edit, write, apply_patch or write_to_file" : "Edit or Write"}.`);
  } else {
    const total = recap.edited.reduce((t, f) => ({ added: t.added + f.added, removed: t.removed + f.removed }), { added: 0, removed: 0 });
    // Every edit under one folder: name it once, then print paths below it.
    const common = commonFolder(recap.edited.map((f) => f.path));
    const short = (p: string) => (common && p.startsWith(`${common}/`) ? p.slice(common.length + 1) : common === p ? "./" : p);
    const under = common ? ` under ${common}/` : "";
    out.push(`Edited ${plural(recap.edited.length, "file")}${under} in ${plural(recap.areas.length, "area")}, ${lines(total)} lines:`);
    // One area says nothing the headline does not: go straight to the files.
    if (recap.areas.length > 1) {
      const width = Math.max(...recap.areas.map((a) => short(a.area).length), 4);
      for (const area of recap.areas.slice(0, 8)) out.push(`  ${short(area.area).padEnd(width)}  ${plural(area.files, "file").padEnd(9)} ${lines(area)}`);
      if (recap.areas.length > 8) out.push(`  … ${plural(recap.areas.length - 8, "more area")}`);
      out.push("");
    }
    const pw = Math.min(60, Math.max(...recap.edited.slice(0, maxFiles).map((f) => short(f.path).length), 4));
    for (const file of recap.edited.slice(0, maxFiles)) {
      const tags = [file.deleted ? "deleted" : file.created ? "new" : "", file.edits > 1 ? `${file.edits} edits` : "", file.dirty === false && recap.source !== "git" && recap.source !== "aider" ? "committed or undone since" : ""].filter(Boolean).join(", ");
      out.push(`  ${short(file.path).padEnd(pw)}  ${lines(file).padEnd(11)}${tags ? ` ${tags}` : ""}`);
    }
    if (recap.edited.length > maxFiles) out.push(`  … ${plural(recap.edited.length - maxFiles, "more file")} (--json lists all)`);
  }
  if (recap.outside.length > 0) {
    out.push("");
    out.push(`Outside this folder (${recap.outside.length}):`);
    for (const file of recap.outside.slice(0, maxFiles)) out.push(`  ! ${file.path}  ${lines(file)}  ${file.tools.join(", ")}`);
  }
  const looks = recap.attention.filter((a) => a.reason !== "outside this folder");
  if (looks.length > 0) {
    out.push("");
    out.push(`Worth a look (${looks.length}):`);
    for (const item of looks.slice(0, maxFiles)) {
      out.push(`  ! ${item.what}  (${item.reason}${item.count ? `; ${item.count} commands like this` : ""})`);
    }
    if (looks.length > maxFiles) out.push(`  … ${looks.length - maxFiles} more (--json lists all)`);
  }
  if (recap.source === "git") {
    out.push("");
    out.push("From git, so it works for any agent (Codex, Cursor, Claude Code...); it cannot see reads or commands.");
    return out.join("\n");
  }
  const byCommands = recap.byCommands;
  if (byCommands && byCommands.files.length > 0) {
    out.push("");
    out.push(`Changed by commands, not by edit tools (${byCommands.files.length}), from git:`);
    const pw = Math.min(50, Math.max(...byCommands.files.slice(0, maxFiles).map((f) => f.path.length), 4));
    for (const file of byCommands.files.slice(0, maxFiles)) {
      const tags = [file.deleted ? "deleted" : file.created ? "new" : "", file.committed ? "committed" : "", file.by ? `${file.byRule === "package-manager" ? "likely from" : "named in"}: ${file.by}` : ""].filter(Boolean).join("; ");
      out.push(`  ${file.path.padEnd(pw)}  ${lines(file).padEnd(11)}${tags ? ` ${tags}` : ""}`);
    }
    if (byCommands.files.length > maxFiles) out.push(`  … ${plural(byCommands.files.length - maxFiles, "more file")} (--json lists all)`);
  }
  if (recap.source === "codex" || recap.source === "open-interpreter") {
    out.push("");
    out.push(`${plural(recap.commands, "shell command")}; ${AGENT_NAMES[recap.source]} logs no file reads or searches of its own.`);
  } else {
    out.push("");
    const readArea = recap.reads.areas.slice(0, 3).map((a) => `${a.area} ${a.files}`).join(", ");
    out.push(
      `Read ${plural(recap.reads.files, "file")}${readArea ? ` (${readArea}${recap.reads.areas.length > 3 ? ", …" : ""})` : ""}, ` +
        `${plural(recap.reads.searches, "search", "searches")}, ${plural(recap.commands, "shell command")}` +
        `${recap.reads.outsideFiles > 0 ? `; ${plural(recap.reads.outsideFiles, "read")} outside this folder` : ""}.`,
    );
  }
  if (recap.failedEdits > 0) out.push(`${plural(recap.failedEdits, "edit")} failed and changed nothing.`);
  if (recap.source === "cursor") out.push(CURSOR_LIMITS);
  if (recap.source === "continue") out.push(CONTINUE_LIMITS);
  out.push(commandChangesNote(byCommands));
  return out.join("\n");
}

/** The folder every edit inside the root shares, for the map link's `&focus=`; undefined at the top. */
export function recapFocus(recap: Recap): string | undefined {
  return commonFolder(recap.edited.map((f) => f.path)) || undefined;
}

/**
 * Highlights for the map: edits as Done (Issue when they deserve a look), then files changed by
 * commands the same way. Outside and deleted files cannot be drawn.
 */
export function recapHighlights(recap: Recap, max = 100): { path: string; kind: "done" | "issue"; note: string }[] {
  const edits = recap.edited.filter((file) => !file.deleted).slice(0, max).map((file) => {
    const what = `${file.created ? "Created" : `Edited${file.edits > 1 ? ` ${file.edits}×` : ""}`} (${file.tools.join(", ")}) ${lines(file)}`;
    return file.risk
      ? { path: file.path, kind: "issue" as const, note: `${what}. Worth a look: ${file.risk}` }
      : { path: file.path, kind: "done" as const, note: what };
  });
  const commands = (recap.byCommands?.files ?? []).filter((file) => !file.deleted).slice(0, Math.max(0, max - edits.length)).map((file) => {
    const what = `Changed by a command, not an edit tool${file.committed ? " (committed)" : ""} ${lines(file)}${file.by ? `; ${file.byRule === "package-manager" ? "likely from" : "named in"}: ${file.by}` : ""}`;
    return file.risk
      ? { path: file.path, kind: "issue" as const, note: `${what}. Worth a look: ${file.risk}` }
      : { path: file.path, kind: "done" as const, note: what };
  });
  return [...edits, ...commands];
}
