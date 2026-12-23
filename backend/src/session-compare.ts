/**
 * Compare two sessions recorded for a folder (`vibe-atlas compare <A> <B>`).
 *
 * `recap` looks at one session; `compare` puts two side by side: agent, title, time range, prompt
 * count, files edited, files its shell commands changed (from git), commands run and risky
 * commands (masked), then what differs: files only one edited, files only one's commands changed,
 * commands only one ran, the prompt count difference and whether one can be a continuation of the
 * other (same agent and same folder).
 *
 * Privacy is the recap's: paths, counts and masked commands only; never prompt text, tool
 * outputs or file contents.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { localDay, timeRange } from "./activity-timeline.ts";
import { attachCommandChanges, noGitCommandChanges } from "./command-changes.ts";
import { executedText } from "./session-checks.ts";
import { AGENT_SHORT, codexTitles, editsTitle, shortText, took, TITLE_MAX } from "./session-list.ts";
import {
  buildRecap,
  commandSnippet,
  redactSecrets,
  riskyPart,
  type Agent,
  type GitRunner,
  type ParsedSession,
  type Recap,
  type SessionFile,
  type TranscriptMeta,
} from "./session-recap.ts";
import { loadSession } from "./sessions.ts";

export type CompareAgent = Agent;

/** One session's side of the comparison: what it did, without its prompt text or outputs. */
export interface CompareSide {
  id: string;
  agent: CompareAgent;
  /** The agent's own title (masked, cut to 60 characters) or one made from the edits. */
  title: string;
  /** The folder the session ran in (its `cwd`), resolved; "" when the transcript names none. */
  folder: string;
  start: number | null;
  end: number | null;
  /** Prompts typed by the person; null where the agent's reader does not count them. */
  prompts: number | null;
  /** Files edited in the folder (relative paths, forward slashes), sorted. */
  edited: string[];
  /** Files git saw change during the session that no edit tool touched (changed by commands), sorted. */
  byCommands: string[];
  /** Why files changed by commands were not counted (not a git folder, git failed), when they were not. */
  byCommandsNote?: string;
  /** Shell commands the session ran (run tool calls). */
  commands: number;
  /** Distinct command lines, secrets masked and at most 90 characters, in the order first run. */
  commandList: string[];
  /** Risky commands, masked, with the reason; distinct by command and reason, in the order first run. */
  riskyCommands: { command: string; reason: string }[];
}

/** What differs between two sessions. */
export interface CompareDiff {
  /** Files edited: only in A, only in B, both. */
  files: { onlyA: string[]; onlyB: string[]; both: string[] };
  /** Files changed by shell commands (from git): only in A, only in B, both. */
  byCommands: { onlyA: string[]; onlyB: string[]; both: string[] };
  /** Masked command lines: only in A, only in B, in both. */
  commands: { onlyA: string[]; onlyB: string[]; both: string[] };
  /** Prompt counts: `difference` is A minus B (null when either reader does not count prompts). */
  prompts: { a: number | null; b: number | null; difference: number | null };
  /** The same session was named twice. */
  sameSession: boolean;
  sameAgent: boolean;
  sameFolder: boolean;
  /** Same agent and same folder, and not the same session: one can continue the other. */
  continuation: boolean;
  /** When one is a continuation of the other, which session started later ("a" or "b"); else null. */
  later: "a" | "b" | null;
  /** No file, command or prompt differences. */
  identical: boolean;
}

export interface CompareResult {
  a: CompareSide;
  b: CompareSide;
  diff: CompareDiff;
}

/** The command line collapsed to one line, secrets masked: the key two commands are compared by. */
function commandKey(command: string): string {
  return redactSecrets(command.replace(/\s+/g, " ").trim());
}

/**
 * Builds one side from a parsed session and its recap. `ownTitle` is the agent's own title, when
 * it gave one; `folder` overrides the session's `cwd` (resolved by {@link loadCompareSide}).
 */
export function buildCompareSide(parsed: ParsedSession, recap: Recap, ownTitle?: string, folder?: string): CompareSide {
  const agent = parsed.agent ?? "claude-code";
  const seenCommands = new Set<string>();
  const commandList: string[] = [];
  const seenRisky = new Set<string>();
  const riskyCommands: { command: string; reason: string }[] = [];
  for (const touch of parsed.touches) {
    if (touch.kind !== "run" || !touch.command) continue;
    const key = commandKey(touch.command);
    if (!seenCommands.has(key)) {
      seenCommands.add(key);
      commandList.push(commandSnippet(touch.command));
    }
    // A command that never ran (refused, blocked, interrupted) is no risk, as in a recap.
    if (touch.notRun) continue;
    const found = riskyPart(touch.command);
    if (!found) continue;
    const shown = commandSnippet(executedText(touch.command), found.index);
    const rkey = `${found.reason}\u0000${shown}`;
    if (seenRisky.has(rkey)) continue;
    seenRisky.add(rkey);
    riskyCommands.push({ command: shown, reason: found.reason });
  }
  const by = recap.byCommands;
  return {
    id: parsed.id,
    agent,
    title: shortText(ownTitle ?? editsTitle(recap), TITLE_MAX),
    folder: folder ?? (parsed.cwd ? path.resolve(parsed.cwd) : ""),
    start: parsed.start ?? null,
    end: parsed.end ?? null,
    prompts: parsed.prompts ?? null,
    edited: [...new Set(recap.edited.map((f) => f.path))].sort(),
    byCommands: [...new Set((by?.files ?? []).map((f) => f.path))].sort(),
    ...(by?.reason ? { byCommandsNote: by.reason } : {}),
    commands: recap.commands,
    commandList,
    riskyCommands,
  };
}

export interface LoadCompareOptions {
  /** The real folder: git runs here and relative paths resolve against it. */
  root: string;
  /** The folder as given and its real path (transcript paths may use either). */
  roots: readonly string[];
  /** Runs git in `root`; absent when the folder is not a git repository. */
  git?: GitRunner;
  env?: Record<string, string | undefined>;
}

/**
 * Reads one session the way `recap` (and MCP `session_recap`) does: the agent's own parser, the
 * recap, and the files git shows changed by its commands when the folder is a repository.
 */
export async function loadCompareSide(session: SessionFile, options: LoadCompareOptions): Promise<CompareSide> {
  const meta: TranscriptMeta = {};
  const parsed = await loadSession(session, options.root, meta, options.git);
  if (!parsed.id) parsed.id = session.id;
  const recap = buildRecap(parsed, options.roots);
  if (options.git) await attachCommandChanges(recap, parsed, options.root, options.git);
  else noGitCommandChanges(recap);
  const agent = parsed.agent ?? "claude-code";
  // As in `sessions`: Codex's and Open Interpreter's own thread names come from their session index.
  const ownTitle =
    agent === "codex" || agent === "open-interpreter"
      ? (await codexTitles(options.env ?? process.env, agent)).get(session.id)
      : meta.title;
  const folder = parsed.cwd ? await fs.realpath(parsed.cwd).catch(() => path.resolve(parsed.cwd!)) : "";
  return buildCompareSide(parsed, recap, ownTitle, folder);
}

function split(a: readonly string[], b: readonly string[]): { onlyA: string[]; onlyB: string[]; both: string[] } {
  const inA = new Set(a);
  const inB = new Set(b);
  return {
    onlyA: a.filter((item) => !inB.has(item)),
    onlyB: b.filter((item) => !inA.has(item)),
    both: a.filter((item) => inB.has(item)),
  };
}

/** Whether two resolved folders are the same (case-insensitive on macOS and Windows). */
export function sameFolderPath(a: string, b: string): boolean {
  if (!a || !b) return false;
  const fold = process.platform === "darwin" || process.platform === "win32";
  const norm = (p: string) => (fold ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(a) === norm(b);
}

/**
 * Compares two sides: the files and commands only one has, the prompt count difference, and
 * whether one can continue the other (same agent and same folder, and not the same session).
 */
export function compareSides(a: CompareSide, b: CompareSide): CompareResult {
  const files = split(a.edited, b.edited);
  const byCommands = split(a.byCommands, b.byCommands);
  const commands = split(a.commandList, b.commandList);
  const sameSession = a.id === b.id;
  const sameAgent = a.agent === b.agent;
  const sameFolder = sameFolderPath(a.folder, b.folder);
  const continuation = !sameSession && sameAgent && sameFolder;
  const later: "a" | "b" | null =
    continuation && a.start !== null && b.start !== null && a.start !== b.start ? (a.start > b.start ? "a" : "b") : null;
  const identical =
    files.onlyA.length === 0 &&
    files.onlyB.length === 0 &&
    byCommands.onlyA.length === 0 &&
    byCommands.onlyB.length === 0 &&
    commands.onlyA.length === 0 &&
    commands.onlyB.length === 0 &&
    a.prompts === b.prompts;
  return {
    a,
    b,
    diff: {
      files,
      byCommands,
      commands,
      prompts: { a: a.prompts, b: b.prompts, difference: a.prompts !== null && b.prompts !== null ? a.prompts - b.prompts : null },
      sameSession,
      sameAgent,
      sameFolder,
      continuation,
      later,
      identical,
    },
  };
}

function when(side: CompareSide): string {
  if (side.start === null) return "unknown";
  const range = timeRange({ start: side.start, end: side.end ?? side.start });
  const duration = side.end !== null && side.end > side.start ? ` (${took(side.end - side.start)})` : "";
  return `${localDay(side.start)} ${range}${duration}`;
}

/** One session's aligned block: a label column and its values, list items under the value column. */
function sideBlock(tag: "A" | "B", side: CompareSide): string[] {
  const label = AGENT_SHORT[side.agent] ?? side.agent;
  const id = side.id.length > 8 ? side.id.slice(0, 8) : side.id;
  const rows: { label: string; value: string; items?: string[] }[] = [
    { label: "title", value: side.title },
    { label: "folder", value: side.folder || "-" },
    { label: "time", value: when(side) },
    { label: "prompts", value: side.prompts === null ? "-" : String(side.prompts) },
    { label: "files edited", value: String(side.edited.length), items: side.edited },
    { label: "files by commands", value: side.byCommandsNote ? "not counted" : String(side.byCommands.length), items: side.byCommands },
    { label: "commands run", value: String(side.commands) },
    { label: "risky commands", value: String(side.riskyCommands.length), items: side.riskyCommands.map((r) => `${r.command}  (${r.reason})`) },
  ];
  const width = Math.max(...rows.map((r) => r.label.length));
  const out = [`${tag}  ${label} session ${id}`];
  for (const row of rows) {
    out.push(`   ${row.label.padEnd(width)}  ${row.value}`);
    for (const item of row.items ?? []) out.push(`   ${" ".repeat(width)}  ${item}`);
  }
  return out;
}

function promptsLine(p: CompareDiff["prompts"]): string {
  if (p.a === null && p.b === null) return "not counted for either session";
  if (p.a === null) return `not counted for A (B: ${p.b})`;
  if (p.b === null) return `not counted for B (A: ${p.a})`;
  if (p.a === p.b) return `${p.a} in A, ${p.b} in B (same)`;
  return p.difference! > 0 ? `${p.a} in A, ${p.b} in B (A has ${p.difference} more)` : `${p.a} in A, ${p.b} in B (B has ${-p.difference!} more)`;
}

function continuationLine(d: CompareDiff): string {
  if (d.sameSession) return "no (the same session)";
  if (d.continuation) {
    const follows = d.later === "b" ? "B follows A" : d.later === "a" ? "A follows B" : "start times equal or unknown";
    return `yes (same agent and same folder; ${follows})`;
  }
  const why = [d.sameAgent ? "" : "different agent", d.sameFolder ? "" : "different folder"].filter(Boolean);
  return `no (${why.join(" and ")})`;
}

/** The comparison as text for a terminal: two aligned blocks (A, then B) and the difference list. */
export function compareText(compared: CompareResult, folderName?: string): string {
  const { a, b, diff } = compared;
  const out: string[] = [];
  out.push(`Comparing A and B${folderName ? ` in ${folderName}` : ""}.`);
  out.push("");
  out.push(...sideBlock("A", a));
  out.push("");
  out.push(...sideBlock("B", b));
  out.push("");
  out.push("Differences");
  if (diff.identical) {
    out.push("  No differences: the same files edited, files changed by commands, commands and prompt count.");
  } else {
    const list = (label: string, items: string[]) => {
      if (items.length === 0) return;
      out.push(`  ${label} (${items.length}):`);
      for (const item of items) out.push(`    ${item}`);
    };
    list("files edited only in A", diff.files.onlyA);
    list("files edited only in B", diff.files.onlyB);
    list("files edited in both", diff.files.both);
    list("files changed by commands only in A", diff.byCommands.onlyA);
    list("files changed by commands only in B", diff.byCommands.onlyB);
    list("files changed by commands in both", diff.byCommands.both);
    list("commands only in A", diff.commands.onlyA);
    list("commands only in B", diff.commands.onlyB);
  }
  out.push(`  prompts: ${promptsLine(diff.prompts)}`);
  out.push(`  continuation: ${continuationLine(diff)}`);
  out.push("");
  if (a.byCommandsNote) out.push(`Files changed by commands were not counted for A: ${a.byCommandsNote}`);
  if (b.byCommandsNote) out.push(`Files changed by commands were not counted for B: ${b.byCommandsNote}`);
  out.push("Files edited = files the agent's edit tools changed in the folder; files changed by commands = files git saw change during the session that no edit tool touched.");
  out.push("Commands are secrets-masked and shortened to 90 characters; prompt text and tool outputs are never shown.");
  return out.join("\n");
}
