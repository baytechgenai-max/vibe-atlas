/**
 * Per-agent activity totals for a folder: how much each agent did across the folder's sessions
 * (`vibe-atlas stats`, MCP `session_stats`).
 *
 * The timeline shows every session in order; this sums the same session rows per agent: sessions,
 * prompts (where the agent's reader counts them), files changed, commands, active days, first and
 * last activity, and average session length, with a totals row and the busiest agent.
 *
 * Privacy is the sessions list's: counts and times only; never a prompt, a command line, a file
 * path or a title.
 */
import path from "node:path";
import { intervalOf, localDay } from "./activity-timeline.ts";
import { AGENT_SHORT, took } from "./session-list.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

export type StatsAgent = SessionRow["agent"];

/** Totals for one agent. */
export interface AgentStats {
  agent: StatsAgent;
  sessions: number;
  /** Prompts typed by the person, summed where the agent's reader counts them; null when it does not. */
  prompts: number | null;
  /** Files edited in the folder plus files its shell commands changed (from git), summed. */
  filesChanged: number;
  commands: number;
  /** Distinct local calendar days the agent's sessions started on. */
  activeDays: number;
  /** Unix ms: earliest session start. */
  firstActivity: number;
  /** Unix ms: latest session end. */
  lastActivity: number;
  /** Mean session length (end - start) across the agent's sessions, rounded. */
  averageSessionLengthMs: number;
  /** Sum of the agent's session lengths. */
  totalSessionMs: number;
}

/** Totals across the agents shown: sums of the per-agent rows (active days are distinct days). */
export interface StatsTotals {
  sessions: number;
  prompts: number | null;
  filesChanged: number;
  commands: number;
  activeDays: number;
  firstActivity: number | null;
  lastActivity: number | null;
  averageSessionLengthMs: number | null;
  totalSessionMs: number;
}

export interface ActivityStats {
  root: string;
  /** The agent filter used (`auto`: every agent). */
  agent: Agent | "auto";
  /** The `--days` window, or null for all time. */
  windowDays: number | null;
  /** Sessions counted. */
  total: number;
  /** One row per agent with sessions, busiest first (sessions, then files changed, commands, name). */
  agents: AgentStats[];
  totals: StatsTotals;
  /** The agent with the most sessions (ties: more files changed, then commands, then agent id); null when empty. */
  busiestAgent: StatsAgent | null;
  ms: number;
}

export interface StatsOptions {
  agent?: Agent | "auto";
  /** Only sessions that were running in the last N days. */
  days?: number;
  /** Unix ms "now" for the days window (tests). */
  now?: number;
}

const DAY_MS = 86_400_000;

function localStamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface Acc {
  agent: StatsAgent;
  sessions: number;
  prompts: number | null;
  filesChanged: number;
  commands: number;
  days: Set<string>;
  first: number;
  last: number;
  totalMs: number;
}

/**
 * Sums the folder's session rows per agent. Sessions are kept when they were running inside the
 * last `days` days (the same window as `buildTimeline`: their interval intersects
 * `[now - days, now]`) and match `agent`.
 */
export function buildStats(root: string, rows: readonly SessionRow[], options: StatsOptions = {}): ActivityStats {
  const t0 = performance.now();
  const agent = options.agent ?? "auto";
  const days = options.days ?? null;
  const now = options.now ?? Date.now();
  const cutoff = days !== null ? now - days * DAY_MS : undefined;

  const byAgent = new Map<StatsAgent, Acc>();
  const allDays = new Set<string>();
  let sessions = 0;
  let prompts: number | null = null;
  let filesChanged = 0;
  let commands = 0;
  let totalMs = 0;
  let first: number | null = null;
  let last: number | null = null;

  for (const row of rows) {
    if (agent !== "auto" && row.agent !== agent) continue;
    const { start, end } = intervalOf(row);
    if (cutoff !== undefined && !(end >= cutoff && start <= now)) continue;
    const changed = row.edited + (row.byCommands ?? 0);
    const duration = end - start;
    const day = localDay(start);
    sessions++;
    filesChanged += changed;
    commands += row.commands;
    totalMs += duration;
    if (row.prompts !== undefined && row.prompts !== null) prompts = (prompts ?? 0) + row.prompts;
    if (first === null || start < first) first = start;
    if (last === null || end > last) last = end;
    allDays.add(day);
    let acc = byAgent.get(row.agent);
    if (!acc) {
      acc = { agent: row.agent, sessions: 0, prompts: null, filesChanged: 0, commands: 0, days: new Set(), first: start, last: end, totalMs: 0 };
      byAgent.set(row.agent, acc);
    }
    acc.sessions++;
    acc.filesChanged += changed;
    acc.commands += row.commands;
    acc.totalMs += duration;
    if (row.prompts !== undefined && row.prompts !== null) acc.prompts = (acc.prompts ?? 0) + row.prompts;
    if (start < acc.first) acc.first = start;
    if (end > acc.last) acc.last = end;
    acc.days.add(day);
  }

  const agents: AgentStats[] = [...byAgent.values()]
    .map((a) => ({
      agent: a.agent,
      sessions: a.sessions,
      prompts: a.prompts,
      filesChanged: a.filesChanged,
      commands: a.commands,
      activeDays: a.days.size,
      firstActivity: a.first,
      lastActivity: a.last,
      averageSessionLengthMs: Math.round(a.totalMs / a.sessions),
      totalSessionMs: a.totalMs,
    }))
    .sort(
      (a, b) =>
        b.sessions - a.sessions ||
        b.filesChanged - a.filesChanged ||
        b.commands - a.commands ||
        (a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0),
    );

  return {
    root,
    agent,
    windowDays: days,
    total: sessions,
    agents,
    totals: {
      sessions,
      prompts,
      filesChanged,
      commands,
      activeDays: allDays.size,
      firstActivity: first,
      lastActivity: last,
      averageSessionLengthMs: sessions > 0 ? Math.round(totalMs / sessions) : null,
      totalSessionMs: totalMs,
    },
    busiestAgent: agents[0]?.agent ?? null,
    ms: Math.round(performance.now() - t0),
  };
}

/** The stats as an aligned table for a terminal, with the totals line and the busiest agent. */
export function statsText(stats: ActivityStats, folderName = path.basename(stats.root) || stats.root): string {
  const plural = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
  const who = stats.agent === "auto" ? "" : ` for ${AGENT_SHORT[stats.agent] ?? stats.agent}`;
  const scope = stats.windowDays !== null ? ` in the last ${plural(stats.windowDays, "day")}` : "";
  if (stats.total === 0) return `No agent sessions found for ${folderName}${who}${scope}.`;

  const out: string[] = [];
  out.push(`Activity stats in ${folderName}${who}${scope}: ${plural(stats.total, "session")} across ${plural(stats.agents.length, "agent")}.`);
  out.push("");
  const header = ["agent", "sessions", "prompts", "files changed", "commands", "active days", "first activity", "last activity", "avg session"];
  const t = stats.totals;
  const promptCell = (p: number | null): string => (p === null ? "-" : p.toLocaleString("en-US"));
  const cells = stats.agents.map((a) => [
    AGENT_SHORT[a.agent] ?? a.agent,
    a.sessions.toLocaleString("en-US"),
    promptCell(a.prompts),
    a.filesChanged.toLocaleString("en-US"),
    a.commands.toLocaleString("en-US"),
    String(a.activeDays),
    localStamp(a.firstActivity),
    localStamp(a.lastActivity),
    took(a.averageSessionLengthMs),
  ]);
  cells.push([
    "Total",
    t.sessions.toLocaleString("en-US"),
    promptCell(t.prompts),
    t.filesChanged.toLocaleString("en-US"),
    t.commands.toLocaleString("en-US"),
    String(t.activeDays),
    t.firstActivity === null ? "-" : localStamp(t.firstActivity),
    t.lastActivity === null ? "-" : localStamp(t.lastActivity),
    t.averageSessionLengthMs === null ? "-" : took(t.averageSessionLengthMs),
  ]);
  const widths = header.map((h, c) => Math.max(h.length, ...cells.map((row) => row[c]!.length)));
  const right = new Set([1, 2, 3, 4, 5]);
  const fmt = (row: string[]) =>
    row.map((cell, c) => (c === row.length - 1 ? cell : right.has(c) ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!))).join("  ").trimEnd();
  out.push(`  ${fmt(header)}`);
  for (let i = 0; i < stats.agents.length; i++) out.push(`  ${fmt(cells[i]!)}`);
  out.push(`  ${fmt(cells[cells.length - 1]!)}`);
  out.push("");
  const busiest = stats.agents[0];
  if (busiest) {
    const label = AGENT_SHORT[busiest.agent] ?? busiest.agent;
    const bits = [plural(busiest.sessions, "session"), `${plural(busiest.filesChanged, "file")} changed`, plural(busiest.commands, "command")];
    if (busiest.prompts !== null) bits.splice(1, 0, plural(busiest.prompts, "prompt"));
    out.push(`Busiest agent: ${label} (${bits.join(", ")}).`);
  }
  out.push("Files changed = files edited in the folder plus files its shell commands changed (from git).");
  out.push("Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); \"-\" where the agent's reader does not. Active days are distinct local days sessions started on.");
  return out.join("\n");
}
