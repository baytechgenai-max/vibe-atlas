/**
 * The live-updates health chip: a colored dot plus a short label (Connecting, Live,
 * Reconnecting). When polling is paused the chip steps aside for the Retry button, so exactly one
 * of the two is visible. Announcements go through the live region, not this element.
 */
import type { LiveHealth } from "../core/live-health.ts";

export interface LiveStatus {
  /** `action`: the button that takes the chip's place (paused, standby), or null to show the chip. */
  render(health: LiveHealth, text: { label: string; detail: string }, action?: { text: string; label: string } | null): void;
}

export function createLiveStatus(root: HTMLElement, retry: HTMLButtonElement): LiveStatus {
  const label = document.createElement("span");
  label.className = "live-label";
  const dot = document.createElement("span");
  dot.className = "live-dot";
  dot.setAttribute("aria-hidden", "true");
  root.replaceChildren(dot, label);

  return {
    render(health, text, action = null) {
      if (root.dataset.health === health && root.title === text.detail) return;
      root.dataset.health = health;
      label.textContent = text.label;
      root.title = text.detail;
      // Paused and standby: the button takes the chip's place, so exactly one of the two shows.
      const button = action ?? (health === "paused" ? { text: "Live updates paused — Retry", label: "Retry live updates" } : null);
      root.hidden = button !== null;
      retry.hidden = button === null;
      if (button) {
        retry.textContent = button.text;
        retry.setAttribute("aria-label", button.label);
        retry.title = health === "standby" ? text.detail : "";
      }
    },
  };
}
