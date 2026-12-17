/**
 * The first-run hint: a fresh live tab says in the note bar that edits will light up, until the
 * first pulse. The companion names its watcher in `X-Atlas-Live`; a server that does not (older,
 * `--no-live`, an MCP host) gets no hint.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FIRST_RUN_HINT, createLive, firstRunHint, isPulse } from "../../frontend/src/app/live.ts";
import { noticeLines, planChrome } from "../../frontend/src/app/chrome-plan.ts";
import { createStore, type AppState } from "../../frontend/src/app/store.ts";
import { HttpSource } from "../../frontend/src/source/http.ts";
import type { Source } from "../../frontend/src/source.ts";
import { startCompanion, type Companion, type LiveModeName } from "../src/companion.ts";
import { AtlasStore } from "../src/store.ts";
import type { Highlight } from "../src/types.ts";
import { removeTempDir } from "./support/tmp.ts";

const agent: Highlight = { path: "a.ts", kind: "editing", at: 1 };
const changed: Highlight = { path: "b.ts", kind: "changed", at: 2 };
const read: Highlight = { path: "c.ts", kind: "reading", at: 3, live: true };

describe("firstRunHint", () => {
  test("shown while the server watches files and nothing has pulsed", () => {
    expect(firstRunHint("events", false)).toBe(FIRST_RUN_HINT);
    expect(firstRunHint("poll", false)).toBe(FIRST_RUN_HINT);
  });

  test("gone after the first pulse", () => {
    expect(firstRunHint("events", true)).toBe("");
  });

  test("nothing when the server does not say (older server, --no-live, MCP host) or says off", () => {
    expect(firstRunHint(null, false)).toBe("");
    expect(firstRunHint(undefined, false)).toBe("");
    expect(firstRunHint("off", false)).toBe("");
    expect(firstRunHint("something-newer", false)).toBe("");
  });

  test("a pulse is a change on disk or a hook read, not an agent's highlight", () => {
    expect(isPulse(changed)).toBe(true);
    expect(isPulse(read)).toBe(true);
    expect(isPulse(agent)).toBe(false);
    expect(isPulse({ ...agent, kind: "reading" })).toBe(false);
  });
});

describe("note bar", () => {
  test("the hint follows the scan notes; a pause reason replaces it", () => {
    expect(noticeLines(["Showing 10 of 20 files."], { liveHint: FIRST_RUN_HINT }, true)).toEqual(["Showing 10 of 20 files.", FIRST_RUN_HINT]);
    expect(noticeLines([], { liveHint: FIRST_RUN_HINT }, true)).toEqual([FIRST_RUN_HINT]);
    expect(noticeLines([], { liveHint: FIRST_RUN_HINT, liveIssue: "Live updates paused. x" }, true)).toEqual(["Live updates paused. x"]);
    // A session replay (recap --open) is not waiting for live edits: no first-run hint over it.
    expect(noticeLines([], { liveHint: FIRST_RUN_HINT, replayHighlights: new Map() }, true)).toEqual([]);
    expect(noticeLines([], { liveHint: FIRST_RUN_HINT, replayHighlights: null }, true)).toEqual([FIRST_RUN_HINT]);
    expect(noticeLines(["n"], {}, true)).toEqual(["n"]);
  });

  test("an empty map gets no hint (its stage message says why, with no bar on top); a pause still shows", () => {
    expect(noticeLines([], { liveHint: FIRST_RUN_HINT }, false)).toEqual([]);
    expect(noticeLines([], { liveHint: FIRST_RUN_HINT, liveIssue: "Live updates paused. x" }, false)).toEqual(["Live updates paused. x"]);
  });

  test("the note bar is redrawn when the hint comes and goes", () => {
    const base = { liveHealth: "live", liveCadenceMs: 0, settings: {}, snapshot: null, tree: null } as unknown as AppState;
    expect(planChrome({ ...base, liveHint: FIRST_RUN_HINT }, base).notice).toBe(true);
    expect(planChrome({ ...base, liveHint: "" }, { ...base, liveHint: FIRST_RUN_HINT }).notice).toBe(true);
    expect(planChrome({ ...base, liveHint: FIRST_RUN_HINT }, { ...base, liveHint: FIRST_RUN_HINT }).notice).toBe(false);
  });
});

describe("createLive", () => {
  // The poller asks `document.hidden` and sets `window` timers; bun has no DOM. Other test files
  // may have left either name defined (even as undefined), so swap them in and back out.
  const g = globalThis as { document?: unknown; window?: unknown };
  const saved = new Map<"document" | "window", PropertyDescriptor | undefined>();
  beforeAll(() => {
    for (const key of ["document", "window"] as const) saved.set(key, Object.getOwnPropertyDescriptor(g, key));
    g.document = { hidden: false };
    g.window = globalThis;
  });
  afterAll(() => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(g, key, descriptor);
      else delete g[key];
    }
  });

  /** A source whose highlight answers and `X-Atlas-Live` the test sets; resolves each poll on demand. */
  function run(watcher: string | null | undefined) {
    let list: Highlight[] = [agent];
    let answered = 0;
    const source = {
      kind: "http",
      capabilities: { pollCost: "request" },
      highlights: async () => {
        answered += 1;
        return list;
      },
      ...(watcher === undefined ? {} : { liveWatcher: () => watcher }),
    } as unknown as Source;
    const store = createStore({ snapshot: { root: "/repo" }, liveHealth: "connecting", liveCadenceMs: 0 } as unknown as AppState);
    const live = createLive({ source, store, announce: () => {}, onHighlights: () => {}, activityTarget: new EventTarget() });
    const pollOnce = async () => {
      const before = answered;
      live.poller.pollSoon();
      while (answered === before) await new Promise((resolve) => setTimeout(resolve, 1));
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    return { store, live, pollOnce, set: (next: Highlight[]) => (list = next) };
  }

  test("live server: the hint shows after the first poll and goes with the first pulse, for good", async () => {
    const r = run("events");
    try {
      await r.pollOnce();
      expect(r.store.get().liveHint).toBe(FIRST_RUN_HINT);
      r.set([agent, changed]);
      await r.pollOnce();
      expect(r.store.get().liveHint).toBe("");
      // The pulse fades and the server drops it: the hint does not come back.
      r.set([agent]);
      await r.pollOnce();
      expect(r.store.get().liveHint).toBe("");
    } finally {
      r.live.poller.stop();
    }
  });

  test("the hint comes with the first map (same frame), not a poll later", () => {
    const r = run("events");
    r.store.set({ snapshot: { root: "/repo", highlights: [agent] } } as unknown as Partial<AppState>);
    r.live.afterSnapshot();
    r.live.poller.stop();
    expect(r.store.get().liveHint).toBe(FIRST_RUN_HINT);
  });

  test("a tab opened after changes were made never shows it", async () => {
    const r = run("poll");
    r.set([read]);
    try {
      await r.pollOnce();
      expect(r.store.get().liveHint ?? "").toBe("");
    } finally {
      r.live.poller.stop();
    }
  });

  test("an older server (no X-Atlas-Live) or an MCP host (no liveWatcher) shows nothing", async () => {
    for (const watcher of [null, undefined]) {
      const r = run(watcher);
      try {
        await r.pollOnce();
        expect(r.store.get().liveHint ?? "").toBe("");
      } finally {
        r.live.poller.stop();
      }
    }
  });
});

describe("X-Atlas-Live from the companion", () => {
  let tmp: string;
  let repo: string;
  let store: AtlasStore;
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-first-run-")));
    repo = path.join(tmp, "project");
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, "a.ts"), "export const a = 1;\n");
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
    store = await AtlasStore.create(repo);
  });

  afterAll(() => {
    globalThis.fetch = realFetch;
    removeTempDir(tmp);
  });

  async function withCompanion(liveMode: (() => LiveModeName | undefined) | undefined, body: (source: HttpSource, companion: Companion) => Promise<void>) {
    const companion = await startCompanion({ store, loadUi: async () => "<!DOCTYPE html>", port: 0, holdMs: 50, ...(liveMode ? { liveMode } : {}) });
    const base = `http://127.0.0.1:${companion.port}`;
    globalThis.fetch = ((input: string, init?: RequestInit) => realFetch(new URL(input, base), init)) as typeof fetch;
    try {
      await body(new HttpSource(new URL(companion.url()).search), companion);
    } finally {
      globalThis.fetch = realFetch;
      await companion.close();
    }
  }

  test("no live mode: the replies name no watcher", async () => {
    await withCompanion(undefined, async (source) => {
      await source.reload();
      await source.highlights();
      expect(source.liveWatcher()).toBeNull();
    });
  });

  test("live mode: named once the watcher is up, on map reads and on 304 highlight polls", async () => {
    let mode: LiveModeName | undefined;
    await withCompanion(() => mode, async (source) => {
      await source.highlights();
      expect(source.liveWatcher()).toBeNull(); // still starting
      mode = "events";
      await source.highlights(); // nothing changed: a 304, which carries the header too
      expect(source.liveWatcher()).toBe("events");
      mode = "off";
      await source.reload();
      expect(source.liveWatcher()).toBe("off");
    });
  });
});
