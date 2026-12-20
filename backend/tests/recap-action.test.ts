import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// @ts-expect-error: a plain .mjs script with no type declarations
import * as action from "../../tools/recap-action/action.mjs";
import { removeTempDir } from "./support/tmp.ts";

// The GitHub Action (`action.yml` at the repository root, steps in `tools/recap-action/action.mjs`):
// annotations, the one pull request comment, the README's copy-paste workflow, and a run of the
// report step on a pull-request-like branch with the built server.

const ROOT = path.join(import.meta.dir, "..", "..");
const ACTION_YML = fs.readFileSync(path.join(ROOT, "action.yml"), "utf8");
const ENTRY = path.join(ROOT, "backend", "dist", "index.js");
const SCRIPT = path.join(ROOT, "tools", "recap-action", "action.mjs");
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-action-")));
afterAll(() => removeTempDir(tmp));

/** The inputs action.yml declares (two-space keys under `inputs:`). */
function declaredInputs(): string[] {
  const block = /^inputs:\n([\s\S]*?)^\S/m.exec(ACTION_YML)![1]!;
  return [...block.matchAll(/^ {2}([a-z][a-z0-9-]*):\s*$/gm)].map((m) => m[1]!);
}

describe("action.yml", () => {
  test("inputs reach scripts only through env; every ${{ inputs.x }} is declared; other actions pinned to a SHA", () => {
    const inputs = declaredInputs();
    for (const m of ACTION_YML.matchAll(/\$\{\{\s*inputs\.([a-z0-9-]+)\s*\}\}/g)) expect(inputs).toContain(m[1]!);
    // No ${{ }} inside a `run:` script (injection): runs are one line or a block without it.
    const runs = [...ACTION_YML.matchAll(/^\s+run:\s*(\|\n(?:\s{8,}.*\n?)+|.*)$/gm)].map((m) => m[1]!);
    expect(runs.length).toBeGreaterThan(2);
    for (const run of runs) expect(run).not.toContain("${{");
    for (const m of ACTION_YML.matchAll(/^\s+(?:- )?uses:\s*(\S+)/gm)) expect(m[1]!).toMatch(/@[0-9a-f]{40}$/);
    expect(ACTION_YML).toMatch(/comment:\n[\s\S]*?default: 'false'/);
  });

  test("the build's cache key is a hash of the server sources", () => {
    const key = action.buildKey(ROOT);
    expect(key).toMatch(/^vibe-atlas-recap-[a-z0-9]+-node\d+-[0-9a-f]{24}$/);
    expect(action.buildKey(ROOT)).toBe(key);
  });
});

describe("annotations", () => {
  const recap = {
    review: {
      items: [
        { id: "tests-weakened", status: "look", label: "Tests not weakened", detail: "tests/a.test.ts: 1 skip added.\nsecond line 100%", files: ["tests/a.test.ts"] },
        { id: "sensitive", status: "look", label: "No sensitive files changed", detail: "CI configuration: 1 file.", files: [".github/workflows/ci.yml", "a,b:c.ts"] },
        { id: "tests-with-code", status: "ok", label: "Tests changed along with the code", detail: "fine" },
        { id: "x", status: "look", label: "No file", detail: "d" },
      ],
    },
  };
  test("one warning per file of a look item, paths from the workspace root, escaped", () => {
    const lines: string[] = action.annotations(recap, "packages/app");
    expect(lines).toEqual([
      "::warning file=packages/app/tests/a.test.ts,title=Before you trust it%3A Tests not weakened::tests/a.test.ts: 1 skip added.%0Asecond line 100%25",
      "::warning file=packages/app/.github/workflows/ci.yml,title=Before you trust it%3A No sensitive files changed::CI configuration: 1 file.",
      "::warning file=packages/app/a%2Cb%3Ac.ts,title=Before you trust it%3A No sensitive files changed::CI configuration: 1 file.",
      "::warning title=Before you trust it%3A No file::d",
    ]);
    expect(action.annotations(recap, ".")[0]).toStartWith("::warning file=tests/a.test.ts,");
  });
  test("at most 10 per step, then a notice saying how many were left out", () => {
    const many = { review: { items: [{ status: "look", label: "L", detail: "d", files: Array.from({ length: 14 }, (_, i) => `f${i}.ts`) }] } };
    const lines: string[] = action.annotations(many, ".");
    expect(lines.length).toBe(11);
    expect(lines[10]).toContain("4 more look item(s) not annotated");
  });
});

describe("the pull request comment", () => {
  type Call = { url: string; method: string; body?: string };
  const fakeGitHub = (pages: { id: number; body: string }[][], status = { list: 200, write: 201 }) => {
    const calls: Call[] = [];
    const fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
      calls.push({ url, method: init.method ?? "GET", ...(init.body ? { body: init.body } : {}) });
      if ((init.method ?? "GET") === "GET") {
        const page = Number(new URL(url).searchParams.get("page"));
        return new Response(JSON.stringify(pages[page - 1] ?? []), { status: status.list });
      }
      return new Response("{}", { status: status.write });
    };
    return { fetch, calls };
  };
  const filler = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: from + i, body: "lgtm" }));

  test("creates one comment, then edits it on the next run (found on a later page)", async () => {
    const first = fakeGitHub([filler(3)]);
    const body = action.commentBody("### Pull request review (from git)\n");
    expect(body).toStartWith(action.MARKER);
    expect(await action.upsertComment({ fetch: first.fetch, api: "https://api.example", repository: "o/r", number: 7, token: "t", body })).toBe("created");
    expect(first.calls.at(-1)).toMatchObject({ method: "POST", url: "https://api.example/repos/o/r/issues/7/comments" });
    const second = fakeGitHub([filler(100), [...filler(5, 100), { id: 999, body }]]);
    expect(await action.upsertComment({ fetch: second.fetch, api: "https://api.example/", repository: "o/r", number: 7, token: "t", body })).toBe("updated");
    expect(second.calls.at(-1)).toMatchObject({ method: "PATCH", url: "https://api.example/repos/o/r/issues/comments/999" });
  });

  test("a fork's read-only token: skipped with the reason, never thrown", async () => {
    const fork = fakeGitHub([[]], { list: 200, write: 403 });
    const outcome: string = await action.upsertComment({ fetch: fork.fetch, repository: "o/r", number: 7, token: "t", body: "x" });
    expect(outcome).toStartWith("skipped: the token cannot write");
    expect(outcome).toContain("fork");
    expect(await action.upsertComment({ fetch: fork.fetch, repository: "o/r", number: 7, token: "", body: "x" })).toStartWith("skipped: no token");
    expect(await action.upsertComment({ fetch: fork.fetch, repository: "o/r", token: "t", body: "x" })).toStartWith("skipped: not a pull request");
  });

  test("a body longer than a comment allows is cut, with a pointer to the summary", () => {
    const body: string = action.commentBody("x".repeat(80_000));
    expect(body.length).toBeLessThan(65_536);
    expect(body).toContain("the job summary has the rest");
  });
});

describe("the report step on a pull-request-like branch", () => {
  test.skipIf(!fs.existsSync(ENTRY))("summary, annotations and outputs from the built server; comment off by default", () => {
    const repo = path.join(tmp, "caller");
    fs.mkdirSync(repo);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" }).trim();
    const write = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
      fs.writeFileSync(path.join(repo, rel), text);
    };
    git("init", "-q", "-b", "main");
    write("src/sum.js", "export const sum = (a, b) => a + b;\n");
    write("tests/sum.test.js", 'import { it } from "node:test";\nit("sums", () => {});\n');
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    const base = git("rev-parse", "HEAD");
    git("checkout", "-q", "-b", "agent/patch");
    write("src/sum.js", "export const sum = (a, b) => a + b + 0;\n");
    write("tests/sum.test.js", 'import { it } from "node:test";\nit.skip("sums", () => {});\n');
    write(".github/workflows/ci.yml", "on: [push]\njobs: {}\n");
    git("add", "-A");
    git("commit", "-q", "-m", "agent: fix sum");
    const summary = path.join(tmp, "summary.md");
    const outputFile = path.join(tmp, "output.txt");
    const res = spawnSync("node", [SCRIPT, "report"], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, GITHUB_WORKSPACE: repo, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: outputFile, RUNNER_TEMP: tmp, ATLAS_BIN: ENTRY, ATLAS_BASE: base, ATLAS_HEAD: "agent/patch", ATLAS_PATH: ".", ATLAS_COMMENT: "false" },
    });
    expect(res.status).toBe(0);
    const md = fs.readFileSync(summary, "utf8");
    expect(md).toContain("### Pull request review (from git)");
    expect(md).toContain("tests/sum.test.js: 1 skip added");
    expect(md).toContain("CI configuration");
    expect(res.stdout).toContain("::warning file=tests/sum.test.js,title=Before you trust it%3A Tests not weakened::");
    expect(res.stdout).toContain("::warning file=.github/workflows/ci.yml,title=Before you trust it%3A No sensitive files changed::");
    expect(res.stdout).not.toContain("comment");
    const outputs = fs.readFileSync(outputFile, "utf8");
    expect(outputs).toContain("look=2\n");
    expect(outputs).toContain("files=3\n");
    expect(outputs).toContain("commits=1\n");
  });

  test("no base (not a pull request event): an error that says what to set", () => {
    const res = spawnSync("node", [SCRIPT, "report"], { encoding: "utf8", env: { ...process.env, ATLAS_BASE: "", GITHUB_STEP_SUMMARY: "" } });
    expect(res.status).toBe(2);
    expect(res.stdout).toContain("::error title=Vibe Atlas recap::No base commit");
  });
});
