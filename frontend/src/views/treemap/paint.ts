/**
 * Base-layer painting for the treemap: tiles, dirty flags, labels and directory headers.
 * Pure canvas work over a `TreemapLayout`; reads theme colors from CSS variables. Fill and label
 * colors come from the core palette (`tileColor`, `labelFor` -> `labelColor`) so the tested rules
 * are the ones actually drawn.
 */
import { FLAG_DIRTY, type FileTuple } from "../../../../backend/src/types.ts";
import type { TreeNode } from "../../treemap.ts";
import {
  DIRTY_COLOR,
  css,
  labelColor,
  rgbHex,
  tileColor,
  type TileColorState,
} from "../../core/colors.ts";
import type { ViewProps } from "../../core/view.ts";
import type { TreemapLayout } from "./layout.ts";
import { isDrawable } from "./micro.ts";

/** The slice of a 2D context that `fit` needs; lets tests stub measurement without a canvas. */
export interface MeasureContext {
  font: string;
  measureText(text: string): { width: number };
}

/** Most labels one painted frame can ask about; past this the cache is cleared, not grown. */
const LABEL_CACHE_LIMIT = 2000;

/** `text\0maxWidth\0font` -> fitted label. Font matters: a bold header measures differently. */
const labelCache = new Map<string, string>();

/** Shortens `text` with an ellipsis until it fits in `max` pixels; empty when nothing fits. */
export function fit(ctx: MeasureContext, text: string, max: number): string {
  const key = `${text}\u0000${max}\u0000${ctx.font}`;
  const cached = labelCache.get(key);
  if (cached !== undefined) return cached;
  if (labelCache.size >= LABEL_CACHE_LIMIT) labelCache.clear();
  let label = text;
  if (ctx.measureText(text).width > max) {
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(`${text.slice(0, mid)}…`).width <= max) lo = mid;
      else hi = mid - 1;
    }
    label = lo > 0 ? `${text.slice(0, lo)}…` : "";
  }
  labelCache.set(key, label);
  return label;
}

/** Label color for a tile: the core WCAG rule, applied to the same hex the tile is filled with. */
export function labelFor(tileHex: string, theme: "light" | "dark"): "#000" | "#fff" {
  return labelColor(tileHex, theme);
}

const churnCache = new WeakMap<FileTuple[], number>();

/** Highest churn in a snapshot's file list, computed once per list (rescans produce a new array). */
function maxChurnOf(files: FileTuple[]): number {
  const cached = churnCache.get(files);
  if (cached !== undefined) return cached;
  let max = 0;
  for (const file of files) if (file[4] > max) max = file[4];
  churnCache.set(files, max);
  return max;
}

function matches(node: TreeNode, props: ViewProps): boolean {
  return (
    (props.filters.language < 0 || node.file![3] === props.filters.language) &&
    (!props.filters.text || node.path.toLowerCase().includes(props.filters.text))
  );
}

export interface PaintedColors {
  textColor: string;
}

/** Paints the base canvas and returns the theme text color the overlay should use. */
export function paintBase(
  ctx: CanvasRenderingContext2D,
  props: ViewProps,
  layout: TreemapLayout,
): PaintedColors {
  const rootStyle = getComputedStyle(document.documentElement);
  const gap = rootStyle.getPropertyValue("--tile-gap").trim() || "#0e1116";
  const dirLabel = rootStyle.getPropertyValue("--dir-label").trim() || "#aeb6c4";
  const textColor = rootStyle.getPropertyValue("--text").trim() || "#e6e9ef";
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  const colorState: TileColorState = {
    colorBy: props.colorBy,
    snapshot: props.snapshot,
    maxChurn: maxChurnOf(props.snapshot.files),
  };

  ctx.globalAlpha = 1;
  ctx.fillStyle = gap;
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.font = `11px ${family}`;
  ctx.textBaseline = "middle";

  for (const node of layout.files) {
    const hit = matches(node, props);
    if (!isDrawable(node)) continue;
    const rgb = tileColor(node, colorState);
    const inset = node.w > 3 && node.h > 3 ? 0.5 : 0;
    ctx.globalAlpha = hit ? 1 : 0.13;
    ctx.fillStyle = css(rgb);
    ctx.fillRect(node.x + inset, node.y + inset, node.w - inset * 2, node.h - inset * 2);
    if ((node.file![6] & FLAG_DIRTY) !== 0 && node.w > 9 && node.h > 9) {
      ctx.fillStyle = DIRTY_COLOR;
      ctx.beginPath();
      ctx.moveTo(node.x + node.w - 8, node.y + inset);
      ctx.lineTo(node.x + node.w - inset, node.y + inset);
      ctx.lineTo(node.x + node.w - inset, node.y + 8);
      ctx.closePath();
      ctx.fill();
    }
    if (props.showLabels && node.w > 52 && node.h > 15) {
      const label = fit(ctx, node.name, node.w - 12);
      if (label) {
        ctx.fillStyle = labelFor(rgbHex(rgb), props.theme);
        ctx.fillText(label, node.x + 5, node.y + 9);
      }
    }
  }

  ctx.globalAlpha = 1;
  ctx.font = `600 11px ${family}`;
  ctx.fillStyle = dirLabel;
  for (const dir of layout.dirs) {
    if (!dir.header) continue;
    const label = fit(ctx, `${dir.name}/`, dir.w - 10);
    if (label) ctx.fillText(label, dir.x + 5, dir.y + layout.pad + layout.header / 2);
  }
  return { textColor };
}
