import { execFile, type ChildProcess } from "node:child_process";
import fsCallback, { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { LANGUAGES, languageIndexFor } from "./languages.ts";
import { countLines, looksBinary, parseChurn, parseStatus, splitNul, CHURN_LOG_FORMAT } from "./scan-parse.ts";
import { countCache, type FileStamp } from "./count-cache.ts";
import {
  CHURN_MAX_COMMITS,
  CHURN_WALK_LIMIT,
  churnCache,
  configSources,
  fingerprint,
  stampLines,
  parseGitDirs,
  settledSince,
  validThrough,
  watchedPaths,
  type ChurnHistory,
} from "./churn-cache.ts";
import {
  FLAG_BINARY,
  FLAG_DIRTY,
  FLAG_ESTIMATED,
  type AtlasSnapshot,
  type FileTuple,
  type Highlight,
} from "./types.ts";

export interface ScanOptions {
  /** Largest number of files kept in the snapshot; the biggest files win. */
  maxFiles?: number;
  /** How many days of git history count toward churn. */
  churnDays?: number;
  /** Files larger than this are not read; their line count is estimated. */
  maxReadBytes?: number;
  /** Highlights to embed in the snapshot. */
  highlights?: Highlight[];
  /** Hard ceiling on paths considered at all; tracked files are taken before untracked ones. */
  maxCandidates?: number;
}

export { CHURN_LOG_FORMAT, countLines, looksBinary, parseChurn, parseStatus } from "./scan-parse.ts";

/**
 * Hard ceiling on files considered at all, so a huge tree cannot stall the scan. Every file under
 * it is sized, so the map draws the largest files of the whole tree. It was 60,000: on
 * `torvalds/linux` (97,000 files) git lists paths in order and the scan stopped at
 * `drivers/net/wireless/`, so `kernel/`, `mm/`, `net/`, `fs/` and `sound/` were never drawn. At
 * 250,000 the whole of that tree is sized: the first scan took ~830 ms instead of ~610 ms, a
 * rescan ~560 instead of ~455 (M-series Mac at load ~200, round 7). Past the ceiling,
 * {@link spread} keeps every folder in the running.
 */
const MAX_CANDIDATES = 250_000;

const DEFAULTS = { maxFiles: 4000, churnDays: 90, maxReadBytes: 512 * 1024, maxCandidates: MAX_CANDIDATES };

/** Directories skipped when the target is not a git repository. */
const SKIP_DIRS = new Set([
  ".git", "node_modules", "dist", "build", "out", "target", ".next", ".nuxt", ".venv", "venv",
  "__pycache__", ".cache", ".turbo", ".idea", ".vscode", "coverage", ".gradle", "Pods", ".bun",
]);

/**
 * Runs git in `cwd`; resolves to stdout, or null when git fails or is missing.
 *
 * `--no-optional-locks`: `git status` otherwise takes `index.lock` to write back a refreshed
 * index. The map rescans while the user works, and a scan holding that lock makes the user's own
 * `git add` or `git commit` fail with "index.lock: File exists". Editors that poll git (VS Code)
 * pass the same flag. The cost: when the index's stat data is stale, each scan re-checks those
 * files until the user's next git command refreshes the index.
 */
export function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    const child = execFile(
      "git",
      ["--no-optional-locks", "-c", "core.quotepath=off", ...args],
      { cwd, maxBuffer: 256 * 1024 * 1024, timeout: 30_000, windowsHide: true },
      (error, stdout) => {
        running.delete(child);
        resolve(error ? null : stdout);
      },
    );
    running.add(child);
  });
}

/** git processes started by scans that have not finished yet. */
const running = new Set<ChildProcess>();

/**
 * Stops every git process a scan is still waiting for; their scans finish without that output.
 * For shutdown: a server that exits leaves them running with no one to read them (the 30 s
 * timeout dies with the process), and one that waits for its event loop to drain waits for them.
 * Returns how many were stopped.
 */
export function stopGit(): number {
  const count = running.size;
  for (const child of running) child.kill("SIGTERM");
  running.clear();
  return count;
}

/** True for the errors a path the user cannot read raises. */
export function isDenied(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "EACCES" || code === "EPERM";
}

/** The error a scan of an unreadable directory throws: say what failed and what to do. */
export function permissionError(root: string): Error {
  return new Error(
    `Permission denied: cannot read ${root}. Check the folder's permissions (ls -ld shows them), ` +
      "or map a directory your user can read.",
  );
}

/**
 * At most `limit` of `items`, taken evenly from the whole list. Git lists paths in order, so the
 * first `limit` would be the first folders only and the map would leave the last ones out whole.
 */
export function spread<T>(items: T[], limit: number): T[] {
  if (items.length <= limit) return items;
  if (limit <= 0) return [];
  const step = items.length / limit;
  return Array.from({ length: limit }, (_, i) => items[Math.floor(i * step)]!);
}

/** Directories listed at once by {@link walk}. */
const WALK_CONCURRENCY = 16;

/**
 * Lists files under a non-git directory, skipping dependency and build output. An unreadable
 * subdirectory is skipped and counted; an unreadable root is an error, not an empty map.
 *
 * Up to {@link WALK_CONCURRENCY} directories are read at once: one `readdir` at a time took 143 ms
 * of a 288 ms warm scan of a 20k-file, 3.4k-folder tree, and 42 ms this way. Below `limit` the
 * result is the same set of files in another order (the scan sorts them). Past it, which
 * directories made it in before the stop depends on timing, as it already depended on `readdir`
 * order.
 */
function walk(root: string, limit: number): Promise<{ files: string[]; denied: number }> {
  const found: string[] = [];
  const queue: string[] = [""];
  let denied = 0;
  let active = 0;
  return new Promise((resolve, reject) => {
    let failed = false;
    const pump = () => {
      while (!failed && active < WALK_CONCURRENCY && queue.length > 0 && found.length < limit) {
        const rel = queue.pop()!;
        active++;
        fs.readdir(path.join(root, rel), { withFileTypes: true })
          .then(
            (entries) => {
              for (const entry of entries) {
                const child = rel ? `${rel}/${entry.name}` : entry.name;
                if (entry.isDirectory()) {
                  if (!SKIP_DIRS.has(entry.name)) queue.push(child);
                } else if (entry.isFile()) {
                  found.push(child);
                }
              }
            },
            (error: unknown) => {
              if (rel === "" && isDenied(error)) {
                failed = true;
                reject(permissionError(root));
              } else if (isDenied(error)) denied++;
              // any other unreadable directory: skip it and keep scanning the rest
            },
          )
          .finally(() => {
            active--;
            pump();
          });
      }
      if (active === 0 && !failed) resolve({ files: found, denied });
    };
    pump();
  });
}

/** Runs `worker` over `items` with at most `limit` in flight. */
async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]!);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * Open flags for reading a listed file. `O_NOFOLLOW` (POSIX only; Windows has no equivalent)
 * closes the gap between the `lstat` that rejected symlinks and the read: a file swapped for a
 * link in between fails to open instead of being followed.
 */
const READ_FLAGS = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);

// The per-file hot paths below use callback `fs`, not `fs/promises`: on Node 20 a promise
// `lstat` costs ~30% more and a `FileHandle` read up to 6x more (60k lstats: 228 → 170 ms;
// 4,000 reads: 45-274 → 31 ms). Bun is equally fast either way.

/**
 * Reads up to `bytes` bytes from the start of a file. The size comes from the earlier `lstat`, so
 * this skips the extra `fstat` that `readFile` makes; a file that changed size since is read up to
 * the smaller of the two. Reads into `buffer` (at least `bytes` long) and resolves to the filled
 * part of it. Rejects when the file cannot be opened or read.
 */
function readHead(file: string, bytes: number, buffer: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    fsCallback.open(file, READ_FLAGS, (openError, fd) => {
      if (openError) return reject(openError);
      const finish = (error: Error | null, filled: number) =>
        fsCallback.close(fd, () => (error ? reject(error) : resolve(buffer.subarray(0, filled))));
      const step = (filled: number) => {
        if (filled >= bytes) return finish(null, filled);
        fsCallback.read(fd, buffer, filled, bytes - filled, filled, (readError, bytesRead) => {
          if (readError) finish(readError, filled);
          else if (bytesRead === 0) finish(null, filled); // the file shrank
          else step(filled + bytesRead);
        });
      };
      step(0);
    });
  });
}

/**
 * Size and stamp of `file` when it is a regular file, null when it is a link, a directory or
 * gone, and "denied" when the user may not look at it (a tracked file under an unreadable
 * directory).
 */
function regularFileStamp(file: string): Promise<FileStamp | null | "denied"> {
  return new Promise((resolve) => {
    fsCallback.lstat(file, (error, s) =>
      resolve(
        error
          ? isDenied(error) ? "denied" : null
          : s.isFile() ? { bytes: s.size, ino: s.ino, mtimeMs: s.mtimeMs, ctimeMs: s.ctimeMs } : null,
      ),
    );
  });
}

/** Parallel `lstat` calls. Measured on a cold 100k-file tree (see logs/2026-12-11-engine-stream.md). */
const STAT_CONCURRENCY = 64;
/** Parallel file reads for line counting. */
const READ_CONCURRENCY = 32;

interface SizedFile extends FileStamp {
  rel: string;
}

/**
 * Sizes the regular files among `rels`; directories, symlinks and vanished paths drop out.
 * `lstat`, not `stat`: git lists a committed or untracked symlink as a path, and following it
 * would read (and report the size of) whatever it points at, possibly outside the workspace root.
 * Paths the user may not read drop out too, and are counted in `denied`.
 */
async function statFiles(root: string, rels: string[]): Promise<{ sized: SizedFile[]; denied: number }> {
  // A null size covers a path git lists that is gone from the working tree.
  let denied = 0;
  const sized = await mapLimit(rels, STAT_CONCURRENCY, async (rel) => {
    const stamp = await regularFileStamp(path.join(root, rel));
    if (stamp === "denied") denied++;
    return stamp && stamp !== "denied" ? { rel, ...stamp } : null;
  });
  return { sized: sized.filter((x): x is SizedFile => x !== null), denied };
}

/**
 * Churn, last commit times and the commit count for the window, or null outside git or before
 * the first commit (where `git log` fails too). Reused from {@link churnCache} while HEAD is the
 * same commit and no commit the log kept has left the window (see `churn-cache.ts`).
 *
 * The cutoff is passed as `--max-age=<now - days>`, which is what git makes of
 * `--since="<days> days ago"` (`git rev-parse --since=...` prints exactly that, across DST
 * changes too), so the window is the same; it is just known here, which the cache needs.
 */
async function readHistory(root: string, days: number, revParse: Promise<string | null>): Promise<ChurnHistory | null> {
  const logArgs = ["log", "--no-merges", "-n", String(CHURN_MAX_COMMITS), "--relative", ...CHURN_LOG_FORMAT];
  if (!Number.isSafeInteger(days) || days < 0) {
    // Not a whole number of days: keep git's own reading of it, uncached.
    const log = await git(root, [...logArgs, `--since=${days} days ago`]);
    return log === null ? null : parseChurn(log);
  }
  const [headOut, dirsAndShallow] = await Promise.all([git(root, ["rev-parse", "-q", "--verify", "HEAD^{commit}"]), revParse]);
  const head = headOut?.trim();
  if (!head) return null;
  const cutoff = Math.floor(Date.now() / 1000) - days * 86_400;
  // Config, replace refs and grafts can change the log at the same HEAD: a hit needs the same
  // stamps of those files (taken before the log runs, so a change during it is a miss next time).
  const dirs = parseGitDirs(root, dirsAndShallow);
  const watched = dirs ? watchedPaths(dirs, churnCache.sources(root)) : [];
  const stampedAt = Date.now();
  const stamped = dirs ? await stampLines(watched) : [];
  const inputs = fingerprint(stamped);
  // A shallow clone can deepen under the same HEAD, and `fetch --depth` turns a full clone shallow
  // under the same HEAD: a shallow repository's history is neither cached nor served from the
  // cache (`shallow` is also watched, for a change during this scan).
  const shallow = dirsAndShallow?.split(/\r?\n/)[1]?.trim() !== "false";
  const cached = dirs && !shallow ? churnCache.get(root, days, head, cutoff, inputs) : undefined;
  if (cached) return cached;
  // The commit is named, not HEAD, so the log and the listing walk the same history even if the
  // user commits mid-scan; `--` keeps a file named like the commit from being taken for a path.
  // The config listing names the files git read (system file, includes) for the next fingerprint.
  const [log, walk, listing] = await Promise.all([
    git(root, [...logArgs, `--max-age=${cutoff}`, head, "--"]),
    git(root, ["rev-list", `--max-age=${cutoff}`, "--timestamp", "--parents", "-n", String(CHURN_WALK_LIMIT), head, "--"]),
    dirs ? git(root, ["config", "-l", "-z", "--show-origin"]) : null,
  ]);
  if (log === null) return null;
  const history = parseChurn(log);
  if (!dirs || listing === null || shallow || walk === null) return history;
  const sources = configSources(listing, dirs.topLevel);
  churnCache.setSources(root, sources);
  // Config files not in the fingerprint were stamped after the log read them: vouch for them only
  // if they had not changed since well before it ran.
  const unstamped = sources.filter((source) => !watched.includes(source));
  if (unstamped.length > 0 && !(await settledSince(unstamped, stampedAt))) return history;
  const through = validThrough(walk, history.commits);
  const stored = unstamped.length > 0 ? fingerprint([...stamped, ...(await stampLines(unstamped))]) : inputs;
  if (through !== null) churnCache.set(root, days, { head, cutoff, through, inputs: stored, history });
  return history;
}

/**
 * Scans a directory into an {@link AtlasSnapshot}.
 *
 * In a git repository the file list honors `.gitignore` and each file carries its
 * churn (commits touching it in the window) and last commit time. Outside git the
 * scan walks the tree and churn is zero.
 */
export async function scanRepo(rootInput: string, options: ScanOptions = {}): Promise<AtlasSnapshot> {
  // An explicit `undefined` (an unset CLI flag) must not erase a default: `slice(0, undefined)`
  // would lift the file cap and `--since=undefined days ago` would zero the churn.
  const given = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
  const opts = { ...DEFAULTS, ...given } as typeof DEFAULTS & ScanOptions;
  // Some runtimes (bun) cannot even resolve an unreadable folder; say so, not "EACCES: lstat".
  const root = await fs.realpath(path.resolve(rootInput)).catch((error: unknown) => {
    if (isDenied(error)) throw permissionError(path.resolve(rootInput));
    // The folder was moved or deleted after the store resolved it: a plain sentence, not Node's ENOENT.
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") {
      throw new Error(`Directory not found: ${path.resolve(rootInput)}. Check the path; it may have been moved or deleted.`);
    }
    throw error;
  });
  const stat = await fs.stat(root);
  if (!stat.isDirectory()) throw new Error(`Not a directory: ${root}`);

  // Every git call starts at once; none depends on another's output.
  //
  // Two listings, tracked first: one `ls-files --cached --others` prints untracked files before
  // tracked ones, so a large un-ignored directory (vendored code, build output) would fill the
  // candidate cap and push every committed file off the map. The tracked listing returns long
  // before git finishes walking the untracked tree, so tracked files are stat'ed during that walk.
  //
  // `status --untracked-files=no`: the untracked listing already names every untracked file, and
  // `-uall` would walk the untracked tree a second time (on a 100k-file tree with 80k untracked
  // files that walk cost 100-190 ms of the scan's critical path).
  const listTracked = git(root, ["ls-files", "-z", "--cached"]);
  // A Set: during a merge conflict `ls-files` prints an unmerged path once per stage.
  const trackedAll = listTracked.then((out) => [...new Set(splitNul(out))]);
  const trackedPaths = trackedAll.then((rels) => spread(rels, opts.maxCandidates));
  const trackedSized = trackedPaths.then((rels) => statFiles(root, rels));
  // Churn, status and the branch are needed only when the tuples are finished, so the file reads
  // below run while git is still walking history: on a repo with thousands of commits in the
  // window, `git log --name-only` alone takes longer than every stat and read together.
  // The git directories (last two lines) locate the files the churn cache watches.
  const revParse = git(root, ["rev-parse", "--show-prefix", "--is-shallow-repository", "--absolute-git-dir", "--git-common-dir"]);
  const history = Promise.all([
    readHistory(root, opts.churnDays, revParse),
    git(root, ["status", "--porcelain", "-z", "--untracked-files=no", "--", "."]),
    revParse,
    // `symbolic-ref`, not `rev-parse --abbrev-ref HEAD`: the latter fails in a repo with no
    // commits yet and prints a bare "HEAD" when detached.
    git(root, ["symbolic-ref", "-q", "--short", "HEAD"]),
  ]);
  const [tracked, untracked] = await Promise.all([
    listTracked,
    git(root, ["ls-files", "-z", "--others", "--exclude-standard"]),
  ]);
  const trackedCount = (await trackedPaths).length;
  const untrackedPaths = splitNul(untracked);
  // A directory that `.gitignore` excludes (`dist/`, a vendored tree) lists nothing at all. The
  // user asked to see it, so it is walked like a plain directory instead of drawn as an empty map.
  const isRepo = tracked !== null && (trackedCount > 0 || untrackedPaths.length > 0);

  let sized: SizedFile[];
  // Paths the user may not read (left out, or drawn without a line count), and listed paths the
  // candidate cap kept from being considered at all.
  let denied = 0;
  let overCap = 0;
  let churn = new Map<string, number>();
  let last = new Map<string, number>();
  const dirty = new Set<string>();
  let commits = 0;
  let branch: string | undefined;
  let shallow = false;

  if (isRepo) {
    const room = Math.max(0, opts.maxCandidates - trackedCount);
    const fromTracked = await trackedSized;
    const fromUntracked = await statFiles(root, spread(untrackedPaths, room));
    sized = [...fromTracked.sized, ...fromUntracked.sized];
    denied = fromTracked.denied + fromUntracked.denied;
    overCap = (await trackedAll).length - trackedCount + Math.max(0, untrackedPaths.length - room);
  } else {
    const listed = await walk(root, opts.maxCandidates);
    const stated = await statFiles(root, listed.files);
    sized = stated.sized;
    denied = listed.denied + stated.denied;
  }

  // Keep the largest files when the tree exceeds the cap.
  sized.sort((a, b) => b.bytes - a.bytes || (a.rel < b.rel ? -1 : 1));
  const kept = sized.slice(0, opts.maxFiles);
  const truncated = sized.length - kept.length + overCap;

  // Read buffers are reused: at most READ_CONCURRENCY are in use at once, and each is done with
  // before its next read. A fresh buffer per file made the garbage collector the scan's
  // third-largest cost on large repos.
  const spare: Buffer[] = [];
  // A file with the same stamp as when an earlier scan counted it is not read again
  // (`count-cache.ts`): on a rescan at the same HEAD, reading was most of what was left.
  const counts = countCache.begin(root, opts.maxReadBytes);
  const files = await mapLimit(kept, READ_CONCURRENCY, async (file): Promise<FileTuple> => {
    const { rel, bytes } = file;
    let lines = 0;
    let flags = 0;
    const counted = bytes > 0 ? counts.get(rel, file) : undefined;
    if (counted) ({ lines, flags } = counted);
    else if (bytes > 0) {
      // Too large to read in full: read only the head so images and archives are not counted as
      // code, and estimate the line count from the size.
      const estimate = bytes > opts.maxReadBytes;
      const want = estimate ? 8000 : bytes;
      let scratch = spare.pop();
      if (!scratch || scratch.length < want) scratch = Buffer.allocUnsafeSlow(Math.max(want, 64 * 1024));
      try {
        const buffer = await readHead(path.join(root, rel), want, scratch);
        if (looksBinary(buffer)) flags |= FLAG_BINARY;
        else if (estimate) {
          lines = Math.round(bytes / 40);
          flags |= FLAG_ESTIMATED;
        } else lines = countLines(buffer);
        counts.put(rel, file, lines, flags);
      } catch (error) {
        flags |= FLAG_BINARY; // unreadable: show it, but with no line count
        if (isDenied(error)) denied++;
      } finally {
        spare.push(scratch);
      }
    }
    // Churn, last commit and the dirty flag are filled in once git's history is in.
    return [rel, lines, bytes, languageIndexFor(rel), 0, 0, flags];
  });
  countCache.finish(root, opts.maxReadBytes, counts);

  if (isRepo) {
    const [read, status, prefixAndShallow, symbolic] = await history;
    if (read) ({ churn, last, commits } = read);
    const [prefix = "", shallowOut] = (prefixAndShallow ?? "").split(/\r?\n/);
    if (status) {
      for (const p of parseStatus(status)) {
        dirty.add(prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p);
      }
    }
    for (const p of untrackedPaths) dirty.add(p);
    shallow = shallowOut?.trim() === "true";
    branch = symbolic?.trim() || undefined;
    if (!branch) {
      const head = (await git(root, ["rev-parse", "--short", "--verify", "-q", "HEAD"]))?.trim();
      if (head) branch = `detached at ${head}`;
    }
    for (const file of files) {
      const rel = file[0];
      file[4] = churn.get(rel) ?? 0;
      file[5] = last.get(rel) ?? 0;
      if (dirty.has(rel)) file[6] |= FLAG_DIRTY;
    }
  }

  files.sort((a, b) => (a[0] < b[0] ? -1 : 1));

  let totalLines = 0;
  let totalBytes = 0;
  let dirtyCount = 0;
  for (const f of files) {
    totalLines += f[1];
    totalBytes += f[2];
    if (f[6] & FLAG_DIRTY) dirtyCount++;
  }

  return {
    version: 1,
    name: path.basename(root) || root,
    root,
    scannedAt: Date.now(),
    git: { isRepo, shallow, branch, churnDays: opts.churnDays, commitsScanned: commits },
    totals: {
      files: files.length,
      lines: totalLines,
      bytes: totalBytes,
      truncated,
      dirty: dirtyCount,
      // Only present when something was unreadable, so ordinary snapshots keep their shape.
      ...(denied > 0 ? { unreadable: denied } : {}),
    },
    languages: LANGUAGES,
    files,
    highlights: opts.highlights ?? [],
  };
}
