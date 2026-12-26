/**
 * Where Cline 4.x keeps its own sessions, and how to list and open them: the storage half of the
 * 4.x reader (what a session's messages mean is `ClineSession.sdk` in `cline-session.ts`).
 *
 * The layout and shapes come from Cline's public source, github.com/cline/cline, tag `v4.1.30`
 * (commit 9989d14, 2026-12-16, the newest release). Cline was not run; nothing here was captured
 * from a real install. Files, all under `sdk/packages/`:
 *
 * - `shared/src/storage/paths.ts`: `resolveClineDir` (`$CLINE_DIR`, else `~/.cline`),
 *   `resolveClineDataDir` (`$CLINE_DATA_DIR`, else `<clineDir>/data`), `resolveDbDataDir`
 *   (`$CLINE_DB_DATA_DIR`, else `<data>/db`), `resolveSessionDataDir` (`$CLINE_SESSION_DATA_DIR`,
 *   else `<data>/sessions`). The CLI's `--config <dir>` calls `setClineDir` in-process (`apps/cli/
 *   src/main.ts`): no environment variable shows it, so a session under such a folder is not found;
 * - `core/src/services/storage/sqlite-session-store.ts`: `SqliteSessionStore` opens
 *   `<db dir>/sessions.db` (default `~/.cline/data/db/sessions.db`) and writes one row per session to
 *   `sessions`; `shared/src/db/sqlite-db.ts` has the table (`session_id` primary key, `source`,
 *   `started_at` / `ended_at` / `updated_at` ISO strings, `status`, `cwd`, `workspace_root`,
 *   `parent_session_id`, `is_subagent`, `prompt`, `metadata_json`, `messages_path`, ...) and sets WAL;
 * - `core/src/session/services/session-service.ts` (`LocalSessionPersistenceAdapter`) and
 *   `core/src/services/session-artifacts.ts`: a session's files are in `<session dir>/<id>/`:
 *   `<id>.json` (the manifest, `core/src/session/models/session-manifest.ts`: `session_id`, `source`,
 *   `started_at`, `ended_at`, `cwd`, `workspace_root`, `prompt`, `metadata`, `messages_path`, ...),
 *   `<id>.messages.json` (the conversation), and for each sub-agent or teammate
 *   `<agentId>.messages.json` / `<agentId>__<teamTaskId>.messages.json` beside it;
 * - `core/src/services/session-data.ts` (`buildMessagesFilePayload`): the messages file is
 *   `{ version: 1, updated_at, agent, sessionId, origin, messages: [...], system_prompt? }`, and
 *   `core/src/runtime/host/runtime-host-support.ts` (`readPersistedMessagesFile`) also accepts a bare
 *   array. Each message is `shared/src/llms/messages.ts` `MessageWithMetadata`: `role`, `content`
 *   (string or blocks: `text`, `tool_use { id, name, input }`, `tool_result { tool_use_id, name,
 *   content, is_error }`, `thinking`, ...), `ts` (ms), `modelInfo`, `metrics`;
 * - `core/src/runtime/host/history.ts` (`listManifestHistoryRows`): the manifests alone are enough to
 *   list sessions when the database is missing, which is what is done here when it cannot be read.
 *
 * A task begun before 4.x and resumed in it becomes a session with the same id as its old task
 * folder (`apps/vscode/src/sdk/sdk-task-history.ts`: Cline's own list hides the old task when a
 * session has its id; `legacy-task-handling.ts` carries its messages over with their old tool names).
 *
 * `$VIBE_ATLAS_CLINE_DIR` (ours, for tests and odd installs) names a data folder: `db/sessions.db`,
 * `sessions/` and the 3.x `tasks/` are read under it, and no `CLINE_*` variable is looked at.
 *
 * The database is read through `sqlite-read.ts` (read-only, nothing left beside it). Nothing here
 * writes. Reading is done by {@link readSdkSession}; listing by {@link sdkSessions}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NO_SQLITE_READER, sqliteQuery, sqliteReader, sqliteTables, type Row } from "./sqlite-read.ts";
import { stripBom } from "./session-recap.ts";

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

export interface ClineSdkDirs {
  /** `$CLINE_DATA_DIR`, else `<$CLINE_DIR or ~/.cline>/data`. */
  data: string;
  /** Where `sessions.db` is. */
  db: string;
  /** Where each session's `<id>/` folder is. */
  sessions: string;
}

/** The folders Cline 4.x keeps its data in (see the top of this file). */
export function clineSdkDirs(env: Record<string, string | undefined> = process.env): ClineSdkDirs {
  const ours = env.VIBE_ATLAS_CLINE_DIR || process.env.VIBE_ATLAS_CLINE_DIR;
  if (ours) return { data: ours, db: path.join(ours, "db"), sessions: path.join(ours, "sessions") };
  const given = (name: string) => {
    const value = env[name]?.trim();
    return value ? path.resolve(value) : undefined;
  };
  const data = given("CLINE_DATA_DIR") ?? path.join(given("CLINE_DIR") ?? path.join(os.homedir(), ".cline"), "data");
  return { data, db: given("CLINE_DB_DATA_DIR") ?? path.join(data, "db"), sessions: given("CLINE_SESSION_DATA_DIR") ?? path.join(data, "sessions") };
}

/** A session in Cline 4.x's store that has a conversation to read. */
export interface SdkSession {
  id: string;
  /** The conversation: `<sessions>/<id>/<id>.messages.json`. */
  file: string;
  /** Unix ms of its last update. */
  modified: number;
  /** The folder it ran in (the one of the asked folders it matched, when there were any). */
  cwd: string;
}

interface SdkRow {
  id: string;
  cwd?: string;
  workspaceRoot?: string;
  modified: number;
  messagesPath?: string;
}

const ms = (value: unknown): number | undefined => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
};

let warned = false;
/** Says once, on stderr, that `sessions.db` is there but cannot be read here. */
function warnNoReader(file: string): void {
  if (warned) return;
  warned = true;
  process.stderr.write(`Vibe Atlas: Cline 4.x keeps its sessions in ${path.basename(file)} (SQLite); ${NO_SQLITE_READER}, so only the sessions whose manifest files are on disk are listed.\n`);
}

/** The root sessions in `sessions.db` (no sub-agents: they are read with their parent). */
async function dbRows(file: string, env: Record<string, string | undefined>): Promise<SdkRow[] | undefined> {
  if (!(await fs.stat(file).catch(() => null))?.isFile()) return undefined;
  if (!(await sqliteReader(env))) {
    warnNoReader(file);
    return undefined;
  }
  if (!(await sqliteTables(file, env)).has("sessions")) return undefined;
  const queries = [
    "SELECT session_id, cwd, workspace_root, started_at, ended_at, updated_at, messages_path FROM sessions WHERE COALESCE(is_subagent, 0) = 0 AND (parent_session_id IS NULL OR parent_session_id = '')",
    "SELECT session_id, cwd, started_at, ended_at, updated_at, messages_path FROM sessions",
  ];
  for (const sql of queries) {
    let rows: Row[];
    try {
      rows = await sqliteQuery(file, sql, [], env);
    } catch {
      continue;
    }
    return rows.flatMap((r): SdkRow[] => {
      const id = text(r.session_id);
      if (!id) return [];
      const modified = Math.max(ms(r.updated_at) ?? 0, ms(r.ended_at) ?? 0, ms(r.started_at) ?? 0);
      return [{ id, cwd: text(r.cwd), workspaceRoot: text(r.workspace_root), modified, messagesPath: text(r.messages_path) }];
    });
  }
  return undefined;
}

/** The sessions whose folder has a manifest but no row (the database is missing, unreadable or behind). */
async function manifestRows(dir: string, known: ReadonlySet<string>): Promise<SdkRow[]> {
  const names = (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && !known.has(e.name)).map((e) => e.name);
  const out: SdkRow[] = [];
  for (let i = 0; i < names.length; i += 32) {
    const batch = await Promise.all(
      names.slice(i, i + 32).map(async (name): Promise<SdkRow | undefined> => {
        const file = path.join(dir, name, `${name}.json`);
        const stat = await fs.stat(file).catch(() => null);
        if (!stat?.isFile() || stat.size > 4 * 1024 * 1024) return undefined;
        const manifest = obj(parseJson(await fs.readFile(file, "utf8").catch(() => "")));
        if (text(manifest.session_id) !== name) return undefined;
        return { id: name, cwd: text(manifest.cwd), workspaceRoot: text(manifest.workspace_root), modified: Math.max(ms(manifest.ended_at) ?? 0, ms(manifest.started_at) ?? 0, stat.mtimeMs), messagesPath: text(manifest.messages_path) };
      }),
    );
    for (const row of batch) if (row) out.push(row);
  }
  return out;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(stripBom(raw));
  } catch {
    return undefined;
  }
}

/**
 * Cline 4.x's sessions that ran in one of `dirs` (every one when `dirs` is not given), each with a
 * conversation file that exists, and the ids of all of them (the 3.x task of the same id is the
 * same task, resumed). A session ran in the folder its `cwd` or its `workspace_root` names.
 */
export async function sdkSessions(env: Record<string, string | undefined> = process.env, dirs?: readonly string[], check = true): Promise<{ sessions: SdkSession[]; ids: Set<string> }> {
  const where = clineSdkDirs(env);
  const rows = [...((await dbRows(path.join(where.db, "sessions.db"), env)) ?? [])];
  const known = new Set(rows.map((r) => r.id));
  rows.push(...(await manifestRows(where.sessions, known)));
  const ids = new Set(rows.map((r) => r.id));
  const targets = dirs ? [...new Set(dirs.map((d) => path.resolve(d)))] : undefined;
  const sessions: SdkSession[] = [];
  for (const row of rows) {
    const folders = [row.cwd, row.workspaceRoot].filter((f): f is string => !!f).map((f) => path.resolve(f));
    const cwd = targets ? folders.find((f) => targets.some((t) => samePath(f, t))) : folders[0];
    if (!cwd) continue;
    const own = path.join(where.sessions, row.id, `${row.id}.messages.json`);
    let file = own;
    if (check && !(await fs.stat(own).catch(() => null))?.isFile()) {
      // Written under another session folder (`$CLINE_SESSION_DATA_DIR` changed since): the row says where.
      const given = row.messagesPath && row.messagesPath.endsWith(".messages.json") ? row.messagesPath : undefined;
      if (!given || !(await fs.stat(given).catch(() => null))?.isFile()) continue;
      file = given;
    }
    sessions.push({ id: row.id, file, modified: row.modified, cwd });
  }
  return { sessions, ids };
}

/** What one session's folder holds: the conversation, the manifest and the sub-agents' conversations. */
export interface SdkParts {
  messages: unknown[];
  /** The messages file's own `updated_at`, ms. */
  updated?: number;
  manifest?: Record<string, unknown>;
  /** Sub-agents' and teammates' conversations, by file name. */
  children: { name: string; messages: unknown[] }[];
}

/** The most sub-agent files read with one session. */
const MAX_CHILDREN = 50;

async function readMessagesFile(file: string): Promise<{ messages: unknown[]; updated?: number } | undefined> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile() || stat.size > 512 * 1024 * 1024) return undefined;
  const parsed = parseJson(await fs.readFile(file, "utf8").catch(() => ""));
  if (Array.isArray(parsed)) return { messages: parsed };
  const given = obj(parsed);
  return Array.isArray(given.messages) ? { messages: given.messages, updated: ms(given.updated_at) } : undefined;
}

/** Reads a session from its conversation file `<dir>/<id>.messages.json`: that, its manifest and its sub-agents. */
export async function readSdkSession(file: string): Promise<SdkParts> {
  const dir = path.dirname(file);
  const own = await readMessagesFile(file);
  const stem = path.basename(file).replace(/\.messages\.json$/, "");
  const manifest = obj(parseJson(await fs.readFile(path.join(dir, `${stem}.json`), "utf8").catch(() => "")));
  const children: SdkParts["children"] = [];
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".messages.json") && n !== path.basename(file)).sort();
  for (const name of names.slice(0, MAX_CHILDREN)) {
    const child = await readMessagesFile(path.join(dir, name));
    if (child) children.push({ name, messages: child.messages });
  }
  return { messages: own?.messages ?? [], ...(own?.updated !== undefined ? { updated: own.updated } : {}), ...(Object.keys(manifest).length > 0 ? { manifest } : {}), children };
}

/** Whether `file` is a session's own conversation (`<id>/<id>.messages.json`), not a sub-agent's. */
export function isSdkMessagesFile(file: string): boolean {
  const name = path.basename(file);
  return name.endsWith(".messages.json") && name.slice(0, -".messages.json".length) === path.basename(path.dirname(file));
}

/** `ms` for a manifest's ISO time. */
export const isoMs = ms;
