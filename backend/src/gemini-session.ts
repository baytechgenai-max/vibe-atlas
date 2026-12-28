/**
 * Gemini CLI sessions for `recap`: what a Gemini CLI session touched, read from its session file.
 *
 * Where (Gemini CLI's `ChatRecordingService` and `Storage`, packages/core of google-gemini/gemini-cli;
 * its docs, docs/cli/session-management.md, name the folder but not the format):
 *
 *     ~/.gemini/tmp/<project>/chats/session-<yyyy-mm-ddThh-mm>-<first 8 of the session id>.jsonl
 *     ~/.gemini/tmp/<project>/chats/<session id>/<sub-agent session id>.jsonl      (sub-agents)
 *
 * `<project>` was the SHA-256 of the project folder's path (still the session's `projectHash`), and
 * since 2026 is a short name ("my-repo", "my-repo-1") kept in `~/.gemini/projects.json` and in a
 * `.project_root` file in that folder holding the path; older folders are moved to the new name
 * when Gemini CLI next runs there. `GEMINI_CLI_HOME` moves `~`; under macOS's Seatbelt sandbox the
 * files go to `~/.cache/.gemini`. Files written before the change to JSONL are one JSON object
 * (`session-....json`, `{ sessionId, projectHash, startTime, lastUpdated, messages: [...] }`);
 * resuming one copies it into a `.jsonl` beside it.
 *
 * A `.jsonl` file is a log, one JSON object per line:
 *
 *     { sessionId, projectHash, startTime, lastUpdated, kind?, directories? }   the header
 *     { id, timestamp, type: "user" | "gemini" | "info" | "error" | "warning", content, ... }
 *     { $set: { lastUpdated | summary | ... } }
 *     { $patch: { updates?: [{ id, content?, toolCalls?: [{ id, result }] }], removeIds?, orderIds? } }
 *     { $rewindTo: <message id> }
 *
 * A message is appended again, whole, each time it changes: a `gemini` message first with its tool
 * calls `scheduled`, then again with each call's `status` (`success`, `error`, `cancelled`),
 * `result` (the parts sent back to the model: `{ functionResponse: { id, name, response: { output
 * | error } } }`), `resultDisplay` and the time it ended. The last copy of a message wins. Tool
 * results are also sent back as a `user` message whose parts are all `functionResponse`s: that is
 * not the person speaking. `$rewindTo`, `removeIds` and masked results in `$patch` change what the
 * model sees next, not what already ran: calls and their first result are kept.
 *
 * The tools that matter here, with their arguments (older names in brackets):
 *
 * - edits: `write_file` `{ file_path, content }`, `replace` `{ file_path, old_string, new_string,
 *   allow_multiple? }`. Their `resultDisplay` holds the unified diff of what was written
 *   (`fileDiff`) and `isNewFile`; line counts come from the diff, else from the arguments;
 * - reads: `read_file` `{ file_path [absolute_path] }`, `read_many_files` `{ include: [...] }`;
 * - searches: `glob`, `grep_search` [`search_file_content`], `list_directory`, each `{ dir_path [path] }`;
 * - commands: `run_shell_command` `{ command, dir_path? [directory], is_background? }`. Its output
 *   to the model is `Output: ...` then, when they apply, `Error: ...`, `Exit Code: N` (only when not
 *   0; older versions always wrote it, `(none)` when there was none), `Signal: ...`,
 *   `Background PIDs: ...`, `Process Group PGID: N`, wrapped in `<untrusted_context>`; so the exit
 *   code is read from those closing lines, and a run that has them but no `Exit Code` exited 0.
 *
 * What the file does not say, and so what a Gemini CLI recap cannot know:
 * - the folder the session ran in (only its hash): it is the folder the session was found for;
 * - a command's exit code when the output was summarized or condensed by Gemini CLI before it was
 *   kept (settings `summarizeToolOutput`, context management): "unknown", with that reason;
 * - a call whose result never came (the session ended while it ran): "unknown", with that reason.
 *
 * Checkpoints (`<project>/checkpoints/`, made before edits when checkpointing is on) and `/chat
 * save` files are copies of the same conversation for restoring it: not read.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output
 * for its exit code and test summary. Parsing is pure ({@link GeminiSession}); the disk is touched
 * only by {@link findGeminiSessions}, {@link isGeminiSession} and {@link loadGeminiSession}.
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { testSignals, testSummary } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a command's outcome is unknown when Gemini CLI kept its output without the closing lines. */
export const GEMINI_NO_EXIT = "Gemini CLI kept the command's output without its exit code (summarized or condensed)";
/** Why a command's outcome is unknown when its result never came. */
export const GEMINI_NO_RESULT = "Gemini CLI's session file has the call but no result (the session ended while it ran)";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

// `edit` is Qwen Code's name for `replace` (same arguments): its sessions before v0.4.0 are this format (see qwen-session.ts).
const EDIT = new Set(["write_file", "replace", "edit"]);
const READ = new Set(["read_file", "read_many_files"]);
const SEARCH = new Set(["glob", "grep_search", "search_file_content", "list_directory"]);
const RUN = new Set(["run_shell_command"]);
/** A call's status once it has ended (the others: validating, scheduled, awaiting_approval, executing). */
const ENDED = new Set(["success", "error", "cancelled"]);

function time(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** The text a tool result carries: each part's `functionResponse.response.output` / `.error`, or `text`. */
export function geminiResultText(result: unknown): string {
  const out: string[] = [];
  const visit = (part: unknown) => {
    if (typeof part === "string") return void out.push(part);
    const p = obj(part);
    if (typeof p.text === "string") out.push(p.text);
    const fr = obj(p.functionResponse);
    if (typeof fr.response === "string") out.push(fr.response);
    const response = obj(fr.response);
    if (typeof response.output === "string") out.push(response.output);
    if (typeof response.error === "string") out.push(response.error);
  };
  if (Array.isArray(result)) result.forEach(visit);
  else visit(result);
  return out.join("\n");
}

/** Whether a message's parts are all tool results (`functionResponse`): Gemini CLI's tool-response turn. */
function isToolResponse(content: unknown): boolean {
  return Array.isArray(content) && content.length > 0 && content.every((p) => !!obj(p).functionResponse);
}

/** The words of a `user` message: a string, or its text parts joined. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return typeof obj(content).text === "string" ? (obj(content).text as string) : "";
  return content.map((p) => (typeof p === "string" ? p : typeof obj(p).text === "string" ? (obj(p).text as string) : "")).join("");
}

/** Keeps the start and the end of a long output: the exit code and a test summary close it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

/** The lines added and removed by a unified diff (`fileDiff`), its `---` / `+++` headers set aside. */
export function unifiedDiffLines(diff: string): { added: string[]; removed: string[] } {
  const added: string[] = [];
  const removed: string[] = [];
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) inHunk = true;
    else if (!inHunk) continue;
    else if (line.startsWith("+")) added.push(line.slice(1));
    else if (line.startsWith("-")) removed.push(line.slice(1));
  }
  return { added, removed };
}

export type ShellEnd = { exit: number } | { signal: string } | { error: true } | { background: true } | { timedOut: true } | { cancelled: true } | undefined;

const TRAILER = /^(Error|Exit Code|Signal|Background PIDs|Process Group PGID): ?(.*)$/;

/**
 * How a `run_shell_command` ended, from its output to the model (see the module comment): the
 * closing `Exit Code` / `Signal` / `Error` lines, or exit 0 when the output has Gemini CLI's shape
 * and none of them. Undefined when the output is in no shape Gemini CLI writes (summarized).
 */
export function geminiShellEnd(output: string): ShellEnd {
  let text = output.trim();
  // The output is wrapped as untrusted (since 2026); a long one is cut to its start and end.
  const wrapped = /^<untrusted_context[^>]*>\n?([\s\S]*?)\n?<\/untrusted_context>$/.exec(text);
  if (wrapped) text = wrapped[1]!.trim();
  const head = text.slice(0, 300);
  if (/^Command (?:moved to background|is running in background)\b/.test(head)) return { background: true };
  if (/^Command was automatically cancelled because it exceeded the timeout\b/.test(head)) return { timedOut: true };
  if (/^Command was cancelled by user\b/.test(head)) return { cancelled: true };
  const shaped = /^(?:Output:|Command:|Output too large\. Showing first)/.test(head);
  const fields = new Map<string, string>();
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = TRAILER.exec(lines[i]!.trimEnd());
    if (!m) break;
    if (!fields.has(m[1]!)) fields.set(m[1]!, m[2]!.trim());
  }
  const code = fields.get("Exit Code");
  if (code !== undefined && /^-?\d+$/.test(code)) return { exit: Number(code) };
  const signal = fields.get("Signal");
  if (signal && signal !== "(none)") return { signal };
  if (!shaped) return undefined;
  const error = fields.get("Error");
  if (error && error !== "(none)") return { error: true };
  // Older versions wrote "Exit Code: (none)" when there was no exit code: not a clean exit.
  if (code === "(none)") return { error: true };
  return { exit: 0 };
}

/** One tool call as the session file has it, kept across the copies of its message. */
interface CallState {
  name: string;
  /** The touch made from the arguments (and, for edits, the diff once the result has one). */
  touch?: Touch;
  status?: string;
  at?: number;
  /** A command's output (start and end kept), from the first copy that had a result. */
  output?: string;
  /** `resultDisplay` when it is a string (a command's output as shown, "Command exited with code: N"). */
  display?: string;
  /** The edit's line counts came from `resultDisplay.fileDiff`. */
  fromDiff?: boolean;
  created?: boolean;
}

/**
 * Reads a Gemini CLI session file record by record (JSONL lines, or the messages of an old JSON
 * file). Feed every record to {@link record}, then call {@link finish}.
 */
export class GeminiSession {
  readonly session: ParsedSession;
  private readonly calls = new Map<string, CallState>();
  /** Results sent back as `user` messages, by call id: used when the call itself kept none. */
  private readonly responses = new Map<string, string>();
  private readonly prompts = new Map<string, number>();
  private anonymous = 0;

  constructor(
    private readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
    /** Qwen Code before v0.4.0 wrote this format too, its model messages typed `qwen`. */
    agent: "gemini" | "qwen" = "gemini",
  ) {
    this.session = into ?? { id: "", agent, toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = agent;
    this.session.cwd ??= cwd;
  }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  /** One JSONL line. */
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

  /** One record of the log, or a whole old-style JSON session. */
  record(r: Record<string, unknown>): void {
    if (typeof r.$rewindTo === "string") return;
    if (r.$patch && typeof r.$patch === "object") {
      const patch = obj(r.$patch);
      for (const update of [patch, ...(Array.isArray(patch.updates) ? patch.updates : [])]) {
        for (const tc of Array.isArray(obj(update).toolCalls) ? (obj(update).toolCalls as unknown[]) : []) {
          const id = str(obj(tc).id);
          const call = id ? this.calls.get(id) : undefined;
          // A later patch may mask a result; the first one the call had is kept.
          if (call && call.output === undefined && "result" in obj(tc) && RUN.has(call.name)) {
            const text = geminiResultText(obj(tc).result);
            if (text) call.output = keep(text);
          }
        }
      }
      return;
    }
    if (r.$set && typeof r.$set === "object") {
      const set = obj(r.$set);
      this.span(time(set.lastUpdated));
      this.title(set.summary);
      if (Array.isArray(set.messages)) for (const m of set.messages) this.message(obj(m));
      return;
    }
    if (typeof r.sessionId === "string" && typeof r.projectHash === "string") {
      this.span(time(r.startTime));
      this.span(time(r.lastUpdated));
      this.title(r.summary);
      if (Array.isArray(r.messages)) for (const m of r.messages) this.message(obj(m));
      return;
    }
    if (typeof r.id === "string") this.message(r);
  }

  /** Gemini CLI's own summary of the session (a model's one line, like Claude Code's AI title). */
  private title(summary: unknown): void {
    const text = str(summary);
    if (this.meta && text) {
      this.meta.title = text.trim();
      this.meta.titleKind = "ai";
    }
  }

  private message(m: Record<string, unknown>): void {
    const at = time(m.timestamp);
    if (m.type === "user") {
      if (isToolResponse(m.content)) {
        for (const part of m.content as unknown[]) {
          const fr = obj(obj(part).functionResponse);
          const id = str(fr.id);
          if (id && !this.responses.has(id) && RUN.has(str(fr.name) ?? "")) this.responses.set(id, keep(geminiResultText([part])));
        }
        return;
      }
      const words = textOf(m.displayContent ?? m.content).trim();
      // Context Gemini CLI adds on its own (IDE state, hook output) is not the person.
      if (words === "" || words.startsWith("<session_context>") || words.startsWith("<hook_context>")) return;
      this.span(at);
      const id = str(m.id) ?? `#${this.anonymous++}`;
      if (at !== undefined && !this.prompts.has(id)) {
        this.prompts.set(id, at);
        if (this.session.firstPrompt === undefined || at < this.session.firstPrompt) this.session.firstPrompt = at;
      }
      // A slash command or `?` help is the person acting, not a prompt to show.
      if (this.meta?.wantPrompt && this.meta.prompt === undefined && !/^[/?]/.test(words)) this.meta.prompt = words;
      return;
    }
    if (m.type !== "gemini" && m.type !== "qwen") return;
    this.span(at);
    if (!Array.isArray(m.toolCalls)) return;
    for (const raw of m.toolCalls) {
      const tc = obj(raw);
      const id = str(tc.id) ?? `#${this.anonymous++}`;
      const name = str(tc.name) ?? "";
      let call = this.calls.get(id);
      if (!call) {
        call = { name, touch: this.touchFrom(name, obj(tc.args)) };
        this.calls.set(id, call);
      }
      if (typeof tc.status === "string") call.status = tc.status;
      const ended = time(tc.timestamp);
      if (ended !== undefined) call.at = ended;
      if (RUN.has(call.name) && call.output === undefined && tc.result != null) {
        const text = geminiResultText(tc.result);
        if (text) call.output = keep(text);
      }
      if (typeof tc.resultDisplay === "string" && call.display === undefined && tc.resultDisplay !== "") call.display = keep(tc.resultDisplay);
      if (EDIT.has(call.name) && call.touch) this.editResult(call, obj(tc.resultDisplay), tc.result);
    }
  }

  /** An edit's diff and whether the file was new, from its result. */
  private editResult(call: CallState, display: Record<string, unknown>, result: unknown): void {
    const touch = call.touch!;
    if (!call.fromDiff && typeof display.fileDiff === "string") {
      const { added, removed } = unifiedDiffLines(display.fileDiff);
      touch.added = added.length;
      touch.removed = removed.length;
      delete touch.signals;
      const signals = testSignals(added, removed);
      if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
      call.fromDiff = true;
    }
    if (display.isNewFile === true) call.created = true;
    else if (call.created === undefined && result != null && /\b(?:Successfully created and wrote to new file|Created new file):/.test(geminiResultText(result))) call.created = true;
  }

  /** The touch a call's arguments describe (no outcome yet). */
  private touchFrom(name: string, args: Record<string, unknown>): Touch | undefined {
    const resolve = (p: string) => path.resolve(this.cwd, p);
    if (EDIT.has(name)) {
      const file = str(args.file_path) ?? str(args.absolute_path) ?? str(args.path);
      if (!file) return undefined;
      const split = (value: unknown) => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);
      let counts: { added: number; removed: number };
      let added: string[];
      let removed: string[];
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
      const signals = testSignals(added, removed);
      if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
      return touch;
    }
    if (READ.has(name)) {
      if (name === "read_file") {
        const file = str(args.file_path) ?? str(args.absolute_path) ?? str(args.path);
        return file ? { tool: name, kind: "read", paths: [resolve(file)] } : undefined;
      }
      // read_many_files: plain paths are reads; globs are a search of the folder.
      const include = (Array.isArray(args.include) ? args.include : Array.isArray(args.paths) ? args.paths : []).map(str).filter((p): p is string => !!p);
      const plain = include.filter((p) => !/[*?[\]{}]/.test(p));
      if (plain.length === include.length && plain.length > 0) return { tool: name, kind: "read", paths: plain.map(resolve) };
      return { tool: name, kind: "search", paths: [this.cwd] };
    }
    if (SEARCH.has(name)) {
      const where = str(args.dir_path) ?? str(args.path) ?? str(args.directory);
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
    for (const [id, call] of this.calls) {
      this.session.toolCalls++;
      this.span(call.at);
      if (call.at !== undefined && (this.session.firstCall === undefined || call.at < this.session.firstCall)) this.session.firstCall = call.at;
      const touch = call.touch;
      if (!touch) continue;
      if (call.at !== undefined) touch.at = call.at;
      if (touch.kind === "edit") {
        if (call.status === "error" || call.status === "cancelled") touch.failed = true;
        else if (call.created) touch.created = true;
      } else if (touch.kind === "read") {
        if (call.status === "error" || call.status === "cancelled") touch.failed = true;
      } else if (touch.kind === "run") {
        this.runEnd(touch, call, this.responses.get(id));
      }
      this.session.touches.push(touch);
    }
    this.calls.clear();
    return this.session;
  }

  private runEnd(touch: Touch, call: CallState, response: string | undefined): void {
    if (touch.background) return;
    const output = call.output ?? response;
    if (call.status === "cancelled") {
      const end = output ? geminiShellEnd(output) : undefined;
      if (end && "timedOut" in end) touch.timedOut = true;
      else touch.notRun = true;
      return;
    }
    if (output === undefined) {
      if (call.status === undefined || !ENDED.has(call.status)) touch.resultUnknown = GEMINI_NO_RESULT;
      else if (call.status === "error") touch.notRun = true;
      else touch.resultUnknown = GEMINI_NO_EXIT;
      return;
    }
    let end = geminiShellEnd(output);
    if (end === undefined && call.display) {
      const m = /^Command exited with code: (-?\d+)\s*$/.exec(call.display.trim());
      if (m) end = { exit: Number(m[1]) };
    }
    const tests = () => testSummary(output);
    if (end === undefined) {
      // A tool error with no shell output: it never ran (refused by policy, invalid, could not start).
      if (call.status === "error") touch.notRun = true;
      else touch.resultUnknown = GEMINI_NO_EXIT;
      return;
    }
    if ("background" in end) {
      touch.background = true;
      return;
    }
    if ("timedOut" in end) {
      touch.timedOut = true;
      return;
    }
    if ("cancelled" in end) {
      touch.notRun = true;
      return;
    }
    if ("exit" in end) {
      runResult(touch, end.exit === 0 ? output : `Exit code ${end.exit}\n${output}`, end.exit !== 0);
      return;
    }
    // Ended by a signal, or an error with no exit code: it ran and did not succeed.
    touch.failed = true;
    const verdict = tests();
    if (verdict && touch.command !== undefined) touch.summary = verdict;
  }
}

/** Parses a whole session file held in memory (tests, small files): JSONL, or one JSON object. */
export function parseGeminiSession(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new GeminiSession(cwd, into, meta);
  let parsed = 0;
  text = stripBom(text);
  for (const line of text.split("\n")) if (parser.line(line)) parsed++;
  if (parsed === 0) {
    try {
      const whole = JSON.parse(text) as unknown;
      if (whole && typeof whole === "object" && !Array.isArray(whole)) parser.record(whole as Record<string, unknown>);
    } catch {
      // not a session file
    }
  }
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

/**
 * Gemini CLI's data folders: `$VIBE_ATLAS_GEMINI_DIR` (ours, for tests and unusual installs), else
 * `.gemini` in `$GEMINI_CLI_HOME` or the home folder, and `.cache/.gemini` there (macOS Seatbelt sandbox).
 */
export function geminiHomes(env: Record<string, string | undefined> = process.env): string[] {
  if (env.VIBE_ATLAS_GEMINI_DIR) return [env.VIBE_ATLAS_GEMINI_DIR];
  const home = env.GEMINI_CLI_HOME || os.homedir();
  return [path.join(home, ".gemini"), path.join(home, ".cache", ".gemini")];
}

/** The SHA-256 of a project folder's path: Gemini CLI's `projectHash`, and its older folder name. */
export function geminiProjectHash(dir: string): string {
  return createHash("sha256").update(dir).digest("hex");
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** The project folders under `<home>/tmp` that hold `dirs`' sessions: by hash, by `projects.json`, by `.project_root`. */
async function projectFolders(home: string, dirs: readonly string[]): Promise<string[]> {
  const tmp = path.join(home, "tmp");
  const entries = await fs.readdir(tmp).catch(() => [] as string[]);
  if (entries.length === 0) return [];
  const targets = [...new Set(dirs.map((d) => path.resolve(d)))];
  const names = new Set(targets.map(geminiProjectHash));
  try {
    const registry = JSON.parse(await fs.readFile(path.join(home, "projects.json"), "utf8")) as { projects?: Record<string, unknown> };
    for (const [dir, slug] of Object.entries(registry?.projects ?? {})) {
      if (typeof slug === "string" && targets.some((t) => samePath(path.resolve(dir), t))) names.add(slug);
    }
  } catch {
    // no registry (older versions)
  }
  const found: string[] = [];
  for (const entry of entries) {
    if (names.has(entry)) {
      found.push(path.join(tmp, entry));
      continue;
    }
    const owner = await fs.readFile(path.join(tmp, entry, ".project_root"), "utf8").catch(() => undefined);
    if (owner !== undefined && owner.trim() !== "" && targets.some((t) => samePath(path.resolve(owner.trim()), t))) found.push(path.join(tmp, entry));
  }
  return found;
}

/** The session id in a session file's first 64 KB (`"sessionId": "..."`), if any. */
export async function headSessionId(file: string): Promise<string | undefined> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const m = /"sessionId"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(stripBom(buffer.toString("utf8", 0, bytesRead)));
    return m ? (JSON.parse(`"${m[1]}"`) as string) : undefined;
  } catch {
    return undefined;
  } finally {
    await handle?.close();
  }
}

/**
 * Whether a file is a Gemini CLI session: its first line is the `{ sessionId, projectHash }`
 * header, or (an older file) it is one JSON object that starts with those keys.
 */
export async function isGeminiSession(file: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const text = stripBom(buffer.toString("utf8", 0, bytesRead));
    const newline = text.indexOf("\n");
    try {
      const first = JSON.parse(newline >= 0 ? text.slice(0, newline) : text) as Record<string, unknown>;
      if (first && typeof first.sessionId === "string" && typeof first.projectHash === "string") return true;
    } catch {
      // an old file, pretty-printed
    }
    return /^[ \t]*\{/.test(text) && /^[ \t]*"sessionId"\s*:/m.test(text) && /^[ \t]*"projectHash"\s*:/m.test(text);
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/**
 * The Gemini CLI sessions recorded for `dirs` (the folder as given and its real path), newest
 * first, with their sub-agents' files in `children`. Only sessions started in that exact folder.
 */
export async function findGeminiSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const found = new Map<string, SessionFile>();
  const cwd = path.resolve(dirs[0] ?? ".");
  for (const home of geminiHomes(env)) {
    for (const project of await projectFolders(home, dirs)) {
      const chats = path.join(project, "chats");
      const entries = await fs.readdir(chats, { withFileTypes: true }).catch(() => []);
      const files = new Set(entries.filter((e) => e.isFile() && /^session-.+\.jsonl?$/.test(e.name)).map((e) => e.name));
      const subDirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
      for (const name of files) {
        // A resumed old file is copied to `<name>.jsonl`: read the copy, which goes on.
        if (name.endsWith(".json") && files.has(`${name}l`)) continue;
        const file = path.join(chats, name);
        const stat = await fs.stat(file).catch(() => null);
        if (!stat?.isFile() || found.has(file)) continue;
        const id = (await headSessionId(file)) ?? name.replace(/^session-/, "").replace(/\.jsonl?$/, "");
        const short = name.replace(/\.jsonl?$/, "").split("-").pop() ?? "";
        const children: string[] = [];
        for (const sub of subDirs) {
          if (sub !== id && !(short.length >= 8 && sub.startsWith(short))) continue;
          const kids = (await fs.readdir(path.join(chats, sub)).catch(() => [] as string[])).filter((f) => f.endsWith(".jsonl")).sort();
          children.push(...kids.map((f) => path.join(chats, sub, f)));
        }
        found.set(file, { id, file, modified: stat.mtimeMs, agent: "gemini", cwd, ...(children.length > 0 ? { children } : {}) });
      }
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Gemini CLI sessions on this machine (from `.project_root`), newest first. */
export async function newestGeminiFolders(env: Record<string, string | undefined> = process.env): Promise<{ dir: string; modified: number }[]> {
  const out: { dir: string; modified: number }[] = [];
  for (const home of geminiHomes(env)) {
    const tmp = path.join(home, "tmp");
    for (const entry of await fs.readdir(tmp).catch(() => [] as string[])) {
      const owner = (await fs.readFile(path.join(tmp, entry, ".project_root"), "utf8").catch(() => "")).trim();
      if (!owner) continue;
      let modified = 0;
      for (const f of await fs.readdir(path.join(tmp, entry, "chats")).catch(() => [] as string[])) {
        if (!/^session-.+\.jsonl?$/.test(f)) continue;
        const stat = await fs.stat(path.join(tmp, entry, "chats", f)).catch(() => null);
        if (stat && stat.mtimeMs > modified) modified = stat.mtimeMs;
      }
      if (modified > 0) out.push({ dir: owner, modified });
    }
  }
  return out.sort((a, b) => b.modified - a.modified);
}

/** Feeds a Gemini-format session file (JSONL, or one old JSON object) to a parser. */
export async function readGeminiInto(parser: GeminiSession, file: string): Promise<void> {
  let parsed = 0;
  await forEachLine(file, (line) => {
    if (parser.line(line)) parsed++;
  });
  if (parsed > 0) return;
  // An old session: one JSON object over many lines.
  try {
    const whole = JSON.parse(stripBom(await fs.readFile(file, "utf8"))) as unknown;
    if (whole && typeof whole === "object" && !Array.isArray(whole)) parser.record(whole as Record<string, unknown>);
  } catch {
    // not a session file
  }
}

/** Reads a Gemini CLI session and its sub-agents' files. */
export async function loadGeminiSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const cwd = session.cwd ?? fallbackCwd;
  const main = new GeminiSession(cwd, undefined, meta);
  await readGeminiInto(main, session.file);
  const parsed = main.finish();
  parsed.id = session.id;
  for (const child of session.children ?? []) {
    const before = parsed.toolCalls;
    // Sub-agents' prompts are not the session's: no meta from them.
    const sub = new GeminiSession(cwd, parsed);
    await readGeminiInto(sub, child);
    sub.finish();
    if (parsed.toolCalls > before) parsed.subagents++;
  }
  return parsed;
}
