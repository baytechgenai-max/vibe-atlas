/**
 * Overlay painting: agent highlights, the selection ring and the hover ring. Returns whether
 * anything still needs animating, so the view can run a frame loop only while a pulse is live.
 */
import type { Rect } from "../../treemap.ts";
import { KIND_COLOR } from "../../core/colors.ts";
import type { ViewProps } from "../../core/view.ts";
import type { TreemapLayout } from "./layout.ts";

/** Outlines a node; tiles too small to outline get a ring so a highlight never disappears. */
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

/** A live pulse (`changed`) fades out over this long after the view first saw it, in ms. */
export const PULSE_FADE_MS = 6000;

/**
 * Strength of a live pulse `age` ms after it arrived: full at first, easing to nothing at
 * {@link PULSE_FADE_MS}. Without motion it stays drawn, static, until the server drops it.
 */
export function pulseFade(age: number, motion: boolean): number {
  if (!motion) return 1;
  if (age >= PULSE_FADE_MS) return 0;
  const t = Math.max(0, age) / PULSE_FADE_MS;
  return 1 - t * t; // ease-in: stays bright, then goes quickly
}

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
): boolean {
  ctx.clearRect(0, 0, layout.width, layout.height);
  let live = false;
  let fading = false;
  let activeCount = 0;
  const pulsing = props.animateHighlights && !props.reducedMotion;
  for (const highlight of props.highlights.values()) {
    const node = layout.index.get(highlight.path);
    if (!node) continue;
    if (highlight.kind === "changed") {
      // Live mode: a bright flash that fades out, one sine beat over it while it lasts.
      const fade = pulseFade(wallNow - highlight.at, pulsing);
      if (fade <= 0) continue;
      if (pulsing) fading = true;
      const beat = pulsing ? 0.75 + 0.25 * Math.sin(now / 160) : 1;
      const color = KIND_COLOR.changed;
      ctx.globalAlpha = 0.32 * fade * beat;
      ctx.fillStyle = color;
      ctx.fillRect(node.x, node.y, node.w, node.h);
      ctx.globalAlpha = fade;
      outline(ctx, node, color, 2.5);
      continue;
    }
    const active = highlight.kind === "reading" || highlight.kind === "editing";
    if (active) activeCount++;
    const pulse = active && pulsing ? 0.6 + 0.4 * Math.sin(now / 320) : 1;
    if (active && pulsing) live = true;
    const color = KIND_COLOR[highlight.kind];
    ctx.globalAlpha = 0.16 * pulse;
    ctx.fillStyle = color;
    ctx.fillRect(node.x, node.y, node.w, node.h);
    ctx.globalAlpha = pulse;
    outline(ctx, node, color, 2.5);
  }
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
  return ((live && activeCount <= 8) || fading) && !document.hidden;
}
