/**
 * The pulse model (frontend/src/core/pulse.ts): the timing of the arrival flash and ripples, and
 * the size rules for beacons and folder outlines. The look itself is checked in the browser
 * (ui-check-live.mjs samples the canvas in every color mode, light and dark).
 */
import { describe, expect, test } from "bun:test";
import {
  ARRIVAL_MS,
  BEACON_SIDE,
  ECHOES_END_MS,
  FLASH_MS,
  FOLDER_GLOW_MAX_SHARE,
  FOLDER_MIN_SIDE,
  PULSE_FADE_MS,
  RIPPLE_MS,
  RIPPLE_REACH,
  flashLeft,
  folderToOutline,
  needsBeacon,
  ripples,
  type FolderBox,
} from "../../frontend/src/core/pulse.ts";

describe("arrival flash", () => {
  test("starts full, decays to nothing by FLASH_MS", () => {
    expect(flashLeft(0, true)).toBe(1);
    expect(flashLeft(FLASH_MS / 2, true)).toBeCloseTo(0.25);
    expect(flashLeft(FLASH_MS, true)).toBe(0);
    expect(flashLeft(-10, true)).toBe(0);
  });
  test("never flashes without motion", () => {
    expect(flashLeft(0, false)).toBe(0);
  });
});

describe("ripples", () => {
  test("two rings at arrival, spreading outwards and fading", () => {
    const early = ripples(100, true);
    expect(early.length).toBe(1);
    const both = ripples(600, true);
    expect(both.length).toBe(2);
    expect(both[0]!.spread).toBeGreaterThan(both[1]!.spread); // the first ring is further out
    expect(both[0]!.alpha).toBeLessThan(both[1]!.alpha);
    for (const ring of both) expect(ring.spread).toBeLessThanOrEqual(RIPPLE_REACH);
  });
  test("softer echoes later in the pulse's life, nothing once it has faded", () => {
    const echo = ripples(2300, true);
    expect(echo.length).toBe(1);
    expect(echo[0]!.alpha).toBeLessThan(0.7);
    expect(ripples(ECHOES_END_MS, true)).toEqual([]);
    expect(ECHOES_END_MS).toBeLessThan(PULSE_FADE_MS); // echoes end before the pulse has faded
    expect(ARRIVAL_MS).toBeGreaterThanOrEqual(RIPPLE_MS);
  });
  test("agent highlights ripple on arrival only, no echoes", () => {
    expect(ripples(600, true, false).length).toBe(2);
    expect(ripples(2300, true, false)).toEqual([]);
    expect(ripples(ARRIVAL_MS, true, false)).toEqual([]);
  });
  test("none without motion, none before arrival", () => {
    expect(ripples(100, false)).toEqual([]);
    expect(ripples(-100, true)).toEqual([]);
  });
});

describe("beacons and folder outlines", () => {
  test("tiles with a short side under BEACON_SIDE get a beacon", () => {
    expect(needsBeacon(2, 300)).toBe(true);
    expect(needsBeacon(BEACON_SIDE - 1, BEACON_SIDE * 4)).toBe(true);
    expect(needsBeacon(BEACON_SIDE, BEACON_SIDE)).toBe(false);
  });

  const displayed: FolderBox = { w: 1000, h: 600 };
  const pkg: FolderBox = { w: 200, h: 150, parent: displayed };
  const tinyDir: FolderBox = { w: 12, h: 30, parent: pkg };

  test("a small tile outlines the nearest folder big enough to see", () => {
    expect(folderToOutline({ w: 2, h: 4, parent: tinyDir }, displayed, 600_000)).toBe(pkg);
    expect(folderToOutline({ w: 2, h: 4, parent: pkg }, displayed, 600_000)).toBe(pkg);
    expect(Math.min(pkg.w, pkg.h)).toBeGreaterThanOrEqual(FOLDER_MIN_SIDE);
  });
  test("big tiles, the displayed folder and folders filling the map are not outlined", () => {
    expect(folderToOutline({ w: 80, h: 80, parent: pkg }, displayed, 600_000)).toBe(null);
    expect(folderToOutline({ w: 2, h: 4, parent: displayed }, displayed, 600_000)).toBe(null);
    const huge: FolderBox = { w: 900, h: 500, parent: displayed };
    expect(huge.w * huge.h).toBeGreaterThan(FOLDER_GLOW_MAX_SHARE * 600_000);
    expect(folderToOutline({ w: 2, h: 4, parent: huge }, displayed, 600_000)).toBe(null);
  });
});
