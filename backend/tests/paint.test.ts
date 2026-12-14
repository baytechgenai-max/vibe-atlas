/**
 * The treemap painter must not carry private copies of the color rules: it fills tiles with
 * `tileColor` from the core palette and labels them with `labelFor`, which is the core
 * `labelColor` rule. These tests drive the painter's own exports with stub measurement, so the
 * color suite covers what is actually drawn — palette fills, ramp interpolations, all color modes
 * and the label-fit cache — without touching canvas code.
 */
import { describe, expect, test } from "bun:test";
import {
  AGE_RAMP,
  CHURN_RAMP,
  DIRTY_COLOR,
  KIND_COLOR,
  NEUTRAL,
  contrastRatio,
  hex,
  labelColor,
  ramp,
  rgbHex,
  tileColor,
  type Rgb,
  type TileColorState,
} from "../../frontend/src/core/colors.ts";
import { fit, labelFor } from "../../frontend/src/views/treemap/paint.ts";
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

const snapshot = (languages: LanguageInfo[]): AtlasSnapshot => ({
  version: 1,
  name: "fixture",
  root: "/fixture",
  scannedAt: SNAPSHOT_AT,
  git: { isRepo: true, churnDays: 90, commitsScanned: 10 },
  totals: { files: 0, lines: 0, bytes: 0, truncated: 0, dirty: 0 },
  languages,
  files: [],
  highlights: [],
});

const state = (colorBy: TileColorState["colorBy"], data: AtlasSnapshot, maxChurn = 0): TileColorState => ({
  colorBy,
  snapshot: data,
  maxChurn,
});

/** Palette colors a real scan can produce: language entries, the fallback and the highlight accents. */
const LANGUAGES: LanguageInfo[] = [
  { name: "TypeScript", color: "#5b8cff" },
  { name: "Rust", color: "#2dd4a7" },
  { name: "CSS", color: "#ff5d5d" },
  { name: "Shell", color: "#ffb020" },
  { name: "Python", color: "#b98cff" },
  { name: "Shorthand", color: "#abc" },
];

/** Asserts `chosen` is the higher-contrast of black and white for `fill`; returns the ratio. */
function higherContrast(fill: string, chosen: string): number {
  expect(chosen === "#000" || chosen === "#fff").toBe(true);
  const ratio = contrastRatio(fill, chosen);
  const other = contrastRatio(fill, chosen === "#000" ? "#ffffff" : "#000000");
  expect(ratio).toBeGreaterThanOrEqual(other);
  return ratio;
}

/** A stub 2D context that measures every character as `charWidth` pixels and counts the calls. */
function measureCtx(font: string, charWidth = 6): { ctx: { font: string; measureText(text: string): { width: number } }; calls(): number } {
  let calls = 0;
  return {
    ctx: {
      font,
      measureText: (text: string) => {
        calls++;
        return { width: text.length * charWidth };
      },
    },
    calls: () => calls,
  };
}

describe("painter label colors", () => {
  test("rgbHex formats a tile fill the same way css draws it", () => {
    expect(rgbHex([1.9, 2.1, 255])).toBe("#0102ff");
    expect(rgbHex(NEUTRAL)).toBe("#545a66");
    expect(rgbHex([0, 0, 0])).toBe("#000000");
    expect(rgbHex([255, 255, 255])).toBe("#ffffff");
    // Channels outside 0..255 are clamped rather than producing malformed hex.
    expect(rgbHex([-5, 300, 100])).toBe("#00ff64");
    // Round-trip: what the painter fills is what the label heuristic reads.
    for (const rgb of [ramp(CHURN_RAMP, 0.37), ramp(AGE_RAMP, 0.81), NEUTRAL]) {
      expect(hex(rgbHex(rgb))).toEqual([rgb[0] | 0, rgb[1] | 0, rgb[2] | 0]);
    }
  });

  test("labelFor picks the higher-contrast label for every language color", () => {
    for (const { color } of LANGUAGES) {
      for (const theme of ["light", "dark"] as const) {
        higherContrast(color, labelFor(color, theme));
      }
    }
    expect(labelFor("#5f6672", "dark")).toBe("#fff");
  });

  test("labelFor is the core labelColor rule, not a private copy", () => {
    for (const color of ["#5b8cff", "#ffb020", "#2dd4a7", "#767676", "#000", "#fff", "#abc", "not-a-color"]) {
      for (const theme of ["light", "dark"] as const) {
        expect(labelFor(color, theme)).toBe(labelColor(color, theme));
      }
    }
  });

  test("labelFor agrees with the core rule on every ramp sample the painter can draw", () => {
    const samples: Rgb[] = [];
    for (const t of [0, 0.05, 0.1, 0.2, 0.33, 0.5, 0.66, 0.8, 0.9, 0.95, 1]) {
      samples.push(ramp(CHURN_RAMP, t), ramp(AGE_RAMP, t));
    }
    samples.push(NEUTRAL);
    for (const rgb of samples) {
      for (const theme of ["light", "dark"] as const) {
        // The same string the painter fills, read by the same label rule; #000/#fff only.
        higherContrast(rgbHex(rgb), labelFor(rgbHex(rgb), theme));
      }
    }
  });

  test("every color mode produces fills that resolve to a valid label color", () => {
    const data = snapshot(LANGUAGES);
    const modes: { colorBy: TileColorState["colorBy"]; maxChurn: number }[] = [
      { colorBy: "language", maxChurn: 0 },
      { colorBy: "churn", maxChurn: 240 },
      { colorBy: "age", maxChurn: 0 },
    ];
    for (const { colorBy, maxChurn } of modes) {
      const tuple = file("src/app.ts", { language: 1, churn: 120, lastCommit: SNAPSHOT_AT / 1000 - 86400 });
      const fill = rgbHex(tileColor(node(tuple), state(colorBy, data, maxChurn)));
      for (const theme of ["light", "dark"] as const) {
        higherContrast(fill, labelFor(fill, theme));
      }
    }
  });

  test("labels keep WCAG 4.5:1 on every palette color the painter uses", () => {
    const failures: string[] = [];
    const fills: [string, string][] = [
      ...Object.entries(KIND_COLOR),
      ...LANGUAGES.map((language): [string, string] => [language.name, language.color]),
      ["dirty", DIRTY_COLOR],
    ];
    for (const [name, color] of fills) {
      for (const theme of ["light", "dark"] as const) {
        const chosen = labelFor(color, theme);
        const ratio = higherContrast(color, chosen);
        if (ratio < 4.5) failures.push(`${name} ${color} (${theme}) -> ${chosen}: ${ratio.toFixed(2)}:1`);
      }
    }
    expect(failures).toEqual([]);
  });
});

describe("label fitting", () => {
  /** The pre-cache ellipsis algorithm, kept verbatim as the reference. */
  function reference(ctx: { measureText(text: string): { width: number } }, text: string, max: number): string {
    if (ctx.measureText(text).width <= max) return text;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(`${text.slice(0, mid)}…`).width <= max) lo = mid;
      else hi = mid - 1;
    }
    return lo > 0 ? `${text.slice(0, lo)}…` : "";
  }

  test("fit keeps the exact output it had before the cache", () => {
    const texts = ["a.ts", "components/Button.tsx", "", "x", "very-long-file-name-with-many-characters.tsx", "src/views/treemap/paint.ts", "emoji-😀-name.ts", "a/b/c/d/e"];
    let mismatches = 0;
    for (const font of ["11px sans-serif", "600 11px sans-serif"]) {
      for (let max = -8; max <= 200; max += 7) {
        for (const text of texts) {
          const got = fit(measureCtx(font).ctx, text, max);
          const want = reference(measureCtx(font).ctx, text, max);
          if (got !== want) mismatches++;
        }
      }
    }
    expect(mismatches).toBe(0);
  });

  test("fit memoizes by text, max width and font", () => {
    const memo = measureCtx("11px memo");
    const first = fit(memo.ctx, "memo/component.tsx", 40);
    expect(memo.calls()).toBeGreaterThan(0);
    const measured = memo.calls();
    expect(fit(memo.ctx, "memo/component.tsx", 40)).toBe(first);
    expect(memo.calls()).toBe(measured);
    // A different width is a different entry.
    fit(memo.ctx, "memo/component.tsx", 80);
    expect(memo.calls()).toBeGreaterThan(measured);
    // A different font measures differently, so it must not reuse the entry.
    const bold = measureCtx("700 11px memo");
    fit(bold.ctx, "memo/component.tsx", 40);
    expect(bold.calls()).toBeGreaterThan(0);
  });

  test("the cache clears at 2000 entries instead of growing", () => {
    const cap = measureCtx("11px cap");
    fit(cap.ctx, "cache-sentinel.ts", 200);
    for (let i = 0; i < 2000; i++) fit(cap.ctx, `filler-${i}.ts`, 200);
    const before = cap.calls();
    // The sentinel was evicted by the clear, so this measures again.
    fit(cap.ctx, "cache-sentinel.ts", 200);
    expect(cap.calls()).toBeGreaterThan(before);
  });
});
