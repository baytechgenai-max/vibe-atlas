/**
 * Live mode on Linux: one inotify watch per folder, on the folders that can matter only.
 *
 * Linux has no recursive watch in the kernel. Node's and bun's `fs.watch(root, { recursive: true })`
 * walk the tree and add a watch on every folder, `node_modules`, `.git` and build output included,
 * with no way to leave any out (measured in `logs/2026-12-15-linux-watch.md`). This watcher walks
 * the tree itself and skips what live mode drops anyway: `.git`, `node_modules`, and folders git
 * ignores (outside git, the scanner's list of build and dependency folders). Each folder gets a
 * plain, non-recursive `fs.watch`, which is one inotify watch.
 *
 * It keeps the set current: a new folder (created, or moved in) is watched as soon as its parent
 * reports it, and the files already inside it are reported, since they were written before the
 * watch existed. A removed or moved-away folder's watches are closed.
 *
 * Watches are a per-user kernel resource (`fs.inotify.max_user_watches`) that editors and other
 * tools share. This watcher uses at most half of the limit. When a tree needs more, or the kernel
 * refuses a watch (ENOSPC), it gives up with a `WatchLimitError` saying how to raise the limit,
 * and the caller polls `git status` instead. It never throws past that and never crashes the server.
 *
 * It only reports names ("something under this path changed"); `live-watch.ts` folds them,
 * asks git and caps the pulses exactly as it does for the recursive watcher on macOS and Windows.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

/** Watches one folder (not its subfolders). The default is a plain `fs.watch`; tests inject failures. */
export type WatchDir = (
  abs: string,
  listener: (type: string, name: string | null) => void,
  onError: (error: Error) => void,
) => { close(): void };

export interface FolderWatchOptions {
  /** Folder names never watched, anywhere in the tree. */
  ignoredNames: ReadonlySet<string>;
  /** Which of these root-relative folders git ignores. Absent outside git. */
  gitIgnored?: (rels: string[]) => Promise<Set<string>>;
  /** Most folders to watch. Default: half of `fs.inotify.max_user_watches`. */
  maxFolders?: number;
  /** The kernel's limit, for messages and the default budget (read from /proc by default). */
  watchLimit?: number;
  watchDir?: WatchDir;
}

export interface FolderWatch {
  close(): void;
  /** Folders watched now. */
  folders(): number;
}

/** The tree needs more folder watches than live mode may take, or the kernel ran out of them. */
export class WatchLimitError extends Error {
  readonly code = "EWATCHLIMIT";
}

/** When /proc cannot be read: the kernel's default before 5.11. */
const DEFAULT_LIMIT = 8192;

export function inotifyLimit(): number {
  try {
    const n = Number.parseInt(fs.readFileSync("/proc/sys/fs/inotify/max_user_watches", "utf8").trim(), 10);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_LIMIT;
  } catch {
    return DEFAULT_LIMIT;
  }
}

const RAISE = "raise it with `sudo sysctl fs.inotify.max_user_watches=524288` for instant updates";

function overBudget(budget: number, limit: number): WatchLimitError {
  return new WatchLimitError(
    `this folder needs more than ${budget.toLocaleString("en-US")} folder watches, half of the inotify limit ` +
      `(fs.inotify.max_user_watches = ${limit.toLocaleString("en-US")}); ${RAISE}`,
  );
}

function exhausted(limit: number, watched: number): WatchLimitError {
  return new WatchLimitError(
    `the inotify watch limit is used up (fs.inotify.max_user_watches = ${limit.toLocaleString("en-US")}, ` +
      `${watched.toLocaleString("en-US")} taken by live mode, the rest by other programs); ${RAISE}`,
  );
}

/**
 * File systems where inotify hears only changes made on this machine's Linux side: network
 * mounts, and WSL2's view of Windows drives (`/mnt/c` is 9p or drvfs), where a Windows editor's
 * saves are never reported. Live mode polls `git status` there instead.
 */
const REMOTE_FS = new Set(["9p", "drvfs", "nfs", "nfs4", "cifs", "smb3", "smbfs", "fuse.sshfs", "fuse.rclone", "afs", "ceph", "glusterfs", "fuse.glusterfs"]);

/**
 * The file system type of the mount holding `dir` when it is one of `REMOTE_FS`, else null.
 * `mounts` is the text of `/proc/self/mounts` (read when not given; null when unreadable).
 */
export function remoteFileSystem(dir: string, mounts?: string | null): string | null {
  let text = mounts;
  if (text === undefined) {
    try {
      text = fs.readFileSync("/proc/self/mounts", "utf8");
    } catch {
      text = null;
    }
  }
  if (!text) return null;
  let best = "";
  let type = "";
  for (const line of text.split("\n")) {
    const [, rawPoint, fsType] = line.split(" ");
    if (!rawPoint || !fsType) continue;
    // Spaces, tabs and backslashes in mount points are octal escapes (\040).
    const point = rawPoint.replace(/\\([0-7]{3})/g, (_m, oct: string) => String.fromCharCode(Number.parseInt(oct, 8)));
    const inside = point === "/" || dir === point || dir.startsWith(point.endsWith("/") ? point : `${point}/`);
    if (inside && point.length >= best.length) {
      best = point;
      type = fsType;
    }
  }
  return REMOTE_FS.has(type) ? type : null;
}

export const watchDirNative: WatchDir = (abs, listener, onError) => {
  const watcher = fs.watch(abs, { persistent: false }, (type, name) => {
    listener(type, typeof name === "string" ? name : name ? String(name) : null);
  });
  watcher.on("error", onError);
  return watcher;
};

/** Runs git with `input` on stdin; resolves stdout, or null on any exit but 0 and `okCodes`. */
function gitInput(cwd: string, args: string[], input: string, okCodes: number[] = []): Promise<string | null> {
  return new Promise((resolve) => {
    const child = execFile(
      "git",
      ["--no-optional-locks", "-c", "core.quotepath=off", ...args],
      { cwd, maxBuffer: 64 * 1024 * 1024, timeout: 30_000, windowsHide: true },
      (error, stdout) => {
        const code = (error as { code?: unknown } | null)?.code;
        resolve(!error || (typeof code === "number" && okCodes.includes(code)) ? String(stdout) : null);
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}

/**
 * The folders among `rels` (relative to `cwd`) that git ignores, as `git status` would treat them:
 * a folder that matches an ignore rule but holds tracked files is not ignored (it stays watched).
 *
 * Two calls, not one: `git check-ignore` with the index answers the tracked-files question itself,
 * but it took 1.2 s for 3,500 folders in a repository of 30,000 tracked files (it is slow per
 * path with a big index). With `--no-index` it takes 25 ms; the few folders it reports are then
 * checked for tracked files with `git ls-files` (one call per 200 of them).
 */
export async function gitCheckIgnore(cwd: string, rels: string[]): Promise<Set<string>> {
  if (rels.length === 0) return new Set();
  // Names come from stdin, NUL-separated, so a folder named `-x` or holding a newline is safe.
  // Exit 1 = none ignored; any other failure: treat as none ignored (watch more, not less).
  const out = await gitInput(cwd, ["check-ignore", "--no-index", "-z", "--stdin"], rels.join("\0") + "\0", [1]);
  const ignored = new Set((out ?? "").split("\0").filter(Boolean));
  if (ignored.size === 0) return ignored;
  const names = [...ignored];
  for (let i = 0; i < names.length; i += 200) {
    const tracked = await gitInput(cwd, ["--literal-pathspecs", "ls-files", "-z", "--", ...names.slice(i, i + 200)], "");
    if (tracked === null) return new Set(); // cannot tell: watch them all
    for (const file of tracked.split("\0")) {
      if (!file) continue;
      for (let at = file.indexOf("/"); at > 0; at = file.indexOf("/", at + 1)) ignored.delete(file.slice(0, at));
    }
  }
  return ignored;
}

/**
 * Watches every folder under `root` except ignored ones. Resolves once the starting set is in
 * place; rejects with `WatchLimitError` when the tree needs too many watches (nothing is left
 * watched then). Afterwards, `onEvent` gets root-relative names (`/`-separated; null = unknown)
 * and `onError` a `WatchLimitError` if a new folder cannot be watched, or an error if the root
 * itself goes away.
 */
export async function watchFolders(
  root: string,
  onEvent: (rel: string | null) => void,
  onError: (error: Error) => void,
  options: FolderWatchOptions,
): Promise<FolderWatch> {
  const watchDir = options.watchDir ?? watchDirNative;
  const limit = options.watchLimit ?? inotifyLimit();
  const budget = options.maxFolders ?? Math.max(1, Math.floor(limit / 2));
  /** Watched folders by root-relative path ("" = the root). */
  const watched = new Map<string, { close(): void }>();
  let closed = false;
  let failed = false;
  let starting = true;

  const closeAll = () => {
    for (const w of watched.values()) w.close();
    watched.clear();
  };

  let startError: Error | null = null;
  const fail = (error: Error) => {
    if (closed || failed) return;
    failed = true;
    closeAll();
    // During the first walk the caller has no watcher yet: the start rejects instead.
    if (starting) startError = error;
    else onError(error);
  };

  /** Adds a watch on one folder. Returns false when the folder is gone or unreadable (skipped). */
  function add(rel: string): boolean {
    if (watched.has(rel)) return true;
    if (watched.size >= budget) throw overBudget(budget, limit);
    const abs = rel ? path.join(root, ...rel.split("/")) : root;
    const base = path.basename(abs);
    let handle: { close(): void };
    try {
      handle = watchDir(
        abs,
        (type, name) => {
          if (closed || failed) return;
          if (name === "" && fs.existsSync(abs)) return; // nothing to name
          if (name === null) return onEvent(null);
          // A watch on a folder that is removed or moved reports the folder's own name (or no
          // name). A file inside it with the same name would too, so look before treating it as
          // the folder.
          if ((name === "" || (name === base && type === "rename")) && !fs.existsSync(abs)) {
            if (!rel) return fail(new Error(`${root} was removed`));
            return check(rel);
          }
          const child = rel ? `${rel}/${name}` : name;
          onEvent(child);
          // Creating, removing or renaming an entry; a "change" is content or metadata only.
          if (type !== "change") check(child);
        },
        (error) => {
          // A watch that breaks on its own (its folder went away under it): drop that subtree.
          if (rel) void check(rel);
          else fail(error);
        },
      );
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOSPC") throw exhausted(limit, watched.size);
      if (code === "EMFILE" || code === "ENFILE") throw new WatchLimitError(`${(error as Error).message}; too many open files`);
      if (!rel) throw error;
      return false; // gone already, or unreadable: nothing to hear
    }
    watched.set(rel, handle);
    return true;
  }

  /**
   * Watches `rels` and every folder below them, level by level, asking git once per level which
   * folders it ignores. `report` also names the files found (a new folder's contents were written
   * before its watch existed).
   */
  async function addTrees(rels: string[], report: boolean): Promise<void> {
    let level = rels.filter((rel) => !isIgnoredName(rel));
    while (level.length > 0 && !closed && !failed) {
      if (options.gitIgnored) {
        const ignored = await options.gitIgnored(level.filter((rel) => rel !== ""));
        level = level.filter((rel) => !ignored.has(rel));
      }
      const next: string[] = [];
      for (let i = 0; i < level.length; i += 64) {
        const chunk = level.slice(i, i + 64).filter((rel) => !closed && !failed && add(rel));
        const listed = await Promise.all(
          chunk.map((rel) => fsp.readdir(rel ? path.join(root, ...rel.split("/")) : root, { withFileTypes: true }).catch(() => [])),
        );
        chunk.forEach((rel, j) => {
          const entries = listed[j]!;
          // A nested repository (a submodule, a vendored clone): git does not report the files
          // inside it, so nothing there can pulse. Its own watch goes too.
          if (options.gitIgnored && rel && entries.some((entry) => entry.name === ".git")) {
            watched.get(rel)?.close();
            watched.delete(rel);
            return;
          }
          for (const entry of entries) {
            const child = rel ? `${rel}/${entry.name}` : entry.name;
            // Symlinked folders are not followed (the scan does not follow them either).
            if (entry.isDirectory()) {
              if (!options.ignoredNames.has(entry.name) && !watched.has(child)) next.push(child);
            } else if (report) {
              onEvent(child);
            }
          }
        });
      }
      level = next;
    }
  }

  function isIgnoredName(rel: string): boolean {
    return rel !== "" && rel.split("/").some((segment) => options.ignoredNames.has(segment));
  }

  // ---- keeping the set current ---------------------------------------------------------------
  const pending = new Set<string>();
  let draining = false;

  function check(rel: string): void {
    if (starting) {
      // During the first walk, new folders are picked up by the walk or by this check after it.
      pending.add(rel);
      return;
    }
    pending.add(rel);
    if (!draining) {
      draining = true;
      setTimeout(() => void drain(), 0);
    }
  }

  async function drain(): Promise<void> {
    try {
      while (pending.size > 0 && !closed && !failed) {
        const rels = [...pending];
        pending.clear();
        const stats = await Promise.all(rels.map((rel) => fsp.lstat(path.join(root, ...rel.split("/"))).catch(() => null)));
        const added: string[] = [];
        /** Folders that lost a watched subfolder: a rename's other half may not be named (macOS). */
        const parents = new Set<string>();
        rels.forEach((rel, i) => {
          const stat = stats[i];
          if (stat?.isDirectory()) {
            if (!watched.has(rel) && !isIgnoredName(rel) && watched.has(parentOf(rel))) added.push(rel);
          } else if (watched.has(rel)) {
            // Removed or moved away (a moved folder's watch would keep reporting under the old name).
            parents.add(parentOf(rel));
            for (const [key, handle] of watched) {
              if (key === rel || key.startsWith(`${rel}/`)) {
                handle.close();
                watched.delete(key);
              }
            }
          }
        });
        for (const parent of parents) {
          if (!watched.has(parent)) continue;
          const entries = await fsp.readdir(parent ? path.join(root, ...parent.split("/")) : root, { withFileTypes: true }).catch(() => []);
          for (const entry of entries) {
            const child = parent ? `${parent}/${entry.name}` : entry.name;
            if (entry.isDirectory() && !options.ignoredNames.has(entry.name) && !watched.has(child) && !added.includes(child)) added.push(child);
          }
        }
        if (added.length > 0) await addTrees(added, true);
      }
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
    } finally {
      draining = false;
      if (pending.size > 0 && !closed && !failed) check([...pending][0]!);
    }
  }

  try {
    await addTrees([""], false);
  } catch (error) {
    closeAll();
    throw error;
  }
  if (startError) throw startError;
  starting = false;
  if (pending.size > 0) check([...pending][0]!);

  return {
    close() {
      closed = true;
      closeAll();
    },
    folders: () => watched.size,
  };
}

function parentOf(rel: string): string {
  const at = rel.lastIndexOf("/");
  return at < 0 ? "" : rel.slice(0, at);
}
