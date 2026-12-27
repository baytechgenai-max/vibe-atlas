/**
 * `vibe-atlas sessions`: the agent sessions recorded for a folder (Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI), newest
 * first, one row each: when, how long, which agent, files edited and created, files changed by
 * shell commands (from git), flags worth a look, and a short title.
 *
 * Privacy by default: the title is the agent's own (Claude Code's rename or AI title, Codex's
 * thread name) or made from the edits ("3 files edited in src/api"), not the person's prompt; an
 * agent's title summarizes the session and can paraphrase what was asked (secrets masked, cut to
 * 60 characters). The first prompt itself is shown only when asked for (`--prompts`), shortened
 * and secrets masked. The export (`recap --export`) carries neither.
 *
 * Speed: rows are built for the newest sessions only (`limit`, 20 by default), each transcript
 * streamed once with the light parse (results of reads and commands are not parsed), a few files
 * at a time. Files changed by commands come from one pass over git for all rows (one `git log`
 * over the oldest row's window, one `git diff`, one `stat` per uncommitted file), not one per row.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { codexLikeHome, loadCodexSession, type CodexLikeAgent } from "./codex-session.ts";
import { executedText } from "./session-checks.ts";
import { deletionNamedBy, WINDOW_AFTER_MS, WINDOW_BEFORE_MS, windowStart } from "./command-changes.ts";
import {
  buildRecap,
  commandSnippet,
  forEachLine,
  loadClaudeSession,
  parseNumstat,
  redactSecrets,
  riskOf,
  sanitizeTimes,
  riskyPart,
  unquoteGitPath,
  type Agent,
  type GitRunner,
  type ParsedSession,
  type ParseOptions,
  type Recap,
  type SessionFile,
  type TranscriptMeta,
} from "./session-recap.ts";
import { readHeadReflog, sessionCommits, type ReflogEntry } from "./session-commits.ts";
import { loadCursorSession } from "./cursor-session.ts";
import { loadGeminiSession } from "./gemini-session.ts";
import { loadQwenSession } from "./qwen-session.ts";
import { loadKimiSession } from "./kimi-session.ts";
import { loadOpenHandsSession } from "./openhands-session.ts";
import { loadDeepCodeSession } from "./deepcode-session.ts";
import { loadCodewhaleSession } from "./codewhale-session.ts";
import { loadOmpSession } from "./omp-session.ts";
import { loadForgeSession } from "./forge-session.ts";
import { loadPiSession } from "./pi-session.ts";
import { loadJanusSession } from "./janus-session.ts";
import { loadReasonixSession } from "./reasonix-session.ts";
import { loadFreeHandSession } from "./freehand-session.ts";
import { loadVibeSession } from "./vibe-session.ts";
import { loadAmazonQSession } from "./amazon-q-session.ts";
import { loadCodebuffSession } from "./codebuff-session.ts";
import { loadJcodeSession } from "./jcode-session.ts";
import { loadQoderSession } from "./qoder-session.ts";
import { loadQodercnSession } from "./qodercn-session.ts";
import { loadDroidSession } from "./droid-session.ts";
import { loadDevinSession } from "./devin-session.ts";
import { loadCrushSession } from "./crush-session.ts";
import { loadMiMoCodeSession, loadOpenCodeSession } from "./opencode-session.ts";
import { loadClineSession } from "./cline-session.ts";
import { loadKiloSession, loadRooSession } from "./roo-session.ts";
import { isAiderOwnFile, loadAiderSession } from "./aider-session.ts";
import { loadZedSession } from "./zed-session.ts";
import { loadVsCodeSession } from "./vscode-chat-session.ts";
import { loadContinueSession } from "./continue-session.ts";
import { loadGooseSession } from "./goose-session.ts";
import { loadCopilotSession } from "./copilot-session.ts";
import { agentOfFile, findSessions, type AgentChoice } from "./sessions.ts";
import type { SessionReview, SessionRow } from "./types.ts";
import { reviewOf } from "./session-review.ts";
import { maskCommandLine, scrub } from "./recap-export.ts";

export type { SessionRow };

/** Rows built by default; `--all` or `--limit` asks for more. */
export const DEFAULT_LIMIT = 20;
/** Sessions read at once (I/O overlaps; parsing is one thread anyway). */
const CONCURRENCY = 3;
/** Longest title or prompt shown. */
export const TITLE_MAX = 60;
export const PROMPT_MAX = 80;

/** A file the folder's sessions edited, summed across them (for the folder's activity overview). */
export interface SessionFileUsage {
  /** Relative to the folder. */
  path: string;
  /** Sessions that edited it. */
  sessions: number;
  /** Edit tool calls that touched it, summed. */
  edits: number;
  added: number;
  removed: number;
  /** New in some session. */
  created: boolean;
  /** Deleted by an edit in some session. */
  deleted: boolean;
  test: boolean;
  risk?: string;
}

export interface SessionList {
  root: string;
  /** Sessions recorded for the folder in all, less those that could not be read. */
  total: number;
  rows: SessionRow[];
  /** Sessions whose transcript could not be read (removed, unreadable or corrupt); they are skipped. */
  unreadable?: number;
  /** Per-file totals of the rows' edited files, most lines changed first: only with `files: true`. */
  files?: SessionFileUsage[];
  /** Why files changed by commands are not counted, when they are not. */
  byCommandsNote?: string;
  /** Milliseconds the list took to build. */
  ms: number;
}

/**
 * `text.slice(start, end)`, moved in at a cut that would split a surrogate pair (an emoji, a
 * character outside the Basic Multilingual Plane): a lone surrogate is not text and shows as U+FFFD.
 */
export function sliceText(text: string, start: number, end: number): string {
  const high = (i: number) => {
    const c = text.charCodeAt(i);
    return c >= 0xd800 && c <= 0xdbff;
  };
  const low = (i: number) => {
    const c = text.charCodeAt(i);
    return c >= 0xdc00 && c <= 0xdfff;
  };
  if (start > 0 && start < text.length && low(start) && high(start - 1)) start++;
  if (end > start && end < text.length && high(end - 1) && low(end)) end--;
  return text.slice(start, end);
}

/** Collapses whitespace, masks secrets, shortens to `max` characters (an ellipsis marks the cut). */
export function shortText(text: string, max: number): string {
  const line = redactSecrets(text.replace(/\s+/g, " ").trim());
  if (line.length <= max) return line;
  return `${sliceText(line, 0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** The title made from the edits, for a session whose agent gave it none. */
export function editsTitle(recap: Pick<Recap, "edited" | "areas" | "commands" | "reads">): string {
  const n = recap.edited.length;
  if (n > 0) {
    const areas = recap.areas.slice(0, 2).map((a) => a.area);
    const more = recap.areas.length > 2 ? ` +${recap.areas.length - 2}` : "";
    return `${n} ${n === 1 ? "file" : "files"} edited in ${areas.join(", ")}${more}`;
  }
  if (recap.commands > 0) return `no edits; ${recap.commands} ${recap.commands === 1 ? "command" : "commands"}`;
  return `no edits; ${recap.reads.files} ${recap.reads.files === 1 ? "file" : "files"} read`;
}

/** Codex's (or Open Interpreter's) own names for its threads (`<home>/session_index.jsonl`, the last line per id wins). */
export async function codexTitles(env: Record<string, string | undefined> = process.env, agent: CodexLikeAgent = "codex"): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  const file = path.join(codexLikeHome(agent, env), "session_index.jsonl");
  try {
    await fs.access(file);
  } catch {
    return titles;
  }
  await forEachLine(file, (line) => {
    if (!line.includes('"thread_name"')) return;
    try {
      const entry = JSON.parse(line) as { id?: unknown; thread_name?: unknown };
      if (typeof entry.id === "string" && typeof entry.thread_name === "string" && entry.thread_name.trim()) titles.set(entry.id, entry.thread_name.trim());
    } catch {
      // not JSON
    }
  });
  return titles;
}

/** Reads one session for a row: the light parse, plus its title (and first prompt when asked for). */
export async function loadForRow(session: SessionFile, fallbackCwd: string, wantPrompt: boolean): Promise<{ parsed: ParsedSession; meta: TranscriptMeta }> {
  const meta: TranscriptMeta = { wantPrompt };
  const agent = session.agent ?? (await agentOfFile(session.file));
  const options: ParseOptions = { light: true, meta };
  const parsed =
    agent === "codex" || agent === "open-interpreter"
      ? await loadCodexSession(session, fallbackCwd, meta, agent)
      : agent === "cursor"
        ? await loadCursorSession(session, fallbackCwd, meta)
        : agent === "gemini"
          ? await loadGeminiSession(session, fallbackCwd, meta)
          : agent === "opencode"
            ? await loadOpenCodeSession(session, fallbackCwd, meta)
            : agent === "mimocode"
              ? await loadMiMoCodeSession(session, fallbackCwd, meta)
            : agent === "copilot"
              ? await loadCopilotSession(session, fallbackCwd, meta)
              : agent === "cline"
                ? await loadClineSession(session, fallbackCwd, meta)
                : agent === "roo"
                  ? await loadRooSession(session, fallbackCwd, meta)
                  : agent === "kilo"
                    ? await loadKiloSession(session, fallbackCwd, meta)
                    : agent === "aider"
                      ? await loadAiderSession(session, fallbackCwd, meta)
                      : agent === "zed"
                        ? await loadZedSession(session, fallbackCwd, meta)
                        : agent === "continue"
                          ? await loadContinueSession(session, fallbackCwd, meta)
                          : agent === "vscode"
                            ? await loadVsCodeSession(session, fallbackCwd, meta)
                            : agent === "goose"
                              ? await loadGooseSession(session, fallbackCwd, meta)
                              : agent === "qwen"
                                ? await loadQwenSession(session, fallbackCwd, meta)
                                : agent === "kimi"
                                  ? await loadKimiSession(session, fallbackCwd, meta)
                                  : agent === "crush"
                                    ? await loadCrushSession(session, fallbackCwd, meta)
                                    : agent === "openhands"
                                      ? await loadOpenHandsSession(session, fallbackCwd, meta)
                                      : agent === "deepcode"
                                        ? await loadDeepCodeSession(session, fallbackCwd, meta)
                                        : agent === "codewhale"
                                        ? await loadCodewhaleSession(session, fallbackCwd, meta)
                                        : agent === "omp"
                                          ? await loadOmpSession(session, fallbackCwd, meta)
                                          : agent === "forge"
                                            ? await loadForgeSession(session, fallbackCwd, meta)
                                            : agent === "pi"
                                              ? await loadPiSession(session, fallbackCwd, meta)
                                            : agent === "janus"
                                              ? await loadJanusSession(session, fallbackCwd, meta)
                                              : agent === "reasonix"
                                                ? await loadReasonixSession(session, fallbackCwd, meta)
                                              : agent === "freehand"
                                                ? await loadFreeHandSession(session, fallbackCwd, meta)
                                                : agent === "vibe"
                                                  ? await loadVibeSession(session, fallbackCwd, meta)
                                                  : agent === "amazon-q"
                                                    ? await loadAmazonQSession(session, fallbackCwd, meta)
                                                    : agent === "codebuff"
                                                      ? await loadCodebuffSession(session, fallbackCwd, meta)
                                                      : agent === "jcode"
                                                        ? await loadJcodeSession(session, fallbackCwd, meta)
                                                        : agent === "qoder"
                                                          ? await loadQoderSession(session, fallbackCwd, meta, true)
                                                          : agent === "qodercn"
                                                            ? await loadQodercnSession(session, fallbackCwd, meta, true)
                                                            : agent === "droid"
                                                            ? await loadDroidSession(session, fallbackCwd, meta, true)
                                                            : agent === "devin"
                                                              ? await loadDevinSession(session, fallbackCwd, meta, true)
                                                              : await loadClaudeSession(session, fallbackCwd, options);
  parsed.agent = agent;
  return { parsed: sanitizeTimes(parsed), meta };
}

/**
 * What git saw change, once for many sessions: commits (time and files) since the oldest window,
 * and the uncommitted files with their file times. {@link countFor} then answers each session's
 * window the way `commandChanges` does, without a git call per session.
 */
export interface GitChanges {
  /** `sha` and `authored` (Unix ms) when read with them: matched against {@link reflog}. */
  commits: { at: number; files: string[]; sha?: string; authored?: number }[];
  /** HEAD's reflog, newest first; absent when unusable, and commits are then picked by date. */
  reflog?: ReflogEntry[];
  /** `deleted`: gone from the work tree; `at` is then its folder's last change. */
  uncommitted: { path: string; at?: number; deleted?: boolean }[];
}

/** `git log --format=%x1e%ct --name-only` output → commits with their files. */
export function parseCommitFiles(text: string): GitChanges["commits"] {
  const commits: GitChanges["commits"] = [];
  for (const chunk of text.split("\x1e")) {
    const lines = chunk.split("\n");
    const head = /^(\d+)(?:\t([0-9a-f]+)\t(\d+))?$/.exec(lines[0]!.trim());
    if (!head) continue;
    commits.push({
      at: Number(head[1]) * 1000,
      files: lines.slice(1).map((l) => unquoteGitPath(l.trim())).filter(Boolean),
      ...(head[2] ? { sha: head[2], authored: Number(head[3]) * 1000 } : {}),
    });
  }
  return commits;
}

/** Reads {@link GitChanges} for windows starting at `from` (Unix ms) in `root`. */
export async function readGitChanges(root: string, run: GitRunner, from: number, mtime = async (file: string) => (await fs.stat(file).catch(() => null))?.mtimeMs): Promise<GitChanges> {
  const head = (await run(["rev-parse", "--verify", "--quiet", "HEAD"]).catch(() => "")).trim();
  const hasHead = head !== "";
  const commits = hasHead
    ? parseCommitFiles(await run(["log", `--since=@${Math.floor(from / 1000)}`, "--format=%x1e%ct%x09%H%x09%at", "--name-only", "--no-renames", "--relative"]))
    : [];
  const reflog = hasHead ? await readHeadReflog(run, head) : undefined;
  const files = new Map<string, boolean>();
  if (hasHead) {
    for (const f of parseNumstat(await run(["diff", "HEAD", "--numstat", "--no-renames", "--relative"]))) files.set(f.path, false);
    for (const line of (await run(["diff", "HEAD", "--name-status", "--no-renames", "--relative"])).split("\n")) {
      const m = /^D\t(.+)$/.exec(line);
      if (m) files.set(unquoteGitPath(m[1]!), true);
    }
  } else {
    for (const rel of (await run(["ls-files", "--cached", "-z"])).split("\0").filter(Boolean)) files.set(rel, false);
  }
  for (const rel of (await run(["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean)) files.set(rel, false);
  const uncommitted: GitChanges["uncommitted"] = [];
  for (const [rel, deleted] of files) {
    // As in `commandChanges`: a deleted file has no time; its folder's last change stands in.
    uncommitted.push({ path: rel, at: await mtime(deleted ? path.dirname(path.join(root, rel)) : path.join(root, rel)), ...(deleted ? { deleted } : {}) });
  }
  return { commits, uncommitted, ...(reflog && "entries" in reflog ? { reflog: reflog.entries } : {}) };
}

/**
 * Files changed in a session's window that no edit tool touched (relative paths, git's spelling),
 * and how many of them are worth a look, by the rules of `commandChanges` (the same window, case
 * folding and `.git/` exclusion; an uncommitted deletion counts only when one of the session's
 * commands names it).
 */
export function commandFilesFor(
  changes: GitChanges,
  session: Pick<ParsedSession, "start" | "end" | "firstPrompt" | "firstCall" | "agent"> & { touches?: ParsedSession["touches"] },
  editedPaths: readonly string[],
  ignoreCase = process.platform === "darwin" || process.platform === "win32",
): { files: string[]; risky: number } | undefined {
  if (session.start === undefined || session.end === undefined) return undefined;
  const from = windowStart({ ...session, start: session.start });
  const to = session.end + WINDOW_AFTER_MS;
  // `git log --since/--until` work in whole seconds.
  const since = Math.floor(from / 1000) * 1000;
  const until = Math.ceil(to / 1000) * 1000;
  const key = (rel: string) => (ignoreCase ? rel.toLowerCase() : rel);
  const byTools = new Set(editedPaths.map(key));
  const seen = new Map<string, string>();
  // As in `commandChanges`: with a reflog, only commits made here in the window (`session-commits.ts`).
  const authored = new Map(changes.commits.filter((c) => c.sha).map((c) => [c.sha!, c.authored!]));
  const made = changes.reflog ? sessionCommits(changes.reflog, from, to, (sha) => authored.get(sha)).made : undefined;
  for (const commit of changes.commits) {
    if (commit.at < since || commit.at > until) continue;
    if (made && !(commit.sha && made.has(commit.sha))) continue;
    for (const file of commit.files) seen.set(key(file), file);
  }
  const commands = (session.touches ?? [])
    .filter((t) => t.kind === "run" && t.command && (t.at === undefined || (t.at >= from && t.at <= to)))
    .map((t) => t.command!);
  for (const file of changes.uncommitted) {
    if (byTools.has(key(file.path)) || seen.has(key(file.path))) continue;
    if (file.at !== undefined && file.at < from) continue;
    if (file.deleted ? !deletionNamedBy(file.path, commands) : file.at !== undefined && file.at > to) continue;
    seen.set(key(file.path), file.path);
  }
  const files: string[] = [];
  let risky = 0;
  for (const [k, rel] of seen) {
    if (byTools.has(k) || rel.startsWith(".git/") || (session.agent === "aider" && isAiderOwnFile(rel))) continue;
    files.push(rel);
    if (riskOf(rel)) risky++;
  }
  return { files, risky };
}

/**
 * Files changed in a session's window that no edit tool touched, and how many of them are worth a
 * look, by the rules of `commandChanges` (the same window, case folding and `.git/` exclusion; an
 * uncommitted deletion counts only when one of the session's commands names it).
 */
export function countFor(
  changes: GitChanges,
  session: Pick<ParsedSession, "start" | "end" | "firstPrompt" | "firstCall" | "agent"> & { touches?: ParsedSession["touches"] },
  editedPaths: readonly string[],
  ignoreCase = process.platform === "darwin" || process.platform === "win32",
): { files: number; risky: number } | undefined {
  const found = commandFilesFor(changes, session, editedPaths, ignoreCase);
  return found ? { files: found.files.length, risky: found.risky } : undefined;
}

/** Runs `work` over `items`, at most `limit` at a time, keeping their order. */
async function pool<T, R>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return out;
}

export interface ListOptions {
  agent?: AgentChoice;
  /** Most rows (default {@link DEFAULT_LIMIT}); Infinity for all. */
  limit?: number;
  /** Show the first prompt of each session (masked, shortened). Off by default. */
  prompts?: boolean;
  /** Add each row's prompt count (`prompts`), where its reader counts prompts (the timeline). Off by default, so the sessions output is unchanged. */
  promptCounts?: boolean;
  /** Add per-file totals of the rows' edited files (`files`), for the folder's activity overview; and each row's touched file paths (`paths`: edited in the folder plus changed by its commands, from git). Both off by default, so the sessions output is unchanged. */
  files?: boolean;
  paths?: boolean;
  /** Add each row's edited files (`fileEdits`), with edit counts, line counts and the last edit time, for the files ranking. Off by default, so the sessions output is unchanged. */
  fileEdits?: boolean;
  /** Add each row's files read in the folder but never edited (`readOnly`), for file history. Off by default, so the sessions output is unchanged. */
  fileReads?: boolean;
  /** Add each row's recorded shell command lines (`commandLines`), for the commands ranking. Off by default, so the sessions output is unchanged. */
  commandLines?: boolean;
  /** The home folder written as `~` in command lines (default: this user's). */
  home?: string;
  /** Add each row's risky shell commands (`riskyCommands`), for the agent report. Off by default, so the sessions output is unchanged. */
  riskyCommands?: boolean;
  /** Longest first prompt shown with `prompts` (default {@link PROMPT_MAX}). */
  promptMax?: number;
  /** Runs git in the folder; without it, files changed by commands are not counted. */
  git?: GitRunner;
  /** Why there is no `git` (not a repository), for the note. */
  noGitReason?: string;
  env?: Record<string, string | undefined>;
  /** Sessions already found (`findSessions`), to skip looking again. */
  sessions?: SessionFile[];
  mtime?: (file: string) => Promise<number | undefined>;
}

/**
 * The sessions recorded for `roots` (the folder as given and its real path; the first is the
 * folder the rows' paths are relative to), newest first.
 */
export async function listSessions(roots: readonly string[], options: ListOptions = {}): Promise<SessionList> {
  const t0 = performance.now();
  const env = options.env ?? process.env;
  const root = roots[0] ?? process.cwd();
  const sessions = options.sessions ?? (await findSessions(roots, options.agent ?? "auto", env));
  const limit = options.limit ?? DEFAULT_LIMIT;
  const picked = sessions.slice(0, Number.isFinite(limit) ? Math.max(0, limit) : sessions.length);
  const titles = new Map<string, string>();
  if (picked.some((s) => s.agent === "codex")) for (const [id, name] of await codexTitles(env, "codex")) titles.set(id, name);
  if (picked.some((s) => s.agent === "open-interpreter")) for (const [id, name] of await codexTitles(env, "open-interpreter")) titles.set(id, name);
  // One transcript that cannot be read (removed since it was listed, unreadable, a corrupt database)
  // is skipped: the other sessions are still listed. A row keeps its position in the folder's
  // sessions (its `index`: what `recap <n>` takes, and `pickSession` picks by the same list), so a
  // skipped session leaves a gap in the numbers instead of shifting the others.
  let unreadable = 0;
  const loaded = (
    await pool(picked, CONCURRENCY, async (session, position) => {
      try {
        const { parsed, meta } = await loadForRow(session, root, options.prompts === true);
        return { session, parsed, meta, recap: buildRecap(parsed, roots), index: position + 1 };
      } catch {
        unreadable++;
        return undefined;
      }
    })
  ).filter((row): row is NonNullable<typeof row> => row !== undefined);
  let changes: GitChanges | undefined;
  let byCommandsNote = options.noGitReason;
  if (options.git && loaded.length > 0) {
    const from = Math.min(...loaded.map((l) => l.parsed.start ?? l.session.modified)) - WINDOW_BEFORE_MS;
    try {
      changes = await readGitChanges(root, options.git, from, options.mtime);
    } catch (error) {
      byCommandsNote = `git could not be read (${(error as Error).message.split("\n")[0]}).`;
    }
  }
  const rows = loaded.map(({ session, parsed, meta, recap, index }): SessionRow => {
    const editedPaths = recap.edited.map((f) => f.path);
    const byCommands = changes ? commandFilesFor(changes, parsed, editedPaths) : undefined;
    const counted = byCommands ? { files: byCommands.files.length, risky: byCommands.risky } : undefined;
    const row = sessionRow(index, session, parsed, recap, parsed.agent === "codex" || parsed.agent === "open-interpreter" ? titles.get(session.id) : meta.title, counted);
    if (options.prompts && meta.prompt) row.prompt = shortText(meta.prompt, options.promptMax ?? PROMPT_MAX);
    if (options.promptCounts && parsed.prompts !== undefined) row.prompts = parsed.prompts;
    if (options.paths) row.files = [...new Set([...editedPaths, ...(byCommands?.files ?? [])])].sort();
    if (options.fileReads) row.readOnly = recap.readOnly;
    if (options.commandLines) {
      // Masked here, with the home folder as `~` before secrets are masked, so the commands
      // ranking can still show `~/...` for a long path under home (see maskCommandLine).
      row.commandLines = parsed.touches
        .filter((t) => t.kind === "run" && t.command !== undefined && t.command.trim() !== "")
        .map((t) => maskCommandLine(t.command!, options.home));
    }
    if (options.riskyCommands) {
      // As in `compare`: a command that never ran (refused, blocked, interrupted) is no risk, and
      // heredoc bodies that only write a file do not run (executedText).
      const risky: { command: string; reason: string }[] = [];
      for (const t of parsed.touches) {
        if (t.kind !== "run" || !t.command || t.notRun) continue;
        const found = riskyPart(t.command);
        if (found) risky.push({ command: commandSnippet(executedText(t.command), found.index), reason: found.reason });
      }
      if (risky.length > 0) row.riskyCommands = risky;
    }
    if (options.fileEdits) {
      row.fileEdits = recap.edited.map((f) => ({
        path: f.path,
        edits: f.edits,
        added: f.added,
        removed: f.removed,
        created: f.created,
        deleted: f.deleted === true,
        test: f.test === true,
        ...(f.at !== undefined ? { at: f.at } : {}),
      }));
    }
    return row;
  });
  let files: SessionFileUsage[] | undefined;
  if (options.files) {
    // One row per file the rows edited, summed across sessions (a path is relative to the folder).
    const byPath = new Map<string, SessionFileUsage>();
    for (const { recap } of loaded) {
      const seen = new Set<string>();
      for (const f of recap.edited) {
        let usage = byPath.get(f.path);
        if (!usage) {
          usage = { path: f.path, sessions: 0, edits: 0, added: 0, removed: 0, created: false, deleted: false, test: false };
          byPath.set(f.path, usage);
        }
        if (!seen.has(f.path)) {
          usage.sessions++;
          seen.add(f.path);
        }
        usage.edits += f.edits;
        usage.added += f.added;
        usage.removed += f.removed;
        usage.created ||= f.created;
        usage.deleted ||= f.deleted === true;
        usage.test ||= f.test === true;
        if (f.risk && !usage.risk) usage.risk = f.risk;
      }
    }
    files = [...byPath.values()].sort((a, b) => b.added + b.removed - (a.added + a.removed) || b.edits - a.edits || a.path.localeCompare(b.path));
  }
  return { root, total: sessions.length - unreadable, rows, ...(files ? { files } : {}), ...(byCommandsNote ? { byCommandsNote } : {}), ...(unreadable > 0 ? { unreadable } : {}), ms: Math.round(performance.now() - t0) };
}

/**
 * One row from a parsed session and its recap. `counted`: files changed by commands and how many
 * are flagged, when not already in the recap (`byCommands`, whose flags are in `attention`).
 */
export function sessionRow(
  index: number,
  session: SessionFile,
  parsed: ParsedSession,
  recap: Recap,
  ownTitle: string | undefined,
  counted?: { files: number; risky: number },
  /** Add the review checklist (the session on the map, recapped in full). */
  withReview = false,
): SessionRow {
  const byCommands = counted?.files ?? (recap.byCommands && !recap.byCommands.reason ? recap.byCommands.files.length : undefined);
  return {
    index,
    id: session.id,
    agent: parsed.agent ?? "claude-code",
    ...(parsed.start !== undefined ? { start: parsed.start } : {}),
    ...(parsed.end !== undefined ? { end: parsed.end } : {}),
    modified: session.modified,
    toolCalls: parsed.toolCalls,
    subagents: parsed.subagents,
    edited: recap.edited.length,
    created: recap.edited.filter((f) => f.created).length,
    outside: recap.outside.length,
    added: recap.edited.reduce((n, f) => n + f.added, 0),
    removed: recap.edited.reduce((n, f) => n + f.removed, 0),
    ...(byCommands !== undefined ? { byCommands } : {}),
    flags: recap.attention.length + (counted?.risky ?? 0),
    commands: recap.commands,
    areas: recap.areas.slice(0, 3).map((a) => a.area),
    title: ownTitle ? shortText(ownTitle, TITLE_MAX) : editsTitle(recap),
    titleFrom: ownTitle ? "agent" : "edits",
    ...(withReview ? { review: viewReview(recap) } : {}),
  };
}

/** The checklist for the map's session bar: status, question, answer and files; never a command. */
export function viewReview(recap: Recap): SessionReview {
  const review = recap.review ?? reviewOf(recap);
  return {
    look: review.look,
    ok: review.ok,
    unknown: review.unknown,
    // Secrets masked and the home folder written ~, path segment by path segment (as in the export).
    items: review.items.map((i) => ({ status: i.status, label: i.label, detail: scrub(i.detail), files: (i.files ?? []).slice(0, 8).map((f) => scrub(f)) })),
  };
}

export const AGENT_SHORT: Record<Agent, string> = { "claude-code": "Claude Code", codex: "Codex", "open-interpreter": "Open Interpreter", cursor: "Cursor", gemini: "Gemini CLI", opencode: "OpenCode", mimocode: "MiMo Code", copilot: "Copilot CLI", cline: "Cline", roo: "Roo Code", kilo: "Kilo Code", aider: "Aider", zed: "Zed", continue: "Continue", vscode: "VS Code Copilot Chat", goose: "Goose", qwen: "Qwen Code", kimi: "Kimi CLI", crush: "Crush", openhands: "OpenHands", codewhale: "Codewhale", omp: "oh-my-pi", forge: "Forge", pi: "pi", janus: "Janus", reasonix: "Reasonix", freehand: "FreeHand", deepcode: "Deep Code CLI", vibe: "Mistral Vibe", "amazon-q": "Amazon Q CLI", codebuff: "Codebuff", jcode: "jcode", qoder: "Qoder CLI", qodercn: "Qoder CLI CN", droid: "Factory Droid CLI", devin: "Devin CLI" };

function clock(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A duration as a short cell: `45 s`, `12 min`, `3 h 05`. */
export function took(ms: number | undefined): string {
  if (ms === undefined || ms < 0) return "-";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}

/** The list as a table for a terminal. */
export function sessionsText(list: SessionList, folderName = path.basename(list.root) || list.root): string {
  const out: string[] = [];
  if (list.total === 0) {
    if (list.unreadable) return `${list.unreadable} ${list.unreadable === 1 ? "session" : "sessions"} found for ${folderName} could not be read and ${list.unreadable === 1 ? "was" : "were"} skipped.`;
    return `No Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session found for ${folderName}.`;
  }
  const shown = list.rows.length;
  out.push(`Sessions in ${folderName}: ${shown === list.total ? list.total : `newest ${shown} of ${list.total}`}, newest first.`);
  out.push("");
  const header = ["#", "started", "took", "agent", "edited", "new", "by cmds", "flags", "title"];
  const cells = list.rows.map((r) => [
    String(r.index),
    clock(r.start ?? r.modified),
    took(r.start !== undefined && r.end !== undefined ? r.end - r.start : undefined),
    AGENT_SHORT[r.agent],
    String(r.edited),
    String(r.created),
    r.byCommands === undefined ? "-" : String(r.byCommands),
    String(r.flags),
    r.title,
  ]);
  const widths = header.map((h, c) => Math.max(h.length, ...cells.map((row) => row[c]!.length)));
  const right = new Set([0, 4, 5, 6, 7]);
  const fmt = (row: string[]) =>
    row.map((cell, c) => (c === row.length - 1 ? cell : right.has(c) ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!))).join("  ").trimEnd();
  out.push(`  ${fmt(header)}`);
  const rowsById = new Map(list.rows.map((r) => [r.index, r]));
  for (const row of cells) {
    out.push(`  ${fmt(row)}`);
    const prompt = rowsById.get(Number(row[0]))?.prompt;
    if (prompt) out.push(`  ${" ".repeat(widths[0]!)}  prompt: ${prompt}`);
  }
  out.push("");
  if (shown < list.total) out.push(`${list.total - shown} older not shown (--all, or --limit <n>).`);
  if (list.byCommandsNote) out.push(`"by cmds" (files changed by shell commands) is not counted: ${list.byCommandsNote}`);
  if (list.unreadable) out.push(`${list.unreadable} ${list.unreadable === 1 ? "session" : "sessions"} could not be read and ${list.unreadable === 1 ? "was" : "were"} skipped.`);
  out.push("Titles are the agent's own or made from the edits; --prompts adds each session's first prompt (secrets masked).");
  out.push("Pick one: vibe-atlas recap <#>  (--open for the map and replay, --export recap.html to share)");
  return out.join("\n");
}
