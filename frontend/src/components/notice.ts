/**
 * A slim, dismissible note under the toolbar for what a scan left out: files past the cap, paths
 * the user may not read. The map still works, so this informs without covering it (the stage
 * message is for "nothing to show" and errors). Dismissing hides it until the notes change.
 */
export interface NoticeHandle {
  render(notes: readonly string[]): void;
}

/** `onDismiss` gets focus somewhere sensible, since the button that had it disappears. */
export function createNotice(root: HTMLElement, onDismiss: () => void = () => {}): NoticeHandle {
  const text = document.createElement("p");
  text.className = "notice-text";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "notice-close";
  close.setAttribute("aria-label", "Dismiss this note");
  close.textContent = "×";
  root.replaceChildren(text, close);

  let shown = "";
  let dismissed = "";
  close.addEventListener("click", () => {
    dismissed = shown;
    root.hidden = true;
    onDismiss();
  });

  return {
    render(notes) {
      const key = notes.join("\n");
      if (key === shown && root.hidden === (key === "" || key === dismissed)) return;
      shown = key;
      text.replaceChildren(...notes.flatMap((note, i) => (i === 0 ? [note] : [document.createElement("br"), note])));
      root.hidden = key === "" || key === dismissed;
    },
  };
}
