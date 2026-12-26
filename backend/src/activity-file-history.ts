/**
 * Who touched a file, and when (`vibe-atlas file-history`, MCP `file_history`).
 *
 * Across the folder's sessions (all agents, or one with `--agent`), it lists every session that
 * touched the file, oldest first: the session's time, agent, title and id, whether the file was
 * edited in the folder, read there but never edited ("read only"), or changed by a shell command
 * (from git), and the session's recorded prompt when it names the file.
 *
 * The path given matches a file's full path suffix, its basename (case-sensitive) or a directory
 * prefix (every file under it). What a session touched is what a recap keeps: the files its edit
 * tools changed (`fileEdits`), the files it read but never edited (`readOnly`), and the files its
 * shell commands changed (`files`, from git). A reader keeps only a session's first prompt (the
 * one `sessions --prompts` and `search` show), so that is the prompt checked for the file name;
 * it is masked and shortened to ~100 characters like the other commands.
 *
 * Privacy is the sessions list's: counts, times, titles and file paths only, plus the masked
 * prompt snippet. Paths and prompts go through `scrub`: the home folder is written `~` and secrets
 * are masked, as in the export and the digest.
 */
import os from "node:os";
import path from "node:path";
import { intervalOf } from "./activity-timeline.ts";
import { scrub } from "./recap-export.ts";
import { AGENT_SHORT, shortText } from "./session-list.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

/** Longest prompt shown per session (`listSessions` with `prompts: true, promptMax: PROMPT_SNIPPET_MAX`). */
export const PROMPT_SNIPPET_MAX = 100;

/** What a session did with the file: edited it in the folder, read it only, or changed it by a command. */
export type FileAction = "edited" | "read" | "changed";

/** One session that touched the file. */
export interface FileHistorySession {
  /** Session id (the transcript's own). */
  id: string;
  agent: Agent;
  /** Unix ms of the session's start and end (start falls back to the transcript's last write). */
  start: number;
  end: number;
  /** The agent's title, or one made from the edits (masked, home written `~`). */
  title: string;
  /** edited: an edit tool changed it in the folder; read: read only; changed: changed by a shell command (from git). */
  action: FileAction;
  /** edited: edit tool calls on the matched files, lines added and removed, created/deleted. */
  edits?: number;
  added?: number;
  removed?: number;
  created?: boolean;
  deleted?: boolean;
  /** edited: Unix ms of the latest edit to the matched files when the transcript records it. */
  lastEdited?: number;
  /** The matched files this session touched, relative to the folder (scrubbed). */
  files: string[];
  /** The session's recorded prompt when it names one of the matched files (masked, at most ~100 characters). */
  prompts: string[];
}

export interface ActivityFileHistory {
  root: string;
  /** The path asked for (scrubbed: home written `~`). */
  path: string;
  /** The agent filter used (`auto`: every agent). */
  agent: Agent | "auto";
  /** Sessions that touched it. */
  total: number;
  /** Distinct agents that touched it. */
  agentCount: number;
  /** Those agents, in the order they first touched it. */
  agents: Agent[];
  /** Unix ms of the earliest touch and the latest, or null when nothing matched. */
  firstTouched: number | null;
  lastTouched: number | null;
  /** Oldest first. */
  sessions: FileHistorySession[];
  ms: number;
}

export interface FileHistoryOptions {
  /** File path, basename, full path suffix, or directory prefix. */
  path: string;
  agent?: Agent | "auto";
  /** The home folder written `~` (default: this user's). */
  home?: string;
}

/** The query as a path relative to the folder, and how it matches. */
export interface FileQuery {
  /** The query as given (trimmed). */
  given: string;
  /** Relative to the folder, forward slashes, no leading "./"; "" is the whole folder. */
  relative: string;
  /** True when the query names a directory (ends with "/", or is the folder itself): files under it. */
  dirOnly: boolean;
  /** True when the query is an absolute path outside the folder: matches nothing. */
  outside: boolean;
}

/**
 * Normalizes a file query against `root`: `~/` is expanded, an absolute path inside the folder is
 * made relative, `./` and repeated slashes are dropped. An absolute path outside the folder is
 * marked `outside` (nothing in the folder can match it). POSIX paths and Windows paths (a drive
 * letter or a UNC share, with `\` or `/`) work on every platform; Windows paths compare without
 * case, as Windows does.
 */
export function normalizeFileQuery(query: string, root: string, home = os.homedir()): FileQuery {
  const given = query.trim();
  let q = given.replace(/\\/g, "/");
  if (q === "~") q = home.replace(/\\/g, "/");
  else if (q.startsWith("~/")) q = `${home.replace(/\\/g, "/").replace(/\/+$/, "")}/${q.slice(2)}`;
  const dirOnly = q.endsWith("/") && q !== "/";
  const rootPosix = root.replace(/\\/g, "/").replace(/\/+$/, "");
  let outside = false;
  // Absolute paths: POSIX (`/x`), Windows drives (`C:/x`) and UNC shares (`//server/share/x`).
  // Windows paths compare case-insensitively and with either slash, as Windows does.
  const windows = (p: string) => /^[A-Za-z]:\//.test(p) || p.startsWith("//");
  if (q.startsWith("/") || /^[A-Za-z]:\//.test(q)) {
    const fold = windows(q) || windows(rootPosix) ? (s: string) => s.toLowerCase() : (s: string) => s;
    const qf = fold(q);
    const rf = fold(rootPosix);
    if (qf === rf || qf === `${rf}/`) q = "";
    else if (qf.startsWith(`${rf}/`)) q = q.slice(rootPosix.length + 1);
    else outside = true;
  }
  q = q.replace(/^(\.\/)+/, "").replace(/\/+/g, "/");
  if (q === ".") q = "";
  const relative = q.replace(/^\/+/, "").replace(/\/+$/, "");
  return { given, relative, dirOnly: dirOnly || relative === "", outside };
}

/**
 * Whether a folder-relative file path matches the query: the full path suffix (`api/a.ts` matches
 * `src/api/a.ts`), the basename (case-sensitive), or a directory prefix (`src/api` matches files
 * under it). A directory query ending in "/" matches only files under it.
 */
export function matchesFile(file: string, query: FileQuery): boolean {
  if (query.outside) return false;
  const p = file.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  if (query.relative === "") return query.dirOnly;
  if (query.dirOnly) return p.startsWith(`${query.relative}/`);
  if (p === query.relative) return true;
  if (p.endsWith(`/${query.relative}`)) return true;
  if (!query.relative.includes("/") && path.posix.basename(p) === query.relative) return true;
  if (p.startsWith(`${query.relative}/`)) return true;
  return false;
}

/**
 * Builds the file's history from session rows (from `listSessions` with `fileEdits: true`,
 * `paths: true`, `fileReads: true`, `prompts: true` and `promptMax: PROMPT_SNIPPET_MAX`, or any
 * order). Sessions are kept when they touched a matched file and match `agent`, oldest first.
 */
export function buildFileHistory(root: string, rows: readonly SessionRow[], options: FileHistoryOptions): ActivityFileHistory {
  const t0 = performance.now();
  const agent = options.agent ?? "auto";
  const home = options.home ?? os.homedir();
  const query = normalizeFileQuery(options.path, root, home);
  const sessions: FileHistorySession[] = [];

  for (const row of rows) {
    if (agent !== "auto" && row.agent !== agent) continue;
    const { start, end } = intervalOf(row);
    const edited = new Map<string, NonNullable<SessionRow["fileEdits"]>[number]>();
    for (const f of row.fileEdits ?? []) if (matchesFile(f.path, query)) edited.set(f.path, f);
    const read = (row.readOnly ?? []).filter((p) => matchesFile(p, query));
    const changed = (row.files ?? []).filter((p) => matchesFile(p, query) && !edited.has(p));
    const matched = [...new Set([...edited.keys(), ...changed, ...read])].sort();
    if (matched.length === 0) continue;

    const action: FileAction = edited.size > 0 ? "edited" : changed.length > 0 ? "changed" : "read";
    const list = [...edited.values()];
    const edits = list.reduce((n, f) => n + f.edits, 0);
    const added = list.reduce((n, f) => n + f.added, 0);
    const removed = list.reduce((n, f) => n + f.removed, 0);
    const lastEdited = list.reduce<number | undefined>((at, f) => {
      const one = f.at ?? end;
      return at === undefined || one > at ? one : at;
    }, undefined);
    const prompts: string[] = [];
    if (row.prompt) {
      const hay = row.prompt.toLowerCase();
      if (matched.some((p) => hay.includes(path.posix.basename(p).toLowerCase()))) prompts.push(scrub(shortText(row.prompt, PROMPT_SNIPPET_MAX), home));
    }
    sessions.push({
      id: row.id,
      agent: row.agent,
      start,
      end,
      title: scrub(row.title, home),
      action,
      ...(action === "edited" ? { edits, added, removed, created: list.some((f) => f.created), deleted: list.some((f) => f.deleted), ...(lastEdited !== undefined ? { lastEdited } : {}) } : {}),
      files: matched.map((p) => scrub(p, home)),
      prompts,
    });
  }

  sessions.sort((a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const agents = [...new Set(sessions.map((s) => s.agent))];
  const firstTouched = sessions.length > 0 ? Math.min(...sessions.map((s) => s.start)) : null;
  const lastTouched = sessions.length > 0 ? Math.max(...sessions.map((s) => s.end)) : null;
  return {
    root,
    path: scrub(query.given, home),
    agent,
    total: sessions.length,
    agentCount: agents.length,
    agents,
    firstTouched,
    lastTouched,
    sessions,
    ms: Math.round(performance.now() - t0),
  };
}

function clock(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function actionLabel(session: FileHistorySession): string {
  if (session.action === "edited") {
    const n = session.edits ?? 0;
    return `edited (${n.toLocaleString("en-US")} ${n === 1 ? "edit" : "edits"})`;
  }
  return session.action === "changed" ? "changed by a command" : "read only";
}

/** The history as a readable listing for a terminal, oldest first. */
export function fileHistoryText(history: ActivityFileHistory, folderName = path.basename(history.root) || history.root): string {
  const plural = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
  const who = history.agent === "auto" ? "" : ` for ${AGENT_SHORT[history.agent] ?? history.agent}`;
  if (history.total === 0) return `No session touched ${history.path} in ${folderName}${who}.`;

  const out: string[] = [];
  out.push(
    `File history for ${history.path} in ${folderName}${who}: ${plural(history.total, "session")}, ${plural(history.agentCount, "agent")}, first touched ${clock(history.firstTouched!)}, last touched ${clock(history.lastTouched!)}.`,
  );
  out.push("");
  const agentWidth = Math.max(...history.sessions.map((s) => (AGENT_SHORT[s.agent] ?? s.agent).length));
  const actionWidth = Math.max(...history.sessions.map((s) => actionLabel(s).length));
  const idWidth = Math.max(...history.sessions.map((s) => s.id.length));
  const numWidth = String(history.sessions.length).length;
  history.sessions.forEach((s, i) => {
    const label = AGENT_SHORT[s.agent] ?? s.agent;
    out.push(`  ${String(i + 1).padStart(numWidth)}. ${clock(s.start)}  ${label.padEnd(agentWidth)}  ${actionLabel(s).padEnd(actionWidth)}  ${s.id.padEnd(idWidth)}  "${s.title}"`);
    for (const prompt of s.prompts) out.push(`     prompt: ${prompt}`);
    if (s.files.length > 1) out.push(`     files: ${s.files.join(", ")}`);
  });
  out.push("");
  out.push("Touched = edited in the folder, read there but never edited (read only), or changed by a shell command (from git).");
  out.push("Prompts are each session's recorded prompt (its first, like sessions --prompts and search), shown only when it names the file; secrets masked.");
  return out.join("\n");
}
