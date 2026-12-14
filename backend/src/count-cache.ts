/**
 * Line counts reused across rescans for files that did not change.
 *
 * After the churn log (`churn-cache.ts`), reading and counting the 4,000 kept files is the largest
 * part of a rescan. A file whose `lstat` shows the same inode, size, modification time and change
 * time as when it was counted has the same content, the rule git's index relies on, with git's
 * guard against "racy" entries: a count is only kept for a file whose times were already
 * {@link SETTLED_MS} old when it was read, so a write landing in the same clock tick as that read
 * (coarse timestamps on some file systems) cannot go unseen. The change time cannot be set by
 * tools that preserve the modification time (`touch -r`, `rsync -t`).
 */

/** What `lstat` said about a file when it was counted. */
export interface FileStamp {
  bytes: number;
  ino: number;
  mtimeMs: number;
  ctimeMs: number;
}

interface Counted extends FileStamp {
  lines: number;
  flags: number;
}

/** A count is kept only for a file last written at least this long before it was read. */
export const SETTLED_MS = 3000;
/** Directories whose counts stay cached (the same bound as the scan cache in `store.ts`). */
export const MAX_CACHED_COUNTS = 8;

const same = (a: FileStamp, b: FileStamp) =>
  a.bytes === b.bytes && a.ino === b.ino && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

/** One scan's view of the previous scan's counts, and the counts it passes on to the next. */
export class CountSession {
  readonly next = new Map<string, Counted>();

  constructor(
    private readonly prior: Map<string, Counted> | undefined,
    /** When reading started (epoch ms); see {@link SETTLED_MS}. */
    private readonly readStart: number,
  ) {}

  /** The earlier count of `rel`, when its stamp is unchanged. */
  get(rel: string, stamp: FileStamp): { lines: number; flags: number } | undefined {
    const hit = this.prior?.get(rel);
    if (!hit || !same(hit, stamp)) return undefined;
    this.next.set(rel, hit);
    return hit;
  }

  /** Records a count just made; skipped while the file's times are too recent to vouch for it. */
  put(rel: string, stamp: FileStamp, lines: number, flags: number): void {
    const settled = this.readStart - SETTLED_MS;
    if (stamp.mtimeMs >= settled || stamp.ctimeMs >= settled) return;
    this.next.set(rel, { ...stamp, lines, flags });
  }
}

/** Counts by directory and read limit, least recently used dropped first. */
export class CountCache {
  private readonly entries = new Map<string, Map<string, Counted>>();

  constructor(private readonly max = MAX_CACHED_COUNTS) {}

  private static key(root: string, maxReadBytes: number): string {
    return `${maxReadBytes}\0${root}`;
  }

  /** Starts a scan's reads of `root`. */
  begin(root: string, maxReadBytes: number, readStart = Date.now()): CountSession {
    return new CountSession(this.entries.get(CountCache.key(root, maxReadBytes)), readStart);
  }

  /** Keeps what a finished scan counted (only the files it kept, so the map never grows). */
  finish(root: string, maxReadBytes: number, session: CountSession): void {
    const key = CountCache.key(root, maxReadBytes);
    this.entries.delete(key);
    this.entries.set(key, session.next);
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.max) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}

/** The process-wide cache {@link scanRepo} uses. */
export const countCache = new CountCache();
