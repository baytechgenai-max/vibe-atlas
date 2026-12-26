/**
 * Factory Droid CLI sessions for `recap`: what a Factory Droid session touched, read from its JSONL transcript.
 *
 * Factory Droid CLI is Factory's terminal coding agent (`@factory/cli` / `droid`, the `droid` command; 1.40.0,
 * published 2026-12-23). Read from its published npm package (the `@factory/cli` launcher and the
 * `@factory/cli-darwin-arm64` binary's strings), its SDK's types (`@factory/droid-sdk` 0.12.0), and its docs
 * (docs.factory.com: Droid CLI settings, Harness MCP, Enterprise session data). Nothing was installed or run here;
 * the test fixtures are hand-written from those sources.
 *
 * Where:
 *
 *     <home>/sessions/<project-dir>/<uuid>.jsonl          the transcript (one JSON record per line)
 *     <home>/sessions/<project-dir>/<uuid>.settings.json  the session's settings (model, effort, token usage; not read)
 *     <home>/sessions/<uuid>.jsonl                        the older flat layout, still read
 *
 * `<home>` is `~/.factory` (`%USERPROFILE%\.factory` on Windows: docs, Droid CLI settings). `$FACTORY_HOME_OVERRIDE`
 * when non-empty replaces the user home it hangs under (`<override>/.factory`): the SDK's `droidStore` reads
 * `FACTORY_HOME_OVERRIDE || HOME` and joins `.factory/sdk-droid` under it. `$FACTORY_SESSIONS_HOME` when non-empty is
 * the sessions folder itself. Dev builds use `.factory-dev` (the binary's `factoryDirName`); this reads `.factory`
 * only.
 *
 * The project folder under `sessions/` is a sanitised directory name for the session's working folder
 * (`sanitizePathToDirectoryName` / `sessionProjectKey` in the binary), and a session that moved between layouts is
 * "at a new path under the same id". This reader does not rebuild that name: it reads the first line of each
 * transcript, the session's summary (`session_start`), which holds the working folder (`cwd`, or `lastCwd`), and
 * matches on that. A transcript copied out of `sessions/` reads as no session (its first line is still Factory's).
 *
 * A transcript:
 * - line 1, the summary: `{ "type": "session_start", "cwd"?, "lastCwd"?, "title"?, "callingSessionId"?,
 *   "callingToolUseId"?, "isSessionTitleManuallySet"?, "forkedAtMessageId"?, ... }`. A file with no session_start
 *   first line (or none in its first 64 KB) is not a Factory Droid transcript. Its `title` is the session title
 *   (`custom` when `isSessionTitleManuallySet`, else the generated one).
 * - `{ "type": "message", "message": Message }` records, whole messages (not streams): `Message` is
 *   `{ id, role: "user" | "assistant" | "tool" | "system", content: Block[], createdAt, updatedAt, parentId?, seq?,
 *   modelId?, visibility?: "both" | "llm_only" | "user_only", hookEventName?, systemNotice?, ... }` (the SDK's
 *   `FactoryDroidMessageSchema`). Blocks are Anthropic-shaped: `text { text }`, `image`, `thinking { thinking,
 *   signature, durationMs? }`, `redacted_thinking`, `tool_use { id, name, input }`, `tool_result { toolUseId,
 *   content, isError? }` (also seen written `tool_use_id` / `is_error`), `document`. Tool results are carried by a
 *   message with role `tool` (the daemon's tool message, one result per call) or, in older transcripts, by a
 *   `user` message (the SDK: "a tool message, or a user message in an older transcript"); both are read. A
 *   message with `hookEventName` is a hook run logged as a message, not the conversation. A `user` message with
 *   `visibility` `llm_only` is context the CLI injected, `user_only` is shown to the person and never typed by
 *   them; `hiddenFromUserViews`, `systemNotice`, `literalText` (an automation's event) and `sender` (sent by
 *   another mission session) are not the person's prompt either.
 * - `{ "type": "agent_turn_outcome", ... }` (a turn ended) and `{ "type": "compaction_state", ... }` (the history
 *   was compacted); other record kinds (`message_reaction`, ...) and torn lines are skipped, as the CLI's own
 *   reader skips lines it cannot decode.
 *
 * Tools (the binary's tool-name list; input shapes from the SDK's 0.12.0 tool schemas and the binary): `Execute`
 * (the shell: `{ command, summary?, timeout?, riskLevel?, riskLevelReason?, fireAndForget? }` — `fireAndForget`
 * starts it in the background and returns launch text, `exitCode: null`, a pid and a log path, or the inline
 * result when it finished during launch), `Read` (`file_path`, `offset?`, `limit?`), `Create` (`file_path`,
 * `content`; overwrites a file the session already read, so that is a replacement, not a new file), `Edit`
 * (`file_path`, `old_str`, `new_str`, `change_all?`), `MultiEdit`, `ApplyPatch` (`file_path`, `patch` — or the
 * bare `input` the binary asks for: the `*** Begin Patch` envelope), `Grep` (`pattern`, `path?`, `glob_pattern`,
 * `output_mode`, `case_insensitive`, `context_before`, `context_after`, `head_limit`, `multiline`,
 * `fixed_string`), `Glob` (`patterns`, `folder`, `excludePatterns`), `LS` (`directory_path`, `ignorePatterns`),
 * `FetchUrl`, `WebSearch`, `TodoWrite`, `Task`, `Skill`, `AskUser`, `GenerateDroid`, `Script`, and the rest of
 * the list; MCP tools are named by their server. A failed `Execute` reports its exit code in the result
 * (`Exit code N` / `exit code: N`, "Command failed (exit code: N)", or a serialized `"exitCode": N`);
 * `runResult` reads it.
 *
 * MCP: `<home>/mcp.json` (user), `.factory/mcp.json` in an ancestor folder, and `.factory/mcp.json` in the project
 * root; `{ "mcpServers": { "<name>": { type?: "stdio" | "http" | "sse", command, args, env?, url?, headers?, oauth?,
 * disabled?, enabledTools?, disabledTools?, timeout?, connectTimeout? } } }`. Read with `jsonc-parser` (comments
 * and trailing commas allowed; `parseJsoncText` in the binary). `droid mcp add` writes the user file. `${NAME}` is
 * expanded in env values, headers values and oauth.clientId / oauth.clientSecret only (not command, args or url).
 * A stdio server starts in the folder droid runs in, so the entry has no `--root`. The binary has no `ui://`,
 * `mcp-ui` or `ext-apps` handling, so the tools answer in text.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its test
 * summary. Parsing is pure ({@link DroidSession}); the disk is touched only by {@link findDroidSessions},
 * {@link isDroidSession}, {@link newestDroidFolders} and {@link loadDroidSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { patchOpsIn, type PatchOp } from "./codex-session.ts";
import { testSignals } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

type Env = Record<string, string | undefined>;

const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);

/** A time in Unix ms: Factory's `createdAt` / `updatedAt` are numbers; an ISO string is taken too. */
function msOf(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return validTime(value);
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

const splitLines = (value: unknown): string[] => (typeof value === "string" && value !== "" ? value.split("\n") : []);

/** Lines in a file's content: a trailing newline does not start another line. */
function lineCount(text: unknown): number {
  if (typeof text !== "string" || text === "") return 0;
  const parts = text.split("\n");
  return text.endsWith("\n") ? parts.length - 1 : parts.length;
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** The text of a tool result's `content`: a string, or `{ type: "text", text }` parts. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => str(obj(p).text) ?? "").join("\n");
  return "";
}

/** A Factory tool's canonical name: the ones the recap knows by another word, else the name as written. */
export function canonicalDroidTool(name: string): string {
  switch (name) {
    case "Execute":
      return "bash";
    case "Read":
      return "read";
    case "Create":
      return "write";
    case "Edit":
      return "edit";
    case "MultiEdit":
      return "multiedit";
    case "ApplyPatch":
      return "apply_patch";
    case "Grep":
      return "grep";
    case "Glob":
      return "glob";
    case "LS":
      return "ls";
    default:
      return name;
  }
}

interface Call {
  id: string;
  /** As written in the transcript. */
  name: string;
  /** Canonical name (see {@link canonicalDroidTool}). */
  canonical: string;
  args: Record<string, unknown>;
  at?: number;
  ops?: PatchOp[];
  result?: { text: string; isError: boolean };
  resultAt?: number;
}

/**
 * An exit code an `Execute` result states: "Exit code N" / "exit code: N" at the head of a line, the UI's
 * "Command failed (exit code: N)", or a serialized `"exitCode": N` (a `null` there is no exit code).
 */
function factoryExitCode(text: string): number | undefined {
  const head = text.slice(0, 1000);
  const line = /(?:^|\n)\s*(?:Error:\s*)?(?:Exit code:?|exit code:?)\s*(\d+)\b/i.exec(head);
  if (line) return Number(line[1]);
  const failed = /\(exit code:?\s*(\d+)\)/i.exec(head);
  if (failed) return Number(failed[1]);
  const field = /"?exitCode"?\s*:\s*(\d+)\b/.exec(head);
  return field ? Number(field[1]) : undefined;
}

/**
 * What an `Execute` result says: its text, its exit code, whether it timed out (`signal: "TIMEOUT"`), and
 * whether it is the launch receipt of a job still running (the binary: "A running job returns launch text in
 * `output`, `exitCode: null`, and `pid`/`outputFile`"). The result is either that serialized object or text.
 */
function executeOutcome(text: string): { text: string; code?: number; timedOut: boolean; launched: boolean } {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && ("output" in parsed || "exitCode" in parsed)) {
        const code = typeof parsed.exitCode === "number" && Number.isFinite(parsed.exitCode) ? parsed.exitCode : undefined;
        const signal = typeof parsed.signal === "string" ? parsed.signal : undefined;
        return {
          text: typeof parsed.output === "string" ? parsed.output : "",
          ...(code !== undefined ? { code } : {}),
          timedOut: signal === "TIMEOUT",
          launched: parsed.exitCode === null && (parsed.pid !== undefined || parsed.outputFile !== undefined),
        };
      }
    } catch {
      // plain text that happens to start with a brace
    }
  }
  const code = factoryExitCode(text);
  return { text, ...(code !== undefined ? { code } : {}), timedOut: false, launched: false };
}

/**
 * Parses a Factory Droid transcript one line at a time. Feed every line to {@link line}, then take {@link finish}'s
 * session. Lines that are not JSON objects, or are not records the recap reads, are skipped.
 */
export class DroidSession {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly byId = new Map<string, Call>();
  private readonly cwd: string;
  private workingDir?: string;
  private title?: string;
  private titleCustom = false;
  private firstPromptText?: string;

  constructor(cwd: string, into?: ParsedSession, private readonly meta?: TranscriptMeta, private readonly light = false) {
    this.session = into ?? { id: "", toolCalls: 0, subagents: 0, touches: [] };
    this.cwd = cwd;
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

  line(raw: string): void {
    const line = raw.trim();
    if (line === "" || line[0] !== "{") return;
    let record: Record<string, unknown>;
    try {
      record = obj(JSON.parse(line));
    } catch {
      return;
    }
    const type = str(record.type);
    if (type === "session_start") {
      const id = str(record.sessionId);
      if (id && !this.session.id) this.session.id = id;
      const dir = str(record.cwd) ?? str(record.lastCwd);
      if (dir) this.workingDir = dir;
      const title = str(record.title);
      if (title) {
        this.title = title.trim();
        this.titleCustom = record.isSessionTitleManuallySet === true;
      }
      return;
    }
    if (type === "message") {
      this.message(obj(record.message));
      return;
    }
    // agent_turn_outcome, compaction_state, message_reaction and other metadata records: no tools, no prompt.
  }

  private message(m: Record<string, unknown>): void {
    if (Object.keys(m).length === 0) return;
    // Hook runs are logged as messages; they are not the conversation.
    if (m.hookEventName !== undefined) return;
    const at = msOf(m.createdAt) ?? msOf(m.updatedAt);
    const role = str(m.role);
    const blocks = arr(m.content).map(obj);
    if (role === "user") {
      const visibility = str(m.visibility);
      // llm_only is context the CLI injected; user_only, hiddenFromUserViews, a system notice, an automation's
      // literalText and a message another mission session sent (sender) are not the person typing.
      const human =
        visibility !== "llm_only" &&
        visibility !== "user_only" &&
        m.systemNotice !== true &&
        m.hiddenFromUserViews !== true &&
        m.literalText !== true &&
        (m.sender === undefined || m.sender === null);
      if (human) {
        const text = blocks
          .filter((b) => b.type === "text")
          .map((b) => str(b.text) ?? "")
          .join(" ")
          .trim();
        if (text !== "" && !text.startsWith("<") && !text.startsWith("Caveat:") && !text.startsWith("[Request interrupted")) {
          if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
          this.firstPromptText ??= text;
          if (this.meta?.wantPrompt && this.meta.prompt === undefined) this.meta.prompt = text;
        }
      }
    }
    // Tool results ride in a user message (older transcripts) or in a message with role "tool" (the daemon's
    // tool message; `FactoryDroidMessageSchema` roles user | assistant | tool | system).
    if (role === "user" || role === "tool") {
      for (const block of blocks) {
        if (block.type !== "tool_result") continue;
        const id = str(block.toolUseId) ?? str(block.tool_use_id);
        if (!id) continue;
        const call = this.byId.get(id);
        if (!call) continue;
        const isError = block.isError === true || block.is_error === true;
        const raw = block.content ?? block.modelContent ?? block.displayContent;
        call.result = this.light && call.canonical !== "edit" && call.canonical !== "apply_patch" ? { text: "", isError } : { text: resultText(raw), isError };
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
      const canonical = canonicalDroidTool(name);
      const call: Call = { id, name, canonical, args, ...(at !== undefined ? { at } : {}) };
      if (canonical === "apply_patch") call.ops = patchOpsIn(str(args.patch) ?? str(args.input) ?? "");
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
      if (call.canonical === "apply_patch") {
        for (const op of call.ops ?? []) {
          const file = op.moveTo ?? op.path;
          const touch: Touch = { tool: call.name, kind: "edit", paths: file ? [this.resolve(file)] : [], added: op.added, removed: op.removed };
          if (op.op === "add" && !call.result?.isError) touch.created = true;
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
      // Create overwrites a file the session already read or edited (Factory asks for a Read first): that is a
      // replacement, not a new file; and a failed write made nothing.
      if (touch.created) {
        if (touch.failed) delete touch.created;
        else if (call.canonical === "write" && this.session.touches.some((t) => !t.failed && (t.kind === "read" || t.kind === "edit") && t.paths[0] === touch.paths[0])) delete touch.created;
      }
      this.session.touches.push(touch);
    }
    if (this.workingDir) this.session.cwd = this.workingDir;
    this.session.cwd ??= this.cwd;
    if (this.meta) {
      if (this.title) {
        this.meta.title = this.title;
        this.meta.titleKind = this.titleCustom ? "custom" : "ai";
      } else if (this.meta.title === undefined && this.firstPromptText !== undefined) {
        this.meta.title = this.firstPromptText;
        this.meta.titleKind = "ai";
      }
    }
    return this.session;
  }

  /** The touch a call's arguments describe (no outcome yet). */
  private touchFrom(call: Call): Touch | undefined {
    const { canonical, name, args } = call;
    if (canonical === "bash") {
      const command = str(args.command);
      if (!command) return undefined;
      // Execute's own field is `fireAndForget` (SDK 0.12.0 `ExecuteToolInputSchema`, the binary's schema); the
      // older spellings are still read.
      const background = args.fireAndForget === true || args.fire_and_forget === true || args.background === true || args.run_in_background === true || args.runInBackground === true;
      return { tool: name, kind: "run", paths: [], command, ...(background ? { background: true } : {}) };
    }
    if (canonical === "read") {
      const file = str(args.file_path) ?? str(args.path);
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
      const before = str(args.old_str) ?? str(args.old_string);
      const after = str(args.new_str) ?? str(args.new_string);
      if (before === undefined || after === undefined) return file ? { tool: name, kind: "edit", paths: [this.resolve(file)] } : undefined;
      const counts = textDiffCounts(before, after);
      const touch: Touch = { tool: name, kind: "edit", paths: file ? [this.resolve(file)] : [], added: counts.added, removed: counts.removed };
      setSignals(touch, splitLines(after), splitLines(before));
      return touch;
    }
    if (canonical === "multiedit") {
      const file = str(args.file_path) ?? str(args.path);
      const edits: { before: string; after: string }[] = [];
      for (const e of arr(args.edits).map(obj)) {
        const before = str(e.old_str) ?? str(e.old_string);
        const after = str(e.new_str) ?? str(e.new_string);
        if (before !== undefined && after !== undefined) edits.push({ before, after });
      }
      const before = str(args.old_str) ?? str(args.old_string);
      const after = str(args.new_str) ?? str(args.new_string);
      if (before !== undefined && after !== undefined) edits.push({ before, after });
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
    if (canonical === "grep" || canonical === "glob" || canonical === "ls") {
      // Grep takes `path`; Glob takes `folder` (absolute directory to search in); LS takes `directory_path`.
      const given = str(args.path) ?? (canonical === "glob" ? str(args.folder) : canonical === "ls" ? str(args.directory_path) : undefined);
      return { tool: name, kind: "search", paths: [given ? this.resolve(given) : this.resolve(".")] };
    }
    return undefined;
  }

  /** How an Execute call ended. */
  private endRun(touch: Touch, call: Call): void {
    const r = call.result;
    const out = r ? executeOutcome(r.text) : undefined;
    // A fireAndForget call whose command finished during launch reports its exit status inline; one still
    // running returns a launch receipt (a pid and log path, `exitCode: null`) and is a background run.
    if (touch.background) {
      if (!out || out.launched || (out.code === undefined && !out.timedOut)) return;
      delete touch.background;
    }
    if (!out) {
      touch.resultUnknown = DROID_NO_RESULT;
      return;
    }
    runResult(touch, out.timedOut ? `timed out\n${out.text}` : out.text, r!.isError || out.timedOut || (out.code !== undefined && out.code !== 0), undefined, out.code);
  }
}

export const DROID_NO_RESULT = "Factory Droid's transcript has the call but no result (the session ended while it ran)";

/** Parses a whole Factory Droid transcript held in memory (tests, small files). */
export function parseDroidTranscript(text: string, fallbackCwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new DroidSession(fallbackCwd, into, meta);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  const parsed = parser.finish();
  parsed.agent ??= "droid";
  return parsed;
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

const platformPath = (platform: NodeJS.Platform): typeof path.posix => (platform === "win32" ? path.win32 : path.posix);
const homeOf = (env: Env, platform: NodeJS.Platform): string => (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();

/** An environment variable as the platform reads it: Windows names are case-insensitive (the SDK's `variable`). */
function envVar(env: Env, key: string, platform: NodeJS.Platform): string | undefined {
  if (platform !== "win32") return env[key];
  const spelling = Object.keys(env)
    .filter((name) => name.toUpperCase() === key)
    .sort()[0];
  return spelling === undefined ? undefined : env[spelling];
}

/**
 * Factory Droid's home folder (`~/.factory`, `%USERPROFILE%\.factory`): `$VIBE_ATLAS_DROID_DIR` (ours, for tests and
 * unusual installs; also taken from this process's environment when `env` does not name it), else `<home>/.factory`
 * where `<home>` is `$FACTORY_HOME_OVERRIDE` when non-empty (resolved), else the user's home. The override is the
 * user-home replacement, not `.factory` itself: the SDK's `droidStore` reads `FACTORY_HOME_OVERRIDE || HOME` and
 * joins `.factory` under it (`<home>/.factory/sdk-droid/<platform>`), and its example sets the override to a
 * disposable HOME, with the CLI writing `<home>/.factory-dev/settings.json` there.
 */
export function droidHomeDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, home = homeOf(env, platform)): string {
  const ours = env.VIBE_ATLAS_DROID_DIR || process.env.VIBE_ATLAS_DROID_DIR;
  if (ours) return path.resolve(ours);
  const p = platformPath(platform);
  const override = envVar(env, "FACTORY_HOME_OVERRIDE", platform);
  return p.join(override ? p.resolve(override) : home, ".factory").normalize("NFC");
}

/** The folder Factory Droid keeps transcripts in: `$FACTORY_SESSIONS_HOME` when non-empty (resolved), else `<home>/sessions`. */
export function droidSessionsDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, home = homeOf(env, platform)): string {
  const p = platformPath(platform);
  const sessions = envVar(env, "FACTORY_SESSIONS_HOME", platform);
  if (sessions) return p.resolve(sessions).normalize("NFC");
  return p.join(droidHomeDir(env, platform, home), "sessions").normalize("NFC");
}

/** The largest first line read while looking for the session summary (droidview's FIRST_LINE_MAX). */
const FIRST_LINE_MAX = 64 * 1024;

/**
 * The transcript's first line, when it is Factory Droid's session summary (`type: "session_start"`). Reads at most
 * the first 64 KB, so it is cheap enough to run on every `.jsonl` in the sessions folder.
 */
async function readStart(file: string): Promise<Record<string, unknown> | undefined> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(FIRST_LINE_MAX);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead === 0) return undefined;
    const text = stripBom(buffer.toString("utf8", 0, bytesRead));
    const nl = text.indexOf("\n");
    const first = (nl >= 0 ? text.slice(0, nl) : nl < 0 && bytesRead < FIRST_LINE_MAX ? text : "").trim();
    if (first === "" || first[0] !== "{") return undefined;
    const record = obj(JSON.parse(first));
    return record.type === "session_start" ? record : undefined;
  } catch {
    return undefined;
  } finally {
    await handle?.close();
  }
}

/** Every `*.jsonl` directly under `root` and one folder below it, with its mtime. */
async function transcriptFiles(root: string): Promise<{ id: string; file: string; modified: number }[]> {
  const out: { id: string; file: string; modified: number }[] = [];
  const add = async (file: string) => {
    const base = path.basename(file);
    if (!base.endsWith(".jsonl") || base === ".jsonl") return;
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile() || stat.size === 0) return;
    out.push({ id: base.slice(0, -".jsonl".length), file, modified: stat.mtimeMs });
  };
  for (const entry of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(root, entry.name);
    if (entry.isFile()) await add(full);
    else if (entry.isDirectory()) {
      for (const inner of await fs.readdir(full).catch(() => [] as string[])) await add(path.join(full, inner));
    }
  }
  return out;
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
 * The Factory Droid sessions recorded for `dirs` (the folder as given and its real path): transcripts whose summary
 * line names one of them as `cwd` (or `lastCwd`), newest first.
 */
export async function findDroidSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const wanted = new Map<string, string>();
  for (const dir of dirs) {
    wanted.set(path.resolve(dir), dir);
    const real = await fs.realpath(dir).catch(() => undefined);
    if (real && !wanted.has(real)) wanted.set(real, dir);
  }
  const found = new Map<string, SessionFile>();
  for (const entry of await transcriptFiles(droidSessionsDir(env))) {
    const start = await readStart(entry.file);
    if (!start) continue;
    const folder = str(start.cwd) ?? str(start.lastCwd);
    if (!folder) continue;
    const match = await pathMatch(wanted, folder);
    if (!match) continue;
    found.set(entry.file, { id: entry.id, file: entry.file, modified: entry.modified, agent: "droid", cwd: match });
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/**
 * Whether a file is a Factory Droid transcript: a `.jsonl` directly in `<sessions>/` or one folder below it, whose
 * first line is Factory Droid's `session_start` summary.
 */
export async function isDroidSession(file: string, env: Env = process.env): Promise<boolean> {
  const root = path.resolve(droidSessionsDir(env));
  const resolved = path.resolve(file);
  const rel = path.relative(root, resolved);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return false;
  const parts = rel.split(path.sep);
  if (parts.length < 1 || parts.length > 2) return false;
  if (parts.some((p) => p === "" || p === "." || p === "..")) return false;
  const base = parts[parts.length - 1]!;
  if (!base.endsWith(".jsonl") || base === ".jsonl") return false;
  return (await readStart(resolved)) !== undefined;
}

/** The folders of the newest Factory Droid sessions on this machine (each summary line's `cwd`), newest first. */
export async function newestDroidFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const newest = new Map<string, number>();
  for (const entry of await transcriptFiles(droidSessionsDir(env))) {
    const start = await readStart(entry.file);
    if (!start) continue;
    const folder = str(start.cwd) ?? str(start.lastCwd);
    if (!folder || !path.isAbsolute(folder)) continue;
    const key = path.resolve(folder);
    if ((newest.get(key) ?? 0) < entry.modified) newest.set(key, entry.modified);
  }
  return [...newest.entries()]
    .map(([dir, modified]) => ({ dir, modified }))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, Math.max(max, 1));
}

/**
 * Reads a Factory Droid session: its JSONL transcript. `light` (the session list) skips the text of results other
 * than edits' and ApplyPatch's.
 */
export async function loadDroidSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, light = false): Promise<ParsedSession> {
  const parser = new DroidSession(session.cwd ?? fallbackCwd, undefined, meta, light);
  await forEachLine(session.file, (line) => parser.line(line));
  const parsed = parser.finish();
  parsed.agent = "droid";
  if (!parsed.id) parsed.id = session.id;
  if (!parsed.cwd) parsed.cwd = fallbackCwd;
  return parsed;
}
