/**
 * This week's activity at a glance (`vibe-atlas weekly`).
 *
 * `digest` lays out every session of a period; `stats` sums them per agent; `heatmap` counts
 * them by weekday and hour; `weekly` is the short summary: over the last N days (7 by default)
 * it answers "how did the week go?" without listing a single session:
 *
 * - per day: how many sessions, which agents were seen, prompts, files touched, commands and
 *   active time;
 * - agents seen: sessions, days, prompts, files touched and commands for each agent;
 * - files touched: how many distinct files, and the ones touched by the most sessions;
 * - top commands: the programs the agents ran most (the `commands` ranking, top 5);
 * - highlights: the busiest day, weekday and hour, the busiest agent, the top command and file,
 *   and the longest session.
 *
 * It reuses the session rows `listSessions` already builds (`promptCounts: true`, `paths: true`,
 * `commandLines: true`) and `buildCommands` for the commands: no new queries. Files touched are
 * the files edited in the folder plus files shell commands changed (from git), the same set
 * `digest` and `report` count. The window is the same as `digest`/`stats`: sessions whose
 * interval intersects `[now - days, now]`, grouped under the local day they started.
 *
 * Privacy: counts, times, file paths, program names and masked example command lines, plus the
 * longest session's title; never a prompt, file contents or any other command line. Paths,
 * titles and examples pass `scrub` (secrets masked, the home folder written `~`) at build time,
 * so text, JSON, Markdown and HTML all carry the masked values.
 *
 * The same summary can be written as a file to open: {@link weeklyHtml} is one self-contained
 * page through the digest helpers (inline CSS by hash in a Content-Security-Policy, no scripts,
 * nothing loaded, every value escaped, print-friendly) and {@link weeklyMarkdown} is Markdown.
 */
import os from "node:os";
import path from "node:path";
import { buildCommands, EXAMPLE_MAX, MAX_COMMANDS_LIMIT, type CommandActivity } from "./activity-commands.ts";
import { agentLabel, DIGEST_STYLE, escHtml, htmlDocument, mdCell, mdCode, pluralCount } from "./activity-digest.ts";
import { WEEKDAY_LONG, WEEKDAY_SHORT } from "./activity-heatmap.ts";
import { intervalOf, localDay } from "./activity-timeline.ts";
import { scrub } from "./recap-export.ts";
import { took } from "./session-list.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

export type WeeklyAgentName = SessionRow["agent"];

/** One local day with sessions in the period. */
export interface WeeklyDay {
  /** Local calendar day (`YYYY-MM-DD`) the day's sessions started on. */
  date: string;
  /** 0 = Monday ... 6 = Sunday. */
  weekday: number;
  sessions: number;
  /** Agents seen that day, sorted by agent id. */
  agents: WeeklyAgentName[];
  /** Prompts typed by the person, summed; null when none of the day's readers counts them. */
  prompts: number | null;
  /** Files edited in the folder plus files its shell commands changed, summed. */
  filesChanged: number;
  /** Distinct files touched that day. */
  filesTouched: number;
  commands: number;
  /** Sum of the day's session lengths. */
  activeMs: number;
}

/** One agent seen in the period. */
export interface WeeklyAgent {
  agent: WeeklyAgentName;
  sessions: number;
  /** Distinct local days the agent's sessions started on. */
  days: number;
  prompts: number | null;
  filesChanged: number;
  /** Distinct files the agent's sessions touched. */
  filesTouched: number;
  commands: number;
}

/** A file and how many sessions touched it in the period. */
export interface WeeklyFile {
  /** Relative to the folder, scrubbed (home folder `~`, secrets masked). */
  path: string;
  /** Sessions that touched the file (each session counts once per file). */
  touches: number;
  /** Agents whose sessions touched it, sorted by agent id. */
  agents: WeeklyAgentName[];
}

export interface WeeklyTotals {
  sessions: number;
  prompts: number | null;
  filesChanged: number;
  /** Distinct files touched in the period. */
  filesTouched: number;
  commands: number;
  activeDays: number;
  totalSessionMs: number;
  averageSessionLengthMs: number | null;
  firstActivity: number | null;
  lastActivity: number | null;
}

/** The period's stand-outs; null where the period has nothing to point at. */
export interface WeeklyHighlights {
  /** The day with the most sessions (ties: earliest date). */
  busiestDay: { date: string; sessions: number } | null;
  /** The local weekday (0 = Monday ... 6 = Sunday) with the most session starts (ties: earliest in the week). */
  busiestWeekday: { weekday: number; sessions: number } | null;
  /** The local hour (0..23) with the most session starts (ties: earliest hour). */
  busiestHour: { hour: number; sessions: number } | null;
  /** The agent with the most sessions (the first `agents` row). */
  busiestAgent: { agent: WeeklyAgentName; sessions: number } | null;
  /** The program run most (the first `topCommands` entry). */
  topCommand: { program: string; count: number } | null;
  /** The file touched by the most sessions (the first `topFiles` entry). */
  topFile: { path: string; touches: number } | null;
  /** The longest session by duration (ties: earliest start, then id); title scrubbed. */
  longestSession: { id: string; agent: WeeklyAgentName; title: string; durationMs: number } | null;
}

export interface ActivityWeekly {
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
  days: WeeklyDay[];
  /** Agents seen, busiest first (sessions, files changed, commands, agent id). */
  agents: WeeklyAgent[];
  totals: WeeklyTotals;
  /** Shell commands counted in the period, all programs (the `commands` total). */
  commandsTotal: number;
  /** The programs run most, ranked by count then name, at most `topCommands` (default 5). */
  topCommands: CommandActivity[];
  /** Files touched by the most sessions, most first (ties: path), at most `topFiles` (default 5). */
  topFiles: WeeklyFile[];
  highlights: WeeklyHighlights;
  ms: number;
}

export interface WeeklyOptions {
  /** The agent filter (`auto`: every agent). */
  agent?: Agent | "auto";
  /** The period, in days (default {@link DEFAULT_WEEKLY_DAYS}). */
  days?: number;
  /** Unix ms "now" for the window (tests). */
  now?: number;
  /** The home folder written `~` (default: this user's). */
  home?: string;
  /** Most top files kept (default {@link DEFAULT_WEEKLY_TOP_FILES}). */
  topFiles?: number;
  /** Most top commands kept (default {@link DEFAULT_WEEKLY_TOP_COMMANDS}). */
  topCommands?: number;
}

const DAY_MS = 86_400_000;
/** The period the weekly summary covers when `--days` is not given: this week. */
export const DEFAULT_WEEKLY_DAYS = 7;
/** Top files listed unless `topFiles` is set. */
export const DEFAULT_WEEKLY_TOP_FILES = 5;
/** Top commands listed unless `topCommands` is set. */
export const DEFAULT_WEEKLY_TOP_COMMANDS = 5;

/** The local weekday of a Unix ms time: 0 = Monday ... 6 = Sunday. */
export function localWeekday(ms: number): number {
  return (new Date(ms).getDay() + 6) % 7;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function weekdayOfDate(date: string): number {
  // The day string is a local calendar day; noon avoids any DST edge at midnight.
  const [y, m, d] = date.split("-").map(Number);
  return localWeekday(new Date(y!, m! - 1, d!, 12).getTime());
}

interface DayAcc {
  date: string;
  weekday: number;
  sessions: number;
  agents: Set<WeeklyAgentName>;
  prompts: number | null;
  filesChanged: number;
  files: Set<string>;
  commands: number;
  activeMs: number;
}

interface AgentAcc {
  agent: WeeklyAgentName;
  sessions: number;
  days: Set<string>;
  prompts: number | null;
  filesChanged: number;
  files: Set<string>;
  commands: number;
  totalMs: number;
  first: number;
  last: number;
}

/**
 * Builds the weekly summary from session rows (newest-first rows from `listSessions` with
 * `promptCounts: true`, `paths: true` and `commandLines: true`, or any order). Sessions are kept
 * when their interval intersects `[now - days, now]` and they match `agent`; a session is
 * grouped under the local day it started.
 */
export function buildWeekly(root: string, rows: readonly SessionRow[], options: WeeklyOptions = {}): ActivityWeekly {
  const t0 = performance.now();
  const agent = options.agent ?? "auto";
  const days = options.days ?? DEFAULT_WEEKLY_DAYS;
  const now = options.now ?? Date.now();
  const home = options.home ?? os.homedir();
  const topFilesLimit = Math.max(0, Math.floor(options.topFiles ?? DEFAULT_WEEKLY_TOP_FILES));
  const topCommandsLimit = Math.max(0, Math.floor(options.topCommands ?? DEFAULT_WEEKLY_TOP_COMMANDS));
  const cutoff = now - days * DAY_MS;

  const byDay = new Map<string, DayAcc>();
  const byAgent = new Map<WeeklyAgentName, AgentAcc>();
  const fileTouches = new Map<string, { touches: number; agents: Set<WeeklyAgentName> }>();
  const byWeekday = Array<number>(7).fill(0);
  const byHour = Array<number>(24).fill(0);
  const allDays = new Set<string>();
  let sessions = 0;
  let prompts: number | null = null;
  let filesChanged = 0;
  let commands = 0;
  let totalMs = 0;
  let first: number | null = null;
  let last: number | null = null;
  let longest: { id: string; agent: WeeklyAgentName; title: string; durationMs: number; start: number } | null = null;

  for (const row of rows) {
    if (agent !== "auto" && row.agent !== agent) continue;
    const { start, end } = intervalOf(row);
    if (!(end >= cutoff && start <= now)) continue;
    const changed = row.edited + (row.byCommands ?? 0);
    const duration = end - start;
    const day = localDay(start);
    const weekday = localWeekday(start);
    const hour = new Date(start).getHours();
    const maskedFiles = [...new Set((row.files ?? []).map((f) => scrub(f, home)))].sort();
    sessions++;
    filesChanged += changed;
    commands += row.commands;
    totalMs += duration;
    allDays.add(day);
    byWeekday[weekday]!++;
    byHour[hour]!++;
    if (row.prompts !== undefined && row.prompts !== null) prompts = (prompts ?? 0) + row.prompts;
    if (first === null || start < first) first = start;
    if (last === null || end > last) last = end;
    if (longest === null || duration > longest.durationMs || (duration === longest.durationMs && (start < longest.start || (start === longest.start && row.id < longest.id)))) {
      longest = { id: row.id, agent: row.agent, title: scrub(row.title, home), durationMs: duration, start };
    }

    let d = byDay.get(day);
    if (!d) {
      d = { date: day, weekday, sessions: 0, agents: new Set(), prompts: null, filesChanged: 0, files: new Set(), commands: 0, activeMs: 0 };
      byDay.set(day, d);
    }
    d.sessions++;
    d.agents.add(row.agent);
    d.prompts = row.prompts !== undefined && row.prompts !== null ? (d.prompts ?? 0) + row.prompts : d.prompts;
    d.filesChanged += changed;
    for (const f of maskedFiles) d.files.add(f);
    d.commands += row.commands;
    d.activeMs += duration;

    let a = byAgent.get(row.agent);
    if (!a) {
      a = { agent: row.agent, sessions: 0, days: new Set(), prompts: null, filesChanged: 0, files: new Set(), commands: 0, totalMs: 0, first: start, last: end };
      byAgent.set(row.agent, a);
    }
    a.sessions++;
    a.days.add(day);
    a.prompts = row.prompts !== undefined && row.prompts !== null ? (a.prompts ?? 0) + row.prompts : a.prompts;
    a.filesChanged += changed;
    for (const f of maskedFiles) a.files.add(f);
    a.commands += row.commands;
    a.totalMs += duration;
    if (start < a.first) a.first = start;
    if (end > a.last) a.last = end;

    for (const f of maskedFiles) {
      let entry = fileTouches.get(f);
      if (!entry) {
        entry = { touches: 0, agents: new Set() };
        fileTouches.set(f, entry);
      }
      entry.touches++;
      entry.agents.add(row.agent);
    }
  }

  const daysOut: WeeklyDay[] = [...byDay.values()]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((d) => ({
      date: d.date,
      weekday: d.weekday,
      sessions: d.sessions,
      agents: [...d.agents].sort(),
      prompts: d.prompts,
      filesChanged: d.filesChanged,
      filesTouched: d.files.size,
      commands: d.commands,
      activeMs: d.activeMs,
    }));

  const agents: WeeklyAgent[] = [...byAgent.values()]
    .map((a) => ({
      agent: a.agent,
      sessions: a.sessions,
      days: a.days.size,
      prompts: a.prompts,
      filesChanged: a.filesChanged,
      filesTouched: a.files.size,
      commands: a.commands,
    }))
    .sort(
      (a, b) =>
        b.sessions - a.sessions ||
        b.filesChanged - a.filesChanged ||
        b.commands - a.commands ||
        (a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0),
    );

  const topFiles: WeeklyFile[] = [...fileTouches.entries()]
    .map(([file, entry]) => ({ path: file, touches: entry.touches, agents: [...entry.agents].sort() }))
    .sort((a, b) => b.touches - a.touches || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .slice(0, topFilesLimit);

  // The full ranking (capped at the commands limit, 100) then cut to `topCommands`, so the text
  // can say how many programs there are; the top entries are the same `commands` would return.
  const cmdResult = buildCommands(rows, { agent, days, now, limit: MAX_COMMANDS_LIMIT, home });
  const topCommands = cmdResult.commands.slice(0, Math.min(topCommandsLimit, MAX_COMMANDS_LIMIT));

  let busiestDay: WeeklyHighlights["busiestDay"] = null;
  for (const d of daysOut) if (busiestDay === null || d.sessions > busiestDay.sessions) busiestDay = { date: d.date, sessions: d.sessions };
  let busiestWeekday: WeeklyHighlights["busiestWeekday"] = null;
  for (let w = 0; w < 7; w++) if (byWeekday[w]! > 0 && (busiestWeekday === null || byWeekday[w]! > busiestWeekday.sessions)) busiestWeekday = { weekday: w, sessions: byWeekday[w]! };
  let busiestHour: WeeklyHighlights["busiestHour"] = null;
  for (let h = 0; h < 24; h++) if (byHour[h]! > 0 && (busiestHour === null || byHour[h]! > busiestHour.sessions)) busiestHour = { hour: h, sessions: byHour[h]! };

  const highlights: WeeklyHighlights = {
    busiestDay,
    busiestWeekday,
    busiestHour,
    busiestAgent: agents[0] ? { agent: agents[0].agent, sessions: agents[0].sessions } : null,
    topCommand: topCommands[0] ? { program: topCommands[0].program, count: topCommands[0].count } : null,
    topFile: topFiles[0] ? { path: topFiles[0].path, touches: topFiles[0].touches } : null,
    longestSession: longest ? { id: longest.id, agent: longest.agent, title: longest.title, durationMs: longest.durationMs } : null,
  };

  return {
    root,
    agent,
    windowDays: days,
    from: cutoff,
    to: now,
    total: sessions,
    days: daysOut,
    agents,
    totals: {
      sessions,
      prompts,
      filesChanged,
      filesTouched: fileTouches.size,
      commands,
      activeDays: allDays.size,
      totalSessionMs: totalMs,
      averageSessionLengthMs: sessions > 0 ? Math.round(totalMs / sessions) : null,
      firstActivity: first,
      lastActivity: last,
    },
    commandsTotal: cmdResult.total,
    topCommands,
    topFiles,
    highlights,
    ms: Math.round(performance.now() - t0),
  };
}

// ---------------------------------------------------------------------------------------------
// Text, Markdown and one self-contained HTML page

export interface WeeklyRenderOptions {
  /** Vibe Atlas version, for the footer. */
  version?: string;
  /** The home folder to write as `~` (default: this user's). */
  home?: string;
}

function weeklyWho(weekly: ActivityWeekly): string {
  return weekly.agent === "auto" ? "" : ` for ${agentLabel(weekly.agent)}`;
}

function weeklyScope(weekly: ActivityWeekly): string {
  return ` in the last ${pluralCount(weekly.windowDays, "day")}`;
}

function weeklyFolder(weekly: ActivityWeekly, folderName: string | undefined, home: string): string {
  return scrub(folderName || path.basename(weekly.root) || weekly.root, home);
}

function weeklyTitle(weekly: ActivityWeekly, folder: string): string {
  return `Weekly activity in ${folder}${weeklyWho(weekly)}${weeklyScope(weekly)}`;
}

function weeklyEmptyMessage(weekly: ActivityWeekly, folder: string): string {
  return `No agent sessions found for ${folder}${weeklyWho(weekly)}${weeklyScope(weekly)}.`;
}

function weeklySummary(weekly: ActivityWeekly): string {
  const t = weekly.totals;
  const bits = [`${pluralCount(weekly.total, "session")} over ${pluralCount(weekly.days.length, "day")} by ${pluralCount(weekly.agents.length, "agent")}`];
  if (t.prompts !== null) bits.push(pluralCount(t.prompts, "prompt"));
  bits.push(`${pluralCount(t.filesTouched, "file")} touched`, pluralCount(t.commands, "command"));
  return bits.join(" · ");
}

function weeklyFooter(version: string | undefined, weekly: ActivityWeekly, html: boolean): string {
  const date = new Date(weekly.to).toISOString().slice(0, 10);
  const made = html
    ? `Made with <code>vibe-atlas weekly</code>${version ? ` ${escHtml(version)}` : ""} on ${date}.`
    : `Made with \`vibe-atlas weekly\`${version ? ` ${version}` : ""} on ${date}.`;
  const privacy = "Counts, times, file paths, program names and masked examples only: no prompts, file contents or other command lines; tokens and keys masked; the home folder written `~`.";
  if (!html) return `${made} ${privacy}`;
  return `${made} ${privacy.replace("`~`", "<code>~</code>")} This file loads nothing and runs no scripts.`;
}

const NOTES = [
  "Files touched = files edited in the folder plus files its shell commands changed (from git); a file is counted once per day and once in the period's total.",
  'Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); "-" where the agent\'s reader does not. Days are local days sessions started on; hours are local time.',
  `Command examples are masked (secrets masked, the home folder written ~); counts and one example per program, cut to ${EXAMPLE_MAX} characters.`,
];

const promptCell = (prompts: number | null): string => (prompts === null ? "-" : String(prompts));

function highlightLines(weekly: ActivityWeekly): string[] {
  const h = weekly.highlights;
  const out: string[] = [];
  if (h.busiestDay) out.push(`Busiest day: ${h.busiestDay.date} (${WEEKDAY_SHORT[weekdayOfDate(h.busiestDay.date)]!}), ${pluralCount(h.busiestDay.sessions, "session")}.`);
  if (h.busiestWeekday) out.push(`Busiest weekday: ${WEEKDAY_LONG[h.busiestWeekday.weekday]!}, ${pluralCount(h.busiestWeekday.sessions, "session")}.`);
  if (h.busiestHour) out.push(`Busiest hour: ${pad2(h.busiestHour.hour)}:00, ${pluralCount(h.busiestHour.sessions, "session")}.`);
  if (h.busiestAgent) out.push(`Busiest agent: ${agentLabel(h.busiestAgent.agent)}, ${pluralCount(h.busiestAgent.sessions, "session")}.`);
  if (h.topCommand) out.push(`Top command: ${h.topCommand.program}, ${pluralCount(h.topCommand.count, "run")}.`);
  if (h.topFile) out.push(`Top file: ${h.topFile.path}, ${pluralCount(h.topFile.touches, "session")}.`);
  if (h.longestSession) out.push(`Longest session: ${agentLabel(h.longestSession.agent)}, ${took(h.longestSession.durationMs)}, "${h.longestSession.title}".`);
  return out;
}

/** The weekly summary as compact sections for a terminal. */
export function weeklyText(weekly: ActivityWeekly, folderName = path.basename(weekly.root) || weekly.root): string {
  if (weekly.total === 0) return `No agent sessions found for ${folderName}${weeklyWho(weekly)}${weeklyScope(weekly)}.`;
  const t = weekly.totals;
  const out: string[] = [];
  out.push(`${weeklyTitle(weekly, folderName)}: ${pluralCount(weekly.total, "session")} over ${pluralCount(weekly.days.length, "day")} by ${pluralCount(weekly.agents.length, "agent")}.`);
  out.push("");

  // By day: session counts, agents seen that day, prompts, files touched, commands and active time.
  out.push("By day");
  const dayHeader = ["date", "day", "sessions", "agents", "prompts", "files touched", "commands", "active"];
  const agentLabels = (ids: readonly WeeklyAgentName[]): string => ids.map((id) => agentLabel(id)).join(", ");
  const dayCells = weekly.days.map((d) => [
    d.date,
    WEEKDAY_SHORT[d.weekday]!,
    String(d.sessions),
    agentLabels(d.agents),
    promptCell(d.prompts),
    String(d.filesTouched),
    String(d.commands),
    took(d.activeMs),
  ]);
  dayCells.push([
    "Total",
    "",
    String(t.sessions),
    String(weekly.agents.length),
    promptCell(t.prompts),
    String(t.filesTouched),
    String(t.commands),
    took(t.totalSessionMs),
  ]);
  const dayWidths = dayHeader.map((h, c) => Math.max(h.length, ...dayCells.map((row) => row[c]!.length)));
  const dayRight = new Set([2, 4, 5, 6, 7]);
  const fmtDay = (row: string[]) =>
    row.map((cell, c) => (c === row.length - 1 ? cell : dayRight.has(c) ? cell.padStart(dayWidths[c]!) : cell.padEnd(dayWidths[c]!))).join("  ").trimEnd();
  out.push(`  ${fmtDay(dayHeader)}`);
  for (const row of dayCells) out.push(`  ${fmtDay(row)}`);
  out.push("");

  // Agents seen.
  out.push("Agents seen");
  const agentHeader = ["agent", "sessions", "days", "prompts", "files touched", "commands"];
  const agentCells = weekly.agents.map((a) => [
    agentLabel(a.agent),
    String(a.sessions),
    String(a.days),
    promptCell(a.prompts),
    String(a.filesTouched),
    String(a.commands),
  ]);
  const agentWidths = agentHeader.map((h, c) => Math.max(h.length, ...agentCells.map((row) => row[c]!.length)));
  const fmtAgent = (row: string[]) =>
    row.map((cell, c) => (c === 0 ? cell.padEnd(agentWidths[c]!) : cell.padStart(agentWidths[c]!))).join("  ").trimEnd();
  out.push(`  ${fmtAgent(agentHeader)}`);
  for (const row of agentCells) out.push(`  ${fmtAgent(row)}`);
  out.push("");

  // Files touched.
  if (weekly.topFiles.length === 0) {
    out.push("Files touched: none");
  } else {
    const more = t.filesTouched > weekly.topFiles.length ? `, top ${weekly.topFiles.length} shown` : "";
    out.push(`Files touched: ${pluralCount(t.filesTouched, "file")}${more}`);
    const fileHeader = ["sessions", "agents", "path"];
    const fileCells = weekly.topFiles.map((f) => [String(f.touches), agentLabels(f.agents), f.path]);
    const fileWidths = fileHeader.map((h, c) => Math.max(h.length, ...fileCells.map((row) => row[c]!.length)));
    const fmtFile = (row: string[]) =>
      row.map((cell, c) => (c === row.length - 1 ? cell : c === 0 ? cell.padStart(fileWidths[c]!) : cell.padEnd(fileWidths[c]!))).join("  ").trimEnd();
    out.push(`  ${fmtFile(fileHeader)}`);
    for (const row of fileCells) out.push(`  ${fmtFile(row)}`);
  }
  out.push("");

  // Top commands.
  if (weekly.topCommands.length === 0) {
    out.push(`Top commands: ${pluralCount(weekly.commandsTotal, "command")}`);
  } else {
    out.push(`Top commands: ${pluralCount(weekly.commandsTotal, "command")}, top ${weekly.topCommands.length} ${weekly.topCommands.length === 1 ? "program" : "programs"}`);
    const cmdHeader = ["#", "program", "count", "sessions", "example"];
    const cmdCells = weekly.topCommands.map((c, i) => [String(i + 1), c.program, String(c.count), String(c.sessions), c.example]);
    const cmdWidths = cmdHeader.map((h, c) => Math.max(h.length, ...cmdCells.map((row) => row[c]!.length)));
    const cmdRight = new Set([0, 2, 3]);
    const fmtCmd = (row: string[]) =>
      row.map((cell, c) => (c === row.length - 1 ? cell : cmdRight.has(c) ? cell.padStart(cmdWidths[c]!) : cell.padEnd(cmdWidths[c]!))).join("  ").trimEnd();
    out.push(`  ${fmtCmd(cmdHeader)}`);
    for (const row of cmdCells) out.push(`  ${fmtCmd(row)}`);
  }
  out.push("");

  // Highlights.
  out.push("Highlights");
  for (const line of highlightLines(weekly)) out.push(`  ${line}`);
  out.push("");
  for (const note of NOTES) out.push(note);
  return out.join("\n");
}

/** The weekly summary as a Markdown document (`vibe-atlas weekly --md <file>`). */
export function weeklyMarkdown(weekly: ActivityWeekly, folderName?: string, options: WeeklyRenderOptions = {}): string {
  const home = options.home ?? os.homedir();
  const folder = weeklyFolder(weekly, folderName, home);
  const title = weeklyTitle(weekly, folder);
  const out: string[] = [`# ${mdCell(title)}`, ""];
  if (weekly.total === 0) {
    out.push(mdCell(weeklyEmptyMessage(weekly, folder)), "");
  } else {
    const t = weekly.totals;
    out.push(`${mdCell(weeklySummary(weekly))}.`, "");

    out.push("## By day", "", "| Date | Day | Sessions | Agents | Prompts | Files touched | Commands | Active |", "|---|---|--:|---|--:|--:|--:|--:|");
    for (const d of weekly.days) {
      out.push(
        `| ${d.date} | ${WEEKDAY_SHORT[d.weekday]!} | ${d.sessions} | ${mdCell(d.agents.map((a) => agentLabel(a)).join(", "))} | ${promptCell(d.prompts)} | ${d.filesTouched} | ${d.commands} | ${mdCell(took(d.activeMs))} |`,
      );
    }
    out.push(
      `| **Total** |  | **${t.sessions}** | **${weekly.agents.length}** | **${promptCell(t.prompts)}** | **${t.filesTouched}** | **${t.commands}** | **${mdCell(took(t.totalSessionMs))}** |`,
      "",
    );

    out.push("## Agents seen", "", "| Agent | Sessions | Days | Prompts | Files touched | Commands |", "|---|--:|--:|--:|--:|--:|");
    for (const a of weekly.agents) {
      out.push(`| ${mdCell(agentLabel(a.agent))} | ${a.sessions} | ${a.days} | ${promptCell(a.prompts)} | ${a.filesTouched} | ${a.commands} |`);
    }
    out.push("");

    out.push("## Files touched", "");
    if (weekly.topFiles.length === 0) {
      out.push("(none)", "");
    } else {
      out.push("| Sessions | Agents | File |", "--:|---|---|");
      for (const f of weekly.topFiles) out.push(`| ${f.touches} | ${mdCell(f.agents.map((a) => agentLabel(a)).join(", "))} | ${mdCode(f.path)} |`);
      out.push("");
    }

    out.push("## Top commands", "");
    if (weekly.topCommands.length === 0) {
      out.push("(none)", "");
    } else {
      out.push("| # | Program | Count | Sessions | Example |", "--:|---|---:|--:|---|");
      weekly.topCommands.forEach((c, i) => out.push(`| ${i + 1} | ${mdCell(c.program)} | ${c.count} | ${c.sessions} | ${mdCode(c.example)} |`));
      out.push("");
    }

    out.push("## Highlights", "");
    for (const line of highlightLines(weekly)) out.push(`- ${mdCell(line)}`);
    out.push("");
    for (const note of NOTES) out.push(note);
    out.push("");
  }
  out.push("---", "", weeklyFooter(options.version, weekly, false));
  return `${out.join("\n")}\n`;
}

/**
 * The weekly summary as one self-contained, script-free, print-friendly HTML page
 * (`vibe-atlas weekly --html <file>`): the day table, the agents table, the top files and top
 * commands tables and the highlights list, through the digest's page shell and inline styles.
 */
export function weeklyHtml(weekly: ActivityWeekly, folderName?: string, options: WeeklyRenderOptions = {}): string {
  const home = options.home ?? os.homedir();
  const folder = weeklyFolder(weekly, folderName, home);
  const title = weeklyTitle(weekly, folder);
  const body: string[] = [`<h1>${escHtml(title)}</h1>`];
  if (weekly.total === 0) {
    body.push(`<p class="empty">${escHtml(weeklyEmptyMessage(weekly, folder))}</p>`);
  } else {
    const t = weekly.totals;
    body.push(`<p class="sub">${escHtml(`${weeklySummary(weekly)}.`)}</p>`);

    const dayRows = weekly.days
      .map(
        (d) =>
          `<tr><td>${escHtml(d.date)}</td><td>${escHtml(WEEKDAY_SHORT[d.weekday]!)}</td><td class="num">${d.sessions}</td><td>${escHtml(d.agents.map((a) => agentLabel(a)).join(", "))}</td><td class="num">${promptCell(d.prompts)}</td><td class="num">${d.filesTouched}</td><td class="num">${d.commands}</td><td class="num">${escHtml(took(d.activeMs))}</td></tr>`,
      )
      .join("\n");
    const totalRow = `<tr><td><b>Total</b></td><td></td><td class="num"><b>${t.sessions}</b></td><td><b>${weekly.agents.length}</b></td><td class="num"><b>${promptCell(t.prompts)}</b></td><td class="num"><b>${t.filesTouched}</b></td><td class="num"><b>${t.commands}</b></td><td class="num"><b>${escHtml(took(t.totalSessionMs))}</b></td></tr>`;
    body.push(
      `<section aria-labelledby="h-days"><h2 id="h-days">By day</h2><table><thead><tr><th>Date</th><th>Day</th><th class="num">Sessions</th><th>Agents</th><th class="num">Prompts</th><th class="num">Files touched</th><th class="num">Commands</th><th class="num">Active</th></tr></thead><tbody>\n${dayRows}\n${totalRow}\n</tbody></table></section>`,
    );

    const agentRows = weekly.agents
      .map(
        (a) =>
          `<tr><td>${escHtml(agentLabel(a.agent))}</td><td class="num">${a.sessions}</td><td class="num">${a.days}</td><td class="num">${promptCell(a.prompts)}</td><td class="num">${a.filesTouched}</td><td class="num">${a.commands}</td></tr>`,
      )
      .join("\n");
    body.push(
      `<section aria-labelledby="h-agents"><h2 id="h-agents">Agents seen</h2><table><thead><tr><th>Agent</th><th class="num">Sessions</th><th class="num">Days</th><th class="num">Prompts</th><th class="num">Files touched</th><th class="num">Commands</th></tr></thead><tbody>\n${agentRows}\n</tbody></table></section>`,
    );

    if (weekly.topFiles.length === 0) {
      body.push(`<section aria-labelledby="h-files"><h2 id="h-files">Files touched</h2><p class="note">(none)</p></section>`);
    } else {
      const fileRows = weekly.topFiles
        .map((f) => `<tr><td class="num">${f.touches}</td><td>${escHtml(f.agents.map((a) => agentLabel(a)).join(", "))}</td><td class="path">${escHtml(f.path)}</td></tr>`)
        .join("\n");
      body.push(
        `<section aria-labelledby="h-files"><h2 id="h-files">Files touched</h2><table><thead><tr><th class="num">Sessions</th><th>Agents</th><th>File</th></tr></thead><tbody>\n${fileRows}\n</tbody></table></section>`,
      );
    }

    if (weekly.topCommands.length === 0) {
      body.push(`<section aria-labelledby="h-commands"><h2 id="h-commands">Top commands</h2><p class="note">(none)</p></section>`);
    } else {
      const cmdRows = weekly.topCommands
        .map((c, i) => `<tr><td class="num">${i + 1}</td><td>${escHtml(c.program)}</td><td class="num">${c.count}</td><td class="num">${c.sessions}</td><td class="path">${escHtml(c.example)}</td></tr>`)
        .join("\n");
      body.push(
        `<section aria-labelledby="h-commands"><h2 id="h-commands">Top commands</h2><table><thead><tr><th class="num">#</th><th>Program</th><th class="num">Count</th><th class="num">Sessions</th><th>Example</th></tr></thead><tbody>\n${cmdRows}\n</tbody></table></section>`,
      );
    }

    const lines = highlightLines(weekly).map((line) => `<li>${escHtml(line)}</li>`).join("\n");
    body.push(`<section aria-labelledby="h-highlights"><h2 id="h-highlights">Highlights</h2><ul>\n${lines}\n</ul></section>`);

    for (const note of NOTES) body.push(`<p class="note">${escHtml(note)}</p>`);
  }
  return htmlDocument(title, body, weeklyFooter(options.version, weekly, true), { version: options.version, style: DIGEST_STYLE });
}

/** Aliases matching `digestMarkdownDoc` / `digestHtmlDoc`. */
export const weeklyMarkdownDoc = weeklyMarkdown;
export const weeklyHtmlDoc = weeklyHtml;
