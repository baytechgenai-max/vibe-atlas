/**
 * Spoken descriptions for map targets, used by the polite live region when keyboard focus moves
 * on the canvas: "src/main.ts, 770 lines, TypeScript, uncommitted", or for a cluster of tiles too
 * small to aim at, "src/icons/, small files, 40 files, Enter opens the folder". Pure; no DOM.
 */
import { FLAG_BINARY, FLAG_DIRTY } from "../../../backend/src/types.ts";
import { findNode, leaves } from "../treemap.ts";
import type { Hit } from "../core/view.ts";
import { KIND_LABEL } from "../core/colors.ts";
import { num } from "../core/format.ts";
import type { AppState } from "./store.ts";
import { shownHighlights } from "./selectors.ts";

export function describeHit(state: Pick<AppState, "snapshot" | "tree" | "highlights" | "replayHighlights">, hit: Hit): string {
  if (!state.snapshot || !state.tree) return hit.path;
  const node = findNode(state.tree, hit.path);
  const parts: string[] = [];
  if (node.file && node.path === hit.path) {
    const file = node.file;
    parts.push(hit.path);
    parts.push((file[6] & FLAG_BINARY) !== 0 ? "binary" : `${num(file[1])} line${file[1] === 1 ? "" : "s"}`);
    parts.push(state.snapshot.languages[file[3]]?.name ?? "Other");
    if ((file[6] & FLAG_DIRTY) !== 0) parts.push("uncommitted");
  } else {
    const files = leaves(node).length;
    const count = `${num(files)} file${files === 1 ? "" : "s"}`;
    // A cluster stands for files too small to show; say so, and how to reach them.
    if (hit.micro) parts.push(`${hit.path}/`, `small files, ${count}`, "Enter opens the folder");
    else parts.push(`${hit.path || state.snapshot.name}/`, "folder", count);
  }
  const highlight = shownHighlights(state).get(hit.path);
  if (highlight) parts.push(highlight.kind === "changed" ? "changed on disk" : `agent ${KIND_LABEL[highlight.kind].toLowerCase()}`);
  return parts.join(", ");
}
