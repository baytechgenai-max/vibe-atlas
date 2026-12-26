import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { emptyListMessage, listKeyAction } from "../../frontend/src/views/list/view.ts";
import { isTypingTarget } from "../../frontend/src/app/keyboard.ts";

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
