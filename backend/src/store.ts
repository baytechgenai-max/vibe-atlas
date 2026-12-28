import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { filesRevision } from "./revision.ts";
import { isDenied, looksBinary, permissionError, scanRepo, type ScanOptions } from "./scanner.ts";
import type { AtlasSnapshot, Highlight, SessionTimeline } from "./types.ts";

export interface StoreOptions {
  /** Allow scanning directories outside the workspace root. Off by default. */
  allowAnyPath?: boolean;
  /** How long a scan is reused before the tree is scanned again. */
  cacheMs?: number;
  scan?: ScanOptions;
}

export interface HighlightInput {
  path: string;
  kind?: Highlight["kind"];
  note?: string;
}

/** A snapshot with the revisions change detection compares (see `revision.ts`). */
export interface RevisedSnapshot {
  snapshot: AtlasSnapshot;
  /** Content hash of the scan; equal for two scans that found the same tree. */
  filesRev: string;
  /** Revision of the highlights the snapshot carries. */
  highlightsRev: string;
}

export interface FilePreview {
  file: string;
  lines: string[];
  /** True when the file continues past the returned lines. */
  truncated: boolean;
  binary: boolean;
  bytes: number;
}

const MAX_HIGHLIGHTS = 200;
/** Live-mode pulses kept at once, across the workspace; the oldest go first. */
export const MAX_LIVE_PULSES = 24;
/** A live pulse is dropped from the list this long after its file last changed, in ms. */
export const LIVE_TTL_MS = 20_000;
/** A tool name from the Claude Code hook applies to a change this close to it, in ms. */
const TOOL_NOTE_MS = 5_000;
/** Tool names the hook may report; anything else is shown as a plain change. */
const TOOL_NAMES = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
/** Read and search tools the hook may report; each lights the files it read as `reading`. */
export const READ_TOOLS: ReadonlySet<string> = new Set(["Read", "NotebookRead", "Grep", "Glob", "LS"]);
/** Reads the hook reported, kept at once across the workspace; the oldest go first. */
export const MAX_READ_PULSES = 24;
/** A read is dropped from the list this long after it was reported, in ms (the view fades it sooner). */
export const READ_TTL_MS = 10_000;
const PREVIEW_BYTES = 64 * 1024;
/**
 * Directories whose scans stay cached. A scan of a 4,000-file map holds about 2.7 MB, and an
 * agent that maps one subfolder after another used to keep every one of them for the life of
 * the server.
 */
export const MAX_CACHED_SCANS = 8;

/** True when `child` is `parent` or lies inside it. Both must be absolute, resolved paths. */
export function isInside(parent: string, child: string, p: path.PlatformPath = path): boolean {
  const rel = p.relative(parent, child);
  // Compare the first segment, not a prefix: `..cache/x` is a child named "..cache".
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
}

/**
 * A UNC or device path (`\\server\share`, `//server/share`, `\\?\C:\`) on Windows. Resolving one
 * with `realpath` or `stat` contacts that server, and Windows sends the user's NTLM credentials
 * along, before any containment check can run. Such input is refused up front unless it lies
 * lexically inside the root. POSIX collapses a leading `//`, so this is Windows only.
 */
export function isUncPath(input: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32" && /^[\\/]{2}/.test(input);
}

/**
 * The spelling of `rel` that the scan saw, when it differs only in letter case and exactly one
 * scanned file matches. On case-insensitive file systems (macOS and Windows defaults) an agent may
 * write `SRC/App.ts` for `src/App.ts`; without this the highlight never lands on a tile.
 */
export function canonicalCase(rel: string, files: Iterable<string>): string {
  const lower = rel.toLowerCase();
  let match: string | undefined;
  for (const file of files) {
    if (file === rel) return rel;
    if (file.toLowerCase() !== lower) continue;
    if (match !== undefined) return rel; // ambiguous on a case-sensitive file system
    match = file;
  }
  return match ?? rel;
}

/**
 * Owns everything that outlives a single tool call: the workspace root that bounds
 * file access, cached scans, and the highlights the agent has placed on the map.
 */
/** The shape of a {@link AtlasStore.refOf} handle. */
const HANDLE = /^@[0-9a-f]{12}$/;

async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await fs.stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

export class AtlasStore {
  private readonly cache = new Map<string, { at: number; snapshot: AtlasSnapshot; filesRev: string }>();
  private readonly highlights = new Map<string, Highlight[]>();
  private readonly inflight = new Map<string, Promise<AtlasSnapshot>>();
  /** Per-process prefix and store-wide counter behind every highlight revision. */
  private readonly epoch = randomBytes(4).toString("hex");
  private highlightCounter = 0;
  private readonly highlightRevs = new Map<string, number>();
  /** Live-mode pulses by absolute path, oldest first: when the file changed and which tool did it. */
  private readonly live = new Map<string, { at: number; note?: string }>();
  /** Tool names the hook reported for files that have not pulsed yet, by absolute path. */
  private readonly toolNotes = new Map<string, { tool: string; at: number }>();
  /** Files and folders the hook reported as read, by absolute path, oldest first: when, and by which tool. */
  private readonly reads = new Map<string, { at: number; tool: string }>();
  /** Every directory a revision was handed out for; a live change bumps the ones it lies in. */
  private readonly roots = new Set<string>();
  /** Long polls waiting for a directory's highlights to change. */
  private readonly waiters = new Map<string, Set<() => void>>();
  /** `recap --open`: the session's replay timeline for the workspace root, set once before serving. */
  private timeline: SessionTimeline | null = null;
  /** Opaque handles for mapped folders outside the workspace root (`--allow-any-path`), both ways. */
  private readonly handles = new Map<string, string>();
  private readonly handleOf = new Map<string, string>();

  private constructor(
    /** Real path of the workspace root. */
    readonly base: string,
    private readonly options: StoreOptions,
  ) {}

  static async create(base: string, options: StoreOptions = {}): Promise<AtlasStore> {
    let real: string;
    try {
      real = await fs.realpath(path.resolve(base));
    } catch (error) {
      if (isDenied(error)) throw permissionError(path.resolve(base));
      // Raw ENOENT from realpath read like a crash; say what to fix instead.
      throw new Error(`Directory not found: ${path.resolve(base)}. Check the path; a relative one starts from the current directory.`);
    }
    const stat = await fs.stat(real);
    if (!stat.isDirectory()) throw new Error(`Workspace root is not a directory: ${real}`);
    return new AtlasStore(real, options);
  }

  /**
   * Resolves a directory the caller asked for to a real path and checks that it is
   * allowed. Relative paths resolve against the workspace root; symlinks are followed
   * before the containment check so a link cannot point the scan elsewhere.
   */
  async resolveDir(input?: string): Promise<string> {
    if (!input || input === ".") return this.base;
    // A handle from `refOf`: the folder was resolved (and allowed) when it was handed out.
    const handled = this.handles.get(input);
    if (handled) return handled;
    if (HANDLE.test(input) && !(await isDirectory(path.resolve(this.base, input)))) {
      throw new Error("This map's folder is no longer known to the server (it was restarted). Show the atlas again.");
    }
    if (isUncPath(input) && !this.options.allowAnyPath && !isInside(this.base, path.resolve(this.base, input))) {
      throw new Error(`"${input}" is outside the workspace root (${this.base}).`);
    }
    let real: string;
    try {
      real = await fs.realpath(path.resolve(this.base, input));
    } catch (error) {
      if (isDenied(error)) throw permissionError(path.resolve(this.base, input));
      // Relative paths resolve against the workspace root; say where we looked.
      throw new Error(`Directory not found: ${input} (looked for ${path.resolve(this.base, input)}). Check the path, or pass one relative to ${this.base}.`);
    }
    if (!this.options.allowAnyPath && !isInside(this.base, real)) {
      throw new Error(
        `"${input}" is outside the workspace root (${this.base}). ` +
          "Start vibe-atlas with --root pointing at that directory, or with --allow-any-path.",
      );
    }
    const stat = await fs.stat(real);
    if (!stat.isDirectory()) throw new Error(`Not a directory: ${input}`);
    return real;
  }

  /**
   * How a view names a mapped folder in its own tool calls, so no absolute path travels in their
   * arguments (some hosts show those arguments in a consent dialog): the path relative to the
   * workspace root with `/` (`.` for the root itself), or, for a folder outside it, an opaque
   * handle (`@` and 12 hex digits) that {@link resolveDir} maps back. `root` must come from
   * `resolveDir`.
   */
  refOf(root: string): string {
    const rel = path.relative(this.base, root);
    if (rel === "") return ".";
    if (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`)) return rel.split(path.sep).join("/");
    let handle = this.handleOf.get(root);
    if (!handle) {
      handle = `@${randomBytes(6).toString("hex")}`;
      this.handleOf.set(root, handle);
      this.handles.set(handle, root);
    }
    return handle;
  }

  /** Returns a snapshot of `root`, reusing a recent scan unless `force` is set. */
  async snapshot(root: string, force = false): Promise<AtlasSnapshot> {
    return (await this.revisedSnapshot(root, force)).snapshot;
  }

  /** {@link snapshot} plus its revisions, read together so they always describe the same data. */
  async revisedSnapshot(root: string, force = false): Promise<RevisedSnapshot> {
    const ttl = this.options.cacheMs ?? 4000;
    let entry = this.cache.get(root);
    if (force || !entry || Date.now() - entry.at >= ttl) {
      let pending = this.inflight.get(root);
      if (!pending) {
        pending = scanRepo(root, this.options.scan).finally(() => this.inflight.delete(root));
        this.inflight.set(root, pending);
      }
      const scanned = await pending;
      // Concurrent callers share one scan; hash it once.
      entry = this.cache.get(root);
      if (entry?.snapshot !== scanned) {
        entry = { at: Date.now(), snapshot: scanned, filesRev: filesRevision(scanned) };
      }
    }
    // Most recently used last; the oldest scans are dropped past the cap (a dropped directory is
    // scanned again when asked for, with the same revision; its highlights are kept).
    this.cache.delete(root);
    this.cache.set(root, entry);
    for (const oldest of this.cache.keys()) {
      if (this.cache.size <= MAX_CACHED_SCANS) break;
      this.cache.delete(oldest);
    }
    const { highlights, rev } = this.revisedHighlights(root);
    return { snapshot: { ...entry.snapshot, highlights }, filesRev: entry.filesRev, highlightsRev: rev };
  }

  /** The highlights of `root` and their revision, which changes whenever they do. */
  revisedHighlights(root: string, now = Date.now()): { highlights: Highlight[]; rev: string } {
    this.roots.add(root);
    this.pruneLive(now);
    const agent = this.getHighlights(root);
    const pulses = this.livePulses(root);
    let highlights = agent;
    if (pulses.length > 0) {
      // One entry per path, the newer one winning, ordered oldest first like the agent's list.
      const byPath = new Map<string, Highlight>();
      for (const h of [...agent, ...pulses].sort((a, b) => a.at - b.at)) {
        byPath.delete(h.path);
        byPath.set(h.path, h);
      }
      highlights = [...byPath.values()];
    }
    return { highlights, rev: `${this.epoch}-${this.highlightRevs.get(root) ?? 0}` };
  }

  /** The live pulses and the hook's reads under `root`, as view highlights relative to it. */
  private livePulses(root: string): Highlight[] {
    const out: Highlight[] = [];
    const rel = (abs: string) => path.relative(root, abs).split(path.sep).join("/");
    for (const [abs, pulse] of this.live) {
      if (!isInside(root, abs) || abs === root) continue;
      out.push({ path: rel(abs), kind: "changed", note: pulse.note, at: pulse.at });
    }
    for (const [abs, read] of this.reads) {
      if (!isInside(root, abs) || abs === root) continue;
      out.push({ path: rel(abs), kind: "reading", note: read.tool, at: read.at, live: true });
    }
    return out;
  }

  /** Bumps the highlight revision of every known directory holding one of `paths`, and wakes its long polls. */
  private touchRoots(paths: Iterable<string>): void {
    const list = [...paths];
    for (const root of this.roots) {
      if (!list.some((abs) => isInside(root, abs) && abs !== root)) continue;
      this.highlightRevs.set(root, ++this.highlightCounter);
      this.wake(root);
    }
  }

  private wake(root: string): void {
    const waiting = this.waiters.get(root);
    if (!waiting) return;
    this.waiters.delete(root);
    for (const resolve of waiting) resolve();
  }

  /** Drops live pulses older than {@link LIVE_TTL_MS} and reads older than {@link READ_TTL_MS}; their directories get a new revision. */
  private pruneLive(now: number): void {
    const expired: string[] = [];
    for (const [abs, pulse] of this.live) if (now - pulse.at >= LIVE_TTL_MS) expired.push(abs);
    for (const abs of expired) this.live.delete(abs);
    for (const [abs, note] of this.toolNotes) if (now - note.at >= TOOL_NOTE_MS) this.toolNotes.delete(abs);
    for (const [abs, read] of this.reads) {
      if (now - read.at < READ_TTL_MS) continue;
      this.reads.delete(abs);
      expired.push(abs);
    }
    if (expired.length > 0) this.touchRoots(expired);
  }

  /**
   * Live mode: files changed on disk (absolute paths). Each pulses on the map for a while; at
   * most {@link MAX_LIVE_PULSES} at once, the newest kept. Cached scans of the directories they
   * lie in are marked stale, so the next map read sees new files and line counts.
   */
  addLiveChanges(paths: readonly string[], now = Date.now()): void {
    if (paths.length === 0) return;
    for (const abs of paths) {
      const tool = this.toolNotes.get(abs);
      const note = tool && now - tool.at < TOOL_NOTE_MS ? tool.tool : undefined;
      this.toolNotes.delete(abs);
      this.live.delete(abs); // re-insert: the newest pulse sorts last
      this.live.set(abs, { at: now, note });
    }
    for (const abs of this.live.keys()) {
      if (this.live.size <= MAX_LIVE_PULSES) break;
      this.live.delete(abs);
    }
    for (const [root, entry] of this.cache) {
      if (paths.some((abs) => isInside(root, abs))) entry.at = 0;
    }
    this.touchRoots(paths);
  }

  /** Marks every cached scan stale (live mode saw a change it could not name file by file). */
  invalidate(): void {
    for (const entry of this.cache.values()) entry.at = 0;
  }

  /**
   * The Claude Code hook named the tool call that wrote `file` (absolute). The hook may run before
   * or after the watcher sees the change, so the name is attached to a pulse that already exists,
   * or kept briefly for the pulse to come.
   */
  noteTool(file: string, tool: string, now = Date.now()): void {
    if (!TOOL_NAMES.has(tool)) return;
    const pulse = this.live.get(file);
    if (pulse && now - pulse.at < TOOL_NOTE_MS) {
      if (pulse.note === tool) return;
      pulse.note = tool;
      this.touchRoots([file]);
      return;
    }
    this.toolNotes.delete(file);
    this.toolNotes.set(file, { tool, at: now });
    for (const key of this.toolNotes.keys()) {
      if (this.toolNotes.size <= MAX_LIVE_PULSES * 4) break;
      this.toolNotes.delete(key);
    }
  }

  /**
   * The Claude Code hook reported that a read or search tool (`READ_TOOLS`) touched these files
   * or folders (absolute, real paths inside the root). Each lights up as `reading`, named after
   * the tool, until {@link READ_TTL_MS}; at most {@link MAX_READ_PULSES} at once, the newest kept.
   * View-only, like live pulses: never in tool replies.
   */
  noteRead(paths: readonly string[], tool: string, now = Date.now()): void {
    if (!READ_TOOLS.has(tool) || paths.length === 0) return;
    for (const abs of paths) {
      this.reads.delete(abs); // re-insert: the newest read sorts last
      this.reads.set(abs, { at: now, tool });
    }
    for (const abs of this.reads.keys()) {
      if (this.reads.size <= MAX_READ_PULSES) break;
      this.reads.delete(abs);
    }
    this.touchRoots(paths);
  }

  /**
   * Resolves once the highlights of `root` no longer have revision `rev`, or after `ms`, or when
   * `signal` aborts: the companion holds a poll open with it, so a change reaches the tab at once.
   */
  waitForHighlights(root: string, rev: string, ms: number, signal?: AbortSignal): Promise<void> {
    if (this.revisedHighlights(root).rev !== rev || ms <= 0 || signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      let waiting = this.waiters.get(root);
      if (!waiting) this.waiters.set(root, (waiting = new Set()));
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        this.waiters.get(root)?.delete(done);
        resolve();
      };
      // Not unref'd: bun on Windows never fired an unref'd timer that only a held poll was waiting
      // on (CI hung in `waitForHighlights gives up after its time`). Shutdown aborts every hold
      // (`closeAllConnections` closes the request), which clears the timer.
      const timer = setTimeout(done, ms);
      signal?.addEventListener("abort", done, { once: true });
      waiting.add(done);
    });
  }

  getHighlights(root: string): Highlight[] {
    return this.highlights.get(root) ?? [];
  }

  /**
   * Adds highlights for `root`. Paths are stored relative to `root`; a path outside
   * it is rejected. A later highlight for the same path replaces the earlier one. `known`
   * (the scanned paths) lets a path that differs only in letter case take the scan's spelling.
   */
  setHighlights(root: string, items: HighlightInput[], replace = false, known?: readonly string[]): Highlight[] {
    const byPath = new Map<string, Highlight>();
    if (!replace) for (const h of this.getHighlights(root)) byPath.set(h.path, h);
    const now = Date.now();
    for (const item of items) {
      const absolute = path.resolve(root, item.path);
      if (!isInside(root, absolute) || absolute === root) {
        throw new Error(`Cannot highlight "${item.path}": it is outside ${root}.`);
      }
      const given = path.relative(root, absolute).split(path.sep).join("/");
      const rel = known ? canonicalCase(given, known) : given;
      byPath.delete(rel); // re-insert so the newest highlight sorts last
      byPath.set(rel, { path: rel, kind: item.kind ?? "editing", note: item.note?.slice(0, 280) || undefined, at: now });
    }
    const next = [...byPath.values()].slice(-MAX_HIGHLIGHTS);
    this.highlights.set(root, next);
    this.roots.add(root);
    this.highlightRevs.set(root, ++this.highlightCounter);
    this.wake(root);
    return next;
  }

  /** Sets the replay timeline the map of the workspace root shows under it (`recap --open`). */
  setReplay(timeline: SessionTimeline | null): void {
    this.timeline = timeline;
  }

  /** The replay timeline for `root`: only the workspace root has one. */
  replay(root: string): SessionTimeline | null {
    return root === this.base ? this.timeline : null;
  }

  clearHighlights(root: string): void {
    this.highlights.delete(root);
    this.roots.add(root);
    this.highlightRevs.set(root, ++this.highlightCounter);
    this.wake(root);
  }

  /** Reads the first lines of a file inside `root` for the UI's detail panel. */
  async preview(root: string, file: string, maxLines = 80): Promise<FilePreview> {
    const denied = () => new Error(`Permission denied: cannot read ${file}. Check the file's permissions.`);
    const requested = path.resolve(root, file);
    if (isUncPath(file) && !isInside(root, requested)) throw new Error(`"${file}" is outside the scanned directory.`);
    let real: string;
    try {
      real = await fs.realpath(requested);
    } catch (error) {
      if (isDenied(error)) throw denied();
      throw new Error(`File not found: ${file}`);
    }
    const realRoot = await fs.realpath(root);
    if (!isInside(realRoot, real) || real === realRoot) {
      throw new Error(`"${file}" is outside the scanned directory.`);
    }
    if (!this.options.allowAnyPath && !isInside(this.base, real)) {
      throw new Error(`"${file}" is outside the workspace root.`);
    }
    const stat = await fs.stat(real).catch((error: unknown) => {
      if (isDenied(error)) throw denied();
      throw new Error(`File not found: ${file}`);
    });
    if (!stat.isFile()) throw new Error(`Not a file: ${file}`);

    let handle;
    try {
      handle = await fs.open(real, "r");
    } catch (error) {
      if (isDenied(error)) throw denied();
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error(`File not found: ${file}`);
      throw error;
    }
    try {
      const buffer = Buffer.alloc(Math.min(PREVIEW_BYTES, stat.size));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const chunk = buffer.subarray(0, bytesRead);
      if (looksBinary(chunk)) return { file, lines: [], truncated: false, binary: true, bytes: stat.size };
      const all = chunk.toString("utf8").split("\n");
      const cutByBytes = stat.size > bytesRead;
      if (cutByBytes) all.pop(); // the last line may be cut mid-way
      const lines = all.slice(0, maxLines).map((l) => (l.length > 400 ? `${l.slice(0, 400)}…` : l));
      return { file, lines, truncated: cutByBytes || all.length > maxLines, binary: false, bytes: stat.size };
    } finally {
      await handle.close();
    }
  }
}
