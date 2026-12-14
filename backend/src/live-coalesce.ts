/**
 * Live mode, the pure parts: which paths a file event may name at all, and how a stream of
 * events becomes a few batches. No timers of its own and no I/O, so every rule is unit-tested
 * with a fake clock (`live-watch.ts` owns the watcher and the git calls).
 *
 * Bursts: `git checkout`, `npm install` or a formatter run touch thousands of files in a second.
 * Events are held back while they keep coming, then handed over as one batch. Past a size the
 * batch stops collecting names and is marked `overflow`, so memory stays bounded and the caller
 * asks git once for the whole tree instead of once per path.
 */

/** Folders whose events never pulse, in any directory (git repository or not). */
export const ALWAYS_IGNORED = new Set([".git", "node_modules"]);

/**
 * Folders whose events never pulse outside git. Inside a git repository `.gitignore` decides,
 * as it does for the scan, so a repository that commits its `build/` folder still sees it.
 * The same list as the scanner's plain-folder walk.
 */
export const PLAIN_IGNORED = new Set([
  ".git", "node_modules", "dist", "build", "out", "target", ".next", ".nuxt", ".venv", "venv",
  "__pycache__", ".cache", ".turbo", ".idea", ".vscode", "coverage", ".gradle", "Pods", ".bun",
]);

/**
 * The path an event names, relative to the watched root with `/` separators, or null when the
 * event must be dropped: a folder in `ignored` anywhere on the path, an empty name, or a name
 * that leaves the root.
 */
export function eventPath(name: string | null | undefined, ignored: ReadonlySet<string>): string | null {
  if (!name) return null;
  const rel = name.split("\\").join("/").replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!rel || rel.startsWith("/")) return null;
  for (const segment of rel.split("/")) {
    if (segment === "" || segment === "." || segment === "..") return null;
    if (ignored.has(segment)) return null;
  }
  return rel;
}

export interface CoalescerOptions {
  /** A batch is handed over once no event arrived for this long, in ms. */
  quietMs: number;
  /** ...but never later than this after its first event, while the batch is small. */
  maxWaitMs: number;
  /** A batch with more paths than this is a burst: it waits for `burstQuietMs` of quiet. */
  burstSize: number;
  burstQuietMs: number;
  /** A burst is handed over at the latest this long after its first event. */
  burstMaxMs: number;
  /** Past this many paths the batch stops collecting names and is marked `overflow`. */
  maxPaths: number;
}

export const COALESCE_DEFAULTS: CoalescerOptions = {
  quietMs: 150,
  maxWaitMs: 1000,
  burstSize: 256,
  burstQuietMs: 750,
  burstMaxMs: 8000,
  maxPaths: 4096,
};

export interface Batch {
  /** Paths named by the events, relative to the root; empty when `overflow` is set. */
  paths: string[];
  /** Too many paths, or an event without a name: the caller should look at the whole tree. */
  overflow: boolean;
  /** Raw events folded into this batch, ignored ones excluded. */
  events: number;
}

/**
 * Folds events into batches. The caller feeds it `add` and asks `due(now)` when its single
 * timer fires; `due` hands back the batch once it is ready, and `wakeAt` says when to ask next.
 */
export class Coalescer {
  private paths = new Set<string>();
  private overflow = false;
  private events = 0;
  private firstAt = -1;
  private lastAt = -1;
  private readonly options: CoalescerOptions;

  constructor(options: Partial<CoalescerOptions> = {}) {
    this.options = { ...COALESCE_DEFAULTS, ...options };
  }

  /** True while a batch is being collected. */
  get pending(): boolean {
    return this.firstAt >= 0;
  }

  /** Records an event for `rel`; `null` means "something changed, name unknown". */
  add(rel: string | null, now: number): void {
    if (this.firstAt < 0) this.firstAt = now;
    this.lastAt = now;
    this.events++;
    if (rel === null) {
      this.overflow = true;
      this.paths.clear();
      return;
    }
    if (this.overflow) return;
    this.paths.add(rel);
    if (this.paths.size > this.options.maxPaths) {
      this.overflow = true;
      this.paths.clear();
    }
  }

  private get bursting(): boolean {
    return this.overflow || this.paths.size > this.options.burstSize;
  }

  /** The time at which the batch in progress will be due, or -1 with nothing pending. */
  wakeAt(): number {
    if (this.firstAt < 0) return -1;
    const o = this.options;
    if (this.bursting) return Math.min(this.lastAt + o.burstQuietMs, this.firstAt + o.burstMaxMs);
    return Math.min(this.lastAt + o.quietMs, this.firstAt + o.maxWaitMs);
  }

  /** Hands over the batch if it is due at `now`, and starts a new one; null otherwise. */
  due(now: number): Batch | null {
    const at = this.wakeAt();
    if (at < 0 || now < at) return null;
    return this.flush();
  }

  /** Hands over whatever is pending, due or not (shutdown, tests). */
  flush(): Batch | null {
    if (this.firstAt < 0) return null;
    const batch: Batch = { paths: [...this.paths].sort(), overflow: this.overflow, events: this.events };
    this.paths = new Set();
    this.overflow = false;
    this.events = 0;
    this.firstAt = -1;
    this.lastAt = -1;
    return batch;
  }
}

/** A file's state as git reports it, for one batch. */
export interface Classified {
  /** Paths to pulse, newest decisions only; at most `cap`, the rest counted in `dropped`. */
  pulse: string[];
  /** Paths that would have pulsed but were over the cap. */
  dropped: number;
}

/**
 * Decides which paths of a batch pulse, using git's view as the truth:
 * - a path git lists as uncommitted (modified, added, deleted, untracked and not ignored) pulses;
 * - a path that was uncommitted before and is not any more (an edit undone) pulses too;
 * - everything else is dropped: ignored files, and files whose content matches the last commit
 *   (`git checkout` rewrites thousands of those, and none of them should light up).
 *
 * `known` is updated in place to the new set of uncommitted paths for the batch's paths.
 * Pulses past `cap` are counted, not returned. The watcher passes no cap here and keeps the most
 * recently modified instead (`newestFirst` in `live-watch.ts`).
 */
export function classify(paths: readonly string[], dirtyNow: ReadonlySet<string>, known: Set<string>, cap: number): Classified {
  const pulse: string[] = [];
  let dropped = 0;
  for (const rel of paths) {
    const isDirty = dirtyNow.has(rel);
    const wasDirty = known.has(rel);
    if (isDirty) known.add(rel);
    else known.delete(rel);
    if (!isDirty && !wasDirty) continue;
    if (pulse.length < cap) pulse.push(rel);
    else dropped++;
  }
  return { pulse, dropped };
}

/** A file's stat stamp, as the polling fallback compares it. */
export type Stamp = string;

/**
 * The polling fallback's diff of two `git status` reads: paths that became uncommitted, stopped
 * being uncommitted, or stayed uncommitted with a different stat stamp (edited again).
 */
export function diffStatus(before: ReadonlyMap<string, Stamp>, after: ReadonlyMap<string, Stamp>): string[] {
  const changed: string[] = [];
  for (const [rel, stamp] of after) if (before.get(rel) !== stamp) changed.push(rel);
  for (const rel of before.keys()) if (!after.has(rel)) changed.push(rel);
  return changed.sort();
}
