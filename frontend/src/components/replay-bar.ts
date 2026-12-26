/**
 * The session replay bar under the map (`recap --open`): play and pause, speed (1×, 4×, 16×),
 * a scrubber over the session's touches drawn as marks (edits on the upper lane, reads and
 * searches on the lower one), the time and the touch at the playhead. Clicking a mark, or the
 * touch's label, opens its file. Props in, events out; the playback clock lives in
 * `app/replay.ts` and the rules in `core/replay.ts`.
 *
 * Keyboard: the scrubber is a slider; arrows step from touch to touch, Page Up and Page Down
 * move a tenth, Home and End go to either end, Enter opens the touch's file.
 */
import type { SessionTimeline } from "../../../backend/src/types.ts";
import { KIND_COLOR } from "../core/colors.ts";
import { capNote, clockTime, describeEvent, eventPath, eventsUpTo, nearestEvent, REPLAY_SPEEDS, span, stepTo, type ReplaySpeed } from "../core/replay.ts";

export interface ReplayBarProps {
  pos: number;
  playing: boolean;
  speed: ReplaySpeed;
  /** The map shows the replay (true) or the recap's marks and live pulses (false). */
  engaged: boolean;
}

export type ReplayBarEvent =
  | { type: "toggle" }
  | { type: "seek"; pos: number }
  | { type: "speed"; speed: ReplaySpeed }
  /** A mark (or the touch label) was chosen: go to its time and open its file. */
  | { type: "open"; path: string; pos: number }
  | { type: "exit" };

export interface ReplayBar {
  render(props: ReplayBarProps): void;
  dispose(): void;
}

/** Half the scrubber thumb's width: the track's marks line up with the thumb's center. */
const THUMB_HALF = 7;
const TRACK_HEIGHT = 24;

function button(className: string, text: string, label?: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.textContent = text;
  if (label) b.setAttribute("aria-label", label);
  return b;
}

export function createReplayBar(
  timeline: SessionTimeline,
  host: HTMLElement,
  before: Element | null,
  emit: (event: ReplayBarEvent) => void,
): ReplayBar {
  const length = span(timeline);
  const root = document.createElement("section");
  root.className = "replay";
  root.setAttribute("aria-label", "Session replay");
  root.dataset.testid = "replay";

  const label = document.createElement("span");
  label.className = "replay-label";
  label.textContent = timeline.source === "git" ? "Replay (git)" : "Replay";
  label.setAttribute("aria-hidden", "true");
  const play = button("replay-play", "▶", "Play the session replay");
  const speeds = document.createElement("div");
  speeds.className = "segmented replay-speed";
  speeds.setAttribute("role", "group");
  speeds.setAttribute("aria-label", "Replay speed");
  const speedButtons = REPLAY_SPEEDS.map((s) => {
    const b = button("", `${s}×`, `${s} times speed`);
    b.dataset.speed = String(s);
    b.addEventListener("click", () => emit({ type: "speed", speed: s }));
    speeds.append(b);
    return b;
  });

  const track = document.createElement("div");
  track.className = "replay-track";
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  const scrub = document.createElement("input");
  scrub.type = "range";
  scrub.className = "replay-scrub";
  scrub.min = "0";
  scrub.max = String(length);
  scrub.step = "any";
  scrub.setAttribute("aria-label", "Replay position");
  track.append(canvas, scrub);

  const time = document.createElement("span");
  time.className = "replay-time";
  const current = button("replay-current", "");
  current.title = "Open this file on the map";
  const exit = button("replay-exit", "Live map", "Leave the replay and show the live map");
  const note = document.createElement("p");
  note.className = "replay-note";
  note.textContent = capNote(timeline);
  note.hidden = note.textContent === "";

  const row = document.createElement("div");
  row.className = "replay-row";
  row.append(label, play, speeds, track, time, current, exit);
  root.append(row, note);
  host.insertBefore(root, before);

  let props: ReplayBarProps = { pos: length, playing: false, speed: 1, engaged: false };
  let drawnWidth = 0;
  let shownIndex = -2;

  const xOf = (t: number, width: number) => THUMB_HALF + (t / length) * Math.max(1, width - THUMB_HALF * 2);
  const posOf = (x: number, width: number) => Math.min(length, Math.max(0, ((x - THUMB_HALF) / Math.max(1, width - THUMB_HALF * 2)) * length));

  function draw(): void {
    const width = track.clientWidth;
    if (width < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== TRACK_HEIGHT * dpr) {
      canvas.width = Math.round(width * dpr);
      canvas.height = TRACK_HEIGHT * dpr;
    }
    drawnWidth = width;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, TRACK_HEIGHT);
    const style = getComputedStyle(root);
    ctx.fillStyle = style.getPropertyValue("--border").trim() || "#888";
    ctx.fillRect(THUMB_HALF, TRACK_HEIGHT / 2 - 0.5, width - THUMB_HALF * 2, 1);
    const risky = new Set(timeline.risky);
    const passed = props.engaged ? props.pos : length;
    for (const event of timeline.events) {
      const x = Math.round(xOf(event.t, width) - 1);
      ctx.globalAlpha = event.t <= passed ? 1 : 0.35;
      if (event.k === "edit") {
        ctx.fillStyle = event.p.some((p) => risky.has(p)) ? KIND_COLOR.issue : KIND_COLOR.changed;
        ctx.fillRect(x, 1, 2, 9);
      } else {
        ctx.fillStyle = KIND_COLOR.reading;
        ctx.globalAlpha *= event.k === "search" ? 0.7 : 1;
        ctx.fillRect(x, 13, 2, event.k === "search" ? 5 : 8);
      }
    }
    ctx.globalAlpha = 1;
  }

  function currentIndex(): number {
    return eventsUpTo(timeline, props.engaged ? props.pos : length) - 1;
  }

  function render(next: ReplayBarProps): void {
    props = next;
    root.dataset.playing = String(next.playing);
    root.dataset.engaged = String(next.engaged);
    play.textContent = next.playing ? "❚❚" : "▶";
    play.setAttribute("aria-label", next.playing ? "Pause the session replay" : "Play the session replay");
    for (const b of speedButtons) b.setAttribute("aria-pressed", String(Number(b.dataset.speed) === next.speed));
    // Leaving the replay hides its "Live map" button; when that button had focus, hand it to Play
    // instead of dropping it on <body> as the control disappears.
    const exitHadFocus = document.activeElement === exit;
    exit.hidden = !next.engaged;
    if (exitHadFocus && exit.hidden) play.focus();
    const pos = next.engaged ? next.pos : length;
    scrub.value = String(pos);
    time.textContent = clockTime(timeline.start + pos);
    const index = currentIndex();
    if (index !== shownIndex) {
      shownIndex = index;
      const event = timeline.events[index];
      current.textContent = event ? describeEvent(timeline, event) : "Start of the session";
      current.disabled = !event || eventPath(timeline, event) === null;
    }
    scrub.setAttribute("aria-valuetext", `${time.textContent}, touch ${index + 1} of ${timeline.events.length}: ${current.textContent}`);
    draw();
  }

  function openIndex(index: number): void {
    const event = timeline.events[index];
    const path = event ? eventPath(timeline, event) : null;
    if (event && path) emit({ type: "open", path, pos: event.t });
  }

  play.addEventListener("click", () => emit({ type: "toggle" }));
  exit.addEventListener("click", () => emit({ type: "exit" }));
  current.addEventListener("click", () => openIndex(currentIndex()));
  scrub.addEventListener("input", () => emit({ type: "seek", pos: Number(scrub.value) }));

  // A click (not a drag) on or next to a mark opens that touch's file. Where it landed is read on
  // the way down, against the track as it was drawn then.
  let down: { x: number; pos: number; tolerance: number } | null = null;
  scrub.addEventListener("pointerdown", (event) => {
    const box = scrub.getBoundingClientRect();
    const width = box.width;
    const reach = event.pointerType === "mouse" ? 6 : 12;
    down = { x: event.clientX, pos: posOf(event.clientX - box.left, width), tolerance: (reach / Math.max(1, width - THUMB_HALF * 2)) * length };
  });
  scrub.addEventListener("pointerup", (event) => {
    const start = down;
    down = null;
    if (!start || Math.abs(event.clientX - start.x) > 4) return;
    const index = nearestEvent(timeline, start.pos, start.tolerance);
    if (index >= 0) openIndex(index);
  });

  scrub.addEventListener("keydown", (event) => {
    const pos = props.engaged ? props.pos : length;
    let target: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") target = stepTo(timeline, pos, 1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") target = stepTo(timeline, pos, -1);
    else if (event.key === "PageUp") target = Math.min(length, pos + length / 10);
    else if (event.key === "PageDown") target = Math.max(0, pos - length / 10);
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = length;
    else if (event.key === "Enter") {
      event.preventDefault();
      openIndex(currentIndex());
      return;
    }
    if (target === null) return;
    event.preventDefault();
    // The map's own arrow keys must not also move.
    event.stopPropagation();
    emit({ type: "seek", pos: target });
  });

  render(props);
  const resized = new ResizeObserver(() => {
    if (track.clientWidth !== drawnWidth) draw();
  });
  resized.observe(track);

  return {
    render,
    dispose() {
      resized.disconnect();
      root.remove();
    },
  };
}
