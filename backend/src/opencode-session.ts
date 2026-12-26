/**
 * OpenCode sessions for `recap`: what an OpenCode session touched, read from OpenCode's own store.
 *
 * The format is not documented; this follows OpenCode's source (github.com/anomalyco/opencode,
 * formerly sst/opencode), read at these tags:
 *
 * - v1.1.65 (34ebe81): `packages/opencode/src/storage/storage.ts`, `global/index.ts`,
 *   `session/index.ts`, `session/message-v2.ts`, `tool/{bash,edit,write,multiedit,apply_patch,read}.ts`;
 * - v1.2.0 (ffc000d): `packages/opencode/src/storage/{db,json-migration}.ts`, `session/session.sql.ts`,
 *   `project/project.sql.ts`; v1.19.6 (f4e363c): `packages/core/src/session/sql.ts`;
 * - v2.6.6 (bd15a6c): `packages/core/src/session/{sql,history}.ts`, `database/{database,path,v1-migration.bun}.ts`,
 *   `packages/schema/src/session-message.ts`, `packages/core/src/tool/plugin/{shell,edit,write,patch,read,glob,
 *   grep,subagent,file-diff}.ts`, `packages/core/src/shell/result.ts`, `packages/util/src/global-roots.ts`,
 *   `packages/cli/src/database-path.ts`.
 *
 * Where: OpenCode's data folder, `$XDG_DATA_HOME/opencode`, else `~/.local/share/opencode` (on every
 * system: it uses the XDG layout on macOS and Windows too). It has held sessions three ways:
 *
 * 1. 1.0 to 1.1 (until early 2026): JSON files under `storage/`:
 *    `session/<project id>/<session id>.json` (`{ id, projectID, directory, parentID?, title, time }`),
 *    `message/<session id>/<message id>.json` (`{ id, role: "user" | "assistant", time: { created } }`),
 *    `part/<message id>/<part id>.json` (`{ type: "text" | "tool" | ..., ... }`). Ids sort in the
 *    order they were made. A file is rewritten in place as it changes, so it holds the last state.
 * 2. 1.2 to 1.19: SQLite, `opencode.db` (WAL), tables `session` (`id, project_id, parent_id,
 *    directory, title, time_created, time_updated`), `message (id, session_id, data)`,
 *    `part (id, message_id, session_id, data)`; `data` is the JSON of (1) without its ids.
 *    1.2 copied the JSON files in once and left them where they were.
 * 3. 2.x: the same file, new tables `session_v2`, `session_message (session_id, type, seq,
 *    time_created, data)` and, since 2.4, `session_part (message_id, ordinal, data)` for an
 *    assistant message's content (OpenCode reads a message as its parts, in ordinal order, then
 *    any `content` still inline in its `data`). 2.x copies each 1.x session into `session_v2` under
 *    the same id and keeps the old tables. `OPENCODE_DB` names another file (relative to the data
 *    folder); builds of other channels use `opencode-<channel>.db`. Every `opencode*.db` is read.
 *
 * A session found in more than one place is read once: from 2.x's tables, else 1.x's, else the files.
 * Sub-agents (OpenCode's `task` / `subagent` tool) run as child sessions (`parent_id`); they are
 * read with their parent, at any depth.
 *
 * The tools, as 1.x / 2.x store them (`part.state` / a content item's `state`):
 *
 * - 1.x `{ type: "tool", tool, callID, state: { status: pending | running | completed | error,
 *   input, output?, metadata?, error?, time: { start, end? } } }`;
 *   `edit { filePath, oldString, newString }` (metadata `filediff { additions, deletions }`, `diff`),
 *   `write { filePath, content }` (metadata `exists`), `multiedit { filePath, edits }`,
 *   `apply_patch { patchText }` (metadata `files: [{ filePath, type: add | update | move | delete,
 *   additions, deletions, movePath, diff }]`), `read { filePath }`, `glob`, `grep`, `list { path }`,
 *   `bash { command, workdir? }` (metadata `{ output, exit, description }`: `exit` is the process's
 *   exit code, null when a signal ended it; a timeout or an abort is written in a `<bash_metadata>` block).
 * - 2.x `{ type: "tool", id, name, state: { status: streaming | running | completed | error, input,
 *   content?: [{ type: "text", text }], metadata?, error? }, time: { created, ran?, completed? } }`;
 *   `edit { path, oldString, newString }` and `patch { patchText }` (metadata `files: [{ file, patch,
 *   status: added | modified | deleted, additions, deletions }]`), `write { path, content }` (its
 *   result says "Created file" or "Wrote file"), `read { path }`, `glob`, `grep { path? }`,
 *   `shell { command, workdir?, background? }` (metadata `{ status: completed | running, exit?,
 *   signal?, timeout?, killed? }`; `status: running` is a command moved to the background).
 *
 * Unlike Cursor's, OpenCode's store keeps each command's exit code and output, so a test run's
 * outcome is known. Unknown, with the reason: a call the session ended during, and a 2.x command
 * whose process OpenCode lost (`killed`). A refused or failed-to-start call never ran.
 *
 * A command the person runs in OpenCode (`!ls`) is not the agent's and is not counted: 1.x writes it
 * as a user message "The following tool was executed by the user" (synthetic) and an assistant
 * message holding the bash part (session/prompt.ts `shell`); 2.x as a `shell` message.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's
 * output for its test summary. Parsing is pure ({@link OpenCodeSession}); the disk is touched only
 * by {@link findOpenCodeSessions}, {@link newestOpenCodeFolders} and {@link loadOpenCodeSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { patchOpsIn } from "./codex-session.ts";
import { unifiedDiffLines } from "./gemini-session.ts";
import { testSignals, testSummary } from "./session-checks.ts";
import { runResult, stripBom, textDiffCounts, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";
import { NO_SQLITE_READER, sqliteQuery, sqliteReader, sqliteTables, type Row } from "./sqlite-read.ts";

/**
 * Whose store this is: OpenCode's, Kilo Code's 7.x, or MiMo Code's, both forks of OpenCode keeping its
 * sessions the same way.
 *
 * - Kilo Code: github.com/Kilo-Org/kilocode tag v7.10.0, commit e615748: `packages/core/src/global.ts`
 *   `app = "kilo"`, `packages/opencode/src/storage/db.ts` `kilo.db` / `kilo-<channel>.db`,
 *   `packages/core/src/session/sql.ts` the `session` / `message` / `part` tables,
 *   `packages/opencode/src/tool/{edit,write,apply_patch,read,shell}.ts` the tools: the same shapes as
 *   OpenCode 1.x, the shell tool still named `bash`, with a `<shell_metadata>` block where OpenCode has `<bash_metadata>`.
 * - MiMo Code (github.com/XiaomiMiMo/MiMo-Code, Xiaomi's OpenCode fork), tag v0.1.18, commit
 *   c76be68bc47877aa923f20953328c97db731623d: `packages/shared/src/global.ts` (`resolveMimocodeHome`:
 *   `$MIMOCODE_HOME/data` when set, else `$XDG_DATA_HOME/mimocode`, else `~/.local/share/mimocode` on
 *   every platform, through xdg-basedir 5.1.0), `packages/cli/src/storage/db.ts` (`mimocode.db`, or
 *   `mimocode-<channel>.db` off the release channels; `$MIMOCODE_DB` names another file),
 *   `packages/cli/src/session/session.sql.ts` (the 1.x `session` / `message` / `part` tables, never the
 *   2.x ones), `packages/cli/src/tool/{edit,write,multiedit,apply_patch,read,glob,grep,bash}.ts` and
 *   `notebook-edit.ts`. Its tools take snake_case arguments (`file_path`, `old_string`, `new_string`,
 *   `patch_text`, `notebook_path`) and keep the 1.x metadata (`filediff` / `diff` on edit, `results` on
 *   multiedit, `files` on apply_patch, `exists` on write, `exit` on bash with the `<bash_metadata>`
 *   block); its titles use OpenCode's `New session - ...` / `Child session - ...` placeholders.
 */
export interface OpenCodeFlavor {
  agent: "opencode" | "kilo" | "mimocode";
  /** The product's name in messages. */
  label: string;
  /** The folder under `$XDG_DATA_HOME`. */
  dir: string;
  /** Our own override of the data folder (tests, odd installs). */
  ourEnv: string;
  /** The database files in it. */
  dbPattern: RegExp;
  /** The product's own variable naming another database file. */
  dbEnv: string;
  /** The product's own variable for its home folder (`<home>/data` holds its database): MiMo Code's `$MIMOCODE_HOME`. */
  homeEnv?: string;
}
export const OPENCODE_FLAVOR: OpenCodeFlavor = { agent: "opencode", label: "OpenCode", dir: "opencode", ourEnv: "VIBE_ATLAS_OPENCODE_DIR", dbPattern: /^opencode.*\.db$/, dbEnv: "OPENCODE_DB" };
export const KILO_FLAVOR: OpenCodeFlavor = { agent: "kilo", label: "Kilo Code", dir: "kilo", ourEnv: "VIBE_ATLAS_KILO_DIR", dbPattern: /^kilo.*\.db$/, dbEnv: "KILO_DB" };
export const MIMOCODE_FLAVOR: OpenCodeFlavor = { agent: "mimocode", label: "MiMo Code", dir: "mimocode", ourEnv: "VIBE_ATLAS_MIMOCODE_DIR", dbPattern: /^mimocode.*\.db$/, dbEnv: "MIMOCODE_DB", homeEnv: "MIMOCODE_HOME" };

/** Why a command's outcome is unknown when the session ended before its result. */
export const OPENCODE_NO_RESULT = "OpenCode's store has the call but no result (the session ended while it ran)";
/** Why a command's outcome is unknown when OpenCode lost its process. */
export const OPENCODE_LOST = "OpenCode lost the command's process before it exited";
/** The same for MiMo Code, whose store keeps the same shapes. */
export const MIMOCODE_NO_RESULT = "MiMo Code's store has the call but no result (the session ended while it ran)";
export const MIMOCODE_LOST = "MiMo Code lost the command's process before it exited";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function parseJson(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return obj(value);
  try {
    return obj(JSON.parse(stripBom(value)));
  } catch {
    return {};
  }
}

/** The tools that touch files or run commands, 1.x and 2.x names together. */
const EDIT = new Set(["edit", "write", "multiedit", "apply_patch", "patch", "notebook_edit"]);
const READ = new Set(["read"]);
const SEARCH = new Set(["glob", "grep", "list"]);
const RUN = new Set(["bash", "shell"]);

/** OpenCode's placeholder title before a session is named ("New session - 2026-...", "Child session - ..."). */
const DEFAULT_TITLE = /^(?:New|Child) session - \d{4}-\d{2}-\d{2}T/;

/** Keeps the start and the end of a long output: a test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

const split = (value: unknown): string[] => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);

function withSignals(touch: Touch, added: readonly string[], removed: readonly string[]): Touch {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
  else delete touch.signals;
  return touch;
}

/** The text a 2.x tool result carries: its `content` items' `text`. */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  return arr(content)
    .map((c) => (typeof c === "string" ? c : typeof obj(c).text === "string" ? (obj(c).text as string) : ""))
    .filter(Boolean)
    .join("\n");
}

/**
 * Reads one OpenCode session, message by message: {@link v1} for 1.x messages (files or tables),
 * {@link v2} for 2.x rows; then {@link finish}.
 */
export class OpenCodeSession {
  readonly session: ParsedSession;
  private prompted = false;
  /** 1.x: the next assistant message holds a command the person ran (`!ls`), not the agent. */
  private personRan = false;

  constructor(
    private readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
    agent: OpenCodeFlavor["agent"] = "opencode",
  ) {
    this.session = into ?? { id: "", agent, toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = agent;
    this.session.cwd ??= cwd;
  }

  span(ms: number | undefined): void {
    ms = validTime(ms);
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  /** OpenCode's own title for the session (a model's summary, like Claude Code's AI title). */
  title(value: unknown): void {
    const text = str(value);
    if (this.meta && text && !DEFAULT_TITLE.test(text)) {
      this.meta.title = text.trim();
      this.meta.titleKind = "ai";
    }
  }

  private prompt(words: string, at: number | undefined): void {
    const text = words.trim();
    if (text === "") return;
    at = validTime(at);
    this.span(at);
    if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
    // A slash command is the person acting, not a prompt to show.
    if (this.meta?.wantPrompt && !this.prompted && !text.startsWith("/")) {
      this.meta.prompt = text;
      this.prompted = true;
    }
  }

  private push(touch: Touch, at: number | undefined): void {
    at = validTime(at);
    if (at !== undefined) touch.at = at;
    this.session.touches.push(touch);
  }

  private called(at: number | undefined): void {
    this.session.toolCalls++;
    at = validTime(at);
    this.span(at);
    if (at !== undefined && (this.session.firstCall === undefined || at < this.session.firstCall)) this.session.firstCall = at;
  }

  private resolve(p: string): string {
    return path.resolve(this.cwd, p);
  }

  /** Why a command's outcome is unknown: this product's words. */
  private get noResult(): string {
    return this.session.agent === "mimocode" ? MIMOCODE_NO_RESULT : OPENCODE_NO_RESULT;
  }
  private get lost(): string {
    return this.session.agent === "mimocode" ? MIMOCODE_LOST : OPENCODE_LOST;
  }

  /** A 1.x message (`{ role, time }`) and its parts, from the JSON files or the 1.x tables. */
  v1(info: Record<string, unknown>, parts: readonly Record<string, unknown>[]): void {
    const at = num(obj(info.time).created);
    if (info.role === "user") {
      // 1.x writes a person's `!` command as a user message saying so, then an assistant message with the bash part.
      this.personRan = parts.some((p) => p.type === "text" && p.synthetic === true && typeof p.text === "string" && p.text.startsWith("The following tool was executed by the user"));
      const words = parts.filter((p) => p.type === "text" && p.synthetic !== true && p.ignored !== true).map((p) => (typeof p.text === "string" ? p.text : "")).join("\n");
      this.prompt(words, at);
      return;
    }
    if (info.role !== "assistant") return;
    this.span(at);
    this.span(num(obj(info.time).completed));
    if (this.personRan) {
      this.personRan = false;
      return;
    }
    for (const part of parts) if (part.type === "tool") this.v1Tool(part);
  }

  /** A 2.x `session_message` row: its `type`, its `data` (with its parts as `content`), when it was made. */
  v2(type: string, data: Record<string, unknown>, created?: number): void {
    const at = num(obj(data.time).created) ?? created;
    if (type === "user") {
      this.prompt(typeof data.text === "string" ? data.text : "", at);
      return;
    }
    if (type !== "assistant") return;
    this.span(at);
    this.span(num(obj(data.time).completed));
    for (const item of arr(data.content)) if (obj(item).type === "tool") this.v2Tool(obj(item));
  }

  private v1Tool(part: Record<string, unknown>): void {
    const name = str(part.tool) ?? "";
    const state = obj(part.state);
    const status = str(state.status);
    const input = obj(state.input);
    const meta = obj(state.metadata);
    const at = num(obj(state.time).end) ?? num(obj(state.time).start);
    this.called(at);
    const failed = status === "error";
    if (EDIT.has(name)) {
      for (const touch of this.edits(name, input, meta, status, state.output)) this.push(failed ? { ...touch, failed: true } : touch, at);
      return;
    }
    if (READ.has(name)) {
      const file = str(input.filePath) ?? str(input.file_path) ?? str(input.path);
      if (file) this.push({ tool: name, kind: "read", paths: [this.resolve(file)], ...(failed ? { failed: true } : {}) }, at);
      return;
    }
    if (SEARCH.has(name)) {
      const where = str(input.path);
      this.push({ tool: name, kind: "search", paths: [where ? this.resolve(where) : this.cwd] }, at);
      return;
    }
    if (!RUN.has(name)) return;
    const command = str(input.command);
    if (!command) return;
    const touch: Touch = { tool: name, kind: "run", paths: [], command };
    const output = typeof state.output === "string" ? state.output : typeof meta.output === "string" ? meta.output : "";
    if (status === "pending" || status === "running" || status === undefined) touch.resultUnknown = this.noResult;
    else if (status === "error") touch.notRun = true;
    else if (/<(?:bash|shell)_metadata>[\s\S]*(?:bash|shell) tool terminated command after exceeding timeout/.test(output)) touch.timedOut = true;
    else if (/<(?:bash|shell)_metadata>[\s\S]*User aborted the command/.test(output)) touch.notRun = true;
    else this.exited(touch, num(meta.exit), output);
    this.push(touch, at);
  }

  private v2Tool(item: Record<string, unknown>): void {
    const name = str(item.name) ?? "";
    const state = obj(item.state);
    const status = str(state.status);
    const input = obj(state.input);
    const meta = obj(state.metadata);
    const times = obj(item.time);
    const at = num(times.completed) ?? num(times.ran) ?? num(times.created);
    this.called(at);
    const failed = status === "error";
    const text = contentText(state.content);
    if (EDIT.has(name)) {
      if (status === "streaming") return;
      for (const touch of this.edits(name, input, meta, status, text)) this.push(failed ? { ...touch, failed: true } : touch, at);
      return;
    }
    if (READ.has(name)) {
      const file = str(input.path) ?? str(input.filePath) ?? str(input.file_path);
      if (file) this.push({ tool: name, kind: "read", paths: [this.resolve(file)], ...(failed ? { failed: true } : {}) }, at);
      return;
    }
    if (SEARCH.has(name)) {
      const where = str(input.path);
      this.push({ tool: name, kind: "search", paths: [where ? this.resolve(where) : this.cwd] }, at);
      return;
    }
    if (!RUN.has(name)) return;
    const command = str(input.command);
    if (!command) return;
    const touch: Touch = { tool: name, kind: "run", paths: [], command };
    if (input.background === true || meta.status === "running" || str(meta.shellID)) touch.background = true;
    else if (status === "streaming" || status === "running" || status === undefined) touch.resultUnknown = this.noResult;
    else if (/^Command interrupted by the user\b/m.test(text)) touch.notRun = true;
    else if (status === "error" && num(meta.exit) === undefined) touch.notRun = true;
    else if (meta.timeout === true) touch.timedOut = true;
    else if (num(meta.exit) !== undefined) this.exited(touch, num(meta.exit), text);
    else if (str(meta.signal)) {
      touch.failed = true;
      const verdict = testSummary(text);
      if (verdict) touch.summary = verdict;
    } else if (meta.killed !== undefined) touch.resultUnknown = this.lost;
    else touch.resultUnknown = this.noResult;
    this.push(touch, at);
  }

  /** A command that ended: its exit code (none = a signal ended it) and its output's test summary. */
  private exited(touch: Touch, exit: number | undefined, output: string): void {
    const text = keep(output);
    if (exit === undefined) {
      touch.failed = true;
      const verdict = testSummary(text);
      if (verdict) touch.summary = verdict;
      return;
    }
    runResult(touch, exit === 0 ? text : `Exit code ${exit}\n${text}`, exit !== 0);
  }

  /** The files an edit tool changed (several for a patch), with line counts and test signals. */
  private edits(name: string, input: Record<string, unknown>, meta: Record<string, unknown>, status: string | undefined, result: unknown): Touch[] {
    if (name === "apply_patch" || name === "patch") return this.patch(name, input, meta);
    const file = str(input.filePath) ?? str(input.file_path) ?? str(input.path) ?? (name === "notebook_edit" ? str(input.notebook_path) : undefined);
    if (!file) return [];
    if (name === "notebook_edit") {
      // MiMo Code's notebook edit: the unified diff it keeps in its metadata is the line count.
      const lines = typeof meta.diff === "string" ? unifiedDiffLines(meta.diff) : { added: [], removed: [] };
      return [withSignals({ tool: name, kind: "edit", paths: [this.resolve(file)], added: lines.added.length, removed: lines.removed.length }, lines.added, lines.removed)];
    }
    const base = { tool: name, kind: "edit" as const, paths: [this.resolve(file)] };
    // 2.x: `files: [FileDiff]`; 1.x: `filediff` and `diff` (edit), `results[]` (multiedit).
    const diffs = arr(meta.files).map(obj).filter((f) => typeof f.patch === "string" || num(f.additions) !== undefined);
    if (diffs.length > 0) {
      const d = diffs[0]!;
      const lines = typeof d.patch === "string" ? unifiedDiffLines(d.patch) : { added: [], removed: [] };
      const touch: Touch = { ...base, added: num(d.additions) ?? lines.added.length, removed: num(d.deletions) ?? lines.removed.length };
      if (d.status === "added") touch.created = true;
      return [withSignals(touch, lines.added, lines.removed)];
    }
    if (name === "multiedit") {
      const edits = arr(input.edits).map(obj);
      const results = arr(meta.results).map(obj);
      let added = 0;
      let removed = 0;
      const addedLines: string[] = [];
      const removedLines: string[] = [];
      edits.forEach((e, i) => {
        const fd = obj(obj(results[i]).filediff);
        const before = typeof e.oldString === "string" ? e.oldString : typeof e.old_string === "string" ? e.old_string : "";
        const after = typeof e.newString === "string" ? e.newString : typeof e.new_string === "string" ? e.new_string : "";
        const counts = num(fd.additions) !== undefined ? { added: num(fd.additions)!, removed: num(fd.deletions) ?? 0 } : textDiffCounts(before, after);
        added += counts.added;
        removed += counts.removed;
        addedLines.push(...split(after));
        removedLines.push(...split(before));
      });
      return [withSignals({ ...base, added, removed }, addedLines, removedLines)];
    }
    if (name === "write") {
      const lines = split(input.content);
      const touch: Touch = { ...base, added: lines.length, removed: 0 };
      if (meta.exists === false || (status === "completed" && /^Created file\b/.test(contentText(result)))) touch.created = true;
      return [withSignals(touch, lines, [])];
    }
    // edit (OpenCode and Kilo Code spell the keys camelCase; MiMo Code snake_case)
    const before = typeof input.oldString === "string" ? input.oldString : typeof input.old_string === "string" ? input.old_string : "";
    const after = typeof input.newString === "string" ? input.newString : typeof input.new_string === "string" ? input.new_string : "";
    const filediff = obj(meta.filediff);
    const lines = typeof meta.diff === "string" && meta.diff.includes("@@") ? unifiedDiffLines(meta.diff) : { added: split(after), removed: split(before) };
    const counts = num(filediff.additions) !== undefined ? { added: num(filediff.additions)!, removed: num(filediff.deletions) ?? 0 } : textDiffCounts(before, after);
    const touch: Touch = { ...base, ...counts };
    // An edit with an empty oldString writes a new file (1.x).
    if (before === "" && filediff.before === "") touch.created = true;
    return [withSignals(touch, lines.added, lines.removed)];
  }

  /** `apply_patch` (1.x) and `patch` (2.x, and before 1.0): the files in its metadata, else in its envelope. */
  private patch(name: string, input: Record<string, unknown>, meta: Record<string, unknown>): Touch[] {
    const files = arr(meta.files).map(obj);
    const out: Touch[] = [];
    if (files.length > 0) {
      for (const f of files) {
        const file = str(f.filePath) ?? str(f.file) ?? str(f.relativePath);
        if (!file) continue;
        const text = typeof f.patch === "string" ? f.patch : typeof f.diff === "string" ? f.diff : "";
        const lines = text ? unifiedDiffLines(text) : { added: [], removed: [] };
        const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(file)], added: num(f.additions) ?? lines.added.length, removed: num(f.deletions) ?? lines.removed.length };
        const kind = str(f.type) ?? str(f.status);
        if (kind === "move" && str(f.movePath)) {
          out.push({ tool: name, kind: "edit", paths: [this.resolve(file)], added: 0, removed: 0, deleted: true });
          out.push(withSignals({ ...touch, paths: [this.resolve(str(f.movePath)!)], created: true }, lines.added, lines.removed));
          continue;
        }
        if (kind === "add" || kind === "added") touch.created = true;
        if (kind === "delete" || kind === "deleted") touch.deleted = true;
        out.push(withSignals(touch, lines.added, lines.removed));
      }
      return out;
    }
    const text = typeof input.patchText === "string" ? input.patchText : typeof input.patch_text === "string" ? input.patch_text : "";
    for (const op of patchOpsIn(text)) {
      const base = { tool: name, kind: "edit" as const };
      if (op.moveTo) {
        out.push({ ...base, paths: [this.resolve(op.path)], added: 0, removed: 0, deleted: true });
        out.push({ ...base, paths: [this.resolve(op.moveTo)], added: op.added, removed: op.removed, created: true, ...(op.signals ? { signals: op.signals } : {}) });
        continue;
      }
      out.push({
        ...base,
        paths: [this.resolve(op.path)],
        added: op.added,
        removed: op.removed,
        ...(op.op === "add" ? { created: true } : {}),
        ...(op.op === "delete" ? { deleted: true } : {}),
        ...(op.signals ? { signals: op.signals } : {}),
      });
    }
    return out;
  }

  finish(): ParsedSession {
    return this.session;
  }
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

/**
 * OpenCode's data folder: `$VIBE_ATLAS_OPENCODE_DIR` (ours, for tests and unusual installs; also
 * taken from this process's environment when `env` does not name it, so a test run that sets it
 * once never reads the real folder), else `opencode` in `$XDG_DATA_HOME`, else `~/.local/share/opencode`.
 */
export function opencodeDataDir(env: Record<string, string | undefined> = process.env, flavor: OpenCodeFlavor = OPENCODE_FLAVOR): string {
  const ours = env[flavor.ourEnv] || process.env[flavor.ourEnv];
  if (ours) return ours;
  // MiMo Code's `$MIMOCODE_HOME` puts its data folder at `<home>/data` (packages/shared/src/global.ts).
  if (flavor.homeEnv && env[flavor.homeEnv]) return path.join(env[flavor.homeEnv]!, "data");
  const data = env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  return path.join(data, flavor.dir);
}

/** The SQLite files that may hold sessions: `opencode*.db` in the data folder, and `$OPENCODE_DB`. */
async function databases(env: Record<string, string | undefined>, flavor: OpenCodeFlavor): Promise<string[]> {
  const data = opencodeDataDir(env, flavor);
  const files = (await fs.readdir(data).catch(() => [] as string[])).filter((f) => flavor.dbPattern.test(f)).map((f) => path.join(data, f));
  const named = env[flavor.dbEnv];
  if (named && named !== ":memory:") files.push(path.resolve(data, named));
  const out: string[] = [];
  for (const file of new Set(files)) if ((await fs.stat(file).catch(() => null))?.isFile()) out.push(file);
  return out;
}

let warned = false;
/** Says once, on stderr, that OpenCode's database is there but cannot be read here. */
function warnNoReader(file: string, flavor: OpenCodeFlavor): void {
  if (warned) return;
  warned = true;
  process.stderr.write(`Vibe Atlas: ${flavor.label} keeps its sessions in ${path.basename(file)} (SQLite); ${NO_SQLITE_READER}, so they are not listed.\n`);
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

interface Found extends SessionFile {
  /** Where it was read from: 2.x tables, 1.x tables, 1.x JSON files. */
  layout: "v2" | "v1" | "json";
  title?: string;
}

const RANK = { v2: 3, v1: 2, json: 1 } as const;

/** Sessions in one database whose folder is one of `dirs` (no sub-agents: they are read with their parent). */
async function sessionsInDb(file: string, dirs: readonly string[], env: Record<string, string | undefined>, flavor: OpenCodeFlavor): Promise<Found[]> {
  const tables = await sqliteTables(file, env);
  const out: Found[] = [];
  const marks = dirs.map(() => "?").join(", ");
  for (const [table, layout] of [["session_v2", "v2"], ["session", "v1"]] as const) {
    if (!tables.has(table)) continue;
    const rows = await sqliteQuery(file, `SELECT id, directory, title, time_created, time_updated FROM ${table} WHERE parent_id IS NULL AND directory IN (${marks})`, dirs, env).catch(() => [] as Row[]);
    for (const r of rows) {
      const id = str(r.id);
      if (!id) continue;
      out.push({ id, file, modified: validTime(num(r.time_updated) ?? num(r.time_created)) ?? 0, agent: flavor.agent, cwd: String(r.directory), layout, ...(str(r.title) ? { title: String(r.title) } : {}) });
    }
  }
  return out;
}

/** The 1.x JSON sessions whose folder is one of `dirs`: every project's `storage/session/<project>/`. */
async function sessionsInFiles(dirs: readonly string[], env: Record<string, string | undefined>, flavor: OpenCodeFlavor): Promise<Found[]> {
  const root = path.join(opencodeDataDir(env, flavor), "storage", "session");
  const out: Found[] = [];
  for (const project of await fs.readdir(root).catch(() => [] as string[])) {
    const folder = path.join(root, project);
    for (const name of await fs.readdir(folder).catch(() => [] as string[])) {
      if (!name.endsWith(".json")) continue;
      const file = path.join(folder, name);
      const info = parseJson(await fs.readFile(file, "utf8").catch(() => ""));
      const dir = str(info.directory);
      if (!dir || str(info.parentID) || !dirs.some((d) => samePath(path.resolve(dir), d))) continue;
      const stat = await fs.stat(file).catch(() => null);
      const time = obj(info.time);
      out.push({ id: str(info.id) ?? name.slice(0, -5), file, modified: validTime(num(time.updated)) ?? stat?.mtimeMs ?? 0, agent: flavor.agent, cwd: dir, layout: "json", ...(str(info.title) ? { title: String(info.title) } : {}) });
    }
  }
  return out;
}

/** Keeps one copy of each session: the 2.x one, else the 1.x one, else the file. */
function dedupe(found: readonly Found[]): Found[] {
  const best = new Map<string, Found>();
  for (const f of found) {
    const seen = best.get(f.id);
    if (!seen || RANK[f.layout] > RANK[seen.layout] || (RANK[f.layout] === RANK[seen.layout] && f.modified > seen.modified)) best.set(f.id, f);
  }
  return [...best.values()];
}

/**
 * The OpenCode sessions recorded for `dirs` (the folder as given and its real path), newest
 * first. Only sessions started in that exact folder; sub-agents are read with their parent.
 */
export async function findOpenCodeSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env, flavor: OpenCodeFlavor = OPENCODE_FLAVOR): Promise<SessionFile[]> {
  const targets = [...new Set(dirs.map((d) => path.resolve(d)))];
  if (targets.length === 0) return [];
  const found: Found[] = [];
  const dbs = await databases(env, flavor);
  if (dbs.length > 0) {
    if (await sqliteReader(env)) for (const db of dbs) found.push(...(await sessionsInDb(db, targets, env, flavor)));
    else warnNoReader(dbs[0]!, flavor);
  }
  found.push(...(await sessionsInFiles(targets, env, flavor)));
  return dedupe(found)
    .sort((a, b) => b.modified - a.modified)
    .map(({ layout: _layout, title: _title, ...file }) => file);
}

/** The folders of the newest OpenCode sessions on this machine, newest first. */
export async function newestOpenCodeFolders(env: Record<string, string | undefined> = process.env, max = 20, flavor: OpenCodeFlavor = OPENCODE_FLAVOR): Promise<{ dir: string; modified: number }[]> {
  const out: { dir: string; modified: number }[] = [];
  const dbs = await databases(env, flavor);
  if (dbs.length > 0 && (await sqliteReader(env))) {
    for (const db of dbs) {
      const tables = await sqliteTables(db, env);
      for (const table of ["session_v2", "session"]) {
        if (!tables.has(table)) continue;
        const rows = await sqliteQuery(db, `SELECT directory, MAX(time_updated) AS modified FROM ${table} WHERE parent_id IS NULL AND directory != '' GROUP BY directory ORDER BY modified DESC LIMIT ?`, [max], env).catch(() => [] as Row[]);
        for (const r of rows) if (str(r.directory) && num(r.modified) !== undefined) out.push({ dir: String(r.directory), modified: num(r.modified)! });
      }
    }
  }
  const root = path.join(opencodeDataDir(env, flavor), "storage", "session");
  for (const project of await fs.readdir(root).catch(() => [] as string[])) {
    for (const name of await fs.readdir(path.join(root, project)).catch(() => [] as string[])) {
      if (!name.endsWith(".json")) continue;
      const info = parseJson(await fs.readFile(path.join(root, project, name), "utf8").catch(() => ""));
      const dir = str(info.directory);
      const modified = num(obj(info.time).updated);
      if (dir && !str(info.parentID) && modified !== undefined) out.push({ dir, modified });
    }
  }
  return out.sort((a, b) => b.modified - a.modified);
}

// ---------------------------------------------------------------------------------------------
// Reading one session

/** A 1.x JSON session's messages and their parts, in the order they were made. */
async function readFileSession(parser: OpenCodeSession, storage: string, id: string): Promise<void> {
  const messageDir = path.join(storage, "message", id);
  const messages: Record<string, unknown>[] = [];
  for (const name of (await fs.readdir(messageDir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort()) {
    const info = parseJson(await fs.readFile(path.join(messageDir, name), "utf8").catch(() => ""));
    info.id ??= name.slice(0, -5);
    messages.push(info);
  }
  messages.sort((a, b) => (num(obj(a.time).created) ?? 0) - (num(obj(b.time).created) ?? 0) || String(a.id).localeCompare(String(b.id)));
  for (const info of messages) {
    const partDir = path.join(storage, "part", String(info.id));
    const parts: Record<string, unknown>[] = [];
    for (const name of (await fs.readdir(partDir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort()) parts.push(parseJson(await fs.readFile(path.join(partDir, name), "utf8").catch(() => "")));
    parser.v1(info, parts);
  }
}

/** The 1.x JSON sessions whose `parentID` is `id`. */
async function fileChildren(storage: string, id: string): Promise<string[]> {
  const out: string[] = [];
  const root = path.join(storage, "session");
  for (const project of await fs.readdir(root).catch(() => [] as string[])) {
    for (const name of await fs.readdir(path.join(root, project)).catch(() => [] as string[])) {
      if (!name.endsWith(".json")) continue;
      const info = parseJson(await fs.readFile(path.join(root, project, name), "utf8").catch(() => ""));
      if (info.parentID === id && str(info.id)) out.push(String(info.id));
    }
  }
  return out.sort();
}

async function readV1Db(parser: OpenCodeSession, db: string, id: string, env: Record<string, string | undefined>): Promise<void> {
  const messages = await sqliteQuery(db, "SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created, id", [id], env);
  const parts = await sqliteQuery(db, "SELECT message_id, data FROM part WHERE session_id = ? ORDER BY message_id, id", [id], env);
  const byMessage = new Map<string, Record<string, unknown>[]>();
  for (const p of parts) {
    const list = byMessage.get(String(p.message_id)) ?? [];
    list.push(parseJson(p.data));
    byMessage.set(String(p.message_id), list);
  }
  for (const m of messages) {
    const info = parseJson(m.data);
    if (num(obj(info.time).created) === undefined && num(m.time_created) !== undefined) info.time = { ...obj(info.time), created: num(m.time_created) };
    parser.v1(info, byMessage.get(String(m.id)) ?? []);
  }
}

async function readV2Db(parser: OpenCodeSession, db: string, id: string, tables: Set<string>, env: Record<string, string | undefined>): Promise<void> {
  const messages = await sqliteQuery(db, "SELECT id, type, time_created, data FROM session_message WHERE session_id = ? ORDER BY seq", [id], env);
  const byMessage = new Map<string, unknown[]>();
  if (tables.has("session_part")) {
    for (const p of await sqliteQuery(db, "SELECT message_id, data FROM session_part WHERE session_id = ? ORDER BY message_id, ordinal", [id], env)) {
      const list = byMessage.get(String(p.message_id)) ?? [];
      list.push(parseJson(p.data));
      byMessage.set(String(p.message_id), list);
    }
  }
  for (const m of messages) {
    const data = parseJson(m.data);
    // As OpenCode reads it (session/history.ts): the message's part rows, then any inline content.
    const parts = byMessage.get(String(m.id));
    if (parts) data.content = [...parts, ...arr(data.content)];
    parser.v2(String(m.type), data, num(m.time_created));
  }
}

/** Reads one session (and, at any depth, its sub-agents' sessions) into `parsed`. */
async function readSession(session: SessionFile, cwd: string, meta: TranscriptMeta | undefined, env: Record<string, string | undefined>, flavor: OpenCodeFlavor): Promise<ParsedSession> {
  const main = new OpenCodeSession(cwd, undefined, meta, flavor.agent);
  const parsed = main.session;
  parsed.id = session.id;
  if (session.file.endsWith(".json")) {
    const storage = path.dirname(path.dirname(path.dirname(session.file)));
    const info = parseJson(await fs.readFile(session.file, "utf8").catch(() => ""));
    main.title(info.title);
    main.span(num(obj(info.time).created));
    await readFileSession(main, storage, session.id);
    const queue = await fileChildren(storage, session.id);
    for (let i = 0; i < queue.length && i < 500; i++) {
      const before = parsed.toolCalls;
      await readFileSession(new OpenCodeSession(cwd, parsed, undefined, flavor.agent), storage, queue[i]!);
      if (parsed.toolCalls > before) parsed.subagents++;
      queue.push(...(await fileChildren(storage, queue[i]!)));
    }
    return parsed;
  }
  const tables = await sqliteTables(session.file, env);
  const table = tables.has("session_v2") && (await sqliteQuery(session.file, "SELECT 1 AS one FROM session_v2 WHERE id = ?", [session.id], env)).length > 0 ? "session_v2" : "session";
  const read = (parser: OpenCodeSession, id: string) => (table === "session_v2" ? readV2Db(parser, session.file, id, tables, env) : readV1Db(parser, session.file, id, env));
  const row = (await sqliteQuery(session.file, `SELECT title, time_created FROM ${table} WHERE id = ?`, [session.id], env))[0];
  if (row) {
    main.title(row.title);
    main.span(num(row.time_created));
  }
  await read(main, session.id);
  const children = await sqliteQuery(
    session.file,
    `WITH RECURSIVE kids(id) AS (SELECT id FROM ${table} WHERE parent_id = ? UNION SELECT s.id FROM ${table} s JOIN kids k ON s.parent_id = k.id) SELECT id FROM kids ORDER BY id LIMIT 500`,
    [session.id],
    env,
  );
  for (const child of children) {
    const before = parsed.toolCalls;
    // Sub-agents' prompts and titles are not the session's: no meta from them.
    await read(new OpenCodeSession(cwd, parsed, undefined, flavor.agent), String(child.id));
    if (parsed.toolCalls > before) parsed.subagents++;
  }
  return parsed;
}

/** Reads an OpenCode session and its sub-agents' sessions. */
export async function loadOpenCodeSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, env: Record<string, string | undefined> = process.env, flavor: OpenCodeFlavor = OPENCODE_FLAVOR): Promise<ParsedSession> {
  const cwd = session.cwd ?? fallbackCwd;
  const parsed = await readSession(session, cwd, meta, env, flavor);
  // The session ends at its last write (the last message or tool call); with none, its file's.
  if (parsed.end === undefined && session.modified > 0) parsed.end = session.modified;
  return parsed;
}

// ---------------------------------------------------------------------------------------------
// MiMo Code: OpenCode's 1.x store under its own data folder and tool argument spelling

/** The MiMo Code sessions recorded for `dirs`, newest first (its `mimocode.db`, read as OpenCode 1.x's). */
export async function findMiMoCodeSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  return findOpenCodeSessions(dirs, env, MIMOCODE_FLAVOR);
}

/** The folders of the newest MiMo Code sessions on this machine, newest first. */
export async function newestMiMoCodeFolders(env: Record<string, string | undefined> = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  return newestOpenCodeFolders(env, max, MIMOCODE_FLAVOR);
}

/** Reads a MiMo Code session and its sub-agents' sessions. */
export async function loadMiMoCodeSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, env: Record<string, string | undefined> = process.env): Promise<ParsedSession> {
  return loadOpenCodeSession(session, fallbackCwd, meta, env, MIMOCODE_FLAVOR);
}
