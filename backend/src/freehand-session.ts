/**
 * FreeHand sessions for `recap`: what a FreeHand session touched, read from its session folder.
 *
 * FreeHand (github.com/microsoft/FreeHand, Microsoft's MIT coding agent, the `freehand` CLI and desktop app). Read at
 * commit e8dfbed8698628f766c4ee719cbe7df94e4cf20e (2026-12-21; no release tag yet): docs/config.md, docs/usage.md,
 * src/freehand/session.py, runtime/agent.py, runtime/providers.py, runtime/auth.py, mcp.py, cli.py, export.py,
 * control.py. FreeHand was not installed or run here; the test fixtures are hand-written from those sources.
 *
 * Where: everything is under FreeHand's home, `$FREEHAND_HOME` (a relative path from the current folder, as given) or
 * `~/.freehand` (runtime/auth.py `home`):
 *
 *     <home>/sessions/<session id>/session.json      { id, cwd, project, created, interactive, worktree?, title? }
 *     <home>/sessions/<session id>/config.json       the session's settings (provider, model, workdir, ...)
 *     <home>/sessions/<session id>/transcript.json   {"items": [...]} (or a bare list): what the model was sent
 *     <home>/sessions/<session id>/log/journal.jsonl every event, in order, with its time (ts, turn, kind, ...)
 *     <home>/sessions/<session id>/log/outputs/      each bash command's output (tNNN_cK.txt: "$ command" then output)
 *     <home>/sessions/<session id>/.state/meta.json  counters, when the session last saved
 *
 * The journal is read when it exists: it is append-only and keeps what the model later edited out of its context.
 * A session without a journal is read from `transcript.json` (its format is the provider's: OpenAI Responses items,
 * Anthropic content blocks or Chat Completions messages): tool results there end with the exit tail FreeHand adds
 * (`[exit N, D.Ds]` or `[killed after Ns timeout]`), but there are no per-step times.
 *
 * What the journal records (agent.py `journal`):
 * - `user` `{ text, images?, queued?, steered?, context_only? }`: a person's message (the first starts with a
 *   `<context>...</context>` block; `context_only` is shared context, not a prompt); `assistant` `{ text }`;
 * - `tool_call` `{ tool, args }` (`args` is a JSON string): FreeHand's model has one tool, `bash` (`{ command,
 *   timeout_s? }`); a legacy `finish` / `apply_patch` / `view_image` call is counted and makes no touch;
 * - `tool_result` `{ tool: "bash", exit_code, killed, duration_s, chars, output }` (`output` is the output file's
 *   path); `killed: true` is a timeout (failed, timed out); `tool_error` `{ tool, error }` is an error while running
 *   the command (outcome unknown); a bash call with no result was interrupted or ended with the session (unknown);
 * - `interrupt`, `model_call`, `turn_end`, `finish`, `transcript_edit`, `refusal`, ...: not touches;
 * - `rewind` `{ users: N }`: the person went back to before their message N (0-based): that message and everything
 *   after it are withdrawn (as export.py `timeline` does).
 *
 * FreeHand edits files through bash commands, so its touches are runs: files its commands changed come from git
 * (`byCommands`), as for any other agent's shell commands.
 *
 * Only structure is read: command lines, exit codes, a command's output for its test summary, the first prompt for
 * the session's title. Parsing is pure ({@link FreeHandSession}); the disk is touched only by the loaders below.
 */
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { checksIn, testSummary } from "./session-checks.ts";
import { forEachLine, stripBom, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a command's outcome is unknown when the journal has the call but no result. */
export const FREEHAND_NO_RESULT = "FreeHand's journal has the call but no result (the session was interrupted or ended while it ran)";
/** Why a command's outcome is unknown when FreeHand reported an error while running it. */
export const FREEHAND_RUN_ERROR = "FreeHand reported an error while running the command, without an exit code";
/** Why a command's outcome is unknown when its transcript result carries no exit tail. */
export const FREEHAND_NO_EXIT = "FreeHand's transcript result does not say how the command ended";
/** Why touches have no real times when only the transcript is there. */
export const FREEHAND_UNTIMED = "FreeHand's journal (log/journal.jsonl) is missing, so its transcript has no times to replay.";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Keeps the start and the end of a long output: a test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

/** A person's message as they wrote it: without the `<context>` block FreeHand puts before the first message. */
export function userText(text: string): string {
  if (text.startsWith("<context>")) text = text.includes("</context>") ? text.slice(text.indexOf("</context>") + "</context>".length) : "";
  return text.trim();
}

/** A timestamp (Unix seconds, as journal records keep it) in Unix ms. */
function tsMs(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? validTime(Math.round(value * 1000)) : undefined;
}

/** A tool call's arguments, from its JSON string (journal) or object (Anthropic transcripts). */
function argsOf(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      return obj(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return obj(value);
}

/** The text of a transcript content value: a string, or content parts with text. */
function contentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .map((part) => {
      const p = obj(part);
      return (p.type === "text" || p.type === "input_text" || p.type === "output_text") && typeof p.text === "string" ? p.text : "";
    })
    .join("");
}

/** A transcript bash result's tail: `[exit N, D.Ds]` or `[killed after Ns timeout]`. */
const EXIT_TAIL = /(?:^|\n)\[(?:exit (-?\d+), [0-9.]+s|killed after \d+s timeout)\]$/;

interface CallResult {
  /** `journal`: the tool_result record's fields; `transcript`: the result text. */
  from: "journal" | "transcript";
  exit?: number;
  killed?: boolean;
  /** Journal: the output file's path. */
  output?: string;
  /** Transcript: the whole result text. */
  text?: string;
}

/** One tool call: its touch (bash only) and how it ended. */
interface Call {
  name: string;
  touch?: Touch;
  at?: number;
  result?: CallResult;
  /** The harness failed while running the tool (journal `tool_error`). */
  error?: string;
}

export interface FreeHandOptions {
  /** Journal: reads a bash result's output file (only for commands that run tests); undefined when unavailable. */
  readOutput?: (file: string) => string | undefined;
}

/**
 * Reads a FreeHand session's journal records or transcript items. Feed the journal ({@link journal}) or the
 * transcript ({@link transcript}), then call {@link finish}.
 */
export class FreeHandSession {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private pending: Call | null = null;
  private firstPromptText?: string;
  private timed = false;

  constructor(
    private readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
    private readonly options: FreeHandOptions = {},
  ) {
    this.session = into ?? { id: "", agent: "freehand", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "freehand";
  }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  private prompt(raw: string, at: number | undefined, queued: boolean): void {
    const words = userText(raw);
    if (words === "") return;
    this.span(at);
    if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
    // A slash command is the person acting, not a prompt to show.
    if (this.firstPromptText === undefined && !words.startsWith("/")) this.firstPromptText = words;
    if (this.meta?.wantPrompt && this.meta.prompt === undefined && !queued && !words.startsWith("/")) this.meta.prompt = words;
  }

  /**
   * Applies the journal's rewinds (each `rewind { users: N }` takes back message N and everything after it) and
   * reads the records that remain.
   */
  journal(records: readonly unknown[]): void {
    const kept: Record<string, unknown>[] = [];
    const userStarts: number[] = [];
    for (const raw of records) {
      const rec = obj(raw);
      if (!str(rec.kind)) continue;
      if (rec.kind === "rewind") {
        const n = Math.max(0, Math.trunc(Number(rec.users) || 0));
        const cut = n < userStarts.length ? userStarts[n]! : kept.length;
        kept.length = cut;
        if (userStarts.length > n) userStarts.length = n;
        continue;
      }
      if (rec.kind === "user" && rec.context_only !== true && rec.queued !== true) userStarts.push(kept.length);
      kept.push(rec);
    }
    for (const rec of kept) this.record(rec);
  }

  private record(rec: Record<string, unknown>): void {
    const at = tsMs(rec.ts);
    switch (rec.kind) {
      case "user": {
        if (rec.context_only === true) {
          this.span(at);
          return;
        }
        this.timed = true;
        this.prompt(typeof rec.text === "string" ? rec.text : "", at, rec.queued === true);
        return;
      }
      case "assistant":
        this.timed = true;
        this.span(at);
        return;
      case "tool_call": {
        this.timed = true;
        const name = str(rec.tool);
        if (!name) return;
        const call = this.addCall(name, argsOf(rec.args), at);
        this.pending = call;
        return;
      }
      case "tool_result": {
        this.timed = true;
        this.span(at);
        const tool = str(rec.tool);
        const call = this.pending;
        if (!call || !tool || call.name !== tool) return;
        this.pending = null;
        call.result = {
          from: "journal",
          ...(typeof rec.exit_code === "number" ? { exit: rec.exit_code } : {}),
          ...(rec.killed === true ? { killed: true } : {}),
          ...(str(rec.output) ? { output: rec.output as string } : {}),
        };
        return;
      }
      case "tool_error": {
        this.timed = true;
        this.span(at);
        const tool = str(rec.tool);
        const call = this.pending;
        if (!call || !tool || call.name !== tool) return;
        this.pending = null;
        call.error = typeof rec.error === "string" ? rec.error : "error";
        return;
      }
      case "interrupt":
        this.span(at);
        this.pending = null;
        return;
    }
  }

  /** Reads a `transcript.json` item list (OpenAI Responses, Anthropic Messages or Chat Completions items). */
  transcript(items: readonly unknown[]): void {
    const pending = new Map<string, Call>();
    const result = (id: string | undefined, text: string) => {
      const call = id ? pending.get(id) : undefined;
      if (!call || !id) return;
      pending.delete(id);
      call.result = { from: "transcript", text };
    };
    for (const raw of items) {
      const it = obj(raw);
      // OpenAI Responses: function calls are top-level items.
      if (it.type === "function_call") {
        const name = str(it.name);
        if (!name) continue;
        const call = this.addCall(name, argsOf(it.arguments), undefined);
        const id = str(it.call_id) ?? str(it.id);
        if (id) pending.set(id, call);
        continue;
      }
      if (it.type === "function_call_output") {
        result(str(it.call_id), typeof it.output === "string" ? it.output : contentText(it.output));
        continue;
      }
      const role = str(it.role);
      if (role === "user") {
        if (typeof it.content === "string") {
          this.prompt(it.content, undefined, false);
        } else if (Array.isArray(it.content)) {
          const texts: string[] = [];
          for (const block of it.content.map(obj)) {
            if (block.type === "tool_result") {
              result(str(block.tool_use_id) ?? str(block.tool_call_id), contentText(block.content));
            } else if (block.type === "text" || block.type === "input_text") {
              if (typeof block.text === "string") texts.push(block.text);
            }
          }
          if (texts.length > 0) this.prompt(texts.join(""), undefined, false);
        }
        continue;
      }
      if (role === "assistant") {
        let text = "";
        if (typeof it.content === "string") text = it.content;
        for (const block of arr(it.content).map(obj)) {
          if (block.type === "tool_use") {
            const name = str(block.name);
            if (!name) continue;
            const call = this.addCall(name, argsOf(block.input), undefined);
            const id = str(block.id);
            if (id) pending.set(id, call);
          } else if ((block.type === "text" || block.type === "output_text") && typeof block.text === "string") {
            text += block.text;
          }
        }
        for (const rawCall of arr(it.tool_calls).map(obj)) {
          const name = str(obj(rawCall.function).name);
          if (!name) continue;
          const call = this.addCall(name, argsOf(obj(rawCall.function).arguments), undefined);
          const id = str(rawCall.id);
          if (id) pending.set(id, call);
        }
        continue;
      }
      if (role === "tool") {
        result(str(it.tool_call_id), contentText(it.content));
        continue;
      }
      // Developer / system notes, reasoning items, images: not read.
    }
  }

  private addCall(name: string, args: Record<string, unknown>, at: number | undefined): Call {
    const command = name === "bash" ? str(args.command) : undefined;
    const call: Call = {
      name,
      at,
      ...(command !== undefined ? { touch: { tool: name, kind: "run", paths: [], command } as Touch } : {}),
    };
    this.calls.push(call);
    if (at !== undefined) {
      this.span(at);
      if (this.session.firstCall === undefined || at < this.session.firstCall) this.session.firstCall = at;
    }
    return call;
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const call of this.calls) {
      this.session.toolCalls++;
      const touch = call.touch;
      if (!touch) continue;
      if (call.at !== undefined) touch.at = call.at;
      this.runEnd(touch, call);
      this.session.touches.push(touch);
    }
    this.session.cwd ??= this.cwd;
    if (this.meta && this.meta.title === undefined && this.firstPromptText !== undefined) {
      this.meta.title = this.firstPromptText;
      this.meta.titleKind = "ai";
    }
    if (!this.timed && this.session.touches.length > 0) this.session.untimed = FREEHAND_UNTIMED;
    return this.session;
  }

  /** How a bash call ended. */
  private runEnd(touch: Touch, call: Call): void {
    if (call.error !== undefined) {
      touch.resultUnknown = FREEHAND_RUN_ERROR;
      return;
    }
    const r = call.result;
    if (!r) {
      touch.resultUnknown = FREEHAND_NO_RESULT;
      return;
    }
    if (r.from === "journal") {
      if (r.killed === true) {
        Object.assign(touch, { failed: true, timedOut: true });
        return;
      }
      if (r.exit === undefined) {
        touch.resultUnknown = FREEHAND_NO_RESULT;
        return;
      }
      let text = "";
      if (touch.command !== undefined && r.output !== undefined && checksIn(touch.command).some((c) => c.kind === "test")) {
        text = keep(journalOutput(this.options.readOutput?.(r.output), touch.command));
      }
      this.endRun(touch, r.exit, text);
      return;
    }
    const text = r.text ?? "";
    const m = EXIT_TAIL.exec(text);
    if (!m) {
      touch.resultUnknown = FREEHAND_NO_EXIT;
      return;
    }
    if (m[0].includes("killed after")) {
      Object.assign(touch, { failed: true, timedOut: true });
      return;
    }
    this.endRun(touch, Number(m[1]), keep(text.slice(0, m.index)));
  }

  private endRun(touch: Touch, exit: number, output: string): void {
    touch.exit = exit;
    if (exit !== 0) touch.failed = true;
    if (touch.command !== undefined && checksIn(touch.command).some((c) => c.kind === "test")) {
      const verdict = testSummary(output);
      if (verdict) touch.summary = verdict;
    }
  }
}

/** A bash output file's text without the `$ command` line FreeHand writes first (export.py `bash_output`). */
export function journalOutput(fileText: string | undefined, command: string): string {
  if (fileText === undefined) return "";
  const prefix = `$ ${command}\n`;
  if (fileText.startsWith(prefix)) return fileText.slice(prefix.length);
  const newline = fileText.indexOf("\n");
  return newline < 0 ? "" : fileText.slice(newline + 1);
}

/** Parses a whole `log/journal.jsonl` held in memory (tests, small files). */
export function parseFreeHandJournal(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta, options?: FreeHandOptions): ParsedSession {
  const records: unknown[] = [];
  for (const line of stripBom(text).split("\n")) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      // not JSON
    }
  }
  const parser = new FreeHandSession(cwd, into, meta, options);
  parser.journal(records);
  return parser.finish();
}

/** Parses a `transcript.json` value (the parsed JSON) held in memory. */
export function parseFreeHandTranscript(data: unknown, cwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new FreeHandSession(cwd, into, meta);
  parser.transcript(transcriptItems(data));
  return parser.finish();
}

function transcriptItems(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  const items = obj(data).items;
  return Array.isArray(items) ? items : [];
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

type Env = Record<string, string | undefined>;

/**
 * FreeHand's home (`auth.home`): `$VIBE_ATLAS_FREEHAND_DIR` (ours, for tests and unusual installs; also taken from
 * this process's environment when `env` does not name it, so a test run that sets it once never reads the real
 * folder), else `$FREEHAND_HOME` (as given; a relative path is from `cwd`), else `~/.freehand`.
 */
export function freehandHome(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): string {
  const ours = env.VIBE_ATLAS_FREEHAND_DIR || process.env.VIBE_ATLAS_FREEHAND_DIR;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  if (env.FREEHAND_HOME) return p.isAbsolute(env.FREEHAND_HOME) ? env.FREEHAND_HOME : p.resolve(cwd, env.FREEHAND_HOME);
  const home = (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();
  return p.join(home, ".freehand");
}

/** Reads and parses a JSON file, or undefined. */
async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(stripBom(await fs.readFile(file, "utf8")));
  } catch {
    return undefined;
  }
}

/** A FreeHand `session.json`: `{ id, cwd, created, ... }`. */
function looksLikeSessionInfo(value: unknown): boolean {
  const s = obj(value);
  return typeof s.cwd === "string" && typeof s.created === "string";
}

/** A `transcript.json`: `{ items: [...] }` or a bare item list. */
function looksLikeTranscript(value: unknown): boolean {
  const items = transcriptItems(value);
  if (items.length === 0) return !Array.isArray(value) && Array.isArray(obj(value).items);
  return items.some((raw) => {
    const it = obj(raw);
    return (typeof it.role === "string" && ["user", "assistant", "tool", "developer", "system"].includes(it.role)) || typeof it.type === "string";
  });
}

/** A `journal.jsonl` first record: `{ ts, turn, kind }` with no Claude Code / Codex markers. */
function looksLikeJournalRecord(value: unknown): boolean {
  const r = obj(value);
  return typeof r.ts === "number" && typeof r.kind === "string" && typeof r.type !== "string" && typeof r.uuid !== "string";
}

async function hasFile(file: string): Promise<boolean> {
  return (await fs.stat(file).catch(() => null))?.isFile() === true;
}

/** When FreeHand last saved the session: `.state/meta.json`'s mtime, else `session.json`'s (session.py `info`). */
async function sessionModified(sessionDir: string): Promise<number> {
  const meta = await fs.stat(path.join(sessionDir, ".state", "meta.json")).catch(() => null);
  if (meta?.isFile()) return meta.mtimeMs;
  const info = await fs.stat(path.join(sessionDir, "session.json")).catch(() => null);
  return info?.isFile() ? info.mtimeMs : 0;
}

/** The folder(s) a session belongs to: its `cwd` (the worktree when it ran in one) and its selected `project`. */
function sessionFolders(info: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const value of [info.cwd, info.project]) if (typeof value === "string" && value !== "" && !out.includes(value)) out.push(value);
  return out;
}

/** One session folder as a {@link SessionFile}, when it holds a transcript or a journal. */
async function sessionAt(sessionDir: string, cwd: string, info: Record<string, unknown>): Promise<SessionFile | undefined> {
  const hasTranscript = await hasFile(path.join(sessionDir, "transcript.json"));
  const hasJournal = await hasFile(path.join(sessionDir, "log", "journal.jsonl"));
  if (!hasTranscript && !hasJournal) return undefined;
  const id = typeof info.id === "string" && info.id !== "" ? info.id : path.basename(sessionDir);
  return { id, file: sessionDir, modified: await sessionModified(sessionDir), agent: "freehand", cwd };
}

/** The FreeHand sessions recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findFreeHandSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const wanted = new Map<string, string>();
  for (const dir of dirs) {
    wanted.set(path.resolve(dir), dir);
    const real = await fs.realpath(dir).catch(() => undefined);
    if (real && !wanted.has(real)) wanted.set(real, dir);
  }
  const root = path.join(freehandHome(env), "sessions");
  const found = new Map<string, SessionFile>();
  for (const entry of await fs.readdir(root).catch(() => [] as string[])) {
    const sessionDir = path.join(root, entry);
    const stat = await fs.stat(sessionDir).catch(() => null);
    if (!stat?.isDirectory()) continue;
    const info = obj(await readJson(path.join(sessionDir, "session.json")));
    if (!looksLikeSessionInfo(info)) continue;
    let match: string | undefined;
    for (const folder of sessionFolders(info)) {
      const resolved = path.resolve(folder);
      const real = await fs.realpath(resolved).catch(() => resolved);
      match = wanted.get(resolved) ?? wanted.get(real);
      if (match) break;
    }
    if (!match) continue;
    const session = await sessionAt(sessionDir, match, info);
    if (session && !found.has(session.file)) found.set(session.file, session);
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest FreeHand sessions on this machine, newest first. */
export async function newestFreeHandFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const root = path.join(freehandHome(env), "sessions");
  const newest = new Map<string, number>();
  for (const entry of await fs.readdir(root).catch(() => [] as string[])) {
    const sessionDir = path.join(root, entry);
    const info = obj(await readJson(path.join(sessionDir, "session.json")));
    if (!looksLikeSessionInfo(info)) continue;
    if (!(await hasFile(path.join(sessionDir, "transcript.json"))) && !(await hasFile(path.join(sessionDir, "log", "journal.jsonl")))) continue;
    const folder = typeof info.cwd === "string" ? info.cwd : typeof info.project === "string" ? info.project : undefined;
    if (!folder || !path.isAbsolute(folder)) continue;
    const modified = await sessionModified(sessionDir);
    if (modified <= 0) continue;
    const key = path.resolve(folder);
    if ((newest.get(key) ?? 0) < modified) newest.set(key, modified);
  }
  return [...newest.entries()]
    .map(([dir, modified]) => ({ dir, modified }))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, max);
}

/** Whether a folder is a FreeHand session folder: `session.json` (`cwd` and `created`) with a transcript or a journal. */
export async function isFreeHandSessionDir(dir: string): Promise<boolean> {
  const info = await readJson(path.join(dir, "session.json"));
  if (!looksLikeSessionInfo(info)) return false;
  return (await hasFile(path.join(dir, "transcript.json"))) || (await hasFile(path.join(dir, "log", "journal.jsonl")));
}

/** Whether the file is inside a FreeHand session folder (`<session dir>/transcript.json`, `log/journal.jsonl`, `session.json`). */
export async function freeHandSessionOfFile(file: string): Promise<string | undefined> {
  const base = path.basename(file);
  if (base !== "transcript.json" && base !== "journal.jsonl" && base !== "session.json") return undefined;
  const dir = base === "journal.jsonl" ? path.dirname(path.dirname(file)) : path.dirname(file);
  return (await isFreeHandSessionDir(dir)) ? dir : undefined;
}

/**
 * Whether a path is a FreeHand session: its folder (`session.json` with a transcript or journal), its
 * `transcript.json`, its `log/journal.jsonl` or its `session.json`.
 */
export async function isFreeHandSession(file: string): Promise<boolean> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) return false;
  if (stat.isDirectory()) return isFreeHandSessionDir(file);
  if (!stat.isFile()) return false;
  const base = path.basename(file);
  if (base === "session.json") return looksLikeSessionInfo(await readJson(file)) && (await freeHandSessionOfFile(file)) !== undefined;
  if (base === "transcript.json") {
    if ((await freeHandSessionOfFile(file)) === undefined) return false;
    return looksLikeTranscript(await readJson(file));
  }
  if (base === "journal.jsonl") {
    if ((await freeHandSessionOfFile(file)) === undefined) return false;
    const first = await firstJsonLine(file);
    return first !== undefined && looksLikeJournalRecord(first);
  }
  return false;
}

/** The first non-empty line of a file, parsed as JSON, or undefined. */
async function firstJsonLine(file: string): Promise<unknown> {
  const handle = await fs.open(file, "r").catch(() => undefined);
  if (!handle) return undefined;
  try {
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const line = stripBom(buffer.toString("utf8", 0, bytesRead)).split("\n").find((l) => l.trim() !== "");
    if (!line) return undefined;
    try {
      return JSON.parse(line);
    } catch {
      return undefined;
    }
  } finally {
    await handle.close();
  }
}

/** Reads a bash output file (at most 1 MB: its start and end), for a command's test summary. */
function readOutputFile(file: string): string | undefined {
  let fd: number | undefined;
  try {
    fd = fsSync.openSync(file, "r");
    const size = fsSync.fstatSync(fd).size;
    if (size <= 1_000_000) {
      const buffer = Buffer.alloc(size);
      const read = fsSync.readSync(fd, buffer, 0, size, 0);
      return buffer.toString("utf8", 0, read);
    }
    const head = Buffer.alloc(4_000);
    const tail = Buffer.alloc(996_000);
    const h = fsSync.readSync(fd, head, 0, head.length, 0);
    const t = fsSync.readSync(fd, tail, 0, tail.length, size - tail.length);
    return `${head.toString("utf8", 0, h)}\n...\n${tail.toString("utf8", 0, t)}`;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) {
      try {
        fsSync.closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

/** Reads a FreeHand session: its `log/journal.jsonl` when present, else its `transcript.json`. */
export async function loadFreeHandSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const dir = session.file;
  const info = obj(await readJson(path.join(dir, "session.json")));
  const cwd = session.cwd ?? str(info.cwd) ?? fallbackCwd;
  const journalFile = path.join(dir, "log", "journal.jsonl");
  let parsed: ParsedSession;
  if (await hasFile(journalFile)) {
    const records: unknown[] = [];
    await forEachLine(journalFile, (line) => {
      if (!line.trim()) return;
      try {
        records.push(JSON.parse(line));
      } catch {
        // not JSON
      }
    });
    const parser = new FreeHandSession(cwd, undefined, meta, { readOutput: readOutputFile });
    parser.journal(records);
    parsed = parser.finish();
  } else {
    const data = await readJson(path.join(dir, "transcript.json"));
    const created = typeof info.created === "string" ? Date.parse(info.created) : NaN;
    const parser = new FreeHandSession(cwd, undefined, meta);
    parser.transcript(transcriptItems(data));
    parsed = parser.finish();
    if (parsed.touches.length > 0) parsed.untimed = FREEHAND_UNTIMED;
    if (Number.isFinite(created)) {
      parsed.start ??= created;
      parsed.firstPrompt ??= created;
    }
  }
  parsed.id = session.id;
  if (meta) {
    const title = str(info.title);
    if (title) {
      meta.title = title.trim();
      meta.titleKind = "ai";
    }
  }
  return parsed;
}
