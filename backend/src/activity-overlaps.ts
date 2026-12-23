/**
 * Files two or more agents worked on in the same period (`vibe-atlas overlaps`, MCP
 * `agent_overlaps`).
 *
 * Across the folder's sessions in the last N days (30 by default), every file touched by at
 * least `minAgents` different agents (2 by default) is ranked by how many agents touched it,
 * then by how many sessions touched it. For each file it lists the agents, each agent's session
 * count and first/last touch time, the file's own first and last touch, and an `overlapping`
 * flag: true when two agents' sessions that touched the file ran at the same time or touched
 * within the same hour — a hint that the two agents may have collided on it.
 *
 * It reuses the session rows `listSessions` already builds for the digest (`paths: true`):
 * files edited in the folder plus files shell commands changed (from git). Privacy is the
 * sessions list's: file paths, agent names, counts and times only — never a prompt, a title, a
 * command line or a file's content. Paths go through `scrub`: a home folder is written `~` and
 * secrets are masked.
 */
import os from "node:os";
import path from "node:path";
import { intervalOf } from "./activity-timeline.ts";
import { scrub } from "./recap-export.ts";
import { AGENT_SHORT } from "./session-list.ts";
import type { SessionRow } from "./types.ts";

/** The period covered when `--days` is not given. */
export const DEFAULT_OVERLAPS_DAYS = 30;
/** The fewest agents a file needs when `--min-agents` is not given. */
export const DEFAULT_MIN_AGENTS = 2;
/** The lowest `--min-agents` accepted. */
export const MIN_AGENTS_LOW = 2;
/** The highest `--min-agents` accepted. */
export const MIN_AGENTS_HIGH = 10;
/** Two sessions that touched a file this close together count as colliding even without an overlap. */
export const SAME_HOUR_MS = 3_600_000;

export type OverlapAgentName = SessionRow["agent"];

/** One agent's work on a file: how many sessions, and when the first started and the last ended. */
export interface OverlapAgent {
  agent: OverlapAgentName;
  /** Sessions of this agent that touched the file (each session counts once). */
  sessions: number;
  /** Unix ms of the earliest session that touched it. */
  firstTouch: number;
  /** Unix ms of the end of the latest session that touched it. */
  lastTouch: number;
}

/** One file touched by at least `minAgents` different agents. */
export interface FileOverlap {
  /** Relative to the folder, scrubbed (home folder `~`, secrets masked). */
  path: string;
  /** The agents that touched it, alphabetically, with their session counts and touch times. */
  agents: OverlapAgent[];
  agentCount: number;
  /** Sessions (any agent) that touched the file. */
  touches: number;
  /** Unix ms of the earliest session that touched it. */
  firstTouch: number;
  /** Unix ms of the end of the latest session that touched it. */
  lastTouch: number;
  /**
   * True when two different agents' sessions that touched the file overlap in time, or touched
   * within the same hour of each other (a gap of at most {@link SAME_HOUR_MS} between them).
   */
  overlapping: boolean;
}

export interface ActivityOverlaps {
  root: string;
  /** The `--days` window (always set: the period the feature reports on). */
  windowDays: number;
  /** The `--min-agents` threshold used (2-10). */
  minAgents: number;
  /** Unix ms: start of the window. */
  from: number;
  /** Unix ms: end of the window. */
  to: number;
  /** Sessions in the period. */
  total: number;
  /** Files touched by at least `minAgents` agents, ranked by agents then touches. */
  files: FileOverlap[];
  fileCount: number;
  /** How many of `files` have `overlapping: true`. */
  overlappingCount: number;
  ms: number;
}

export interface OverlapsOptions {
  /** Only sessions that were running in the last N days (default {@link DEFAULT_OVERLAPS_DAYS}). */
  days?: number;
  /** Fewest different agents that must have touched a file (default {@link DEFAULT_MIN_AGENTS}, 2-10). */
  minAgents?: number;
  /** Unix ms "now" for the days window (tests). */
  now?: number;
  /** The home folder written `~` (default: this user's). */
  home?: string;
}

const DAY_MS = 86_400_000;

function checkMinAgents(value: number): number {
  if (!Number.isInteger(value) || value < MIN_AGENTS_LOW || value > MIN_AGENTS_HIGH) {
    throw new Error(`--min-agents needs a whole number from ${MIN_AGENTS_LOW} to ${MIN_AGENTS_HIGH}.`);
  }
  return value;
}

/**
 * Finds the files touched by at least `minAgents` different agents from session rows (from
 * `listSessions` with `paths: true`, or any order). Sessions are kept when their interval
 * intersects `[now - days, now]`, the same window as `digest` and `report`.
 */
export function buildOverlaps(root: string, rows: readonly SessionRow[], options: OverlapsOptions = {}): ActivityOverlaps {
  const t0 = performance.now();
  const days = options.days ?? DEFAULT_OVERLAPS_DAYS;
  const minAgents = checkMinAgents(options.minAgents ?? DEFAULT_MIN_AGENTS);
  const now = options.now ?? Date.now();
  const home = options.home ?? os.homedir();
  const cutoff = now - days * DAY_MS;

  const kept = rows
    .map((row) => ({ row, ...intervalOf(row) }))
    .filter(({ start, end }) => end >= cutoff && start <= now)
    .sort((a, b) => a.start - b.start || a.end - b.end || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0));

  interface Touched {
    row: SessionRow;
    start: number;
    end: number;
  }
  const byPath = new Map<string, Touched[]>();
  for (const { row, start, end } of kept) {
    for (const file of new Set(row.files ?? [])) {
      const list = byPath.get(file);
      if (list) list.push({ row, start, end });
      else byPath.set(file, [{ row, start, end }]);
    }
  }

  const files: FileOverlap[] = [];
  for (const [file, touched] of byPath) {
    const perAgent = new Map<OverlapAgentName, OverlapAgent>();
    let firstTouch = Infinity;
    let lastTouch = -Infinity;
    for (const t of touched) {
      let entry = perAgent.get(t.row.agent);
      if (!entry) {
        entry = { agent: t.row.agent, sessions: 0, firstTouch: t.start, lastTouch: t.end };
        perAgent.set(t.row.agent, entry);
      }
      entry.sessions++;
      if (t.start < entry.firstTouch) entry.firstTouch = t.start;
      if (t.end > entry.lastTouch) entry.lastTouch = t.end;
      if (t.start < firstTouch) firstTouch = t.start;
      if (t.end > lastTouch) lastTouch = t.end;
    }
    if (perAgent.size < minAgents) continue;

    // Overlapping: two sessions of different agents that touched the file intersect in time, or
    // sit within the same hour of each other (a gap of at most SAME_HOUR_MS).
    let overlapping = false;
    for (let i = 0; i < touched.length && !overlapping; i++) {
      const a = touched[i]!;
      for (let j = i + 1; j < touched.length; j++) {
        const b = touched[j]!;
        if (a.row.agent === b.row.agent) continue;
        if (a.start <= b.end + SAME_HOUR_MS && b.start <= a.end + SAME_HOUR_MS) {
          overlapping = true;
          break;
        }
      }
    }

    const agents = [...perAgent.values()].sort((a, b) => (a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0));
    files.push({
      path: scrub(file, home),
      agents,
      agentCount: agents.length,
      touches: touched.length,
      firstTouch,
      lastTouch,
      overlapping,
    });
  }

  files.sort((a, b) => b.agentCount - a.agentCount || b.touches - a.touches || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const overlappingCount = files.filter((f) => f.overlapping).length;

  return {
    root,
    windowDays: days,
    minAgents,
    from: cutoff,
    to: now,
    total: kept.length,
    files,
    fileCount: files.length,
    overlappingCount,
    ms: Math.round(performance.now() - t0),
  };
}

function localStamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The overlaps as a plain-text table and summary for a terminal. */
export function overlapsText(result: ActivityOverlaps, folderName = path.basename(result.root) || result.root): string {
  const plural = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
  const days = plural(result.windowDays, "day");
  if (result.files.length === 0) return `no file was touched by ${result.minAgents}+ agents in the last ${days}`;

  const out: string[] = [];
  out.push(`Files touched by ${result.minAgents}+ agents in ${folderName} in the last ${days}.`);
  out.push("");
  out.push(`${plural(result.fileCount, "file")} touched by ${result.minAgents}+ agents, ${result.overlappingCount} overlapping.`);
  out.push("");

  const header = ["#", "agents", "touches", "overlap", "first", "last", "path"];
  const cells = result.files.map((f, i) => [
    String(i + 1),
    String(f.agentCount),
    String(f.touches),
    f.overlapping ? "yes" : "no",
    localStamp(f.firstTouch),
    localStamp(f.lastTouch),
    f.path,
  ]);
  const widths = header.map((h, c) => Math.max(h.length, ...cells.map((row) => row[c]!.length)));
  const right = new Set([0, 1, 2]);
  const fmt = (row: string[]) =>
    row.map((cell, c) => (c === row.length - 1 ? cell : right.has(c) ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!))).join("  ").trimEnd();
  out.push(`  ${fmt(header)}`);
  for (const row of cells) out.push(`  ${fmt(row)}`);

  out.push("");
  out.push("Agents per file:");
  for (const f of result.files) {
    out.push(`  ${f.path}${f.overlapping ? "  [overlap]" : ""}`);
    for (const a of f.agents) {
      const name = AGENT_SHORT[a.agent] ?? a.agent;
      out.push(`    ${name}: ${plural(a.sessions, "session")}, ${localStamp(a.firstTouch)} – ${localStamp(a.lastTouch)}`);
    }
  }

  out.push("");
  out.push("Files touched = files edited in the folder plus files its shell commands changed (from git).");
  out.push("Overlapping = two agents' sessions that touched the file ran at the same time or within the same hour.");
  out.push(`Ranked by number of agents, then sessions that touched the file. Paths and counts only.`);
  return out.join("\n");
}
