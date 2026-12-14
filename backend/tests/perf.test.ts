/**
 * Performance guards. These assert ceilings, not benchmarks: a slow laptop or CI runner should
 * still pass them, but an accidental per-file full read or a quadratic loop will not.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildTree, layoutTree, leaves, squarify } from "../../frontend/src/treemap.ts";
import { scanRepo } from "../src/scanner.ts";
import { removeTempDir } from "./support/tmp.ts";

let tmp: string;
let big: string;

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-perf-")));
  big = path.join(tmp, "big");
  for (let d = 0; d < 30; d++) {
    const dir = path.join(big, `pkg${d}`, "src");
    fs.mkdirSync(dir, { recursive: true });
    for (let f = 0; f < 100; f++) {
      const body = `export const value${f} = ${f};\n`.repeat(5 + (f % 40));
      fs.writeFileSync(path.join(dir, `file${f}.ts`), body);
    }
  }
  // Writing (and removing) the 3,000 files passed bun's 5 s hook default at a load average of
  // ~50 on 2026-12-15. The ceilings below time the scan itself, not this setup.
}, 60_000);

afterAll(() => {
  removeTempDir(tmp);
}, 60_000);

describe("performance ceilings", () => {
  test("scans 3,000 files without git in under 4 seconds", async () => {
    const started = performance.now();
    const snapshot = await scanRepo(big);
    const elapsed = performance.now() - started;
    expect(snapshot.files.length).toBe(3000);
    expect(snapshot.git.isRepo).toBe(false);
    expect(elapsed).toBeLessThan(4000);
  });

  test("capping the file count keeps the scan fast on huge trees", async () => {
    const started = performance.now();
    const snapshot = await scanRepo(big, { maxFiles: 100 });
    const elapsed = performance.now() - started;
    expect(snapshot.files.length).toBe(100);
    expect(snapshot.totals.truncated).toBe(2900);
    expect(elapsed).toBeLessThan(2000);
  });

  test("lays out 4,000 tiles under 200 ms", async () => {
    const files = Array.from({ length: 4000 }, (_, i): [string, number, number, number, number, number, number] => [
      `pkg${i % 40}/src/file${i}.ts`, 10 + (i % 500), 0, 1, i % 7, 0, 0,
    ]);
    const tree = buildTree(files);
    const started = performance.now();
    layoutTree(tree, 0, 0, 1200, 800, { header: 16, pad: 2 });
    const elapsed = performance.now() - started;
    expect(leaves(tree).length).toBe(4000);
    expect(elapsed).toBeLessThan(200);
    for (const node of leaves(tree)) {
      expect(node.w).toBeGreaterThanOrEqual(0);
      expect(node.h).toBeGreaterThanOrEqual(0);
      expect(node.x + node.w).toBeLessThanOrEqual(1200.5);
      expect(node.y + node.h).toBeLessThanOrEqual(800.5);
    }
  });

  test("squarify preserves total area and stays inside its box", () => {
    const weights = [500, 300, 120, 40, 20, 12, 5, 2, 1];
    for (const [w, h] of [[800, 400], [400, 800], [100, 100], [1000, 30]]) {
      const rects = squarify(weights, 0, 0, w!, h!);
      const total = weights.reduce((a, b) => a + b, 0);
      let area = 0;
      for (const r of rects) {
        area += r.w * r.h;
        expect(r.x).toBeGreaterThanOrEqual(-1e-6);
        expect(r.y).toBeGreaterThanOrEqual(-1e-6);
        expect(r.x + r.w).toBeLessThanOrEqual(w! + 1e-6);
        expect(r.y + r.h).toBeLessThanOrEqual(h! + 1e-6);
      }
      expect(Math.abs(area - w! * h!)).toBeLessThan(total * 0.02);
    }
  });
});
