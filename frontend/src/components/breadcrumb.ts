/**
 * Breadcrumb navigation: every ancestor of the displayed directory is a button, the last
 * segment is inert and marked `aria-current`.
 */
import type { TreeNode } from "../treemap.ts";

export function createBreadcrumb(root: HTMLElement, onNavigate: (path: string) => void): {
  render(chain: TreeNode[], rootName: string, rootPath: string): void;
} {
  return {
    render(chain, rootName, rootPath) {
      root.replaceChildren();
      chain.forEach((node, index) => {
        if (index > 0) {
          const separator = document.createElement("span");
          separator.className = "sep";
          separator.textContent = "/";
          root.append(separator);
        }
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = node === chain[0] ? rootName : node.name;
        button.title = node.path || rootPath;
        if (index === chain.length - 1) button.setAttribute("aria-current", "true");
        else button.addEventListener("click", () => onNavigate(node.path));
        root.append(button);
      });
    },
  };
}
