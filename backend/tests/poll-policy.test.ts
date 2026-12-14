import { describe, expect, test } from "bun:test";
import { activityKey, nextDelay, nextIdlePolls, pollPlan, shouldPause, snapDelay } from "../../frontend/src/app/poll-policy.ts";
import type { Highlight } from "../../backend/src/types.ts";
import { healthText, liveHealth } from "../../frontend/src/core/live-health.ts";
import { describeCapabilities } from "../../frontend/src/core/capabilities.ts";

describe("pollPlan", () => {
  test("a host tool-call poll runs every 4 seconds", () => {
    expect(pollPlan("tool-call")).toEqual({ intervalMs: 4000, pauseAfter: 3, idleStep: 4, idleMaxMs: 12000 });
  });

  test("a local request poll runs every 2 seconds", () => {
    expect(pollPlan("request")).toEqual({ intervalMs: 2000, pauseAfter: 3, idleStep: 4, idleMaxMs: 8000 });
  });

  test("each call returns a fresh plan, so callers cannot share mutations", () => {
    const first = pollPlan("request");
    first.intervalMs = 1;
    expect(pollPlan("request")).toEqual({ intervalMs: 2000, pauseAfter: 3, idleStep: 4, idleMaxMs: 8000 });
  });
});

describe("shouldPause", () => {
  test("keeps polling below the 3-failure threshold", () => {
    const plan = pollPlan("tool-call");
    expect(shouldPause(plan, 0)).toBe(false);
    expect(shouldPause(plan, 2)).toBe(false);
  });

  test("pauses at exactly the third consecutive failure", () => {
    expect(shouldPause(pollPlan("tool-call"), 3)).toBe(true);
    expect(shouldPause(pollPlan("request"), 3)).toBe(true);
  });

  test("stays paused past the threshold", () => {
    expect(shouldPause(pollPlan("request"), 4)).toBe(true);
    expect(shouldPause(pollPlan("tool-call"), 100)).toBe(true);
  });
});

describe("nextDelay", () => {
  test("a healthy poller waits the base interval on both kinds", () => {
    expect(nextDelay(pollPlan("request"), 0)).toBe(2000);
    expect(nextDelay(pollPlan("tool-call"), 0)).toBe(4000);
  });

  test("each consecutive failure doubles the delay", () => {
    const http = pollPlan("request");
    expect(nextDelay(http, 1)).toBe(4000);
    expect(nextDelay(http, 2)).toBe(8000);

    const mcp = pollPlan("tool-call");
    expect(nextDelay(mcp, 1)).toBe(8000);
    expect(nextDelay(mcp, 2)).toBe(16000);
  });

  test("the delay stops growing at 4x the base interval", () => {
    const http = pollPlan("request");
    expect(nextDelay(http, 3)).toBe(8000);
    expect(nextDelay(http, 4)).toBe(8000);
    expect(nextDelay(http, 50)).toBe(8000);

    const mcp = pollPlan("tool-call");
    expect(nextDelay(mcp, 3)).toBe(16000);
    expect(nextDelay(mcp, 1000)).toBe(16000);
  });

  test("a success (zero failures) resets to the base interval", () => {
    const plan = pollPlan("request");
    // The poller counts the failures down to zero on success, so the next delay drops back
    // from the capped 4x value to the base interval immediately.
    expect(nextDelay(plan, 2)).toBe(8000);
    expect(nextDelay(plan, 0)).toBe(2000);
  });

  test("negative, fractional and non-finite counts are treated as zero failures", () => {
    const plan = pollPlan("tool-call");
    expect(nextDelay(plan, -1)).toBe(4000);
    expect(nextDelay(plan, 1.9)).toBe(8000);
    expect(nextDelay(plan, Number.NaN)).toBe(4000);
    expect(nextDelay(plan, Number.POSITIVE_INFINITY)).toBe(4000);
  });
});

describe("idle easing", () => {
  test("four quiet polls per step: 2 s, 4 s, then capped at 8 s for requests", () => {
    const plan = pollPlan("request");
    const ladder = [0, 3, 4, 7, 8, 11, 12, 40].map((idle) => nextDelay(plan, 0, idle));
    expect(ladder).toEqual([2000, 2000, 4000, 4000, 8000, 8000, 8000, 8000]);
  });

  test("tool-call polls ease 4 s, 8 s, then cap at 12 s", () => {
    const plan = pollPlan("tool-call");
    expect([0, 4, 8, 12, 1000].map((idle) => nextDelay(plan, 0, idle))).toEqual([4000, 8000, 12000, 12000, 12000]);
  });

  test("a huge idle streak stays finite and capped", () => {
    expect(nextDelay(pollPlan("request"), 0, Number.MAX_SAFE_INTEGER)).toBe(8000);
  });

  test("failures take precedence over idleness", () => {
    const plan = pollPlan("request");
    expect(nextDelay(plan, 1, 12)).toBe(4000);
    expect(nextDelay(plan, 2, 12)).toBe(8000);
  });

  test("garbage idle counts read as not idle", () => {
    const plan = pollPlan("request");
    expect(nextDelay(plan, 0, -5)).toBe(2000);
    expect(nextDelay(plan, 0, Number.NaN)).toBe(2000);
    expect(nextDelay(plan, 0, 4.9)).toBe(4000);
  });

  test("a cap below the base interval never shortens the base cadence", () => {
    expect(nextDelay({ intervalMs: 2000, pauseAfter: 3, idleStep: 1, idleMaxMs: 500 }, 0, 10)).toBe(2000);
  });
});

describe("activity detection", () => {
  const h = (path: string, at: number): Highlight => ({ path, kind: "editing", at });

  test("the key changes when a highlight is added, re-touched or cleared", () => {
    const base = activityKey([h("a.ts", 100), h("b.ts", 200)]);
    expect(activityKey([h("a.ts", 100), h("b.ts", 200)])).toBe(base);
    expect(activityKey([h("a.ts", 100), h("b.ts", 200), h("c.ts", 300)])).not.toBe(base);
    expect(activityKey([h("a.ts", 250), h("b.ts", 200)])).not.toBe(base);
    expect(activityKey([h("b.ts", 200)])).not.toBe(base);
    expect(activityKey([])).toBe("0:0");
  });

  test("the idle streak grows only on unchanged answers", () => {
    expect(nextIdlePolls(0, null, "1:5")).toBe(0); // first answer
    expect(nextIdlePolls(0, "1:5", "1:5")).toBe(1);
    expect(nextIdlePolls(6, "1:5", "1:5")).toBe(7);
    expect(nextIdlePolls(6, "1:5", "2:9")).toBe(0); // a highlight snaps back
  });

  test("an eased poller snaps back to one base interval after the last poll", () => {
    const plan = pollPlan("request");
    // Polled 500 ms ago, next poll due in 7.5 s: poll 1.5 s from now instead.
    expect(snapDelay(plan, 500, 7500)).toBe(1500);
    // The last poll is older than the base interval: poll right away.
    expect(snapDelay(plan, 6000, 2000)).toBe(0);
  });

  test("a snap never postpones a poll that was already due sooner", () => {
    const plan = pollPlan("tool-call");
    expect(snapDelay(plan, 0, 1000)).toBe(1000);
    expect(snapDelay(plan, -50, 9000)).toBe(4000);
    expect(snapDelay(plan, 100, -20)).toBe(0);
  });
});

describe("liveHealth", () => {
  test("no answer yet reads as connecting", () => {
    expect(liveHealth({ failures: 0, paused: false, answered: false })).toBe("connecting");
  });

  test("an answered poll with no failures is live", () => {
    expect(liveHealth({ failures: 0, paused: false, answered: true })).toBe("live");
  });

  test("any failure streak below the pause reads as retrying, answered or not", () => {
    expect(liveHealth({ failures: 1, paused: false, answered: true })).toBe("retrying");
    expect(liveHealth({ failures: 2, paused: false, answered: false })).toBe("retrying");
  });

  test("paused wins over everything else", () => {
    expect(liveHealth({ failures: 3, paused: true, answered: true })).toBe("paused");
    expect(liveHealth({ failures: 0, paused: true, answered: false })).toBe("paused");
  });

  test("labels name the state and the detail names the cadence", () => {
    expect(healthText("live", pollPlan("request").intervalMs)).toEqual({
      label: "Live",
      detail: "Agent highlights refresh every 2 s.",
    });
    expect(healthText("live", pollPlan("tool-call").intervalMs).detail).toContain("every 4 s");
    expect(healthText("connecting", 2000).label).toBe("Connecting…");
    expect(healthText("retrying", 2000).label).toBe("Reconnecting…");
    expect(healthText("paused", 2000).label).toBe("Paused");
  });

  test("an eased cadence keeps the Live label and says so in the detail", () => {
    const quiet = healthText("live", 2000, 8000);
    expect(quiet.label).toBe("Live");
    expect(quiet.detail).toContain("every 8 s");
    expect(quiet.detail).toContain("back to 2 s");
    expect(healthText("live", 2000, 2000).detail).toBe("Agent highlights refresh every 2 s.");
    expect(healthText("live", 2000, 0).detail).toBe("Agent highlights refresh every 2 s.");
    // Idleness never masks a failure state.
    expect(healthText("retrying", 2000, 8000).label).toBe("Reconnecting…");
    expect(healthText("paused", 2000, 8000).label).toBe("Paused");
  });
});

describe("describeCapabilities", () => {
  test("flags follow the methods a source implements, never the transport", () => {
    const fn = () => {};
    const full = describeCapabilities(
      { ask: fn, saveImage: fn, noteSelection: fn, toggleFullscreen: fn, hostTheme: fn },
      { pollCost: "tool-call", layout: "embedded" },
    );
    expect(full).toEqual({
      pollCost: "tool-call",
      layout: "embedded",
      ask: true,
      saveImage: true,
      noteSelection: true,
      fullscreen: true,
      hostTheme: true,
    });
    const bare = describeCapabilities({ saveImage: fn }, { pollCost: "request", layout: "standalone" });
    expect(bare).toEqual({
      pollCost: "request",
      layout: "standalone",
      ask: false,
      saveImage: true,
      noteSelection: false,
      fullscreen: false,
      hostTheme: false,
    });
  });

  test("a non-function property does not count as a capability", () => {
    const caps = describeCapabilities({ ask: true, saveImage: "yes" }, { pollCost: "request", layout: "standalone" });
    expect(caps.ask).toBe(false);
    expect(caps.saveImage).toBe(false);
  });

  test("poll cadence is read from the capability, so a new source needs no branch", () => {
    const caps = describeCapabilities({}, { pollCost: "tool-call", layout: "standalone" });
    expect(pollPlan(caps.pollCost).intervalMs).toBe(4000);
  });
});
