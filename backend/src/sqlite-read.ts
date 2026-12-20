/**
 * Read-only queries on a SQLite file another program writes (OpenCode's `opencode.db`), with no
 * dependency: Bun's `bun:sqlite` under Bun, Node's `node:sqlite` where it has one (22.13+, 23.4+),
 * else the `sqlite3` command (macOS ships it; most Linux systems have it). The database is opened
 * read-only and never written.
 *
 * OpenCode keeps it in WAL mode. While OpenCode runs, its `-wal` and `-shm` files sit beside it and
 * a read-only connection reads through them (committed rows not yet copied into the main file
 * included). Once OpenCode has closed it they are gone, and then:
 * - some SQLite builds refuse a read-only open ("unable to open database file", SQLITE_CANTOPEN,
 *   14): macOS's own, so `/usr/bin/sqlite3` and `bun:sqlite` on a Mac (Bun loads the system library);
 * - the others open it but create an empty `-wal` and a 32 KB `-shm` beside the person's database,
 *   and leave them there (`node:sqlite`, Linux and Homebrew `sqlite3`, `bun:sqlite` off the Mac).
 * With no `-wal` file there is nothing outside the main file, so it is read as an `immutable` URI
 * first: read-only, no locks, no `-shm`, nothing created. Removing the files afterwards was not
 * chosen: the `-shm` is not empty, and between the read and the removal OpenCode may start and adopt
 * them. If a `-wal` appears during that read, OpenCode opened the database meanwhile, and it is read
 * again the usual way; if the URI read fails, the usual way too. When the usual read-only open fails
 * as above with no `-wal`, it is retried as `immutable` (Baton's rule, below).
 *
 * The same reasoning is in Baton's copy of this reader (github.com/baytechgenai-max/baton,
 * `code/src/sqlite-read.ts`), which found the macOS refusal first; `retryImmutable` and `immutable`
 * are the same in both and should change together.
 *
 * Only the reader is chosen here: the queries and what they mean are the caller's.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

export type Row = Record<string, unknown>;
export type Param = string | number | null;

/** Why a SQLite file cannot be read here, for the message that says so. */
export const NO_SQLITE_READER = "reading it needs Node 22.13 or later, Bun, or the sqlite3 command";

interface Reader {
  kind: "bun" | "node" | "cli";
  query(file: string, sql: string, params: readonly Param[]): Promise<Row[]>;
}

let chosen: Promise<Reader | undefined> | undefined;

/** The database as an `immutable` URI (see the top of this file); `?`, `#`, `%` and spaces in the path are escaped. */
export const immutable = (file: string): string => `${pathToFileURL(file).href}?immutable=1`;

/** Whether a failed read-only open should be retried as `immutable`: the file opens no other way, and no `-wal` holds anything beyond it. */
const retryImmutable = (file: string, error: unknown): boolean => /unable to open database file|SQLITE_CANTOPEN|\(14\)/i.test(String((error as { message?: string })?.message ?? error)) && !existsSync(`${file}-wal`);

/** A query's own mistake (a table or column this database lacks): the same whichever way the file is opened. */
const queryError = (error: unknown): boolean => /no such (table|column|function)|syntax error|ambiguous column/i.test(String((error as { message?: string })?.message ?? error));

/** One read of `file` by any reader, `read` taking a path or a `file:` URI (see the top of this file). */
async function readFile(file: string, read: (target: string) => Row[] | Promise<Row[]>): Promise<Row[]> {
  const wal = `${file}-wal`;
  if (!existsSync(wal)) {
    try {
      const rows = await read(immutable(file));
      if (!existsSync(wal)) return rows;
    } catch (error) {
      if (queryError(error)) throw error;
      // A reader that takes no URI, or the file changed under the read: the usual way below.
    }
  }
  try {
    return await read(file);
  } catch (error) {
    if (!retryImmutable(file, error)) throw error;
    return read(immutable(file));
  }
}

/** Bun's and Node's own SQLite: one connection per query batch, opened read-only and closed after. */
function nativeReader(kind: "bun" | "node", open: (target: string) => { all(sql: string, params: readonly Param[]): Row[]; close(): void }): Reader {
  return {
    kind,
    query(file, sql, params) {
      return readFile(file, (target) => {
        const db = open(target);
        try {
          return db.all(sql, params);
        } finally {
          db.close();
        }
      });
    },
  };
}

/** Node's `node:sqlite` without its "experimental" warning on stderr (the CLI's output is the user's). */
function nodeSqlite(): { DatabaseSync: new (file: string | URL, options: Record<string, unknown>) => { prepare(sql: string): { all(...params: Param[]): Row[] }; close(): void } } | undefined {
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
      return readFile(file, (target) => new Promise((resolve, reject) => {
        // -readonly: never written; -json: one array of row objects (sqlite3 3.33+); no output for no rows.
        execFile(binary, ["-readonly", "-json", "-cmd", ".timeout 3000", target, text], { maxBuffer: 1024 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
          if (error) return reject(error); // its message ends with sqlite3's stderr
          const out = stdout.trim();
          if (out === "") return resolve([]);
          try {
            resolve(JSON.parse(out) as Row[]);
          } catch (e) {
            reject(e);
          }
        });
      }));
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
        const { Database, constants } = (await import(name)) as { Database: new (file: string, flags: number) => { query(sql: string): { all(...params: Param[]): Row[] }; close(): void }; constants: Record<string, number> };
        // Flags, not `{ readonly: true }`: Bun does not ask for URI names, and only some SQLite builds (macOS's) take them unasked.
        const flags = constants.SQLITE_OPEN_READONLY! | constants.SQLITE_OPEN_URI!;
        return nativeReader("bun", (target) => {
          const db = new Database(target, flags);
          return { all: (sql, params) => db.query(sql).all(...params), close: () => db.close() };
        });
      } catch {
        // not Bun after all
      }
    }
    const sqlite = nodeSqlite();
    if (sqlite?.DatabaseSync) {
      return nativeReader("node", (target) => {
        // A `file:` URL object, as Node documents it (and as Baton passes it).
        const db = new sqlite.DatabaseSync(target.startsWith("file:") ? new URL(target) : target, { readOnly: true });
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
