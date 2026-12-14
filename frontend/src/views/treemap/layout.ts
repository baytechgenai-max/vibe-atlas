/**
 * Treemap geometry: turn `ViewProps.current` into laid-out file and directory nodes plus the
 * path index. Paint, overlay and hit-testing all consume the same layout, so they cannot drift.
 */
import { directories, leaves, layoutTree, type TreeNode } from "../../treemap.ts";
import type { Hit, ViewProps } from "../../core/view.ts";
import { microCluster } from "./micro.ts";

export const HEADER = 16;
export const PAD = 2;
export const COMPACT_HEADER = 14;
export const COMPACT_PAD = 1;

export interface TreemapLayout {
  /** The displayed directory; micro files directly inside it stay pointable. */
  root: TreeNode;
  width: number;
  height: number;
  header: number;
  pad: number;
  files: TreeNode[];
  dirs: TreeNode[];
  index: Map<string, TreeNode>;
}

export function layoutTreemap(props: ViewProps, width: number, height: number): TreemapLayout {
  const compact = props.density === "compact";
  const header = compact ? COMPACT_HEADER : HEADER;
  const pad = compact ? COMPACT_PAD : PAD;
  layoutTree(props.current, 0, 0, width, height, { header, pad });

  const files = leaves(props.current);
  const dirs = directories(props.current);
  const index = new Map<string, TreeNode>();
  for (const node of dirs) index.set(node.path, node);
  for (const node of files) index.set(node.path, node);
  return { root: props.current, width, height, header, pad, files, dirs, index };
}

export function hitTestLayout(layout: Pick<TreemapLayout, "root" | "dirs" | "files" | "pad" | "header">, x: number, y: number): Hit | null {
  for (const dir of layout.dirs) {
    if (
      dir.header &&
      x >= dir.x &&
      x < dir.x + dir.w &&
      y >= dir.y &&
      y < dir.y + layout.pad + layout.header
    ) {
      return { path: dir.path, kind: "dir" };
    }
  }
  for (const file of layout.files) {
    if (x >= file.x && x < file.x + file.w && y >= file.y && y < file.y + file.h) {
      // Micro tiles are not aimable: they resolve to their directory, which a click opens.
      const cluster = microCluster(file, layout.root);
      return cluster ? { path: cluster.path, kind: "dir", micro: true } : { path: file.path, kind: "file" };
    }
  }
  return null;
}
