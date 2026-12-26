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
 * The same digest can be written as a file to open (`vibe-atlas digest --html <file>` or
 * `--md <file>`): {@link digestHtml} is one self-contained page (inline CSS, no scripts, nothing
 * loaded, every value escaped, print-friendly) and {@link digestMarkdown} is Markdown. Both
 * render the data {@link buildDigest} already built: no extra queries.
 *
 * Privacy is the sessions list's: counts, times, titles and file paths only; never prompt text
 * or a command line. Titles and paths pass {@link scrub} in the data itself (the text, JSON,
 * HTML and Markdown all read it): secrets masked, the home folder written `~`.
 */
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { buildStats, type AgentStats, type StatsTotals } from "./activity-stats.ts";
import { intervalOf, localDay, timeRange } from "./activity-timeline.ts";
import { scrub } from "./recap-export.ts";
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
  /** The home folder to write as `~` in titles and file paths (default: this user's). */
  home?: string;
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
  const home = options.home ?? os.homedir();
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
    // Titles and paths are scrubbed here, once, so the terminal text and --json mask the home
    // folder and secrets as the HTML and Markdown already did.
    const files = [...new Set((row.files ?? []).map((f) => scrub(f, home)))].sort();
    const session: DigestSession = {
      id: row.id,
      agent: row.agent,
      start,
      end,
      title: scrub(row.title, home),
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

// ---------------------------------------------------------------------------------------------
// The digest as a file: Markdown, and one self-contained HTML page (inline CSS, no scripts)

export interface DigestRenderOptions {
  /** Vibe Atlas version, for the footer. */
  version?: string;
  /** The home folder to write as `~` (default: this user's). */
  home?: string;
}

export const pluralCount = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
export const agentLabel = (agent: DigestAgent): string => AGENT_SHORT[agent] ?? agent;
export const escHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Text safe in a Markdown table cell or heading: no newline, HTML and emphasis characters escaped. */
export function mdCell(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").replace(/[\\`*_[\]<>|#~]/g, (c) => `\\${c}`);
}

/** A path as inline code, safe in a table cell (GFM needs `\|` even inside code). */
export function mdCode(text: string): string {
  const clean = text.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");
  const fence = clean.includes("`") ? "``" : "`";
  return `${fence}${fence === "``" ? " " : ""}${clean}${fence === "``" ? " " : ""}${fence}`;
}

function digestWho(digest: ActivityDigest): string {
  return digest.agent === "auto" ? "" : ` for ${agentLabel(digest.agent)}`;
}

function digestScope(digest: ActivityDigest): string {
  return ` in the last ${pluralCount(digest.windowDays, "day")}`;
}

function digestFolder(digest: ActivityDigest, folderName: string | undefined, home: string): string {
  return scrub(folderName || path.basename(digest.root) || digest.root, home);
}

function digestTitle(digest: ActivityDigest, folder: string): string {
  return `Activity digest in ${folder}${digestWho(digest)}${digestScope(digest)}`;
}

function digestEmptyMessage(digest: ActivityDigest, folder: string): string {
  return `No agent sessions found for ${folder}${digestWho(digest)}${digestScope(digest)}.`;
}

function digestSummary(digest: ActivityDigest): string {
  const t = digest.totals;
  const bits = [`${pluralCount(digest.total, "session")} over ${pluralCount(digest.days.length, "day")} by ${pluralCount(digest.agents.length, "agent")}`];
  if (t.prompts !== null) bits.push(pluralCount(t.prompts, "prompt"));
  bits.push(`${pluralCount(t.filesChanged, "file")} changed`, pluralCount(t.commands, "command"));
  return bits.join(" · ");
}

function digestFooter(version: string | undefined, digest: ActivityDigest, html: boolean): string {
  const date = new Date(digest.to).toISOString().slice(0, 10);
  const made = html
    ? `Made with <code>vibe-atlas digest</code>${version ? ` ${escHtml(version)}` : ""} on ${date}.`
    : `Made with \`vibe-atlas digest\`${version ? ` ${version}` : ""} on ${date}.`;
  const privacy = "Paths, counts, times and titles only: no prompts, file contents or command lines; tokens and keys masked; the home folder written `~`.";
  if (!html) return `${made} ${privacy}`;
  return `${made} ${privacy.replace("`~`", "<code>~</code>")} This file loads nothing and runs no scripts.`;
}

/** The digest as a Markdown document (`vibe-atlas digest --md <file>`): title, day sections, totals and top files. */
export function digestMarkdown(digest: ActivityDigest, folderName?: string, options: DigestRenderOptions = {}): string {
  const home = options.home ?? os.homedir();
  const folder = digestFolder(digest, folderName, home);
  const title = digestTitle(digest, folder);
  const out: string[] = [`# ${mdCell(title)}`, ""];
  if (digest.total === 0) {
    out.push(mdCell(digestEmptyMessage(digest, folder)), "");
  } else {
    out.push(`${mdCell(digestSummary(digest))}.`, "");
    for (const day of digest.days) {
      out.push(`## ${day.date} (${pluralCount(day.sessions.length, "session")})`, "");
      out.push("| Time | Agent | Prompts | Files changed | Commands | Title |", "|---|---|--:|--:|--:|---|");
      for (const s of day.sessions) {
        const prompts = s.prompts === null ? "-" : String(s.prompts);
        out.push(`| ${mdCell(timeRange(s))} | ${mdCell(agentLabel(s.agent))} | ${prompts} | ${s.filesChanged} | ${s.commands} | ${mdCell(scrub(s.title, home))} |`);
      }
      out.push("");
      out.push(`Files touched: ${day.files.length > 0 ? day.files.map((f) => mdCode(scrub(f, home))).join(", ") : "-"}`, "");
    }
    out.push("## Totals by agent", "", "| Agent | Sessions | Prompts | Files changed | Commands | Active days |", "|---|--:|--:|--:|--:|--:|");
    for (const a of digest.agents) {
      out.push(`| ${mdCell(agentLabel(a.agent))} | ${a.sessions} | ${a.prompts === null ? "-" : a.prompts} | ${a.filesChanged} | ${a.commands} | ${a.activeDays} |`);
    }
    const t = digest.totals;
    out.push(`| **Total** | **${t.sessions}** | **${t.prompts === null ? "-" : t.prompts}** | **${t.filesChanged}** | **${t.commands}** | **${t.activeDays}** |`, "");
    out.push("## Top files", "");
    if (digest.topFiles.length === 0) {
      out.push("(none)", "");
    } else {
      out.push("| # | File | Sessions | Agents |", "|--:|---|--:|---|");
      digest.topFiles.forEach((f, i) => out.push(`| ${i + 1} | ${mdCode(scrub(f.path, home))} | ${f.touches} | ${mdCell(f.agents.map((a) => agentLabel(a)).join(", "))} |`));
      out.push("");
    }
  }
  out.push("---", "", digestFooter(options.version, digest, false));
  return `${out.join("\n")}\n`;
}

// One self-contained page: inline CSS only, allowed by SHA-256 hash in a Content-Security-Policy
// that blocks everything else; no <script>, no URL, no link or image; every value escaped.
export const DIGEST_STYLE = `
:root{color-scheme:light dark;--bg:#fbfbfa;--fg:#1d1d1f;--muted:#6b6b70;--line:#e3e3e6;--card:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--fg:#ececef;--muted:#9a9aa2;--line:#2c2c31;--card:#1c1c20}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:960px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:1.4rem;margin:0 0 4px}h2{font-size:1.05rem;margin:28px 0 8px}
.sub,.note,footer,.files .label{color:var(--muted)}.sub{margin:0 0 16px}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden}
th,td{text-align:left;padding:6px 10px;border-top:1px solid var(--line);vertical-align:top}th{font-weight:600;color:var(--muted);border-top:0}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.path,code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em;word-break:break-all}
.files{margin:8px 0 0}.files code{background:var(--card);border:1px solid var(--line);border-radius:4px;padding:1px 4px}
.empty{font-size:1.05rem;margin:24px 0}
footer{margin-top:32px;font-size:.85em;border-top:1px solid var(--line);padding-top:12px}
@media print{
:root{color-scheme:light;--bg:#fff;--fg:#111;--muted:#555;--line:#ccc;--card:#fff}
@page{margin:16mm}
body{background:#fff;color:#111;font-size:11pt}
main{max-width:none;padding:0}
h1{font-size:18pt}h2{font-size:13pt;break-after:avoid;page-break-after:avoid}
tr{break-inside:avoid;page-break-inside:avoid}thead{display:table-header-group}
table{overflow:visible;border-radius:0}
.files{break-inside:avoid;page-break-inside:avoid}
footer{margin-top:18pt}
}
`;

export const sha256 = (text: string): string => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

/**
 * One self-contained page shell shared by the documents that ship a `--html <file>` (digest,
 * report, search): inline CSS only (`style`, the digest's by default) allowed by its SHA-256 hash
 * in a Content-Security-Policy that blocks everything else; no scripts, links, images or URLs.
 */
export function htmlDocument(title: string, body: string[], footer: string, options: { version?: string; style?: string } = {}): string {
  const style = options.style ?? DIGEST_STYLE;
  const csp = `default-src 'none'; style-src ${sha256(style)}; base-uri 'none'; form-action 'none'`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="vibe-atlas${options.version ? ` ${escHtml(options.version)}` : ""}">
<title>${escHtml(title)}</title>
<style>${style}</style>
</head>
<body>
<main>
${body.filter(Boolean).join("\n")}
<footer>${footer}</footer>
</main>
</body>
</html>
`;
}

function digestHtmlPage(title: string, body: string[], options: DigestRenderOptions, digest: ActivityDigest): string {
  return htmlDocument(title, body, digestFooter(options.version, digest, true), { version: options.version, style: DIGEST_STYLE });
}

/**
 * The digest as one self-contained, script-free, print-friendly HTML page
 * (`vibe-atlas digest --html <file>`): title with the folder and period, a section per day with
 * its sessions and files touched, the per-agent totals table and the top files table.
 */
export function digestHtml(digest: ActivityDigest, folderName?: string, options: DigestRenderOptions = {}): string {
  const home = options.home ?? os.homedir();
  const folder = digestFolder(digest, folderName, home);
  const title = digestTitle(digest, folder);
  const body: string[] = [`<h1>${escHtml(title)}</h1>`];
  if (digest.total === 0) {
    body.push(`<p class="empty">${escHtml(digestEmptyMessage(digest, folder))}</p>`);
  } else {
    body.push(`<p class="sub">${escHtml(`${digestSummary(digest)}.`)}</p>`);
    digest.days.forEach((day, i) => {
      const rows = day.sessions
        .map((s) => {
          const prompts = s.prompts === null ? "-" : String(s.prompts);
          return `<tr><td>${escHtml(timeRange(s))}</td><td>${escHtml(agentLabel(s.agent))}</td><td class="num">${prompts}</td><td class="num">${s.filesChanged}</td><td class="num">${s.commands}</td><td>${escHtml(scrub(s.title, home))}</td></tr>`;
        })
        .join("\n");
      const files = day.files.length > 0 ? day.files.map((f) => `<code>${escHtml(scrub(f, home))}</code>`).join(", ") : "—";
      body.push(
        `<section aria-labelledby="h-day-${i}"><h2 id="h-day-${i}">${escHtml(`${day.date} (${pluralCount(day.sessions.length, "session")})`)}</h2><table><thead><tr><th>Time</th><th>Agent</th><th class="num">Prompts</th><th class="num">Files changed</th><th class="num">Commands</th><th>Title</th></tr></thead><tbody>\n${rows}\n</tbody></table><p class="files"><span class="label">Files touched:</span> ${files}</p></section>`,
      );
    });
    const promptCell = (prompts: number | null): string => (prompts === null ? "-" : String(prompts));
    const agentRows = digest.agents
      .map(
        (a) =>
          `<tr><td>${escHtml(agentLabel(a.agent))}</td><td class="num">${a.sessions}</td><td class="num">${promptCell(a.prompts)}</td><td class="num">${a.filesChanged}</td><td class="num">${a.commands}</td><td class="num">${a.activeDays}</td></tr>`,
      )
      .join("\n");
    const t = digest.totals;
    const totalRow = `<tr><td><b>Total</b></td><td class="num"><b>${t.sessions}</b></td><td class="num"><b>${promptCell(t.prompts)}</b></td><td class="num"><b>${t.filesChanged}</b></td><td class="num"><b>${t.commands}</b></td><td class="num"><b>${t.activeDays}</b></td></tr>`;
    body.push(
      `<section aria-labelledby="h-agents"><h2 id="h-agents">Totals by agent</h2><table><thead><tr><th>Agent</th><th class="num">Sessions</th><th class="num">Prompts</th><th class="num">Files changed</th><th class="num">Commands</th><th class="num">Active days</th></tr></thead><tbody>\n${agentRows}\n${totalRow}\n</tbody></table></section>`,
    );
    if (digest.topFiles.length === 0) {
      body.push(`<section aria-labelledby="h-top-files"><h2 id="h-top-files">Top files</h2><p class="note">(none)</p></section>`);
    } else {
      const fileRows = digest.topFiles
        .map((f, i) => `<tr><td class="num">${i + 1}</td><td class="path">${escHtml(scrub(f.path, home))}</td><td class="num">${f.touches}</td><td>${escHtml(f.agents.map((a) => agentLabel(a)).join(", "))}</td></tr>`)
        .join("\n");
      body.push(
        `<section aria-labelledby="h-top-files"><h2 id="h-top-files">Top files</h2><table><thead><tr><th class="num">#</th><th>File</th><th class="num">Sessions</th><th>Agents</th></tr></thead><tbody>\n${fileRows}\n</tbody></table></section>`,
      );
    }
    body.push(`<p class="note">${escHtml("Files touched = files edited in the folder plus files its shell commands changed (from git).")}</p>`);
    body.push(
      `<p class="note">${escHtml('Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); "-" where the agent\'s reader does not. Days are local days sessions started on.')}</p>`,
    );
  }
  return digestHtmlPage(title, body, options, digest);
}

/** Aliases matching `exportMarkdownDoc` / `exportHtmlDoc`. */
export const digestMarkdownDoc = digestMarkdown;
export const digestHtmlDoc = digestHtml;
