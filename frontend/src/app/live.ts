/**
 * Live highlight updates as one unit: the poller, its health and cadence in the store, the
 * recovery paths (Retry, rescan, a visible tab, `online`) and the activity that snaps an eased
 * cadence back (pointer, keys, wheel, a pushed snapshot). `app.ts` only wires the triggers.
 */
import type { Highlight } from "../../../backend/src/types.ts";
import type { Source } from "../source.ts";
import { createPoller, type AutoPoll, type Poller } from "./poll.ts";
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
  /**
   * The person pressed Retry / Resume / Turn on: polling starts again (opted in); the chip returns
   * to Connecting until a poll answers.
   */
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

/** The first-run line: until something pulses, a still map looks broken to a newcomer. */
export const FIRST_RUN_HINT = "Live: edits in this folder will light up here.";

/** The server watches files (`events`, `poll`): the map changes with no tool call of the agent's. */
export function watchesFiles(watcher: string | null | undefined): boolean {
  return watcher === "events" || watcher === "poll" || watcher === "starting";
}

/**
 * May a poller poll on its own? A local request always may. A host tool call only when it is
 * worth asking for and probably asks nobody: the server watches files (otherwise only the agent's
 * own calls change the map, and their results bring it), and none of this view's calls so far
 * looked held for a person's approval.
 */
export function autoPoll(source: Pick<Source, "capabilities" | "liveWatcher" | "gated">): AutoPoll {
  if (source.capabilities.pollCost !== "tool-call") return "yes";
  if (!watchesFiles(source.liveWatcher?.())) return "no";
  return source.gated?.() ? "gated" : "yes";
}

/** A highlight that live mode made: a change on disk, or a read the Claude Code hook reported. */
export function isPulse(highlight: Highlight): boolean {
  return highlight.kind === "changed" || highlight.live === true;
}

/**
 * The note-bar hint for a fresh live tab, or "" (no note). Only when the server says it watches
 * files (`events` or `poll`), and only until the first pulse: after that the map speaks for
 * itself. A server that does not say (older, `--no-live`, an MCP host) gets no hint.
 */
export function firstRunHint(watcher: string | null | undefined, pulsed: boolean): string {
  return !pulsed && watchesFiles(watcher) ? FIRST_RUN_HINT : "";
}

export function createLive(deps: LiveDeps): Live {
  const { store, announce } = deps;
  let seenSnapshot = false;
  /** A pulse has been seen in this tab: the hint never comes back after it. */
  let pulsed = false;

  /** Updates the first-run hint from the highlights the tab now shows. */
  function noteHighlights(list: readonly Highlight[]): void {
    pulsed ||= list.some(isPulse);
    const hint = firstRunHint(deps.source.liveWatcher?.(), pulsed);
    if (hint !== (store.get().liveHint ?? "")) store.set({ liveHint: hint });
  }

  function onHighlights(list: Highlight[]): void {
    deps.onHighlights(list);
    noteHighlights(list);
  }

  const poller = createPoller({
    source: deps.source,
    autoPoll: () => autoPoll(deps.source),
    store,
    onHighlights,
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
    poller.resume();
    announce("Live updates resumed.");
  }

  /** Recovery that nobody asked for (a shown tab, the network back, a rescan): never in a host. */
  function recover(): void {
    poller.restart();
    announce("Live updates resumed.");
  }

  return {
    poller,
    retry,
    resumeIfPaused() {
      // A paused host poller waits for the person: coming back to the tab is not a yes.
      if (poller.paused() && !poller.waitsForUser()) recover();
      else poller.nudge();
    },
    afterRescan() {
      // A rescan recovers a paused local poller too; say so, since the Retry chip disappears with it.
      if (poller.waitsForUser() || poller.standingBy()) return;
      if (poller.paused()) recover();
      else poller.restart();
    },
    afterSnapshot() {
      // The map read says how files are watched too: the hint lands with the first map, in the
      // same frame, instead of moving the map down a moment later.
      noteHighlights(store.get().snapshot?.highlights ?? []);
      // The first map polls right away instead of waiting; so does a later one while standing
      // by (it may say the server watches files now; `autoPoll` decides, and asking it is free).
      // Any other pushed map is activity.
      if (seenSnapshot && !poller.standingBy()) return poller.nudge();
      seenSnapshot = true;
      poller.pollSoon();
    },
  };
}
