/**
 * Goose sessions for `recap`: what a session of Goose (Block's open-source agent, its CLI and its desktop app, one
 * engine) touched, read from Goose's own session store.
 *
 * Goose does not document the format; this follows its public source (github.com/block/goose, which now redirects to
 * github.com/aaif-goose/goose), read at tag v1.64.0 (2026-12-17) and, for the older developer tools, v1.20.0. Goose
 * was not installed or run; the fixtures are written by hand from these types.
 *
 * - `crates/goose/src/config/paths.rs`: the data folder is `$GOOSE_PATH_ROOT/data` when that variable is an absolute
 *   path, else etcetera's app strategy for ("Block", "Block", "goose"): XDG on macOS and Linux (`$XDG_DATA_HOME/goose`
 *   or `~/.local/share/goose`), `%APPDATA%\Block\goose\data` on Windows (documentation/docs/guides/logs.md says the
 *   same: `~/.local/share/goose/sessions/sessions.db`, `%APPDATA%\Block\goose\data\sessions\sessions.db`).
 * - `crates/goose/src/session/session_manager.rs` (`SESSIONS_FOLDER` "sessions", `DB_NAME` "sessions.db",
 *   schema version 18): SQLite, WAL. `sessions(id, name, description, user_set_name, session_type (user | scheduled |
 *   sub_agent | hidden | terminal | gateway | acp), working_dir, created_at, updated_at (UTC `YYYY-MM-DD HH:MM:SS`),
 *   ..., parent_session_id, ...)` and `messages(id AUTOINCREMENT, message_id, session_id, role (user | assistant),
 *   content_json, created_timestamp (seconds; a value above 10^10 is milliseconds), timestamp, tokens,
 *   metadata_json)`, read back ordered by `created_timestamp, id`. Before v1.10.0 a session was a `.jsonl` file in
 *   the same folder (`session/legacy.rs`: a line of metadata with `working_dir` and `description`, then one message
 *   per line); the files stay after the import into the database, so a legacy file whose id is in the database is
 *   not a second session.
 * - `crates/oi-kit-provider-types/src/conversation/message.rs`, `tool_result_serde.rs`: `content_json` is a list of
 *   `{ "type": "text", "text" }`, `toolRequest { id, toolCall: { status: "success", value: { name, arguments } } |
 *   { status: "error", error } }` (the name is `<extension>__<tool>`), `toolResponse { id, toolResult: { status:
 *   "success", value: { content: [{ type: "text", text }], isError?, structuredContent? } } | { status: "error",
 *   error } }` (a tool that ran and failed is a success status with `isError`), and blocks that are not touches
 *   (thinking, images, confirmation requests, system notifications). `metadata_json` has `userVisible` and
 *   `agentVisible`; compaction hides old messages from the model but keeps them in the session.
 * - Developer extension, v1.30.0 and later (`agents/platform_extensions/developer/{mod,edit,shell,tree,image}.rs`):
 *   `write { path, content }` ("Created <path> (N lines)" or "Wrote <path> (N lines)"), `edit { path, before, after }`
 *   ("Edited <path> (N lines -> M lines)"), `shell { command, timeout_secs? }`, `tree { path, depth? }`,
 *   `read_image { source }`. A relative path is relative to the session's working folder. The shell's result carries
 *   `structuredContent { stdout, stderr, exit_code?, timed_out? }` and an `isError` that is true for a non-zero exit,
 *   a timeout or an output error; `exit_code` is absent when the process was killed. The `analyze` extension takes
 *   `{ path }`.
 * - Developer extension, v1.20.0 and earlier (`goose-mcp/src/developer/{rmcp_developer,text_editor}.rs`):
 *   `text_editor { command: view | write | str_replace | insert | undo_edit, path, file_text?, old_str?, new_str?,
 *   insert_line?, diff? }` with absolute paths (`diff`: a unified diff of one or more files, relative to `path`),
 *   `shell { command }` whose result is the output as text and records no exit code, `image_processor { path }`.
 *   A tool that failed there is a `status: "error"` result.
 * - A command the person declined (approve mode) is the result "The user has declined to run this tool." with
 *   `isError` (`agents/tool_execution.rs`, `oi-kit-agent/src/tool_approval.rs`). A sub-agent is its own session
 *   with `parent_session_id` set and `session_type` "sub_agent": it is read with its parent.
 *
 * What Goose's record does not have: whether the person undid an edit afterwards, the content a `write` replaced
 * (only the new lines count), and, for the older shell, how a command ended. A session with no working folder
 * (legacy files before `working_dir` existed) is not found from a folder.
 *
 * Reading: SQLite through the same dependency-free reader as OpenCode's and Zed's (`sqlite-read.ts`). Parsing is pure
 * ({@link GooseConversation}); the disk is touched only by {@link findGooseSessions}, {@link newestGooseFolders}
 * and {@link loadGooseSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { unifiedDiffLines } from "./gemini-session.ts";
import { testSignals } from "./session-checks.ts";
import { runResult, stripBom, textDiffCounts, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";
import { NO_SQLITE_READER, sqliteQuery, sqliteReader, type Row } from "./sqlite-read.ts";

/** Why a command's outcome is unknown when its call has no result. */
export const GOOSE_NO_RESULT = "Goose's record has the call but no result (the session stopped while it ran)";
/** Why a command's outcome is unknown when Goose recorded no exit code. */
export const GOOSE_NO_EXIT = "Goose's shell recorded no exit code for it (older versions record only the output; newer ones, when the process was killed)";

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

/** A time Goose wrote: seconds or milliseconds since the epoch (a value above 10^10 is milliseconds), or text (`YYYY-MM-DD HH:MM:SS` is UTC; RFC 3339 has its zone). */
export function gooseTime(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return validTime(value > 10_000_000_000 ? value : value * 1000);
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const text = value.trim();
  if (/^\d+$/.test(text)) return gooseTime(Number(text));
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(?:\.(\d+))?\s*(Z|[+-]\d\d(?::?\d\d)?)?$/i.exec(text);
  if (!m) {
    const ms = Date.parse(text);
    return Number.isFinite(ms) ? ms : undefined;
  }
  let ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), m[7] ? Math.round(Number(`0.${m[7]}`) * 1000) : 0);
  const zone = m[8];
  if (zone && zone.toUpperCase() !== "Z") {
    const sign = zone.startsWith("-") ? -1 : 1;
    const digits = zone.slice(1).replace(":", "");
    ms -= sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2) || "0")) * 60_000;
  }
  return Number.isFinite(ms) ? validTime(ms) : undefined;
}

/** The text of a tool result's `content`: its text blocks (images and resources set aside). */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  return arr(content)
    .map((c) => (str(obj(c).text) !== undefined ? (obj(c).text as string) : ""))
    .filter((t) => t !== "")
    .join("\n");
}

interface Result {
  at?: number;
  /** The tool failed outright (`status: "error"`), or ran and reported `isError`. */
  isError: boolean;
  /** `status: "error"`: Goose's tool call itself errored (older tools fail this way). */
  errored: boolean;
  text: string;
  structured: Record<string, unknown>;
}

interface Call {
  extension: string | undefined;
  tool: string;
  input: Record<string, unknown>;
  at?: number;
  result?: Result;
}

/** One message as Goose stores it. */
export interface GooseMessage {
  role: string;
  /** Seconds (or milliseconds) since the epoch. */
  created?: unknown;
  content: unknown;
  metadata?: unknown;
}

/** A tool name Goose shows the model: `<extension>__<tool>`. */
export function splitToolName(name: string): { extension: string | undefined; tool: string } {
  const at = name.indexOf("__");
  return at > 0 ? { extension: name.slice(0, at), tool: name.slice(at + 2) } : { extension: undefined, tool: name };
}

/** Goose's placeholder names for a session nobody named. */
const PLACEHOLDER_NAME = /^(new chat|cli session|new session|untitled)?$/i;

export class GooseConversation {
  readonly session: ParsedSession;

  constructor(
    readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.session = into ?? { id: "", agent: "goose", cwd, toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "goose";
    this.session.cwd ??= cwd;
  }

  /** A path a developer tool was given: absolute, or relative to the session's working folder. */
  private resolve(given: string, base = this.cwd): string {
    return path.isAbsolute(given) ? path.resolve(given) : path.resolve(base, given);
  }

  /** The messages of a session, in the order Goose reads them back. */
  messages(list: readonly GooseMessage[]): void {
    const results = new Map<string, Result>();
    const timed = (m: GooseMessage) => gooseTime(m.created);
    for (const m of list) {
      for (const block of arr(m.content)) {
        const b = obj(block);
        if (b.type !== "toolResponse") continue;
        const id = str(b.id);
        if (!id) continue;
        const tr = obj(b.toolResult);
        const errored = tr.status === "error";
        const value = obj(tr.value);
        const text = errored ? (str(tr.error) ?? "") : contentText(value.content);
        results.set(id, { ...(timed(m) !== undefined ? { at: timed(m)! } : {}), errored, isError: errored || value.isError === true, text, structured: obj(value.structuredContent) });
      }
    }
    for (const m of list) {
      const at = timed(m);
      if (at !== undefined) {
        this.session.start = Math.min(this.session.start ?? at, at);
        this.session.end = Math.max(this.session.end ?? at, at);
      }
      const blocks = arr(m.content).map(obj);
      if (m.role === "user") {
        // A prompt the person typed: not a tool result, and not a message Goose hid from the person (compaction's summaries).
        if (blocks.some((b) => b.type === "toolResponse") || obj(m.metadata).userVisible === false) continue;
        const text = blocks.map((b) => (b.type === "text" && typeof b.text === "string" ? b.text : "")).join("\n").trim();
        if (text === "") continue;
        if (at !== undefined) this.session.firstPrompt = Math.min(this.session.firstPrompt ?? at, at);
        if (this.meta?.wantPrompt && this.meta.prompt === undefined) this.meta.prompt = text;
      } else if (m.role === "assistant") {
        for (const b of blocks) {
          if (b.type !== "toolRequest") continue;
          const tc = obj(b.toolCall);
          if (tc.status !== "success") continue;
          const value = obj(tc.value);
          const name = str(value.name);
          if (!name) continue;
          const parts = splitToolName(name);
          const result = results.get(str(b.id) ?? "");
          this.add({ ...parts, input: obj(value.arguments), ...(at !== undefined ? { at } : {}), ...(result ? { result } : {}) });
        }
      }
    }
  }

  private add(call: Call): void {
    this.session.toolCalls++;
    for (const touch of this.touches(call)) {
      const at = call.result?.at ?? call.at;
      if (at !== undefined) touch.at = at;
      this.session.touches.push(touch);
    }
  }

  private touches(call: Call): Touch[] {
    if (call.extension !== "developer" && call.extension !== "analyze") return [];
    const { tool, input } = call;
    // A call with no result, or a result that reports an error (a refusal, a failed edit), did not happen.
    const failed = call.result === undefined || call.result.isError;
    const flags: { failed?: true } = failed ? { failed: true } : {};
    switch (tool) {
      case "write": {
        const file = str(input.path);
        if (!file) return [];
        const lines = split(input.content);
        const created = !failed && /^Created /.test(call.result!.text.trimStart());
        return [withSignals({ tool, kind: "edit", paths: [this.resolve(file)], added: lines.length, removed: 0, ...(created ? { created: true } : {}), ...flags }, lines, [])];
      }
      case "edit": {
        const file = str(input.path);
        if (!file) return [];
        return [this.replacement(tool, this.resolve(file), input.before, input.after, flags)];
      }
      case "text_editor":
        return this.oldEditor(call, flags);
      case "shell": {
        const command = str(input.command);
        if (!command) return [];
        const touch: Touch = { tool, kind: "run", paths: [], command };
        this.runEnd(touch, call);
        return [touch];
      }
      case "tree":
      case "analyze": {
        const given = str(input.path);
        return [{ tool, kind: "search", paths: [given ? this.resolve(given) : this.cwd] }];
      }
      case "read_image":
      case "image_processor": {
        const given = str(input.source) ?? str(input.path);
        if (!given || /^https?:\/\//i.test(given)) return [];
        return [{ tool, kind: "read", paths: [this.resolve(given)], ...flags }];
      }
      default:
        // todo, summon, chatrecall, an MCP server's tool: a call, no file the record names.
        return [];
    }
  }

  private replacement(tool: string, file: string, before: unknown, after: unknown, flags: { failed?: true }): Touch {
    const old = typeof before === "string" ? before : "";
    const next = typeof after === "string" ? after : "";
    const counts = textDiffCounts(old, next);
    return withSignals({ tool, kind: "edit", paths: [file], added: counts.added, removed: counts.removed, ...flags }, split(next), split(old));
  }

  /** The older `text_editor`: one tool, the operation in `command`. */
  private oldEditor(call: Call, flags: { failed?: true }): Touch[] {
    const { input } = call;
    const command = str(input.command);
    const given = str(input.path);
    if (!command || !given) return [];
    const tool = `text_editor ${command}`;
    const file = this.resolve(given);
    switch (command) {
      case "view":
        return [{ tool, kind: "read", paths: [file], ...flags }];
      case "write": {
        const lines = split(input.file_text);
        return [withSignals({ tool, kind: "edit", paths: [file], added: lines.length, removed: 0, ...flags }, lines, [])];
      }
      case "str_replace": {
        if (typeof input.diff === "string" && input.diff !== "") return this.oldDiff(tool, file, input.diff, flags);
        return [this.replacement(tool, file, input.old_str, input.new_str, flags)];
      }
      case "insert": {
        const lines = split(input.new_str);
        return [withSignals({ tool, kind: "edit", paths: [file], added: lines.length, removed: 0, ...flags }, lines, [])];
      }
      case "undo_edit":
        return [{ tool, kind: "edit", paths: [file], added: 0, removed: 0, ...flags }];
      default:
        return [];
    }
  }

  /** `text_editor str_replace` with a `diff`: one touch per file the unified diff names, paths relative to `path` (a folder, or a file whose folder it is). */
  private oldDiff(tool: string, file: string, diff: string, flags: { failed?: true }): Touch[] {
    const sections: { name: string; lines: string[] }[] = [];
    let current: { name: string; lines: string[] } | undefined;
    const lines = diff.replace(/\r\n/g, "\n").split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (line.startsWith("--- ") && (lines[i + 1] ?? "").startsWith("+++ ")) {
        const target = lines[i + 1]!.slice(4).split("\t")[0]!.trim();
        const old = line.slice(4).split("\t")[0]!.trim();
        const name = (target === "/dev/null" ? old : target).replace(/^[ab]\//, "");
        current = { name, lines: [] };
        sections.push(current);
        i++;
      } else current?.lines.push(line);
    }
    const out: Touch[] = [];
    for (const s of sections) {
      if (s.name === "" || s.name === "/dev/null") continue;
      // Goose's own rule: the folder is `path`, or its folder when `path` is the file; folders both name once are counted once.
      const base = path.basename(file) === path.basename(s.name) ? path.dirname(file) : file;
      const target = path.isAbsolute(s.name) ? path.resolve(s.name) : path.resolve(overlap(base, s.name), s.name);
      const { added, removed } = unifiedDiffLines(s.lines.join("\n"));
      out.push(withSignals({ tool, kind: "edit", paths: [target], added: added.length, removed: removed.length, ...flags }, added, removed));
    }
    return out.length > 0 ? out : [{ tool, kind: "edit", paths: [file], added: 0, removed: 0, ...flags }];
  }

  /** How a shell command ended, from its result (see the top of this file). */
  private runEnd(touch: Touch, call: Call): void {
    const result = call.result;
    if (result === undefined) {
      touch.resultUnknown = GOOSE_NO_RESULT;
      return;
    }
    const structured = result.structured;
    const code = typeof structured.exit_code === "number" ? structured.exit_code : undefined;
    if (structured.timed_out === true) {
      Object.assign(touch, { failed: true, timedOut: true });
      return;
    }
    if (result.errored) {
      // The older shell fails a timeout this way; anything else (a command it would not start) did not run.
      if (/timed out/i.test(result.text.slice(0, 300))) Object.assign(touch, { failed: true, timedOut: true });
      else touch.notRun = true;
      return;
    }
    if (code !== undefined) {
      runResult(touch, code === 0 && !result.isError ? keep(result.text) : `Exit code ${code}\n${keep(result.text)}`, code !== 0 || result.isError);
      if (code === 0 && result.isError) touch.exit = 0;
      return;
    }
    if ("stdout" in structured || "stderr" in structured) {
      // Goose's shell answered with no exit code: the process was killed.
      touch.resultUnknown = GOOSE_NO_EXIT;
      return;
    }
    if (result.isError) {
      // Declined by the person, or refused before it ran; or a result that states its code in the text.
      const text = result.text.trimStart();
      if (/^The user has declined/.test(text)) touch.notRun = true;
      else runResult(touch, keep(text), true);
      return;
    }
    // A success with only text: the older shell, which records no exit code.
    touch.resultUnknown = GOOSE_NO_EXIT;
  }
}

/** `adjust_base_dir_for_overlap`: when the end of the folder is the start of the file's path, the folder stops before it. */
function overlap(base: string, file: string): string {
  const b = path.resolve(base).split(/[\\/]+/);
  const f = file.split(/[\\/]+/);
  for (let k = Math.min(b.length, f.length); k >= 1; k--) {
    if (f.slice(0, k).every((part, i) => part === b[b.length - k + i])) return b.slice(0, b.length - k).join(path.sep) || path.sep;
  }
  return base;
}

// ---------------------------------------------------------------------------------------------
// Where the sessions are

/**
 * Goose's data folder: `$VIBE_ATLAS_GOOSE_DIR` (ours, for tests and unusual installs; also taken from this process's
 * environment when `env` does not name it, so a test run that sets it once never reads the real folder), else
 * `$GOOSE_PATH_ROOT/data` (absolute only, as Goose requires), else per system as its etcetera strategy does:
 * `%APPDATA%\Block\goose\data` on Windows, `$XDG_DATA_HOME/goose` or `~/.local/share/goose` elsewhere (macOS too).
 */
export function gooseDataDir(env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string {
  const ours = env.VIBE_ATLAS_GOOSE_DIR || process.env.VIBE_ATLAS_GOOSE_DIR;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  if (env.GOOSE_PATH_ROOT && p.isAbsolute(env.GOOSE_PATH_ROOT)) return p.join(env.GOOSE_PATH_ROOT, "data");
  const home = env.HOME || env.USERPROFILE || os.homedir();
  if (platform === "win32") return p.join(env.APPDATA || p.join(home, "AppData", "Roaming"), "Block", "goose", "data");
  const xdg = env.XDG_DATA_HOME && p.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : p.join(home, ".local", "share");
  return p.join(xdg, "goose");
}

/** Goose's sessions folder, and the database in it. */
export const gooseSessionsDir = (env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string => path.join(gooseDataDir(env, platform), "sessions");
export const gooseSessionsDb = (env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string => path.join(gooseSessionsDir(env, platform), "sessions.db");

const warned = new Set<string>();
function warnOnce(message: string): void {
  if (warned.has(message)) return;
  warned.add(message);
  process.stderr.write(`Vibe Atlas: ${message}\n`);
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** The `sessions` table's columns (older databases lack `session_type` and `parent_session_id`). */
async function columns(db: string, env: Record<string, string | undefined>): Promise<Set<string>> {
  const rows = await sqliteQuery(db, "SELECT name FROM pragma_table_info('sessions')", [], env).catch(() => [] as Row[]);
  return new Set(rows.map((r) => String(r.name)));
}

interface SessionRow {
  id: string;
  title?: string;
  titleKind?: "custom" | "ai";
  cwd: string;
  modified: number;
  created?: number;
}

const LAST = "(SELECT MAX(CASE WHEN m.created_timestamp > 10000000000 THEN m.created_timestamp / 1000 ELSE m.created_timestamp END) FROM messages m WHERE m.session_id = s.id)";

/** Every top-level session with a working folder and at least one message, newest first. Sub-agent sessions are read with their parent. */
async function sessionRows(db: string, env: Record<string, string | undefined>, limit?: number): Promise<SessionRow[]> {
  const cols = await columns(db, env);
  if (!cols.has("id") || !cols.has("working_dir")) return [];
  const where = ["s.working_dir IS NOT NULL", "s.working_dir != ''", "EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id)"];
  if (cols.has("parent_session_id")) where.push("s.parent_session_id IS NULL");
  if (cols.has("session_type")) where.push("s.session_type NOT IN ('sub_agent', 'hidden')");
  const pick = (name: string) => (cols.has(name) ? `s.${name}` : `NULL AS ${name}`);
  const sql = `SELECT s.id, ${pick("name")}, s.working_dir, ${pick("created_at")}, ${pick("updated_at")}, ${pick("user_set_name")}, ${LAST} AS last FROM sessions s WHERE ${where.join(" AND ")} ORDER BY ${cols.has("updated_at") ? "s.updated_at" : "s.id"} DESC${limit ? " LIMIT ?" : ""}`;
  const rows = await sqliteQuery(db, sql, limit ? [limit] : [], env);
  const out: SessionRow[] = [];
  for (const r of rows) {
    const id = str(r.id);
    const cwd = str(r.working_dir);
    if (!id || !cwd) continue;
    const modified = gooseTime(r.last) ?? gooseTime(r.updated_at) ?? gooseTime(r.created_at);
    if (modified === undefined) continue;
    const name = str(r.name);
    const title = name && !PLACEHOLDER_NAME.test(name.trim()) ? name.trim() : undefined;
    const created = gooseTime(r.created_at);
    out.push({ id, cwd, modified, ...(title ? { title, titleKind: r.user_set_name === 1 || r.user_set_name === "1" || r.user_set_name === true ? ("custom" as const) : ("ai" as const) } : {}), ...(created !== undefined ? { created } : {}) });
  }
  return out.sort((a, b) => b.modified - a.modified);
}

async function database(env: Record<string, string | undefined>): Promise<string | undefined> {
  const db = gooseSessionsDb(env);
  if (!(await fs.stat(db).catch(() => null))?.isFile()) return undefined;
  if (!(await sqliteReader(env))) {
    warnOnce(`Goose keeps its sessions in ${path.basename(db)} (SQLite); ${NO_SQLITE_READER}, so they are not listed.`);
    return undefined;
  }
  return db;
}

/** The first line of a file (up to 4 MB), or undefined. */
async function firstLine(file: string): Promise<string | undefined> {
  const handle = await fs.open(file, "r").catch(() => null);
  if (!handle) return undefined;
  try {
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const buffer = Buffer.alloc(65_536);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, total);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      const nl = chunk.indexOf(10);
      if (nl >= 0) {
        chunks.push(chunk.subarray(0, nl));
        break;
      }
      chunks.push(chunk);
      total += bytesRead;
      if (total > 4_000_000) return undefined;
    }
    return stripBom(Buffer.concat(chunks).toString("utf8")).replace(/\r$/, "");
  } finally {
    await handle.close();
  }
}

/** The metadata line of a legacy session file (before Goose 1.10.0), or undefined when the file is not one. */
async function legacyHeader(file: string): Promise<Record<string, unknown> | undefined> {
  const line = await firstLine(file);
  if (line === undefined) return undefined;
  try {
    const head = obj(JSON.parse(line));
    // Goose's metadata: `working_dir` and `message_count`, never a `type` (Claude Code's lines have one, Codex's and Cursor's a role).
    return "message_count" in head && typeof head.working_dir === "string" && !("type" in head) && !("role" in head) ? head : undefined;
  } catch {
    return undefined;
  }
}

/** Legacy `.jsonl` sessions (see the top of this file) for the folders, those the database does not already hold. */
async function legacySessions(dir: string, targets: readonly string[], known: ReadonlySet<string>): Promise<SessionFile[]> {
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const out: SessionFile[] = [];
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    const id = name.slice(0, -".jsonl".length);
    if (known.has(id)) continue;
    const file = path.join(dir, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    const head = await legacyHeader(file);
    const cwd = str(head?.working_dir);
    if (!cwd) continue;
    const real = path.resolve(cwd);
    if (targets.some((t) => samePath(real, t))) out.push({ id, file, modified: stat.mtimeMs, agent: "goose", cwd: real });
  }
  return out;
}

/** The ids the database holds (for the legacy files it imported). */
async function knownIds(db: string | undefined, env: Record<string, string | undefined>): Promise<Set<string>> {
  if (!db) return new Set();
  const rows = await sqliteQuery(db, "SELECT id FROM sessions", [], env).catch(() => [] as Row[]);
  return new Set(rows.map((r) => String(r.id)));
}

/**
 * The Goose sessions recorded for `dirs` (the folder as given and its real path), newest first: the sessions whose
 * working folder is one of them, from the database and from legacy `.jsonl` files it did not import.
 */
export async function findGooseSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const targets = [...new Set(dirs.map((d) => path.resolve(d)))];
  if (targets.length === 0) return [];
  const db = await database(env);
  const out: SessionFile[] = [];
  if (db) {
    for (const row of await sessionRows(db, env).catch(() => [] as SessionRow[])) {
      const cwd = path.resolve(row.cwd);
      if (targets.some((t) => samePath(cwd, t))) out.push({ id: row.id, file: db, modified: row.modified, agent: "goose", cwd });
    }
  }
  out.push(...(await legacySessions(gooseSessionsDir(env), targets, await knownIds(db, env))));
  return out.sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Goose sessions on this machine, newest first. */
export async function newestGooseFolders(env: Record<string, string | undefined> = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  const db = await database(env);
  if (!db) return [];
  const rows = await sessionRows(db, env, max).catch(() => [] as SessionRow[]);
  return rows.map((r) => ({ dir: path.resolve(r.cwd), modified: r.modified }));
}

/** Whether a file given by path is Goose's session database (named `sessions.db`, with SQLite's header) or a legacy session file. */
export async function isGooseSessionFile(file: string): Promise<boolean> {
  if (path.basename(file) === "sessions.db") {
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
  return file.endsWith(".jsonl") && (await legacyHeader(file)) !== undefined;
}

// ---------------------------------------------------------------------------------------------
// Reading one session

/** A message whose JSON is larger than this is not read (the sqlite3 command returns it whole). */
const MAX_CONTENT = 8_000_000;

async function messageRows(db: string, id: string, env: Record<string, string | undefined>): Promise<GooseMessage[]> {
  const rows = await sqliteQuery(db, `SELECT role, CASE WHEN length(content_json) <= ${MAX_CONTENT} THEN content_json END AS content_json, created_timestamp, metadata_json FROM messages WHERE session_id = ? ORDER BY created_timestamp, id`, [id], env);
  const out: GooseMessage[] = [];
  for (const r of rows) {
    const text = str(r.content_json);
    if (!text) continue;
    let content: unknown;
    try {
      content = JSON.parse(text);
    } catch {
      continue;
    }
    let metadata: unknown;
    try {
      metadata = typeof r.metadata_json === "string" ? JSON.parse(r.metadata_json) : undefined;
    } catch {
      metadata = undefined;
    }
    out.push({ role: String(r.role), created: r.created_timestamp, content, metadata });
  }
  return out;
}

/** A legacy session file: the metadata line, then a message a line (`metadata` optional). */
async function legacyMessages(file: string): Promise<{ head: Record<string, unknown>; messages: GooseMessage[] }> {
  const text = stripBom(await fs.readFile(file, "utf8"));
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  let head: Record<string, unknown> = {};
  const messages: GooseMessage[] = [];
  for (const [i, line] of lines.entries()) {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    const o = obj(value);
    if (i === 0) head = o;
    else if (typeof o.role === "string" && Array.isArray(o.content)) messages.push({ role: o.role, created: o.created, content: o.content, metadata: o.metadata });
  }
  return { head, messages };
}

/** Reads one session (and, at any depth, its sub-agents' sessions). `session.file` is the database or the legacy file; a session that is not in the database stands for the newest one (a `sessions.db` given by path). */
export async function loadGooseSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, env: Record<string, string | undefined> = process.env): Promise<ParsedSession> {
  const file = session.file;
  const empty = (): ParsedSession => ({ id: session.id, agent: "goose", cwd: session.cwd ?? fallbackCwd, toolCalls: 0, subagents: 0, touches: [], ...(session.modified > 0 ? { end: session.modified } : {}) });
  if (file.endsWith(".jsonl")) {
    const { head, messages } = await legacyMessages(file).catch(() => ({ head: {} as Record<string, unknown>, messages: [] as GooseMessage[] }));
    const cwd = str(head.working_dir) ? path.resolve(head.working_dir as string) : (session.cwd ?? fallbackCwd);
    const parser = new GooseConversation(cwd, undefined, meta);
    parser.session.id = session.id;
    parser.messages(messages);
    const name = str(head.name) ?? str(head.description);
    if (meta && name && !PLACEHOLDER_NAME.test(name.trim())) {
      meta.title = name.trim();
      meta.titleKind = head.user_set_name === true ? "custom" : "ai";
    }
    if (parser.session.end === undefined && session.modified > 0) parser.session.end = session.modified;
    return parser.session;
  }
  if (!(await sqliteReader(env))) {
    warnOnce(`Goose keeps its sessions in ${path.basename(file)} (SQLite); ${NO_SQLITE_READER}.`);
    return empty();
  }
  const cols = await columns(file, env);
  const fetchRow = async (id: string): Promise<Row | undefined> => {
    const pick = (name: string) => (cols.has(name) ? name : `NULL AS ${name}`);
    return (await sqliteQuery(file, `SELECT id, ${pick("name")}, working_dir, ${pick("created_at")}, ${pick("updated_at")}, ${pick("user_set_name")} FROM sessions WHERE id = ?`, [id], env).catch(() => [] as Row[]))[0];
  };
  let id = session.id;
  let row = await fetchRow(id);
  if (!row) {
    const newest = (await sessionRows(file, env, 1).catch(() => [] as SessionRow[]))[0];
    if (newest) {
      id = newest.id;
      row = await fetchRow(id);
    }
  }
  if (!row) return empty();
  const cwd = str(row.working_dir) ? path.resolve(row.working_dir as string) : (session.cwd ?? fallbackCwd);
  const parser = new GooseConversation(cwd, undefined, meta);
  const parsed = parser.session;
  parsed.id = id;
  parser.messages(await messageRows(file, id, env).catch(() => [] as GooseMessage[]));
  const created = gooseTime(row.created_at);
  if (created !== undefined && parsed.start === undefined) parsed.start = created;
  if (parsed.end === undefined) parsed.end = gooseTime(row.updated_at) ?? (session.modified > 0 ? session.modified : undefined);
  const name = str(row.name);
  if (meta && name && !PLACEHOLDER_NAME.test(name.trim())) {
    meta.title = name.trim();
    meta.titleKind = row.user_set_name === 1 || row.user_set_name === "1" || row.user_set_name === true ? "custom" : "ai";
  }
  if (cols.has("parent_session_id")) {
    const kids = await sqliteQuery(file, "WITH RECURSIVE kids(id) AS (SELECT id FROM sessions WHERE parent_session_id = ? UNION SELECT s.id FROM sessions s JOIN kids k ON s.parent_session_id = k.id) SELECT id FROM kids ORDER BY id LIMIT 500", [id], env).catch(() => [] as Row[]);
    for (const kid of kids) {
      const messages = await messageRows(file, String(kid.id), env).catch(() => [] as GooseMessage[]);
      if (messages.length === 0) continue;
      const before = parsed.toolCalls;
      // A sub-agent's prompt and title are not the session's: no meta from them.
      const start = parsed.start;
      const first = parsed.firstPrompt;
      new GooseConversation(cwd, parsed).messages(messages);
      // Its first message is the parent's instruction, not the person's: keep the person's times.
      if (start !== undefined) parsed.start = start;
      if (first !== undefined) parsed.firstPrompt = first;
      if (parsed.toolCalls > before) parsed.subagents++;
    }
    // Sub-agents ran inside the parent's span: keep the touches in time order (those with no time stay in place).
    if (parsed.touches.every((t) => t.at !== undefined)) parsed.touches.sort((a, b) => a.at! - b.at!);
  }
  return parsed;
}
