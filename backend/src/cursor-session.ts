/**
 * Cursor sessions for `recap`: what a Cursor agent session touched, read from its transcript.
 *
 * Where: Cursor's agent (the editor's Agent chats and the `cursor-agent` CLI alike) writes one
 * JSONL transcript per conversation under
 *
 *     ~/.cursor/projects/<folder>/agent-transcripts/<id>/<id>.jsonl
 *     ~/.cursor/projects/<folder>/agent-transcripts/<id>/subagents/<sub-id>.jsonl   (Task sub-agents)
 *
 * `<folder>` is the workspace folder's path with each run of characters that are not a letter or a
 * digit turned into one `-` (no leading or trailing `-`); on macOS a folder under `/private` (the
 * temporary folders) is filed with or without that prefix. Cursor's hooks are handed this file as
 * `transcript_path` (cursor.com/docs/agent/hooks); its format is not documented, so this parser
 * reads only the shape below and ignores anything else.
 *
 * Each line is one of:
 *
 *     { "role": "user" | "assistant", "message": { "content": [ part, ... ] } }
 *     { "type": "turn_ended", "status": "success" | "error" | "aborted", "error"?: string }
 *
 * where a part is `{ "type": "text", "text" }` or `{ "type": "tool_use", "name", "input" }`. The
 * tools that matter here, with their inputs:
 *
 * - edits: `StrReplace` `{ path, old_string, new_string, replace_all? }`, `Write` `{ path, contents }`,
 *   `ApplyPatch` (the input is a `*** Begin Patch` envelope, as Codex writes), `Delete` `{ path }`;
 * - reads: `Read` / `ReadFile` `{ path, offset?, limit? }`;
 * - searches: `Grep` / `rg` `{ pattern, path?, glob? }`, `Glob` `{ glob_pattern, target_directory? }`,
 *   `SemanticSearch` `{ query, target_directories? }`, `ListDir` / `LS_DIR`;
 * - commands: `Shell` `{ command, working_directory?, is_background?, ... }`;
 * - sub-agents: `Task` / `Subagent` (their calls are in `subagents/`).
 *
 * What the transcript does not hold, and so what a Cursor recap cannot know:
 * - no tool results: whether an edit applied, a command's output and exit code, and so whether a
 *   test run passed. Edits are counted as made (git shows what really changed); every test,
 *   build, type check or lint run is "unknown", with that reason (`Touch.resultUnknown`);
 * - no time per call: each person's message starts with Cursor's own
 *   `<timestamp>Sunday, Dec 20, 2026, 7:05 PM (UTC+8)</timestamp>` (to the minute). A call is given
 *   its turn's time, plus a millisecond per call before it in the session so the order of the
 *   transcript survives (a test run after an edit stays after it). A transcript with no such
 *   timestamp has no times: the files its commands changed are then not counted from git.
 * - no title: rows are titled from the edits.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules. Parsing is pure
 * ({@link CursorTranscript}); the disk is touched only by {@link findCursorSessions} and
 * {@link loadCursorSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { patchOpsIn } from "./codex-session.ts";
import { testSignals } from "./session-checks.ts";
import { forEachLine, stripBom, textDiffCounts, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";

/** Why a Cursor command's outcome is unknown (shown in the checklist as "unknown: ..."). */
export const CURSOR_NO_RESULT = "Cursor's transcript records the command, not its output or exit code";

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);

const EDIT = new Set(["StrReplace", "Write", "ApplyPatch", "Delete"]);
const READ = new Set(["Read", "ReadFile"]);
const SEARCH = new Set(["Grep", "rg", "Glob", "SemanticSearch", "ListDir", "LS_DIR"]);
const RUN = new Set(["Shell"]);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * Cursor's turn time: `<timestamp>Sunday, Dec 20, 2026, 7:05 PM (UTC+8)</timestamp>` at the start of
 * a person's message (the weekday is optional; the zone may be `UTC-5`, `UTC+5:30` or `UTC`).
 * Unix ms of that minute, or undefined when the text holds none.
 */
export function cursorTurnTime(text: string): number | undefined {
  const m = /<timestamp>\s*(?:[A-Za-z]+,\s*)?([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s*(\d{4}),?\s+(\d{1,2}):(\d{2})\s*([AaPp][Mm])\s*\(\s*(?:UTC|GMT)\s*(?:([+-])(\d{1,2})(?::?(\d{2}))?)?\s*\)\s*<\/timestamp>/.exec(text);
  if (!m) return undefined;
  const month = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase());
  if (month < 0) return undefined;
  let hour = Number(m[4]) % 12;
  if (m[6]!.toLowerCase() === "pm") hour += 12;
  const offset = m[7] ? (m[7] === "-" ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9] ?? 0)) : 0;
  const ms = Date.UTC(Number(m[3]), month, Number(m[2]), hour, Number(m[5])) - offset * 60_000;
  return Number.isFinite(ms) ? ms : undefined;
}

/** The person's own words in a message: `<user_query>` when Cursor wraps them, else plain text. */
function promptOf(text: string): string | undefined {
  const query = /<user_query>([\s\S]*?)(?:<\/user_query>|$)/.exec(text);
  const said = (query ? query[1]! : text.replace(/<timestamp>[\s\S]*?<\/timestamp>/g, "")).trim();
  // Context Cursor attaches (open files, rules, tool catalogs) comes as tagged blocks.
  if (!said || said.startsWith("<")) return undefined;
  return said;
}

const lines = (text: string) => (text === "" ? [] : text.split("\n"));

/** Keeps an edit's test signals when there are any (the lines themselves are dropped). */
function withSignals(touch: Touch, added: readonly string[], removed: readonly string[]): Touch {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
  return touch;
}

/**
 * Parses a Cursor transcript one line at a time. Feed every line to {@link line}; the session is
 * in {@link session}.
 */
export class CursorTranscript {
  readonly session: ParsedSession;
  /** The latest turn's time; calls after it get it (or the last call's time + 1 ms, if later). */
  private turn: number | undefined;
  private last: number | undefined;

  /**
   * @param cwd - the folder the session ran in (the transcript does not name it; its folder does).
   * @param meta - collects the first prompt when it asks for one (`wantPrompt`).
   */
  constructor(private readonly cwd: string, into?: ParsedSession, private readonly meta?: TranscriptMeta) {
    this.session = into ?? { id: "", agent: "cursor", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "cursor";
    this.session.cwd ??= cwd;
  }

  private span(ms: number): void {
    this.session.start = this.session.start === undefined ? ms : Math.min(this.session.start, ms);
    this.session.end = this.session.end === undefined ? ms : Math.max(this.session.end, ms);
  }

  line(text: string): void {
    if (!text.includes('"tool_use"') && !text.includes('"user"')) return;
    let entry: { role?: unknown; message?: { content?: unknown } };
    try {
      entry = JSON.parse(text);
    } catch {
      return;
    }
    const parts = Array.isArray(entry?.message?.content) ? (entry.message!.content as unknown[]) : [];
    for (const raw of parts) {
      const part = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
      if (entry.role === "user" && part.type === "text" && typeof part.text === "string") this.userText(part.text);
      else if (entry.role === "assistant" && part.type === "tool_use") this.toolUse(str(part.name) ?? "", part.input);
    }
  }

  private userText(text: string): void {
    const at = cursorTurnTime(text.slice(0, 400));
    if (at !== undefined) {
      this.turn = at;
      this.span(at);
      if (this.session.firstPrompt === undefined || at < this.session.firstPrompt) this.session.firstPrompt = at;
    }
    if (this.meta?.wantPrompt && this.meta.prompt === undefined) {
      const said = promptOf(text);
      if (said) this.meta.prompt = said;
    }
  }

  /** The next call's time: its turn's, kept after the previous call's so the order survives. */
  private tick(): number | undefined {
    if (this.turn === undefined) return undefined;
    const at = this.last === undefined ? this.turn : Math.max(this.turn, this.last + 1);
    this.last = at;
    this.span(at);
    if (this.session.firstCall === undefined) this.session.firstCall = at;
    return at;
  }

  private toolUse(name: string, input: unknown): void {
    this.session.toolCalls++;
    const at = this.tick();
    const given = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    const resolve = (p: string) => path.resolve(this.cwd, p);
    const push = (touch: Touch) => {
      if (at !== undefined) touch.at = at;
      this.session.touches.push(touch);
    };
    if (EDIT.has(name)) {
      if (name === "ApplyPatch") {
        const patch = typeof input === "string" ? input : str(given.patch) ?? str(given.input) ?? "";
        for (const op of patchOpsIn(patch)) {
          const base = { tool: name, kind: "edit" as const };
          if (op.moveTo) {
            push({ ...base, paths: [resolve(op.path)], added: 0, removed: 0, deleted: true });
            push({ ...base, paths: [resolve(op.moveTo)], added: op.added, removed: op.removed, created: true });
            continue;
          }
          push({
            ...base,
            paths: [resolve(op.path)],
            added: op.added,
            removed: op.removed,
            created: op.op === "add",
            ...(op.op === "delete" ? { deleted: true } : {}),
            ...(op.signals ? { signals: op.signals } : {}),
          });
        }
        return;
      }
      const file = str(given.path);
      if (!file) return;
      if (name === "Delete") {
        push({ tool: name, kind: "edit", paths: [resolve(file)], added: 0, removed: 0, deleted: true });
      } else if (name === "Write") {
        // A new file or a rewrite: the transcript does not say which, so not marked new.
        const content = typeof given.contents === "string" ? given.contents : typeof given.content === "string" ? given.content : "";
        const added = lines(content.endsWith("\n") ? content.slice(0, -1) : content);
        push(withSignals({ tool: name, kind: "edit", paths: [resolve(file)], added: added.length, removed: 0 }, added, []));
      } else {
        const before = typeof given.old_string === "string" ? given.old_string : "";
        const after = typeof given.new_string === "string" ? given.new_string : "";
        push(withSignals({ tool: name, kind: "edit", paths: [resolve(file)], ...textDiffCounts(before, after) }, lines(after), lines(before)));
      }
      return;
    }
    if (READ.has(name)) {
      const file = str(given.path);
      if (file) push({ tool: name, kind: "read", paths: [resolve(file)] });
      return;
    }
    if (SEARCH.has(name)) {
      const dirs = Array.isArray(given.target_directories) ? given.target_directories.map(str).filter((d): d is string => !!d) : [];
      const where = dirs.length > 0 ? dirs : [str(given.path) ?? str(given.target_directory) ?? this.cwd];
      push({ tool: name, kind: "search", paths: where.map(resolve) });
      return;
    }
    if (RUN.has(name)) {
      const command = str(given.command);
      if (!command) return;
      const background = given.is_background === true || given.is_background === "true";
      push({ tool: name, kind: "run", paths: [], command, ...(background ? { background: true } : { resultUnknown: CURSOR_NO_RESULT }) });
    }
  }
}

/** Parses a whole transcript held in memory (tests, small files). */
export function parseCursorTranscript(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new CursorTranscript(cwd, into, meta);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  return parser.session;
}

// ---------------------------------------------------------------------------------------------
// Finding sessions on disk

/** Cursor's data folder: `$VIBE_ATLAS_CURSOR_DIR` (ours, for tests and unusual installs), else `~/.cursor`. */
export function cursorHome(env: Record<string, string | undefined> = process.env): string {
  return env.VIBE_ATLAS_CURSOR_DIR || path.join(os.homedir(), ".cursor");
}

/** The name Cursor files a workspace folder's transcripts under (see the module comment). */
export function cursorProjectName(dir: string): string {
  return dir.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** The names a folder may be filed under: as given, and on macOS without or with `/private`. */
function projectNames(dirs: readonly string[]): string[] {
  const names = new Set<string>();
  for (const dir of dirs) {
    const abs = path.resolve(dir);
    names.add(cursorProjectName(abs));
    if (process.platform === "darwin") {
      if (/^\/private\//.test(abs)) names.add(cursorProjectName(abs.slice("/private".length)));
      else if (/^\/(var|tmp|etc)\//.test(abs)) names.add(cursorProjectName(`/private${abs}`));
    }
  }
  names.delete("");
  return [...names];
}

/**
 * Whether a file is a Cursor transcript: its first line is a `{ role, message }` entry with no
 * `type` (Claude Code's entries all carry one), or a `turn_ended` one.
 */
export async function isCursorTranscript(file: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(256 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const text = stripBom(buffer.toString("utf8", 0, bytesRead));
    const newline = text.indexOf("\n");
    try {
      const entry = JSON.parse(newline >= 0 ? text.slice(0, newline) : text) as Record<string, unknown>;
      if (entry?.type === "turn_ended") return true;
      return entry?.type === undefined && (entry?.role === "user" || entry?.role === "assistant") && !!entry.message && typeof entry.message === "object";
    } catch {
      // A first line longer than the read prefix (a huge pasted message or attached context) is cut
      // short: its opening still tells a Cursor transcript (`{ "role": "user" | "assistant", "message": { ...`).
      return newline < 0 && bytesRead === buffer.length && /^\s*\{\s*"role"\s*:\s*"(?:user|assistant)"\s*,\s*"message"\s*:\s*\{/.test(text);
    }
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/**
 * The Cursor sessions recorded for `dirs` (the folder as given and its real path), newest first:
 * each `agent-transcripts/<id>/<id>.jsonl` in the folder's project, with its sub-agents' files in
 * `children`. Like Claude Code's, only sessions started in that exact folder.
 */
export async function findCursorSessions(dirs: readonly string[], env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const projects = path.join(cursorHome(env), "projects");
  const found = new Map<string, SessionFile>();
  let available: string[] | undefined;
  for (const name of projectNames(dirs)) {
    let folder = path.join(projects, name, "agent-transcripts");
    let ids: string[];
    try {
      ids = await fs.readdir(folder);
    } catch {
      // Letter case may differ (a Windows drive letter): look the name up once, ignoring case.
      available ??= await fs.readdir(projects).catch(() => [] as string[]);
      const match = available.find((n) => n.toLowerCase() === name.toLowerCase() && n !== name);
      if (!match) continue;
      folder = path.join(projects, match, "agent-transcripts");
      ids = await fs.readdir(folder).catch(() => [] as string[]);
    }
    const cwd = path.resolve(dirs[0] ?? ".");
    for (const id of ids) {
      const file = path.join(folder, id, `${id}.jsonl`);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile() || found.has(file)) continue;
      const subDir = path.join(folder, id, "subagents");
      const children = (await fs.readdir(subDir).catch(() => [] as string[])).filter((f) => f.endsWith(".jsonl")).sort().map((f) => path.join(subDir, f));
      found.set(file, { id, file, modified: stat.mtimeMs, agent: "cursor", cwd, ...(children.length > 0 ? { children } : {}) });
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/**
 * Every Cursor session on this machine (all project folders), newest first. Cursor's project
 * folder names are lossy (a path with runs of other characters turned into `-`), so the folder a
 * session ran in is not known here: `cwd` is left unset.
 */
export async function findAllCursorSessions(env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const projects = path.join(cursorHome(env), "projects");
  const found = new Map<string, SessionFile>();
  for (const name of await fs.readdir(projects).catch(() => [] as string[])) {
    const folder = path.join(projects, name, "agent-transcripts");
    for (const id of await fs.readdir(folder).catch(() => [] as string[])) {
      const file = path.join(folder, id, `${id}.jsonl`);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile() || found.has(file)) continue;
      const subDir = path.join(folder, id, "subagents");
      const children = (await fs.readdir(subDir).catch(() => [] as string[])).filter((f) => f.endsWith(".jsonl")).sort().map((f) => path.join(subDir, f));
      found.set(file, { id, file, modified: stat.mtimeMs, agent: "cursor", ...(children.length > 0 ? { children } : {}) });
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/**
 * Reads a Cursor session and its sub-agents' transcripts. The session ends at the transcript's
 * last write when that is later than its last turn's time (calls in a turn share its minute).
 */
export async function loadCursorSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const cwd = session.cwd ?? fallbackCwd;
  const main = new CursorTranscript(cwd, undefined, meta);
  await forEachLine(session.file, (line) => main.line(line));
  const parsed = main.session;
  parsed.id = session.id;
  for (const child of session.children ?? []) {
    const before = parsed.toolCalls;
    // Sub-agents' prompts are not the session's: no meta from them.
    const sub = new CursorTranscript(cwd, parsed);
    await forEachLine(child, (line) => sub.line(line));
    if (parsed.toolCalls > before) parsed.subagents++;
  }
  if (parsed.start !== undefined && parsed.end !== undefined && session.modified > parsed.end) parsed.end = session.modified;
  return parsed;
}
