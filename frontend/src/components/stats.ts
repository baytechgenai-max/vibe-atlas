/**
 * The one-line summary beside the breadcrumb: file and line counts, branch (or no git), uncommitted
 * files, files left out (past the cap or unreadable) and the active filter's match count.
 */
import { num } from "../core/format.ts";

export interface StatsInput {
  files: number;
  lines: number;
  matches: number;
  filtering: boolean;
  branch: string;
  dirty: number;
  truncated: number;
  /** Paths the scan was not allowed to read. */
  unreadable: number;
  /** The folder is not in a git repository: say so up front, before Churn or Age look broken. */
  notGit?: boolean;
}

export function statsText(input: StatsInput): string {
  const parts = [`${num(input.files)} file${input.files === 1 ? "" : "s"}`, `${num(input.lines)} line${input.lines === 1 ? "" : "s"}`];
  if (input.filtering) parts.unshift(`${num(input.matches)} match${input.matches === 1 ? "" : "es"}`);
  if (input.branch) parts.push(input.branch);
  else if (input.notGit) parts.push("not a git repo");
  if (input.dirty) parts.push(`${input.dirty} uncommitted`);
  if (input.truncated) parts.push(`${num(input.truncated)} not drawn`);
  if (input.unreadable) parts.push(`${num(input.unreadable)} unreadable`);
  return parts.join(" · ");
}

export function createStats(root: HTMLElement): { render(input: StatsInput): void } {
  let last = "";
  return {
    render(input) {
      const text = statsText(input);
      if (text !== last) {
        last = text;
        root.textContent = text;
      }
    },
  };
}
