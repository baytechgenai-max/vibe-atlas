/**
 * The contract every map renderer implements, so the treemap, the list and future layouts
 * are interchangeable. A view draws `ViewProps` and emits `ViewEvent`s; it never fetches,
 * never touches settings storage and never looks at the source.
 */
import type { AtlasSnapshot, Highlight } from "../../../backend/src/types.ts";
import type { TreeNode } from "../treemap.ts";
import type { ColorBy, Density } from "../settings/schema.ts";

/** A path the user can point at: a file tile or a directory header. */
export interface Hit {
  path: string;
  kind: "file" | "dir";
  /** A directory reached through one of its micro tiles rather than its header. */
  micro?: boolean;
}

export type ViewEvent =
  /** `peek` comes from a touch long-press: show the card now, above the finger. */
  | { type: "hover"; hit: Hit | null; x: number; y: number; peek?: boolean }
  /** Keyboard focus moved on the map; x/y anchor the card under the focused target. */
  | { type: "focus"; hit: Hit; x: number; y: number }
  | { type: "activate"; hit: Hit; x: number; y: number }
  | { type: "open"; hit: Hit }
  | { type: "blank" };

export interface ViewFilters {
  /** Lower-case path needle; empty means no path filter. */
  text: string;
  /** Index into `snapshot.languages`; -1 means every language. */
  language: number;
}

/** Everything a view may draw. Nothing else is reachable from a view. */
export interface ViewProps {
  snapshot: AtlasSnapshot;
  /** Full tree; the view shows `current` inside it. */
  tree: TreeNode;
  /** Displayed subtree, already laid out by the view. */
  current: TreeNode;
  colorBy: ColorBy;
  density: Density;
  showLabels: boolean;
  filters: ViewFilters;
  highlights: ReadonlyMap<string, Highlight>;
  selected: string | null;
  hovered: Hit | null;
  theme: "light" | "dark";
  reducedMotion: boolean;
  /** The user's animation preference; combined with `reducedMotion` by the renderer. */
  animateHighlights: boolean;
}

export interface ViewContext {
  /** Empty stage element the view owns; append canvases or rows here. */
  host: HTMLElement;
  emit(event: ViewEvent): void;
  /** The shared animation clock; returns a cancellation id the view can pass to `cancelFrame`. */
  requestFrame(callback: (now: number) => void): number;
  cancelFrame(id: number): void;
}

export interface ExportedImage {
  name: string;
  base64: string;
}

/** The file preview shown by the detail panel; owned by the controller, rendered as data. */
export interface PreviewState {
  path: string;
  status: "loading" | "ready" | "error";
  text: string;
}

export interface View {
  mount(context: ViewContext): void;
  /** Full paint: a new snapshot, a different directory, a color or filter change. */
  render(props: ViewProps): void;
  /** Cheap repaint for hover, selection, highlights and theme changes. */
  update(patch: Partial<ViewProps>): void;
  /**
   * The stage may have changed size. A view that paints at a measured size repaints only when
   * the size really differs from its last paint. Optional: without it the stage calls `render`.
   */
  resize?(props: ViewProps): void;
  hitTest(x: number, y: number): Hit | null;
  /** Brings `path` into view when it exists in the current subtree; no-op otherwise. */
  reveal?(path: string): void;
  /** Returns null when this view cannot produce a PNG (for example a DOM list). */
  exportImage?(): ExportedImage | null;
  dispose(): void;
}

export interface ViewDefinition {
  id: string;
  label: string;
  create(): View;
}
