/**
 * State transitions that touch the source or the snapshot: zoom, selection, previews, rescan,
 * highlight polling callbacks. No DOM, no components: the controller only writes the store and
 * talks to the `Source`, so it stays testable and the chrome can re-render from state alone.
 */
import { FLAG_DIRTY, type AtlasSnapshot, type Highlight } from "../../../backend/src/types.ts";
import { EMPTY_NOTE, scanNotes } from "../../../backend/src/scan-notes.ts";
import { buildTree, findNode, leaves } from "../treemap.ts";
import type { Source, ViewHint } from "../source.ts";
import type { SettingsLayer, ViewSettings } from "../settings/schema.ts";
import type { Store } from "./store.ts";
import { currentNode, filterState, subtreeStats } from "./selectors.ts";
import { num } from "../core/format.ts";

export interface SettingsControl {
  get(): ViewSettings;
  patch(patch: SettingsLayer, origin: "user" | "embed"): void;
  reset(): void;
  subscribe(listener: (next: ViewSettings, prev: ViewSettings) => void): () => void;
}

export interface ControllerDeps {
  store: Store;
  source: Source;
  settings: SettingsControl;
  announce(text: string): void;
  reducedMotion(): boolean;
}

export interface Controller {
  zoom(path: string): void;
  zoomUp(): void;
  select(path: string | null): void;
  focusPath(path: string): void;
  setSnapshot(snapshot: AtlasSnapshot, hint: ViewHint): void;
  reload(): void;
  applyHighlights(list: Highlight[]): void;
  firstMatch(): string | null;
}

/** A live pulse (`changed`) or a read the Claude Code hook reported (`live`): it fades out on its own. */
export function fades(h: Highlight): boolean {
  return h.kind === "changed" || h.live === true;
}

function highlightSignature(list: Highlight[]): string {
  // A live pulse is new each time its file changes again: its time is part of what it says.
  return list
    .map((h) => `${h.path}|${h.kind}|${h.note ?? ""}${fades(h) ? `|${h.at}` : ""}`)
    .join("\n");
}

/** After a live change, the map itself (new files, line counts, uncommitted marks) is refreshed this long later. */
export const LIVE_REFRESH_MS = 1500;
/** ...and at most this often while changes keep coming. */
export const LIVE_REFRESH_GAP_MS = 10_000;

/**
 * Live pulses fade on the view's clock, from when the view first saw them, not from the server's
 * `at`: a host's polls can arrive seconds late, and the two clocks need not agree. Returns the
 * list with each fading highlight's (`changed`, or a hook read) `at` replaced by that local time,
 * and whether a new change (not a read) is among them.
 */
export function localizePulses(
  list: Highlight[],
  seen: Map<string, { serverAt: number; localAt: number }>,
  now: number,
): { list: Highlight[]; fresh: boolean } {
  let fresh = false;
  const live = new Set<string>();
  const out = list.map((h) => {
    if (!fades(h)) return h;
    live.add(h.path);
    let entry = seen.get(h.path);
    if (!entry || entry.serverAt !== h.at) {
      entry = { serverAt: h.at, localAt: now };
      seen.set(h.path, entry);
      // A read changed nothing on disk: only a new change asks for a map refresh.
      if (h.kind === "changed") fresh = true;
    }
    return { ...h, at: entry.localAt };
  });
  for (const path of seen.keys()) if (!live.has(path)) seen.delete(path);
  return { list: out, fresh };
}

function validColorBy(value: unknown): value is ViewSettings["colorBy"] {
  return value === "language" || value === "churn" || value === "age";
}

export function createController(deps: ControllerDeps): Controller {
  const { store, source, settings, announce } = deps;

  let previewTicket = 0;
  let lastReload = 0;
  const seenPulses = new Map<string, { serverAt: number; localAt: number }>();
  let liveRefresh: ReturnType<typeof setTimeout> | undefined;

  /**
   * A live change arrived: refresh the map a little later (so a burst of edits costs one read),
   * at most every {@link LIVE_REFRESH_GAP_MS}, without the rescan button's busy state.
   */
  function scheduleLiveRefresh(): void {
    if (liveRefresh !== undefined) return;
    const wait = Math.max(LIVE_REFRESH_MS, lastReload + LIVE_REFRESH_GAP_MS - Date.now());
    liveRefresh = setTimeout(() => {
      liveRefresh = undefined;
      const state = store.get();
      if (!state.snapshot || state.rescanning) return;
      lastReload = Date.now();
      source.reload(state.snapshot.root).then(
        (next) => setSnapshot(next, {}),
        (error: unknown) => console.warn("[vibe-atlas] live refresh failed", error),
      );
    }, wait);
  }

  function zoom(path: string): void {
    const state = store.get();
    if (!state.tree) return;
    const node = findNode(state.tree, path);
    const directory = node.file ? (node.parent ?? state.tree) : node;
    if (directory === currentNode(state) && node.file) return;
    store.set({ currentPath: directory.path, hover: null });
    const counts = subtreeStats(store.get());
    announce(`Opened ${directory.path || state.snapshot!.name}: ${num(counts.files)} files, ${num(counts.lines)} lines.`);
  }

  function zoomUp(): void {
    const current = currentNode(store.get());
    if (current?.parent) zoom(current.parent.path);
  }

  function select(path: string | null): void {
    const state = store.get();
    if (!path || !state.snapshot || !state.tree) {
      previewTicket++;
      store.set({ selectedPath: null, preview: null });
      announce("Details closed.");
      return;
    }
    const node = findNode(state.tree, path);
    if (!node.file) {
      zoom(path);
      return;
    }
    store.set({ selectedPath: path, preview: null });
    source.noteSelection?.(`The user is looking at ${path} on the Vibe Atlas map of ${state.snapshot.name}.`);
    const language = state.snapshot.languages[node.file[3]]?.name ?? "unknown language";
    const dirty = (node.file[6] & FLAG_DIRTY) !== 0 ? ", uncommitted" : "";
    announce(`${path}, ${language}, ${num(node.file[1])} lines${dirty}.`);

    const ticket = ++previewTicket;
    store.set({ preview: { path, status: "loading", text: "" } });
    source.preview(state.snapshot.root, path).then(
      (preview) => {
        if (ticket !== previewTicket) return;
        const text = preview.binary
          ? "Binary file. No preview."
          : preview.lines.length === 0
            ? "This file is empty."
            : preview.lines.join("\n") + (preview.truncated ? "\n…" : "");
        store.set({ preview: { path, status: "ready", text } });
      },
      (error: unknown) => {
        if (ticket !== previewTicket) return;
        store.set({
          preview: {
            path,
            status: "error",
            text: `Preview unavailable: ${error instanceof Error ? error.message : String(error)}`,
          },
        });
      },
    );
  }

  function focusPath(path: string): void {
    const state = store.get();
    if (!state.tree) return;
    const node = findNode(state.tree, path);
    if (node.file) {
      zoom(node.parent?.path ?? "");
      select(path);
    } else {
      zoom(path);
    }
  }

  function setSnapshot(next: AtlasSnapshot, hint: ViewHint): void {
    const state = store.get();
    // A refresh of the same folder keeps near-tied siblings in place, so the map does not jump.
    const tree = buildTree(next.files, state.snapshot?.root === next.root ? state.tree : null);
    const local = localizePulses(next.highlights, seenPulses, Date.now()).list;
    const highlights = new Map(local.map((highlight) => [highlight.path, highlight]));
    const signature = highlightSignature(next.highlights);
    let currentPath = state.currentPath;
    let selectedPath = state.selectedPath;

    if (hint.focus) {
      const target = findNode(tree, hint.focus);
      currentPath = target.file ? (target.parent?.path ?? "") : target.path;
      selectedPath = target.file ? target.path : null;
    } else {
      const current = findNode(tree, currentPath);
      currentPath = current.file ? (current.parent?.path ?? "") : current.path;
      if (selectedPath && findNode(tree, selectedPath).path !== selectedPath) selectedPath = null;
    }
    if (hint.view === "overview" || hint.view === "review" || hint.view === "onboarding") {
      settings.patch({ view: hint.view }, "embed");
    }
    if (validColorBy(hint.colorBy)) settings.patch({ colorBy: hint.colorBy }, "embed");

    store.set({
      status: "ready",
      snapshot: next,
      tree,
      currentPath,
      selectedPath,
      highlights,
      highlightSignature: signature,
      preview: null,
      settings: settings.get(),
      // An empty map says why and what to try (empty folder, nothing readable), not just "no files".
      message: next.files.length === 0 ? { text: scanNotes(next.totals).join(" ") || EMPTY_NOTE, isError: false } : null,
    });
    if (selectedPath) select(selectedPath);
  }

  function reload(): void {
    const state = store.get();
    if (!state.snapshot || state.rescanning) return;
    lastReload = Date.now();
    store.set({ rescanning: true });
    source
      .reload(state.snapshot.root)
      .then((next) => setSnapshot(next, {}))
      .catch((error: unknown) => {
        console.warn("[vibe-atlas] rescan failed", error);
        const text = `Rescan failed: ${error instanceof Error ? error.message : String(error)}`;
        announce(text);
        if (store.get().snapshot) {
          store.set({ message: { text, isError: true } });
          window.setTimeout(() => {
            // Only clear the banner this timer created, not a newer one.
            if (store.get().message?.text === text) store.set({ message: null });
          }, 6000);
        }
      })
      .finally(() => store.set({ rescanning: false }));
  }

  function applyHighlights(list: Highlight[]): void {
    const state = store.get();
    const signature = highlightSignature(list);
    if (signature === state.highlightSignature || !state.tree) return;
    const local = localizePulses(list, seenPulses, Date.now());
    const highlights = new Map(local.list.map((highlight) => [highlight.path, highlight]));
    store.set({ highlights, highlightSignature: signature });
    // A read of a file the map leaves out (ignored, past the cap) is not a reason to reload.
    const unknown = list.some((highlight) => !highlight.live && findNode(state.tree!, highlight.path).path !== highlight.path);
    if (unknown && Date.now() - lastReload > 10_000) {
      reload();
    } else if (local.fresh || unknown) {
      // A new file inside the 10 s window still gets its tile, a little later.
      scheduleLiveRefresh();
    }
  }

  function firstMatch(): string | null {
    const state = store.get();
    const current = currentNode(state);
    if (!current) return null;
    const filters = filterState(state);
    const match = leaves(current).find(
      (leaf) =>
        (filters.language < 0 || leaf.file![3] === filters.language) &&
        (!filters.text || leaf.path.toLowerCase().includes(filters.text)),
    );
    return match?.path ?? null;
  }

  return { zoom, zoomUp, select, focusPath, setSnapshot, reload, applyHighlights, firstMatch };
}
