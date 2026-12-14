/**
 * Global keyboard shortcuts: the Esc ladder, Backspace/Alt+Left to go up, `/` for search.
 * The list view owns its own arrow keys; this module only handles document-level keys.
 */
import type { SettingsControl } from "./controller.ts";
import type { Store } from "./store.ts";

export interface KeyboardDeps {
  store: Store;
  settings: SettingsControl;
  search: HTMLInputElement;
  stage: HTMLElement;
  zoomUp(): void;
  select(path: string | null): void;
  popoverOpen(): boolean;
  closePopover(): void;
  focusSettings(): void;
}

export function installKeyboard(deps: KeyboardDeps): void {
  const { store, settings, search, stage } = deps;

  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    const typing =
      target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || Boolean(target?.isContentEditable);

    if (event.key === "Escape") {
      const state = store.get();
      if (deps.popoverOpen()) {
        deps.closePopover();
        deps.focusSettings();
      } else if (state.settings.filters.query || state.settings.filters.language) {
        settings.patch({ filters: { query: "", language: null } }, "user");
        search.value = "";
        stage.focus();
      } else if (state.selectedPath) {
        deps.select(null);
      } else if (state.currentPath) {
        deps.zoomUp();
      }
      return;
    }
    if (event.key === "ArrowLeft" && event.altKey) {
      event.preventDefault();
      deps.zoomUp();
      return;
    }
    if (event.key === "Backspace" && !typing && store.get().currentPath) {
      event.preventDefault();
      deps.zoomUp();
      return;
    }
    if (event.key === "/" && !typing) {
      event.preventDefault();
      search.focus();
    }
  });
}
