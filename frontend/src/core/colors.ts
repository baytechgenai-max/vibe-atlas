import type { AtlasSnapshot, Highlight } from "../../../backend/src/types.ts";
import type { TreeNode } from "../treemap.ts";

/** RGB triplet with channels from 0 to 255; interpolation may produce fractions. */
export type Rgb = [number, number, number];

/** Which attribute decides a tile's fill. */
export type ColorBy = "language" | "churn" | "age";

/** Accent color per highlight kind. */
export const KIND_COLOR: Record<Highlight["kind"], string> = {
  reading: "#5b8cff",
  editing: "#ffb020",
  planned: "#b98cff",
  done: "#2dd4a7",
  issue: "#ff5d5d",
  // Live mode: a file that changed on disk (no agent call). Cyan, apart from the agent's kinds.
  changed: "#22d3ee",
};

/** Human-readable name per highlight kind. */
export const KIND_LABEL: Record<Highlight["kind"], string> = {
  reading: "Reading",
  editing: "Editing",
  planned: "Planned",
  done: "Done",
  issue: "Issue",
  changed: "Changed",
};

/** Quiet to hot stops for the churn coloring mode. */
export const CHURN_RAMP: Rgb[] = [
  [52, 60, 78],
  [112, 84, 176],
  [226, 92, 80],
  [255, 198, 92],
];

/** Recent to old stops for the age coloring mode. */
export const AGE_RAMP: Rgb[] = [
  [45, 212, 167],
  [58, 122, 150],
  [58, 64, 80],
];

/** Fill for tiles with nothing to say: no snapshot, no color mode, or no commit history. */
export const NEUTRAL: Rgb = [84, 90, 102];

/** Accent for the uncommitted-changes marker and legend entry. */
export const DIRTY_COLOR = "#ffb020";

/** Samples a color ramp at `t`, clamping `t` to 0..1 and interpolating between adjacent stops. */
export function ramp(stops: readonly Rgb[], t: number): Rgb {
  if (stops.length === 0) return [0, 0, 0];
  if (stops.length === 1) return stops[0]!;
  const scaled = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(scaled));
  const f = scaled - i;
  const a = stops[i]!;
  const b = stops[i + 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

const hexCache = new Map<string, Rgb>();

/** Parses `#rgb` or `#rrggbb` into an RGB triplet; malformed input reads as black. */
export function hex(color: string): Rgb {
  let rgb = hexCache.get(color);
  if (!rgb) {
    rgb = parseHex(color) ?? [0, 0, 0];
    hexCache.set(color, rgb);
  }
  return rgb;
}

/** Formats an RGB triplet as a CSS `rgb()` color, truncating fractional channels. */
export const css = (rgb: Rgb): string => `rgb(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0})`;

/**
 * Formats an RGB triplet as `#rrggbb`, truncating fractional channels and clamping to 0..255 the
 * same way {@link css} truncates. Lets callers round-trip a computed fill back into hex, which is
 * what {@link labelColor} parses.
 */
export function rgbHex(rgb: Rgb): string {
  const channel = (value: number): string => Math.min(255, Math.max(0, value | 0)).toString(16).padStart(2, "0");
  return `#${channel(rgb[0])}${channel(rgb[1])}${channel(rgb[2])}`;
}

/** What {@link tileColor} needs from the app: the active mode, the snapshot being drawn and its churn ceiling. */
export interface TileColorState {
  colorBy: ColorBy;
  snapshot: AtlasSnapshot | null;
  maxChurn: number;
}

/** Fill color for a file tile under the active coloring mode. */
export function tileColor(node: TreeNode, state: TileColorState): Rgb {
  const file = node.file;
  if (!file || !state.snapshot) return NEUTRAL;
  if (state.colorBy === "language") return hex(state.snapshot.languages[file[3]]?.color ?? "#5f6672");
  if (state.colorBy === "churn") return ramp(CHURN_RAMP, state.maxChurn > 0 ? Math.sqrt(file[4] / state.maxChurn) : 0);
  if (file[5] === 0) return NEUTRAL;
  const days = Math.max(0, (state.snapshot.scannedAt / 1000 - file[5]) / 86400);
  return ramp(AGE_RAMP, Math.log(1 + days) / Math.log(366));
}

/** Picks `#000` or `#fff` for text on a tile, whichever has the higher WCAG contrast ratio. */
export function labelColor(tileHex: string, theme: "light" | "dark"): "#000" | "#fff" {
  const fill = parseHex(tileHex);
  if (!fill) return "#000";
  const light = luminance(fill);
  const onBlack = (light + 0.05) / 0.05;
  const onWhite = 1.05 / (light + 0.05);
  if (onBlack > onWhite) return "#000";
  if (onWhite > onBlack) return "#fff";
  return theme === "dark" ? "#fff" : "#000";
}

/** WCAG 2.x contrast ratio between two hex colors: 1 for identical colors, 21 for black on white. */
export function contrastRatio(a: string, b: string): number {
  const first = parseHex(a);
  const second = parseHex(b);
  if (!first || !second) throw new RangeError(`contrastRatio needs #rgb or #rrggbb colors, got "${a}" and "${b}"`);
  const la = luminance(first);
  const lb = luminance(second);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Parses a hex color, returning null when it is not `#rgb` or `#rrggbb`. */
function parseHex(color: string): Rgb | null {
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) return null;
  const text = color.slice(1);
  if (text.length === 3) {
    return [parseInt(text[0]! + text[0]!, 16), parseInt(text[1]! + text[1]!, 16), parseInt(text[2]! + text[2]!, 16)];
  }
  const value = parseInt(text, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** WCAG 2.x relative luminance of an sRGB color. */
function luminance([r, g, b]: Rgb): number {
  const channel = (value: number): number => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
