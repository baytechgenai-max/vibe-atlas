/**
 * One folder report (`vibe-atlas report`): the stats, the timeline, the top files and the sessions
 * list of a folder over a period (default 30 days), in one place.
 *
 * The other reports each answer one question about the same sessions: `stats` sums them per
 * agent, `timeline` lays them out day by day, `digest` ranks the files they touched. This one
 * reads the folder's sessions once and combines them:
 *
 * - header: folder, period and agent filter;
 * - totals per agent (from `buildStats`), with a Total row;
 * - the day-by-day timeline (from `buildTimeline`): sessions per day, oldest first;
 * - the top files (from `buildDigest`'s `topFiles`);
 * - the sessions list (agent, time, title, prompt count, files changed, commands), oldest first.
 *
 * No new queries: `buildReport` takes the session rows `listSessions` already read (with
 * `promptCounts: true` and `paths: true`) and runs the same three builders over them.
 *
 * The same report is Markdown (`vibe-atlas report`, `--md <file>`) or one self-contained HTML page
 * (`--html <file>`: inline CSS by hash in a Content-Security-Policy, no scripts, loads nothing,
 * every value escaped, print-friendly). Titles and paths pass `scrub` (secrets masked, the home
 * folder written `~`). Privacy is unchanged: counts, times, titles and file paths only; never a
 * prompt, file contents or a command line.
 */
import os from "node:os";
import path from "node:path";
import {
  agentLabel,
  buildDigest,
  DIGEST_STYLE,
  escHtml,
  mdCell,
  mdCode,
  pluralCount,
  sha256,
  type DigestFile,
} from "./activity-digest.ts";
import { buildStats, type ActivityStats } from "./activity-stats.ts";
import { buildTimeline, timeRange, type ActivityTimeline } from "./activity-timeline.ts";
import { scrub } from "./recap-export.ts";
import { took } from "./session-list.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

export type ReportAgent = SessionRow["agent"];

/** One session in the report's sessions list, with its files. */
export interface ReportSession {
  id: string;
  agent: ReportAgent;
  /** Local calendar day (`YYYY-MM-DD`) the session started on. */
  date: string;
  /** Local time range, such as `10:05–10:10`. */
  time: string;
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

export interface ActivityReport {
  root: string;
  /** The agent filter used (`auto`: every agent). */
  agent: Agent | "auto";
  /** The period covered, in days (default 30). */
  windowDays: number;
  /** Unix ms: the start of the window (`now - windowDays`). */
  from: number;
  /** Unix ms: the end of the window (now). */
  to: number;
  /** Sessions in the period. */
  total: number;
  /** Per-agent totals for the period (`buildStats`). */
  stats: ActivityStats;
  /** Day-by-day timeline, oldest first (`buildTimeline`). */
  timeline: ActivityTimeline;
  /** Files touched by the most sessions (`buildDigest`'s topFiles). */
  topFiles: DigestFile[];
  /** Every session in the period, oldest first. */
  sessions: ReportSession[];
  ms: number;
}

export interface ReportOptions {
  agent?: Agent | "auto";
  /** The period, in days (default 30). */
  days?: number;
  /** Unix ms "now" for the window (tests). */
  now?: number;
  /** How many top files to keep (default 10). */
  top?: number;
  /** The home folder to write as `~` in titles and file paths (default: this user's). */
  home?: string;
}

const DAY_MS = 86_400_000;
/** The period the report covers when `--days` is not given. */
export const DEFAULT_REPORT_DAYS = 30;

/**
 * Builds the combined report from session rows (newest-first rows from `listSessions` with
 * `paths: true` and `promptCounts: true`, or any order). The same rows and window go to
 * `buildStats`, `buildTimeline` and `buildDigest`, so the totals, the timeline days, the top
 * files and the sessions list all agree.
 */
export function buildReport(root: string, rows: readonly SessionRow[], options: ReportOptions = {}): ActivityReport {
  const t0 = performance.now();
  const agent = options.agent ?? "auto";
  const days = options.days ?? DEFAULT_REPORT_DAYS;
  const now = options.now ?? Date.now();
  const home = options.home ?? os.homedir();
  const stats = buildStats(root, rows, { agent, days, now });
  const timeline = buildTimeline(root, rows, { agent, days, now, home });
  const digest = buildDigest(root, rows, { agent, days, now, home, ...(options.top !== undefined ? { top: options.top } : {}) });
  const sessions: ReportSession[] = digest.days.flatMap((day) =>
    day.sessions.map((s) => ({
      id: s.id,
      agent: s.agent,
      date: day.date,
      time: timeRange(s),
      start: s.start,
      end: s.end,
      title: s.title,
      prompts: s.prompts,
      filesChanged: s.filesChanged,
      commands: s.commands,
      files: s.files,
    })),
  );
  return {
    root,
    agent,
    windowDays: days,
    from: now - days * DAY_MS,
    to: now,
    total: digest.total,
    stats,
    timeline,
    topFiles: digest.topFiles,
    sessions,
    ms: Math.round(performance.now() - t0),
  };
}

// ---------------------------------------------------------------------------------------------
// Markdown and one self-contained HTML page

export interface ReportRenderOptions {
  /** Vibe Atlas version, for the footer. */
  version?: string;
  /** The home folder to write as `~` (default: this user's). */
  home?: string;
}

function reportWho(report: ActivityReport): string {
  return report.agent === "auto" ? "" : ` for ${agentLabel(report.agent)}`;
}

function reportScope(report: ActivityReport): string {
  return ` in the last ${pluralCount(report.windowDays, "day")}`;
}

function reportFolder(report: ActivityReport, folderName: string | undefined, home: string): string {
  return scrub(folderName || path.basename(report.root) || report.root, home);
}

function reportTitle(report: ActivityReport, folder: string): string {
  return `Activity report in ${folder}${reportWho(report)}${reportScope(report)}`;
}

function reportEmptyMessage(report: ActivityReport, folder: string): string {
  return `No agent sessions found for ${folder}${reportWho(report)}${reportScope(report)}.`;
}

function reportSummary(report: ActivityReport): string {
  const t = report.stats.totals;
  const bits = [`${pluralCount(report.total, "session")} over ${pluralCount(report.timeline.days.length, "day")} by ${pluralCount(report.stats.agents.length, "agent")}`];
  if (t.prompts !== null) bits.push(pluralCount(t.prompts, "prompt"));
  bits.push(`${pluralCount(t.filesChanged, "file")} changed`, pluralCount(t.commands, "command"));
  return bits.join(" · ");
}

function reportFooter(version: string | undefined, report: ActivityReport, html: boolean): string {
  const date = new Date(report.to).toISOString().slice(0, 10);
  const made = html
    ? `Made with <code>vibe-atlas report</code>${version ? ` ${escHtml(version)}` : ""} on ${date}.`
    : `Made with \`vibe-atlas report\`${version ? ` ${version}` : ""} on ${date}.`;
  const privacy = "Paths, counts, times and titles only: no prompts, file contents or command lines; tokens and keys masked; the home folder written `~`.";
  if (!html) return `${made} ${privacy}`;
  return `${made} ${privacy.replace("`~`", "<code>~</code>")} This file loads nothing and runs no scripts.`;
}

const promptCell = (prompts: number | null): string => (prompts === null ? "-" : String(prompts));

/** Prompts summed over a day's sessions; null when none of them has a count. */
function dayPrompts(sessions: readonly { prompts: number | null }[]): number | null {
  let sum: number | null = null;
  for (const s of sessions) if (s.prompts !== null) sum = (sum ?? 0) + s.prompts;
  return sum;
}

function dayAgents(sessions: readonly { agent: ReportAgent }[]): string {
  return [...new Set(sessions.map((s) => agentLabel(s.agent)))].join(", ");
}

const NOTES = [
  "Files touched = files edited in the folder plus files its shell commands changed (from git).",
  'Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); "-" where the agent\'s reader does not. Days are local days sessions started on.',
];

/** The report as a Markdown document (`vibe-atlas report`, `--md <file>`): header, totals, timeline, top files and sessions. */
export function reportMarkdown(report: ActivityReport, folderName?: string, options: ReportRenderOptions = {}): string {
  const home = options.home ?? os.homedir();
  const folder = reportFolder(report, folderName, home);
  const title = reportTitle(report, folder);
  const out: string[] = [`# ${mdCell(title)}`, ""];
  if (report.total === 0) {
    out.push(mdCell(reportEmptyMessage(report, folder)), "");
  } else {
    out.push(`${mdCell(reportSummary(report))}.`, "");

    out.push("## Totals by agent", "", "| Agent | Sessions | Prompts | Files changed | Commands | Active days | Avg session |", "|---|--:|--:|--:|--:|--:|--:|");
    for (const a of report.stats.agents) {
      out.push(
        `| ${mdCell(agentLabel(a.agent))} | ${a.sessions} | ${promptCell(a.prompts)} | ${a.filesChanged} | ${a.commands} | ${a.activeDays} | ${took(a.averageSessionLengthMs)} |`,
      );
    }
    const t = report.stats.totals;
    const avg = t.averageSessionLengthMs === null ? "-" : took(t.averageSessionLengthMs);
    out.push(
      `| **Total** | **${t.sessions}** | **${t.prompts === null ? "-" : t.prompts}** | **${t.filesChanged}** | **${t.commands}** | **${t.activeDays}** | **${avg}** |`,
      "",
    );

    out.push("## Timeline", "", "| Date | Sessions | Agents | Prompts | Files changed | Commands |", "|---|---:|---|---:|---:|---:|");
    for (const day of report.timeline.days) {
      const prompts = dayPrompts(day.sessions);
      const filesChanged = day.sessions.reduce((sum, s) => sum + s.filesChanged, 0);
      const commands = day.sessions.reduce((sum, s) => sum + s.commands, 0);
      out.push(
        `| ${day.date} | ${day.sessions.length} | ${mdCell(dayAgents(day.sessions))} | ${prompts === null ? "-" : prompts} | ${filesChanged} | ${commands} |`,
      );
    }
    out.push("");

    out.push("## Top files", "");
    if (report.topFiles.length === 0) {
      out.push("(none)", "");
    } else {
      out.push("| # | File | Sessions | Agents |", "|--:|---|--:|---|");
      report.topFiles.forEach((f, i) =>
        out.push(`| ${i + 1} | ${mdCode(scrub(f.path, home))} | ${f.touches} | ${mdCell(f.agents.map((a) => agentLabel(a)).join(", "))} |`),
      );
      out.push("");
    }

    out.push("## Sessions", "", "| Time | Agent | Title | Prompts | Files changed | Commands |", "|---|---|---|---:|---:|---:|");
    for (const s of report.sessions) {
      out.push(
        `| ${mdCell(`${s.date} ${s.time}`)} | ${mdCell(agentLabel(s.agent))} | ${mdCell(scrub(s.title, home))} | ${promptCell(s.prompts)} | ${s.filesChanged} | ${s.commands} |`,
      );
    }
    out.push("");
    for (const note of NOTES) out.push(note);
    out.push("");
  }
  out.push("---", "", reportFooter(options.version, report, false));
  return `${out.join("\n")}\n`;
}

/** One self-contained page: the digest's inline stylesheet allowed by SHA-256 hash in a CSP that blocks everything else. */
function reportHtmlPage(title: string, body: string[], options: ReportRenderOptions, report: ActivityReport): string {
  const csp = `default-src 'none'; style-src ${sha256(DIGEST_STYLE)}; base-uri 'none'; form-action 'none'`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="vibe-atlas${options.version ? ` ${escHtml(options.version)}` : ""}">
<title>${escHtml(title)}</title>
<style>${DIGEST_STYLE}</style>
</head>
<body>
<main>
${body.filter(Boolean).join("\n")}
<footer>${reportFooter(options.version, report, true)}</footer>
</main>
</body>
</html>
`;
}

/**
 * The report as one self-contained, script-free, print-friendly HTML page
 * (`vibe-atlas report --html <file>`): title with the folder, period and agent filter, the
 * per-agent totals table, the day-by-day timeline table, the top files table and the sessions
 * table.
 */
export function reportHtml(report: ActivityReport, folderName?: string, options: ReportRenderOptions = {}): string {
  const home = options.home ?? os.homedir();
  const folder = reportFolder(report, folderName, home);
  const title = reportTitle(report, folder);
  const body: string[] = [`<h1>${escHtml(title)}</h1>`];
  if (report.total === 0) {
    body.push(`<p class="empty">${escHtml(reportEmptyMessage(report, folder))}</p>`);
  } else {
    body.push(`<p class="sub">${escHtml(`${reportSummary(report)}.`)}</p>`);

    const agentRows = report.stats.agents
      .map(
        (a) =>
          `<tr><td>${escHtml(agentLabel(a.agent))}</td><td class="num">${a.sessions}</td><td class="num">${promptCell(a.prompts)}</td><td class="num">${a.filesChanged}</td><td class="num">${a.commands}</td><td class="num">${a.activeDays}</td><td class="num">${escHtml(took(a.averageSessionLengthMs))}</td></tr>`,
      )
      .join("\n");
    const t = report.stats.totals;
    const avg = t.averageSessionLengthMs === null ? "-" : took(t.averageSessionLengthMs);
    const totalRow = `<tr><td><b>Total</b></td><td class="num"><b>${t.sessions}</b></td><td class="num"><b>${t.prompts === null ? "-" : t.prompts}</b></td><td class="num"><b>${t.filesChanged}</b></td><td class="num"><b>${t.commands}</b></td><td class="num"><b>${t.activeDays}</b></td><td class="num"><b>${escHtml(avg)}</b></td></tr>`;
    body.push(
      `<section aria-labelledby="h-agents"><h2 id="h-agents">Totals by agent</h2><table><thead><tr><th>Agent</th><th class="num">Sessions</th><th class="num">Prompts</th><th class="num">Files changed</th><th class="num">Commands</th><th class="num">Active days</th><th class="num">Avg session</th></tr></thead><tbody>\n${agentRows}\n${totalRow}\n</tbody></table></section>`,
    );

    const dayRows = report.timeline.days
      .map((day) => {
        const prompts = dayPrompts(day.sessions);
        const filesChanged = day.sessions.reduce((sum, s) => sum + s.filesChanged, 0);
        const commands = day.sessions.reduce((sum, s) => sum + s.commands, 0);
        return `<tr><td>${escHtml(day.date)}</td><td class="num">${day.sessions.length}</td><td>${escHtml(dayAgents(day.sessions))}</td><td class="num">${prompts === null ? "-" : prompts}</td><td class="num">${filesChanged}</td><td class="num">${commands}</td></tr>`;
      })
      .join("\n");
    body.push(
      `<section aria-labelledby="h-timeline"><h2 id="h-timeline">Timeline</h2><table><thead><tr><th>Date</th><th class="num">Sessions</th><th>Agents</th><th class="num">Prompts</th><th class="num">Files changed</th><th class="num">Commands</th></tr></thead><tbody>\n${dayRows}\n</tbody></table></section>`,
    );

    if (report.topFiles.length === 0) {
      body.push(`<section aria-labelledby="h-top-files"><h2 id="h-top-files">Top files</h2><p class="note">(none)</p></section>`);
    } else {
      const fileRows = report.topFiles
        .map((f, i) => `<tr><td class="num">${i + 1}</td><td class="path">${escHtml(scrub(f.path, home))}</td><td class="num">${f.touches}</td><td>${escHtml(f.agents.map((a) => agentLabel(a)).join(", "))}</td></tr>`)
        .join("\n");
      body.push(
        `<section aria-labelledby="h-top-files"><h2 id="h-top-files">Top files</h2><table><thead><tr><th class="num">#</th><th>File</th><th class="num">Sessions</th><th>Agents</th></tr></thead><tbody>\n${fileRows}\n</tbody></table></section>`,
      );
    }

    const sessionRows = report.sessions
      .map(
        (s) =>
          `<tr><td>${escHtml(`${s.date} ${s.time}`)}</td><td>${escHtml(agentLabel(s.agent))}</td><td>${escHtml(scrub(s.title, home))}</td><td class="num">${promptCell(s.prompts)}</td><td class="num">${s.filesChanged}</td><td class="num">${s.commands}</td></tr>`,
      )
      .join("\n");
    body.push(
      `<section aria-labelledby="h-sessions"><h2 id="h-sessions">Sessions</h2><table><thead><tr><th>Time</th><th>Agent</th><th>Title</th><th class="num">Prompts</th><th class="num">Files changed</th><th class="num">Commands</th></tr></thead><tbody>\n${sessionRows}\n</tbody></table></section>`,
    );

    for (const note of NOTES) body.push(`<p class="note">${escHtml(note)}</p>`);
  }
  return reportHtmlPage(title, body, options, report);
}

/** Aliases matching `digestMarkdownDoc` / `digestHtmlDoc`. */
export const reportMarkdownDoc = reportMarkdown;
export const reportHtmlDoc = reportHtml;
