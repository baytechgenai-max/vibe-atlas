/**
 * The stage view host: mounts the selected `View` into `#view`, routes its events, repaints it
 * and owns the Save-the-image button. `app.ts` keeps the state wiring; this module keeps the
 * mount/dispose lifecycle in one place.
 */
import type { ViewRegistry } from "../core/registry.ts";
import type { View, ViewEvent } from "../core/view.ts";
import type { Source } from "../source.ts";
import type { Store } from "./store.ts";
import { viewProps } from "./selectors.ts";

export interface StageDeps {
  host: HTMLElement;
  registry: ViewRegistry;
  store: Store;
  source: Source;
  saveButton: HTMLButtonElement;
  reducedMotion(): boolean;
  emit(event: ViewEvent): void;
  announce(text: string): void;
}

export interface Stage {
  /** Mounts the current view when the id changed; otherwise a no-op. */
  mount(): void;
  view(): View | null;
  /** Full repaint with fresh props; used after theme and motion changes. */
  repaint(): void;
  /** The stage may have resized: views that can tell repaint only when it really did. */
  resize(): void;
  /** Hide Save when the view cannot export or the host declines downloads. */
  syncSave(): void;
  saveImage(): void;
}

export function createStage(deps: StageDeps): Stage {
  const { host, registry, store, source, saveButton } = deps;
  let view: View | null = null;
  let mountedId: string | null = null;

  function syncSave(): void {
    saveButton.hidden = !source.capabilities.saveImage || typeof view?.exportImage !== "function";
  }

  function mount(): void {
    const state = store.get();
    if (view && mountedId === state.viewId) return;
    view?.dispose();
    view = null;
    const definition = registry.get(state.viewId) ?? registry.get("treemap");
    if (!definition) return;
    if (definition.id !== state.viewId) store.set({ viewId: definition.id });
    mountedId = definition.id;
    const created = definition.create();
    view = created;
    created.mount({
      host,
      emit: deps.emit,
      requestFrame: (callback) => window.requestAnimationFrame(callback),
      cancelFrame: (id) => window.cancelAnimationFrame(id),
    });
    syncSave();
  }

  function repaint(): void {
    const props = viewProps(store.get(), deps.reducedMotion());
    if (props && view) view.render(props);
  }

  function resize(): void {
    const props = viewProps(store.get(), deps.reducedMotion());
    if (!props || !view) return;
    if (view.resize) view.resize(props);
    else view.render(props);
  }

  function saveImage(): void {
    const image = view?.exportImage?.();
    if (!image || !source.saveImage) return;
    saveButton.classList.add("busy");
    void source.saveImage(image.name, image.base64).then((ok) => {
      saveButton.classList.remove("busy");
      if (!ok) saveButton.hidden = true; // this host declines downloads
      deps.announce(ok ? "Image saved." : "This host does not allow downloads.");
    });
  }

  return { mount, view: () => view, repaint, resize, syncSave, saveImage };
}
