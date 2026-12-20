/**
 * Which commits a session made here, by HEAD's reflog (STATUS open issue 13, round 7).
 *
 * A commit's date says when someone made it, not when it reached this repository. Picking the
 * session's commits by date (`git log --since/--until`) counted a clone or a pull made shortly
 * before the session as the session's work: on a fresh `torvalds/linux` clone, all 95,318 files
 * were "changed by commands". The reflog says when HEAD moved here, by the local clock, and how:
 *
 *   commit: … / commit (amend): … / commit (initial|merge): …   made here → counted
 *   rebase (pick): … / cherry-pick: … / revert: … / am: …          rewritten or applied here →
 *       counted when the commit was also authored in the window (the agent's own commit replayed
 *       by `pull --rebase` counts; an older local commit replayed, or someone's patch, does not)
 *   clone: … / pull: … / merge x: … / reset: … / checkout: …       arrived → not counted
 *
 * A commit counts when a reflog entry inside the window made it and it is still in HEAD's history
 * (an amended-away commit is not). Commits that arrived during the window (the agent's own
 * `git pull`, a `checkout` of another branch) are counted apart as `arrived` and not listed as the
 * session's edits: their changes are someone else's work brought in, and a merge of them shows no
 * diff of its own (`git log` shows none for merge commits).
 *
 * When it cannot tell, it says why and falls back to dates: a repository with no reflog for HEAD
 * (`core.logAllRefUpdates` off, a bare repository), or one whose reflog does not end at HEAD (the
 * reflog was turned off after it was written). Only this worktree's HEAD reflog is read: a commit
 * made in another worktree and fast-forwarded into this one arrives here as a merge.
 */
import type { GitRunner } from "./session-recap.ts";

export interface ReflogEntry {
  sha: string;
  /** Unix ms, by the clock of the machine that moved HEAD. */
  at: number;
  /** What moved HEAD: the part of the reflog message before ": " ("commit (amend)", "pull --rebase (pick)"). */
  action: string;
}

/** HEAD's reflog, newest first, or why it cannot be used. */
export type HeadReflog = { entries: ReflogEntry[] } | { why: string };

/**
 * Reads HEAD's reflog in the repository `run` works in.
 * @param head - HEAD's commit (full hash), to check the reflog ends there.
 */
export async function readHeadReflog(run: GitRunner, head: string): Promise<HeadReflog> {
  const text = await run(["log", "-g", "--date=unix", "--format=%H%x09%gd%x09%gs", "HEAD"]).catch(() => "");
  const entries: ReflogEntry[] = [];
  for (const line of text.split("\n")) {
    const m = /^([0-9a-f]{7,64})\t[^\t]*@\{(\d+)\}\t(.*)$/.exec(line.replace(/\r$/, ""));
    if (!m) continue;
    const message = m[3]!;
    const colon = message.indexOf(": ");
    entries.push({ sha: m[1]!, at: Number(m[2]) * 1000, action: (colon >= 0 ? message.slice(0, colon) : message).trim() });
  }
  if (entries.length === 0) {
    const setting = (await run(["config", "--get", "core.logAllRefUpdates"]).catch(() => "")).trim().toLowerCase();
    return { why: setting === "false" ? "this repository keeps no reflog (core.logAllRefUpdates is false)" : "HEAD has no reflog in this repository" };
  }
  if (entries[0]!.sha !== head) return { why: "HEAD's reflog does not record its last move (core.logAllRefUpdates may have been turned off)" };
  return { entries };
}

/** Made here: a commit, an amend, the first commit, a merge commit after a conflict. */
const COMMITTED = /^commit\b/;
/** Rewritten or applied here: counted only when also authored in the window. */
const REWRITTEN = /\((pick|reword|edit|squash|fixup|continue)\)$|^(cherry-pick|revert|am)$/;

export interface SessionCommits {
  /** Commits a reflog entry in the window made (see the module comment). */
  made: Set<string>;
  /** Whether HEAD moved in the window for another reason (a pull, a checkout, a reset...). */
  moved: boolean;
  /** How HEAD moved otherwise, first words of the actions, in order: "pull", "checkout", "clone". */
  how: string[];
  /** HEAD's commit when the window began; undefined when the reflog starts inside it (a clone). */
  before?: string;
}

/**
 * Sorts the window's reflog entries (`from`..`to`, Unix ms, compared in whole seconds as git's
 * `--since/--until` do) into commits made here and other moves.
 * @param authoredAt - a commit's author time (Unix ms), for rewritten commits; undefined if unknown.
 */
export function sessionCommits(entries: readonly ReflogEntry[], from: number, to: number, authoredAt: (sha: string) => number | undefined): SessionCommits {
  const since = Math.floor(from / 1000) * 1000;
  const until = Math.ceil(to / 1000) * 1000;
  const made = new Set<string>();
  const how: string[] = [];
  let moved = false;
  for (const entry of [...entries].reverse()) {
    if (entry.at < since || entry.at > until) continue;
    if (COMMITTED.test(entry.action)) {
      made.add(entry.sha);
      continue;
    }
    if (REWRITTEN.test(entry.action)) {
      const authored = authoredAt(entry.sha);
      if (authored !== undefined && authored >= since) {
        made.add(entry.sha);
        continue;
      }
    }
    moved = true;
    const word = entry.action.split(/\s/)[0]!;
    if (word && !how.includes(word)) how.push(word);
  }
  const before = entries.find((e) => e.at < since)?.sha;
  return { made, moved, how, ...(before ? { before } : {}) };
}

/** `git log --format=%H%x09%at` lines → hash and author time (Unix ms). */
export function parseHashTimes(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of text.split("\n")) {
    const m = /^([0-9a-f]{7,64})\t(\d+)/.exec(line);
    if (m) out.set(m[1]!, Number(m[2]) * 1000);
  }
  return out;
}

/** Commits that reached HEAD during the session without being made in it, and how they came. */
export interface Arrived {
  commits: number;
  /** More than {@link ARRIVED_MAX}: `commits` is that ceiling. */
  more?: boolean;
  /** How HEAD moved: "pull", "clone", "checkout", "merge", "reset", "rebase". */
  how: string[];
}

/** At most this many commits are counted as arrived ("10,000+" past it). */
export const ARRIVED_MAX = 10_000;

/**
 * How many commits reached HEAD in the window without being made in it (see the module comment):
 * HEAD's history since `before`, less the `kept` commits the session made.
 */
export async function arrivedCount(run: GitRunner, commits: SessionCommits, kept: number): Promise<Arrived | undefined> {
  if (!commits.moved) return undefined;
  const text = await run(["rev-list", "--count", `--max-count=${ARRIVED_MAX + kept + 1}`, "HEAD", ...(commits.before ? ["--not", commits.before] : [])]).catch(() => "");
  const total = Number(text.trim());
  if (!Number.isFinite(total)) return undefined;
  const n = Math.max(0, total - kept);
  if (n === 0) return undefined;
  return { ...(n > ARRIVED_MAX ? { commits: ARRIVED_MAX, more: true } : { commits: n }), how: commits.how };
}

/** Runs `git log --no-walk` over `shas` in chunks (Windows command lines end near 32 K characters). */
export async function logEach(run: GitRunner, shas: readonly string[], args: readonly string[]): Promise<string> {
  let out = "";
  for (let i = 0; i < shas.length; i += 200) out += await run(["log", "--no-walk=unsorted", ...args, ...shas.slice(i, i + 200)]);
  return out;
}

/** The commits of a window, as {@link commitsMadeIn} works them out. */
export interface WindowCommits {
  /** Commits made here in the window, still in HEAD's history; undefined = every commit dated in it (no usable reflog). */
  kept?: string[];
  arrived?: Arrived;
  /** Why commits are picked by date, when they are. */
  note?: string;
}

/**
 * The commits made in this repository between `from` and `to` (Unix ms), by HEAD's reflog (see
 * the module comment), for `recap` and `recap --git --since`.
 * @param head - HEAD's commit (full hash).
 */
export async function commitsMadeIn(run: GitRunner, head: string, from: number, to: number): Promise<WindowCommits> {
  const reflog = await readHeadReflog(run, head);
  if ("why" in reflog) return { note: `${reflog.why}, so commits are picked by their date: one pulled or cloned during the session is listed as if the session made it.` };
  const since = Math.floor(from / 1000) * 1000;
  const until = Math.ceil(to / 1000) * 1000;
  // HEAD did not move in the window: nothing was made, nothing arrived (no git log at all).
  if (!reflog.entries.some((e) => e.at >= since && e.at <= until)) return { kept: [] };
  const dated = parseHashTimes(await run(["log", `--since=@${since / 1000}`, `--until=@${until / 1000}`, "--format=%H%x09%at"]));
  const commits = sessionCommits(reflog.entries, from, to, (sha) => dated.get(sha));
  const kept = [...dated.keys()].filter((sha) => commits.made.has(sha));
  const arrived = await arrivedCount(run, commits, kept.length);
  return { kept, ...(arrived ? { arrived } : {}) };
}
