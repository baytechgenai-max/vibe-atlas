/**
 * Git repository shapes beyond the happy path: no commits yet, a detached HEAD, an ignored
 * directory, a submodule, an unresolved merge, a subdirectory scan, and a scan that must not take
 * git's index lock. Each case builds its own small repository.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanRepo } from "../src/scanner.ts";
import { FLAG_DIRTY, type AtlasSnapshot, type FileTuple } from "../src/types.ts";
import { removeTempDir } from "./support/tmp.ts";

let tmp: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "protocol.file.allow=always", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
}

function write(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

/** A fresh repository with one committed file. */
function repoWithCommit(name: string): string {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  write(dir, "src/main.ts", "export const main = 1;\n".repeat(10));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  return dir;
}

const paths = (snapshot: AtlasSnapshot) => snapshot.files.map((f) => f[0]);
const fileOf = (snapshot: AtlasSnapshot, rel: string): FileTuple | undefined => snapshot.files.find((f) => f[0] === rel);

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-git-edge-")));
});

afterAll(() => {
  removeTempDir(tmp);
});

describe("repository states", () => {
  test("a repository with no commits keeps its branch name and lists staged and untracked files", async () => {
    const dir = path.join(tmp, "unborn");
    fs.mkdirSync(dir);
    git(dir, "init", "-q", "-b", "trunk");
    write(dir, "staged.ts", "a\nb\n");
    write(dir, "loose.ts", "c\n");
    git(dir, "add", "staged.ts");

    const snapshot = await scanRepo(dir);
    expect(snapshot.git.isRepo).toBe(true);
    expect(snapshot.git.branch).toBe("trunk"); // `rev-parse --abbrev-ref HEAD` fails here
    expect(snapshot.git.commitsScanned).toBe(0);
    expect(paths(snapshot).sort()).toEqual(["loose.ts", "staged.ts"]);
    expect(snapshot.totals.dirty).toBe(2);
  });

  test("a detached HEAD is named by its commit, not as a bare HEAD", async () => {
    const dir = repoWithCommit("detached");
    const sha = git(dir, "rev-parse", "--short", "HEAD").trim();
    git(dir, "checkout", "-q", "--detach");

    const snapshot = await scanRepo(dir);
    expect(snapshot.git.branch).toBe(`detached at ${sha}`);
    expect(paths(snapshot)).toEqual(["src/main.ts"]);
    expect(snapshot.git.commitsScanned).toBe(1);
  });

  test("an ignored directory is walked instead of drawn empty", async () => {
    const dir = repoWithCommit("ignored");
    write(dir, ".gitignore", "generated/\n");
    write(dir, "generated/out.js", "x\n".repeat(4));
    write(dir, "generated/deep/more.js", "y\n");

    const snapshot = await scanRepo(path.join(dir, "generated"));
    expect(paths(snapshot).sort()).toEqual(["deep/more.js", "out.js"]);
    expect(snapshot.git.isRepo).toBe(false); // no git history applies to ignored files
  });

  test("an empty repository scans to an empty map without failing", async () => {
    const dir = path.join(tmp, "empty");
    fs.mkdirSync(dir);
    git(dir, "init", "-q", "-b", "main");
    const snapshot = await scanRepo(dir);
    expect(snapshot.files).toEqual([]);
    expect(snapshot.totals.files).toBe(0);
  });
});

describe("repository structure", () => {
  test("a submodule is skipped cleanly and the superproject's files keep their churn", async () => {
    const lib = repoWithCommit("lib-origin");
    const dir = repoWithCommit("super");
    git(dir, "submodule", "add", "-q", lib, "vendor/lib");
    git(dir, "commit", "-q", "-m", "add submodule");

    const snapshot = await scanRepo(dir);
    // The gitlink is a directory, not a tile; the submodule's own files belong to its own map.
    expect(paths(snapshot).sort()).toEqual([".gitmodules", "src/main.ts"]);
    expect(fileOf(snapshot, "src/main.ts")![4]).toBe(1);
    expect(snapshot.totals.dirty).toBe(0);

    // Mapping the submodule directory itself uses the submodule's repository.
    const sub = await scanRepo(path.join(dir, "vendor/lib"));
    expect(sub.git.isRepo).toBe(true);
    expect(paths(sub)).toEqual(["src/main.ts"]);
  }, 20_000); // many git processes: slow to start on Windows

  test("an unmerged path is drawn once, flagged dirty", async () => {
    const dir = repoWithCommit("conflict");
    git(dir, "checkout", "-q", "-b", "other");
    write(dir, "src/main.ts", "other\n");
    git(dir, "commit", "-q", "-am", "other");
    git(dir, "checkout", "-q", "main");
    write(dir, "src/main.ts", "mine\n");
    git(dir, "commit", "-q", "-am", "mine");
    try {
      git(dir, "merge", "-q", "other");
    } catch {
      // expected: the merge stops with a conflict
    }
    expect(git(dir, "ls-files").split("\n").filter((l) => l === "src/main.ts").length).toBe(3);

    const snapshot = await scanRepo(dir);
    expect(paths(snapshot)).toEqual(["src/main.ts"]);
    expect(fileOf(snapshot, "src/main.ts")![6] & FLAG_DIRTY).toBeTruthy();
  });

  test("a subdirectory scan maps dirty and untracked paths onto its own relative paths", async () => {
    const dir = repoWithCommit("subdir");
    write(dir, "src/main.ts", "changed\n");
    write(dir, "src/fresh.ts", "new\n");
    write(dir, "elsewhere.ts", "outside the scan\n");

    const snapshot = await scanRepo(path.join(dir, "src"));
    expect(paths(snapshot).sort()).toEqual(["fresh.ts", "main.ts"]);
    expect(fileOf(snapshot, "main.ts")![6] & FLAG_DIRTY).toBeTruthy();
    expect(fileOf(snapshot, "fresh.ts")![6] & FLAG_DIRTY).toBeTruthy();
    expect(snapshot.totals.dirty).toBe(2);
  });
});

describe("unusual file names", () => {
  test("paths git would quote keep their churn and commit time", async () => {
    const dir = repoWithCommit("odd-names");
    // Line-mode `git log` quotes a name holding a newline, tab, `"` or `\`; those used to lose
    // their churn. Windows cannot create them, so it checks only the portable names.
    const portable = ["@@123", "文档/说明.md", "space name.ts"];
    const posixOnly = ["new\nline.ts", "tab\there.ts", 'quote"d.ts', "back\\slash.ts"];
    const names = process.platform === "win32" ? portable : [...portable, ...posixOnly];
    for (const name of names) write(dir, name, "one\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "odd names");
    for (const name of names) write(dir, name, "one\ntwo\n");
    git(dir, "commit", "-q", "-am", "touch odd names");

    const snapshot = await scanRepo(dir);
    expect(snapshot.git.commitsScanned).toBe(3);
    for (const name of names) {
      const tile = fileOf(snapshot, name);
      expect(tile, name).toBeDefined();
      expect(tile![4], name).toBe(2);
      expect(tile![5], name).toBeGreaterThan(0);
    }
    expect(fileOf(snapshot, "src/main.ts")![4]).toBe(1);
  });
});

describe("index lock", () => {
  test("a scan never rewrites the index, so it cannot hold index.lock against the user's git", async () => {
    const dir = repoWithCommit("locks");
    const file = path.join(dir, "src/main.ts");
    // New mtime, same content: a locking `git status` would refresh and rewrite the index.
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(file, later, later);
    const index = path.join(dir, ".git/index");
    const before = fs.readFileSync(index);

    const snapshot = await scanRepo(dir);
    expect(fileOf(snapshot, "src/main.ts")![6] & FLAG_DIRTY).toBeFalsy(); // content is unchanged
    expect(fs.readFileSync(index).equals(before)).toBe(true);
  });
});
