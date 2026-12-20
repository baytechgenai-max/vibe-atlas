/**
 * Read-only queries on a SQLite file another program writes (OpenCode's `opencode.db`), with no
 * dependency: Bun's `bun:sqlite` under Bun, Node's `node:sqlite` where it has one (22.13+, 23.4+),
 * else the `sqlite3` command (macOS ships it; most Linux systems have it). The database is opened
 * read-only and never written; OpenCode keeps it in WAL mode, which every one of the three reads,
 * uncommitted pages included once they are committed.
 *
 * Only the reader is chosen here: the queries and what they mean are the caller's.
 */
import { execFile } from "node:child_process";

export type Row = Record<string, unknown>;
export type Param = string | number | null;

/** Why a SQLite file cannot be read here, for the message that says so. */
export const NO_SQLITE_READER = "reading it needs Node 22.13 or later, Bun, or the sqlite3 command";

interface Reader {
  kind: "bun" | "node" | "cli";
  query(file: string, sql: string, params: readonly Param[]): Promise<Row[]>;
}

let chosen: Promise<Reader | undefined> | undefined;

/** Bun's and Node's own SQLite: one connection per query batch, opened read-only and closed after. */
function nativeReader(kind: "bun" | "node", open: (file: string) => { all(sql: string, params: readonly Param[]): Row[]; close(): void }): Reader {
  return {
    kind,
    async query(file, sql, params) {
      const db = open(file);
      try {
        return db.all(sql, params);
      } finally {
        db.close();
      }
    },
  };
}

/** Node's `node:sqlite` without its "experimental" warning on stderr (the CLI's output is the user's). */
function nodeSqlite(): { DatabaseSync: new (file: string, options: Record<string, unknown>) => { prepare(sql: string): { all(...params: Param[]): Row[] }; close(): void } } | undefined {
  const getBuiltin = (process as unknown as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule;
  if (typeof getBuiltin !== "function") return undefined;
  const emit = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    if (/sqlite/i.test(String(typeof warning === "string" ? warning : warning?.message))) return;
    (emit as (...args: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    return getBuiltin.call(process, "node:sqlite") as ReturnType<typeof nodeSqlite>;
  } catch {
    return undefined;
  } finally {
    process.emitWarning = emit;
  }
}

/** A value written into SQL for the `sqlite3` command, which takes no bound parameters. */
function literal(value: Param): string {
  if (value === null) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("not a finite number");
    return String(value);
  }
  return `'${value.replaceAll("'", "''")}'`;
}

/** Puts the `?` parameters into the SQL as literals (the queries here never have `?` elsewhere). */
export function inlineParams(sql: string, params: readonly Param[]): string {
  let i = 0;
  const out = sql.replace(/\?/g, () => {
    if (i >= params.length) throw new Error("more ? than parameters");
    return literal(params[i++]!);
  });
  if (i !== params.length) throw new Error("more parameters than ?");
  return out;
}

function cliReader(binary: string): Reader {
  return {
    kind: "cli",
    query(file, sql, params) {
      const text = inlineParams(sql, params);
      return new Promise((resolve, reject) => {
        // -readonly: never written; -json: one array of row objects (sqlite3 3.33+); no output for no rows.
        execFile(binary, ["-readonly", "-json", "-cmd", ".timeout 3000", file, text], { maxBuffer: 1024 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
          if (error) return reject(error);
          const out = stdout.trim();
          if (out === "") return resolve([]);
          try {
            resolve(JSON.parse(out) as Row[]);
          } catch (e) {
            reject(e);
          }
        });
      });
    },
  };
}

/** Whether `sqlite3` runs and has `-json` (3.33+). */
function probeCli(binary: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(binary, ["-json", ":memory:", "select 1 as one"], { timeout: 5_000, windowsHide: true }, (error, stdout) => resolve(!error && /"one"\s*:\s*1/.test(stdout)));
  });
}

async function choose(env: Record<string, string | undefined>): Promise<Reader | undefined> {
  const forced = env.VIBE_ATLAS_SQLITE;
  if (forced !== "cli") {
    if ((globalThis as { Bun?: unknown }).Bun) {
      try {
        const name = "bun:sqlite";
        const { Database } = (await import(name)) as { Database: new (file: string, options: Record<string, unknown>) => { query(sql: string): { all(...params: Param[]): Row[] }; close(): void } };
        return nativeReader("bun", (file) => {
          const db = new Database(file, { readonly: true });
          return { all: (sql, params) => db.query(sql).all(...params), close: () => db.close() };
        });
      } catch {
        // not Bun after all
      }
    }
    const sqlite = nodeSqlite();
    if (sqlite?.DatabaseSync) {
      return nativeReader("node", (file) => {
        const db = new sqlite.DatabaseSync(file, { readOnly: true });
        return { all: (sql, params) => db.prepare(sql).all(...params), close: () => db.close() };
      });
    }
  }
  const binary = env.VIBE_ATLAS_SQLITE3 || "sqlite3";
  if (await probeCli(binary)) return cliReader(binary);
  return undefined;
}

/** The reader this process uses, chosen once (`VIBE_ATLAS_SQLITE=cli` forces the `sqlite3` command, for tests). */
export function sqliteReader(env: Record<string, string | undefined> = process.env): Promise<Reader | undefined> {
  chosen ??= choose(env);
  return chosen;
}

/** Forgets the chosen reader (tests switch between them). */
export function resetSqliteReader(): void {
  chosen = undefined;
}

/** Runs one read-only query; throws when no reader is available or the query fails. */
export async function sqliteQuery(file: string, sql: string, params: readonly Param[] = [], env: Record<string, string | undefined> = process.env): Promise<Row[]> {
  const reader = await sqliteReader(env);
  if (!reader) throw new Error(`${file} is a SQLite database: ${NO_SQLITE_READER}`);
  return reader.query(file, sql, params);
}

/** The names of the tables in a SQLite file (empty when it cannot be read). */
export async function sqliteTables(file: string, env: Record<string, string | undefined> = process.env): Promise<Set<string>> {
  try {
    const rows = await sqliteQuery(file, "SELECT name FROM sqlite_master WHERE type = 'table'", [], env);
    return new Set(rows.map((r) => String(r.name)));
  } catch {
    return new Set();
  }
}
