/**
 * Codewhale sessions for `recap`: what a Codewhale session touched, read from its saved session.
 *
 * Codewhale (github.com/codewhale-hq/Codewhale, the open-source Rust terminal, web and desktop agent, `codewhale`).
 * Read at tag v0.10.5 (commit fbfb04730783a5ba2242b3307939c3cda58a951e, 2026-12-09, the newest release tag on
 * 2026-12-22): crates/paths/src/lib.rs (home resolution), crates/config/src/state_dirs.rs (sessions folder),
 * crates/engine/src/session_manager.rs (SavedSession, SessionMetadata, file names, listing, titles),
 * crates/runtime/src/session_tree.rs (SessionJournal entries and active path), crates/protocol/src/request.rs and
 * role.rs (Message, ContentBlock, Role), crates/models/src/turn_classify.rs (what is a person's prompt),
 * crates/engine/src/core/engine/turn_loop.rs and dispatch.rs (how a call and its result are saved),
 * crates/engine/src/tools/file.rs, file_tool.rs, apply_patch.rs, shell.rs, search.rs (the tools and their results),
 * crates/engine/src/receipts.rs (refusal and result shapes), crates/engine/src/approval_log.rs and
 * crates/engine/src/tools/subagent/mod.rs (approval receipts and sub-agent transcript artifacts). Codewhale was not
 * installed or run here; the test fixtures are hand-written from those sources.
 *
 * Where:
 *
 *     <home>/sessions/<id>.json                         (SavedSession: metadata, messages, journal; older builds
 *                                                        also wrote session_<timestamp>.json)
 *     <home>/sessions/<id>/approval_receipts.jsonl      (asked / decided records, with times)
 *     <workspace>/.codewhale/state/subagent-transcripts/<sha256(agent_id)>.jsonl   (sub-agent transcripts)
 *     <home>/session_index.jsonl                        (legacy thread-name index beside state.db; not read)
 *
 * `<home>` is `$CODEWHALE_HOME` when set (it must be an absolute path; a leading `~` is expanded, a relative value is
 * refused by Codewhale), else `~/.codewhale`. Without `$CODEWHALE_HOME` the sessions folder is `~/.codewhale/sessions`,
 * or `~/.deepseek/sessions` while that legacy folder is the only one (state_dirs.rs `resolve_state_dir`). The saved
 * session is one compact JSON object:
 *
 * - `metadata`: `id`, `title`, `title_is_custom`, `created_at`, `updated_at` (RFC 3339), `message_count`,
 *   `workspace`, `parent_session_id`, `archived`, `spawn_depth`;
 * - `messages`: `{ role, content: [ { type: "text", text }, { type: "tool_use", id, name, input },
 *   { type: "tool_result", tool_use_id, content, is_error } ] }` — a tool result is a `role: "user"` message holding
 *   a `tool_result` block; a failed call is an error result whose text starts `Error: `;
 * - `journal` (since session trees): entries `{ id, parent_id, kind, ..., created_at }`; the active conversation is
 *   the chain from `leaf_id` up through `parent_id`, and each entry carries the time its message entered the
 *   session. When a journal is present its active path is the transcript; older sessions have only `messages` and
 *   no per-message times (then a call's time comes from its approval receipt, when there is one).
 *
 * A person's prompt is a user message with text and no tool result; engine-owned `<turn_meta>` blocks (and
 * non-authoritative provenance / restored sub-agent checkpoints / compaction checkpoints) are not prompts.
 *
 * The tools (v0.10.5, the lowercase core): `read` (`read_file` legacy), `write` (`write_file`), `edit` (`edit_file`),
 * `apply_patch`, `list_dir`, `file_search`, `grep_files`, `bash` (and the retired `exec_shell`), `agent`,
 * `execute_tools` (code mode). `write` / `edit` return a summary line plus a unified diff, cut short for a large
 * change with a closing note that states the whole `+A/-B` counts (or the created file's line count); a created file
 * is named `Created <path> (<n> bytes)`. `edit` takes `edits: [{ oldText, newText }]` (older `search` / `replace`).
 * `apply_patch` returns a JSON `PatchResult` with `file_summaries` (`path`, `created`, `deleted`). `bash` success is
 * its combined stdout and stderr (`(no output)` when empty); a failed command is `Error: <output>\n\nCommand exited
 * with code N`, `Command timed out after N seconds`, or `Command aborted. ...`; a run still going after its
 * foreground wait says `Still running after Ns ... moved to the background as <task id>`. A refused call (denied,
 * blocked, invalid input, missing field, path escape) is an error result with none of those lines: it never ran.
 * `execute_tools` returns JSON `{ success, body, calls: [{ tool, status, ok, elapsed_ms }], log }`: the nested
 * receipts name the tools called, not their inputs, so nested edits cannot be placed on files from the session.
 *
 * What the session does not say, and so what a Codewhale recap cannot know:
 * - a command's exit code when its result is missing: "unknown", with that reason;
 * - whether `write` made the file when the summary says only `Successfully wrote` (no `Created`);
 * - line counts of a nested `execute_tools` edit (its input is not in the session).
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its test
 * summary. Parsing is pure ({@link CodewhaleSession}); the disk is touched only by {@link findCodewhaleSessions},
 * {@link isCodewhaleSession}, {@link newestCodewhaleFolders} and {@link loadCodewhaleSession}.
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { testSignals, testSummary, checksIn } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a command's outcome is unknown when its result is missing. */
export const CODEWHALE_NO_RESULT = "Codewhale's session has the call but no result (the session ended while it ran)";
/** Why a command's outcome is unknown when its result has none of Codewhale's closing lines. */
export const CODEWHALE_RUN_ERROR = "Codewhale reported an error without an exit code";

type Env = Record<string, string | undefined>;

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

const EDIT = new Set(["write", "write_file", "edit", "edit_file", "apply_patch"]);
const READ = new Set(["read", "read_file", "read_media"]);
const SEARCH = new Set(["list_dir", "file_search", "grep_files"]);
const RUN = new Set(["bash", "exec_shell"]);

/** RFC 3339 (chrono serializes nanoseconds; Date.parse keeps milliseconds) to Unix ms. */
export function codewhaleTime(value: unknown): number | undefined {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  let ms = Date.parse(value);
  if (!Number.isFinite(ms)) ms = Date.parse(value.replace(/(\.\d{3})\d+/, "$1"));
  return Number.isFinite(ms) ? ms : undefined;
}

/** Lines in a text as an editor counts them. */
function lineCount(text: string): number {
  if (text === "") return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

function splitLines(text: string): string[] {
  return text === "" ? [] : (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

/** Keeps the start and the end of a long output: a test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

/** Older Codewhale put an approval note in front of the model-visible result (dispatch.rs `legacy_model_visible_note`). */
function withoutApprovalNote(text: string): string {
  return text.replace(/^\[approval\] This tool call required approval and was approved by the user(?: with an adjusted execution policy)? before execution\.\n\n/, "");
}

/** A unified diff's added / removed line counts (hunk-aware, as receipts.rs `diff_lines` reads it). */
export function unifiedDiffCounts(text: string): { added: number; removed: number } {
  const lines = text.split("\n");
  let added = 0;
  let removed = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("diff --git ")) {
      oldLeft = 0;
      newLeft = 0;
      continue;
    }
    const inHunk = oldLeft > 0 || newLeft > 0;
    if (!inHunk) {
      if (line.startsWith("--- ") && (lines[i + 1] ?? "").startsWith("+++ ")) {
        i++;
        continue;
      }
      if (line.startsWith("@@")) {
        const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
        if (m) {
          oldLeft = m[2] === undefined ? 1 : Number(m[2]);
          newLeft = m[4] === undefined ? 1 : Number(m[4]);
        }
        continue;
      }
      continue;
    }
    if (line.startsWith("+")) {
      newLeft = Math.max(0, newLeft - 1);
      added++;
    } else if (line.startsWith("-")) {
      oldLeft = Math.max(0, oldLeft - 1);
      removed++;
    } else if (line.startsWith(" ") || line === "") {
      oldLeft = Math.max(0, oldLeft - 1);
      newLeft = Math.max(0, newLeft - 1);
    }
  }
  return { added, removed };
}

/** A successful `write` / `edit` body's counts: its unified diff, or the truncation note's whole totals. */
export function mutationCounts(body: string, tool: string, input: Record<string, unknown>): { added: number; removed: number } {
  const truncatedEdit = /\.\.\. \(diff truncated: showing \d+ of \d+ lines; \+(\d+)\/-(\d+) changed lines total\)/.exec(body);
  if (truncatedEdit) return { added: Number(truncatedEdit[1]), removed: Number(truncatedEdit[2]) };
  const truncatedCreate = /\.\.\. \(diff truncated: created file has (\d+) lines, \d+ bytes; showing/.exec(body);
  if (truncatedCreate) return { added: Number(truncatedCreate[1]), removed: 0 };
  const counts = unifiedDiffCounts(body);
  if (counts.added > 0 || counts.removed > 0) return counts;
  // No diff in the body (same content, or a build that wrote none): the call's own input.
  if (tool === "write" || tool === "write_file") return { added: lineCount(typeof input.content === "string" ? input.content : ""), removed: 0 };
  return editInputCounts(input);
}

/** Added / removed lines of an `edit` call's input (`edits: [{ oldText, newText }]`, or legacy keys). */
function editInputCounts(input: Record<string, unknown>): { added: number; removed: number } {
  const edits = Array.isArray(input.edits) ? input.edits : [input];
  let added = 0;
  let removed = 0;
  for (const raw of edits) {
    const e = obj(raw);
    const old = typeof (e.oldText ?? e.old_string ?? e.old_str ?? e.old_text ?? e.search) === "string" ? (e.oldText ?? e.old_string ?? e.old_str ?? e.old_text ?? e.search) as string : "";
    const next = typeof (e.newText ?? e.new_string ?? e.new_str ?? e.new_text ?? e.replace ?? e.replacement) === "string" ? (e.newText ?? e.new_string ?? e.new_str ?? e.new_text ?? e.replace ?? e.replacement) as string : "";
    const counts = textDiffCounts(old, next);
    added += counts.added;
    removed += counts.removed;
  }
  return { added, removed };
}

/** Added and removed lines of an `edit` call's input, for test-skip signals. */
function editInputLines(input: Record<string, unknown>): { added: string[]; removed: string[] } {
  const edits = Array.isArray(input.edits) ? input.edits : [input];
  const added: string[] = [];
  const removed: string[] = [];
  for (const raw of edits) {
    const e = obj(raw);
    const old = (e.oldText ?? e.old_string ?? e.old_str ?? e.old_text ?? e.search);
    const next = (e.newText ?? e.new_string ?? e.new_str ?? e.new_text ?? e.replace ?? e.replacement);
    if (typeof next === "string") added.push(...splitLines(next));
    if (typeof old === "string") removed.push(...splitLines(old));
  }
  return { added, removed };
}

/** Files from an `apply_patch` patch text: unified `---`/`+++` headers or `*** Add/Update/Delete File:` envelopes. */
function patchFiles(patch: string): { path: string; created: boolean; deleted: boolean; added: number; removed: number; addedLines: string[]; removedLines: string[] }[] {
  const files: { path: string; created: boolean; deleted: boolean; added: number; removed: number; addedLines: string[]; removedLines: string[] }[] = [];
  let current: (typeof files)[number] | undefined;
  let pendingOld: string | undefined;
  const lines = patch.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("*** Add File: ") || line.startsWith("*** Update File: ") || line.startsWith("*** Delete File: ")) {
      const created = line.startsWith("*** Add File: ");
      const deleted = line.startsWith("*** Delete File: ");
      const p = line.replace(/^\*\*\* (?:Add|Update|Delete) File: /, "").trim();
      current = { path: p, created, deleted, added: 0, removed: 0, addedLines: [], removedLines: [] };
      files.push(current);
      continue;
    }
    if (line.startsWith("--- ")) {
      pendingOld = line.slice(4).split("\t")[0]!.trim();
      continue;
    }
    if (line.startsWith("+++ ")) {
      const next = line.slice(4).split("\t")[0]!.trim();
      const newPath = next === "/dev/null" ? undefined : next.replace(/^b\//, "");
      const oldPath = pendingOld === "/dev/null" ? undefined : pendingOld?.replace(/^a\//, "");
      const p = newPath ?? oldPath;
      if (p) {
        current = { path: p, created: newPath !== undefined && oldPath === undefined, deleted: newPath === undefined, added: 0, removed: 0, addedLines: [], removedLines: [] };
        files.push(current);
      }
      pendingOld = undefined;
      continue;
    }
    if (line.startsWith("@@")) continue;
    if (line.startsWith("+") && !line.startsWith("+++")) {
      if (current) {
        current.added++;
        current.addedLines.push(line.slice(1));
      }
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      if (current) {
        current.removed++;
        current.removedLines.push(line.slice(1));
      }
    }
  }
  return files;
}

/** One tool call, from its `tool_use` block and its `tool_result` block. */
interface Call {
  id: string;
  name: string;
  input: Record<string, unknown>;
  at?: number;
  touch?: Touch;
  result?: { content: string; isError: boolean; at?: number };
}

/** A message after journal projection: role and content blocks. */
interface SavedMessage {
  role: string;
  content: unknown[];
  at?: number;
}

const COMPACTION_PROVENANCE = "<!-- codewhale.compaction-checkpoint.v1 -->";
const RESTORED_CHECKPOINT_TURN_META =
  "<turn_meta>\nInput provenance: subagent_handoff (non-authoritative)\nRestore projection: subagent_checkpoint_v1\n</turn_meta>";
const RESTORED_HEADERS = [
  "[Codewhale restored sub-agent checkpoint]",
  "[Codewhale restored sub-agent checkpoints]",
  "[Codewhale restored sub-agent running checkpoint]",
  "[Codewhale restored sub-agent runtime checkpoint]",
  "[Codewhale restored Agent topology checkpoint]",
];
const TOOL_RESULT_KINDS = new Set(["tool_result", "tool_search_tool_result", "code_execution_tool_result", "web_search_tool_result", "web_fetch_tool_result"]);

function completeTurnMeta(text: string): boolean {
  const t = text.trim();
  if (!t.startsWith("<turn_meta>")) return false;
  const close = t.indexOf("</turn_meta>");
  return close >= 0 && close + "</turn_meta>".length === t.length;
}

function turnMetaIndex(blocks: Record<string, unknown>[]): number | undefined {
  if (blocks.length < 2) return undefined;
  const last = blocks[blocks.length - 1]!;
  if (last.type === "text" && last.cache_control === undefined && typeof last.text === "string" && completeTurnMeta(last.text)) return blocks.length - 1;
  const first = blocks[0]!;
  if (first.type === "text" && first.cache_control === undefined && typeof first.text === "string" && completeTurnMeta(first.text)) {
    const tail = blocks[blocks.length - 1]!;
    const tailOrdinary = tail.type === "text" && typeof tail.text === "string" && !completeTurnMeta(tail.text);
    if (tailOrdinary) return 0;
  }
  return undefined;
}

function nonAuthoritativeProvenance(metaText: string): boolean {
  let hasProvenance = false;
  let condensed = false;
  let legacy = false;
  for (const line of metaText.split("\n").map((l) => l.trim())) {
    if (line.startsWith("Input provenance: ")) {
      hasProvenance = true;
      condensed ||= line.slice("Input provenance: ".length).endsWith(" (non-authoritative)");
    }
    legacy ||= line === "Input authority: non_authoritative";
  }
  return condensed || (hasProvenance && legacy);
}

function restoredCheckpoint(blocks: Record<string, unknown>[]): boolean {
  if (blocks.length !== 2) return false;
  const [first, second] = blocks as [Record<string, unknown>, Record<string, unknown>];
  if (first.type !== "text" || second.type !== "text" || first.cache_control !== undefined || second.cache_control !== undefined) return false;
  if (second.text !== RESTORED_CHECKPOINT_TURN_META) return false;
  return typeof first.text === "string" && RESTORED_HEADERS.some((h) => (first.text as string).startsWith(h));
}

function compactionCheckpoint(blocks: Record<string, unknown>[]): boolean {
  if (blocks.length !== 2) return false;
  const [first, second] = blocks as [Record<string, unknown>, Record<string, unknown>];
  if (first.type !== "text" || second.type !== "text" || first.cache_control !== undefined || second.cache_control !== undefined) return false;
  if (second.text !== COMPACTION_PROVENANCE) return false;
  return typeof first.text === "string" && (first.text.startsWith("Codewhale handoff note") || first.text.startsWith("Another language model started to solve this problem"));
}

/** Journal active path (root to leaf) as messages with their entry times, or nothing when there is no usable journal. */
function journalMessages(root: Record<string, unknown>): SavedMessage[] | undefined {
  const journal = obj(root.journal);
  if (!Array.isArray(journal.entries)) return undefined;
  const entries = journal.entries.map(obj);
  const byId = new Map<string, Record<string, unknown>>();
  for (const entry of entries) {
    const id = str(entry.id);
    if (id) byId.set(id, entry);
  }
  const pathEntries: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  let cur = str(journal.leaf_id);
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const entry = byId.get(cur);
    if (!entry) break;
    pathEntries.push(entry);
    cur = str(entry.parent_id);
  }
  if (pathEntries.length === 0) return undefined;
  pathEntries.reverse();
  const out: SavedMessage[] = [];
  for (const entry of pathEntries) {
    const at = codewhaleTime(entry.created_at);
    const kind = str(entry.kind);
    if (kind === "message") {
      const message = obj(entry.message);
      const role = str(message.role) ?? "system";
      const content = Array.isArray(message.content) ? message.content : [];
      out.push({ role, content, at });
    } else if (kind === "user" && typeof entry.text === "string") {
      out.push({ role: "user", content: [{ type: "text", text: entry.text }], at });
    } else if (kind === "assistant" && typeof entry.text === "string") {
      out.push({ role: "assistant", content: [{ type: "text", text: entry.text }], at });
    } else if (kind === "compaction" && typeof entry.summary === "string") {
      out.push({ role: "system", content: [{ type: "text", text: `[compaction summary] ${entry.summary}` }], at });
    } else if (kind === "branch_summary" && typeof entry.summary === "string") {
      out.push({ role: "system", content: [{ type: "text", text: `[branch summary] ${entry.summary}` }], at });
    } else if (kind === "system" && typeof entry.content === "string") {
      out.push({ role: "system", content: [{ type: "text", text: entry.content }], at });
    }
  }
  return out.length > 0 ? out : undefined;
}

function messagesOf(root: Record<string, unknown>): SavedMessage[] {
  const fromJournal = journalMessages(root);
  if (fromJournal) return fromJournal;
  if (!Array.isArray(root.messages)) return [];
  return root.messages.map((raw) => {
    const m = obj(raw);
    return { role: str(m.role) ?? "system", content: Array.isArray(m.content) ? m.content : [] };
  });
}

/**
 * Reads a Codewhale `SavedSession` object. {@link addSession} may be called again for sub-agent transcripts
 * (messages with the same shape, no times). Call {@link finish} once.
 */
export class CodewhaleSession {
  readonly session: ParsedSession;
  /** Sub-agent ids named by `agent` tool results, in order. */
  readonly agentIds: string[] = [];
  private readonly calls: Call[] = [];
  private readonly pending = new Map<string, Call[]>();
  private readonly cwd: string;

  constructor(cwd: string, into?: ParsedSession, private readonly meta?: TranscriptMeta) {
    this.cwd = cwd;
    this.session = into ?? { id: "", agent: "codewhale", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "codewhale";
    this.session.cwd ??= cwd;
  }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  /** Adds one stream of messages (the session itself, or a sub-agent transcript). */
  addSession(root: Record<string, unknown>, options: { child?: boolean; approvalTimes?: Map<string, number> } = {}): void {
    const metadata = obj(root.metadata);
    const created = codewhaleTime(metadata.created_at);
    const updated = codewhaleTime(metadata.updated_at);
    if (!options.child) {
      if (created !== undefined) this.session.start = this.session.start === undefined ? created : Math.min(this.session.start, created);
      if (updated !== undefined) this.session.end = this.session.end === undefined ? updated : Math.max(this.session.end, updated);
      const title = str(metadata.title)?.trim();
      if (this.meta && title && !/^new session$/i.test(title)) {
        this.meta.title = title;
        this.meta.titleKind = metadata.title_is_custom === true ? "custom" : "ai";
      }
    }
    const messages = messagesOf(root);
    for (const message of messages) this.message(message, options.child === true, options.approvalTimes);
  }

  private message(message: SavedMessage, child: boolean, approvalTimes: Map<string, number> | undefined): void {
    const blocks = message.content.map(obj);
    const at = message.at;
    // A person's prompt: a user message with text and no tool result (turn_classify.rs).
    if (message.role === "user" && !blocks.some((b) => TOOL_RESULT_KINDS.has(String(b.type)))) {
      const metaIndex = turnMetaIndex(blocks);
      const metaText = metaIndex !== undefined && typeof blocks[metaIndex]!.text === "string" ? (blocks[metaIndex]!.text as string) : "";
      const runtimeOwned = restoredCheckpoint(blocks) || compactionCheckpoint(blocks) || (metaText !== "" && nonAuthoritativeProvenance(metaText));
      if (!runtimeOwned) {
        const promptBlock = blocks.find((b, i) => i !== metaIndex && b.type === "text" && typeof b.text === "string");
        const words = promptBlock ? String(promptBlock.text).trim() : "";
        if (!child) {
          this.span(at);
          if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
          if (words !== "" && this.meta?.wantPrompt && this.meta.prompt === undefined && !words.startsWith("/")) this.meta.prompt = words;
        }
      }
    }
    for (const block of blocks) {
      if (block.type === "tool_use" || block.type === "server_tool_use") {
        const name = str(block.name);
        if (!name) continue;
        const id = str(block.id) ?? str(block.execution_id) ?? "";
        const input = obj(block.input);
        const callAt = at ?? (id ? approvalTimes?.get(id) : undefined);
        this.span(callAt);
        const call: Call = { id, name, input, at: callAt };
        if (this.session.firstCall === undefined && callAt !== undefined) this.session.firstCall = callAt;
        call.touch = this.touchFrom(name, input);
        this.calls.push(call);
        if (id) {
          const list = this.pending.get(id);
          if (list) list.push(call);
          else this.pending.set(id, [call]);
        }
      } else if (block.type === "tool_result") {
        const id = str(block.tool_use_id) ?? "";
        const list = id ? this.pending.get(id) : undefined;
        const call = list?.shift();
        if (!call) continue;
        const content = typeof block.content === "string" ? block.content : "";
        call.result = { content: withoutApprovalNote(content), isError: block.is_error === true, at };
        this.span(at);
      }
    }
  }

  private resolve(p: string): string {
    if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) return path.join(os.homedir(), p.slice(2));
    return path.resolve(this.cwd, p);
  }

  /** The touch a call's arguments describe (no outcome yet). */
  private touchFrom(name: string, args: Record<string, unknown>): Touch | undefined {
    if (name === "apply_patch") {
      // apply_patch may touch several files: handled in finish (returns no single touch).
      return undefined;
    }
    if (EDIT.has(name)) {
      const file = str(args.path) ?? str(args.file_path);
      if (!file) return undefined;
      if (name === "write" || name === "write_file") {
        const lines = splitLines(typeof args.content === "string" ? args.content : "");
        const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(file)], added: lines.length, removed: 0 };
        setSignals(touch, lines, []);
        return touch;
      }
      const counts = editInputCounts(args);
      const lines = editInputLines(args);
      const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(file)], added: counts.added, removed: counts.removed };
      setSignals(touch, lines.added, lines.removed);
      return touch;
    }
    if (READ.has(name)) {
      const file = str(args.path) ?? str(args.file_path);
      return file ? { tool: name, kind: "read", paths: [this.resolve(file)] } : undefined;
    }
    if (SEARCH.has(name)) {
      const where = str(args.path) ?? str(args.directory);
      return { tool: name, kind: "search", paths: [this.resolve(where ?? ".")] };
    }
    if (RUN.has(name)) {
      const command = str(args.command) ?? str(args.cmd);
      if (!command) return undefined;
      const background = args.background === true || args.run_in_background === true || args.is_background === true;
      return { tool: name, kind: "run", paths: [], command, ...(background ? { background: true } : {}) };
    }
    return undefined;
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const call of this.calls) {
      this.session.toolCalls++;
      const touch = call.touch;
      const result = call.result;
      const at = result?.at ?? call.at;
      if (call.name === "apply_patch") {
        this.applyPatch(call, at);
        continue;
      }
      if (call.name === "execute_tools") {
        this.nestedCalls(result);
        continue;
      }
      if (call.name === "agent" && result) this.collectAgentIds(result.content);
      if (!touch) continue;
      if (at !== undefined) touch.at = at;
      const failed = result?.isError === true;
      if (touch.kind === "edit") {
        // An edit with no result yet (the session ended while it waited) is kept as asked, as the other readers do.
        if (failed) touch.failed = true;
        else if (result) this.editResult(touch, call);
      } else if (touch.kind === "read") {
        if (failed) touch.failed = true;
      } else if (touch.kind === "run") {
        this.runEnd(touch, call);
      }
      this.session.touches.push(touch);
    }
    this.calls.length = 0;
    this.pending.clear();
    return this.session;
  }

  /** An edit's line counts from the body's diff (else the input), and whether `write` made the file. */
  private editResult(touch: Touch, call: Call): void {
    const body = call.result!.content;
    const tool = call.name;
    const isWrite = tool === "write" || tool === "write_file";
    const created = isWrite && /(?:^|\n)Created .+?\(\d+ bytes\)/.test(body);
    const counts = mutationCounts(body, tool, call.input);
    if (counts.added !== touch.added || counts.removed !== touch.removed) {
      touch.added = counts.added;
      touch.removed = counts.removed;
    }
    if (created) touch.created = true;
  }

  /** One `apply_patch` call: a touch per file, from the patch / replace input and the result's `file_summaries`. */
  private applyPatch(call: Call, at: number | undefined): void {
    const result = call.result;
    const failed = result?.isError === true;
    let resultJson: Record<string, unknown> | undefined;
    try {
      const parsed = JSON.parse(result?.content ?? "");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) resultJson = parsed as Record<string, unknown>;
    } catch {
      // Not JSON: a refusal or an older error.
    }
    const summaries = Array.isArray(resultJson?.file_summaries) ? resultJson!.file_summaries.map(obj) : [];
    const byPath = new Map<string, { created: boolean; deleted: boolean }>();
    for (const s of summaries) {
      const p = str(s.path);
      if (p) byPath.set(this.resolve(p), { created: s.created === true, deleted: s.deleted === true });
    }
    const touches: Touch[] = [];
    if (Array.isArray(call.input.replace)) {
      for (const raw of call.input.replace) {
        const entry = obj(raw);
        const p = str(entry.path);
        if (!p) continue;
        const abs = this.resolve(p);
        const lines = splitLines(typeof entry.content === "string" ? entry.content : "");
        const info = byPath.get(abs);
        const touch: Touch = { tool: "apply_patch", kind: "edit", paths: [abs], added: lines.length, removed: 0 };
        setSignals(touch, lines, []);
        if (info?.created) touch.created = true;
        if (info?.deleted) touch.deleted = true;
        touches.push(touch);
      }
    } else {
      const patch = typeof call.input.patch === "string" ? call.input.patch : typeof call.input.input === "string" ? call.input.input : "";
      const fallback = str(call.input.path);
      const files = patchFiles(patch);
      if (files.length === 0 && fallback) files.push({ path: fallback, created: false, deleted: false, added: 0, removed: 0, addedLines: [], removedLines: [] });
      for (const f of files) {
        const abs = this.resolve(f.path);
        const info = byPath.get(abs);
        const touch: Touch = { tool: "apply_patch", kind: "edit", paths: [abs], added: f.added, removed: f.removed };
        setSignals(touch, f.addedLines, f.removedLines);
        if (info?.created || f.created) touch.created = true;
        if (info?.deleted || f.deleted) touch.deleted = true;
        touches.push(touch);
      }
    }
    if (touches.length === 0) return;
    for (const touch of touches) {
      if (at !== undefined) touch.at = at;
      if (failed) touch.failed = true;
      this.session.touches.push(touch);
    }
  }

  /** `execute_tools` (code mode) receipts name the nested tools called; their inputs are not in the session. */
  private nestedCalls(result: Call["result"]): void {
    if (!result || result.isError) return;
    try {
      const parsed = JSON.parse(result.content);
      const calls = obj(parsed).calls;
      if (Array.isArray(calls)) this.session.toolCalls += calls.length;
    } catch {
      // Not the JSON receipt: no nested calls counted.
    }
  }

  /** Agent ids named by an `agent` tool result (start, batch start, status, wait). */
  private collectAgentIds(content: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      return;
    }
    const visit = (value: unknown, depth: number): void => {
      if (depth > 6 || value === null || typeof value !== "object") return;
      if (Array.isArray(value)) {
        for (const item of value) visit(item, depth + 1);
        return;
      }
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (key === "agent_id" && typeof child === "string" && child.trim() !== "" && !this.agentIds.includes(child)) this.agentIds.push(child);
        else visit(child, depth + 1);
      }
    };
    visit(parsed, 0);
  }

  /** How a `bash` call ended (see the top of this file). */
  private runEnd(touch: Touch, call: Call): void {
    const result = call.result;
    if (!result) {
      touch.resultUnknown = CODEWHALE_NO_RESULT;
      return;
    }
    if (touch.background) return;
    const body = result.content;
    if (!result.isError) {
      if (/^(?:Background task started:|Still running after \d+s \()/.test(body)) {
        touch.background = true;
        return;
      }
      runResult(touch, keep(body), false);
      return;
    }
    const text = body.replace(/^Error: /, "");
    const trimmed = text.trimEnd();
    const lines = trimmed.split("\n");
    const last = (lines[lines.length - 1] ?? "").trim();
    const exit = /^Command exited with code (-?\d+)$/.exec(last);
    if (exit) {
      const code = Number(exit[1]);
      const output = keep(lines.slice(0, -1).join("\n"));
      const tests = touch.command !== undefined && checksIn(touch.command).some((c) => c.kind === "test");
      touch.failed = true;
      touch.exit = code;
      if (tests) {
        const verdict = testSummary(output);
        if (verdict) touch.summary = verdict;
      }
      return;
    }
    if (/^Command timed out after /.test(last)) {
      Object.assign(touch, { failed: true, timedOut: true });
      return;
    }
    if (/^Command aborted\./.test(last)) {
      touch.failed = true;
      const tests = touch.command !== undefined && checksIn(touch.command).some((c) => c.kind === "test");
      if (tests) {
        const verdict = testSummary(keep(text));
        if (verdict) touch.summary = verdict;
      }
      return;
    }
    // A refusal: denied, blocked, invalid input, missing field, path escape, or a validation feedback line.
    const firstLine = lines.find((l) => l.trim() !== "")?.trim() ?? "";
    const refused =
      /^Tool '[^']+' (?:was denied:|denied by user|is not available|is missing required field )/.test(firstLine) ||
      /^Invalid input for tool '/.test(firstLine) ||
      /^BLOCKED:/.test(firstLine) ||
      /^Path escapes workspace:/.test(firstLine) ||
      /^Failed to (?:authorize tool execution|validate input|locate tool|resolve path) /.test(firstLine) ||
      /^Tool '[^']+' timed out after /.test(firstLine) ||
      trimmed.includes('"side_effect_status":"not_started"');
    if (refused) {
      touch.notRun = true;
      return;
    }
    runResult(touch, keep(text), true);
  }
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** Parses a Codewhale `SavedSession` held in memory (tests, small files). */
export function parseCodewhaleSession(value: unknown, cwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new CodewhaleSession(cwd, into, meta);
  parser.addSession(obj(value));
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

function platformPath(platform: NodeJS.Platform): typeof path.posix | typeof path.win32 {
  return platform === "win32" ? path.win32 : path.posix;
}

/** Codewhale's user home (paths/src/lib.rs `user_home`): `HOME`, else `USERPROFILE`, else Windows `HOMEDRIVE`+`HOMEPATH`, else the OS. */
function codewhaleUserHome(p: typeof path.posix | typeof path.win32, env: Env): string | undefined {
  if (env.HOME && p.isAbsolute(env.HOME)) return env.HOME;
  if (env.USERPROFILE && p.isAbsolute(env.USERPROFILE)) return env.USERPROFILE;
  if (env.HOMEDRIVE && env.HOMEPATH) {
    const joined = p.join(env.HOMEDRIVE, env.HOMEPATH);
    if (p.isAbsolute(joined)) return joined;
  }
  const fallback = os.homedir();
  return fallback && p.isAbsolute(fallback) ? fallback : undefined;
}

function expandTilde(p: typeof path.posix | typeof path.win32, value: string, home: string | undefined): string | undefined {
  if (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) {
    if (!home) return undefined;
    const suffix = value.slice(1).replace(/^[/\\]+/, "");
    return suffix === "" ? home : p.join(home, ...suffix.split(/[/\\]+/).filter(Boolean));
  }
  return value;
}

/**
 * Codewhale's home (`codewhale_home`): `$VIBE_ATLAS_CODEWHALE_DIR` (ours, for tests and unusual installs; also taken
 * from this process's environment when `env` does not name it, so a test run that sets it once never reads the real
 * folder), else `$CODEWHALE_HOME` (an absolute path; `~` expanded; a relative one is refused by Codewhale and yields
 * undefined here), else `~/.codewhale`. Undefined when no home can be resolved.
 */
export function codewhaleHomeDir(env: Env = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  const ours = env.VIBE_ATLAS_CODEWHALE_DIR || process.env.VIBE_ATLAS_CODEWHALE_DIR;
  if (ours) return ours;
  const p = platformPath(platform);
  const home = codewhaleUserHome(p, env);
  const explicit = env.CODEWHALE_HOME?.trim();
  if (explicit) {
    const expanded = expandTilde(p, explicit, home);
    return expanded && p.isAbsolute(expanded) ? expanded : undefined;
  }
  return home ? p.join(home, ".codewhale") : undefined;
}

function codewhaleExplicitHome(env: Env): boolean {
  return Boolean(env.VIBE_ATLAS_CODEWHALE_DIR || process.env.VIBE_ATLAS_CODEWHALE_DIR || env.CODEWHALE_HOME?.trim());
}

async function isDir(dir: string): Promise<boolean> {
  return fs.stat(dir).then((s) => s.isDirectory()).catch(() => false);
}

/**
 * The sessions folder Codewhale reads for this machine: `<home>/sessions`; without an explicit home the legacy
 * `~/.deepseek/sessions` while `~/.codewhale/sessions` does not exist and the legacy one does (state_dirs.rs
 * `resolve_state_dir`).
 */
export async function codewhaleSessionsDir(env: Env = process.env, platform: NodeJS.Platform = process.platform): Promise<string | undefined> {
  const p = platformPath(platform);
  const home = codewhaleHomeDir(env, platform);
  if (!home) return undefined;
  const primary = p.join(home, "sessions");
  if (codewhaleExplicitHome(env)) return primary;
  if (await isDir(primary)) return primary;
  const userHome = codewhaleUserHome(p, env);
  if (userHome) {
    const legacy = p.join(userHome, ".deepseek", "sessions");
    if (await isDir(legacy)) return legacy;
  }
  return primary;
}

const SESSION_STEM = /^[0-9A-Za-z_-]+$/;

/** Reads the top-level `metadata` of a SavedSession without loading its whole transcript (bounded prefix). */
async function readMetadata(file: string): Promise<{ metadata: Record<string, unknown>; schemaVersion?: number } | undefined> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    let target = 64 * 1024;
    let text = "";
    for (;;) {
      const buffer = Buffer.alloc(target);
      const { bytesRead } = await handle.read(buffer, 0, target, 0);
      text = stripBom(buffer.toString("utf8", 0, bytesRead));
      const sv = /^\s*\{\s*"schema_version"\s*:\s*(\d+)/.exec(text);
      const schemaVersion = sv ? Number(sv[1]) : undefined;
      if (schemaVersion !== undefined && schemaVersion > 2) return undefined;
      const at = text.indexOf('"metadata"');
      if (at >= 0) {
        const colon = text.indexOf(":", at + '"metadata"'.length);
        if (colon >= 0) {
          let i = colon + 1;
          while (i < text.length && /\s/.test(text[i]!)) i++;
          if (text[i] === "{") {
            const start = i;
            let depth = 0;
            let inString = false;
            let escaped = false;
            for (; i < text.length; i++) {
              const ch = text[i]!;
              if (inString) {
                if (escaped) escaped = false;
                else if (ch === "\\") escaped = true;
                else if (ch === '"') inString = false;
                continue;
              }
              if (ch === '"') inString = true;
              else if (ch === "{") depth++;
              else if (ch === "}") {
                depth--;
                if (depth === 0) {
                  try {
                    const metadata = JSON.parse(text.slice(start, i + 1));
                    if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) return { metadata: metadata as Record<string, unknown>, schemaVersion };
                  } catch {
                    return undefined;
                  }
                  return undefined;
                }
              }
            }
          }
        }
      }
      if (bytesRead < target || target >= 16 * 1024 * 1024) return undefined;
      target = Math.min(target * 2, 16 * 1024 * 1024);
    }
  } catch {
    return undefined;
  } finally {
    await handle?.close();
  }
}

function isListedSession(metadata: Record<string, unknown>): boolean {
  if (metadata.archived === true) return false;
  if (metadata.message_count === 0) return false;
  return typeof metadata.id === "string" && metadata.id.trim() !== "" && typeof metadata.workspace === "string" && metadata.workspace.trim() !== "";
}

/** The Codewhale sessions recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findCodewhaleSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const sessionsDir = await codewhaleSessionsDir(env);
  if (!sessionsDir) return [];
  const wanted = new Set(dirs.map((d) => path.resolve(d)));
  const found: SessionFile[] = [];
  for (const name of await fs.readdir(sessionsDir).catch(() => [] as string[])) {
    if (!name.endsWith(".json")) continue;
    const stem = name.slice(0, -".json".length);
    if (!SESSION_STEM.test(stem) || stem === "session_boot_owners") continue;
    const file = path.join(sessionsDir, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    const read = await readMetadata(file);
    if (!read || !isListedSession(read.metadata)) continue;
    const workspace = String(read.metadata.workspace);
    if (!wanted.has(path.resolve(workspace))) continue;
    const id = String(read.metadata.id);
    found.push({ id, file, modified: codewhaleTime(read.metadata.updated_at) ?? stat.mtimeMs, agent: "codewhale", cwd: workspace });
  }
  return found.sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Codewhale sessions on this machine, newest first. */
export async function newestCodewhaleFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const sessionsDir = await codewhaleSessionsDir(env);
  if (!sessionsDir) return [];
  const newest = new Map<string, number>();
  for (const name of await fs.readdir(sessionsDir).catch(() => [] as string[])) {
    if (!name.endsWith(".json")) continue;
    const stem = name.slice(0, -".json".length);
    if (!SESSION_STEM.test(stem) || stem === "session_boot_owners") continue;
    const file = path.join(sessionsDir, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    const read = await readMetadata(file);
    if (!read || !isListedSession(read.metadata)) continue;
    const workspace = String(read.metadata.workspace);
    const modified = codewhaleTime(read.metadata.updated_at) ?? stat.mtimeMs;
    if (modified > (newest.get(workspace) ?? 0)) newest.set(workspace, modified);
  }
  return [...newest.entries()].map(([dir, modified]) => ({ dir, modified })).sort((a, b) => b.modified - a.modified).slice(0, max);
}

/** Whether a file given by path is a Codewhale saved session: a compact JSON object starting with `schema_version` and `metadata`. */
export async function isCodewhaleSession(file: string): Promise<boolean> {
  if (!file.endsWith(".json")) return false;
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const text = stripBom(buffer.toString("utf8", 0, bytesRead));
    return /^\s*\{\s*"schema_version"\s*:\s*\d+\s*,\s*"metadata"\s*:\s*\{/.test(text) && /"workspace"\s*:/.test(text) && /"id"\s*:/.test(text);
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** Approval receipts of a session (`<id>/approval_receipts.jsonl`): each call id's latest record time. */
async function approvalTimes(sessionFile: string, id: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const file = path.join(path.dirname(sessionFile), id, "approval_receipts.jsonl");
  await forEachLine(file, (line) => {
    if (!line.trim()) return;
    let r: Record<string, unknown>;
    try {
      r = obj(JSON.parse(line));
    } catch {
      return;
    }
    const callId = str(r.tool_call_id);
    const at = codewhaleTime(r.created_at);
    if (callId && at !== undefined && r.phase === "decided") out.set(callId, at);
  }).catch(() => undefined);
  if (out.size > 0) return out;
  await forEachLine(file, (line) => {
    if (!line.trim()) return;
    let r: Record<string, unknown>;
    try {
      r = obj(JSON.parse(line));
    } catch {
      return;
    }
    const callId = str(r.tool_call_id);
    const at = codewhaleTime(r.created_at);
    if (callId && at !== undefined && !out.has(callId)) out.set(callId, at);
  }).catch(() => undefined);
  return out;
}

/** Reads a Codewhale session file (and its sub-agents' transcript artifacts, when present). */
export async function loadCodewhaleSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const empty = (): ParsedSession => ({ id: session.id, agent: "codewhale", cwd: session.cwd ?? fallbackCwd, toolCalls: 0, subagents: 0, touches: [], ...(session.modified > 0 ? { end: session.modified } : {}) });
  let root: Record<string, unknown>;
  try {
    root = obj(JSON.parse(stripBom(await fs.readFile(session.file, "utf8"))));
  } catch {
    return empty();
  }
  const metadata = obj(root.metadata);
  const cwd = str(metadata.workspace) ? path.resolve(String(metadata.workspace)) : session.cwd ?? fallbackCwd;
  const id = str(metadata.id) ?? session.id;
  const parser = new CodewhaleSession(cwd, undefined, meta);
  const times = await approvalTimes(session.file, id);
  parser.addSession(root, { approvalTimes: times });
  const parsed = parser.finish();
  parsed.id = id;
  if (parsed.cwd === undefined) parsed.cwd = cwd;
  // Sub-agents' transcript artifacts: <workspace>/.codewhale/state/subagent-transcripts/<sha256(agent_id)>.jsonl.
  const seen = new Set<string>();
  const queue = [...parser.agentIds];
  while (queue.length > 0 && seen.size < 64) {
    const agentId = queue.shift()!;
    if (seen.has(agentId)) continue;
    seen.add(agentId);
    const digest = createHash("sha256").update(agentId, "utf8").digest("hex");
    const file = path.join(cwd, ".codewhale", "state", "subagent-transcripts", `${digest}.jsonl`);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    const before = parsed.toolCalls;
    const child = new CodewhaleSession(cwd, parsed);
    let headerOk = false;
    await forEachLine(file, (line) => {
      if (!line.trim()) return;
      let record: Record<string, unknown>;
      try {
        record = obj(JSON.parse(line));
      } catch {
        return;
      }
      if (record.kind === "subagent_transcript_header") {
        headerOk = record.agent_id === agentId;
        return;
      }
      if (headerOk && record.kind === "message") {
        const message = obj(record.message);
        const role = str(message.role) ?? "system";
        const content = Array.isArray(message.content) ? message.content : [];
        // Reuse the message reader: a one-message session, no times.
        child.addSession({ messages: [{ role, content }] }, { child: true });
      }
    }).catch(() => undefined);
    child.finish();
    if (parsed.toolCalls > before) parsed.subagents++;
    for (const id of child.agentIds) if (!seen.has(id)) queue.push(id);
  }
  if (parsed.touches.length > 1 && parsed.touches.every((t) => t.at !== undefined)) parsed.touches.sort((a, b) => a.at! - b.at!);
  return parsed;
}
