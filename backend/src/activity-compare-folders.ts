/**
 * Two folders' agent activity side by side (`vibe-atlas compare-folders <A> <B>`, MCP
 * `compare_folders`).
 *
 * Over the last N days (30 by default), each folder is summed with the same builders as `stats`
 * and `files`: sessions, prompts, files edited, commands, active days and the agents seen (with
 * session counts). The comparison then shows the differences (A minus B, and which folder is
 * larger for each metric) and the files edited in both folders (the shared files, with how many
 * sessions in each folder edited them).
 *
 * It reuses the existing session scan (`listSessions` with `promptCounts: true, fileEdits: true`)
 * and `buildStats`: no new queries. Privacy is the sessions list's: counts, agent names and file
 * paths only — never a prompt, a title, a command line or a file's content. Paths and folder
 * names go through `scrub`: the home folder is written `~` and secrets are masked.
 */
import os from "node:os";
import path from "node:path";
import { intervalOf } from "./activity-timeline.ts";
import { buildStats } from "./activity-stats.ts";
import { scrub } from "./recap-export.ts";
import { AGENT_SHORT } from "./session-list.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

/** The period covered when `--days` is not given. */
export const DEFAULT_COMPARE_FOLDERS_DAYS = 30;

/** Which folder is larger for a metric: "a", "b", or null when equal or unknown. */
export type LargerSide = "a" | "b" | null;

/** One agent's session count in a folder. */
export interface FolderAgentCount {
  agent: Agent;
  /** Sessions this agent recorded in the folder in the period. */
  sessions: number;
}

/** One folder's activity totals for the period. */
export interface FolderTotals {
  /** The folder, scrubbed (home folder written `~`, secrets masked). */
  folder: string;
  sessions: number;
  /** Prompts typed by the person, summed where the reader counts them; null when none does. */
  prompts: number | null;
  /** Distinct files the agents' edit tools changed in the folder (not files changed only by shell commands). */
  filesEdited: number;
  commands: number;
  /** Distinct local calendar days sessions started on. */
  activeDays: number;
  /** Agents with sessions, busiest first (same order as `stats`). */
  agents: FolderAgentCount[];
}

/** A minus B for each metric, and which folder is larger. */
export interface CompareFoldersDelta {
  sessions: number;
  /** Null when either folder has no reader that counts prompts. */
  prompts: number | null;
  filesEdited: number;
  commands: number;
  activeDays: number;
  larger: {
    sessions: LargerSide;
    prompts: LargerSide;
    filesEdited: LargerSide;
    commands: LargerSide;
    activeDays: LargerSide;
  };
}

/** A file edited in both folders. */
export interface SharedFile {
  /** Relative to each folder, scrubbed. */
  path: string;
  /** Sessions in A that edited it. */
  sessionsA: number;
  /** Sessions in B that edited it. */
  sessionsB: number;
}

export interface FolderComparison {
  a: FolderTotals;
  b: FolderTotals;
  delta: CompareFoldersDelta;
  /** Files edited in both folders, most sessions across the two first (ties: path). */
  sharedFiles: SharedFile[];
  /** The `--days` window (always set: the period the feature reports on). */
  windowDays: number;
  /** Unix ms: start of the window. */
  from: number;
  /** Unix ms: end of the window. */
  to: number;
}

export interface FolderInput {
  /** The folder's resolved path. */
  root: string;
  /** Its session rows (from `listSessions` with `promptCounts: true, fileEdits: true`). */
  rows: readonly SessionRow[];
}

export interface CompareFoldersOptions {
  /** Only sessions that were running in the last N days (default {@link DEFAULT_COMPARE_FOLDERS_DAYS}). */
  days?: number;
  /** Unix ms "now" for the days window (tests). */
  now?: number;
  /** The home folder written `~` (default: this user's). */
  home?: string;
}

const DAY_MS = 86_400_000;

/** Forward slashes and no leading `./`, so `src/a.ts` and `./src\a.ts` are the same file. */
function normalizePath(file: string): string {
  return file.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** Expands a leading `~/` or `~\` (or `~`) to the home folder; either slash splits it, on any host. */
export function expandFolderInput(input: string, home: string): string {
  if (input === "~") return home;
  if (input.startsWith("~/") || input.startsWith("~\\")) return path.join(home, ...input.slice(2).split(/[/\\]+/).filter(Boolean));
  return input;
}

/** Files edited in the window (same session window as `buildStats`: interval intersects `[cutoff, now]`) → sessions that edited each. */
function editedInWindow(rows: readonly SessionRow[], cutoff: number, now: number): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const { start, end } = intervalOf(row);
    if (!(end >= cutoff && start <= now)) continue;
    const seen = new Set<string>();
    for (const f of row.fileEdits ?? []) {
      const key = normalizePath(f.path);
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

function sideOf(input: FolderInput, cutoff: number, now: number, days: number, home: string): { totals: FolderTotals; edited: Map<string, number> } {
  const stats = buildStats(input.root, input.rows, { agent: "auto", days, now });
  const edited = editedInWindow(input.rows, cutoff, now);
  const totals: FolderTotals = {
    folder: scrub(input.root, home),
    sessions: stats.totals.sessions,
    prompts: stats.totals.prompts,
    filesEdited: edited.size,
    commands: stats.totals.commands,
    activeDays: stats.totals.activeDays,
    agents: stats.agents.map((a) => ({ agent: a.agent, sessions: a.sessions })),
  };
  return { totals, edited };
}

function largerOf(a: number, b: number): LargerSide {
  return a > b ? "a" : b > a ? "b" : null;
}

/**
 * Compares two folders' session rows over the last `days` days (default 30): each folder's
 * sessions, prompts, files edited, commands, active days and agents, the A - B delta and which
 * folder is larger, and the files edited in both folders. A folder with no sessions in the
 * period is reported as zeros, not an error.
 */
export function buildCompareFolders(a: FolderInput, b: FolderInput, options: CompareFoldersOptions = {}): FolderComparison {
  const days = options.days ?? DEFAULT_COMPARE_FOLDERS_DAYS;
  const now = options.now ?? Date.now();
  const home = options.home ?? os.homedir();
  const cutoff = now - days * DAY_MS;

  const left = sideOf(a, cutoff, now, days, home);
  const right = sideOf(b, cutoff, now, days, home);

  const promptsDelta = left.totals.prompts !== null && right.totals.prompts !== null ? left.totals.prompts - right.totals.prompts : null;
  const delta: CompareFoldersDelta = {
    sessions: left.totals.sessions - right.totals.sessions,
    prompts: promptsDelta,
    filesEdited: left.totals.filesEdited - right.totals.filesEdited,
    commands: left.totals.commands - right.totals.commands,
    activeDays: left.totals.activeDays - right.totals.activeDays,
    larger: {
      sessions: largerOf(left.totals.sessions, right.totals.sessions),
      prompts: promptsDelta === null ? null : largerOf(left.totals.prompts!, right.totals.prompts!),
      filesEdited: largerOf(left.totals.filesEdited, right.totals.filesEdited),
      commands: largerOf(left.totals.commands, right.totals.commands),
      activeDays: largerOf(left.totals.activeDays, right.totals.activeDays),
    },
  };

  const sharedFiles: SharedFile[] = [];
  for (const [file, sessionsA] of left.edited) {
    const sessionsB = right.edited.get(file);
    if (sessionsB === undefined) continue;
    sharedFiles.push({ path: scrub(file, home), sessionsA, sessionsB });
  }
  sharedFiles.sort((x, y) => y.sessionsA + y.sessionsB - (x.sessionsA + x.sessionsB) || (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));

  return { a: left.totals, b: right.totals, delta, sharedFiles, windowDays: days, from: cutoff, to: now };
}

function count(n: number): string {
  return n.toLocaleString("en-US");
}

function signed(n: number): string {
  return n > 0 ? `+${count(n)}` : n < 0 ? `-${count(-n)}` : "0";
}

function largerLabel(side: LargerSide): string {
  return side === "a" ? "A" : side === "b" ? "B" : "-";
}

function agentList(agents: readonly FolderAgentCount[]): string {
  if (agents.length === 0) return "none";
  return agents.map((g) => `${AGENT_SHORT[g.agent] ?? g.agent} ${count(g.sessions)}`).join(", ");
}

/** The comparison as a plain-text aligned table for a terminal, with agents and shared files. */
export function compareFoldersText(result: FolderComparison): string {
  const { a, b, delta, sharedFiles } = result;
  const plural = (n: number, word: string): string => `${count(n)} ${word}${n === 1 ? "" : "s"}`;
  const days = plural(result.windowDays, "day");
  const out: string[] = [];

  out.push(`Comparing A and B in the last ${days}.`);
  out.push(`  A  ${a.folder}`);
  out.push(`  B  ${b.folder}`);
  out.push("");

  const header = ["metric", "A", "B", "delta", "larger"];
  const promptCell = (p: number | null): string => (p === null ? "-" : count(p));
  const rows = [
    ["sessions", count(a.sessions), count(b.sessions), signed(delta.sessions), largerLabel(delta.larger.sessions)],
    ["prompts", promptCell(a.prompts), promptCell(b.prompts), delta.prompts === null ? "-" : signed(delta.prompts), largerLabel(delta.larger.prompts)],
    ["files edited", count(a.filesEdited), count(b.filesEdited), signed(delta.filesEdited), largerLabel(delta.larger.filesEdited)],
    ["commands", count(a.commands), count(b.commands), signed(delta.commands), largerLabel(delta.larger.commands)],
    ["active days", count(a.activeDays), count(b.activeDays), signed(delta.activeDays), largerLabel(delta.larger.activeDays)],
  ];
  const widths = header.map((h, c) => Math.max(h.length, ...rows.map((row) => row[c]!.length)));
  const right = new Set([1, 2, 3]);
  const fmt = (row: string[]) =>
    row.map((cell, c) => (c === row.length - 1 ? cell : right.has(c) ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!))).join("  ").trimEnd();
  out.push(`  ${fmt(header)}`);
  for (const row of rows) out.push(`  ${fmt(row)}`);

  out.push("");
  out.push("Agents seen");
  out.push(`  A  ${agentList(a.agents)}`);
  out.push(`  B  ${agentList(b.agents)}`);

  out.push("");
  out.push(`Shared files (edited in both folders): ${count(sharedFiles.length)}`);
  if (sharedFiles.length === 0) {
    out.push("  none");
  } else {
    const fileHeader = ["sessions A", "sessions B", "path"];
    const fileCells = sharedFiles.map((f) => [count(f.sessionsA), count(f.sessionsB), f.path]);
    const fileWidths = fileHeader.map((h, c) => Math.max(h.length, ...fileCells.map((row) => row[c]!.length)));
    const fileFmt = (row: string[]) =>
      row.map((cell, c) => (c === 2 ? cell : cell.padStart(fileWidths[c]!))).join("  ").trimEnd();
    out.push(`  ${fileFmt(fileHeader)}`);
    for (const row of fileCells) out.push(`  ${fileFmt(row)}`);
  }

  out.push("");
  out.push("Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).");
  out.push("Deltas are A - B; larger names the folder with more, \"-\" when equal or not counted. Counts and file paths only; the home folder is written ~.");
  return out.join("\n");
}
