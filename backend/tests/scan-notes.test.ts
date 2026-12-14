/**
 * First-run edge cases the user has to understand: an empty folder, folders and files the user
 * may not read, and a tree larger than the file cap. The scan reports each one, and the text
 * summary, the stats line and the view's notes say what happened and what to do.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanRepo } from "../src/scanner.ts";
import { AtlasStore } from "../src/store.ts";
import { EMPTY_NOTE, scanNotes, truncatedNote, unreadableNote } from "../src/scan-notes.ts";
import { summarize, summaryText } from "../src/insights.ts";
import { statsText } from "../../frontend/src/components/stats.ts";
import { removeTempDir } from "./support/tmp.ts";

let tmp: string;
const locked: string[] = [];

function write(root: string, rel: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}

function lock(target: string): void {
  fs.chmodSync(target, 0o000);
  locked.push(target);
}

/** Root ignores permission bits and Windows has no POSIX modes: there, nothing is unreadable. */
function permissionsApply(): boolean {
  if (process.platform === "win32") return false;
  const probe = path.join(tmp, "probe");
  fs.mkdirSync(probe);
  fs.chmodSync(probe, 0o000);
  try {
    fs.readdirSync(probe);
    return false;
  } catch {
    return true;
  } finally {
    fs.chmodSync(probe, 0o755);
    fs.rmSync(probe, { recursive: true });
  }
}

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-notes-")));
});

afterAll(() => {
  for (const target of locked) fs.chmodSync(target, 0o755);
  removeTempDir(tmp);
});

describe("scan notes", () => {
  test("an empty folder says why it is empty and what to map instead", async () => {
    const empty = path.join(tmp, "empty");
    fs.mkdirSync(path.join(empty, "node_modules", "pkg"), { recursive: true });
    write(empty, "node_modules/pkg/index.js", "module.exports = 1;\n");
    const snapshot = await scanRepo(empty);
    expect(snapshot.totals).toEqual({ files: 0, lines: 0, bytes: 0, truncated: 0, dirty: 0 });
    expect(scanNotes(snapshot.totals)).toEqual([EMPTY_NOTE]);
    expect(EMPTY_NOTE).toContain("node_modules");
    const text = summaryText(summarize(snapshot));
    expect(text).toContain("0 files, 0 lines");
    expect(text).toContain(`Note: ${EMPTY_NOTE}`);
  });

  test("an ordinary scan has no notes and no unreadable field", async () => {
    const plain = path.join(tmp, "plain");
    write(plain, "src/a.ts", "export const a = 1;\n");
    const snapshot = await scanRepo(plain);
    expect("unreadable" in snapshot.totals).toBe(false);
    expect(scanNotes(snapshot.totals)).toEqual([]);
    expect(summaryText(summarize(snapshot))).not.toContain("Note:");
  });

  test("files past the cap are counted, with the flag that draws more", async () => {
    const big = path.join(tmp, "big");
    for (let i = 0; i < 8; i++) write(big, `f${i}.ts`, "x\n".repeat(i + 1));
    const snapshot = await scanRepo(big, { maxFiles: 3 });
    expect(snapshot.totals.truncated).toBe(5);
    const note = truncatedNote(3, 5);
    expect(scanNotes(snapshot.totals)).toEqual([note]);
    expect(note).toContain("--max-files");
    expect(summaryText(summarize(snapshot))).toContain(`Note: ${note}`);
  });

  test("git paths past the candidate ceiling count as left out too", async () => {
    const repo = path.join(tmp, "ceiling");
    fs.mkdirSync(repo);
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
    for (let i = 0; i < 6; i++) write(repo, `t${i}.ts`, "x\n");
    execFileSync("git", ["add", "-A"], { cwd: repo });
    for (let i = 0; i < 3; i++) write(repo, `u${i}.ts`, "x\n");
    // 9 listed, 4 considered, 2 drawn: 2 dropped by the file cap and 5 never considered.
    const snapshot = await scanRepo(repo, { maxCandidates: 4, maxFiles: 2 });
    expect(snapshot.files.length).toBe(2);
    expect(snapshot.totals.truncated).toBe(7);
  });

  test("the stats line names what was left out", () => {
    const base = { files: 10, lines: 100, matches: 0, filtering: false, branch: "", dirty: 0 };
    expect(statsText({ ...base, truncated: 1234, unreadable: 0 })).toBe("10 files · 100 lines · 1,234 not drawn");
    expect(statsText({ ...base, truncated: 0, unreadable: 2 })).toBe("10 files · 100 lines · 2 unreadable");
    expect(statsText({ ...base, truncated: 0, unreadable: 0 })).toBe("10 files · 100 lines");
    expect(statsText({ ...base, files: 1, lines: 1, truncated: 0, unreadable: 0 })).toBe("1 file · 1 line");
    // Outside git the header said nothing about it; Churn and Age then looked broken.
    expect(statsText({ ...base, truncated: 0, unreadable: 0, notGit: true })).toBe("10 files · 100 lines · not a git repo");
    expect(statsText({ ...base, truncated: 0, unreadable: 0, branch: "main", notGit: false })).toBe("10 files · 100 lines · main");
  });

  test("notes come most important first and read as sentences", () => {
    const notes = scanNotes({ files: 4000, lines: 1, bytes: 1, truncated: 50, dirty: 0, unreadable: 1 });
    expect(notes).toEqual([unreadableNote(1), truncatedNote(4000, 50)]);
    expect(unreadableNote(1)).toStartWith("1 file or folder could not be read");
    expect(unreadableNote(3)).toStartWith("3 files or folders could not be read");
    for (const note of notes) expect(note).toMatch(/^[A-Z0-9].*\.$/);
  });
});

describe("permission denied", () => {
  test("an unreadable folder is an error that says what to check, not an empty map", async () => {
    if (!permissionsApply()) return;
    const denied = path.join(tmp, "denied");
    write(denied, "a.ts", "export {};\n");
    lock(denied);
    await expect(scanRepo(denied)).rejects.toThrow(/Permission denied: cannot read .*denied\. Check the folder's permissions/);
  });

  test("a tool asked for an unreadable folder says permission denied, not 'not found'", async () => {
    if (!permissionsApply()) return;
    const denied = path.join(tmp, "denied-tool");
    write(denied, "a.ts", "export {};\n");
    lock(denied);
    const store = await AtlasStore.create(tmp);
    // Node resolves the folder and the scan refuses it; bun already refuses to resolve it.
    const read = store.resolveDir("denied-tool").then((root) => store.snapshot(root));
    await expect(read).rejects.toThrow(/^Permission denied: cannot read /);
  });

  test("unreadable subfolders and files are counted; the rest still maps", async () => {
    if (!permissionsApply()) return;
    const partial = path.join(tmp, "partial");
    write(partial, "ok.ts", "a\nb\n");
    write(partial, "locked/hidden.ts", "c\n");
    write(partial, "secret.ts", "d\n");
    lock(path.join(partial, "locked"));
    lock(path.join(partial, "secret.ts"));
    const snapshot = await scanRepo(partial);
    expect(snapshot.files.map((f) => f[0]).sort()).toEqual(["ok.ts", "secret.ts"]);
    expect(snapshot.files.find((f) => f[0] === "secret.ts")?.[1]).toBe(0);
    expect(snapshot.totals.unreadable).toBe(2);
    expect(summaryText(summarize(snapshot))).toContain(`Note: ${unreadableNote(2)}`);
  });

  test("in a git repo, tracked files under an unreadable folder are counted", async () => {
    if (!permissionsApply()) return;
    const repo = path.join(tmp, "repo-denied");
    fs.mkdirSync(repo);
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
    write(repo, "ok.ts", "a\n");
    write(repo, "private/one.ts", "b\n");
    write(repo, "private/two.ts", "c\n");
    execFileSync("git", ["add", "-A"], { cwd: repo });
    lock(path.join(repo, "private"));
    const snapshot = await scanRepo(repo);
    expect(snapshot.git.isRepo).toBe(true);
    expect(snapshot.files.map((f) => f[0])).toEqual(["ok.ts"]);
    expect(snapshot.totals.unreadable).toBe(2);
  });
});
