import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { filesRevision } from "./revision.ts";
import { isDenied, looksBinary, permissionError, scanRepo, type ScanOptions } from "./scanner.ts";
import type { AtlasSnapshot, Highlight } from "./types.ts";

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
export class AtlasStore {
  private readonly cache = new Map<string, { at: number; snapshot: AtlasSnapshot; filesRev: string }>();
  private readonly highlights = new Map<string, Highlight[]>();
  private readonly inflight = new Map<string, Promise<AtlasSnapshot>>();
  /** Per-process prefix and store-wide counter behind every highlight revision. */
  private readonly epoch = randomBytes(4).toString("hex");
  private highlightCounter = 0;
  private readonly highlightRevs = new Map<string, number>();

  private constructor(
    /** Real path of the workspace root. */
    readonly base: string,
    private readonly options: StoreOptions,
  ) {}

  static async create(base: string, options: StoreOptions = {}): Promise<AtlasStore> {
    const real = await fs.realpath(path.resolve(base));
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
  revisedHighlights(root: string): { highlights: Highlight[]; rev: string } {
    return { highlights: this.getHighlights(root), rev: `${this.epoch}-${this.highlightRevs.get(root) ?? 0}` };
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
    this.highlightRevs.set(root, ++this.highlightCounter);
    return next;
  }

  clearHighlights(root: string): void {
    this.highlights.delete(root);
    this.highlightRevs.set(root, ++this.highlightCounter);
  }

  /** Reads the first lines of a file inside `root` for the UI's detail panel. */
  async preview(root: string, file: string, maxLines = 80): Promise<FilePreview> {
    const requested = path.resolve(root, file);
    if (isUncPath(file) && !isInside(root, requested)) throw new Error(`"${file}" is outside the scanned directory.`);
    let real: string;
    try {
      real = await fs.realpath(requested);
    } catch {
      throw new Error(`File not found: ${file}`);
    }
    const realRoot = await fs.realpath(root);
    if (!isInside(realRoot, real) || real === realRoot) {
      throw new Error(`"${file}" is outside the scanned directory.`);
    }
    if (!this.options.allowAnyPath && !isInside(this.base, real)) {
      throw new Error(`"${file}" is outside the workspace root.`);
    }
    const stat = await fs.stat(real);
    if (!stat.isFile()) throw new Error(`Not a file: ${file}`);

    const handle = await fs.open(real, "r");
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
