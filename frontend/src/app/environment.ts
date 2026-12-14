/**
 * The page environment the app reacts to: reduced-motion and color-scheme preferences, stage
 * resizes, host rewrites of the theme attributes, tab visibility and network recovery. Also
 * owns theme application, since the color-scheme query feeds it.
 */
import type { ViewSettings } from "../settings/schema.ts";
import type { Source } from "../source.ts";
import { resolveTheme } from "../core/theme.ts";
import type { SettingsControl } from "./controller.ts";

export interface EnvironmentDeps {
  stage: HTMLElement;
  source: Source;
  settings: SettingsControl;
  /** Chrome hook run after the document attributes are written. */
  onSettingsApplied(next: ViewSettings): void;
  /** Reduced motion flipped; refresh anything that read it. */
  onMotionChange(): void;
  /** Coalesced full repaint of the mounted view. */
  repaint(): void;
  /** Coalesced resize check of the mounted view; cheaper than `repaint` when nothing moved. */
  resized(): void;
  /** The tab became visible or the network came back. */
  onResume(): void;
}

export interface Environment {
  reducedMotion(): boolean;
  applyTheme(next: ViewSettings): void;
}

export function watchEnvironment(deps: EnvironmentDeps): Environment {
  const { source, settings } = deps;
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const colorSchemeQuery = window.matchMedia("(prefers-color-scheme: light)");
  let reducedMotion = reducedMotionQuery.matches;

  function applyTheme(next: ViewSettings): void {
    const root = document.documentElement;
    const theme = resolveTheme(next.theme, source.hostTheme?.() ?? null, colorSchemeQuery.matches);
    // Same-value writes still queue mutation records; guard them so the observer cannot
    // trigger a second full repaint for an unchanged theme.
    if (root.dataset.theme !== theme) root.dataset.theme = theme;
    if (root.style.colorScheme !== theme) root.style.colorScheme = theme;
    if (root.dataset.density !== next.density) root.dataset.density = next.density;
    deps.onSettingsApplied(next);
  }

  reducedMotionQuery.addEventListener("change", (event) => {
    reducedMotion = event.matches;
    deps.onMotionChange();
    deps.repaint();
  });

  colorSchemeQuery.addEventListener("change", () => {
    applyTheme(settings.get());
    deps.repaint();
  });

  new ResizeObserver(() => deps.resized()).observe(deps.stage);
  new MutationObserver(() => {
    // A host context change can rewrite `data-theme` and its inline color-scheme; an explicit
    // user choice wins both back.
    const chosen = settings.get().theme;
    if (chosen !== "auto") {
      const root = document.documentElement;
      if (root.dataset.theme !== chosen) root.dataset.theme = chosen;
      if (root.style.colorScheme !== chosen) root.style.colorScheme = chosen;
    }
    deps.repaint();
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "style", "class"],
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    deps.repaint();
    // A paused poller was most likely paused by a sleeping tab or a dropped connection.
    deps.onResume();
  });
  window.addEventListener("online", deps.onResume);

  return { reducedMotion: () => reducedMotion, applyTheme };
}
