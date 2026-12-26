/**
 * The shell commands agents ran most in a folder (`vibe-atlas commands`, MCP `top_commands`).
 *
 * Over the last N days (30 by default) it counts the shell commands the folder's sessions
 * recorded — the run tool calls `listSessions` reads for `search` — grouped by the command's
 * first word (the program name), after any leading `NAME=value` environment assignments. Each
 * group: the program, how many times it ran, how many sessions ran it, and one example command
 * line. Ranked by count, then program name; `limit` caps the list (default 20, 1-100).
 *
 * Privacy: the examples are masked the way search's snippets are: secrets are masked in the
 * whole line and the home folder is written `~`. Program names are masked the same way. Counts
 * and one example per program only; never another command's arguments, a prompt or a title.
 */
import os from "node:os";
import { intervalOf } from "./activity-timeline.ts";
import { maskCommandLine } from "./recap-export.ts";
import { AGENT_SHORT } from "./session-list.ts";
import type { Agent } from "./session-recap.ts";
import type { SessionRow } from "./types.ts";

export { maskCommandLine };

/** The period covered when `--days` is not given. */
export const DEFAULT_COMMANDS_DAYS = 30;
/** Programs listed by default. */
export const DEFAULT_COMMANDS_LIMIT = 20;
/** Most programs that can be listed. */
export const MAX_COMMANDS_LIMIT = 100;
/** Longest example command line shown. */
export const EXAMPLE_MAX = 90;

/** One program the sessions ran. */
export interface CommandActivity {
  /** The command's first word (the program name), masked (home written `~`, secrets masked). */
  program: string;
  /** How many times the program ran in the window (each recorded command counts once). */
  count: number;
  /** Sessions that ran it (each session counts once per program). */
  sessions: number;
  /** One example command line for the program, masked (home written `~`, secrets masked), at most 90 characters. */
  example: string;
}

export interface ActivityCommands {
  /** The days window (always set: the period the feature reports on), or null for all time (the agent report). */
  windowDays: number | null;
  /** Unix ms: start of the window, or null for all time. */
  from: number | null;
  /** Unix ms: end of the window. */
  to: number;
  /** The agent filter used (`auto`: every agent). */
  agent: Agent | "auto";
  /** Shell commands counted in the window, all programs (including those past the limit). */
  total: number;
  /** Programs, most commands first (ties: program name), at most `limit`. */
  commands: CommandActivity[];
}

export interface CommandsOptions {
  /** Whose sessions to count (default `auto`: every agent). */
  agent?: Agent | "auto";
  /** Only sessions that were running in the last N days (default {@link DEFAULT_COMMANDS_DAYS}); null for all time. */
  days?: number | null;
  /** Unix ms "now" for the days window (tests). */
  now?: number;
  /** Most programs listed (1-100, default {@link DEFAULT_COMMANDS_LIMIT}). */
  limit?: number;
  /** The home folder written `~` (default: this user's). */
  home?: string;
}

const DAY_MS = 86_400_000;

/** Leading `NAME=value` environment assignments (`FOO=1`, `FOO="a b"`), with their spaces. */
const ENV_PREFIX = /^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]*)(?:\s+|$))+/;

/**
 * The command's first word (the program name): leading `NAME=value` environment assignments are
 * skipped, so `API_KEY=... npm test` is `npm`. A quoted path is one word (a program path with
 * spaces, as Windows installs them: `"C:\Program Files\nodejs\node.exe" script.js`). Undefined
 * when nothing is left.
 */
export function commandProgram(command: string): string | undefined {
  const rest = command.trim().replace(ENV_PREFIX, "");
  const quoted = /^(?:"([^"]*)"|'([^']*)')(?=\s|$)/.exec(rest);
  const word = quoted ? (quoted[1] ?? quoted[2]) : rest.split(/\s+/)[0];
  return word ? word : undefined;
}

/** The masked line for an example, cut to {@link EXAMPLE_MAX} characters. */
function exampleOf(line: string): string {
  return line.length <= EXAMPLE_MAX ? line : `${line.slice(0, EXAMPLE_MAX - 1)}…`;
}

interface Acc {
  program: string;
  count: number;
  sessions: number;
  /** Masked example line → how many times it ran and its place in the order first seen. */
  examples: Map<string, { count: number; first: number }>;
}

/**
 * Counts the recorded shell commands of `rows` (from `listSessions` with `commandLines: true`, or
 * any order) over the last `days` days, grouped by program. Sessions are kept when they were
 * running inside the window (their interval intersects `[now - days, now]`, the same as `stats`,
 * `files` and `overlaps`) and match `agent`.
 */
export function buildCommands(rows: readonly SessionRow[], options: CommandsOptions = {}): ActivityCommands {
  const agent = options.agent ?? "auto";
  const days = options.days === undefined ? DEFAULT_COMMANDS_DAYS : options.days;
  const now = options.now ?? Date.now();
  const home = options.home ?? os.homedir();
  const limit = Math.min(MAX_COMMANDS_LIMIT, Math.max(1, Math.floor(options.limit ?? DEFAULT_COMMANDS_LIMIT)));
  const cutoff = days !== null ? now - days * DAY_MS : undefined;

  const byProgram = new Map<string, Acc>();
  let total = 0;
  let order = 0;
  for (const row of rows) {
    if (agent !== "auto" && row.agent !== agent) continue;
    const { start, end } = intervalOf(row);
    if (cutoff !== undefined && !(end >= cutoff && start <= now)) continue;
    const seen = new Set<string>();
    for (const raw of row.commandLines ?? []) {
      const word = commandProgram(raw);
      if (!word) continue;
      const program = maskCommandLine(word, home);
      let acc = byProgram.get(program);
      if (!acc) {
        acc = { program, count: 0, sessions: 0, examples: new Map() };
        byProgram.set(program, acc);
      }
      acc.count++;
      total++;
      if (!seen.has(program)) {
        acc.sessions++;
        seen.add(program);
      }
      const example = exampleOf(maskCommandLine(raw, home));
      const found = acc.examples.get(example);
      if (found) found.count++;
      else acc.examples.set(example, { count: 1, first: order++ });
    }
  }

  const commands: CommandActivity[] = [...byProgram.values()].map((a) => {
    // The most frequent command line for the program; ties: the one seen first.
    const best = [...a.examples].sort((x, y) => y[1].count - x[1].count || x[1].first - y[1].first)[0]!;
    return { program: a.program, count: a.count, sessions: a.sessions, example: best[0] };
  });
  commands.sort((a, b) => b.count - a.count || (a.program < b.program ? -1 : a.program > b.program ? 1 : 0));

  return { windowDays: days, from: cutoff ?? null, to: now, agent, total, commands: commands.slice(0, limit) };
}

/** The ranking as an aligned table for a terminal. */
export function commandsText(result: ActivityCommands, folderName?: string): string {
  if (result.total === 0) return result.windowDays === null ? "No commands recorded." : `No commands in the last ${result.windowDays} days.`;
  const plural = (count: number, word: string): string => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
  const who = result.agent === "auto" ? "" : ` for ${AGENT_SHORT[result.agent] ?? result.agent}`;
  const where = folderName ? ` in ${folderName}` : "";
  const scope = result.windowDays !== null ? ` in the last ${plural(result.windowDays, "day")}` : "";
  const out: string[] = [];
  out.push(`Top commands${where}${who}${scope}: ${plural(result.total, "command")}.`);
  out.push("");
  const header = ["#", "program", "count", "sessions", "example"];
  const cells = result.commands.map((c, i) => [String(i + 1), c.program, c.count.toLocaleString("en-US"), c.sessions.toLocaleString("en-US"), c.example]);
  const widths = header.map((h, c) => Math.max(h.length, ...cells.map((row) => row[c]!.length)));
  const right = new Set([0, 2, 3]);
  const fmt = (row: string[]) =>
    row.map((cell, c) => (c === row.length - 1 ? cell : right.has(c) ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!))).join("  ").trimEnd();
  out.push(`  ${fmt(header)}`);
  for (const row of cells) out.push(`  ${fmt(row)}`);
  out.push("");
  out.push("Grouped by the command's first word (the program name, after leading NAME=value assignments); ranked by count, then name.");
  out.push(`Examples are masked: secrets are masked and the home folder is written ~. ${result.commands.length === 1 ? "1 program" : `${result.commands.length} programs`} shown.`);
  return out.join("\n");
}
