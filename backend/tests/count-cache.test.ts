/**
 * Line counts reused across rescans (`count-cache.ts`): a file is read again whenever its stamp
 * changed, even at the same size, and a file written too recently is never vouched for.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test, setSystemTime } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CountCache, SETTLED_MS, countCache, type FileStamp } from "../src/count-cache.ts";
import { scanRepo } from "../src/scanner.ts";
import type { AtlasSnapshot } from "../src/types.ts";
import { removeTempDir } from "./support/tmp.ts";

const stamp = (bytes: number, t: number, ino = 1): FileStamp => ({ bytes, ino, mtimeMs: t, ctimeMs: t });

describe("CountCache", () => {
  test("reuses a count only for an identical stamp", () => {
    const cache = new CountCache();
    const first = cache.begin("/r", 100, 10_000);
    first.put("a", stamp(6, 1_000), 3, 0);
    cache.finish("/r", 100, first);
    const second = cache.begin("/r", 100, 20_000);
    expect(second.get("a", stamp(6, 1_000))).toEqual(expect.objectContaining({ lines: 3, flags: 0 }));
    expect(second.get("a", stamp(7, 1_000))).toBeUndefined(); // size
    expect(second.get("a", stamp(6, 1_001))).toBeUndefined(); // modification time
    expect(second.get("a", { ...stamp(6, 1_000), ctimeMs: 1_001 })).toBeUndefined(); // change time
    expect(second.get("a", stamp(6, 1_000, 2))).toBeUndefined(); // another inode (replaced)
    expect(cache.begin("/r", 200, 20_000).get("a", stamp(6, 1_000))).toBeUndefined(); // another read limit
  });

  test("never records a file written within the settling time of the read", () => {
    const cache = new CountCache();
    const session = cache.begin("/r", 100, 10_000);
    session.put("fresh", stamp(6, 10_000 - SETTLED_MS + 1), 3, 0);
    session.put("settled", stamp(6, 10_000 - SETTLED_MS - 1), 3, 0);
    expect([...session.next.keys()]).toEqual(["settled"]);
  });

  test("keeps only what the last scan counted, for a bounded number of directories", () => {
    const cache = new CountCache(2);
    for (const root of ["/a", "/b", "/c"]) {
      const s = cache.begin(root, 100, 10_000);
      s.put("x", stamp(1, 0), 1, 0);
      cache.finish(root, 100, s);
    }
    expect(cache.size).toBe(2);
    expect(cache.begin("/a", 100, 10_000).get("x", stamp(1, 0))).toBeUndefined();
    const again = cache.begin("/c", 100, 10_000);
    cache.finish("/c", 100, again); // counted nothing this time
    expect(cache.begin("/c", 100, 10_000).get("x", stamp(1, 0))).toBeUndefined();
  });
});

describe("scans reuse counts of unchanged files", () => {
  let dir: string;
  const lines = (s: AtlasSnapshot) => Object.fromEntries(s.files.map((f) => [f[0], f[1]]));
  const stampOf = (rel: string): FileStamp => {
    const s = fs.lstatSync(path.join(dir, rel));
    return { bytes: s.size, ino: s.ino, mtimeMs: s.mtimeMs, ctimeMs: s.ctimeMs };
  };

  beforeAll(() => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-counts-")));
    fs.writeFileSync(path.join(dir, "a.txt"), "1\n2\n3\n");
    fs.writeFileSync(path.join(dir, "b.txt"), "x\n");
  });
  afterEach(() => setSystemTime());
  afterAll(() => removeTempDir(dir));

  test("a file just written is counted but not vouched for", async () => {
    expect(lines(await scanRepo(dir))).toEqual({ "a.txt": 3, "b.txt": 1 });
    expect(countCache.begin(dir, 512 * 1024).get("a.txt", stampOf("a.txt"))).toBeUndefined();
  });

  test("a settled file is reused, and read again once rewritten at the same size", async () => {
    // Pretend the scans run well after the files were written.
    setSystemTime(new Date(Date.now() + 10 * SETTLED_MS));
    expect(lines(await scanRepo(dir))).toEqual({ "a.txt": 3, "b.txt": 1 });
    expect(countCache.begin(dir, 512 * 1024).get("a.txt", stampOf("a.txt"))?.lines).toBe(3);
    fs.writeFileSync(path.join(dir, "a.txt"), "12345\n"); // six bytes again, one line
    expect(lines(await scanRepo(dir))).toEqual({ "a.txt": 1, "b.txt": 1 });
    fs.rmSync(path.join(dir, "a.txt"));
    fs.writeFileSync(path.join(dir, "a.txt"), "\n\n\n\n\n\n"); // replaced: new inode, six lines
    expect(lines(await scanRepo(dir))).toEqual({ "a.txt": 6, "b.txt": 1 });
  });
});
