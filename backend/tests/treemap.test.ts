import { expect, test } from "bun:test";
import { LOCKFILE_MAX_WEIGHT, ROWS_ASPECT_SLACK, STICKY_ORDER_SHARE, buildTree, squarify, directories, findNode, layoutTree, leaves, weightOf } from "../../frontend/src/treemap.ts";
import type { FileTuple } from "../src/types.ts";

const file = (p: string, lines: number, flags = 0, bytes = 0): FileTuple => [p, lines, bytes, 1, 0, 0, flags];

test("weights have a floor so tiny and binary files stay visible", () => {
  expect(weightOf(file("a.ts", 0))).toBe(3);
  expect(weightOf(file("a.ts", 120))).toBe(120);
  expect(weightOf(file("logo.bin", 0, 2, 4_000_000))).toBe(60); // binary: capped, no line count
});

test("lockfiles are sized down to a cap, so they do not crowd out the code (new-user review item 13)", () => {
  expect(weightOf(file("pnpm-lock.yaml", 9_000))).toBe(LOCKFILE_MAX_WEIGHT);
  expect(weightOf(file("web/package-lock.json", 40_000))).toBe(LOCKFILE_MAX_WEIGHT);
  for (const name of ["yarn.lock", "bun.lock", "Cargo.lock", "poetry.lock", "uv.lock", "go.sum", "composer.lock", "Gemfile.lock"]) {
    expect(weightOf(file(`x/${name}`, 5_000))).toBe(LOCKFILE_MAX_WEIGHT);
  }
  expect(weightOf(file("yarn.lock", 50))).toBe(50); // small lockfiles keep their size
  // Not lockfiles: similar names keep their full line count.
  expect(weightOf(file("docs/lockfile-format.md", 900))).toBe(900);
  expect(weightOf(file("src/package-lock.ts", 900))).toBe(900);
  // A 9,000-line lockfile next to 1,000 lines of code no longer takes most of the folder.
  const tree = buildTree([file("pnpm-lock.yaml", 9_000), file("src/index.ts", 1_000)]);
  expect(tree.children?.map((c) => c.name)).toEqual(["src", "pnpm-lock.yaml"]);
});

test("buildTree groups files, sums weights and sorts children by weight", () => {
  const tree = buildTree([file("src/small.ts", 5), file("src/big.ts", 500), file("README.md", 10)]);
  expect(tree.children?.map((c) => c.name)).toEqual(["src", "README.md"]);
  expect(tree.children?.[0]?.weight).toBe(505);
  expect(tree.weight).toBe(515);
  expect(tree.children?.[0]?.children?.map((c) => c.name)).toEqual(["big.ts", "small.ts"]);
  expect(tree.children?.[0]?.parent).toBe(tree);
});

test("single-child directory chains collapse into one label", () => {
  const tree = buildTree([file("a/b/c/deep.ts", 10)]);
  const collapsed = tree.children?.[0];
  expect(collapsed?.name).toBe("a/b/c");
  expect(collapsed?.path).toBe("a/b/c");
  expect(collapsed?.children?.map((c) => c.name)).toEqual(["deep.ts"]);
});

test("findNode returns the exact node or the deepest directory containing the path", () => {
  const tree = buildTree([file("src/api/users.ts", 10), file("src/app.ts", 20), file("README.md", 5)]);
  expect(findNode(tree, "")).toBe(tree);
  expect(findNode(tree, "src/api/users.ts").file?.[0]).toBe("src/api/users.ts");
  expect(findNode(tree, "src").name).toBe("src");
  expect(findNode(tree, "src/api/missing.ts").path).toBe("src/api");
  expect(findNode(tree, "nope/nothing.ts")).toBe(tree);
});

test("layout covers the box, keeps tiles disjoint and collects leaves in draw order", () => {
  const tree = buildTree([file("src/a.ts", 300), file("src/b.ts", 200), file("docs/c.md", 100)]);
  layoutTree(tree, 0, 0, 600, 400, { header: 16, pad: 2 });
  const files = leaves(tree);
  expect(files.map((f) => f.name)).toEqual(["a.ts", "b.ts", "c.md"]);
  for (const node of files) {
    expect(node.x + node.w).toBeLessThanOrEqual(600 + 1e-6);
    expect(node.y + node.h).toBeLessThanOrEqual(400 + 1e-6);
  }
  for (let i = 0; i < files.length; i++) {
    for (let j = i + 1; j < files.length; j++) {
      const a = files[i]!;
      const b = files[j]!;
      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      expect(overlapX <= 0.001 || overlapY <= 0.001).toBe(true);
    }
  }
  expect(directories(tree).map((d) => d.name).sort()).toEqual(["docs", "src"]);
});

test("an empty tree lays out without producing leaves", () => {
  const tree = buildTree([]);
  layoutTree(tree, 0, 0, 100, 100, { header: 16, pad: 2 });
  expect(leaves(tree)).toEqual([]);
  expect(tree.weight).toBe(0);
});

test("a refresh keeps near-tied siblings in their previous order, so the map does not jump", () => {
  // Two folders of almost the same size: one added line makes the smaller one the larger.
  const before = [file("reconciler/a.js", 1000), file("devtools/b.js", 1002), file("small/c.js", 10)];
  const after = [file("reconciler/a.js", 1004), file("devtools/b.js", 1002), file("small/c.js", 10)];
  const names = (root: ReturnType<typeof buildTree>) => root.children!.map((c) => c.name);
  const first = buildTree(before);
  expect(names(first)).toEqual(["devtools", "reconciler", "small"]);
  // Without the previous tree the order flips (pure weight order)...
  expect(names(buildTree(after))).toEqual(["reconciler", "devtools", "small"]);
  // ...with it, the near tie keeps its place.
  expect(names(buildTree(after, first))).toEqual(["devtools", "reconciler", "small"]);
  // A real change in size still reorders.
  const grown = [file("reconciler/a.js", Math.ceil(1002 * (1 + STICKY_ORDER_SHARE)) + 10), file("devtools/b.js", 1002), file("small/c.js", 10)];
  expect(names(buildTree(grown, first))).toEqual(["reconciler", "devtools", "small"]);
  // New siblings take their place by weight.
  const added = [...after, file("huge/d.js", 5000)];
  expect(names(buildTree(added, first))).toEqual(["huge", "devtools", "reconciler", "small"]);
});

test("a refresh that barely changes weights keeps the squarified rows, so tiles stay put", () => {
  const options = { header: 16, pad: 2 };
  const names = ["a", "b", "c", "d", "e", "f", "g"];
  const base = [900, 880, 610, 400, 390, 120, 60];
  const filesOf = (weights: number[]) => weights.map((w, i) => file(`${names[i]}/x.ts`, w));
  const rowsOf = (weights: number[], previous?: ReturnType<typeof buildTree>) => {
    const tree = buildTree(filesOf(weights), previous);
    layoutTree(tree, 0, 0, 640, 400, options);
    return tree;
  };
  // Find a small change (one folder grows by under 5%) that changes the greedy rows on its own.
  const first = rowsOf(base);
  let found: number[] | null = null;
  for (let k = 0; k < base.length && !found; k++) {
    for (let step = 1; step <= 40 && !found; step++) {
      const next = [...base];
      next[k] = Math.round(base[k]! * (1 + step / 1000));
      const fresh = rowsOf(next);
      const sameOrder = fresh.children!.every((c, i) => c.path === first.children![i]!.path);
      if (sameOrder && JSON.stringify(fresh.rows!.ends) !== JSON.stringify(first.rows!.ends)) found = next;
    }
  }
  expect(found).not.toBeNull();
  // With the previous tree, the rows are the old ones and every folder stays where it was.
  const kept = rowsOf(found!, first);
  expect(kept.rows!.ends).toEqual(first.rows!.ends);
  kept.children!.forEach((child, i) => {
    const was = first.children![i]!;
    expect(Math.abs(child.x - was.x) + Math.abs(child.y - was.y)).toBeLessThan(12);
  });
  // The legend gaining a row (the box 20 px shorter) keeps the rows; a real resize lays out
  // afresh, and many small steps cannot drift (the rows remember the shape they were made for).
  layoutTree(kept, 0, 0, 640, 380, options);
  expect(kept.rows!.ends).toEqual(first.rows!.ends);
  expect(kept.rows!.aspect).toBeCloseTo(first.rows!.aspect);
  layoutTree(kept, 0, 0, 400, 640, options);
  expect(kept.rows!.aspect).toBeCloseTo(400 / 640);
  for (let h = 400; h <= 560; h += 10) layoutTree(kept, 0, 0, 640, h, options);
  expect(Math.abs(kept.rows!.aspect - 640 / 560)).toBeLessThanOrEqual(ROWS_ASPECT_SLACK * kept.rows!.aspect);
});

test("given rows, squarify keeps their direction even when a nearly square box tips the other way", () => {
  const weights = [50, 30, 20];
  const out = { ends: [] as number[], across: [] as boolean[] };
  const first = squarify(weights, 0, 0, 100.4, 100, { out });
  expect(out.across[0]).toBe(true); // wider than tall: the first row is a column
  // The same weights in a box a hair taller than wide: greedy turns the first row around...
  const greedy = squarify(weights, 0, 0, 100, 100.4);
  expect(greedy[0]!.w > greedy[0]!.h).not.toBe(first[0]!.w > first[0]!.h);
  // ...the hint does not.
  const kept = squarify(weights, 0, 0, 100, 100.4, { use: out });
  expect(kept[0]!.w > kept[0]!.h).toBe(first[0]!.w > first[0]!.h);
  expect(Math.abs(kept[1]!.x - first[1]!.x) + Math.abs(kept[1]!.y - first[1]!.y)).toBeLessThan(1);
});
