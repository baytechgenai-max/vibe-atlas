/**
 * The micro-tile rule. Tiles too small to read or aim at are not individually pointable: a
 * hover or click on one resolves to its directory ("small files — click to open src/x"), and
 * keyboard navigation skips them. Tiles below a fraction of a pixel are not drawn at all.
 */
import type { Rect, TreeNode } from "../../treemap.ts";

/** Shorter side below this many CSS pixels makes a tile micro. */
export const MICRO_MIN_SIDE = 8;
/** Area below this many square CSS pixels makes a tile micro (catches long slivers). */
export const MICRO_MIN_AREA = 90;
/** Tiles thinner than this are skipped by the painter: they would only smear the gutter. */
export const DRAW_MIN_SIDE = 0.6;

export function isMicro(rect: Rect): boolean {
  return Math.min(rect.w, rect.h) < MICRO_MIN_SIDE || rect.w * rect.h < MICRO_MIN_AREA;
}

export function isDrawable(rect: Rect): boolean {
  return rect.w >= DRAW_MIN_SIDE && rect.h >= DRAW_MIN_SIDE;
}

/**
 * The directory a micro file resolves to, or null when the file should stay pointable itself.
 * Files directly in the displayed directory have nothing to open, so they keep their own hit.
 */
export function microCluster(file: TreeNode, root: TreeNode): TreeNode | null {
  if (!isMicro(file)) return null;
  const parent = file.parent;
  if (!parent || parent === root) return null;
  return parent;
}
