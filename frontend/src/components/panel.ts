/**
 * The file detail panel: facts, the agent's note, follow-up prompts, and a preview.
 * Pure projection of the selected path; it holds no state and calls no source.
 */
import { FLAG_BINARY, FLAG_DIRTY, FLAG_ESTIMATED, type AtlasSnapshot, type FileTuple, type Highlight } from "../../../backend/src/types.ts";
import { KIND_COLOR, KIND_LABEL } from "../core/colors.ts";
import { ago, bytes, num } from "../core/format.ts";
import type { PreviewState } from "../core/view.ts";

export interface PanelInput {
  snapshot: AtlasSnapshot;
  path: string;
  name: string;
  file: FileTuple;
  highlight: Highlight | null;
  preview: PreviewState | null;
  canAsk: boolean;
}

export interface PanelEvents {
  onClose(): void;
  onAsk(prompt: string): Promise<boolean>;
  onOpenFolder(path: string): void;
}

function fact(list: HTMLElement, label: string, value: string): void {
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  dd.textContent = value;
  list.append(dt, dd);
}

export function createPanel(panel: HTMLElement, events: PanelEvents): {
  render(input: PanelInput): void;
  hide(): void;
} {
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-labelledby", "panel-name");

  const head = document.createElement("div");
  head.className = "panel-head";
  const name = document.createElement("strong");
  name.id = "panel-name";
  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.className = "icon";
  openButton.id = "panel-open";
  openButton.textContent = "↗";
  openButton.title = "Open this folder";
  openButton.setAttribute("aria-label", "Open this file's folder on the map");
  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "icon";
  closeButton.id = "panel-close";
  closeButton.setAttribute("aria-label", "Close details");
  closeButton.textContent = "×";
  closeButton.addEventListener("click", () => events.onClose());
  head.append(name, openButton, closeButton);

  const path = document.createElement("div");
  path.className = "panel-path";
  path.id = "panel-path";

  const facts = document.createElement("dl");
  facts.className = "facts";
  facts.id = "panel-facts";

  const note = document.createElement("div");
  note.className = "panel-note";
  note.id = "panel-note";
  note.hidden = true;

  const actions = document.createElement("div");
  actions.className = "panel-actions";
  actions.id = "panel-actions";

  const preview = document.createElement("pre");
  preview.className = "preview";
  preview.id = "panel-preview";
  preview.tabIndex = 0;

  panel.replaceChildren(head, path, facts, note, actions, preview);

  let lastPath = "";
  let lastSnapshot: AtlasSnapshot | null = null;
  let lastPreview: PreviewState | null = null;
  let openTarget = "";
  openButton.addEventListener("click", () => {
    if (openTarget) events.onOpenFolder(openTarget);
  });

  return {
    render(input) {
      const { file } = input;
      const flags = file[6];
      name.textContent = input.name;
      path.textContent = input.path;
      openTarget = input.path.includes("/") ? input.path.slice(0, input.path.lastIndexOf("/")) : "";
      openButton.hidden = !openTarget;

      if (lastPath !== input.path || lastSnapshot !== input.snapshot) {
        lastPath = input.path;
        lastSnapshot = input.snapshot;
        const focusedAction =
          document.activeElement instanceof HTMLElement && actions.contains(document.activeElement)
            ? document.activeElement.textContent
            : null;
        facts.replaceChildren();
        fact(facts, "Language", input.snapshot.languages[file[3]]?.name ?? "Other");
        fact(
          facts,
          "Lines",
          (flags & FLAG_BINARY) !== 0 ? "Binary file" : ((flags & FLAG_ESTIMATED) !== 0 ? "About " : "") + num(file[1]),
        );
        fact(facts, "Size", bytes(file[2]));
        if (input.snapshot.git.isRepo) {
          fact(facts, "Commits", `${file[4]} in the last ${input.snapshot.git.churnDays} days`);
          fact(
            facts,
            "Last commit",
            file[5] ? ago(file[5], input.snapshot.scannedAt) : `None in the last ${input.snapshot.git.churnDays} days`,
          );
        }
        if ((flags & FLAG_DIRTY) !== 0) fact(facts, "Status", "Uncommitted changes");

        actions.replaceChildren();
        if (input.canAsk) {
          const prompts: [string, string][] = [
            ["Explain this file", `Explain what \`${input.path}\` does and how it fits into the rest of the project.`],
            ["Review for risks", `Review \`${input.path}\` for bugs, risky code and anything that would be hard to change safely.`],
            ["Suggest tests", `Suggest the most valuable tests to add for \`${input.path}\`.`],
          ];
          for (const [label, prompt] of prompts) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = label;
            button.addEventListener("click", () => {
              button.disabled = true;
              void events.onAsk(prompt).then((ok) => {
                button.textContent = ok ? "Sent" : "Couldn't send";
              });
            });
            actions.append(button);
          }
        }
        // A new selection rebuilds the actions; keep keyboard focus on the same action.
        if (focusedAction) {
          const again = [...actions.querySelectorAll<HTMLButtonElement>("button")].find(
            (button) => button.textContent === focusedAction,
          );
          again?.focus();
        }
      }

      note.hidden = !input.highlight;
      if (input.highlight) {
        note.textContent =
          KIND_LABEL[input.highlight.kind] + (input.highlight.note ? `: ${input.highlight.note}` : "");
        note.style.borderLeftColor = KIND_COLOR[input.highlight.kind];
      }

      if (input.preview !== lastPreview || input.preview?.path !== lastPreview?.path) {
        lastPreview = input.preview;
        preview.setAttribute("aria-busy", String(input.preview?.status === "loading"));
        preview.textContent =
          (flags & FLAG_BINARY) !== 0
            ? "Binary file. No preview."
            : !input.preview || input.preview.path !== input.path || input.preview.status === "loading"
              ? "Loading…"
              : input.preview.text;
      }
    },
    hide() {
      panel.hidden = true;
      lastPath = "";
      lastSnapshot = null;
      lastPreview = null;
    },
  };
}
