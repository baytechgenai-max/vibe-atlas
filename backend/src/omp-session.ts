/**
 * oh-my-pi sessions for `recap`: what an oh-my-pi (`omp`) session touched, read from its JSONL session file.
 *
 * oh-my-pi (github.com/can1357/oh-my-pi) is a fork of pi (github.com/earendil-works/pi) and keeps pi's JSONL
 * session format. Read at tag v19.8.8 (commit 70577af35713198c959a130d1bc7b650e6d0d3ad, 2026-12-21):
 * packages/utils/src/dirs.ts, packages/coding-agent/src/session/{session-paths.ts, session-entries.ts,
 * session-loader.ts, session-title-slot.ts, session-header-id.ts, session-manager.ts}, packages/ai/src/types.ts,
 * packages/coding-agent/src/edit/{schemas.ts, index.ts}, src/tools/{bash.ts, write.ts, read.ts, grep.ts, glob.ts,
 * details/edit.ts, details/bash.ts}, src/task/structured-subagent.ts, docs/{session.md, mcp-config.md}, and its
 * checked-in session fixtures (packages/coding-agent/test/fixtures/large-session.jsonl, before-compaction.jsonl).
 * oh-my-pi was not installed or run here; the test fixtures are hand-written from those sources.
 *
 * Where:
 *
 *     <agent dir>/sessions/<encoded-cwd>/<time>_<session id>.jsonl        (top-level session)
 *     <agent dir>/sessions/<encoded-cwd>/<time>_<session id>/<agent id>.jsonl   (sub-agent's own transcript)
 *
 * `<agent dir>` is `$VIBE_ATLAS_OMP_DIR` (ours, for tests and unusual installs), else `$PI_CODING_AGENT_DIR` when
 * set (as it is: resolved from the current folder), else `<config root>/profiles/<profile>/agent` when a named
 * profile is active (`OMP_PROFILE`, else `PI_PROFILE`; "default" or empty is none), else `<config root>/agent`,
 * where `<config root>` is `~/<PI_CONFIG_DIR or ".omp">`. On macOS and Linux, when the default profile is active
 * and `$XDG_DATA_HOME/omp` exists (after `omp config init-xdg`), sessions live under `$XDG_DATA_HOME/omp/sessions`
 * instead (dirs.ts, DirResolver). `<encoded-cwd>` is `-<relative>` under the home folder, `-tmp-<relative>` under
 * the temp folder, else `--<absolute>--` with `/`, `\` and `:` turned into `-`; older versions wrote the
 * absolute form for every folder and a hashed `<scope>-<basename>-<sha256>` name (17.2.5-17.2.8). The session
 * header's `cwd` is the folder it ran in, so sessions are found by reading it rather than by the bucket name.
 *
 * A session file is JSONL:
 *
 * - since v3 (17.2.9+), the first line is a fixed-width 256-byte title slot, `{ type: "title", v: 1, title,
 *   source?: "user" | "auto", updatedAt, pad }`; older files begin with the header;
 * - the header `{ type: "session", version, id, timestamp, cwd, title?, titleSource?, parentSession?,
 *   forkTrigger?, forkedAt?, branchOf?, ... }`;
 * - then entries `{ type, id, parentId, timestamp, ... }` forming a tree (a rewind or edit in place branches;
 *   file order is append order). `type: "message"` carries `message: { role, content, ... }`:
 *   `user` (text blocks or a string), `assistant` (content blocks: `text`, `thinking`, and `toolCall` blocks
 *   `{ type: "toolCall", id, name, arguments }`), and `toolResult` `{ role: "toolResult", toolCallId, toolName,
 *   content: [{ type: "text", text }], isError, details? }`; `bashExecution` messages are the person's own `!`
 *   commands and are not the agent's calls. Other entry types (`model_change`, `thinking_level_change`,
 *   `compaction`, `title_change`, `model_usage`, `custom`, ...) carry no tool calls.
 *
 * Only the active branch is read: the parent chain of the last entry in the file. A fork's copied turns keep
 * their entry ids from the parent file; when the parent file is beside it (`parentSession`), those ids are
 * skipped (an automatic fork whose parent is gone skips the prefix up to `forkedAt` instead).
 *
 * The tools that matter here (names as in tools/builtin-names.ts):
 *
 * - edits: `edit` and `write`. `edit` replaces text with `{ path, old_string, new_string, replace_all? }` in its
 *   default replace mode (older sessions store `oldText` / `newText`, or `edits: [{ oldText, newText }]`), and in
 *   its other modes carries `{ path, edits: [{ op?: "create" | "delete" | "update", rename?, diff? }] }` (patch),
 *   or `{ input }` (apply_patch, hashline, sloppy, magic). Line counts come from the result's `details.diff`
 *   (omp's line-numbered diff: `+` / `-` leading lines), else from the arguments; `details.op` / `perFileResults`
 *   tell a created or deleted file. `write` is `{ path, content }`, its lines all added. `ast_edit` is an edit.
 * - reads: `read` `{ path }`; searches: `grep` `{ pattern, path? }`, `glob` `{ pattern, path? }`, `ast_grep`.
 * - commands: `bash` `{ command, timeout? }`. Its result: on success `content` text (exit code 0); on failure
 *   `isError: true`, the notice `[exit code N]` at the end and `details.exitCode`; a timeout is `isError: true`
 *   with `details.timedOut` and `[timed out after Ns]`; background job notices name `details.backgroundJobs`.
 *
 * What the file does not say, and so what an oh-my-pi recap cannot know:
 * - a call whose result never came (the session ended while it ran): a command is "unknown" with that reason;
 * - a command's exit code when a failed run's result kept neither `details.exitCode` nor an exit line: "unknown"
 *   is not claimed; the run is shown as failed without an exit code;
 * - line counts of a freeform edit (`{ input }`: hashline, apply_patch, sloppy or magic) whose result carries
 *   no per-file diff; its file is still listed when a path can be read from the input header.
 *
 * Sub-agents (`task` tool) write their own transcript beside the parent's (`<parent stem>/<agent id>.jsonl` in
 * the parent's artifacts folder, task/structured-subagent.ts `leaseArtifacts`); they are read with the parent,
 * each counted once.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its test
 * summary. Parsing is pure ({@link OmpSession}); the disk is touched only by {@link findOmpSessions},
 * {@link isOmpSession}, {@link newestOmpFolders} and {@link loadOmpSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { testSignals } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a command's outcome is unknown when its result never came. */
export const OMP_NO_RESULT = "oh-my-pi's session file has the call but no result (the session ended while it ran)";
/** Why a command's outcome is unknown when oh-my-pi kept a failed result without an exit code. */
export const OMP_NO_EXIT = "oh-my-pi kept the command's result without its exit code";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

const EDIT = new Set(["edit", "write", "ast_edit"]);
const READ = new Set(["read"]);
const SEARCH = new Set(["grep", "glob", "ast_grep"]);
const RUN = new Set(["bash"]);

/** Automatic fork triggers: the prefix up to `forkedAt` was copied from the parent session. */
const AUTOMATIC_FORK = new Set(["rewind", "edit", "retry"]);
/** Fork triggers whose copied entries came from the parent file. */
const COPIED_FORK = new Set(["fork", "btw", "rewind", "edit", "retry"]);

function time(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return validTime(Math.round(value));
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Keeps the start and the end of a long output: a test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

/** A tool result's `content` as text (a string, or content blocks). */
function contentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map((b) => (obj(b).type === "text" && typeof obj(b).text === "string" ? (obj(b).text as string) : "")).join("");
}

/** A user message's text (a string, or content blocks). */
function userText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map((b) => (obj(b).type === "text" && typeof obj(b).text === "string" ? (obj(b).text as string) : "")).join(" ");
}

/** Lines as a write writes them: a trailing newline does not make an extra line. */
function contentLines(value: unknown): string[] {
  return typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : [];
}

/** One tool call waiting for its result. */
interface Call {
  name: string;
  args: Record<string, unknown>;
  at?: number;
  touch?: Touch;
  /** Extra edit touches (patch mode, multi-file results) attached when the result comes. */
  extra?: Touch[];
  result?: Record<string, unknown>;
}

/**
 * Reads an oh-my-pi session JSONL record by record. Feed every line to {@link line}, then call {@link finish}.
 */
export class OmpSession {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly pending = new Map<string, Call>();
  private readonly entries: { id?: string; parentId?: string | null; type?: string; record: Record<string, unknown> }[] = [];
  private header: Record<string, unknown> = {};
  private slotTitle: { title: string; source?: string } | undefined;
  private lastTitleChange: { title: string; source?: string } | undefined;
  private skipIds: ReadonlySet<string> | undefined;
  private forkedAt: string | null | undefined;
  private sawHeader = false;
  private nextTouch: Touch[] = [];
  /** A sub-agent's transcript read into its parent's session: its header must not replace the parent's id. */
  private readonly ownId: boolean;

  constructor(
    private readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
    options: { skipIds?: ReadonlySet<string>; forkedAt?: string | null } = {},
  ) {
    this.forkedAt = options.forkedAt;
    this.session = into ?? { id: "", agent: "omp", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "omp";
    this.skipIds = options.skipIds;
    this.ownId = into === undefined;
  }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  /** One JSONL line; false when it is not a record. */
  line(text: string): boolean {
    if (!text.trim()) return false;
    let record: unknown;
    try {
      record = JSON.parse(text);
    } catch {
      return false;
    }
    const r = obj(record);
    if (r.type === "title" && r.v === 1 && typeof r.title === "string") {
      this.slotTitle = { title: r.title, ...(typeof r.source === "string" ? { source: r.source } : {}) };
      return false;
    }
    if (!this.sawHeader && r.type === "session" && typeof r.id === "string") {
      this.sawHeader = true;
      this.header = r;
      if (this.ownId) this.session.id = r.id;
      if (typeof r.cwd === "string" && r.cwd.trim() !== "") this.session.cwd = r.cwd;
      return true;
    }
    if (!this.sawHeader) return false;
    if (r.type === "title_change" && typeof r.title === "string") {
      this.lastTitleChange = { title: r.title, ...(typeof r.source === "string" ? { source: r.source } : {}) };
      return true;
    }
    this.entries.push({
      ...(typeof r.id === "string" ? { id: r.id } : {}),
      ...(typeof r.parentId === "string" || r.parentId === null ? { parentId: r.parentId as string | null } : {}),
      ...(typeof r.type === "string" ? { type: r.type } : {}),
      record: r,
    });
    return true;
  }

  /** The entry indices of the active branch: the parent chain of the last entry, in file order. */
  private branch(): number[] {
    const n = this.entries.length;
    if (n === 0) return [];
    const hasTree = this.entries.some((e) => e.id !== undefined);
    if (!hasTree) return this.entries.map((_, i) => i);
    const at = new Map<string, number>();
    this.entries.forEach((e, i) => {
      if (e.id !== undefined && !at.has(e.id)) at.set(e.id, i);
    });
    let current: number | undefined = n - 1;
    const chain = new Set<number>();
    while (current !== undefined && !chain.has(current)) {
      chain.add(current);
      const parentId: string | null | undefined = this.entries[current]!.parentId;
      current = parentId === undefined || parentId === null ? undefined : at.get(parentId);
      // An entry with no id (legacy mix) ends the chain: keep what came before it in file order.
      if (current === undefined && this.entries[current!] === undefined) break;
    }
    const indices = this.entries.map((_, i) => i).filter((i) => chain.has(i) || this.entries[i]!.id === undefined);
    // A fork: turns copied from the parent session ran there.
    if (this.skipIds && this.skipIds.size > 0) return indices.filter((i) => !(this.entries[i]!.id !== undefined && this.skipIds!.has(this.entries[i]!.id!)));
    if (typeof this.forkedAt === "string") {
      const end = this.entries.findIndex((e) => e.id === this.forkedAt);
      if (end >= 0) return indices.filter((i) => i > end);
    }
    return indices;
  }

  private resolve(p: string): string {
    if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) return path.join(os.homedir(), p.slice(2));
    return path.resolve(this.cwd, p);
  }

  private isFilePath(p: string): boolean {
    return !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(p);
  }

  private prompt(message: Record<string, unknown>, at: number | undefined): void {
    if (message.synthetic === true || message.steering === true) return;
    const words = userText(message.content).trim();
    if (words === "") return;
    this.span(at);
    if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
    if (this.meta?.wantPrompt && this.meta.prompt === undefined && !words.startsWith("/")) this.meta.prompt = words;
  }

  /** The lines of an edit call's arguments, when they say (replace style). */
  private editLines(name: string, args: Record<string, unknown>): { added: string[]; removed: string[] } | null {
    const split = (v: unknown) => contentLines(v);
    if (name === "write") return { added: split(args.content), removed: [] };
    const oldS = args.old_string ?? args.oldText;
    const newS = args.new_string ?? args.newText;
    if (typeof oldS === "string" || typeof newS === "string") {
      const oldT = typeof oldS === "string" ? oldS : "";
      const newT = typeof newS === "string" ? newS : "";
      return { added: split(newT), removed: split(oldT) };
    }
    if (Array.isArray(args.edits)) {
      const added: string[] = [];
      const removed: string[] = [];
      let any = false;
      for (const raw of args.edits) {
        const e = obj(raw);
        const o = e.old_string ?? e.oldText;
        const nw = e.new_string ?? e.newText;
        if (typeof o === "string" || typeof nw === "string") {
          any = true;
          removed.push(...split(o));
          added.push(...split(nw));
        } else if (typeof e.diff === "string") {
          // Patch mode: a unified-ish diff per file entry.
          any = true;
          for (const l of e.diff.split("\n")) {
            if (l.startsWith("+") && !l.startsWith("+++")) added.push(l.slice(1));
            else if (l.startsWith("-") && !l.startsWith("---")) removed.push(l.slice(1));
          }
        }
      }
      if (any) return { added, removed };
    }
    return null;
  }

  private touchFrom(call: Call): Touch | undefined {
    const { name, args } = call;
    if (EDIT.has(name)) {
      if (name === "write") {
        const file = str(args.path);
        if (!file || !this.isFilePath(file)) return undefined;
        const lines = contentLines(args.content);
        const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(file)], added: lines.length, removed: 0 };
        setSignals(touch, lines, []);
        return touch;
      }
      if (name === "edit" && typeof args.input === "string") {
        // Freeform edit modes (apply_patch, hashline, sloppy, magic): find the paths in the header lines.
        const paths = freeformPaths(args.input).map((p) => this.resolve(p));
        if (paths.length === 0) return undefined;
        const [first, ...rest] = paths;
        this.nextTouch = rest.map((p) => ({ tool: name, kind: "edit" as const, paths: [p] }));
        return { tool: name, kind: "edit", paths: [first!] };
      }
      if (name === "ast_edit") {
        const file = str(args.path) ?? str(args.file);
        return file && this.isFilePath(file) ? { tool: name, kind: "edit", paths: [this.resolve(file)] } : undefined;
      }
      // edit: patch mode carries { path, edits: [...] }; replace carries { path, old_string, new_string }.
      const file = str(args.path);
      if (!file || !this.isFilePath(file)) return undefined;
      const patchEdits = Array.isArray(args.edits) ? args.edits.map(obj) : [];
      const lines = this.editLines(name, args);
      const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(file)] };
      if (lines) {
        touch.added = lines.added.length;
        touch.removed = lines.removed.length;
        setSignals(touch, lines.added, lines.removed);
      }
      if (patchEdits.some((e) => e.op === "create")) touch.created = true;
      if (patchEdits.some((e) => e.op === "delete")) touch.deleted = true;
      return touch;
    }
    if (READ.has(name)) {
      const file = str(args.path);
      if (!file) return undefined;
      const filePart = file.replace(/:\d[\d-]*(?::\d+)?$/, "");
      if (!this.isFilePath(filePart)) return undefined;
      return { tool: name, kind: "read", paths: [this.resolve(filePart)] };
    }
    if (SEARCH.has(name)) {
      const p = str(args.path) ?? (Array.isArray(args.paths) && typeof args.paths[0] === "string" ? args.paths[0] : undefined);
      const where = p && this.isFilePath(p) ? this.resolve(p.replace(/:\d[\d-]*(?::\d+)?$/, "")) : this.cwd;
      return { tool: name, kind: "search", paths: [where] };
    }
    if (RUN.has(name)) {
      const command = str(args.command);
      if (!command) return undefined;
      const background = args.run_in_background === true || args.background === true;
      return { tool: name, kind: "run", paths: [], command, ...(background ? { background: true } : {}) };
    }
    return undefined;
  }

  /** A tool call (assistant `toolCall` block). */
  private call(block: Record<string, unknown>, at: number | undefined): void {
    const name = str(block.name);
    if (!name) return;
    let args: Record<string, unknown> = {};
    if (typeof block.arguments === "string" && block.arguments.trim() !== "") {
      try {
        args = obj(JSON.parse(block.arguments));
      } catch {
        args = {};
      }
    } else if (block.arguments && typeof block.arguments === "object") args = obj(block.arguments);
    const call: Call = { name, args, at };
    this.span(at);
    call.touch = this.touchFrom(call);
    if (this.nextTouch.length > 0) {
      call.extra = this.nextTouch;
      this.nextTouch = [];
    }
    this.calls.push(call);
    const id = str(block.id);
    if (id) this.pending.set(id, call);
  }

  /** A `toolResult` message. */
  private result(message: Record<string, unknown>, at: number | undefined): void {
    const id = str(message.toolCallId);
    const call = id ? this.pending.get(id) : undefined;
    if (!call || !id) return;
    this.pending.delete(id);
    this.span(at);
    if (at !== undefined) call.at = at;
    call.result = message;
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const idx of this.branch()) {
      const e = this.entries[idx]!;
      const r = e.record;
      const at = time(obj(r.message).timestamp) ?? time(r.timestamp);
      if (r.type === "message") {
        const message = obj(r.message);
        if (message.role === "user") this.prompt(message, at);
        else if (message.role === "assistant") {
          this.span(at);
          for (const block of Array.isArray(message.content) ? message.content.map(obj) : []) {
            if (block.type === "toolCall") this.call(block, at);
          }
        } else if (message.role === "toolResult") this.result(message, at);
      }
    }
    for (const call of this.calls) {
      this.session.toolCalls++;
      this.span(call.at);
      if (call.at !== undefined && (this.session.firstCall === undefined || call.at < this.session.firstCall)) this.session.firstCall = call.at;
      const touches = [...(call.touch ? [call.touch] : []), ...(call.extra ?? [])];
      if (touches.length === 0) continue;
      const failed = call.result?.isError === true;
      for (const touch of touches) {
        if (call.at !== undefined) touch.at = call.at;
        if (touch.kind === "edit") {
          if (failed) touch.failed = true;
          else if (call.result) this.editResult(touch, call, touches.length === 1);
        } else if (touch.kind === "read") {
          if (failed) touch.failed = true;
        } else if (touch.kind === "run") {
          this.runEnd(touch, call);
        }
        this.session.touches.push(touch);
      }
    }
    // Title: the title slot first, then the header's, then the last title_change entry.
    const source = str(this.header.titleSource);
    const headerTitle = str(this.header.title);
    const title = str(this.slotTitle?.title) ?? headerTitle ?? str(this.lastTitleChange?.title);
    if (this.meta && title) {
      this.meta.title = title.trim();
      const kind = this.slotTitle?.source ?? source ?? this.lastTitleChange?.source;
      this.meta.titleKind = kind === "user" ? "custom" : "ai";
    }
    this.session.cwd ??= this.cwd;
    return this.session;
  }

  /** An edit's line counts from oh-my-pi's diff in the result details, and created/deleted from them. */
  private editResult(touch: Touch, call: Call, _single: boolean): void {
    const details = obj(call.result?.details);
    const perFile = Array.isArray(details.perFileResults) ? details.perFileResults.map(obj) : [];
    const entry = perFile.length > 0 ? perFile.find((f) => str(f.path) && path.resolve(this.cwd, str(f.path)!) === touch.paths[0]) ?? perFile[0] : undefined;
    const d = entry ?? details;
    if (d.op === "create") touch.created = true;
    if (d.op === "delete") touch.deleted = true;
    const file = str(d.path) ?? (typeof d.move === "string" ? d.move : undefined);
    if (entry && file && this.isFilePath(file)) touch.paths = [this.resolve(file)];
    const diff = typeof d.diff === "string" ? d.diff : undefined;
    if (diff !== undefined) {
      // omp's diff: changed lines lead with "+" / "-" (then a space and the line number in its display form).
      const added: string[] = [];
      const removed: string[] = [];
      for (const line of diff.split("\n")) {
        if (line.startsWith("+")) added.push(line.replace(/^\+\s*\d*\s?/, ""));
        else if (line.startsWith("-")) removed.push(line.replace(/^-\s*\d*\s?/, ""));
      }
      touch.added = added.length;
      touch.removed = removed.length;
      setSignals(touch, added, removed);
      return;
    }
    if (typeof d.oldText === "string" && typeof d.newText === "string") {
      const c = textDiffCounts(d.oldText, d.newText);
      touch.added = c.added;
      touch.removed = c.removed;
      const oldLines = contentLines(d.oldText);
      const newLines = contentLines(d.newText);
      setSignals(touch, newLines, oldLines);
    }
  }

  /** How a `bash` call ended (see the top of this file). */
  private runEnd(touch: Touch, call: Call): void {
    const message = call.result;
    if (!message) {
      touch.resultUnknown = OMP_NO_RESULT;
      return;
    }
    const details = obj(message.details);
    const background = Array.isArray(details.backgroundJobs) && details.backgroundJobs.length > 0;
    if (background) {
      touch.background = true;
      return;
    }
    const text = keep(contentText(message.content));
    if (details.timedOut === true) {
      touch.failed = true;
      touch.timedOut = true;
      return;
    }
    const isError = message.isError === true;
    if (!isError) {
      runResult(touch, text, false);
      return;
    }
    const code = typeof details.exitCode === "number" ? details.exitCode : exitCodeNotice(text);
    if (code !== undefined) {
      // A known exit code: record it even though omp's notice ("[exit code N]") is not one the shared parser reads.
      runResult(touch, text, true);
      touch.exit = code;
      delete touch.notRun;
      return;
    }
    if (/timed out\b/i.test(text.slice(0, 300))) {
      touch.failed = true;
      touch.timedOut = true;
      return;
    }
    runResult(touch, text, true);
  }
}

/** The exit code in oh-my-pi's bash result text: `[exit code N]` (v19.8.8) or older `Command exited with code N`. */
export function exitCodeNotice(text: string): number | undefined {
  const m = /(?:^|\n)[ \t]*\[exit code (-?\d+)\]\s*$/.exec(text) ?? /(?:^|\n)[ \t]*(?:Command exited with code|Process exited with code|Exit code:?)[ \t]+(-?\d+)\b/.exec(text);
  return m ? Number(m[1]) : undefined;
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** Paths named by a freeform edit input (apply_patch headers, hashline `[...]` sections); best effort. */
export function freeformPaths(input: string): string[] {
  const out: string[] = [];
  for (const line of input.split("\n")) {
    const ap = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line.trim());
    if (ap) {
      out.push(ap[1]!.trim());
      continue;
    }
    const hl = /^\[([^\]\n]+?)(?:#[0-9a-fA-F]+)?\]\s*$/.exec(line.trim());
    if (hl) {
      const p = hl[1]!.trim();
      if (p && !p.startsWith("@@")) out.push(p);
    }
  }
  return [...new Set(out)];
}

/** Parses a whole omp session file held in memory (tests, small files). */
export function parseOmpSession(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta, options?: { skipIds?: ReadonlySet<string>; forkedAt?: string | null }): ParsedSession {
  const parser = new OmpSession(cwd, into, meta, options);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  if ((parser as unknown as { sawHeader: boolean }).sawHeader === false) return parser.session;
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Where sessions live

type Env = Record<string, string | undefined>;

/** Whether the default-profile XDG data folder applies: macOS and Linux, when `$XDG_DATA_HOME/omp` exists. */
function xdgDataDir(env: Env, platform: NodeJS.Platform, profile: string | undefined, agentOverride: string | undefined): string | undefined {
  if (platform !== "linux" && platform !== "darwin") return undefined;
  if (agentOverride || profile) return undefined;
  const value = env.XDG_DATA_HOME;
  if (!value) return undefined;
  // XDG is a macOS/Linux rule (the check above), so the POSIX joiner is the one for these paths.
  return path.posix.join(value, "omp");
}

/** The normalized profile name from `OMP_PROFILE` (else the legacy `PI_PROFILE`): "default" or empty is none. */
export function ompProfile(env: Env = process.env): string | undefined {
  const raw = env.OMP_PROFILE !== undefined ? env.OMP_PROFILE : env.PI_PROFILE;
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name || name === "default") return undefined;
  if (name === "." || name === ".." || !/^[A-Za-z0-9._-]+$/.test(name)) return undefined;
  return name;
}

/**
 * oh-my-pi's agent folder (dirs.ts `getAgentDir`): `$VIBE_ATLAS_OMP_DIR` (ours, for tests and unusual installs; also
 * taken from this process's environment when `env` does not name it), else `$PI_CODING_AGENT_DIR` (resolved from
 * `cwd`, no profile), else `<config root>/profiles/<profile>/agent` or `<config root>/agent`, where `<config root>`
 * is `~/<PI_CONFIG_DIR or ".omp">`.
 */
export function ompAgentDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): string {
  const ours = env.VIBE_ATLAS_OMP_DIR || process.env.VIBE_ATLAS_OMP_DIR;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();
  const profile = ompProfile(env);
  const root = p.join(home, env.PI_CONFIG_DIR || ".omp");
  if (profile) return p.join(root, "profiles", profile, "agent");
  if (env.PI_CODING_AGENT_DIR) return p.resolve(cwd, env.PI_CODING_AGENT_DIR);
  return p.join(root, "agent");
}

/** oh-my-pi's sessions folder: `<agent dir>/sessions`, or `$XDG_DATA_HOME/omp/sessions` once migrated (see top). */
export function ompSessionsDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): string {
  const ours = env.VIBE_ATLAS_OMP_DIR || process.env.VIBE_ATLAS_OMP_DIR;
  const p = platform === "win32" ? path.win32 : path.posix;
  if (ours) return p.join(ours, "sessions");
  const profile = ompProfile(env);
  const data = xdgDataDir(env, platform, profile, env.PI_CODING_AGENT_DIR);
  if (data) return p.join(data, "sessions");
  return p.join(ompAgentDir(env, platform, cwd), "sessions");
}

/** oh-my-pi's bucket name for a folder: `-<relative to home>`, `-tmp-<relative to tmp>`, else `--<absolute>--`. */
export function ompSessionDirName(cwd: string, platform: NodeJS.Platform = process.platform, home?: string, tmp?: string): string {
  const p = platform === "win32" ? path.win32 : path.posix;
  const h = home ?? (platform === "win32" ? process.env.USERPROFILE || process.env.HOME : process.env.HOME || process.env.USERPROFILE) ?? os.homedir();
  const t = tmp ?? os.tmpdir();
  const enc = (value: string) => value.replace(/[/\\:]/g, "-");
  const rel = (root: string, target: string) => p.relative(root, target);
  const within = (r: string) => r === "" || (!r.startsWith("..") && !p.isAbsolute(r));
  const c = p.resolve(cwd);
  const tr = rel(p.resolve(t), c);
  if (within(tr)) {
    const name = rel(p.resolve(h), c);
    return within(name) ? `-${enc(name)}` : `-tmp-${enc(tr)}`;
  }
  const hr = rel(p.resolve(h), c);
  if (within(hr)) return `-${enc(hr)}`;
  return `--${enc(c.replace(/^[/\\]/, ""))}--`;
}

/** The header of an oh-my-pi session file (past the optional title slot), read from its first lines. */
async function readHeader(file: string): Promise<{ header: Record<string, unknown>; titleSlot?: { title: string; source?: string } } | undefined> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const lines = stripBom(buffer.toString("utf8", 0, bytesRead)).split("\n");
    let slot: { title: string; source?: string } | undefined;
    for (let i = 0; i < lines.length && i < 4; i++) {
      const line = lines[i]!.trim();
      if (!line) continue;
      let r: Record<string, unknown>;
      try {
        r = obj(JSON.parse(line));
      } catch {
        return undefined;
      }
      if (r.type === "title" && r.v === 1 && typeof r.title === "string") {
        slot = { title: r.title, ...(typeof r.source === "string" ? { source: r.source } : {}) };
        continue;
      }
      if (r.type === "session" && typeof r.id === "string") return { header: r, ...(slot ? { titleSlot: slot } : {}) };
      return undefined;
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    await handle?.close();
  }
}

const MARKER_KEYS = ["title", "titleSource", "origin", "additionalDirectories", "forkTrigger", "forkedAt", "branchOf", "continuationOf", "previousSessionFiles", "providerPromptCacheKey", "taskPromptCacheKey", "forkBaseline", "inheritedThroughEntryId"];

/**
 * Whether a file is an oh-my-pi session JSONL: its first line is the fixed-width title slot, or its header carries
 * an oh-my-pi-only field, or it lives under an `.omp/agent/sessions` folder. (A plain pi v3 header without those
 * is left to pi's own reader: oh-my-pi is a fork and old files share pi's exact shape.)
 */
export async function isOmpSession(file: string): Promise<boolean> {
  const read = await readHeader(file);
  if (!read) return false;
  if (read.titleSlot) return true;
  if (MARKER_KEYS.some((k) => read.header[k] !== undefined)) return true;
  const parts = path.resolve(file).split(path.sep);
  const at = parts.indexOf(".omp");
  return at >= 0 && parts[at + 1] === "agent" && parts[at + 2] === "sessions";
}

/** Sub-agent transcripts beside a session file: `<dir>/<stem>/<agent id>.jsonl`. */
async function subagentFiles(file: string): Promise<string[]> {
  const dir = file.endsWith(".jsonl") ? file.slice(0, -".jsonl".length) : `${file}.artifacts`;
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  return names.filter((n) => n.endsWith(".jsonl")).sort().map((n) => path.join(dir, n));
}

function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

async function canonical(p: string): Promise<string> {
  const resolved = path.resolve(p);
  const real = await fs.realpath(resolved).catch(() => resolved);
  return real;
}

/** Every top-level oh-my-pi session file under the sessions folder, newest first. */
async function allSessionFiles(root: string): Promise<{ file: string; modified: number }[]> {
  const out: { file: string; modified: number }[] = [];
  for (const bucket of await fs.readdir(root, { withFileTypes: true }).catch(() => [] as import("node:fs").Dirent[])) {
    if (!bucket.isDirectory()) continue;
    const dir = path.join(root, bucket.name);
    for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
      if (!name.endsWith(".jsonl")) continue;
      const file = path.join(dir, name);
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.isFile()) out.push({ file, modified: stat.mtimeMs });
    }
  }
  return out.sort((a, b) => b.modified - a.modified);
}

/** The oh-my-pi sessions recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findOmpSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const root = ompSessionsDir(env);
  const targets = await Promise.all(dirs.map((d) => canonical(d)));
  const found: SessionFile[] = [];
  for (const { file, modified } of await allSessionFiles(root)) {
    const read = await readHeader(file);
    if (!read) continue;
    const cwd = str(read.header.cwd);
    if (!cwd) continue;
    const c = await canonical(cwd);
    if (!targets.some((t) => samePath(t, c))) continue;
    const children = await subagentFiles(file);
    const id = read.header.id as string;
    found.push({ id, file, modified, agent: "omp", cwd, ...(children.length > 0 ? { children } : {}) });
  }
  return found;
}

/** The folders of the newest oh-my-pi sessions on this machine (from their headers' cwd), newest first. */
export async function newestOmpFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const root = ompSessionsDir(env);
  const out: { dir: string; modified: number }[] = [];
  const seen = new Set<string>();
  for (const { file, modified } of (await allSessionFiles(root)).slice(0, max * 6)) {
    if (out.length >= max) break;
    const read = await readHeader(file);
    const cwd = str(read?.header.cwd);
    if (cwd && !seen.has(cwd)) {
      seen.add(cwd);
      out.push({ dir: cwd, modified });
    }
  }
  return out;
}

/** Entry ids of a parent session file (for skipping a fork's copied turns). */
async function entryIds(file: string): Promise<Set<string>> {
  const ids = new Set<string>();
  await forEachLine(file, (line) => {
    if (!line.trim()) return;
    try {
      const r = obj(JSON.parse(line));
      if (r.type !== "title" && r.type !== "session" && typeof r.id === "string") ids.add(r.id);
    } catch {
      // skip a broken line
    }
  }).catch(() => undefined);
  return ids;
}

/** Finds a session's parent file by path or by id in the same folder. */
async function parentFile(header: Record<string, unknown>, file: string): Promise<string | undefined> {
  const parent = str(header.parentSession);
  if (!parent) return undefined;
  if (parent.endsWith(".jsonl")) {
    const direct = path.resolve(path.dirname(file), parent);
    if (await fs.stat(direct).then((s) => s.isFile()).catch(() => false)) return direct;
    if (path.isAbsolute(parent) && (await fs.stat(parent).then((s) => s.isFile()).catch(() => false))) return parent;
  }
  const dir = path.dirname(file);
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    if (!name.endsWith(".jsonl")) continue;
    if (name === `${parent}.jsonl` || name.endsWith(`_${parent}.jsonl`)) return path.join(dir, name);
  }
  return undefined;
}

/** Reads an oh-my-pi session (and its sub-agents' transcripts). */
export async function loadOmpSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const cwd = session.cwd ?? fallbackCwd;
  const head = await readHeader(session.file);
  const header = head?.header ?? {};
  const trigger = str(header.forkTrigger);
  const parent = trigger && COPIED_FORK.has(trigger) ? await parentFile(header, session.file) : undefined;
  const skipIds = parent ? await entryIds(parent) : undefined;
  const automatic = trigger !== undefined && AUTOMATIC_FORK.has(trigger) && header.forkedAt !== undefined;
  const main = new OmpSession(cwd, undefined, meta, skipIds ? { skipIds } : automatic ? { forkedAt: header.forkedAt as string | null } : undefined);
  await forEachLine(session.file, (line) => void main.line(line));
  const parsed = main.finish();
  if (typeof header.id === "string") parsed.id = header.id;
  const children = session.children ?? (await subagentFiles(session.file));
  for (const child of children) {
    const before = parsed.toolCalls;
    const sub = new OmpSession(parsed.cwd ?? cwd, parsed);
    await forEachLine(child, (line) => void sub.line(line)).catch(() => undefined);
    sub.finish();
    if (parsed.toolCalls > before) parsed.subagents++;
  }
  // Sub-agents run alongside the parent: their touches go back in time order.
  if (children.length > 0) parsed.touches.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return parsed;
}
