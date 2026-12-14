/**
 * The status banner over the stage: initial load, empty scans and connection errors.
 */
export interface MessageHandle {
  show(text: string, isError?: boolean): void;
  hide(): void;
}

export function createMessage(root: HTMLElement): MessageHandle {
  return {
    show(text, isError = false) {
      root.textContent = text;
      root.classList.toggle("error", isError);
      root.hidden = false;
    },
    hide() {
      root.hidden = true;
    },
  };
}
