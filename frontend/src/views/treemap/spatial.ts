/**
 * Spatial arrow-key navigation over the treemap's pointable rectangles. Pure geometry: no DOM,
 * no canvas. The targets are directory header bands, every file that is not a micro tile, and
 * one "small files" cluster per headerless directory whose files are all too small to aim at
 * (the box around those tiles; Enter opens the folder, exactly what a click on them does).
 * An arrow picks the nearest target in the pressed direction, ranked by
 * `gap + 2 × orthogonal offset − shared-edge bonus`.
 */
import type { Rect, TreeNode } from "../../treemap.ts";
import type { Hit } from "../../core/view.ts";
import { microCluster, isDrawable } from "./micro.ts";

export type Direction = "left" | "right" | "up" | "down";

export interface NavTarget extends Rect {
  hit: Hit;
  /** For directory headers: the whole directory, so ArrowDown can enter its first child. */
  area?: Rect;
}

export interface NavLayout {
  root: TreeNode;
  dirs: readonly TreeNode[];
  files: readonly TreeNode[];
  header: number;
  pad: number;
}

/** Edges this close count as touching; squarify output is floating point. */
const EPSILON = 1;
/** Gap up to which two targets share an edge (covers padding and the header band). */
const ADJACENT = 6;

/** Stable identity of a target: a cluster and its folder's header share a path, not a key. */
export function targetKey(hit: Hit): string {
  return `${hit.micro ? "~" : ""}${hit.kind}:${hit.path}`;
}

function overlaps(a: Rect, b: Rect): boolean {
  return (
    Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > EPSILON &&
    Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > EPSILON
  );
}

/**
 * Micro files grouped by the folder they resolve to, for folders without a header band (a
 * folder with a header is reached through it). The target is the bounding box of those tiles,
 * unless the box would cover another target (a readable sibling between small ones): then it is
 * the largest small tile alone, so no target ever hides inside another.
 */
function microClusters(layout: NavLayout, others: readonly NavTarget[]): NavTarget[] {
  const groups = new Map<TreeNode, TreeNode[]>();
  for (const file of layout.files) {
    if (!isDrawable(file)) continue;
    const dir = microCluster(file, layout.root);
    if (!dir || dir.header) continue;
    const group = groups.get(dir);
    if (group) group.push(file);
    else groups.set(dir, [file]);
  }
  const clusters: NavTarget[] = [];
  for (const [dir, tiles] of groups) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const tile of tiles) {
      x0 = Math.min(x0, tile.x);
      y0 = Math.min(y0, tile.y);
      x1 = Math.max(x1, tile.x + tile.w);
      y1 = Math.max(y1, tile.y + tile.h);
    }
    let box: Rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    if (others.some((other) => overlaps(other, box))) {
      box = tiles.reduce((best, tile) => (tile.w * tile.h > best.w * best.h ? tile : best));
    }
    clusters.push({ hit: { path: dir.path, kind: "dir", micro: true }, x: box.x, y: box.y, w: box.w, h: box.h });
  }
  return clusters;
}

/** Pointable targets in reading order (top to bottom, then left to right). */
export function navTargets(layout: NavLayout): NavTarget[] {
  const targets: NavTarget[] = [];
  for (const dir of layout.dirs) {
    if (!dir.header) continue;
    targets.push({
      hit: { path: dir.path, kind: "dir" },
      x: dir.x,
      y: dir.y,
      w: dir.w,
      h: layout.pad + layout.header,
      area: { x: dir.x, y: dir.y, w: dir.w, h: dir.h },
    });
  }
  for (const file of layout.files) {
    if (!isDrawable(file) || microCluster(file, layout.root)) continue;
    targets.push({ hit: { path: file.path, kind: "file" }, x: file.x, y: file.y, w: file.w, h: file.h });
  }
  targets.push(...microClusters(layout, targets));
  targets.sort((a, b) => a.y - b.y || a.x - b.x);
  return targets;
}

function inside(rect: Rect, area: Rect): boolean {
  return (
    rect.x >= area.x - EPSILON &&
    rect.y >= area.y - EPSILON &&
    rect.x + rect.w <= area.x + area.w + EPSILON &&
    rect.y + rect.h <= area.y + area.h + EPSILON
  );
}

/** Distance from `point` to the interval [start, end]; 0 when inside. */
function offset(point: number, start: number, end: number): number {
  return point < start ? start - point : point > end ? point - end : 0;
}

/** Index of the target reached from `from` by an arrow, or -1 at the edge of the map. */
export function neighbor(targets: readonly NavTarget[], from: number, direction: Direction): number {
  const a = targets[from];
  if (!a) return -1;

  // ArrowDown on a header enters the directory: its first target in reading order.
  if (direction === "down" && a.area) {
    for (let i = 0; i < targets.length; i++) {
      const b = targets[i]!;
      if (i !== from && b.y >= a.y + a.h - EPSILON && inside(b, a.area)) return i;
    }
  }

  const horizontal = direction === "left" || direction === "right";
  let best = -1;
  let bestScore = Infinity;
  let bestTie = Infinity;
  for (let i = 0; i < targets.length; i++) {
    if (i === from) continue;
    const b = targets[i]!;
    let gap: number;
    if (direction === "right") gap = b.x - (a.x + a.w);
    else if (direction === "left") gap = a.x - (b.x + b.w);
    else if (direction === "down") gap = b.y - (a.y + a.h);
    else gap = a.y - (b.y + b.h);
    if (gap < -EPSILON) continue; // not wholly on the pressed side
    gap = Math.max(0, gap);

    const [aStart, aLength, bStart, bLength] = horizontal ? [a.y, a.h, b.y, b.h] : [a.x, a.w, b.x, b.w];
    const center = aStart + aLength / 2;
    const orthogonal = offset(center, bStart, bStart + bLength);
    const overlap = Math.min(aStart + aLength, bStart + bLength) - Math.max(aStart, bStart);
    const bonus = overlap > 0 && gap <= ADJACENT ? Math.min(overlap, 24) / 2 : 0;
    const score = gap + 2 * orthogonal - bonus;
    const tie = Math.abs(bStart + bLength / 2 - center);
    if (score < bestScore - 1e-6 || (Math.abs(score - bestScore) <= 1e-6 && tie < bestTie)) {
      best = i;
      bestScore = score;
      bestTie = tie;
    }
  }
  return best;
}
