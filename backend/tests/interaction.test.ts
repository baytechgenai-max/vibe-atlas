/**
 * Pure interaction rules: hover dwell timing, touch long-press, the micro-tile rule, spatial
 * arrow navigation over the treemap, and the spoken description of a focused target.
 */
import { describe, expect, test } from "bun:test";
import type { AtlasSnapshot, FileTuple, Highlight } from "../../backend/src/types.ts";
import { createDwell, HOVER_DWELL, type Timers } from "../../frontend/src/core/dwell.ts";
import { createLongPress, LONG_PRESS } from "../../frontend/src/core/long-press.ts";
import { isDrawable, isMicro, microCluster } from "../../frontend/src/views/treemap/micro.ts";
import { navTargets, neighbor, targetKey, type NavTarget } from "../../frontend/src/views/treemap/spatial.ts";
import { hitTestLayout } from "../../frontend/src/views/treemap/layout.ts";
import { buildTree, directories, layoutTree, leaves, type TreeNode } from "../../frontend/src/treemap.ts";
import { describeHit } from "../../frontend/src/app/describe.ts";

/** A manual clock: timers fire only when the test advances time. */
function fakeTimers(): Timers & { advance(ms: number): void; pending(): number } {
  let now = 0;
  let nextId = 1;
  const queue = new Map<number, { at: number; callback: () => void }>();
  return {
    set(callback, ms) {
      const id = nextId++;
      queue.set(id, { at: now + ms, callback });
      return id;
    },
    clear(id) {
      queue.delete(id);
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let due: [number, { at: number; callback: () => void }] | null = null;
        for (const entry of queue) if (entry[1].at <= end && (!due || entry[1].at < due[1].at)) due = entry;
        if (!due) break;
        queue.delete(due[0]);
        now = due[1].at;
        due[1].callback();
      }
      now = end;
    },
    pending: () => queue.size,
  };
}

function dwellHarness() {
  const timers = fakeTimers();
  const changes: (string | null)[] = [];
  const dwell = createDwell<string>(HOVER_DWELL, timers, (a, b) => a === b, (value) => changes.push(value));
  return { timers, changes, dwell };
}

describe("hover dwell", () => {
  test("the card opens only after 140 ms on one target", () => {
    const { timers, changes, dwell } = dwellHarness();
    dwell.point("a");
    timers.advance(139);
    expect(changes).toEqual([]);
    timers.advance(1);
    expect(changes).toEqual(["a"]);
    expect(dwell.shown()).toBe("a");
  });

  test("sweeping across targets restarts the wait, so nothing strobes", () => {
    const { timers, changes, dwell } = dwellHarness();
    dwell.point("a");
    timers.advance(100);
    dwell.point("b");
    timers.advance(100);
    dwell.point("c");
    timers.advance(100);
    expect(changes).toEqual([]);
    timers.advance(40);
    expect(changes).toEqual(["c"]);
  });

  test("staying on the same target does not restart the wait", () => {
    const { timers, changes, dwell } = dwellHarness();
    dwell.point("a");
    timers.advance(100);
    dwell.point("a");
    timers.advance(40);
    expect(changes).toEqual(["a"]);
  });

  test("once open, switching targets is immediate", () => {
    const { timers, changes, dwell } = dwellHarness();
    dwell.point("a");
    timers.advance(140);
    dwell.point("b");
    expect(changes).toEqual(["a", "b"]);
  });

  test("a gutter shorter than 60 ms keeps the card, and the next tile shows at once", () => {
    const { timers, changes, dwell } = dwellHarness();
    dwell.point("a");
    timers.advance(140);
    dwell.point(null);
    timers.advance(59);
    dwell.point("b");
    timers.advance(200);
    expect(changes).toEqual(["a", "b"]);
  });

  test("leaving every target hides the card after 60 ms", () => {
    const { timers, changes, dwell } = dwellHarness();
    dwell.point("a");
    timers.advance(140);
    dwell.point(null);
    timers.advance(59);
    expect(dwell.shown()).toBe("a");
    timers.advance(1);
    expect(changes).toEqual(["a", null]);
    expect(dwell.shown()).toBeNull();
  });

  test("leaving before the card opens cancels it without a change event", () => {
    const { timers, changes, dwell } = dwellHarness();
    dwell.point("a");
    timers.advance(100);
    dwell.point(null);
    timers.advance(500);
    expect(changes).toEqual([]);
    expect(timers.pending()).toBe(0);
  });

  test("immediate (reduced motion, keyboard focus, touch peek) skips the open delay", () => {
    const { changes, dwell } = dwellHarness();
    dwell.point("a", true);
    expect(changes).toEqual(["a"]);
  });

  test("cancel drops pending timers and the shown card silently", () => {
    const { timers, changes, dwell } = dwellHarness();
    dwell.point("a");
    timers.advance(140);
    dwell.point(null);
    dwell.cancel();
    timers.advance(500);
    expect(changes).toEqual(["a"]);
    expect(dwell.shown()).toBeNull();
    expect(timers.pending()).toBe(0);
  });
});

describe("touch long-press", () => {
  function harness() {
    const timers = fakeTimers();
    const presses: [number, number][] = [];
    const press = createLongPress(LONG_PRESS, timers, (x, y) => presses.push([x, y]));
    return { timers, presses, press };
  }

  test("holding still for 500 ms fires once at the touch point", () => {
    const { timers, presses, press } = harness();
    press.down(40, 50);
    timers.advance(499);
    expect(presses).toEqual([]);
    timers.advance(1);
    expect(presses).toEqual([[40, 50]]);
    expect(press.active()).toBe(true);
    timers.advance(2000);
    expect(presses.length).toBe(1);
  });

  test("lifting after it fired claims the click; a short tap does not", () => {
    const { timers, press } = harness();
    press.down(0, 0);
    timers.advance(600);
    expect(press.up()).toBe(true);
    press.down(0, 0);
    timers.advance(200);
    expect(press.up()).toBe(false);
    timers.advance(1000);
    expect(press.active()).toBe(false);
  });

  test("moving past the 10 px slop cancels; jitter inside it does not", () => {
    const { timers, presses, press } = harness();
    press.down(100, 100);
    press.move(106, 107); // ~9.2 px
    timers.advance(500);
    expect(presses.length).toBe(1);
    press.up();
    press.down(100, 100);
    press.move(111, 100);
    timers.advance(1000);
    expect(presses.length).toBe(1);
    expect(press.up()).toBe(false);
  });

  test("cancel (pointercancel, scroll) forgets the press", () => {
    const { timers, presses, press } = harness();
    press.down(0, 0);
    press.cancel();
    timers.advance(1000);
    expect(presses).toEqual([]);
    expect(press.up()).toBe(false);
  });
});

describe("micro-tile rule", () => {
  test("short side under 8 px or area under 90 px² is micro", () => {
    expect(isMicro({ x: 0, y: 0, w: 7.9, h: 100 })).toBe(true);
    expect(isMicro({ x: 0, y: 0, w: 8, h: 11 })).toBe(true); // 88 px²
    expect(isMicro({ x: 0, y: 0, w: 9, h: 10 })).toBe(false); // 90 px²
    expect(isMicro({ x: 0, y: 0, w: 40, h: 40 })).toBe(false);
  });

  test("sub-pixel slivers are not drawn", () => {
    expect(isDrawable({ x: 0, y: 0, w: 0.5, h: 40 })).toBe(false);
    expect(isDrawable({ x: 0, y: 0, w: 0.6, h: 0.6 })).toBe(true);
  });

  const file = (p: string, lines: number): FileTuple => [p, lines, lines * 20, 0, 0, 0, 0];

  function laidOut(files: FileTuple[], w: number, h: number) {
    const root = buildTree(files);
    layoutTree(root, 0, 0, w, h, { header: 16, pad: 2 });
    return { root, layout: { root, dirs: directories(root), files: leaves(root), header: 16, pad: 2 } };
  }

  test("a micro file resolves to its directory; a micro file in the shown directory stays itself", () => {
    const files = [file("big.ts", 5000), file("lib/huge.ts", 5000), file("lib/tiny.ts", 3), file("dot.ts", 3)];
    const { root, layout } = laidOut(files, 400, 300);
    const tiny = layout.files.find((node) => node.path === "lib/tiny.ts")!;
    const dot = layout.files.find((node) => node.path === "dot.ts")!;
    expect(isMicro(tiny)).toBe(true);
    expect(isMicro(dot)).toBe(true);
    expect(microCluster(tiny, root)?.path).toBe("lib");
    expect(microCluster(dot, root)).toBeNull();

    const hit = hitTestLayout(layout, tiny.x + tiny.w / 2, tiny.y + tiny.h / 2);
    expect(hit).toEqual({ path: "lib", kind: "dir", micro: true });
    const dotHit = hitTestLayout(layout, dot.x + dot.w / 2, dot.y + dot.h / 2);
    expect(dotHit).toEqual({ path: "dot.ts", kind: "file" });
    const huge = layout.files.find((node) => node.path === "lib/huge.ts")!;
    expect(hitTestLayout(layout, huge.x + huge.w / 2, huge.y + huge.h / 2)).toEqual({ path: "lib/huge.ts", kind: "file" });
  });

  test("keyboard targets skip micro files but keep headers and readable files", () => {
    const files = [file("big.ts", 5000), file("lib/huge.ts", 5000), file("lib/tiny.ts", 3)];
    const { layout } = laidOut(files, 400, 300);
    const paths = navTargets(layout).map((target) => `${target.hit.kind}:${target.hit.path}`);
    expect(paths).toContain("dir:lib");
    expect(paths).toContain("file:lib/huge.ts");
    expect(paths).toContain("file:big.ts");
    expect(paths).not.toContain("file:lib/tiny.ts");
  });

  test("a headerless folder of micro files becomes one small-files cluster target", () => {
    const files = [file("big.ts", 50_000)];
    for (let i = 0; i < 20; i++) files.push(file(`tiny/f${i}.ts`, 30));
    const { root, layout } = laidOut(files, 400, 300);
    const tiny = layout.dirs.find((dir) => dir.path === "tiny")!;
    const tinyFiles = layout.files.filter((node) => node.path.startsWith("tiny/"));
    // Preconditions: the folder is too small for a header, and its files are micro but drawn.
    expect(tiny.header).toBe(0);
    expect(tinyFiles.every((node) => isMicro(node) && isDrawable(node))).toBe(true);

    const targets = navTargets(layout);
    expect(targets.some((target) => target.hit.path.startsWith("tiny/"))).toBe(false);
    const cluster = targets.find((target) => targetKey(target.hit) === "~dir:tiny")!;
    expect(cluster.hit).toEqual({ path: "tiny", kind: "dir", micro: true });
    for (const node of tinyFiles) {
      expect(node.x).toBeGreaterThanOrEqual(cluster.x - 1e-9);
      expect(node.y).toBeGreaterThanOrEqual(cluster.y - 1e-9);
      expect(node.x + node.w).toBeLessThanOrEqual(cluster.x + cluster.w + 1e-9);
      expect(node.y + node.h).toBeLessThanOrEqual(cluster.y + cluster.h + 1e-9);
    }
    // The keyboard target means what a click there means: open the folder.
    const center = hitTestLayout(layout, tinyFiles[0]!.x + tinyFiles[0]!.w / 2, tinyFiles[0]!.y + tinyFiles[0]!.h / 2);
    expect(center).toEqual(cluster.hit);
    expect(root.path).toBe("");
  });

  test("a folder with a header gets no cluster: its header already opens it", () => {
    const files = [file("big.ts", 5000), file("lib/huge.ts", 5000), file("lib/tiny.ts", 3)];
    const { layout } = laidOut(files, 400, 300);
    expect(navTargets(layout).some((target) => target.hit.micro)).toBe(false);
  });

  test("a cluster and its folder's header have different focus keys", () => {
    expect(targetKey({ path: "lib", kind: "dir", micro: true })).not.toBe(targetKey({ path: "lib", kind: "dir" }));
    expect(targetKey({ path: "lib", kind: "dir" })).not.toBe(targetKey({ path: "lib", kind: "file" }));
  });

  test("every drawn file is reachable by keyboard: its own tile, its folder's header or a cluster", () => {
    // Power-law sizes in nested folders, like the browser fixture: plenty of micro tiles.
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const folders = ["src/api", "src/core", "src/ui/widgets", "src/ui/pages", "lib/vendor", "docs", "tests/unit", "scripts/a/b"];
    const files: FileTuple[] = [];
    for (let i = 0; i < 600; i++) files.push(file(`${folders[i % folders.length]}/f${i}.ts`, Math.max(1, Math.floor(2000 * random() ** 6))));
    // A long tail of tiny packages: folders too small for a header band.
    for (let i = 0; i < 60; i++) for (let j = 0; j < 4; j++) files.push(file(`packages/p${i}/m${j}.ts`, 5 + ((i * 7 + j * 13) % 40)));
    let clusters = 0;
    for (const [w, h] of [[1280, 720], [900, 600], [390, 600], [240, 200]] as const) {
      const { root, layout } = laidOut(files, w, h);
      const targets = navTargets(layout);
      const keys = new Set(targets.map((target) => targetKey(target.hit)));
      const unreachable = layout.files.filter((node) => {
        if (!isDrawable(node) || node.parent === root) return false;
        if (keys.has(`file:${node.path}`)) return false;
        const dir = node.parent!;
        return !keys.has(`dir:${dir.path}`) && !keys.has(`~dir:${dir.path}`);
      });
      expect(unreachable.map((node) => node.path)).toEqual([]);
      clusters += targets.filter((target) => target.hit.micro).length;
      // A cluster box never covers another target (it falls back to its largest tile instead),
      // or arrows could not get into what it hides.
      const overlap = (a: NavTarget, b: NavTarget) =>
        Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1;
      const covered = targets.filter((a) => a.hit.micro && targets.some((b) => b !== a && overlap(a, b)));
      expect(covered.map((target) => target.hit.path)).toEqual([]);

      // And the arrows connect every target, clusters included.
      const seen = new Set([0]);
      const queue = [0];
      while (queue.length) {
        const from = queue.shift()!;
        for (const direction of ["left", "right", "up", "down"] as const) {
          const next = neighbor(targets, from, direction);
          if (next >= 0 && !seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
        }
      }
      expect(seen.size).toBe(targets.length);
    }
    // The sizes above must exercise the cluster path, or the test proves nothing about it.
    expect(clusters).toBeGreaterThan(0);
  });
});

describe("spatial arrow navigation", () => {
  const rect = (path: string, x: number, y: number, w: number, h: number, area?: NavTarget["area"]): NavTarget => ({
    hit: { path, kind: area ? "dir" : "file" },
    x,
    y,
    w,
    h,
    area,
  });
  const at = (targets: NavTarget[], path: string) => targets.findIndex((t) => t.hit.path === path);
  const go = (targets: NavTarget[], from: string, direction: "left" | "right" | "up" | "down") =>
    targets[neighbor(targets, at(targets, from), direction)]?.hit.path ?? null;

  // A 2x2 grid with 2 px gutters.
  const grid = [rect("tl", 0, 0, 100, 100), rect("tr", 102, 0, 100, 100), rect("bl", 0, 102, 100, 100), rect("br", 102, 102, 100, 100)];

  test("arrows move to the adjacent tile in a grid", () => {
    expect(go(grid, "tl", "right")).toBe("tr");
    expect(go(grid, "tl", "down")).toBe("bl");
    expect(go(grid, "br", "left")).toBe("bl");
    expect(go(grid, "br", "up")).toBe("tr");
  });

  test("the edge of the map returns -1 instead of wrapping", () => {
    expect(neighbor(grid, at(grid, "tl"), "left")).toBe(-1);
    expect(neighbor(grid, at(grid, "tl"), "up")).toBe(-1);
    expect(neighbor(grid, 99, "up")).toBe(-1);
  });

  test("a near neighbor in line beats a nearer-looking one off to the side", () => {
    const targets = [
      rect("a", 0, 100, 50, 50),
      rect("aligned", 60, 100, 50, 50), // 10 px right, same row
      rect("offset", 52, 0, 50, 40), // touching column, but far above
    ];
    expect(go(targets, "a", "right")).toBe("aligned");
  });

  test("of two tiles sharing an edge, the one beside the center wins", () => {
    const targets = [rect("tall", 0, 0, 50, 100), rect("upper", 52, 0, 50, 30), rect("lower", 52, 30, 50, 70)];
    expect(go(targets, "tall", "right")).toBe("lower");
  });

  test("ArrowDown on a header enters its directory at the first child", () => {
    const targets = [
      rect("src", 0, 0, 200, 18, { x: 0, y: 0, w: 200, h: 200 }),
      rect("src/a.ts", 102, 18, 98, 90),
      rect("src/b.ts", 2, 18, 98, 180),
      rect("other.ts", 0, 210, 200, 50),
    ];
    targets.sort((a, b) => a.y - b.y || a.x - b.x);
    expect(go(targets, "src", "down")).toBe("src/b.ts");
    expect(go(targets, "src/a.ts", "up")).toBe("src");
    expect(go(targets, "src/b.ts", "down")).toBe("other.ts");
  });

  test("navTargets lists targets in reading order", () => {
    const tree = buildTree([
      ["a/x.ts", 400, 1, 0, 0, 0, 0],
      ["a/y.ts", 300, 1, 0, 0, 0, 0],
      ["b.ts", 600, 1, 0, 0, 0, 0],
    ] as FileTuple[]);
    layoutTree(tree, 0, 0, 600, 400, { header: 16, pad: 2 });
    const targets = navTargets({ root: tree, dirs: directories(tree), files: leaves(tree), header: 16, pad: 2 });
    for (let i = 1; i < targets.length; i++) {
      const [a, b] = [targets[i - 1]!, targets[i]!];
      expect(a.y < b.y || (a.y === b.y && a.x <= b.x)).toBe(true);
    }
    expect(targets.length).toBe(4); // header a, a/x.ts, a/y.ts, b.ts
  });

  test("every target in a real layout can reach every other by arrows", () => {
    const files: FileTuple[] = [];
    for (let i = 0; i < 30; i++) files.push([`d${i % 4}/f${i}.ts`, 50 + i * 37, 1, 0, 0, 0, 0]);
    const tree = buildTree(files);
    layoutTree(tree, 0, 0, 900, 600, { header: 16, pad: 2 });
    const targets = navTargets({ root: tree, dirs: directories(tree), files: leaves(tree), header: 16, pad: 2 });
    const seen = new Set([0]);
    const queue = [0];
    while (queue.length) {
      const from = queue.shift()!;
      for (const direction of ["left", "right", "up", "down"] as const) {
        const next = neighbor(targets, from, direction);
        if (next >= 0 && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    expect(seen.size).toBe(targets.length);
  });
});

describe("describeHit", () => {
  const snapshot = {
    version: 1,
    name: "fixture",
    root: "/tmp/fixture",
    scannedAt: 0,
    git: { isRepo: true, branch: "main", churnDays: 30, commitsScanned: 1 },
    totals: { files: 3, lines: 801, bytes: 1, truncated: 0, dirty: 1 },
    languages: [{ name: "TypeScript", color: "#3178c6" }],
    files: [
      ["src/main.ts", 770, 1, 0, 0, 0, 1],
      ["src/one.ts", 1, 1, 0, 0, 0, 0],
      ["logo.png", 0, 1, 0, 0, 0, 2],
    ] as FileTuple[],
    highlights: [],
  } as unknown as AtlasSnapshot;
  const tree: TreeNode = buildTree(snapshot.files);
  const highlights = new Map<string, Highlight>([["src/main.ts", { path: "src/main.ts", kind: "editing" } as Highlight]]);
  const state = { snapshot, tree, highlights };

  test("a file reads path, lines, language, dirty and agent state", () => {
    expect(describeHit(state, { path: "src/main.ts", kind: "file" })).toBe(
      "src/main.ts, 770 lines, TypeScript, uncommitted, agent editing",
    );
    expect(describeHit(state, { path: "src/one.ts", kind: "file" })).toBe("src/one.ts, 1 line, TypeScript");
    expect(describeHit(state, { path: "logo.png", kind: "file" })).toBe("logo.png, binary, TypeScript");
  });

  test("a directory reads as a folder with its file count", () => {
    expect(describeHit(state, { path: "src", kind: "dir" })).toBe("src/, folder, 2 files");
    expect(describeHit(state, { path: "", kind: "dir" })).toBe("fixture/, folder, 3 files");
  });

  test("a small-files cluster says what it is and how to reach the files", () => {
    expect(describeHit(state, { path: "src", kind: "dir", micro: true })).toBe(
      "src/, small files, 2 files, Enter opens the folder",
    );
  });
});
