/**
 * The settings dialog in the toolbar. Owns its open state and the outside-click listener;
 * reads nothing from AppState and writes nothing itself — edits go out through `patch`/`reset`.
 */
import type { ViewSettings } from "../settings/schema.ts";

export interface PopoverElements {
  root: HTMLElement;
  button: HTMLButtonElement;
  theme: HTMLSelectElement;
  density: HTMLSelectElement;
  labels: HTMLInputElement;
  legend: HTMLInputElement;
  animate: HTMLInputElement;
  reset: HTMLButtonElement;
}

export interface PopoverOptions {
  /** A form edit; the caller treats these as user-origin changes. */
  patch(patch: Partial<ViewSettings>): void;
  resetAll(): void;
  reducedMotion(): boolean;
}

export interface Popover {
  /** Fills the controls from settings and mirrors the reduced-motion rule on `animate`. */
  hydrate(next: ViewSettings): void;
  isOpen(): boolean;
  close(): void;
}

export function createPopover(elements: PopoverElements, options: PopoverOptions): Popover {
  const { root, button, theme, density, labels, legend, animate, reset } = elements;
  let open = false;

  function setOpen(next: boolean): void {
    const was = open;
    open = next;
    root.hidden = !next;
    button.setAttribute("aria-expanded", String(next));
    // The dialog pattern: opening moves focus to its first control, so the keyboard lands inside
    // it; closing hands focus back to the button when it was inside (Escape does this too).
    if (next && !was) root.querySelector<HTMLElement>("select, input, button")?.focus();
    else if (!next && was && root.contains(document.activeElement)) button.focus();
  }

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    setOpen(!open);
  });
  document.addEventListener("pointerdown", (event) => {
    if (!open) return;
    const target = event.target as Node;
    if (root.contains(target) || button.contains(target)) return;
    setOpen(false);
  });

  theme.addEventListener("change", () => options.patch({ theme: theme.value as ViewSettings["theme"] }));
  density.addEventListener("change", () =>
    options.patch({ density: density.value as ViewSettings["density"] }),
  );
  labels.addEventListener("change", () => options.patch({ showLabels: labels.checked }));
  legend.addEventListener("change", () => options.patch({ showLegend: legend.checked }));
  animate.addEventListener("change", () => options.patch({ animateHighlights: animate.checked }));
  reset.addEventListener("click", () => options.resetAll());

  return {
    hydrate(next) {
      theme.value = next.theme;
      density.value = next.density;
      labels.checked = next.showLabels;
      legend.checked = next.showLegend;
      animate.checked = next.animateHighlights;
      // With reduced motion on, animation cannot be enabled — say so in the control.
      animate.disabled = options.reducedMotion();
    },
    isOpen: () => open,
    close: () => {
      if (open) setOpen(false);
    },
  };
}
