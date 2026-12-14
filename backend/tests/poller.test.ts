import { describe, expect, test } from "bun:test";
import { createPoller, HELD_CADENCE, HELD_GAP_MS } from "../../frontend/src/app/poll.ts";
import { pausedNote } from "../../frontend/src/app/live.ts";
import type { Store } from "../../frontend/src/app/store.ts";
import type { Source } from "../../frontend/src/source.ts";
import type { LiveHealth } from "../../frontend/src/core/live-health.ts";
import type { Highlight } from "../src/types.ts";

/** A virtual clock whose timers run in order, flushing promise callbacks after each one. */
function clock() {
  let now = 0;
  let nextId = 1;
  const queue = new Map<number, { at: number; callback: () => void }>();
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return {
    now: () => now,
    timers: {
      set(callback: () => void, ms: number) {
        const id = nextId++;
        queue.set(id, { at: now + ms, callback });
        return id;
      },
      clear(id: number) {
        queue.delete(id);
      },
    },
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        let due: [number, { at: number; callback: () => void }] | null = null;
        for (const entry of queue) if (entry[1].at <= end && (!due || entry[1].at < due[1].at)) due = entry;
        if (!due) break;
        queue.delete(due[0]);
        now = due[1].at;
        due[1].callback();
        await flush();
      }
      now = end;
    },
  };
}

function harness(options: { pollCost?: "request" | "tool-call" } = {}) {
  const time = clock();
  let list: Highlight[] = [{ path: "a.ts", kind: "editing", at: 1 }];
  let failing: false | true | string = false;
  let hidden = false;
  const polls: number[] = [];
  const health: LiveHealth[] = [];
  const reasons: (string | undefined)[] = [];
  const cadence: number[] = [];
  const source = {
    kind: "http",
    capabilities: { pollCost: options.pollCost ?? "request" },
    highlights: async () => {
      polls.push(time.now());
      if (failing) throw new Error(failing === true ? "offline" : failing);
      return list;
    },
  } as unknown as Source;
  const store = { get: () => ({ snapshot: { root: "/repo" } }) } as unknown as Store;
  const poller = createPoller({
    source,
    store,
    onHighlights: () => {},
    onHealth: (state, reason) => {
      health.push(state);
      reasons.push(reason);
    },
    onCadence: (ms) => cadence.push(ms),
    timers: time.timers,
    now: time.now,
    hidden: () => hidden,
  });
  return {
    poller,
    time,
    polls,
    health,
    reasons,
    cadence,
    gaps: () => polls.slice(1).map((at, i) => at - polls[i]!),
    touch(at: number) {
      list = [{ path: "a.ts", kind: "editing", at }];
    },
    fail(value: boolean | string) {
      failing = value;
    },
    hide(value: boolean) {
      hidden = value;
    },
  };
}

describe("poller cadence", () => {
  test("quiet polls ease 2 s → 4 s → 8 s and stay there", async () => {
    const h = harness();
    h.poller.start();
    await h.time.advance(90_000);
    const gaps = h.gaps();
    expect(gaps.slice(0, 4)).toEqual([2000, 2000, 2000, 2000]);
    expect(gaps.slice(4, 8)).toEqual([4000, 4000, 4000, 4000]);
    expect(new Set(gaps.slice(8))).toEqual(new Set([8000]));
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]!).toBeGreaterThanOrEqual(gaps[i - 1]!);
    expect(h.cadence).toEqual([4000, 8000]);
  });

  test("eased tool-call polls stop at 12 s", async () => {
    const h = harness({ pollCost: "tool-call" });
    h.poller.start();
    await h.time.advance(200_000);
    expect(Math.max(...h.gaps())).toBe(12_000);
    expect(h.cadence).toEqual([8000, 12000]);
  });

  test("a changed highlight snaps the cadence back to the base interval", async () => {
    const h = harness();
    h.poller.start();
    await h.time.advance(60_000);
    expect(h.gaps().at(-1)).toBe(8000);
    h.touch(2);
    const before = h.polls.length;
    await h.time.advance(h.polls.at(-1)! + 8000 - h.time.now()); // the eased poll that sees it
    await h.time.advance(2000);
    expect(h.polls.length).toBe(before + 2);
    expect(h.gaps().at(-1)).toBe(2000);
    expect(h.cadence.at(-1)).toBe(2000);
  });

  test("activity pulls an eased poll in to one base interval after the last poll", async () => {
    const h = harness();
    h.poller.start();
    await h.time.advance(60_000);
    const last = h.polls.at(-1)!;
    // Advance to 500 ms after the last poll, then the user moves the pointer.
    await h.time.advance(last + 500 - h.time.now());
    h.poller.nudge();
    expect(h.cadence.at(-1)).toBe(2000);
    await h.time.advance(1600);
    expect(h.polls.at(-1)).toBe(last + 2000);
  });

  test("activity on a brisk poller changes nothing", async () => {
    const h = harness();
    h.poller.start();
    await h.time.advance(5000);
    const cadence = [...h.cadence];
    for (let i = 0; i < 50; i++) h.poller.nudge();
    await h.time.advance(5000);
    expect(h.gaps().every((gap) => gap === 2000)).toBe(true);
    expect(h.cadence).toEqual(cadence);
  });

  test("an eased poller still reads as Live, never Reconnecting", async () => {
    const h = harness();
    h.poller.start();
    await h.time.advance(90_000);
    expect(h.health).toEqual(["connecting", "live"]);
  });

  test("failures back off and report Reconnecting without touching the cadence", async () => {
    const h = harness();
    h.poller.start();
    await h.time.advance(60_000);
    const cadence = [...h.cadence];
    h.fail(true);
    await h.time.advance(8000 + 4000 + 8000 + 100);
    expect(h.health.slice(-2)).toEqual(["retrying", "paused"]);
    expect(h.cadence).toEqual(cadence);
    expect(h.poller.paused()).toBe(true);
    h.fail(false);
    h.poller.restart();
    await h.time.advance(1);
    // Recovery must earn Live again: Connecting first, then Live once the poll answers.
    expect(h.health.slice(-3)).toEqual(["paused", "connecting", "live"]);
    expect(h.cadence.at(-1)).toBe(2000);
  });

  test("a pause carries the last poll's error; other health changes carry none", async () => {
    const h = harness();
    h.poller.start();
    await h.time.advance(10_000);
    // A restarted `vibe-atlas open` has a new token: every poll from the old tab is a 403.
    h.fail("This link has expired. Reopen the link printed by vibe-atlas.");
    await h.time.advance(8000 + 4000 + 8000 + 100);
    expect(h.health.at(-1)).toBe("paused");
    expect(h.reasons.at(-1)).toBe("This link has expired. Reopen the link printed by vibe-atlas.");
    expect(h.reasons.slice(0, -1).every((reason) => reason === undefined)).toBe(true);
    h.fail(false);
    h.poller.restart();
    await h.time.advance(1);
    expect(h.health.slice(-2)).toEqual(["connecting", "live"]);
    expect(h.reasons.slice(-2)).toEqual([undefined, undefined]);
    // The note bar gets the reason while paused, and nothing otherwise.
    expect(pausedNote("paused", "This link has expired.")).toBe("Live updates paused. This link has expired.");
    expect(pausedNote("paused", undefined)).toBe("");
    expect(pausedNote("live", "x")).toBe("");
  });

  test("a hidden tab does not poll, and showing it resumes the loop", async () => {
    const h = harness();
    h.hide(true);
    h.poller.start();
    await h.time.advance(30_000);
    expect(h.polls).toEqual([]);
    h.hide(false);
    await h.time.advance(2000);
    expect(h.polls.length).toBe(1);
  });
});

describe("held polls (the companion answers when something changes)", () => {
  /** A source whose server holds each poll `holdMs`, unless the list changes first. */
  function heldHarness() {
    const time = clock();
    let holds = true;
    let failing = false;
    let list: Highlight[] = [];
    let wake: (() => void) | null = null;
    let release: (() => void) | null = null;
    const polls: number[] = [];
    const asked: boolean[] = [];
    const cadence: number[] = [];
    const health: LiveHealth[] = [];
    const source = {
      kind: "http",
      capabilities: { pollCost: "request" },
      holdsPolls: () => holds,
      highlights: (_root: string, options: { hold?: boolean } = {}) => {
        polls.push(time.now());
        asked.push(options.hold === true);
        if (failing) return Promise.reject(new Error("offline"));
        if (!holds || !options.hold) return Promise.resolve(list);
        return new Promise<Highlight[]>((resolve, reject) => {
          const id = time.timers.set(() => resolve(list), 25_000);
          wake = () => {
            time.timers.clear(id);
            resolve(list);
          };
          release = () => {
            time.timers.clear(id);
            reject(new Error("given up"));
          };
        });
      },
      release: () => release?.(),
    } as unknown as Source;
    const store = { get: () => ({ snapshot: { root: "/repo" } }) } as unknown as Store;
    const poller = createPoller({
      source,
      store,
      onHighlights: () => {},
      onHealth: (state) => health.push(state),
      onCadence: (ms) => cadence.push(ms),
      timers: time.timers,
      now: time.now,
      hidden: () => false,
    });
    return {
      poller,
      time,
      polls,
      asked,
      health,
      cadence,
      gaps: () => polls.slice(1).map((at, i) => at - polls[i]!),
      /** A change on the server: the held poll answers (its callbacks run before this resolves). */
      async change(at: number) {
        list = [{ path: "a.ts", kind: "changed", at }];
        wake?.();
        for (let i = 0; i < 5; i++) await Promise.resolve();
      },
      setHolds(value: boolean) {
        holds = value;
      },
      fail(value: boolean) {
        failing = value;
      },
    };
  }

  test("the next poll starts right after each answer, with no idle easing", async () => {
    const h = heldHarness();
    h.poller.start();
    await h.time.advance(300_000);
    // The first poll answers at once (not held), then one held poll after another.
    const gaps = h.gaps();
    expect(gaps[0]).toBe(HELD_GAP_MS);
    expect(new Set(gaps.slice(1))).toEqual(new Set([25_000 + HELD_GAP_MS]));
    expect(h.asked.slice(0, 3)).toEqual([false, true, true]);
    expect(h.cadence).toEqual([HELD_CADENCE]);
  });

  // Found by the interaction suite (k), 2026-12-15: after Retry the chip sat on Connecting for a
  // whole 25 s hold, because the first poll after the restart was held while nothing changed.
  test("after Retry the first poll is not held, so the chip is Live again at once", async () => {
    const h = heldHarness();
    h.poller.start();
    await h.time.advance(30_000);
    h.fail(true);
    await h.change(9); // the held poll answers; the following ones fail until the pause
    await h.time.advance(60_000);
    expect(h.poller.paused()).toBe(true);
    h.fail(false);
    const from = h.asked.length;
    h.poller.restart();
    await h.time.advance(0);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(h.asked[from]).toBe(false);
    expect(h.health.at(-1)).toBe("live");
  });

  test("a change answers the held poll at once, and the following poll is already waiting", async () => {
    const h = heldHarness();
    h.poller.start();
    await h.time.advance(5_000); // first poll at 2 s, held now
    const before = h.polls.length;
    await h.change(1);
    await h.time.advance(HELD_GAP_MS);
    expect(h.polls.length).toBe(before + 1);
    expect(h.polls.at(-1)).toBe(5_000 + HELD_GAP_MS);
  });

  test("a rescan or Retry gives up the held poll and asks again at once; that is no failure", async () => {
    const h = heldHarness();
    h.poller.start();
    await h.time.advance(10_000); // a held poll is in flight
    const from = h.polls.length;
    h.poller.restart();
    await h.time.advance(0);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(h.polls.length).toBe(from + 1);
    expect(h.polls.at(-1)).toBe(10_000);
    expect(h.health).not.toContain("retrying");
  });

  test("failures still back off (no tight loop against a dead server)", async () => {
    const h = heldHarness();
    h.poller.start();
    await h.time.advance(30_000);
    h.fail(true);
    await h.change(2); // answers the held poll; the next ones fail
    const from = h.polls.length;
    await h.time.advance(20_000);
    const failedGaps = h.gaps().slice(from);
    expect(failedGaps.every((gap) => gap >= 4000)).toBe(true);
  });

  test("a server that stops holding (an older one after a restart) gets the normal cadence back", async () => {
    const h = heldHarness();
    h.poller.start();
    await h.time.advance(30_000);
    h.setHolds(false);
    await h.change(3);
    await h.time.advance(60_000);
    const gaps = h.gaps().slice(-3);
    expect(gaps.every((gap) => gap >= 2000)).toBe(true);
    expect(h.cadence.at(-1)).toBeGreaterThan(0);
  });
});
