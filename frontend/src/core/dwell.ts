/**
 * Hover dwell timing, free of the DOM so it can be tested with a fake clock.
 *
 * A card opens only after the pointer has rested on one target for `openMs`; moving to another
 * target before then restarts the wait, so sweeping across a dense map does not strobe. Once a
 * card is open, switching targets is immediate. Leaving every target hides the card after
 * `closeMs`, so crossing a two-pixel gutter between tiles does not flash it.
 */

export interface Timers {
  set(callback: () => void, ms: number): number;
  clear(id: number): void;
}

export interface DwellOptions {
  openMs: number;
  closeMs: number;
}

/** The interaction model's numbers: open after 140 ms of intent, hide after 60 ms away. */
export const HOVER_DWELL: DwellOptions = { openMs: 140, closeMs: 60 };

export interface Dwell<T> {
  /** The pointer is over `target` (or over nothing). `immediate` skips the open delay. */
  point(target: T | null, immediate?: boolean): void;
  /** Hides at once and forgets any pending timer; no change event fires. */
  cancel(): void;
  /** The target whose card is open, or null. */
  shown(): T | null;
}

export function createDwell<T>(
  options: DwellOptions,
  timers: Timers,
  same: (a: T, b: T) => boolean,
  onChange: (target: T | null) => void,
): Dwell<T> {
  let shown: T | null = null;
  let pending: T | null = null;
  let openTimer = 0;
  let closeTimer = 0;

  function clearOpen(): void {
    if (openTimer) timers.clear(openTimer);
    openTimer = 0;
    pending = null;
  }

  function clearClose(): void {
    if (closeTimer) timers.clear(closeTimer);
    closeTimer = 0;
  }

  function show(target: T): void {
    clearOpen();
    clearClose();
    if (shown !== null && same(shown, target)) return;
    shown = target;
    onChange(target);
  }

  return {
    point(target, immediate = false) {
      if (target === null) {
        clearOpen();
        if (shown !== null && !closeTimer) {
          closeTimer = timers.set(() => {
            closeTimer = 0;
            shown = null;
            onChange(null);
          }, options.closeMs);
        }
        return;
      }
      // An open card (or one in its closing grace) follows the pointer without waiting.
      if (shown !== null || immediate || options.openMs <= 0) {
        show(target);
        return;
      }
      if (pending !== null && same(pending, target)) return;
      clearOpen();
      pending = target;
      openTimer = timers.set(() => {
        openTimer = 0;
        const next = pending;
        pending = null;
        if (next !== null) show(next);
      }, options.openMs);
    },
    cancel() {
      clearOpen();
      clearClose();
      shown = null;
    },
    shown: () => shown,
  };
}

/** Real timers for the browser. */
export const windowTimers: Timers = {
  set: (callback, ms) => window.setTimeout(callback, ms),
  clear: (id) => window.clearTimeout(id),
};
