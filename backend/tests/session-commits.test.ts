/**
 * Commits a session made, told from commits that only arrived (STATUS open issue 13, round 7).
 *
 * `recap` picked the session's commits by their date, so commits that reached the repository
 * during the session's time without being made in it (a clone, the person's pull, the agent's own
 * `git pull`, an upstream clock running ahead) were listed as "changed by commands": on a fresh
 * `torvalds/linux` clone, all 95,318 files. Each test here builds the case with real git, the
 * times set through GIT_COMMITTER_DATE (git writes the reflog with it too), and fails on the old
 * code. See `session-commits.ts`.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { attachCommandChanges } from "../src/command-changes.ts";
import { gitRunner } from "../src/recap-run.ts";
import { sessionCommits, type ReflogEntry } from "../src/session-commits.ts";
import { countFor, readGitChanges } from "../src/session-list.ts";
import { buildRecap, gitSession, parseClaudeTranscript, recapText, type ParsedSession } from "../src/session-recap.ts";
import { gitTimeline } from "../src/session-timeline.ts";
import { removeTempDir } from "./support/tmp.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-session-commits-")));
afterAll(() => removeTempDir(tmp));

// Each test runs git a dozen or more times; a loaded runner takes longer than bun's 5 s default.
const GIT_TIMEOUT = 60_000;

/** The session: an hour, ending 10 minutes ago (its window ends 2 minutes after). */
const END = Date.now() - 10 * 60_000;
const START = END - 60 * 60_000;
const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();
const BEFORE = new Date(START - 3 * 3_600_000).toISOString();

/** git in `cwd`, with committer and author time `when` (ISO) when given. */
function git(cwd: string, args: string[], when?: string): string {
  const env = { ...process.env, ...(when ? { GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when } : {}) };
  return execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], {
    cwd,
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** An upstream repository with a base commit made long before the session. */
function upstream(name: string): string {
  const up = path.join(tmp, `${name}-up`);
  fs.mkdirSync(up);
  git(up, ["init", "-q"]);
  write(path.join(up, "README.md"), "base\n");
  write(path.join(up, "src/core.ts"), "export const a = 1;\n");
  git(up, ["add", "-A"]);
  git(up, ["commit", "-q", "-m", "base"], BEFORE);
  return up;
}

/** Upstream work: `files` new files in one commit dated `when` (someone else's machine). */
function upstreamCommit(up: string, prefix: string, files: number, when: string): void {
  for (let i = 0; i < files; i++) write(path.join(up, `${prefix}/f${i}.c`), `int f${i};\n`);
  git(up, ["add", "-A"]);
  git(up, ["commit", "-q", "-m", `upstream ${prefix}`], when);
}

function clone(up: string, name: string, when: string): string {
  const repo = path.join(tmp, name);
  git(tmp, ["clone", "-q", up, repo], when);
  return repo;
}

/** A Claude Code session in `repo` that ran `commands` (Bash), between START and END. */
function session(repo: string, commands: string[]): ParsedSession {
  const iso = (ms: number) => new Date(ms).toISOString();
  const line = (id: string, name: string, input: object, ms: number) => [
    JSON.stringify({ type: "assistant", timestamp: iso(ms), cwd: repo, sessionId: "s", message: { content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ type: "user", timestamp: iso(ms), cwd: repo, sessionId: "s", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }),
  ];
  return parseClaudeTranscript(
    [
      JSON.stringify({ type: "user", timestamp: iso(START - 30_000), cwd: repo, sessionId: "s", message: { role: "user", content: "Fix the bug." } }),
      ...line("r", "Read", { file_path: path.join(repo, "README.md") }, START),
      ...commands.flatMap((command, i) => line(`c${i}`, "Bash", { command }, START + (i + 1) * 60_000)),
      ...line("z", "Read", { file_path: path.join(repo, "src/core.ts") }, END),
    ].join("\n"),
    repo,
  );
}

async function recapOf(repo: string, commands: string[]) {
  const s = session(repo, commands);
  const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, gitRunner(repo));
  const changes = await readGitChanges(repo, gitRunner(repo), START - 3_600_000);
  return { s, recap, by: recap.byCommands!, counted: countFor(changes, s, recap.edited.map((f) => f.path)) };
}

/** The agent's own commit, `git commit` at `minutes` into the session. */
function agentCommit(repo: string, rel: string, text: string, minutes: number): void {
  write(path.join(repo, rel), text);
  git(repo, ["add", rel]);
  git(repo, ["commit", "-q", "-m", `agent: ${rel}`], at(minutes));
  // Its file time is the session's too, so the uncommitted check agrees.
  fs.utimesSync(path.join(repo, rel), new Date(at(minutes)), new Date(at(minutes)));
}

describe("recap lists the commits a session made, not the ones that arrived", () => {
  test("a clone made during a long session's time: its upstream commits are not the session's", async () => {
    const up = upstream("clone");
    upstreamCommit(up, "drivers", 40, at(5)); // dated inside the window
    const repo = clone(up, "clone", at(10)); // cloned inside it, as on the shallow linux clone
    const { by, counted } = await recapOf(repo, ["ls"]);
    expect(by.files.map((f) => f.path)).toEqual([]); // the old code: drivers/f0.c ... f39.c, "new; committed"
    expect(counted).toEqual({ files: 0, risky: 0 });
    expect(by.arrived).toEqual({ commits: 2, how: ["clone"] });
    expect(by.commitsNote).toBeUndefined();
  }, GIT_TIMEOUT);

  test("a pull before the session, of commits an upstream clock dated inside it, is not the session's", async () => {
    const up = upstream("early-pull");
    const repo = clone(up, "early-pull", BEFORE);
    upstreamCommit(up, "net", 12, at(20)); // the upstream machine's clock runs ahead
    git(repo, ["pull", "-q", "--ff-only"], new Date(START - 20 * 60_000).toISOString());
    const { by, counted } = await recapOf(repo, ["ls"]);
    expect(by.files.map((f) => f.path)).toEqual([]); // the old code: net/f0.c ... f11.c
    expect(counted).toEqual({ files: 0, risky: 0 });
    expect(by.arrived).toBeUndefined(); // HEAD did not move during the session
  }, GIT_TIMEOUT);

  test("the person's pull during a resumed session is listed apart, not as changed by commands", async () => {
    const up = upstream("person-pull");
    const repo = clone(up, "person-pull", BEFORE);
    upstreamCommit(up, "mm", 8, at(15));
    git(repo, ["pull", "-q", "--ff-only"], at(30)); // between two turns, from another terminal
    const { recap, by } = await recapOf(repo, ["ls"]);
    expect(by.files.map((f) => f.path)).toEqual([]);
    expect(by.arrived).toEqual({ commits: 1, how: ["pull"] });
    expect(recapText(recap)).toContain("Not listed: 1 commit that reached this repository during the session by git pull (HEAD's reflog)");
  }, GIT_TIMEOUT);

  test("the agent's own commit still counts, an amend only once", async () => {
    const up = upstream("own");
    const repo = clone(up, "own", BEFORE);
    agentCommit(repo, "src/fix.ts", "export const fixed = true;\n", 5);
    write(path.join(repo, "src/fix.ts"), "export const fixed = true;\nexport const more = 1;\n");
    git(repo, ["commit", "-q", "-a", "--amend", "--no-edit"], at(6));
    fs.utimesSync(path.join(repo, "src/fix.ts"), new Date(at(6)), new Date(at(6)));
    const { by, counted } = await recapOf(repo, ["git commit -am fix", "git commit -a --amend --no-edit"]);
    expect(by.files.map((f) => [f.path, f.added, f.committed, f.created])).toEqual([["src/fix.ts", 2, true, true]]);
    expect(counted).toEqual({ files: 1, risky: 0 });
    expect(by.arrived).toBeUndefined();
  }, GIT_TIMEOUT);

  test("the agent's git pull: its own commit counts, the pulled ones are listed apart", async () => {
    const up = upstream("agent-pull");
    const repo = clone(up, "agent-pull", BEFORE);
    upstreamCommit(up, "fs", 20, at(3));
    upstreamCommit(up, "kernel", 5, at(4));
    agentCommit(repo, "src/fix.ts", "export const fixed = true;\n", 5);
    // `git pull` merges (the agent's commit is not on upstream): a merge commit, made by the pull.
    git(repo, ["pull", "-q", "--no-rebase", "--no-edit"], at(7));
    const { recap, by, counted } = await recapOf(repo, ["git commit -am fix", "git pull"]);
    expect(by.files.map((f) => f.path)).toEqual(["src/fix.ts"]); // the old code: + fs/*, kernel/*
    expect(counted).toEqual({ files: 1, risky: 0 });
    expect(by.arrived).toEqual({ commits: 3, how: ["pull"] }); // two upstream commits and the merge
    expect(recapText(recap)).toContain("3 commits that reached this repository during the session by git pull");
    // `recap --git --since` and its replay agree.
    const fromGit = await gitSession(repo, gitRunner(repo), { since: START, now: END });
    expect(fromGit.touches.map((t) => path.relative(repo, t.paths[0]!).split(path.sep).join("/"))).toEqual(["src/fix.ts"]);
    const replay = await gitTimeline(gitRunner(repo), { since: START, now: END });
    expect(replay.timeline!.events.filter((e) => e.k === "edit" && !e.uncommitted)).toHaveLength(1);
  }, GIT_TIMEOUT);

  test("the agent's pull --rebase: its own replayed commit counts, an older local one does not", async () => {
    const up = upstream("rebase");
    const repo = clone(up, "rebase", BEFORE);
    // A local commit from before the session, not pushed; then the agent's own.
    write(path.join(repo, "docs/old.md"), "old\n");
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-q", "-m", "older local work"], new Date(START - 2 * 3_600_000).toISOString());
    upstreamCommit(up, "sound", 6, at(2));
    agentCommit(repo, "src/fix.ts", "export const fixed = true;\n", 5);
    git(repo, ["pull", "-q", "--rebase"], at(8));
    const { by } = await recapOf(repo, ["git commit -am fix", "git pull --rebase"]);
    expect(by.files.map((f) => f.path)).toEqual(["src/fix.ts"]); // not docs/old.md, not sound/*
    expect(by.arrived).toEqual({ commits: 2, how: ["pull"] }); // upstream's commit and the replayed older one
  }, GIT_TIMEOUT);

  test("in a linked worktree, the agent's commit there counts and the main worktree's pull does not", async () => {
    const up = upstream("wt");
    const main = clone(up, "wt-main", BEFORE);
    const wt = path.join(tmp, "wt-linked");
    git(main, ["worktree", "add", "-q", "-b", "agent", wt], new Date(START - 3_600_000).toISOString());
    upstreamCommit(up, "arch", 4, at(2));
    git(main, ["pull", "-q", "--ff-only"], at(3)); // the person, in the main worktree
    agentCommit(wt, "src/fix.ts", "export const fixed = true;\n", 5);
    git(wt, ["merge", "-q", "--no-edit", "main"], at(9)); // the agent takes the person's pull
    const { by } = await recapOf(wt, ["git commit -am fix", "git merge main"]);
    expect(by.files.map((f) => f.path)).toEqual(["src/fix.ts"]); // not arch/*
    expect(by.arrived).toEqual({ commits: 2, how: ["merge"] }); // upstream's commit and the merge
  }, GIT_TIMEOUT);

  test("no reflog: commits are picked by date, and the recap and the checklist say so", async () => {
    const up = upstream("noreflog");
    upstreamCommit(up, ".github/workflows", 1, at(5));
    const repo = clone(up, "noreflog", at(10));
    git(repo, ["config", "core.logAllRefUpdates", "false"]);
    fs.rmSync(path.join(repo, ".git", "logs"), { recursive: true, force: true });
    const { recap, by } = await recapOf(repo, ["ls"]);
    expect(by.files.map((f) => f.path)).toEqual([".github/workflows/f0.c"]); // cannot tell: listed, and said
    expect(by.commitsNote).toContain("core.logAllRefUpdates is false");
    expect(recapText(recap)).toContain("so commits are picked by their date: one pulled or cloned during the session is listed as if the session made it.");
  }, GIT_TIMEOUT);
});

describe("sessionCommits", () => {
  const e = (sha: string, minutes: number, action: string): ReflogEntry => ({ sha, at: Date.parse(at(minutes)), action });
  test("sorts the window's reflog: commits made, rewrites authored in it, everything else moved", () => {
    const entries = [
      e("f", 70, "commit"), // after the window
      e("e", 9, "rebase (pick)"),
      e("d", 8, "rebase (pick)"),
      e("c", 7, "pull --rebase (start)"),
      e("b", 5, "commit (amend)"),
      e("a", 4, "commit"),
      e("0", -30, "clone"),
    ];
    const authored = new Map([["e", Date.parse(at(4))], ["d", Date.parse(at(-120))]]);
    const out = sessionCommits(entries, START, END, (sha) => authored.get(sha));
    expect([...out.made].sort()).toEqual(["a", "b", "e"]);
    expect(out.how).toEqual(["pull", "rebase"]);
    expect(out.moved).toBe(true);
    expect(out.before).toBe("0");
  });
});
