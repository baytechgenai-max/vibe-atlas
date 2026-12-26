/**
 * When your agents work: activity by weekday and hour (`vibe-atlas heatmap`, MCP
 * `activity_heatmap`).
 *
 * Over the last N days (30 by default), the sessions recorded for a folder are counted by the
 * local weekday and hour of day each session started: a 7x24 grid (Mon-Sun rows, 00-23 columns)
 * with a scale legend, totals per weekday and per hour, and the busiest hour and weekday.
 *
 * It reuses the existing session scan (`listSessions`): no new queries. The session scan records
 * each session's start and end, not its prompts' timestamps, so the unit is sessions: each
 * session counts once, at its start time (local). Sessions are kept when they were running inside
 * the window `[now - days, now]`, the same way as `timeline` and `stats`.
 *
 * Privacy is the sessions list's: counts and times only; never a prompt, a title, a command line
 * or a file path.
 */
import { intervalOf } from "./activity-timeline.ts";
import { AGENT_SHORT } from "./session-list.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

/** The period covered when `--days` is not given. */
export const DEFAULT_HEATMAP_DAYS = 30;

/** What one cell counts: a session, at its local start time (the session scan has no prompt times). */
export const HEATMAP_UNIT = "sessions" as const;
export type HeatmapUnit = typeof HEATMAP_UNIT;

/** Row labels, Monday first. */
export const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export const WEEKDAY_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** 0 = no activity, then four shades by quartile of the busiest cell. */
export const HEATMAP_SHADES = ["·", "░", "▒", "▓", "█"] as const;

export interface HeatmapCell {
  /** 0 = Monday ... 6 = Sunday. */
  weekday: number;
  /** Local hour of day, 0..23. */
  hour: number;
  count: number;
}

export interface HeatmapTotals {
  /** Sessions per weekday, Monday first (7 numbers). */
  byWeekday: number[];
  /** Sessions per hour of day, 0..23 (24 numbers). */
  byHour: number[];
  total: number;
}

export interface ActivityHeatmap {
  /** The `--days` window (always set: the period the feature reports on). */
  windowDays: number;
  /** Unix ms: start of the window. */
  from: number;
  /** Unix ms: end of the window. */
  to: number;
  /** The agent filter used (`auto`: every agent). */
  agent: Agent | "auto";
  unit: HeatmapUnit;
  /** The busiest cell's count (0 when there is no activity). */
  max: number;
  /** Non-zero cells, weekday then hour ascending. */
  cells: HeatmapCell[];
  totals: HeatmapTotals;
}

export interface HeatmapOptions {
  /** The agent filter (`auto`: every agent). */
  agent?: Agent | "auto";
  /** Only sessions that were running in the last N days (default {@link DEFAULT_HEATMAP_DAYS}). */
  days?: number;
  /** Unix ms "now" for the days window (tests). */
  now?: number;
}

const DAY_MS = 86_400_000;
const WEEKDAYS = 7;
const HOURS = 24;

/** The shade for a cell: 0 when empty, else 1..4 by quartile of the busiest cell (`max`). */
export function shadeOf(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  return Math.min(4, Math.ceil((count * 4) / max));
}

/** The local weekday (0 = Monday ... 6 = Sunday) and hour of day (0..23) of a Unix ms time. */
export function localWeekdayHour(ms: number): { weekday: number; hour: number } {
  const d = new Date(ms);
  return { weekday: (d.getDay() + 6) % 7, hour: d.getHours() };
}

/**
 * Counts the folder's session rows by weekday and hour. A session is kept when its interval
 * intersects `[now - days, now]` (as in `buildTimeline` and `buildStats`) and matches `agent`;
 * it counts once, in the local weekday and hour of its start.
 */
export function buildHeatmap(rows: readonly SessionRow[], options: HeatmapOptions = {}): ActivityHeatmap {
  const agent = options.agent ?? "auto";
  const days = options.days ?? DEFAULT_HEATMAP_DAYS;
  const now = options.now ?? Date.now();
  const from = now - days * DAY_MS;
  const grid: number[][] = Array.from({ length: WEEKDAYS }, () => Array<number>(HOURS).fill(0));
  const byWeekday = Array<number>(WEEKDAYS).fill(0);
  const byHour = Array<number>(HOURS).fill(0);
  let total = 0;
  for (const row of rows) {
    if (agent !== "auto" && row.agent !== agent) continue;
    const { start, end } = intervalOf(row);
    if (!(end >= from && start <= now)) continue;
    const { weekday, hour } = localWeekdayHour(start);
    grid[weekday]![hour]!++;
    byWeekday[weekday]!++;
    byHour[hour]!++;
    total++;
  }
  const cells: HeatmapCell[] = [];
  let max = 0;
  for (let weekday = 0; weekday < WEEKDAYS; weekday++) {
    for (let hour = 0; hour < HOURS; hour++) {
      const count = grid[weekday]![hour]!;
      if (count === 0) continue;
      cells.push({ weekday, hour, count });
      if (count > max) max = count;
    }
  }
  return { windowDays: days, from, to: now, agent, unit: HEATMAP_UNIT, max, cells, totals: { byWeekday, byHour, total } };
}

function plural(count: number, word: string): string {
  return `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** The index of the largest value; ties go to the earliest (or -1 when all are zero). */
function busiestIndex(values: readonly number[]): number {
  let best = -1;
  for (let i = 0; i < values.length; i++) {
    if (values[i]! > 0 && (best === -1 || values[i]! > values[best]!)) best = i;
  }
  return best;
}

/** `Scale: · 0  ░ 1–2  ▒ 3–4  ▓ 5–6  █ 7–8`: each shade labels the counts it covers, 0 the empty cell. */
export function heatmapLegend(max: number): string {
  const parts = [`${HEATMAP_SHADES[0]} 0`];
  for (let shade = 1; shade <= 4; shade++) {
    let lo = 0;
    let hi = 0;
    for (let count = 1; count <= max; count++) {
      if (shadeOf(count, max) !== shade) continue;
      if (lo === 0) lo = count;
      hi = count;
    }
    if (lo === 0) continue;
    parts.push(`${HEATMAP_SHADES[shade]} ${lo === hi ? lo : `${lo}–${hi}`}`);
  }
  return `Scale: ${parts.join("  ")}`;
}

/**
 * The heatmap as a 7x24 terminal grid, Monday first and hours 00-23, with the totals column
 * (per weekday) and totals row (per hour), the scale legend, the busiest hour and weekday, and
 * notes. An empty window is one line: `No activity in the last N days.`
 */
export function heatmapText(heatmap: ActivityHeatmap, folderName: string): string {
  const total = heatmap.totals.total;
  if (total === 0) return `No activity in the last ${plural(heatmap.windowDays, "day")}.`;
  const who = heatmap.agent === "auto" ? "" : ` for ${AGENT_SHORT[heatmap.agent] ?? heatmap.agent}`;
  const scope = `in the last ${plural(heatmap.windowDays, "day")}`;
  const count = new Map<string, number>();
  for (const cell of heatmap.cells) count.set(`${cell.weekday}:${cell.hour}`, cell.count);
  const totalWidth = Math.max(5, String(total).length, ...heatmap.totals.byWeekday.map((n) => String(n).length));
  // One lane per hour: a 2-digit hour or a shade, then spacing; wider when an hour total needs it.
  const lane = Math.max(3, String(Math.max(total, ...heatmap.totals.byHour)).length + 1);
  const label = (text: string): string => `  ${text.padEnd(5)} `;
  const lanes = (cell: (hour: number) => string): string => Array.from({ length: HOURS }, (_, hour) => cell(hour)).join("");
  const out: string[] = [];
  out.push(`Activity heatmap in ${folderName}${who} ${scope}: ${plural(total, "session")} by weekday and hour (local time).`);
  out.push("");
  out.push(`${label("")}${lanes((hour) => pad2(hour).padEnd(lane))} ${"Total".padStart(totalWidth)}`);
  for (let weekday = 0; weekday < WEEKDAYS; weekday++) {
    const cells = lanes((hour) => `${HEATMAP_SHADES[shadeOf(count.get(`${weekday}:${hour}`) ?? 0, heatmap.max)]}${" ".repeat(lane - 1)}`);
    out.push(`${label(WEEKDAY_SHORT[weekday]!)}${cells} ${String(heatmap.totals.byWeekday[weekday]!).padStart(totalWidth)}`);
  }
  const hourTotals = lanes((hour) => `${String(heatmap.totals.byHour[hour]!).padStart(lane - 1)} `);
  out.push(`${label("Total")}${hourTotals} ${String(total).padStart(totalWidth)}`);
  out.push("");
  out.push(heatmapLegend(heatmap.max));
  const hour = busiestIndex(heatmap.totals.byHour);
  const weekday = busiestIndex(heatmap.totals.byWeekday);
  out.push(`Busiest hour: ${pad2(hour)}:00 (${plural(heatmap.totals.byHour[hour]!, "session")}).`);
  out.push(`Busiest weekday: ${WEEKDAY_LONG[weekday]} (${plural(heatmap.totals.byWeekday[weekday]!, "session")}).`);
  out.push(`Each session counts once at its local start time; sessions running in the last ${heatmap.windowDays} days are counted. Counts and times only; never prompts, titles, file paths or commands.`);
  return out.join("\n");
}
