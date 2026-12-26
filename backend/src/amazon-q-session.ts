/**
 * Amazon Q CLI sessions for `recap`: what a session of Amazon Q Developer CLI (AWS's open-source terminal
 * agent, github.com/aws/amazon-q-developer-cli, the `q` command) touched, read from the SQLite database it keeps.
 *
 * Amazon Q does not document the format; this follows its public source at tag v1.19.7 (commit cf39ab6, 2025-11-17,
 * the newest release tag on 2026-12-22; the repository's last code commit is from 2025-12-08 and its README now says
 * the project only receives critical security fixes and moved to the closed-source Kiro CLI). Amazon Q was not
 * installed or run; the fixtures are written by hand from these types.
 *
 * - Where (`crates/chat-cli/src/util/paths.rs`, `GlobalPaths::database_path_static`): one database for every folder,
 *   `<data local dir>/amazon-q/data.sqlite3`: on macOS `~/Library/Application Support/amazon-q`, on Linux
 *   `$XDG_DATA_HOME/amazon-q` or `~/.local/share/amazon-q`, on Windows `%LOCALAPPDATA%\amazon-q` (Rust's `dirs` crate).
 * - Tables (`crates/chat-cli/src/database/sqlite_migrations/`): `conversations (key TEXT PRIMARY KEY, value TEXT)`
 *   (migration 7; databases that never ran it have none). `key` is the folder the session ran in (`std::env::
 *   current_dir()` as text) and `value` the JSON of `ConversationState` (`cli/chat/conversation.rs`), written after
 *   every assistant message (`set_conversation_by_path`): one conversation per folder, the newest replaces the old.
 *   `history` and `state` and `auth_kv` are the shell history (no longer written), settings and credentials: not read.
 * - `ConversationState.history` is a list of `{ user, assistant, request_metadata? }` (`model/message.rs`,
 *   `api_client/model.rs`): `user.content` is `{ Prompt: { prompt } }`, `{ ToolUseResults: { tool_use_results } }` or
 *   `{ CancelledToolUses: { prompt, tool_use_results } }` (a tool the person declined: the results say "Tool use was
 *   cancelled by the user" with status Error); `assistant` is `{ Response: { message_id, content } }` or `{ ToolUse: {
 *   message_id, content, tool_uses: [{ id, name, orig_name, args, orig_args }] } }`. A `ToolUseResult` is `{ tool_use_id,
 *   content: [{ Text } | { Json }], status: "Success" | "Error" }`. `request_metadata` carries
 *   `request_start_timestamp_ms` / `stream_end_timestamp_ms`; a user message a person typed has `timestamp` (RFC 3339).
 *   The tool results of an assistant message arrive as the next entry's `user`; the last assistant message's calls
 *   may have none yet.
 * - Tools (`crates/chat-cli/src/cli/chat/tools/`): `fs_read { operations: [{ mode: Line | Directory | Search | Image,
 *   path?, image_paths? }] }`, `fs_write { command: create | str_replace | insert | append, path, file_text?, old_str?,
 *   new_str?, insert_line? }` (lines kept by `write_to_file`; `create` overwrites, and whether the file existed is not
 *   in the record), `execute_bash { command }` (`execute_cmd` on Windows): the result is `{ exit_status, stdout, stderr }`
 *   as JSON with `exit_status` a string, and a non-zero exit is still a Success status; an Error status is a tool that
 *   never ran (declined, failed validation, could not start). Paths: `~` is expanded, otherwise absolute or from the
 *   session's folder. `use_aws`, `gh_issue`, `introspect`, `knowledge`, `thinking`, `todo_list`, `delegate` and MCP
 *   tools are counted, not touches.
 *
 * What the record does not have: whether `create` made a new file; anything a sub-agent or an MCP tool changed; older
 * conversations of a folder (each new conversation replaces the stored one); a command's output once Amazon Q cut it.
 *
 * Reading: SQLite through the same dependency-free reader as Goose's and Crush's (`sqlite-read.ts`). Parsing is pure
 * ({@link AmazonQConversation}); the disk is touched only by {@link findAmazonQSessions}, {@link newestAmazonQFolders},
 * {@link isAmazonQDatabase} and {@link loadAmazonQSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { testSignals } from "./session-checks.ts";
import { runResult, textDiffCounts, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";
import { NO_SQLITE_READER, sqliteQuery, sqliteReader, type Row } from "./sqlite-read.ts";

/** Why a command's outcome is unknown when its call has no result. */
export const AMAZONQ_NO_RESULT = "Amazon Q's record has the call but no result (the session stopped while it ran)";
/** Why a command's outcome is unknown when its result is not the tool's JSON. */
export const AMAZONQ_NO_EXIT = "Amazon Q's record of the command states no exit code";

export const AMAZONQ_DB = "data.sqlite3";

type Env = Record<string, string | undefined>;

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const split = (value: unknown): string[] => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** Keeps the start and the end of a long output: the test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** A time Amazon Q wrote: milliseconds since the epoch (a number, or seconds when small), or RFC 3339 text. */
export function amazonQTime(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value <= 0) return undefined;
    return validTime(value > 100_000_000_000 ? Math.round(value) : Math.round(value * 1000));
  }
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const text = value.trim();
  if (/^\d+$/.test(text)) return amazonQTime(Number(text));
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(?:\.(\d+))?\s*(Z|[+-]\d\d:?\d\d)?$/i.exec(text);
  if (!m) {
    const ms = Date.parse(text);
    return Number.isFinite(ms) ? ms : undefined;
  }
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), m[7] ? Math.round(Number(`0.${m[7]}`) * 1000) : 0);
  const zone = m[8];
  if (zone && zone.toUpperCase() !== "Z") {
    const sign = zone.startsWith("-") ? -1 : 1;
    const digits = zone.slice(1).replace(":", "");
    return validTime(ms - sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2) || "0")) * 60_000);
  }
  return validTime(ms);
}

// ---------------------------------------------------------------------------------------------
// Reading one conversation

interface Result {
  ok: boolean;
  text: string;
  json?: Record<string, unknown>;
  at?: number;
}

interface Call {
  id: string;
  name: string;
  input: Record<string, unknown>;
  at?: number;
  result?: Result;
}

function parseResult(raw: Record<string, unknown>, at?: number): Result {
  const ok = String(raw.status ?? "").toLowerCase() === "success";
  const blocks = arr(raw.content);
  const texts: string[] = [];
  let json: Record<string, unknown> | undefined;
  for (const b of blocks) {
    if (typeof b === "string") {
      texts.push(b);
      continue;
    }
    const block = obj(b);
    if (typeof block.Text === "string") texts.push(block.Text);
    else if (block.Json && typeof block.Json === "object" && !Array.isArray(block.Json)) json ??= block.Json as Record<string, unknown>;
  }
  return { ok, text: texts.join("\n"), ...(json ? { json } : {}), ...(at !== undefined ? { at } : {}) };
}

/** The times an entry carries: its user's `timestamp`, and its request's start and end. */
function entryTimes(entry: Record<string, unknown>): { user?: number; start?: number; end?: number } {
  const user = amazonQTime(obj(entry.user).timestamp);
  const meta = obj(entry.request_metadata);
  const start = amazonQTime(meta.request_start_timestamp_ms);
  const end = amazonQTime(meta.stream_end_timestamp_ms);
  return { ...(user !== undefined ? { user } : {}), ...(start !== undefined ? { start } : {}), ...(end !== undefined ? { end } : {}) };
}

/** What a stored `history` says about when its conversation ran. */
function historyTimes(history: readonly unknown[]): { created?: number; modified: number } {
  let min: number | undefined;
  let max: number | undefined;
  for (const raw of history) {
    const t = entryTimes(obj(raw));
    for (const ms of [t.user, t.start, t.end]) {
      if (ms === undefined) continue;
      if (min === undefined || ms < min) min = ms;
      if (max === undefined || ms > max) max = ms;
    }
  }
  return { ...(min !== undefined ? { created: min } : {}), modified: max ?? 0 };
}

const homeOf = (env: Env): string => env.HOME || env.USERPROFILE || os.homedir();

/** One Amazon Q conversation, entry by entry ({@link conversation}), then {@link finish}. */
export class AmazonQConversation {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly byId = new Map<string, Call>();

  constructor(
    readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
    private readonly home: string = homeOf(process.env),
  ) {
    this.session = into ?? { id: "", agent: "amazon-q", cwd, toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "amazon-q";
    this.session.cwd ??= cwd;
  }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  /** The stored `ConversationState` (its `history`), or a `history` array on its own. */
  conversation(state: unknown): void {
    const root = Array.isArray(state) ? state : obj(state).history;
    for (const raw of arr(root)) this.entry(obj(raw));
  }

  private entry(e: Record<string, unknown>): void {
    const times = entryTimes(e);
    const at = times.end ?? times.start ?? times.user;
    this.span(times.user);
    this.span(times.start);
    this.span(times.end);
    const user = obj(e.user);
    const content = obj(user.content);
    if ("Prompt" in content) {
      const prompt = str(obj(content.Prompt).prompt);
      const pAt = times.user ?? at;
      if (prompt !== undefined && pAt !== undefined) {
        if (this.session.firstPrompt === undefined || pAt < this.session.firstPrompt) this.session.firstPrompt = pAt;
        if (this.meta?.wantPrompt && this.meta.prompt === undefined) this.meta.prompt = prompt;
      }
    } else if ("ToolUseResults" in content) {
      this.results(arr(obj(content.ToolUseResults).tool_use_results), times.user ?? at);
    } else if ("CancelledToolUses" in content) {
      this.results(arr(obj(content.CancelledToolUses).tool_use_results), times.user ?? at);
    }
    const assistant = obj(e.assistant);
    const uses = "ToolUse" in assistant ? arr(obj(assistant.ToolUse).tool_uses) : [];
    for (const raw of uses) {
      const u = obj(raw);
      const id = str(u.id) ?? "";
      const name = str(u.name) ?? str(u.orig_name) ?? "";
      const input = obj(u.args ?? u.orig_args);
      const call: Call = { id, name, input, ...(at !== undefined ? { at } : {}) };
      this.calls.push(call);
      if (id) this.byId.set(id, call);
    }
  }

  private results(list: readonly unknown[], at: number | undefined): void {
    for (const raw of list) {
      const r = obj(raw);
      const call = this.byId.get(str(r.tool_use_id) ?? "");
      if (!call) continue;
      call.result = parseResult(r, at ?? call.at);
    }
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const c of this.calls) {
      this.session.toolCalls++;
      const at = c.result?.at ?? c.at;
      this.span(at);
      for (const touch of this.touches(c)) {
        if (at !== undefined) touch.at = at;
        this.session.touches.push(touch);
      }
    }
    this.calls.length = 0;
    this.byId.clear();
    return this.session;
  }

  private resolve(given: string): string {
    if (given === "~" || given.startsWith("~/") || given.startsWith("~\\")) return path.join(this.home, given.slice(2));
    return path.resolve(this.cwd, given);
  }

  private touches(c: Call): Touch[] {
    const { name } = c;
    if (name === "execute_bash" || name === "execute_cmd") return this.run(c);
    if (name === "fs_write") return this.write(c);
    if (name === "fs_read") return this.read(c);
    return [];
  }

  /** How an `execute_bash` call ended (see the top of this file). */
  private run(c: Call): Touch[] {
    const command = str(c.input.command);
    if (!command) return [];
    const touch: Touch = { tool: c.name, kind: "run", paths: [], command };
    const r = c.result;
    if (!r) {
      touch.resultUnknown = AMAZONQ_NO_RESULT;
      return [touch];
    }
    // An Error status is a call that never ran (declined, failed validation, could not start).
    if (!r.ok) {
      touch.notRun = true;
      return [touch];
    }
    const json = r.json;
    const raw = json?.exit_status;
    const exit = typeof raw === "number" && Number.isInteger(raw) ? raw : typeof raw === "string" && /^-?\d+$/.test(raw.trim()) ? Number(raw.trim()) : undefined;
    if (!json || exit === undefined) {
      touch.resultUnknown = AMAZONQ_NO_EXIT;
      return [touch];
    }
    const stdout = typeof json.stdout === "string" ? json.stdout : "";
    const stderr = typeof json.stderr === "string" ? json.stderr : "";
    const output = [stdout, stderr].filter((s) => s !== "").join("\n");
    if (exit === 0) runResult(touch, keep(output), false);
    else {
      runResult(touch, `Exit code ${exit}\n${keep(output)}`, true);
      touch.exit = exit;
    }
    return [touch];
  }

  /** An `fs_write`: lines from the call (`create` / `insert` / `append` write the new text; `str_replace` replaces one occurrence). */
  private write(c: Call): Touch[] {
    const given = str(c.input.path);
    if (!given) return [];
    const command = str(c.input.command) ?? "";
    const touch: Touch = { tool: c.name, kind: "edit", paths: [this.resolve(given)] };
    let added: string[] = [];
    let removed: string[] = [];
    if (command === "create") {
      const text = typeof c.input.file_text === "string" ? c.input.file_text : typeof c.input.new_str === "string" ? c.input.new_str : "";
      added = split(text);
      Object.assign(touch, { added: added.length, removed: 0 });
    } else if (command === "str_replace") {
      const before = typeof c.input.old_str === "string" ? c.input.old_str : "";
      const after = typeof c.input.new_str === "string" ? c.input.new_str : "";
      removed = split(before);
      added = split(after);
      Object.assign(touch, textDiffCounts(before, after));
    } else if (command === "insert" || command === "append") {
      const after = typeof c.input.new_str === "string" ? c.input.new_str : "";
      added = split(after);
      Object.assign(touch, { added: added.length, removed: 0 });
    } else {
      return [];
    }
    setSignals(touch, added, removed);
    if (!c.result || !c.result.ok) touch.failed = true;
    return [touch];
  }

  /** An `fs_read`: `Line` and `Image` are reads, `Directory` and `Search` searches; a batch names its failed operations. */
  private read(c: Call): Touch[] {
    const ops = arr(c.input.operations).map(obj);
    if (ops.length === 0) return [];
    const r = c.result;
    const failed = new Set<number>();
    if (!r || !r.ok) for (let i = 0; i < ops.length; i++) failed.add(i);
    else if (ops.length > 1) for (const m of r.text.matchAll(/=== Operation (\d+) Error ===/g)) failed.add(Number(m[1]) - 1);
    const out: Touch[] = [];
    for (const [i, op] of ops.entries()) {
      const flags: { failed?: true } = failed.has(i) ? { failed: true } : {};
      const mode = str(op.mode);
      if (mode === "Image") {
        for (const p of arr(op.image_paths)) {
          const given = str(p);
          if (given) out.push({ tool: c.name, kind: "read", paths: [this.resolve(given)], ...flags });
        }
        continue;
      }
      const given = str(op.path);
      const resolved = given ? this.resolve(given) : undefined;
      if (mode === "Line") {
        if (resolved) out.push({ tool: c.name, kind: "read", paths: [resolved], ...flags });
      } else if (mode === "Directory" || mode === "Search") {
        out.push({ tool: c.name, kind: "search", paths: [resolved ?? this.cwd], ...flags });
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------------------------------------
// Where the sessions are

/**
 * Amazon Q's data folder (`GlobalPaths::database_path_static`, Rust's `dirs::data_local_dir()/amazon-q`):
 * `$VIBE_ATLAS_AMAZONQ_DIR` (ours, for tests and unusual installs; also taken from this process's environment when
 * `env` does not name it, so a test run that sets it once never reads the real folder), else
 * `$LOCALAPPDATA%\amazon-q` on Windows (`%USERPROFILE%\AppData\Local` when unset),
 * `~/Library/Application Support/amazon-q` on macOS, else `$XDG_DATA_HOME/amazon-q` or `~/.local/share/amazon-q`.
 */
export function amazonQDataDir(env: Env = process.env, platform: NodeJS.Platform = process.platform): string {
  const ours = env.VIBE_ATLAS_AMAZONQ_DIR || process.env.VIBE_ATLAS_AMAZONQ_DIR;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = homeOf(env);
  if (platform === "win32") return p.join(env.LOCALAPPDATA || p.join(env.USERPROFILE || home, "AppData", "Local"), "amazon-q");
  if (platform === "darwin") return p.join(home, "Library", "Application Support", "amazon-q");
  const xdg = env.XDG_DATA_HOME;
  return p.join(xdg && p.isAbsolute(xdg) ? xdg : p.join(home, ".local", "share"), "amazon-q");
}

const warned = new Set<string>();
function warnOnce(message: string): void {
  if (warned.has(message)) return;
  warned.add(message);
  process.stderr.write(`Vibe Atlas: ${message}\n`);
}

/** `<data dir>/data.sqlite3` when it is a file this process can read. */
async function database(env: Env): Promise<string | undefined> {
  const db = path.join(amazonQDataDir(env), AMAZONQ_DB);
  if (!(await fs.stat(db).catch(() => null))?.isFile()) return undefined;
  if (!(await sqliteReader(env))) {
    warnOnce(`Amazon Q keeps its sessions in ${AMAZONQ_DB} (SQLite); ${NO_SQLITE_READER}, so they are not listed.`);
    return undefined;
  }
  return db;
}

interface StoredConversation {
  key: string;
  state: Record<string, unknown>;
  history: unknown[];
  id: string;
  created?: number;
  modified: number;
}

function stored(key: string, value: unknown): StoredConversation | undefined {
  const state = parseJson(value);
  if (!state || typeof state !== "object" || Array.isArray(state)) return undefined;
  const root = state as Record<string, unknown>;
  const history = Array.isArray(root.history) ? root.history : undefined;
  if (!history) return undefined;
  const times = historyTimes(history);
  const id = str(root.conversation_id) ?? key;
  return { key, state: root, history, id, ...(times.created !== undefined ? { created: times.created } : {}), modified: times.modified };
}

/** Every readable conversation in the database (`conversations` is migration 7: older databases have none). */
async function conversationRows(db: string, env: Env): Promise<StoredConversation[]> {
  const rows = await sqliteQuery(db, "SELECT key, value FROM conversations", [], env).catch(() => [] as Row[]);
  const out: StoredConversation[] = [];
  for (const row of rows) {
    const key = str(row.key);
    if (!key) continue;
    const c = stored(key, row.value);
    if (c) out.push(c);
  }
  return out;
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * The Amazon Q sessions recorded for `dirs` (the folder as given and its real path): the conversation whose key is
 * that folder. One conversation per folder is kept: the newest replaces the older.
 */
export async function findAmazonQSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const db = await database(env);
  if (!db) return [];
  const wanted = [...new Set(dirs.map((d) => path.resolve(d)))];
  const found: SessionFile[] = [];
  for (const c of await conversationRows(db, env)) {
    if (!path.isAbsolute(c.key) && !path.win32.isAbsolute(c.key)) continue;
    const recorded = path.resolve(c.key);
    const dir = wanted.find((w) => samePath(w, recorded));
    if (!dir) continue;
    found.push({ id: c.id, file: db, modified: c.modified, agent: "amazon-q", cwd: dir });
  }
  return found.sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Amazon Q sessions on this machine (the keys of `conversations`), newest first. */
export async function newestAmazonQFolders(env: Env = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  const db = await database(env);
  if (!db) return [];
  const out: { dir: string; modified: number }[] = [];
  for (const c of await conversationRows(db, env)) {
    if (!path.isAbsolute(c.key) && !path.win32.isAbsolute(c.key)) continue;
    out.push({ dir: path.resolve(c.key), modified: c.modified });
  }
  return out.sort((a, b) => b.modified - a.modified).slice(0, max);
}

/** Whether a file given by path is Amazon Q's database: named `data.sqlite3`, with SQLite's header. */
export async function isAmazonQDatabase(file: string): Promise<boolean> {
  if (path.basename(file) !== AMAZONQ_DB) return false;
  const handle = await fs.open(file, "r").catch(() => null);
  if (!handle) return false;
  try {
    const head = Buffer.alloc(16);
    const { bytesRead } = await handle.read(head, 0, 16, 0);
    return bytesRead === 16 && head.toString("latin1") === "SQLite format 3\0";
  } catch {
    return false;
  } finally {
    await handle.close();
  }
}

/**
 * Reads one conversation. `session.file` is the database; a session that is not in it (a `data.sqlite3` given by
 * path) stands for the newest conversation in it.
 */
export async function loadAmazonQSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, env: Env = process.env): Promise<ParsedSession> {
  const db = session.file;
  const empty = (): ParsedSession => ({ id: session.id, agent: "amazon-q", cwd: session.cwd ?? fallbackCwd, toolCalls: 0, subagents: 0, touches: [], ...(session.modified > 0 ? { end: session.modified } : {}) });
  if (!(await sqliteReader(env))) {
    warnOnce(`Amazon Q keeps its sessions in ${AMAZONQ_DB} (SQLite); ${NO_SQLITE_READER}.`);
    return empty();
  }
  const rows = await conversationRows(db, env);
  let pick = rows.find((c) => c.id === session.id);
  if (!pick && rows.length > 0) pick = rows.sort((a, b) => b.modified - a.modified)[0];
  if (!pick) return empty();
  const keyAbsolute = path.isAbsolute(pick.key) || path.win32.isAbsolute(pick.key);
  const cwd = session.cwd ?? (keyAbsolute ? pick.key : fallbackCwd);
  const parser = new AmazonQConversation(cwd, undefined, meta, homeOf(env));
  parser.conversation(pick.state);
  const parsed = parser.finish();
  parsed.id = pick.id;
  // Sub-agents: none recorded as sessions of their own.
  if (parsed.start === undefined) parsed.start = pick.created;
  if (parsed.end === undefined) parsed.end = pick.modified > 0 ? pick.modified : session.modified > 0 ? session.modified : undefined;
  return parsed;
}
