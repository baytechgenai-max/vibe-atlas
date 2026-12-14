/**
 * Canvas drawing for highlight marks (live pulses and agent highlights). The timing comes from
 * `core/pulse.ts`, the hue from `KIND_COLOR`, the theme inks from the `--pulse-*` tokens; this
 * module only turns them into strokes. Cost is bounded: a handful of fills and strokes per mark,
 * and the store keeps at most a few dozen marks.
 */
import type { Rect } from "../../treemap.ts";
import { BEACON_RADIUS, needsBeacon, type PulseInk, type Ripple } from "../../core/pulse.ts";

/** One highlighted node, resolved to what to draw this frame. */
export interface Mark {
  rect: Rect;
  /** A folder (highlighted itself, or standing in for a file the map leaves out): outlined, lightly filled. */
  region: boolean;
  color: string;
  /** Overall opacity of the mark: 1 while live, easing to 0 as a live pulse fades. */
  strength: number;
  /** Ring brightness for the active-kind beat (1 when not beating). */
  beat: number;
  /** Arrival flash left, 0..1. */
  flash: number;
  ripples: Ripple[];
  /** The enclosing folder to outline (small tiles only), or null. */
  folder: Rect | null;
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

/** A stroke in the kind color over a wider one in the halo ink, so it reads on any tile color. */
function edged(ctx: CanvasRenderingContext2D, draw: () => void, color: string, halo: string, width: number, alpha: number, haloAlpha: number): void {
  ctx.globalAlpha = haloAlpha;
  ctx.strokeStyle = halo;
  ctx.lineWidth = width + 3;
  draw();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  draw();
}

/** Draws every mark: folder outlines, then ripples, then tiles and beacons on top. */
export function drawMarks(
  ctx: CanvasRenderingContext2D,
  marks: readonly Mark[],
  ink: PulseInk,
  bounds: { width: number; height: number } = { width: Infinity, height: Infinity },
): void {
  // A beacon on a tile at the map's edge moves inwards just enough to be seen whole.
  const keep = BEACON_RADIUS + 8;
  const centerX = (rect: Rect) => Math.max(Math.min(keep, bounds.width / 2), Math.min(bounds.width - keep, rect.x + rect.w / 2));
  const centerY = (rect: Rect) => Math.max(Math.min(keep, bounds.height / 2), Math.min(bounds.height - keep, rect.y + rect.h / 2));
  // 1. Folders around small tiles, once each (several changed files often share one).
  const folders = new Map<Rect, Mark>();
  for (const mark of marks) {
    if (!mark.folder) continue;
    const seen = folders.get(mark.folder);
    if (!seen || seen.strength < mark.strength) folders.set(mark.folder, mark);
  }
  for (const [folder, mark] of folders) {
    ctx.globalAlpha = 0.12 * mark.strength;
    ctx.fillStyle = mark.color;
    ctx.fillRect(folder.x, folder.y, folder.w, folder.h);
    const rect = () => ctx.strokeRect(folder.x + 1, folder.y + 1, folder.w - 2, folder.h - 2);
    edged(ctx, rect, mark.color, ink.halo, 2, 0.9 * mark.strength, 0.45 * mark.strength);
  }

  // 2. Ripples: rings that spread past the tile, so the eye finds it on a busy map.
  for (const mark of marks) {
    const { rect, ripples } = mark;
    if (ripples.length === 0) continue;
    const beacon = !mark.region && needsBeacon(rect.w, rect.h);
    const cx = centerX(rect);
    const cy = centerY(rect);
    for (const ring of ripples) {
      const draw = beacon
        ? () => {
            circle(ctx, cx, cy, BEACON_RADIUS + 4 + ring.spread);
            ctx.stroke();
          }
        : () => ctx.strokeRect(rect.x - ring.spread, rect.y - ring.spread, rect.w + ring.spread * 2, rect.h + ring.spread * 2);
      edged(ctx, draw, mark.color, ink.halo, 2.5, ring.alpha * mark.strength, 0.5 * ring.alpha * mark.strength);
    }
  }

  // 3. The tiles: a fill, the white-hot flash, and a dark-edged ring or a beacon.
  for (const mark of marks) {
    const { rect, color, strength, beat, flash } = mark;
    if (mark.region) {
      ctx.globalAlpha = (0.12 + 0.3 * flash) * strength;
      ctx.fillStyle = flash > 0.5 ? ink.flash : color;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      const box = () => ctx.strokeRect(rect.x + 1.5, rect.y + 1.5, rect.w - 3, rect.h - 3);
      edged(ctx, box, color, ink.halo, 3, strength * beat, 0.85 * strength);
      continue;
    }
    if (needsBeacon(rect.w, rect.h)) {
      const cx = centerX(rect);
      const cy = centerY(rect);
      ctx.globalAlpha = strength;
      ctx.fillStyle = color;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.globalAlpha = 0.25 * strength;
      circle(ctx, cx, cy, BEACON_RADIUS + 10);
      ctx.fill();
      ctx.globalAlpha = 0.9 * strength;
      ctx.fillStyle = ink.halo;
      circle(ctx, cx, cy, BEACON_RADIUS + 2);
      ctx.fill();
      ctx.globalAlpha = strength;
      ctx.fillStyle = flash > 0 ? ink.flash : color;
      circle(ctx, cx, cy, BEACON_RADIUS);
      ctx.fill();
      if (flash > 0 && flash < 1) {
        // The flash cools into the kind color from the rim inwards.
        ctx.globalAlpha = (1 - flash) * strength;
        ctx.fillStyle = color;
        ctx.fill();
      }
      // A white-hot core that stays: a "target" that reads on tiles of the kind's own hue.
      ctx.globalAlpha = strength;
      ctx.fillStyle = ink.flash;
      circle(ctx, cx, cy, BEACON_RADIUS * 0.4);
      ctx.fill();
      const ring = () => {
        circle(ctx, cx, cy, BEACON_RADIUS + 6);
        ctx.stroke();
      };
      edged(ctx, ring, color, ink.halo, 2.5, 0.9 * strength * beat, 0.7 * strength * beat);
      continue;
    }
    ctx.globalAlpha = (0.34 + 0.3 * flash) * strength;
    ctx.fillStyle = color;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    if (flash > 0) {
      ctx.globalAlpha = 0.85 * flash * strength;
      ctx.fillStyle = ink.flash;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    }
    const box = () => ctx.strokeRect(rect.x + 1.5, rect.y + 1.5, rect.w - 3, rect.h - 3);
    // A soft glow first (a wide, faint stroke: cheaper than a canvas shadow blur).
    ctx.globalAlpha = 0.22 * strength * beat;
    ctx.strokeStyle = color;
    ctx.lineWidth = 12;
    box();
    edged(ctx, box, color, ink.halo, 3, strength * beat, 0.85 * strength);
  }
  ctx.globalAlpha = 1;
}
