/**
 * Compare two sessions: recorded for a folder (`vibe-atlas compare <A> <B>`) or by id anywhere
 * on this machine (`vibe-atlas compare-sessions <A> <B>`).
 *
 * `recap` looks at one session; `compare` puts two side by side: agent, title, time range, prompt
 * count, files edited, files its shell commands changed (from git), commands run and risky
 * commands (masked), then what differs: files only one edited, files only one's commands changed,
 * commands only one ran, the prompt count difference and whether one can be a continuation of the
 * other (same agent and same folder). `compare-sessions` adds where the two overlap: files
 * edited by both, files changed by commands by both, masked commands both ran, and the time both
 * were running.
 *
 * `compareMarkdown` and `compareHtml` render the same object as Markdown or one self-contained
 * HTML page (`compare-sessions --md/--html`), and `vibe-atlas import` renders a saved JSON
 * result through them again.
 *
 * Privacy is the recap's: paths, counts and masked commands only; never prompt text, tool
 * outputs or file contents.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { localDay, timeRange } from "./activity-timeline.ts";
import { attachCommandChanges, noGitCommandChanges } from "./command-changes.ts";
import { DIGEST_STYLE, escHtml, htmlDocument, mdCell, mdCodeInline } from "./html-doc.ts";
import { scrub } from "./recap-export.ts";
import { gitRunner } from "./recap-run.ts";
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

/** One session found on this machine, with the folder it ran in (where git looks for command changes). */
export interface SessionCandidate {
  session: SessionFile;
  /** The folder the session ran in, resolved. */
  root: string;
}

/** Where two sessions overlap: what both edited, changed by commands and ran, and when both were running. */
export interface SessionOverlaps {
  /** Files both sessions' edit tools changed, sorted. */
  filesEdited: string[];
  /** Files both sessions' commands changed (from git), sorted. */
  filesByCommands: string[];
  /** Distinct masked command lines both sessions ran, in the order A first ran them. */
  commands: string[];
  /** Unix ms both sessions were running at once; 0 when their times do not overlap; null when either has no start time. */
  timeMs: number | null;
  /** Unix ms the overlap started; null when the times do not overlap or are unknown. */
  from: number | null;
  /** Unix ms the overlap ended; null when the times do not overlap or are unknown. */
  to: number | null;
}

/** `compare-sessions`' result: the comparison plus `overlaps`. */
export interface SessionsComparison extends CompareResult {
  overlaps: SessionOverlaps;
}

/** Whether a session ref is a transcript path (as `recap` and `compare` take) rather than an id. */
export function isSessionPath(ref: string): boolean {
  return ref.endsWith(".jsonl") || ref.includes(path.sep);
}

/**
 * Picks a session from the machine-wide candidates by id: an exact id, or a prefix of at least 4
 * characters when it matches one session. An unknown id throws listing the newest sessions; an
 * ambiguous prefix throws listing its matches. `side` names A or B.
 */
export function pickSessionById(candidates: readonly SessionCandidate[], ref: string, side: "A" | "B"): SessionCandidate {
  const wanted = ref.trim();
  const exact = candidates.filter((c) => c.session.id === wanted);
  if (exact.length === 1) return exact[0]!;
  const matches = wanted.length >= 4 ? candidates.filter((c) => c.session.id.startsWith(wanted)) : [];
  if (exact.length === 0 && matches.length === 1) return matches[0]!;
  const many = exact.length > 1 ? exact : matches;
  const wantFolder = many.length > 1;
  const list = (items: readonly SessionCandidate[]) =>
    items
      .slice(0, 5)
      .map((c) => {
        const when = new Date(c.session.modified).toISOString().slice(0, 16).replace("T", " ");
        // Ambiguous matches: name the folder too, so two sessions with the same short id (or the
        // same id in two folders) can be told apart and one picked with --folder.
        const folder = wantFolder ? `  ${scrub(c.root)}` : "";
        return `  ${c.session.id.slice(0, 8)}  ${when}  ${AGENT_SHORT[c.session.agent ?? "claude-code"] ?? c.session.agent ?? "claude-code"}${folder}`;
      })
      .join("\n");
  if (many.length > 1) {
    // An exact id in two folders cannot be told apart by a longer id: only --folder picks one.
    const what =
      exact.length > 1
        ? `More than one session has the id "${wanted}" (session ${side}). Pass --folder <dir> to pick the folder:`
        : `More than one session starts with "${wanted}" (session ${side}). Use a longer id or pass --folder <dir>:`;
    throw new Error(`${what}\n${list(many)}`);
  }
  if (candidates.length === 0) {
    throw new Error(`No session matches "${wanted}" (session ${side}). No agent sessions were found on this machine; pass --folder <dir> to look in one folder.`);
  }
  const newest = [...candidates].sort((x, y) => y.session.modified - x.session.modified);
  throw new Error(
    `No session matches "${wanted}" (session ${side}) on this machine. Check an id from vibe-atlas sessions or search, or pass --folder <dir>. Newest sessions:\n${list(newest)}`,
  );
}

/** The time both sessions were running: the intersection of their [start, end] spans. */
export function buildOverlaps(a: CompareSide, b: CompareSide): SessionOverlaps {
  const inB = new Set(b.edited);
  const commandsB = new Set(b.commandList);
  const byCommandsB = new Set(b.byCommands);
  const overlaps: SessionOverlaps = {
    filesEdited: a.edited.filter((f) => inB.has(f)),
    filesByCommands: a.byCommands.filter((f) => byCommandsB.has(f)),
    commands: a.commandList.filter((c) => commandsB.has(c)),
    timeMs: null,
    from: null,
    to: null,
  };
  if (a.start === null || b.start === null) return overlaps;
  const from = Math.max(a.start, b.start);
  const to = Math.min(a.end ?? a.start, b.end ?? b.start);
  if (to > from) {
    overlaps.timeMs = to - from;
    overlaps.from = from;
    overlaps.to = to;
  } else {
    overlaps.timeMs = 0;
  }
  return overlaps;
}

/** The comparison plus where the two sessions overlap: `{ a, b, diff, overlaps }`. */
export function buildSessionsComparison(compared: CompareResult): SessionsComparison {
  return { ...compared, overlaps: buildOverlaps(compared.a, compared.b) };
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

/**
 * Reads a session found by {@link pickSessionById} (or `machineSessions`): in the folder it ran in,
 * with that folder's git for the files its commands changed when the folder is a repository.
 * Shared by the `compare-sessions` CLI and the MCP `compare_sessions` tool.
 */
export async function loadCandidateSide(candidate: SessionCandidate): Promise<CompareSide> {
  const real = await fs.realpath(candidate.root).catch(() => candidate.root);
  const roots = [...new Set([candidate.root, real])];
  const runGit = gitRunner(candidate.root);
  const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
  return loadCompareSide(candidate.session, { root: candidate.root, roots, ...(isRepo ? { git: runGit } : {}) });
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

/**
 * Makes the capper for one comparison: a list longer than `max` keeps its first `max` items and
 * ends with how many were left out (the counts printed beside lists stay complete). `cut` is set
 * once any list was cut, so the footer only appears when something was left out.
 */
function listCapper(max: number | undefined): { cap: (items: readonly string[]) => string[]; cut: boolean } {
  const state = { cap: (items: readonly string[]) => [...items], cut: false };
  if (max === undefined) return state;
  state.cap = (items) => {
    if (items.length <= max) return [...items];
    state.cut = true;
    return [...items.slice(0, max), `... and ${items.length - max} more`];
  };
  return state;
}

/** One session's aligned block: a label column and its values, list items under the value column. */
function sideBlock(tag: "A" | "B", side: CompareSide, cap: (items: readonly string[]) => string[]): string[] {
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
    for (const item of cap(row.items ?? [])) out.push(`   ${" ".repeat(width)}  ${item}`);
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

/** The time both sessions were running, in words: none, unknown, or how long and when. */
function overlapTime(overlaps: SessionOverlaps): string {
  if (overlaps.timeMs === null) return "not known (a session has no start time)";
  if (overlaps.timeMs === 0 || overlaps.from === null || overlaps.to === null) return "none (the sessions' times do not overlap)";
  return `${took(overlaps.timeMs)} overlapping (both running ${localDay(overlaps.from)} ${timeRange({ start: overlaps.from, end: overlaps.to })})`;
}

/** How a comparison is written. */
export interface CompareTextOptions {
  /** Cut every list at this many items and say how many were left out (the counts stay complete). Default: print them all. */
  maxItems?: number;
}

/** The comparison as text for a terminal: two aligned blocks (A, then B) and the difference list.
 * With `overlaps` (as `compare-sessions` passes), an Overlaps section lists what both sessions share. */
export function compareText(compared: CompareResult, folderName?: string, overlaps?: SessionOverlaps, options: CompareTextOptions = {}): string {
  const capper = listCapper(options.maxItems);
  const cap = capper.cap;
  const { a, b, diff } = compared;
  const out: string[] = [];
  out.push(`Comparing A and B${folderName ? ` in ${folderName}` : ""}.`);
  out.push("");
  out.push(...sideBlock("A", a, cap));
  out.push("");
  out.push(...sideBlock("B", b, cap));
  out.push("");
  out.push("Differences");
  if (diff.identical) {
    out.push("  No differences: the same files edited, files changed by commands, commands and prompt count.");
  } else {
    const list = (label: string, items: string[]) => {
      if (items.length === 0) return;
      out.push(`  ${label} (${items.length}):`);
      for (const item of cap(items)) out.push(`    ${item}`);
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
  if (overlaps) {
    out.push("");
    out.push("Overlaps");
    const shared = (label: string, items: string[]) => {
      out.push(`  ${label}: ${items.length}`);
      for (const item of cap(items)) out.push(`    ${item}`);
    };
    shared("files edited in both", overlaps.filesEdited);
    shared("files changed by commands in both", overlaps.filesByCommands);
    shared("commands in both", overlaps.commands);
    out.push(`  time: ${overlapTime(overlaps)}`);
  }
  out.push("");
  if (a.byCommandsNote) out.push(`Files changed by commands were not counted for A: ${a.byCommandsNote}`);
  if (b.byCommandsNote) out.push(`Files changed by commands were not counted for B: ${b.byCommandsNote}`);
  out.push(COMPARE_NOTES[0]!);
  out.push(COMPARE_NOTES[1]!);
  if (overlaps) out.push(OVERLAPS_NOTE);
  if (capper.cut) out.push(`Lists are cut at ${options.maxItems} items; the counts are complete. vibe-atlas compare-sessions <A> <B> prints every item.`);
  return out.join("\n");
}

/** `compare-sessions` as text: the comparison (`compareText`) plus the Overlaps section. */
export function compareSessionsText(result: SessionsComparison, folderName?: string, options: CompareTextOptions = {}): string {
  return compareText(result, folderName, result.overlaps, options);
}

// ---------------------------------------------------------------------------------------------
// The comparison as documents (`compare-sessions --md <file>` / `--html <file>`, and
// `vibe-atlas import <file.json>`): rendered from the same object `--json` prints, never re-read
// from the machine. Every value is scrubbed again here (secrets masked, the home folder `~`),
// so a document made from a saved JSON that holds raw strings is still safe to share.

/** The notes every comparison document carries, worded as the text output prints them. */
const COMPARE_NOTES = [
  "Files edited = files the agent's edit tools changed in the folder; files changed by commands = files git saw change during the session that no edit tool touched.",
  "Commands are secrets-masked and shortened to 90 characters; prompt text and tool outputs are never shown.",
];
const OVERLAPS_NOTE = "Overlaps = what both sessions share: files edited in both, files changed by commands in both, masked commands both ran, and the time both were running.";

/** How a comparison document is written. */
export interface CompareDocOptions {
  /** Vibe Atlas version, for the footer. */
  version?: string;
  /** When the document was made (Unix ms; default now), for the footer's date. */
  now?: number;
  /** The home folder to write as `~` (default: this user's). */
  home?: string;
}

/** The overlaps a `compare-sessions` result carries; a plain `compare` result has none. */
function overlapsOf(result: CompareResult | SessionsComparison): SessionOverlaps | undefined {
  return (result as Partial<SessionsComparison>).overlaps ?? undefined;
}

const SHORT_ID_MAX = 8;
function shortId(id: string): string {
  return id.length > SHORT_ID_MAX ? id.slice(0, SHORT_ID_MAX) : id;
}

/** One side as a document shows it: every string scrubbed (secrets masked, the home folder `~`). */
interface CompareDocSide {
  label: string;
  id: string;
  heading: string;
  title: string;
  folder: string;
  time: string;
  prompts: string;
  edited: string[];
  byCommands: string[];
  byCommandsUncounted: boolean;
  commands: number;
  risky: { command: string; reason: string }[];
}

function docSide(tag: "A" | "B", side: CompareSide, home: string): CompareDocSide {
  // Own keys only: `agent: "toString"` in a hand-built object must not pick up a function.
  const label = Object.prototype.hasOwnProperty.call(AGENT_SHORT, side.agent) ? AGENT_SHORT[side.agent] : side.agent;
  const id = shortId(side.id);
  return {
    label,
    id,
    heading: `${tag}: ${label} session ${id}`,
    title: scrub(side.title, home),
    folder: side.folder ? scrub(side.folder, home) : "-",
    time: when(side),
    prompts: side.prompts === null ? "-" : String(side.prompts),
    edited: side.edited.map((f) => scrub(f, home)),
    byCommands: side.byCommands.map((f) => scrub(f, home)),
    byCommandsUncounted: side.byCommandsNote !== undefined,
    commands: side.commands,
    risky: side.riskyCommands.map((r) => ({ command: scrub(r.command, home), reason: scrub(r.reason, home) })),
  };
}

function compareNotes(result: CompareResult, overlaps: SessionOverlaps | undefined, home: string): string[] {
  const notes: string[] = [];
  if (result.a.byCommandsNote) notes.push(`Files changed by commands were not counted for A: ${scrub(result.a.byCommandsNote, home)}`);
  if (result.b.byCommandsNote) notes.push(`Files changed by commands were not counted for B: ${scrub(result.b.byCommandsNote, home)}`);
  notes.push(...COMPARE_NOTES);
  if (overlaps) notes.push(OVERLAPS_NOTE);
  return notes;
}

function compareFooter(options: CompareDocOptions, html: boolean): string {
  const date = new Date(options.now ?? Date.now()).toISOString().slice(0, 10);
  const made = html
    ? `Made with <code>vibe-atlas compare-sessions</code>${options.version ? ` ${escHtml(options.version)}` : ""} on ${date}.`
    : `Made with \`vibe-atlas compare-sessions\`${options.version ? ` ${options.version}` : ""} on ${date}.`;
  const privacy = "Paths, counts and masked commands only: no prompt text, tool outputs or file contents; secrets masked; the home folder written `~`.";
  if (!html) return `${made} ${privacy}`;
  return `${made} ${privacy.replace("`~`", "<code>~</code>")} This file loads nothing and runs no scripts.`;
}

/**
 * The comparison as Markdown (`vibe-atlas compare-sessions <A> <B> --md <file>`): one section per
 * session (title, folder, time, prompt count, files edited, files changed by commands, commands
 * run, risky commands as code), then the differences, the overlaps (when the result has them),
 * the notes and a footer. Paths and commands are inline code; lists keep every item.
 */
export function compareMarkdown(result: CompareResult | SessionsComparison, options: CompareDocOptions = {}): string {
  const home = options.home ?? os.homedir();
  const overlaps = overlapsOf(result);
  const { a, b, diff } = result;
  const sideA = docSide("A", a, home);
  const sideB = docSide("B", b, home);
  const out: string[] = ["# Comparing A and B", ""];
  out.push(`${mdCell(sideA.label)} session ${mdCodeInline(sideA.id)} (A) vs ${mdCell(sideB.label)} session ${mdCodeInline(sideB.id)} (B)`, "");
  for (const v of [sideA, sideB]) {
    out.push(`## ${mdCell(v.heading)}`, "");
    out.push(`- **Title:** ${mdCell(v.title)}`);
    out.push(`- **Folder:** ${v.folder === "-" ? "-" : mdCodeInline(v.folder)}`);
    out.push(`- **Time:** ${mdCell(v.time)}`);
    out.push(`- **Prompts:** ${v.prompts}`);
    out.push(`- **Files edited:** ${v.edited.length}`);
    for (const item of v.edited) out.push(`  - ${mdCodeInline(item)}`);
    out.push(`- **Files changed by commands:** ${v.byCommandsUncounted ? "not counted" : v.byCommands.length}`);
    for (const item of v.byCommandsUncounted ? [] : v.byCommands) out.push(`  - ${mdCodeInline(item)}`);
    out.push(`- **Commands run:** ${v.commands}`);
    out.push(`- **Risky commands:** ${v.risky.length}`);
    for (const r of v.risky) out.push(`  - ${mdCodeInline(r.command)} (${mdCell(r.reason)})`);
    out.push("");
  }
  out.push("## Differences", "");
  const list = (label: string, items: readonly string[]) => {
    if (items.length === 0) return;
    out.push(`### ${label} (${items.length})`, "");
    for (const item of items) out.push(`- ${mdCodeInline(scrub(item, home))}`);
    out.push("");
  };
  if (diff.identical) {
    out.push("No differences: the same files edited, files changed by commands, commands and prompt count.", "");
  } else {
    list("Files edited only in A", diff.files.onlyA);
    list("Files edited only in B", diff.files.onlyB);
    list("Files edited in both", diff.files.both);
    list("Files changed by commands only in A", diff.byCommands.onlyA);
    list("Files changed by commands only in B", diff.byCommands.onlyB);
    list("Files changed by commands in both", diff.byCommands.both);
    list("Commands only in A", diff.commands.onlyA);
    list("Commands only in B", diff.commands.onlyB);
  }
  out.push(`- **Prompts:** ${mdCell(promptsLine(diff.prompts))}`);
  out.push(`- **Continuation:** ${mdCell(continuationLine(diff))}`);
  out.push("");
  if (overlaps) {
    out.push("## Overlaps", "");
    const shared = (label: string, items: readonly string[]) => {
      out.push(`### ${label} (${items.length})`, "");
      if (items.length === 0) return;
      for (const item of items) out.push(`- ${mdCodeInline(scrub(item, home))}`);
      out.push("");
    };
    shared("Files edited in both", overlaps.filesEdited);
    shared("Files changed by commands in both", overlaps.filesByCommands);
    shared("Commands in both", overlaps.commands);
    out.push(`- **Time:** ${mdCell(overlapTime(overlaps))}`, "");
  }
  out.push("---", "");
  for (const note of compareNotes(result, overlaps, home)) out.push(mdCell(note), "");
  out.push(compareFooter(options, false));
  return `${out.join("\n")}\n`;
}

/** The comparison page's stylesheet: the digest's page shell plus roomier meta labels and sub-headings. */
const COMPARE_STYLE = `${DIGEST_STYLE}
.meta th{width:11em;white-space:nowrap}.meta tr:first-child th,.meta tr:first-child td{border-top:0}
h3{font-size:.95rem;margin:16px 0 4px}
ul.plain{margin:6px 0 0;padding-left:1.2em}ul.plain li{margin:2px 0}
`;

/**
 * The comparison as one self-contained, script-free, print-friendly HTML page (`vibe-atlas
 * compare-sessions <A> <B> --html <file>`): the same content as {@link compareMarkdown}, rendered
 * with `htmlDocument` (inline CSS allowed by SHA-256 hash in a CSP, `default-src 'none'`; no
 * scripts, links, images or URLs; every value escaped).
 */
export function compareHtml(result: CompareResult | SessionsComparison, options: CompareDocOptions = {}): string {
  const home = options.home ?? os.homedir();
  const overlaps = overlapsOf(result);
  const { a, b, diff } = result;
  const sideA = docSide("A", a, home);
  const sideB = docSide("B", b, home);
  const title = "Comparing A and B";
  const body: string[] = [`<h1>${escHtml(title)}</h1>`];
  body.push(`<p class="sub">${escHtml(sideA.label)} session <code>${escHtml(sideA.id)}</code> (A) vs ${escHtml(sideB.label)} session <code>${escHtml(sideB.id)}</code> (B)</p>`);
  const codeList = (items: readonly string[]) => `<ul class="plain">\n${items.map((item) => `<li><code>${escHtml(item)}</code></li>`).join("\n")}\n</ul>`;
  for (const [v, anchor] of [[sideA, "h-a"], [sideB, "h-b"]] as const) {
    const rows: [string, string][] = [
      ["Title", escHtml(v.title)],
      ["Folder", v.folder === "-" ? "-" : `<code>${escHtml(v.folder)}</code>`],
      ["Time", escHtml(v.time)],
      ["Prompts", v.prompts],
      ["Files edited", String(v.edited.length)],
      ["Files changed by commands", v.byCommandsUncounted ? "not counted" : String(v.byCommands.length)],
      ["Commands run", String(v.commands)],
      ["Risky commands", String(v.risky.length)],
    ];
    body.push(`<section aria-labelledby="${anchor}"><h2 id="${anchor}">${escHtml(v.heading)}</h2>`);
    body.push(`<table class="meta"><tbody>\n${rows.map(([label, value]) => `<tr><th>${escHtml(label)}</th><td>${value}</td></tr>`).join("\n")}\n</tbody></table>`);
    if (v.edited.length > 0) body.push(`<h3>Files edited (${v.edited.length})</h3>\n${codeList(v.edited)}`);
    if (!v.byCommandsUncounted && v.byCommands.length > 0) body.push(`<h3>Files changed by commands (${v.byCommands.length})</h3>\n${codeList(v.byCommands)}`);
    if (v.risky.length > 0) {
      body.push(`<h3>Risky commands (${v.risky.length})</h3>\n<ul class="plain">\n${v.risky.map((r) => `<li><code>${escHtml(r.command)}</code> (${escHtml(r.reason)})</li>`).join("\n")}\n</ul>`);
    }
    body.push("</section>");
  }
  const block = (label: string, items: readonly string[]) => {
    if (items.length === 0) return "";
    return `<h3>${escHtml(`${label} (${items.length})`)}</h3>\n${codeList(items.map((item) => scrub(item, home)))}`;
  };
  body.push('<section aria-labelledby="h-diff"><h2 id="h-diff">Differences</h2>');
  if (diff.identical) {
    body.push("<p>No differences: the same files edited, files changed by commands, commands and prompt count.</p>");
  } else {
    body.push(
      block("Files edited only in A", diff.files.onlyA),
      block("Files edited only in B", diff.files.onlyB),
      block("Files edited in both", diff.files.both),
      block("Files changed by commands only in A", diff.byCommands.onlyA),
      block("Files changed by commands only in B", diff.byCommands.onlyB),
      block("Files changed by commands in both", diff.byCommands.both),
      block("Commands only in A", diff.commands.onlyA),
      block("Commands only in B", diff.commands.onlyB),
    );
  }
  body.push(
    `<table class="meta"><tbody>\n<tr><th>Prompts</th><td>${escHtml(promptsLine(diff.prompts))}</td></tr>\n<tr><th>Continuation</th><td>${escHtml(continuationLine(diff))}</td></tr>\n</tbody></table></section>`,
  );
  if (overlaps) {
    const shared = (label: string, items: readonly string[]) =>
      `<h3>${escHtml(`${label} (${items.length})`)}</h3>\n${items.length > 0 ? codeList(items.map((item) => scrub(item, home))) : '<p class="note">(none)</p>'}`;
    body.push('<section aria-labelledby="h-overlaps"><h2 id="h-overlaps">Overlaps</h2>');
    body.push(shared("Files edited in both", overlaps.filesEdited));
    body.push(shared("Files changed by commands in both", overlaps.filesByCommands));
    body.push(shared("Commands in both", overlaps.commands));
    body.push(`<table class="meta"><tbody><tr><th>Time</th><td>${escHtml(overlapTime(overlaps))}</td></tr></tbody></table></section>`);
  }
  for (const note of compareNotes(result, overlaps, home)) body.push(`<p class="note">${escHtml(note)}</p>`);
  return htmlDocument(title, body, compareFooter(options, true), { version: options.version, style: COMPARE_STYLE });
}
