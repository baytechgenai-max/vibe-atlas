/**
 * Deep Code CLI sessions for `recap`: what a Deep Code session touched, read from its saved JSONL messages.
 *
 * Deep Code CLI (github.com/lessweb/deepcode-cli, MIT; a terminal agent tuned for DeepSeek models), read at
 * tag v0.7.2 (commit 09e1e49854a1cc28d54f09b09724d99057f78a33, 2026-12-18): docs/session-persistence_en.md,
 * docs/mcp_en.md, packages/core/src/session.ts (SessionMessage, SessionsIndex, getProjectCode, buildUserMessage,
 * buildAssistantMessage, buildToolMessage), packages/core/src/settings.ts (getUserSettingsPath, McpServerConfig,
 * mergeMcpServers), packages/core/src/prompt.ts (tool schemas), packages/core/src/tools/executor.ts and the
 * handlers bash / read / write / edit, packages/core/src/common/file-utils.ts (diff details),
 * packages/core/src/common/permissions.ts (blocked calls), packages/core/src/mcp/mcp-client.ts (spawn: no cwd,
 * so a server starts in the folder the CLI runs in; `npx` gets `-y`). Deep Code was not installed or run here;
 * the test fixtures are hand-written from those sources.
 *
 * Where:
 *
 *     ~/.deepcode/projects/<project-code>/<session-id>.jsonl    (one JSON SessionMessage per line)
 *     ~/.deepcode/projects/<project-code>/sessions-index.json   ({ version: 1, entries: [...], originalPath })
 *
 * `<project-code>` is the project root with every `/` and `\` turned into `-` and `:` removed, when that is at most
 * 64 characters; a longer root gives the sanitized folder name cut to 47 characters, `-`, and the first 16 hex
 * digits of the SHA-256 of the resolved path (lowercased on win32). `sessions-index.json` names the folder
 * (`originalPath`) and each session's title (`summary`); a session's id is its file name.
 *
 * Message fields read: `id`, `sessionId`, `role` (system, user, assistant, tool), `content`, `messageParams`,
 * `compacted`, `visible`, `createTime`, `updateTime`, `meta`.
 * - A person's prompt is a `role: "user"` message that is `visible`, not `meta.isSummary` (the compaction summary
 *   is an invisible user message) and not `meta.isToolFollowUp`. System prompts and runtime context are `system`
 *   messages, usually invisible.
 * - The agent's tool calls are `role: "assistant"` with `messageParams.tool_calls`: `[{ id, type: "function",
 *   function: { name, arguments (a JSON string) } }]` (OpenAI's shape).
 * - A result is the next `role: "tool"` message with `messageParams.tool_call_id`; its `content` is the JSON text
 *   `{ ok, name, output?, error?, metadata? }` (ToolExecutor.formatToolResult).
 *
 * What the tools record:
 * - `bash` `{ command, description, sideEffects, run_in_background? }` (the built-in terminal tool). Its result
 *   metadata has `exitCode` (null when it timed out or was killed), `signal` and `timedOut`; `error` reads
 *   "Command failed with exit code N.", "Command timed out.", "Command terminated by signal X."; a call the
 *   person refused is `{ ok: false, error: "User denied the required permission..." }` (or "... has not
 *   authorized ..."), which never ran; `run_in_background: true` returns at once while it keeps running;
 * - `read` `{ file_path, offset?, limit? }`: a read; its result metadata carries `snippet` (`id`, `filePath`);
 * - `write` `{ file_path, content }`: creates or overwrites; metadata `type` is "create" or "update",
 *   `file_path`, and `diff_details` (`{ added, removed, lines }`);
 * - `edit` `{ snippet_id, file_path?, old_string, new_string, replace_all?, expected_occurrences? }`: scoped
 *   replacements. `file_path` is an optional guard: the file normally comes from the `snippet_id` that a
 *   previous `read` or `write` result registered (`metadata.snippet.id`), and the edit result's
 *   `metadata.file_path` names it; a failed edit is `{ ok: false, error }` and changed nothing;
 * - `AskUserQuestion`, `UpdatePlan`, `skill`, `WebSearch`, `ReadImage`, `UnderstandImage` and MCP tools
 *   (`mcp__<server>__<tool>`): counted as tool calls, not touches.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its test
 * summary. Parsing is pure ({@link DeepCodeSession}); the disk is touched only by {@link findDeepCodeSessions},
 * {@link isDeepCodeSession}, {@link newestDeepCodeFolders} and {@link loadDeepCodeSession}.
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checksIn, testSignals, testSummary } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a command's outcome is unknown when the log holds its call but no result (the session ended while it ran). */
export const DEEPCODE_NO_RESULT = "Deep Code's log has the call but no result (the session ended while it ran)";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Keeps the start and the end of a long output: a test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

/** The text of a message's content (a string; null for none). */
function contentText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Splits an edit's string into lines for test-signal checks (a final newline ends the last line). */
function splitLines(value: unknown): string[] {
  return typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : [];
}

function timeOf(value: unknown): number | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** One tool call, from its assistant message's `tool_calls` entry and its `tool` result message. */
interface Call {
  name: string;
  args: Record<string, unknown>;
  /** The file an edit's `snippet_id` names, once a read or write result registered it. */
  snippetFile?: string;
  touch?: Touch;
  at?: number;
  resultAt?: number;
  /** The parsed tool result `{ ok, name, output?, error?, metadata? }`. */
  result?: Record<string, unknown>;
}

/**
 * Reads a Deep Code CLI session JSONL line by line. Feed every line to {@link line}, then call {@link finish}.
 */
export class DeepCodeSession {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly pending = new Map<string, Call>();
  /** Snippet ids registered by read / write results: `metadata.snippet.id -> filePath`. */
  private readonly snippets = new Map<string, string>();

  constructor(
    private readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.session = into ?? { id: "", agent: "deepcode", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "deepcode";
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

  /** One JSONL line; false when it is not a message. */
  line(text: string): boolean {
    if (!text.trim()) return false;
    let record: unknown;
    try {
      record = JSON.parse(text);
    } catch {
      return false;
    }
    const r = obj(record);
    if (typeof r.role !== "string" || typeof r.id !== "string") return false;
    const created = timeOf(r.createTime);
    const updated = timeOf(r.updateTime);
    const at = created ?? updated;
    this.span(created);
    this.span(updated);
    if (r.role === "user") {
      this.userMessage(r, at);
      return true;
    }
    if (r.role === "assistant") {
      this.assistantMessage(r, at);
      return true;
    }
    if (r.role === "tool") {
      this.toolMessage(r, created ?? updated ?? at);
      return true;
    }
    return true;
  }

  /** A person's prompt, or a message the harness wrote with the user role (not prompts). */
  private userMessage(r: Record<string, unknown>, at: number | undefined): void {
    const meta = obj(r.meta);
    if (r.visible === false || meta.isSummary === true || meta.isToolFollowUp === true) return;
    const words = contentText(r.content).trim();
    if (words === "") return;
    if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
    // A slash command is the person acting, not a prompt to show.
    if (this.meta?.wantPrompt && this.meta.prompt === undefined && !words.startsWith("/")) this.meta.prompt = words;
  }

  /** The agent's tool calls: each becomes a touch when the tool touches files or runs a command. */
  private assistantMessage(r: Record<string, unknown>, at: number | undefined): void {
    const params = obj(r.messageParams);
    const toolCalls = Array.isArray(params.tool_calls) ? params.tool_calls : [];
    for (const raw of toolCalls) {
      const call = obj(raw);
      const fn = obj(call.function);
      const name = str(fn.name);
      if (!name) continue;
      let args: Record<string, unknown> = {};
      if (typeof fn.arguments === "string" && fn.arguments.trim() !== "") {
        try {
          const parsed = JSON.parse(fn.arguments);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
        } catch {
          args = {};
        }
      }
      const entry: Call = { name, args, at, touch: this.touchFrom(name, args) };
      this.calls.push(entry);
      const id = str(call.id);
      if (id) this.pending.set(id, entry);
    }
  }

  /** A tool result: pairs with its call by `tool_call_id`; remembers the snippet ids read / write registered. */
  private toolMessage(r: Record<string, unknown>, at: number | undefined): void {
    const id = str(obj(r.messageParams).tool_call_id);
    if (!id) return;
    const call = this.pending.get(id);
    if (!call) return;
    this.pending.delete(id);
    const text = contentText(r.content);
    let result: Record<string, unknown>;
    try {
      const parsed = JSON.parse(text);
      result = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : { ok: true, output: text };
    } catch {
      // Not the executor's JSON envelope: keep the text as the output.
      result = { ok: true, output: text };
    }
    call.result = result;
    call.resultAt = at ?? call.at;
    const meta = obj(result.metadata);
    const snippet = obj(meta.snippet);
    const snippetId = str(snippet.id);
    const snippetFile = str(snippet.filePath);
    if (snippetId && snippetFile) this.snippets.set(snippetId, snippetFile);
  }

  /** The touch a call's arguments describe (no outcome yet). */
  private touchFrom(name: string, args: Record<string, unknown>): Touch | undefined {
    if (name === "bash") {
      const command = str(args.command);
      if (!command) return undefined;
      const background = args.run_in_background === true;
      return { tool: name, kind: "run", paths: [], command, ...(background ? { background: true } : {}) };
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
      const before = typeof args.old_string === "string" ? args.old_string : "";
      const after = typeof args.new_string === "string" ? args.new_string : "";
      const counts = textDiffCounts(before, after);
      const touch: Touch = { tool: name, kind: "edit", paths: file ? [this.resolve(file)] : [], ...counts };
      setSignals(touch, splitLines(after), splitLines(before));
      return touch;
    }
    return undefined;
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const call of this.calls) {
      this.session.toolCalls++;
      const at = call.at;
      this.span(at);
      if (at !== undefined && (this.session.firstCall === undefined || at < this.session.firstCall)) this.session.firstCall = at;
      const touch = call.touch;
      if (!touch) continue;
      if (call.resultAt !== undefined) touch.at = call.resultAt;
      const result = call.result;
      if (touch.kind === "edit") {
        if (result?.ok === false) touch.failed = true;
        else if (result) this.editResult(touch, call);
      } else if (touch.kind === "read") {
        if (result?.ok === false) touch.failed = true;
        else if (result) {
          const meta = obj(result.metadata);
          const file = str(obj(meta.snippet).filePath);
          if (file) touch.paths = [this.resolve(file)];
        }
      } else if (touch.kind === "run") {
        this.runEnd(touch, call);
      }
      this.session.touches.push(touch);
    }
    this.session.cwd ??= this.cwd;
    return this.session;
  }

  /** A successful edit / write: its file, whether it created it, and its line counts. */
  private editResult(touch: Touch, call: Call): void {
    const meta = obj(call.result?.metadata);
    const direct = str(meta.file_path) ?? str(obj(meta.scope).file_path) ?? str(call.args.file_path);
    const snippetId = str(call.args.snippet_id);
    const file = direct ?? (snippetId ? this.snippets.get(snippetId) : undefined);
    if (file) touch.paths = [this.resolve(file)];
    if (touch.tool === "write" && (meta.type === "create" || meta.type === "update")) touch.created = meta.type === "create";
    const diff = obj(meta.diff_details);
    if (Number.isInteger(diff.added) && (diff.added as number) >= 0 && Number.isInteger(diff.removed) && (diff.removed as number) >= 0) {
      touch.added = diff.added as number;
      touch.removed = diff.removed as number;
    }
  }

  /** How a bash call ended (see the top of this file). */
  private runEnd(touch: Touch, call: Call): void {
    if (touch.background) return;
    const result = call.result;
    if (!result) {
      touch.resultUnknown = DEEPCODE_NO_RESULT;
      return;
    }
    const meta = obj(result.metadata);
    const output = keep(typeof result.output === "string" ? result.output : "");
    const error = typeof result.error === "string" ? result.error : "";
    if (result.ok !== false) {
      runResult(touch, output, false);
      if (typeof meta.exitCode === "number") touch.exit = meta.exitCode;
      return;
    }
    // Refused by the person or not authorized yet: it never ran.
    if (/^(?:User denied the required permission|The user has not authorized this tool call)/.test(error)) {
      touch.notRun = true;
      return;
    }
    if (meta.timedOut === true || /^Command timed out\.?$/.test(error)) {
      touch.failed = true;
      touch.timedOut = true;
      return;
    }
    const code = /^Command failed with exit code (-?\d+)\./.exec(error);
    if (code) {
      const exit = Number(code[1]);
      runResult(touch, `Exit code ${exit}\n${output}`, true);
      touch.exit = exit;
      return;
    }
    // Killed by a signal, or the shell could not start it: ran and failed, no exit code stated.
    touch.failed = true;
    const verdict = touch.command !== undefined && checksIn(touch.command).some((c) => c.kind === "test") ? testSummary(output) : undefined;
    if (verdict) touch.summary = verdict;
  }
}

/** Parses a whole Deep Code JSONL held in memory (tests, small files). */
export function parseDeepCodeSession(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new DeepCodeSession(cwd, into, meta);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

type Env = Record<string, string | undefined>;

/** The longest project code Deep Code keeps as the plain path with separators turned into `-`. */
export const DEEPCODE_PROJECT_CODE_MAX = 64;
/** Hex digits of the path hash appended when the plain code is longer than that. */
export const DEEPCODE_PROJECT_CODE_HASH = 16;

/**
 * The project folder name Deep Code gives a work folder (`getProjectCode`, packages/core/src/session.ts): the path
 * with `/` and `\` turned into `-` and `:` removed while that is 64 characters or fewer; otherwise the sanitized
 * folder name cut to 47 characters, `-`, and the first 16 hex digits of the SHA-256 of the resolved path
 * (lowercased on win32).
 */
export function deepcodeProjectCode(projectRoot: string, platform: NodeJS.Platform = process.platform, resolve: (p: string) => string = path.resolve): string {
  const legacy = projectRoot.replace(/[\\/]/g, "-").replace(/:/g, "");
  if (legacy.length <= DEEPCODE_PROJECT_CODE_MAX) return legacy;
  const normalized = resolve(projectRoot);
  const hashInput = platform === "win32" ? normalized.toLowerCase() : normalized;
  const hash = createHash("sha256").update(hashInput, "utf8").digest("hex").slice(0, DEEPCODE_PROJECT_CODE_HASH);
  const p = platform === "win32" ? path.win32 : path.posix;
  const sanitized = p
    .basename(normalized)
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  const prefix = sanitized.slice(0, DEEPCODE_PROJECT_CODE_MAX - DEEPCODE_PROJECT_CODE_HASH - 1).replace(/[-.]+$/g, "") || "project";
  return `${prefix}-${hash}`;
}

/**
 * Deep Code's home folder (`~/.deepcode`): `$VIBE_ATLAS_DEEPCODE_DIR` (ours, for tests and unusual installs; also
 * taken from this process's environment when `env` does not name it, so a test run that sets it once never reads
 * the real folder), else `~/.deepcode`. Deep Code has no environment override of its own (`os.homedir()`).
 */
export function deepcodeDir(env: Env = process.env, platform: NodeJS.Platform = process.platform): string {
  const ours = env.VIBE_ATLAS_DEEPCODE_DIR || process.env.VIBE_ATLAS_DEEPCODE_DIR;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();
  return p.join(home, ".deepcode");
}

interface SessionsIndex {
  entries: Record<string, unknown>[];
  originalPath?: string;
}

/** A project folder's `sessions-index.json`; an absent or unreadable one is empty. */
async function readIndex(projectDir: string): Promise<SessionsIndex> {
  try {
    const data = obj(JSON.parse(await fs.readFile(path.join(projectDir, "sessions-index.json"), "utf8")));
    return {
      entries: Array.isArray(data.entries) ? data.entries.map(obj) : [],
      originalPath: str(data.originalPath),
    };
  } catch {
    return { entries: [] };
  }
}

/** Whether a file holds at least one JSON message line (an empty file, or blank lines only, is no session). */
async function hasMessage(file: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return stripBom(buffer.toString("utf8", 0, bytesRead))
      .split("\n")
      .some((line) => {
        if (line.trim() === "" || !line.trimStart().startsWith("{")) return false;
        try {
          const r = obj(JSON.parse(line));
          return typeof r.role === "string" && typeof r.id === "string";
        } catch {
          return false;
        }
      });
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** The Deep Code sessions recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findDeepCodeSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const base = deepcodeDir(env);
  const found = new Map<string, SessionFile>();
  for (const dir of new Set(dirs.map((d) => path.resolve(d)))) {
    const projectDir = path.join(base, "projects", deepcodeProjectCode(dir));
    const index = await readIndex(projectDir);
    const cwd = index.originalPath ?? dir;
    for (const entry of await fs.readdir(projectDir).catch(() => [] as string[])) {
      if (!entry.endsWith(".jsonl") || entry === ".jsonl") continue;
      const file = path.join(projectDir, entry);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile() || stat.size === 0 || !(await hasMessage(file))) continue;
      if (!found.has(file)) found.set(file, { id: entry.slice(0, -".jsonl".length), file, modified: stat.mtimeMs, agent: "deepcode", cwd });
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Deep Code sessions on this machine (named by each project's `originalPath`), newest first. */
export async function newestDeepCodeFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const projects = path.join(deepcodeDir(env), "projects");
  const newest: { dir: string; modified: number }[] = [];
  for (const code of await fs.readdir(projects).catch(() => [] as string[])) {
    const projectDir = path.join(projects, code);
    const index = await readIndex(projectDir);
    if (!index.originalPath) continue;
    let modified = 0;
    for (const entry of await fs.readdir(projectDir).catch(() => [] as string[])) {
      if (!entry.endsWith(".jsonl")) continue;
      const stat = await fs.stat(path.join(projectDir, entry)).catch(() => null);
      if (stat?.isFile() && stat.mtimeMs > modified) modified = stat.mtimeMs;
    }
    for (const entry of index.entries) {
      const ms = timeOf(entry.updateTime);
      if (ms !== undefined && ms > modified) modified = ms;
    }
    if (modified > 0) newest.push({ dir: index.originalPath, modified });
  }
  return newest.sort((a, b) => b.modified - a.modified).slice(0, max);
}

/** Whether a file is a Deep Code session JSONL: a message with `id`, `sessionId`, a `role` of the four kinds, `createTime` and `messageParams`. */
export async function isDeepCodeSession(file: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const first = stripBom(buffer.toString("utf8", 0, bytesRead)).split("\n").find((l) => l.trim() !== "");
    if (!first) return false;
    const r = obj(JSON.parse(first));
    return (
      typeof r.id === "string" &&
      typeof r.sessionId === "string" &&
      typeof r.createTime === "string" &&
      typeof r.role === "string" &&
      ["system", "user", "assistant", "tool"].includes(r.role) &&
      "messageParams" in r &&
      typeof r.type !== "string" &&
      r.uuid === undefined
    );
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** Reads a Deep Code CLI session: its JSONL messages, with the title and folder its project's sessions index names. */
export async function loadDeepCodeSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const cwd = session.cwd ?? fallbackCwd;
  const index = await readIndex(path.dirname(session.file));
  const entry = index.entries.find((e) => e.id === session.id);
  const main = new DeepCodeSession(cwd, undefined, meta);
  await forEachLine(session.file, (line) => void main.line(line));
  const parsed = main.finish();
  parsed.id = session.id;
  parsed.cwd ??= index.originalPath ?? cwd;
  if (meta && entry) {
    const summary = str(entry.summary);
    if (summary) {
      meta.title = summary.trim();
      meta.titleKind = "ai";
    }
  }
  return parsed;
}
