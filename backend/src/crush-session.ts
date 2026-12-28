/**
 * Crush sessions for `recap`: what a session of Crush (Charm's open-source terminal coding agent,
 * github.com/charmbracelet/crush) touched, read from the SQLite database Crush keeps in each project.
 *
 * Crush does not document the format; this follows its public source at tag v1.1.0 (commit fab3133, 2026-12-17, the
 * newest release on 2026-12-22). Crush was not installed or run; the fixtures are written by hand from these types.
 * Baton reads the same database for its handoff briefs (github.com/baytechgenai-max/baton, `code/src/crush-session.ts`);
 * the recap needs more of it (line counts, reads, searches, test output), checked in the same source.
 *
 * - Where (`internal/config/load.go` `setDefaults`, `GlobalConfigData`, `GlobalConfig`; `internal/db/connect.go`): one
 *   file per project, `<data dir>/crush.db`. The data dir is `--data-dir`, else `$CRUSH_DATA_DIR`, else the
 *   `data_directory` option, else the nearest `.crush` from the folder Crush starts in up to the top of the git
 *   repository, else `<start>/.crush`; a relative one is taken from the start folder. Every start is listed in
 *   `projects.json` (`internal/projects/projects.go`: `{ projects: [{ path, data_dir, last_accessed }] }`) in Crush's
 *   global data folder: `$CRUSH_GLOBAL_DATA`, else `$XDG_DATA_HOME/crush`, else `%LOCALAPPDATA%\crush` on Windows,
 *   else `~/.local/share/crush`. For a folder, Atlas reads: the data dirs `projects.json` lists for exactly that
 *   folder, `$CRUSH_DATA_DIR`, `options.data_directory` in the folder's `.crush.json` or `crush.json` (else in Crush's
 *   global data `crush.json` or global `crush.json`: `$CRUSH_GLOBAL_CONFIG`, else `crush` in `$XDG_CONFIG_HOME` or
 *   `~/.config`, Windows too), and `<folder>/.crush`. An absolute `$CRUSH_DATA_DIR` or global `data_directory` is one
 *   database for every project: it is read only for the folders `projects.json` lists with it. A `data_directory` set
 *   only in a `crushrc` (Crush's Bash config) is not followed: Atlas does not run a person's shell script.
 * - Tables (`internal/db/migrations/*.sql`): `sessions (id, parent_session_id, title, ..., updated_at, created_at,
 *   ...)` and `messages (id, session_id, role, parts, created_at, updated_at, finished_at, ..., is_summary_message)`,
 *   times in Unix seconds. A session has no folder: the database is the project's (a `.crush` that several start
 *   folders share holds the sessions of all of them, and Crush does not record which). A sub-agent's session (the
 *   `agent` tool and others: `CreateTaskSession`) and a title session (`title-<id>`) have a `parent_session_id`: not
 *   listed; a sub-agent's tool calls are read with its parent.
 * - `parts` (`internal/message/content.go`): a JSON array of `{ type, data }`: `text { text, hidden?, context? }`,
 *   `reasoning`, `tool_call { id, name, input (JSON text), finished, started_at_ms? }`, `tool_result { tool_call_id,
 *   name, content, metadata (JSON text), is_error, outcome?, finished_at_ms? }` (in `tool` messages), `finish`,
 *   `shell_command { command, output, exit_code }` (a `!` command the person ran), `sub_agent_report { label, output,
 *   failed, job? }`. A `user` message of text that is not hidden is a prompt (`IsPrompt`), except the request Crush
 *   re-sends after summarizing ("The previous session was interrupted because it got too long, ..."). `outcome` is
 *   `denied` (the person refused: it never ran), `cancelled` or `interrupted` (`internal/agent/settle.go`).
 * - Tools (`internal/agent/tools/*.go`; a relative path is joined to the project folder, `filepathext.SmartJoin`):
 *   `edit { file_path, old_string, new_string, replace_all? }` (`<result>\nFile created: ...` when old_string was
 *   empty) and `multiedit { file_path, edits: [{ old_string, new_string }] }` (`File created with ...`), both with
 *   `metadata { additions, removals, old_content, new_content }`, the counts from Crush's own diff; `write { file_path,
 *   content }` with `metadata { diff, additions, removals }` (a unified diff; Crush does not say whether the file was
 *   new); `lsp_replace_symbol { file_path }` with `metadata { old_content, new_content }`; `download { file_path }`;
 *   `view { file_path }`; `glob`, `grep`, `ls { path? }`; `bash { command, run_in_background? }`. An error result
 *   (a refusal, no match) changed nothing.
 * - `bash` (`bash.go` `formatOutput`, `internal/shell/shell.go` `Describe`): the result is not an error even when the
 *   command failed; the output is stdout, stderr, then Crush's verdict, `Exit code N` (nothing for 0), `Command was
 *   aborted before completion` or `Error: ...`, then `<cwd>...</cwd>`; `no output` is an empty run that exited 0. An
 *   error result (blocked, no shell, arguments that did not parse, a call settled with no answer) never ran. A command
 *   moved to the background (`metadata.shell_id`) ends in a later `job_output` result for that shell
 *   (`metadata.done`) or in the job's `sub_agent_report` (`job`; `failed` exactly when a verdict line is there).
 *
 * What the record does not have: whether `write` made a new file; how a command ended when the last line of its
 * output starts `Error:` (Crush's verdict and the command's own stderr look the same there) or when it was stopped
 * (`Command was aborted`, a cancelled or interrupted call); a background run nobody read back; the files `lsp_rename`
 * or an MCP server changed.
 *
 * Reading: SQLite through the same dependency-free reader as Goose's and OpenCode's (`sqlite-read.ts`). Parsing is
 * pure ({@link CrushConversation}); the disk is touched only by {@link findCrushSessions}, {@link newestCrushFolders},
 * {@link isCrushDatabase} and {@link loadCrushSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { unifiedDiffLines } from "./gemini-session.ts";
import { blockLines } from "./kimi-session.ts";
import { testSignals } from "./session-checks.ts";
import { runResult, stripBom, textDiffCounts, trimEndWhitespace, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";
import { NO_SQLITE_READER, sqliteQuery, sqliteReader, type Row } from "./sqlite-read.ts";

/** Why a command's outcome is unknown when its call has no result. */
export const CRUSH_NO_RESULT = "Crush's record has the call but no result (the session stopped while it ran)";
/** Why a command's outcome is unknown when Crush stopped it, or its last line starts with `Error:`. */
export const CRUSH_UNRECORDED = "Crush's record does not say how it ended (it was stopped, or its last line is an Error: that may be the command's own output)";
/** Why a background command's outcome is unknown: nothing read its end back. */
export const CRUSH_BACKGROUND = "Crush moved it to the background and the session never read back how it ended";

export const CRUSH_DB = "crush.db";

type Env = Record<string, string | undefined>;

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const split = (value: unknown): string[] => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** Unix seconds (Crush's columns), or milliseconds (a value above 10^10), as milliseconds. */
export function crushTime(value: unknown): number | undefined {
  const n = num(typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value);
  if (n === undefined || n <= 0) return undefined;
  return validTime(n > 10_000_000_000 ? n : n * 1000);
}

/** Keeps the start and the end of a long output: the verdict and a test summary close it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

// ---------------------------------------------------------------------------------------------
// How a command ended

/** What a run's output says about how it ended (`shell.Describe`, the last line before `<cwd>`). */
export interface CrushRunEnd {
  /** The output with Crush's `<cwd>` tag taken off. */
  output: string;
  /** The exit code, when the output states it (0 when no verdict line is there). */
  exit?: number;
  /** Crush's text does not say how it ended (aborted, or `Error:` that may be the command's own stderr). */
  unrecorded?: boolean;
}

/** A `<cwd>…</cwd>` tag at the end of a bash result and the whitespace around it, taken off (linear: the tag is matched from its last occurrence, anchored to the end). */
function stripTrailingCwd(content: string): string {
  const open = content.lastIndexOf("<cwd>");
  if (open < 0 || !/^<cwd>[^<]*<\/cwd>\s*$/.test(content.slice(open))) return content;
  let start = open;
  while (start > 0 && /\s/.test(content[start - 1]!)) start--;
  return content.slice(0, start);
}

/** The end of a bash result (or a background job's output), from its text. */
export function crushRunEnd(content: string): CrushRunEnd {
  const output = trimEndWhitespace(stripTrailingCwd(content));
  if (output === "" || output === "no output") return { output: "", exit: 0 };
  const last = output.slice(output.lastIndexOf("\n") + 1).trim();
  const code = /^Exit code (-?\d+)$/.exec(last);
  if (code) return { output, exit: Number(code[1]) };
  if (last === "Command was aborted before completion" || last.startsWith("Error: ")) return { output, unrecorded: true };
  return { output, exit: 0 };
}

// ---------------------------------------------------------------------------------------------
// Reading one session

interface Result {
  content: string;
  meta: Record<string, unknown>;
  isError: boolean;
  outcome?: string;
  at?: number;
}

interface Call {
  /** '' for the session itself, else a sub-agent's session id. */
  scope: string;
  id: string;
  name: string;
  input: Record<string, unknown>;
  at?: number;
  result?: Result;
  /** A `!` command the person ran (not a tool call). */
  shell?: { output: string; exit: number };
}

/** One message as Crush stores it. */
export interface CrushMessage {
  role: string;
  /** The JSON text of the parts array (or the array). */
  parts: unknown;
  /** Unix seconds. */
  created?: unknown;
  /** `is_summary_message`. */
  summary?: unknown;
}

const RESUMED = /^The previous session was interrupted because it got too long, the initial user request was: `/;

/** Crush's own names for a session nobody named (`DefaultSessionName`, the sub-agent and title sessions). */
const PLACEHOLDER_TITLE = /^(untitled session|new session|new agent session|generate a title)?$/i;

const EDIT_TOOLS = new Set(["edit", "multiedit", "write", "lsp_replace_symbol", "download"]);

/**
 * One Crush session, message by message ({@link messages}), then {@link finish}. A sub-agent's messages go through
 * {@link messages} too, with its session id as `scope`: only its tool calls count.
 */
export class CrushConversation {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly byId = new Map<string, Call>();
  /** Background jobs that ended, by shell id: what their output said. */
  private readonly jobs = new Map<string, CrushRunEnd>();
  private readonly scopesWithCalls = new Set<string>();

  constructor(
    readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.session = into ?? { id: "", agent: "crush", cwd, toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "crush";
    this.session.cwd ??= cwd;
  }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  /** The messages of one session in the order Crush reads them back (`created_at`, then insertion); `scope` names a sub-agent's. */
  messages(list: readonly CrushMessage[], scope = ""): void {
    for (const m of list) this.message(m, scope);
  }

  private message(m: CrushMessage, scope: string): void {
    const parts = arr(parseJson(m.parts)).map(obj);
    const at = crushTime(m.created);
    if (scope === "") this.span(at);
    const said: string[] = [];
    let prompt = m.role === "user";
    for (const p of parts) {
      const d = obj(p.data);
      switch (p.type) {
        case "text":
          if (d.hidden !== true && typeof d.text === "string") said.push(d.text);
          break;
        case "tool_call": {
          const id = str(d.id) ?? "";
          const name = str(d.name) ?? "";
          const input = obj(parseJson(d.input));
          const started = crushTime(d.started_at_ms);
          // A call is stored while it streams and again when it is complete: the last copy is the one.
          const prior = id ? this.byId.get(`${scope}:${id}`) : undefined;
          if (prior) {
            prior.name = name || prior.name;
            prior.input = input;
            if (started !== undefined) prior.at = started;
            break;
          }
          const c: Call = { scope, id, name, input, ...((started ?? at) !== undefined ? { at: started ?? at } : {}) };
          this.calls.push(c);
          if (id) this.byId.set(`${scope}:${id}`, c);
          if (scope !== "") this.scopesWithCalls.add(scope);
          break;
        }
        case "tool_result": {
          const c = this.byId.get(`${scope}:${str(d.tool_call_id) ?? ""}`);
          if (!c) break;
          const meta = obj(parseJson(d.metadata));
          const outcome = str(d.outcome) ?? str(meta.outcome);
          const done = crushTime(d.finished_at_ms) ?? at;
          c.result = { content: typeof d.content === "string" ? d.content : "", meta, isError: d.is_error === true, ...(outcome ? { outcome } : {}), ...(done !== undefined ? { at: done } : {}) };
          break;
        }
        case "shell_command": {
          prompt = false;
          // A `!` command the person ran in the session: it ran, with its exit code. Kept in order with the calls.
          const command = str(d.command);
          if (!command || scope !== "") break;
          this.calls.push({ scope, id: "", name: "!", input: { command }, ...(at !== undefined ? { at } : {}), shell: { output: typeof d.output === "string" ? d.output : "", exit: num(d.exit_code) ?? 0 } });
          break;
        }
        case "sub_agent_report": {
          prompt = false;
          // A background job's report: how that job ended (`failed` is set exactly when Crush added a verdict line).
          const job = str(d.job);
          if (!job || this.jobs.has(job)) break;
          const output = typeof d.output === "string" ? d.output : "";
          const end = crushRunEnd(output);
          this.jobs.set(job, d.failed === true ? end : { output: end.output, exit: 0 });
          break;
        }
        default:
          break;
      }
    }
    if (scope !== "" || !prompt) return;
    const text = said.join("\n").trim();
    if (text === "" || RESUMED.test(text)) return;
    if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
    if (this.meta?.wantPrompt && this.meta.prompt === undefined && !text.startsWith("/")) this.meta.prompt = text;
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    // Background jobs read back with job_output: how they ended, by shell id.
    for (const c of this.calls) {
      if (c.name !== "job_output" || !c.result || c.result.isError) continue;
      const shell = str(c.result.meta.shell_id) ?? str(c.input.shell_id);
      if (!shell || c.result.meta.done !== true || this.jobs.has(shell)) continue;
      // `Status: completed\n\n<output>`.
      this.jobs.set(shell, crushRunEnd(c.result.content.replace(/^Status: \w+\n\n?/, "")));
    }
    for (const c of this.calls) {
      if (!c.shell) this.session.toolCalls++;
      const at = c.result?.at ?? c.at;
      if (c.scope === "") this.span(at);
      if (c.scope === "" && !c.shell && c.at !== undefined && (this.session.firstCall === undefined || c.at < this.session.firstCall)) this.session.firstCall = c.at;
      const touch = this.touch(c);
      if (!touch) continue;
      if (at !== undefined) touch.at = at;
      this.session.touches.push(touch);
    }
    this.session.subagents += this.scopesWithCalls.size;
    this.calls.length = 0;
    this.byId.clear();
    this.scopesWithCalls.clear();
    return this.session;
  }

  private resolve(given: string): string {
    if (given === "~" || given.startsWith("~/") || given.startsWith("~\\")) return path.join(os.homedir(), given.slice(2));
    return path.resolve(this.cwd, given);
  }

  private touch(c: Call): Touch | undefined {
    const { name, input } = c;
    const r = c.result;
    if (c.shell) {
      const touch: Touch = { tool: "shell_command", kind: "run", paths: [], command: String(input.command) };
      const output = keep(c.shell.output);
      runResult(touch, c.shell.exit === 0 ? output : `Exit code ${c.shell.exit}\n${output}`, c.shell.exit !== 0);
      return touch;
    }
    if (name === "bash") return this.run(c);
    // A call with no result, or an error result (a refusal, no match), did not happen.
    const flags: { failed?: true } = !r || r.isError || r.outcome ? { failed: true } : {};
    if (EDIT_TOOLS.has(name)) {
      const given = str(input.file_path) ?? str(r?.meta.file_path);
      if (!given) return undefined;
      return { ...this.edit(c), ...flags, paths: [this.resolve(given)] };
    }
    if (name === "view") {
      const given = str(input.file_path);
      return given ? { tool: name, kind: "read", paths: [this.resolve(given)], ...flags } : undefined;
    }
    if (name === "glob" || name === "grep" || name === "ls") {
      const given = str(input.path);
      return { tool: name, kind: "search", paths: [given ? this.resolve(given) : this.cwd] };
    }
    return undefined;
  }

  /** An edit's line counts: Crush's own (`additions` / `removals`) when it kept them, else from the call; signals from the lines. */
  private edit(c: Call): Touch {
    const { name, input } = c;
    const meta = c.result?.meta ?? {};
    const touch: Touch = { tool: name, kind: "edit", paths: [] };
    let added: string[] = [];
    let removed: string[] = [];
    if (name === "edit") {
      added = split(input.new_string);
      removed = split(input.old_string);
      Object.assign(touch, textDiffCounts(typeof input.old_string === "string" ? input.old_string : "", typeof input.new_string === "string" ? input.new_string : ""));
    } else if (name === "multiedit") {
      const total = { added: 0, removed: 0 };
      for (const e of arr(input.edits).map(obj)) {
        const before = typeof e.old_string === "string" ? e.old_string : "";
        const after = typeof e.new_string === "string" ? e.new_string : "";
        const counts = textDiffCounts(before, after);
        total.added += counts.added;
        total.removed += counts.removed;
        added.push(...split(after));
        removed.push(...split(before));
      }
      Object.assign(touch, total);
    } else if (name === "write") {
      if (typeof meta.diff === "string" && meta.diff !== "") ({ added, removed } = unifiedDiffLines(meta.diff.replace(/\r\n/g, "\n")));
      else added = split(input.content);
      Object.assign(touch, { added: added.length, removed: removed.length });
    } else if (name === "lsp_replace_symbol") {
      if (typeof meta.old_content === "string" && typeof meta.new_content === "string") ({ added, removed } = blockLines(meta.old_content, meta.new_content));
      Object.assign(touch, { added: added.length, removed: removed.length });
    } else {
      // download: the file was written; its lines are not in the record.
      Object.assign(touch, { added: 0, removed: 0 });
    }
    // Crush's own counts (its diff of the file before and after) win over the ones from the call.
    const additions = num(meta.additions);
    const removals = num(meta.removals);
    if (additions !== undefined && removals !== undefined && c.result && !c.result.isError) Object.assign(touch, { added: additions, removed: removals });
    if ((name === "edit" || name === "multiedit") && c.result && !c.result.isError && /^(?:<result>\s*)?File created\b/.test(c.result.content.trimStart())) touch.created = true;
    setSignals(touch, added, removed);
    return touch;
  }

  /** How a `bash` call ended (see the top of this file). */
  private run(c: Call): Touch | undefined {
    const command = str(c.input.command);
    if (!command) return undefined;
    const touch: Touch = { tool: "bash", kind: "run", paths: [], command };
    const r = c.result;
    if (!r) {
      touch.resultUnknown = CRUSH_NO_RESULT;
      return touch;
    }
    // Refused by the person: it never ran. Cancelled or interrupted: Crush does not know how far it got.
    if (r.outcome === "denied") {
      touch.notRun = true;
      return touch;
    }
    if (r.outcome) {
      touch.resultUnknown = CRUSH_UNRECORDED;
      return touch;
    }
    // Blocked, no shell, arguments that did not parse, a call settled with no answer: it never ran.
    if (r.isError) {
      touch.notRun = true;
      return touch;
    }
    const shell = str(r.meta.shell_id);
    const end = shell ? this.jobs.get(shell) : crushRunEnd(r.content);
    if (!end) {
      touch.resultUnknown = CRUSH_BACKGROUND;
      return touch;
    }
    if (end.unrecorded) {
      touch.resultUnknown = CRUSH_UNRECORDED;
      return touch;
    }
    if (end.exit === undefined || end.exit === 0) runResult(touch, keep(end.output), false);
    else {
      runResult(touch, `Exit code ${end.exit}\n${keep(end.output)}`, true);
      touch.exit = end.exit;
    }
    return touch;
  }
}

// ---------------------------------------------------------------------------------------------
// Where the sessions are

const homeOf = (env: Env): string => env.HOME || env.USERPROFILE || os.homedir();

/**
 * Crush's global data folder (`projects.json` is in it): `$VIBE_ATLAS_CRUSH_DATA` (ours, for tests and unusual
 * installs; also taken from this process's environment when `env` does not name it, so a test run that sets it once
 * never reads the real folder), else `$CRUSH_GLOBAL_DATA`, `$XDG_DATA_HOME/crush`, `%LOCALAPPDATA%\crush` on Windows,
 * `~/.local/share/crush` (`GlobalConfigData`).
 */
export function crushGlobalDataDir(env: Env = process.env, platform: NodeJS.Platform = process.platform): string {
  const ours = env.VIBE_ATLAS_CRUSH_DATA || process.env.VIBE_ATLAS_CRUSH_DATA;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  if (env.CRUSH_GLOBAL_DATA) return env.CRUSH_GLOBAL_DATA;
  if (env.XDG_DATA_HOME) return p.join(env.XDG_DATA_HOME, "crush");
  const home = homeOf(env);
  if (platform === "win32") return p.join(env.LOCALAPPDATA || p.join(env.USERPROFILE || home, "AppData", "Local"), "crush");
  return p.join(home, ".local", "share", "crush");
}

/**
 * Crush's global config folder (`crush.json`, `crushrc`), as the session reader looks in it: `$VIBE_ATLAS_CRUSH_CONFIG`
 * (ours, like {@link crushGlobalDataDir}'s), else `$CRUSH_GLOBAL_CONFIG`, else `crush` in `$XDG_CONFIG_HOME` or
 * `~/.config` (Windows too: `home.Config()` has no Windows branch).
 */
export function crushGlobalConfigDir(env: Env = process.env, platform: NodeJS.Platform = process.platform): string {
  const ours = env.VIBE_ATLAS_CRUSH_CONFIG || process.env.VIBE_ATLAS_CRUSH_CONFIG;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  if (env.CRUSH_GLOBAL_CONFIG) return env.CRUSH_GLOBAL_CONFIG;
  return p.join(env.XDG_CONFIG_HOME || p.join(homeOf(env), ".config"), "crush");
}

async function readJson(file: string): Promise<Record<string, unknown> | undefined> {
  try {
    return obj(JSON.parse(stripBom(await fs.readFile(file, "utf8"))));
  } catch {
    return undefined;
  }
}

/** A path as Crush takes it from `root`: `~` is the home folder, a relative one is from `root`. */
function fromRoot(value: string, root: string, env: Env): string {
  if (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) return path.join(homeOf(env), value.slice(2));
  return path.resolve(root, value);
}

/** The `data_directory` option from the JSON configs Crush reads for `root`, highest priority first (a crushrc is not run), and whether it is the folder's own. */
async function dataDirectoryOption(root: string, env: Env): Promise<{ value: string; own: boolean } | undefined> {
  const files = [path.join(root, ".crush.json"), path.join(root, "crush.json"), path.join(crushGlobalDataDir(env), "crush.json"), path.join(crushGlobalConfigDir(env), "crush.json")];
  for (const [i, file] of files.entries()) {
    const value = str(obj((await readJson(file))?.options).data_directory);
    if (value) return { value, own: i < 2 };
  }
  return undefined;
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
const absoluteOrHome = (value: string) => path.isAbsolute(value) || path.win32.isAbsolute(value) || value === "~" || value.startsWith("~/") || value.startsWith("~\\");

/** Crush's list of the folders it started in, each with its data folder and when it was last used. */
async function projectList(env: Env): Promise<{ dir: string; data: string; accessed: number }[]> {
  const list = await readJson(path.join(crushGlobalDataDir(env), "projects.json"));
  const out: { dir: string; data: string; accessed: number }[] = [];
  for (const p of arr(list?.projects).map(obj)) {
    const dir = str(p.path);
    const data = str(p.data_dir);
    if (!dir || !data) continue;
    const accessed = typeof p.last_accessed === "string" ? Date.parse(p.last_accessed) : NaN;
    out.push({ dir: path.resolve(dir), data: path.resolve(dir, data), accessed: Number.isFinite(accessed) ? accessed : 0 });
  }
  return out;
}

/**
 * The data folders to look in for `dir` (see the top of this file). A data folder every project shares (an absolute
 * `$CRUSH_DATA_DIR`, or an absolute `data_directory` in Crush's global config) holds the sessions of every folder
 * Crush ran in, with no folder on them: it is taken only for the folders `projects.json` lists with it.
 */
export async function crushDataDirs(dir: string, env: Env = process.env): Promise<string[]> {
  const here = path.resolve(dir);
  const out: string[] = [];
  const add = (d: string) => {
    const resolved = path.resolve(d);
    if (!out.some((o) => samePath(o, resolved))) out.push(resolved);
  };
  for (const p of await projectList(env)) if (samePath(p.dir, here)) add(p.data);
  if (env.CRUSH_DATA_DIR && !absoluteOrHome(env.CRUSH_DATA_DIR)) add(fromRoot(env.CRUSH_DATA_DIR, here, env));
  const option = await dataDirectoryOption(here, env);
  if (option && (option.own || !absoluteOrHome(option.value))) add(fromRoot(option.value, here, env));
  add(path.join(here, ".crush"));
  return out;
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

interface SessionRow {
  id: string;
  title?: string;
  modified: number;
  created?: number;
}

/** The top-level sessions with messages in one database, newest first. */
async function sessionRows(db: string, env: Env, limit?: number): Promise<SessionRow[]> {
  const cols = await columns(db, "sessions", env);
  if (!cols.has("id")) return [];
  const where = ["EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id)"];
  if (cols.has("parent_session_id")) where.push("(s.parent_session_id IS NULL OR s.parent_session_id = '')");
  const pick = (name: string) => (cols.has(name) ? `s.${name}` : `NULL AS ${name}`);
  const sql = `SELECT s.id, ${pick("title")}, ${pick("created_at")}, ${pick("updated_at")}, (SELECT MAX(m.updated_at) FROM messages m WHERE m.session_id = s.id) AS last FROM sessions s WHERE ${where.join(" AND ")}`;
  const rows = await sqliteQuery(db, sql, [], env);
  const out: SessionRow[] = [];
  for (const r of rows) {
    const id = str(r.id);
    if (!id) continue;
    const times = [crushTime(r.updated_at), crushTime(r.last), crushTime(r.created_at)].filter((t): t is number => t !== undefined);
    const modified = times.length > 0 ? Math.max(...times) : 0;
    const title = str(r.title)?.trim();
    const created = crushTime(r.created_at);
    out.push({ id, modified, ...(title && !PLACEHOLDER_TITLE.test(title) ? { title } : {}), ...(created !== undefined ? { created } : {}) });
  }
  out.sort((a, b) => b.modified - a.modified);
  return limit ? out.slice(0, limit) : out;
}

/** `<data dir>/crush.db` when it is a file this process can read. */
async function database(dataDir: string, env: Env): Promise<string | undefined> {
  const db = path.join(dataDir, CRUSH_DB);
  if (!(await fs.stat(db).catch(() => null))?.isFile()) return undefined;
  if (!(await sqliteReader(env))) {
    warnOnce(`Crush keeps its sessions in ${CRUSH_DB} (SQLite); ${NO_SQLITE_READER}, so they are not listed.`);
    return undefined;
  }
  return db;
}

/**
 * The Crush sessions recorded for `dirs` (the folder as given and its real path), newest first: the top-level
 * sessions of the databases in their data folders, each with that folder as its `cwd`.
 */
export async function findCrushSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const found: SessionFile[] = [];
  const seen = new Set<string>();
  for (const dir of [...new Set(dirs.map((d) => path.resolve(d)))]) {
    for (const data of await crushDataDirs(dir, env)) {
      const db = await database(data, env);
      // The same database found for the folder and its real path: its sessions once, under the first.
      if (!db || seen.has(db)) continue;
      seen.add(db);
      for (const row of await sessionRows(db, env).catch(() => [] as SessionRow[])) found.push({ id: row.id, file: db, modified: row.modified, agent: "crush", cwd: dir });
    }
  }
  return found.sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest Crush sessions on this machine (from Crush's `projects.json`), newest first. */
export async function newestCrushFolders(env: Env = process.env, max = 20): Promise<{ dir: string; modified: number }[]> {
  const projects = (await projectList(env)).sort((a, b) => b.accessed - a.accessed).slice(0, Math.max(max, 1) * 2);
  const out: { dir: string; modified: number }[] = [];
  for (const p of projects) {
    const db = await database(p.data, env);
    if (!db) continue;
    const [newest] = await sessionRows(db, env, 1).catch(() => [] as SessionRow[]);
    if (newest) out.push({ dir: p.dir, modified: newest.modified });
  }
  return out.sort((a, b) => b.modified - a.modified).slice(0, max);
}

/** Whether a file given by path is Crush's database: named `crush.db`, with SQLite's header. */
export async function isCrushDatabase(file: string): Promise<boolean> {
  if (path.basename(file) !== CRUSH_DB) return false;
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

/** A message whose parts are larger than this is not read (the sqlite3 command returns it whole). */
const MAX_PARTS = 8_000_000;

async function messageRows(db: string, id: string, summary: boolean, env: Env): Promise<CrushMessage[]> {
  const rows = await sqliteQuery(db, `SELECT role, CASE WHEN length(parts) <= ${MAX_PARTS} THEN parts END AS parts, created_at, ${summary ? "is_summary_message" : "0 AS is_summary_message"} FROM messages WHERE session_id = ? ORDER BY created_at, rowid`, [id], env);
  return rows.map((r) => ({ role: String(r.role), parts: r.parts, created: r.created_at, summary: r.is_summary_message }));
}

/**
 * Reads one session (and, at any depth, its sub-agents' sessions). `session.file` is the database; a session that is
 * not in it stands for the newest one (a `crush.db` given by path), whose folder is the one holding `.crush`.
 */
export async function loadCrushSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, env: Env = process.env): Promise<ParsedSession> {
  const db = session.file;
  const dataDir = path.dirname(db);
  const cwd = session.cwd ?? (path.basename(dataDir) === ".crush" ? path.dirname(dataDir) : fallbackCwd);
  const empty = (): ParsedSession => ({ id: session.id, agent: "crush", cwd, toolCalls: 0, subagents: 0, touches: [], ...(session.modified > 0 ? { end: session.modified } : {}) });
  if (!(await sqliteReader(env))) {
    warnOnce(`Crush keeps its sessions in ${CRUSH_DB} (SQLite); ${NO_SQLITE_READER}.`);
    return empty();
  }
  const sessionCols = await columns(db, "sessions", env);
  const messageCols = await columns(db, "messages", env);
  const pick = (name: string) => (sessionCols.has(name) ? name : `NULL AS ${name}`);
  const fetchRow = async (id: string): Promise<Row | undefined> => (await sqliteQuery(db, `SELECT id, ${pick("title")}, ${pick("created_at")}, ${pick("updated_at")} FROM sessions WHERE id = ?`, [id], env).catch(() => [] as Row[]))[0];
  let id = session.id;
  let row = await fetchRow(id);
  if (!row) {
    const newest = (await sessionRows(db, env, 1).catch(() => [] as SessionRow[]))[0];
    if (newest) {
      id = newest.id;
      row = await fetchRow(id);
    }
  }
  if (!row) return empty();
  const summary = messageCols.has("is_summary_message");
  const parser = new CrushConversation(cwd, undefined, meta);
  const parsed = parser.session;
  parsed.id = id;
  parser.messages(await messageRows(db, id, summary, env).catch(() => [] as CrushMessage[]));
  // Sub-agents (and theirs): their edits and commands belong to the session that started them.
  if (sessionCols.has("parent_session_id")) {
    const kids = await sqliteQuery(db, "WITH RECURSIVE kids(id) AS (SELECT id FROM sessions WHERE parent_session_id = ? UNION SELECT s.id FROM sessions s JOIN kids k ON s.parent_session_id = k.id) SELECT id FROM kids LIMIT 500", [id], env).catch(() => [] as Row[]);
    for (const kid of kids) {
      const kidId = String(kid.id);
      parser.messages(await messageRows(db, kidId, summary, env).catch(() => [] as CrushMessage[]), kidId);
    }
  }
  parser.finish();
  // Sub-agents ran inside the parent's span: keep the touches in time order (those with no time stay in place).
  if (parsed.touches.every((t) => t.at !== undefined)) parsed.touches.sort((a, b) => a.at! - b.at!);
  const created = crushTime(row.created_at);
  if (created !== undefined && (parsed.start === undefined || created < parsed.start)) parsed.start = created;
  if (parsed.end === undefined) parsed.end = crushTime(row.updated_at) ?? (session.modified > 0 ? session.modified : undefined);
  const title = str(row.title)?.trim();
  if (meta && title && !PLACEHOLDER_TITLE.test(title)) {
    meta.title = title;
    meta.titleKind = "ai";
  }
  return parsed;
}
