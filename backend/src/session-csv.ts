/**
 * `vibe-atlas sessions --csv`: the sessions table as CSV (RFC 4180), for a spreadsheet or a
 * script: one header row and one record per session, newest first — the same rows `sessions`
 * prints and `--json` returns, so `--limit`, `--all`, `--agent` and the folder argument apply.
 *
 * Columns: `id`, `agent` (its id, such as `claude-code`), `title` (the agent's own or made from
 * the edits, masked and cut to 60 characters as in the table, the home folder written `~`),
 * `started` and `ended` (ISO 8601, UTC; with no recorded start the transcript's last write is
 * used, and an end never precedes the start), `prompts` (how many the person typed, where the
 * agent's reader counts them; empty otherwise), `files` (files edited in the folder plus files
 * its shell commands changed, from git — the "files changed" of the timeline and stats) and
 * `commands` (shell commands run). Never a prompt, a command line or a file's content.
 *
 * RFC 4180: comma-separated, CRLF after every record (the header included), a field quoted when
 * it holds a comma, a double quote, CR or LF, and a double quote inside a quoted field written
 * twice. With no sessions the output is the header row alone, so it always parses as CSV.
 */
import os from "node:os";
import { intervalOf } from "./activity-timeline.ts";
import { scrub } from "./recap-export.ts";
import type { SessionList } from "./session-list.ts";

/** The CSV header row, in column order. */
export const SESSIONS_CSV_HEADER = ["id", "agent", "title", "started", "ended", "prompts", "files", "commands"] as const;

/**
 * A text field a spreadsheet would read as a formula (`=`, `+`, `-`, `@`, a tab or a CR first: a
 * session title is the agent's own words) gets a leading `'`, which Excel, LibreOffice Calc and
 * Google Sheets show as text and never evaluate. Numbers (counts, ids passed as numbers) and
 * ordinary text are untouched.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
function guardFormula(value: string | number): string {
  const text = String(value);
  return typeof value === "string" && FORMULA_START.test(text) ? `'${text}` : text;
}

/** One field per RFC 4180: a formula-like text field prefixed with `'`, then quoted when it holds a comma, a double quote, CR or LF; quotes doubled. */
export function csvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = guardFormula(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** One CSV record: the fields, comma-separated, without the line ending. */
export function csvRecord(fields: readonly (string | number | null | undefined)[]): string {
  return fields.map(csvField).join(",");
}

/** ISO 8601 in UTC, to the second (`2026-12-17T10:00:00Z`). */
function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export interface SessionsCsvOptions {
  /** The home folder to write as `~` (default: this user's). */
  home?: string;
}

/** The sessions list as RFC 4180 CSV: a header row, then one record per row, each ending in CRLF. */
export function sessionsCsv(list: SessionList, options: SessionsCsvOptions = {}): string {
  const home = options.home ?? os.homedir();
  const lines = [csvRecord(SESSIONS_CSV_HEADER)];
  for (const row of list.rows) {
    const { start, end } = intervalOf(row);
    lines.push(
      csvRecord([
        scrub(row.id, home),
        row.agent,
        scrub(row.title, home),
        iso(start),
        iso(end),
        row.prompts ?? null,
        row.edited + (row.byCommands ?? 0),
        row.commands,
      ]),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
