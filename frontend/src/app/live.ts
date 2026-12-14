/**
 * Live highlight updates as one unit: the poller, its health and cadence in the store, the
 * recovery paths (Retry, rescan, a visible tab, `online`) and the activity that snaps an eased
 * cadence back (pointer, keys, wheel, a pushed snapshot). `app.ts` only wires the triggers.
 */
import type { Highlight } from "../../../backend/src/types.ts";
import type { Source } from "../source.ts";
import { createPoller, type Poller } from "./poll.ts";
import type { Store } from "./store.ts";

export interface LiveDeps {
  source: Source;
  store: Store;
  announce(text: string): void;
  onHighlights(list: Highlight[]): void;
  /** Where user activity is heard; the document by default. */
  activityTarget?: EventTarget;
}

/** User input that means someone is looking at the map. Passive, so scrolling stays smooth. */
const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "focusin"] as const;

export interface Live {
  poller: Poller;
  /** Re-arms polling after a pause; the chip returns to Connecting until a poll answers. */
  retry(): void;
  resumeIfPaused(): void;
  /** A rescan was requested: recover a paused poller, otherwise poll right away. */
  afterRescan(): void;
  /** A snapshot arrived: the first one triggers an immediate poll instead of a full interval. */
  afterSnapshot(): void;
}

/**
 * The note-bar line for a pause, or "" (no note). The Retry chip alone read as "try again", but
 * an expired link (the server was restarted, so the token changed) never comes back that way.
 */
export function pausedNote(health: string, reason: string | undefined): string {
  return health === "paused" && reason ? `Live updates paused. ${reason}` : "";
}

export function createLive(deps: LiveDeps): Live {
  const { store, announce } = deps;
  let seenSnapshot = false;

  const poller = createPoller({
    source: deps.source,
    store,
    onHighlights: deps.onHighlights,
    onHealth(health, reason) {
      const note = pausedNote(health, reason);
      store.set({ liveHealth: health, liveIssue: note });
      if (health === "paused") announce(note || "Live updates paused. Retry or rescan.");
    },
    onCadence(ms) {
      store.set({ liveCadenceMs: ms });
    },
  });

  // `nudge` returns at once unless the cadence had eased, so pointer-rate events cost nothing.
  const target = deps.activityTarget ?? document;
  for (const type of ACTIVITY_EVENTS) target.addEventListener(type, poller.nudge, { passive: true, capture: true });

  function retry(): void {
    poller.restart();
    announce("Live updates resumed.");
  }

  return {
    poller,
    retry,
    resumeIfPaused() {
      if (poller.paused()) retry();
      else poller.nudge();
    },
    afterRescan() {
      // A rescan recovers a paused poller too; say so, since the Retry chip disappears with it.
      if (poller.paused()) retry();
      else poller.restart();
    },
    afterSnapshot() {
      // Every pushed map is activity; the first one also polls right away instead of waiting.
      if (seenSnapshot) return poller.nudge();
      seenSnapshot = true;
      poller.pollSoon();
    },
  };
}
