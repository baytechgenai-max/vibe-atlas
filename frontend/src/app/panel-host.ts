/**
 * File-details panel lifecycle: open on selection, refresh while open, and return focus where
 * it came from on close. The panel component renders the content; this owns the when.
 */
import { findNode } from "../treemap.ts";
import type { Source } from "../source.ts";
import { createPanel } from "../components/panel.ts";
import type { AppState } from "./store.ts";
import { shownHighlights } from "./selectors.ts";

export interface PanelHostDeps {
  root: HTMLElement;
  stage: HTMLElement;
  source: Source;
  select(path: string | null): void;
  zoom(path: string): void;
}

export interface PanelHost {
  render(state: AppState): void;
}

export function createPanelHost(deps: PanelHostDeps): PanelHost {
  const { root, stage, source } = deps;
  const panel = createPanel(root, {
    onClose: () => deps.select(null),
    onAsk: (prompt) => (source.ask ? source.ask(prompt) : Promise.resolve(false)),
    onOpenFolder: deps.zoom,
  });
  let open = false;
  let origin: HTMLElement | null = null;

  function render(state: AppState): void {
    const node =
      state.selectedPath && state.snapshot && state.tree
        ? findNode(state.tree, state.selectedPath)
        : null;
    if (!node?.file) {
      if (open) {
        panel.hide();
        open = false;
        const previous = origin;
        origin = null;
        if (previous?.isConnected) previous.focus();
        else stage.focus();
      }
      return;
    }
    if (!open) origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.hidden = false;
    panel.render({
      snapshot: state.snapshot!,
      path: node.path,
      name: node.name,
      file: node.file,
      highlight: shownHighlights(state).get(node.path) ?? null,
      preview: state.preview,
      canAsk: source.capabilities.ask,
    });
    if (!open) {
      open = true;
      root.querySelector<HTMLElement>("#panel-close")?.focus();
    }
  }

  return { render };
}
