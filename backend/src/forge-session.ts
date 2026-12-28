/**
 * Forge sessions for `recap`: what a session of Forge (tailcallhq/forgecode, formerly antinomyhq/forge, the Rust
 * pair programmer) touched, read from the SQLite database Forge keeps under its base folder.
 *
 * Forge does not document this database; this follows its public source at tag v2.14.0 (commit
 * 6ab58df3d8f11ce52c8d182359f4c76e74f29c0f, 2026-10-01, the newest release on 2026-12-22). Forge was not installed
 * or run; the fixtures are written by hand from these types.
 *
 * - Where (`crates/forge_config/src/reader.rs` `ConfigReader::resolve_base_path`): `$FORGE_CONFIG` when set, else
 *   `~/forge` when that path exists (the older folder), else `~/.forge`. One database for every project:
 *   `<base>/.forge.db` (`crates/forge_domain/src/env.rs` `database_path`).
 * - Table (`crates/forge_repo/src/database/migrations/*.sql`): `conversations (conversation_id TEXT PRIMARY KEY,
 *   title TEXT, workspace_id BIGINT NOT NULL, context TEXT, created_at TIMESTAMP NOT NULL, updated_at TIMESTAMP,
 *   metrics TEXT)`. Older databases lack `metrics` (added 2025-10-16); columns are probed. Times are SQLite's
 *   `YYYY-MM-DD HH:MM:SS` in UTC. `workspace_id` is a hash of the folder with no table mapping it back (the
 *   `workspace` table was for the index server and dropped in 2026-02); the folder a conversation ran in is the
 *   `<current_working_directory>` Forge writes into its system information prompt (`templates/forge-partial-system-info.md`).
 * - `context` (`crates/forge_repo/src/conversation/conversation_record.rs`, `ContextRecord`): JSON
 *   `{ conversation_id?, initiator?, messages: [...] }`. Each message is `{ message: { text | tool | image }, usage? }`;
 *   older rows store the variant directly (`{ text: ... }`). `text`: `{ role: "System" | "User" | "Assistant",
 *   content, tool_calls?: [{ name, call_id?, arguments }], droppable? }`. `tool`: `{ name, call_id?, output: {
 *   is_error, values } }`, a value `{ text }` (older: `{ markdown }`, `{ fileDiff }`, `{ pair: [first, second] }`), a
 *   sub-agent's result `{ aI: { value, conversationId } }`. A sub-agent (`task` tool or a dynamic agent tool,
 *   `crates/forge_app/src/agent_executor.rs`) is its own row, its `initiator` "agent", named by that `conversationId`;
 *   it is not listed and its calls are read with the parent.
 * - Tools (`crates/forge_domain/src/tools/catalog.rs`; names snake_case; a relative path is joined to the session's
 *   folder, `crates/forge_app/src/tool_executor.rs` `normalize_path`): `write { file_path|path, content, overwrite? }`,
 *   `patch { file_path|path, old_string|search, new_string|content, replace_all? }`, `multi_patch { file_path, edits:
 *   [{ old_string, new_string }] }`, `remove { path }` (deletes), `undo { path }` (reverts to its snapshot), `read
 *   { file_path|path, range?, show_line_numbers? }`, `fs_search { pattern, path?, ... }`, `sem_search { queries }`,
 *   `shell { command, cwd?, ... }`, `plan`, `skill`, `todo_write`, `todo_read`, `fetch`, `followup`, `task`.
 * - Tool output text (`crates/forge_app/src/operation.rs` `into_tool_output`; ANSI stripped): `write` gives
 *   `<file_created ...>` or `<file_overwritten ...><file_diff><![CDATA[...]]></file_diff></file_overwritten>`;
 *   `patch` and `multi_patch` give `<file_diff ...><![CDATA[...]]></file_diff>` with Forge's diff lines (`old new |+line`,
 *   `old new |-line`, `old new | line`: the sign after the first `|`); `undo` gives `<file_undo status="restored|created|removed|no_changes">`;
 *   `remove` gives `<file_removed .../>`; `shell` gives `<shell_output exit_code="N"><stdout>...</stdout><stderr>...</stderr></shell_output>`
 *   (`exit_code` is absent when the process ended by a signal: `status.code()` is `None`). A tool that failed
 *   (validation, read-before-edit, a timeout) is `is_error` with `<tool_call_error><cause>...</cause>`; a permission
 *   refusal is NOT an error: the output is `<permission_denied>` (`crates/forge_app/src/tool_registry.rs`).
 * - The conversation record keeps no time for each message: only when it was created and last updated. The touches
 *   carry order-only times from the created time (`untimed`, like Continue's and Zed's).
 *
 * Reading: SQLite through the same dependency-free reader as Goose's, OpenCode's and Crush's (`sqlite-read.ts`).
 * Parsing is pure ({@link ForgeConversation}); the disk is touched only by {@link forgeBaseDir}, {@link findForgeSessions},
 * {@link newestForgeFolders}, {@link isForgeDatabase} and {@link loadForgeSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { testSignals } from "./session-checks.ts";
import { runResult, textDiffCounts, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";
import { NO_SQLITE_READER, sqliteQuery, sqliteReader, type Row } from "./sqlite-read.ts";

/** Why a command's outcome is unknown when its call has no result. */
export const FORGE_NO_RESULT = "Forge's record has the call but no result (the session stopped while it ran)";
/** Why a command's outcome is unknown when Forge kept no exit code: the process ended by a signal. */
export const FORGE_NO_EXIT = "Forge's shell record has no exit code (the process was killed by a signal)";
/** Why a Forge session has no replay: its conversation record times only its creation and last update. */
export const FORGE_UNTIMED = "Forge's conversation record keeps no time for each step (only when the conversation was created and last updated), so its edits have no times to replay.";

export const FORGE_DB = ".forge.db";

type Env = Record<string, string | undefined>;

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/** A string's lines, without the empty tail after a final newline. */
const split = (value: unknown): string[] => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

const unescapeXml = (text: string): string => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");

/** A SQLite timestamp (`YYYY-MM-DD HH:MM:SS`, UTC), an ISO timestamp or Unix seconds/milliseconds, as milliseconds. */
export function forgeTime(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return validTime(value > 10_000_000_000 ? value : value * 1000);
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (text === "") return undefined;
  if (/^\d+(\.\d+)?$/.test(text)) return forgeTime(Number(text));
  // Diesel writes a UTC NaiveDateTime as `YYYY-MM-DD HH:MM:SS` with no zone; SQLite's CURRENT_TIMESTAMP the same.
  const naive = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/.exec(text);
  const ms = Date.parse(naive ? `${naive[1]}T${naive[2]}Z` : text);
  return Number.isFinite(ms) && ms > 0 ? validTime(ms) : undefined;
}

/** Keeps the start and the end of a long output: a test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

// ---------------------------------------------------------------------------------------------
// Reading Forge's tool output text

/** Lines a Forge diff text added and removed: `{old index} {new index} |{sign}{content}`, the sign after the first `|`. */
export function forgeDiffLines(diff: string): { added: string[]; removed: string[] } {
  const added: string[] = [];
  const removed: string[] = [];
  for (const raw of diff.replace(/\r\n/g, "\n").split("\n")) {
    const bar = raw.indexOf("|");
    if (bar < 0) continue;
    const sign = raw[bar + 1];
    if (sign !== "+" && sign !== "-") continue;
    const content = raw.slice(bar + 2);
    if (sign === "+") added.push(content);
    else removed.push(content);
  }
  return { added, removed };
}

/** The text of the first CDATA block, when the result has one. */
function firstCdata(text: string): string | undefined {
  return /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(text)?.[1];
}

/** A shell result's exit code (absent when the process ended by a signal) and its stdout and stderr. */
export function forgeShellOutput(text: string): { exit?: number; output: string } {
  const code = /<shell_output\b[^>]*\bexit_code="(-?\d+)"/.exec(text);
  const stream = (tag: string): string =>
    [...text.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "g"))]
      .flatMap((m) => [...m[1]!.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map((c) => c[1]!))
      .join("\n");
  const output = [stream("stdout"), stream("stderr")].filter((s) => s !== "").join("\n");
  return { ...(code ? { exit: Number(code[1]) } : {}), output };
}

/** One value of a tool's `output.values`: its text, and the conversation a sub-agent result names. */
export function forgeToolValue(value: unknown): { text?: string; child?: string } | undefined {
  if (typeof value === "string") return value === "empty" ? {} : { text: value };
  const v = obj(value);
  if (typeof v.text === "string") return { text: v.text };
  // Older rows stored these variants (removed from Forge's types, still read).
  if (typeof v.markdown === "string") return { text: v.markdown };
  if (v.fileDiff !== undefined) return { text: `[File diff: ${str(obj(v.fileDiff).path) ?? ""}]` };
  if (Array.isArray(v.pair) && v.pair.length > 0) return forgeToolValue(v.pair[0]);
  for (const key of ["aI", "AI", "ai", "a_i"]) {
    if (v[key] !== undefined) {
      const ai = obj(v[key]);
      const child = str(ai.conversationId) ?? str(ai.conversation_id);
      return { ...(typeof ai.value === "string" ? { text: ai.value } : {}), ...(child ? { child } : {}) };
    }
  }
  return undefined;
}

function toolOutput(out: unknown): { isError: boolean; text: string; children: string[] } {
  const o = obj(out);
  const texts: string[] = [];
  const children: string[] = [];
  for (const value of arr(o.values)) {
    const v = forgeToolValue(value);
    if (!v) continue;
    if (v.text) texts.push(v.text);
    if (v.child) children.push(v.child);
  }
  return { isError: o.is_error === true, text: texts.join("\n"), children };
}

const PERMISSION = /^\s*<permission_denied\b/;

function toolArgs(value: unknown): Record<string, unknown> {
  const parsed = parseJson(value);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
}

// ---------------------------------------------------------------------------------------------
// Reading one conversation

interface Result {
  text: string;
  isError: boolean;
}

interface Call {
  /** '' for the session itself, else a sub-agent's conversation id. */
  scope: string;
  id: string;
  name: string;
  input: Record<string, unknown>;
  result?: Result;
}

/** Each `<system_date>…</system_date>` tag and the whitespace around it, removed in one pass (the `\s*` before the tag backtracked through a long blank run from every position). */
function stripSystemDates(text: string): string {
  if (text.indexOf("<system_date>") < 0) return text;
  const tag = /<system_date>[^<]*<\/system_date>/g;
  let out = "";
  let from = 0;
  for (let m = tag.exec(text); m; m = tag.exec(text)) {
    let start = m.index;
    while (start > from && /\s/.test(text[start - 1]!)) start--;
    let end = m.index + m[0].length;
    while (end < text.length && /\s/.test(text[end]!)) end++;
    out += text.slice(from, start);
    from = end;
    tag.lastIndex = end;
  }
  return out + text.slice(from);
}

/** A Forge prompt: the person's words inside Forge's `<task>` wrapper (else the message as written). */
export function forgePrompt(content: string): string | undefined {
  const task = /<task>([\s\S]*?)<\/task>/.exec(content);
  const text = stripSystemDates(task ? task[1]! : content).trim();
  if (text === "") return undefined;
  if (/^<(?:file_content|file_operation|system_information|file\b|todos|environment_details|command)\b/i.test(text)) return undefined;
  return text;
}

const EDIT_TOOLS = new Set(["write", "patch", "multi_patch", "remove", "undo"]);
const PLACEHOLDER_TITLE = /^(untitled|untitled conversation|new conversation|new session|generate a title)?$/i;

/**
 * One Forge conversation's messages ({@link messages}), then {@link finish}. A sub-agent's messages go through
 * {@link messages} too, with its conversation id as `scope`: its calls count with the session's.
 */
export class ForgeConversation {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly byId = new Map<string, Call>();
  private readonly waiting = new Map<string, Call[]>();
  private readonly found = new Set<string>();
  private readonly scopesWithCalls = new Set<string>();
  private readonly base?: number;
  private tick: number;

  /**
   * @param cwd - the folder the conversation ran in (its system information prompt)
   * @param start - when the conversation was created, which the untimed touches count up from
   */
  constructor(
    readonly cwd: string,
    start?: number,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.session = into ?? { id: "", agent: "forge", cwd, toolCalls: 0, subagents: 0, touches: [], untimed: FORGE_UNTIMED };
    this.session.agent = "forge";
    this.session.cwd ??= cwd;
    this.base = start;
    this.tick = into ? into.touches.length : 0;
    if (into === undefined && start !== undefined) {
      this.session.start = start;
      // Forge ran from its start; the person's first message is not timed.
      this.session.firstPrompt = start;
    }
  }

  /** The sub-agent conversations named by results so far. */
  children(): string[] {
    return [...this.found];
  }

  /** The messages of one context (`ContextRecord.messages`), in order; `scope` names a sub-agent's. */
  messages(list: unknown, scope = ""): void {
    for (const raw of arr(list)) {
      const entry = obj(raw);
      const inner = entry.message && typeof entry.message === "object" && !Array.isArray(entry.message) ? obj(entry.message) : entry;
      if (inner.text !== undefined && inner.text !== null) this.textEntry(obj(inner.text), scope);
      else if (inner.tool !== undefined && inner.tool !== null) this.toolEntry(obj(inner.tool), scope);
    }
  }

  private textEntry(text: Record<string, unknown>, scope: string): void {
    const role = (str(text.role) ?? "").toLowerCase();
    if (role === "user" && scope === "" && text.droppable !== true && typeof text.content === "string") {
      const prompt = forgePrompt(text.content);
      if (prompt !== undefined && this.meta?.wantPrompt && this.meta.prompt === undefined && !prompt.startsWith("/")) this.meta.prompt = prompt;
    }
    for (const raw of arr(text.tool_calls)) {
      const tc = obj(raw);
      const name = str(tc.name);
      if (!name) continue;
      const id = str(tc.call_id) ?? "";
      const call: Call = { scope, id, name, input: toolArgs(tc.arguments) };
      this.calls.push(call);
      if (id) this.byId.set(`${scope}:${id}`, call);
      else {
        const list = this.waiting.get(`${scope}:${name}`) ?? [];
        list.push(call);
        this.waiting.set(`${scope}:${name}`, list);
      }
      if (scope !== "") this.scopesWithCalls.add(scope);
    }
  }

  private toolEntry(tool: Record<string, unknown>, scope: string): void {
    const name = str(tool.name) ?? "";
    const id = str(tool.call_id) ?? "";
    const out = toolOutput(tool.output);
    for (const child of out.children) this.found.add(child);
    let call = id ? this.byId.get(`${scope}:${id}`) : undefined;
    if (!call && name) {
      const list = this.waiting.get(`${scope}:${name}`);
      call = list?.shift();
    }
    if (!call && name) {
      // A result whose call_id is missing: attach to the latest call of that name in the same scope with no result.
      const same = [...this.calls].reverse().find((c) => c.scope === scope && c.name === name && !c.result);
      call = same;
    }
    if (!call) return;
    call.result = { text: out.text, isError: out.isError };
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const c of this.calls) {
      this.session.toolCalls++;
      const touch = this.touch(c);
      if (!touch) continue;
      if (this.base !== undefined) touch.at = this.base + this.tick++;
      this.session.touches.push(touch);
    }
    this.session.subagents += this.scopesWithCalls.size;
    this.calls.length = 0;
    this.byId.clear();
    this.waiting.clear();
    this.scopesWithCalls.clear();
    return this.session;
  }

  private resolve(given: string): string {
    if (given === "~" || given.startsWith("~/") || given.startsWith("~\\")) return path.join(os.homedir(), given.slice(2));
    return path.resolve(this.cwd, given);
  }

  private touch(c: Call): Touch | undefined {
    const name = c.name.toLowerCase();
    if (name === "shell") return this.run(c);
    const r = c.result;
    const denied = r !== undefined && !r.isError && PERMISSION.test(r.text);
    const flags: { failed?: true } = !r || r.isError || denied ? { failed: true } : {};
    if (EDIT_TOOLS.has(name)) {
      const given = str(c.input.file_path) ?? str(c.input.path);
      if (!given) return undefined;
      return { ...this.edit(c, name), ...flags, paths: [this.resolve(given)] };
    }
    if (name === "read") {
      const given = str(c.input.file_path) ?? str(c.input.path);
      return given ? { tool: name, kind: "read", paths: [this.resolve(given)], ...flags } : undefined;
    }
    if (name === "fs_search" || name === "sem_search") {
      const given = name === "fs_search" ? str(c.input.path) : undefined;
      return { tool: name, kind: "search", paths: [given ? this.resolve(given) : this.cwd] };
    }
    return undefined;
  }

  /** An edit's line counts: Forge's own diff in the result when it is there, else from the call; signals from the lines. */
  private edit(c: Call, name: string): Touch {
    const { input } = c;
    const r = c.result;
    const ok = r !== undefined && !r.isError && !PERMISSION.test(r.text);
    const touch: Touch = { tool: name, kind: "edit", paths: [] };
    let added: string[] = [];
    let removed: string[] = [];
    let counts = { added: 0, removed: 0 };
    if (name === "write") {
      const content = typeof input.content === "string" ? input.content : "";
      if (ok && /<file_created\b/.test(r!.text)) {
        added = split(content);
        touch.created = true;
      } else if (ok && /<file_overwritten\b/.test(r!.text)) {
        const diff = firstCdata(r!.text) ?? "";
        const lines = forgeDiffLines(diff);
        added = lines.added;
        removed = lines.removed;
      } else {
        added = split(content);
      }
      counts = { added: added.length, removed: removed.length };
    } else if (name === "patch") {
      const before = typeof input.old_string === "string" ? input.old_string : typeof input.search === "string" ? input.search : "";
      const after = typeof input.new_string === "string" ? input.new_string : typeof input.content === "string" ? input.content : "";
      counts = textDiffCounts(before, after);
      added = split(after);
      removed = split(before);
      const diff = ok ? firstCdata(r!.text) : undefined;
      if (diff !== undefined) {
        const lines = forgeDiffLines(diff);
        if (lines.added.length > 0 || lines.removed.length > 0 || /no changes applied/i.test(diff)) {
          added = lines.added;
          removed = lines.removed;
          counts = { added: added.length, removed: removed.length };
        }
      }
    } else if (name === "multi_patch") {
      for (const raw of arr(input.edits)) {
        const e = obj(raw);
        const before = typeof e.old_string === "string" ? e.old_string : "";
        const after = typeof e.new_string === "string" ? e.new_string : "";
        const counts2 = textDiffCounts(before, after);
        counts.added += counts2.added;
        counts.removed += counts2.removed;
        added.push(...split(after));
        removed.push(...split(before));
      }
      const diff = ok ? firstCdata(r!.text) : undefined;
      if (diff !== undefined) {
        const lines = forgeDiffLines(diff);
        if (lines.added.length > 0 || lines.removed.length > 0 || /no changes applied/i.test(diff)) {
          added = lines.added;
          removed = lines.removed;
          counts = { added: added.length, removed: removed.length };
        }
      }
    } else if (name === "remove") {
      touch.deleted = true;
    } else if (name === "undo") {
      if (ok) {
        const status = /<file_undo\b[^>]*\bstatus="([^"]+)"/.exec(r!.text)?.[1];
        const body = /<file_undo\b[^>]*>([\s\S]*?)<\/file_undo>/.exec(r!.text)?.[1] ?? "";
        const text = firstCdata(body) ?? body;
        if (status === "created") {
          touch.created = true;
          added = split(text);
          counts = { added: added.length, removed: 0 };
        } else if (status === "removed") {
          touch.deleted = true;
          removed = split(text);
          counts = { added: 0, removed: removed.length };
        } else if (status === "restored") {
          const lines = forgeDiffLines(text);
          added = lines.added;
          removed = lines.removed;
          counts = { added: added.length, removed: removed.length };
        }
      }
    }
    Object.assign(touch, counts);
    setSignals(touch, added, removed);
    return touch;
  }

  /** How a `shell` call ended (see the top of this file). */
  private run(c: Call): Touch | undefined {
    const command = str(c.input.command);
    if (!command) return undefined;
    const touch: Touch = { tool: "shell", kind: "run", paths: [], command };
    const r = c.result;
    if (!r) {
      touch.resultUnknown = FORGE_NO_RESULT;
      return touch;
    }
    if (r.isError) {
      // An error result is the tool failing before the command ran (arguments that did not parse, spawn failure), or
      // Forge's timeout after it started.
      if (/timed out after \d+ minutes?/i.test(r.text)) touch.timedOut = true;
      else touch.notRun = true;
      return touch;
    }
    if (PERMISSION.test(r.text)) {
      touch.notRun = true;
      return touch;
    }
    const shell = forgeShellOutput(r.text);
    if (shell.exit === undefined) {
      touch.resultUnknown = FORGE_NO_EXIT;
      return touch;
    }
    const output = keep(shell.output);
    if (shell.exit === 0) {
      runResult(touch, output, false);
    } else {
      runResult(touch, `Exit code ${shell.exit}\n${output}`, true);
      touch.exit = shell.exit;
    }
    return touch;
  }
}

// ---------------------------------------------------------------------------------------------
// Where the database is

const homeOf = (env: Env): string => env.HOME || env.USERPROFILE || os.homedir();

/**
 * Forge's base folder (`ConfigReader::resolve_base_path`): `$VIBE_ATLAS_FORGE_DIR` (ours, for tests and unusual installs;
 * also taken from this process's environment when `env` does not name it, so a test run that sets it once never reads
 * the real folder), else `$FORGE_CONFIG`, else `~/forge` when that path exists (the older folder), else `~/.forge`.
 */
export async function forgeBaseDir(
  env: Env = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (dir: string) => boolean | Promise<boolean> = (dir) => fs.stat(dir).then(() => true, () => false),
): Promise<string> {
  const ours = env.VIBE_ATLAS_FORGE_DIR || process.env.VIBE_ATLAS_FORGE_DIR;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  if (env.FORGE_CONFIG) return env.FORGE_CONFIG;
  const home = homeOf(env);
  const legacy = p.join(home, "forge");
  if (await exists(legacy)) return legacy;
  return p.join(home, ".forge");
}

const warned = new Set<string>();
function warnOnce(message: string): void {
  if (warned.has(message)) return;
  warned.add(message);
  process.stderr.write(`Vibe Atlas: ${message}\n`);
}

/** Column names of a table, empty when it is missing. */
async function columns(db: string, table: string, env: Env): Promise<Set<string>> {
  const rows = await sqliteQuery(db, `SELECT name FROM pragma_table_info('${table}')`, [], env).catch(() => [] as Row[]);
  return new Set(rows.map((r) => String(r.name)));
}

/** A conversation's `context` JSON larger than this is not read (the sqlite3 command returns it whole). */
const MAX_CONTEXT = 16_000_000;

interface ForgeRow {
  id: string;
  title?: string;
  created?: number;
  updated?: number;
  modified: number;
  cwd?: string;
  initiator?: string;
  messages: unknown[];
  children: string[];
}

/** The messages of a `context` JSON, the folder its system prompt names, and the sub-agent conversations its results name. */
function contextInfo(raw: unknown): { messages: unknown[]; cwd?: string; initiator?: string; children: string[] } | undefined {
  const parsed = typeof raw === "string" ? parseJson(raw) : raw;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const record = obj(parsed);
  const messages = arr(record.messages);
  const children: string[] = [];
  let cwd: string | undefined;
  for (const entry of messages) {
    const e = obj(entry);
    const inner = e.message && typeof e.message === "object" && !Array.isArray(e.message) ? obj(e.message) : e;
    if (inner.text !== undefined && inner.text !== null) {
      const text = obj(inner.text);
      if (!cwd && typeof text.content === "string") {
        const m = /<current_working_directory>([^<]*)<\/current_working_directory>/.exec(text.content);
        const found = m ? unescapeXml(m[1]!).trim() : "";
        if (found !== "") cwd = found;
      }
      continue;
    }
    if (inner.tool !== undefined && inner.tool !== null) {
      for (const child of toolOutput(obj(inner.tool).output).children) children.push(child);
    }
  }
  const initiator = str(record.initiator);
  return { messages, ...(cwd ? { cwd } : {}), ...(initiator ? { initiator } : {}), children: [...new Set(children)] };
}

function toRow(raw: Row): ForgeRow | undefined {
  const id = str(raw.conversation_id);
  if (!id) return undefined;
  const info = contextInfo(raw.context);
  if (!info) return undefined;
  const created = forgeTime(raw.created_at);
  const updated = forgeTime(raw.updated_at);
  const times = [updated, created].filter((t): t is number => t !== undefined);
  const modified = times.length > 0 ? Math.max(...times) : 0;
  const title = str(raw.title)?.trim();
  return {
    id,
    ...(title && !PLACEHOLDER_TITLE.test(title) ? { title } : {}),
    ...(created !== undefined ? { created } : {}),
    ...(updated !== undefined ? { updated } : {}),
    modified,
    ...(info.cwd ? { cwd: info.cwd } : {}),
    ...(info.initiator ? { initiator: info.initiator } : {}),
    messages: info.messages,
    children: info.children,
  };
}

async function selectSql(db: string, cols: Set<string>, where: string, params: string[], env: Env): Promise<ForgeRow[]> {
  if (!cols.has("conversation_id")) return [];
  const pick = (name: string) => (cols.has(name) ? name : `NULL AS ${name}`);
  const sql = `SELECT conversation_id, ${pick("title")}, ${pick("created_at")}, ${pick("updated_at")}, CASE WHEN length(context) <= ${MAX_CONTEXT} THEN context END AS context FROM conversations WHERE ${where}`;
  const rows = await sqliteQuery(db, sql, params, env).catch(() => [] as Row[]);
  const out: ForgeRow[] = [];
  for (const r of rows) {
    if (r.context === null || r.context === undefined) continue;
    const row = toRow(r);
    if (row) out.push(row);
  }
  return out;
}

async function fetchRow(db: string, cols: Set<string>, id: string, env: Env): Promise<ForgeRow | undefined> {
  return (await selectSql(db, cols, "conversation_id = ?", [id], env))[0];
}

async function readRows(db: string, cols: Set<string>, env: Env): Promise<ForgeRow[]> {
  return selectSql(db, cols, "context IS NOT NULL", [], env);
}

/** The conversations started by a person: not a sub-agent's (named by a parent's result, or `initiator: "agent"`) and not empty. */
function topLevel(rows: readonly ForgeRow[]): ForgeRow[] {
  const children = new Set<string>();
  for (const row of rows) for (const child of row.children) children.add(child);
  return rows.filter((r) => !children.has(r.id) && r.initiator !== "agent" && r.messages.length > 0).sort((a, b) => b.modified - a.modified);
}

/** `<base>/.forge.db` when it is a file this process can read. */
async function database(env: Env): Promise<string | undefined> {
  const db = path.join(await forgeBaseDir(env), FORGE_DB);
  if (!(await fs.stat(db).catch(() => null))?.isFile()) return undefined;
  if (!(await sqliteReader(env))) {
    warnOnce(`Forge keeps its sessions in ${FORGE_DB} (SQLite); ${NO_SQLITE_READER}, so they are not listed.`);
    return undefined;
  }
  return db;
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * The Forge sessions recorded for `dirs` (the folder as given and its real path), newest first: one database holds
 * every project's conversations, and each is listed for the folder its system prompt names.
 */
export async function findForgeSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const db = await database(env);
  if (!db) return [];
  const cols = await columns(db, "conversations", env);
  const rows = topLevel(await readRows(db, cols, env));
  const wanted = [...new Set(dirs.map((d) => path.resolve(d)))];
  const made: SessionFile[] = [];
  for (const row of rows) {
    if (!row.cwd) continue;
    const cwd = path.resolve(row.cwd);
    if (!wanted.some((d) => samePath(d, cwd))) continue;
    made.push({ id: row.id, file: db, modified: row.modified, agent: "forge", cwd });
  }
  return made.sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Forge sessions on this machine (from the one database), newest first. */
export async function newestForgeFolders(env: Env = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  const db = await database(env);
  if (!db) return [];
  const cols = await columns(db, "conversations", env);
  const best = new Map<string, { dir: string; modified: number }>();
  for (const row of topLevel(await readRows(db, cols, env))) {
    if (!row.cwd) continue;
    const dir = path.resolve(row.cwd);
    const key = process.platform === "win32" ? dir.toLowerCase() : dir;
    const prior = best.get(key);
    if (!prior) best.set(key, { dir, modified: row.modified });
    else if (prior.modified < row.modified) prior.modified = row.modified;
  }
  return [...best.values()].sort((a, b) => b.modified - a.modified).slice(0, max);
}

/** Whether a file given by path is Forge's database: named `.forge.db`, with SQLite's header. */
export async function isForgeDatabase(file: string): Promise<boolean> {
  if (path.basename(file) !== FORGE_DB) return false;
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
 * Reads one conversation and, at any depth, its sub-agents' conversations. `session.file` is the database; an id not
 * in it stands for its newest conversation (a `.forge.db` given by path).
 */
export async function loadForgeSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, env: Env = process.env): Promise<ParsedSession> {
  const db = session.file;
  const empty = (): ParsedSession => ({ id: session.id, agent: "forge", cwd: session.cwd ?? fallbackCwd, toolCalls: 0, subagents: 0, touches: [], untimed: FORGE_UNTIMED, ...(session.modified > 0 ? { end: session.modified } : {}) });
  if (!(await sqliteReader(env))) {
    warnOnce(`Forge keeps its sessions in ${FORGE_DB} (SQLite); ${NO_SQLITE_READER}.`);
    return empty();
  }
  const cols = await columns(db, "conversations", env);
  let root = await fetchRow(db, cols, session.id, env);
  let everything: ForgeRow[] | undefined;
  if (!root) {
    everything = await readRows(db, cols, env);
    root = topLevel(everything)[0];
  }
  if (!root) return empty();
  const cwd = root.cwd ?? session.cwd ?? fallbackCwd;
  const parser = new ForgeConversation(cwd, root.created, undefined, meta);
  const parsed = parser.session;
  parsed.id = root.id;
  parser.messages(root.messages, "");
  const seen = new Set<string>([root.id]);
  let frontier = parser.children();
  const known = new Map<string, ForgeRow | undefined>();
  if (everything) for (const r of everything) known.set(r.id, r);
  while (frontier.length > 0 && seen.size < 500) {
    const batch = frontier.splice(0);
    for (const childId of batch) {
      if (seen.has(childId)) continue;
      seen.add(childId);
      const child = known.has(childId) ? known.get(childId) : await fetchRow(db, cols, childId, env);
      if (!child) continue;
      parser.messages(child.messages, childId);
      for (const grandchild of parser.children()) if (!seen.has(grandchild)) frontier.push(grandchild);
    }
  }
  parser.finish();
  if (root.created !== undefined && (parsed.start === undefined || root.created < parsed.start)) parsed.start = root.created;
  const end = root.updated ?? root.created ?? (session.modified > 0 ? session.modified : undefined);
  if (end !== undefined) parsed.end = parsed.end === undefined ? end : Math.max(parsed.end, end);
  if (meta && root.title) {
    meta.title = root.title;
    meta.titleKind = "ai";
  }
  return parsed;
}
