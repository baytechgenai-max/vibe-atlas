/**
 * Which agents Vibe Atlas reads are on this machine (`vibe-atlas agents`).
 *
 * For every agent in `AGENT_LABELS` (its order), in one pass:
 * - how many sessions it recorded in any folder on this machine, and the newest session's last
 *   write: the same per-agent lookup `sessions` and `timeline` use (`findSessions`), walked over
 *   every folder the reader can name (`findAllSessions` in `sessions.ts`);
 * - whether `setup --write <agent>` has a config entry for it: the file(s) `setup-write.ts`'s
 *   table names for that agent are read and checked for a `vibe-atlas` server entry with the same
 *   planners setup edits with. Aider has no MCP client, so setup writes nothing for it.
 *
 * Privacy: counts, times and labels only. No session title, prompt, command, transcript path or
 * config path is read into the report or printed; the config column is just yes or no.
 */
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { setupInput, type SetupInput } from "./setup.ts";
import { planGooseConfig } from "./setup-yaml.ts";
import {
  CLINE_EDITORS,
  openCodeServersEntry,
  planJson,
  planReasonixToml,
  planToml,
  planVibeToml,
  planYaml,
  target,
  type Edit,
  type SetupAgent,
  type StdioEntry,
  type Target,
  type TargetOptions,
  type WriteAgent,
} from "./setup-write.ts";
import type { Agent } from "./session-recap.ts";
import { AGENT_LABELS, findAllSessions, type AgentChoice } from "./sessions.ts";

/** Every agent Vibe Atlas reads, in `AGENT_LABELS` order (`auto` is the choice of all, not an agent). */
export const AGENT_LIST: readonly Agent[] = (Object.keys(AGENT_LABELS) as AgentChoice[]).filter((a): a is Agent => a !== "auto");

/** Roo Code's global file lives in one of these editors' storage (`--editor`). */
const ROO_EDITORS = CLINE_EDITORS.filter((e): e is Exclude<(typeof CLINE_EDITORS)[number], "shared"> => e !== "shared");

/** One agent's row. */
export interface AgentSummary {
  agent: Agent;
  label: string;
  /** Sessions recorded in any folder on this machine. */
  sessions: number;
  /** Unix ms of the newest session's last write, or null when none was found. */
  newest: number | null;
  /** Whether `setup --write` has a vibe-atlas config entry for this agent. */
  config: boolean;
}

export interface AgentsReport {
  /** Every agent Vibe Atlas reads, in `AGENT_LABELS` order. */
  agents: AgentSummary[];
  /** Sessions across all agents. */
  total: number;
  /** Agents with at least one session. */
  withSessions: number;
  /** Agents with a vibe-atlas config entry. */
  withConfig: number;
}

export interface AgentsOptions {
  env?: Record<string, string | undefined>;
  home?: string;
  project?: string;
}

export interface SetupCheckOptions {
  home?: string;
  env?: Record<string, string | undefined>;
  project?: string;
  /** The running script path an entry would name (default: this module). */
  script?: string;
}

/** One file `setup --write <agent>` can write, and the flags that pick it. */
export interface SetupTargetChoice {
  target: Target;
  /** The flags `setup --write` takes to pick this file (`--global`, `--editor code`, `--vscode-file root`). */
  flags: string[];
}

/** The config files `setup --write <agent>` can write on this machine, with the flags that pick each. */
export function setupConfigChoices(agent: SetupAgent, input: SetupInput, options: TargetOptions): SetupTargetChoice[] {
  if (agent === "aider") return [];
  const make = (extra: Partial<TargetOptions>, flags: string[]): SetupTargetChoice | null => {
    try {
      return { target: target(agent as WriteAgent, input, { ...options, ...extra }), flags };
    } catch {
      return null;
    }
  };
  const list: (SetupTargetChoice | null)[] = [];
  switch (agent) {
    case "cursor":
    case "opencode":
    case "mimocode":
    case "kilo":
    case "zed":
    case "continue":
      // These have a project file and a user file (`--global`).
      list.push(make({ global: false }, []), make({ global: true }, ["--global"]));
      break;
    case "roo":
      list.push(make({ global: false }, []));
      for (const editor of ROO_EDITORS) list.push(make({ global: true, editor }, ["--global", "--editor", editor]));
      break;
    case "cline":
      // The shared 4.x file and each editor's 3.x file (`--editor`).
      for (const editor of CLINE_EDITORS) list.push(make({ editor }, editor === "shared" ? [] : ["--editor", editor]));
      break;
    case "vscode":
      // `.vscode/mcp.json` and the workspace-root `.mcp.json` (`--vscode-file root`).
      list.push(make({ vscodeFile: "vscode" }, []), make({ vscodeFile: "root" }, ["--vscode-file", "root"]));
      break;
    default:
      list.push(make({}, []));
  }
  return list.filter((c): c is SetupTargetChoice => c !== null);
}

/** The config files `setup --write <agent>` can write on this machine (its table in `setup-write.ts`). */
export function setupConfigTargets(agent: SetupAgent, input: SetupInput, options: TargetOptions): Target[] {
  return setupConfigChoices(agent, input, options).map((c) => c.target);
}

/** Whether one config file holds a `vibe-atlas` entry, read the way `setup --write` reads it. */
function entryInConfig(t: Target, text: string): boolean {
  try {
    let edit: Edit;
    if (t.format === "toml") edit = planToml(text, t.entry as StdioEntry);
    else if (t.format === "vibe-toml") edit = planVibeToml(text, t.entry as StdioEntry);
    else if (t.format === "reasonix-toml") edit = planReasonixToml(text, t.entry as StdioEntry);
    else if (t.format === "goose-yaml") edit = planGooseConfig(text, t.entry as StdioEntry);
    else if (t.format === "yaml") edit = planYaml(text, t.entry as StdioEntry);
    else edit = planJson(text, t.entry, { comments: t.comments, key: t.key, trailingCommas: t.trailingCommas, keep: t.keep });
    // "same" and "update" both mean the entry is already there; only "add" means it is missing.
    if (edit.status === "same" || edit.status === "update") return true;
  } catch {
    // A missing or malformed file is not an entry.
  }
  // OpenCode 2 keeps its own form, mcp.servers.vibe-atlas, over the one setup writes.
  if (t.agent === "opencode") return openCodeServersEntry(text);
  return false;
}

/** Whether `setup --write` has a config entry for `agent` on this machine (yes or no; no path is returned). */
export function hasSetupEntry(agent: Agent, options: SetupCheckOptions = {}): boolean {
  if (agent === "aider") return false;
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  const project = options.project ?? process.cwd();
  const input = setupInput(options.script ?? fileURLToPath(import.meta.url), project, env);
  for (const t of setupConfigTargets(agent, input, { home, env })) {
    let text: string;
    try {
      if (!fs.statSync(t.file).isFile()) continue;
      text = fs.readFileSync(t.file, "utf8");
    } catch {
      continue;
    }
    if (entryInConfig(t, text)) return true;
  }
  return false;
}

/** Counts sessions per agent across every folder on this machine, and checks setup's config entry. */
export async function buildAgentsReport(options: AgentsOptions = {}): Promise<AgentsReport> {
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  const project = options.project ?? process.cwd();
  const agents: AgentSummary[] = [];
  // One agent at a time: each reader walks its own store, and 36 at once would only queue on disk.
  for (const agent of AGENT_LIST) {
    const found = await findAllSessions(agent, env);
    let newest: number | null = null;
    for (const s of found) if (newest === null || s.modified > newest) newest = s.modified;
    agents.push({
      agent,
      label: AGENT_LABELS[agent],
      sessions: found.length,
      newest,
      config: hasSetupEntry(agent, { home, env, project }),
    });
  }
  const total = agents.reduce((sum, a) => sum + a.sessions, 0);
  const withSessions = agents.filter((a) => a.sessions > 0).length;
  const withConfig = agents.filter((a) => a.config).length;
  return { agents, total, withSessions, withConfig };
}

function localStamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The report as an aligned table with a total row. */
export function agentsText(report: AgentsReport): string {
  const plural = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
  const stamp = (ms: number | null): string => (ms === null ? "none" : localStamp(ms));
  const newest = report.agents.reduce<number | null>((best, a) => (a.newest !== null && (best === null || a.newest > best) ? a.newest : best), null);
  const header = ["agent", "sessions", "newest", "config"];
  const cells = report.agents.map((a) => [a.label, a.sessions.toLocaleString("en-US"), stamp(a.newest), a.config ? "yes" : "no"]);
  const total = ["Total", report.total.toLocaleString("en-US"), stamp(newest), `${report.withConfig} yes`];
  const widths = header.map((h, c) => Math.max(h.length, total[c]!.length, ...cells.map((row) => row[c]!.length)));
  const right = new Set([1, 2]);
  const fmt = (row: string[]) =>
    row.map((cell, c) => (c === row.length - 1 ? cell : right.has(c) ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!))).join("  ").trimEnd();
  const out: string[] = [];
  out.push(
    `Agents Vibe Atlas reads on this machine: ${plural(report.agents.length, "agent")}, ${plural(report.total, "session")} across ${plural(report.withSessions, "agent")}, ${report.withConfig} with a vibe-atlas config entry.`,
  );
  out.push("");
  out.push(`  ${fmt(header)}`);
  for (const row of cells) out.push(`  ${fmt(row)}`);
  out.push(`  ${fmt(total)}`);
  out.push("");
  out.push("sessions = recorded in any folder on this machine; newest = the newest session's last write (local time), or none.");
  out.push("config = a vibe-atlas entry in the file(s) setup --write edits for that agent (yes or no; no paths are shown).");
  return out.join("\n");
}
