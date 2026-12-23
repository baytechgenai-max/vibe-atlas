/**
 * The files agents edited most in a folder (`vibe-atlas files`).
 *
 * Across the folder's sessions (all agents, or one with `--agent`, or only sessions running in
 * the last N days with `--days`), it ranks the files edited in the folder by how many times edit
 * tools changed them, and how many sessions touched each; ties go to the most recently edited
 * file. Files changed only by shell commands are not counted: the counts are the edits a recap
 * keeps.
 *
 * Privacy is the sessions list's: file paths and counts only (plus the last edit time), never a
 * prompt, a command line or a title. Paths go through `scrub`: a home folder is written `~` and
 * secrets are masked, as in the export.
 */
import os from "node:os";
import path from "node:path";
import { intervalOf } from "./activity-timeline.ts";
import { scrub } from "./recap-export.ts";
import { AGENT_SHORT } from "./session-list.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

/** How many files are listed when `--limit` is not given. */
export const DEFAULT_FILE_LIMIT = 20;

/** One file edited across the sessions shown. */
export interface FileActivity {
  /** Relative to the folder, scrubbed (home folder `~`, secrets masked). */
  path: string;
  /** Edit tool calls that touched it, summed across the sessions shown. */
  edits: number;
  /** Sessions that edited it (each session counts once per file). */
  sessions: number;
  added: number;
  removed: number;
  /** New in some session. */
  created: boolean;
  /** Deleted by an edit in some session. */
  deleted: boolean;
  test: boolean;
  /** Unix ms of the latest edit to it (the session's end when the edit time is unknown). */
  lastEdited: number;
}

export interface ActivityFiles {
  root: string;
  /** The agent filter used (`auto`: every agent). */
  agent: Agent | "auto";
  /** The `--days` window, or null for all time. */
  windowDays: number | null;
  /** Sessions counted. */
  total: number;
  /** Files edited, most edits first (ties: most recently edited first, then path), at most `limit`. */
  files: FileActivity[];
  /** Files edited before the limit was applied. */
  fileCount: number;
  limit: number;
  ms: number;
}

export interface FilesOptions {
  agent?: Agent | "auto";
  /** Only sessions that were running in the last N days. */
  days?: number;
  /** Unix ms "now" for the days window (tests). */
  now?: number;
  /** Most files listed (default {@link DEFAULT_FILE_LIMIT}). */
  limit?: number;
  /** The home folder written `~` (default: this user's). */
  home?: string;
}

const DAY_MS = 86_400_000;

/**
 * Ranks the files edited across session rows (from `listSessions` with `fileEdits: true`, or any
 * order). Sessions are kept when they were running inside the last `days` days (the same window
 * as `stats` and `digest`: their interval intersects `[now - days, now]`) and match `agent`.
 */
export function buildFiles(root: string, rows: readonly SessionRow[], options: FilesOptions = {}): ActivityFiles {
  const t0 = performance.now();
  const agent = options.agent ?? "auto";
  const days = options.days ?? null;
  const now = options.now ?? Date.now();
  const limit = Math.max(0, options.limit ?? DEFAULT_FILE_LIMIT);
  const home = options.home ?? os.homedir();
  const cutoff = days !== null ? now - days * DAY_MS : undefined;

  const byPath = new Map<string, FileActivity>();
  let sessions = 0;
  for (const row of rows) {
    if (agent !== "auto" && row.agent !== agent) continue;
    const { start, end } = intervalOf(row);
    if (cutoff !== undefined && !(end >= cutoff && start <= now)) continue;
    sessions++;
    const seen = new Set<string>();
    for (const f of row.fileEdits ?? []) {
      let entry = byPath.get(f.path);
      if (!entry) {
        entry = { path: f.path, edits: 0, sessions: 0, added: 0, removed: 0, created: false, deleted: false, test: false, lastEdited: 0 };
        byPath.set(f.path, entry);
      }
      if (!seen.has(f.path)) {
        entry.sessions++;
        seen.add(f.path);
      }
      entry.edits += f.edits;
      entry.added += f.added;
      entry.removed += f.removed;
      entry.created ||= f.created;
      entry.deleted ||= f.deleted;
      entry.test ||= f.test;
      const at = f.at ?? end;
      if (at > entry.lastEdited) entry.lastEdited = at;
    }
  }

  const ranked = [...byPath.values()]
    .sort((a, b) => b.edits - a.edits || b.lastEdited - a.lastEdited || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => ({ ...f, path: scrub(f.path, home) }));

  return {
    root,
    agent,
    windowDays: days,
    total: sessions,
    files: ranked.slice(0, limit),
    fileCount: ranked.length,
    limit,
    ms: Math.round(performance.now() - t0),
  };
}

/** The ranking as a numbered table for a terminal. */
export function filesText(ranking: ActivityFiles, folderName = path.basename(ranking.root) || ranking.root): string {
  const plural = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
  const who = ranking.agent === "auto" ? "" : ` for ${AGENT_SHORT[ranking.agent] ?? ranking.agent}`;
  const scope = ranking.windowDays !== null ? ` in the last ${plural(ranking.windowDays, "day")}` : "";
  if (ranking.total === 0) return `No agent sessions found for ${folderName}${who}${scope}.`;
  if (ranking.fileCount === 0) return `No files edited in ${folderName}${who}${scope} (${plural(ranking.total, "session")}).`;

  const out: string[] = [];
  out.push(`Files edited most in ${folderName}${who}${scope}: ${plural(ranking.fileCount, "file")} across ${plural(ranking.total, "session")}.`);
  out.push("");
  const header = ["#", "edits", "sessions", "path"];
  const cells = ranking.files.map((f, i) => [String(i + 1), f.edits.toLocaleString("en-US"), f.sessions.toLocaleString("en-US"), f.path]);
  const widths = header.map((h, c) => Math.max(h.length, ...cells.map((row) => row[c]!.length)));
  const right = new Set([0, 1, 2]);
  const fmt = (row: string[]) =>
    row.map((cell, c) => (c === row.length - 1 ? cell : right.has(c) ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!))).join("  ").trimEnd();
  out.push(`  ${fmt(header)}`);
  for (const row of cells) out.push(`  ${fmt(row)}`);
  out.push("");
  const more = ranking.fileCount - ranking.files.length;
  if (more > 0) out.push(`${plural(more, "more file")} not shown (--limit <n>).`);
  out.push("Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).");
  out.push("Ranked by edits; ties: most recently edited first. Paths and counts only.");
  return out.join("\n");
}
