/**
 * Hover-card behavior: which hit is shown, where the card sits, and when it must be dismissed.
 * Kept out of `chrome.ts` because hover arrives at pointer rate and has its own lifecycle rules.
 *
 * Timing comes from `core/dwell.ts`: the card opens after 140 ms on one target, then follows the
 * pointer across targets at once, and hides 60 ms after the pointer leaves every target. Reduced
 * motion, keyboard focus and touch peeks show it immediately.
 */
import { findNode, leaves } from "../treemap.ts";
import type { Hit, ViewEvent } from "../core/view.ts";
import { createDwell, HOVER_DWELL, windowTimers, type Timers } from "../core/dwell.ts";
import type { AppState, Store } from "./store.ts";
import { shownHighlights } from "./selectors.ts";
import type { TooltipInput } from "../components/tooltip.ts";

export interface HoverTooltip {
  show(input: TooltipInput): void;
  move(x: number, y: number): void;
  hide(): void;
  visible(): boolean;
}

export interface HoverDeps {
  stage: HTMLElement;
  store: Store;
  tooltip: HoverTooltip;
  reducedMotion(): boolean;
  timers?: Timers;
}

export interface Hover {
  handle(event: Extract<ViewEvent, { type: "hover" }>): void;
  /** Keyboard focus moved: show the card for `hit` at once, anchored under it. */
  focus(hit: Hit, x: number, y: number): void;
  /** Hides the card and forgets its key; call on pointer-leave and view switches. */
  reset(): void;
  /** Rebuilds a visible card after a rescan changed the numbers under it. */
  refresh(state: AppState): void;
}

const sameHit = (a: Hit, b: Hit): boolean => a.path === b.path && a.kind === b.kind && !a.micro === !b.micro;

export function createHover(deps: HoverDeps): Hover {
  const { stage, store, tooltip } = deps;
  let anchor = { x: 0, y: 0 };
  let above = false;

  function show(state: AppState, hit: Hit): void {
    if (!state.snapshot) return;
    const node = state.tree ? findNode(state.tree, hit.path) : null;
    tooltip.show({
      path: hit.path,
      file: node?.file ?? null,
      snapshot: state.snapshot,
      highlight: shownHighlights(state).get(hit.path) ?? null,
      x: anchor.x,
      y: anchor.y,
      width: stage.clientWidth,
      height: stage.clientHeight,
      microFiles: hit.micro && node ? leaves(node).length : undefined,
      above,
    });
  }

  const dwell = createDwell<Hit>(HOVER_DWELL, deps.timers ?? windowTimers, sameHit, (hit) => {
    const state = store.get();
    if (!hit) {
      tooltip.hide();
      if (state.hover) store.set({ hover: null });
      return;
    }
    show(state, hit);
    if (!state.hover || !sameHit(state.hover, hit)) store.set({ hover: hit });
  });

  function point(hit: Hit | null, x: number, y: number, immediate: boolean, peek: boolean): void {
    anchor = { x, y };
    const switching = hit !== null && (dwell.shown() === null || !sameHit(dwell.shown()!, hit));
    if (switching || peek) above = peek;
    dwell.point(hit, immediate || deps.reducedMotion());
    const shown = dwell.shown();
    if (hit && shown && sameHit(shown, hit) && !switching) tooltip.move(x, y);
  }

  function reset(): void {
    dwell.cancel();
    tooltip.hide();
  }

  return {
    handle(event) {
      point(event.hit, event.x, event.y, event.peek === true, event.peek === true);
    },
    focus(hit, x, y) {
      point(hit, x, y, true, false);
    },
    reset,
    refresh(state) {
      const hit = dwell.shown();
      if (!hit || !state.snapshot || !tooltip.visible()) return;
      show(state, hit);
    },
  };
}
