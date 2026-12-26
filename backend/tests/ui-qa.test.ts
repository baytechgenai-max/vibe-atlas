import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { emptyListMessage, listKeyAction } from "../../frontend/src/views/list/view.ts";
import { escapeStep, isTypingTarget } from "../../frontend/src/app/keyboard.ts";

describe("list view empty state", () => {
  test("an empty folder says it is empty", () => {
    expect(emptyListMessage({ text: "", language: -1 })).toBe("This directory is empty.");
  });

  test("a search with no hits is a filter miss, not an empty folder", () => {
    expect(emptyListMessage({ text: "zzz", language: -1 })).toBe("No files match the filter.");
  });

  test("a language chip with no files in the folder names the language", () => {
    expect(emptyListMessage({ text: "", language: 2 }, "TypeScript")).toBe("No TypeScript files in this folder.");
  });

  test("a language with no name falls back to the generic filter message", () => {
    expect(emptyListMessage({ text: "", language: 2 })).toBe("No files match the filter.");
  });

  test("search text wins over the language (both are filters)", () => {
    expect(emptyListMessage({ text: "zzz", language: 2 }, "TypeScript")).toBe("No files match the filter.");
  });

  test("an unknown language index -1 is no filter", () => {
    expect(emptyListMessage({ text: "", language: -1 }, "TypeScript")).toBe("This directory is empty.");
  });
});

describe("list view keyboard (tree pattern)", () => {
  const none = {};

  test("arrows move between rows; Home and End go to the ends", () => {
    expect(listKeyAction("ArrowDown", none, "file", true)).toBe("next");
    expect(listKeyAction("ArrowUp", none, "dir", true)).toBe("prev");
    expect(listKeyAction("Home", none, "file", true)).toBe("first");
    expect(listKeyAction("End", none, "file", true)).toBe("last");
  });

  test("Enter and Space activate the focused row", () => {
    expect(listKeyAction("Enter", none, "file", true)).toBe("activate");
    expect(listKeyAction(" ", none, "dir", true)).toBe("activate");
  });

  test("ArrowRight enters a folder row and does nothing on a file", () => {
    expect(listKeyAction("ArrowRight", none, "dir", true)).toBe("open");
    expect(listKeyAction("ArrowRight", none, "file", true)).toBeNull();
  });

  test("ArrowLeft goes up to the parent folder, except at the top", () => {
    expect(listKeyAction("ArrowLeft", none, "dir", true)).toBe("up");
    expect(listKeyAction("ArrowLeft", none, "file", true)).toBe("up");
    expect(listKeyAction("ArrowLeft", none, "dir", false)).toBeNull();
    expect(listKeyAction("ArrowLeft", none, "file", false)).toBeNull();
  });

  test("Alt, Ctrl and Meta combinations are left to the browser and document shortcuts", () => {
    expect(listKeyAction("ArrowLeft", { altKey: true }, "dir", true)).toBeNull();
    expect(listKeyAction("ArrowDown", { ctrlKey: true }, "file", true)).toBeNull();
    expect(listKeyAction("Home", { metaKey: true }, "file", true)).toBeNull();
    expect(listKeyAction("Enter", { altKey: true }, "file", true)).toBeNull();
  });

  test("unrelated keys do nothing", () => {
    expect(listKeyAction("a", none, "file", true)).toBeNull();
    expect(listKeyAction("Escape", none, "file", true)).toBeNull();
    expect(listKeyAction("Tab", none, "file", true)).toBeNull();
  });
});

describe("global shortcuts while a form field has focus", () => {
  test("text fields, the search box and the settings selects count as typing", () => {
    expect(isTypingTarget("INPUT", false)).toBe(true);
    expect(isTypingTarget("TEXTAREA", false)).toBe(true);
    expect(isTypingTarget("SELECT", false)).toBe(true);
    expect(isTypingTarget("DIV", true)).toBe(true);
  });

  test("the map, rows, buttons and links do not", () => {
    expect(isTypingTarget("CANVAS", false)).toBe(false);
    expect(isTypingTarget("BUTTON", false)).toBe(false);
    expect(isTypingTarget("DIV", false)).toBe(false);
    expect(isTypingTarget("A", undefined)).toBe(false);
    expect(isTypingTarget(undefined, undefined)).toBe(false);
  });
});

describe("Escape closes the innermost layer first", () => {
  const base = { popoverOpen: false, panelOpen: false, hasFilters: false, hasCurrentPath: true };

  test("the settings dialog closes before anything under it", () => {
    expect(escapeStep({ ...base, popoverOpen: true, panelOpen: true, hasFilters: true })).toBe("popover");
  });

  test("an open details panel (a dialog) closes before an active filter", () => {
    // Before: Escape cleared the filter, left the panel open and dropped focus on the stage.
    expect(escapeStep({ ...base, panelOpen: true, hasFilters: true })).toBe("panel");
  });

  test("then the filters clear, then Escape goes up a folder", () => {
    expect(escapeStep({ ...base, hasFilters: true })).toBe("filters");
    expect(escapeStep(base)).toBe("up");
  });

  test("at the top level with nothing open or filtered, Escape does nothing", () => {
    expect(escapeStep({ ...base, hasCurrentPath: false })).toBeNull();
  });

  test("all 16 combinations of settings dialog, details panel, filter and folder follow the ladder (round 41)", () => {
    // The innermost layer wins: popover > panel > filters > up; null only when nothing is open.
    for (const popoverOpen of [false, true]) {
      for (const panelOpen of [false, true]) {
        for (const hasFilters of [false, true]) {
          for (const hasCurrentPath of [false, true]) {
            const state = { popoverOpen, panelOpen, hasFilters, hasCurrentPath };
            const want = popoverOpen ? "popover" : panelOpen ? "panel" : hasFilters ? "filters" : hasCurrentPath ? "up" : null;
            expect(escapeStep(state), JSON.stringify(state)).toBe(want);
          }
        }
      }
    }
    // The stacks a keyboard user meets, spelled out: settings on top of a panel and a filter,
    // then the panel, then the filter, then the folder above.
    const stack = { popoverOpen: true, panelOpen: true, hasFilters: true, hasCurrentPath: true };
    expect(escapeStep(stack)).toBe("popover");
    expect(escapeStep({ ...stack, popoverOpen: false })).toBe("panel");
    expect(escapeStep({ ...stack, popoverOpen: false, panelOpen: false })).toBe("filters");
    expect(escapeStep({ ...stack, popoverOpen: false, panelOpen: false, hasFilters: false })).toBe("up");
    expect(escapeStep({ ...stack, popoverOpen: false, panelOpen: false, hasFilters: false, hasCurrentPath: false })).toBeNull();
    // A panel at the root with no filter still closes before anything else (and never "up").
    expect(escapeStep({ popoverOpen: false, panelOpen: true, hasFilters: false, hasCurrentPath: false })).toBe("panel");
    // A filter at the root clears before any zoom-out attempt.
    expect(escapeStep({ popoverOpen: false, panelOpen: false, hasFilters: true, hasCurrentPath: false })).toBe("filters");
  });
});

/**
 * Long text has only a browser check (`infra/scripts/ui-check-a11y.mjs` measures scrollWidth); these
 * rules are pinned here too, so a cleanup that drops one is caught by the offline suite.
 */
describe("long unbroken text wraps (style.css)", () => {
  const css = readFileSync(join(import.meta.dir, "..", "..", "frontend", "src", "style.css"), "utf8");
  const rule = (selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  };

  for (const selector of [
    ".panel-note", // the agent's highlight note (up to 280 characters)
    ".facts dd",
    ".tooltip",
    ".sessions-note", // a load or pick error
    ".sessions-title",
    ".sessions-review li", // a detail quoting a file path or command
    ".list-empty",
  ]) {
    test(`${selector} wraps long words`, () => {
      expect(rule(selector)).toContain("overflow-wrap: anywhere");
    });
  }

  test("the uncommitted dot has a light-theme shade (amber on white is 2.0:1)", () => {
    const light = rule(':root[data-theme="light"] .list-row.is-dirty .list-name::after');
    expect(light).toContain("#8a5a00");
  });
});

describe("view chrome contrast and focus (round 40)", () => {
  const css = readFileSync(join(import.meta.dir, "..", "..", "frontend", "src", "style.css"), "utf8");
  const html = readFileSync(join(import.meta.dir, "..", "..", "frontend", "index.html"), "utf8");

  test("the search placeholder uses --muted (browser grey is 4.1:1 on the dark input)", () => {
    const rule = /#search::placeholder\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("color: var(--muted)");
    expect(rule).toContain("opacity: 1");
  });

  test("links get the same 2 px focus ring as buttons, inputs and selects", () => {
    const focusRule = /(?:^|\n)\s*([^{}\n]*button:focus-visible[^{]*)\{([^}]*)\}/.exec(css);
    expect(focusRule?.[1]).toContain("a:focus-visible");
    expect(focusRule?.[2]).toContain("outline: 2px solid var(--accent)");
  });

  test("the legend/filter bar has an accessible name", () => {
    expect(html).toMatch(/<footer class="legend" id="legend" aria-label="Legend and filters">/);
  });
});
