/**
 * Live mode in the view: pulses fade on the view's own clock, re-pulse when their file changes
 * again, and stop the frame loop once faded. Held polls say so in the health chip.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { LIVE_REFRESH_GAP_MS, LIVE_REFRESH_MS, localizePulses } from "../../frontend/src/app/controller.ts";
import { HELD_CADENCE } from "../../frontend/src/app/poll.ts";
import { healthText } from "../../frontend/src/core/live-health.ts";
import { PULSE_FADE_MS, drawOverlay, pulseFade } from "../../frontend/src/views/treemap/overlay.ts";
import type { TreemapLayout } from "../../frontend/src/views/treemap/layout.ts";
import type { ViewProps } from "../../frontend/src/core/view.ts";
import type { Highlight } from "../src/types.ts";

describe("localizePulses", () => {
  const pulse = (path: string, at: number): Highlight => ({ path, kind: "changed", at });

  test("a pulse fades from when the view first saw it, whatever the server's clock says", () => {
    const seen = new Map();
    const first = localizePulses([pulse("a.ts", 999_999), { path: "b.ts", kind: "editing", at: 5 }], seen, 1000);
    expect(first.fresh).toBe(true);
    expect(first.list).toEqual([pulse("a.ts", 1000), { path: "b.ts", kind: "editing", at: 5 }]);
    // The same server pulse read again (a later poll, a map refresh) keeps its local time.
    const again = localizePulses([pulse("a.ts", 999_999)], seen, 4000);
    expect(again.fresh).toBe(false);
    expect(again.list[0]!.at).toBe(1000);
  });

  test("the file changing again is a new pulse", () => {
    const seen = new Map();
    localizePulses([pulse("a.ts", 1)], seen, 1000);
    const next = localizePulses([pulse("a.ts", 2)], seen, 7000);
    expect(next.fresh).toBe(true);
    expect(next.list[0]!.at).toBe(7000);
  });

  test("pulses the server dropped are forgotten (bounded memory)", () => {
    const seen = new Map();
    localizePulses([pulse("a.ts", 1), pulse("b.ts", 1)], seen, 1000);
    localizePulses([pulse("b.ts", 1)], seen, 2000);
    expect([...seen.keys()]).toEqual(["b.ts"]);
  });

  test("the map refresh after a change waits for the burst to end and is rate-limited", () => {
    expect(LIVE_REFRESH_MS).toBeGreaterThanOrEqual(1000);
    expect(LIVE_REFRESH_GAP_MS).toBeGreaterThanOrEqual(5000);
  });
});

describe("pulseFade", () => {
  test("starts full, eases out, and is gone at the fade time", () => {
    expect(pulseFade(0, true)).toBe(1);
    expect(pulseFade(PULSE_FADE_MS / 2, true)).toBeCloseTo(0.75);
    expect(pulseFade(PULSE_FADE_MS, true)).toBe(0);
    expect(pulseFade(PULSE_FADE_MS * 3, true)).toBe(0);
    expect(pulseFade(-500, true)).toBe(1); // a clock that went backwards
  });

  test("without motion a pulse is static until the server drops it", () => {
    expect(pulseFade(0, false)).toBe(1);
    expect(pulseFade(PULSE_FADE_MS * 10, false)).toBe(1);
  });
});

describe("drawOverlay with live pulses", () => {
  const realDocument = (globalThis as { document?: unknown }).document;
  beforeAll(() => {
    (globalThis as { document?: unknown }).document = { hidden: false };
  });
  afterAll(() => {
    (globalThis as { document?: unknown }).document = realDocument;
  });

  function fakeContext() {
    const fills: { alpha: number; color: string }[] = [];
    const ctx = {
      globalAlpha: 1,
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      clearRect() {},
      fillRect() {
        fills.push({ alpha: ctx.globalAlpha, color: String(ctx.fillStyle) });
      },
      strokeRect() {},
      beginPath() {},
      arc() {},
      stroke() {},
    };
    return { ctx: ctx as unknown as CanvasRenderingContext2D, fills };
  }

  const node = { x: 0, y: 0, w: 40, h: 40 };
  const layout = { width: 100, height: 100, index: new Map([["a.ts", node], ["b.ts", node]]) } as unknown as TreemapLayout;
  const props = (highlights: Highlight[], motion = true) =>
    ({
      highlights: new Map(highlights.map((h) => [h.path, h])),
      animateHighlights: motion,
      reducedMotion: false,
      selected: null,
      hovered: null,
    }) as unknown as ViewProps;

  test("a fresh pulse is drawn and keeps the frame loop running; a faded one is not drawn", () => {
    const fresh = fakeContext();
    expect(drawOverlay(fresh.ctx, props([{ path: "a.ts", kind: "changed", at: 10_000 }]), layout, 0, "#fff", null, 10_100)).toBe(true);
    expect(fresh.fills.length).toBe(1);
    expect(fresh.fills[0]!.color).toBe("#22d3ee");

    const faded = fakeContext();
    expect(drawOverlay(faded.ctx, props([{ path: "a.ts", kind: "changed", at: 10_000 }]), layout, 0, "#fff", null, 10_000 + PULSE_FADE_MS)).toBe(false);
    expect(faded.fills.length).toBe(0);
  });

  test("pulses fade even when more than eight agent highlights freeze the pulsing", () => {
    const many: Highlight[] = Array.from({ length: 12 }, (_, i) => ({ path: `x${i}.ts`, kind: "editing", at: 1 }));
    const { ctx } = fakeContext();
    expect(drawOverlay(ctx, props([...many, { path: "a.ts", kind: "changed", at: 0 }]), layout, 0, "#fff", null, 100)).toBe(true);
    expect(drawOverlay(ctx, props(many), layout, 0, "#fff", null, 100)).toBe(false);
  });

  test("with animation off, a pulse is a static mark and asks for no frames", () => {
    const { ctx, fills } = fakeContext();
    expect(drawOverlay(ctx, props([{ path: "a.ts", kind: "changed", at: 0 }], false), layout, 0, "#fff", null, 60_000)).toBe(false);
    expect(fills.length).toBe(1);
  });
});

describe("health chip with held polls", () => {
  test("says changes show as they happen, not a polling interval", () => {
    expect(healthText("live", 2000, HELD_CADENCE)).toEqual({ label: "Live", detail: "Changes show as they happen." });
    expect(healthText("live", 2000, 2000).detail).toContain("every 2 s");
    expect(healthText("connecting", 2000, HELD_CADENCE).label).toBe("Connecting…");
  });
});
