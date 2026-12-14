import { expect, test } from "bun:test";
import { rankHotspots, summarize, summaryText, topDirectories } from "../src/insights.ts";
import { LANGUAGES } from "../src/languages.ts";
import type { AtlasSnapshot, FileTuple } from "../src/types.ts";

function snapshotOf(files: FileTuple[], isRepo: boolean, git: Partial<AtlasSnapshot["git"]> = {}): AtlasSnapshot {
  return {
    version: 1,
    name: "demo",
    root: "/demo",
    scannedAt: 0,
    git: { isRepo, churnDays: 90, commitsScanned: 0, ...git },
    totals: { files: files.length, lines: files.reduce((sum, f) => sum + f[1], 0), bytes: 0, truncated: 0, dirty: 0 },
    languages: LANGUAGES,
    files,
    highlights: [],
  };
}

test("lockfiles never rank as hotspots", () => {
  const snapshot = snapshotOf(
    [
      ["bun.lock", 9000, 0, 0, 50, 0, 0],
      ["packages/app/package-lock.json", 8000, 0, 0, 40, 0, 0],
      ["src/core.ts", 400, 0, 1, 12, 0, 0],
      ["src/padlock.ts", 100, 0, 1, 3, 0, 0],
    ],
    true,
  );
  expect(rankHotspots(snapshot).map((h) => h.path)).toEqual(["src/core.ts", "src/padlock.ts"]);
});

test("without churn the summary says largest files and omits commit counts", () => {
  const snapshot = snapshotOf(
    [
      ["a.ts", 300, 0, 1, 0, 0, 0],
      ["b.ts", 20, 0, 1, 0, 0, 0],
    ],
    false,
  );
  const text = summaryText(summarize(snapshot));
  expect(text).toContain("Largest files");
  expect(text).toContain("- a.ts — 300 lines");
  expect(text).not.toContain("recent commits");
  expect(text).not.toContain("Hotspots");
});

test("an empty snapshot summarizes without hotspots", () => {
  const text = summaryText(summarize(snapshotOf([], false)));
  expect(text).toContain("0 files, 0 lines");
  expect(rankHotspots(snapshotOf([], false))).toEqual([]);
});

test("vendored, generated and minified files never rank as hotspots", () => {
  const snapshot = snapshotOf(
    [
      ["vendor/github.com/x/y.go", 9000, 0, 4, 80, 0, 0],
      ["dist/bundle.js", 7000, 0, 1, 60, 0, 0],
      ["src/generated/api.ts", 5000, 0, 1, 50, 0, 0],
      ["web/app.min.js", 4000, 0, 1, 40, 0, 0],
      ["packages/app/src/core.ts", 600, 0, 0, 9, 0, 0],
    ],
    true,
  );
  expect(rankHotspots(snapshot).map((h) => h.path)).toEqual(["packages/app/src/core.ts"]);
});

test("the summary shows a line-share bar per top-level directory", () => {
  const snapshot = snapshotOf(
    [
      ["src/a.ts", 60, 0, 1, 0, 0, 0],
      ["src/b.ts", 20, 0, 1, 0, 0, 0],
      ["docs/guide.md", 20, 0, 5, 0, 0, 0],
      ["README.md", 10, 0, 5, 0, 0, 0],
    ],
    false,
  );
  expect(topDirectories(snapshot).map((d) => [d.name, Math.round(d.share * 100)])).toEqual([
    ["src", 73],
    ["docs", 18],
    ["(root)", 9],
  ]);
  const text = summaryText(summarize(snapshot));
  expect(text).toContain("Structure (share of lines):");
  expect(text).toContain("73%");
  expect(text).toContain("(root)");
});

test("a shallow clone is disclosed in the summary", () => {
  const snapshot = snapshotOf(
    [["a.ts", 30, 0, 1, 1, 0, 0]],
    true,
    { shallow: true, commitsScanned: 1, branch: "main" },
  );
  const text = summaryText(summarize(snapshot));
  expect(text).toContain("shallow clone");
  expect(text).toContain("1 fetched commit");
});
