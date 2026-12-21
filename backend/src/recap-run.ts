/**
 * One recap, end to end, for the CLI and the browser view: read the session (or git), sum it up,
 * add the files its commands changed, and build its replay timeline. `recap`, `recap --open`,
 * `recap --export` and picking a session in the `--open` view all go through {@link runRecap}, so
 * they show the same thing.
 */
import { execFile } from "node:child_process";
import { attachCommandChanges, noGitCommandChanges } from "./command-changes.ts";
import { buildRecap, gitSession, type GitRunner, type ParsedSession, type Recap, type SessionFile, type TranscriptMeta } from "./session-recap.ts";
import { gitRangeSession } from "./git-range.ts";
import { loadSession } from "./sessions.ts";
import { reviewOf } from "./session-review.ts";
import { caseMapper, gitTimeline, sessionTimeline } from "./session-timeline.ts";
import { FLAG_DIRTY, type SessionTimeline } from "./types.ts";
import type { AtlasStore } from "./store.ts";

export interface RecapRun {
  session: ParsedSession;
  recap: Recap;
  timeline: SessionTimeline | null;
  /** Why there is no timeline, when there is none. */
  reason?: string;
  /** The scan's paths, for the map's marks. */
  known: string[];
  /** What the transcript says besides its tool calls (the agent's title); never a prompt here. */
  meta: TranscriptMeta;
}

/**
 * Runs git in `dir`, the output as text. `core.quotepath=off`, as the scanner does: without it,
 * line output quotes every path with a byte over 0x7f (`"src/\346\226\207.ts"`), and such a path
 * matched no edit and had no file time. Paths git still quotes (a tab, a newline, `"`, `\`) are
 * unquoted by the parsers (`unquoteGitPath`).
 */
export function gitRunner(dir: string): GitRunner {
  return (args) =>
    new Promise<string>((resolve, reject) =>
      execFile("git", ["-C", dir, "-c", "core.quotepath=off", ...args], { maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }, (err, out) => (err ? reject(err) : resolve(out))),
    );
}

/**
 * The recap of `session` (a transcript), or of git when `git` is given, for the store's folder.
 * @param roots - the folder as given and its real path (transcript paths may use either).
 */
export async function runRecap(
  store: AtlasStore,
  roots: readonly string[],
  source: { session: SessionFile } | { git: { since?: number; base?: string; head?: string } },
  /** Build the replay timeline too (`--open`, `--export`); a plain recap does not need it. */
  withTimeline = true,
): Promise<RecapRun> {
  const run = gitRunner(store.base);
  if ("git" in source && source.git.base !== undefined) {
    // A pull request's range: git alone, no scan of the folder (fast on a big repository in CI).
    if ((await run(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() !== "true") throw new Error(`${store.base} is not a git repository; recap --git needs git.`);
    const session = await gitRangeSession(store.base, run, source.git.base, source.git.head);
    const recap = buildRecap(session, roots);
    recap.review = reviewOf(recap);
    return { session, recap, timeline: null, reason: "a commit range has no replay yet (use --since for one).", known: [], meta: {} };
  }
  const snapshot = await store.snapshot(store.base, true);
  const known = snapshot.files.map((f) => f[0]);
  const dirty = snapshot.git.isRepo ? new Map(snapshot.files.map((f) => [f[0], (f[6] & FLAG_DIRTY) !== 0])) : undefined;
  const canonical = caseMapper(known);
  if ("git" in source) {
    if (!snapshot.git.isRepo) throw new Error(`${store.base} is not a git repository; recap --git needs git.`);
    const since = source.git.since;
    const session = await gitSession(store.base, run, since !== undefined ? { since } : {});
    const recap = buildRecap(session, roots, dirty);
    recap.review = reviewOf(recap);
    const replay = withTimeline ? await gitTimeline(run, { since, canonical }) : { timeline: null, reason: "not asked for." };
    return { session, recap, timeline: replay.timeline, ...(replay.reason ? { reason: replay.reason } : {}), known, meta: {} };
  }
  const meta: TranscriptMeta = {};
  const session = await loadSession(source.session, store.base, meta, snapshot.git.isRepo ? run : undefined);
  const recap = buildRecap(session, roots, dirty);
  // Files the session's shell commands changed: git's changes in the session's window, less the edits.
  if (snapshot.git.isRepo) await attachCommandChanges(recap, session, store.base, run);
  else noGitCommandChanges(recap);
  recap.review = reviewOf(recap);
  // An Aider history times only a session's start: with no commit times from git there is nothing to replay.
  const timeline = withTimeline && !session.untimed ? sessionTimeline(session, roots, { canonical }) : null;
  return { session, recap, timeline, ...(timeline ? {} : { reason: session.untimed ?? "nothing in this folder has a time in the transcript." }), known, meta };
}
