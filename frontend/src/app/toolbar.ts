/**
 * Toolbar controls that are not view settings: color-by, search, rescan, retry, save and
 * fullscreen. Pure wiring — pressed/busy/hidden states are set by `chrome.sync`.
 */
import type { Source } from "../source.ts";
import type { ViewSettings } from "../settings/schema.ts";
import type { SettingsControl } from "./controller.ts";

export interface ToolbarActions {
  reload(): void;
  retryPolling(): void;
  saveImage(): void;
  toggleFullscreen(): void;
  firstMatch(): string | null;
  select(path: string): void;
}

export interface ToolbarDeps {
  settings: SettingsControl;
  source: Source;
  search: HTMLInputElement;
  rescan: HTMLButtonElement;
  liveRetry: HTMLButtonElement;
  save: HTMLButtonElement;
  fullscreen: HTMLButtonElement;
  colorButtons: readonly HTMLButtonElement[];
  stage: HTMLElement;
  actions: ToolbarActions;
  announce(text: string): void;
}

export function wireToolbar(deps: ToolbarDeps): void {
  const { settings, source, search, actions } = deps;

  for (const button of deps.colorButtons) {
    button.addEventListener("click", () =>
      settings.patch({ colorBy: button.dataset.color as ViewSettings["colorBy"] }, "user"),
    );
  }

  search.addEventListener("input", () => {
    settings.patch(
      { filters: { query: search.value, language: settings.get().filters.language } },
      "user",
    );
  });
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const match = actions.firstMatch();
    if (match) {
      actions.select(match);
      deps.stage.focus();
    } else {
      deps.announce("No files match the filter.");
    }
  });

  deps.rescan.addEventListener("click", actions.reload);
  deps.liveRetry.addEventListener("click", actions.retryPolling);
  deps.save.addEventListener("click", actions.saveImage);

  if (source.capabilities.fullscreen) {
    deps.fullscreen.hidden = false;
    deps.fullscreen.addEventListener("click", actions.toggleFullscreen);
  }
}
