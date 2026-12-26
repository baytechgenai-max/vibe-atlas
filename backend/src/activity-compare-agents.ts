/**
 * Two agents' activity side by side in one folder (`vibe-atlas compare-agents <A> <B>`, MCP
 * `compare_agents`).
 *
 * Over the last N days (30 by default), each agent is summed with the same builders as `stats`:
 * sessions, prompts, files edited, commands, active days, tool calls and average session length,
 * plus the files it edited most (the top files). The comparison then shows the differences
 * (A minus B, and which agent is larger for each metric) and the files edited by both agents
 * (the shared files, with how many sessions of each agent edited them).
 *
 * It reuses the existing session scan (`listSessions` with `promptCounts: true, fileEdits: true`)
 * and `buildStats`: no new queries. Privacy is the sessions list's: counts, agent names and file
 * paths only — never a prompt, a title, a command line or a file's content. Paths go through
 * `scrub`: the home folder is written `~` and secrets are masked.
 */
import os from "node:os";
import { AGENT_LIST } from "./agent-list.ts";
import { buildStats } from "./activity-stats.ts";
import { intervalOf } from "./activity-timeline.ts";
import { scrub } from "./recap-export.ts";
import { took } from "./session-list.ts";
import { AGENT_LABELS } from "./sessions.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

/** The period covered when `--days` is not given. */
export const DEFAULT_COMPARE_AGENTS_DAYS = 30;

/** How many top files each agent lists unless told otherwise. */
export const DEFAULT_TOP_FILES = 5;

/** Which side is larger for a metric: "a", "b", or null when equal or not counted. */
export type LargerSide = "a" | "b" | null;

/** Which of the two agents an error or message names. */
export type CompareSide = "A" | "B";

/** One file an agent edited in the period. */
export interface AgentFileCount {
  /** Relative to the folder, scrubbed. */
  path: string;
  /** Sessions of this agent that edited it. */
  sessions: number;
  /** Edit tool calls that touched it, summed. */
  edits: number;
}

/** One agent's activity totals for the period. */
export interface AgentTotals {
  agent: Agent;
  label: string;
  sessions: number;
  /** Prompts typed by the person, summed where the agent's reader counts them; null when it does not. */
  prompts: number | null;
  /** Distinct files the agent's edit tools changed in the folder (not files changed only by shell commands). */
  filesEdited: number;
  commands: number;
  /** Distinct local calendar days the agent's sessions started on. */
  activeDays: number;
  /** Tool calls the agent made, summed. */
  toolCalls: number;
  /** Mean session length (end - start) across the agent's sessions, rounded; null with no sessions. */
  averageSessionLengthMs: number | null;
  /** The files the agent edited most, by sessions then edits (up to the top limit). */
  topFiles: AgentFileCount[];
}

/** A minus B for each metric, and which agent is larger. */
export interface CompareAgentsDelta {
  sessions: number;
  /** Null when either agent's reader does not count prompts. */
  prompts: number | null;
  filesEdited: number;
  commands: number;
  activeDays: number;
  toolCalls: number;
  /** Null when either agent has no sessions in the period. */
  averageSessionLengthMs: number | null;
  larger: {
    sessions: LargerSide;
    prompts: LargerSide;
    filesEdited: LargerSide;
    commands: LargerSide;
    activeDays: LargerSide;
    toolCalls: LargerSide;
    averageSessionLengthMs: LargerSide;
  };
}

/** A file edited by both agents. */
export interface SharedAgentFile {
  /** Relative to the folder, scrubbed. */
  path: string;
  /** Sessions of A that edited it. */
  sessionsA: number;
  /** Sessions of B that edited it. */
  sessionsB: number;
}

export interface AgentComparison {
  a: AgentTotals;
  b: AgentTotals;
  delta: CompareAgentsDelta;
  /** Files edited by both agents, most sessions across the two first (ties: path). */
  sharedFiles: SharedAgentFile[];
  /** The `--days` window (always set: the period the feature reports on). */
  windowDays: number;
  /** Unix ms: start of the window. */
  from: number;
  /** Unix ms: end of the window. */
  to: number;
}

export interface CompareAgentsOptions {
  /** Only sessions that were running in the last N days (default {@link DEFAULT_COMPARE_AGENTS_DAYS}). */
  days?: number;
  /** Unix ms "now" for the days window (tests). */
  now?: number;
  /** The home folder written `~` (default: this user's). */
  home?: string;
  /** How many top files each agent lists (default {@link DEFAULT_TOP_FILES}). */
  top?: number;
}

const DAY_MS = 86_400_000;

/** Forward slashes and no leading `./`, so `src/a.ts` and `./src\a.ts` are the same file. */
function normalizePath(file: string): string {
  return file.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** The valid agent ids, in `AGENT_LABELS` order (the `auto` choice of all is not an agent). */
export function validAgentNames(): string {
  return AGENT_LIST.join(", ");
}

/**
 * The agent an id (`claude-code`, `codex`, ...) or a name (`Claude Code`, `Codex`, ...) means,
 * case-insensitively; undefined for anything else (`auto` included). Shared by `compare-agents`
 * and `agent-report`.
 */
export function matchAgent(input: string): Agent | undefined {
  const wanted = input.trim().toLowerCase();
  return AGENT_LIST.find((agent) => agent === wanted || AGENT_LABELS[agent].toLowerCase() === wanted);
}

/**
 * Resolves an agent from its id (`claude-code`, `codex`, ...) or its name (`Claude Code`, `Codex`,
 * ...), case-insensitively. An unknown agent throws an error that lists the valid ones.
 */
export function resolveAgentName(input: string, side: CompareSide): Agent {
  const found = matchAgent(input);
  if (found) return found;
  const wanted = input.trim().toLowerCase();
  const hint = `Choose an agent id (or a name like "Claude Code"): ${validAgentNames()}.`;
  if (wanted === "auto") throw new Error(`"auto" means every agent, not one (agent ${side}). ${hint}`);
  throw new Error(`Unknown agent "${input.trim()}" for ${side}. ${hint}`);
}

/**
 * Resolves the agent `agent-report <agent>` names: an id or a name, any case. An unknown agent
 * (or `auto`) throws an error that lists the valid ones.
 */
export function resolveReportAgent(input: string): Agent {
  const found = matchAgent(input);
  if (found) return found;
  const hint = `Choose an agent id (or a name like "Claude Code"): ${validAgentNames()}.`;
  if (input.trim().toLowerCase() === "auto") throw new Error(`"auto" means every agent, not one. ${hint}`);
  throw new Error(`Unknown agent "${input.trim()}". ${hint}`);
}

/** Same session window as `buildStats`: the session's interval intersects `[cutoff, now]`. */
function inWindow(row: SessionRow, cutoff: number, now: number): boolean {
  const { start, end } = intervalOf(row);
  return end >= cutoff && start <= now;
}

interface FileAcc {
  sessions: number;
  edits: number;
}

interface SideResult {
  totals: AgentTotals;
  /** Normalized path → sessions and edits, for the shared files. */
  files: Map<string, FileAcc>;
}

function sideOf(root: string, rows: readonly SessionRow[], agent: Agent, cutoff: number, now: number, days: number, home: string, top: number): SideResult {
  const stats = buildStats(root, rows, { agent, days, now });
  const files = new Map<string, FileAcc>();
  let toolCalls = 0;
  for (const row of rows) {
    if (row.agent !== agent || !inWindow(row, cutoff, now)) continue;
    toolCalls += row.toolCalls;
    const seen = new Set<string>();
    for (const edit of row.fileEdits ?? []) {
      const key = normalizePath(edit.path);
      let acc = files.get(key);
      if (!acc) {
        acc = { sessions: 0, edits: 0 };
        files.set(key, acc);
      }
      acc.edits += edit.edits;
      if (!seen.has(key)) {
        seen.add(key);
        acc.sessions++;
      }
    }
  }
  const topFiles: AgentFileCount[] = [...files.entries()]
    .sort((x, y) => y[1].sessions - x[1].sessions || y[1].edits - x[1].edits || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))
    .slice(0, top)
    .map(([file, acc]) => ({ path: scrub(file, home), sessions: acc.sessions, edits: acc.edits }));
  const totals: AgentTotals = {
    agent,
    label: AGENT_LABELS[agent],
    sessions: stats.totals.sessions,
    prompts: stats.totals.prompts,
    filesEdited: files.size,
    commands: stats.totals.commands,
    activeDays: stats.totals.activeDays,
    toolCalls,
    averageSessionLengthMs: stats.totals.averageSessionLengthMs,
    topFiles,
  };
  return { totals, files };
}

function largerOf(a: number, b: number): LargerSide {
  return a > b ? "a" : b > a ? "b" : null;
}

/**
 * Compares two agents' session rows for one folder over the last `days` days (default 30): each
 * agent's sessions, prompts, files edited, commands, active days, tool calls, average session
 * length and top files; the A - B delta and which agent is larger; and the files edited by both.
 * An agent with no sessions in the period is reported as zeros, not an error.
 */
export function buildCompareAgents(root: string, rows: readonly SessionRow[], a: Agent, b: Agent, options: CompareAgentsOptions = {}): AgentComparison {
  const days = options.days ?? DEFAULT_COMPARE_AGENTS_DAYS;
  const now = options.now ?? Date.now();
  const home = options.home ?? os.homedir();
  const top = options.top ?? DEFAULT_TOP_FILES;
  const cutoff = now - days * DAY_MS;

  const left = sideOf(root, rows, a, cutoff, now, days, home, top);
  const right = sideOf(root, rows, b, cutoff, now, days, home, top);

  const promptsDelta = left.totals.prompts !== null && right.totals.prompts !== null ? left.totals.prompts - right.totals.prompts : null;
  const avgDelta =
    left.totals.averageSessionLengthMs !== null && right.totals.averageSessionLengthMs !== null
      ? left.totals.averageSessionLengthMs - right.totals.averageSessionLengthMs
      : null;
  const delta: CompareAgentsDelta = {
    sessions: left.totals.sessions - right.totals.sessions,
    prompts: promptsDelta,
    filesEdited: left.totals.filesEdited - right.totals.filesEdited,
    commands: left.totals.commands - right.totals.commands,
    activeDays: left.totals.activeDays - right.totals.activeDays,
    toolCalls: left.totals.toolCalls - right.totals.toolCalls,
    averageSessionLengthMs: avgDelta,
    larger: {
      sessions: largerOf(left.totals.sessions, right.totals.sessions),
      prompts: promptsDelta === null ? null : largerOf(left.totals.prompts!, right.totals.prompts!),
      filesEdited: largerOf(left.totals.filesEdited, right.totals.filesEdited),
      commands: largerOf(left.totals.commands, right.totals.commands),
      activeDays: largerOf(left.totals.activeDays, right.totals.activeDays),
      toolCalls: largerOf(left.totals.toolCalls, right.totals.toolCalls),
      averageSessionLengthMs: avgDelta === null ? null : largerOf(left.totals.averageSessionLengthMs!, right.totals.averageSessionLengthMs!),
    },
  };

  const sharedFiles: SharedAgentFile[] = [];
  for (const [file, accA] of left.files) {
    const accB = right.files.get(file);
    if (!accB) continue;
    sharedFiles.push({ path: scrub(file, home), sessionsA: accA.sessions, sessionsB: accB.sessions });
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

function signedDuration(ms: number | null): string {
  if (ms === null) return "-";
  if (ms === 0) return "0 s";
  return ms > 0 ? `+${took(ms)}` : `-${took(-ms)}`;
}

function largerLabel(side: LargerSide): string {
  return side === "a" ? "A" : side === "b" ? "B" : "-";
}

function fileTable(files: readonly AgentFileCount[]): string[] {
  if (files.length === 0) return ["    none"];
  const header = ["sessions", "edits", "path"];
  const cells = files.map((f) => [count(f.sessions), count(f.edits), f.path]);
  const widths = header.map((h, c) => Math.max(h.length, ...cells.map((row) => row[c]!.length)));
  const fmt = (row: string[]) => row.map((cell, c) => (c === 2 ? cell : cell.padStart(widths[c]!))).join("  ").trimEnd();
  return [`    ${fmt(header)}`, ...cells.map((row) => `    ${fmt(row)}`)];
}

/**
 * The comparison as a plain-text aligned table for a terminal, with the top files of each agent
 * and the shared files. `folder` is the folder as shown (scrubbed by the caller, home as `~`).
 */
export function compareAgentsText(result: AgentComparison, folder?: string): string {
  const { a, b, delta, sharedFiles } = result;
  const plural = (n: number, word: string): string => `${count(n)} ${word}${n === 1 ? "" : "s"}`;
  const days = plural(result.windowDays, "day");
  const out: string[] = [];

  out.push(`Comparing ${a.label} (A) and ${b.label} (B)${folder ? ` in ${folder}` : ""} over the last ${days}.`);
  out.push(`  A  ${a.label}`);
  out.push(`  B  ${b.label}`);
  out.push("");

  const header = ["metric", "A", "B", "delta", "larger"];
  const promptCell = (p: number | null): string => (p === null ? "-" : count(p));
  const avgCell = (ms: number | null): string => (ms === null ? "-" : took(ms));
  const rows = [
    ["sessions", count(a.sessions), count(b.sessions), signed(delta.sessions), largerLabel(delta.larger.sessions)],
    ["prompts", promptCell(a.prompts), promptCell(b.prompts), delta.prompts === null ? "-" : signed(delta.prompts), largerLabel(delta.larger.prompts)],
    ["files edited", count(a.filesEdited), count(b.filesEdited), signed(delta.filesEdited), largerLabel(delta.larger.filesEdited)],
    ["commands", count(a.commands), count(b.commands), signed(delta.commands), largerLabel(delta.larger.commands)],
    ["active days", count(a.activeDays), count(b.activeDays), signed(delta.activeDays), largerLabel(delta.larger.activeDays)],
    ["tool calls", count(a.toolCalls), count(b.toolCalls), signed(delta.toolCalls), largerLabel(delta.larger.toolCalls)],
    ["avg session", avgCell(a.averageSessionLengthMs), avgCell(b.averageSessionLengthMs), signedDuration(delta.averageSessionLengthMs), largerLabel(delta.larger.averageSessionLengthMs)],
  ];
  const widths = header.map((h, c) => Math.max(h.length, ...rows.map((row) => row[c]!.length)));
  const right = new Set([1, 2, 3]);
  const fmt = (row: string[]) =>
    row.map((cell, c) => (c === row.length - 1 ? cell : right.has(c) ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!))).join("  ").trimEnd();
  out.push(`  ${fmt(header)}`);
  for (const row of rows) out.push(`  ${fmt(row)}`);

  out.push("");
  out.push("Top files (ranked by sessions, then edits)");
  out.push(`  A  ${a.label}${a.filesEdited > 0 ? ` (${plural(a.filesEdited, "file")} edited)` : ""}`);
  out.push(...fileTable(a.topFiles));
  out.push(`  B  ${b.label}${b.filesEdited > 0 ? ` (${plural(b.filesEdited, "file")} edited)` : ""}`);
  out.push(...fileTable(b.topFiles));

  out.push("");
  out.push(`Shared files (edited by both): ${count(sharedFiles.length)}`);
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
  out.push("Deltas are A - B; larger names the agent with more, \"-\" when equal or not counted. Counts, agent names and file paths only; the home folder is written ~.");
  return out.join("\n");
}
