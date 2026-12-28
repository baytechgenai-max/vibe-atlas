/**
 * `vibe-atlas import <file.json>`: reads a saved JSON export back into the object it was written
 * from — a session comparison (`compare-sessions --json`, `compare --json`) or an export document
 * (`export --json`, one session or the folder's activity overview) — checks its shape, and
 * renders it again as Markdown or one self-contained HTML page from that same object. Nothing is
 * re-read from the machine and nothing is re-planned: the page holds exactly what the JSON holds.
 *
 * A JSON export is what `--json` prints: the comparison `{ a, b, diff, overlaps? }` or the
 * document `{ kind: "session" | "overview", version: 1, ... }`. Anything else is refused with a
 * plain message naming the field that is wrong.
 */
import fs from "node:fs/promises";
import os from "node:os";
import { exportHtmlDoc, exportMarkdownDoc, type ExportDoc, type SessionExport, type OverviewExport } from "./export-doc.ts";
import { AGENT, scrub, STATUS_WORDS } from "./recap-export.ts";
import {
  compareHtml,
  compareMarkdown,
  type CompareDocOptions,
  type CompareResult,
  type SessionOverlaps,
  type SessionsComparison,
} from "./session-compare.ts";

/** What one saved JSON file turned out to be: a session comparison or an export document. */
export type ImportedDocument =
  | { kind: "comparison"; doc: CompareResult & { overlaps?: SessionOverlaps } }
  | { kind: "export"; doc: ExportDoc };

/** How an imported document is rendered (same options as the documents themselves). */
export interface ImportRenderOptions {
  /** Vibe Atlas version, for the footer. */
  version?: string;
  /** When the document was made (Unix ms; default now), for a comparison's footer date. */
  now?: number;
  /** The home folder to write as `~` (default: this user's). */
  home?: string;
}

/**
 * The most `import` reads from a saved export file (25 MB: far beyond any real export — a session
 * with thousands of files is well under one — and small enough that the parsed object, the
 * re-scrubbed copy and the page stay bounded in memory).
 */
export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
/** The most items one array of a saved export may hold (checked per array, every shape). */
export const MAX_IMPORT_ITEMS = 100_000;

/**
 * Reads a saved export file up to {@link MAX_IMPORT_BYTES} bytes. A bigger file is refused before
 * it is held in memory: the read stops one byte past the limit.
 */
export async function readAtlasExportFile(file: string): Promise<string> {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(MAX_IMPORT_BYTES + 1);
    let filled = 0;
    while (filled < buffer.length) {
      const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    if (filled > MAX_IMPORT_BYTES) throw new Error(`Import file is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB: import reads saved JSON exports up to ${MAX_IMPORT_BYTES / 1024 / 1024} MB.`);
    return buffer.toString("utf8", 0, filled);
  } finally {
    await handle.close();
  }
}

/** A field of the JSON that is not the shape an export of that kind has. */
class ShapeError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === "object" && value !== null && !Array.isArray(value);
/** Own properties only: `value in table` also finds inherited ones like `toString` or `__proto__`. */
const hasOwn = (table: object, key: string): boolean => Object.prototype.hasOwnProperty.call(table, key);

function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "string") return "a string";
  if (typeof value === "number") return "a number";
  if (typeof value === "boolean") return "a boolean";
  return typeof value === "undefined" ? "missing" : typeof value;
}

const join = (parent: string, key: string): string => (parent ? `${parent}.${key}` : key);

function failure(path: string, want: string, value: unknown): never {
  throw new ShapeError(`${path} must be ${want} (it is ${describeValue(value)}).`);
}

function objAt(o: Obj, key: string, parent: string): Obj {
  const value = o[key];
  if (!isObj(value)) failure(join(parent, key), "an object", value);
  return value;
}

function strAt(o: Obj, key: string, parent: string): string {
  const value = o[key];
  if (typeof value !== "string") failure(join(parent, key), "a string", value);
  return value;
}

/** The largest time a JavaScript Date can hold (ECMA-262): a bigger number is a finite number, but not a date. */
const TIME_MAX = 8.64e15;

function numAt(o: Obj, key: string, parent: string): number {
  const value = o[key];
  if (typeof value !== "number" || !Number.isFinite(value)) failure(join(parent, key), "a finite number", value);
  return value;
}

/** A Unix ms time: a finite number inside the range a Date can represent (the documents format every time as a date). */
function timeAt(o: Obj, key: string, parent: string): number {
  const value = numAt(o, key, parent);
  if (Math.abs(value) > TIME_MAX) failure(join(parent, key), "a time in Unix milliseconds a Date can hold (between -8.64e15 and 8.64e15)", value);
  return value;
}

function numOrNullAt(o: Obj, key: string, parent: string): number | null {
  const value = o[key];
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) failure(join(parent, key), "a number or null", value);
  return value;
}

function timeOrNullAt(o: Obj, key: string, parent: string): number | null {
  const value = numOrNullAt(o, key, parent);
  if (value !== null && Math.abs(value) > TIME_MAX) failure(join(parent, key), "a time in Unix milliseconds a Date can hold (between -8.64e15 and 8.64e15), or null", value);
  return value;
}

function boolAt(o: Obj, key: string, parent: string): boolean {
  const value = o[key];
  if (typeof value !== "boolean") failure(join(parent, key), "a boolean", value);
  return value;
}

const tooMany = (path: string, count: number): never => {
  throw new ShapeError(`${path} has ${count.toLocaleString("en-US")} items; the most is ${MAX_IMPORT_ITEMS.toLocaleString("en-US")}.`);
};

function listAt(o: Obj, key: string, parent: string): unknown[] {
  const value = o[key];
  if (!Array.isArray(value)) failure(join(parent, key), "an array", value);
  if (value.length > MAX_IMPORT_ITEMS) tooMany(join(parent, key), value.length);
  return value;
}

function strListAt(o: Obj, key: string, parent: string): string[] {
  const value = o[key];
  if (!Array.isArray(value)) failure(join(parent, key), "an array of strings", value);
  if (value.length > MAX_IMPORT_ITEMS) tooMany(join(parent, key), value.length);
  if (value.some((item) => typeof item !== "string")) failure(join(parent, key), "an array of strings", value);
  return value as string[];
}

/** One item of a list: an object, or a shape error naming where it is. */
function itemObj(item: unknown, path: string): Obj {
  if (!isObj(item)) failure(path, "an object", item);
  return item;
}

// ---------------------------------------------------------------------------------------------
// Session comparison (`compare-sessions --json`, `compare --json`): `{ a, b, diff, overlaps? }`

function checkSide(o: Obj, at: string): void {
  strAt(o, "id", at);
  checkAgentAt(o, "agent", at);
  strAt(o, "title", at);
  strAt(o, "folder", at);
  timeOrNullAt(o, "start", at);
  timeOrNullAt(o, "end", at);
  numOrNullAt(o, "prompts", at);
  strListAt(o, "edited", at);
  strListAt(o, "byCommands", at);
  if (o.byCommandsNote !== undefined) strAt(o, "byCommandsNote", at);
  numAt(o, "commands", at);
  strListAt(o, "commandList", at);
  listAt(o, "riskyCommands", at).forEach((item, i) => {
    const path = `${at}.riskyCommands[${i}]`;
    const risky = itemObj(item, path);
    strAt(risky, "command", path);
    strAt(risky, "reason", path);
  });
}

function checkSplit(o: Obj, at: string): void {
  strListAt(o, "onlyA", at);
  strListAt(o, "onlyB", at);
  strListAt(o, "both", at);
}

function checkComparison(o: Obj): void {
  checkSide(objAt(o, "a", ""), "a");
  checkSide(objAt(o, "b", ""), "b");
  const diff = objAt(o, "diff", "");
  checkSplit(objAt(diff, "files", "diff"), "diff.files");
  checkSplit(objAt(diff, "byCommands", "diff"), "diff.byCommands");
  checkSplit(objAt(diff, "commands", "diff"), "diff.commands");
  const prompts = objAt(diff, "prompts", "diff");
  numOrNullAt(prompts, "a", "diff.prompts");
  numOrNullAt(prompts, "b", "diff.prompts");
  numOrNullAt(prompts, "difference", "diff.prompts");
  for (const key of ["sameSession", "sameAgent", "sameFolder", "continuation", "identical"]) boolAt(diff, key, "diff");
  const later = diff.later;
  if (later !== null && later !== "a" && later !== "b") failure("diff.later", '"a", "b" or null', later);
  if (o.overlaps !== undefined) {
    const overlaps = objAt(o, "overlaps", "");
    strListAt(overlaps, "filesEdited", "overlaps");
    strListAt(overlaps, "filesByCommands", "overlaps");
    strListAt(overlaps, "commands", "overlaps");
    numOrNullAt(overlaps, "timeMs", "overlaps");
    timeOrNullAt(overlaps, "from", "overlaps");
    timeOrNullAt(overlaps, "to", "overlaps");
  }
}

// ---------------------------------------------------------------------------------------------
// Export documents (`export --json`): `{ kind: "session" | "overview", version: 1, ... }`

const EXPORT_VERSION = 1;

function checkFileRows(o: Obj, key: string, parent: string): void {
  listAt(o, key, parent).forEach((item, i) => {
    const path = `${join(parent, key)}[${i}]`;
    const row = itemObj(item, path);
    strAt(row, "path", path);
    numAt(row, "added", path);
    numAt(row, "removed", path);
    numAt(row, "edits", path);
    boolAt(row, "created", path);
    boolAt(row, "deleted", path);
    boolAt(row, "test", path);
    if (row.risk !== undefined) strAt(row, "risk", path);
  });
}

/** An agent id the export could have been made for (`allowGit` also takes "git"; `allowAuto` "auto"). */
function checkAgentAt(o: Obj, key: string, parent: string, opts: { allowGit?: boolean; allowAuto?: boolean } = {}): string {
  const value = strAt(o, key, parent);
  if (opts.allowAuto && value === "auto") return value;
  if (hasOwn(AGENT, value) && (opts.allowGit || value !== "git")) return value;
  failure(join(parent, key), opts.allowAuto ? 'a known agent, "git" or "auto"' : "a known agent", value);
}

function checkSessionDocument(o: Obj): void {
  timeAt(o, "generatedAt", "");
  checkAgentAt(o, "source", "", { allowGit: true });
  strAt(o, "folder", "");
  strAt(o, "title", "");
  strAt(o, "agentName", "");
  const session = objAt(o, "session", "");
  strAt(session, "id", "session");
  timeOrNullAt(session, "start", "session");
  timeOrNullAt(session, "end", "session");
  numOrNullAt(session, "durationMs", "session");
  for (const key of ["toolCalls", "subagents", "commands", "failedCommands", "failedEdits"]) numAt(session, key, "session");
  checkFileRows(o, "edited", "");
  checkFileRows(o, "byCommands", "");
  checkFileRows(o, "outside", "");
  const touched = objAt(o, "touched", "");
  numAt(touched, "added", "touched");
  numAt(touched, "removed", "touched");
  listAt(touched, "areas", "touched").forEach((item, i) => {
    const path = `touched.areas[${i}]`;
    const area = itemObj(item, path);
    strAt(area, "area", path);
    numAt(area, "files", path);
    numAt(area, "added", path);
    numAt(area, "removed", path);
  });
  const reads = objAt(touched, "reads", "touched");
  numAt(reads, "files", "touched.reads");
  numAt(reads, "searches", "touched.reads");
  numAt(reads, "outsideFiles", "touched.reads");
  listAt(reads, "areas", "touched.reads").forEach((item, i) => {
    const path = `touched.reads.areas[${i}]`;
    const area = itemObj(item, path);
    strAt(area, "area", path);
    numAt(area, "files", path);
  });
  listAt(o, "worthALook", "").forEach((item, i) => {
    const path = `worthALook[${i}]`;
    const flag = itemObj(item, path);
    const kind = strAt(flag, "kind", path);
    if (kind !== "file" && kind !== "command") failure(`${path}.kind`, '"file" or "command"', kind);
    if (flag.path !== null) strAt(flag, "path", path);
    strAt(flag, "reason", path);
    if (flag.count !== undefined) numAt(flag, "count", path);
  });
  const review = objAt(o, "review", "");
  numAt(review, "look", "review");
  numAt(review, "ok", "review");
  numAt(review, "unknown", "review");
  listAt(review, "items", "review").forEach((item, i) => {
    const path = `review.items[${i}]`;
    const entry = itemObj(item, path);
    const status = strAt(entry, "status", path);
    if (!hasOwn(STATUS_WORDS, status)) failure(`${path}.status`, "look, ok, unknown or note", status);
    strAt(entry, "label", path);
    strAt(entry, "detail", path);
    strListAt(entry, "files", path);
  });
  strListAt(o, "notes", "");
}

function checkOverviewDocument(o: Obj): void {
  timeAt(o, "generatedAt", "");
  strAt(o, "folder", "");
  checkAgentAt(o, "agent", "", { allowAuto: true });
  boolAt(o, "empty", "");
  const stats = objAt(o, "stats", "");
  numAt(stats, "total", "stats");
  listAt(stats, "agents", "stats").forEach((item, i) => {
    const path = `stats.agents[${i}]`;
    const row = itemObj(item, path);
    checkAgentAt(row, "agent", path);
    numAt(row, "sessions", path);
    numOrNullAt(row, "prompts", path);
    numAt(row, "filesChanged", path);
    numAt(row, "commands", path);
    numAt(row, "activeDays", path);
    timeAt(row, "firstActivity", path);
    timeAt(row, "lastActivity", path);
    numAt(row, "averageSessionLengthMs", path);
    numAt(row, "totalSessionMs", path);
  });
  const totals = objAt(stats, "totals", "stats");
  numAt(totals, "sessions", "stats.totals");
  numOrNullAt(totals, "prompts", "stats.totals");
  numAt(totals, "filesChanged", "stats.totals");
  numAt(totals, "commands", "stats.totals");
  numAt(totals, "activeDays", "stats.totals");
  timeOrNullAt(totals, "firstActivity", "stats.totals");
  timeOrNullAt(totals, "lastActivity", "stats.totals");
  numOrNullAt(totals, "averageSessionLengthMs", "stats.totals");
  numAt(totals, "totalSessionMs", "stats.totals");
  if (stats.busiestAgent !== null) checkAgentAt(stats, "busiestAgent", "stats");
  listAt(o, "sessions", "").forEach((item, i) => {
    const path = `sessions[${i}]`;
    const row = itemObj(item, path);
    numAt(row, "index", path);
    strAt(row, "id", path);
    checkAgentAt(row, "agent", path);
    strAt(row, "agentName", path);
    timeAt(row, "start", path);
    timeAt(row, "end", path);
    numAt(row, "durationMs", path);
    numAt(row, "toolCalls", path);
    numAt(row, "edited", path);
    numAt(row, "created", path);
    numOrNullAt(row, "byCommands", path);
    numAt(row, "commands", path);
    numAt(row, "flags", path);
    strListAt(row, "areas", path);
  });
  listAt(o, "files", "").forEach((item, i) => {
    const path = `files[${i}]`;
    const row = itemObj(item, path);
    strAt(row, "path", path);
    numAt(row, "sessions", path);
    numAt(row, "edits", path);
    numAt(row, "added", path);
    numAt(row, "removed", path);
    boolAt(row, "created", path);
    boolAt(row, "deleted", path);
    boolAt(row, "test", path);
    if (row.risk !== undefined) strAt(row, "risk", path);
  });
  listAt(o, "hotspots", "").forEach((item, i) => {
    const path = `hotspots[${i}]`;
    const row = itemObj(item, path);
    strAt(row, "path", path);
    numAt(row, "lines", path);
    numAt(row, "churn", path);
    numAt(row, "score", path);
    strAt(row, "language", path);
  });
  const codebase = objAt(o, "codebase", "");
  numAt(codebase, "files", "codebase");
  numAt(codebase, "lines", "codebase");
  numAt(codebase, "dirty", "codebase");
  boolAt(codebase, "isRepo", "codebase");
  numAt(codebase, "churnDays", "codebase");
}

// ---------------------------------------------------------------------------------------------

/**
 * Reads the text of a saved JSON file back into the object an export wrote: a session comparison
 * (`{ a, b, diff, overlaps? }`) or an export document (`{ kind: "session" | "overview", version: 1 }`),
 * checked field by field. Throws a plain Error when the text is not JSON, is not an object, or is
 * not one of those shapes (naming the field that is wrong); returns the parsed object unchanged
 * when it is, so writing it back out as JSON gives the same object.
 */
export function parseAtlasExport(text: string): ImportedDocument {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).replace(/^JSON\.parse:\s*/, "").replace(/\.+$/, "");
    throw new Error(`Not valid JSON: ${message}.`);
  }
  if (!isObj(value)) throw new Error(`A Vibe Atlas JSON export is a JSON object (this is ${describeValue(value)}).`);
  let result: ImportedDocument;
  if (value.kind !== undefined) {
    if (value.kind !== "session" && value.kind !== "overview") {
      throw new Error(`Not a Vibe Atlas export document: kind must be "session" or "overview" (it is ${typeof value.kind === "string" ? JSON.stringify(value.kind) : describeValue(value.kind)}).`);
    }
    if (value.version !== EXPORT_VERSION) {
      throw new Error(`Unsupported export document version ${JSON.stringify(value.version)}: this version of Vibe Atlas reads version ${EXPORT_VERSION}.`);
    }
    try {
      if (value.kind === "session") checkSessionDocument(value);
      else checkOverviewDocument(value);
    } catch (error) {
      if (error instanceof ShapeError) throw new Error(`Not a valid export document: ${error.message}`);
      throw error;
    }
    result = { kind: "export", doc: value as unknown as ExportDoc };
  } else if ("a" in value || "b" in value || "diff" in value || "overlaps" in value) {
    try {
      checkComparison(value);
    } catch (error) {
      if (error instanceof ShapeError) throw new Error(`Not a valid session comparison: ${error.message}`);
      throw error;
    }
    result = { kind: "comparison", doc: value as unknown as CompareResult & { overlaps?: SessionOverlaps } };
  } else {
    throw new Error(
      "Not a Vibe Atlas JSON export this command can read: expected a session comparison (vibe-atlas compare-sessions <A> <B> --json, or compare --json) or an export document (vibe-atlas export --json).",
    );
  }
  return result;
}

/** What the imported document is, in words, for the `Wrote ...` line: "the session comparison", "the session export document" or "the folder activity overview". */
export function importWhat(imported: ImportedDocument): string {
  if (imported.kind === "comparison") return "the session comparison";
  return imported.doc.kind === "session" ? "the session export document" : "the folder activity overview";
}

/** The type name of an imported document's JSON ("a session comparison", "a session export" or "a folder overview"). */
export function importKind(imported: ImportedDocument): "session-comparison" | "session-export" | "folder-overview" {
  if (imported.kind === "comparison") return "session-comparison";
  return imported.doc.kind === "session" ? "session-export" : "folder-overview";
}

/**
 * The same export document with every string scrubbed again: the home folder written `~` and
 * secret-looking tokens masked. `export` scrubs at build time; a document that was edited or
 * written by hand and then imported still must not leak a path or a secret into the page it
 * renders (the footer promises as much). Genuine exports are already scrubbed, and scrubbing is
 * idempotent, so `import` renders exactly what `export --html` / `--md` writes.
 */
function scrubbedExportDoc(doc: ExportDoc, home: string): ExportDoc {
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return scrub(value, home);
    if (Array.isArray(value)) return value.map(walk);
    // `Object.fromEntries` defines own properties (also a `__proto__` key from the JSON) instead
    // of assigning through the prototype setter.
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Obj).map(([key, inner]) => [key, walk(inner)]));
    return value;
  };
  return walk(doc) as ExportDoc;
}

/** The imported document as Markdown: a comparison re-rendered by `compareMarkdown`, an export document by `exportMarkdownDoc`. */
export function importMarkdown(imported: ImportedDocument, options: ImportRenderOptions = {}): string {
  try {
    if (imported.kind === "comparison") return compareMarkdown(imported.doc as CompareResult | SessionsComparison, options as CompareDocOptions);
    return exportMarkdownDoc(scrubbedExportDoc(imported.doc, options.home ?? os.homedir()), { version: options.version });
  } catch (error) {
    // A field passed the shape check but a renderer cannot format it (defence in depth: the
    // checks above cover each field the documents read). A plain sentence, never a TypeError.
    throw new Error(`Cannot render the imported document as Markdown: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The imported document as one self-contained HTML page: re-rendered by `compareHtml` / `exportHtmlDoc` from the same object. */
export function importHtml(imported: ImportedDocument, options: ImportRenderOptions = {}): string {
  try {
    if (imported.kind === "comparison") return compareHtml(imported.doc as CompareResult | SessionsComparison, options as CompareDocOptions);
    return exportHtmlDoc(scrubbedExportDoc(imported.doc, options.home ?? os.homedir()), { version: options.version });
  } catch (error) {
    throw new Error(`Cannot render the imported document as HTML: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// Type-only re-exports so callers (and tests) can name the export document shapes from here too.
export type { ExportDoc, OverviewExport, SessionExport };
