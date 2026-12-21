/**
 * Lays out the synthetic Zed fixtures (`fixtures/zed-*.json`, see zed-story.mjs) in a scratch data folder as
 * `threads/threads.db`, with the columns Zed's `crates/agent/src/db.rs` declares (the original five, then
 * `parent_id`, `folder_paths`, `folder_paths_order`, `created_at`, and the list index) and each thread as
 * Zed stores it: `data_type` zstd (the JSON compressed) or json. Used by the bun tests and by
 * `infra/scripts/recap-check.mjs` (plain Node: the database is then written with the `sqlite3` command).
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { writeDb } from "./opencode-fixture.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "..", "fixtures");

/** A fixture with `/work/app` replaced by `dir` (JSON-escaped, so Windows paths stay valid JSON), parsed. */
export function zedStory(name, dir) {
  const text = fs.readFileSync(path.join(fixtures, name), "utf8").replaceAll("/work/app", JSON.stringify(dir).slice(1, -1));
  return JSON.parse(text);
}

/** Whether this runtime can write (and Atlas read) zstd. */
export function hasZstd() {
  return typeof zlib.zstdCompressSync === "function" || typeof globalThis.Bun?.zstdCompressSync === "function";
}

/** The JSON of a thread compressed as Zed does (zstd, level 3), as a Buffer. */
export function zstdOf(json) {
  const bytes = Buffer.from(JSON.stringify(json), "utf8");
  if (typeof zlib.zstdCompressSync === "function") return zlib.zstdCompressSync(bytes);
  return Buffer.from(globalThis.Bun.zstdCompressSync(bytes, { level: 3 }));
}

const q = (value) => (value === null || value === undefined ? "NULL" : typeof value === "number" ? String(value) : `'${String(value).replaceAll("'", "''")}'`);

/**
 * SQL for `threads/threads.db`. `rows`: `{ id, title, updated, created?, folders?, parent?, json (the thread),
 * type? ("zstd" (default, when the runtime can) or "json") }`. `layout: "old"` leaves out the columns Zed added later.
 */
export function threadsSql(rows, { layout = "current" } = {}) {
  const sql = [
    "CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, summary TEXT NOT NULL, updated_at TEXT NOT NULL, data_type TEXT NOT NULL, data BLOB NOT NULL);",
  ];
  if (layout === "current") {
    sql.push("ALTER TABLE threads ADD COLUMN parent_id TEXT;", "ALTER TABLE threads ADD COLUMN folder_paths TEXT;", "ALTER TABLE threads ADD COLUMN folder_paths_order TEXT;", "ALTER TABLE threads ADD COLUMN created_at TEXT;");
    sql.push("CREATE INDEX IF NOT EXISTS threads_list_metadata ON threads (updated_at, created_at, id, parent_id, folder_paths, folder_paths_order, summary);");
  }
  for (const r of rows) {
    const zstd = (r.type ?? (hasZstd() ? "zstd" : "json")) === "zstd";
    const blob = zstd ? zstdOf(r.json) : Buffer.from(JSON.stringify(r.json), "utf8");
    const base = `${q(r.id)}, ${q(r.title)}, ${q(r.updated)}, ${q(zstd ? "zstd" : "json")}, X'${blob.toString("hex")}'`;
    if (layout === "current") {
      const folders = r.folders && r.folders.length > 0 ? [...r.folders].sort() : null;
      sql.push(
        `INSERT INTO threads (id, summary, updated_at, data_type, data, parent_id, folder_paths, folder_paths_order, created_at) VALUES (${base}, ${q(r.parent ?? null)}, ${q(folders ? folders.join("\n") : null)}, ${q(folders ? folders.map((_, i) => i).join(",") : null)}, ${q(r.created ?? r.updated)});`,
      );
    } else {
      sql.push(`INSERT INTO threads (id, summary, updated_at, data_type, data) VALUES (${base});`);
    }
  }
  return sql.join("\n");
}

/** Writes `rows` to `<dataDir>/threads/threads.db`; returns the file. */
export async function writeThreads(dataDir, rows, options) {
  const file = path.join(dataDir, "threads", "threads.db");
  await writeDb(file, threadsSql(rows, options));
  return file;
}
