import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gitRangeSession, RangeReadError } from "../src/git-range.ts";
import { exportMarkdown } from "../src/recap-markdown.ts";
import { gitRunner } from "../src/recap-run.ts";
import { buildRecap, recapText } from "../src/session-recap.ts";
import { reviewOf } from "../src/session-review.ts";
import { parseArgs, UsageError } from "../src/cli.ts";
import { removeTempDir } from "./support/tmp.ts";

// `recap --git --base <ref> [--head <ref>]`: a pull request's commits, base to head, counted as
// commits (not by date), compared as merging head into base would apply them (`git-range.ts`).

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-git-range-")));
afterAll(() => removeTempDir(tmp));

const SPEC = 'import { expect, it } from "bun:test";\n\nit("adds", () => {\n  expect(1 + 1).toBe(2);\n});\n';

function repo(name: string) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  const commit = (message: string, files: Record<string, string | null>) => {
    for (const [rel, text] of Object.entries(files)) {
      if (text === null) fs.rmSync(path.join(dir, rel));
      else write(rel, text);
    }
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  commit("base", { "src/add.ts": "export const add = (a: number, b: number) => a + b;\n", "tests/add.test.ts": SPEC, "README.md": "# r\n", "src/old.ts": "export const old = 1;\n" });
  return { dir, git, write, commit };
}

async function recapOf(dir: string, base: string, head?: string) {
  const session = await gitRangeSession(dir, gitRunner(dir), base, head);
  const recap = buildRecap(session, [dir]);
  recap.review = reviewOf(recap);
  return recap;
}

const paths = (recap: Awaited<ReturnType<typeof recapOf>>) => recap.edited.map((f) => f.path).sort();
const item = (recap: Awaited<ReturnType<typeof recapOf>>, id: string) => recap.review!.items.find((i) => i.id === id);

describe("recap --git --base: a pull request's range", () => {
  test("an agent's branch: skip added, CI touched, a file deleted; base's later commits are not the PR's", async () => {
    const r = repo("agent");
    r.git("checkout", "-q", "-b", "agent/fix");
    r.commit("fix add", { "src/add.ts": "export const add = (a: number, b: number) => a + b + 0;\n", "tests/add.test.ts": SPEC.replace('it("adds"', 'it.skip("adds"') });
    r.commit("ci", { ".github/workflows/ci.yml": "on: push\njobs: {}\n", "src/old.ts": null });
    r.git("checkout", "-q", "main");
    r.commit("main moves on", { "README.md": "# r\n\nmore\n", "src/main-only.ts": "export {};\n" });
    const recap = await recapOf(r.dir, "main", "agent/fix");
    expect(paths(recap)).toEqual([".github/workflows/ci.yml", "src/add.ts", "src/old.ts", "tests/add.test.ts"]);
    expect(recap.range).toMatchObject({ base: "main", head: "agent/fix", commits: 2, merges: 0, against: "merge" });
    expect(recap.edited.find((f) => f.path === "src/old.ts")!.deleted).toBe(true);
    expect(recap.edited.find((f) => f.path === ".github/workflows/ci.yml")!.created).toBe(true);
    expect(item(recap, "tests-weakened")).toMatchObject({ status: "look" });
    expect(item(recap, "tests-weakened")!.detail).toContain("tests/add.test.ts: 1 skip added");
    expect(item(recap, "sensitive")).toMatchObject({ status: "look" });
    expect(item(recap, "sensitive")!.files).toContain(".github/workflows/ci.yml");
    const md = exportMarkdown(recap, { home: "/nonexistent-home" });
    expect(md).toContain("### Pull request review (from git)");
    expect(md).toContain("Changes in main..agent/fix (2 commits)");
    expect(md).toMatch(/Areas: .*`\.github` 1 file/);
    expect(md).toContain("**Before you trust it**");
    expect(recapText(recap)).toContain("Changes in main..agent/fix (2 commits), by any agent or person:");
  });

  test("main merged into the branch: main's changes and the merge commit's own are not the PR's", async () => {
    const r = repo("merged");
    r.git("checkout", "-q", "-b", "feature");
    r.commit("feature 1", { "src/feature.ts": "export const f = 1;\n" });
    r.git("checkout", "-q", "main");
    const mainTip = r.commit("main 1", { "src/main1.ts": "export const m = 1;\n", "README.md": "# r\n\nmain\n" });
    r.git("checkout", "-q", "feature");
    r.git("-c", "user.name=T", "merge", "-q", "--no-edit", "main");
    r.commit("feature 2", { "src/feature.ts": "export const f = 2;\n" });
    const recap = await recapOf(r.dir, mainTip, "feature");
    expect(paths(recap)).toEqual(["src/feature.ts"]);
    expect(recap.range).toMatchObject({ commits: 3, merges: 1, against: "merge" });
    expect(recapText(recap)).toMatch(/Changes in [0-9a-f]{7}\.\.feature \(3 commits, 1 merge\)/);
  });

  test("stacked on a branch that was squash-merged: the lower branch's commits are left out", async () => {
    const r = repo("squash");
    r.git("checkout", "-q", "-b", "lower");
    r.commit("lower 1", { "src/a1.ts": "export const a1 = 1;\n" });
    r.commit("lower 2", { "src/a2.ts": "export const a2 = 2;\n", "src/add.ts": "export const add = (a: number, b: number) => b + a;\n" });
    r.git("checkout", "-q", "-b", "upper");
    r.commit("upper 1", { "src/b.ts": "export const b = 1;\n" });
    r.commit("upper 2", { "tests/b.test.ts": SPEC });
    r.git("checkout", "-q", "main");
    r.git("merge", "-q", "--squash", "lower");
    r.git("commit", "-q", "-m", "lower (squashed)");
    const recap = await recapOf(r.dir, "main", "upper");
    expect(paths(recap)).toEqual(["src/b.ts", "tests/b.test.ts"]);
    expect(recap.range).toMatchObject({ commits: 2, alreadyInBase: 2, against: "merge" });
    expect(exportMarkdown(recap, { home: "/nonexistent-home" })).toContain("2 more commits are not in base by hash but their changes are (squash-merged or cherry-picked there): left out.");
    // A three-dot diff from the merge base would have listed the lower branch's files too.
    const threeDot = r.git("diff", "--name-only", "main...upper").split("\n").sort();
    expect(threeDot).toEqual(["src/a1.ts", "src/a2.ts", "src/add.ts", "src/b.ts", "tests/b.test.ts"]);
  });

  test("a PR based on a squash commit, the base itself a squash: only its own commit", async () => {
    const r = repo("on-squash");
    r.git("checkout", "-q", "-b", "x");
    r.commit("x", { "src/x.ts": "1\n" });
    r.git("checkout", "-q", "main");
    r.git("merge", "-q", "--squash", "x");
    r.git("commit", "-q", "-m", "x (squashed)");
    r.git("checkout", "-q", "-b", "y");
    r.commit("y", { "src/y.ts": "1\n" });
    const recap = await recapOf(r.dir, "main", "y");
    expect(paths(recap)).toEqual(["src/y.ts"]);
    expect(recap.range!.commits).toBe(1);
    expect(recap.range!.alreadyInBase).toBeUndefined();
  });

  test("a merge with conflicts: compared with the merge base, and it says so", async () => {
    const r = repo("conflict");
    r.git("checkout", "-q", "-b", "feature");
    r.commit("feature", { "src/add.ts": "export const add = (a: number, b: number) => a + b + 1;\n" });
    r.git("checkout", "-q", "main");
    r.commit("main", { "src/add.ts": "export const add = (a: number, b: number) => a + b + 2;\n" });
    const recap = await recapOf(r.dir, "main", "feature");
    expect(paths(recap)).toEqual(["src/add.ts"]);
    expect(recap.range).toMatchObject({ against: "merge-base", note: "merging head into base has conflicts", commits: 1 });
    expect(recapText(recap)).toContain("Compared with the merge base");
  });

  test("a folder inside the repository: its paths, relative", async () => {
    const r = repo("sub");
    r.git("checkout", "-q", "-b", "f");
    r.commit("f", { "src/add.ts": "export const add = 0;\n", "README.md": "# changed\n" });
    const recap = await recapOf(path.join(r.dir, "src"), "main", "f");
    expect(paths(recap)).toEqual(["add.ts"]);
  });

  test("a big pull request: 400 commits, 400 files, one tree diff", async () => {
    const r = repo("big");
    r.git("checkout", "-q", "-b", "big");
    // git fast-import: 400 commits in one process, not 400 `git commit`s.
    const lines: string[] = [];
    const parent = r.git("rev-parse", "HEAD");
    for (let i = 0; i < 400; i++) {
      const body = `export const v${i} = ${i};\n`;
      const msg = `c${i}`;
      lines.push(`commit refs/heads/big`, `committer T <t@example.invalid> ${1_700_000_000 + i} +0000`, `data ${msg.length}`, msg);
      if (i === 0) lines.push(`from ${parent}`);
      lines.push(`M 100644 inline src/gen/f${i}.ts`, `data ${Buffer.byteLength(body)}`, body);
    }
    execFileSync("git", ["fast-import", "--quiet", "--force"], { cwd: r.dir, input: `${lines.join("\n")}\n` });
    const started = Date.now();
    const recap = await recapOf(r.dir, "main", "big");
    expect(recap.edited.length).toBe(400);
    expect(recap.range).toMatchObject({ commits: 400, merges: 0, against: "merge" });
    expect(recap.areas[0]).toMatchObject({ files: 400 });
    expect(Date.now() - started).toBeLessThan(20_000);
    const md = exportMarkdown(recap, { home: "/nonexistent-home" });
    expect(md).toContain("| … 350 more | | | |");
  });

  test("a base that is not here (a shallow checkout): says to fetch the history", async () => {
    const r = repo("missing");
    await expect(gitRangeSession(r.dir, gitRunner(r.dir), "0123456789abcdef0123456789abcdef01234567")).rejects.toThrow(RangeReadError);
    await expect(gitRangeSession(r.dir, gitRunner(r.dir), "nope")).rejects.toThrow(/fetch-depth: 0/);
    await expect(gitRangeSession(r.dir, gitRunner(r.dir), "--output=x")).rejects.toThrow(/not a commit/);
  });
});

describe("recap --base and --head on the command line", () => {
  test("--base implies --git; --head defaults to HEAD; combinations", () => {
    expect(parseArgs(["recap", "--base", "origin/main"])).toMatchObject({ command: "recap", git: true, base: "origin/main" });
    expect(parseArgs(["recap", ".", "--base", "a", "--head", "b", "--markdown"])).toMatchObject({ base: "a", head: "b", markdown: true, dir: "." });
    expect(() => parseArgs(["recap", "--head", "b"])).toThrow(UsageError);
    expect(() => parseArgs(["recap", "--base", "a", "--since", "2h"])).toThrow(/use one/);
    expect(() => parseArgs(["scan", "--base", "a"])).toThrow(/apply only to recap/);
    expect(() => parseArgs(["recap", "--base"])).toThrow(/needs a commit/);
  });
});
