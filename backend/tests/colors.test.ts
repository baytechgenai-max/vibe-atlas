import { expect, test } from "bun:test";
import {
  AGE_RAMP,
  CHURN_RAMP,
  DIRTY_COLOR,
  KIND_COLOR,
  KIND_LABEL,
  NEUTRAL,
  contrastRatio,
  css,
  hex,
  labelColor,
  ramp,
  tileColor,
  type TileColorState,
} from "../../frontend/src/core/colors.ts";
import type { TreeNode } from "../../frontend/src/treemap.ts";
import type { AtlasSnapshot, FileTuple, LanguageInfo } from "../src/types.ts";

/** Minimal tree node wrapping a file tuple, as the treemap layout produces. */
const node = (tuple: FileTuple): TreeNode => ({
  name: tuple[0],
  path: tuple[0],
  weight: tuple[1],
  depth: 1,
  header: 0,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  file: tuple,
});

/** [path, lines, bytes, languageIndex, churn, lastCommitUnixSeconds, flags] */
const file = (path: string, values: { language?: number; churn?: number; lastCommit?: number } = {}): FileTuple => [
  path,
  100,
  4096,
  values.language ?? 0,
  values.churn ?? 0,
  values.lastCommit ?? 0,
  0,
];

const SNAPSHOT_AT = 1_700_000_000_000;

const snapshot = (languages: LanguageInfo[], scannedAt = SNAPSHOT_AT): AtlasSnapshot => ({
  version: 1,
  name: "fixture",
  root: "/fixture",
  scannedAt,
  git: { isRepo: true, churnDays: 90, commitsScanned: 10 },
  totals: { files: 0, lines: 0, bytes: 0, truncated: 0, dirty: 0 },
  languages,
  files: [],
  highlights: [],
});

const state = (colorBy: TileColorState["colorBy"], data: AtlasSnapshot | null, maxChurn = 0): TileColorState => ({
  colorBy,
  snapshot: data,
  maxChurn,
});

test("KIND_COLOR has a six-digit hex color for every highlight kind", () => {
  expect(Object.keys(KIND_COLOR).sort()).toEqual(["changed", "done", "editing", "issue", "planned", "reading"]);
  for (const color of Object.values(KIND_COLOR)) expect(color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(KIND_COLOR.reading).toBe("#5b8cff");
  expect(KIND_COLOR.editing).toBe("#ffb020");
  expect(KIND_COLOR.planned).toBe("#b98cff");
  expect(KIND_COLOR.done).toBe("#2dd4a7");
  expect(KIND_COLOR.issue).toBe("#ff5d5d");
  expect(KIND_COLOR.changed).toBe("#22d3ee");
});

test("KIND_LABEL names every highlight kind", () => {
  expect(KIND_LABEL).toEqual({
    reading: "Reading",
    editing: "Editing",
    planned: "Planned",
    done: "Done",
    issue: "Issue",
    changed: "Changed",
  });
});

test("ramp returns the stops at the ends and clamps outside 0..1", () => {
  expect(ramp(CHURN_RAMP, 0)).toEqual([52, 60, 78]);
  expect(ramp(CHURN_RAMP, 1)).toEqual([255, 198, 92]);
  expect(ramp(CHURN_RAMP, -3)).toEqual([52, 60, 78]);
  expect(ramp(CHURN_RAMP, 7)).toEqual([255, 198, 92]);
  expect(ramp(AGE_RAMP, 0)).toEqual([45, 212, 167]);
  expect(ramp(AGE_RAMP, 1)).toEqual([58, 64, 80]);
});

test("ramp interpolates linearly between two stops", () => {
  expect(ramp([[0, 0, 0], [100, 200, 255]], 0.5)).toEqual([50, 100, 127.5]);
  expect(ramp([[0, 0, 0], [100, 200, 255]], 0.25)).toEqual([25, 50, 63.75]);
});

test("ramp walks all four churn stops", () => {
  expect(ramp(CHURN_RAMP, 1 / 3)).toEqual([112, 84, 176]);
  expect(ramp(CHURN_RAMP, 0.5)).toEqual([169, 88, 128]);
  expect(ramp(CHURN_RAMP, 2 / 3)).toEqual([226, 92, 80]);
});

test("hex parses #rrggbb into an RGB triplet", () => {
  expect(hex("#ff0000")).toEqual([255, 0, 0]);
  expect(hex("#2dd4a7")).toEqual([45, 212, 167]);
  expect(hex("#FFFFFF")).toEqual([255, 255, 255]);
});

test("hex expands #rgb shorthand", () => {
  expect(hex("#abc")).toEqual([170, 187, 204]);
  expect(hex("#F0A")).toEqual([255, 0, 170]);
});

test("hex maps malformed input to black", () => {
  expect(hex("")).toEqual([0, 0, 0]);
  expect(hex("#")).toEqual([0, 0, 0]);
  expect(hex("#12")).toEqual([0, 0, 0]);
  expect(hex("#12345")).toEqual([0, 0, 0]);
  expect(hex("#gggggg")).toEqual([0, 0, 0]);
  expect(hex("not-a-color")).toEqual([0, 0, 0]);
});

test("css truncates fractional channels", () => {
  expect(css([1.9, 2.1, 255])).toBe("rgb(1,2,255)");
  expect(css(NEUTRAL)).toBe("rgb(84,90,102)");
});

test("the ramp constants and neutral color keep their exact values", () => {
  expect(CHURN_RAMP).toEqual([
    [52, 60, 78],
    [112, 84, 176],
    [226, 92, 80],
    [255, 198, 92],
  ]);
  expect(AGE_RAMP).toEqual([
    [45, 212, 167],
    [58, 122, 150],
    [58, 64, 80],
  ]);
  expect(NEUTRAL).toEqual([84, 90, 102]);
  expect(DIRTY_COLOR).toBe("#ffb020");
});

test("tileColor paints neutral when there is no snapshot", () => {
  const tile = node(file("a.ts"));
  expect(tileColor(tile, state("language", null))).toEqual(NEUTRAL);
  expect(tileColor(tile, state("churn", null, 10))).toEqual(NEUTRAL);
  expect(tileColor(tile, state("age", null))).toEqual(NEUTRAL);
});

test("tileColor paints neutral for nodes that are not files", () => {
  const directory: TreeNode = { name: "src", path: "src", weight: 10, depth: 1, header: 0, x: 0, y: 0, w: 10, h: 10 };
  expect(tileColor(directory, state("language", snapshot([{ name: "TypeScript", color: "#5b8cff" }])))).toEqual(NEUTRAL);
});

test("tileColor uses the language palette and falls back when the index is unknown", () => {
  const data = snapshot([{ name: "TypeScript", color: "#5b8cff" }]);
  expect(tileColor(node(file("a.ts", { language: 0 })), state("language", data))).toEqual([91, 140, 255]);
  expect(tileColor(node(file("b.ts", { language: 4 })), state("language", data))).toEqual([95, 102, 114]);
  const shorthand = snapshot([{ name: "Shorthand", color: "#abc" }]);
  expect(tileColor(node(file("c.ts", { language: 0 })), state("language", shorthand))).toEqual([170, 187, 204]);
});

test("tileColor maps churn with a square root and survives a zero maximum", () => {
  const data = snapshot([]);
  expect(tileColor(node(file("quiet.ts", { churn: 0 })), state("churn", data, 100))).toEqual([52, 60, 78]);
  expect(tileColor(node(file("half.ts", { churn: 25 })), state("churn", data, 100))).toEqual([169, 88, 128]);
  expect(tileColor(node(file("hot.ts", { churn: 100 })), state("churn", data, 100))).toEqual([255, 198, 92]);
  // Division by zero: no churn range at all, so everything reads as the quiet end.
  expect(tileColor(node(file("odd.ts", { churn: 50 })), state("churn", data, 0))).toEqual([52, 60, 78]);
  expect(tileColor(node(file("odd.ts", { churn: 50 })), state("churn", data, -5))).toEqual([52, 60, 78]);
  // A churn above the maximum is clamped to the hot end.
  expect(tileColor(node(file("hotter.ts", { churn: 400 })), state("churn", data, 100))).toEqual([255, 198, 92]);
});

test("tileColor colors age by last commit and treats missing history as neutral", () => {
  const data = snapshot([]);
  expect(tileColor(node(file("none.ts", { lastCommit: 0 })), state("age", data))).toEqual(NEUTRAL);
  expect(tileColor(node(file("fresh.ts", { lastCommit: data.scannedAt / 1000 })), state("age", data))).toEqual([45, 212, 167]);
  // Future commit dates are clamped to the recent end.
  expect(tileColor(node(file("future.ts", { lastCommit: data.scannedAt / 1000 + 86400 })), state("age", data))).toEqual([45, 212, 167]);
  // Anything past a year is clamped to the oldest stop.
  expect(tileColor(node(file("old.ts", { lastCommit: data.scannedAt / 1000 - 400 * 86400 })), state("age", data))).toEqual([58, 64, 80]);
});

test("tileColor interpolates age by whole days", () => {
  const data = snapshot([]);
  const oneDay = node(file("one.ts", { lastCommit: data.scannedAt / 1000 - 86400 }));
  expect(tileColor(oneDay, state("age", data))).toEqual(ramp(AGE_RAMP, Math.log(2) / Math.log(366)));
});

test("contrastRatio spans 1 to 21 and is symmetric", () => {
  expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 6);
  expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 6);
  expect(contrastRatio("#777777", "#777777")).toBeCloseTo(1, 6);
  expect(contrastRatio("#123456", "#abcdef")).toBeCloseTo(contrastRatio("#abcdef", "#123456"), 12);
});

test("contrastRatio rejects malformed colors", () => {
  expect(() => contrastRatio("red", "#fff")).toThrow(RangeError);
  expect(() => contrastRatio("#fff", "")).toThrow(RangeError);
  expect(() => contrastRatio("#12345", "#000")).toThrow(RangeError);
});

test("labelColor picks the better of black and white for every highlight kind", () => {
  const failures: string[] = [];
  for (const [kind, color] of Object.entries(KIND_COLOR)) {
    for (const theme of ["light", "dark"] as const) {
      const chosen = labelColor(color, theme);
      expect(chosen === "#000" || chosen === "#fff").toBe(true);
      const ratio = contrastRatio(color, chosen);
      const other = contrastRatio(color, chosen === "#000" ? "#ffffff" : "#000000");
      expect(ratio).toBeGreaterThanOrEqual(other);
      if (ratio < 4.5) failures.push(`${kind} ${color} (${theme}) -> ${chosen}: ${ratio.toFixed(2)}:1`);
    }
  }
  // Any color that cannot reach 4.5:1 with black or white would be listed here.
  expect(failures).toEqual([]);
});

test("labelColor uses black on light fills and white on dark fills", () => {
  expect(labelColor("#ffffff", "light")).toBe("#000");
  expect(labelColor("#ffffff", "dark")).toBe("#000");
  expect(labelColor("#000000", "light")).toBe("#fff");
  expect(labelColor("#000000", "dark")).toBe("#fff");
  expect(labelColor("#ffb020", "dark")).toBe("#000");
  expect(labelColor("#767676", "light")).toBe("#000");
});

test("labelColor falls back to black when the tile color is unparseable", () => {
  expect(labelColor("", "light")).toBe("#000");
  expect(labelColor("#xyz", "dark")).toBe("#000");
  expect(labelColor("nope", "light")).toBe("#000");
});
