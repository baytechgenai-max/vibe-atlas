/**
 * `vibe-atlas export`: one file the owner can open — a session's recap, or the folder's activity
 * overview — as Markdown, as one self-contained HTML file, or as JSON.
 *
 * With a session, the document is the recap `session_recap` returns: what was touched, the edits
 * (lines added and removed, new, deleted, test, flags), the files its shell commands changed
 * (from git), the files worth a look and the risky commands (by reason and count; a command line
 * is never written), and the "Before you trust it" checklist. With no session, it is the folder's
 * activity overview: the `stats` totals per agent, the sessions (when, how long, which agent,
 * counts and folders: no titles), the files edited across sessions, and the codebase hotspots
 * (`rankHotspots`).
 *
 * Privacy is the recap exports' (`recap-export.ts`): paths inside the folder relative, in a home
 * folder `~/...`, anywhere else relative to the folder; counts, flags, reasons and times. Never
 * a prompt, a title the agent gave the session, a line of a file, a tool output, a command line or
 * a search pattern. Every string passes {@link scrub} (secrets masked, home folders written `~`).
 * The HTML loads nothing and runs no script: inline CSS only, allowed by hash in a
 * Content-Security-Policy that blocks everything else, every value escaped, and a print stylesheet.
 */
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { AgentStats, ActivityStats, StatsAgent, StatsTotals } from "./activity-stats.ts";
import { intervalOf } from "./activity-timeline.ts";
import { AGENT, scrub, sharedPaths, sharedReview, STATUS_WORDS } from "./recap-export.ts";
import { reviewCounts, type ReviewStatus } from "./session-review.ts";
import { commitsText, CONTINUE_LIMITS, CURSOR_LIMITS, type Agent, type Recap, type RecapFile } from "./session-recap.ts";
import { took, type SessionFileUsage } from "./session-list.ts";
import type { AtlasSnapshot, Hotspot, SessionRow } from "./types.ts";

/** One file row in a session export (edited, changed by commands, or outside the folder). */
export interface ExportFileRow {
  /** Shareable path: inside the folder relative, a home folder `~`, elsewhere relative to the folder. */
  path: string;
  added: number;
  removed: number;
  edits: number;
  created: boolean;
  deleted: boolean;
  test: boolean;
  risk?: string;
  /** Edited files: committed or undone since (not uncommitted now). */
  committedOrUndone?: true;
  /** Changed by commands: in a commit made during the session. */
  committed?: true;
  /** Changed by commands: how the file was found. */
  byRule?: "named" | "package-manager";
}

/** Something worth a look: a flagged file, or risky commands grouped by reason (never a command line). */
export interface ExportFlag {
  kind: "file" | "command";
  /** File flags: the shareable path. Command flags: null. */
  path: string | null;
  reason: string;
  /** Command flags: how many commands like this (1 when one). */
  count?: number;
}

export interface ExportReviewItem {
  status: ReviewStatus;
  label: string;
  detail: string;
  files: string[];
}

export interface ExportReview {
  look: number;
  ok: number;
  unknown: number;
  items: ExportReviewItem[];
}

/** One session's recap, as `vibe-atlas export` writes it (and `--json` prints it). */
export interface SessionExport {
  kind: "session";
  version: 1;
  /** Unix ms when the document was made. */
  generatedAt: number;
  /** The folder's name (no path). */
  folder: string;
  title: string;
  /** The agent whose transcript was read, or `git`. */
  source: Recap["source"];
  agentName: string;
  session: {
    id: string;
    start: number | null;
    end: number | null;
    durationMs: number | null;
    toolCalls: number;
    subagents: number;
    commands: number;
    failedCommands: number;
    failedEdits: number;
  };
  /** Edited files inside the folder, most lines changed first. */
  edited: ExportFileRow[];
  /** Files the session's shell commands changed (from git), not by edit tools. */
  byCommands: ExportFileRow[];
  /** Edited files outside the folder. */
  outside: ExportFileRow[];
  touched: {
    areas: { area: string; files: number; added: number; removed: number }[];
    reads: { files: number; searches: number; outsideFiles: number; areas: { area: string; files: number }[] };
    added: number;
    removed: number;
  };
  worthALook: ExportFlag[];
  review: ExportReview;
  notes: string[];
}

/** One session in the folder's activity overview (no title: it can paraphrase the prompt). */
export interface OverviewSession {
  index: number;
  id: string;
  agent: SessionRow["agent"];
  agentName: string;
  start: number;
  end: number;
  durationMs: number;
  toolCalls: number;
  edited: number;
  created: number;
  byCommands: number | null;
  commands: number;
  flags: number;
  areas: string[];
}

/** The folder's activity overview, as `vibe-atlas export` writes it with no session. */
export interface OverviewExport {
  kind: "overview";
  version: 1;
  generatedAt: number;
  /** The folder's name (no path). */
  folder: string;
  /** The agent filter used (`auto`: every agent). */
  agent: Agent | "auto";
  /** No sessions were recorded for the folder (with this filter): the message and any hotspots only. */
  empty: boolean;
  stats: {
    total: number;
    agents: AgentStats[];
    totals: StatsTotals;
    busiestAgent: StatsAgent | null;
  };
  sessions: OverviewSession[];
  /** Files edited across the sessions, most lines changed first. */
  files: SessionFileUsage[];
  /** Codebase hotspots (last N days of git history, or by size without git). */
  hotspots: Hotspot[];
  codebase: { files: number; lines: number; dirty: number; isRepo: boolean; churnDays: number };
}

export type ExportDoc = SessionExport | OverviewExport;

export interface ExportOptions {
  /** The home folder to write as `~` (default: this user's). */
  home?: string;
  /** When the document was made (Unix ms; default now). */
  now?: number;
  /** Vibe Atlas version, for the footer. */
  version?: string;
}

export interface RenderOptions {
  version?: string;
}

export interface OverviewInput {
  root: string;
  rows: readonly SessionRow[];
  /** From `buildStats(root, rows, { agent })`. */
  stats: ActivityStats;
  /** From `listSessions(..., { files: true })`. */
  files?: readonly SessionFileUsage[];
  /** From `rankHotspots(snapshot)`. */
  hotspots?: readonly Hotspot[];
  /** The scan, for the codebase totals. */
  snapshot?: Pick<AtlasSnapshot, "totals" | "git">;
  agent?: Agent | "auto";
  home?: string;
  now?: number;
}

/** Most rows listed in a Markdown table or in the overview's HTML tables (JSON lists all). */
export const EXPORT_LIST_MAX = 50;
const OVERVIEW_FILE_MAX = 25;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const num = (n: number) => n.toLocaleString("en-US");
const esc = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function utcStamp(ms: number): string {
  return `${iso(ms).slice(0, 16).replace("T", " ")} UTC`;
}

function utcTime(ms: number, sameDayAs?: number): string {
  const s = iso(ms);
  return sameDayAs !== undefined && iso(sameDayAs).slice(0, 10) === s.slice(0, 10) ? `${s.slice(11, 16)} UTC` : utcStamp(ms);
}

function localStamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Text safe in a Markdown table cell or heading: no newline, HTML and emphasis characters escaped. */
function mdCell(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").replace(/[\\`*_[\]<>|#~]/g, (c) => `\\${c}`);
}

/** A path as inline code, safe in a table cell (GFM needs `\|` even inside code). */
function mdCode(text: string): string {
  const clean = text.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");
  const fence = clean.includes("`") ? "``" : "`";
  return `${fence}${fence === "``" ? " " : ""}${clean}${fence === "``" ? " " : ""}${fence}`;
}

function folderOf(root: string, home: string): string {
  return scrub(path.basename(root) || root, home);
}

function sessionWhen(doc: SessionExport): string {
  const { start, end } = doc.session;
  if (start === null || end === null) return "";
  return `${utcStamp(start)} → ${utcTime(end, start)} (${duration(end - start)})`;
}

function readsLine(doc: SessionExport): string {
  const r = doc.touched.reads;
  const top = r.areas.slice(0, 3).map((a) => `${a.area} ${a.files}`).join(", ") + (r.areas.length > 3 ? ", …" : "");
  return (
    `Read ${plural(r.files, "file")}${top ? ` (${top})` : ""}, ${plural(r.searches, "search", "searches")}, ${plural(doc.session.commands, "shell command")}` +
    `${r.outsideFiles > 0 ? `; ${plural(r.outsideFiles, "read")} outside this folder` : ""}.`
  );
}

function titleOf(recap: Recap, home: string): string {
  const folder = folderOf(recap.root, home);
  return recap.source === "git" ? `Changes in git in ${folder}` : `${AGENT[recap.source]} session ${scrub(recap.session.slice(0, 8), home)} in ${folder}`;
}

/**
 * One session's recap as a structured export: the same content `session_recap` prints, with every
 * path shareable and every string scrubbed (secrets masked, home folders `~`).
 */
export function buildSessionExport(recap: Recap, options: ExportOptions = {}): SessionExport {
  const home = options.home ?? os.homedir();
  const paths = sharedPaths(recap, home);
  const shown = (f: RecapFile) => paths.get(f.path) ?? scrub(f.path, home);
  const fileRow = (f: RecapFile, command = false): ExportFileRow => ({
    path: shown(f),
    added: f.added,
    removed: f.removed,
    edits: f.edits,
    created: f.created,
    deleted: f.deleted === true,
    test: f.test === true,
    ...(f.risk ? { risk: scrub(f.risk, home) } : {}),
    ...(!command && f.dirty === false && recap.source !== "git" && recap.source !== "aider" ? { committedOrUndone: true as const } : {}),
    ...(command && f.committed ? { committed: true as const } : {}),
    ...(command && f.byRule ? { byRule: f.byRule } : {}),
  });
  const edited = recap.edited.map((f) => fileRow(f));
  const by = recap.byCommands;
  const byCommands = (by && !by.reason ? by.files : []).map((f) => fileRow(f, true));
  const outside = recap.outside.map((f) => fileRow(f));

  // A flag names a file by the path the tables show; a risky command by its reason and count only
  // (its `what` is a snippet of the command line, which never leaves the machine).
  const worthALook: ExportFlag[] = recap.attention.map((a) =>
    paths.has(a.what)
      ? { kind: "file" as const, path: paths.get(a.what)!, reason: scrub(a.reason, home), ...(a.count ? { count: a.count } : {}) }
      : { kind: "command" as const, path: null, reason: scrub(a.reason, home), count: a.count ?? 1 },
  );

  const shared = sharedReview(recap, home);
  const review: ExportReview = {
    look: shared.review.look,
    ok: shared.review.ok,
    unknown: shared.review.unknown,
    items: shared.items.map((i) => ({ status: i.status, label: scrub(i.label, home), detail: i.detail, files: i.files })),
  };

  const notes: string[] = [];
  if (by?.reason) notes.push(`Files changed by shell commands are not listed: ${scrub(by.reason, home)}`);
  if (by && !by.reason) {
    if (by.files.length > 0) {
      notes.push("Git cannot tell who changed a file: a person or another program working at the same time shows up here too.");
      if (by.files.some((f) => !f.committed && !f.created && !f.deleted)) {
        notes.push("Line counts of files changed by commands are git's, against the last commit: they include any change a file already had, uncommitted, before the session.");
      }
    }
    const commits = commitsText(by).trim();
    if (commits) notes.push(scrub(commits, home));
    if (by.unsure?.length) {
      notes.push(`Not listed: ${plural(by.unsure.length, "deleted file")} no command of the session names; a deleted file has no time, so it may have been deleted before the session.`);
    }
  }
  if (recap.failedEdits > 0) notes.push(`${plural(recap.failedEdits, "edit")} failed and changed nothing.`);
  if (recap.source === "cursor") notes.push(CURSOR_LIMITS);
  if (recap.source === "continue") notes.push(CONTINUE_LIMITS);
  if (recap.source === "git") notes.push("From git, so it works for any agent; it cannot see reads or commands.");

  const added = recap.edited.reduce((n, f) => n + f.added, 0);
  const removed = recap.edited.reduce((n, f) => n + f.removed, 0);
  return {
    kind: "session",
    version: 1,
    generatedAt: options.now ?? Date.now(),
    folder: folderOf(recap.root, home),
    title: titleOf(recap, home),
    source: recap.source,
    agentName: AGENT[recap.source],
    session: {
      id: scrub(recap.session, home),
      start: recap.start ?? null,
      end: recap.end ?? null,
      durationMs: recap.start !== undefined && recap.end !== undefined ? recap.end - recap.start : null,
      toolCalls: recap.toolCalls,
      subagents: recap.subagents,
      commands: recap.commands,
      failedCommands: recap.failedCommands,
      failedEdits: recap.failedEdits,
    },
    edited,
    byCommands,
    outside,
    touched: {
      areas: recap.areas.map((a) => ({ area: scrub(a.area, home), files: a.files, added: a.added, removed: a.removed })),
      reads: {
        files: recap.reads.files,
        searches: recap.reads.searches,
        outsideFiles: recap.reads.outsideFiles,
        areas: recap.reads.areas.map((a) => ({ area: scrub(a.area, home), files: a.files })),
      },
      added,
      removed,
    },
    worthALook,
    review,
    notes,
  };
}

/**
 * The folder's activity overview as a structured export: the `stats` numbers per agent, the
 * sessions (counts, times and folders; no titles), the files edited across them and the hotspots.
 */
export function buildOverviewExport(input: OverviewInput): OverviewExport {
  const home = input.home ?? os.homedir();
  const sessions: OverviewSession[] = input.rows.map((row) => {
    const { start, end } = intervalOf(row);
    return {
      index: row.index,
      id: scrub(row.id, home),
      agent: row.agent,
      agentName: AGENT[row.agent],
      start,
      end,
      durationMs: end - start,
      toolCalls: row.toolCalls,
      edited: row.edited,
      created: row.created,
      byCommands: row.byCommands ?? null,
      commands: row.commands,
      flags: row.flags,
      areas: row.areas.map((a) => scrub(a, home)),
    };
  });
  const files = (input.files ?? []).map((f) => ({ ...f, path: scrub(f.path, home), ...(f.risk ? { risk: scrub(f.risk, home) } : {}) }));
  const hotspots = (input.hotspots ?? []).map((h) => ({ ...h, path: scrub(h.path, home) }));
  const totals = input.stats.totals;
  return {
    kind: "overview",
    version: 1,
    generatedAt: input.now ?? Date.now(),
    folder: folderOf(input.root, home),
    agent: input.agent ?? "auto",
    empty: input.stats.total === 0,
    stats: { total: input.stats.total, agents: input.stats.agents, totals, busiestAgent: input.stats.busiestAgent },
    sessions,
    files,
    hotspots,
    codebase: {
      files: input.snapshot?.totals.files ?? 0,
      lines: input.snapshot?.totals.lines ?? 0,
      dirty: input.snapshot?.totals.dirty ?? 0,
      isRepo: input.snapshot?.git.isRepo ?? false,
      churnDays: input.snapshot?.git.churnDays ?? 0,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Markdown

function mdFileNotes(r: ExportFileRow): string {
  return [
    r.deleted ? "deleted" : r.created ? "new" : "",
    r.edits > 1 ? `${r.edits} edits` : "",
    r.test ? "test" : "",
    r.committedOrUndone ? "committed or undone since" : "",
    r.committed ? "committed" : "",
    r.byRule === "package-manager" ? "likely from a package manager" : r.byRule === "named" ? "named in a command" : "",
    r.risk ?? "",
  ]
    .filter(Boolean)
    .join("; ");
}

function mdFileTable(title: string, rows: readonly ExportFileRow[], max = EXPORT_LIST_MAX): string[] {
  if (rows.length === 0) return [];
  const out = [`## ${mdCell(title)} (${rows.length})`, "", "| File | Added | Removed | Notes |", "|---|--:|--:|---|"];
  for (const r of rows.slice(0, max)) out.push(`| ${mdCode(r.path)} | ${r.added} | ${r.removed} | ${mdCell(mdFileNotes(r))} |`);
  if (rows.length > max) out.push(`| … ${rows.length - max} more (--json lists all) | | | |`);
  out.push("");
  return out;
}

function footerText(options: RenderOptions, now: number, html: boolean): string {
  const date = iso(now).slice(0, 10);
  const made = html
    ? `Made with <code>vibe-atlas export</code>${options.version ? ` ${esc(options.version)}` : ""} on ${date}.`
    : `Made with \`vibe-atlas export\`${options.version ? ` ${options.version}` : ""} on ${date}.`;
  const privacy = "Paths, counts, flags and times only: no prompts, titles, file contents or command lines; secrets masked; the home folder written `~`.";
  if (!html) return `${made} ${privacy}`;
  return `${made} ${privacy.replace("`~`", "<code>~</code>")} This file loads nothing and runs no scripts.`;
}

function sessionMarkdown(doc: SessionExport, options: RenderOptions): string {
  const out: string[] = [`# ${mdCell(doc.title)}`, ""];
  const s = doc.session;
  const when = sessionWhen(doc);
  const head: string[] = [];
  if (when) head.push(`**${when}**`);
  if (doc.source !== "git") {
    head.push(`${plural(s.toolCalls, "tool call")}${s.subagents ? ` incl. ${plural(s.subagents, "sub-agent")}` : ""}`);
    if (s.commands > 0) head.push(plural(s.commands, "shell command"));
  }
  if (head.length > 0) out.push(`${head.join(" · ")}.`, "");

  const touched: string[] = [];
  touched.push(`${doc.source === "git" ? "Changed" : "Edited"} **${num(doc.edited.length)}** ${doc.edited.length === 1 ? "file" : "files"} (+${num(doc.touched.added)} −${num(doc.touched.removed)})`);
  if (doc.edited.some((f) => f.created)) touched.push(`${num(doc.edited.filter((f) => f.created).length)} new`);
  if (doc.byCommands.length > 0) touched.push(`changed by commands **${num(doc.byCommands.length)}**`);
  if (doc.outside.length > 0) touched.push(`outside the folder **${num(doc.outside.length)}**`);
  if (doc.worthALook.length > 0) touched.push(`worth a look **${num(doc.worthALook.length)}**`);
  out.push(`${touched.join(" · ")}.`);
  if (doc.source !== "git") out.push("", readsLine(doc));
  out.push("");

  if (doc.worthALook.length > 0) {
    out.push(`## Worth a look (${doc.worthALook.length})`, "");
    for (const f of doc.worthALook) {
      out.push(f.kind === "file" ? `- ${mdCode(f.path ?? "")} (${mdCell(f.reason)})` : `- ${plural(f.count ?? 1, "command")}: ${mdCell(f.reason)}`);
    }
    out.push("");
  }
  if (doc.review.items.length > 0) {
    out.push(`## Before you trust it (${reviewCounts(doc.review)})`, "", "| | Check | Answer |", "|---|---|---|");
    for (const item of doc.review.items) {
      const files = item.files.length > 0 && !item.detail.includes(item.files[0]!) ? ` ${item.files.slice(0, 6).map(mdCode).join(", ")}${item.files.length > 6 ? `, +${item.files.length - 6} more` : ""}` : "";
      out.push(`| **${STATUS_WORDS[item.status]}** | ${mdCell(item.label)} | ${mdCell(item.detail)}${files} |`);
    }
    out.push("");
  }
  out.push(...mdFileTable(doc.source === "git" ? "Changed files" : "Edited files", doc.edited));
  out.push(...mdFileTable("Changed by shell commands, not by edit tools (from git)", doc.byCommands));
  out.push(...mdFileTable("Outside the folder", doc.outside));
  if (doc.touched.areas.length > 0) {
    out.push(`## Areas (${doc.touched.areas.length})`, "", "| Area | Files | Added | Removed |", "|---|--:|--:|--:|");
    for (const a of doc.touched.areas.slice(0, 12)) out.push(`| ${mdCode(a.area)} | ${a.files} | ${a.added} | ${a.removed} |`);
    if (doc.touched.areas.length > 12) out.push(`| … ${doc.touched.areas.length - 12} more (--json lists all) | | | |`);
    out.push("");
  }
  if (doc.notes.length > 0) {
    out.push("## Notes", "");
    for (const note of doc.notes) out.push(`- ${mdCell(note)}`);
    out.push("");
  }
  out.push("---", "", footerText(options, doc.generatedAt, false));
  return `${out.join("\n")}\n`;
}

function overviewWho(doc: OverviewExport): string {
  return doc.agent === "auto" ? "" : ` for ${AGENT[doc.agent]}`;
}

function overviewMarkdown(doc: OverviewExport, options: RenderOptions): string {
  const out: string[] = [`# ${mdCell(`Activity overview in ${doc.folder}${overviewWho(doc)}`)}`, ""];
  const t = doc.stats.totals;
  if (doc.empty) {
    out.push(`No agent sessions found for ${mdCell(doc.folder)}${overviewWho(doc)}.`, "");
  } else {
    const bits = [
      `${plural(t.sessions, "session")} across ${plural(doc.stats.agents.length, "agent")}`,
      `${plural(t.filesChanged, "file")} changed`,
      `${plural(t.commands, "command")}`,
      `${plural(t.activeDays, "active day")}`,
      t.firstActivity !== null && t.lastActivity !== null ? `${localStamp(t.firstActivity)} → ${localStamp(t.lastActivity)}` : "",
    ].filter(Boolean);
    out.push(`${bits.join(" · ")}.`, "");

    out.push(`## Agents (${doc.stats.agents.length})`, "", "| Agent | Sessions | Prompts | Files changed | Commands | Active days | First activity | Last activity | Avg session |", "|---|--:|--:|--:|--:|--:|---|---|---|");
    const promptCell = (p: number | null) => (p === null ? "-" : num(p));
    for (const a of doc.stats.agents) {
      out.push(`| ${mdCell(AGENT[a.agent])} | ${num(a.sessions)} | ${promptCell(a.prompts)} | ${num(a.filesChanged)} | ${num(a.commands)} | ${a.activeDays} | ${localStamp(a.firstActivity)} | ${localStamp(a.lastActivity)} | ${took(a.averageSessionLengthMs)} |`);
    }
    out.push(`| **Total** | **${num(t.sessions)}** | **${promptCell(t.prompts)}** | **${num(t.filesChanged)}** | **${num(t.commands)}** | **${t.activeDays}** | ${t.firstActivity === null ? "-" : localStamp(t.firstActivity)} | ${t.lastActivity === null ? "-" : localStamp(t.lastActivity)} | ${t.averageSessionLengthMs === null ? "-" : took(t.averageSessionLengthMs)} |`);
    out.push("");
    const busiest = doc.stats.agents[0];
    if (busiest) {
      const parts = [plural(busiest.sessions, "session"), `${plural(busiest.filesChanged, "file")} changed`, plural(busiest.commands, "command")];
      if (busiest.prompts !== null) parts.splice(1, 0, plural(busiest.prompts, "prompt"));
      out.push(`Busiest agent: **${AGENT[busiest.agent]}** (${parts.join(", ")}).`);
      out.push("");
    }

    out.push(`## Sessions (${doc.sessions.length})`, "", "| # | Started | Took | Agent | Edited | New | By cmds | Commands | Flags | Areas |", "|--:|---|---|---|--:|--:|--:|--:|--:|---|");
    for (const s of doc.sessions.slice(0, EXPORT_LIST_MAX)) {
      const areas = s.areas.length > 0 ? s.areas.map(mdCode).join(", ") : "—";
      out.push(`| ${s.index} | ${localStamp(s.start)} | ${took(s.durationMs)} | ${mdCell(s.agentName)} | ${s.edited} | ${s.created} | ${s.byCommands === null ? "-" : s.byCommands} | ${s.commands} | ${s.flags} | ${areas} |`);
    }
    if (doc.sessions.length > EXPORT_LIST_MAX) out.push(`| … ${doc.sessions.length - EXPORT_LIST_MAX} more (--json lists all) | | | | | | | | | |`);
    out.push("");

    if (doc.files.length > 0) {
      out.push(`## Files edited (${doc.files.length})`, "", "| File | Sessions | Edits | Added | Removed | Notes |", "|---|--:|--:|--:|--:|---|");
      for (const f of doc.files.slice(0, OVERVIEW_FILE_MAX)) {
        const notes = [f.deleted ? "deleted" : f.created ? "new" : "", f.test ? "test" : "", f.risk ?? ""].filter(Boolean).join("; ");
        out.push(`| ${mdCode(f.path)} | ${f.sessions} | ${f.edits} | ${f.added} | ${f.removed} | ${mdCell(notes)} |`);
      }
      if (doc.files.length > OVERVIEW_FILE_MAX) out.push(`| … ${doc.files.length - OVERVIEW_FILE_MAX} more (--json lists all) | | | | | |`);
      out.push("");
    }
  }

  if (doc.hotspots.length > 0) {
    const history = doc.codebase.isRepo && doc.codebase.churnDays > 0 ? `last ${plural(doc.codebase.churnDays, "day")} of git history` : "no git history: ranked by size";
    out.push(`## Hotspots (${doc.hotspots.length})`, "", `Ranked by change frequency and size (${history}).`, "", "| # | File | Lines | Commits | Language |", "|--:|---|--:|--:|---|");
    doc.hotspots.forEach((h, i) => out.push(`| ${i + 1} | ${mdCode(h.path)} | ${num(h.lines)} | ${num(h.churn)} | ${mdCell(h.language)} |`));
    out.push("");
  }
  if (doc.codebase.files > 0) {
    out.push("## Folder", "", `${plural(doc.codebase.files, "file")}, ${plural(doc.codebase.lines, "line")}, ${plural(doc.codebase.dirty, "uncommitted file")}.`, "");
  }
  out.push("---", "", footerText(options, doc.generatedAt, false));
  return `${out.join("\n")}\n`;
}

// ---------------------------------------------------------------------------------------------
// HTML: one self-contained page, inline CSS only, no scripts, nothing loaded

const STYLE = `
:root{color-scheme:light dark;--bg:#fbfbfa;--fg:#1d1d1f;--muted:#6b6b70;--line:#e3e3e6;--card:#fff;--edit:#0a84a8;--read:#4a6cf7;--risk:#c4314b;--add:#1a7f37;--del:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--fg:#ececef;--muted:#9a9aa2;--line:#2c2c31;--card:#1c1c20;--edit:#35c4e6;--read:#8ea2ff;--risk:#ff6b81;--add:#4cc46a;--del:#ff7a6e}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:960px;margin:0 auto;padding:24px 16px 48px}h1{font-size:1.4rem;margin:0 0 4px}h2{font-size:1.05rem;margin:28px 0 8px}
.sub,.note,footer{color:var(--muted)}.sub{margin:0 0 16px}
.chips{display:flex;flex-wrap:wrap;gap:8px;padding:0;margin:0;list-style:none}.chips li{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 10px}.chips b{font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden}
th,td{text-align:left;padding:6px 10px;border-top:1px solid var(--line);vertical-align:top}th{font-weight:600;color:var(--muted);border-top:0}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.add{color:var(--add)}.del{color:var(--del)}
.path{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em;word-break:break-all}
tr.risk td:first-child{box-shadow:inset 3px 0 var(--risk)}
ul.flags{padding-left:20px}ul.flags li::marker{color:var(--risk)}
ul.review{list-style:none;padding:0;margin:0;background:var(--card);border:1px solid var(--line);border-radius:8px}ul.review li{padding:8px 12px;border-top:1px solid var(--line)}ul.review li:first-child{border-top:0}
.st{display:inline-block;min-width:5.2em;font-weight:600;font-size:.85em}.st-look{color:var(--risk)}.st-ok{color:var(--add)}.st-unknown,.st-note{color:var(--muted)}ul.review .files{display:block;margin:2px 0 0 5.6em}
ul.notes{padding-left:20px}ul.notes li{margin:4px 0}
.empty{font-size:1.05rem;margin:24px 0}
footer{margin-top:32px;font-size:.85em;border-top:1px solid var(--line);padding-top:12px}
@media print{
:root{color-scheme:light;--bg:#fff;--fg:#111;--muted:#555;--line:#ccc;--card:#fff;--edit:#0b6e8a;--read:#3a55c8;--risk:#a3203a;--add:#156b2e;--del:#9c1f18}
@page{margin:16mm}
body{background:#fff;color:#111;font-size:11pt}
main{max-width:none;padding:0}
h1{font-size:18pt}h2{font-size:13pt;break-after:avoid;page-break-after:avoid}
tr,ul.review li,.chips li,ul.flags li,ul.notes li{break-inside:avoid;page-break-inside:avoid}
table{overflow:visible;border-radius:0}
footer{margin-top:18pt}
}
`;

const sha256 = (text: string) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

function htmlPage(title: string, body: string[], options: RenderOptions, now: number): string {
  const csp = `default-src 'none'; style-src ${sha256(STYLE)}; base-uri 'none'; form-action 'none'`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="vibe-atlas${options.version ? ` ${esc(options.version)}` : ""}">
<title>${esc(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body.filter(Boolean).join("\n")}
<footer>${footerText(options, now, true)}</footer>
</main>
</body>
</html>
`;
}

function htmlFileTable(id: string, title: string, rows: readonly ExportFileRow[], max = Infinity): string {
  if (rows.length === 0) return "";
  const shown = rows.slice(0, max);
  const body = shown
    .map(
      (r) =>
        `<tr${r.risk ? ' class="risk"' : ""}><td class="path">${esc(r.path)}</td><td class="num add">+${r.added}</td><td class="num del">−${r.removed}</td><td>${esc(mdFileNotes(r))}</td></tr>`,
    )
    .join("\n");
  const more = rows.length > max ? `\n<p class="note">… ${rows.length - max} more (--json lists all).</p>` : "";
  return `<section aria-labelledby="${id}"><h2 id="${id}">${esc(`${title} (${rows.length})`)}</h2><table><thead><tr><th>File</th><th class="num">Added</th><th class="num">Removed</th><th>Notes</th></tr></thead><tbody>\n${body}\n</tbody></table>${more}</section>`;
}

function sessionHtml(doc: SessionExport, options: RenderOptions): string {
  const s = doc.session;
  const when = sessionWhen(doc);
  const sub = [
    when,
    doc.source !== "git" ? `${plural(s.toolCalls, "tool call")}${s.subagents ? ` incl. ${plural(s.subagents, "sub-agent")}` : ""}` : "",
    doc.source !== "git" && s.commands > 0 ? plural(s.commands, "shell command") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const chips = [
    `<li>${doc.source === "git" ? "Changed" : "Edited"} <b>${doc.edited.length}</b> ${doc.edited.length === 1 ? "file" : "files"} <span class="add">+${doc.touched.added}</span> <span class="del">−${doc.touched.removed}</span></li>`,
    `<li>New <b>${doc.edited.filter((f) => f.created).length}</b></li>`,
    doc.byCommands.length ? `<li>Changed by commands <b>${doc.byCommands.length}</b></li>` : "",
    `<li>Worth a look <b>${doc.worthALook.length}</b></li>`,
    doc.source === "git" ? "" : `<li>Commands <b>${s.commands}</b></li>`,
    doc.source === "claude-code" ? `<li>Files read <b>${doc.touched.reads.files}</b></li>` : "",
    doc.outside.length ? `<li>Outside the folder <b>${doc.outside.length}</b></li>` : "",
  ].filter(Boolean);
  const reads = doc.source !== "git" ? `<p class="note">${esc(readsLine(doc))}</p>` : "";
  const flags = doc.worthALook.length
    ? `<section aria-labelledby="h-flags"><h2 id="h-flags">${esc(`Worth a look (${doc.worthALook.length})`)}</h2><ul class="flags">${doc.worthALook
        .map((f) => `<li>${f.kind === "file" ? `<span class="path">${esc(f.path ?? "")}</span> (${esc(f.reason)})` : esc(`${plural(f.count ?? 1, "command")}: ${f.reason}`)}</li>`)
        .join("")}</ul></section>`
    : "";
  const checklist = doc.review.items.length
    ? `<section aria-labelledby="h-review"><h2 id="h-review">${esc(`Before you trust it (${reviewCounts(doc.review)})`)}</h2><ul class="review">${doc.review.items
        .map(
          (i) =>
            `<li><span class="st st-${i.status}">${STATUS_WORDS[i.status]}</span> <b>${esc(i.label)}</b>: ${esc(i.detail)}${i.files.length && !i.detail.includes(i.files[0]!) ? `<span class="files path">${esc(i.files.slice(0, 8).join(", ") + (i.files.length > 8 ? `, +${i.files.length - 8} more` : ""))}</span>` : ""}</li>`,
        )
        .join("")}</ul></section>`
    : "";
  const areas = doc.touched.areas.length
    ? `<section aria-labelledby="h-areas"><h2 id="h-areas">${esc(`Areas (${doc.touched.areas.length})`)}</h2><table><thead><tr><th>Area</th><th class="num">Files</th><th class="num">Added</th><th class="num">Removed</th></tr></thead><tbody>${doc.touched.areas
        .slice(0, 12)
        .map((a) => `<tr><td class="path">${esc(a.area)}</td><td class="num">${a.files}</td><td class="num add">+${a.added}</td><td class="num del">−${a.removed}</td></tr>`)
        .join("")}</tbody></table></section>`
    : "";
  const notes = doc.notes.length ? `<section aria-labelledby="h-notes"><h2 id="h-notes">Notes</h2><ul class="notes">${doc.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></section>` : "";
  return htmlPage(
    doc.title,
    [
      `<h1>${esc(doc.title)}</h1>`,
      sub ? `<p class="sub">${esc(sub)}</p>` : "",
      `<ul class="chips">${chips.join("")}</ul>`,
      reads,
      flags,
      checklist,
      htmlFileTable("h-edited", doc.source === "git" ? "Changed files" : "Edited files", doc.edited),
      htmlFileTable("h-commands", "Changed by shell commands, not by edit tools (from git)", doc.byCommands),
      htmlFileTable("h-outside", "Outside the folder", doc.outside),
      areas,
      notes,
    ],
    options,
    doc.generatedAt,
  );
}

function overviewHtml(doc: OverviewExport, options: RenderOptions): string {
  const who = overviewWho(doc);
  const title = `Activity overview in ${doc.folder}${who}`;
  const body: string[] = [`<h1>${esc(title)}</h1>`];
  if (doc.empty) {
    body.push(`<p class="empty">${esc(`No agent sessions found for ${doc.folder}${who}.`)}</p>`);
  } else {
    const t = doc.stats.totals;
    const bits = [
      `${plural(t.sessions, "session")} across ${plural(doc.stats.agents.length, "agent")}`,
      `${plural(t.filesChanged, "file")} changed`,
      `${plural(t.commands, "command")}`,
      `${plural(t.activeDays, "active day")}`,
      t.firstActivity !== null && t.lastActivity !== null ? `${localStamp(t.firstActivity)} → ${localStamp(t.lastActivity)}` : "",
    ].filter(Boolean);
    body.push(`<p class="sub">${esc(`${bits.join(" · ")}.`)}</p>`);
    const promptCell = (p: number | null) => (p === null ? "-" : num(p));
    const agentRows = doc.stats.agents
      .map(
        (a) =>
          `<tr><td>${esc(AGENT[a.agent])}</td><td class="num">${num(a.sessions)}</td><td class="num">${promptCell(a.prompts)}</td><td class="num">${num(a.filesChanged)}</td><td class="num">${num(a.commands)}</td><td class="num">${a.activeDays}</td><td>${localStamp(a.firstActivity)}</td><td>${localStamp(a.lastActivity)}</td><td class="num">${took(a.averageSessionLengthMs)}</td></tr>`,
      )
      .join("\n");
    const totalRow = `<tr><td><b>Total</b></td><td class="num"><b>${num(t.sessions)}</b></td><td class="num"><b>${promptCell(t.prompts)}</b></td><td class="num"><b>${num(t.filesChanged)}</b></td><td class="num"><b>${num(t.commands)}</b></td><td class="num"><b>${t.activeDays}</b></td><td>${t.firstActivity === null ? "-" : localStamp(t.firstActivity)}</td><td>${t.lastActivity === null ? "-" : localStamp(t.lastActivity)}</td><td class="num">${t.averageSessionLengthMs === null ? "-" : took(t.averageSessionLengthMs)}</td></tr>`;
    body.push(
      `<section aria-labelledby="h-agents"><h2 id="h-agents">${esc(`Agents (${doc.stats.agents.length})`)}</h2><table><thead><tr><th>Agent</th><th class="num">Sessions</th><th class="num">Prompts</th><th class="num">Files changed</th><th class="num">Commands</th><th class="num">Active days</th><th>First activity</th><th>Last activity</th><th class="num">Avg session</th></tr></thead><tbody>\n${agentRows}\n${totalRow}\n</tbody></table></section>`,
    );
    const busiest = doc.stats.agents[0];
    if (busiest) {
      const parts = [plural(busiest.sessions, "session"), `${plural(busiest.filesChanged, "file")} changed`, plural(busiest.commands, "command")];
      if (busiest.prompts !== null) parts.splice(1, 0, plural(busiest.prompts, "prompt"));
      body.push(`<p>Busiest agent: <b>${esc(AGENT[busiest.agent])}</b> (${esc(parts.join(", "))}).</p>`);
    }
    const sessionRows = doc.sessions
      .slice(0, EXPORT_LIST_MAX)
      .map(
        (s) =>
          `<tr><td class="num">${s.index}</td><td>${localStamp(s.start)}</td><td class="num">${took(s.durationMs)}</td><td>${esc(s.agentName)}</td><td class="num">${s.edited}</td><td class="num">${s.created}</td><td class="num">${s.byCommands === null ? "-" : s.byCommands}</td><td class="num">${s.commands}</td><td class="num">${s.flags}</td><td class="path">${s.areas.length > 0 ? esc(s.areas.join(", ")) : "—"}</td></tr>`,
      )
      .join("\n");
    body.push(
      `<section aria-labelledby="h-sessions"><h2 id="h-sessions">${esc(`Sessions (${doc.sessions.length})`)}</h2><table><thead><tr><th class="num">#</th><th>Started</th><th class="num">Took</th><th>Agent</th><th class="num">Edited</th><th class="num">New</th><th class="num">By cmds</th><th class="num">Commands</th><th class="num">Flags</th><th>Areas</th></tr></thead><tbody>\n${sessionRows}\n</tbody></table>${doc.sessions.length > EXPORT_LIST_MAX ? `<p class="note">… ${doc.sessions.length - EXPORT_LIST_MAX} more (--json lists all).</p>` : ""}</section>`,
    );
    if (doc.files.length > 0) {
      const shown = doc.files.slice(0, OVERVIEW_FILE_MAX);
      const rows = shown
        .map((f) => {
          const notes = [f.deleted ? "deleted" : f.created ? "new" : "", f.test ? "test" : "", f.risk ?? ""].filter(Boolean).join("; ");
          return `<tr${f.risk ? ' class="risk"' : ""}><td class="path">${esc(f.path)}</td><td class="num">${f.sessions}</td><td class="num">${f.edits}</td><td class="num add">+${f.added}</td><td class="num del">−${f.removed}</td><td>${esc(notes)}</td></tr>`;
        })
        .join("\n");
      body.push(
        `<section aria-labelledby="h-files"><h2 id="h-files">${esc(`Files edited (${doc.files.length})`)}</h2><table><thead><tr><th>File</th><th class="num">Sessions</th><th class="num">Edits</th><th class="num">Added</th><th class="num">Removed</th><th>Notes</th></tr></thead><tbody>\n${rows}\n</tbody></table>${doc.files.length > OVERVIEW_FILE_MAX ? `<p class="note">… ${doc.files.length - OVERVIEW_FILE_MAX} more (--json lists all).</p>` : ""}</section>`,
      );
    }
  }
  if (doc.hotspots.length > 0) {
    const history = doc.codebase.isRepo && doc.codebase.churnDays > 0 ? `last ${plural(doc.codebase.churnDays, "day")} of git history` : "no git history: ranked by size";
    const rows = doc.hotspots.map((h, i) => `<tr><td class="num">${i + 1}</td><td class="path">${esc(h.path)}</td><td class="num">${num(h.lines)}</td><td class="num">${num(h.churn)}</td><td>${esc(h.language)}</td></tr>`).join("\n");
    body.push(
      `<section aria-labelledby="h-hotspots"><h2 id="h-hotspots">${esc(`Hotspots (${doc.hotspots.length})`)}</h2><p class="note">${esc(`Ranked by change frequency and size (${history}).`)}</p><table><thead><tr><th class="num">#</th><th>File</th><th class="num">Lines</th><th class="num">Commits</th><th>Language</th></tr></thead><tbody>\n${rows}\n</tbody></table></section>`,
    );
  }
  if (doc.codebase.files > 0) {
    body.push(`<p class="note">${esc(`${plural(doc.codebase.files, "file")}, ${plural(doc.codebase.lines, "line")}, ${plural(doc.codebase.dirty, "uncommitted file")}.`)}</p>`);
  }
  return htmlPage(title, body, options, doc.generatedAt);
}

/** The document as Markdown (the default output of `vibe-atlas export`). */
export function exportMarkdownDoc(doc: ExportDoc, options: RenderOptions = {}): string {
  return doc.kind === "session" ? sessionMarkdown(doc, options) : overviewMarkdown(doc, options);
}

/** The document as one self-contained, script-free, print-friendly HTML page. */
export function exportHtmlDoc(doc: ExportDoc, options: RenderOptions = {}): string {
  return doc.kind === "session" ? sessionHtml(doc, options) : overviewHtml(doc, options);
}
