/**
 * The replay timeline: a session's touches in time order, for the scrubber under the map
 * (`recap --open`). The recap says *what* a session touched; the timeline says *when*, so the
 * map can replay it.
 *
 * From a Claude Code transcript every successful edit, read and search inside the folder is an
 * event at the time of its tool result. From git (`recap --git --since`) there is no time per
 * edit, only per commit: each commit is one mark at its commit time, and the uncommitted work one
 * mark at the end. Without `--since` git has no times at all, so there is no timeline.
 *
 * Privacy, as for the recap: paths relative to the folder, times and line counts. Never a shell
 * command, a prompt, a search pattern or a line of a file; paths outside the folder are only
 * counted. Size: at most {@link TIMELINE_MAX_EVENTS} events (every edit first, then reads and
 * searches sampled evenly in time), at most {@link MAX_EVENT_PATHS} paths per event.
 */
import type { SessionTimeline, TimelineEvent, TimelineKind } from "./types.ts";
import { commitsMadeIn, logEach } from "./session-commits.ts";
import { inside, parseNumstat, riskOf, type ParsedSession } from "./session-recap.ts";

/** Most events a timeline carries; about 60 KB of JSON at this size. */
export const TIMELINE_MAX_EVENTS = 1500;
/** Most paths one event carries (a search lists at most 16; a commit can touch thousands). */
export const MAX_EVENT_PATHS = 64;

interface Options {
  /** Most events kept (default {@link TIMELINE_MAX_EVENTS}). */
  max?: number;
  /** Maps a relative path to the scan's spelling (letter case), as the recap's marks do. */
  canonical?: (rel: string) => string;
}

/** `count` items of `items`, spread evenly over it (first and last included), in order. */
export function evenly<T>(items: readonly T[], count: number): T[] {
  if (count >= items.length) return [...items];
  if (count <= 0) return [];
  if (count === 1) return [items[items.length - 1]!];
  const out: T[] = [];
  for (let i = 0; i < count; i++) out.push(items[Math.round((i * (items.length - 1)) / (count - 1))]!);
  return out;
}

/** Collects paths into a table, each once. */
function pathTable(canonical: (rel: string) => string = (rel) => rel) {
  const paths: string[] = [];
  const index = new Map<string, number>();
  return {
    paths,
    add(rel: string): number {
      const key = canonical(rel);
      let i = index.get(key);
      if (i === undefined) {
        i = paths.push(key) - 1;
        index.set(key, i);
      }
      return i;
    },
  };
}

interface Draft {
  at: number;
  /** Order in the transcript, so equal times keep it. */
  seq: number;
  event: Omit<TimelineEvent, "t">;
}

/**
 * Keeps at most `max` events: every edit when they fit (else edits spread evenly), then reads
 * and searches spread evenly over the session in what is left. Returns them in time order.
 */
function capEvents(drafts: Draft[], max: number): { kept: Draft[]; capped: boolean } {
  const byTime = (a: Draft, b: Draft) => a.at - b.at || a.seq - b.seq;
  const sorted = [...drafts].sort(byTime);
  if (sorted.length <= max) return { kept: sorted, capped: false };
  const edits = sorted.filter((d) => d.event.k === "edit");
  const others = sorted.filter((d) => d.event.k !== "edit");
  const kept = edits.length >= max ? evenly(edits, max) : [...edits, ...evenly(others, max - edits.length)];
  return { kept: kept.sort(byTime), capped: true };
}

function finish(
  source: SessionTimeline["source"],
  drafts: Draft[],
  table: { paths: string[] },
  bounds: { start: number; end: number },
  outside: number,
  max: number,
): SessionTimeline | null {
  if (drafts.length === 0) return null;
  const { kept, capped } = capEvents(drafts, max);
  const counts: SessionTimeline["counts"] = { edit: { shown: 0, total: 0 }, read: { shown: 0, total: 0 }, search: { shown: 0, total: 0 } };
  for (const d of drafts) counts[d.event.k].total++;
  for (const d of kept) counts[d.event.k].shown++;
  const start = Math.min(bounds.start, kept[0]!.at);
  const end = Math.max(bounds.end, kept[kept.length - 1]!.at, start + 1);
  // Only the paths the kept events point at travel; renumber them.
  const used = pathTable();
  const events: TimelineEvent[] = kept.map((d) => ({ t: d.at - start, ...d.event, p: d.event.p.map((i) => used.add(table.paths[i]!)) }));
  const edited = new Set<number>();
  for (const e of events) if (e.k === "edit") for (const i of e.p) edited.add(i);
  const risky = [...edited].filter((i) => riskOf(used.paths[i]!) !== undefined).sort((a, b) => a - b);
  return {
    version: 1,
    source,
    start,
    end,
    paths: used.paths,
    risky,
    events,
    counts,
    outside,
    ...(capped ? { cap: max } : {}),
  };
}

/**
 * The timeline of a Claude Code session (`loadClaudeSession`) for the folder `roots` (as given and
 * its real path). Null when nothing inside the folder has a time.
 */
export function sessionTimeline(session: ParsedSession, roots: readonly string[], options: Options = {}): SessionTimeline | null {
  const table = pathTable(options.canonical);
  const drafts: Draft[] = [];
  let outside = 0;
  let seq = 0;
  for (const touch of session.touches) {
    // Shell commands are not attributed to files (see the recap); failed calls changed nothing.
    if (touch.kind === "run" || touch.failed || touch.at === undefined) continue;
    const rels = touch.paths.map((file) => inside(file, roots));
    const within = rels.filter((rel): rel is string => rel !== undefined);
    if (within.length === 0) {
      outside++;
      continue;
    }
    // A search of the whole folder names the folder: a mark on the timeline, nothing to light.
    const named = within.filter((rel) => rel !== ".");
    const event: Omit<TimelineEvent, "t"> = { k: touch.kind as TimelineKind, p: named.slice(0, MAX_EVENT_PATHS).map((rel) => table.add(rel)) };
    if (named.length > MAX_EVENT_PATHS) event.more = named.length - MAX_EVENT_PATHS;
    if (touch.kind === "edit") {
      if (touch.added) event.add = touch.added;
      if (touch.removed) event.del = touch.removed;
      if (touch.created) event.new = true;
    }
    drafts.push({ at: touch.at, seq: seq++, event });
  }
  const first = drafts.reduce((m, d) => Math.min(m, d.at), Infinity);
  const last = drafts.reduce((m, d) => Math.max(m, d.at), -Infinity);
  return finish("claude-code", drafts, table, { start: session.start ?? first, end: session.end ?? last }, outside, options.max ?? TIMELINE_MAX_EVENTS);
}

type GitRunner = (args: string[]) => Promise<string>;

/** `git log --format=%x1e%ct --numstat` output → commits (Unix ms) with their files. */
export function parseCommitLog(text: string): { at: number; files: { path: string; added: number; removed: number }[] }[] {
  const commits: { at: number; files: { path: string; added: number; removed: number }[] }[] = [];
  for (const chunk of text.split("\x1e")) {
    const newline = chunk.indexOf("\n");
    const head = (newline < 0 ? chunk : chunk.slice(0, newline)).trim();
    if (!/^\d+$/.test(head)) continue;
    commits.push({ at: Number(head) * 1000, files: parseNumstat(newline < 0 ? "" : chunk.slice(newline + 1)) });
  }
  return commits.sort((a, b) => a.at - b.at);
}

/**
 * The git timeline for `recap --git --since`: one mark per commit since `since`, at its commit
 * time, and one for the uncommitted work at `now`. Git keeps no time for each edit and nothing
 * about reads, so this is coarser than a transcript; `reason` says why there is no timeline.
 */
export async function gitTimeline(
  run: GitRunner,
  opts: Options & { since?: number; now?: number } = {},
): Promise<{ timeline: SessionTimeline | null; reason?: string }> {
  if (opts.since === undefined) {
    return { timeline: null, reason: "git keeps no time for each edit; add --since (90m, 2h, 1d) to replay the commits made since then." };
  }
  const head = (await run(["rev-parse", "--verify", "--quiet", "HEAD"]).catch(() => "")).trim();
  let commits: ReturnType<typeof parseCommitLog> = [];
  if (head !== "") {
    // As `recap --git --since`: commits made here, by HEAD's reflog (`session-commits.ts`).
    const { kept } = await commitsMadeIn(run, head, opts.since, opts.now ?? Date.now());
    const args = ["--format=%x1e%ct", "--numstat", "--no-renames"];
    commits = parseCommitLog(kept ? (kept.length > 0 ? await logEach(run, kept, args) : "") : await run(["log", `--since=@${Math.floor(opts.since / 1000)}`, ...args]));
  }
  if (commits.length === 0) return { timeline: null, reason: "no commits since then, so there is nothing to replay (git keeps no time for uncommitted edits)." };
  const now = opts.now ?? Date.now();
  const table = pathTable(opts.canonical);
  const drafts: Draft[] = [];
  const draft = (at: number, files: { path: string; added: number; removed: number; created?: boolean }[], uncommitted: boolean) => {
    if (files.length === 0) return;
    const event: Omit<TimelineEvent, "t"> = { k: "edit", p: files.slice(0, MAX_EVENT_PATHS).map((f) => table.add(f.path)) };
    const added = files.reduce((n, f) => n + f.added, 0);
    const removed = files.reduce((n, f) => n + f.removed, 0);
    if (added) event.add = added;
    if (removed) event.del = removed;
    if (files.length > MAX_EVENT_PATHS) event.more = files.length - MAX_EVENT_PATHS;
    if (uncommitted) event.uncommitted = true;
    drafts.push({ at, seq: drafts.length, event });
  };
  for (const commit of commits) draft(commit.at, commit.files, false);
  const pending = parseNumstat(await run(["diff", "HEAD", "--numstat", "--no-renames"]));
  const untracked = (await run(["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
  draft(now, [...pending, ...untracked.map((p) => ({ path: p, added: 0, removed: 0 }))], true);
  return { timeline: finish("git", drafts, table, { start: opts.since, end: now }, 0, opts.max ?? TIMELINE_MAX_EVENTS) };
}

/**
 * A path → the scan's spelling, when it differs only in letter case and exactly one scanned file
 * matches (the rule of `canonicalCase` in `store.ts`), with one lookup per path instead of a walk
 * over every scanned file.
 */
export function caseMapper(known: readonly string[]): (rel: string) => string {
  const exact = new Set(known);
  const lower = new Map<string, string | null>();
  for (const file of known) {
    const key = file.toLowerCase();
    lower.set(key, lower.has(key) ? null : file);
  }
  return (rel) => (exact.has(rel) ? rel : (lower.get(rel.toLowerCase()) ?? rel));
}

/** What `recap --open` says about the replay timeline under the map. */
export function replayLine(timeline: SessionTimeline | null, reason?: string): string {
  if (!timeline) return `No replay timeline: ${reason ?? "nothing to replay."}`;
  const shown = timeline.events.length;
  const total = timeline.counts.edit.total + timeline.counts.read.total + timeline.counts.search.total;
  const pending = timeline.events.some((e) => e.uncommitted);
  const what =
    timeline.source === "git"
      ? `${shown.toLocaleString("en-US")} marks from git (one per commit, at its commit time${pending ? "; the last is the uncommitted work" : ""})`
      : `${shown.toLocaleString("en-US")} touches`;
  const capped = shown < total ? ` (of ${total.toLocaleString("en-US")}: every edit first, the rest sampled)` : "";
  return `Replay: ${what}${capped} on the timeline under the map. Press play, or click a mark to open its file.`;
}

