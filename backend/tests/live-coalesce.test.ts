import { describe, expect, test } from "bun:test";
import {
  ALWAYS_IGNORED,
  COALESCE_DEFAULTS,
  Coalescer,
  PLAIN_IGNORED,
  classify,
  diffStatus,
  eventPath,
} from "../src/live-coalesce.ts";

describe("eventPath (ignore rules)", () => {
  test("drops .git and node_modules at any depth, in a git repository too", () => {
    expect(eventPath(".git/index", ALWAYS_IGNORED)).toBeNull();
    expect(eventPath(".git", ALWAYS_IGNORED)).toBeNull();
    expect(eventPath("node_modules/react/index.js", ALWAYS_IGNORED)).toBeNull();
    expect(eventPath("packages/web/node_modules/x/y.js", ALWAYS_IGNORED)).toBeNull();
    expect(eventPath("sub/.git/HEAD", ALWAYS_IGNORED)).toBeNull();
  });

  test("inside git, build output is left to .gitignore (a committed build/ folder still counts)", () => {
    expect(eventPath("build/gen.ts", ALWAYS_IGNORED)).toBe("build/gen.ts");
    expect(eventPath("dist/index.js", ALWAYS_IGNORED)).toBe("dist/index.js");
  });

  test("outside git, build and dependency folders are dropped like the scanner's walk", () => {
    for (const name of ["dist/a.js", "build/x", "target/debug/app", ".next/cache/x", "src/__pycache__/m.pyc", ".venv/lib/x.py", "coverage/lcov.info"]) {
      expect(eventPath(name, PLAIN_IGNORED)).toBeNull();
    }
    expect(eventPath("src/app.ts", PLAIN_IGNORED)).toBe("src/app.ts");
    // Only whole segments match: a file named like an ignored folder is not inside one.
    expect(eventPath("src/dist.ts", PLAIN_IGNORED)).toBe("src/dist.ts");
    expect(eventPath("node_modules_notes.md", PLAIN_IGNORED)).toBe("node_modules_notes.md");
  });

  test("normalizes Windows separators and refuses names that leave the root", () => {
    expect(eventPath("src\\app.ts", ALWAYS_IGNORED)).toBe("src/app.ts");
    expect(eventPath("src\\node_modules\\x.js", ALWAYS_IGNORED)).toBeNull();
    expect(eventPath("./src/app.ts", ALWAYS_IGNORED)).toBe("src/app.ts");
    expect(eventPath("src/", ALWAYS_IGNORED)).toBe("src");
    expect(eventPath("../outside.ts", ALWAYS_IGNORED)).toBeNull();
    expect(eventPath("src/../../x", ALWAYS_IGNORED)).toBeNull();
    expect(eventPath("/etc/passwd", ALWAYS_IGNORED)).toBeNull();
    expect(eventPath("", ALWAYS_IGNORED)).toBeNull();
    expect(eventPath(null, ALWAYS_IGNORED)).toBeNull();
  });
});

describe("Coalescer", () => {
  const options = { quietMs: 100, maxWaitMs: 1000, burstSize: 10, burstQuietMs: 500, burstMaxMs: 5000, maxPaths: 50 };

  test("hands a batch over after a quiet gap, each path once, sorted", () => {
    const c = new Coalescer(options);
    expect(c.wakeAt()).toBe(-1);
    c.add("b.ts", 0);
    c.add("a.ts", 20);
    c.add("b.ts", 40);
    expect(c.wakeAt()).toBe(140);
    expect(c.due(139)).toBeNull();
    expect(c.due(140)).toEqual({ paths: ["a.ts", "b.ts"], overflow: false, events: 3 });
    expect(c.pending).toBe(false);
    expect(c.due(10_000)).toBeNull();
  });

  test("a steady trickle is still handed over every maxWaitMs, never starved", () => {
    const c = new Coalescer(options);
    const handed: number[] = [];
    for (let t = 0; t <= 3000; t += 50) {
      c.add(`f${t % 5}.ts`, t);
      if (c.due(t)) handed.push(t);
    }
    // The next batch starts with the event after a hand-over: 1000, then 1050 + 1000.
    expect(handed).toEqual([1000, 2050]);
  });

  test("a burst is held back until it goes quiet for burstQuietMs", () => {
    const c = new Coalescer(options);
    for (let i = 0; i < 40; i++) c.add(`gen/${i}.ts`, i * 10); // 40 paths in 400 ms
    expect(c.wakeAt()).toBe(390 + 500);
    expect(c.due(889)).toBeNull(); // quiet for 499 ms only: still held
    const batch = c.due(890)!;
    expect(batch.paths.length).toBe(40);
    expect(batch.overflow).toBe(false);
  });

  test("a burst that never stops is handed over at burstMaxMs", () => {
    const c = new Coalescer(options);
    let batch = null;
    let t = 0;
    for (; t < 10_000 && !batch; t += 100) {
      c.add(`x/${t}.ts`, t);
      batch = c.due(t);
    }
    expect(batch).not.toBeNull();
    expect(t - 100).toBe(5000);
  });

  test("past maxPaths the batch stops collecting names and is marked overflow (bounded memory)", () => {
    const c = new Coalescer(options);
    for (let i = 0; i < 10_000; i++) c.add(`n/${i}`, 0);
    const batch = c.flush()!;
    expect(batch.overflow).toBe(true);
    expect(batch.paths).toEqual([]);
    expect(batch.events).toBe(10_000);
  });

  test("an event without a name marks the batch overflow", () => {
    const c = new Coalescer(options);
    c.add("a.ts", 0);
    c.add(null, 1);
    const batch = c.flush()!;
    expect(batch.overflow).toBe(true);
    expect(batch.paths).toEqual([]);
  });

  test("defaults are sane: a quick edit shows within 200 ms, a burst waits for quiet", () => {
    expect(COALESCE_DEFAULTS.quietMs).toBeLessThanOrEqual(200);
    expect(COALESCE_DEFAULTS.burstQuietMs).toBeGreaterThan(COALESCE_DEFAULTS.quietMs);
    expect(COALESCE_DEFAULTS.maxPaths).toBeGreaterThan(COALESCE_DEFAULTS.burstSize);
  });
});

describe("classify (git decides what changed)", () => {
  test("uncommitted paths pulse, untouched clean and ignored paths do not", () => {
    const known = new Set<string>();
    const result = classify(["a.ts", "clean.ts", "ignored.log"], new Set(["a.ts"]), known, 24);
    expect(result).toEqual({ pulse: ["a.ts"], dropped: 0 });
    expect([...known]).toEqual(["a.ts"]);
  });

  test("an edit undone (uncommitted, then clean again) pulses once and leaves the known set", () => {
    const known = new Set(["a.ts"]);
    expect(classify(["a.ts"], new Set(), known, 24).pulse).toEqual(["a.ts"]);
    expect(known.size).toBe(0);
    // A second event on the now-clean file is a checkout-style rewrite: nothing.
    expect(classify(["a.ts"], new Set(), known, 24).pulse).toEqual([]);
  });

  test("a git checkout rewriting thousands of clean files pulses nothing", () => {
    const paths = Array.from({ length: 5000 }, (_, i) => `src/${i}.ts`);
    const result = classify(paths, new Set(), new Set(), 24);
    expect(result).toEqual({ pulse: [], dropped: 0 });
  });

  test("past the cap, pulses are counted, not returned", () => {
    const paths = Array.from({ length: 30 }, (_, i) => `f${String(i).padStart(2, "0")}.ts`);
    const result = classify(paths, new Set(paths), new Set(), 24);
    expect(result.pulse.length).toBe(24);
    expect(result.pulse[0]).toBe("f00.ts");
    expect(result.dropped).toBe(6);
  });
});

describe("diffStatus (polling fallback)", () => {
  test("new, gone and re-edited uncommitted files are changes; same stamps are not", () => {
    const before = new Map([["a.ts", "1:10"], ["b.ts", "2:20"], ["c.ts", "3:30"]]);
    const after = new Map([["a.ts", "1:10"], ["b.ts", "2:21"], ["d.ts", "4:40"]]);
    expect(diffStatus(before, after)).toEqual(["b.ts", "c.ts", "d.ts"]);
    expect(diffStatus(after, after)).toEqual([]);
  });
});
