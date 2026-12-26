/**
 * Devin CLI sessions for `recap`: what a Devin CLI session touched, read from its local session store.
 *
 * Devin CLI is Cognition's terminal coding agent (the `devin` command; `devin` 3000.18.2, published 2026-12-23;
 * the successor of Windsurf's local agent and Devin Desktop). Read from its published npm package (`devin` and
 * `devin@3000.18.2-darwin-arm64`): the bundled docs in `share/devin/docs` (MCP Configuration, Configuration,
 * Troubleshooting, the changelog), the binary's strings (the SQLite schema and its migrations, the message and
 * tool structs), and by running the binary read-only in a scratch HOME (`devin ls`, `devin mcp add`, `devin acp`)
 * to see the paths and the files it writes. The fixtures are hand-written from that format; the real files it
 * wrote are not committed.
 *
 * Where (macOS / Linux; Windows uses `%APPDATA%\devin` for the data and config folders, per its docs):
 *
 *     <data>/cli/sessions.db                                    the default store (SQLite, WAL)
 *     <data>/cli/sessions/<session-id>/meta.json                with DEVIN_SESSION_STORE=files: the session's metadata
 *     <data>/cli/sessions/<session-id>/log.jsonl                the same store: its message nodes, one JSON line each
 *     <data>/cli/sessions/<session-id>/window_tools.json        frozen tool list (not read)
 *
 * `<data>` is `$DEVIN_SESSIONS_DIR` when non-empty (resolved; the CLI puts `cli/` under it), else
 * `$XDG_DATA_HOME/devin` when `XDG_DATA_HOME` is set, else `~/.local/share/devin` (docs: "~/.local/share/devin",
 * `$XDG_DATA_HOME/devin`; the changelog: "DEVIN_SESSIONS_DIR moves the session history database to another
 * directory"). `$VIBE_ATLAS_DEVIN_DIR` (ours, for tests) is the `<data>` folder itself.
 *
 * The SQLite store (default):
 * - `sessions`: `id`, `working_directory`, `backend_type`, `model`, `agent_mode`, `created_at`, `last_activity_at`
 *   (Unix seconds), `title`, `main_chain_id`, `hidden`, `metadata`, ... (`hidden = 1` sessions are internal helper
 *   agents: skipped).
 * - `message_nodes`: `row_id`, `session_id`, `node_id` (in the session's forest), `parent_node_id`, `chat_message`
 *   (JSON), `created_at` (Unix seconds), `metadata` (JSON: `is_system_prefix`, `summarized_from`,
 *   `extensions: { "compact/prior_node_ids": [...] }`).
 * - `subagent_heads` (`agent_id`, `chain_node_id`): the roots of persistent subagents' trees in the same forest;
 *   the nodes reachable from them are not the main conversation.
 * - `tool_call_state`, `prompt_history`, `rendered_commits`, `live_row_times`, `session_window_tools`: not read.
 *
 * The file store (`DEVIN_SESSION_STORE=files`, experimental): `meta.json` holds the session row
 * (`{ v: 1, id, working_directory, backend_type, model, agent_mode, created_at, last_activity_at, title, hidden,
 * main_chain_id, subagent_heads?, ... }`), and `log.jsonl` holds lines `{ "kind": "node", "at": <Unix seconds>,
 * "node": { "id", "parent_id", "metadata", "message" } }` plus `tool_call_update` / `tool_call_state` / `started_at`
 * / `timeout` / `interrupted` lines (skipped); a torn final line is ignored, as the CLI's own reader does.
 *
 * A `ChatMessage` (`ChatMessageInner` in the binary): `{ message_id, role: "system" | "user" | "assistant" | "tool",
 * content, images?, media?, tool_call_id?, tool_calls?, reasoning_details?, metadata? }`.
 * - `metadata` (`ChatMessageMetadataInner`): `is_user_input`, `num_tokens`, `finish_reason`, `created_at` (ISO),
 *   `telemetry`, ...; only `role: "user"` messages with `is_user_input: true` are the person's prompts.
 * - `tool_calls`: `[{ id, name, arguments_json, is_custom_tool_call }]` (`arguments_json` is the JSON text of the
 *   arguments).
 * - A tool's result is a `role: "tool"` message with `tool_call_id` and `content` (text, or JSON text such as an
 *   exec result with `exit_code`).
 * - Compaction rewrites the tail: the copied nodes repeat the earlier messages with the same `message_id` and carry
 *   `extensions["compact/prior_node_ids"]`. Nodes are read in `node_id` order and a message already read is skipped.
 *
 * Tools (the binary's `StableToolName` list and input structs): `read` (`{ file_path, offset?, limit? }`), `edit`
 * (`{ file_path, old_string, new_string, replace_all? }`), `write` (`{ file_path, content }`), `apply_patch`
 * (`{ patch }` or `{ input }`, the `*** Begin Patch` envelope), `grep` (`{ pattern, path?, glob_pattern?,
 * output_mode?, case_insensitive?, max_results?, context_lines? }`), `glob` (`{ pattern, path? }`), `exec`
 * (`{ command, workdir?, timeout?, run_in_background?, ... }`; `shell_command` and `local_exec` are read the same
 * way), `notebook_read` (`{ notebook_path, cell_number? }`), `notebook_edit` (`{ notebook_path, cell_number?,
 * new_source, edit_mode? }`), `find_file_by_name`, `web_search`, `webfetch`, `todo_write`, `ask_user_question`,
 * `exit_plan_mode`, `run_subagent`, `read_subagent`, `get_output`, `kill_shell`, `browser_preview`, and MCP tools
 * `mcp__<server>__<tool>`. Only the tools that touch files or run commands become touches; every call is counted.
 *
 * MCP (docs "MCP Configuration"): `<config>/mcp_config.json` (user; `~/.config/devin/mcp_config.json`,
 * `$XDG_CONFIG_HOME/devin/mcp_config.json`, `%APPDATA%\devin\mcp_config.json` on Windows), `.devin/mcp_config.json`
 * (project) and `.devin/mcp_config.local.json` (local, gitignored); `{ "mcpServers": { "<name>": { command, args,
 * env?, disabled? } | { url, transport?, headers?, oauth..., disabled? } } }`. `devin mcp add` writes the local file
 * by default and `-s user` the user file; a stdio entry it writes carries `"transport": "stdio"`. `${env:VAR}`,
 * `${file:path}` and `${VAR}` are expanded in the config (so a command or argument holding `${` is not written by
 * `setup --write`). A stdio server starts in the folder devin runs in (no `--root`).
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its test
 * summary. Parsing is pure ({@link DevinSession}); the disk is touched only by {@link findDevinSessions},
 * {@link isDevinSession}, {@link newestDevinFolders} and {@link loadDevinSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { patchOpsIn, type PatchOp } from "./codex-session.ts";
import { testSignals } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";
import { NO_SQLITE_READER, sqliteQuery, sqliteReader, sqliteTables, type Row } from "./sqlite-read.ts";

type Env = Record<string, string | undefined>;

const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);

/** A time in Unix ms from seconds (the stores' `at` / `created_at`), ms, or an ISO string. */
function msOf(value: unknown, unit: "s" | "ms" = "s"): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return validTime(unit === "s" ? value * 1000 : value);
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

const splitLines = (value: unknown): string[] => (typeof value === "string" && value !== "" ? value.split("\n") : []);

function lineCount(text: unknown): number {
  if (typeof text !== "string" || text === "") return 0;
  const parts = text.split("\n");
  return text.endsWith("\n") ? parts.length - 1 : parts.length;
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** The text of a message's `content` (a string, text parts, or an object). */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === "string" ? p : (str(obj(p).text) ?? ""))).join("\n");
  if (content && typeof content === "object") return JSON.stringify(content);
  return "";
}

/** A Devin tool's canonical name: the ones the recap knows by another word, else the name as written. */
export function canonicalDevinTool(name: string): string {
  switch (name) {
    case "exec":
    case "shell_command":
    case "local_exec":
      return "bash";
    case "read":
    case "notebook_read":
      return "read";
    case "write":
      return "write";
    case "edit":
      return "edit";
    case "apply_patch":
      return "apply_patch";
    case "notebook_edit":
      return "notebook_edit";
    case "grep":
      return "grep";
    case "glob":
    case "find_file_by_name":
      return "glob";
    default:
      return name;
  }
}

interface Call {
  id: string;
  /** As written in the transcript. */
  name: string;
  canonical: string;
  args: Record<string, unknown>;
  at?: number;
  ops?: PatchOp[];
  result?: { text: string; raw?: unknown; isError: boolean };
  resultAt?: number;
}

interface Node {
  id: number;
  parent?: number;
  prior: number[];
  at?: number;
  message: Record<string, unknown>;
}

/** The arguments of a `tool_calls` entry: `arguments_json` (a JSON string), or an object written directly. */
function callArgs(tc: Record<string, unknown>): Record<string, unknown> {
  const raw = tc.arguments_json ?? tc.arguments ?? tc.input;
  if (typeof raw === "string") {
    try {
      return obj(JSON.parse(raw));
    } catch {
      return {};
    }
  }
  return obj(raw);
}

/** A command's exit code from its result: an exec result's JSON `exit_code`, or "Exit code: N" in text. */
function devinExitCode(text: string): number | undefined {
  const json = /"exit_code"\s*:\s*(-?\d+)/.exec(text.slice(0, 4000));
  if (json) return Number(json[1]);
  const head = /(?:^|\n)\s*(?:Exit code|exit code)\s*:?\s*(-?\d+)\b/.exec(text.slice(0, 4000));
  return head ? Number(head[1]) : undefined;
}

/**
 * Parses a Devin CLI session (its message nodes, from the SQLite rows or the file store's `log.jsonl`) into the
 * recap's touches. Nodes are added with {@link addNode}, then {@link finish} walks them.
 */
export class DevinSession {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly byId = new Map<string, Call>();
  private readonly nodes: Node[] = [];
  private readonly subagentHeads: number[] = [];
  private readonly seenMessages = new Set<string>();
  private readonly cwd: string;
  private workingDir?: string;
  private title?: string;
  private firstPromptText?: string;
  private finished = false;

  constructor(cwd: string, into?: ParsedSession, private readonly meta?: TranscriptMeta, private readonly light = false) {
    this.session = into ?? { id: "", toolCalls: 0, subagents: 0, touches: [] };
    this.cwd = cwd;
  }

  /** Sets what `meta.json` / the `sessions` row says: the working folder, title and subagent chain heads. */
  header(h: { workingDirectory?: string; title?: string; subagentHeads?: number[] }): void {
    if (h.workingDirectory) this.workingDir = h.workingDirectory;
    if (h.title && h.title.trim() !== "") this.title = h.title.trim();
    for (const id of h.subagentHeads ?? []) if (Number.isFinite(id)) this.subagentHeads.push(id);
  }

  /** One message node. `at` is Unix ms; `metadata` is the node's JSON metadata (compact/prior_node_ids, ...). */
  addNode(id: number, parent: number | undefined, message: Record<string, unknown>, at?: number, metadata?: unknown): void {
    const m = obj(metadata);
    const ext = obj(m.extensions);
    const prior = arr(ext["compact/prior_node_ids"]).map((n) => Number(n)).filter((n) => Number.isFinite(n));
    this.nodes.push({ id, parent: parent !== undefined && Number.isFinite(parent) ? parent : undefined, prior, at, message });
  }

  /** One line of the file store's `log.jsonl`: a `kind: "node"` line is a node; other kinds are skipped. */
  line(raw: string): void {
    const line = raw.trim();
    if (line === "" || line[0] !== "{") return;
    let record: Record<string, unknown>;
    try {
      record = obj(JSON.parse(line));
    } catch {
      return;
    }
    if (record.kind !== "node") return;
    const node = obj(record.node);
    const id = typeof node.id === "number" ? node.id : undefined;
    if (id === undefined) return;
    const parent = typeof node.parent_id === "number" ? node.parent_id : undefined;
    this.addNode(id, parent, obj(node.message), msOf(record.at), node.metadata);
  }

  /** Parses the nodes in `node_id` order, skipping subagents' trees and messages already read (compaction copies). */
  finish(): ParsedSession {
    if (this.finished) return this.session;
    this.finished = true;
    const excluded = this.excludedNodes();
    const ordered = [...this.nodes].sort((a, b) => a.id - b.id);
    for (const node of ordered) {
      if (excluded.has(node.id)) continue;
      const messageId = str(node.message.message_id);
      if (messageId !== undefined) {
        if (this.seenMessages.has(messageId)) continue;
        this.seenMessages.add(messageId);
      }
      this.message(node.message, node.at);
    }
    for (const call of this.calls) {
      this.session.toolCalls++;
      if (call.at !== undefined && (this.session.firstCall === undefined || call.at < this.session.firstCall)) this.session.firstCall = call.at;
      const at = call.resultAt ?? call.at;
      if (at !== undefined) this.span(at);
      if (call.canonical === "apply_patch") {
        for (const op of call.ops ?? []) {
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
      else if (call.result?.isError && touch.kind !== "search") touch.failed = true;
      this.session.touches.push(touch);
    }
    if (this.workingDir) this.session.cwd = this.workingDir;
    this.session.cwd ??= this.cwd;
    if (this.meta) {
      if (this.title) {
        this.meta.title = this.title;
        this.meta.titleKind = "ai";
      } else if (this.meta.title === undefined && this.firstPromptText !== undefined) {
        this.meta.title = this.firstPromptText;
        this.meta.titleKind = "ai";
      }
    }
    return this.session;
  }

  /** Nodes reachable (through parents and compact/prior links) from the subagent heads: not the main conversation. */
  private excludedNodes(): Set<number> {
    const excluded = new Set<number>();
    if (this.subagentHeads.length === 0) return excluded;
    // A subagent's chain hangs below its head (the head's parent is nothing, or the node that started it): take the
    // head and everything below it, never the head's ancestors.
    const children = new Map<number, number[]>();
    for (const n of this.nodes) {
      if (n.parent === undefined) continue;
      const list = children.get(n.parent);
      if (list) list.push(n.id);
      else children.set(n.parent, [n.id]);
    }
    const stack = [...this.subagentHeads];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (excluded.has(id)) continue;
      excluded.add(id);
      for (const c of children.get(id) ?? []) stack.push(c);
    }
    // A compaction copy whose prior nodes are all a subagent's is part of that chain too.
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of this.nodes) {
        if (excluded.has(n.id) || n.prior.length === 0) continue;
        if (n.prior.every((p) => excluded.has(p))) {
          excluded.add(n.id);
          changed = true;
        }
      }
    }
    return excluded;
  }

  private span(at: number | undefined): void {
    if (at === undefined) return;
    const session = this.session;
    session.start = session.start === undefined ? at : Math.min(session.start, at);
    session.end = session.end === undefined ? at : Math.max(session.end, at);
  }

  private resolve(file: string): string {
    return path.resolve(this.workingDir ?? this.cwd, file);
  }

  private message(m: Record<string, unknown>, at: number | undefined): void {
    if (Object.keys(m).length === 0) return;
    const role = str(m.role);
    const metadata = obj(m.metadata);
    const created = msOf(metadata.created_at, "ms");
    const when = at ?? created;
    const content = textOf(m.content);
    if (role === "user") {
      // Only a message the person typed is the prompt: `metadata.is_user_input` (the CLI's own test, also used by
      // its search index); when the flag is absent, plain text that is not a tool result or injected context.
      const flagged = metadata.is_user_input;
      const human =
        flagged === true ||
        (flagged === undefined && m.tool_call_id === undefined && content !== "" && !content.startsWith("<") && !content.startsWith("Caveat:") && !content.startsWith("[Request interrupted"));
      if (human) {
        const text = content.trim();
        if (text !== "") {
          if (when !== undefined && (this.session.firstPrompt === undefined || when < this.session.firstPrompt)) this.session.firstPrompt = when;
          this.firstPromptText ??= text;
          if (this.meta?.wantPrompt && this.meta.prompt === undefined) this.meta.prompt = text;
        }
      }
    }
    if (role !== "system") this.span(when);
    if (role === "assistant") {
      for (const raw of arr(m.tool_calls)) {
        const tc = obj(raw);
        const name = str(tc.name);
        if (!name) continue;
        const id = typeof tc.id === "string" ? tc.id : "";
        if (id && this.byId.has(id)) continue;
        const args = callArgs(tc);
        const canonical = canonicalDevinTool(name);
        const call: Call = { id, name, canonical, args, ...(when !== undefined ? { at: when } : {}) };
        if (canonical === "apply_patch") call.ops = patchOpsIn(str(args.patch) ?? str(args.input) ?? "");
        this.calls.push(call);
        if (id) this.byId.set(id, call);
      }
      return;
    }
    const resultId = str(m.tool_call_id) ?? (role === "tool" ? str(metadata.tool_call_id) : undefined);
    if (resultId && role !== "assistant") {
      const call = this.byId.get(resultId);
      if (!call || call.result) return;
      const raw = m.content;
      let isError = metadata.is_error === true || metadata.isError === true;
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const o = obj(raw);
        if (o.is_error === true || o.isError === true) isError = true;
      } else if (typeof raw === "string" && /^\s*\{/.test(raw)) {
        try {
          const o = obj(JSON.parse(raw));
          if (o.is_error === true || o.isError === true) isError = true;
        } catch {
          // plain text
        }
      }
      const text = this.light && call.canonical !== "edit" && call.canonical !== "apply_patch" && call.canonical !== "bash" ? "" : textOf(raw);
      call.result = { text, ...(text !== "" ? { raw } : {}), isError };
      call.resultAt = when ?? call.at;
    }
  }

  /** The touch a call's arguments describe (no outcome yet). */
  private touchFrom(call: Call): Touch | undefined {
    const { canonical, name, args } = call;
    if (canonical === "bash") {
      const command = str(args.command) ?? str(args.script);
      if (!command) return undefined;
      const background = args.run_in_background === true || args.background === true;
      return { tool: name, kind: "run", paths: [], command, ...(background ? { background: true } : {}) };
    }
    if (canonical === "read") {
      const file = str(args.file_path) ?? str(args.notebook_path) ?? str(args.path);
      return file ? { tool: name, kind: "read", paths: [this.resolve(file)] } : undefined;
    }
    if (canonical === "write") {
      const file = str(args.file_path) ?? str(args.path);
      if (!file) return undefined;
      const added = splitLines(args.content);
      const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(file)], added: lineCount(args.content), removed: 0, created: true };
      setSignals(touch, added, []);
      return touch;
    }
    if (canonical === "edit") {
      const file = str(args.file_path) ?? str(args.path);
      const before = str(args.old_string) ?? str(args.old_str);
      const after = str(args.new_string) ?? str(args.new_str);
      if (before === undefined || after === undefined) return file ? { tool: name, kind: "edit", paths: [this.resolve(file)] } : undefined;
      const counts = textDiffCounts(before, after);
      const touch: Touch = { tool: name, kind: "edit", paths: file ? [this.resolve(file)] : [], added: counts.added, removed: counts.removed };
      setSignals(touch, splitLines(after), splitLines(before));
      return touch;
    }
    if (canonical === "notebook_edit") {
      const file = str(args.notebook_path) ?? str(args.file_path);
      if (!file) return undefined;
      const source = typeof args.new_source === "string" ? args.new_source : "";
      const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(file)], added: lineCount(source), removed: 0 };
      setSignals(touch, splitLines(source), []);
      return touch;
    }
    if (canonical === "grep" || canonical === "glob") {
      const given = str(args.path);
      return { tool: name, kind: "search", paths: [given ? this.resolve(given) : this.resolve(".")] };
    }
    return undefined;
  }

  /** How an exec call ended: an exit code from its JSON result or its text, and the test runner's verdict. */
  private endRun(touch: Touch, call: Call): void {
    if (touch.background) return;
    const r = call.result;
    if (!r) {
      touch.resultUnknown = DEVIN_NO_RESULT;
      return;
    }
    let text = r.text;
    let code: number | undefined;
    let isError = r.isError;
    const raw = r.raw;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const o = obj(raw);
      if (typeof o.exit_code === "number") code = o.exit_code;
      else if (typeof o.exitCode === "number") code = o.exitCode;
      const out = [str(o.output), str(o.stdout), str(o.stderr)].filter((s): s is string => !!s).join("\n");
      if (out !== "") text = out;
      if (o.is_error === true || o.isError === true) isError = true;
    } else if (typeof raw === "string" && /^\s*\{/.test(raw)) {
      try {
        const o = obj(JSON.parse(raw));
        if (typeof o.exit_code === "number") code = o.exit_code;
        else if (typeof o.exitCode === "number") code = o.exitCode;
        const out = [str(o.output), str(o.stdout), str(o.stderr)].filter((s): s is string => !!s).join("\n");
        if (out !== "") text = out;
        if (o.is_error === true || o.isError === true) isError = true;
      } catch {
        // plain text
      }
    }
    code ??= devinExitCode(r.text);
    const failed = isError || (code !== undefined && code !== 0);
    runResult(touch, text, failed, undefined, code);
  }
}

export const DEVIN_NO_RESULT = "Devin CLI's session has the call but no result (the session ended while it ran)";

/** Parses a file store's `log.jsonl` text held in memory (tests, small files). */
export function parseDevinLog(text: string, fallbackCwd: string, into?: ParsedSession, meta?: TranscriptMeta, header: { workingDirectory?: string; title?: string; subagentHeads?: number[] } = {}): ParsedSession {
  const parser = new DevinSession(fallbackCwd, into, meta);
  parser.header(header);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  const parsed = parser.finish();
  parsed.agent ??= "devin";
  return parsed;
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

const platformPath = (platform: NodeJS.Platform): typeof path.posix => (platform === "win32" ? path.win32 : path.posix);
const homeOf = (env: Env, platform: NodeJS.Platform): string => (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();

/**
 * Devin CLI's data folder (`<data>`, holding `cli/`): `$VIBE_ATLAS_DEVIN_DIR` (ours, for tests; also taken from
 * this process's environment when `env` does not name it), else `$DEVIN_SESSIONS_DIR` when non-empty (resolved;
 * the CLI puts `cli/` under it), else `%APPDATA%\devin` on Windows or `$XDG_DATA_HOME/devin` / `~/.local/share/devin`
 * on macOS and Linux.
 */
export function devinDataDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, home = homeOf(env, platform)): string {
  const ours = env.VIBE_ATLAS_DEVIN_DIR;
  if (ours) return path.resolve(ours);
  const p = platformPath(platform);
  const sessions = env.DEVIN_SESSIONS_DIR;
  if (sessions) return p.resolve(sessions).normalize("NFC");
  if (platform === "win32") return p.join(env.APPDATA || p.join(home, "AppData", "Roaming"), "devin").normalize("NFC");
  return p.join(env.XDG_DATA_HOME || p.join(home, ".local", "share"), "devin").normalize("NFC");
}

/** Devin CLI's own folder under `<data>`: `<data>/cli` (the database and the file store's sessions live here). */
export function devinCliDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, home = homeOf(env, platform)): string {
  return platformPath(platform).join(devinDataDir(env, platform, home), "cli").normalize("NFC");
}

/** The default SQLite store: `<data>/cli/sessions.db`. */
export function devinDbFile(env: Env = process.env, platform: NodeJS.Platform = process.platform, home = homeOf(env, platform)): string {
  return platformPath(platform).join(devinCliDir(env, platform, home), "sessions.db");
}

/** The file store's sessions folder (`DEVIN_SESSION_STORE=files`): `<data>/cli/sessions`. */
export function devinSessionsDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, home = homeOf(env, platform)): string {
  return platformPath(platform).join(devinCliDir(env, platform, home), "sessions");
}

const warned = new Set<string>();
function warnOnce(message: string): void {
  if (warned.has(message)) return;
  warned.add(message);
  process.stderr.write(`Vibe Atlas: ${message}\n`);
}

/** Devin's `meta.json` fields this reads. */
interface MetaFile {
  id?: string;
  working_directory?: string;
  title?: string;
  created_at?: number;
  last_activity_at?: number;
  hidden?: boolean;
  subagent_heads?: unknown;
}

async function readMeta(dir: string): Promise<MetaFile | undefined> {
  try {
    const parsed = JSON.parse(stripBom(await fs.readFile(path.join(dir, "meta.json"), "utf8")));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const m = parsed as MetaFile;
    return typeof m.id === "string" && typeof m.working_directory === "string" ? m : undefined;
  } catch {
    return undefined;
  }
}

function subagentHeadsOf(meta: MetaFile | undefined, row?: Row): number[] {
  const raw = meta?.subagent_heads ?? row?.subagent_heads;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? (() => { try { return arr(JSON.parse(raw)); } catch { return []; } })() : [];
  return list.map((h) => Number(obj(h).chain_node_id ?? h)).filter((n) => Number.isFinite(n));
}

/** The file store's sessions under `<sessions>/`: folders with `meta.json` and `log.jsonl`. */
async function fileStoreSessions(env: Env): Promise<{ id: string; dir: string; meta: MetaFile; modified: number }[]> {
  const out: { id: string; dir: string; meta: MetaFile; modified: number }[] = [];
  const root = devinSessionsDir(env);
  for (const entry of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const dir = path.join(root, entry.name);
    const meta = await readMeta(dir);
    if (!meta) continue;
    const log = path.join(dir, "log.jsonl");
    const stat = await fs.stat(log).catch(() => null);
    if (!stat?.isFile()) continue;
    const modified = msOf(meta.last_activity_at) ?? stat.mtimeMs;
    out.push({ id: meta.id!, dir, meta, modified });
  }
  return out;
}

/** Whether `file` is a Devin CLI SQLite store: `sessions.db` (or a `.db`) holding `sessions` and `message_nodes`. */
async function isDevinDb(file: string, env: Env): Promise<boolean> {
  try {
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile() || stat.size < 16) return false;
    const handle = await fs.open(file, "r");
    try {
      const head = Buffer.alloc(16);
      const { bytesRead } = await handle.read(head, 0, 16, 0);
      if (bytesRead !== 16 || head.toString("latin1") !== "SQLite format 3\0") return false;
    } finally {
      await handle.close();
    }
    const tables = await sqliteTables(file, env);
    return tables.has("sessions") && tables.has("message_nodes");
  } catch {
    return false;
  }
}

/** The SQLite store's sessions: non-hidden rows with their folder and last activity, newest first. */
async function dbSessions(env: Env): Promise<{ id: string; file: string; cwd: string; title?: string; modified: number }[]> {
  const db = devinDbFile(env);
  if (!(await fs.stat(db).catch(() => null))?.isFile()) return [];
  if (!(await sqliteReader(env))) {
    warnOnce(`Devin CLI keeps its sessions in ${path.basename(db)} (SQLite); ${NO_SQLITE_READER}, so they are not listed.`);
    return [];
  }
  const tables = await sqliteTables(db, env);
  if (!tables.has("sessions") || !tables.has("message_nodes")) return [];
  const cols = new Set((await sqliteQuery(db, "SELECT name FROM pragma_table_info('sessions')", [], env).catch(() => [] as Row[])).map((r) => String(r.name)));
  if (!cols.has("id") || !cols.has("working_directory")) return [];
  const pick = (name: string, fallback = "NULL") => (cols.has(name) ? name : fallback);
  const rows = await sqliteQuery(
    db,
    `SELECT id, working_directory, ${pick("title")} AS title, ${pick("last_activity_at", "0")} AS last_activity_at, ${pick("created_at", "0")} AS created_at FROM sessions ${cols.has("hidden") ? "WHERE hidden = 0" : ""}`,
    [],
    env,
  ).catch(() => [] as Row[]);
  const out: { id: string; file: string; cwd: string; title?: string; modified: number }[] = [];
  for (const r of rows) {
    const id = str(r.id);
    const cwd = str(r.working_directory);
    if (!id || !cwd) continue;
    const modified = msOf(r.last_activity_at) ?? msOf(r.created_at) ?? 0;
    out.push({ id, file: db, cwd, ...(str(r.title) ? { title: String(r.title) } : {}), modified });
  }
  return out.sort((a, b) => b.modified - a.modified);
}

async function pathMatch(wanted: Map<string, string>, folder: string): Promise<string | undefined> {
  const resolved = path.resolve(folder);
  let match = wanted.get(resolved);
  if (match) return match;
  const real = await fs.realpath(resolved).catch(() => resolved);
  match = wanted.get(real);
  return match;
}

/** Devin CLI's sessions recorded for `dirs` (the folder as given and its real path), newest first, from both stores. */
export async function findDevinSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const wanted = new Map<string, string>();
  for (const dir of dirs) {
    wanted.set(path.resolve(dir), dir);
    const real = await fs.realpath(dir).catch(() => undefined);
    if (real && !wanted.has(real)) wanted.set(real, dir);
  }
  const found = new Map<string, SessionFile>();
  for (const s of await fileStoreSessions(env)) {
    if (s.meta.hidden === true) continue;
    const match = await pathMatch(wanted, s.meta.working_directory!);
    if (!match) continue;
    found.set(s.id, { id: s.id, file: path.join(s.dir, "log.jsonl"), modified: s.modified, agent: "devin", cwd: match });
  }
  for (const s of await dbSessions(env)) {
    if (found.has(s.id)) continue;
    const match = await pathMatch(wanted, s.cwd);
    if (!match) continue;
    found.set(s.id, { id: s.id, file: s.file, modified: s.modified, agent: "devin", cwd: match });
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/**
 * Whether a file is part of a Devin CLI session: a `sessions.db` with its tables, or a file store session's
 * `log.jsonl` / `meta.json` inside `<data>/cli/sessions/<id>/`.
 */
export async function isDevinSession(file: string, env: Env = process.env): Promise<boolean> {
  const resolved = path.resolve(file);
  if (await isDevinDb(resolved, env)) return true;
  const base = path.basename(resolved);
  if (base !== "log.jsonl" && base !== "meta.json") return false;
  const dir = path.dirname(resolved);
  const root = path.resolve(devinSessionsDir(env));
  const rel = path.relative(root, dir);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel) || rel.includes(path.sep)) return false;
  const meta = await readMeta(dir);
  if (!meta) return false;
  return base === "meta.json" || (await fs.stat(path.join(dir, "log.jsonl")).catch(() => null))?.isFile() === true;
}

/** The folders of the newest Devin CLI sessions on this machine, newest first (both stores). */
export async function newestDevinFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const newest = new Map<string, number>();
  const add = (dir: string, modified: number) => {
    if (!path.isAbsolute(dir)) return;
    const key = path.resolve(dir);
    if ((newest.get(key) ?? 0) < modified) newest.set(key, modified);
  };
  for (const s of await fileStoreSessions(env)) {
    if (s.meta.hidden === true) continue;
    add(s.meta.working_directory!, s.modified);
  }
  for (const s of await dbSessions(env)) add(s.cwd, s.modified);
  return [...newest.entries()]
    .map(([dir, modified]) => ({ dir, modified }))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, Math.max(max, 1));
}

/**
 * Reads a Devin CLI session: the file store's `log.jsonl` (with its `meta.json`), or the session's rows in
 * `sessions.db`. Given the database itself, the newest session in it is read (as Zed's threads.db does).
 */
export async function loadDevinSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, light = false, env: Env = process.env): Promise<ParsedSession> {
  const parser = new DevinSession(session.cwd ?? fallbackCwd, undefined, meta, light);
  const base = path.basename(session.file);
  if (base === "log.jsonl" || base === "meta.json") {
    const dir = path.dirname(session.file);
    const m = await readMeta(dir);
    if (m) parser.header({ workingDirectory: m.working_directory, title: m.title, subagentHeads: subagentHeadsOf(m) });
    if (base === "log.jsonl") await forEachLine(session.file, (line) => parser.line(line));
    const parsed = parser.finish();
    parsed.agent = "devin";
    if (!parsed.id) parsed.id = m?.id ?? session.id;
    if (!parsed.cwd) parsed.cwd = fallbackCwd;
    return parsed;
  }
  // The SQLite store.
  const db = session.file;
  if (!(await sqliteReader(env))) {
    warnOnce(`Devin CLI keeps its sessions in ${path.basename(db)} (SQLite); ${NO_SQLITE_READER}.`);
    const empty = parser.finish();
    empty.agent = "devin";
    empty.id ||= session.id;
    empty.cwd ??= fallbackCwd;
    return empty;
  }
  const cols = new Set((await sqliteQuery(db, "SELECT name FROM pragma_table_info('sessions')", [], env).catch(() => [] as Row[])).map((r) => String(r.name)));
  const pick = (name: string, fallback = "NULL") => (cols.has(name) ? name : fallback);
  const selectSession = `SELECT id, working_directory, ${pick("title")} AS title, ${pick("last_activity_at", "0")} AS last_activity_at, ${pick("main_chain_id")} AS main_chain_id, ${pick("hidden", "0")} AS hidden, ${pick("metadata")} AS metadata FROM sessions`;
  let row: Row | undefined;
  if (session.file !== devinDbFile(env) || session.id !== base) {
    const rows = await sqliteQuery(db, `${selectSession} WHERE id = ?`, [session.id], env).catch(() => [] as Row[]);
    row = rows[0];
  }
  if (!row) {
    const rows = await sqliteQuery(db, `${selectSession} ${cols.has("hidden") ? "WHERE hidden = 0" : ""} ORDER BY last_activity_at DESC LIMIT 1`, [], env).catch(() => [] as Row[]);
    row = rows[0];
  }
  if (!row) {
    const empty = parser.finish();
    empty.agent = "devin";
    empty.id ||= session.id;
    empty.cwd ??= fallbackCwd;
    return empty;
  }
  const id = str(row.id) ?? session.id;
  const title = str(row.title);
  parser.header({ workingDirectory: str(row.working_directory), ...(title ? { title } : {}) });
  const heads = await sqliteQuery(db, "SELECT chain_node_id FROM subagent_heads WHERE session_id = ?", [id], env).catch(() => [] as Row[]);
  parser.header({ subagentHeads: heads.map((h) => Number(h.chain_node_id)).filter((n) => Number.isFinite(n)) });
  const nodes = await sqliteQuery(db, "SELECT node_id, parent_node_id, chat_message, created_at, metadata FROM message_nodes WHERE session_id = ? ORDER BY node_id ASC", [id], env).catch(() => [] as Row[]);
  for (const n of nodes) {
    let message: Record<string, unknown>;
    try {
      message = obj(JSON.parse(String(n.chat_message ?? "")));
    } catch {
      continue;
    }
    let nodeMeta: unknown;
    try {
      nodeMeta = typeof n.metadata === "string" && n.metadata !== "null" ? JSON.parse(n.metadata) : n.metadata;
    } catch {
      nodeMeta = undefined;
    }
    const at = msOf(n.created_at);
    const nodeId = Number(n.node_id);
    const parent = n.parent_node_id === null || n.parent_node_id === undefined ? undefined : Number(n.parent_node_id);
    if (Number.isFinite(nodeId)) parser.addNode(nodeId, parent, message, at, nodeMeta);
  }
  const parsed = parser.finish();
  parsed.agent = "devin";
  parsed.id = id;
  if (!parsed.cwd) parsed.cwd = fallbackCwd;
  return parsed;
}
