/**
 * Churn reuse at the same HEAD (`churn-cache.ts`): the bound that keeps a cached log exact as the
 * window slides, and scans that hit, miss and follow a new commit against a real repository with
 * commits dated around the window's edge.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test, setSystemTime } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CHURN_MAX_COMMITS,
  CHURN_WALK_LIMIT,
  ChurnCache,
  churnCache,
  configSources,
  fingerprint,
  parseGitDirs,
  stampLines,
  systemConfigCandidates,
  validThrough,
  watchedPaths,
} from "../src/churn-cache.ts";
import { scanRepo } from "../src/scanner.ts";
import type { AtlasSnapshot } from "../src/types.ts";
import { removeTempDir } from "./support/tmp.ts";

const DAY = 86_400;
/**
 * For tests that run git and rescan a dozen times: Windows starts a process many times slower
 * than Linux, and these took 3.4-4.4 s on a windows-latest runner (one passed the 5 s default
 * by a hair, then kept running and broke the tests after it).
 */
const GIT_HEAVY_MS = 30_000;

/** `rev-list --timestamp --parents` lines: [time, parent count]. */
function walkOf(commits: Array<[number, number]>): string {
  return commits.map(([at, parents], i) => [at, `c${i}`, ...Array.from({ length: parents }, (_, p) => `p${i}-${p}`)].join(" ")).join("\n") + "\n";
}

describe("validThrough", () => {
  test("is the oldest commit the walk kept, merges included", () => {
    const walk = walkOf([[500, 1], [300, 2], [400, 1], [200, 2]]);
    expect(validThrough(walk, 2)).toBe(200); // the trailing merge was popped too: the window ran out
  });

  test("is Infinity when the walk kept nothing (HEAD older than the window)", () => {
    expect(validThrough("", 0)).toBe(Infinity);
  });

  test("a root commit (no parent) is a non-merge", () => {
    expect(validThrough(walkOf([[90, 0]]), 1)).toBe(90);
  });

  test("stops at the log's cap: commits after the last printed one were never popped", () => {
    const commits: Array<[number, number]> = [];
    for (let i = 0; i < CHURN_MAX_COMMITS; i++) commits.push([1_000_000 - i, i % 7 === 0 ? 2 : 1]);
    // Merges were interleaved above; the cap counts non-merges only.
    const nonMerges = commits.filter(([, p]) => p < 2).length;
    for (let i = nonMerges; i < CHURN_MAX_COMMITS; i++) commits.push([900_000 - i, 1]);
    commits.push([5, 1]); // past the cap: not part of the log's walk
    const walk = walkOf(commits);
    expect(validThrough(walk, CHURN_MAX_COMMITS)).toBe(900_000 - (CHURN_MAX_COMMITS - 1));
  });

  test("refuses when it cannot vouch for the log", () => {
    expect(validThrough(walkOf([[5, 1], [4, 1]]), 3)).toBeNull(); // the log printed another count
    const cut = walkOf(Array.from({ length: CHURN_WALK_LIMIT }, (_, i): [number, number] => [1000 - i, 2]));
    expect(validThrough(cut, 0)).toBeNull(); // listing cut short before the window ended
    expect(validThrough("garbage\n", 0)).toBeNull();
  });
});

describe("ChurnCache", () => {
  const history = { churn: new Map([["a", 1]]), last: new Map([["a", 9]]), commits: 1 };

  test("hits only for the same HEAD and a cutoff between the stored one and its bound", () => {
    const cache = new ChurnCache();
    cache.set("/r", 90, { head: "h1", cutoff: 100, through: 200, inputs: "i", history });
    expect(cache.get("/r", 90, "h1", 100, "i")).toBe(history);
    expect(cache.get("/r", 90, "h1", 200, "i")).toBe(history);
    expect(cache.get("/r", 90, "h1", 201, "i")).toBeUndefined(); // a kept commit left the window
    expect(cache.get("/r", 90, "h1", 99, "i")).toBeUndefined(); // the clock went back
    expect(cache.get("/r", 90, "h2", 150, "i")).toBeUndefined(); // HEAD moved
    expect(cache.get("/r", 30, "h1", 150, "i")).toBeUndefined(); // another window
    expect(cache.get("/other", 90, "h1", 150, "i")).toBeUndefined();
    expect(cache.get("/r", 90, "h1", 150, "j")).toBeUndefined(); // config, replace refs or env changed
  });

  test("drops the least recently used directory past its bound", () => {
    const cache = new ChurnCache(2);
    for (const root of ["/a", "/b"]) cache.set(root, 90, { head: "h", cutoff: 0, through: 10, inputs: "i", history });
    expect(cache.get("/a", 90, "h", 1, "i")).toBe(history); // /a is now the most recent
    cache.set("/c", 90, { head: "h", cutoff: 0, through: 10, inputs: "i", history });
    expect(cache.size).toBe(2);
    expect(cache.get("/b", 90, "h", 1, "i")).toBeUndefined();
    expect(cache.get("/a", 90, "h", 1, "i")).toBe(history);
  });
});

describe("scans reuse churn at the same HEAD", () => {
  let tmp: string;
  let repo: string;
  const now = Math.floor(Date.now() / 1000);

  function git(args: string[], at?: number): string {
    const env = at === undefined ? process.env : { ...process.env, GIT_AUTHOR_DATE: `@${at} +0000`, GIT_COMMITTER_DATE: `@${at} +0000` };
    return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
      cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env,
    });
  }
  function commit(files: string[], at: number): void {
    for (const file of files) fs.appendFileSync(path.join(repo, file), `${at}\n`);
    git(["add", "-A"]);
    git(["commit", "-q", "-m", `at ${at}`], at);
  }
  const head = () => git(["rev-parse", "HEAD"]).trim();
  /** The fingerprint a scan of `repo` would look up now. */
  async function inputs(): Promise<string> {
    const dirs = parseGitDirs(repo, git(["rev-parse", "--show-prefix", "--is-shallow-repository", "--absolute-git-dir", "--git-common-dir"]))!;
    return fingerprint(await stampLines(watchedPaths(dirs, churnCache.sources(repo))));
  }
  const churnOf = (s: AtlasSnapshot) => Object.fromEntries(s.files.map((f) => [f[0], f[4]]));
  /** The same scan with nothing cached. */
  async function uncached(): Promise<AtlasSnapshot> {
    churnCache.clear();
    return scanRepo(repo);
  }

  beforeAll(() => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-churn-")));
    repo = path.join(tmp, "repo");
    fs.mkdirSync(repo);
    git(["init", "-q", "-b", "main"]);
    commit(["old.ts", "a.ts"], now - 100 * DAY); // before the 90-day window
    commit(["a.ts", "edge.ts"], now - 89 * DAY); // the oldest commit inside it
    commit(["a.ts"], now - DAY);
  }, 30_000); // a git init and three commits can pass bun's 5 s hook limit on a Windows runner

  afterEach(() => setSystemTime());
  afterAll(() => removeTempDir(tmp));

  test("a rescan reuses the history until the oldest kept commit leaves the window", async () => {
    const first = await uncached();
    expect(churnOf(first)).toEqual({ "a.ts": 2, "edge.ts": 1, "old.ts": 0 });
    expect(first.git.commitsScanned).toBe(2);
    const h = head();

    // Half a day later the window starts at -89.5 days: the -89-day commit is still in it.
    setSystemTime(new Date((now + DAY / 2) * 1000));
    const cutoff = now + DAY / 2 - 90 * DAY;
    expect(churnCache.get(repo, 90, h, cutoff, await inputs())).toBeDefined();
    const reused = await scanRepo(repo);
    expect({ ...reused, scannedAt: 0 }).toEqual({ ...(await uncached()), scannedAt: 0 });

    // A day and a half later it starts at -88.5 days: that commit has left, and so has its churn.
    await scanRepo(repo); // refill the cache at the earlier time
    setSystemTime(new Date((now + DAY * 1.5) * 1000));
    expect(churnCache.get(repo, 90, h, now + DAY * 1.5 - 90 * DAY, await inputs())).toBeUndefined();
    const later = await scanRepo(repo);
    expect(churnOf(later)).toEqual({ "a.ts": 1, "edge.ts": 0, "old.ts": 0 });
    expect(later.git.commitsScanned).toBe(1);
  }, GIT_HEAVY_MS);

  test("a new commit is counted on the next scan", async () => {
    const before = await scanRepo(repo);
    expect(churnOf(before)["edge.ts"]).toBe(1);
    commit(["edge.ts"], now);
    const after = await scanRepo(repo);
    expect(churnOf(after)).toEqual({ "a.ts": 2, "edge.ts": 2, "old.ts": 0 });
    expect(after.git.commitsScanned).toBe(3);
    expect({ ...after, scannedAt: 0 }).toEqual({ ...(await uncached()), scannedAt: 0 });
  }, GIT_HEAVY_MS);
});

describe("what the log reads besides HEAD", () => {
  // The parsers take the platform's path module, so both spellings are checked on every OS.
  test("parseGitDirs resolves the common dir and the top level from a subfolder", () => {
    const dirs = parseGitDirs("/w/repo/a/b", "a/b/\nfalse\n/w/repo/.git\n../../.git\n", path.posix);
    expect(dirs).toEqual({ gitDir: "/w/repo/.git", commonDir: "/w/repo/.git", topLevel: "/w/repo" });
    expect(parseGitDirs("/w/repo", "\nfalse\n")).toBeNull(); // an older listing without the dirs
    expect(parseGitDirs("/w/repo", null)).toBeNull();
  });

  test("parseGitDirs on Windows: git's forward slashes and CRLF come back as Windows paths", () => {
    const out = "a/b/\r\nfalse\r\nC:/w/repo/.git/worktrees/x\r\nC:/w/repo/.git\r\n";
    expect(parseGitDirs("C:\\w\\x\\a\\b", out, path.win32)).toEqual({
      gitDir: "C:\\w\\repo\\.git\\worktrees\\x",
      commonDir: "C:\\w\\repo\\.git",
      topLevel: "C:\\w\\x",
    });
  });

  test("configSources names every config file and include target, relative ones resolved", () => {
    const home = process.env.HOME || os.homedir();
    const listing = [
      "file:/etc/gitconfig", "core.pager\nless",
      "file:.git/config", "include.path\nextra.inc",
      "file:/home/u/.gitconfig", "includeIf.onbranch:main.path\n~/branch.inc",
      "command line:", "core.quotepath\noff",
      "",
    ].join("\0");
    expect(configSources(listing, "/w/repo", path.posix).sort()).toEqual(
      ["/etc/gitconfig", "/w/repo/.git/config", "/w/repo/.git/extra.inc", "/home/u/.gitconfig", path.posix.join(home, "branch.inc")].sort(),
    );
  });

  test("configSources on Windows: Git for Windows origins and include targets become Windows paths", () => {
    const home = process.env.HOME || os.homedir();
    const listing = [
      "file:C:/Program Files/Git/etc/gitconfig", "core.autocrlf\ntrue",
      "file:.git/config", "include.path\nextra.inc",
      "file:C:/Users/u/.gitconfig", "includeIf.gitdir:C:/w/.path\n~/work.inc",
      "file:C:/Users/u/.gitconfig", "include.path\nD:/shared/team.inc",
      "",
    ].join("\0");
    expect(configSources(listing, "C:\\w\\repo", path.win32).sort()).toEqual(
      [
        "C:\\Program Files\\Git\\etc\\gitconfig",
        "C:\\w\\repo\\.git\\config",
        "C:\\w\\repo\\.git\\extra.inc",
        "C:\\Users\\u\\.gitconfig",
        path.win32.join(home, "work.inc"),
        "D:\\shared\\team.inc",
      ].sort(),
    );
  });

  test("watchedPaths covers the repository and global config, HEAD, replace refs and grafts", () => {
    // In this platform's spelling: `\\w\\repo\\...` on Windows.
    const n = (p: string) => path.join(p);
    const dirs = { gitDir: n("/w/repo/.git/worktrees/x"), commonDir: n("/w/repo/.git"), topLevel: n("/w/x") };
    const watched = watchedPaths(dirs, [n("/etc/gitconfig")]);
    for (const p of [
      "/w/repo/.git/config", "/w/repo/.git/worktrees/x/config.worktree", "/w/repo/.git/worktrees/x/HEAD",
      "/w/repo/.git/refs/replace/", "/w/repo/.git/packed-refs", "/w/repo/.git/reftable/tables.list",
      "/w/repo/.git/info/grafts", "/w/repo/.git/shallow", "/etc/gitconfig",
    ]) expect(watched).toContain(n(p));
  });

  test("the system config is watched where each git on PATH would keep it, absent or not", () => {
    const candidates = systemConfigCandidates(["/opt/homebrew/bin", "/usr/bin", "relative/bin", "/usr/local/bin/"].join(":"), path.posix);
    expect(candidates.sort()).toEqual(
      ["/etc/gitconfig", "/opt/homebrew/etc/gitconfig", "/usr/etc/gitconfig", "/usr/local/etc/gitconfig"].sort(),
    );
    // Git for Windows keeps it in `<install>\\etc\\gitconfig`, next to the `cmd` folder on PATH;
    // there is no `/etc/gitconfig`.
    const windows = systemConfigCandidates(["C:\\Program Files\\Git\\cmd", "relative\\bin", "C:\\tools\\bin\\"].join(";"), path.win32);
    expect(windows.sort()).toEqual(["C:\\Program Files\\Git\\etc\\gitconfig", "C:\\tools\\etc\\gitconfig"].sort());
    const saved = process.env.GIT_CONFIG_SYSTEM;
    try {
      delete process.env.GIT_CONFIG_SYSTEM;
      const dirs = { gitDir: "/w/repo/.git", commonDir: "/w/repo/.git", topLevel: "/w/repo" };
      expect(watchedPaths(dirs)).toEqual(expect.arrayContaining(systemConfigCandidates()));
    } finally {
      if (saved !== undefined) process.env.GIT_CONFIG_SYSTEM = saved;
    }
  });
});

describe("a rescan at the same HEAD notices", () => {
  let tmp: string;
  let repo: string;
  const now = Math.floor(Date.now() / 1000);
  const savedGlobal = process.env.GIT_CONFIG_GLOBAL;

  function git(args: string[], at?: number): string {
    const env = at === undefined ? process.env : { ...process.env, GIT_AUTHOR_DATE: `@${at} +0000`, GIT_COMMITTER_DATE: `@${at} +0000` };
    return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
      cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env,
    });
  }
  const churnOf = (s: AtlasSnapshot) => Object.fromEntries(s.files.map((f) => [f[0], f[4]]));
  async function uncached(): Promise<AtlasSnapshot> {
    churnCache.clear();
    return scanRepo(repo);
  }
  /** A rescan (cache filled first) equals a scan with nothing cached. */
  async function rescanIsExact(): Promise<AtlasSnapshot> {
    const rescan = await scanRepo(repo);
    expect({ ...rescan, scannedAt: 0 }).toEqual({ ...(await uncached()), scannedAt: 0 });
    await scanRepo(repo); // refill for the next step
    // ... and the refilled entry is a hit as things stand, so a miss after a change is the change.
    const dirs = parseGitDirs(repo, git(["rev-parse", "--show-prefix", "--is-shallow-repository", "--absolute-git-dir", "--git-common-dir"]))!;
    const inputs = fingerprint(await stampLines(watchedPaths(dirs, churnCache.sources(repo))));
    const cutoff = Math.floor(Date.now() / 1000) - 90 * DAY;
    expect(churnCache.get(repo, 90, git(["rev-parse", "HEAD"]).trim(), cutoff, inputs)).toBeDefined();
    return rescan;
  }

  beforeAll(() => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-churn-inputs-")));
    repo = path.join(tmp, "repo");
    fs.mkdirSync(repo);
    // An isolated global config, so the user's own settings do not take part.
    fs.writeFileSync(path.join(tmp, "global"), "");
    process.env.GIT_CONFIG_GLOBAL = path.join(tmp, "global");
    git(["init", "-q", "-b", "main"]);
    const body = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    fs.writeFileSync(path.join(repo, "x.ts"), body);
    git(["add", "-A"]);
    git(["commit", "-q", "-m", "add x"], now - 3 * DAY);
    git(["mv", "x.ts", "y.ts"]);
    git(["commit", "-q", "-m", "rename x to y"], now - 2 * DAY);
    fs.writeFileSync(path.join(repo, "x.ts"), "a new x\n"); // the old path, reused
    git(["add", "-A"]);
    git(["commit", "-q", "-m", "new x"], now - DAY);
  });

  afterAll(() => {
    if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
    churnCache.clear();
    removeTempDir(tmp);
  });

  test("diff.renames changed in the repository config", async () => {
    await uncached();
    expect(churnOf(await rescanIsExact())).toEqual({ "x.ts": 2, "y.ts": 1 }); // the rename is y's
    git(["config", "diff.renames", "false"]);
    expect(churnOf(await rescanIsExact())).toEqual({ "x.ts": 3, "y.ts": 1 }); // now a delete of x
    git(["config", "--unset", "diff.renames"]);
    expect(churnOf(await rescanIsExact())).toEqual({ "x.ts": 2, "y.ts": 1 });
  }, GIT_HEAVY_MS);

  test("a replace ref added and removed", async () => {
    await uncached();
    const parent = git(["rev-parse", "HEAD~1"]).trim();
    // Graft HEAD~1 as a root: the first commit drops out of the walk, and HEAD~1 shows its tree.
    git(["replace", "--graft", parent]);
    const grafted = await rescanIsExact();
    expect(grafted.git.commitsScanned).toBe(2);
    expect(churnOf(grafted)).toEqual({ "x.ts": 1, "y.ts": 1 });
    git(["replace", "-d", parent]);
    const restored = await rescanIsExact();
    expect(restored.git.commitsScanned).toBe(3);
    expect(churnOf(restored)).toEqual({ "x.ts": 2, "y.ts": 1 });
  }, GIT_HEAVY_MS);

  test("a setting in a file the global config includes", async () => {
    const included = path.join(tmp, "included");
    fs.writeFileSync(included, "");
    // Forward slashes: in a git config value a backslash starts an escape (`C:\\Users` is an error).
    fs.writeFileSync(path.join(tmp, "global"), `[include]\n\tpath = ${included.replaceAll("\\", "/")}\n`);
    await uncached();
    await scanRepo(repo); // the first miss learns about the included file
    expect(churnOf(await rescanIsExact())).toEqual({ "x.ts": 2, "y.ts": 1 });
    fs.writeFileSync(included, "[diff]\n\trenames = false\n");
    expect(churnOf(await rescanIsExact())).toEqual({ "x.ts": 3, "y.ts": 1 });
    fs.writeFileSync(path.join(tmp, "global"), "");
  }, GIT_HEAVY_MS);

  test("a system config created where none existed", async () => {
    // A git whose system file is `<prefix>/etc/gitconfig`, as built with `--prefix=<prefix>`. The
    // variable is set inside the wrapper only, so this process (and its fingerprint) does not see
    // it: the file is absent, so no listing names it, and only its place next to git can.
    const prefix = path.join(tmp, "prefix");
    const system = path.join(prefix, "etc", "gitconfig");
    fs.mkdirSync(path.join(prefix, "bin"), { recursive: true });
    fs.mkdirSync(path.dirname(system), { recursive: true });
    // A compiled stand-in (`git.exe` on Windows), see support/config-git.ts.
    execFileSync(process.execPath, [
      "build", "--compile", path.join(import.meta.dir, "support", "config-git.ts"),
      "--define", `STAND_IN_REAL_GIT=${JSON.stringify(Bun.which("git")!)}`,
      "--define", `STAND_IN_CONFIG_SYSTEM=${JSON.stringify(system)}`,
      "--outfile", path.join(prefix, "bin", "git"),
    ], { stdio: "ignore" });
    const savedPath = process.env.PATH;
    process.env.PATH = `${path.join(prefix, "bin")}${path.delimiter}${savedPath}`;
    try {
      await uncached();
      expect(churnOf(await rescanIsExact())).toEqual({ "x.ts": 2, "y.ts": 1 });
      fs.writeFileSync(system, "[diff]\n\trenames = false\n");
      expect(churnOf(await rescanIsExact())).toEqual({ "x.ts": 3, "y.ts": 1 });
      fs.rmSync(system);
      expect(churnOf(await rescanIsExact())).toEqual({ "x.ts": 2, "y.ts": 1 });
    } finally {
      process.env.PATH = savedPath;
      churnCache.clear();
    }
  }, 60_000); // a compile, then a dozen scans and git calls through the stand-in: slow on a loaded machine

  test("a full clone made shallow by `fetch --depth`", async () => {
    // `git fetch --depth` on a full clone writes `.git/shallow` and keeps HEAD where it was, so
    // the log at the same commit loses history. Found by review on 2026-12-13.
    const clone = path.join(tmp, "clone");
    execFileSync("git", ["clone", "-q", "--no-local", repo, clone], { stdio: "ignore" });
    try {
      churnCache.clear();
      const full = await scanRepo(clone);
      expect(full.git.shallow).toBe(false);
      expect(full.git.commitsScanned).toBe(3);
      await scanRepo(clone); // a hit as things stand
      execFileSync("git", ["fetch", "-q", "--depth=1", "origin", "main"], { cwd: clone, stdio: "ignore" });
      const rescan = await scanRepo(clone);
      churnCache.clear();
      const fresh = await scanRepo(clone);
      expect(fresh.git.shallow).toBe(true);
      expect(fresh.git.commitsScanned).toBe(1);
      expect({ ...rescan, scannedAt: 0 }).toEqual({ ...fresh, scannedAt: 0 });
    } finally {
      fs.rmSync(clone, { recursive: true, force: true });
    }
  }, 30_000);

  test("a GIT_ variable in the environment", async () => {
    git(["replace", "--graft", git(["rev-parse", "HEAD~1"]).trim()]);
    await uncached(); // filled with the graft in effect
    process.env.GIT_NO_REPLACE_OBJECTS = "1";
    try {
      expect((await rescanIsExact()).git.commitsScanned).toBe(3);
    } finally {
      delete process.env.GIT_NO_REPLACE_OBJECTS;
    }
    expect((await rescanIsExact()).git.commitsScanned).toBe(2);
    git(["replace", "-d", git(["rev-parse", "HEAD~1"]).trim()]);
  }, GIT_HEAVY_MS);
});

