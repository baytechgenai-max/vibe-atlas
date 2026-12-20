/**
 * `recap --git --base <ref> [--head <ref>]`: the changes of a pull request, from git alone, for
 * any agent (or a person). What a reviewer sees in the pull request's "Files changed": the
 * commits in head that are not in base, counted as commits, not by date.
 *
 * Which changes: what merging head into base would change in base (`git merge-tree
 * --write-tree`, git 2.38+), the same tree GitHub builds for a pull request's merge ref. That one
 * comparison gets the hard cases right:
 *
 * - base merged into the branch (a merge commit "Merge main into feature"): base's own changes
 *   are already in base, so they are not the pull request's;
 * - a branch stacked on another branch that was then squash-merged: the squash commit holds the
 *   lower branch's changes, its commits are not in base by hash but their changes are, so they
 *   are left out (and counted apart as `alreadyInBase`); a three-dot diff from the merge base
 *   lists them as this pull request's;
 * - a big pull request: one tree diff, whatever the number of commits.
 *
 * When the merge has conflicts, or git is older than 2.38, it compares with the merge base
 * (`base...head`, what GitHub shows in "Files changed") and says so in `note`.
 */
import path from "node:path";
import { isTestPath, testSignals, type TestSignals } from "./session-checks.ts";
import { LINE_DIFF, parseDiffLines, parseNumstat, type DiffLines, type GitRunner, type ParsedSession } from "./session-recap.ts";

export interface RangeInfo {
  /** The refs as given (`origin/main`, a commit hash). */
  base: string;
  head: string;
  baseSha: string;
  headSha: string;
  mergeBase: string;
  /** Commits in head and not in base, less those already in base by content. */
  commits: number;
  /** Of {@link commits}, merge commits. */
  merges: number;
  /** Commits not in base by hash whose changes base already has (a squash-merged lower branch). */
  alreadyInBase?: number;
  /** What the files are compared with: the result of merging head into base, or the merge base. */
  against: "merge" | "merge-base";
  /** Why it compares with the merge base, when it does. */
  note?: string;
}

/** Thrown when the range cannot be read (a missing commit, a shallow clone): the message says what to do. */
export class RangeReadError extends Error {}

const FETCH_HINT = "In GitHub Actions, check out with `fetch-depth: 0` (actions/checkout), or fetch both commits first.";

async function commitOf(run: GitRunner, ref: string, flag: string): Promise<string> {
  if (ref.startsWith("-")) throw new RangeReadError(`${flag} ${ref}: not a commit.`);
  const sha = (await run(["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]).catch(() => "")).trim();
  if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new RangeReadError(`${flag} ${ref}: no such commit in this repository. ${FETCH_HINT}`);
  return sha;
}

/** The tree of merging `b` into `a`, or why there is none (conflicts, an old git). */
async function mergeTree(run: GitRunner, a: string, b: string): Promise<{ tree: string } | { why: string }> {
  try {
    const out = await run(["merge-tree", "--write-tree", "--no-messages", a, b]);
    const tree = out.split("\n")[0]!.trim();
    return /^[0-9a-f]{40,64}$/.test(tree) ? { tree } : { why: "git merge-tree printed no tree" };
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return { why: code === 1 ? "merging head into base has conflicts" : "this git has no `merge-tree --write-tree` (git 2.38 or later)" };
  }
}

/** Short text for a header: "Pull request main..feature (3 commits, 1 merge)". */
export function rangeText(range: RangeInfo): string {
  const n = (k: number, one: string) => `${k.toLocaleString("en-US")} ${k === 1 ? one : `${one}s`}`;
  const short = (ref: string, sha: string) => (/^[0-9a-f]{40,64}$/.test(ref) ? sha.slice(0, 7) : ref);
  const parts = [n(range.commits, "commit"), range.merges ? n(range.merges, "merge") : ""].filter(Boolean).join(", ");
  return `Changes in ${short(range.base, range.baseSha)}..${short(range.head, range.headSha)} (${parts})`;
}

/** What the range line adds below the header: commits left out, and what the files are compared with. */
export function rangeNotes(range: RangeInfo): string[] {
  const out: string[] = [];
  if (range.alreadyInBase) {
    out.push(
      `${range.alreadyInBase.toLocaleString("en-US")} more ${range.alreadyInBase === 1 ? "commit is" : "commits are"} not in base by hash but ${range.alreadyInBase === 1 ? "its changes are" : "their changes are"} (squash-merged or cherry-picked there): left out.`,
    );
  }
  if (range.against === "merge-base") out.push(`Compared with the merge base ${range.mergeBase.slice(0, 7)}, as "Files changed" does: ${range.note ?? "no merge result"}.`);
  return out;
}

/**
 * The newest first-parent commit of the branch whose changes base already has: merging it into
 * base changes nothing. Commits up to it came from a lower branch that was squash-merged (or
 * cherry-picked) into base. Binary search over the branch's first-parent line, oldest first: a few
 * `merge-tree` calls, whatever the size of the pull request.
 */
async function squashedTip(run: GitRunner, baseSha: string, headSha: string): Promise<string | undefined> {
  const line = (await run(["rev-list", "--first-parent", "--reverse", headSha, "--not", baseSha])).split("\n").filter(Boolean);
  if (line.length < 2) return undefined;
  const baseTree = (await run(["rev-parse", `${baseSha}^{tree}`])).trim();
  const inBase = async (sha: string) => {
    const merged = await mergeTree(run, baseSha, sha);
    return "tree" in merged && merged.tree === baseTree;
  };
  if (!(await inBase(line[0]!))) return undefined;
  // The newest index i with inBase(line[i]); never the head itself (that pull request changes nothing).
  let lo = 0;
  let hi = line.length - 2;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (await inBase(line[mid]!)) lo = mid;
    else hi = mid - 1;
  }
  return line[lo];
}

/** Commits from head not in base: how many, how many merges. */
async function countCommits(run: GitRunner, headSha: string, not: string[]): Promise<{ commits: number; merges: number }> {
  const count = async (extra: string[]) => Number((await run(["rev-list", "--count", ...extra, headSha, "--not", ...not])).trim()) || 0;
  return { commits: await count([]), merges: await count(["--merges"]) };
}

/** Reads `base..head` (see the module comment). */
export async function readRange(run: GitRunner, base: string, head = "HEAD"): Promise<RangeInfo & { from: string; to: string }> {
  const baseSha = await commitOf(run, base, "--base");
  const headSha = await commitOf(run, head, "--head");
  const mergeBase = (await run(["merge-base", baseSha, headSha]).catch(() => "")).trim();
  if (!mergeBase) throw new RangeReadError(`--base ${base} and --head ${head} share no history here (a shallow clone?). ${FETCH_HINT}`);
  const merged = await mergeTree(run, baseSha, headSha);
  if ("tree" in merged) {
    const tip = await squashedTip(run, baseSha, headSha);
    const all = await countCommits(run, headSha, [baseSha]);
    const kept = tip ? await countCommits(run, headSha, [baseSha, tip]) : all;
    return {
      base, head, baseSha, headSha, mergeBase,
      ...kept,
      ...(tip && all.commits > kept.commits ? { alreadyInBase: all.commits - kept.commits } : {}),
      against: "merge",
      from: baseSha,
      to: merged.tree,
    };
  }
  return { base, head, baseSha, headSha, mergeBase, ...(await countCommits(run, headSha, [baseSha])), against: "merge-base", note: merged.why, from: mergeBase, to: headSha };
}

/** `git diff -z --name-only` paths. */
const names = (text: string) => text.split("\0").filter(Boolean);

/**
 * The pull request's changes as a session for the recap: every file the range changes (relative to
 * `root`, also when it is a folder inside the repository), new and deleted ones marked, and the
 * lines of its test files read for "Tests not weakened". Uncommitted work is not part of a range.
 */
export async function gitRangeSession(root: string, run: GitRunner, base: string, head?: string): Promise<ParsedSession> {
  const range = await readRange(run, base, head);
  const { from, to, ...info } = range;
  const diff = (args: string[]) => run(["diff", ...args, "--no-renames", "--relative", from, to]);
  const counts = parseNumstat(await diff(["--numstat"]));
  const created = new Set(names(await diff(["--name-only", "-z", "--diff-filter=A"])));
  const deleted = new Set(names(await diff(["--name-only", "-z", "--diff-filter=D"])));
  const tests = counts.map((f) => f.path).filter((rel) => isTestPath(rel));
  const signals = new Map<string, TestSignals>();
  // Test files' lines, 200 paths per git call (Windows command lines end near 32 K characters).
  for (let i = 0; i < tests.length; i += 200) {
    const chunk = tests.slice(i, i + 200);
    let lines: Map<string, DiffLines>;
    try {
      lines = parseDiffLines(await run(["diff", ...LINE_DIFF, from, to, "--", ...chunk.map((p) => `:(literal)${p}`)]));
    } catch {
      continue; // unread: the checklist says it cannot tell
    }
    for (const rel of chunk) {
      const d = lines.get(rel) ?? { added: [], removed: [] };
      if (!d.binary) signals.set(rel, testSignals(d.added, d.removed));
    }
  }
  return {
    id: "git",
    source: "git",
    range: info,
    cwd: root,
    toolCalls: 0,
    subagents: 0,
    touches: counts.map((f) => ({
      tool: "git",
      kind: "edit" as const,
      paths: [path.join(root, f.path)],
      added: f.added,
      removed: f.removed,
      created: created.has(f.path),
      ...(deleted.has(f.path) ? { deleted: true } : {}),
      ...(signals.has(f.path) ? { signals: signals.get(f.path)! } : {}),
    })),
  };
}
