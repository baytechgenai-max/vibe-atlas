/**
 * What a scan left out, in words a person can act on. Pure (types only), so the server's text
 * summary and the view share it and always say the same thing.
 */
import type { AtlasTotals } from "./types.ts";

const n = (count: number) => count.toLocaleString("en-US");

/** Why a scan found no files at all, and what to try. */
export const EMPTY_NOTE =
  "Nothing to map here. The folder is empty, or holds only files git ignores and dependency or build " +
  "folders (node_modules, dist, build…), which are skipped. Map the folder that holds the source code.";

/** Permission problems: how many paths, what happened to them, what to do. */
export function unreadableNote(count: number): string {
  return (
    `${n(count)} ${count === 1 ? "file or folder" : "files or folders"} could not be read (permission denied), ` +
    "so they are missing or drawn without line counts. Check their permissions and rescan."
  );
}

/** The file cap: how many are drawn, how many are not, and how to draw more. */
export function truncatedNote(drawn: number, left: number): string {
  return (
    `The map draws the ${n(drawn)} largest files and leaves out ${n(left)} more, to stay fast. ` +
    "Start vibe-atlas with --max-files <n> to draw more, or map a subfolder."
  );
}

/** Everything worth saying about what a scan left out, most important first. */
export function scanNotes(totals: AtlasTotals): string[] {
  const notes: string[] = [];
  if (totals.files === 0 && !totals.unreadable && !totals.truncated) notes.push(EMPTY_NOTE);
  if (totals.unreadable) notes.push(unreadableNote(totals.unreadable));
  if (totals.truncated) notes.push(truncatedNote(totals.files, totals.truncated));
  return notes;
}
