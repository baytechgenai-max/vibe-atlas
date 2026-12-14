import { expect, test } from "bun:test";
import { buildTree, directories, findNode, layoutTree, leaves, weightOf } from "../../frontend/src/treemap.ts";
import type { FileTuple } from "../src/types.ts";

const file = (p: string, lines: number, flags = 0, bytes = 0): FileTuple => [p, lines, bytes, 1, 0, 0, flags];

test("weights have a floor so tiny and binary files stay visible", () => {
  expect(weightOf(file("a.ts", 0))).toBe(3);
  expect(weightOf(file("a.ts", 120))).toBe(120);
  expect(weightOf(file("logo.bin", 0, 2, 4_000_000))).toBe(60); // binary: capped, no line count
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
