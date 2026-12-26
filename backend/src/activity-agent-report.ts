/**
 * One agent's habits in a folder (`vibe-atlas agent-report <agent>`).
 *
 * Over all time, or the last N days with `--days`, one agent's sessions are summed with the same
 * builders as `stats` and `commands`: sessions, active days, prompts, files edited (distinct) and
 * the files it edited most, top shell commands grouped by program with one masked example, the
 * risky commands it ran (grouped by command and reason, masked), and its first and last activity.
 *
 * It reuses the existing session scan (`listSessions` with prompt counts, edited files,
 * command lines and risky commands) and `buildStats` / `buildCommands`: no new queries. Privacy is
 * the sessions list's: counts, times, labels, file paths and masked command lines only — never a
 * prompt text, a title or a file's content. Paths go through `scrub` (home written `~`); command
 * lines are masked the way `commands` masks its examples.
 */
import os from "node:os";
import { buildCommands, type CommandActivity } from "./activity-commands.ts";
import { buildStats } from "./activity-stats.ts";
import { intervalOf } from "./activity-timeline.ts";
import { scrub } from "./recap-export.ts";
import { AGENT_LABELS } from "./sessions.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

/** How many rows each of the top lists holds when `--limit` is not given. */
export const DEFAULT_AGENT_REPORT_LIMIT = 10;
/** Most rows each of the top lists can hold. */
export const MAX_AGENT_REPORT_LIMIT = 100;

/** One file the agent edited in the period. */
export interface AgentReportFile {
  /** Relative to the folder, scrubbed (home folder `~`, secrets masked). */
  path: string;
  /** Sessions of this agent that edited it. */
  sessions: number;
  /** Edit tool calls that touched it, summed. */
  edits: number;
}

/** One risky command the agent ran, grouped by command line and reason. */
export interface AgentRiskyCommand {
  /** The command line, masked (secrets masked, home folder `~`) and cut to 90 characters, showing the risky part. */
  command: string;
  /** Why it deserves a second look (a recap's reason, e.g. "force push"). */
  reason: string;
  /** How many times it ran (each recorded run counts once). */
  count: number;
  /** Sessions that ran it (each session counts once per command and reason). */
  sessions: number;
}

/** One agent's habits in a folder. */
export interface AgentReport {
  root: string;
  agent: Agent;
  label: string;
  /** The `--days` window, or null for all time. */
  windowDays: number | null;
  /** Unix ms: start of the window, or null for all time. */
  from: number | null;
  /** Unix ms: end of the window. */
  to: number;
  sessions: number;
  /** Distinct local calendar days the agent's sessions started on. */
  activeDays: number;
  /** Prompts typed by the person, summed where the agent's reader counts them; null when it does not. */
  prompts: number | null;
  /** Distinct files the agent's edit tools changed in the folder (not files changed only by shell commands). */
  filesEdited: number;
  /** Recorded shell commands the agent ran (the total the command ranking counts, before `--limit`). */
  commands: number;
  /** Unix ms: earliest session start in the period; null with no sessions. */
  firstActivity: number | null;
  /** Unix ms: latest session end in the period; null with no sessions. */
  lastActivity: number | null;
  /** The per-list cap used (1-100). */
  limit: number;
  /** The files the agent edited most, by sessions then edits (up to `limit`). */
  topFiles: AgentReportFile[];
  /** The programs the agent ran most, by count then name (up to `limit`). */
  topCommands: CommandActivity[];
  /** The risky commands the agent ran, by count then sessions (up to `limit`). */
  riskyCommands: AgentRiskyCommand[];
  /** Distinct risky commands found in the period (before `limit`). */
  riskyTotal: number;
  ms: number;
}

export interface AgentReportOptions {
  /** Only sessions that were running in the last N days (default: all time). */
  days?: number | null;
  /** Unix ms "now" for the days window (tests). */
  now?: number;
  /** Most rows each of the top lists holds (1-100, default {@link DEFAULT_AGENT_REPORT_LIMIT}). */
  limit?: number;
  /** The home folder written `~` (default: this user's). */
  home?: string;
}

const DAY_MS = 86_400_000;

/** Forward slashes and no leading `./`, so `src/a.ts` and `./src\a.ts` are the same file. */
function normalizePath(file: string): string {
  return file.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** Same session window as `buildStats` and `buildCommands`: the session's interval intersects `[cutoff, now]`. */
function inWindow(row: SessionRow, cutoff: number | undefined, now: number): boolean {
  if (cutoff === undefined) return true;
  const { start, end } = intervalOf(row);
  return end >= cutoff && start <= now;
}

interface FileAcc {
  sessions: number;
  edits: number;
}

interface RiskyAcc {
  command: string;
  reason: string;
  count: number;
  sessions: number;
}

/**
 * Builds one agent's habits from the folder's session rows (from `listSessions` with
 * `promptCounts: true, fileEdits: true, commandLines: true, riskyCommands: true`, or any order).
 * Sessions are kept when they match `agent` and were running inside the window (all time unless
 * `days` is given). An agent with no sessions in the period is reported as zeros, not an error.
 */
export function buildAgentReport(root: string, rows: readonly SessionRow[], agent: Agent, options: AgentReportOptions = {}): AgentReport {
  const t0 = performance.now();
  const days = options.days ?? null;
  const now = options.now ?? Date.now();
  const home = options.home ?? os.homedir();
  const limit = Math.min(MAX_AGENT_REPORT_LIMIT, Math.max(1, Math.floor(options.limit ?? DEFAULT_AGENT_REPORT_LIMIT)));
  const cutoff = days !== null ? now - days * DAY_MS : undefined;

  // Sessions, prompts, active days and first/last activity come from `buildStats`, so the numbers
  // agree with `stats` and `compare-agents`.
  const stats = buildStats(root, rows, { agent, ...(days !== null ? { days } : {}), now });

  const files = new Map<string, FileAcc>();
  const risky = new Map<string, RiskyAcc>();
  for (const row of rows) {
    if (row.agent !== agent || !inWindow(row, cutoff, now)) continue;
    const editedHere = new Set<string>();
    for (const edit of row.fileEdits ?? []) {
      const key = normalizePath(edit.path);
      let acc = files.get(key);
      if (!acc) {
        acc = { sessions: 0, edits: 0 };
        files.set(key, acc);
      }
      acc.edits += edit.edits;
      if (!editedHere.has(key)) {
        editedHere.add(key);
        acc.sessions++;
      }
    }
    const riskyHere = new Set<string>();
    for (const entry of row.riskyCommands ?? []) {
      const command = scrub(entry.command, home);
      const key = `${entry.reason}\u0000${command}`;
      let acc = risky.get(key);
      if (!acc) {
        acc = { command, reason: entry.reason, count: 0, sessions: 0 };
        risky.set(key, acc);
      }
      acc.count++;
      if (!riskyHere.has(key)) {
        riskyHere.add(key);
        acc.sessions++;
      }
    }
  }

  const topFiles: AgentReportFile[] = [...files.entries()]
    .sort((x, y) => y[1].sessions - x[1].sessions || y[1].edits - x[1].edits || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))
    .slice(0, limit)
    .map(([file, acc]) => ({ path: scrub(file, home), sessions: acc.sessions, edits: acc.edits }));

  // The command ranking reads the recorded command lines, grouped by program (as `commands` does);
  // `days: null` means all time, matching the window used above.
  const commands = buildCommands(rows, { agent, days, now, limit, home });

  const riskyCommands: AgentRiskyCommand[] = [...risky.values()]
    .sort(
      (x, y) =>
        y.count - x.count ||
        y.sessions - x.sessions ||
        (x.reason < y.reason ? -1 : x.reason > y.reason ? 1 : 0) ||
        (x.command < y.command ? -1 : x.command > y.command ? 1 : 0),
    )
    .slice(0, limit);

  return {
    root: scrub(root, home),
    agent,
    label: AGENT_LABELS[agent],
    windowDays: days,
    from: cutoff ?? null,
    to: now,
    sessions: stats.totals.sessions,
    activeDays: stats.totals.activeDays,
    prompts: stats.totals.prompts,
    filesEdited: files.size,
    commands: commands.total,
    firstActivity: stats.totals.firstActivity,
    lastActivity: stats.totals.lastActivity,
    limit,
    topFiles,
    topCommands: commands.commands,
    riskyCommands,
    riskyTotal: risky.size,
    ms: Math.round(performance.now() - t0),
  };
}

function count(n: number): string {
  return n.toLocaleString("en-US");
}

function localStamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** An aligned two-space table with indented rows; right-aligned columns for numbers and a free last column. */
function alignedTable(header: readonly string[], cells: readonly string[][], right: ReadonlySet<number>): string[] {
  const widths = header.map((h, c) => Math.max(h.length, ...cells.map((row) => row[c]!.length)));
  const fmt = (row: readonly string[]) =>
    row
      .map((cell, c) => {
        if (c === row.length - 1) return cell;
        return right.has(c) ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!);
      })
      .join("  ")
      .trimEnd();
  return [`  ${fmt(header)}`, ...cells.map((row) => `  ${fmt(row)}`)];
}

/**
 * The report as a plain-text block for a terminal: the summary facts, the top files, commands and
 * risky commands, and the notes. `folderName` is the folder as shown (scrubbed by the caller).
 */
export function agentReportText(report: AgentReport, folderName?: string): string {
  const plural = (n: number, word: string): string => `${count(n)} ${word}${n === 1 ? "" : "s"}`;
  const where = folderName ? ` in ${folderName}` : "";
  const scope = report.windowDays !== null ? ` in the last ${plural(report.windowDays, "day")}` : "";
  if (report.sessions === 0) return `No ${report.label} sessions found${where}${scope}.`;

  const out: string[] = [];
  out.push(`Agent report for ${report.label}${where}${scope}: ${plural(report.sessions, "session")}.`);
  out.push("");

  const facts: [string, string][] = [
    ["sessions", count(report.sessions)],
    ["active days", count(report.activeDays)],
    ["prompts", report.prompts === null ? "-" : count(report.prompts)],
    ["files edited", count(report.filesEdited)],
    ["commands", count(report.commands)],
    ["first activity", report.firstActivity === null ? "-" : localStamp(report.firstActivity)],
    ["last activity", report.lastActivity === null ? "-" : localStamp(report.lastActivity)],
  ];
  const factWidth = Math.max(...facts.map(([k]) => k.length));
  for (const [k, v] of facts) out.push(`  ${k.padEnd(factWidth)}  ${v}`);

  out.push("");
  out.push(`Files edited most${report.filesEdited > report.topFiles.length ? ` (top ${report.topFiles.length} of ${count(report.filesEdited)})` : ""}: ${plural(report.topFiles.length, "file")}`);
  if (report.topFiles.length === 0) {
    out.push("  none");
  } else {
    const cells = report.topFiles.map((f, i) => [String(i + 1), count(f.sessions), count(f.edits), f.path]);
    out.push(...alignedTable(["#", "sessions", "edits", "path"], cells, new Set([0, 1, 2])));
  }

  out.push("");
  out.push(`Commands run most (grouped by program; ${plural(report.commands, "command")} in all): ${plural(report.topCommands.length, "program")}`);
  if (report.topCommands.length === 0) {
    out.push("  none");
  } else {
    const cells = report.topCommands.map((c, i) => [String(i + 1), c.program, count(c.count), count(c.sessions), c.example]);
    out.push(...alignedTable(["#", "program", "count", "sessions", "example"], cells, new Set([0, 2, 3])));
  }

  out.push("");
  out.push(
    `Risky commands (masked): ${count(report.riskyTotal)}${report.riskyTotal > report.riskyCommands.length ? ` (top ${report.riskyCommands.length} shown)` : ""}`,
  );
  if (report.riskyCommands.length === 0) {
    out.push("  none");
  } else {
    const cells = report.riskyCommands.map((r, i) => [String(i + 1), count(r.count), count(r.sessions), r.command, r.reason]);
    out.push(...alignedTable(["#", "count", "sessions", "command", "reason"], cells, new Set([0, 1, 2])));
  }

  out.push("");
  out.push("Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).");
  out.push("Commands are grouped by their first word (the program name, after leading NAME=value assignments); ranked by count, then name. A risky command is one a recap flags (push, force push, reset --hard, recursive delete, publish, sudo, curl | sh, chmod 777, dropped table).");
  out.push('Examples and risky commands are masked: secrets are masked and the home folder is written ~. Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); "-" where the agent\'s reader does not. Active days are distinct local days sessions started on.');
  return out.join("\n");
}
