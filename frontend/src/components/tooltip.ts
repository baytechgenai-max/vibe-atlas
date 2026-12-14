/**
 * The hover card. Positioned inside the stage, flipped above the pointer near the bottom
 * edge. `aria-hidden` because keyboard users get the live region instead.
 */
import { FLAG_BINARY, FLAG_DIRTY, type AtlasSnapshot, type FileTuple, type Highlight } from "../../../backend/src/types.ts";
import { KIND_LABEL } from "../core/colors.ts";
import { num } from "../core/format.ts";

export interface TooltipInput {
  path: string;
  file: FileTuple | null;
  snapshot: AtlasSnapshot;
  highlight: Highlight | null;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Set when the directory was reached through a micro tile: how many files it holds. */
  microFiles?: number;
  /** Touch peek: keep the card above the finger instead of below the pointer. */
  above?: boolean;
}

function div(className: string, text: string): HTMLDivElement {
  const node = document.createElement("div");
  node.className = className;
  node.textContent = text;
  return node;
}

export function createTooltip(root: HTMLElement): {
  show(input: TooltipInput): void;
  move(x: number, y: number): void;
  hide(): void;
  visible(): boolean;
} {
  let bounds = { width: 0, height: 0 };
  let size = { width: 0, height: 0 };
  let above = false;

  function place(x: number, y: number): void {
    const left = Math.max(6, Math.min((above ? x - size.width / 2 : x + 14), bounds.width - size.width - 6));
    const below = y + 16;
    // A finger covers ~40 px around the touch point; a peek card clears it.
    const over = Math.max(4, y - size.height - (above ? 44 : 10));
    const top = above || below + size.height > bounds.height - 4 ? over : below;
    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
  }

  return {
    show(input) {
      root.replaceChildren();
      if (input.file) {
        const file = input.file;
        root.append(div("path", input.path));
        const meta = [input.snapshot.languages[file[3]]?.name ?? "Other"];
        meta.push((file[6] & FLAG_BINARY) !== 0 ? "binary" : `${num(file[1])} lines`);
        if (input.snapshot.git.isRepo) meta.push(`${file[4]} commit${file[4] === 1 ? "" : "s"}`);
        if ((file[6] & FLAG_DIRTY) !== 0) meta.push("uncommitted");
        root.append(div("meta", meta.join(" · ")));
      } else if (input.microFiles !== undefined) {
        const count = `${num(input.microFiles)} file${input.microFiles === 1 ? "" : "s"}`;
        root.append(div("path", `${input.path}/`), div("meta", `Small files here (${count}) · click to open`));
      } else {
        root.append(div("path", `${input.path}/`), div("meta", "Click to open this directory"));
      }
      if (input.highlight) {
        root.append(
          div("note", KIND_LABEL[input.highlight.kind] + (input.highlight.note ? `: ${input.highlight.note}` : "")),
        );
      }
      root.hidden = false;
      above = input.above === true;
      bounds = { width: input.width, height: input.height };
      size = { width: root.offsetWidth, height: root.offsetHeight };
      place(input.x, input.y);
    },
    move(x, y) {
      if (root.hidden) return;
      place(x, y);
    },
    hide() {
      root.hidden = true;
    },
    visible: () => !root.hidden,
  };
}
