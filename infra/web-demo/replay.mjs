/**
 * The web demo's scripted agent session, as pure functions.
 *
 * A session is a list of steps, each `{ at, path, kind, note?, caption? }` with `at` in ms from
 * the start of the loop. At any moment the highlight on a file is the one set by its latest step;
 * `kind: "clear"` removes it. After `loopMs` the map is cleared and the session starts again.
 *
 * `build-web-demo.mjs` inlines this file into the demo page (with `export` stripped), where a
 * small fetch shim answers the view's `/api/highlights` polls from `highlightsAt`. The view
 * itself is the unmodified built bundle. Tests import this module directly.
 *
 * No imports, no DOM: it must run both in the page and under `bun test`.
 */

/** Highlight kinds the shipped view draws; reading and editing pulse. */
export const KINDS = ["reading", "editing", "planned", "done", "issue"];
export const ACTIVE = ["reading", "editing"];

/** The view pulses at most this many active highlights at once (see `views/treemap/overlay.ts`). */
export const MAX_ACTIVE = 8;

/**
 * Checks a session against the snapshot it will play on. Returns a list of problems (empty when
 * the session is fine); the build refuses to write a demo with any.
 */
export function validateSession(session, filePaths) {
  const problems = [];
  const known = new Set(filePaths);
  if (!session || !Array.isArray(session.steps) || session.steps.length === 0) return ["session has no steps"];
  if (!(session.loopMs >= 10_000 && session.loopMs <= 40_000)) problems.push(`loopMs ${session.loopMs} is outside 10-40 s`);
  let last = -1;
  for (const [i, step] of session.steps.entries()) {
    if (!(typeof step.at === "number" && step.at >= 0)) problems.push(`step ${i}: bad time`);
    if (step.at < last) problems.push(`step ${i}: steps must be in time order`);
    if (step.at >= session.loopMs) problems.push(`step ${i}: starts after the loop ends`);
    last = step.at;
    if (step.kind !== "clear" && !KINDS.includes(step.kind)) problems.push(`step ${i}: unknown kind ${step.kind}`);
    if (!known.has(step.path)) problems.push(`step ${i}: ${step.path} is not in the snapshot`);
  }
  // Check the busiest moment: right after each step.
  for (const step of session.steps) {
    const { highlights } = highlightsAt(session, step.at, 0);
    const active = highlights.filter((h) => ACTIVE.includes(h.kind)).length;
    if (active > MAX_ACTIVE) problems.push(`at ${step.at} ms ${active} files pulse at once (max ${MAX_ACTIVE})`);
  }
  return problems;
}

/**
 * Checks the compare panel's session (an earlier scripted attempt: never replayed on the map,
 * only set beside the replayed one): an id, and steps in time order, each on a file in the
 * snapshot. Its steps' `call`s are checked by `validateCalls` (transcript.mjs) as the replayed
 * session's are. Returns a list of problems (empty when the session is fine).
 */
export function validateCompareSteps(session, filePaths) {
  const problems = [];
  const known = new Set(filePaths);
  if (!session || !Array.isArray(session.steps) || session.steps.length === 0) return ["compare session has no steps"];
  if (typeof session.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/.test(session.id)) problems.push("compare session id must be a session id (8+ letters, digits and dashes)");
  let last = -1;
  for (const [i, step] of session.steps.entries()) {
    if (!(typeof step.at === "number" && step.at >= 0)) problems.push(`compare step ${i}: bad time`);
    if (step.at < last) problems.push(`compare step ${i}: steps must be in time order`);
    last = step.at;
    if (!known.has(step.path)) problems.push(`compare step ${i}: ${step.path} is not in the snapshot`);
  }
  return problems;
}

/**
 * The highlights and the caption at `elapsedMs` since the replay started. `startedAt` is the
 * wall-clock time (Unix ms) of the replay's start; each highlight's `at` is the wall-clock time
 * its step fired, so a new loop always carries newer timestamps (the view's poller treats a
 * newer `at` as activity and keeps its fast cadence).
 */
export function highlightsAt(session, elapsedMs, startedAt) {
  const loop = Math.floor(Math.max(0, elapsedMs) / session.loopMs);
  const t = Math.max(0, elapsedMs) - loop * session.loopMs;
  const loopStart = startedAt + loop * session.loopMs;
  const byPath = new Map();
  let caption = session.idleCaption ?? "";
  let step = -1;
  for (const [i, s] of session.steps.entries()) {
    if (s.at > t) break;
    step = i;
    if (s.caption) caption = s.caption;
    if (s.kind === "clear") {
      byPath.delete(s.path);
      continue;
    }
    byPath.delete(s.path); // re-insert so the newest touch is last
    const highlight = { path: s.path, kind: s.kind, at: loopStart + s.at };
    if (s.note) highlight.note = s.note;
    byPath.set(s.path, highlight);
  }
  return { highlights: [...byPath.values()], caption, loop, step };
}

/**
 * The session's moments: its distinct step times, in order. Stepping through the replay goes from
 * one moment to the next; steps that share a time are one moment (the map changes once, and the
 * pill names what happened). Each moment carries `at` (ms from the start of the loop), the
 * indices of the steps that fire then, and the `caption` the replay shows after them.
 */
export function momentsOf(session) {
  const moments = [];
  for (const [i, step] of session.steps.entries()) {
    const last = moments[moments.length - 1];
    if (last && last.at === step.at) {
      last.steps.push(i);
      if (step.caption) last.caption = step.caption;
      continue;
    }
    moments.push({ at: step.at, steps: [i], caption: step.caption || (last ? last.caption : session.idleCaption) || "" });
  }
  return moments;
}

/** The index of the moment showing at `elapsedMs` since the replay started, or -1 before the first. */
export function momentAt(moments, elapsedMs) {
  let found = -1;
  for (let i = 0; i < moments.length; i++) {
    if (moments[i].at > elapsedMs) break;
    found = i;
  }
  return found;
}
