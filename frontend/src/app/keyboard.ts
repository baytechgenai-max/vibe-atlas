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
  announce(text: string): void;
}

export type EscapeStep = "popover" | "panel" | "filters" | "up";

export interface EscapeState {
  popoverOpen: boolean;
  panelOpen: boolean;
  hasFilters: boolean;
  hasCurrentPath: boolean;
}

/**
 * What Escape closes, innermost first: the settings dialog, then the file details panel (a
 * dialog over the map), then the filters, then it goes up a folder. An open panel used to be
 * skipped while a filter was active: Escape cleared the filter, left the panel open and moved
 * focus to the stage instead of back to the row that opened the panel.
 */
export function escapeStep(state: EscapeState): EscapeStep | null {
  if (state.popoverOpen) return "popover";
  if (state.panelOpen) return "panel";
  if (state.hasFilters) return "filters";
  if (state.hasCurrentPath) return "up";
  return null;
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
      const step = escapeStep({
        popoverOpen: deps.popoverOpen(),
        panelOpen: state.selectedPath !== null,
        hasFilters: Boolean(state.settings.filters.query || state.settings.filters.language),
        hasCurrentPath: Boolean(state.currentPath),
      });
      if (step === "popover") {
        deps.closePopover();
        deps.focusSettings();
      } else if (step === "panel") {
        // The panel host closes it and hands focus back to the row (or map spot) that opened it.
        deps.select(null);
      } else if (step === "filters") {
        settings.patch({ filters: { query: "", language: null } }, "user");
        search.value = "";
        stage.focus();
        deps.announce("Filters cleared.");
      } else if (step === "up") {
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
