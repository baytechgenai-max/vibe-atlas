/**
 * A DOM list of the current directory: the treemap's keyboard- and screen-reader-friendly
 * peer, and the second view that proves the registry works. Rows are real elements, so
 * assistive technology sees files instead of one canvas.
 */
import { FLAG_BINARY, FLAG_DIRTY, type Highlight } from "../../../../backend/src/types.ts";
import { leaves, type TreeNode } from "../../treemap.ts";
import { KIND_LABEL } from "../../core/colors.ts";
import { num } from "../../core/format.ts";
import type { View, ViewContext, ViewFilters, ViewProps } from "../../core/view.ts";

interface Row {
  path: string;
  kind: "file" | "dir";
  label: string;
  meta: string;
  highlight?: Highlight;
  dirty: boolean;
}

const MAX_ROWS = 800;

/**
 * The list's empty-state line. A filter that matches nothing is not an empty folder: a language
 * chip (no search text) on a folder without that language says so, by name when it is known.
 */
export function emptyListMessage(filters: Pick<ViewFilters, "text" | "language">, languageName?: string): string {
  if (filters.text) return "No files match the filter.";
  if (filters.language >= 0) return languageName ? `No ${languageName} files in this folder.` : "No files match the filter.";
  return "This directory is empty.";
}

export type ListKeyAction = "next" | "prev" | "first" | "last" | "activate" | "open" | "up";

/**
 * What a key on a focused list row does, following the ARIA tree pattern: arrows move between
 * rows, Home/End jump to the ends, Enter/Space activates the row's file or opens its folder,
 * ArrowRight enters a folder, and ArrowLeft goes up to the parent folder (when there is one).
 * Keys held with Alt, Ctrl or Meta belong to the browser or the document shortcuts, not the list.
 */
export function listKeyAction(
  key: string,
  modifiers: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
  rowKind: "file" | "dir",
  hasParent: boolean,
): ListKeyAction | null {
  if (modifiers.altKey || modifiers.ctrlKey || modifiers.metaKey) return null;
  if (key === "ArrowDown") return "next";
  if (key === "ArrowUp") return "prev";
  if (key === "Home") return "first";
  if (key === "End") return "last";
  if (key === "Enter" || key === " ") return "activate";
  if (key === "ArrowRight" && rowKind === "dir") return "open";
  if (key === "ArrowLeft" && hasParent) return "up";
  return null;
}

export function createListView(): View {
  let context: ViewContext | null = null;
  let root: HTMLElement | null = null;
  let props: ViewProps | null = null;
  let rows: Row[] = [];
  let rowElements: HTMLElement[] = [];

  function rowForFile(node: TreeNode, p: ViewProps): Row {
    const file = node.file!;
    const language = p.snapshot.languages[file[3]]?.name ?? "Other";
    const parts = [language, (file[6] & FLAG_BINARY) !== 0 ? "binary" : `${num(file[1])} lines`];
    if (p.snapshot.git.isRepo) parts.push(`${file[4]} commit${file[4] === 1 ? "" : "s"}`);
    return {
      path: node.path,
      kind: "file",
      label: node.name,
      meta: parts.join(" · "),
      highlight: p.highlights.get(node.path),
      dirty: (file[6] & FLAG_DIRTY) !== 0,
    };
  }

  function rowForDir(node: TreeNode): Row {
    let count = 0;
    let lines = 0;
    for (const leaf of leaves(node)) {
      count++;
      lines += leaf.file![1];
    }
    return {
      path: node.path,
      kind: "dir",
      label: `${node.name}/`,
      meta: `${num(count)} file${count === 1 ? "" : "s"} · ${num(lines)} lines`,
      dirty: false,
    };
  }

  function buildRows(p: ViewProps): Row[] {
    const filtering = Boolean(p.filters.text) || p.filters.language >= 0;
    if (filtering) {
      const out: Row[] = [];
      for (const leaf of leaves(p.current)) {
        const hit =
          (p.filters.language < 0 || leaf.file![3] === p.filters.language) &&
          (!p.filters.text || leaf.path.toLowerCase().includes(p.filters.text));
        if (hit) {
          const row = rowForFile(leaf, p);
          out.push({ ...row, meta: `${leaf.path} — ${row.meta}` });
        }
        if (out.length >= MAX_ROWS) break;
      }
      return out;
    }
    const out: Row[] = [];
    for (const child of p.current.children ?? []) {
      out.push(child.file ? rowForFile(child, p) : rowForDir(child));
      if (out.length >= MAX_ROWS) break;
    }
    return out;
  }

  function setActive(index: number, focus: boolean): void {
    rowElements.forEach((element, i) => {
      const active = i === index;
      element.tabIndex = active ? 0 : -1;
      element.classList.toggle("is-active", active);
      if (active && focus) element.focus();
    });
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (!rows.length) return;
    const active = rowElements.findIndex((element) => element === document.activeElement);
    const current = active >= 0 ? active : 0;
    const row = rows[current]!;
    const parent = props?.current.parent ?? null;
    const action = listKeyAction(event.key, event, row.kind, parent !== null);
    if (!action) return;
    event.preventDefault();
    if (action === "next" || action === "prev") {
      const next = Math.max(0, Math.min(rows.length - 1, current + (action === "next" ? 1 : -1)));
      setActive(next, true);
    } else if (action === "first" || action === "last") {
      setActive(action === "first" ? 0 : rows.length - 1, true);
    } else if (action === "up") {
      context!.emit({ type: "open", hit: { path: parent!.path, kind: "dir" } });
    } else if (action === "open") {
      context!.emit({ type: "open", hit: { path: row.path, kind: "dir" } });
    } else if (row.kind === "file") {
      context!.emit({ type: "activate", hit: { path: row.path, kind: "file" }, x: 0, y: 0 });
    } else {
      context!.emit({ type: "open", hit: { path: row.path, kind: "dir" } });
    }
  }

  function rebuild(next: ViewProps): void {
    if (!root) return;
    const active = document.activeElement;
    const focusedPath =
      active instanceof HTMLElement && root.contains(active) ? (active.dataset.path ?? null) : null;
    const scrollTop = root.scrollTop;
    props = next;
    rows = buildRows(next);
    root.replaceChildren();
    if (rows.length > 0) {
      root.setAttribute("role", "tree");
      root.setAttribute("aria-label", `Codebase files in ${next.current.path || next.snapshot.name}`);
    } else {
      // Not an empty tree: a status region whose text is the reason (and is read out when it changes).
      root.setAttribute("role", "status");
      root.removeAttribute("aria-label");
    }
    rowElements = rows.map((row, i) => {
      const element = document.createElement("div");
      element.className = "list-row";
      element.setAttribute("role", "treeitem");
      element.tabIndex = i === 0 ? 0 : -1;
      element.dataset.path = row.path;
      if (row.kind === "dir") element.classList.add("is-dir");
      if (row.path === next.selected) {
        element.classList.add("is-selected");
        element.setAttribute("aria-selected", "true");
      }
      if (row.dirty) element.classList.add("is-dirty");

      const name = document.createElement("span");
      name.className = "list-name";
      name.textContent = row.label;

      const meta = document.createElement("span");
      meta.className = "list-meta";
      meta.textContent = row.meta;

      const badge = document.createElement("span");
      badge.className = "list-badge";
      if (row.highlight) {
        badge.textContent = KIND_LABEL[row.highlight.kind];
        badge.dataset.kind = row.highlight.kind;
        badge.title = row.highlight.note ?? "";
      }

      element.append(name, meta, badge);
      // The dot next to a dirty file is CSS-only; say it in words for screen readers.
      if (row.dirty) {
        const dirty = document.createElement("span");
        dirty.className = "sr-only";
        dirty.textContent = " (uncommitted)";
        element.append(dirty);
      }
      element.addEventListener("click", () => {
        // Focus first, so the details panel can hand focus back to this row when it closes.
        element.focus();
        setActive(i, false);
        if (row.kind === "file") context!.emit({ type: "activate", hit: { path: row.path, kind: "file" }, x: 0, y: 0 });
        else context!.emit({ type: "open", hit: { path: row.path, kind: "dir" } });
      });
      element.addEventListener("focus", () => setActive(i, false));
      root!.append(element);
      return element;
    });
    if (rows.length === 0) {
      const empty = document.createElement("div");
      empty.className = "list-empty";
      const language = next.filters.language >= 0 ? next.snapshot.languages[next.filters.language]?.name : undefined;
      empty.textContent = emptyListMessage(next.filters, language);
      root.append(empty);
    }
    root.scrollTop = scrollTop;
    if (focusedPath) {
      // Keep the keyboard in the list: the focused row when it survived, otherwise the first row.
      const target = rowElements.find((element) => element.dataset.path === focusedPath);
      if (target) setActive(rowElements.indexOf(target), true);
      else if (rowElements[0]) setActive(0, true);
    } else if (next.selected) {
      // A legend chip or search result can select a row far down; bring it into view.
      rowElements.find((element) => element.dataset.path === next.selected)?.scrollIntoView({ block: "nearest" });
    }
  }

  return {
    mount(ctx) {
      context = ctx;
      root = document.createElement("div");
      root.id = "list";
      root.className = "list";
      root.setAttribute("role", "tree");
      root.setAttribute("aria-label", "Codebase files");
      root.addEventListener("keydown", onKeyDown);
      ctx.host.append(root);
    },

    render(next) {
      rebuild(next);
    },

    update(patch) {
      if (!props || !root) return;
      const structural =
        (patch.snapshot !== undefined && patch.snapshot !== props.snapshot) ||
        (patch.tree !== undefined && patch.tree !== props.tree) ||
        (patch.current !== undefined && patch.current !== props.current) ||
        (patch.filters !== undefined && patch.filters !== props.filters) ||
        (patch.highlights !== undefined && patch.highlights !== props.highlights) ||
        (patch.density !== undefined && patch.density !== props.density);
      if (structural) {
        rebuild({ ...props, ...patch });
        return;
      }
      props = { ...props, ...patch };
      if ("selected" in patch) {
        rowElements.forEach((element, i) => {
          const selected = rows[i]!.path === props!.selected;
          element.classList.toggle("is-selected", selected);
          if (selected) element.setAttribute("aria-selected", "true");
          else element.removeAttribute("aria-selected");
        });
      }
    },

    hitTest() {
      return null; // rows report their own hits; there are no canvas coordinates
    },

    reveal(path) {
      const element = rowElements.find((candidate) => candidate.dataset.path === path);
      if (element) {
        element.scrollIntoView({ block: "nearest" });
        setActive(rowElements.indexOf(element), false);
      }
    },

    dispose() {
      root?.remove();
      root = null;
      rowElements = [];
      rows = [];
      context = null;
      props = null;
    },
  };
}
