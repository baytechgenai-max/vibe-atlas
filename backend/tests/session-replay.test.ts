/**
 * Session replay: the timeline the backend builds from a transcript or from git
 * (`backend/src/session-timeline.ts`), how it travels to the tab (once, with the first map read),
 * and the pure playback model the bar and the map use (`frontend/src/core/replay.ts`): ordering,
 * caps, privacy (paths, times and counts only), the playhead and the marks at a position.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseClaudeTranscript, type ParsedSession, type Touch } from "../src/session-recap.ts";
import { caseMapper, evenly, gitTimeline, MAX_EVENT_PATHS, parseCommitLog, replayLine, sessionTimeline, TIMELINE_MAX_EVENTS } from "../src/session-timeline.ts";
import { startCompanion } from "../src/companion.ts";
import { AtlasStore } from "../src/store.ts";
import type { SessionTimeline } from "../src/types.ts";
import {
  advance,
  BASE_PLAY_MS,
  capNote,
  describeEvent,
  eventPath,
  eventsUpTo,
  GAP_HOLD_MS,
  GAP_LEAD_MS,
  GAP_SKIP_MS,
  marksSignature,
  MAX_TRAIL,
  nearestEvent,
  replayMarks,
  replayRate,
  span,
  stepTo,
  TRAIL_MS,
  trailLife,
} from "../../frontend/src/core/replay.ts";
import { HttpSource } from "../../frontend/src/source/http.ts";
import { removeTempDir } from "./support/tmp.ts";

const ROOT = path.join(path.sep, "work", "app");
const T0 = Date.parse("2026-12-17T09:00:00.000Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-replay-")));
afterAll(() => removeTempDir(tmp));

function call(id: string, name: string, input: object, when: string, result?: { error?: boolean; toolUseResult?: unknown }): string[] {
  const base = { cwd: ROOT, sessionId: "s1", timestamp: when };
  const use = JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "SECRET-THINKING" }, { type: "tool_use", id, name, input }] } });
  if (!result) return [use];
  return [
    use,
    JSON.stringify({
      ...base,
      type: "user",
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "FILE-BODY-IN-RESULT", ...(result.error ? { is_error: true } : {}) }] },
      toolUseResult: result.toolUseResult,
    }),
  ];
}
const patch = (plus: number, minus: number) => [{ lines: [...Array(plus).fill("+PATCH-LINE"), ...Array(minus).fill("-OLD-LINE")] }];

const MAIN = [
  JSON.stringify({ type: "user", cwd: ROOT, sessionId: "s1", timestamp: at(0), message: { role: "user", content: "PROMPT-TEXT please add a flag" } }),
  ...call("r1", "Read", { file_path: `${ROOT}/src/cli.ts` }, at(1), { toolUseResult: { type: "text", file: { content: "FILE-BODY" } } }),
  ...call("g1", "Grep", { pattern: "GREP-PATTERN", path: "src" }, at(2), { toolUseResult: { filenames: ["src/cli.ts", "src/index.ts"] } }),
  ...call("g2", "Grep", { pattern: "WHOLE" }, at(2.5), { toolUseResult: { filenames: [] } }),
  ...call("e1", "Edit", { file_path: `${ROOT}/src/cli.ts`, old_string: "OLD-STRING", new_string: "NEW-STRING" }, at(3), { toolUseResult: { structuredPatch: patch(3, 1) } }),
  ...call("w1", "Write", { file_path: "tests/flag.test.ts", content: "WRITE-CONTENT\n" }, at(5), { toolUseResult: { type: "create", structuredPatch: [], content: "a\nb\n" } }),
  ...call("e2", "Edit", { file_path: `${ROOT}/package.json`, old_string: "1", new_string: "2" }, at(6), { toolUseResult: { structuredPatch: patch(1, 1) } }),
  ...call("e3", "Edit", { file_path: "/home/me/.zshrc", old_string: "1", new_string: "2" }, at(7), { toolUseResult: { structuredPatch: patch(1, 0) } }),
  ...call("e4", "Edit", { file_path: `${ROOT}/src/gone.ts`, old_string: "x", new_string: "y" }, at(8), { error: true }),
  ...call("b1", "Bash", { command: "curl -H 'Authorization: Bearer BASH-TOKEN-123456789' https://x" }, at(9), { toolUseResult: { stdout: "" } }),
  ...call("r2", "Read", { file_path: "/etc/hosts" }, at(10), { toolUseResult: { type: "text" } }),
].join("\n");
/** A sub-agent's transcript: parsed after the main one, with touches in between its times. */
const SUB = [
  ...call("s1", "Read", { file_path: `${ROOT}/docs/guide.md` }, at(4), { toolUseResult: { type: "text" } }),
  ...call("s2", "Edit", { file_path: `${ROOT}/src/index.ts` }, at(5), { toolUseResult: { structuredPatch: patch(2, 0) } }),
].join("\n");

function session(): ParsedSession {
  const parsed = parseClaudeTranscript(MAIN, ROOT);
  parseClaudeTranscript(SUB, ROOT, parsed);
  return parsed;
}

describe("sessionTimeline (Claude Code transcript)", () => {
  const timeline = sessionTimeline(session(), [ROOT])!;
  const names = (e: SessionTimeline["events"][number]) => e.p.map((i) => timeline.paths[i]);

  test("events in time order; a sub-agent's touches fall in between; equal times keep the transcript's order", () => {
    const minute = (e: SessionTimeline["events"][number]) => (timeline.start + e.t - T0) / 60_000;
    expect(timeline.events.map((e) => [minute(e), e.k, names(e).join(",")])).toEqual([
      [1, "read", "src/cli.ts"],
      [2, "search", "src/cli.ts,src/index.ts"],
      [2.5, "search", ""],
      [3, "edit", "src/cli.ts"],
      [4, "read", "docs/guide.md"],
      [5, "edit", "tests/flag.test.ts"],
      [5, "edit", "src/index.ts"],
      [6, "edit", "package.json"],
    ]);
    // From the first to the last tool call (the prompt line carries no tool call).
    expect(timeline.start).toBe(T0 + 60_000);
    expect(timeline.end).toBe(T0 + 10 * 60_000);
  });

  test("edits carry lines and the created flag; failed edits, shell commands and outside paths are left out", () => {
    const edits = timeline.events.filter((e) => e.k === "edit");
    expect(edits.map((e) => [names(e)[0], e.add ?? 0, e.del ?? 0, e.new ?? false])).toEqual([
      ["src/cli.ts", 3, 1, false],
      ["tests/flag.test.ts", 2, 0, true],
      ["src/index.ts", 2, 0, false],
      ["package.json", 1, 1, false],
    ]);
    expect(timeline.paths).not.toContain("src/gone.ts");
    expect(timeline.outside).toBe(2); // the .zshrc edit and the /etc/hosts read
  });

  test("counts per kind and the files worth a look (package.json: dependencies)", () => {
    expect(timeline.counts).toEqual({ edit: { shown: 4, total: 4 }, read: { shown: 2, total: 2 }, search: { shown: 2, total: 2 } });
    expect(timeline.risky.map((i) => timeline.paths[i])).toEqual(["package.json"]);
    expect(timeline.cap).toBeUndefined();
  });

  test("privacy: paths, times and counts only; nothing outside the folder, no prompt, command, pattern or content", () => {
    const json = JSON.stringify(timeline);
    for (const secret of ["PROMPT-TEXT", "SECRET-THINKING", "FILE-BODY", "GREP-PATTERN", "OLD-STRING", "NEW-STRING", "WRITE-CONTENT", "PATCH-LINE", "OLD-LINE", "BASH-TOKEN", "curl", "zshrc", "/etc/hosts", "/home/me", ROOT]) {
      expect(json).not.toContain(secret);
    }
    const keys = new Set(timeline.events.flatMap((e) => Object.keys(e)));
    for (const key of keys) expect(["t", "k", "p", "add", "del", "new", "more", "uncommitted"]).toContain(key);
  });

  test("a session with nothing timed inside the folder has no timeline", () => {
    const empty: ParsedSession = { id: "x", toolCalls: 1, subagents: 0, touches: [{ tool: "Edit", kind: "edit", paths: ["/elsewhere/a.ts"], at: T0 }] };
    expect(sessionTimeline(empty, [ROOT])).toBeNull();
  });

  test("paths take the scan's spelling when only the case differs", () => {
    const touch: Touch = { tool: "Edit", kind: "edit", paths: [path.join(ROOT, "SRC", "App.ts")], at: T0 };
    const t = sessionTimeline({ id: "x", toolCalls: 1, subagents: 0, touches: [touch] }, [ROOT], { canonical: caseMapper(["src/App.ts", "src/b.ts"]) })!;
    expect(t.paths).toEqual(["src/App.ts"]);
    expect(caseMapper(["a/X.ts", "a/x.ts"])("A/x.TS")).toBe("A/x.TS"); // ambiguous: left alone
  });
});

describe("caps", () => {
  const many = (reads: number, edits: number): ParsedSession => {
    const touches: Touch[] = [];
    for (let i = 0; i < reads; i++) touches.push({ tool: "Read", kind: "read", paths: [path.join(ROOT, `r/${i}.ts`)], at: T0 + i * 1000 });
    for (let i = 0; i < edits; i++) touches.push({ tool: "Edit", kind: "edit", paths: [path.join(ROOT, `e/${i}.ts`)], at: T0 + i * 7000 + 500 });
    return { id: "big", toolCalls: touches.length, subagents: 0, touches };
  };

  test("over the cap: every edit, then reads spread evenly over the session (first and last kept), still in time order", () => {
    const t = sessionTimeline(many(2000, 30), [ROOT], { max: 100 })!;
    expect(t.events.length).toBe(100);
    expect(t.cap).toBe(100);
    expect(t.counts.edit).toEqual({ shown: 30, total: 30 });
    expect(t.counts.read).toEqual({ shown: 70, total: 2000 });
    const reads = t.events.filter((e) => e.k === "read").map((e) => t.paths[e.p[0]!]);
    expect(reads[0]).toBe("r/0.ts");
    expect(reads.at(-1)).toBe("r/1999.ts");
    expect(t.events.every((e, i) => i === 0 || t.events[i - 1]!.t <= e.t)).toBe(true);
    // Only paths the kept events name travel.
    expect(t.paths.length).toBe(100);
    expect(capNote(t)).toBe("Showing 100 of 2,030 touches: every edit, reads and searches sampled (70 of 2,000).");
  });

  test("more edits than the cap: edits spread evenly, no reads", () => {
    const t = sessionTimeline(many(50, 300), [ROOT], { max: 40 })!;
    expect(t.counts.edit).toEqual({ shown: 40, total: 300 });
    expect(t.counts.read.shown).toBe(0);
    expect(capNote(t)).toStartWith("Showing 40 of 350 touches: 40 of 300 edits, reads and searches sampled (0 of 50).");
  });

  test("the default cap keeps a real-size session (4,098 calls) small on the wire", () => {
    const t = sessionTimeline(many(4000, 98), [ROOT])!;
    expect(t.events.length).toBe(TIMELINE_MAX_EVENTS);
    expect(JSON.stringify(t).length).toBeLessThan(90_000);
  });

  test("evenly keeps order and both ends", () => {
    expect(evenly([1, 2, 3, 4, 5, 6, 7, 8, 9], 3)).toEqual([1, 5, 9]);
    expect(evenly([1, 2], 5)).toEqual([1, 2]);
    expect(evenly([1, 2, 3], 1)).toEqual([3]);
  });
});

describe("gitTimeline (recap --git)", () => {
  test("parseCommitLog: commits by time with their files", () => {
    const log = "\x1e1765962000\n\n3\t1\tsrc/a.ts\n-\t-\tlogo.png\n\x1e1765958400\n\n1\t0\tREADME.md\n";
    expect(parseCommitLog(log)).toEqual([
      { at: 1765958400000, files: [{ path: "README.md", added: 1, removed: 0 }] },
      { at: 1765962000000, files: [{ path: "src/a.ts", added: 3, removed: 1 }, { path: "logo.png", added: 0, removed: 0 }] },
    ]);
  });

  test("without --since there are no times: no timeline, and the reason says what to add", async () => {
    const result = await gitTimeline(async () => "");
    expect(result.timeline).toBeNull();
    expect(result.reason).toContain("--since");
    expect(replayLine(result.timeline, result.reason)).toStartWith("No replay timeline: git keeps no time for each edit");
  });

  test("a huge commit carries at most MAX_EVENT_PATHS paths and says how many more", async () => {
    const numstat = Array.from({ length: 100 }, (_, i) => `1\t0\tf${i}.ts`).join("\n");
    const run = async (args: string[]) => (args[0] === "rev-parse" ? "abc\n" : args[0] === "log" ? `\x1e${T0 / 1000 + 60}\n\n${numstat}\n` : "");
    const { timeline } = await gitTimeline(run, { since: T0, now: T0 + 3_600_000 });
    expect(timeline!.events.length).toBe(1); // nothing uncommitted: no last mark
    expect(timeline!.events[0]!.p.length).toBe(MAX_EVENT_PATHS);
    expect(timeline!.events[0]!.more).toBe(100 - MAX_EVENT_PATHS);
    expect(timeline!.events[0]!.add).toBe(100);
  });

  test("a real repository: one mark per commit since then at its commit time, the uncommitted work last", async () => {
    const repo = path.join(tmp, "git-repo");
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    const git = (env: Record<string, string>, ...args: string[]) =>
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, ...env } });
    const when = (iso: string) => ({ GIT_COMMITTER_DATE: iso, GIT_AUTHOR_DATE: iso });
    git({}, "init", "-q", "-b", "main");
    fs.writeFileSync(path.join(repo, "src/a.ts"), "a\n");
    git({}, "add", "-A");
    git(when("2026-01-01T00:00:00Z"), "commit", "-q", "-m", "old");
    fs.writeFileSync(path.join(repo, "src/a.ts"), "a\nb\n");
    fs.writeFileSync(path.join(repo, "package.json"), "{}\n");
    git({}, "add", "-A");
    git(when("2026-12-17T09:10:00Z"), "commit", "-q", "-m", "agent 1");
    fs.writeFileSync(path.join(repo, "src/b.ts"), "x\n");
    git({}, "add", "-A");
    git(when("2026-12-17T09:20:00Z"), "commit", "-q", "-m", "agent 2");
    fs.writeFileSync(path.join(repo, "src/a.ts"), "a\nb\nc\n");
    fs.writeFileSync(path.join(repo, "notes.md"), "n\n");
    const run = (args: string[]) => Promise.resolve(execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }));
    const now = Date.parse("2026-12-17T09:30:00Z");
    const { timeline } = await gitTimeline(run, { since: Date.parse("2026-12-17T09:00:00Z"), now });
    const t = timeline!;
    expect(t.source).toBe("git");
    expect(t.events.map((e) => [new Date(t.start + e.t).toISOString(), e.p.map((i) => t.paths[i]).sort().join(","), e.uncommitted ?? false])).toEqual([
      ["2026-12-17T09:10:00.000Z", "package.json,src/a.ts", false],
      ["2026-12-17T09:20:00.000Z", "src/b.ts", false],
      ["2026-12-17T09:30:00.000Z", "notes.md,src/a.ts", true],
    ]);
    expect(t.risky.map((i) => t.paths[i])).toEqual(["package.json"]);
    expect(describeEvent(t, t.events[0]!)).toMatch(/^Commit: (package\.json|src\/a\.ts) and 1 more \(2 files \+\d+ −\d+\)$/);
    expect(describeEvent(t, t.events[2]!)).toMatch(/^Uncommitted: /);
    expect(capNote(t)).toContain("From git: one mark per commit");
    expect(replayLine(t)).toContain("the last is the uncommitted work");
    const none = await gitTimeline(run, { since: now, now });
    expect(none.timeline).toBeNull();
    expect(none.reason).toContain("no commits since then");
  }, 60_000);
});

/** A small hand-made timeline: a 10-minute session. */
function sample(): SessionTimeline {
  const m = 60_000;
  return {
    version: 1,
    source: "claude-code",
    start: T0,
    end: T0 + 10 * m,
    paths: ["src/a.ts", "src/b.ts", "package.json", "docs/x.md"],
    risky: [2],
    events: [
      { t: 1 * m, k: "read", p: [3] },
      { t: 2 * m, k: "edit", p: [0], add: 3, del: 1 },
      { t: 2 * m + 500, k: "search", p: [0, 1] },
      { t: 3 * m, k: "edit", p: [2], add: 1 },
      { t: 9 * m, k: "edit", p: [0], add: 1, new: true },
    ],
    counts: { edit: { shown: 3, total: 3 }, read: { shown: 1, total: 1 }, search: { shown: 1, total: 1 } },
    outside: 0,
  };
}

describe("playback model", () => {
  const tl = sample();

  test("1x plays a session in at most a minute (a shorter one in real time); 4x and 16x are faster", () => {
    expect(replayRate(tl, 1)).toBe((10 * 60_000) / BASE_PLAY_MS);
    expect(replayRate(tl, 16)).toBe(16 * replayRate(tl, 1));
    expect(replayRate({ ...tl, end: T0 + 20_000 }, 1)).toBe(1);
  });

  test("position lookups: events up to a time, steps to the next and previous touch, nearest mark", () => {
    expect(eventsUpTo(tl, 0)).toBe(0);
    expect(eventsUpTo(tl, 2 * 60_000)).toBe(2);
    expect(eventsUpTo(tl, span(tl))).toBe(5);
    expect(stepTo(tl, 2 * 60_000, 1)).toBe(2 * 60_000 + 500);
    expect(stepTo(tl, 2 * 60_000, -1)).toBe(60_000);
    expect(stepTo(tl, 30_000, -1)).toBe(0);
    expect(stepTo(tl, 9 * 60_000, 1)).toBe(span(tl));
    expect(nearestEvent(tl, 3 * 60_000 + 2000, 5000)).toBe(3);
    expect(nearestEvent(tl, 5 * 60_000, 5000)).toBe(-1);
  });

  test("advance: moves by dt × rate, skips a long empty stretch to just before the next touch, stops at the end", () => {
    const rate = replayRate(tl, 1); // 10 session ms per screen ms
    // The search at 2:00.5 is 20 ms (on screen) ahead: no skip.
    expect(advance(tl, 2 * 60_000, 30, rate)).toEqual({ pos: 2 * 60_000 + 300, ended: false });
    // 3 min → 9 min is 36 s on screen at 1×: skipped to GAP_LEAD_MS before it, but only once the
    // 3:00 edit has had GAP_HOLD_MS on screen.
    expect(advance(tl, 3 * 60_000, 16, rate).pos).toBe(3 * 60_000 + 160);
    const skipped = advance(tl, 3 * 60_000 + GAP_HOLD_MS * rate, 16, rate);
    expect(skipped.pos).toBe(9 * 60_000 - GAP_LEAD_MS * rate);
    expect((9 * 60_000 - (3 * 60_000 + 160)) / rate).toBeGreaterThan(GAP_SKIP_MS);
    expect(advance(tl, span(tl) - 10, 100, rate)).toEqual({ pos: span(tl), ended: true });
  });

  test("paused: every file edited so far is settled (Done, Issue when flagged); the latest touch holds as active", () => {
    const marks = replayMarks(tl, 3 * 60_000 + 10_000, { playing: false, rate: 10, now: T0 + 999_999_999, arrivals: new Map() });
    const by = Object.fromEntries(marks.map((h) => [h.path, h.kind]));
    // At 3:10 the trail (6 s on screen at rate 10 = 60 s of session) holds only the package.json
    // edit; src/a.ts (edited at 2:00) is settled.
    expect(by).toEqual({ "src/a.ts": "done", "package.json": "editing" });
    const later = replayMarks(tl, 5 * 60_000, { playing: false, rate: 10, now: 0, arrivals: new Map() });
    expect(Object.fromEntries(later.map((h) => [h.path, h.kind]))).toEqual({ "src/a.ts": "done", "package.json": "editing" });
    // Nothing yet: only the first read, held.
    expect(replayMarks(tl, 61_000, { playing: false, rate: 10, now: 0, arrivals: new Map() }).map((h) => [h.path, h.kind])).toEqual([["docs/x.md", "reading"]]);
    expect(replayMarks(tl, 0, { playing: false, rate: 10, now: 0, arrivals: new Map() })).toEqual([]);
    expect(replayMarks(tl, span(tl), { playing: false, rate: 10, now: 0, arrivals: new Map() }).find((h) => h.path === "package.json")!.kind).toBe("issue");
  });

  test("paused at the end of a fast replay: only the last touch is lit, every other edit settled", () => {
    const marks = replayMarks(tl, span(tl), { playing: false, rate: replayRate(tl, 16), now: 0, arrivals: new Map() });
    expect(Object.fromEntries(marks.map((h) => [h.path, h.kind]))).toEqual({ "package.json": "issue", "src/a.ts": "editing" });
  });

  test("a touch stays lit for a whole pulse at 1×, shorter when faster", () => {
    expect(trailLife(1)).toBe(TRAIL_MS);
    expect(trailLife(4)).toBe(TRAIL_MS / 2);
    expect(trailLife(16)).toBe(TRAIL_MS / 4);
    const arrivals = new Map<number, number>();
    const at16 = (now: number) => replayMarks(tl, 3 * 60_000 + 160, { playing: true, rate: replayRate(tl, 16), life: trailLife(16), now, arrivals });
    expect(at16(0).find((h) => h.path === "package.json")?.kind).toBe("changed");
    expect(at16(trailLife(16)).find((h) => h.path === "package.json")?.kind).toBe("issue");
  });

  test("playing: recent touches arrive as live pulses (edits Changed, reads and searches live Reading) aged on the wall clock", () => {
    const arrivals = new Map<number, number>();
    const now = 1_000_000;
    const pos = 2 * 60_000 + 500 + 10_000; // 10 s of session after the search = 1 s on screen at rate 10
    const marks = replayMarks(tl, pos, { playing: true, rate: 10, now, arrivals });
    const a = marks.find((h) => h.path === "src/a.ts")!;
    const b = marks.find((h) => h.path === "src/b.ts")!;
    // The search came after the edit of src/a.ts, so its reading pulse wins there.
    expect([a.kind, a.live, a.at]).toEqual(["reading", true, now - 1000]);
    expect([b.kind, b.live]).toEqual(["reading", true]);
    expect(arrivals.size).toBe(2); // the 2:00 edit (1.05 s on screen ago) and the search; the 1:00 read is gone
    // A fade later (TRAIL_MS on the wall clock), the arrivals have expired even though the playhead barely moved.
    const after = replayMarks(tl, pos + 10, { playing: true, rate: 10, now: now + TRAIL_MS, arrivals });
    expect(after.map((h) => [h.path, h.kind])).toEqual([["src/a.ts", "done"]]);
    expect(arrivals.size).toBe(0);
  });

  test("an edit arriving while playing is Changed with the wall-clock time it arrived", () => {
    const marks = replayMarks(tl, 3 * 60_000 + 20, { playing: true, rate: 10, now: 5_000, arrivals: new Map() });
    const pkg = marks.find((h) => h.path === "package.json")!;
    expect(pkg.kind).toBe("changed");
    expect(pkg.at).toBe(5_000 - 2);
    expect(pkg.note).toMatch(/^Edited at \d\d:\d\d:\d\d \+1 −0$/);
  });

  test("at most MAX_TRAIL files light up at once", () => {
    const events = Array.from({ length: 60 }, (_, i) => ({ t: i * 10, k: "read" as const, p: [i] }));
    const big: SessionTimeline = { ...tl, paths: events.map((_, i) => `f${i}.ts`), events, risky: [] };
    const lit = replayMarks(big, 600, { playing: true, rate: 1, now: 0, arrivals: new Map() });
    expect(lit.length).toBe(MAX_TRAIL);
    expect(lit.at(-1)!.path).toBe("f59.ts");
  });

  test("marks say paths, times and counts only; the signature changes only when what is drawn changes", () => {
    const marks = replayMarks(tl, span(tl), { playing: false, rate: 10, now: 0, arrivals: new Map() });
    for (const h of marks) expect(h.note).toMatch(/^(Edited|Created|Read|Found by a search)( \d+×)?(,| at) (last at )?\d\d:\d\d:\d\d( \+\d+ −\d+)?(\. Worth a look)?$/);
    const sig = marksSignature(marks);
    expect(marksSignature(replayMarks(tl, span(tl) - 1, { playing: false, rate: 10, now: 50, arrivals: new Map() }))).toBe(sig);
    expect(describeEvent(tl, tl.events[2]!)).toBe("Searched src/a.ts and 1 more");
    expect(describeEvent(tl, tl.events[4]!)).toBe("Created src/a.ts +1 −0");
    expect(eventPath(tl, { t: 0, k: "search", p: [] })).toBeNull();
    expect(capNote(tl)).toBe("");
  });
});

describe("the timeline travels with the first map read", () => {
  test("/api/atlas carries it once (not on a rescan); HttpSource hands it to the app without another request", async () => {
    const repo = path.join(tmp, "served");
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, "a.ts"), "export const a = 1;\n");
    const store = await AtlasStore.create(repo);
    const timeline = { ...sample(), paths: ["a.ts", "a.ts", "a.ts", "a.ts"] };
    store.setReplay(timeline);
    expect(store.replay(path.join(repo, "sub"))).toBeNull();
    const companion = await startCompanion({ store, loadUi: async () => "<!DOCTYPE html>", port: 0 });
    const realFetch = globalThis.fetch;
    const requests: string[] = [];
    const base = `http://127.0.0.1:${companion.port}`;
    globalThis.fetch = ((input: string, init?: RequestInit) => {
      requests.push(String(input).split("?")[0]!);
      return realFetch(new URL(input, base), init);
    }) as typeof fetch;
    try {
      const token = new URL(companion.url()).searchParams.get("t")!;
      const first = (await (await realFetch(`${base}/api/atlas?t=${token}`)).json()) as { replay?: SessionTimeline };
      expect(first.replay?.events.length).toBe(5);
      const rescan = (await (await realFetch(`${base}/api/atlas?t=${token}&rescan=1`)).json()) as { replay?: SessionTimeline };
      expect(rescan.replay).toBeUndefined();
      const source = new HttpSource(new URL(companion.url()).search);
      let maps = 0;
      await source.start(() => maps++, (message) => { throw new Error(message); });
      expect(maps).toBe(1);
      expect(source.replay()?.events.length).toBe(5);
      expect(requests).toEqual(["/api/atlas"]);
      source.replay();
      expect(requests).toEqual(["/api/atlas"]);
    } finally {
      globalThis.fetch = realFetch;
      await companion.close();
    }
  });

  test("a map without a recap has no timeline", async () => {
    const repo = path.join(tmp, "plain");
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, "a.ts"), "a\n");
    const store = await AtlasStore.create(repo);
    const companion = await startCompanion({ store, loadUi: async () => "<!DOCTYPE html>", port: 0 });
    try {
      const token = new URL(companion.url()).searchParams.get("t")!;
      const body = (await (await fetch(`http://127.0.0.1:${companion.port}/api/atlas?t=${token}`)).json()) as Record<string, unknown>;
      expect(Object.keys(body)).toEqual(["snapshot"]);
    } finally {
      await companion.close();
    }
  });
});
