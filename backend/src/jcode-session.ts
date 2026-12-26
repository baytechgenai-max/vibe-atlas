/**
 * jcode sessions for `recap`: what a jcode session touched, read from its saved snapshot and journal.
 *
 * jcode (github.com/1jehuang/jcode, MIT; a Rust terminal, web and desktop coding agent), read at tag v1.11.7
 * (commit 632b29e76cfe615b0e34253b025a10447ad241c3, 2026-12-22): crates/jcode-storage/src/lib.rs (`jcode_dir`:
 * `$JCODE_HOME` else the home folder's `.jcode`), crates/jcode-env/src/lib.rs (home_dir: `$HOME`, `$USERPROFILE` on
 * Windows), crates/jcode-base/src/session/storage_paths.rs (`session_path`, `session_journal_path`),
 * crates/jcode-base/src/session/persistence.rs (`Session::save`, `load_from_path`, journal replay and its dedupe),
 * crates/jcode-base/src/session/journal.rs (`SessionJournalMeta`, `SessionJournalEntry`),
 * crates/jcode-base/src/session.rs (`Session`, `StoredMessage`), crates/jcode-session-types/src/lib.rs and
 * crates/jcode-session-types/src/title.rs (title precedence, `prompt_title`),
 * crates/jcode-base/src/session/message_helpers.rs (`display_role`, `is_visible_conversation_message`),
 * crates/jcode-message-types/src/lib.rs (Role, ContentBlock, ToolCall),
 * crates/jcode-base/src/recent_session_index.rs (`session-metadata-v1.sqlite3`, `recent_sessions`),
 * crates/jcode-app-core/src/tool/{bash,edit,write,read,apply_patch,mod}.rs and
 * crates/jcode-app-core/src/agent/{tools,turn_execution,turn_loops}.rs (how calls and results are stored).
 * jcode was not installed or run here; the test fixtures are hand-written from those sources.
 *
 * Where:
 *
 *     ~/.jcode/sessions/<session_id>.json            the snapshot: one JSON Session
 *     ~/.jcode/sessions/<session_id>.journal.jsonl   append-only entries written between snapshots
 *     ~/.jcode/session-metadata-v1.sqlite3           recent_sessions (session_id, working_dir, titles, times)
 *
 * `~/.jcode` is `$JCODE_HOME` when set (used as given). `session-metadata-v1.sqlite3` orders the recent sessions by
 * `COALESCE(last_active_at_ms, updated_at_ms) DESC`; a reader without SQLite (or with no index yet) reads the
 * snapshots' `working_dir` instead.
 *
 * Snapshot fields read: `id`, `parent_id`, `title` (generated from the first prompt, at most 64 characters),
 * `custom_title`, `short_name`, `saved`, `save_label`, `created_at`, `updated_at`, `last_active_at`, `working_dir`
 * (`original_working_dir` when the session moved), `messages`, `status`, `model`. Display title precedence
 * (RecentSessionMetadata::display_title): `custom_title`, then `save_label` when `saved`, then the generated `title`.
 *
 * Journal entries: `{ meta, append_messages?, append_env_snapshots?, ... }`. Replay follows jcode's own
 * `JournalReplayDedupe`: a leading entry whose messages are all already in the snapshot (a checkpoint that died
 * before deleting its journal) is skipped; after the first genuinely new entry every entry is applied, with
 * messages whose id was already seen dropped.
 *
 * Messages (`StoredMessage`): `{ id, role: "user" | "assistant", content: ContentBlock[], display_role?,
 * timestamp?, tool_duration_ms? }`. Content blocks are tagged `type`:
 * - `text { text }`, reasoning blocks (`reasoning`, `reasoning_trace`, `anthropic_thinking`, `openai_reasoning`),
 *   `image`, `video`, `provider_native`, `tool_reference`, ...
 * - `tool_use { id, name, input }` in an assistant message: one tool call
 * - `tool_result { tool_use_id, content, is_error? }` in a user message: the result of the call with that id
 *   (a failed call is `is_error: true`; its text starts `Error: `).
 *
 * A person's prompt is a `user` message with no `display_role` (or `"jarvis_user"`), a text block that does not
 * start with `<system-reminder>` and is not `[Scheduled task]\n`, and not one of the legacy notification envelopes
 * `message_helpers.rs` / `transcript.rs` classify as system, background-task or file-activity.
 *
 * What the tools record (`tool/mod.rs` registry):
 * - `bash` `{ command, intent?, timeout?, run_in_background?, ... }`: stdout + stderr, a non-zero exit appended as
 *   `\n\nExit code: N`, empty success `Command completed successfully (no output)`. `run_in_background: true`
 *   returns `Command started in background as requested.` at once; a foreground timeout is NOT killed — it is
 *   promoted to a background task (`Command exceeded the foreground timeout after Xs and is continuing in
 *   background (not killed).`), and a reload does the same (`Command continued in background due to reload.`).
 *   Those runs' outcomes are unknown (background). A gate refusal or a tool error is `is_error` and did not run.
 * - `edit` (legacy alias `multiedit`) `{ file_path, edits: [{ old_string, new_string, replace_all? }] }` or
 *   `{ file_path, old_string, new_string, replace_all? }`: all-or-nothing; line counts from the arguments.
 * - `write` `{ file_path, content }`: result text `Created <path> (N lines):` or `Updated <path> (N lines)` says
 *   whether the file is new; lines from the content.
 * - `read` `{ file_path, start_line?, end_line?, offset?, limit? }`: a read (output is numbered lines).
 * - `apply_patch` (legacy alias `patch`) `{ patch_text }`: a Codex `*** Begin Patch` envelope or a unified diff;
 *   one touch per file (add / update / delete / move), lines from the patch.
 * - `agentgrep` `{ mode?, query?, path?, file?, glob?, ... }`: a search.
 * - Other tools (`webfetch`, `websearch`, `todo`, `bg`, `session_search`, `memory`, `browser`, `load_tools`,
 *   `side_panel`, `panel`, `jcode_docs`, `schedule`, `selfdev`, `desktop_selfdev`, `mcp`, SDK tools): counted as
 *   tool calls, not touches.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its test
 * summary. Parsing is pure ({@link JcodeSession}); the disk is touched only by {@link findJcodeSessions},
 * {@link isJcodeSession}, {@link newestJcodeFolders} and {@link loadJcodeSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parsePatch, type PatchOp } from "./codex-session.ts";
import { testSignals } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";
import { sqliteQuery, type Row } from "./sqlite-read.ts";

/** Why a command's outcome is unknown when the log holds its call but no result (the session ended while it ran). */
export const JCODE_NO_RESULT = "jcode's log has the call but no result (the session ended while it ran)";
/** Why a command's outcome is unknown: it was started in the background (or promoted there on timeout) and its result is not in the log. */
export const JCODE_BACKGROUND = "it ran in the background";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const splitLines = (value: unknown): string[] => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);

function timeOf(value: unknown): number | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Keeps the start and the end of a long output: a test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** jcode's tool aliases (`Registry::resolve_tool_name`): `multiedit` merged into `edit`, `patch` into `apply_patch`. */
function canonicalTool(name: string): string {
  const bare = name.startsWith("functions.") ? name.slice("functions.".length) : name;
  if (bare === "multiedit") return "edit";
  if (bare === "patch") return "apply_patch";
  return bare;
}

/** Every file operation in an `apply_patch` call: a Codex `*** Begin Patch` envelope, or a unified diff. */
function patchOps(text: string): PatchOp[] {
  if (!text.trim()) return [];
  if (text.includes("*** Begin Patch")) return parsePatch(text);
  const lines = text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
  const ops: PatchOp[] = [];
  const added: string[][] = [];
  const removed: string[][] = [];
  let current = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("--- ")) {
      const oldHeader = (line.slice(4).split("\t")[0] ?? "").trim();
      const next = lines[i + 1] ?? "";
      if (!next.startsWith("+++ ")) {
        current = -1;
        continue;
      }
      const newHeader = (next.slice(4).split("\t")[0] ?? "").trim();
      // git-style headers: `a/<path>` and `b/<path>` (`patch.rs` strips the same prefixes).
      const oldPath = oldHeader.startsWith("a/") ? oldHeader.slice(2) : oldHeader;
      const newPath = newHeader.startsWith("b/") ? newHeader.slice(2) : newHeader;
      const op: PatchOp["op"] = oldPath === "/dev/null" ? "add" : newPath === "/dev/null" ? "delete" : "update";
      ops.push({ op, path: op === "delete" ? oldPath : newPath, added: 0, removed: 0 });
      added.push([]);
      removed.push([]);
      current = ops.length - 1;
      i++;
      continue;
    }
    if (current < 0 || line.startsWith("@@") || line.startsWith("\\")) continue;
    const op = ops[current]!;
    if (line.startsWith("+")) {
      op.added++;
      added[current]!.push(line.slice(1));
    } else if (line.startsWith("-")) {
      op.removed++;
      removed[current]!.push(line.slice(1));
    }
  }
  for (let i = 0; i < ops.length; i++) {
    const signals = testSignals(added[i] ?? [], removed[i] ?? []);
    if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) ops[i]!.signals = signals;
  }
  return ops;
}

/**
 * The non-human role jcode's `display_role` / legacy envelopes give a user message (`message_helpers.rs`,
 * `transcript.rs` `delivery()`): system, background_task or file_activity. Undefined for a person's words.
 */
export function jcodeDisplayRole(message: Record<string, unknown>, text: string | undefined): string | undefined {
  const explicit = str(message.display_role);
  // `is_visible_conversation_message` counts "user" and "jarvis_user" as the person; the other roles are not human.
  if (explicit) return explicit === "jarvis_user" || explicit === "user" ? undefined : explicit;
  if (message.role !== "user" || text === undefined) return undefined;
  const trimmed = text.trimStart();
  if (trimmed.startsWith("🐝 **Swarm await finished**") || /^Swarm wait [0-9a-f-]{36} (?:satisfied|timed out|interrupted by gateway restart\. Check worker status\.)/.test(trimmed)) return "background_task";
  if (text.startsWith("\u200b\u200bswarm-tldr:")) return "background_task";
  if (text.startsWith("Agent ") && /\n\n(?:Final response:|Lane plan:|Recent output \(automatically captured\):|No recent assistant output was captured\. )/.test(text)) return "system";
  if (/^(?:DM from |Cross-swarm DM from |broadcast from )\S/.test(text) || /^#[^ \n]+ from \S+: /.test(text)) return "system";
  if (text.startsWith("⚠ File activity: ") || text.startsWith("⚠️ File activity: ")) return "file_activity";
  if (text.startsWith("**Background task")) return "background_task";
  if (text.startsWith("[auto] Your session was interrupted by a server reload while a tool was running.")) return "system";
  if (text.trimStart().startsWith("[Scheduled task]\n")) return "system";
  return undefined;
}

/** Whether a stored message is one a person typed (`display_role` user / jarvis_user, not a reminder or envelope). */
function humanText(message: Record<string, unknown>): string | undefined {
  if (message.role !== "user") return undefined;
  const blocks = arr(message.content).map(obj);
  // A tool result is a user message too (with any attached image's label text beside its tool_result block).
  if (blocks.some((b) => b.type === "tool_result")) return undefined;
  const text = blocks
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("\n");
  if (text.trim() === "") return undefined;
  const first = text.trimStart();
  if (first.startsWith("<system-reminder>")) return undefined;
  if (first.startsWith("[Scheduled task]\n")) return undefined;
  if (jcodeDisplayRole(message, text) !== undefined) return undefined;
  return text;
}

/** One tool call, from its assistant `tool_use` block and its `tool_result` block. */
interface Call {
  id: string;
  name: string;
  args: Record<string, unknown>;
  at?: number;
  result?: { text: string; isError: boolean };
  resultAt?: number;
  /** Patch operations for an `apply_patch` call (one touch each). */
  ops?: PatchOp[];
}

/**
 * Reads a jcode session: its snapshot object and any journal entries. Feed {@link snapshot}, then
 * {@link journalEntry} for each journal line, then call {@link finish}.
 */
export class JcodeSession {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly byId = new Map<string, Call>();
  private customTitle: string | undefined;
  private saveLabel: string | undefined;
  private generatedTitle: string | undefined;
  private saved = false;
  private workingDir: string | undefined;
  private firstPromptText: string | undefined;

  constructor(
    private readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.session = into ?? { id: "", agent: "jcode", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "jcode";
  }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  private resolve(p: string): string {
    if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) return path.join(os.homedir(), p.slice(2));
    return path.resolve(this.cwd, p);
  }

  /**
   * Session metadata: the snapshot's top-level fields, or a journal entry's `meta`. A journal meta is the whole
   * metadata record and replaces the snapshot's (jcode's `apply_journal_meta`): `custom_title` is omitted when it is
   * none and `title`/`save_label` are null when cleared, so an absent one clears it here too.
   */
  applyMeta(m: Record<string, unknown>): void {
    const created = timeOf(m.created_at);
    if (created !== undefined) this.span(created);
    this.span(timeOf(m.updated_at));
    this.span(timeOf(m.last_active_at));
    const wd = str(m.working_dir) ?? str(m.original_working_dir);
    if (wd) this.workingDir = wd;
    this.customTitle = str(m.custom_title);
    this.saved = m.saved === true;
    this.saveLabel = str(m.save_label);
    this.generatedTitle = str(m.title);
  }

  /** The snapshot JSON object. Messages whose id repeats are dropped, keeping the first (jcode's `dedupe_messages_by_id`). */
  snapshot(value: unknown): void {
    const s = obj(value);
    this.applyMeta(s);
    const seen = new Set<string>();
    const list = arr(s.messages).filter((raw) => {
      const id = str(obj(raw).id);
      if (id === undefined) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    this.messages(list);
  }

  /** One message list (a snapshot's `messages` or a journal entry's `append_messages`). */
  messages(list: unknown): void {
    for (const raw of arr(list)) this.message(raw);
  }

  /** One journal line (`SessionJournalEntry`): its meta and appended messages, when the caller has already deduped. */
  journalEntry(value: unknown): void {
    const entry = obj(value);
    this.applyMeta(obj(entry.meta));
    this.messages(entry.append_messages);
  }

  /** One StoredMessage. */
  message(raw: unknown): void {
    const m = obj(raw);
    if (typeof m.id !== "string" || (m.role !== "user" && m.role !== "assistant")) return;
    const at = timeOf(m.timestamp);
    this.span(at);
    const blocks = arr(m.content).map(obj);
    if (m.role === "user") {
      const words = humanText(m);
      if (words !== undefined) {
        if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
        // A slash command is the person acting, not a prompt to show.
        if (!words.trim().startsWith("/")) {
          this.firstPromptText ??= words.trim();
          if (this.meta?.wantPrompt && this.meta.prompt === undefined) this.meta.prompt = words.trim();
        }
      }
      for (const block of blocks) {
        if (block.type !== "tool_result") continue;
        const id = str(block.tool_use_id);
        if (!id) continue;
        const call = this.byId.get(id);
        if (!call) continue;
        call.result = { text: typeof block.content === "string" ? block.content : "", isError: block.is_error === true };
        call.resultAt = at ?? call.at;
      }
      return;
    }
    for (const block of blocks) {
      if (block.type !== "tool_use") continue;
      const name = str(block.name);
      if (!name) continue;
      const id = typeof block.id === "string" ? block.id : "";
      const args = obj(block.input);
      const call: Call = { id, name: canonicalTool(name), args, ...(at !== undefined ? { at } : {}) };
      if (call.name === "apply_patch") call.ops = patchOps(str(args.patch_text) ?? "");
      this.calls.push(call);
      if (id) this.byId.set(id, call);
    }
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const call of this.calls) {
      this.session.toolCalls++;
      if (call.at !== undefined && (this.session.firstCall === undefined || call.at < this.session.firstCall)) this.session.firstCall = call.at;
      const at = call.resultAt ?? call.at;
      if (at !== undefined) this.span(at);
      if (call.name === "apply_patch") {
        const ops = call.ops ?? [];
        for (const op of ops) {
          const file = op.moveTo ?? op.path;
          const touch: Touch = { tool: call.name, kind: "edit", paths: file ? [this.resolve(file)] : [], added: op.added, removed: op.removed };
          if (op.op === "add") touch.created = true;
          if (op.op === "delete") touch.deleted = true;
          if (op.signals) touch.signals = op.signals;
          if (at !== undefined) touch.at = at;
          if (call.result?.isError) touch.failed = true;
          this.session.touches.push(touch);
        }
        continue;
      }
      const touch = this.touchFrom(call);
      if (!touch) continue;
      if (at !== undefined) touch.at = at;
      if (touch.kind === "run") this.endRun(touch, call);
      else this.endTouch(touch, call);
      this.session.touches.push(touch);
    }
    if (this.workingDir) this.session.cwd = this.workingDir;
    this.session.cwd ??= this.cwd;
    if (this.meta) {
      const custom = this.customTitle ?? (this.saved ? this.saveLabel : undefined);
      const title = custom ?? this.generatedTitle;
      if (title) {
        this.meta.title = title.trim();
        this.meta.titleKind = custom ? "custom" : "ai";
      } else if (this.meta.title === undefined && this.firstPromptText !== undefined) {
        // No title on disk: the first real user prompt, as jcode's `backfill_prompt_title` generates it.
        this.meta.title = this.firstPromptText;
        this.meta.titleKind = "ai";
      }
    }
    return this.session;
  }

  /** The touch a call's arguments describe (no outcome yet). */
  private touchFrom(call: Call): Touch | undefined {
    const { name, args } = call;
    if (name === "bash") {
      const command = str(args.command);
      if (!command) return undefined;
      return { tool: name, kind: "run", paths: [], command };
    }
    if (name === "read") {
      const file = str(args.file_path);
      return file ? { tool: name, kind: "read", paths: [this.resolve(file)] } : undefined;
    }
    if (name === "write") {
      const file = str(args.file_path);
      if (!file) return undefined;
      const added = splitLines(args.content);
      const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(file)], added: added.length, removed: 0 };
      setSignals(touch, added, []);
      return touch;
    }
    if (name === "edit") {
      const file = str(args.file_path);
      const edits: { before: string; after: string }[] = [];
      for (const e of arr(args.edits).map(obj)) {
        if (typeof e.old_string === "string" && typeof e.new_string === "string") edits.push({ before: e.old_string, after: e.new_string });
      }
      if (typeof args.old_string === "string" && typeof args.new_string === "string") edits.push({ before: args.old_string, after: args.new_string });
      let added = 0;
      let removed = 0;
      const addedLines: string[] = [];
      const removedLines: string[] = [];
      for (const e of edits) {
        const counts = textDiffCounts(e.before, e.after);
        added += counts.added;
        removed += counts.removed;
        addedLines.push(...splitLines(e.after));
        removedLines.push(...splitLines(e.before));
      }
      const touch: Touch = { tool: name, kind: "edit", paths: file ? [this.resolve(file)] : [], added, removed };
      setSignals(touch, addedLines, removedLines);
      return touch;
    }
    if (name === "agentgrep") {
      const given = str(args.path) ?? str(args.file);
      return { tool: name, kind: "search", paths: [given ? this.resolve(given) : this.cwd] };
    }
    return undefined;
  }

  /** How a read, edit, write or search ended. */
  private endTouch(touch: Touch, call: Call): void {
    const r = call.result;
    if (!r || !r.isError) {
      if (r && touch.tool === "write" && /^Created /.test(r.text)) touch.created = true;
      return;
    }
    if (touch.kind !== "search") touch.failed = true;
  }

  /** How a bash call ended (see the top of this file). */
  private endRun(touch: Touch, call: Call): void {
    const r = call.result;
    if (!r) {
      touch.resultUnknown = JCODE_NO_RESULT;
      return;
    }
    const text = r.text;
    if (!r.isError) {
      const head = text.slice(0, 200);
      if (
        head.startsWith("Command started in background as requested.") ||
        head.startsWith("Command exceeded the foreground timeout after ") ||
        head.startsWith("Command continued in background due to reload.")
      ) {
        touch.background = true;
        return;
      }
      const tail = /\n\nExit code: (-?\d+)\s*$/.exec(text);
      if (tail) {
        const exit = Number(tail[1]);
        const output = text.slice(0, tail.index);
        runResult(touch, `Exit code ${exit}\n${keep(output)}`, true);
        touch.exit = exit;
        return;
      }
      runResult(touch, keep(text), false);
      return;
    }
    // An error result: a skipped call, the destructive-command gate's refusal, or a tool failure.
    if (text.startsWith("[Skipped: user interrupted]")) {
      touch.notRun = true;
      return;
    }
    runResult(touch, keep(text), true);
  }
}

/** Parses a whole jcode snapshot JSON held in memory (tests, small files). */
export function parseJcodeSession(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new JcodeSession(cwd, into, meta);
  let value: unknown;
  try {
    value = JSON.parse(stripBom(text));
  } catch {
    value = {};
  }
  parser.snapshot(value);
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

type Env = Record<string, string | undefined>;

const homeOf = (env: Env, platform: NodeJS.Platform): string => (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();

/**
 * jcode's home folder (`storage::jcode_dir`): `$VIBE_ATLAS_JCODE_DIR` (ours, for tests and unusual installs; also
 * taken from this process's environment when `env` does not name it, so a test run that sets it once never reads
 * the real `~/.jcode`), else `$JCODE_HOME` (used as given), else `<home>/.jcode`.
 */
export function jcodeDir(env: Env = process.env, platform: NodeJS.Platform = process.platform): string {
  const ours = env.VIBE_ATLAS_JCODE_DIR || process.env.VIBE_ATLAS_JCODE_DIR;
  if (ours) return ours;
  if (env.JCODE_HOME) return env.JCODE_HOME;
  const p = platform === "win32" ? path.win32 : path.posix;
  return p.join(homeOf(env, platform), ".jcode");
}

/** `~/.jcode/sessions` (`$JCODE_HOME/sessions` when set). */
export function jcodeSessionsDir(env: Env = process.env, platform: NodeJS.Platform = process.platform): string {
  const p = platform === "win32" ? path.win32 : path.posix;
  return p.join(jcodeDir(env, platform), "sessions");
}

const INDEX_DB = "session-metadata-v1.sqlite3";

interface IndexEntry {
  id: string;
  workingDir?: string;
  updatedAt?: number;
  lastActiveAt?: number;
  modified: number;
}

/** jcode's recent-session index rows, newest first; undefined when there is no index or no SQLite reader. */
async function readIndex(env: Env): Promise<IndexEntry[] | undefined> {
  const db = path.join(jcodeDir(env), INDEX_DB);
  const stat = await fs.stat(db).catch(() => null);
  if (!stat?.isFile()) return undefined;
  let rows: Row[];
  try {
    rows = await sqliteQuery(db, "SELECT session_id, working_dir, updated_at_ms, last_active_at_ms FROM recent_sessions ORDER BY COALESCE(last_active_at_ms, updated_at_ms) DESC", [], env);
  } catch {
    return undefined;
  }
  const out: IndexEntry[] = [];
  for (const row of rows) {
    const id = str(row.session_id);
    if (!id) continue;
    const updated = validTime(typeof row.updated_at_ms === "number" ? row.updated_at_ms : undefined);
    const active = validTime(typeof row.last_active_at_ms === "number" ? row.last_active_at_ms : undefined);
    out.push({
      id,
      workingDir: str(row.working_dir),
      ...(updated !== undefined ? { updatedAt: updated } : {}),
      ...(active !== undefined ? { lastActiveAt: active } : {}),
      modified: Math.max(updated ?? 0, active ?? 0),
    });
  }
  return out;
}

async function readJson(file: string): Promise<Record<string, unknown> | undefined> {
  try {
    const value = JSON.parse(stripBom(await fs.readFile(file, "utf8")));
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a snapshot object is a jcode Session: `id`, `created_at`, `updated_at` and a `messages` array of `{ id, role, content }`. */
function looksLikeSnapshot(value: Record<string, unknown>): boolean {
  if (typeof value.id !== "string" || typeof value.created_at !== "string" || typeof value.updated_at !== "string") return false;
  if (!Array.isArray(value.messages)) return false;
  return value.messages.every((m) => {
    const r = obj(m);
    return typeof r.id === "string" && (r.role === "user" || r.role === "assistant") && Array.isArray(r.content);
  });
}

/** The snapshot path for a file that may be the snapshot or its journal. */
function snapshotOf(file: string): string {
  if (file.endsWith(".journal.jsonl")) return `${file.slice(0, -".journal.jsonl".length)}.json`;
  return file;
}

function journalOf(snapshot: string): string {
  return snapshot.endsWith(".json") ? `${snapshot.slice(0, -".json".length)}.journal.jsonl` : `${snapshot}.journal.jsonl`;
}

async function pathMatch(wanted: Map<string, string>, folder: string): Promise<string | undefined> {
  const resolved = path.resolve(folder);
  let match = wanted.get(resolved);
  if (match) return match;
  const real = await fs.realpath(resolved).catch(() => resolved);
  match = wanted.get(real);
  return match;
}

/**
 * The jcode sessions recorded for `dirs` (the folder as given and its real path): sessions whose `working_dir`
 * (or `original_working_dir`) is one of them, newest first.
 */
export async function findJcodeSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const wanted = new Map<string, string>();
  for (const dir of dirs) {
    wanted.set(path.resolve(dir), dir);
    const real = await fs.realpath(dir).catch(() => undefined);
    if (real && !wanted.has(real)) wanted.set(real, dir);
  }
  const root = jcodeSessionsDir(env);
  const entries = await fs.readdir(root).catch(() => [] as string[]);
  const files = new Map<string, string>();
  for (const entry of entries) if (entry.endsWith(".json") && entry !== ".json") files.set(entry.slice(0, -".json".length), path.join(root, entry));
  const found = new Map<string, SessionFile>();
  const indexed = new Set<string>();
  const index = await readIndex(env);
  for (const row of index ?? []) {
    indexed.add(row.id);
    if (!row.workingDir) continue;
    const match = await pathMatch(wanted, row.workingDir);
    if (!match) continue;
    const file = files.get(row.id);
    if (!file) continue;
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile() || stat.size === 0) continue;
    const jstat = await fs.stat(journalOf(file)).catch(() => null);
    const modified = Math.max(stat.mtimeMs, jstat?.mtimeMs ?? 0, row.modified);
    found.set(file, { id: row.id, file, modified, agent: "jcode", cwd: match });
  }
  for (const [id, file] of files) {
    if (indexed.has(id)) continue;
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile() || stat.size === 0) continue;
    const snapshot = await readJson(file);
    if (!snapshot || !looksLikeSnapshot(snapshot)) continue;
    const folder = str(snapshot.working_dir) ?? str(snapshot.original_working_dir);
    if (!folder) continue;
    const match = await pathMatch(wanted, folder);
    if (!match) continue;
    const jstat = await fs.stat(journalOf(file)).catch(() => null);
    const modified = Math.max(stat.mtimeMs, jstat?.mtimeMs ?? 0, timeOf(snapshot.last_active_at) ?? 0, timeOf(snapshot.updated_at) ?? 0);
    found.set(file, { id, file, modified, agent: "jcode", cwd: match });
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest jcode sessions on this machine, newest first. */
export async function newestJcodeFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const newest = new Map<string, number>();
  const add = (folder: string, modified: number) => {
    if (!folder || !path.isAbsolute(folder) || modified <= 0) return;
    const key = path.resolve(folder);
    if ((newest.get(key) ?? 0) < modified) newest.set(key, modified);
  };
  const index = await readIndex(env);
  if (index) {
    for (const row of index) if (row.workingDir) add(row.workingDir, row.modified);
  } else {
    const root = jcodeSessionsDir(env);
    for (const entry of await fs.readdir(root).catch(() => [] as string[])) {
      if (!entry.endsWith(".json")) continue;
      const file = path.join(root, entry);
      const snapshot = await readJson(file);
      if (!snapshot || !looksLikeSnapshot(snapshot)) continue;
      const folder = str(snapshot.working_dir) ?? str(snapshot.original_working_dir);
      const stat = await fs.stat(file).catch(() => null);
      const jstat = await fs.stat(journalOf(file)).catch(() => null);
      const modified = Math.max(stat?.mtimeMs ?? 0, jstat?.mtimeMs ?? 0, timeOf(snapshot.last_active_at) ?? 0, timeOf(snapshot.updated_at) ?? 0);
      if (folder) add(folder, modified);
    }
  }
  return [...newest.entries()]
    .map(([dir, modified]) => ({ dir, modified }))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, max);
}

/** Whether a file is a jcode session snapshot (or its journal, when the snapshot beside it is jcode's). */
export async function isJcodeSession(file: string): Promise<boolean> {
  const snapshotPath = snapshotOf(file);
  const stat = await fs.stat(snapshotPath).catch(() => null);
  if (!stat?.isFile()) return false;
  if (file.endsWith(".journal.jsonl")) {
    const base = path.basename(file);
    if (!/\.journal\.jsonl$/.test(base)) return false;
  } else if (!file.endsWith(".json")) return false;
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(snapshotPath, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const head = stripBom(buffer.toString("utf8", 0, bytesRead));
    // serde writes the fields in struct order: id, parent_id, title, custom_title, created_at, updated_at, messages...
    if (!/^\s*\{\s*"id"\s*:\s*"/.test(head)) return false;
    if (!/"created_at"\s*:\s*"/.test(head) || !/"updated_at"\s*:\s*"/.test(head)) return false;
    if (!/"messages"\s*:\s*\[/.test(head)) return false;
    return /"role"\s*:\s*"(?:user|assistant)"/.test(head) || /"messages"\s*:\s*\[\s*\]/.test(head);
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/**
 * Reads a jcode session: its snapshot, then its journal (when present), replaying journal entries over the
 * snapshot the way jcode's own `JournalReplayDedupe` does. The title and folder come from the snapshot, or from
 * the newest journal meta.
 */
export async function loadJcodeSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const snapshotPath = snapshotOf(session.file);
  const snapshot = await readJson(snapshotPath);
  const cwd = session.cwd ?? str(snapshot?.working_dir) ?? str(snapshot?.original_working_dir) ?? fallbackCwd;
  const parser = new JcodeSession(cwd, undefined, meta);
  const seen = new Set<string>();
  let snapshotUpdatedAt = Number.NEGATIVE_INFINITY;
  if (snapshot) {
    parser.applyMeta(snapshot);
    const list = arr(snapshot.messages);
    for (const m of list) {
      const id = str(obj(m).id);
      if (id) seen.add(id);
    }
    parser.messages(list);
    snapshotUpdatedAt = timeOf(snapshot.updated_at) ?? Number.NEGATIVE_INFINITY;
  }
  const journalPath = journalOf(snapshotPath);
  let inStalePrefix = true;
  const journalStat = await fs.stat(journalPath).catch(() => null);
  if (journalStat?.isFile()) await forEachLine(journalPath, (line) => {
    if (!line.trim()) return;
    let entry: Record<string, unknown>;
    try {
      entry = obj(JSON.parse(line));
    } catch {
      return;
    }
    const entryMeta = obj(entry.meta);
    const appended = arr(entry.append_messages);
    const stale =
      inStalePrefix &&
      (appended.length === 0
        ? (timeOf(entryMeta.updated_at) ?? Number.NEGATIVE_INFINITY) <= snapshotUpdatedAt
        : appended.every((m) => {
            const id = str(obj(m).id);
            return id !== undefined && seen.has(id);
          }));
    if (stale) return;
    inStalePrefix = false;
    const fresh = appended.filter((m) => {
      const id = str(obj(m).id);
      if (id === undefined) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    parser.applyMeta(entryMeta);
    parser.messages(fresh);
  });
  const parsed = parser.finish();
  parsed.id = session.id;
  parsed.cwd ??= cwd;
  return parsed;
}
