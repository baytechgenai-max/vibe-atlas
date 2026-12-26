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

/**
 * Whether a key event belongs to a form field rather than the map: text fields and the settings
 * popover's `<select>` use letters (type-ahead), Backspace and Alt+Arrow themselves, so the global
 * shortcuts must leave those keys alone while one has focus.
 */
export function isTypingTarget(tagName: string | undefined, contentEditable: boolean | undefined): boolean {
  return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT" || contentEditable === true;
}

export function installKeyboard(deps: KeyboardDeps): void {
  const { store, settings, search, stage } = deps;

  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    const typing = isTypingTarget(target?.tagName, target?.isContentEditable);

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
    if (event.key === "ArrowLeft" && event.altKey && !typing) {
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
