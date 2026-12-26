/**
 * Zed agent threads for `recap`: what a thread in Zed's agent panel touched, read from Zed's own thread database.
 *
 * Zed does not document the format; this follows its public source (github.com/zed-industries/zed), read at
 * tag v1.33.0 (3b41dc2) and, for the older tool shapes, v0.230.0 (402b87b). Zed was not installed or run.
 *
 * - `crates/agent/src/db.rs`: the `threads` table of `threads/threads.db` under Zed's data folder
 *   (`id TEXT PRIMARY KEY, summary TEXT, updated_at TEXT (RFC 3339), data_type TEXT, data BLOB`, then, added
 *   later, `parent_id`, `folder_paths`, `folder_paths_order`, `created_at`). `data_type` is `zstd` (what
 *   Zed writes today: the thread's JSON, zstd level 3) or `json` (older rows). `parent_id` is the thread a
 *   sub-agent was spawned from; `folder_paths` are the worktree roots of the project the thread was opened in,
 *   one per line, sorted (`crates/util/src/path_list.rs`). A thread is read in full on opening, so the file
 *   is rewritten as the thread changes: it holds the last state.
 * - `crates/paths/src/paths.rs` `data_dir()`: macOS `~/Library/Application Support/Zed`, Linux and FreeBSD
 *   `$XDG_DATA_HOME/zed` (`$FLATPAK_XDG_DATA_HOME` first under Flatpak), Windows `%LOCALAPPDATA%\Zed`.
 *   (`--user-data-dir` moves it; that flag is not known here.)
 * - `crates/agent/src/thread.rs`, `db.rs` (`DbThread`, version "0.3.0"): `{ title, messages, updated_at, model,
 *   subagent_context, ... }`. A message is serde's external tagging: `{ "User": { id, content: [{ "Text": s } |
 *   { "Mention": { uri, content } } | { "Image": ... }] } }`, `{ "Agent": { content: [{ "Text": s } |
 *   { "Thinking": ... } | { "ToolUse": { id, name, raw_input, input: { type: "json", value }, is_input_complete } }],
 *   tool_results: { <tool use id>: { tool_use_id, tool_name, is_error, content: [{ "Text": s }], output } } } }`,
 *   `"Resume"`, `{ "Compaction": ... }`. `crates/language_model_core/src/language_model_core.rs` and `request.rs`
 *   give the tool use and result shapes (a result's `content` also reads as a bare string).
 * - `crates/agent/src/legacy_thread.rs`: threads of the first agent panel have no `version` "0.3.0": messages
 *   `{ id, role: user | assistant, segments: [{ type: text | thinking, text }], tool_uses: [{ id, name, input }],
 *   tool_results: [{ tool_use_id, is_error, content, output }] }` (0.1.0 put the results in the next user message).
 * - Tools, `crates/agent/src/tools/*.rs`: `edit_file { path, edits: [{ old_text, new_text }] }` and
 *   `write_file { path, content }` (their `output` is `{ input_path, new_text, old_text, diff }`, or
 *   `{ error, diff }`; the result text for the model is `Edited <path> successfully` or `No edits were made.`),
 *   `read_file { path, start_line?, end_line? }`, `terminal` and `sandboxed_terminal { command, cd, timeout_ms? }`,
 *   `grep { regex }`, `find_path { glob }`, `list_directory { path }`, `diagnostics`, `find_references`,
 *   `go_to_definition`, `get_code_actions`, `move_path { source_path, destination_path }`,
 *   `copy_path { source_path, destination_path }`, `delete_path { path }`, `create_directory { path }`,
 *   `fetch`, `search_web`, `rename_symbol`, `apply_code_action`, `spawn_agent`, `skill`, `ask_user`, `create_thread`.
 *   v0.230.0: `edit_file { display_description, path, mode: edit | create | overwrite }` with the edit only in
 *   the output, and `streaming_edit_file { path, mode, content?, edits? }`.
 *
 * A tool that failed, or one the person refused, is a result with `is_error`. A command's result text
 * (`terminal_tool.rs` `process_content`) says how it ended: `Command "<cmd>" failed with exit code N.`,
 * `Command "<cmd>" timed out.`, `The user stopped this command.`, `Command terminated unexpectedly.`
 * (no exit code), `Command cancelled: ...` (a sandbox permission refused); output of a command that exited 0
 * is the fenced output, or `Command executed successfully.`.
 *
 * What Zed's record does not have: a time for each step (a thread has when it was created and last saved,
 * so the recap has no replay), and whether the person rejected an edit afterwards in Zed's review. A thread
 * saved by a Zed that kept no folder is not found from a folder (its `folder_paths` is empty).
 *
 * Reading the blob: SQLite through the same dependency-free reader as OpenCode's (`sqlite-read.ts`); the
 * blob is fetched as hex (the three readers differ on blobs) and decompressed with `zlib.zstdDecompressSync`
 * (Node 22.15+, 23.8+) or `Bun.zstdDecompressSync`. Where neither exists, the threads are listed but not read.
 * Parsing is pure ({@link ZedThread}); the disk is touched only by {@link findZedSessions},
 * {@link newestZedFolders} and {@link loadZedSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { unifiedDiffLines } from "./gemini-session.ts";
import { testSignals } from "./session-checks.ts";
import { runResult, stripBom, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";
import { NO_SQLITE_READER, sqliteQuery, sqliteReader, type Row } from "./sqlite-read.ts";

/** Why the touches carry no real times. */
export const ZED_UNTIMED = "Zed's thread record keeps no time for each step (only when the thread was created and last saved), so its edits have no times to replay.";
/** Why a command's outcome is unknown when its call has no result. */
export const ZED_NO_RESULT = "Zed's record has the call but no result (the thread stopped while it ran)";
/** Why a command's outcome is unknown when Zed saw no exit code. */
export const ZED_NO_EXIT = "Zed reported the command ended without an exit code";
/** Why a command's outcome is unknown when the person stopped it. */
export const ZED_STOPPED = "the person stopped the command in Zed before it ended";
/** What a reader says when it cannot decompress a thread. */
export const ZED_NO_ZSTD = "Zed compresses its threads with zstd; reading them needs Node 22.15 or later, or Bun";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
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

/** The text of a tool result's content: a string, `{ "Text": s }`, `{ text }`, `{ type: "text", text }`, or a list of them (images set aside). */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(contentText).filter((t) => t !== "").join("\n");
  const o = obj(content);
  for (const key of Object.keys(o)) if (key.toLowerCase() === "text" && typeof o[key] === "string") return o[key] as string;
  return "";
}

/** A tool use's input: `{ type: "json", value }` as Zed writes it now, or the bare JSON of a legacy thread. */
function inputOf(use: Record<string, unknown>): Record<string, unknown> {
  const given = use.input;
  const o = obj(given);
  if (o.type === "json" && "value" in o && Object.keys(o).length === 2) return obj(o.value);
  if (o.type === "text" && Object.keys(o).length === 2) return {};
  if (Object.keys(o).length > 0) return o;
  if (typeof use.raw_input === "string") {
    try {
      return obj(JSON.parse(use.raw_input));
    } catch {
      // not JSON
    }
  }
  return {};
}

/** `edits` as the model gave it: a list, or (Zed accepts it) a JSON string of one. */
function editsOf(value: unknown): { old: string; new: string }[] {
  let list = value;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  return arr(list).map((e) => ({ old: typeof obj(e).old_text === "string" ? (obj(e).old_text as string) : "", new: typeof obj(e).new_text === "string" ? (obj(e).new_text as string) : "" }));
}

interface Call {
  name: string;
  input: Record<string, unknown>;
  /** The call was complete (`is_input_complete`; a legacy call always is). */
  complete: boolean;
  result?: string;
  isError?: boolean;
  /** The tool's raw `output`. */
  output: Record<string, unknown>;
}

const EDIT = new Set(["edit_file", "write_file", "streaming_edit_file", "create_file"]);
const WRITES = new Set(["write_file", "create_file"]);
const SEARCH = new Set(["grep", "find_path", "path_search", "diagnostics", "find_references", "go_to_definition", "get_code_actions"]);
const RUN = new Set(["terminal", "sandboxed_terminal"]);

/** A user's note that Zed made up for an empty or untitled thread. */
const PLACEHOLDER_TITLE = /^(new thread|untitled)?$/i;

export class ZedThread {
  readonly session: ParsedSession;
  private readonly roots: string[];
  private readonly base: number | undefined;
  private tick: number;

  /**
   * @param roots - the thread's worktree roots (`folder_paths`); the first is the folder tool paths fall back to
   * @param start - when the thread was created, which the untimed touches count up from
   */
  constructor(
    roots: readonly string[],
    start?: number,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.roots = roots.map((r) => path.resolve(r));
    this.base = start;
    // A sub-agent's touches go on after its parent's.
    this.tick = into ? into.touches.length : 0;
    this.session = into ?? { id: "", agent: "zed", cwd: this.roots[0], toolCalls: 0, subagents: 0, touches: [], untimed: ZED_UNTIMED };
    this.session.agent = "zed";
    this.session.cwd ??= this.roots[0];
    if (into === undefined && start !== undefined) {
      this.session.start = start;
      // Zed ran from its start; the person's first message is not timed.
      this.session.firstPrompt = start;
    }
  }

  /** A path a tool was given: absolute, `~/`, or relative with the worktree root's name first (what Zed asks the model to write). */
  private resolve(given: string): string {
    if (given === "~" || given.startsWith("~/") || given.startsWith("~\\")) return path.join(os.homedir(), given.slice(1));
    if (path.isAbsolute(given)) return path.resolve(given);
    const first = given.split(/[\\/]/)[0]!;
    const sameName = process.platform === "win32" ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase() : (a: string, b: string) => a === b;
    for (const root of this.roots) if (sameName(path.basename(root), first)) return path.resolve(path.dirname(root), given);
    return path.resolve(this.roots[0] ?? process.cwd(), given);
  }

  private get home(): string {
    return this.roots[0] ?? process.cwd();
  }

  /** Reads a decoded thread: a current one (`messages` of `{ User } | { Agent }`) or a legacy one (`messages` with a `role`). */
  thread(data: unknown): void {
    const thread = obj(data);
    const messages = arr(thread.messages);
    const results = new Map<string, { text: string; isError: boolean; output: Record<string, unknown> }>();
    const addResult = (r: unknown, fallbackId?: string) => {
      const o = obj(r);
      const id = str(o.tool_use_id) ?? fallbackId;
      if (id) results.set(id, { text: contentText(o.content), isError: o.is_error === true, output: obj(o.output) });
    };
    // First the results, by the tool use they answer: a current message holds them as a map beside its
    // tool uses, a legacy one as a list (0.1.0 in the next user message).
    for (const m of messages) {
      const msg = obj(m);
      const agent = obj(msg.Agent);
      for (const [id, r] of Object.entries(obj(agent.tool_results))) addResult(r, id);
      for (const r of arr(msg.tool_results)) addResult(r);
    }
    const calls: Call[] = [];
    for (const m of messages) {
      const msg = obj(m);
      if (msg.User) {
        this.prompt(arr(obj(msg.User).content).map((c) => (typeof obj(c).Text === "string" ? (obj(c).Text as string) : "")).join("\n"));
      } else if (msg.Agent) {
        for (const item of arr(obj(msg.Agent).content)) {
          const use = obj(obj(item).ToolUse);
          const name = str(use.name);
          if (name) calls.push(this.call(name, use, results, use.is_input_complete !== false));
        }
      } else if (msg.role === "user") {
        this.prompt(msg.segments ? arr(msg.segments).map((s) => (str(obj(s).text) && obj(s).type !== "thinking" ? (obj(s).text as string) : "")).join("\n") : str(msg.text) ?? "");
      } else if (msg.role === "assistant") {
        for (const use of arr(msg.tool_uses)) {
          const o = obj(use);
          const name = str(o.name);
          if (name) calls.push(this.call(name, o, results, true));
        }
      }
    }
    for (const call of calls) this.add(call);
  }

  private call(name: string, use: Record<string, unknown>, results: Map<string, { text: string; isError: boolean; output: Record<string, unknown> }>, complete: boolean): Call {
    const result = results.get(str(use.id) ?? "");
    return { name, input: inputOf(use), complete, ...(result ? { result: result.text, isError: result.isError } : {}), output: result?.output ?? {} };
  }

  private prompt(text: string): void {
    if (this.meta?.wantPrompt && this.meta.prompt === undefined && text.trim() !== "") this.meta.prompt = text.trim();
  }

  private add(call: Call): void {
    this.session.toolCalls++;
    for (const touch of this.touches(call)) {
      if (this.base !== undefined) touch.at = this.base + this.tick++;
      this.session.touches.push(touch);
    }
  }

  private touches(call: Call): Touch[] {
    const { name, input } = call;
    // A call with no result, or an error result (an error in the tool, a refusal, a failed edit), did not happen.
    const failed = !call.complete || call.result === undefined || call.isError === true;
    if (EDIT.has(name)) return this.edit(call, failed);
    if (name === "read_file") {
      const file = str(input.path);
      return file ? [{ tool: name, kind: "read", paths: [this.resolve(file)], ...(failed ? { failed: true } : {}) }] : [];
    }
    if (name === "list_directory") {
      const given = str(input.path);
      return [{ tool: name, kind: "search", paths: [given ? this.resolve(given) : this.home] }];
    }
    if (SEARCH.has(name)) return [{ tool: name, kind: "search", paths: [this.home] }];
    if (RUN.has(name)) {
      const command = str(input.command);
      if (!command) return [];
      const touch: Touch = { tool: name, kind: "run", paths: [], command };
      this.runEnd(touch, call);
      return [touch];
    }
    if (name === "move_path" || name === "copy_path") {
      const from = str(input.source_path);
      const to = str(input.destination_path);
      if (!from || !to) return [];
      const flags = failed ? { failed: true } : {};
      const out: Touch[] = [];
      if (name === "move_path") out.push({ tool: name, kind: "edit", paths: [this.resolve(from)], added: 0, removed: 0, deleted: true, ...flags });
      out.push({ tool: name, kind: "edit", paths: [this.resolve(to)], added: 0, removed: 0, ...(failed ? {} : { created: true }), ...flags });
      return out;
    }
    if (name === "delete_path") {
      const file = str(input.path);
      return file ? [{ tool: name, kind: "edit", paths: [this.resolve(file)], added: 0, removed: 0, deleted: true, ...(failed ? { failed: true } : {}) }] : [];
    }
    // create_directory, fetch, search_web, rename_symbol, spawn_agent, skill, ask_user, an MCP server's tool: a call, no file the record names.
    return [];
  }

  /**
   * `edit_file` and `write_file`: Zed's own `output` (the file before and after, and a unified diff) gives the
   * exact lines, also for v0.230's `edit_file`, whose input holds only a description; without it the input's
   * edits or content do.
   */
  private edit(call: Call, failed: boolean): Touch[] {
    const { name, input, output } = call;
    const resulted = typeof output.new_text === "string" && typeof output.old_text === "string";
    const given = str(input.path);
    const reported = str(output.input_path) ?? str(output.original_path);
    const file = reported && path.isAbsolute(reported) ? path.resolve(reported) : given ? this.resolve(given) : reported ? this.resolve(reported) : undefined;
    if (!file) return [];
    const base = { tool: name, kind: "edit" as const, paths: [file] };
    const writes = WRITES.has(name) || input.mode === "create" || input.mode === "overwrite" || input.mode === "write";
    let touch: Touch;
    let added: string[];
    let removed: string[];
    if (resulted && !failed) {
      const diff = str(output.diff);
      if (diff) {
        ({ added, removed } = unifiedDiffLines(diff));
      } else {
        const counts = textDiffCounts(output.old_text as string, output.new_text as string);
        added = new Array<string>(counts.added).fill("");
        removed = new Array<string>(counts.removed).fill("");
      }
      touch = { ...base, added: added.length, removed: removed.length };
      // "No edits were made.": the file came out as it went in.
      if (!diff && added.length === 0 && removed.length === 0) touch.failed = true;
      else if (writes && output.old_text === "" && (output.new_text as string) !== "") touch.created = true;
      return [withSignals(touch, diff ? added : [], diff ? removed : [])];
    }
    const edits = editsOf(input.edits);
    if (edits.length > 0) {
      added = [];
      removed = [];
      let plus = 0;
      let minus = 0;
      for (const e of edits) {
        const counts = textDiffCounts(e.old, e.new);
        plus += counts.added;
        minus += counts.removed;
        added.push(...split(e.new));
        removed.push(...split(e.old));
      }
      return [withSignals({ ...base, added: plus, removed: minus, ...(failed ? { failed: true } : {}) }, added, removed)];
    }
    // A write with no output: the whole content as written, what it replaced not recorded.
    const content = typeof input.content === "string" ? input.content : typeof input.contents === "string" ? input.contents : undefined;
    if (content === undefined) return [{ ...base, added: 0, removed: 0, ...(failed ? { failed: true } : {}) }];
    const lines = split(content);
    return [withSignals({ ...base, added: lines.length, removed: 0, ...(failed ? { failed: true } : {}) }, lines, [])];
  }

  /** How a command ended, from its result text (see the top of this file). */
  private runEnd(touch: Touch, call: Call): void {
    const { result } = call;
    if (!call.complete || result === undefined) {
      touch.resultUnknown = ZED_NO_RESULT;
      return;
    }
    // An error result: Zed did not run it (refused by the person, a bad directory, a command it would not start).
    if (call.isError) {
      touch.notRun = true;
      return;
    }
    const text = result.trimStart();
    if (/^Command cancelled:/.test(text)) {
      touch.notRun = true;
      return;
    }
    if (/^The user stopped this command\./.test(text)) {
      touch.resultUnknown = ZED_STOPPED;
      return;
    }
    if (/^Command terminated unexpectedly\./.test(text)) {
      touch.resultUnknown = ZED_NO_EXIT;
      return;
    }
    const head = /^Command "[^\n]*" (timed out|failed with exit code (-?\d+))\./.exec(text);
    if (head?.[1] === "timed out") {
      Object.assign(touch, { failed: true, timedOut: true });
      return;
    }
    if (head?.[2] !== undefined) {
      runResult(touch, `Exit code ${head[2]}\n${keep(text)}`, true);
      return;
    }
    // The fenced output (or "Command executed successfully.") of a command that exited 0.
    runResult(touch, keep(text), false);
  }
}

// ---------------------------------------------------------------------------------------------
// Where the threads are

/**
 * Zed's data folder: `$VIBE_ATLAS_ZED_DIR` (ours, for tests and unusual installs; also taken from this process's
 * environment when `env` does not name it, so a test run that sets it once never reads the real folder), else
 * per system as Zed's `paths::data_dir()` does: `~/Library/Application Support/Zed` on macOS,
 * `%LOCALAPPDATA%\Zed` on Windows, `$XDG_DATA_HOME/zed` (`$FLATPAK_XDG_DATA_HOME` first) elsewhere.
 */
export function zedDataDir(env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string {
  const ours = env.VIBE_ATLAS_ZED_DIR || process.env.VIBE_ATLAS_ZED_DIR;
  if (ours) return ours;
  const home = env.HOME || env.USERPROFILE || os.homedir();
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "Zed");
  if (platform === "win32") return path.win32.join(env.LOCALAPPDATA || path.win32.join(home, "AppData", "Local"), "Zed");
  return path.join(env.FLATPAK_XDG_DATA_HOME || env.XDG_DATA_HOME || path.join(home, ".local", "share"), "zed");
}

/** The thread database (`threads/threads.db` in the data folder). */
export function zedThreadsDb(env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string {
  return path.join(zedDataDir(env, platform), "threads", "threads.db");
}

const warned = new Set<string>();
function warnOnce(message: string): void {
  if (warned.has(message)) return;
  warned.add(message);
  process.stderr.write(`Vibe Atlas: ${message}\n`);
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** The `threads` table's columns (older databases lack `parent_id`, `folder_paths` and `created_at`). */
async function columns(db: string, env: Record<string, string | undefined>): Promise<Set<string>> {
  const rows = await sqliteQuery(db, "SELECT name FROM pragma_table_info('threads')", [], env).catch(() => [] as Row[]);
  return new Set(rows.map((r) => String(r.name)));
}

interface ThreadRow {
  id: string;
  title?: string;
  modified: number;
  created?: number;
  folders: string[];
}

const time = (value: unknown): number | undefined => {
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
};

/** Every top-level thread that names a folder, newest first. Sub-agent threads (`parent_id`) are read with their parent. */
async function threadRows(db: string, env: Record<string, string | undefined>, limit?: number): Promise<ThreadRow[]> {
  const cols = await columns(db, env);
  if (!cols.has("id") || !cols.has("updated_at") || !cols.has("folder_paths")) return [];
  const sql = `SELECT id, summary, updated_at, ${cols.has("created_at") ? "created_at" : "NULL AS created_at"}, folder_paths FROM threads WHERE ${cols.has("parent_id") ? "parent_id IS NULL AND " : ""}folder_paths IS NOT NULL AND folder_paths != '' ORDER BY updated_at DESC${limit ? " LIMIT ?" : ""}`;
  const rows = await sqliteQuery(db, sql, limit ? [limit] : [], env);
  const out: ThreadRow[] = [];
  for (const r of rows) {
    const id = str(r.id);
    const modified = time(r.updated_at);
    if (!id || modified === undefined) continue;
    const title = str(r.summary);
    out.push({
      id,
      modified,
      ...(title && !PLACEHOLDER_TITLE.test(title.trim()) ? { title } : {}),
      ...(time(r.created_at) !== undefined ? { created: time(r.created_at)! } : {}),
      folders: String(r.folder_paths).split("\n").filter((p) => p !== ""),
    });
  }
  return out;
}

async function database(env: Record<string, string | undefined>): Promise<string | undefined> {
  const db = zedThreadsDb(env);
  if (!(await fs.stat(db).catch(() => null))?.isFile()) return undefined;
  if (!(await sqliteReader(env))) {
    warnOnce(`Zed keeps its agent threads in ${path.basename(db)} (SQLite); ${NO_SQLITE_READER}, so they are not listed.`);
    return undefined;
  }
  return db;
}

/**
 * The Zed threads recorded for `dirs` (the folder as given and its real path), newest first: threads whose
 * project had one of them as a worktree root. Sub-agent threads are read with their parent.
 */
export async function findZedSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const targets = [...new Set(dirs.map((d) => path.resolve(d)))];
  if (targets.length === 0) return [];
  const db = await database(env);
  if (!db) return [];
  const out: SessionFile[] = [];
  for (const row of await threadRows(db, env).catch(() => [] as ThreadRow[])) {
    const cwd = row.folders.map((f) => path.resolve(f)).find((f) => targets.some((t) => samePath(f, t)));
    if (cwd) out.push({ id: row.id, file: db, modified: row.modified, agent: "zed", cwd });
  }
  return out;
}

/** The folders of the newest Zed threads on this machine, newest first. */
export async function newestZedFolders(env: Record<string, string | undefined> = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  const db = await database(env);
  if (!db) return [];
  const out: { dir: string; modified: number }[] = [];
  for (const row of await threadRows(db, env, max).catch(() => [] as ThreadRow[])) for (const dir of row.folders) out.push({ dir: path.resolve(dir), modified: row.modified });
  return out;
}

/** Whether a file given by path is Zed's thread database (named `threads.db`, with SQLite's header). */
export async function isZedThreadsDb(file: string): Promise<boolean> {
  if (path.basename(file) !== "threads.db") return false;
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

// ---------------------------------------------------------------------------------------------
// Reading one thread

/** Compressed threads larger than this are not read (the blob is fetched as hex). */
const MAX_BLOB = 50_000_000;
const MAX_JSON = 512 * 1024 * 1024;

function zstd(data: Buffer): Buffer | undefined {
  const node = (zlib as unknown as { zstdDecompressSync?: (b: Buffer, o?: object) => Buffer }).zstdDecompressSync;
  if (typeof node === "function") return node(data, { maxOutputLength: MAX_JSON });
  const bun = (globalThis as unknown as { Bun?: { zstdDecompressSync?: (b: Uint8Array) => Uint8Array } }).Bun;
  if (typeof bun?.zstdDecompressSync === "function") return Buffer.from(bun.zstdDecompressSync(data));
  return undefined;
}

/** A thread's JSON from its row (`data_type` and the blob as hex); undefined, with a warning, when it cannot be read. */
export function decodeThread(dataType: string, hex: string | undefined): unknown {
  if (hex === undefined || hex === "") return undefined;
  const raw = Buffer.from(hex, "hex");
  let text: Buffer | undefined = raw;
  if (dataType === "zstd") {
    try {
      text = zstd(raw);
    } catch (error) {
      warnOnce(`a Zed thread could not be decompressed (${(error as Error).message.split("\n")[0]}).`);
      return undefined;
    }
    if (!text) {
      warnOnce(`${ZED_NO_ZSTD}, so its threads are listed but not read.`);
      return undefined;
    }
  } else if (dataType !== "json") return undefined;
  try {
    return JSON.parse(stripBom(text.toString("utf8")));
  } catch {
    warnOnce("a Zed thread is not JSON; it is skipped.");
    return undefined;
  }
}

const blobSql = `SELECT id, summary, updated_at, data_type, CASE WHEN length(data) <= ${MAX_BLOB} THEN hex(data) END AS data`;

async function readOne(db: string, id: string, env: Record<string, string | undefined>, cols: Set<string>): Promise<Row | undefined> {
  const rows = await sqliteQuery(db, `${blobSql}${cols.has("created_at") ? ", created_at" : ""}${cols.has("folder_paths") ? ", folder_paths" : ""} FROM threads WHERE id = ?`, [id], env);
  return rows[0];
}

/** Reads one thread (and, at any depth, its sub-agents' threads). `session.file` is the database; a thread that is not in it stands for the newest one (a `threads.db` given by path). */
export async function loadZedSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, env: Record<string, string | undefined> = process.env): Promise<ParsedSession> {
  const db = session.file;
  const empty = (): ParsedSession => ({ id: session.id, agent: "zed", cwd: session.cwd ?? fallbackCwd, toolCalls: 0, subagents: 0, touches: [], untimed: ZED_UNTIMED, ...(session.modified > 0 ? { end: session.modified } : {}) });
  if (!(await sqliteReader(env))) {
    warnOnce(`Zed keeps its agent threads in ${path.basename(db)} (SQLite); ${NO_SQLITE_READER}.`);
    return empty();
  }
  const cols = await columns(db, env);
  let id = session.id;
  let row = await readOne(db, id, env, cols).catch(() => undefined);
  if (!row) {
    const newest = (await sqliteQuery(db, `SELECT id FROM threads ${cols.has("parent_id") ? "WHERE parent_id IS NULL " : ""}ORDER BY updated_at DESC LIMIT 1`, [], env).catch(() => []))[0];
    if (newest) {
      id = String(newest.id);
      row = await readOne(db, id, env, cols).catch(() => undefined);
    }
  }
  if (!row) return empty();
  const folders = String(row.folder_paths ?? "").split("\n").filter((p) => p !== "");
  const roots = [...new Set([...(session.cwd ? [session.cwd] : []), ...folders.map((f) => path.resolve(f))])];
  if (roots.length === 0) roots.push(fallbackCwd);
  const start = time(row.created_at) ?? time(row.updated_at);
  const parser = new ZedThread(roots, start, undefined, meta);
  const parsed = parser.session;
  parsed.id = id;
  const end = time(row.updated_at) ?? (session.modified > 0 ? session.modified : undefined);
  if (end !== undefined) parsed.end = end;
  const title = str(row.summary);
  if (meta && title && !PLACEHOLDER_TITLE.test(title.trim())) {
    meta.title = title.trim();
    meta.titleKind = "ai";
  }
  const main = decodeThread(String(row.data_type), str(row.data));
  if (main !== undefined) parser.thread(main);
  if (cols.has("parent_id")) {
    const kids = await sqliteQuery(db, "WITH RECURSIVE kids(id) AS (SELECT id FROM threads WHERE parent_id = ? UNION SELECT t.id FROM threads t JOIN kids k ON t.parent_id = k.id) SELECT id FROM kids ORDER BY id LIMIT 500", [id], env).catch(() => [] as Row[]);
    for (const kid of kids) {
      const child = await readOne(db, String(kid.id), env, cols).catch(() => undefined);
      if (!child) continue;
      const data = decodeThread(String(child.data_type), str(child.data));
      if (data === undefined) continue;
      const before = parsed.toolCalls;
      // A sub-agent's prompt and title are not the thread's: no meta from them.
      new ZedThread(roots, start, parsed).thread(data);
      if (parsed.toolCalls > before) parsed.subagents++;
    }
  }
  // Touches count up from the start one millisecond apiece: keep the end after them.
  const last = parsed.touches[parsed.touches.length - 1]?.at;
  if (last !== undefined && (parsed.end === undefined || parsed.end < last)) parsed.end = last;
  return parsed;
}
