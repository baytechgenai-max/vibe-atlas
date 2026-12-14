/**
 * Churn reuse across rescans at the same HEAD.
 *
 * `git log --name-only` over the churn window is the longest single step of a scan on a busy
 * repository (0.65-3.1 s for 5,000 commits), and the map rescans the same tree again and again
 * while an agent works. Git history under a given commit never changes, so the log's output is a
 * function of the HEAD commit and the window's cutoff only. The cutoff moves with the clock,
 * though, and a cached log stays exact only while no commit git looked at has crossed it.
 *
 * How the log walks (git's `revision.c`, non-limited walk): it pops commits newest first, skips
 * one older than the cutoff without queueing its parents, prints non-merge commits, and stops
 * after {@link CHURN_MAX_COMMITS} printed ones. If no commit it popped has a date in
 * `[oldCutoff, newCutoff)`, every pop makes the same choice at the new cutoff, so the walk, and
 * the log, are identical. The commits it popped and kept are exactly what
 * `git rev-list --timestamp --parents` lists for the same commit and cutoff, up to the same
 * non-merge count: same walk, with merges shown. That listing runs once per HEAD, beside the log.
 *
 * What else the log reads at the same HEAD (see {@link watchedPaths}): git config (`diff.renames`,
 * `diff.renameLimit`, `core.useReplaceRefs`, `log.showRoot`, ... from every file git reads, includes
 * too), replace refs and grafts, and `GIT_*` variables. Rather than a git call per scan, a hit
 * requires the same {@link fingerprint} of those files: one `stat` each (about a dozen, plus one
 * per `PATH` folder for where a system config could appear), so a changed setting or a new replace
 * ref at the same HEAD is a miss. Which config files git reads
 * (system file, includes) comes from one `git config -l --show-origin`, run beside the log on a
 * miss only. A shallow repository is never served from the cache.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { parseChurn } from "./scan-parse.ts";

export type ChurnHistory = ReturnType<typeof parseChurn>;

/** The churn log stops after this many (non-merge) commits. */
export const CHURN_MAX_COMMITS = 5000;
/** Commits the companion `rev-list` lists at most; merges count, so it is above the log's cap. */
export const CHURN_WALK_LIMIT = 2 * CHURN_MAX_COMMITS;
/** Directories whose history stays cached (the same bound as the scan cache in `store.ts`). */
export const MAX_CACHED_HISTORIES = 8;

/**
 * The latest cutoff (epoch seconds) for which a churn log taken over the same walk stays exact:
 * the oldest commit date the log's walk kept. `walk` is `rev-list --timestamp --parents -n
 * CHURN_WALK_LIMIT` output for the log's commit and cutoff, and `commits` is the number of commits
 * the log printed. Null when the listing cannot vouch for the log: it was cut short, it could not
 * be read, or its non-merge count differs from the log's (a walk git pruned some other way).
 * Infinity when the walk kept no commit at all (even HEAD is older than the window).
 */
export function validThrough(walk: string, commits: number): number | null {
  let nonMerges = 0;
  let oldest = Infinity;
  let listed = 0;
  for (const line of walk.split("\n")) {
    if (line.length === 0) continue;
    listed++;
    // "<committer time> <commit> [<parent> ...]"
    const fields = line.trim().split(" ");
    const at = Number(fields[0]);
    if (fields.length < 2 || !Number.isSafeInteger(at)) return null;
    if (at < oldest) oldest = at;
    if (fields.length <= 3 && ++nonMerges === CHURN_MAX_COMMITS) {
      // The log stopped here too; commits after this one were never popped.
      return commits === nonMerges ? oldest : null;
    }
  }
  // The window ran out before the cap: the log walked all of it, and so must the listing.
  if (listed >= CHURN_WALK_LIMIT) return null;
  return commits === nonMerges ? oldest : null;
}

/** Where a repository's git state lives, from `rev-parse --show-prefix ... --absolute-git-dir --git-common-dir`. */
export interface GitDirs {
  /** The worktree's git directory (its `HEAD`, `config.worktree`). */
  gitDir: string;
  /** Shared by all worktrees (`config`, refs, `info/grafts`). */
  commonDir: string;
  /** The worktree's top level: relative config origins are relative to it. */
  topLevel: string;
}

/**
 * Parses `rev-parse --show-prefix --is-shallow-repository --absolute-git-dir --git-common-dir`
 * run in `root` (the common dir may be printed relative to `root`). Null when a line is missing.
 * Git for Windows prints `C:/repo/.git`; every directory comes back in the platform's own
 * spelling (`p`, the host's path module unless a test passes another).
 */
export function parseGitDirs(root: string, out: string | null, p: path.PlatformPath = path): GitDirs | null {
  const [prefix, , gitDir, commonDir] = (out ?? "").split(/\r?\n/);
  if (prefix === undefined || !gitDir || !commonDir) return null;
  const depth = prefix.split("/").filter(Boolean).length;
  return {
    gitDir: p.resolve(root, gitDir),
    commonDir: p.resolve(root, commonDir),
    topLevel: p.resolve(root, ...Array<string>(depth).fill("..")),
  };
}

/** The `GIT_*` environment git inherits from this process (config, replace refs, grafts...). */
function gitEnvironment(): string {
  return Object.keys(process.env)
    .filter((name) => name.startsWith("GIT_"))
    .sort()
    .map((name) => `${name}=${process.env[name]}`)
    .join("\0");
}

/**
 * Files whose change can alter the churn log at the same HEAD, missing ones included (creating
 * one is a change too): the repository's config, the user's global config, `HEAD` (an
 * `includeIf "onbranch:"` follows the branch), replace refs (the `refs/replace` folder's entries
 * change its times; packed ones live in `packed-refs`, a reftable in `tables.list`), grafts, the
 * `shallow` file, every place the system config can be ({@link systemConfigCandidates}), and
 * `sources`, the config files git named last time (system file, includes).
 */
export function watchedPaths(dirs: GitDirs, sources: Iterable<string> = []): string[] {
  const env = process.env;
  const home = env.HOME || os.homedir();
  const paths = new Set<string>([
    path.join(dirs.commonDir, "config"),
    path.join(dirs.gitDir, "config.worktree"),
    path.join(dirs.gitDir, "HEAD"),
    path.join(dirs.commonDir, env.GIT_REPLACE_REF_BASE || "refs/replace/"),
    path.join(dirs.commonDir, "packed-refs"),
    // `fetch --depth` on a full clone creates it at the same HEAD.
    path.join(dirs.commonDir, "shallow"),
    path.join(dirs.commonDir, "reftable", "tables.list"),
    env.GIT_GRAFT_FILE ? path.resolve(dirs.topLevel, env.GIT_GRAFT_FILE) : path.join(dirs.commonDir, "info", "grafts"),
  ]);
  if (env.GIT_CONFIG_GLOBAL) paths.add(path.resolve(dirs.topLevel, env.GIT_CONFIG_GLOBAL));
  else {
    paths.add(path.join(home, ".gitconfig"));
    paths.add(path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "git", "config"));
  }
  if (env.GIT_CONFIG_SYSTEM) paths.add(path.resolve(dirs.topLevel, env.GIT_CONFIG_SYSTEM));
  else for (const file of systemConfigCandidates()) paths.add(file);
  for (const source of sources) paths.add(source);
  return [...paths].sort();
}

/**
 * Where a git on `PATH` keeps its system config, found without running git. While the file is
 * absent no config listing names it, so creating one would go unseen; its absence is stamped at
 * every place it can be. Git reads `<sysconfdir>/gitconfig`, which is `<prefix>/etc` for a
 * `<prefix>/bin/git` (Homebrew, `/usr/local`, Git for Windows' `cmd`), or `/etc` when the prefix
 * is `/usr` (Linux distributions, Apple's git). A git built with another `sysconfdir` is not
 * covered until its file exists (then the listing names it).
 */
export function systemConfigCandidates(searchPath = process.env.PATH ?? "", p: path.PlatformPath = path): string[] {
  const windows = p.sep === "\\";
  const candidates = new Set<string>(windows ? [] : ["/etc/gitconfig"]);
  for (const dir of searchPath.split(p.delimiter)) {
    if (p.isAbsolute(dir)) candidates.add(p.join(p.dirname(p.resolve(dir)), "etc", "gitconfig"));
  }
  return [...candidates];
}

/**
 * The config files a `git config -l -z --show-origin` listing came from, plus every
 * `include.path` and `includeIf.<condition>.path` target, whether or not it exists or its
 * condition holds today (`~/` is the home folder; a relative target is relative to the file that
 * includes it). Origins git prints relative are relative to the top level.
 */
export function configSources(listing: string, topLevel: string, p: path.PlatformPath = path): string[] {
  const home = process.env.HOME || os.homedir();
  const sources = new Set<string>();
  const parts = listing.split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const origin = parts[i]!;
    if (!origin.startsWith("file:")) continue; // "command line:" comes from the environment
    const file = p.resolve(topLevel, origin.slice("file:".length));
    sources.add(file);
    const entry = parts[i + 1]!;
    const newline = entry.indexOf("\n");
    const key = (newline === -1 ? entry : entry.slice(0, newline)).toLowerCase();
    if (newline === -1 || !/^include(if\..*)?\.path$/.test(key)) continue;
    const target = entry.slice(newline + 1);
    if (target) sources.add(target.startsWith("~/") ? p.join(home, target.slice(2)) : p.resolve(p.dirname(file), target));
  }
  return [...sources];
}

/** One `stat` per path: identity, size and both times (ns), or "-" when it is absent. */
export async function stampLines(paths: string[]): Promise<string[]> {
  return Promise.all(
    paths.map((p) =>
      fs.stat(p, { bigint: true }).then(
        (s) => `${p}\0${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`,
        () => `${p}\0-`,
      ),
    ),
  );
}

/**
 * The state of everything besides HEAD and the cutoff that the churn log depends on: the `GIT_*`
 * environment and the {@link stampLines} of {@link watchedPaths}, in any order.
 */
export function fingerprint(lines: string[]): string {
  return `${gitEnvironment()}\n${[...new Set(lines)].sort().join("\n")}`;
}

/**
 * True when none of `paths` changed since `since` (epoch ms): each is absent or its change time is
 * at least `settle` ms older. Vouches for files first stamped after the log they fed already ran,
 * with the same 3 s racy-entry margin as the line-count cache.
 */
export async function settledSince(paths: string[], since: number, settle = 3000): Promise<boolean> {
  const results = await Promise.all(
    paths.map((p) => fs.stat(p).then((s) => s.ctimeMs < since - settle, () => true)),
  );
  return results.every(Boolean);
}

interface Entry {
  head: string;
  cutoff: number;
  through: number;
  /** {@link fingerprint} of the files and environment the log read. */
  inputs: string;
  history: ChurnHistory;
}

/** Churn histories by directory and window, least recently used dropped first. */
export class ChurnCache {
  private readonly entries = new Map<string, Entry>();
  /** Config files git named for each directory at its last miss (see {@link configSources}). */
  private readonly sourcesByRoot = new Map<string, string[]>();

  constructor(private readonly max = MAX_CACHED_HISTORIES) {}

  private static key(root: string, days: number): string {
    return `${days}\0${root}`;
  }

  /**
   * The history of `root` at commit `head` for a window starting at `cutoff`, if still exact:
   * `inputs` (the current {@link fingerprint}) must equal the stored one.
   */
  get(root: string, days: number, head: string, cutoff: number, inputs: string): ChurnHistory | undefined {
    const key = ChurnCache.key(root, days);
    const entry = this.entries.get(key);
    // A clock that went back would widen the window: only a later cutoff is safe.
    if (!entry || entry.head !== head || entry.inputs !== inputs || cutoff < entry.cutoff || cutoff > entry.through) {
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.history;
  }

  set(root: string, days: number, entry: Entry): void {
    const key = ChurnCache.key(root, days);
    this.entries.delete(key);
    this.entries.set(key, entry);
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.max) break;
      this.entries.delete(oldest);
    }
  }

  /** The config files git named for `root` at its last miss. */
  sources(root: string): string[] {
    return this.sourcesByRoot.get(root) ?? [];
  }

  setSources(root: string, sources: string[]): void {
    this.sourcesByRoot.delete(root);
    this.sourcesByRoot.set(root, sources);
    for (const oldest of this.sourcesByRoot.keys()) {
      if (this.sourcesByRoot.size <= this.max) break;
      this.sourcesByRoot.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    this.sourcesByRoot.clear();
  }
}

/** The process-wide cache {@link scanRepo} uses. */
export const churnCache = new ChurnCache();
