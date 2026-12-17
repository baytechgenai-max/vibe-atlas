/**
 * Session replay as numbers: where the playhead goes, which marks the map shows at a position,
 * and what each timeline mark says. Pure (no DOM, no clock of its own), so the rules are
 * unit-tested and the bar (`components/replay-bar.ts`) and its glue (`app/replay.ts`) stay thin.
 *
 * The map at a position shows two things, with the existing highlight look:
 * - every file edited so far, settled: Done, or Issue when the recap flags it (the blast radius
 *   growing as the session goes);
 * - the touches of the last few seconds on top. While playing they arrive and fade like live
 *   mode's pulses (edits cyan, reads and searches in the reading blue); paused, the latest touches
 *   hold still as active marks (Editing, Reading), so a scrubbed position stays readable.
 *
 * Playback compresses time: at 1x a session plays in at most a minute ({@link BASE_PLAY_MS}),
 * 4x and 16x faster, and a stretch with nothing in it (the agent waiting on a person) is skipped.
 */
import type { Highlight, SessionTimeline, TimelineEvent } from "../../../backend/src/types.ts";
import { PULSE_FADE_MS } from "./pulse.ts";

export const REPLAY_SPEEDS = [1, 4, 16] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];
/** At 1x a whole session plays in at most this long (a shorter one plays in real time), in ms. */
export const BASE_PLAY_MS = 60_000;
/** While playing, a wait longer than this (on screen, in ms) until the next touch is skipped... */
export const GAP_SKIP_MS = 1500;
/** ...to this long before it, so the next touch still arrives as one... */
export const GAP_LEAD_MS = 300;
/** ...but only once the last touch has been on screen this long, so each one can be seen. */
export const GAP_HOLD_MS = 1200;
/** A touch stays lit this long (on screen) after the playhead passes it at 1×: one live pulse. */
export const TRAIL_MS = PULSE_FADE_MS;
/** Most touches lit at once, as in live mode. */
export const MAX_TRAIL = 24;
/** Most events looked back over for the trail in one frame. */
const MAX_SCAN = 400;

/** Length of the timeline in ms (at least 1). */
export function span(timeline: SessionTimeline): number {
  return Math.max(1, timeline.end - timeline.start);
}

/**
 * How long a touch stays lit while playing at `speed`, in ms on screen: a whole live pulse at 1×,
 * shorter when faster (3 s at 4×, 1.5 s at 16×), so a fast replay settles into its edited files
 * instead of glowing all at once.
 */
export function trailLife(speed: number): number {
  return TRAIL_MS / Math.sqrt(Math.max(1, speed));
}

/** Session ms that pass per ms on screen at `speed`. */
export function replayRate(timeline: SessionTimeline, speed: number): number {
  return Math.max(1, span(timeline) / BASE_PLAY_MS) * speed;
}

/** How many events lie at or before `pos` (binary search; events are in time order). */
export function eventsUpTo(timeline: SessionTimeline, pos: number): number {
  const events = timeline.events;
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid]!.t <= pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The playhead `dt` ms (on screen) later: moved by `dt × rate`; past a long empty stretch to just
 * before the next touch, once the last touch has had {@link GAP_HOLD_MS} on screen; stopped at the end.
 */
export function advance(timeline: SessionTimeline, pos: number, dt: number, rate: number): { pos: number; ended: boolean } {
  const end = span(timeline);
  let next = pos + Math.max(0, dt) * rate;
  const passed = eventsUpTo(timeline, next);
  const upcoming = timeline.events[passed];
  const last = timeline.events[passed - 1];
  const held = !last || (next - last.t) / rate >= GAP_HOLD_MS;
  if (upcoming && held && (upcoming.t - next) / rate > GAP_SKIP_MS) next = upcoming.t - GAP_LEAD_MS * rate;
  if (next >= end) return { pos: end, ended: true };
  return { pos: next, ended: false };
}

/** The position of the event before or after `pos` (keyboard steps), or `pos` at either end. */
export function stepTo(timeline: SessionTimeline, pos: number, direction: -1 | 1): number {
  const events = timeline.events;
  if (direction > 0) {
    const i = eventsUpTo(timeline, pos);
    return i < events.length ? events[i]!.t : span(timeline);
  }
  // The last event strictly before pos.
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid]!.t < pos) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 ? events[lo - 1]!.t : 0;
}

/** Index of the event whose mark is nearest `pos`, if within `tolerance` ms; else -1. */
export function nearestEvent(timeline: SessionTimeline, pos: number, tolerance: number): number {
  const i = eventsUpTo(timeline, pos);
  let best = -1;
  let gap = Infinity;
  for (const j of [i - 1, i]) {
    const event = timeline.events[j];
    if (!event) continue;
    const d = Math.abs(event.t - pos);
    if (d <= tolerance && d < gap) {
      best = j;
      gap = d;
    }
  }
  return best;
}

/** `hh:mm:ss` of `ms` (Unix) in local time. */
export function clockTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

const lines = (e: TimelineEvent) => (e.add || e.del ? ` +${e.add ?? 0} −${e.del ?? 0}` : "");

function pathsOf(timeline: SessionTimeline, event: TimelineEvent): string {
  const names = event.p.map((i) => timeline.paths[i]!);
  const extra = names.length - 1 + (event.more ?? 0);
  return `${names[0] ?? "the whole folder"}${extra > 0 ? ` and ${extra} more` : ""}`;
}

/** What an event did, in words: kind, path(s), lines. No time. Paths and counts only. */
export function describeEvent(timeline: SessionTimeline, event: TimelineEvent): string {
  if (timeline.source === "git") {
    const files = event.p.length + (event.more ?? 0);
    return `${event.uncommitted ? "Uncommitted" : "Commit"}: ${pathsOf(timeline, event)}${files > 1 ? ` (${files} files${lines(event)})` : lines(event)}`;
  }
  if (event.k === "edit") return `${event.new ? "Created" : "Edited"} ${pathsOf(timeline, event)}${lines(event)}`;
  if (event.k === "read") return `Read ${pathsOf(timeline, event)}`;
  return `Searched ${event.p.length > 0 ? pathsOf(timeline, event) : "the whole folder"}`;
}

/** The file a timeline mark opens: the first path it names, or null (a search of the whole folder). */
export function eventPath(timeline: SessionTimeline, event: TimelineEvent): string | null {
  return event.p.length > 0 ? timeline.paths[event.p[0]!]! : null;
}

/** What the bar says about how much of the session it holds (the cap), or "". */
export function capNote(timeline: SessionTimeline): string {
  const { edit, read, search } = timeline.counts;
  const total = edit.total + read.total + search.total;
  const shown = timeline.events.length;
  const parts: string[] = [];
  if (shown < total) {
    const sampled = read.total + search.total > read.shown + search.shown ? `, reads and searches sampled (${(read.shown + search.shown).toLocaleString("en-US")} of ${(read.total + search.total).toLocaleString("en-US")})` : "";
    parts.push(`Showing ${shown.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} touches: ${edit.shown === edit.total ? "every edit" : `${edit.shown.toLocaleString("en-US")} of ${edit.total.toLocaleString("en-US")} edits`}${sampled}.`);
  }
  if (timeline.outside > 0) parts.push(`${timeline.outside.toLocaleString("en-US")} outside this folder, not shown.`);
  if (timeline.source === "git") parts.push("From git: one mark per commit at its commit time (no time per edit, no reads).");
  return parts.join(" ");
}

export interface MarksOptions {
  playing: boolean;
  /** While playing: how long a touch stays lit on screen (see {@link trailLife}); default {@link TRAIL_MS}. */
  life?: number;
  /** Session ms per screen ms (see {@link replayRate}). */
  rate: number;
  /** Wall clock (Unix ms): the map's pulses age against it. */
  now: number;
  /**
   * While playing: when each event (by index) arrived on screen. Kept by the caller across
   * frames, so a pulse fades on its own even when the playhead skips a gap; cleared on a seek,
   * a pause or a speed change. Read and updated here.
   */
  arrivals: Map<number, number>;
}

/**
 * The highlights the map shows with the playhead at `pos` (ms after the start). See the module
 * comment for what they look like. Recent touches win over the settled edit marks of the same file.
 * Paused, only the touch at the playhead (and any at the same moment) is lit.
 */
export function replayMarks(timeline: SessionTimeline, pos: number, options: MarksOptions): Highlight[] {
  const n = eventsUpTo(timeline, pos);
  const risky = new Set(timeline.risky);
  const byPath = new Map<string, Highlight>();
  // 1. Every file edited so far, settled.
  const edits = new Map<number, { count: number; last: number }>();
  for (let i = 0; i < n; i++) {
    const event = timeline.events[i]!;
    if (event.k !== "edit") continue;
    for (const p of event.p) {
      const seen = edits.get(p) ?? { count: 0, last: 0 };
      edits.set(p, { count: seen.count + 1, last: event.t });
    }
  }
  for (const [p, { count, last }] of edits) {
    const path = timeline.paths[p]!;
    const what = `${timeline.source === "git" ? "Changed" : "Edited"}${count > 1 ? ` ${count}×` : ""}, last at ${clockTime(timeline.start + last)}`;
    byPath.set(path, risky.has(p) ? { path, kind: "issue", note: `${what}. Worth a look`, at: timeline.start + last } : { path, kind: "done", note: what, at: timeline.start + last });
  }
  // 2. The latest touches on top, newest last (a later highlight of the same file wins).
  const trail: { event: TimelineEvent; at: number }[] = [];
  let lit = 0;
  const life = options.life ?? TRAIL_MS;
  if (!options.playing) {
    options.arrivals.clear();
    const latest = timeline.events[n - 1]?.t;
    for (let i = n - 1; i >= 0 && timeline.events[i]!.t === latest && lit < MAX_TRAIL; i--) {
      trail.push({ event: timeline.events[i]!, at: 0 });
      lit += Math.max(1, timeline.events[i]!.p.length);
    }
  }
  for (let i = n - 1; options.playing && i >= 0 && i >= n - MAX_SCAN && lit < MAX_TRAIL; i--) {
    const event = timeline.events[i]!;
    const age = (pos - event.t) / options.rate;
    let arrived = options.arrivals.get(i);
    if (arrived === undefined) {
      if (age >= life) continue;
      arrived = options.now - age;
      options.arrivals.set(i, arrived);
    }
    if (options.now - arrived >= life) {
      options.arrivals.delete(i);
      continue;
    }
    trail.push({ event, at: arrived });
    lit += Math.max(1, event.p.length);
  }
  const when = (event: TimelineEvent) => clockTime(timeline.start + event.t);
  for (const { event, at } of trail.reverse()) {
    for (const p of event.p) {
      const path = timeline.paths[p]!;
      const note = `${event.k === "edit" ? (event.new ? "Created" : timeline.source === "git" ? (event.uncommitted ? "Uncommitted" : "Committed") : "Edited") : event.k === "read" ? "Read" : "Found by a search"} at ${when(event)}${event.k === "edit" ? lines(event) : ""}`;
      byPath.delete(path);
      if (event.k === "edit") {
        byPath.set(path, options.playing ? { path, kind: "changed", note, at } : { path, kind: "editing", note, at: timeline.start + event.t });
      } else {
        byPath.set(path, options.playing ? { path, kind: "reading", note, at, live: true } : { path, kind: "reading", note, at: timeline.start + event.t });
      }
    }
  }
  return [...byPath.values()];
}

/** A cheap fingerprint of a list of marks: the store is only updated when it changes. */
export function marksSignature(marks: readonly Highlight[]): string {
  return marks.map((h) => `${h.path}|${h.kind}|${Math.round(h.at / 50)}`).join("\n");
}
