/**
 * Treemap input: pointer, touch and keyboard on the map canvas, turned into `ViewEvent`s.
 *
 * - Mouse and pen hover emit `hover` at pointer rate; the chrome applies dwell timing.
 * - Touch has no hover: a tap clicks, a 500 ms long-press emits a `peek` hover and swallows the
 *   click that follows the lift, so peeking never changes the selection.
 * - The canvas is one tab stop. Arrow keys move a focus ring spatially over header bands,
 *   non-micro files and "small files" clusters, Home/End jump to the first/last, Enter or Space
 *   activates (a file selects, a header or a cluster opens its folder). Alt+Arrow, Escape and
 *   Backspace stay with the document-level shortcuts.
 */
import type { Hit, ViewEvent } from "../../core/view.ts";
import type { Rect } from "../../treemap.ts";
import { createLongPress, LONG_PRESS } from "../../core/long-press.ts";
import { windowTimers } from "../../core/dwell.ts";
import { neighbor, targetKey, type Direction, type NavTarget } from "./spatial.ts";

export interface TreemapInputDeps {
  canvas: HTMLCanvasElement;
  emit(event: ViewEvent): void;
  hitTest(x: number, y: number): Hit | null;
  /** Navigation targets for the current layout, in reading order. */
  targets(): readonly NavTarget[];
  /** Directory containing a file, for the double-click shortcut. */
  parentOf(path: string): string | null;
  /** The focus ring changed; repaint the overlay. */
  onFocusChange(): void;
}

export interface TreemapInput {
  /** The rectangle to ring, or null when the map is not keyboard-focused. */
  focusRing(): Rect | null;
  /** The layout changed: keep focus on the same path when it is still a target. */
  relayout(): void;
}

const ARROWS: Record<string, Direction> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

export function attachTreemapInput(deps: TreemapInputDeps): TreemapInput {
  const { canvas, emit } = deps;
  /** `targetKey` of the focused target, so a cluster and its folder's header stay distinct. */
  let focusKey: string | null = null;
  let focusIndex = -1;
  let keyboard = false;
  let suppressClick = false;

  function point(event: { clientX: number; clientY: number }): { x: number; y: number } {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  const longPress = createLongPress(LONG_PRESS, windowTimers, (x, y) => {
    emit({ type: "hover", hit: deps.hitTest(x, y), x, y, peek: true });
  });

  function resolveFocus(): void {
    const targets = deps.targets();
    focusIndex = focusKey === null ? -1 : targets.findIndex((target) => targetKey(target.hit) === focusKey);
  }

  function moveFocus(index: number): void {
    const target = deps.targets()[index];
    if (!target) return;
    focusIndex = index;
    focusKey = targetKey(target.hit);
    emit({ type: "focus", hit: target.hit, x: target.x + Math.min(target.w, 24), y: target.y + target.h });
    deps.onFocusChange();
  }

  function showRing(): boolean {
    return keyboard && document.activeElement === canvas && focusIndex >= 0;
  }

  canvas.tabIndex = 0;

  canvas.addEventListener("pointerdown", (event) => {
    keyboard = false;
    suppressClick = false;
    // Pointer users enter the map at the tile they pressed, ready for arrow keys.
    canvas.focus({ preventScroll: true });
    if (event.pointerType === "touch") {
      const { x, y } = point(event);
      longPress.down(x, y);
    }
    deps.onFocusChange();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") {
      const { x, y } = point(event);
      longPress.move(x, y);
      return;
    }
    const { x, y } = point(event);
    emit({ type: "hover", hit: deps.hitTest(x, y), x, y });
  });
  canvas.addEventListener("pointerup", (event) => {
    if (event.pointerType !== "touch") return;
    if (longPress.up()) {
      suppressClick = true;
      emit({ type: "hover", hit: null, x: 0, y: 0 });
    }
  });
  canvas.addEventListener("pointercancel", () => {
    if (longPress.active()) emit({ type: "hover", hit: null, x: 0, y: 0 });
    longPress.cancel();
  });
  canvas.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "touch") emit({ type: "hover", hit: null, x: 0, y: 0 });
  });
  // A held finger would otherwise open the system context menu over the peek card.
  canvas.addEventListener("contextmenu", (event) => {
    if (longPress.active() || suppressClick) event.preventDefault();
  });
  canvas.addEventListener("click", (event) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const { x, y } = point(event);
    const hit = deps.hitTest(x, y);
    if (hit) emit({ type: "activate", hit, x, y });
    else emit({ type: "blank" });
  });
  canvas.addEventListener("dblclick", (event) => {
    const { x, y } = point(event);
    const hit = deps.hitTest(x, y);
    const parent = hit?.kind === "file" ? deps.parentOf(hit.path) : null;
    if (parent !== null) emit({ type: "open", hit: { path: parent, kind: "dir" } });
  });

  canvas.addEventListener("focus", () => {
    if (!canvas.matches(":focus-visible")) return;
    keyboard = true;
    // Focus can be restored inside a store update (closing the panel); emit after it settles.
    queueMicrotask(() => {
      if (document.activeElement !== canvas) return;
      resolveFocus();
      moveFocus(focusIndex >= 0 ? focusIndex : 0);
    });
  });
  canvas.addEventListener("blur", () => {
    if (keyboard && focusIndex >= 0) emit({ type: "hover", hit: null, x: 0, y: 0 });
    deps.onFocusChange();
  });

  canvas.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const targets = deps.targets();
    if (targets.length === 0) return;
    const direction = ARROWS[event.key];
    if (direction || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      keyboard = true;
      resolveFocus();
      let next: number;
      if (event.key === "Home") next = 0;
      else if (event.key === "End") next = targets.length - 1;
      else if (focusIndex < 0) next = 0;
      else next = neighbor(targets, focusIndex, direction!);
      if (next >= 0) moveFocus(next);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      resolveFocus();
      const target = targets[focusIndex];
      if (!target) return;
      event.preventDefault();
      if (target.hit.kind === "file") emit({ type: "activate", hit: target.hit, x: target.x, y: target.y });
      else emit({ type: "open", hit: target.hit });
    }
  });

  return {
    focusRing() {
      if (!showRing()) return null;
      return deps.targets()[focusIndex] ?? null;
    },
    relayout() {
      // Nothing to keep before the map was ever keyboard-focused; skip building the targets.
      if (focusKey === null && !keyboard) return;
      resolveFocus();
      // After a zoom the old path is gone; a keyboard user lands on the first target. No event:
      // this runs inside a paint, and the zoom itself already announced the new directory.
      if (focusIndex < 0 && keyboard && document.activeElement === canvas) {
        const first = deps.targets()[0];
        if (first) {
          focusIndex = 0;
          focusKey = targetKey(first.hit);
        }
      }
    },
  };
}
