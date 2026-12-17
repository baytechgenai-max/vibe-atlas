/**
 * Which parts of the chrome must be redrawn for a state change. Pure: compares two `AppState`s
 * by reference and returns flags, so the diffing rules are unit-tested and `chrome.ts` only
 * applies them.
 */
import type { AppState } from "./store.ts";
import { languageIndexOf } from "./selectors.ts";

export interface ChromePlan {
  /** Show the message, hide it, or leave it alone. */
  message: "show" | "hide" | "keep";
  /** Drop the hover card: the hover cleared, the view switched or the directory changed. */
  resetHover: boolean;
  /** The live-updates health chip changed: its state, or the cadence its tooltip names. */
  liveStatus: boolean;
  /** The note bar: scan notes (with the stats), the reason live updates paused, the first-run hint. */
  notice: boolean;
  /** Toolbar pressed/busy states and the settings popover. */
  sync: boolean;
  /** The remaining flags need a snapshot and are false without one. */
  stats: boolean;
  breadcrumb: boolean;
  legend: boolean;
  /** A rescan changed the numbers under a visible card; rebuild it in place. */
  refreshHover: boolean;
  panel: boolean;
}

export function planChrome(next: AppState, prev: AppState): ChromePlan {
  let message: ChromePlan["message"] = "keep";
  if (next.message) {
    if (next.message !== prev.message) message = "show";
  } else if (next.snapshot || prev.message) {
    // A successful snapshot clears the initial "Mapping…" banner; an empty folder re-shows it.
    message = "hide";
  }
  const moved = next.viewId !== prev.viewId || next.currentPath !== prev.currentPath;
  const plan: ChromePlan = {
    message,
    // A view switch removes the canvas without firing pointerleave; the old card would float.
    resetHover: (next.hover === null && prev.hover !== null) || moved,
    liveStatus: next.liveHealth !== prev.liveHealth || next.liveCadenceMs !== prev.liveCadenceMs,
    notice:
      (next.liveIssue ?? "") !== (prev.liveIssue ?? "") ||
      (next.liveHint ?? "") !== (prev.liveHint ?? "") ||
      !next.replayHighlights !== !prev.replayHighlights,
    stats: false,
    breadcrumb: false,
    legend: false,
    refreshHover: false,
    panel: false,
    sync: next.settings !== prev.settings || next.viewId !== prev.viewId || next.rescanning !== prev.rescanning,
  };
  // Toolbar sync does not need a snapshot: a setting changed while loading still shows.
  if (!next.snapshot || !next.tree) return plan;

  const snapshotChanged = next.snapshot !== prev.snapshot;
  const placeChanged = snapshotChanged || next.currentPath !== prev.currentPath;
  plan.stats = placeChanged || next.settings.filters !== prev.settings.filters;
  plan.notice ||= plan.stats;
  plan.breadcrumb = placeChanged;
  plan.legend =
    placeChanged ||
    next.settings.colorBy !== prev.settings.colorBy ||
    languageIndexOf(next) !== languageIndexOf(prev) ||
    next.highlights !== prev.highlights ||
    next.replayHighlights !== prev.replayHighlights;
  plan.refreshHover = snapshotChanged;
  plan.panel =
    next.selectedPath !== prev.selectedPath ||
    next.preview !== prev.preview ||
    next.highlights !== prev.highlights ||
    next.replayHighlights !== prev.replayHighlights ||
    snapshotChanged;
  return plan;
}

/**
 * The note bar's lines: scan notes first, then the reason live updates paused or, while live mode
 * waits for its first change, the first-run hint (a paused tab is not waiting for anything). The
 * hint needs a drawn map: an empty one says why in the stage message, with no bar on top. While a
 * session replay is shown the map is not waiting for live edits, so the hint is left out.
 */
export function noticeLines(
  notes: readonly string[],
  state: Pick<AppState, "liveIssue" | "liveHint" | "replayHighlights">,
  drawn: boolean,
): string[] {
  const live = state.liveIssue || (drawn && !state.replayHighlights ? state.liveHint : "");
  return live ? [...notes, live] : [...notes];
}
