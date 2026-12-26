/**
 * Activity timeline across agents: every session recorded for a folder as an interval on the day
 * it started, oldest first, grouped by day (`vibe-atlas timeline`, MCP `session_timeline`).
 *
 * The recap and the replay timeline look at one session's touches; this looks across all of a
 * folder's sessions and answers "who worked when, and did two agents work at the same time".
 * Each entry is a session row the sessions list already exposes: its time range, agent, title
 * (the agent's own or made from the edits), prompt count where the reader counts prompts, files
 * changed, commands and the folders it edited. A session overlaps another agent's session when
 * their intervals intersect and the agents differ.
 *
 * Privacy is the sessions list's: counts, times, areas and the title (secrets masked, the home
 * folder written `~`); never a prompt, a command line or a file's content.
 */
import os from "node:os";
import path from "node:path";
import { scrub } from "./recap-export.ts";
import { AGENT_SHORT } from "./session-list.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

export type TimelineAgent = SessionRow["agent"];

export interface TimelineOverlap {
  id: string;
  agent: TimelineAgent;
}

/** One session on the timeline. `start`/`end` are Unix ms, always an interval with start <= end. */
export interface TimelineSession {
  id: string;
  agent: TimelineAgent;
  start: number;
  end: number;
  title: string;
  /** Prompts typed by the person; null where the agent's reader does not count them. */
  prompts: number | null;
  toolCalls: number;
  /** Files edited in the folder plus files its shell commands changed (from git). */
  filesChanged: number;
  edited: number;
  created: number;
  byCommands: number;
  commands: number;
  areas: string[];
  /** True when another agent's session ran at the same time. */
  overlap: boolean;
  overlapsWith: TimelineOverlap[];
}

export interface TimelineDay {
  /** Local calendar day (`YYYY-MM-DD`) the day's sessions started on. */
  date: string;
  sessions: TimelineSession[];
}

export interface ActivityTimeline {
  root: string;
  /** The agent filter used (`auto`: every agent). */
  agent: Agent | "auto";
  /** The `--days` window, or null for all time. */
  windowDays: number | null;
  /** Sessions shown. */
  total: number;
  /** How many of them overlap another agent's session. */
  overlapCount: number;
  days: TimelineDay[];
  ms: number;
}

export interface TimelineOptions {
  agent?: Agent | "auto";
  /** Only sessions that were running in the last N days. */
  days?: number;
  /** Unix ms "now" for the days window (tests). */
  now?: number;
  /** The home folder to write as `~` in titles (default: this user's). */
  home?: string;
}

const DAY_MS = 86_400_000;

/** Local calendar day of a Unix ms time, `YYYY-MM-DD`. */
export function localDay(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function localClock(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A session's interval: start falls back to `modified`, end never precedes start. */
export function intervalOf(row: SessionRow): { start: number; end: number } {
  const start = row.start ?? row.modified;
  const end = Math.max(row.end ?? start, start);
  return { start, end };
}

/**
 * Builds the day-by-day timeline from session rows (newest-first rows from `listSessions`, or any
 * order). Sessions are kept when they were running inside the last `days` days (their end is at
 * or after the cutoff) and match `agent`.
 */
export function buildTimeline(root: string, rows: readonly SessionRow[], options: TimelineOptions = {}): ActivityTimeline {
  const t0 = performance.now();
  const agent = options.agent ?? "auto";
  const days = options.days ?? null;
  const now = options.now ?? Date.now();
  const home = options.home ?? os.homedir();
  const cutoff = days !== null ? now - days * DAY_MS : undefined;
  const kept = rows
    .map((row) => ({ row, ...intervalOf(row) }))
    .filter(({ row, start, end }) => (agent === "auto" || row.agent === agent) && (cutoff === undefined || (end >= cutoff && start <= now)))
    .sort((a, b) => a.start - b.start || a.end - b.end || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0));

  // Overlaps with another agent: intervals intersect and the agents differ.
  const overlaps: TimelineOverlap[][] = kept.map(() => []);
  for (let i = 0; i < kept.length; i++) {
    const a = kept[i]!;
    for (let j = i + 1; j < kept.length; j++) {
      const b = kept[j]!;
      if (b.start >= a.end) break;
      if (a.row.agent === b.row.agent || a.start >= b.end) continue;
      overlaps[i]!.push({ id: b.row.id, agent: b.row.agent });
      overlaps[j]!.push({ id: a.row.id, agent: a.row.agent });
    }
  }

  const byDay = new Map<string, TimelineSession[]>();
  kept.forEach(({ row, start, end }, i) => {
    const byCommands = row.byCommands ?? 0;
    const session: TimelineSession = {
      id: row.id,
      agent: row.agent,
      start,
      end,
      title: scrub(row.title, home),
      prompts: row.prompts ?? null,
      toolCalls: row.toolCalls,
      filesChanged: row.edited + byCommands,
      edited: row.edited,
      created: row.created,
      byCommands,
      commands: row.commands,
      areas: row.areas,
      overlap: overlaps[i]!.length > 0,
      overlapsWith: overlaps[i]!,
    };
    const day = localDay(start);
    const list = byDay.get(day);
    if (list) list.push(session);
    else byDay.set(day, [session]);
  });

  const daysOut: TimelineDay[] = [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, sessions]) => ({ date, sessions }));
  return {
    root,
    agent,
    windowDays: days,
    total: kept.length,
    overlapCount: overlaps.filter((o) => o.length > 0).length,
    days: daysOut,
    ms: Math.round(performance.now() - t0),
  };
}

/** A session's time range in local time: `10:00–10:05`, or `23:50–12-16 00:10` across midnight. */
export function timeRange(session: Pick<TimelineSession, "start" | "end">): string {
  const from = localClock(session.start);
  if (session.end === session.start) return from;
  const to = localClock(session.end);
  return localDay(session.start) === localDay(session.end) ? `${from}–${to}` : `${from}–${localDay(session.end).slice(5)} ${to}`;
}

function overlapNames(session: TimelineSession): string {
  return [...new Set(session.overlapsWith.map((o) => AGENT_SHORT[o.agent] ?? o.agent))].join(", ");
}

/** The timeline as a readable day-by-day listing for a terminal. */
export function timelineText(timeline: ActivityTimeline, folderName = path.basename(timeline.root) || timeline.root): string {
  const plural = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
  const who = timeline.agent === "auto" ? "" : ` for ${AGENT_SHORT[timeline.agent] ?? timeline.agent}`;
  const scope = timeline.windowDays !== null ? ` in the last ${plural(timeline.windowDays, "day")}` : "";
  if (timeline.total === 0) return `No agent sessions found for ${folderName}${who}${scope}.`;
  const out: string[] = [];
  out.push(`Activity timeline in ${folderName}${who}${scope}: ${plural(timeline.total, "session")} over ${plural(timeline.days.length, "day")}, oldest first.`);
  const all = timeline.days.flatMap((d) => d.sessions);
  const rangeWidth = Math.max(...all.map((s) => timeRange(s).length));
  const agentWidth = Math.max(...all.map((s) => (AGENT_SHORT[s.agent] ?? s.agent).length));
  for (const day of timeline.days) {
    out.push("");
    out.push(`${day.date}  (${plural(day.sessions.length, "session")})`);
    for (const s of day.sessions) {
      const label = AGENT_SHORT[s.agent] ?? s.agent;
      const prompts = s.prompts === null ? "prompts -" : plural(s.prompts, "prompt");
      const counts = `${prompts}, ${plural(s.filesChanged, "file")} changed, ${plural(s.commands, "command")}`;
      const overlap = s.overlap ? `  [overlap: ${overlapNames(s)}]` : "";
      out.push(`  ${timeRange(s).padEnd(rangeWidth)}  ${label.padEnd(agentWidth)}  ${counts}${overlap}  ${s.title}`);
    }
  }
  out.push("");
  out.push("Files changed = files edited in the folder plus files its shell commands changed (from git).");
  out.push("Overlap = another agent's session ran at the same time. Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter).");
  return out.join("\n");
}
