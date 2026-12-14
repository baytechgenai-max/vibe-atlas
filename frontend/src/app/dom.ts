/** Small DOM helpers shared by the controller, chrome and keyboard modules. */

export function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing element #${id}`);
  return node as T;
}

/** Clears and rewrites a live region in separate frames so identical strings announce again. */
export function createAnnouncer(live: HTMLElement): (text: string) => void {
  return (text) => {
    live.textContent = "";
    window.requestAnimationFrame(() => {
      live.textContent = text;
    });
  };
}

/**
 * Rebuilding chips/buttons destroys focus; put it back on the equivalent control. Matches on
 * visible text, not aria-label: a language chip's label flips between "Show only X" and
 * "Show all files instead of X" when it becomes active.
 */
export function withPreservedFocus(
  root: HTMLElement,
  fallback: HTMLElement,
  render: () => void,
): void {
  const active = document.activeElement;
  const inside = active instanceof HTMLElement && root.contains(active);
  const key = inside ? (active.textContent ?? "").trim() : null;
  render();
  if (!inside || !key) return;
  const match = [...root.querySelectorAll<HTMLElement>("button")].find(
    (button) => (button.textContent ?? "").trim() === key,
  );
  if (match) match.focus();
  else fallback.focus();
}
