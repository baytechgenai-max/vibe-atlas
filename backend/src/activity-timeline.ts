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
 * The same timeline can be written as a file to open (`vibe-atlas timeline --html <file>` or
 * `--md <file>`): {@link timelineHtml} is one self-contained page (inline CSS, no scripts, nothing
 * loaded, every value escaped, print-friendly) and {@link timelineMarkdown} is Markdown. Both
 * render the data {@link buildTimeline} already built: no extra queries beyond reading the files
 * each session touched (`paths: true`) for the files-touched list.
 *
 * Privacy is the sessions list's: counts, times, areas and the title; never a prompt, a command
 * line or a file's content. Titles, paths and the folder pass {@link scrub} in the HTML and
 * Markdown (secrets masked, the home folder written `~`).
 */
import os from "node:os";
import path from "node:path";
import { agentLabel, DIGEST_STYLE, escHtml, htmlDocument, mdCell, mdCodeInline, pluralCount } from "./html-doc.ts";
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
  /**
   * Files touched: files edited in the folder plus files its shell commands changed, sorted. Only
   * with `files: true` (the HTML/Markdown file), so `timeline`'s JSON is unchanged.
   */
  files?: string[];
}

export interface TimelineDay {
  /** Local calendar day (`YYYY-MM-DD`) the day's sessions started on. */
  date: string;
  sessions: TimelineSession[];
  /** Files touched by the day's sessions, sorted. Only with `files: true`. */
  files?: string[];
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
  /**
   * Also keep the files each session and each day touched (from rows read with `paths: true`).
   * Off by default so `timeline`'s JSON and the report are unchanged; the HTML/Markdown file asks
   * for it.
   */
  files?: boolean;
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
      ...(options.files ? { files: [...new Set(row.files ?? [])].sort() } : {}),
    };
    const day = localDay(start);
    const list = byDay.get(day);
    if (list) list.push(session);
    else byDay.set(day, [session]);
  });

  const daysOut: TimelineDay[] = [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, sessions]) => ({
      date,
      sessions,
      ...(options.files ? { files: [...new Set(sessions.flatMap((s) => s.files ?? []))].sort() } : {}),
    }));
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

// ---------------------------------------------------------------------------------------------
// The timeline as a file: Markdown, and one self-contained HTML page (inline CSS, no scripts)

export interface TimelineRenderOptions {
  /** Vibe Atlas version, for the footer. */
  version?: string;
  /** The home folder to write as `~` (default: this user's). */
  home?: string;
  /** When the file was made (Unix ms; default now). */
  now?: number;
}

function timelineWho(timeline: ActivityTimeline): string {
  return timeline.agent === "auto" ? "" : ` for ${agentLabel(timeline.agent)}`;
}

function timelineScope(timeline: ActivityTimeline): string {
  return timeline.windowDays !== null ? ` in the last ${pluralCount(timeline.windowDays, "day")}` : "";
}

function timelineFolder(timeline: ActivityTimeline, folderName: string | undefined, home: string): string {
  return scrub(folderName || path.basename(timeline.root) || timeline.root, home);
}

function timelineTitle(timeline: ActivityTimeline, folder: string): string {
  return `Activity timeline in ${folder}${timelineWho(timeline)}${timelineScope(timeline)}`;
}

function timelineEmptyMessage(timeline: ActivityTimeline, folder: string): string {
  return `No agent sessions found for ${folder}${timelineWho(timeline)}${timelineScope(timeline)}.`;
}

function timelineSummary(timeline: ActivityTimeline): string {
  const sessions = timeline.days.flatMap((d) => d.sessions);
  const agents = new Set(sessions.map((s) => s.agent));
  const prompts = sessions.reduce<number | null>((sum, s) => (s.prompts === null ? sum : (sum ?? 0) + s.prompts), null);
  const filesChanged = sessions.reduce((sum, s) => sum + s.filesChanged, 0);
  const commands = sessions.reduce((sum, s) => sum + s.commands, 0);
  const bits = [`${pluralCount(timeline.total, "session")} over ${pluralCount(timeline.days.length, "day")} by ${pluralCount(agents.size, "agent")}`];
  if (prompts !== null) bits.push(pluralCount(prompts, "prompt"));
  bits.push(`${pluralCount(filesChanged, "file")} changed`, pluralCount(commands, "command"));
  bits.push(`${pluralCount(timeline.overlapCount, "overlapping session")}`);
  return bits.join(" · ");
}

function timelineFooter(options: TimelineRenderOptions, html: boolean): string {
  const date = new Date(options.now ?? Date.now()).toISOString().slice(0, 10);
  const made = html
    ? `Made with <code>vibe-atlas timeline</code>${options.version ? ` ${escHtml(options.version)}` : ""} on ${date}.`
    : `Made with \`vibe-atlas timeline\`${options.version ? ` ${options.version}` : ""} on ${date}.`;
  const privacy = "Paths, counts, times and titles only: no prompts, file contents or command lines; tokens and keys masked; the home folder written `~`.";
  if (!html) return `${made} ${privacy}`;
  return `${made} ${privacy.replace("`~`", "<code>~</code>")} This file loads nothing and runs no scripts.`;
}

const TIMELINE_NOTE_FILES = "Files touched = files edited in the folder plus files its shell commands changed (from git).";
const TIMELINE_NOTE_OVERLAP =
  "Overlap = another agent's session ran at the same time. Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); \"-\" where the agent's reader does not. Days are local days sessions started on.";

const promptCell = (prompts: number | null): string => (prompts === null ? "-" : String(prompts));

/**
 * The timeline as a Markdown document (`vibe-atlas timeline --md <file>`): the title, a summary
 * line, a section per day with its sessions table (time, agent, prompts, files changed, commands,
 * overlap, title) and the files touched that day, then the notes and footer.
 */
export function timelineMarkdown(timeline: ActivityTimeline, folderName?: string, options: TimelineRenderOptions = {}): string {
  const home = options.home ?? os.homedir();
  const folder = timelineFolder(timeline, folderName, home);
  const title = timelineTitle(timeline, folder);
  const out: string[] = [`# ${mdCell(title)}`, ""];
  if (timeline.total === 0) {
    out.push(mdCell(timelineEmptyMessage(timeline, folder)), "");
  } else {
    out.push(`${mdCell(timelineSummary(timeline))}.`, "");
    for (const day of timeline.days) {
      out.push(`## ${day.date} (${pluralCount(day.sessions.length, "session")})`, "");
      out.push("| Time | Agent | Prompts | Files changed | Commands | Overlap | Title |", "|---|---|--:|--:|--:|---|---|");
      for (const s of day.sessions) {
        const overlap = s.overlap ? overlapNames(s) : "-";
        out.push(
          `| ${mdCell(timeRange(s))} | ${mdCell(agentLabel(s.agent))} | ${promptCell(s.prompts)} | ${s.filesChanged} | ${s.commands} | ${mdCell(overlap)} | ${mdCell(scrub(s.title, home))} |`,
        );
      }
      out.push("");
      const files = day.files ?? [];
      out.push(`Files touched: ${files.length > 0 ? files.map((f) => mdCodeInline(scrub(f, home))).join(", ") : "-"}`, "");
    }
    out.push(mdCell(TIMELINE_NOTE_FILES), "", mdCell(TIMELINE_NOTE_OVERLAP), "");
  }
  out.push("---", "", timelineFooter(options, false));
  return `${out.join("\n")}\n`;
}

/**
 * The timeline as one self-contained, script-free, print-friendly HTML page
 * (`vibe-atlas timeline --html <file>`): title with the folder, agent filter and window; a
 * summary line; a section per day with its sessions table (time, agent, prompts, files changed,
 * commands, overlap, title) and the files touched that day; the notes; and the footer. Uses the
 * shared page shell: inline CSS allowed by SHA-256 hash in a CSP (`default-src 'none'`), no
 * scripts, links, images or URLs, every value escaped, titles, paths and the folder scrubbed.
 */
export function timelineHtml(timeline: ActivityTimeline, folderName?: string, options: TimelineRenderOptions = {}): string {
  const home = options.home ?? os.homedir();
  const folder = timelineFolder(timeline, folderName, home);
  const title = timelineTitle(timeline, folder);
  const body: string[] = [`<h1>${escHtml(title)}</h1>`];
  if (timeline.total === 0) {
    body.push(`<p class="empty">${escHtml(timelineEmptyMessage(timeline, folder))}</p>`);
  } else {
    body.push(`<p class="sub">${escHtml(`${timelineSummary(timeline)}.`)}</p>`);
    timeline.days.forEach((day, i) => {
      const rows = day.sessions
        .map((s) => {
          const overlap = s.overlap ? escHtml(overlapNames(s)) : "—";
          return `<tr><td>${escHtml(timeRange(s))}</td><td>${escHtml(agentLabel(s.agent))}</td><td class="num">${promptCell(s.prompts)}</td><td class="num">${s.filesChanged}</td><td class="num">${s.commands}</td><td>${overlap}</td><td>${escHtml(scrub(s.title, home))}</td></tr>`;
        })
        .join("\n");
      const dayFiles = day.files ?? [];
      const files = dayFiles.length > 0 ? dayFiles.map((f) => `<code>${escHtml(scrub(f, home))}</code>`).join(", ") : "—";
      body.push(
        `<section aria-labelledby="h-day-${i}"><h2 id="h-day-${i}">${escHtml(`${day.date} (${pluralCount(day.sessions.length, "session")})`)}</h2><table><thead><tr><th>Time</th><th>Agent</th><th class="num">Prompts</th><th class="num">Files changed</th><th class="num">Commands</th><th>Overlap</th><th>Title</th></tr></thead><tbody>\n${rows}\n</tbody></table><p class="files"><span class="label">Files touched:</span> ${files}</p></section>`,
      );
    });
    body.push(`<p class="note">${escHtml(TIMELINE_NOTE_FILES)}</p>`);
    body.push(`<p class="note">${escHtml(TIMELINE_NOTE_OVERLAP)}</p>`);
  }
  return htmlDocument(title, body, timelineFooter(options, true), { version: options.version, style: DIGEST_STYLE });
}

/** Aliases matching `digestHtmlDoc` / `digestMarkdownDoc`. */
export const timelineMarkdownDoc = timelineMarkdown;
export const timelineHtmlDoc = timelineHtml;
