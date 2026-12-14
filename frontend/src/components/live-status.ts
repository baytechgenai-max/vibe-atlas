/**
 * The live-updates health chip: a colored dot plus a short label (Connecting, Live,
 * Reconnecting). When polling is paused the chip steps aside for the Retry button, so exactly one
 * of the two is visible. Announcements go through the live region, not this element.
 */
import type { LiveHealth } from "../core/live-health.ts";

export interface LiveStatus {
  render(health: LiveHealth, text: { label: string; detail: string }): void;
}

export function createLiveStatus(root: HTMLElement, retry: HTMLButtonElement): LiveStatus {
  const label = document.createElement("span");
  label.className = "live-label";
  const dot = document.createElement("span");
  dot.className = "live-dot";
  dot.setAttribute("aria-hidden", "true");
  root.replaceChildren(dot, label);

  return {
    render(health, text) {
      if (root.dataset.health === health && root.title === text.detail) return;
      root.dataset.health = health;
      label.textContent = text.label;
      root.title = text.detail;
      root.hidden = health === "paused";
      retry.hidden = health !== "paused";
    },
  };
}
