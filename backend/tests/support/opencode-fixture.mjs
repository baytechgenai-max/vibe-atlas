/**
 * Lays out the synthetic OpenCode fixtures (`fixtures/opencode-1x-session.json`,
 * `fixtures/opencode-2x-session.json`) the three ways OpenCode has kept sessions, in a scratch
 * data folder: 1.0-1.1's JSON files under `storage/`, 1.2-1.19's `session` / `message` / `part`
 * tables and 2.x's `session_v2` / `session_message` / `session_part` tables in `opencode.db`.
 * The tables are made with the columns OpenCode's schemas declare (anomalyco/opencode v1.2.0
 * `session/session.sql.ts`, `project/project.sql.ts`; v2.6.6 `packages/core/src/session/sql.ts`,
 * `project/sql.ts`). Used by the bun tests and by `infra/scripts/recap-check.mjs` (plain Node: the
 * database is then written with the `sqlite3` command).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "..", "fixtures");

/** A fixture story with `/work/app` replaced by `dir` (JSON-escaped, so Windows paths stay valid JSON). */
export function story(name, dir) {
  const text = fs.readFileSync(path.join(fixtures, name), "utf8").replaceAll("/work/app", JSON.stringify(dir).slice(1, -1));
  return JSON.parse(text);
}

const q = (value) => (value === null || value === undefined ? "NULL" : typeof value === "number" ? String(value) : `'${String(value).replaceAll("'", "''")}'`);
const json = (value) => q(JSON.stringify(value));
const omit = (o, ...keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

/** 1.0-1.1: `storage/project/<id>.json`, `storage/session/<project>/<id>.json`, `storage/message/<session>/<id>.json`, `storage/part/<message>/<id>.json`. */
export function writeStorage(dataDir, v1) {
  const storage = path.join(dataDir, "storage");
  const put = (file, value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
  };
  put(path.join(storage, "project", `${v1.project.id}.json`), v1.project);
  for (const s of v1.sessions) {
    put(path.join(storage, "session", s.info.projectID, `${s.info.id}.json`), s.info);
    for (const m of s.messages) {
      put(path.join(storage, "message", s.info.id, `${m.info.id}.json`), m.info);
      for (const p of m.parts) put(path.join(storage, "part", m.info.id, `${p.id}.json`), p);
    }
  }
  fs.writeFileSync(path.join(storage, "migration"), "2");
}

const V1_TABLES = `
CREATE TABLE project (id text PRIMARY KEY, worktree text NOT NULL, vcs text, name text, icon_url text, icon_color text, time_created integer NOT NULL, time_updated integer NOT NULL, time_initialized integer, sandboxes text NOT NULL, commands text);
CREATE TABLE session (id text PRIMARY KEY, project_id text NOT NULL REFERENCES project(id) ON DELETE CASCADE, parent_id text, slug text NOT NULL, directory text NOT NULL, title text NOT NULL, version text NOT NULL, share_url text, summary_additions integer, summary_deletions integer, summary_files integer, summary_diffs text, revert text, permission text, time_created integer NOT NULL, time_updated integer NOT NULL, time_compacting integer, time_archived integer);
CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL REFERENCES session(id) ON DELETE CASCADE, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL REFERENCES message(id) ON DELETE CASCADE, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
CREATE INDEX message_session_idx ON message (session_id);
CREATE INDEX part_message_idx ON part (message_id);
CREATE INDEX part_session_idx ON part (session_id);
`;

/** 1.2-1.19: the 1.x story as rows (`data` is the JSON without its ids, as OpenCode writes it). */
export function v1Sql(v1) {
  const out = [V1_TABLES];
  const p = v1.project;
  out.push(`INSERT INTO project (id, worktree, vcs, time_created, time_updated, sandboxes) VALUES (${q(p.id)}, ${q(p.worktree)}, ${q(p.vcs)}, ${p.time.created}, ${p.time.updated}, '[]');`);
  for (const s of v1.sessions) {
    const i = s.info;
    out.push(
      `INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated) VALUES (${q(i.id)}, ${q(i.projectID)}, ${q(i.parentID ?? null)}, ${q(i.slug)}, ${q(i.directory)}, ${q(i.title)}, ${q(i.version)}, ${i.time.created}, ${i.time.updated});`,
    );
    for (const m of s.messages) {
      const created = m.info.time.created;
      out.push(`INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (${q(m.info.id)}, ${q(i.id)}, ${created}, ${created}, ${json(omit(m.info, "id", "sessionID"))});`);
      for (const part of m.parts) {
        out.push(`INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (${q(part.id)}, ${q(m.info.id)}, ${q(i.id)}, ${created}, ${created}, ${json(omit(part, "id", "sessionID", "messageID"))});`);
      }
    }
  }
  return out.join("\n");
}

const V2_TABLES = `
CREATE TABLE IF NOT EXISTS project (id text PRIMARY KEY, worktree text NOT NULL, vcs text, name text, icon_url text, icon_url_override text, icon_color text, time_created integer NOT NULL, time_updated integer NOT NULL, time_initialized integer, time_active integer DEFAULT 0 NOT NULL, time_archived integer, sandboxes text NOT NULL, commands text);
CREATE TABLE session_v2 (id text PRIMARY KEY, project_id text NOT NULL REFERENCES project(id) ON DELETE CASCADE, workspace_id text, parent_id text, fork_session_id text, fork_boundary text, slug text NOT NULL, directory text NOT NULL, path text, title text, version text NOT NULL, share_url text, summary_additions integer, summary_deletions integer, summary_files integer, summary_diffs text, metadata text, cost real DEFAULT 0 NOT NULL, tokens_input integer DEFAULT 0 NOT NULL, tokens_output integer DEFAULT 0 NOT NULL, tokens_reasoning integer DEFAULT 0 NOT NULL, tokens_cache_read integer DEFAULT 0 NOT NULL, tokens_cache_write integer DEFAULT 0 NOT NULL, revert text, permission text, agent text, model text, time_created integer NOT NULL, time_updated integer NOT NULL, time_busy integer, time_idle integer, time_viewed integer, idle_outcome text, time_compacting integer, time_archived integer, time_suspended integer, resume_attempts integer DEFAULT 0 NOT NULL, doorbell integer DEFAULT false NOT NULL);
CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL REFERENCES session_v2(id) ON DELETE CASCADE, type text NOT NULL, seq integer NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
CREATE UNIQUE INDEX session_message_session_seq_idx ON session_message (session_id, seq);
CREATE TABLE session_part (message_id text NOT NULL REFERENCES session_message(id) ON DELETE CASCADE, session_id text NOT NULL REFERENCES session_v2(id) ON DELETE CASCADE, ordinal integer NOT NULL, type text NOT NULL, call_id text, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL, PRIMARY KEY (message_id, ordinal));
`;

/** 2.x: the 2.x story as `session_v2`, `session_message` and `session_part` rows. */
export function v2Sql(v2, { parts = true } = {}) {
  const out = [parts ? V2_TABLES : V2_TABLES.replace(/CREATE TABLE session_part[^;]*;/, "")];
  const p = v2.project;
  out.push(`INSERT OR IGNORE INTO project (id, worktree, vcs, time_created, time_updated, sandboxes) VALUES (${q(p.id)}, ${q(p.worktree)}, ${q(p.vcs)}, ${p.time_created}, ${p.time_updated}, '[]');`);
  for (const s of v2.sessions) {
    out.push(
      `INSERT INTO session_v2 (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated) VALUES (${q(s.id)}, ${q(p.id)}, ${q(s.parent_id)}, ${q(s.slug)}, ${q(s.directory)}, ${q(s.title)}, ${q(s.version)}, ${s.time_created}, ${s.time_updated});`,
    );
  }
  for (const m of v2.messages) {
    let data = m.data;
    // Without the part table (before 2.4), an assistant's content is inline in its data.
    if (!parts && m.type === "assistant") data = { ...data, content: [...v2.parts.filter((r) => r.message_id === m.id).map((r) => r.data), ...data.content] };
    out.push(`INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (${q(m.id)}, ${q(m.session_id)}, ${q(m.type)}, ${m.seq}, ${m.time_created}, ${m.time_created}, ${json(data)});`);
  }
  if (parts) {
    for (const r of v2.parts) {
      out.push(
        `INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) VALUES (${q(r.message_id)}, ${q(r.session_id)}, ${r.ordinal}, ${q(r.type)}, ${q(r.call_id)}, 0, 0, ${json(r.data)});`,
      );
    }
  }
  return out.join("\n");
}

/** Writes `sql` into a SQLite file in WAL mode, as OpenCode keeps it: Bun's SQLite under Bun, else the `sqlite3` command. */
export async function writeDb(file, sql) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (globalThis.Bun) {
    const name = "bun:sqlite";
    const { Database } = await import(name);
    const db = new Database(file, { create: true });
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec(sql);
    db.close();
    return;
  }
  execFileSync("sqlite3", [file], { input: `PRAGMA journal_mode = WAL;\n${sql}\n`, stdio: ["pipe", "ignore", "inherit"] });
}

/**
 * Writes `sql` like `writeDb`, then leaves the file as OpenCode leaves it once it has closed it: in
 * WAL mode with no `-wal` or `-shm` beside it. (SQLite deletes both when the last connection closes;
 * macOS's own SQLite keeps them, so they are removed here, as a database last closed elsewhere has none.)
 */
export async function writeClosedDb(file, sql) {
  await writeDb(file, sql);
  for (const leftover of ["-wal", "-shm"]) fs.rmSync(`${file}${leftover}`, { force: true });
}

/** What sits beside a file: every name in its folder, with each file's size, sorted. */
export function besideFile(file) {
  const dir = path.dirname(file);
  return fs
    .readdirSync(dir)
    .sort()
    .map((name) => `${name} ${fs.statSync(path.join(dir, name)).size}`);
}

/** Whether the `sqlite3` command runs here (with `-json`). */
export function hasSqlite3() {
  try {
    return execFileSync("sqlite3", ["-json", ":memory:", "select 1 as one"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).includes('"one"');
  } catch {
    return false;
  }
}
