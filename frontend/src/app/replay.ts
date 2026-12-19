/**
 * Session replay glue (`recap --open`): owns the playhead, the speed and the playback clock, puts
 * the marks for the playhead into the store (`replayHighlights`, which the view draws instead of
 * the live highlights while the replay is shown) and renders the bar. The timeline came with the
 * first map read (`source.replay()`): nothing here makes a request.
 */
import type { Highlight, SessionTimeline } from "../../../backend/src/types.ts";
import type { Source } from "../source.ts";
import { createReplayBar, type ReplayBar, type ReplayBarEvent } from "../components/replay-bar.ts";
import { advance, describeEvent, marksSignature, replayMarks, replayRate, span, trailLife, type ReplaySpeed } from "../core/replay.ts";
import type { Store } from "./store.ts";

export interface ReplayDeps {
  source: Source;
  store: Store;
  /** Where the bar goes, and the element it goes before. */
  host: HTMLElement;
  before: Element | null;
  focusPath(path: string): void;
  announce(text: string): void;
}

export interface Replay {
  /** A map arrived: the first one may carry a timeline, which brings up the bar. */
  afterSnapshot(): void;
  /** Another session was picked: its timeline replaces the bar (none: the bar goes). */
  show(next: SessionTimeline | null): void;
}

/** Longest step the playhead takes in one frame (a tab coming back must not jump the session). */
const MAX_FRAME_MS = 250;

export function createReplay(deps: ReplayDeps): Replay {
  let timeline: SessionTimeline | null = null;
  let bar: ReplayBar | null = null;
  let pos = 0;
  let playing = false;
  let speed: ReplaySpeed = 1;
  let engaged = false;
  let frame = 0;
  let last = 0;
  let signature = "";
  const arrivals = new Map<number, number>();

  function update(): void {
    if (!timeline || !bar) return;
    bar.render({ pos, playing, speed, engaged });
    if (!engaged) {
      if (deps.store.get().replayHighlights) deps.store.set({ replayHighlights: null });
      signature = "";
      return;
    }
    const marks = replayMarks(timeline, pos, { playing, rate: replayRate(timeline, speed), life: trailLife(speed), now: Date.now(), arrivals });
    const next = marksSignature(marks);
    if (next === signature && deps.store.get().replayHighlights) return;
    signature = next;
    deps.store.set({ replayHighlights: new Map<string, Highlight>(marks.map((h) => [h.path, h])) });
  }

  function tick(now: number): void {
    frame = 0;
    if (!playing || !timeline) return;
    const step = advance(timeline, pos, Math.min(MAX_FRAME_MS, now - last), replayRate(timeline, speed));
    last = now;
    pos = step.pos;
    if (step.ended) {
      playing = false;
      deps.announce(`Replay finished at ${describeEvent(timeline, timeline.events[timeline.events.length - 1]!)}.`);
    }
    update();
    if (playing) frame = window.requestAnimationFrame(tick);
  }

  function stop(): void {
    playing = false;
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
  }

  function handle(event: ReplayBarEvent): void {
    if (!timeline) return;
    if (event.type === "toggle") {
      if (playing) {
        stop();
        deps.announce("Replay paused.");
      } else {
        if (!engaged || pos >= span(timeline)) pos = 0;
        engaged = true;
        playing = true;
        arrivals.clear();
        last = performance.now();
        frame = window.requestAnimationFrame(tick);
        deps.announce(`Replaying the session at ${speed}×.`);
      }
    } else if (event.type === "seek") {
      engaged = true;
      pos = Math.max(0, Math.min(span(timeline), event.pos));
      arrivals.clear();
    } else if (event.type === "speed") {
      speed = event.speed;
      arrivals.clear();
    } else if (event.type === "open") {
      stop();
      engaged = true;
      pos = event.pos;
      arrivals.clear();
      update();
      deps.focusPath(event.path);
      return;
    } else if (event.type === "exit") {
      stop();
      engaged = false;
      deps.announce("Replay closed; the map shows the recap and live changes again.");
    }
    update();
  }

  function mount(next: SessionTimeline | null): void {
    timeline = next && next.events.length > 0 ? next : null;
    if (!timeline) return;
    pos = span(timeline);
    bar = createReplayBar(timeline, deps.host, deps.before, handle);
    update();
  }

  return {
    afterSnapshot() {
      if (bar) return;
      mount(deps.source.replay?.() ?? null);
    },
    show(next) {
      stop();
      engaged = false;
      arrivals.clear();
      signature = "";
      bar?.dispose();
      bar = null;
      if (deps.store.get().replayHighlights) deps.store.set({ replayHighlights: null });
      mount(next);
    },
  };
}
