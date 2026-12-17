/**
 * The one mutable UI state. Immutable updates: every `set` produces a new object, so
 * subscribers can compare references and views can memoize on them.
 */
import type { AtlasSnapshot, Highlight } from "../../../backend/src/types.ts";
import type { TreeNode } from "../treemap.ts";
import type { ViewSettings } from "../settings/schema.ts";
import type { Hit, PreviewState } from "../core/view.ts";
import type { LiveHealth } from "../core/live-health.ts";

export type Status = "loading" | "ready" | "error";
export type { PreviewState };

export interface AppState {
  status: Status;
  message: { text: string; isError: boolean } | null;
  snapshot: AtlasSnapshot | null;
  tree: TreeNode | null;
  /** Path of the directory currently displayed; "" is the scanned root. */
  currentPath: string;
  selectedPath: string | null;
  hover: Hit | null;
  viewId: string;
  highlights: ReadonlyMap<string, Highlight>;
  highlightSignature: string;
  settings: ViewSettings;
  preview: PreviewState | null;
  rescanning: boolean;
  /** Health of highlight polling; `paused` makes the toolbar offer Retry. */
  liveHealth: LiveHealth;
  /** The poll gap being waited out while healthy, in ms; 0 until the poller reports one. */
  liveCadenceMs: number;
  /** Why live updates paused, shown in the note bar; "" (or absent) when there is nothing to say. */
  liveIssue?: string;
  /** The first-run live hint in the note bar until the first pulse; "" (or absent) for none. */
  liveHint?: string;
  /**
   * `recap --open`: the session replay's marks for the playhead while the replay is shown; the
   * view, legend, hover card and panel show these instead of `highlights`. Null (or absent) otherwise.
   */
  replayHighlights?: ReadonlyMap<string, Highlight> | null;
}

export interface Store {
  get(): AppState;
  set(patch: Partial<AppState>): void;
  subscribe(listener: (next: AppState, prev: AppState) => void): () => void;
}

export function createStore(initial: AppState): Store {
  let state = initial;
  const listeners = new Set<(next: AppState, prev: AppState) => void>();
  return {
    get: () => state,
    set(patch) {
      const prev = state;
      state = { ...state, ...patch };
      for (const listener of listeners) listener(state, prev);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
