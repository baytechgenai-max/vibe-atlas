/**
 * The live watcher against real git repositories on disk, in both modes. Event-driven: a test
 * waits for the pulse it expects (the test timeout is the bound), and checks that ignored files
 * stayed quiet by writing a sentinel after them and waiting for the sentinel's pulse.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startLiveWatch, type LiveWatch, type LiveWatchOptions } from "../src/live-watch.ts";
import { removeTempDir } from "./support/tmp.ts";

// Git-heavy: slow Windows runners need more than bun's 5 s default.
setDefaultTimeout(60_000);

/** Waits for `ready()`, checking each macrotask; fails after `ms` instead of spinning on after a test timeout. */
async function until(ready: () => boolean, what: string, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

let tmp: string;
const watches: LiveWatch[] = [];

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });
}

function write(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

let counter = 0;
/** A fresh repository with a few committed files and a .gitignore. */
function makeRepo(): string {
  const repo = path.join(tmp, `repo-${counter++}`);
  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  write(repo, ".gitignore", "dist/\n*.log\n");
  write(repo, "src/a.ts", "export const a = 1;\n");
  write(repo, "src/b.ts", "export const b = 1;\n");
  write(repo, "README.md", "# r\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  return repo;
}

/** Starts a watcher whose reported paths (relative, `/`-separated) collect in `seen`. */
async function watch(root: string, extra: Partial<LiveWatchOptions> = {}) {
  const seen: string[] = [];
  const waiters: { rel: string; resolve: () => void }[] = [];
  const live = await startLiveWatch({
    root,
    onChanges(paths) {
      for (const abs of paths) {
        const rel = path.relative(root, abs).split(path.sep).join("/");
        seen.push(rel);
        for (const w of waiters.filter((x) => x.rel === rel)) w.resolve();
      }
    },
    ...extra,
  });
  watches.push(live);
  /** Resolves once `rel` has pulsed (now or later). */
  const pulsed = (rel: string) =>
    seen.includes(rel) ? Promise.resolve() : new Promise<void>((resolve) => waiters.push({ rel, resolve }));
  return { live, seen, pulsed };
}

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-live-watch-")));
});

afterEach(() => {
  for (const w of watches.splice(0)) w.stop();
});

afterAll(() => {
  removeTempDir(tmp);
});

describe("poll mode (git status on a timer; Linux default, and the fallback)", () => {
  test("an edit, a new file and a deletion pulse; ignored and clean files do not", async () => {
    const repo = makeRepo();
    const { live, seen } = await watch(repo, { mode: "poll", pollMs: 60_000 });
    expect(live.mode).toBe("poll");
    write(repo, "src/a.ts", "export const a = 2;\n");
    write(repo, "src/new.ts", "export const n = 1;\n");
    fs.rmSync(path.join(repo, "README.md"));
    write(repo, "dist/out.js", "x\n"); // ignored by .gitignore
    write(repo, "debug.log", "x\n"); // ignored by pattern
    // Not in .gitignore, so git lists it as untracked; dependency folders never pulse anyway.
    // (Found by CI on Linux, 2026-12-15: poll mode pulsed these, events mode did not.)
    write(repo, "node_modules/x/index.js", "x\n");
    write(repo, "packages/web/node_modules/y/index.js", "x\n");
    await live.settle();
    expect(seen.sort()).toEqual(["README.md", "src/a.ts", "src/new.ts"]);
  });

  test("an already-uncommitted file edited again pulses again (stat stamp)", async () => {
    const repo = makeRepo();
    write(repo, "src/a.ts", "export const a = 2;\n");
    const { live, seen } = await watch(repo, { mode: "poll", pollMs: 60_000 });
    await live.settle();
    expect(seen).toEqual([]); // already dirty when watching started: no pulse by itself
    write(repo, "src/a.ts", "export const a = 3; // longer\n");
    await live.settle();
    expect(seen).toEqual(["src/a.ts"]);
  });

  test("undoing an edit pulses (uncommitted, then clean again)", async () => {
    const repo = makeRepo();
    write(repo, "src/b.ts", "changed\n");
    const { live, seen } = await watch(repo, { mode: "poll", pollMs: 60_000 });
    git(repo, "checkout", "--", "src/b.ts");
    await live.settle();
    expect(seen).toEqual(["src/b.ts"]);
  });

  test("a git checkout of another branch rewrites files but lights up nothing", async () => {
    const repo = makeRepo();
    git(repo, "checkout", "-q", "-b", "other");
    for (let i = 0; i < 300; i++) write(repo, `gen/f${i}.ts`, `export const v${i} = ${i};\n`);
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "many");
    git(repo, "checkout", "-q", "main");
    const { live, seen } = await watch(repo, { mode: "poll", pollMs: 60_000 });
    git(repo, "checkout", "-q", "other");
    git(repo, "checkout", "-q", "main");
    await live.settle();
    expect(seen).toEqual([]);
  });

  test("past the cap, a poll reports the most recently changed files and counts the rest", async () => {
    const repo = makeRepo();
    const { live, seen } = await watch(repo, { mode: "poll", pollMs: 60_000, cap: 5 });
    const base = Date.now() / 1000 - 1000;
    for (let i = 0; i < 12; i++) {
      const rel = `burst/f${String(i).padStart(2, "0")}.ts`;
      write(repo, rel, "x\n");
      fs.utimesSync(path.join(repo, rel), base + i, base + i); // f11 newest, f00 oldest
    }
    await live.settle();
    expect(seen).toEqual(["burst/f11.ts", "burst/f10.ts", "burst/f09.ts", "burst/f08.ts", "burst/f07.ts"]);
    expect(live.stats().dropped).toBe(7);
  });

  test("a folder outside git cannot be polled: live mode is off with a reason", async () => {
    const plain = path.join(tmp, `plain-${counter++}`);
    write(plain, "a.ts", "x\n");
    const { live } = await watch(plain, { mode: "poll" });
    expect(live.mode).toBe("off");
    expect(live.reason).toContain("outside git");
  });

  test("a subfolder of a repository reports paths relative to itself", async () => {
    const repo = makeRepo();
    const { live, seen } = await watch(path.join(repo, "src"), { mode: "poll", pollMs: 60_000 });
    write(repo, "src/a.ts", "changed\n");
    write(repo, "README.md", "changed\n"); // outside the watched folder
    await live.settle();
    expect(seen).toEqual(["a.ts"]);
  });
});

/**
 * Events mode with the file events fed by hand: the real `fs.watch` is exercised end to end by
 * `live-e2e.test.ts` under Node (bun's recursive watcher on macOS drops events). Here every
 * rule after the event is checked deterministically: ignore rules, folding, git's verdict, caps.
 */
function feed() {
  let emit: (name: string | null) => void = () => {};
  let fail: (error: Error) => void = () => {};
  let closed = 0;
  const subscribe = (_root: string, onEvent: (name: string | null) => void, onError: (error: Error) => void) => {
    emit = onEvent;
    fail = onError;
    return { close: () => void closed++ };
  };
  return { subscribe, emit: (...names: (string | null)[]) => names.forEach((n) => emit(n)), fail: (e: Error) => fail(e), closed: () => closed };
}

describe("events mode (recursive fs.watch; macOS and Windows default)", () => {
  test("an edit pulses; .git, node_modules and gitignored files stay quiet", async () => {
    const repo = makeRepo();
    const f = feed();
    const { live, seen } = await watch(repo, { mode: "events", subscribe: f.subscribe });
    expect(live.mode).toBe("events");
    write(repo, "dist/bundle.js", "x\n");
    write(repo, "debug.log", "x\n");
    write(repo, "node_modules/pkg/index.js", "x\n");
    write(repo, "src/a.ts", "export const a = 2;\n");
    f.emit("dist/bundle.js", "debug.log", "node_modules/pkg/index.js", ".git/index", ".git/refs/heads/side", "src/a.ts", "src");
    await live.settle();
    expect(seen).toEqual(["src/a.ts"]);
    const stats = live.stats();
    expect(stats.ignored).toBe(3); // node_modules and .git never reached git
    expect(stats.batches).toBe(1);
  });

  test("new files pulse, including names that look like pathspecs; folders do not", async () => {
    const repo = makeRepo();
    const f = feed();
    const { live, seen } = await watch(repo, { mode: "events", subscribe: f.subscribe });
    // `:` and `*` cannot be in a Windows file name; `[id]` and `(group)` can (Next.js routes).
    const odd = process.platform === "win32" ? ["src/[id].ts", "src/(group)/page.ts"] : ["src/[id].ts", "src/(group)/page.ts", "src/:weird*.ts"];
    for (const rel of odd) write(repo, rel, "export const page = 1;\n");
    write(repo, "src/deep/new/file.ts", "x\n");
    f.emit(...odd, "src/deep", "src/deep/new", "src/deep/new/file.ts");
    await live.settle();
    expect(seen.sort()).toEqual([...odd, "src/deep/new/file.ts"].sort());
  });

  test("a checkout's events light up nothing; undoing an edit pulses once", async () => {
    const repo = makeRepo();
    git(repo, "checkout", "-q", "-b", "other");
    write(repo, "src/a.ts", "other\n");
    git(repo, "commit", "-q", "-am", "other");
    git(repo, "checkout", "-q", "main");
    write(repo, "src/b.ts", "dirty\n");
    const f = feed();
    const { live, seen } = await watch(repo, { mode: "events", subscribe: f.subscribe });
    git(repo, "checkout", "-q", "other", "--", "src/a.ts"); // rewrites a.ts, now staged: a change
    git(repo, "checkout", "-q", "main", "--", "src/a.ts"); // and back: clean again
    git(repo, "checkout", "--", "src/b.ts"); // the edit undone
    f.emit("src/a.ts", "src/b.ts");
    await live.settle();
    expect(seen).toEqual(["src/b.ts"]);
  });

  test("an npm-install-sized burst costs a few git calls and pulses at most the cap", async () => {
    const repo = makeRepo();
    const f = feed();
    const { live, seen } = await watch(repo, { mode: "events", subscribe: f.subscribe, cap: 24 });
    for (let i = 0; i < 400; i++) write(repo, `gen/f${String(i).padStart(3, "0")}.ts`, "x\n");
    const before = live.stats().gitCalls;
    for (let i = 0; i < 20_000; i++) f.emit(`node_modules/dep${i % 50}/f${i}.js`);
    for (let i = 0; i < 400; i++) f.emit(`gen/f${String(i).padStart(3, "0")}.ts`);
    await live.settle();
    const stats = live.stats();
    expect(stats.ignored).toBe(20_000);
    expect(stats.batches).toBe(1);
    expect(stats.gitCalls - before).toBe(1); // one whole-tree status, not 400 pathspecs
    expect(stats.fullReads).toBe(1);
    expect(seen.length).toBe(24);
    expect(stats.dropped).toBe(376);
  });

  // Found by live-bench on openclaw, 2026-12-15: after a formatter touched 2,000 files, a file
  // written right after it never pulsed, because the cap kept the alphabetically first 24.
  test("in a burst wider than the cap, the file changed last pulses (not the alphabetically first)", async () => {
    const repo = makeRepo();
    const f = feed();
    const { live, seen } = await watch(repo, { mode: "events", subscribe: f.subscribe, cap: 24 });
    const old = Date.now() / 1000 - 600;
    const names: string[] = [];
    for (let i = 0; i < 300; i++) {
      const rel = `fmt/f${String(i).padStart(3, "0")}.ts`;
      write(repo, rel, "formatted\n");
      fs.utimesSync(path.join(repo, rel), old, old);
      names.push(rel);
    }
    write(repo, "zz-agent-edit.ts", "the agent's edit\n");
    f.emit(...names, "zz-agent-edit.ts");
    await live.settle();
    expect(seen).toContain("zz-agent-edit.ts");
    expect(seen.length).toBe(24);
  });

  // Found by live-bench on openclaw under load, 2026-12-15: a checkout to an older commit and
  // back lit up 49 files, because a batch was read while git was half-way through rewriting
  // the tree (files dirty for a moment, then clean again).
  test("while git holds index.lock (a checkout in progress), a batch waits for it", async () => {
    const repo = makeRepo();
    const f = feed();
    const { live, seen } = await watch(repo, { mode: "events", subscribe: f.subscribe, coalesce: { quietMs: 10, maxWaitMs: 20 } });
    const lock = path.join(repo, ".git", "index.lock");
    fs.writeFileSync(lock, "");
    write(repo, "src/a.ts", "half-way\n"); // dirty only while the "checkout" runs
    f.emit("src/a.ts");
    await until(() => live.stats().deferred >= 2, "the batch to be held back");
    expect(seen).toEqual([]); // nothing read while git was busy
    write(repo, "src/a.ts", "export const a = 1;\n"); // the "checkout" finishes: committed content again...
    fs.rmSync(lock); // ...and releases the lock
    await until(() => live.stats().batches >= 1, "the batch to run");
    await live.settle();
    expect(seen).toEqual([]); // a file that ends where it started does not pulse
  });

  test("an overflowing burst (or a nameless event) compares git's whole list and marks scans stale", async () => {
    const repo = makeRepo();
    const f = feed();
    let stale = 0;
    const { live, seen } = await watch(repo, { mode: "events", subscribe: f.subscribe, onStale: () => stale++, coalesce: { maxPaths: 10 } });
    write(repo, "src/a.ts", "changed\n");
    for (let i = 0; i < 50; i++) f.emit(`x/${i}.ts`);
    await live.settle();
    expect(seen).toEqual(["src/a.ts"]);
    expect(stale).toBe(1);
    f.emit(null);
    await live.settle();
    expect(stale).toBe(2);
    expect(seen).toEqual(["src/a.ts"]); // nothing new moved in git's list
  });

  test("a change while the watcher is still starting pulses once it is up, with no error", async () => {
    // Round 7: on a big tree the per-folder watcher takes a while to start; an event in that time
    // fired the coalescing timer before `fire` could read its state (a ReferenceError thrown from
    // a timer, which ends a Node process).
    const repo = makeRepo();
    const { live, seen } = await watch(repo, {
      mode: "events",
      coalesce: { quietMs: 5 },
      subscribe: async (_dir, onEvent) => {
        write(repo, "src/a.ts", "changed while starting\n");
        onEvent("src/a.ts");
        await new Promise((resolve) => setTimeout(resolve, 150));
        return { close() {} };
      },
    });
    await until(() => seen.includes("src/a.ts"), "the pulse for the change made during the start");
    expect(live.mode).toBe("events");
  });

  test("when the file watcher fails, git status polling takes over", async () => {
    const repo = makeRepo();
    const f = feed();
    const logs: string[] = [];
    const { live, seen } = await watch(repo, { mode: "events", subscribe: f.subscribe, pollMs: 60_000, log: (t) => logs.push(t) });
    f.fail(new Error("EMFILE: too many open files"));
    expect(f.closed()).toBe(1);
    await until(() => live.mode === "poll", "the switch to polling");
    write(repo, "src/b.ts", "changed\n");
    await live.settle();
    expect(seen).toEqual(["src/b.ts"]);
    expect(logs.join("\n")).toContain("EMFILE");
  });

  test("outside git, build and dependency folders stay quiet and real files pulse", async () => {
    const plain = path.join(tmp, `plain-${counter++}`);
    write(plain, "src/app.ts", "x\n");
    const f = feed();
    const { live, seen } = await watch(plain, { mode: "events", subscribe: f.subscribe });
    write(plain, "dist/app.js", "x\n");
    write(plain, "src/app.ts", "y\n");
    fs.mkdirSync(path.join(plain, "src/empty"));
    f.emit("dist/app.js", "node_modules/x/i.js", "src/app.ts", "src/empty", "src/removed.ts");
    await live.settle();
    // A removed file pulses (its tile goes away on the next map read); a folder does not.
    expect(seen.sort()).toEqual(["src/app.ts", "src/removed.ts"]);
  });

  // macOS only under bun: on Windows the real watcher is covered by live-e2e (under Node).
  test.skipIf(process.platform !== "darwin")("the real recursive watcher starts and stops cleanly", async () => {
    const repo = makeRepo();
    const { live } = await watch(repo, { mode: "auto" });
    expect(live.mode).toBe("events");
    live.stop();
  });
});
