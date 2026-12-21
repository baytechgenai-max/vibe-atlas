/**
 * `vibe-atlas recap --markdown` and `recap --export recap.md`: the review of a session as GitHub
 * Markdown, to paste into a pull request description or comment (`gh pr comment --body-file -`).
 * A pull request cannot carry an HTML attachment; Markdown is what a reviewer sees there.
 *
 * Same rules as the HTML export (`recap-export.ts`): paths relative to the folder (a home folder
 * `~`, elsewhere outside relative to the folder), counts, flags and times. Never a prompt, a title
 * the agent gave the session, a line of a file, a command line or an absolute path into a home
 * folder; secrets masked in every string.
 */
import os from "node:os";
import { AGENT, scrub, sharedPaths, sharedReview, STATUS_WORDS } from "./recap-export.ts";
import { reviewCounts } from "./session-review.ts";
import { rangeNotes, rangeText } from "./git-range.ts";
import { commitsText, type Recap, type RecapFile } from "./session-recap.ts";

export interface MarkdownOptions {
  home?: string;
  version?: string;
  /** Most files listed in the table (default 50). */
  maxFiles?: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Text safe in a Markdown table cell: no newline, `|` escaped, HTML and emphasis characters neutralized. */
function cell(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").replace(/[\\`*_[\]<>|#~]/g, (c) => `\\${c}`);
}

/** A path as inline code, safe in a table cell (GFM needs `\|` even inside code). */
function code(text: string): string {
  const clean = text.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");
  const fence = clean.includes("`") ? "``" : "`";
  return `${fence}${fence === "``" ? " " : ""}${clean}${fence === "``" ? " " : ""}${fence}`;
}

/** The review as GitHub Markdown (see the module comment for what it holds). */
export function exportMarkdown(recap: Recap, options: MarkdownOptions = {}): string {
  const home = options.home ?? os.homedir();
  const max = options.maxFiles ?? 50;
  const paths = sharedPaths(recap, home);
  const shown = (f: RecapFile) => paths.get(f.path) ?? scrub(f.path, home);
  const { review, items } = sharedReview(recap, home);
  const out: string[] = [];
  const span = recap.start !== undefined && recap.end !== undefined ? `, ${duration(recap.end - recap.start)}` : "";
  const calls = recap.source === "git" ? "" : `, ${plural(recap.toolCalls, "tool call")}${recap.subagents ? ` incl. ${plural(recap.subagents, "sub-agent")}` : ""}`;
  out.push(recap.range ? "### Pull request review (from git)" : recap.source === "git" ? "### Changes in git: review" : `### ${AGENT[recap.source]} session review${span}${calls}`);
  out.push("");
  const total = recap.edited.reduce((t, f) => ({ add: t.add + f.added, del: t.del + f.removed }), { add: 0, del: 0 });
  const created = recap.edited.filter((f) => f.created).length;
  const parts = [
    `${plural(recap.edited.length, "file")} ${recap.source === "git" ? "changed" : "edited"} (${created} new), +${total.add} −${total.del} lines`,
    recap.byCommands && !recap.byCommands.reason ? `${plural(recap.byCommands.files.length, "file")} changed by shell commands (from git)` : "",
    recap.outside.length ? `${plural(recap.outside.length, "file")} outside the folder` : "",
  ].filter(Boolean);
  out.push(`${parts.join(" · ")}.`);
  if (recap.range) {
    // A pull request (`recap --git --base`): which commits, and where the changes landed.
    out.push("");
    out.push([`${cell(rangeText(recap.range))}.`, ...rangeNotes(recap.range).map(cell)].join(" "));
    if (recap.areas.length > 0) {
      out.push("");
      const shownAreas = recap.areas.slice(0, 8).map((a) => `${code(scrub(a.area, home))} ${plural(a.files, "file")} +${a.added} −${a.removed}`);
      out.push(`Areas: ${shownAreas.join(" · ")}${recap.areas.length > 8 ? ` · ${plural(recap.areas.length - 8, "more area")}` : ""}.`);
    }
  }
  if (items.length > 0) {
    out.push("");
    out.push(`**Before you trust it** (${reviewCounts(review)}):`);
    out.push("");
    out.push("| | Check | Answer |");
    out.push("|---|---|---|");
    for (const item of items) {
      const files = item.files.length && !item.detail.includes(item.files[0]!) ? ` ${item.files.slice(0, 6).map(code).join(", ")}${item.files.length > 6 ? `, +${item.files.length - 6} more` : ""}` : "";
      out.push(`| **${STATUS_WORDS[item.status]}** | ${cell(item.label)} | ${cell(item.detail)}${files} |`);
    }
  }
  const table = (title: string, list: readonly RecapFile[], extra: (f: RecapFile) => string[] = () => []) => {
    if (list.length === 0) return;
    out.push("");
    out.push(`<details><summary>${title} (${list.length})</summary>`);
    out.push("");
    out.push("| File | + | − | Notes |");
    out.push("|---|--:|--:|---|");
    for (const f of list.slice(0, max)) {
      const notes = [f.deleted ? "deleted" : f.created ? "new" : "", f.edits > 1 ? `${f.edits} edits` : "", f.test ? "test" : "", ...extra(f), f.risk ?? ""].filter(Boolean);
      out.push(`| ${code(shown(f))} | ${f.added} | ${f.removed} | ${cell(scrub(notes.join("; "), home))} |`);
    }
    if (list.length > max) out.push(`| … ${list.length - max} more | | | |`);
    out.push("");
    out.push("</details>");
  };
  table(recap.source === "git" ? "Changed files" : "Edited files", recap.edited, (f) => (f.dirty === false && recap.source !== "git" && recap.source !== "aider" ? ["committed or undone since"] : []));
  table("Changed by shell commands, not by edit tools (from git)", recap.byCommands?.files ?? [], (f) => [f.committed ? "committed" : ""]);
  const commits = recap.byCommands && !recap.byCommands.reason ? commitsText(recap.byCommands).trim() : "";
  if (commits) {
    out.push("");
    out.push(`<sub>${cell(commits)}</sub>`);
  }
  table("Outside the folder", recap.outside);
  out.push("");
  out.push(
    `<sub>Made with \`vibe-atlas recap\`${options.version ? ` ${options.version}` : ""} ${recap.source === "git" ? "from git" : "from the agent's own transcript"}. ` +
      "Paths, counts and flags only: no prompts, file contents or command lines; secrets masked.</sub>",
  );
  return `${out.join("\n")}\n`;
}
