/**
 * The per-folder watcher (Linux's event source, `live-folders.ts`), through `startLiveWatch`.
 *
 * Which folders get a watch, and what happens at the watch limit, are checked with an injected
 * per-folder watch, so they run on every system. The real watches run where a plain `fs.watch`
 * on a folder reports child names: Linux (inotify, the target) and macOS. Event-driven: each test
 * waits for the pulse it expects; quiet paths are checked by writing a sentinel after them.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gitCheckIgnore, remoteFileSystem, watchDirNative, type WatchDir } from "../src/live-folders.ts";
import { startLiveWatch, type LiveWatch, type LiveWatchOptions } from "../src/live-watch.ts";
import { removeTempDir } from "./support/tmp.ts";

setDefaultTimeout(60_000);

/** Real per-folder watches: inotify on Linux; macOS reports child names too. Not Windows. */
const realWatches = process.platform === "linux" || process.platform === "darwin";

async function until(ready: () => boolean, what: string, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

let tmp: string;
const watches: LiveWatch[] = [];
let counter = 0;

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });
}

function write(root: string, rel: string, content = "x\n"): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

/**
 * A repository with the folders live mode must never watch: `.git`, `node_modules` (top level and
 * nested), a gitignored `dist/` and `target/`, and an ignored-by-pattern folder that holds a
 * tracked file (git does not call that one ignored, so it is watched).
 */
function makeRepo(): string {
  const repo = path.join(tmp, `repo-${counter++}`);
  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  write(repo, ".gitignore", "dist/\ntarget\nbuild/\n*.log\n");
  write(repo, "src/a.ts");
  write(repo, "src/lib/deep/b.ts");
  write(repo, "packages/web/index.ts");
  write(repo, "keep/build/tracked.txt");
  git(repo, "add", "-A");
  git(repo, "add", "-f", "keep/build/tracked.txt");
  git(repo, "commit", "-q", "-m", "init");
  write(repo, "node_modules/pkg/lib/index.js");
  write(repo, "packages/web/node_modules/dep/index.js");
  write(repo, "dist/assets/app.js");
  write(repo, "target/debug/build/x.o");
  write(repo, "logs/today.log"); // only ignored files, but the folder itself is not ignored
  return repo;
}

/** Per-folder watches that hear nothing (the warm-up would wait forever on them). */
const dummies = new Set<WatchDir | undefined>();

/** A per-folder watch that records which folders were watched, over the real one or a dummy. */
function recording(real: boolean, failAfter = Infinity, code = "ENOSPC") {
  const folders = new Set<string>();
  let calls = 0;
  const watchDir: WatchDir = (abs, listener, onError) => {
    if (++calls > failAfter) {
      const error = new Error(`${code}: System limit for number of file watchers reached, watch '${abs}'`) as NodeJS.ErrnoException;
      error.code = code;
      throw error;
    }
    const handle = real ? watchDirNative(abs, listener, onError) : { close() {} };
    folders.add(abs);
    return {
      close() {
        folders.delete(abs);
        handle.close();
      },
    };
  };
  if (!real) dummies.add(watchDir);
  return { watchDir, folders, calls: () => calls };
}

async function watch(root: string, extra: Partial<LiveWatchOptions> = {}) {
  const seen: string[] = [];
  const logs: string[] = [];
  const live = await startLiveWatch({
    root,
    mode: "events",
    watcher: "folders",
    pollMs: 60_000,
    coalesce: { quietMs: 20, maxWaitMs: 100 },
    onChanges(paths) {
      for (const abs of paths) {
        const r = path.relative(root, abs).split(path.sep).join("/");
        if (r !== WARM) seen.push(r);
      }
    },
    log: (text) => logs.push(text),
    ...extra,
  });
  watches.push(live);
  // macOS delivers a new folder watch's first events only after FSEvents is set up; inotify
  // watches are live when added. Write a warm-up file until the watcher hears one.
  if (process.platform === "darwin" && live.mode === "events" && !dummies.has(extra.folders?.watchDir)) await warm(root, live);
  return { live, seen, logs, pulsed: (rel: string) => until(() => seen.includes(rel), `${rel} to pulse`) };
}

/** Git ignores it (`*.log`) and outside git it is filtered from `seen`. */
const WARM = "warm.log";

async function warm(root: string, live: LiveWatch): Promise<void> {
  const deadline = Date.now() + 20_000;
  for (let i = 0; Date.now() < deadline; i++) {
    const heard = live.stats().events;
    fs.writeFileSync(path.join(root, WARM), String(i));
    const until50 = Date.now() + 50;
    while (Date.now() < until50 && live.stats().events === heard) await new Promise((resolve) => setTimeout(resolve, 5));
    if (live.stats().events > heard) return;
  }
  throw new Error("the watcher never heard the warm-up file");
}

const rel = (root: string, set: Set<string>) =>
  [...set].map((abs) => path.relative(root, abs).split(path.sep).join("/")).sort();

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-live-folders-")));
});

afterEach(() => {
  for (const w of watches.splice(0)) w.stop();
});

afterAll(() => {
  removeTempDir(tmp);
});

describe("which folders get a watch", () => {
  test("in git: every folder except .git, node_modules and gitignored ones", async () => {
    const repo = makeRepo();
    const r = recording(false);
    const { live } = await watch(repo, { folders: { watchDir: r.watchDir } });
    expect(live.mode).toBe("events");
    expect(rel(repo, r.folders)).toEqual(["", "keep", "keep/build", "logs", "packages", "packages/web", "src", "src/lib", "src/lib/deep"]);
    expect(live.stats().folders).toBe(9);
    live.stop();
    expect(r.folders.size).toBe(0); // stop closes every watch
  });

  test("in git: a nested repository (a vendored clone, a submodule) gets no watch", async () => {
    const repo = makeRepo();
    write(repo, "vendor/clone/.git/HEAD", "ref: refs/heads/main\n");
    write(repo, "vendor/clone/lib/x.ts");
    const r = recording(false);
    await watch(repo, { folders: { watchDir: r.watchDir } });
    const watched = rel(repo, r.folders);
    expect(watched).toContain("vendor");
    expect(watched.filter((f) => f.startsWith("vendor/"))).toEqual([]);
  });

  test("git's ignore check: a folder holding tracked files is not ignored, odd names are safe", async () => {
    const repo = path.join(tmp, `repo-${counter++}`);
    fs.mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main");
    write(repo, ".gitignore", "build/\n-dash\n");
    write(repo, "deep/build/sub/kept.txt");
    git(repo, "add", "-A");
    git(repo, "add", "-f", "deep/build/sub/kept.txt");
    git(repo, "commit", "-q", "-m", "init");
    for (const dir of ["build/x", "-dash", "src", "deep/build/sub", "other/build"]) fs.mkdirSync(path.join(repo, dir), { recursive: true });
    const ignored = await gitCheckIgnore(repo, ["build", "-dash", "src", "deep/build", "deep/build/sub", "other/build"]);
    expect([...ignored].sort()).toEqual(["-dash", "build", "other/build"]);
    expect(await gitCheckIgnore(repo, [])).toEqual(new Set());
  });

  test("outside git: the scanner's build and dependency folders are skipped", async () => {
    const plain = path.join(tmp, `plain-${counter++}`);
    for (const f of ["src/app.ts", "dist/app.js", "build/x.js", "node_modules/a/i.js", ".venv/lib/x.py", "docs/a.md"]) write(plain, f);
    const r = recording(false);
    const { live } = await watch(plain, { folders: { watchDir: r.watchDir } });
    expect(live.mode).toBe("events");
    expect(rel(plain, r.folders)).toEqual(["", "docs", "src"]);
  });

  test("a subfolder of a repository is watched from itself, with git's ignore rules", async () => {
    const repo = makeRepo();
    write(repo, "packages/web/dist/x.js"); // ignored by the top-level dist/ rule
    const r = recording(false);
    await watch(path.join(repo, "packages"), { folders: { watchDir: r.watchDir } });
    expect(rel(path.join(repo, "packages"), r.folders)).toEqual(["", "web"]);
  });
});

describe("the watch limit (fs.inotify.max_user_watches)", () => {
  test("a tree needing more than half the limit polls git status instead, and says how to raise it", async () => {
    const repo = makeRepo();
    const r = recording(false);
    const { live, seen, logs } = await watch(repo, { folders: { watchDir: r.watchDir, watchLimit: 8 } });
    expect(live.mode).toBe("poll");
    expect(r.folders.size).toBe(0); // the watches it had taken are given back
    const text = logs.join("\n");
    expect(text).toContain("more than 4 folder watches");
    expect(text).toContain("fs.inotify.max_user_watches = 8");
    expect(text).toContain("sudo sysctl fs.inotify.max_user_watches=524288");
    expect(text).toContain("polling git status instead");
    write(repo, "src/a.ts", "changed\n");
    await live.settle();
    expect(seen).toEqual(["src/a.ts"]); // and polling works
  });

  test("the kernel refusing a watch at start (ENOSPC) falls back to polling, never throws", async () => {
    const repo = makeRepo();
    const r = recording(false, 3);
    const { live, logs } = await watch(repo, { folders: { watchDir: r.watchDir, watchLimit: 1_000_000 } });
    expect(live.mode).toBe("poll");
    expect(r.folders.size).toBe(0);
    expect(logs.join("\n")).toContain("the inotify watch limit is used up");
  });

  test("too many open files at start (EMFILE) falls back to polling too", async () => {
    const repo = makeRepo();
    const r = recording(false, 1, "EMFILE");
    const { live, logs } = await watch(repo, { folders: { watchDir: r.watchDir } });
    expect(live.mode).toBe("poll");
    expect(logs.join("\n")).toContain("too many open files");
  });

  test("outside git, a tree over the limit has no live mode, with the reason", async () => {
    const plain = path.join(tmp, `plain-${counter++}`);
    for (let i = 0; i < 5; i++) write(plain, `d${i}/f.ts`);
    const r = recording(false);
    const { live } = await watch(plain, { folders: { watchDir: r.watchDir, maxFolders: 3 } });
    expect(live.mode).toBe("off");
    expect(live.reason).toContain("max_user_watches");
  });

  test.skipIf(!realWatches)("running out of watches on a new folder switches to polling while running", async () => {
    const repo = makeRepo();
    const r = recording(true, 9); // exactly the 9 folders of the starting tree
    const { live, seen, logs } = await watch(repo, { folders: { watchDir: r.watchDir } });
    expect(live.mode).toBe("events");
    write(repo, "src/fresh/new.ts"); // a new folder: its watch is refused
    await until(() => live.mode === "poll", "the switch to polling");
    expect(logs.join("\n")).toContain("the inotify watch limit is used up");
    expect(r.folders.size).toBe(0);
    write(repo, "src/a.ts", "changed\n");
    await live.settle();
    expect(seen).toContain("src/a.ts");
  });
});

describe.skipIf(!realWatches)("real per-folder watches", () => {
  test("an edit deep in the tree pulses fast; .git, node_modules and ignored folders stay quiet", async () => {
    const repo = makeRepo();
    const r = recording(true);
    const { live, seen, pulsed } = await watch(repo, { folders: { watchDir: r.watchDir } });
    write(repo, "node_modules/pkg/lib/index.js", "changed\n");
    write(repo, "dist/assets/app.js", "changed\n");
    write(repo, "logs/today.log", "changed\n");
    git(repo, "branch", "side"); // writes under .git only
    const started = performance.now();
    write(repo, "src/lib/deep/b.ts", "changed\n");
    await pulsed("src/lib/deep/b.ts");
    const ms = performance.now() - started;
    // The bound is generous (shared CI runners); the real number is printed for the log.
    expect(ms).toBeLessThan(5000);
    console.log(`  per-folder watch: write -> pulse ${ms.toFixed(0)} ms (coalescing quiet 20 ms)`);
    await live.settle();
    expect(seen).toEqual(["src/lib/deep/b.ts"]);
    expect(live.stats().ignored).toBe(0); // nothing under node_modules, dist or .git was even heard
  });

  test("a new folder is watched, and files written into it before its watch existed pulse", async () => {
    const repo = makeRepo();
    const { live, pulsed } = await watch(repo);
    const before = live.stats().folders;
    write(repo, "src/feature/deep/one.ts"); // two new folders and a file, faster than any watch
    await pulsed("src/feature/deep/one.ts");
    await until(() => live.stats().folders === before + 2, "the new folders' watches");
    write(repo, "src/feature/deep/two.ts"); // heard through the new watch
    await pulsed("src/feature/deep/two.ts");
  });

  test("a new gitignored or node_modules folder gets no watch", async () => {
    const repo = makeRepo();
    const r = recording(true);
    const { live, pulsed } = await watch(repo, { folders: { watchDir: r.watchDir } });
    const before = r.folders.size;
    write(repo, "packages/web/dist/bundle.js");
    write(repo, "packages/api/node_modules/x/i.js");
    write(repo, "packages/api/index.ts"); // the sentinel: packages/api itself is new and watched
    await pulsed("packages/api/index.ts");
    await until(() => r.folders.size === before + 1, "packages/api's watch");
    await live.settle();
    expect(rel(repo, r.folders)).not.toContain("packages/web/dist");
    expect(rel(repo, r.folders)).not.toContain("packages/api/node_modules");
  });

  test("a removed folder's watches are closed", async () => {
    const repo = makeRepo();
    const r = recording(true);
    const { pulsed } = await watch(repo, { folders: { watchDir: r.watchDir } });
    fs.rmSync(path.join(repo, "src/lib"), { recursive: true });
    await pulsed("src/lib/deep/b.ts"); // a tracked file deleted
    await until(() => !rel(repo, r.folders).some((f) => f.startsWith("src/lib")), "src/lib's watches to close");
  });

  test("a renamed folder is watched under its new name, not the old one", async () => {
    const repo = makeRepo();
    const r = recording(true);
    const { seen, pulsed } = await watch(repo, { folders: { watchDir: r.watchDir } });
    fs.renameSync(path.join(repo, "src/lib"), path.join(repo, "src/core"));
    await pulsed("src/core/deep/b.ts"); // untracked under the new name
    await until(() => rel(repo, r.folders).includes("src/core/deep") && !rel(repo, r.folders).includes("src/lib"), "the watches to follow the rename");
    write(repo, "src/core/deep/c.ts");
    await pulsed("src/core/deep/c.ts");
    expect(seen).not.toContain("src/lib/deep/c.ts");
  });

  test("outside git, Linux now has live mode: real files pulse, build folders stay quiet", async () => {
    const plain = path.join(tmp, `plain-${counter++}`);
    write(plain, "src/app.ts");
    write(plain, "dist/app.js");
    const { live, seen, pulsed } = await watch(plain);
    expect(live.mode).toBe("events");
    write(plain, "dist/app.js", "changed\n");
    write(plain, "src/app.ts", "changed\n");
    await pulsed("src/app.ts");
    await live.settle();
    expect(seen).toEqual(["src/app.ts"]);
  });
});

describe.skipIf(process.platform !== "linux")("Linux defaults", () => {
  test("auto mode on Linux hears file events through per-folder watches, not polling", async () => {
    const repo = makeRepo();
    const seen: string[] = [];
    const live = await startLiveWatch({
      root: repo,
      onChanges: (paths) => seen.push(...paths.map((abs) => path.relative(repo, abs).split(path.sep).join("/"))),
    });
    watches.push(live);
    expect(live.mode).toBe("events");
    expect(live.stats().folders).toBe(9); // node_modules, dist, target and .git never watched
    write(repo, "src/a.ts", "changed\n");
    await until(() => seen.includes("src/a.ts"), "src/a.ts to pulse");
  });
});

describe("file systems where inotify cannot hear every change", () => {
  const mounts = [
    "/dev/sdc / ext4 rw,relatime 0 0",
    "drvfs /mnt/c 9p rw,noatime,dirsync,aname=drvfs 0 0",
    "server:/export /home/me/net nfs4 rw 0 0",
    "/dev/sdd /home/me/net/local ext4 rw 0 0",
    "me@box:/src /home/me/My\\040Box fuse.sshfs rw 0 0",
  ].join("\n");

  test("the mount holding a folder decides, longest mount point first", () => {
    expect(remoteFileSystem("/mnt/c/Users/me/repo", mounts)).toBe("9p");
    expect(remoteFileSystem("/mnt/c", mounts)).toBe("9p");
    expect(remoteFileSystem("/mnt/cdrom", mounts)).toBeNull(); // not under /mnt/c
    expect(remoteFileSystem("/home/me/net/app", mounts)).toBe("nfs4");
    expect(remoteFileSystem("/home/me/net/local/app", mounts)).toBeNull(); // a local disk mounted inside it
    expect(remoteFileSystem("/home/me/My Box/app", mounts)).toBe("fuse.sshfs"); // \040 is a space
    expect(remoteFileSystem("/home/me/code", mounts)).toBeNull();
    expect(remoteFileSystem("/home/me/code", null)).toBeNull(); // no /proc: assume local
  });

  test("on Linux, a repository on a WSL2 Windows drive polls git status, and says why", async () => {
    const repo = makeRepo();
    const logs: string[] = [];
    const live = await startLiveWatch({ root: repo, platform: "linux", pollMs: 60_000, mounts: `/dev/sdc / ext4 rw 0 0\ndrvfs ${repo} 9p rw 0 0`, onChanges() {}, log: (t) => logs.push(t) });
    watches.push(live);
    expect(live.mode).toBe("poll");
    expect(logs.join("\n")).toContain("9p file system");
  });

  test("forcing events mode is still allowed there (VIBE_ATLAS_LIVE_MODE=events)", async () => {
    const repo = makeRepo();
    const r = recording(false);
    const live = await startLiveWatch({ root: repo, platform: "linux", mode: "events", watcher: "folders", folders: { watchDir: r.watchDir }, mounts: `drvfs ${repo} 9p rw 0 0`, onChanges() {} });
    watches.push(live);
    expect(live.mode).toBe("events");
  });
});
