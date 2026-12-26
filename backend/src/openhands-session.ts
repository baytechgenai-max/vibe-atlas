/**
 * OpenHands sessions for `recap`: what an OpenHands conversation touched, read from its saved events.
 *
 * OpenHands (github.com/All-Hands-AI/OpenHands, the open-source coding agent; its CLI and its GUI, Agent Canvas).
 * Read at tag v1.58.0 (commit c83a461affe84c22852783265fc6dfb25c32b9da, 2026-12-21, the newest release tag on
 * 2026-12-22): README.md, config/defaults.json (pins agent-server 1.73.1), scripts/dev-safe.mjs,
 * scripts/dev-with-automation.mjs, scripts/dev-static.mjs, bin/agent-canvas.mjs, docker/entrypoint.sh,
 * src/api/agent-server-adapter.ts. Its conversations and their events are written by openhands-agent-server
 * 1.73.1, from github.com/OpenHands/software-agent-sdk at tag v1.73.1 (commit
 * 4193e0421bc7cc2de24375888e46ff2985fbf751, 2026-12-17): openhands-agent-server/openhands/agent_server/config.py,
 * conversation_service.py, event_service.py, persistence/store.py, persistence/models.py, settings_router.py, and
 * openhands-sdk/openhands/sdk/conversation/{state.py,event_store.py,persistence_const.py}, event/*, llm/message.py,
 * tool/schema.py, utils/models.py; openhands-tools/openhands/tools/{file_editor,terminal,grep,glob,apply_patch,
 * planning_file_editor}. The CLI's own files are from github.com/OpenHands/OpenHands-CLI at tag 1.16.0 (commit
 * 2963442dacc7cea44e39b7c4e73724295c853465, 2026-05-08): openhands_cli/locations.py, setup.py, stores/agent_store.py,
 * mcp/mcp_utils.py, conversations/store/local.py. OpenHands was not installed or run here; the test fixtures are
 * hand-written from those sources.
 *
 * Where:
 *
 *     <conversations>/<conversation id hex>/base_state.json          (ConversationState: workspace, agent, ...)
 *     <conversations>/<conversation id hex>/meta.json                (Agent Canvas only: StoredConversation, title, tags)
 *     <conversations>/<conversation id hex>/events/event-00000-<id>.json   (one Event per file, in index order)
 *
 * `<conversations>` is:
 * - OpenHands CLI: `$OPENHANDS_CONVERSATIONS_DIR`, else `<persistence>/conversations`, `<persistence>` being
 *   `$OPENHANDS_PERSISTENCE_DIR` (taken as given; a relative path is from the current folder) or `~/.openhands`
 *   (locations.py `get_conversations_dir` / `get_persistence_dir`).
 * - Agent Canvas (the GUI: `agent-canvas` on npm, the desktop app, Docker): `$OH_CONVERSATIONS_PATH` when set, else
 *   `<state dir>/dev_conversations` for the npm and desktop launchers (`$OH_CANVAS_SAFE_STATE_DIR` or
 *   `~/.openhands/agent-canvas`; dev-safe.mjs `buildConfigFromPorts`, buildAgentServerEnv) and
 *   `~/.openhands/agent-canvas/conversations` for the Docker image (docker/entrypoint.sh, mounted from the host's
 *   `~/.openhands`). Both defaults are looked in.
 *
 * A conversation belongs to a folder by its `base_state.json` `workspace.working_dir` (a LocalWorkspace; a
 * DockerExecutionWorkspace's `/workspace` is not a folder on this machine), else by Agent Canvas's `workspace` tag
 * in `meta.json` (`tags.workspace`, the selected folder). Conversation ids are UUID hex (32 characters).
 *
 * Each event file is one JSON object (`event.model_dump_json(exclude_none=True)`), its `kind` the class name:
 * - `MessageEvent` `{ source: "user" | "agent", llm_message: { role, content: [{ type: "text", text }] } }`: the
 *   person's prompts are `source: "user"` (agent replies are not prompts);
 * - `ActionEvent` `{ tool_name, tool_call_id, action: { kind, ... }, thought, summary }`: one tool call;
 * - `ObservationEvent` `{ tool_name, tool_call_id, action_id, observation: { kind, content, is_error, ... } }`: its
 *   result;
 * - `UserRejectObservation` `{ tool_call_id, action_id, rejection_source }`: rejected by the person or blocked by a
 *   hook (never ran); `AgentErrorEvent` `{ action_id, error }`: the call failed validation or the scaffold (never ran);
 * - `SystemPromptEvent`, `ConversationStateUpdateEvent`, `Condensation`, `PauseEvent`, ...: not read.
 *
 * What the tools record (the agent's default tools are `terminal`, `file_editor`, `task_tracker`, plus browser /
 * delegate / finish):
 * - `file_editor` (and `planning_file_editor`) `{ command: view | create | str_replace | insert | undo_edit, path,
 *   file_text?, old_str?, new_str?, insert_line?, view_range? }`. `view` reads. `create` writes `file_text`;
 *   `str_replace`, `insert` and `undo_edit` are edits. The observation (`FileEditorObservation`) carries the whole
 *   file before and after (`old_content`, `new_content`) and `prev_exist` (`create` sets it false): line counts and
 *   test signals come from a line diff of those, else from the arguments when the observation has none;
 * - `terminal` `{ command, is_input, timeout, reset }`: a command (`is_input` is input to a running process, and
 *   an empty command only reads more logs: not a run). The observation (`TerminalObservation`) has `exit_code`
 *   (also `metadata.exit_code`): 0 and no error is a pass; a failure is `exit_code` N with `is_error` (or N > 0);
 *   `exit_code` null with `is_error` never ran (validation, a Python literal rejected as a command); -1 is still
 *   running or timed out (a hard timeout's suffix says so; otherwise the outcome is unknown);
 * - `grep` `{ pattern, path?, include? }` and `glob` `{ pattern, path? }`: searches (default the workspace folder);
 * - `apply_patch` `{ patch }` (`*** Add File:` / `*** Update File:` / `*** Delete File:`): one edit per file; counts
 *   from the observation's `commit.changes` when it is there, else from the patch's `+` / `-` lines.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its test
 * summary. Parsing is pure ({@link OpenHandsSession}); the disk is touched only by {@link findOpenHandsSessions},
 * {@link isOpenHandsSession}, {@link newestOpenHandsFolders} and {@link loadOpenHandsSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { testSignals } from "./session-checks.ts";
import { runResult, stripBom, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a command's outcome is unknown when the conversation holds its call but no result. */
export const OPENHANDS_NO_RESULT = "OpenHands's event log has the call but no result (the conversation ended while it ran)";
/** Why a command's outcome is unknown when the terminal returned no exit code (still running, or hidden by output). */
export const OPENHANDS_RUNNING = "OpenHands's terminal returned no exit code for the command (it was still running, or its output hid the exit code)";
/** Why a command's outcome is unknown when the terminal session itself failed. */
export const OPENHANDS_RUN_LOST = "OpenHands's terminal failed while the command ran, without an exit code";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const lines = (value: unknown): string[] => (typeof value === "string" && value !== "" ? (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n") : []);

const EDITOR = new Set(["file_editor", "planning_file_editor"]);
const EDIT_COMMANDS = new Set(["create", "str_replace", "insert", "undo_edit"]);

/** Keeps the start and the end of a long output: a test summary closes it. */
function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

/** The lines added and removed between two texts: a longest-common-subsequence line diff. */
export function lineDiff(before: string, after: string): { added: string[]; removed: string[] } {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  // Large texts: the lines both start and end with set aside.
  if (a.length * b.length > 4_000_000) {
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    return { added: b.slice(head, b.length - tail), removed: a.slice(head, a.length - tail) };
  }
  const m = a.length;
  const n = b.length;
  const lcs: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const added: string[] = [];
  const removed: string[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) removed.push(a[i++]!);
    else added.push(b[j++]!);
  }
  while (i < m) removed.push(a[i++]!);
  while (j < n) added.push(b[j++]!);
  return { added, removed };
}

/** The text of an event's content list (`TextContent` parts). */
function contentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .map((part) => {
      const p = obj(part);
      return p.type === "text" && typeof p.text === "string" ? p.text : "";
    })
    .join("");
}

/** A timestamp (ISO 8601; a naive one is local time, as OpenHands's `to_utc_timestamp` reads it) in Unix ms. */
function timeOf(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** One tool call, from its `ActionEvent` and the result event that answered it. */
interface Call {
  name: string;
  action: Record<string, unknown> | null;
  /** Touches the call describes (no outcome yet): one, or one per file for apply_patch. */
  touches: Touch[];
  /** When the call was made. */
  at?: number;
  /** The `observation` of its `ObservationEvent`. */
  observation?: Record<string, unknown>;
  /** The action was rejected by the person or blocked by a hook. */
  rejected?: boolean;
  /** The scaffold answered with an `AgentErrorEvent` (failed validation, or an error before running). */
  agentError?: string;
  /** The file_editor command (`view`, `create`, ...), for the result. */
  command?: string;
}

export interface OpenHandsOptions {
  /** The folder the conversation ran in (paths in the events are resolved against it). */
  cwd: string;
}

/**
 * Reads an OpenHands conversation's events one by one. Feed each event to {@link event}, then call {@link finish}.
 */
export class OpenHandsSession {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly byActionId = new Map<string, Call>();
  private readonly byToolCallId = new Map<string, Call>();
  private firstPromptText?: string;

  constructor(into?: ParsedSession, private readonly meta?: TranscriptMeta, private readonly options: OpenHandsOptions = { cwd: process.cwd() }) {
    this.session = into ?? { id: "", agent: "openhands", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "openhands";
  }

  private span(ms: number | undefined): void {
    if (ms === undefined) return;
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  private resolve(p: string): string {
    if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) return path.join(os.homedir(), p.slice(2));
    return path.resolve(this.options.cwd, p);
  }

  /** One event file's JSON. False when it is not an OpenHands event. */
  event(value: unknown): boolean {
    const e = obj(value);
    const kind = str(e.kind);
    if (!kind) return false;
    const at = timeOf(e.timestamp);
    switch (kind) {
      case "MessageEvent": {
        if (e.source !== "user") return false;
        const text = contentText(obj(e.llm_message).content).trim();
        if (text === "") return false;
        this.span(at);
        if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
        if (this.firstPromptText === undefined && !text.startsWith("/")) this.firstPromptText = text;
        if (this.meta?.wantPrompt && this.meta.prompt === undefined && !text.startsWith("/")) this.meta.prompt = text;
        return true;
      }
      case "ActionEvent": {
        const name = str(e.tool_name);
        if (!name) return false;
        this.span(at);
        this.session.toolCalls++;
        if (at !== undefined && (this.session.firstCall === undefined || at < this.session.firstCall)) this.session.firstCall = at;
        const actionValue = e.action;
        const action = actionValue && typeof actionValue === "object" && !Array.isArray(actionValue) ? (actionValue as Record<string, unknown>) : null;
        const call: Call = { name, action, touches: [], at };
        if (action) call.touches = this.touchesFrom(name, action, call);
        this.calls.push(call);
        const id = str(e.id);
        if (id) this.byActionId.set(id, call);
        const toolCallId = str(e.tool_call_id);
        if (toolCallId) this.byToolCallId.set(toolCallId, call);
        return true;
      }
      case "ObservationEvent": {
        const call = this.lookup(e);
        if (!call) return false;
        call.observation = obj(e.observation);
        if (at !== undefined) call.at = at;
        this.span(at);
        return true;
      }
      case "UserRejectObservation": {
        const call = this.lookup(e);
        if (!call) return false;
        call.rejected = true;
        if (at !== undefined) call.at = at;
        this.span(at);
        return true;
      }
      case "AgentErrorEvent": {
        const call = this.lookup(e);
        if (!call) return false;
        call.agentError = str(e.error) ?? "error";
        if (at !== undefined) call.at = at;
        this.span(at);
        return true;
      }
      default:
        return false;
    }
  }

  private lookup(e: Record<string, unknown>): Call | undefined {
    const toolCallId = str(e.tool_call_id);
    if (toolCallId) {
      const call = this.byToolCallId.get(toolCallId);
      if (call) return call;
    }
    const actionId = str(e.action_id);
    return actionId ? this.byActionId.get(actionId) : undefined;
  }

  /** The touches a call's action describes (no outcome yet). */
  private touchesFrom(name: string, action: Record<string, unknown>, call: Call): Touch[] {
    if (EDITOR.has(name)) {
      const command = str(action.command);
      const file = str(action.path);
      if (!command || !file) return [];
      const target = this.resolve(file);
      if (command === "view") return [{ tool: name, kind: "read", paths: [target] }];
      if (!EDIT_COMMANDS.has(command)) return [];
      call.command = command;
      let added: string[] = [];
      let removed: string[] = [];
      if (command === "create") added = lines(action.file_text);
      else if (command === "str_replace") {
        const d = lineDiff(typeof action.old_str === "string" ? action.old_str : "", typeof action.new_str === "string" ? action.new_str : "");
        added = d.added;
        removed = d.removed;
      } else if (command === "insert") added = lines(action.new_str);
      const touch: Touch = { tool: name, kind: "edit", paths: [target], added: added.length, removed: removed.length };
      setSignals(touch, added, removed);
      return [touch];
    }
    if (name === "terminal") {
      const command = str(action.command);
      if (!command || action.is_input === true) return [];
      return [{ tool: name, kind: "run", paths: [], command }];
    }
    if (name === "grep" || name === "glob") {
      const where = str(action.path);
      return [{ tool: name, kind: "search", paths: [where ? this.resolve(where) : this.options.cwd] }];
    }
    if (name === "apply_patch") {
      const patch = typeof action.patch === "string" ? action.patch : "";
      return patchTouches(patch, name, (p) => this.resolve(p));
    }
    return [];
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const call of this.calls) {
      this.span(call.at);
      if (call.touches.length === 0) continue;
      for (const touch of call.touches) {
        if (call.at !== undefined) touch.at = call.at;
        this.outcome(call, touch);
        this.session.touches.push(touch);
      }
    }
    this.session.cwd ??= this.options.cwd;
    if (this.meta && this.meta.title === undefined && this.firstPromptText !== undefined) {
      this.meta.title = this.firstPromptText;
      this.meta.titleKind = "ai";
    }
    return this.session;
  }

  /** How a call ended, for one of its touches. */
  private outcome(call: Call, touch: Touch): void {
    if (call.rejected || call.agentError !== undefined) {
      if (touch.kind === "run") touch.notRun = true;
      else if (touch.kind === "edit" || touch.kind === "read") touch.failed = true;
      return;
    }
    const obs = call.observation;
    if (!obs) {
      // No result: the conversation ended while the call ran. Edits stay as asked, as the other readers do.
      if (touch.kind === "run") touch.resultUnknown = OPENHANDS_NO_RESULT;
      return;
    }
    const failed = obs.is_error === true;
    if (touch.kind === "edit") {
      if (failed) touch.failed = true;
      else this.editResult(call, touch, obs);
    } else if (touch.kind === "read") {
      if (failed) touch.failed = true;
    } else if (touch.kind === "run") {
      this.runEnd(touch, obs);
    }
  }

  /** An edit's line counts and test signals from its observation. */
  private editResult(call: Call, touch: Touch, obs: Record<string, unknown>): void {
    if (EDITOR.has(call.name)) {
      const command = call.command;
      if (command === "create") {
        if (typeof obs.new_content === "string") {
          const added = lines(obs.new_content);
          touch.added = added.length;
          touch.removed = 0;
          delete touch.signals;
          setSignals(touch, added, []);
        }
        if (obs.prev_exist === false) touch.created = true;
        return;
      }
      if (typeof obs.old_content === "string" && typeof obs.new_content === "string") {
        const d = lineDiff(obs.old_content, obs.new_content);
        touch.added = d.added.length;
        touch.removed = d.removed.length;
        delete touch.signals;
        setSignals(touch, d.added, d.removed);
      }
      if (str(obs.path)) touch.paths = [this.resolve(str(obs.path)!)];
      return;
    }
    if (call.name === "apply_patch") {
      const changes = obj(obj(obs.commit).changes);
      if (Object.keys(changes).length === 0) return;
      for (const touch of call.touches) {
        const p = touch.paths[0];
        if (!p) continue;
        const entry = Object.entries(changes).find(([key]) => this.resolve(key) === p);
        if (!entry) continue;
        const change = obj(entry[1]);
        const type = str(change.type);
        if (type === "add") {
          const added = lines(change.new_content);
          touch.added = added.length;
          touch.removed = 0;
          touch.created = true;
          delete touch.signals;
          setSignals(touch, added, []);
        } else if (type === "delete") {
          const removed = lines(change.old_content);
          touch.added = 0;
          touch.removed = removed.length;
          touch.deleted = true;
          delete touch.signals;
          setSignals(touch, [], removed);
        } else if (type === "update" && typeof change.old_content === "string" && typeof change.new_content === "string") {
          const d = lineDiff(change.old_content, change.new_content);
          touch.added = d.added.length;
          touch.removed = d.removed.length;
          delete touch.signals;
          setSignals(touch, d.added, d.removed);
        }
      }
    }
  }

  /** How a `terminal` call ended (see the top of this file). */
  private runEnd(touch: Touch, obs: Record<string, unknown>): void {
    if (touch.command === undefined) return;
    const output = keep(contentText(obs.content));
    const metadata = obj(obs.metadata);
    const code = typeof obs.exit_code === "number" ? obs.exit_code : typeof metadata.exit_code === "number" ? metadata.exit_code : undefined;
    if (obs.is_error === true) {
      if (typeof obs.exit_code === "number" && obs.exit_code >= 0) {
        const exit = obs.exit_code;
        runResult(touch, `Exit code ${exit}\n${output}`, true);
        touch.exit = exit;
      } else if (obs.exit_code === -1) {
        // The terminal ran it and failed without an exit code (unresponsive terminal, tmux error).
        touch.resultUnknown = OPENHANDS_RUN_LOST;
      } else {
        // Validation, a rejected literal command, or no terminal: it never ran (exit_code is null).
        touch.notRun = true;
      }
      return;
    }
    if (code === 0) {
      runResult(touch, output, false);
    } else if (code !== undefined && code > 0) {
      runResult(touch, `Exit code ${code}\n${output}`, true);
      touch.exit = code;
    } else if (/\[The command timed out after .* seconds\./.test(output)) {
      Object.assign(touch, { failed: true, timedOut: true });
    } else {
      touch.resultUnknown = OPENHANDS_RUNNING;
    }
  }
}

/** `apply_patch`'s file sections: one edit touch per file named in the patch. */
function patchTouches(patch: string, tool: string, resolve: (p: string) => string): Touch[] {
  const touches: Touch[] = [];
  const rows = patch.split(/\r?\n/);
  let current: { touch: Touch; added: string[]; removed: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    current.touch.added = current.added.length;
    current.touch.removed = current.removed.length;
    setSignals(current.touch, current.added, current.removed);
    touches.push(current.touch);
    current = null;
  };
  for (const row of rows) {
    const marker = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(row);
    if (marker) {
      flush();
      const touch: Touch = { tool, kind: "edit", paths: [resolve(marker[2]!.trim())], added: 0, removed: 0 };
      if (marker[1] === "Add") touch.created = true;
      if (marker[1] === "Delete") touch.deleted = true;
      current = { touch, added: [], removed: [] };
      continue;
    }
    if (/^\*\*\* (End Patch|Begin Patch|Move to:|End of File)/.test(row)) continue;
    if (!current) continue;
    if (row.startsWith("+")) current.added.push(row.slice(1));
    else if (row.startsWith("-")) current.removed.push(row.slice(1));
  }
  flush();
  return touches;
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

/** Parses an OpenHands conversation's events held in memory (tests, small conversations). */
export function parseOpenHandsSession(events: readonly unknown[], cwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new OpenHandsSession(into, meta, { cwd });
  for (const event of events) parser.event(event);
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Finding conversations on disk

type Env = Record<string, string | undefined>;

const CONVERSATION_ID = /^[0-9a-f]{32}$/i;
const EVENT_FILE = /^event-(\d+)-.+\.json$/;

function platformPath(platform: NodeJS.Platform): typeof path.posix | typeof path.win32 {
  return platform === "win32" ? path.win32 : path.posix;
}

function homeDir(env: Env, platform: NodeJS.Platform): string {
  return (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();
}

/** An env path as OpenHands reads it: `~` expanded (only where the source expands it), a relative path from `cwd`. */
function envDir(p: typeof path.posix | typeof path.win32, value: string, home: string, cwd: string, tilde: boolean): string {
  const expanded = tilde && (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) ? p.join(home, ...value.slice(2).split(/[/\\]+/).filter(Boolean)) : value;
  return p.isAbsolute(expanded) ? expanded : p.resolve(cwd, expanded);
}

/**
 * The folders OpenHands keeps its conversations in, for this machine:
 * - `$VIBE_ATLAS_OPENHANDS_DIR` (ours, for tests and unusual installs; also taken from this process's environment
 *   when `env` does not name it, so a test run that sets it once never reads the real folder): that folder only;
 * - the CLI's (`$OPENHANDS_CONVERSATIONS_DIR`, else `$OPENHANDS_PERSISTENCE_DIR` or `~/.openhands` + `/conversations`);
 * - Agent Canvas's (`$OH_CONVERSATIONS_PATH` when set, else `<state dir>/dev_conversations` for the npm and desktop
 *   launchers and `~/.openhands/agent-canvas/conversations` for Docker).
 */
export function openhandsConversationDirs(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): string[] {
  const ours = env.VIBE_ATLAS_OPENHANDS_DIR || process.env.VIBE_ATLAS_OPENHANDS_DIR;
  if (ours) return [ours];
  const p = platformPath(platform);
  const home = homeDir(env, platform);
  const out: string[] = [];
  const add = (dir: string) => {
    if (!out.includes(dir)) out.push(dir);
  };
  if (env.OPENHANDS_CONVERSATIONS_DIR) add(envDir(p, env.OPENHANDS_CONVERSATIONS_DIR, home, cwd, false));
  const persistence = env.OPENHANDS_PERSISTENCE_DIR ? envDir(p, env.OPENHANDS_PERSISTENCE_DIR, home, cwd, false) : p.join(home, ".openhands");
  add(p.join(persistence, "conversations"));
  if (env.OH_CONVERSATIONS_PATH) {
    add(envDir(p, env.OH_CONVERSATIONS_PATH, home, cwd, false));
  } else {
    const state = env.OH_CANVAS_SAFE_STATE_DIR ? envDir(p, env.OH_CANVAS_SAFE_STATE_DIR, home, cwd, false) : p.join(home, ".openhands", "agent-canvas");
    add(p.join(state, "dev_conversations"));
    add(p.join(home, ".openhands", "agent-canvas", "conversations"));
  }
  return out;
}

/** Reads and parses a JSON file, or undefined. */
async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(stripBom(await fs.readFile(file, "utf8")));
  } catch {
    return undefined;
  }
}

/** The event files of a conversation folder, in index order (their numeric name). */
async function eventFiles(conversationDir: string): Promise<{ file: string; index: number }[]> {
  const dir = path.join(conversationDir, "events");
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const out: { file: string; index: number }[] = [];
  for (const name of names) {
    const m = EVENT_FILE.exec(name);
    if (m) out.push({ file: path.join(dir, name), index: Number(m[1]) });
  }
  return out.sort((a, b) => a.index - b.index);
}

/** The newest event file's mtime (or the events folder's), in Unix ms. */
async function modifiedAt(conversationDir: string): Promise<number> {
  let newest = 0;
  for (const { file } of await eventFiles(conversationDir)) {
    const stat = await fs.stat(file).catch(() => null);
    if (stat?.isFile() && stat.mtimeMs > newest) newest = stat.mtimeMs;
  }
  return newest;
}

/** The folder a conversation ran in: `workspace.working_dir` of a LocalWorkspace, else Agent Canvas's `workspace` tag. */
async function conversationFolder(conversationDir: string): Promise<string | undefined> {
  const state = obj(await readJson(path.join(conversationDir, "base_state.json")));
  const workspace = obj(state.workspace);
  const workingDir = str(workspace.working_dir);
  if (workingDir && (workspace.kind === undefined || workspace.kind === "LocalWorkspace")) return workingDir;
  const meta = obj(await readJson(path.join(conversationDir, "meta.json")));
  const tagged = str(obj(meta.tags).workspace);
  if (tagged && path.isAbsolute(tagged)) return tagged;
  return undefined;
}

/** One conversation folder as a {@link SessionFile}, when it holds events. */
async function sessionAt(conversationDir: string, cwd: string): Promise<SessionFile | undefined> {
  const events = await eventFiles(conversationDir);
  if (events.length === 0) return undefined;
  const modified = await modifiedAt(conversationDir);
  return { id: path.basename(conversationDir), file: conversationDir, modified, agent: "openhands", cwd };
}

/** The OpenHands conversations recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findOpenHandsSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const wanted = new Map<string, string>();
  for (const dir of dirs) {
    wanted.set(path.resolve(dir), dir);
    const real = await fs.realpath(dir).catch(() => undefined);
    if (real && !wanted.has(real)) wanted.set(real, dir);
  }
  const found = new Map<string, SessionFile>();
  for (const root of openhandsConversationDirs(env)) {
    for (const entry of await fs.readdir(root).catch(() => [] as string[])) {
      if (!CONVERSATION_ID.test(entry)) continue;
      const conversationDir = path.join(root, entry);
      const stat = await fs.stat(conversationDir).catch(() => null);
      if (!stat?.isDirectory()) continue;
      const folder = await conversationFolder(conversationDir);
      if (!folder) continue;
      const resolved = path.resolve(folder);
      const real = await fs.realpath(resolved).catch(() => resolved);
      const match = wanted.get(resolved) ?? wanted.get(real);
      if (!match) continue;
      const session = await sessionAt(conversationDir, match);
      if (session && !found.has(session.file)) found.set(session.file, session);
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** The folders of the newest OpenHands conversations on this machine, newest first. */
export async function newestOpenHandsFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const newest = new Map<string, number>();
  for (const root of openhandsConversationDirs(env)) {
    for (const entry of await fs.readdir(root).catch(() => [] as string[])) {
      if (!CONVERSATION_ID.test(entry)) continue;
      const conversationDir = path.join(root, entry);
      const folder = await conversationFolder(conversationDir);
      if (!folder || !path.isAbsolute(folder)) continue;
      const modified = await modifiedAt(conversationDir);
      if (modified <= 0) continue;
      const key = path.resolve(folder);
      if ((newest.get(key) ?? 0) < modified) newest.set(key, modified);
    }
  }
  return [...newest.entries()]
    .map(([dir, modified]) => ({ dir, modified }))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, max);
}

/** Whether a file holds one OpenHands event: a JSON object with a `kind`, a `timestamp`, a `source` and an `id`. */
function looksLikeEvent(value: unknown): boolean {
  const e = obj(value);
  return typeof e.kind === "string" && typeof e.timestamp === "string" && typeof e.source === "string" && typeof e.id === "string";
}

/**
 * Whether a path is an OpenHands conversation: its folder (holds `events/event-*.json`), or one of its event files
 * (a JSON object with `kind`, `timestamp`, `source` and `id`).
 */
export async function isOpenHandsSession(file: string): Promise<boolean> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) return false;
  if (stat.isDirectory()) return (await eventFiles(file)).length > 0;
  if (!stat.isFile() || !file.endsWith(".json")) return false;
  return looksLikeEvent(await readJson(file));
}

/** Reads an OpenHands conversation (its `events/event-*.json`, `base_state.json` and `meta.json`). */
export async function loadOpenHandsSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const conversationDir = session.file;
  const folder = await conversationFolder(conversationDir);
  const cwd = session.cwd ?? folder ?? fallbackCwd;
  const parser = new OpenHandsSession(undefined, meta, { cwd });
  for (const { file } of await eventFiles(conversationDir)) {
    const value = await readJson(file);
    if (value !== undefined) parser.event(value);
  }
  const parsed = parser.finish();
  parsed.id = session.id;
  const stored = obj(await readJson(path.join(conversationDir, "meta.json")));
  const title = str(stored.title);
  if (meta && title) {
    meta.title = title.trim();
    meta.titleKind = "ai";
  }
  return parsed;
}
