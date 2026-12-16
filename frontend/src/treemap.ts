import { FLAG_BINARY, type FileTuple } from "../../backend/src/types.ts";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TreeNode extends Rect {
  /** Display name; a collapsed chain of single-child directories reads `a/b/c`. */
  name: string;
  /** Path relative to the scanned root; empty for the root itself. */
  path: string;
  weight: number;
  depth: number;
  parent?: TreeNode;
  /** Present on directories. */
  children?: TreeNode[];
  /** Present on files. */
  file?: FileTuple;
  /** Height of the label strip drawn above a directory's children; 0 when hidden. */
  header: number;
  /**
   * How the children were last split into squarified rows: the index after each row, its
   * direction, and the aspect (w / h) of the box the rows were computed for. Carried over a refresh by `buildTree` when the
   * children are the same and their weights barely moved, so the map keeps its shape.
   */
  rows?: { ends: number[]; across: boolean[]; aspect: number };
}

/**
 * Dependency lockfiles: machine-written, often the largest file in a repo, and never where the work
 * is. On a fresh clone of honojs/hono, `pnpm-lock.yaml` took about an eighth of the map
 * (reviews/2026-12-15-new-user-pass.md, item 13). The same list as the hotspot filter in
 * `backend/src/insights.ts`.
 */
export const LOCKFILE = /(^|\/)(bun\.lockb?|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|composer\.lock|Gemfile\.lock)$/;

/** A lockfile is drawn as if it had at most this many lines (it still shows its real count on hover). */
export const LOCKFILE_MAX_WEIGHT = 200;

/**
 * Area a file takes on the map: its line count, with a small floor so empty and binary files stay
 * visible, and a cap for binaries and lockfiles so machine-made bulk does not crowd out the code.
 */
export function weightOf(file: FileTuple): number {
  if (file[6] & FLAG_BINARY) return Math.max(3, Math.min(60, file[2] / 2000));
  if (LOCKFILE.test(file[0])) return Math.max(3, Math.min(LOCKFILE_MAX_WEIGHT, file[1]));
  return Math.max(3, file[1]);
}

/**
 * Siblings whose weights differ by at most this share keep the order they had in the previous
 * tree. Without it, an edit that adds one line to a folder of nearly the same size as its
 * neighbor swaps them, and the whole map jumps while the user watches (live mode, a rescan).
 */
export const STICKY_ORDER_SHARE = 0.05;

/** Rows are reused while the box's aspect stays within this share of the one they were made for. */
export const ROWS_ASPECT_SLACK = 0.08;

/**
 * Builds the directory tree from flat file tuples, collapsing single-child directory chains.
 * Children are sorted by weight, heaviest first; with `previous` (the tree of the same folder
 * before a refresh), near-ties keep their previous order (see {@link STICKY_ORDER_SHARE}).
 */
export function buildTree(files: FileTuple[], previous?: TreeNode | null): TreeNode {
  const rank = new Map<string, number>();
  if (previous) {
    const walk = (node: TreeNode): void => {
      node.children?.forEach((child, index) => {
        rank.set(child.path, index);
        walk(child);
      });
    };
    walk(previous);
  }
  const before = new Map<string, TreeNode>();
  if (previous) {
    const index = (node: TreeNode): void => {
      if (!node.children) return;
      before.set(node.path, node);
      for (const child of node.children) index(child);
    };
    index(previous);
  }
  const byWeight = (a: TreeNode, b: TreeNode): number => b.weight - a.weight || (a.name < b.name ? -1 : 1);
  const order = (a: TreeNode, b: TreeNode): number => {
    const ra = rank.get(a.path);
    const rb = rank.get(b.path);
    if (ra !== undefined && rb !== undefined && Math.abs(a.weight - b.weight) <= STICKY_ORDER_SHARE * Math.max(a.weight, b.weight)) {
      return ra - rb;
    }
    return byWeight(a, b);
  };
  const blank = (name: string, path: string): TreeNode => ({ name, path, weight: 0, depth: 0, header: 0, x: 0, y: 0, w: 0, h: 0 });
  const root = blank("", "");
  root.children = [];
  const dirs = new Map<string, TreeNode>([["", root]]);

  const dirFor = (dirPath: string): TreeNode => {
    const known = dirs.get(dirPath);
    if (known) return known;
    const cut = dirPath.lastIndexOf("/");
    const parent = dirFor(cut < 0 ? "" : dirPath.slice(0, cut));
    const node = blank(dirPath.slice(cut + 1), dirPath);
    node.children = [];
    node.parent = parent;
    parent.children!.push(node);
    dirs.set(dirPath, node);
    return node;
  };

  for (const file of files) {
    const cut = file[0].lastIndexOf("/");
    const parent = dirFor(cut < 0 ? "" : file[0].slice(0, cut));
    const node = blank(file[0].slice(cut + 1), file[0]);
    node.file = file;
    node.weight = weightOf(file);
    node.parent = parent;
    parent.children!.push(node);
  }

  const finish = (node: TreeNode, depth: number): void => {
    node.depth = depth;
    let children = node.children;
    if (!children) return;
    // Collapse `a` -> `b` -> `c` into one `a/b/c` node when each has a single directory child.
    while (node !== root && children.length === 1 && children[0]!.children) {
      const only: TreeNode = children[0]!;
      node.name = `${node.name}/${only.name}`;
      node.path = only.path;
      children = only.children!;
      node.children = children;
      for (const child of children) child.parent = node;
    }
    let total = 0;
    for (const child of children) {
      finish(child, depth + 1);
      total += child.weight;
    }
    node.weight = total;
    children.sort(rank.size > 0 ? order : byWeight);
    // Same children in the same order, weights within the sticky share: keep last layout's rows.
    const old = before.get(node.path);
    if (old?.rows && old.children && old.children.length === children.length) {
      const same = children.every((child, i) => {
        const was = old.children![i]!;
        return was.path === child.path && Math.abs(was.weight - child.weight) <= STICKY_ORDER_SHARE * Math.max(was.weight, child.weight);
      });
      if (same) node.rows = old.rows;
    }
  };
  finish(root, 0);
  return root;
}

/** Finds the node for `path`, or the deepest directory that contains it. */
export function findNode(root: TreeNode, path: string): TreeNode {
  if (!path) return root;
  let node = root;
  for (;;) {
    const next = node.children?.find((c) => c.path === path || path.startsWith(`${c.path}/`));
    if (!next) return node;
    if (next.path === path) return next;
    node = next;
  }
}

/**
 * Squarified treemap (Bruls, Huizing, van Wijk): splits a rectangle into one tile per
 * weight, keeping tiles close to square. `weights` must be positive and sorted descending.
 */
export function squarify(
  weights: number[],
  x: number,
  y: number,
  w: number,
  h: number,
  rows?: { use?: { ends: number[]; across: boolean[] }; out?: { ends: number[]; across: boolean[] } },
): Rect[] {
  const hint = rows?.use;
  const use = hint && hint.ends.length > 0 && hint.ends.length === hint.across.length && hint.ends[hint.ends.length - 1] === weights.length ? hint : null;
  let row = 0;
  const n = weights.length;
  const rects: Rect[] = new Array(n);
  let total = 0;
  for (const weight of weights) total += weight;
  if (n === 0) return rects;
  if (total <= 0 || w <= 0 || h <= 0) {
    for (let i = 0; i < n; i++) rects[i] = { x, y, w: 0, h: 0 };
    return rects;
  }
  const scale = (w * h) / total;
  let rx = x;
  let ry = y;
  let rw = w;
  let rh = h;
  let i = 0;
  while (i < n) {
    const short = Math.min(rw, rh);
    const shortSq = short * short;
    let rowSum = 0;
    let rowMax = 0;
    let rowMin = Infinity;
    let best = Infinity;
    let j = i;
    if (use) {
      // Rows given (a refresh that barely changed anything): same breaks, so the same shape.
      const end = Math.max(i + 1, Math.min(n, use.ends[row] ?? n));
      for (; j < end; j++) rowSum += weights[j]! * scale;
    }
    while (!use && j < n) {
      const area = weights[j]! * scale;
      const sum = rowSum + area;
      const max = Math.max(rowMax, area);
      const min = Math.min(rowMin, area);
      const worst = Math.max((shortSq * max) / (sum * sum), (sum * sum) / (shortSq * min));
      if (j > i && worst > best) break;
      best = worst;
      rowSum = sum;
      rowMax = max;
      rowMin = min;
      j++;
    }
    // A row runs along the short side. With rows given, keep their direction too: a box that is
    // nearly square would otherwise flip between a column and a row on a one-line change.
    const column = use ? (use.across[row++] ?? rw >= rh) : rw >= rh;
    const side = column ? rh : rw;
    const thickness = side > 0 ? rowSum / side : 0;
    let offset = 0;
    for (let k = i; k < j; k++) {
      const length = thickness > 0 ? (weights[k]! * scale) / thickness : 0;
      rects[k] = column ? { x: rx, y: ry + offset, w: thickness, h: length } : { x: rx + offset, y: ry, w: length, h: thickness };
      offset += length;
    }
    if (column) {
      rx += thickness;
      rw -= thickness;
    } else {
      ry += thickness;
      rh -= thickness;
    }
    rows?.out?.ends.push(j);
    rows?.out?.across.push(column);
    i = j;
  }
  return rects;
}

export interface LayoutOptions {
  /** Height of a directory label strip. */
  header: number;
  /** Gap between a directory's border and its children. */
  pad: number;
}

/** Lays out `node` and everything below it inside the given rectangle. */
export function layoutTree(node: TreeNode, x: number, y: number, w: number, h: number, options: LayoutOptions, isRoot = true): void {
  node.x = x;
  node.y = y;
  node.w = w;
  node.h = h;
  node.header = 0;
  if (!node.children || node.children.length === 0) return;

  let ix = x;
  let iy = y;
  let iw = w;
  let ih = h;
  if (!isRoot) {
    const roomy = w > 46 && h > options.header + 16;
    node.header = roomy ? options.header : 0;
    const pad = w > 12 && h > 12 ? options.pad : 0;
    ix += pad;
    iy += pad + node.header;
    iw -= pad * 2;
    ih -= pad * 2 + node.header;
  }
  if (iw <= 0 || ih <= 0) {
    for (const child of node.children) layoutTree(child, ix, iy, 0, 0, options, false);
    return;
  }
  // Reuse the rows of the last layout while the box keeps about the same shape: a refresh, or
  // the legend gaining a row of chips (a few px). `aspect` stays the one the rows were computed
  // for, so many small resizes cannot drift far from a squarified layout.
  const aspect = iw / ih;
  const hint = node.rows && Math.abs(node.rows.aspect - aspect) <= ROWS_ASPECT_SLACK * node.rows.aspect ? node.rows : undefined;
  const out = { ends: [] as number[], across: [] as boolean[] };
  const rects = squarify(node.children.map((c) => c.weight), ix, iy, iw, ih, { use: hint, out });
  node.rows = { ...out, aspect: hint ? hint.aspect : aspect };
  node.children.forEach((child, index) => {
    const r = rects[index]!;
    layoutTree(child, r.x, r.y, r.w, r.h, options, false);
  });
}

/** Collects the file nodes under `node` in drawing order. */
export function leaves(node: TreeNode, out: TreeNode[] = []): TreeNode[] {
  if (node.file) out.push(node);
  else if (node.children) for (const child of node.children) leaves(child, out);
  return out;
}

/** Collects the directory nodes strictly below `node`. */
export function directories(node: TreeNode, out: TreeNode[] = [], isRoot = true): TreeNode[] {
  if (!node.children) return out;
  if (!isRoot) out.push(node);
  for (const child of node.children) directories(child, out, false);
  return out;
}
