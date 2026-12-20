/**
 * Scanner and store hardening: symlinks, containment edge cases, Windows-only path shapes, CRLF
 * git output and highlight casing. Runs against the source, with an in-memory MCP client for the
 * one server-level case.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseChurn, scanRepo, spread } from "../src/scanner.ts";
import { createServer } from "../src/server.ts";
import { AtlasStore, canonicalCase, isInside, isUncPath } from "../src/store.ts";
import type { Highlight } from "../src/types.ts";
import { canSymlink } from "./support/symlinks.ts";
import { removeTempDir } from "./support/tmp.ts";

let tmp: string;
let repo: string;
let outside: string;

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    stdio: "ignore",
  });
}

function write(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-hardening-")));
  repo = path.join(tmp, "repo");
  outside = path.join(tmp, "outside");
  fs.mkdirSync(outside);
  write(outside, "secret.txt", "line\n".repeat(77));

  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  write(repo, "src/App.ts", "export const app = 1;\n".repeat(5));
  write(repo, "..cache/notes.md", "inside, despite the name\n");
  // A committed symlink and an untracked one, both pointing outside the repository.
  if (canSymlink) fs.symlinkSync(path.join(outside, "secret.txt"), path.join(repo, "committed-link.txt"));
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  if (canSymlink) fs.symlinkSync(path.join(outside, "secret.txt"), path.join(repo, "src", "untracked-link.txt"));
});

afterAll(() => {
  removeTempDir(tmp);
});

describe("scanner", () => {
  test.skipIf(!canSymlink)("symlinks listed by git are not followed, so nothing outside the root is read", async () => {
    const snapshot = await scanRepo(repo);
    const paths = snapshot.files.map((f) => f[0]);
    expect(paths).not.toContain("committed-link.txt");
    expect(paths).not.toContain("src/untracked-link.txt");
    expect(paths).toContain("src/App.ts");
    // 77 lines would mean the outside file was counted.
    expect(snapshot.files.some((f) => f[1] === 77)).toBe(false);
  });

  test("a directory whose name starts with two dots is scanned", async () => {
    const snapshot = await scanRepo(repo);
    expect(snapshot.files.map((f) => f[0])).toContain("..cache/notes.md");
  });

  test("parseChurn tolerates CRLF line endings", () => {
    // With `-z` the only line break git writes is the one between a header and its first path;
    // a wrapper or a Windows build may turn it into CRLF.
    const { churn, last, commits } = parseChurn("\0@@300\0\r\na.ts\0\0@@200\0\r\na.ts\0b.ts\0");
    expect(commits).toBe(2);
    expect(churn.get("a.ts")).toBe(2);
    expect(churn.get("b.ts")).toBe(1);
    expect(last.get("a.ts")).toBe(300);
    expect([...churn.keys()].some((k) => k.includes("\r"))).toBe(false);
  });
});

describe("containment", () => {
  test("isInside treats `..name` as a child and `..` segments as escapes", () => {
    expect(isInside("/r", "/r/..cache")).toBe(true);
    expect(isInside("/r", "/r/..cache/x")).toBe(true);
    expect(isInside("/r", "/r/...")).toBe(true);
    expect(isInside("/r", "/")).toBe(false);
    expect(isInside("/r", "/r2")).toBe(false);
    expect(isInside("/r", "/other/r")).toBe(false);
  });

  test("isInside uses Windows rules when given path.win32: case, drives and separators", () => {
    const w = path.win32;
    expect(isInside("C:\\Repo", "c:\\repo\\src\\a.ts", w)).toBe(true);
    expect(isInside("C:\\Repo", "C:\\Repo\\..cache", w)).toBe(true);
    expect(isInside("C:\\Repo", "C:\\Repo2\\a.ts", w)).toBe(false);
    expect(isInside("C:\\Repo", "D:\\Repo\\a.ts", w)).toBe(false);
    expect(isInside("C:\\Repo", "C:\\", w)).toBe(false);
    expect(isInside("C:\\Repo", "\\\\server\\share\\a.ts", w)).toBe(false);
  });

  test("UNC and device paths are recognized on Windows only", () => {
    for (const p of ["\\\\server\\share\\x", "//server/share/x", "\\\\?\\C:\\x", "\\\\.\\pipe\\x", "/\\server\\x"]) {
      expect(isUncPath(p, "win32")).toBe(true);
    }
    for (const p of ["C:\\repo", "src\\a.ts", "\\repo", "/repo", ""]) expect(isUncPath(p, "win32")).toBe(false);
    expect(isUncPath("//server/share", "darwin")).toBe(false);
    expect(isUncPath("//server/share", "linux")).toBe(false);
  });

  test("the store still refuses escapes and outside paths", async () => {
    const store = await AtlasStore.create(repo);
    await expect(store.resolveDir("..")).rejects.toThrow("outside the workspace root");
    await expect(store.resolveDir(outside)).rejects.toThrow("outside the workspace root");
    await expect(store.preview(repo, "../outside/secret.txt")).rejects.toThrow("outside");
    expect(await store.resolveDir("..cache")).toBe(path.join(repo, "..cache"));
    expect((await store.preview(repo, "..cache/notes.md")).lines[0]).toBe("inside, despite the name");
  });

  test.skipIf(!canSymlink)("the store refuses symlink escapes, committed or untracked", async () => {
    const store = await AtlasStore.create(repo);
    await expect(store.preview(repo, "committed-link.txt")).rejects.toThrow("outside");
    await expect(store.preview(repo, "src/untracked-link.txt")).rejects.toThrow("outside");
  });
});

describe("highlight casing", () => {
  test("canonicalCase takes the scanned spelling only when exactly one file matches", () => {
    const files = ["src/App.ts", "README.md", "docs/a.md", "docs/A.md"];
    expect(canonicalCase("src/App.ts", files)).toBe("src/App.ts");
    expect(canonicalCase("SRC/app.TS", files)).toBe("src/App.ts");
    expect(canonicalCase("readme.md", files)).toBe("README.md");
    expect(canonicalCase("docs/a.md", files)).toBe("docs/a.md"); // exact match wins
    expect(canonicalCase("DOCS/A.MD", files)).toBe("DOCS/A.MD"); // ambiguous: left as given
    expect(canonicalCase("new/file.ts", files)).toBe("new/file.ts"); // not scanned yet
  });

  test("highlight_files lands a differently cased path on the scanned file", async () => {
    const store = await AtlasStore.create(repo, { cacheMs: 60_000 });
    const server = createServer({ store, loadUi: async () => "<html></html>" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "hardening-test", version: "0.0.0" });
    await client.connect(clientSide);
    try {
      const result = await client.callTool({ name: "highlight_files", arguments: { files: [{ path: "SRC/app.ts", kind: "reading" }] } });
      expect(result.isError).toBeFalsy();
      const highlights = store.getHighlights(repo) as Highlight[];
      expect(highlights.map((h) => h.path)).toEqual(["src/App.ts"]);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("candidate cap", () => {
  test("tracked files are kept when untracked files exceed the cap", async () => {
    const capped = path.join(tmp, "capped");
    fs.mkdirSync(capped);
    git(capped, "init", "-q", "-b", "main");
    write(capped, "src/core.ts", "export const core = 1;\n".repeat(50));
    write(capped, "src/api.ts", "export const api = 1;\n".repeat(40));
    git(capped, "add", "-A");
    git(capped, "commit", "-q", "-m", "init");
    // Untracked, not ignored, and listed by git before the tracked files.
    for (let i = 0; i < 6; i++) write(capped, `aaa-vendor/v${i}.js`, "x\n");

    const snapshot = await scanRepo(capped, { maxCandidates: 4 });
    const paths = snapshot.files.map((f) => f[0]);
    expect(paths).toContain("src/core.ts");
    expect(paths).toContain("src/api.ts");
    expect(paths.filter((p) => p.startsWith("aaa-vendor/")).length).toBe(2);
    // Six git calls and a commit: on a slow Windows runner this took 7.4 s, past bun's 5 s default
    // (PR #3, run 49341410053; passed on rerun).
  }, 60_000);

  test("past the cap, files are taken from every folder, not the first ones git lists", async () => {
    // torvalds/linux (97k files) under the old 60k cap: git's listing stopped in drivers/, and
    // kernel/, mm/, net/ and sound/ were never drawn.
    const wide = path.join(tmp, "wide");
    fs.mkdirSync(wide);
    git(wide, "init", "-q", "-b", "main");
    for (const dir of ["arch", "drivers", "kernel", "mm", "sound"]) {
      for (let i = 0; i < 10; i++) write(wide, `${dir}/f${i}.c`, "int x;\n".repeat(1 + i));
    }
    git(wide, "add", "-A");
    git(wide, "commit", "-q", "-m", "init");
    const snapshot = await scanRepo(wide, { maxCandidates: 20, maxFiles: 10 });
    const folders = new Set(snapshot.files.map((f) => f[0].split("/")[0]));
    expect([...folders].sort()).toEqual(["arch", "drivers", "kernel", "mm", "sound"]);
    expect(snapshot.totals.truncated).toBe(40);
    expect(spread([1, 2, 3, 4, 5, 6, 7, 8], 4)).toEqual([1, 3, 5, 7]);
    expect(spread([1, 2, 3], 5)).toEqual([1, 2, 3]);
    expect(spread([1, 2, 3], 0)).toEqual([]);
  }, 60_000);

  test("explicit undefined options keep their defaults", async () => {
    const snapshot = await scanRepo(repo, { maxFiles: undefined, churnDays: undefined, maxCandidates: undefined });
    expect(snapshot.git.churnDays).toBe(90);
    expect(snapshot.files.length).toBeGreaterThan(0);
  });
});
