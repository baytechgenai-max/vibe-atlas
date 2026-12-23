/**
 * Activity digest: what happened across agents in a folder over a period (`vibe-atlas digest`,
 * MCP `session_digest`).
 *
 * The timeline lays every session out in order and the stats sum them per agent; the digest is
 * the period report: the same sessions (default the last 7 days), grouped by the local day they
 * started, each day with its sessions (time range, agent, title, prompt count, files changed,
 * commands) and the files touched that day, plus totals per agent for the period and the files
 * touched by the most sessions.
 *
 * Files touched are the files edited in the folder plus files its shell commands changed (from
 * git), the same set `sessions` and `timeline` count as files changed.
 *
 * Privacy is the sessions list's: counts, times, titles and file paths only; never prompt text
 * or a command line.
 */
import path from "node:path";
import { buildStats, type AgentStats, type StatsTotals } from "./activity-stats.ts";
import { intervalOf, localDay, timeRange } from "./activity-timeline.ts";
import { AGENT_SHORT } from "./session-list.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

export type DigestAgent = SessionRow["agent"];

/** One session in the digest, with the files it touched. */
export interface DigestSession {
  id: string;
  agent: DigestAgent;
  /** Unix ms; an interval with start <= end. */
  start: number;
  end: number;
  title: string;
  /** Prompts typed by the person; null where the agent's reader does not count them. */
  prompts: number | null;
  /** Files edited in the folder plus files its shell commands changed (from git). */
  filesChanged: number;
  commands: number;
  /** Files touched: edited in the folder plus changed by its shell commands, sorted. */
  files: string[];
}

export interface DigestDay {
  /** Local calendar day (`YYYY-MM-DD`) the day's sessions started on. */
  date: string;
  sessions: DigestSession[];
  /** Files touched by the day's sessions, sorted. */
  files: string[];
}

/** A file and how many sessions touched it in the period. */
export interface DigestFile {
  path: string;
  /** Sessions that touched the file (a session counts once per file). */
  touches: number;
  /** Agents whose sessions touched it, sorted by agent id. */
  agents: DigestAgent[];
}

export interface ActivityDigest {
  root: string;
  /** The agent filter used (`auto`: every agent). */
  agent: Agent | "auto";
  /** The period covered, in days (default 7). */
  windowDays: number;
  /** Unix ms: the start of the window (`now - windowDays`). */
  from: number;
  /** Unix ms: the end of the window (now). */
  to: number;
  /** Sessions in the period. */
  total: number;
  /** Days with sessions, oldest first. */
  days: DigestDay[];
  /** Totals per agent for the period, busiest first (the stats rows). */
  agents: AgentStats[];
  /** Totals across the agents shown (the sum of the agent rows). */
  totals: StatsTotals;
  /** Files touched by the most sessions, most first (ties: path). */
  topFiles: DigestFile[];
  ms: number;
}

export interface DigestOptions {
  agent?: Agent | "auto";
  /** The period, in days (default 7). */
  days?: number;
  /** Unix ms "now" for the window (tests). */
  now?: number;
  /** How many top files to keep (default 10). */
  top?: number;
}

const DAY_MS = 86_400_000;
/** The period the digest covers when `--days` is not given. */
export const DEFAULT_DIGEST_DAYS = 7;
/** Top files listed unless `top` is set. */
export const DEFAULT_TOP_FILES = 10;

/**
 * Builds the period digest from session rows (newest-first rows from `listSessions` with
 * `paths: true` and `promptCounts: true`, or any order). Sessions are kept when their interval
 * intersects `[now - days, now]` and they match `agent`; a session is grouped under the local day
 * it started. Per-agent totals and the totals are `buildStats`'s, so they agree with `stats`.
 */
export function buildDigest(root: string, rows: readonly SessionRow[], options: DigestOptions = {}): ActivityDigest {
  const t0 = performance.now();
  const agent = options.agent ?? "auto";
  const days = options.days ?? DEFAULT_DIGEST_DAYS;
  const now = options.now ?? Date.now();
  const top = options.top ?? DEFAULT_TOP_FILES;
  const cutoff = now - days * DAY_MS;

  const kept = rows
    .map((row) => ({ row, ...intervalOf(row) }))
    .filter(({ row, start, end }) => (agent === "auto" || row.agent === agent) && end >= cutoff && start <= now)
    .sort((a, b) => a.start - b.start || a.end - b.end || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0));

  const stats = buildStats(
    root,
    kept.map(({ row }) => row),
    { agent, days, now },
  );

  const byDay = new Map<string, DigestSession[]>();
  const fileTouches = new Map<string, { touches: number; agents: Set<DigestAgent> }>();
  for (const { row, start, end } of kept) {
    const files = [...new Set(row.files ?? [])].sort();
    const session: DigestSession = {
      id: row.id,
      agent: row.agent,
      start,
      end,
      title: row.title,
      prompts: row.prompts ?? null,
      filesChanged: row.edited + (row.byCommands ?? 0),
      commands: row.commands,
      files,
    };
    const day = localDay(start);
    const list = byDay.get(day);
    if (list) list.push(session);
    else byDay.set(day, [session]);
    for (const file of files) {
      let entry = fileTouches.get(file);
      if (!entry) {
        entry = { touches: 0, agents: new Set() };
        fileTouches.set(file, entry);
      }
      entry.touches++;
      entry.agents.add(row.agent);
    }
  }

  const daysOut: DigestDay[] = [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, sessions]) => ({ date, sessions, files: [...new Set(sessions.flatMap((s) => s.files))].sort() }));

  const topFiles: DigestFile[] = [...fileTouches.entries()]
    .map(([file, entry]) => ({ path: file, touches: entry.touches, agents: [...entry.agents].sort() }))
    .sort((a, b) => b.touches - a.touches || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .slice(0, Math.max(0, top));

  return {
    root,
    agent,
    windowDays: days,
    from: cutoff,
    to: now,
    total: kept.length,
    days: daysOut,
    agents: stats.agents,
    totals: stats.totals,
    topFiles,
    ms: Math.round(performance.now() - t0),
  };
}

/** The digest as compact Markdown-ish sections for a terminal. */
export function digestText(digest: ActivityDigest, folderName = path.basename(digest.root) || digest.root): string {
  const plural = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
  const who = digest.agent === "auto" ? "" : ` for ${AGENT_SHORT[digest.agent] ?? digest.agent}`;
  const scope = ` in the last ${plural(digest.windowDays, "day")}`;
  if (digest.total === 0) return `No agent sessions found for ${folderName}${who}${scope}.`;

  const out: string[] = [];
  out.push(
    `Activity digest in ${folderName}${who}${scope}: ${plural(digest.total, "session")} over ${plural(digest.days.length, "day")} by ${plural(digest.agents.length, "agent")}.`,
  );
  const all = digest.days.flatMap((d) => d.sessions);
  const rangeWidth = Math.max(...all.map((s) => timeRange(s).length));
  const agentWidth = Math.max(...all.map((s) => (AGENT_SHORT[s.agent] ?? s.agent).length));
  for (const day of digest.days) {
    out.push("");
    out.push(`## ${day.date} (${plural(day.sessions.length, "session")})`);
    for (const s of day.sessions) {
      const label = AGENT_SHORT[s.agent] ?? s.agent;
      const prompts = s.prompts === null ? "prompts -" : plural(s.prompts, "prompt");
      const counts = `${prompts}, ${plural(s.filesChanged, "file")} changed, ${plural(s.commands, "command")}`;
      out.push(`- ${timeRange(s).padEnd(rangeWidth)}  ${label.padEnd(agentWidth)}  ${counts}  ${s.title}`);
    }
    out.push(`Files touched: ${day.files.length > 0 ? day.files.join(", ") : "-"}`);
  }

  out.push("");
  out.push("## Totals by agent");
  const bitsOf = (sessions: number, prompts: number | null, filesChanged: number, commands: number): string[] => {
    const bits = [plural(sessions, "session")];
    if (prompts !== null) bits.push(plural(prompts, "prompt"));
    bits.push(`${plural(filesChanged, "file")} changed`, plural(commands, "command"));
    return bits;
  };
  for (const a of digest.agents) {
    out.push(`- ${AGENT_SHORT[a.agent] ?? a.agent}: ${bitsOf(a.sessions, a.prompts, a.filesChanged, a.commands).join(", ")}`);
  }
  const t = digest.totals;
  out.push(`- Total: ${bitsOf(t.sessions, t.prompts, t.filesChanged, t.commands).join(", ")}`);

  out.push("");
  out.push("## Top files");
  if (digest.topFiles.length === 0) out.push("- (none)");
  for (const f of digest.topFiles) {
    const names = f.agents.map((a) => AGENT_SHORT[a] ?? a).join(", ");
    out.push(`- ${f.path}: ${plural(f.touches, "session")} (${names})`);
  }

  out.push("");
  out.push("Files touched = files edited in the folder plus files its shell commands changed (from git).");
  out.push('Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); "-" where the agent\'s reader does not. Days are local days sessions started on.');
  return out.join("\n");
}
