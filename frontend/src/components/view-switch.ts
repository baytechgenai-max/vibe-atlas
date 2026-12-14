/**
 * The Map/List segmented control. Keeps the pressed state and the click → view-id conversion in
 * one place so the toolbar markup stays declarative.
 */
export interface ViewSwitch {
  sync(current: string): void;
  /** Hides buttons whose view this host never registered. */
  filter(available: readonly string[]): void;
}

export function createViewSwitch(
  buttons: readonly HTMLButtonElement[],
  select: (id: string) => void,
): ViewSwitch {
  for (const button of buttons) {
    button.addEventListener("click", () => select(button.dataset.view ?? ""));
  }
  return {
    sync(current) {
      for (const button of buttons) {
        button.setAttribute("aria-pressed", String(button.dataset.view === current));
      }
    },
    filter(available) {
      for (const button of buttons) {
        button.hidden = !available.includes(button.dataset.view ?? "");
      }
    },
  };
}
