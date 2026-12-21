/**
 * Files a session changed with shell commands, not with edit tools.
 *
 * A transcript says which files the agent's edit tools touched (Claude Code's Edit and Write,
 * Codex's apply_patch), but a shell command (`npm install`, `sed -i`, a formatter, a code
 * generator, `git mv`) changes files without naming them anywhere the transcript can be trusted.
 * Git can: in a git folder, the files that changed during the session's time window are
 *   - uncommitted now and last written (file time) between the session's first and last tool
 *     call, a minute before (never before the person's first message) and two minutes after
 *     allowed for clocks and slow writes, or
 *   - in a commit made here in that window: HEAD's reflog says which (`session-commits.ts`);
 *     commits that only arrived then (a clone, a pull, the agent's own `git pull`) are counted
 *     apart (`arrived`), and with no usable reflog commits are picked by date and the text says so,
 * and the ones no edit tool touched are listed as "changed by commands". When a command of the
 * session names the file (its path, or its name), or the file is a lockfile or manifest and the
 * session ran a package manager, the first such command is shown, secrets masked.
 *
 * A deleted file has no time of its own (only its folder has, and anything else written in that
 * folder moves it), so an uncommitted deletion is listed only when a command of the session names
 * it: its path or name, a folder above it removed with `rm -r`, or a glob that matches it in an
 * `rm`. Any other deletion whose folder changed during or after the session is not listed but
 * counted as uncertain (`unsure`): it may have happened before the session.
 *
 * Honest limits, said in the recap's text: git cannot tell who changed a file. A person or
 * another program working in the folder at the same time shows up here too. Files that were
 * already uncommitted before the session began (by their file time), or changed after it ended,
 * are left out and counted. Line counts are git's, against the last commit: a file that already
 * had uncommitted changes and was changed again during the session counts both (the text says
 * so). A file an edit tool touched and a command changed again is not listed (it is already in
 * the edit list). Ignored files (`node_modules`, build output) are not seen.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { isAiderOwnFile } from "./aider-session.ts";
import { commitsMadeIn, logEach } from "./session-commits.ts";
import { isTestPath } from "./session-checks.ts";
import { commandSnippet, parseNumstat, riskOf, testSignalsFromGit, unquoteGitPath, type CommandChanges, type GitRunner, type ParsedSession, type Recap, type RecapFile } from "./session-recap.ts";

/** Slack before the first tool call and after the last one, for clocks and slow writes. */
export const WINDOW_BEFORE_MS = 60_000;
export const WINDOW_AFTER_MS = 120_000;

/**
 * Where a session's window starts: a minute before its first tool call, but never before the
 * person's first message. A commit or an edit made just before typing the prompt is theirs, not
 * the agent's (a real Claude Code session, 2026-12-20: the project's own commit 30 s before the
 * prompt was listed as changed by commands, with a "dependencies" flag on package.json).
 */
export function windowStart(session: Pick<ParsedSession, "firstPrompt" | "firstCall"> & { start: number }): number {
  const firstCall = session.firstCall ?? session.start;
  const prompt = session.firstPrompt !== undefined && session.firstPrompt <= firstCall ? session.firstPrompt : -Infinity;
  return Math.max(session.start - WINDOW_BEFORE_MS, prompt);
}

/** Commands that rewrite manifests and lockfiles without naming them. */
const PACKAGE_MANAGER = /\b(npm|pnpm|yarn|bun|npx)\s+(install|i|add|remove|rm|uninstall|update|up|upgrade|ci|dedupe)\b|\b(pip3?|uv|poetry|pipenv)\s+(install|add|remove|lock|sync|update)\b|\bcargo\s+(add|remove|update|install)\b|\bgo\s+(get|mod\s+tidy)\b|\b(bundle|gem)\s+(install|update|add)\b|\bcomposer\s+(require|install|update|remove)\b/;

interface Options {
  /** Unix ms of each file's last write; the file system by default. */
  mtime?: (file: string) => Promise<number | undefined>;
  /** Compare paths without letter case (macOS and Windows file systems). Default: by platform. */
  ignoreCase?: boolean;
}

const defaultMtime = async (file: string) => (await fs.stat(file).catch(() => null))?.mtimeMs;

/** `git <...> --name-status` lines: status letter and path (renames are off, so one path). */
function nameStatus(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split("\n")) {
    const m = /^([A-Z])\d*\t(.+)$/.exec(line);
    if (m) out.set(unquoteGitPath(m[2]!), m[1]!);
  }
  return out;
}

/** Lines in a file, for untracked files (at most 2 MB read; larger counts as 0). */
async function fileLines(file: string): Promise<number> {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 2_000_000) return 0;
    const text = await fs.readFile(file, "utf8");
    return text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  } catch {
    return 0;
  }
}

/**
 * Every character that can sit right before or right after a file name {@link namedBy} matches
 * (`[\s/'"=:]` before, `[\s'";&|)]` after), so also every character a path holds before its name.
 */
const NAME_EDGE = /[\s/'"=:;&|)]/;

/** A session's commands, looked up once for all the files a recap checks against them. */
interface CommandIndex {
  /** All commands in one string, for a plain substring test. */
  joined: string;
  /** The commands' words (split at {@link NAME_EDGE}), sorted and without repeats. */
  words: string[];
  /** The first command that runs a package manager and where in it (computed when first asked). */
  packageManager?: { command: string; index: number } | null;
}

/**
 * Keyed by the array itself: the callers build one per session and never change it afterwards
 * ({@link removalLists} too).
 */
const commandIndexes = new WeakMap<readonly string[], CommandIndex>();

function commandIndex(commands: readonly string[]): CommandIndex {
  let index = commandIndexes.get(commands);
  if (!index) {
    const words = new Set<string>();
    for (const command of commands) for (const w of command.split(NAME_EDGE)) if (w) words.add(w);
    index = { joined: commands.join("\n"), words: [...words].sort() };
    commandIndexes.set(commands, index);
  }
  return index;
}

/**
 * False when no command can name `rel`, decided without going through the commands one by one.
 * A command names a file by holding its path anywhere, or its name between the edges of
 * {@link NAME_EDGE}. Either way, a name with no edge character in it starts a word of the command
 * (in a path, a `/` comes right before the name), so a name no word starts with is named nowhere.
 * A top-level path, or a name holding an edge character, falls back to a substring test, which
 * both ways of naming imply too. True only means "maybe": {@link namedBy} then checks command by
 * command. Without this, a recap of a long session (2,000 commands) on a big change (95,000 files
 * in a commit made during it) tried 190 million command and file pairs: 126 s.
 */
function mayBeNamed(rel: string, index: CommandIndex): boolean {
  const slash = rel.lastIndexOf("/");
  const base = rel.slice(slash + 1);
  if (slash < 0 || base === "" || NAME_EDGE.test(base)) return index.joined.includes(base);
  const { words } = index;
  let lo = 0;
  let hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (words[mid]! < base) lo = mid + 1;
    else hi = mid;
  }
  return lo < words.length && words[lo]!.startsWith(base);
}

/** The first command that names `rel` (path, or a file name of 4+ characters), or a package manager for manifests. */
function namedBy(rel: string, commands: readonly string[]): { by: string; byRule: "named" | "package-manager" } | undefined {
  const index = commandIndex(commands);
  if (mayBeNamed(rel, index)) {
    const base = rel.split("/").pop()!;
    const re = base.length >= 4 ? new RegExp(`(^|[\\s/'"=:])${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[\\s'";&|)])`) : null;
    for (const command of commands) {
      let at = command.indexOf(rel);
      if (at < 0 && re) {
        const m = re.exec(command);
        if (m) at = m.index + m[1]!.length;
      }
      if (at >= 0) return { by: commandSnippet(command, at, 60), byRule: "named" };
    }
  }
  const risk = riskOf(rel);
  if (risk === "lockfile" || risk === "dependencies") {
    if (index.packageManager === undefined) {
      index.packageManager = null;
      for (const command of commands) {
        const m = PACKAGE_MANAGER.exec(command);
        if (m) {
          index.packageManager = { command, index: m.index };
          break;
        }
      }
    }
    if (index.packageManager) return { by: commandSnippet(index.packageManager.command, index.packageManager.index, 60), byRule: "package-manager" };
  }
  return undefined;
}

/** A shell word without its quotes and a leading `./`. */
const word = (token: string) => token.replace(/^(['"])(.*)\1$/, "$2").replace(/^\.\//, "");

/** `*`, `**`, `?` and `[...]` of a shell glob as a regular expression over a whole path. */
function globRegex(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else if (c === "[") {
      const close = glob.indexOf("]", i + 1);
      if (close < 0) re += "\\[";
      else {
        re += `[${glob.slice(i + 1, close).replace(/^!/, "^").replace(/\\/g, "\\\\")}]`;
        i = close;
      }
    } else re += c.replace(/[.+^${}()|\\/]/g, "\\$&");
  }
  return new RegExp(`(^|/)${re}$`);
}

/** The parts of a command line run one after another (`a && b; c | d`). */
const segments = (command: string) => command.split(/&&|\|\||[;|\n]/);

/** A part that removes files: `rm`, `git rm`, `unlink`, perhaps after `sudo` or `xargs`. Its words after the command, and whether it is recursive. */
function removal(segment: string): { words: string[]; recursive: boolean } | undefined {
  const tokens = segment.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length && /^(sudo|xargs|command|env|nice|time)$/.test(tokens[i]!)) i++;
  if (tokens[i] === "git" && tokens[i + 1] === "rm") i += 2;
  else if (tokens[i] === "rm" || tokens[i] === "unlink") i += 1;
  else return undefined;
  const rest = tokens.slice(i);
  const recursive = rest.some((t) => /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(t) || t === "--recursive");
  return { words: rest.filter((t) => !t.startsWith("-")).map(word), recursive };
}

/**
 * The first command of the session that removes the deleted file `rel` or names it: its path or
 * name ({@link namedBy}), a folder above it in a recursive `rm` / `git rm -r`, or a glob in an
 * `rm` that matches it. Undefined when no command does: then the deletion may predate the session.
 */
export function deletionNamedBy(rel: string, commands: readonly string[]): { by: string; byRule: "named" } | undefined {
  const named = namedBy(rel, commands);
  if (named?.byRule === "named") return { by: named.by, byRule: "named" };
  const folders = rel.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  for (const rm of removals(commands)) {
    for (const { target, globs } of rm.targets) {
      const hit =
        (rm.recursive && folders.some((dir) => target === dir || target.endsWith(`/${dir}`))) ||
        globs.some((g) => g.test(rel) || (rm.recursive && folders.some((dir) => g.test(dir))));
      if (hit) return { by: commandSnippet(rm.command, Math.max(0, rm.command.indexOf(rm.segment.trim())), 60), byRule: "named" };
    }
  }
  return undefined;
}

/** A removing part of a command ({@link removal}), with its targets and their globs ready. */
interface Removal {
  command: string;
  segment: string;
  recursive: boolean;
  targets: Array<{ target: string; globs: RegExp[] }>;
}

const removalLists = new WeakMap<readonly string[], Removal[]>();

/** The removing parts of `commands`, in order, parsed once for every deleted file checked against them. */
function removals(commands: readonly string[]): Removal[] {
  let list = removalLists.get(commands);
  if (list) return list;
  list = [];
  for (const command of commands) {
    for (const segment of segments(command)) {
      const rm = removal(segment);
      if (!rm) continue;
      const targets = rm.words.map((w) => {
        const target = w.replace(/\/+$/, "");
        // The command may run in another folder or give an absolute path: compare trailing parts.
        const globs = /[*?[]/.test(target) ? target.split("/").map((_, k, parts) => parts.slice(k).join("/")).filter(Boolean).map(globRegex) : [];
        return { target, globs };
      });
      list.push({ command, segment, recursive: rm.recursive, targets });
    }
  }
  removalLists.set(commands, list);
  return list;
}

/**
 * Works out which files the session changed with commands (see the module comment).
 * @param recap - the recap built from the transcript: its edit list is what the tools touched.
 * @param root - the recap's folder; git runs there (paths relative to it, `--relative`).
 * @param run - runs git in `root`.
 */
export async function commandChanges(recap: Recap, session: ParsedSession, root: string, run: GitRunner, opts: Options = {}): Promise<CommandChanges> {
  if (session.start === undefined || session.end === undefined) {
    return { files: [], before: 0, after: 0, reason: "the transcript has no times to compare git with." };
  }
  const from = windowStart(session as typeof session & { start: number });
  const to = session.end + WINDOW_AFTER_MS;
  const fold = opts.ignoreCase ?? (process.platform === "darwin" || process.platform === "win32");
  const key = (rel: string) => (fold ? rel.toLowerCase() : rel);
  const byTools = new Set(recap.edited.map((f) => key(f.path)));
  const mtime = opts.mtime ?? defaultMtime;

  const files = new Map<string, RecapFile>();
  const entry = (rel: string) => {
    let f = files.get(rel);
    if (!f) {
      f = { path: rel, edits: 0, tools: ["command"], added: 0, removed: 0, created: false };
      files.set(rel, f);
    }
    return f;
  };
  const head = (await run(["rev-parse", "--verify", "--quiet", "HEAD"]).catch(() => "")).trim();
  const hasHead = head !== "";

  // Commits made in the window: by HEAD's reflog when it has one (`session-commits.ts`), else by date.
  let arrived: CommandChanges["arrived"];
  let commitsNote: string | undefined;
  // The commits the window's changes come from, to read test files' lines from: by hash, or by date.
  let commits: readonly string[] | { since: number; until: number } = [];
  if (hasHead) {
    const dates = [`--since=@${Math.floor(from / 1000)}`, `--until=@${Math.ceil(to / 1000)}`];
    const shape = ["--format=", "--no-renames", "--relative"];
    const { kept, arrived: came, note } = await commitsMadeIn(run, head, from, to);
    arrived = came;
    commitsNote = note;
    commits = kept ?? { since: from, until: to };
    const log = async (what: string) => (kept ? (kept.length > 0 ? await logEach(run, kept, [...shape, what]) : "") : await run(["log", ...dates, ...shape, what]));
    for (const f of parseNumstat(await log("--numstat"))) {
      const e = entry(f.path);
      e.added += f.added;
      e.removed += f.removed;
      e.committed = true;
    }
    for (const [rel, status] of nameStatus(await log("--name-status"))) {
      const e = entry(rel);
      e.committed = true;
      if (status === "A") e.created = true;
      if (status === "D") e.deleted = true;
    }
  }

  // Uncommitted work, kept when its file time falls in the window.
  // `count`: lines still to be counted from the file (new files), once it is known to be in the window.
  const uncommitted = new Map<string, { added: number; removed: number; created: boolean; deleted: boolean; count?: boolean }>();
  if (hasHead) {
    for (const f of parseNumstat(await run(["diff", "HEAD", "--numstat", "--no-renames", "--relative"]))) {
      uncommitted.set(f.path, { added: f.added, removed: f.removed, created: false, deleted: false });
    }
    for (const [rel, status] of nameStatus(await run(["diff", "HEAD", "--name-status", "--no-renames", "--relative"]))) {
      const u = uncommitted.get(rel) ?? { added: 0, removed: 0, created: false, deleted: false };
      u.created = status === "A";
      u.deleted = status === "D";
      uncommitted.set(rel, u);
    }
  } else {
    for (const rel of (await run(["ls-files", "--cached", "-z"])).split("\0").filter(Boolean)) {
      uncommitted.set(rel, { added: 0, removed: 0, created: true, deleted: false, count: true });
    }
  }
  for (const rel of (await run(["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean)) {
    uncommitted.set(rel, { added: 0, removed: 0, created: true, deleted: false, count: true });
  }
  const commands = session.touches
    .filter((t) => t.kind === "run" && t.command && (t.at === undefined || (t.at >= from && t.at <= to)))
    .map((t) => t.command!);
  let before = 0;
  let after = 0;
  const unsure: string[] = [];
  // Uncommitted changes kept in the list: against HEAD, or (`count`) new with nothing to compare with.
  const keptUncommitted = new Map<string, boolean>();
  for (const [rel, u] of uncommitted) {
    if (byTools.has(key(rel))) continue;
    // A deleted file has no time of its own: its folder's last change is the latest it can have
    // happened. Unchanged since before the session: it was deleted before. Otherwise only a
    // command that names it says it was the session (a new file in that folder moves the time too).
    const at = await mtime(u.deleted ? path.dirname(path.join(root, rel)) : path.join(root, rel));
    if (at !== undefined && at < from) {
      if (!files.has(rel)) before++;
      continue;
    }
    if (u.deleted && !files.has(rel) && !deletionNamedBy(rel, commands)) {
      unsure.push(rel);
      continue;
    }
    if (!u.deleted && at !== undefined && at > to) {
      if (!files.has(rel)) after++;
      continue;
    }
    const e = entry(rel);
    keptUncommitted.set(rel, !!u.count);
    e.added += u.count ? await fileLines(path.join(root, rel)) : u.added;
    e.removed += u.removed;
    e.created ||= u.created;
    if (u.deleted) e.deleted = true;
  }

  const listed = [...files.values()].filter((f) => !byTools.has(key(f.path)) && !f.path.startsWith(".git/") && !(session.agent === "aider" && isAiderOwnFile(f.path)));
  for (const file of listed) {
    file.risk = riskOf(file.path);
    const named = namedBy(file.path, commands) ?? (file.deleted ? deletionNamedBy(file.path, commands) : undefined);
    if (named) Object.assign(file, named);
    if (!file.risk) delete file.risk;
  }
  // Test files: their lines from git, so "Tests not weakened" can count a skip a `sed -i` added.
  const tests = listed.filter((f) => !f.deleted && isTestPath(f.path));
  if (tests.length > 0) {
    const signals = await testSignalsFromGit(root, run, {
      committed: { paths: tests.filter((f) => f.committed).map((f) => f.path), commits },
      uncommitted: tests.filter((f) => keptUncommitted.get(f.path) === false).map((f) => f.path),
      created: tests.filter((f) => keptUncommitted.get(f.path) === true).map((f) => f.path),
    });
    for (const file of tests) {
      const s = signals.get(file.path);
      if (s) file.signals = s;
    }
  }
  listed.sort((a, b) => Number(!!b.risk) - Number(!!a.risk) || b.added + b.removed - (a.added + a.removed) || a.path.localeCompare(b.path));
  unsure.sort();
  return {
    files: listed,
    from,
    to,
    before,
    after,
    unsure: unsure.filter((rel) => !rel.startsWith(".git/") && !(session.agent === "aider" && isAiderOwnFile(rel))),
    ...(arrived ? { arrived } : {}),
    ...(commitsNote ? { commitsNote } : {}),
  };
}

/**
 * Adds {@link commandChanges} to a recap: `byCommands`, and each flagged file in `attention`
 * ("lockfile; changed by a command"). A git failure is reported in `byCommands.reason`, never thrown.
 */
export async function attachCommandChanges(recap: Recap, session: ParsedSession, root: string, run: GitRunner, opts: Options = {}): Promise<Recap> {
  try {
    recap.byCommands = await commandChanges(recap, session, root, run, opts);
  } catch (error) {
    recap.byCommands = { files: [], before: 0, after: 0, reason: `git could not be read (${(error as Error).message.split("\n")[0]}).` };
  }
  for (const file of recap.byCommands.files) {
    if (file.risk) recap.attention.push({ what: file.path, reason: `${file.risk}; changed by a command` });
  }
  return recap;
}

/** For a folder that is not a git repository: says why command changes are not listed. */
export function noGitCommandChanges(recap: Recap): Recap {
  recap.byCommands = { files: [], before: 0, after: 0, reason: "this folder is not a git repository, and only git can show them." };
  return recap;
}
