/**
 * Touch long-press detection, free of the DOM so it can be tested with a fake clock.
 *
 * A finger held still for `delayMs` fires `onPress` once (the map uses it to peek the hover card
 * above the finger). Moving further than `slopPx` or lifting early cancels it. `up()` reports
 * whether the press fired, so the caller can swallow the click that follows the lift: a peek
 * must never change the selection.
 */
import type { Timers } from "./dwell.ts";

export interface LongPressOptions {
  delayMs: number;
  slopPx: number;
}

export const LONG_PRESS: LongPressOptions = { delayMs: 500, slopPx: 10 };

export interface LongPress {
  down(x: number, y: number): void;
  move(x: number, y: number): void;
  /** Ends the press; true when it had fired, meaning the following click belongs to it. */
  up(): boolean;
  cancel(): void;
  /** True while a fired press is still held down. */
  active(): boolean;
}

export function createLongPress(
  options: LongPressOptions,
  timers: Timers,
  onPress: (x: number, y: number) => void,
): LongPress {
  let timer = 0;
  let origin: { x: number; y: number } | null = null;
  let fired = false;

  function clear(): void {
    if (timer) timers.clear(timer);
    timer = 0;
  }

  return {
    down(x, y) {
      clear();
      origin = { x, y };
      fired = false;
      timer = timers.set(() => {
        timer = 0;
        if (!origin) return;
        fired = true;
        onPress(origin.x, origin.y);
      }, options.delayMs);
    },
    move(x, y) {
      if (!origin || fired) return;
      if (Math.hypot(x - origin.x, y - origin.y) > options.slopPx) {
        clear();
        origin = null;
      }
    },
    up() {
      clear();
      const result = fired;
      origin = null;
      fired = false;
      return result;
    },
    cancel() {
      clear();
      origin = null;
      fired = false;
    },
    active: () => fired,
  };
}
