/**
 * Highlight polling. Inside a host each poll is a tool call, so the cadence is slower there and
 * three consecutive failures pause it instead of failing silently forever. Failed polls back
 * off up to a cap; quiet polls ease the cadence, and activity snaps it back (rules in
 * `poll-policy.ts`). Every change in health is reported, so the toolbar can show whether the
 * map is live.
 */
import type { Highlight } from "../../../backend/src/types.ts";
import type { Source } from "../source.ts";
import { activityKey, nextDelay, nextIdlePolls, pollPlan, shouldPause, snapDelay, type PollPlan } from "./poll-policy.ts";
import { liveHealth, type LiveHealth } from "../core/live-health.ts";
import type { Store } from "./store.ts";
import { windowTimers, type Timers } from "../core/dwell.ts";

export interface PollerDeps {
  source: Source;
  store: Store;
  onHighlights(list: Highlight[]): void;
  /**
   * Health changed. A pause comes with the last poll's error, so the view can say why (an
   * expired link after a restart: Retry can never fix that, opening the new link does).
   */
  onHealth(health: LiveHealth, reason?: string): void;
  /** The gap the poller is waiting out changed (idle easing or a snap back), in ms. */
  onCadence?(ms: number): void;
  /** Clock and visibility, injectable so the loop can be tested without a browser. */
  timers?: Timers;
  now?(): number;
  hidden?(): boolean;
}

export interface Poller {
  readonly plan: PollPlan;
  start(): void;
  /** Clears failures, idleness and a pause, then polls right away. */
  restart(): void;
  /** Polls on the next tick instead of waiting a full interval (first snapshot, rescan). */
  pollSoon(): void;
  /** Activity (the user, a pushed snapshot): drop back to the base cadence now. */
  nudge(): void;
  stop(): void;
  paused(): boolean;
}

/**
 * Gap after an answered poll when the server holds polls open: the next one starts almost at
 * once, so a change is shown as it happens. Never zero, so a server that stops holding (an older
 * one after a restart) costs at most a few requests before `holdsPolls()` turns false.
 */
export const HELD_GAP_MS = 50;
/** `liveCadenceMs` while polls are held: changes arrive as they happen (see `healthText`). */
export const HELD_CADENCE = -1;

export function createPoller(deps: PollerDeps): Poller {
  const { source, store, onHighlights } = deps;
  const plan = pollPlan(source.capabilities.pollCost);
  const timers = deps.timers ?? windowTimers;
  const now = deps.now ?? (() => performance.now());
  const hidden = deps.hidden ?? (() => document.hidden);
  let timer = 0;
  let dueAt = 0;
  let cadence = plan.intervalMs;
  /** The generation whose poll is in flight, or -1. A restart does not wait for an older one. */
  let pollingGen = -1;
  const polling = () => pollingGen === generation;
  let failures = 0;
  let idlePolls = 0;
  let lastKey: string | null = null;
  let lastPollAt = 0;
  let answered = false;
  /** The last poll was answered by a server that holds polls: ask again right away. */
  let heldAnswer = false;
  let isPaused = false;
  /** The message of the last failed poll; cleared by an answer. */
  let lastError = "";
  let reported: LiveHealth | null = null;
  // Bumped by start() and stop(), so a response from a superseded poll cannot re-arm the loop.
  let generation = 0;

  function report(): void {
    const health = liveHealth({ failures, paused: isPaused, answered });
    if (health === reported) return;
    reported = health;
    deps.onHealth(health, health === "paused" && lastError ? lastError : undefined);
  }

  function schedule(delayMs: number, from: number): void {
    timers.clear(timer);
    dueAt = now() + delayMs;
    timer = timers.set(() => {
      timer = 0;
      if (from !== generation) return;
      poll(from);
    }, delayMs);
  }

  /** Tracks the healthy cadence; failure backoff shows as Reconnecting, not as a cadence. */
  function setCadence(ms: number): void {
    if (ms === cadence) return;
    cadence = ms;
    deps.onCadence?.(ms);
  }

  function scheduleNext(from: number): void {
    if (heldAnswer && failures === 0) {
      // The server waited for a change already: no gap, and no idle easing on top of it.
      heldAnswer = false;
      idlePolls = 0;
      setCadence(HELD_CADENCE);
      schedule(HELD_GAP_MS, from);
      return;
    }
    const delay = nextDelay(plan, failures, idlePolls);
    if (failures === 0) setCadence(delay);
    schedule(delay, from);
  }

  function poll(from: number): void {
    const state = store.get();
    if (!state.snapshot || hidden() || polling() || isPaused) {
      // A paused poller stays quiet until `restart`; otherwise keep the timer alive so polling
      // resumes by itself once the tab is visible or the snapshot arrives.
      if (!isPaused) scheduleNext(from);
      return;
    }
    pollingGen = from;
    lastPollAt = now();
    source
      // Held only once a poll has answered since the last (re)start: the chip must not sit on
      // Connecting (after load or Retry) for a whole hold while nothing changes.
      .highlights(state.snapshot.root, { hold: answered && failures === 0 })
      .then((list) => {
        if (from !== generation) return onHighlights(list); // superseded, but still news
        failures = 0;
        lastError = "";
        answered = true;
        const key = activityKey(list);
        idlePolls = nextIdlePolls(idlePolls, lastKey, key);
        lastKey = key;
        heldAnswer = source.holdsPolls?.() === true;
        onHighlights(list);
      })
      .catch((error: unknown) => {
        // A superseded poll (a held one given up by `restart`) says nothing about health.
        if (from !== generation) return;
        lastError = error instanceof Error ? error.message : String(error);
        heldAnswer = false;
        failures += 1;
        idlePolls = 0;
        if (shouldPause(plan, failures)) isPaused = true;
      })
      .finally(() => {
        if (pollingGen === from) pollingGen = -1;
        report();
        // Successes reset the failure streak; quiet answers ease the cadence instead.
        if (from === generation && !isPaused) scheduleNext(from);
      });
  }

  function start(delayMs = nextDelay(plan, 0)): void {
    generation += 1;
    timers.clear(timer);
    report();
    schedule(delayMs, generation);
  }

  return {
    plan,
    start: () => start(),
    restart() {
      // Recovering from failures must earn "live" again; a routine rescan keeps it.
      if (isPaused || failures > 0) answered = false;
      failures = 0;
      idlePolls = 0;
      isPaused = false;
      setCadence(plan.intervalMs);
      // A held poll in flight would otherwise answer only when something changes: give it up,
      // so the restarted loop asks (and shows its health) right away.
      source.release?.();
      start(0);
    },
    pollSoon() {
      idlePolls = 0;
      setCadence(plan.intervalMs);
      if (!isPaused && !polling()) schedule(0, generation);
    },
    nudge() {
      if (idlePolls === 0 || failures > 0) return; // already brisk, or the retry backoff rules
      idlePolls = 0;
      setCadence(plan.intervalMs);
      if (isPaused || polling() || !timer) return; // the next scheduleNext picks up the reset
      const at = now();
      const remaining = Math.max(0, dueAt - at);
      const delay = snapDelay(plan, at - lastPollAt, remaining);
      if (delay < remaining) schedule(delay, generation);
    },
    stop() {
      generation += 1;
      timers.clear(timer);
      timer = 0;
    },
    paused: () => isPaused,
  };
}
