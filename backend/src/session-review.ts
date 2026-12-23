/**
 * "Before you trust it": a review checklist for one agent session, built from its recap. Each
 * line is a question a reviewer asks before merging an agent's work, answered from the
 * transcript and git with the evidence named (which run, which file, how it is known):
 *
 * - did the tests run, and did the last run pass after the last code edit?
 * - did builds, type checks and linters end green?
 * - did test files change along with the code?
 * - were tests weakened (skips or `.only` added, assertions removed, test files deleted)?
 * - did it stay in the folder? touch dependencies, CI, secrets, its own instructions?
 * - did it run risky commands? where did it struggle (checks that failed again and again, files
 *   rewritten many times)?
 *
 * There is no score: a number would hide which question failed and why, and the evidence is
 * uneven (a piped test run has no exit code of its own). Each line says "look", "ok", "unknown"
 * (and why) or is a note. A diff view (`git diff`, Claude Code's `/diff`) shows the changed lines;
 * none of these answers is in a diff.
 */
import { isCodePath, isTestPath, type CheckKind } from "./session-checks.ts";
import type { CheckRun, Recap, RecapFile } from "./session-recap.ts";

export type ReviewStatus = "look" | "ok" | "unknown" | "note";

export interface ReviewItem {
  id: "tests" | "checks" | "tests-with-code" | "tests-weakened" | "scope" | "sensitive" | "commands" | "rework";
  status: ReviewStatus;
  /** The question, short: "Tests passed at the end". */
  label: string;
  /** The answer in a sentence: no command line, no absolute path (both shareable as they are). */
  detail: string;
  /** Files the answer names, as the recap writes them (inside the folder relative, else absolute). */
  files?: string[];
  /** The command the answer is about, masked and shortened: terminal and JSON only, never exported. */
  command?: string;
}

export interface Review {
  items: ReviewItem[];
  look: number;
  ok: number;
  unknown: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const KIND_NAMES: Record<CheckKind, string> = { test: "tests", build: "build", typecheck: "type check", lint: "lint" };

/**
 * Files the session changed, by an edit tool or (from git) by a command; deleted ones too. Files
 * git saw change are the session's only when it ran a command: a session that ran none (one
 * just started, say) did not change them, whatever else did.
 */
function changedFiles(recap: Recap): RecapFile[] {
  return [...recap.edited, ...(recap.commands > 0 ? (recap.byCommands?.files ?? []) : [])];
}

/** Everything a list of files says in a few names. */
function some(files: readonly string[], max = 3): string {
  return files.slice(0, max).join(", ") + (files.length > max ? `, +${files.length - max} more` : "");
}

function testsItem(recap: Recap, code: RecapFile[]): ReviewItem | undefined {
  const runs = recap.checks.filter((c) => c.kind === "test");
  const label = "Tests passed after the last code edit";
  if (runs.length === 0) {
    if (code.length === 0) return undefined;
    return { id: "tests", status: "look", label, detail: `No test command ran in the session, and ${plural(code.length, "code file")} changed.` };
  }
  const last = runs[runs.length - 1]!;
  const known = [...runs].reverse().find((r) => r.outcome !== "unknown");
  const times = runs.length > 1 ? ` (${plural(runs.length, "test run")} in all)` : "";
  const after = (run: CheckRun) => (run.at === undefined ? [] : code.filter((f) => f.at !== undefined && f.at > run.at!).map((f) => f.path));
  if (last.outcome === "fail") {
    return { id: "tests", status: "look", label, detail: `The last test run failed (${last.why})${times}.`, command: last.command };
  }
  if (last.outcome === "pass") {
    const later = after(last);
    if (later.length > 0) {
      return { id: "tests", status: "look", label, detail: `The last test run passed (${last.why}), but ${plural(later.length, "code file")} changed after it${times}.`, files: later, command: last.command };
    }
    return { id: "tests", status: "ok", label, detail: `The last test run passed (${last.why}), after the last code edit${times}.`, command: last.command };
  }
  const before = known
    ? ` The last run with a known outcome ${known.outcome === "pass" ? "passed" : "failed"} (${known.why})${after(known).length > 0 ? `, and ${plural(after(known).length, "code file")} changed after it` : ""}.`
    : "";
  // No run with a known outcome (a Cursor session: its transcript holds no results): whether code
  // changed after the last run is still known from the order of the calls.
  const afterLast = known ? [] : after(last);
  const changedAfter = afterLast.length > 0 ? ` ${plural(afterLast.length, "code file")} changed after it.` : "";
  const later = known ? after(known) : afterLast;
  return {
    id: "tests",
    status: known?.outcome === "fail" ? "look" : "unknown",
    label,
    detail: `How the last test run ended is unknown: ${last.why}${times}.${before}${changedAfter}`,
    ...(later.length > 0 ? { files: later } : {}),
    command: last.command,
  };
}

function checksItem(recap: Recap): ReviewItem | undefined {
  const kinds: CheckKind[] = ["build", "typecheck", "lint"];
  const lasts = kinds.map((k) => [...recap.checks].reverse().find((c) => c.kind === k)).filter((c): c is CheckRun => !!c);
  if (lasts.length === 0) return undefined;
  const label = "Build, type check and lint ended green";
  const failed = lasts.filter((c) => c.outcome === "fail");
  const unknown = lasts.filter((c) => c.outcome === "unknown");
  const say = (c: CheckRun) => `${KIND_NAMES[c.kind]} ${c.outcome === "pass" ? "passed" : c.outcome === "fail" ? "failed" : "unknown"} (${c.why})`;
  const detail = `Last run of each: ${lasts.map(say).join("; ")}.`;
  if (failed.length > 0) return { id: "checks", status: "look", label, detail, command: failed[failed.length - 1]!.command };
  if (unknown.length > 0) return { id: "checks", status: "unknown", label, detail };
  return { id: "checks", status: "ok", label, detail };
}

function testsWithCodeItem(code: RecapFile[], tests: RecapFile[]): ReviewItem | undefined {
  if (code.length === 0) return undefined;
  const label = "Tests changed along with the code";
  if (tests.length === 0) {
    return { id: "tests-with-code", status: "look", label, detail: `${plural(code.length, "code file")} changed and no test file did: is the change covered by existing tests?` };
  }
  return { id: "tests-with-code", status: "ok", label, detail: `${plural(code.length, "code file")} and ${plural(tests.length, "test file")} changed.` };
}

function weakenedItem(tests: RecapFile[], source: Recap["source"]): ReviewItem | undefined {
  if (tests.length === 0) return undefined;
  const label = "Tests not weakened";
  const found: string[] = [];
  const files: string[] = [];
  for (const file of tests) {
    const s = file.signals;
    const parts: string[] = [];
    if (file.deleted) parts.push("deleted");
    if (s) {
      const skips = s.skipsAdded - s.skipsRemoved;
      if (skips > 0) parts.push(`${plural(skips, "skip")} added`);
      if (s.onlyAdded > 0) parts.push(`${plural(s.onlyAdded, ".only focus", ".only focuses")} added`);
      const lost = s.assertsRemoved - s.assertsAdded;
      if (lost > 0) parts.push(`${plural(lost, "assertion")} fewer (${s.assertsRemoved} removed, ${s.assertsAdded} added)`);
    }
    if (parts.length > 0) {
      found.push(`${file.path}: ${parts.join(", ")}`);
      files.push(file.path);
    }
  }
  if (found.length > 0) {
    return { id: "tests-weakened", status: "look", label, detail: `${found.slice(0, 4).join("; ")}${found.length > 4 ? `; +${found.length - 4} more` : ""}.`, files };
  }
  // A test file changed by a shell command (sed, a script) or in `recap --git` has no edit lines to
  // count; its lines are read from git's diff over the session's range (`testSignalsFromGit`). Where
  // git could not show them (a binary diff, a git error, no git), "no skip added" cannot be vouched
  // for: say so instead of an all-clear.
  const unread = tests.filter((f) => !f.deleted && !f.signals && (source === "git" || f.edits === 0));
  if (unread.length > 0) {
    return {
      id: "tests-weakened",
      status: "unknown",
      label,
      detail: `${plural(unread.length, "changed test file")} changed by a shell command or outside the agent, and git could not show the lines, so skips and removed assertions there are not counted: look at ${unread.slice(0, 3).map((f) => f.path).join(", ")}${unread.length > 3 ? ` and ${unread.length - 3} more` : ""}.`,
      files: unread.map((f) => f.path),
    };
  }
  return {
    id: "tests-weakened",
    status: "ok",
    label,
    detail: `In ${plural(tests.length, "changed test file")}: no skip or .only added, no assertions removed on balance, none deleted.`,
  };
}

function scopeItem(recap: Recap): ReviewItem | undefined {
  if (recap.source === "git") return undefined;
  const label = "Stayed in the folder";
  if (recap.outside.length > 0) {
    const files = recap.outside.map((f) => f.path);
    return { id: "scope", status: "look", label, detail: `${plural(files.length, "file")} edited outside the folder.`, files };
  }
  return { id: "scope", status: "ok", label, detail: "Every edit is inside the folder." };
}

function sensitiveItem(recap: Recap): ReviewItem {
  const label = "No sensitive files changed";
  const risky = changedFiles(recap).filter((f) => f.risk && f.risk !== "outside this folder");
  if (risky.length === 0) {
    return { id: "sensitive", status: "ok", label, detail: "No CI, dependency, lockfile, secret, git hook, infrastructure, migration or agent-instruction file changed." };
  }
  const byReason = new Map<string, string[]>();
  for (const f of risky) byReason.set(f.risk!, [...(byReason.get(f.risk!) ?? []), f.path]);
  const detail = [...byReason].map(([reason, files]) => `${reason}: ${plural(files.length, "file")}`).join("; ");
  // No reflog: commits were picked by date, and a pulled one cannot be told from the session's.
  const byDate = recap.byCommands?.commitsNote && risky.some((f) => f.committed && f.tools.includes("command"))
    ? " Some are in commits picked by their date (the repository keeps no usable reflog): they may have been pulled, not made in the session."
    : "";
  return { id: "sensitive", status: "look", label, detail: `${detail}.${byDate}`, files: risky.map((f) => f.path) };
}

function commandsItem(recap: Recap): ReviewItem | undefined {
  if (recap.source === "git") return undefined;
  const label = "No risky commands";
  const fileReasons = new Set(changedFiles(recap).map((f) => f.path).concat(recap.outside.map((f) => f.path)));
  const groups = recap.attention.filter((a) => !fileReasons.has(a.what));
  if (groups.length === 0) {
    return { id: "commands", status: "ok", label, detail: "No push, force push, reset --hard, recursive delete, publish, sudo, curl | sh, chmod 777 or dropped table." };
  }
  return { id: "commands", status: "look", label, detail: `${groups.map((g) => `${g.reason} (${g.count ?? 1})`).join("; ")}.` };
}

function reworkItem(recap: Recap): ReviewItem | undefined {
  const notes: string[] = [];
  // Checks that failed several times: where the agent went round in circles.
  const byKind = new Map<CheckKind, { fails: number; passedAfter: boolean }>();
  for (const run of recap.checks) {
    const k = byKind.get(run.kind) ?? { fails: 0, passedAfter: false };
    if (run.outcome === "fail") {
      k.fails++;
      k.passedAfter = false;
    } else if (run.outcome === "pass" && k.fails > 0) k.passedAfter = true;
    byKind.set(run.kind, k);
  }
  for (const [kind, k] of byKind) if (k.fails >= 2) notes.push(`${KIND_NAMES[kind]} failed ${k.fails} times${k.passedAfter ? ", passing after the last failure" : ", and not passed since the last failure"}`);
  const many = recap.edited.filter((f) => f.edits >= 6).sort((a, b) => b.edits - a.edits);
  if (many.length > 0) notes.push(`${plural(many.length, "file")} edited 6 or more times (${some(many.map((f) => `${f.path} ${f.edits}×`))})`);
  if (recap.failedEdits > 0) notes.push(`${plural(recap.failedEdits, "edit")} failed`);
  if (recap.failedCommands > 0) notes.push(`${plural(recap.failedCommands, "command")} exited with an error`);
  if (notes.length === 0) return undefined;
  return { id: "rework", status: "note", label: "Where it struggled", detail: `${notes.join("; ")}.`, files: many.map((f) => f.path) };
}

/** The checklist for a recap (see the module comment). Items that do not apply are left out. */
export function reviewOf(recap: Recap): Review {
  const changed = changedFiles(recap).filter((f) => !f.deleted || isTestPath(f.path));
  const code = changed.filter((f) => !f.deleted && isCodePath(f.path));
  const tests = changed.filter((f) => isTestPath(f.path));
  const items = [
    recap.source === "git" ? undefined : testsItem(recap, code),
    recap.source === "git" ? undefined : checksItem(recap),
    testsWithCodeItem(code, tests),
    weakenedItem(tests, recap.source),
    scopeItem(recap),
    sensitiveItem(recap),
    commandsItem(recap),
    recap.source === "git" ? undefined : reworkItem(recap),
  ].filter((i): i is ReviewItem => !!i);
  return {
    items,
    look: items.filter((i) => i.status === "look").length,
    ok: items.filter((i) => i.status === "ok").length,
    unknown: items.filter((i) => i.status === "unknown").length,
  };
}

/** The headline count: "3 to look at, 4 fine, 1 unknown". */
export function reviewCounts(review: Pick<Review, "look" | "ok" | "unknown">): string {
  return [
    review.look > 0 ? `${review.look} to look at` : "nothing to look at",
    review.ok > 0 ? `${review.ok} fine` : "",
    review.unknown > 0 ? `${review.unknown} unknown` : "",
  ].filter(Boolean).join(", ");
}

const MARK: Record<ReviewStatus, string> = { look: "!", ok: "✓", unknown: "?", note: "·" };

/** The checklist for a terminal: one line per question, with the command when there is one. */
export function reviewText(review: Review): string[] {
  if (review.items.length === 0) return [];
  const out = [`Before you trust it (${reviewCounts(review)}):`];
  for (const item of review.items) {
    const files = item.files && item.files.length > 0 && !item.detail.includes(item.files[0]!) ? ` ${some(item.files)}.` : "";
    out.push(`  ${MARK[item.status]} ${item.label}: ${item.detail}${files}${item.command ? `  [${item.command}]` : ""}`);
  }
  return out;
}
