/**
 * Which folders your agents worked in, ranked (`vibe-atlas projects`, MCP `projects`).
 *
 * Over the last N days (30 by default), every folder with sessions on this machine is summed
 * with the same builders as `stats` and `files`: sessions, prompts, files edited (by edit tools),
 * commands, the agents seen (with session counts) and the latest activity. Folders are ranked by
 * sessions, then by last activity (ties: folder name).
 *
 * Machine-wide discovery reuses the walk `agents` and `search` use: `findAllSessions` per agent
 * (the folders each reader can name, then the sessions filed there) and `listSessions` per
 * folder for the rows (`promptCounts: true, fileEdits: true`). Cursor's transcripts do not name
 * their folder and Aider's history has no list of repositories, so neither can be placed in a
 * folder here; Claude Code's SessionFiles carry no `cwd`, so its folders come from the same
 * project-folder walk (`findAllSessionFolders`).
 *
 * Privacy is the sessions list's: counts, agent names and folder paths only — never a prompt, a
 * title, a command line or a file's content. Folder names go through `scrub`: the home folder is
 * written `~` and secrets are masked.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AGENT_LIST } from "./agent-list.ts";
import { buildStats } from "./activity-stats.ts";
import { intervalOf } from "./activity-timeline.ts";
import { scrub } from "./recap-export.ts";
import { AGENT_SHORT, listSessions } from "./session-list.ts";
import { ago, findAllSessionFolders, findAllSessions, type AgentChoice } from "./sessions.ts";
import { projectFolderName, type Agent, type SessionFile } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

/** The period covered when `--days` is not given. */
export const DEFAULT_PROJECTS_DAYS = 30;
/** Folders listed when `--limit` is not given. */
export const DEFAULT_PROJECTS_LIMIT = 20;
/** The lowest `--limit` accepted for `projects`. */
export const MIN_PROJECTS_LIMIT = 1;
/** The highest `--limit` accepted for `projects`. */
export const MAX_PROJECTS_LIMIT = 100;

/** One agent's session count in a folder. */
export interface ProjectAgentCount {
  agent: Agent;
  /** Sessions this agent recorded in the folder in the period. */
  sessions: number;
}

/** One folder's activity totals for the period. */
export interface ProjectActivity {
  /** The folder, scrubbed (home folder written `~`, secrets masked). */
  folder: string;
  sessions: number;
  /** Prompts typed by the person, summed where the reader counts them; null when none does. */
  prompts: number | null;
  /** Distinct files the agents' edit tools changed in the folder (not files changed only by shell commands). */
  filesEdited: number;
  commands: number;
  /** Agents with sessions, busiest first (same order as `stats`). */
  agents: ProjectAgentCount[];
  /** Unix ms of the latest session end in the period. */
  lastActivity: number;
}

export interface ProjectsReport {
  /** The `--days` window (always set: the period the feature reports on). */
  windowDays: number;
  /** Unix ms: start of the window. */
  from: number;
  /** Unix ms: end of the window. */
  to: number;
  /** Folders with sessions in the period, before `limit`. */
  total: number;
  /** The busiest folders, ranked by sessions then last activity, at most `limit`. */
  projects: ProjectActivity[];
}

/** One folder's session rows (from `listSessions` with `promptCounts: true, fileEdits: true`). */
export interface ProjectFolder {
  /** The folder's resolved path. */
  root: string;
  rows: readonly SessionRow[];
}

export interface ProjectsOptions {
  /** Only sessions that were running in the last N days (default {@link DEFAULT_PROJECTS_DAYS}). */
  days?: number;
  /** Unix ms "now" for the days window (tests). */
  now?: number;
  /** Most folders listed (default {@link DEFAULT_PROJECTS_LIMIT}). */
  limit?: number;
  /** Whose sessions to count (default `auto`: every agent). */
  agent?: AgentChoice;
  /** The home folder written `~` (default: this user's). */
  home?: string;
}

export interface MachineProjectsOptions extends ProjectsOptions {
  env?: Record<string, string | undefined>;
}

const DAY_MS = 86_400_000;

/** Forward slashes and no leading `./`, so `src/a.ts` and `./src\a.ts` are the same file. */
function normalizePath(file: string): string {
  return file.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** Distinct files the edit tools changed in rows inside the window, for the chosen agent(s). */
function editedFiles(rows: readonly SessionRow[], agent: AgentChoice, cutoff: number, now: number): number {
  const edited = new Set<string>();
  for (const row of rows) {
    if (agent !== "auto" && row.agent !== agent) continue;
    const { start, end } = intervalOf(row);
    if (!(end >= cutoff && start <= now)) continue;
    for (const f of row.fileEdits ?? []) edited.add(normalizePath(f.path));
  }
  return edited.size;
}

/**
 * Sums each folder's session rows over the last `days` days (default 30) and ranks the folders
 * by sessions (ties: last activity, then folder name). A folder with no sessions in the period
 * is left out; `total` counts the folders before `limit` is applied.
 */
export function buildProjects(folders: readonly ProjectFolder[], options: ProjectsOptions = {}): ProjectsReport {
  const days = options.days ?? DEFAULT_PROJECTS_DAYS;
  const now = options.now ?? Date.now();
  const limit = Math.max(0, options.limit ?? DEFAULT_PROJECTS_LIMIT);
  const agent = options.agent ?? "auto";
  const home = options.home ?? os.homedir();
  const cutoff = now - days * DAY_MS;

  const projects: ProjectActivity[] = [];
  for (const input of folders) {
    const stats = buildStats(input.root, input.rows, { agent, days, now });
    if (stats.totals.sessions === 0 || stats.totals.lastActivity === null) continue;
    projects.push({
      folder: scrub(input.root, home),
      sessions: stats.totals.sessions,
      prompts: stats.totals.prompts,
      filesEdited: editedFiles(input.rows, agent, cutoff, now),
      commands: stats.totals.commands,
      agents: stats.agents.map((a) => ({ agent: a.agent, sessions: a.sessions })),
      lastActivity: stats.totals.lastActivity,
    });
  }
  projects.sort((a, b) => b.sessions - a.sessions || b.lastActivity - a.lastActivity || (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0));
  return { windowDays: days, from: cutoff, to: now, total: projects.length, projects: projects.slice(0, limit) };
}

function count(n: number): string {
  return n.toLocaleString("en-US");
}

function agentList(agents: readonly ProjectAgentCount[]): string {
  if (agents.length === 0) return "none";
  return agents.map((g) => `${AGENT_SHORT[g.agent] ?? g.agent} ${count(g.sessions)}`).join(", ");
}

/** The projects as a plain-text aligned table for a terminal. */
export function projectsText(report: ProjectsReport): string {
  const days = `${count(report.windowDays)} ${report.windowDays === 1 ? "day" : "days"}`;
  if (report.total === 0) return `No sessions in the last ${days}.`;
  const plural = (n: number, word: string): string => `${count(n)} ${word}${n === 1 ? "" : "s"}`;
  const out: string[] = [];
  const listed = report.projects.length;
  const shown = report.projects.reduce((n, p) => n + p.sessions, 0);
  out.push(`Projects with agent sessions in the last ${days}: ${plural(report.total, "folder")}, ${plural(shown, "session")}${listed < report.total ? ` (top ${listed})` : ""}.`);
  out.push("");
  const header = ["folder", "sessions", "prompts", "files edited", "commands", "last activity", "agents"];
  const cells = report.projects.map((p) => [
    p.folder,
    count(p.sessions),
    p.prompts === null ? "-" : count(p.prompts),
    count(p.filesEdited),
    count(p.commands),
    ago(p.lastActivity, report.to),
    agentList(p.agents),
  ]);
  const widths = header.map((h, c) => Math.max(h.length, ...cells.map((row) => row[c]!.length)));
  const right = new Set([1, 2, 3, 4]);
  const fmt = (row: string[]) =>
    row.map((cell, c) => (c === row.length - 1 ? cell : right.has(c) ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!))).join("  ").trimEnd();
  out.push(`  ${fmt(header)}`);
  for (const row of cells) out.push(`  ${fmt(row)}`);
  out.push("");
  const more = report.total - listed;
  if (more > 0) out.push(`${plural(more, "more folder")} not shown (--limit <n>).`);
  out.push("Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).");
  out.push("Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); \"-\" where the agent's reader does not.");
  out.push("Ranked by sessions, then last activity. Counts, agent names and folder paths only; the home folder is written ~.");
  return out.join("\n");
}

/** Every session of the chosen agent(s) on this machine, grouped by the folder it ran in (by real path). */
async function sessionsByFolder(agent: AgentChoice, env: Record<string, string | undefined>): Promise<Map<string, { root: string; sessions: SessionFile[] }>> {
  const byFolder = new Map<string, { root: string; sessions: SessionFile[] }>();
  const realOf = new Map<string, string>();
  const real = async (root: string): Promise<string> => {
    let key = realOf.get(root);
    if (key === undefined) {
      key = await fs.realpath(root).catch(() => root);
      realOf.set(root, key);
    }
    return key;
  };
  const agents = (agent === "auto" ? AGENT_LIST : [agent]) as readonly Agent[];
  // One agent at a time: each reader walks its own store, and 36 at once would only queue on disk.
  for (const one of agents) {
    const found = await findAllSessions(one, env);
    if (found.length === 0) continue;
    // Claude Code's SessionFiles carry no `cwd`: each project folder is named after the folder it ran in, and the machine-wide folder walk reads that folder from the newest transcript in it.
    let claudeDirs: Map<string, string> | undefined;
    if (one === "claude-code") {
      claudeDirs = new Map();
      for (const f of await findAllSessionFolders("claude-code", env)) {
        const name = projectFolderName(f.dir);
        if (!claudeDirs.has(name)) claudeDirs.set(name, f.dir);
      }
    }
    for (const session of found) {
      const dir = session.cwd ?? (claudeDirs ? claudeDirs.get(path.basename(path.dirname(session.file))) : undefined);
      if (!dir) continue; // the reader's sessions name no folder (Cursor, ...)
      const root = path.resolve(dir);
      const key = await real(root);
      const group = byFolder.get(key);
      if (group) group.sessions.push(session);
      else byFolder.set(key, { root, sessions: [session] });
    }
  }
  return byFolder;
}

/**
 * Every session on this machine with the folder it ran in, newest first: the machine-wide walk
 * `projects` uses (`sessionsByFolder`). Sessions whose reader names no folder (Cursor, Aider) are
 * left out.
 */
export async function machineSessions(agent: AgentChoice = "auto", env: Record<string, string | undefined> = process.env): Promise<{ root: string; session: SessionFile }[]> {
  const byFolder = await sessionsByFolder(agent, env);
  const all: { root: string; session: SessionFile }[] = [];
  for (const group of byFolder.values()) for (const session of group.sessions) all.push({ root: group.root, session });
  return all.sort((x, y) => y.session.modified - x.session.modified);
}

/**
 * Every folder with sessions on this machine over the last `days` days (default 30), ranked: the
 * same machine-wide walk `agents` uses (`findAllSessions` per agent) and `listSessions` per
 * folder. No scan, no git, no map.
 */
export async function projectsForMachine(options: MachineProjectsOptions = {}): Promise<ProjectsReport> {
  const env = options.env ?? process.env;
  const days = options.days ?? DEFAULT_PROJECTS_DAYS;
  const now = options.now ?? Date.now();
  const limit = options.limit ?? DEFAULT_PROJECTS_LIMIT;
  const agent = options.agent ?? "auto";
  const home = options.home ?? os.homedir();
  const cutoff = now - days * DAY_MS;
  const byFolder = await sessionsByFolder(agent, env);
  const folders: ProjectFolder[] = [];
  for (const [real, group] of byFolder) {
    // A session whose last write is before the window cannot have been running inside it.
    const sessions = group.sessions.filter((s) => s.modified >= cutoff);
    if (sessions.length === 0) continue;
    const roots = [...new Set([group.root, real])];
    const list = await listSessions(roots, { agent, limit: Infinity, sessions, promptCounts: true, fileEdits: true, env });
    folders.push({ root: group.root, rows: list.rows });
  }
  return buildProjects(folders, { days, now, limit, agent, home });
}
