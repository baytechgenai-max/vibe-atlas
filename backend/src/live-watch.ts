/**
 * Live mode: the map lights up from changes on disk, with no tool call from the agent, so it
 * works with any coding agent.
 *
 * Two ways to hear changes:
 * - `events` (macOS and Windows): one recursive `fs.watch` on the root. The OS reports changed
 *   names (FSEvents, ReadDirectoryChangesW); an idle tree costs nothing.
 * - `poll` (Linux, or when watching fails): `git status` on a timer that stretches with the
 *   repository's size. Recursive `fs.watch` on Linux opens one inotify watch per folder,
 *   `node_modules` included, which is exactly what a big repository cannot afford.
 *
 * Either way git decides what "changed" means (see `classify` in `live-coalesce.ts`): a file pulses
 * when git lists it as uncommitted, or when it stops being uncommitted. Ignored files, `.git` and
 * dependency folders never pulse, and a `git checkout` that rewrites clean files lights up
 * nothing. Outside git, names in dependency and build folders are dropped and every other file
 * that changed pulses. Bursts are held back and folded (`Coalescer`), and at most a few files
 * pulse at once (the store's cap).
 *
 * The watcher only reports; the store keeps the pulses, and the view reads them through the
 * same highlight polls and revisions as the agent's highlights.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { ALWAYS_IGNORED, Coalescer, PLAIN_IGNORED, classify, diffStatus, eventPath, type Batch, type CoalescerOptions, type Stamp } from "./live-coalesce.ts";
import { parseStatus } from "./scan-parse.ts";
import { git } from "./scanner.ts";
import { MAX_LIVE_PULSES } from "./store.ts";

export type LiveMode = "events" | "poll";

export interface LiveWatchOptions {
  /** Real path of the directory to watch. */
  root: string;
  /** Files that changed, as absolute paths, at most `cap` per call. */
  onChanges(paths: string[]): void;
  /** Something changed that cannot be named file by file (an overflowing burst). */
  onStale?(): void;
  /** `auto` (default) picks `events` on macOS and Windows and `poll` elsewhere. */
  mode?: LiveMode | "auto";
  /** Shortest gap between two polls in `poll` mode, in ms. */
  pollMs?: number;
  coalesce?: Partial<CoalescerOptions>;
  /** Most files reported per batch. */
  cap?: number;
  /** Diagnostics (a mode switch, a watcher error). */
  log?(text: string): void;
  now?(): number;
  platform?: NodeJS.Platform;
  /** The file-event source; a recursive `fs.watch` by default (tests feed events directly). */
  subscribe?: Subscribe;
}

/** A stream of changed names (relative to the root; null = unknown) until `close`. */
export type Subscribe = (root: string, onEvent: (name: string | null) => void, onError: (error: Error) => void) => Subscription;
export interface Subscription {
  close(): void;
}

/**
 * One recursive `fs.watch`. On macOS the first events after it starts can be lost while
 * FSEvents sets up (tens of ms); nothing needs them, since the first scan is newer anyway.
 */
export const watchTree: Subscribe = (root, onEvent, onError) => {
  const watcher = fs.watch(root, { recursive: true, persistent: false }, (_type, name) => {
    onEvent(typeof name === "string" ? name : name ? String(name) : null);
  });
  watcher.on("error", onError);
  return watcher;
};

export interface LiveStats {
  mode: LiveMode | "off";
  /** File events received, ignored ones excluded. */
  events: number;
  ignored: number;
  batches: number;
  gitCalls: number;
  pulses: number;
  /** Pulses over the per-batch cap. */
  dropped: number;
  /** Batches handled by asking git about the whole tree. */
  fullReads: number;
  /** Time spent handling the last batch, git included, in ms. */
  lastBatchMs: number;
}

export interface LiveWatch {
  readonly mode: LiveMode | "off";
  /** Why live mode is off, when it is. */
  readonly reason?: string;
  stats(): LiveStats;
  /** Handles whatever is pending now (tests and shutdown); resolves when it is done. */
  settle(): Promise<void>;
  stop(): void;
}

/** A batch naming more files than this asks git about the whole tree instead (one call, not N pathspecs). */
export const PATHSPEC_MAX = 256;
/** The poll gap is at least this many times the last `git status`, so polling stays under ~10% of a core. */
const POLL_COST_FACTOR = 10;
/** Most uncommitted files whose stat stamp the poll compares; past it only status changes count. */
const POLL_STAMP_MAX = 2000;

interface GitView {
  /** The root's path inside the repository, `sub/dir/` or empty. */
  prefix: string;
}

/** The root's place in a git repository, or null when it is not in one (or git is missing). */
async function gitView(root: string): Promise<GitView | null> {
  const out = await git(root, ["rev-parse", "--show-prefix"]);
  if (out === null) return null;
  return { prefix: out.trim() };
}

/** Uncommitted paths under the root, relative to it: all of them, or among `paths` only. */
async function readDirty(root: string, view: GitView, paths?: readonly string[]): Promise<Set<string> | null> {
  // `-uall` names each untracked file (not its folder); `--literal-pathspecs` keeps a file named
  // `*.ts` or `:x` from being read as a pattern. Porcelain paths are relative to the repository.
  const spec = paths ? ["--", ...paths] : ["--", "."];
  const out = await git(root, ["--literal-pathspecs", "status", "--porcelain", "-z", "--untracked-files=all", ...spec]);
  if (out === null) return null;
  const dirty = new Set<string>();
  for (const entry of parseStatus(out)) {
    if (!entry.startsWith(view.prefix)) continue;
    dirty.add(entry.slice(view.prefix.length));
  }
  return dirty;
}

function defaultMode(platform: NodeJS.Platform): LiveMode {
  return platform === "darwin" || platform === "win32" ? "events" : "poll";
}

/**
 * Starts watching `options.root`. Never throws: when nothing can watch the tree (no recursive
 * `fs.watch` outside git, say), the result has `mode: "off"` and a reason.
 */
export async function startLiveWatch(options: LiveWatchOptions): Promise<LiveWatch> {
  const { root } = options;
  const now = options.now ?? (() => Date.now());
  const cap = options.cap ?? MAX_LIVE_PULSES;
  const log = options.log ?? (() => {});
  const platform = options.platform ?? process.platform;
  const stats: LiveStats = { mode: "off", events: 0, ignored: 0, batches: 0, gitCalls: 0, pulses: 0, dropped: 0, fullReads: 0, lastBatchMs: 0 };
  let stopped = false;

  const view = await gitView(root);
  stats.gitCalls++;
  let mode: LiveMode = options.mode && options.mode !== "auto" ? options.mode : defaultMode(platform);
  if (!view && mode === "poll") {
    return off(stats, "live mode outside git needs a recursive file watcher (macOS or Windows)");
  }

  const report = (rels: string[], dropped: number) => {
    stats.pulses += rels.length;
    stats.dropped += dropped;
    if (rels.length > 0) options.onChanges(rels.map((rel) => path.join(root, ...rel.split("/"))));
  };

  // What git called uncommitted when we last asked, relative to the root.
  let known = new Set<string>();
  if (view) {
    known = (await readDirty(root, view)) ?? new Set();
    stats.gitCalls++;
  }

  // ---- poll mode ----------------------------------------------------------------------------
  if (mode === "poll") return startPoll();

  // ---- events mode --------------------------------------------------------------------------
  const coalescer = new Coalescer(options.coalesce);
  const ignored = view ? ALWAYS_IGNORED : PLAIN_IGNORED;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let working: Promise<void> | null = null;
  /** The polling watcher that took over after the file watcher failed. */
  let swap: LiveWatch | null = null;
  let swapping: Promise<LiveWatch> | null = null;
  let watcher: Subscription;
  try {
    watcher = (options.subscribe ?? watchTree)(
      root,
      (raw) => {
        if (stopped) return;
        const rel = eventPath(raw, ignored);
        if (raw && rel === null) {
          stats.ignored++;
          return;
        }
        stats.events++;
        coalescer.add(rel, now());
        arm();
      },
      (error) => {
        // Too many watched folders, a removed root: fall back to polling when git can stand in.
        log(`live mode: file watcher failed (${error.message}).`);
        watcher.close();
        clearTimeout(timer);
        if (view && !stopped) {
          swapping = startPoll().then((poll) => (swap = poll));
        } else {
          stats.mode = "off";
        }
      },
    );
  } catch (error) {
    if (!view) return off(stats, `cannot watch ${root}: ${(error as Error).message}`);
    log(`live mode: recursive watch unavailable (${(error as Error).message}); polling git status instead.`);
    return startPoll();
  }
  stats.mode = "events";

  function arm(): void {
    if (timer || working) return; // a running batch re-arms when it finishes
    const at = coalescer.wakeAt();
    if (at < 0) return;
    timer = setTimeout(fire, Math.max(0, at - now()));
    timer.unref?.();
  }

  function fire(): void {
    timer = undefined;
    const batch = coalescer.due(now());
    if (!batch) return arm();
    run(batch);
  }

  function run(batch: Batch): void {
    working = handle(batch)
      .catch((error: unknown) => log(`live mode: ${(error as Error).message}`))
      .finally(() => {
        working = null;
        if (!stopped) arm();
      });
  }

  async function handle(batch: Batch): Promise<void> {
    const started = now();
    stats.batches++;
    if (!view) {
      if (batch.overflow) options.onStale?.();
      const pulse: string[] = [];
      let dropped = 0;
      for (const rel of batch.paths) {
        // A file that exists, or one that was just removed; folders do not pulse.
        const stat = await fsp.lstat(path.join(root, rel)).catch(() => null);
        if (stat && !stat.isFile()) continue;
        if (pulse.length < cap) pulse.push(rel);
        else dropped++;
      }
      report(pulse, dropped);
    } else if (batch.overflow || batch.paths.length > PATHSPEC_MAX) {
      const dirty = await readDirty(root, view);
      stats.gitCalls++;
      stats.fullReads++;
      if (dirty) {
        // Names unknown (overflow): what changed is what moved in or out of git's list.
        const paths = batch.overflow ? [...new Set([...dirty, ...known])].filter((rel) => dirty.has(rel) !== known.has(rel)).sort() : batch.paths;
        const result = classify(paths, dirty, new Set(known), cap);
        known = dirty;
        report(result.pulse, result.dropped);
      }
      if (batch.overflow) options.onStale?.();
    } else {
      const dirty = await readDirty(root, view, batch.paths);
      stats.gitCalls++;
      if (dirty) {
        const result = classify(batch.paths, dirty, known, cap);
        report(result.pulse, result.dropped);
      }
    }
    stats.lastBatchMs = now() - started;
  }

  return {
    get mode() {
      return swap ? swap.mode : stats.mode;
    },
    stats: () => (swap ? swap.stats() : { ...stats }),
    async settle() {
      if (swapping) return (await swapping).settle();
      if (working) await working;
      clearTimeout(timer);
      timer = undefined;
      const batch = coalescer.flush();
      if (batch) {
        run(batch);
        await working;
      }
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      watcher.close();
      void swapping?.then((poll) => poll.stop());
    },
  };

  // ---- poll mode, also the fallback ---------------------------------------------------------
  async function startPoll(): Promise<LiveWatch> {
    mode = "poll";
    stats.mode = "poll";
    const gitRoot = view!;
    const pollMs = options.pollMs ?? 1500;
    let before: Map<string, Stamp> = await stamped(known);
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<void> | null = null;

    async function stamped(dirty: Set<string>): Promise<Map<string, Stamp>> {
      const out = new Map<string, Stamp>();
      let n = 0;
      for (const rel of dirty) {
        let stamp = "";
        if (n++ < POLL_STAMP_MAX) {
          const stat = await fsp.lstat(path.join(root, rel)).catch(() => null);
          stamp = stat ? `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` : "gone";
        }
        out.set(rel, stamp);
      }
      return out;
    }

    async function tick(): Promise<void> {
      const started = now();
      stats.batches++;
      const dirty = await readDirty(root, gitRoot);
      stats.gitCalls++;
      stats.fullReads++;
      if (dirty) {
        const after = await stamped(dirty);
        const changed = diffStatus(before, after);
        before = after;
        known = dirty;
        report(changed.slice(0, cap), Math.max(0, changed.length - cap));
      }
      stats.lastBatchMs = now() - started;
    }

    function schedule(): void {
      if (stopped) return;
      pollTimer = setTimeout(() => {
        running = tick()
          .catch((error: unknown) => log(`live mode: ${(error as Error).message}`))
          .finally(() => {
            running = null;
            schedule();
          });
      }, Math.max(pollMs, stats.lastBatchMs * POLL_COST_FACTOR));
      pollTimer.unref?.();
    }
    schedule();

    return {
      get mode() {
        return stats.mode;
      },
      stats: () => ({ ...stats }),
      async settle() {
        if (running) await running;
        clearTimeout(pollTimer);
        running = tick();
        await running;
        running = null;
        schedule();
      },
      stop() {
        stopped = true;
        clearTimeout(pollTimer);
      },
    };
  }
}

/** A watcher that watches nothing, with the reason why. */
export function liveOff(reason: string): LiveWatch {
  return off({ mode: "off", events: 0, ignored: 0, batches: 0, gitCalls: 0, pulses: 0, dropped: 0, fullReads: 0, lastBatchMs: 0 }, reason);
}

function off(stats: LiveStats, reason: string): LiveWatch {
  stats.mode = "off";
  return {
    mode: "off",
    reason,
    stats: () => ({ ...stats }),
    settle: async () => {},
    stop() {},
  };
}
