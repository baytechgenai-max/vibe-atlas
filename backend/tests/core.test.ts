import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { rankHotspots, summarize, summaryText } from "../src/insights.ts";
import { LANGUAGES, languageIndexFor } from "../src/languages.ts";
import { countLines, looksBinary, parseChurn, parseStatus, scanRepo } from "../src/scanner.ts";
import { AtlasStore, isInside, MAX_CACHED_SCANS } from "../src/store.ts";
import { FLAG_BINARY, FLAG_DIRTY, FLAG_ESTIMATED, type AtlasSnapshot, type FileTuple } from "../src/types.ts";
import { canSymlink } from "./support/symlinks.ts";
import { removeTempDir } from "./support/tmp.ts";

let tmp: string;
let repo: string;
let plain: string;
let outside: string;

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    stdio: "ignore",
  });
}

function write(root: string, rel: string, content: string | Buffer): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

const fileOf = (snapshot: AtlasSnapshot, rel: string): FileTuple | undefined => snapshot.files.find((f) => f[0] === rel);

beforeAll(() => {
  // `.native`: on Windows the JS realpath keeps 8.3 short names (`RUNNER~1`) that the store and
  // scanner (native realpath) expand, so a key built from it would never match theirs.
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-test-")));
  repo = path.join(tmp, "repo");
  plain = path.join(tmp, "plain");
  outside = path.join(tmp, "outside");

  // A git repository with history, an ignored file, a binary, and uncommitted work.
  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  write(repo, ".gitignore", "ignored.log\nnode_modules/\n");
  write(repo, "src/app.ts", "export const a = 1;\n".repeat(120));
  write(repo, "src/util.ts", "export const b = 2;\n".repeat(10));
  write(repo, "README.md", "# Demo\n\nHello\n");
  write(repo, "assets/logo.bin", Buffer.from([0, 1, 2, 3, 0, 255]));
  write(repo, "src/名前 with space.py", "print('hi')\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  for (let i = 0; i < 3; i++) {
    fs.appendFileSync(path.join(repo, "src/app.ts"), `export const c${i} = ${i};\n`);
    git(repo, "commit", "-q", "-am", `change ${i}`);
  }
  write(repo, "ignored.log", "noise\n");
  write(repo, "node_modules/pkg/index.js", "module.exports = 1;\n");
  write(repo, "src/new-file.ts", "export const fresh = true;\n"); // untracked
  fs.appendFileSync(path.join(repo, "src/util.ts"), "// edited\n"); // modified

  // A directory that is not a git repository.
  fs.mkdirSync(plain);
  write(plain, "main.go", "package main\n\nfunc main() {}\n");
  write(plain, "node_modules/dep/x.js", "x\n");
  write(plain, "docs/guide.md", "guide\n");

  fs.mkdirSync(outside);
  write(outside, "secret.txt", "do not read\n");
  if (canSymlink) fs.symlinkSync(path.join(outside, "secret.txt"), path.join(repo, "src", "link-out.txt"));
});

afterAll(() => {
  removeTempDir(tmp);
});

describe("pure helpers", () => {
  test("countLines counts a final line without a newline", () => {
    expect(countLines(Buffer.from(""))).toBe(0);
    expect(countLines(Buffer.from("a"))).toBe(1);
    expect(countLines(Buffer.from("a\n"))).toBe(1);
    expect(countLines(Buffer.from("a\nb"))).toBe(2);
    expect(countLines(Buffer.from("a\n\nb\n"))).toBe(3);
  });

  test("looksBinary detects NUL bytes", () => {
    expect(looksBinary(Buffer.from("plain text"))).toBe(false);
    expect(looksBinary(Buffer.from([65, 0, 66]))).toBe(true);
  });

  test("countLines and looksBinary agree with a byte-by-byte reference on any view", () => {
    const reference = (b: Uint8Array): number => {
      let n = 0;
      for (const byte of b) if (byte === 10) n++;
      return b.length === 0 ? 0 : b[b.length - 1] === 10 ? n : n + 1;
    };
    const text = Buffer.from("one\ntwo\n\nthree\nfour");
    // A plain Uint8Array and a view at an offset into a larger buffer count only their own bytes.
    const backing = Buffer.concat([Buffer.from("x\nx\n"), text, Buffer.from("\n\n\n")]);
    const view = new Uint8Array(backing.buffer, backing.byteOffset + 4, text.length);
    for (const input of [text, new Uint8Array(text), view, text.subarray(0, 8), text.subarray(3, 4)]) {
      expect(countLines(input)).toBe(reference(input));
    }
    // Every alignment and a tail of 0-3 bytes, with bytes that differ from "\n" (0x0a) by one
    // bit or by a borrow (0x0b, 0x09, 0x8a, 0x00, 0xff), which a word-at-a-time count must not take
    // for newlines.
    const alphabet = [10, 10, 11, 9, 0x8a, 0, 0xff, 65];
    let seed = 7;
    const backingBytes = new Uint8Array(64);
    for (let round = 0; round < 400; round++) {
      for (let j = 0; j < backingBytes.length; j++) {
        seed = (seed * 1103515245 + 12345) >>> 0;
        backingBytes[j] = alphabet[(seed >>> 16) % alphabet.length]!;
      }
      const offset = round % 4;
      const length = (round * 7) % 57;
      const slice = backingBytes.subarray(offset, offset + length);
      expect(countLines(slice)).toBe(reference(slice));
    }
    // The binary check looks at the first 8000 bytes only.
    const late = Buffer.alloc(9000, 65);
    late[8000] = 0;
    expect(looksBinary(late)).toBe(false);
    late[7999] = 0;
    expect(looksBinary(late)).toBe(true);
    expect(looksBinary(new Uint8Array(late))).toBe(true);
    expect(looksBinary(new Uint8Array(0))).toBe(false);
  });

  test("a plain-folder walk finds every file in a wide, deep tree and skips dependency folders", async () => {
    // More folders than the walk reads at once, nested and side by side.
    const dir = path.join(tmp, "wide-tree");
    const expected: string[] = [];
    for (let a = 0; a < 12; a++) {
      for (let b = 0; b < 5; b++) {
        const rel = `a${a}/b${b}/deep/f${a}-${b}.ts`;
        write(dir, rel, "x\n");
        expected.push(rel);
      }
      write(dir, `a${a}/node_modules/dep/index.js`, "skipped\n");
      write(dir, `a${a}/top${a}.md`, "y\n");
      expected.push(`a${a}/top${a}.md`);
    }
    const snapshot = await scanRepo(dir);
    expect(snapshot.git.isRepo).toBe(false);
    expect(snapshot.files.map((f) => f[0])).toEqual(expected.sort());
  });

  test("scan line counts stay exact when read buffers are reused across files of mixed sizes", async () => {
    // More files than parallel reads, large and small interleaved: a reused buffer holding a
    // longer, newline-dense file must not leak lines into the next, shorter one.
    const dir = path.join(tmp, "mixed-sizes");
    const expected = new Map<string, number>();
    for (let i = 0; i < 120; i++) {
      const lines = i % 3 === 0 ? 20_000 + i : i % 3 === 1 ? 1 + (i % 7) : 300 + i;
      const body = "\n".repeat(lines - 1) + (i % 2 ? "last line, no newline" : "\n");
      write(dir, `f${i}.txt`, body);
      expected.set(`f${i}.txt`, lines);
    }
    write(dir, "blob.bin", Buffer.concat([Buffer.from("\n".repeat(50)), Buffer.from([0]), Buffer.from("\n".repeat(50))]));
    const snapshot = await scanRepo(dir);
    for (const [rel, lines] of expected) expect(fileOf(snapshot, rel)?.[1]).toBe(lines);
    expect(fileOf(snapshot, "blob.bin")![6] & FLAG_BINARY).toBe(FLAG_BINARY);
  });

  test("parseChurn counts commits per file and keeps the newest timestamp", () => {
    // `git log -z --name-only --format=%x00@@%at`: an empty token precedes each header, and one
    // newline separates a header from its first path. The 150 commit touched no file.
    const log = "\0@@300\0\na.ts\0b.ts\0\0@@200\0\na.ts\0\0@@150\0\0@@100\0\na.ts\0c d.ts\0";
    const { churn, last, commits } = parseChurn(log);
    expect(commits).toBe(4);
    expect(churn.get("a.ts")).toBe(3);
    expect(churn.get("b.ts")).toBe(1);
    expect(churn.get("c d.ts")).toBe(1);
    expect(last.get("a.ts")).toBe(300);
    expect(last.get("c d.ts")).toBe(100);
  });

  test("parseChurn keeps raw paths: newlines, quotes, a header look-alike and CRLF separators", () => {
    const log = '\0@@300\r\0\r\n@@123\0new\nline.ts\0a"b\\c.ts\0\0@@200\0\n\nlead.ts\0@@123\0';
    const { churn, last, commits } = parseChurn(log);
    expect(commits).toBe(2);
    expect(churn.get("@@123")).toBe(2); // a file named like a header, first and later in a list
    expect(churn.get("new\nline.ts")).toBe(1);
    expect(churn.get('a"b\\c.ts')).toBe(1);
    expect(churn.get("\nlead.ts")).toBe(1); // only the separator newline is dropped
    expect(last.get("@@123")).toBe(300);
    expect([...churn.keys()].some((k) => k.includes("\r"))).toBe(false);
  });

  test("parseStatus handles renames and untracked files", () => {
    const dirty = parseStatus(" M src/a.ts\0?? new file.ts\0R  renamed.ts\0old.ts\0A  added.ts\0");
    expect([...dirty].sort()).toEqual(["added.ts", "new file.ts", "renamed.ts", "src/a.ts"]);
  });

  test("languageIndexFor maps extensions and bare file names", () => {
    expect(LANGUAGES[languageIndexFor("src/a.TSX")]?.name).toBe("TypeScript");
    expect(LANGUAGES[languageIndexFor("infra/Dockerfile")]?.name).toBe("Docker");
    expect(LANGUAGES[languageIndexFor("a/b/unknown.xyz")]?.name).toBe("Other");
    expect(LANGUAGES[languageIndexFor(".gitignore")]?.name).toBe("Other");
  });

  test("isInside rejects siblings and parents", () => {
    expect(isInside("/a/b", "/a/b")).toBe(true);
    expect(isInside("/a/b", "/a/b/c/d")).toBe(true);
    expect(isInside("/a/b", "/a/bc")).toBe(false);
    expect(isInside("/a/b", "/a")).toBe(false);
  });
});

describe("scanRepo in a git repository", () => {
  let snapshot: AtlasSnapshot;
  beforeAll(async () => {
    snapshot = await scanRepo(repo);
  });

  test("honors .gitignore and includes untracked files", () => {
    const paths = snapshot.files.map((f) => f[0]);
    expect(paths).toContain("src/app.ts");
    expect(paths).toContain("src/new-file.ts");
    expect(paths).toContain("src/名前 with space.py");
    expect(paths).not.toContain("ignored.log");
    expect(paths.some((p) => p.startsWith("node_modules/"))).toBe(false);
  });

  test("reports git metadata", () => {
    expect(snapshot.git.isRepo).toBe(true);
    expect(snapshot.git.branch).toBe("main");
    expect(snapshot.git.commitsScanned).toBe(4);
  });

  test("counts lines and churn per file", () => {
    const app = fileOf(snapshot, "src/app.ts")!;
    expect(app[1]).toBe(123);
    expect(app[4]).toBe(4);
    expect(app[5]).toBeGreaterThan(0);
    expect(LANGUAGES[app[3]]?.name).toBe("TypeScript");
    expect(fileOf(snapshot, "README.md")![4]).toBe(1);
  });

  test("flags dirty and binary files", () => {
    expect(fileOf(snapshot, "src/util.ts")![6] & FLAG_DIRTY).toBeTruthy();
    expect(fileOf(snapshot, "src/new-file.ts")![6] & FLAG_DIRTY).toBeTruthy();
    expect(fileOf(snapshot, "src/app.ts")![6] & FLAG_DIRTY).toBeFalsy();
    const bin = fileOf(snapshot, "assets/logo.bin")!;
    expect(bin[6] & FLAG_BINARY).toBeTruthy();
    expect(bin[1]).toBe(0);
  });

  test("totals add up", () => {
    expect(snapshot.totals.files).toBe(snapshot.files.length);
    expect(snapshot.totals.lines).toBe(snapshot.files.reduce((sum, f) => sum + f[1], 0));
    expect(snapshot.totals.dirty).toBeGreaterThanOrEqual(2);
    expect(snapshot.totals.truncated).toBe(0);
  });

  test("maxFiles keeps the largest files and reports the rest as truncated", async () => {
    const small = await scanRepo(repo, { maxFiles: 2 });
    expect(small.files.length).toBe(2);
    expect(small.totals.truncated).toBe(snapshot.files.length - 2);
    expect(small.files.map((f) => f[0])).toContain("src/app.ts");
  });

  test("large files get an estimated line count instead of being read", async () => {
    const estimated = await scanRepo(repo, { maxReadBytes: 100 });
    const app = fileOf(estimated, "src/app.ts")!;
    expect(app[6] & FLAG_ESTIMATED).toBeTruthy();
    expect(app[1]).toBe(Math.round(app[2] / 40));
  });

  test("large binary files are flagged binary, not given estimated lines", async () => {
    const estimated = await scanRepo(repo, { maxReadBytes: 4 });
    const bin = fileOf(estimated, "assets/logo.bin")!;
    expect(bin[2]).toBeGreaterThan(4);
    expect(bin[6] & FLAG_BINARY).toBeTruthy();
    expect(bin[6] & FLAG_ESTIMATED).toBeFalsy();
    expect(bin[1]).toBe(0);
  });

  test("scanning a subdirectory yields paths relative to it", async () => {
    const sub = await scanRepo(path.join(repo, "src"));
    const paths = sub.files.map((f) => f[0]);
    expect(paths).toContain("app.ts");
    expect(paths).not.toContain("README.md");
    expect(fileOf(sub, "app.ts")![4]).toBe(4);
    expect(fileOf(sub, "util.ts")![6] & FLAG_DIRTY).toBeTruthy();
  });

  test("detects a shallow clone so churn can be described honestly", async () => {
    const shallowDir = path.join(tmp, "shallow");
    execFileSync("git", ["clone", "-q", "--depth", "1", `file://${repo}`, shallowDir], { stdio: "ignore" });
    const shallow = await scanRepo(shallowDir);
    expect(shallow.git.isRepo).toBe(true);
    expect(shallow.git.shallow).toBe(true);
    expect(shallow.git.commitsScanned).toBe(1);
    expect(snapshot.git.shallow).toBe(false);
  });
});

describe("scanRepo outside git", () => {
  test("walks the tree and skips dependency directories", async () => {
    const snapshot = await scanRepo(plain);
    expect(snapshot.git.isRepo).toBe(false);
    expect(snapshot.files.map((f) => f[0])).toEqual(["docs/guide.md", "main.go"]);
    expect(fileOf(snapshot, "main.go")![4]).toBe(0);
  });

  test("rejects a path that is not a directory", async () => {
    await expect(scanRepo(path.join(plain, "main.go"))).rejects.toThrow("Not a directory");
  });
});

describe("insights", () => {
  test("hotspots rank churn-heavy large files first and skip binaries", async () => {
    const snapshot = await scanRepo(repo);
    const hotspots = rankHotspots(snapshot, 5);
    expect(hotspots[0]?.path).toBe("src/app.ts");
    expect(hotspots[0]?.score).toBe(1);
    expect(hotspots.some((h) => h.path === "assets/logo.bin")).toBe(false);
    expect(hotspots.every((h) => h.churn > 0)).toBe(true);
    expect(rankHotspots(snapshot, 1).length).toBe(1);
  });

  test("without git history hotspots fall back to size", async () => {
    const hotspots = rankHotspots(await scanRepo(plain));
    expect(hotspots[0]?.path).toBe("main.go");
  });

  test("summary text names totals, languages and hotspots", async () => {
    const summary = summarize(await scanRepo(repo), 3, "http://127.0.0.1:1/?t=x");
    const text = summaryText(summary);
    expect(summary.topLanguages[0]?.language).toBe("TypeScript");
    expect(text).toContain("Vibe Atlas for repo (main)");
    expect(text).toContain("src/app.ts");
    expect(text).toContain("http://127.0.0.1:1/?t=x");
  });
});

describe("AtlasStore", () => {
  test("resolveDir confines access to the workspace root", async () => {
    const store = await AtlasStore.create(repo);
    expect(await store.resolveDir()).toBe(repo);
    expect(await store.resolveDir("src")).toBe(path.join(repo, "src"));
    await expect(store.resolveDir("..")).rejects.toThrow("outside the workspace root");
    await expect(store.resolveDir(outside)).rejects.toThrow("outside the workspace root");
    await expect(store.resolveDir("missing")).rejects.toThrow("Directory not found");
    // The message says where it looked, so a wrong base or a typo is obvious.
    await expect(store.resolveDir("missing")).rejects.toThrow(`(looked for ${path.join(store.base, "missing")})`);
    await expect(store.resolveDir("README.md")).rejects.toThrow("Not a directory");
  });

  test("allowAnyPath lifts the restriction", async () => {
    const store = await AtlasStore.create(repo, { allowAnyPath: true });
    expect(await store.resolveDir(outside)).toBe(outside);
  });

  test("highlights normalize paths, replace duplicates and reject escapes", async () => {
    const store = await AtlasStore.create(repo);
    store.setHighlights(repo, [{ path: "./src/app.ts", kind: "reading" }, { path: "README.md" }]);
    store.setHighlights(repo, [{ path: "src/app.ts", kind: "done", note: "refactored" }]);
    const highlights = store.getHighlights(repo);
    expect(highlights.map((h) => h.path)).toEqual(["README.md", "src/app.ts"]);
    expect(highlights[1]).toMatchObject({ kind: "done", note: "refactored" });
    expect(highlights[0]?.kind).toBe("editing");
    expect(() => store.setHighlights(repo, [{ path: "../outside/secret.txt" }])).toThrow("outside");
    expect(store.setHighlights(repo, [], true)).toEqual([]);
  });

  test("snapshots are cached and carry current highlights", async () => {
    const store = await AtlasStore.create(repo, { cacheMs: 60_000 });
    const first = await store.snapshot(repo);
    store.setHighlights(repo, [{ path: "README.md", kind: "issue" }]);
    const second = await store.snapshot(repo);
    expect(second.scannedAt).toBe(first.scannedAt);
    expect(second.highlights.map((h) => h.path)).toEqual(["README.md"]);
    const forced = await store.snapshot(repo, true);
    expect(forced.scannedAt).toBeGreaterThanOrEqual(first.scannedAt);
  });

  test("the scan cache keeps the most recently used directories only", async () => {
    const many = path.join(tmp, "many-roots");
    for (let i = 0; i <= MAX_CACHED_SCANS; i++) write(many, `d${i}/f.ts`, `export const v = ${i};\n`);
    const store = await AtlasStore.create(many, { cacheMs: 60_000 });
    const dir = (i: number) => path.join(many, `d${i}`);
    const scans: AtlasSnapshot[] = [];
    for (let i = 0; i < MAX_CACHED_SCANS; i++) scans.push(await store.snapshot(dir(i))); // full
    store.setHighlights(dir(1), [{ path: "f.ts", kind: "issue" }]);
    // Reading d0 again makes it the most recent, so d1 is now the least recently used.
    expect((await store.snapshot(dir(0))).files).toBe(scans[0]!.files);
    await store.snapshot(dir(MAX_CACHED_SCANS)); // one past the cap
    expect((await store.snapshot(dir(0))).files).toBe(scans[0]!.files); // kept: used recently
    expect((await store.snapshot(dir(2))).files).toBe(scans[2]!.files);
    // d1 was dropped: it is scanned again, to the same files, and keeps its highlights.
    const again = await store.snapshot(dir(1));
    expect(again.files).not.toBe(scans[1]!.files);
    expect(again.files).toEqual(scans[1]!.files);
    expect(again.highlights.map((h) => h.path)).toEqual(["f.ts"]);
  }, 20_000); // many git processes: slow to start on Windows

  test("preview returns leading lines and refuses to leave the root", async () => {
    const store = await AtlasStore.create(repo);
    const preview = await store.preview(repo, "src/app.ts", 5);
    expect(preview.lines.length).toBe(5);
    expect(preview.truncated).toBe(true);
    expect(preview.binary).toBe(false);
    expect((await store.preview(repo, "assets/logo.bin")).binary).toBe(true);
    await expect(store.preview(repo, "../outside/secret.txt")).rejects.toThrow("outside");
    await expect(store.preview(repo, "nope.txt")).rejects.toThrow("File not found");
    await expect(store.preview(repo, "src")).rejects.toThrow("Not a file");
  });

  test.skipIf(!canSymlink)("preview refuses a symlink that points outside the root", async () => {
    const store = await AtlasStore.create(repo);
    await expect(store.preview(repo, "src/link-out.txt")).rejects.toThrow("outside");
  });
});
