/**
 * Overlay painting: highlight marks (live pulses and agent highlights, drawn by `pulse.ts`), the
 * selection ring and the hover ring. Returns whether anything still needs animating, so the view
 * runs a frame loop only while a pulse is live.
 */
import type { Rect, TreeNode } from "../../treemap.ts";
import { KIND_COLOR } from "../../core/colors.ts";
import type { ViewProps } from "../../core/view.ts";
import type { TreemapLayout } from "./layout.ts";
import { ARRIVAL_MS, DEFAULT_INK, flashLeft, folderToOutline, pulseFade, ripples, type PulseInk } from "../../core/pulse.ts";
import { drawMarks, type Mark } from "./pulse.ts";

/** Outlines a node for selection, hover and focus; tiles too small to outline get a ring. */
function outline(ctx: CanvasRenderingContext2D, node: Rect, color: string, lineWidth: number): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  if (node.w < 7 || node.h < 7) {
    ctx.beginPath();
    ctx.arc(node.x + node.w / 2, node.y + node.h / 2, 5, 0, Math.PI * 2);
    ctx.stroke();
    return;
  }
  ctx.strokeRect(node.x + 1, node.y + 1, node.w - 2, node.h - 2);
}

/** The deepest drawn folder above `path`, or null when only the displayed folder holds it. */
export function nearestDrawnFolder(layout: Pick<TreemapLayout, "index" | "root">, path: string): TreeNode | null {
  for (let cut = path.lastIndexOf("/"); cut > 0; cut = path.lastIndexOf("/", cut - 1)) {
    const folder = layout.index.get(path.slice(0, cut));
    if (folder) return folder === layout.root ? null : folder;
  }
  return null;
}

export { PULSE_FADE_MS, pulseFade } from "../../core/pulse.ts";

/** Keyboard focus: a 2 px accent ring with a 1 px halo in the gap color, so it reads on any tile. */
export interface FocusRing {
  rect: Rect;
  accent: string;
  halo: string;
}

/** Repaints the overlay; the return value says whether the caller should schedule another frame. */
export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  props: ViewProps,
  layout: TreemapLayout,
  now: number,
  textColor: string,
  focus: FocusRing | null = null,
  wallNow = Date.now(),
  ink: PulseInk = DEFAULT_INK,
): boolean {
  ctx.clearRect(0, 0, layout.width, layout.height);
  let live = false;
  let fading = false;
  let arriving = false;
  let activeCount = 0;
  const pulsing = props.animateHighlights && !props.reducedMotion;
  const mapArea = layout.width * layout.height;
  const marks: Mark[] = [];
  for (const highlight of props.highlights.values()) {
    // A file the map leaves out (the --max-files cap, a filter) lights up the nearest folder
    // that is drawn, so an edit never happens off screen without a sign.
    const node = layout.index.get(highlight.path) ?? nearestDrawnFolder(layout, highlight.path);
    if (!node) continue;
    // Live pulses carry the view's own clock (localizePulses); agent highlights the server's, so a
    // skewed clock only costs them their arrival (a negative or huge age draws no ripple).
    const age = wallNow - highlight.at;
    let strength = 1;
    let beat = 1;
    if (highlight.kind === "changed" || highlight.live) {
      // Live mode: arrives white-hot with a ripple, then fades out; one sine beat while it lasts.
      // A read the Claude Code hook reported does the same in the reading color.
      strength = pulseFade(age, pulsing);
      if (strength <= 0) continue;
      if (pulsing) fading = true;
      if (pulsing) beat = 0.8 + 0.2 * Math.sin(now / 160);
    } else {
      const active = highlight.kind === "reading" || highlight.kind === "editing";
      if (active) activeCount++;
      if (active && pulsing) {
        live = true;
        beat = 0.6 + 0.4 * Math.sin(now / 320);
      }
    }
    if (pulsing && age >= 0 && age < ARRIVAL_MS) arriving = true;
    marks.push({
      rect: node,
      region: node.children !== undefined,
      color: KIND_COLOR[highlight.kind],
      strength,
      beat,
      flash: flashLeft(age, pulsing),
      ripples: ripples(age, pulsing, highlight.kind === "changed"),
      folder: node.children ? null : folderToOutline(node, layout.root, mapArea),
    });
  }
  drawMarks(ctx, marks, ink, layout);
  ctx.globalAlpha = 1;
  const selected = props.selected ? layout.index.get(props.selected) : null;
  if (selected) outline(ctx, selected, textColor, 2);
  const hovered = props.hovered ? layout.index.get(props.hovered.path) : null;
  if (hovered && hovered !== selected) outline(ctx, hovered, textColor, 1.25);
  if (focus) {
    outline(ctx, focus.rect, focus.halo, 4);
    outline(ctx, focus.rect, focus.accent, 2);
  }
  // Above eight active highlights, pulse nothing: one static frame stays legible and cheap.
  // Live pulses always finish fading (the server sends at most a couple of dozen).
  // Arrivals (flash and ripple) always play out: they last about a second and a half.
  return ((live && activeCount <= 8) || fading || arriving) && !document.hidden;
}
