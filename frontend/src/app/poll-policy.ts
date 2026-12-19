/**
 * Highlight polling policy: how often to poll, when to back off, and what health to show.
 * Kept free of timers and DOM access so the cadence rules can be unit-tested on their own.
 *
 * Two independent stretches apply to the base interval:
 * - failures double it (2x, 4x) until the poller pauses;
 * - idleness eases it: after `idleStep` polls in a row that brought nothing new, the gap
 *   doubles, up to `idleMaxMs`. A changed highlight list, a new snapshot, a rescan, Retry or
 *   any user activity on the page snaps it back to the base interval.
 * Health never reads idleness: a slow, healthy poller is still Live.
 */
import type { Highlight } from "../../../backend/src/types.ts";
import { GATE_MS, type PollCost } from "../core/capabilities.ts";

/** Cadence for a poll cost. */
export interface PollPlan {
  /** Delay between polls while requests are succeeding and highlights are moving, in ms. */
  intervalMs: number;
  /** Number of consecutive failures that pauses the poller. */
  pauseAfter: number;
  /** Unchanged polls in a row before each idle doubling. */
  idleStep: number;
  /** The idle cadence never stretches past this, in ms. */
  idleMaxMs: number;
  /**
   * A poll that takes longer than this to settle, in ms, was most likely held by the host while a
   * person approved it (some hosts ask before every tool call a view makes). Polling on its own
   * then stops after that one call. Infinite for local requests, which nobody approves.
   */
  gateMs: number;
  /**
   * A pause waits for the person (Resume) instead of ending by itself when the tab is shown again
   * or the network comes back: a paused tool-call poll was refused, and asking again by itself
   * would put the same question to the user again.
   */
  userResumes: boolean;
}


/** Retries stop waiting longer than this multiple of the base interval. */
const MAX_BACKOFF_FACTOR = 4;

/**
 * A poll that is a host tool call is a round trip through the host, so it runs half as often as
 * a local HTTP request. Idle, the request poll eases 2 s → 4 s → 8 s and the tool-call poll
 * 4 s → 8 s → 12 s, four quiet polls per step.
 *
 * A local request gives up after three consecutive failures and comes back by itself. A tool-call
 * poll stops at the first failure and waits for the person: in a host that asks the user to
 * approve each view tool call, a failure is usually the user saying no (Open WebUI: "Tool call
 * cancelled"), and two more questions would be two more dialogs.
 */
export function pollPlan(cost: PollCost): PollPlan {
  return cost === "tool-call"
    ? { intervalMs: 4000, pauseAfter: 1, idleStep: 4, idleMaxMs: 12000, gateMs: GATE_MS, userResumes: true }
    : { intervalMs: 2000, pauseAfter: 3, idleStep: 4, idleMaxMs: 8000, gateMs: Infinity, userResumes: false };
}

/**
 * The cadence after the person turned live updates back on in a host that asks before each tool
 * call: every check is a dialog, so 15 s, easing to a minute while nothing changes. Slow answers
 * are expected here (the person approves each one) and no longer stop the poller.
 */
export function gatedPlan(): PollPlan {
  return { intervalMs: 15000, pauseAfter: 1, idleStep: 4, idleMaxMs: 60000, gateMs: Infinity, userResumes: true };
}

/** Clamps a counter to a whole, non-negative number; garbage counts as 0. */
function count(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/**
 * Delay before the next poll, in milliseconds.
 *
 * With no consecutive failures and no idle streak this is the plan's base interval. Each
 * consecutive failure doubles the delay (2x, then 4x, capped at 4x) so a flaky connection never
 * hammers the fixed cadence before the poller pauses; failures take precedence over idleness.
 * Without failures, every `idleStep` unchanged polls double the delay up to `idleMaxMs`.
 * Invalid counts (negative, fractional, non-finite) are floored or treated as 0.
 */
export function nextDelay(plan: PollPlan, consecutiveFailures: number, idlePolls = 0): number {
  const failures = count(consecutiveFailures);
  if (failures > 0) return plan.intervalMs * Math.min(2 ** failures, MAX_BACKOFF_FACTOR);
  const steps = Math.floor(count(idlePolls) / Math.max(1, plan.idleStep));
  // Cap the exponent too, so a very long idle streak cannot overflow to Infinity.
  return Math.min(plan.intervalMs * 2 ** Math.min(steps, 16), Math.max(plan.intervalMs, plan.idleMaxMs));
}

/** True once the failure streak reaches the plan's threshold and the poller should pause. */
export function shouldPause(plan: PollPlan, consecutiveFailures: number): boolean {
  return consecutiveFailures >= plan.pauseAfter;
}

/**
 * A cheap fingerprint of a highlight list for activity detection: its length and newest
 * timestamp. Any new or re-touched highlight carries a newer `at`, and a cleared one changes the
 * length, so the agent's activity always changes the key without hashing every entry.
 */
export function activityKey(list: readonly Highlight[]): string {
  let newest = 0;
  for (const highlight of list) if (highlight.at > newest) newest = highlight.at;
  return `${list.length}:${newest}`;
}

/**
 * The idle streak after a successful poll: reset when the highlights moved (or on the first
 * answer, `previousKey === null`), otherwise one longer.
 */
export function nextIdlePolls(idlePolls: number, previousKey: string | null, key: string): number {
  return previousKey === null || previousKey !== key ? 0 : count(idlePolls) + 1;
}

/**
 * Activity snap-back: the delay to use instead of the one already scheduled. The next poll
 * happens one base interval after the previous poll, or right away if that moment has passed,
 * but never later than it was already due.
 */
export function snapDelay(plan: PollPlan, sinceLastPollMs: number, scheduledInMs: number): number {
  const due = Math.max(0, plan.intervalMs - Math.max(0, sinceLastPollMs));
  return Math.max(0, Math.min(scheduledInMs, due));
}
