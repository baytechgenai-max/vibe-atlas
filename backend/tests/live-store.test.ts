/**
 * Live mode in the store: pulses ride the agent's highlight list and revision, for the view only.
 */
import { afterAll, beforeAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { summarize, summaryText } from "../src/insights.ts";
import { LIVE_TTL_MS, MAX_LIVE_PULSES, AtlasStore } from "../src/store.ts";
import { removeTempDir } from "./support/tmp.ts";

// Git-heavy: slow Windows runners need more than bun's 5 s default.
setDefaultTimeout(60_000);

let tmp: string;
let repo: string;

beforeAll(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-live-store-")));
  repo = path.join(tmp, "project");
  fs.mkdirSync(path.join(repo, "src", "api"), { recursive: true });
  fs.mkdirSync(path.join(repo, "web"), { recursive: true });
  fs.writeFileSync(path.join(repo, "src/api/users.ts"), "export const users = [];\n");
  fs.writeFileSync(path.join(repo, "web/index.html"), "<!doctype html>\n");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
});

afterAll(() => {
  removeTempDir(tmp);
});

const abs = (rel: string) => path.join(repo, ...rel.split("/"));

describe("live pulses in the store", () => {
  test("a change shows as a `changed` highlight relative to the root, with a new revision", async () => {
    const store = await AtlasStore.create(repo);
    const before = store.revisedHighlights(repo);
    store.addLiveChanges([abs("src/api/users.ts")], 1000);
    const after = store.revisedHighlights(repo, 1000);
    expect(after.rev).not.toBe(before.rev);
    expect(after.highlights).toEqual([{ path: "src/api/users.ts", kind: "changed", note: undefined, at: 1000 }]);
    // Reading again changes nothing.
    expect(store.revisedHighlights(repo, 1001).rev).toBe(after.rev);
  });

  test("a subfolder's map sees its own pulses only, under its own paths", async () => {
    const store = await AtlasStore.create(repo);
    const sub = path.join(repo, "src");
    const subRev = store.revisedHighlights(sub).rev;
    const webRev = store.revisedHighlights(path.join(repo, "web")).rev;
    store.addLiveChanges([abs("src/api/users.ts")], 1000);
    expect(store.revisedHighlights(sub, 1000).highlights.map((h) => h.path)).toEqual(["api/users.ts"]);
    expect(store.revisedHighlights(sub, 1000).rev).not.toBe(subRev);
    // A sibling folder's revision is untouched, so its idle polls stay "not modified".
    expect(store.revisedHighlights(path.join(repo, "web"), 1000)).toEqual({ highlights: [], rev: webRev });
  });

  test(`at most ${MAX_LIVE_PULSES} pulses at once, the newest kept`, async () => {
    const store = await AtlasStore.create(repo);
    const files = Array.from({ length: 40 }, (_, i) => abs(`gen/f${i}.ts`));
    for (const [i, file] of files.entries()) store.addLiveChanges([file], 1000 + i);
    const list = store.revisedHighlights(repo, 2000).highlights;
    expect(list.length).toBe(MAX_LIVE_PULSES);
    expect(list.at(-1)!.path).toBe("gen/f39.ts");
    expect(list[0]!.path).toBe(`gen/f${40 - MAX_LIVE_PULSES}.ts`);
  });

  test("a file changed again moves to the end with its new time", async () => {
    const store = await AtlasStore.create(repo);
    store.addLiveChanges([abs("a.ts"), abs("b.ts")], 1000);
    store.addLiveChanges([abs("a.ts")], 1500);
    const list = store.revisedHighlights(repo, 1500).highlights;
    expect(list.map((h) => [h.path, h.at])).toEqual([["b.ts", 1000], ["a.ts", 1500]]);
  });

  test("pulses expire after the TTL, and expiry is a new revision", async () => {
    const store = await AtlasStore.create(repo);
    store.addLiveChanges([abs("a.ts")], 1000);
    const live = store.revisedHighlights(repo, 1000);
    expect(live.highlights.length).toBe(1);
    const expired = store.revisedHighlights(repo, 1000 + LIVE_TTL_MS);
    expect(expired.highlights).toEqual([]);
    expect(expired.rev).not.toBe(live.rev);
  });

  test("agent highlights and pulses merge by path; the newer one wins", async () => {
    const store = await AtlasStore.create(repo);
    store.setHighlights(repo, [{ path: "web/index.html", kind: "reading" }]);
    const agentAt = store.getHighlights(repo)[0]!.at;
    // A change older than the agent's highlight: the agent's word stands.
    store.addLiveChanges([abs("web/index.html")], agentAt - 1);
    expect(store.revisedHighlights(repo, agentAt).highlights.map((h) => h.kind)).toEqual(["reading"]);
    // A newer change replaces it on the map, once per path, oldest first.
    store.addLiveChanges([abs("web/index.html"), abs("src/api/users.ts")], agentAt + 10_000);
    const list = store.revisedHighlights(repo, agentAt + 10_000).highlights;
    expect(list.map((h) => [h.path, h.kind])).toEqual([["web/index.html", "changed"], ["src/api/users.ts", "changed"]]);
  });

  test("the model never sees pulses: summaries and their text are unchanged (token budget)", async () => {
    const store = await AtlasStore.create(repo);
    store.setHighlights(repo, [{ path: "web/index.html", kind: "editing", note: "layout" }]);
    const quiet = summaryText(summarize((await store.revisedSnapshot(repo)).snapshot));
    store.addLiveChanges(Array.from({ length: 24 }, (_, i) => abs(`gen/${i}.ts`)));
    const read = await store.revisedSnapshot(repo);
    expect(read.snapshot.highlights.filter((h) => h.kind === "changed").length).toBe(24); // the view gets them
    const summary = summarize(read.snapshot);
    expect(summary.highlights.map((h) => h.kind)).toEqual(["editing"]);
    expect(summary.highlightCount).toBe(1);
    expect(summaryText(summary)).toBe(quiet);
  });

  test("a change marks the cached scan stale, so a new file appears on the next map read", async () => {
    const store = await AtlasStore.create(repo, { cacheMs: 60_000 });
    const first = await store.revisedSnapshot(repo);
    fs.writeFileSync(abs("src/new.ts"), "export const fresh = 1;\n");
    try {
      // Within the cache window, without a live change, the old scan is reused.
      expect((await store.revisedSnapshot(repo)).filesRev).toBe(first.filesRev);
      store.addLiveChanges([abs("src/new.ts")]);
      const next = await store.revisedSnapshot(repo);
      expect(next.snapshot.files.some((f) => f[0] === "src/new.ts")).toBe(true);
    } finally {
      fs.rmSync(abs("src/new.ts"));
    }
  });

  test("invalidate() marks every cached scan stale", async () => {
    const store = await AtlasStore.create(repo, { cacheMs: 60_000 });
    await store.revisedSnapshot(repo);
    fs.writeFileSync(abs("burst.ts"), "x\n");
    try {
      store.invalidate();
      expect((await store.revisedSnapshot(repo)).snapshot.files.some((f) => f[0] === "burst.ts")).toBe(true);
    } finally {
      fs.rmSync(abs("burst.ts"));
    }
  });
});

describe("tool names from the Claude Code hook", () => {
  test("a note sent before the change is attached to the pulse that follows", async () => {
    const store = await AtlasStore.create(repo);
    store.noteTool(abs("src/api/users.ts"), "Edit", 1000);
    store.addLiveChanges([abs("src/api/users.ts")], 1200);
    expect(store.revisedHighlights(repo, 1200).highlights[0]!.note).toBe("Edit");
    // Used once: the next change of the same file is a plain change.
    store.addLiveChanges([abs("src/api/users.ts")], 1400);
    expect(store.revisedHighlights(repo, 1400).highlights[0]!.note).toBeUndefined();
  });

  test("a note sent after the change names the pulse, with a new revision", async () => {
    const store = await AtlasStore.create(repo);
    store.addLiveChanges([abs("web/index.html")], 1000);
    const rev = store.revisedHighlights(repo, 1000).rev;
    store.noteTool(abs("web/index.html"), "Write", 1300);
    const after = store.revisedHighlights(repo, 1300);
    expect(after.highlights[0]!.note).toBe("Write");
    expect(after.rev).not.toBe(rev);
  });

  test("stale notes and unknown tool names are ignored", async () => {
    const store = await AtlasStore.create(repo);
    store.noteTool(abs("a.ts"), "Edit", 1000);
    store.addLiveChanges([abs("a.ts")], 1000 + 6000);
    expect(store.revisedHighlights(repo, 7000).highlights[0]!.note).toBeUndefined();
    store.noteTool(abs("a.ts"), "Bash", 7100);
    store.noteTool(abs("a.ts"), "<script>", 7100);
    expect(store.revisedHighlights(repo, 7100).highlights[0]!.note).toBeUndefined();
  });
});

describe("held polls", () => {
  test("waitForHighlights wakes on a live change", async () => {
    const store = await AtlasStore.create(repo);
    const { rev } = store.revisedHighlights(repo);
    const woke = store.waitForHighlights(repo, rev, 60_000);
    store.addLiveChanges([abs("a.ts")]);
    await woke; // would time out the test if the change did not wake it
    expect(store.revisedHighlights(repo).rev).not.toBe(rev);
  });

  test("waitForHighlights returns at once when the revision already moved, and on abort", async () => {
    const store = await AtlasStore.create(repo);
    await store.waitForHighlights(repo, "stale-rev", 60_000);
    const { rev } = store.revisedHighlights(repo);
    const gone = new AbortController();
    const waiting = store.waitForHighlights(repo, rev, 60_000, gone.signal);
    gone.abort();
    await waiting;
  });

  test("waitForHighlights gives up after its time", async () => {
    const store = await AtlasStore.create(repo);
    const { rev } = store.revisedHighlights(repo);
    await store.waitForHighlights(repo, rev, 5);
    expect(store.revisedHighlights(repo).rev).toBe(rev);
  });
});
