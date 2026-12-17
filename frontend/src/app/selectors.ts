/**
 * Derived data: resolve the current directory, filter state and statistics once per state
 * change instead of recomputing them in a dozen event handlers. Pure and memoized by state
 * reference (the store always produces a new object).
 */
import { findNode, leaves, type TreeNode } from "../treemap.ts";
import type { ViewFilters, ViewProps } from "../core/view.ts";
import type { AppState } from "./store.ts";
import type { Highlight } from "../../../backend/src/types.ts";

export interface SubtreeStats {
  files: number;
  lines: number;
  matches: number;
  byLanguage: Map<number, number>;
}

let statsCache: { state: AppState; value: SubtreeStats } | null = null;

export function currentNode(state: AppState): TreeNode | null {
  if (!state.tree) return null;
  if (!state.currentPath) return state.tree;
  const node = findNode(state.tree, state.currentPath);
  return node.file ? (node.parent ?? state.tree) : node;
}

export function languageIndexOf(state: AppState): number {
  const name = state.settings.filters.language;
  if (!name || !state.snapshot) return -1;
  return state.snapshot.languages.findIndex((language) => language.name === name);
}

export function filterState(state: AppState): ViewFilters {
  return { text: state.settings.filters.query.trim().toLowerCase(), language: languageIndexOf(state) };
}

export function subtreeStats(state: AppState): SubtreeStats {
  if (statsCache?.state === state) return statsCache.value;
  const current = currentNode(state);
  const value: SubtreeStats = { files: 0, lines: 0, matches: 0, byLanguage: new Map() };
  if (current) {
    const filters = filterState(state);
    for (const leaf of leaves(current)) {
      value.files++;
      value.lines += leaf.file![1];
      value.byLanguage.set(leaf.file![3], (value.byLanguage.get(leaf.file![3]) ?? 0) + leaf.file![1]);
      if (
        (filters.language < 0 || leaf.file![3] === filters.language) &&
        (!filters.text || leaf.path.toLowerCase().includes(filters.text))
      ) {
        value.matches++;
      }
    }
  }
  statsCache = { state, value };
  return value;
}

export function breadcrumbChain(state: AppState): TreeNode[] {
  const chain: TreeNode[] = [];
  for (let node: TreeNode | null | undefined = currentNode(state); node; node = node.parent) chain.unshift(node);
  return chain;
}

export function resolvedTheme(): "light" | "dark" {
  const explicit = document.documentElement.dataset.theme;
  if (explicit === "light" || explicit === "dark") return explicit;
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** The marks the map shows: the session replay's while it is shown, else the live highlights. */
export function shownHighlights(state: Pick<AppState, "highlights" | "replayHighlights">): ReadonlyMap<string, Highlight> {
  return state.replayHighlights ?? state.highlights;
}

export function viewProps(state: AppState, reducedMotion: boolean): ViewProps | null {  const current = currentNode(state);
  if (!state.snapshot || !state.tree || !current) return null;
  return {
    snapshot: state.snapshot,
    tree: state.tree,
    current,
    colorBy: state.settings.colorBy,
    density: state.settings.density,
    showLabels: state.settings.showLabels,
    filters: filterState(state),
    highlights: shownHighlights(state),
    selected: state.selectedPath,
    hovered: state.hover,
    theme: resolvedTheme(),
    reducedMotion,
    animateHighlights: state.settings.animateHighlights,
  };
}
