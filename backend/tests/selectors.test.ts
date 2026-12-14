/**
 * The pure controller logic: directory resolution, filters, subtree statistics, breadcrumbs,
 * view props and the observable store. Runs in Node; `viewProps` gets a minimal `document` /
 * `window` stub because it resolves the theme (the only browser access in selectors).
 */
import { describe, expect, test } from "bun:test";
import type { AtlasSnapshot, FileTuple, Highlight } from "../../backend/src/types.ts";
import { createStore, type AppState } from "../../frontend/src/app/store.ts";
import {
  breadcrumbChain,
  currentNode,
  filterState,
  languageIndexOf,
  subtreeStats,
  viewProps,
} from "../../frontend/src/app/selectors.ts";
import type { Hit } from "../../frontend/src/core/view.ts";
import { DEFAULT_SETTINGS, type ViewSettings } from "../../frontend/src/settings/schema.ts";
import { buildTree, findNode } from "../../frontend/src/treemap.ts";

const TYPESCRIPT = 0;
const JAVASCRIPT = 1;
const MARKDOWN = 2;

const FILES: FileTuple[] = [
  ["src/a.ts", 100, 2000, TYPESCRIPT, 5, 1_700_000_000, 0],
  ["src/b.ts", 30, 600, TYPESCRIPT, 2, 1_700_000_100, 0],
  ["src/c.js", 50, 900, JAVASCRIPT, 3, 1_700_000_200, 0],
  ["docs/guide.md", 80, 1200, MARKDOWN, 0, 1_700_000_300, 0],
];

function makeSnapshot(overrides: Partial<AtlasSnapshot> = {}): AtlasSnapshot {
  return {
    version: 1,
    name: "fixture",
    root: "/tmp/fixture",
    scannedAt: 1_700_000_400_000,
    git: { isRepo: true, branch: "main", churnDays: 30, commitsScanned: 12 },
    totals: { files: 4, lines: 260, bytes: 4700, truncated: 0, dirty: 0 },
    languages: [
      { name: "TypeScript", color: "#3178c6" },
      { name: "JavaScript", color: "#f7df1e" },
      { name: "Markdown", color: "#083fa1" },
    ],
    files: FILES,
    highlights: [],
    ...overrides,
  };
}

function makeSettings(patch: Partial<ViewSettings> = {}): ViewSettings {
  return { ...DEFAULT_SETTINGS, filters: { ...DEFAULT_SETTINGS.filters }, ...patch };
}

function makeState(overrides: Partial<AppState> = {}): AppState {
  const snapshot = overrides.snapshot === undefined ? makeSnapshot() : overrides.snapshot;
  return {
    status: "ready",
    message: null,
    snapshot,
    tree: snapshot ? buildTree(snapshot.files) : null,
    currentPath: "",
    selectedPath: null,
    hover: null,
    viewId: "treemap",
    highlights: new Map<string, Highlight>(),
    highlightSignature: "",
    settings: makeSettings(),
    preview: null,
    rescanning: false,
    liveHealth: "connecting",
    liveCadenceMs: 0,
    ...overrides,
  };
}

interface DomGlobals {
  document?: unknown;
  window?: unknown;
}

/** `resolvedTheme` reads `document.documentElement.dataset` and `window.matchMedia`; stub both. */
function withDomStub(run: () => void): void {
  const globals = globalThis as unknown as DomGlobals;
  const hadDocument = Object.prototype.hasOwnProperty.call(globalThis, "document");
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const previousDocument = globals.document;
  const previousWindow = globals.window;
  globals.document = { documentElement: { dataset: {} } };
  globals.window = { matchMedia: () => ({ matches: false }) };
  try {
    run();
  } finally {
    if (hadDocument) globals.document = previousDocument;
    else delete globals.document;
    if (hadWindow) globals.window = previousWindow;
    else delete globals.window;
  }
}

describe("currentNode", () => {
  test("returns null when there is no tree", () => {
    expect(currentNode(makeState({ tree: null }))).toBeNull();
  });

  test("returns the root for an empty current path", () => {
    const state = makeState();
    const node = currentNode(state);
    expect(node).toBe(state.tree);
    expect(node).not.toBeNull();
    expect(node!.path).toBe("");
    expect(node!.children!.map((child) => child.name)).toEqual(["src", "docs"]);
  });

  test("returns a nested directory node", () => {
    const node = currentNode(makeState({ currentPath: "src" }))!;
    expect(node.path).toBe("src");
    expect(node.file).toBeUndefined();
    expect(node.children!.map((child) => child.name)).toEqual(["a.ts", "c.js", "b.ts"]);
  });

  test("resolves a file path to its parent directory", () => {
    const snapshot = makeSnapshot();
    const tree = buildTree(snapshot.files);
    expect(currentNode(makeState({ snapshot, tree, currentPath: "src/a.ts" }))).toBe(findNode(tree, "src"));
    expect(currentNode(makeState({ snapshot, tree, currentPath: "docs/guide.md" }))!.path).toBe("docs");
  });

  test("resolves a missing path to the deepest existing ancestor", () => {
    expect(currentNode(makeState({ currentPath: "src/missing/deep.ts" }))!.path).toBe("src");
    expect(currentNode(makeState({ currentPath: "nowhere/deep" }))!.path).toBe("");
  });
});

describe("languageIndexOf", () => {
  test("maps a known language name to its index", () => {
    const state = makeState({ settings: makeSettings({ filters: { query: "", language: "Markdown" } }) });
    expect(languageIndexOf(state)).toBe(MARKDOWN);
  });

  test("returns -1 for an unknown language or no language", () => {
    expect(languageIndexOf(makeState({ settings: makeSettings({ filters: { query: "", language: "Rust" } }) }))).toBe(-1);
    expect(languageIndexOf(makeState())).toBe(-1);
  });
});

describe("filterState", () => {
  test("trims and lower-cases the query and maps the language name to its index", () => {
    const state = makeState({
      settings: makeSettings({ filters: { query: "  SRC/A  ", language: "JavaScript" } }),
    });
    expect(filterState(state)).toEqual({ text: "src/a", language: JAVASCRIPT });
  });

  test("returns -1 for an unknown language and for no language", () => {
    expect(filterState(makeState({ settings: makeSettings({ filters: { query: "", language: "Rust" } }) }))).toEqual({
      text: "",
      language: -1,
    });
    expect(filterState(makeState())).toEqual({ text: "", language: -1 });
  });

  test("returns -1 when a language is named but there is no snapshot", () => {
    const state = makeState({
      snapshot: null,
      settings: makeSettings({ filters: { query: "", language: "TypeScript" } }),
    });
    expect(filterState(state)).toEqual({ text: "", language: -1 });
  });
});

describe("subtreeStats", () => {
  test("counts every file under the root", () => {
    const stats = subtreeStats(makeState());
    expect(stats.files).toBe(4);
    expect(stats.lines).toBe(260);
    expect(stats.matches).toBe(4);
    expect(Object.fromEntries(stats.byLanguage)).toEqual({ 0: 130, 1: 50, 2: 80 });
  });

  test("counts only the current subtree", () => {
    const src = subtreeStats(makeState({ currentPath: "src" }));
    expect(src.files).toBe(3);
    expect(src.lines).toBe(180);
    expect(Object.fromEntries(src.byLanguage)).toEqual({ 0: 130, 1: 50 });

    const docs = subtreeStats(makeState({ currentPath: "docs" }));
    expect(docs.files).toBe(1);
    expect(docs.lines).toBe(80);
    expect(Object.fromEntries(docs.byLanguage)).toEqual({ 2: 80 });
  });

  test("treats a file path as its parent directory", () => {
    const stats = subtreeStats(makeState({ currentPath: "src/c.js" }));
    expect(stats.files).toBe(3);
    expect(stats.lines).toBe(180);
  });

  test("returns zeroes without a tree", () => {
    const stats = subtreeStats(makeState({ tree: null }));
    expect(stats.files).toBe(0);
    expect(stats.lines).toBe(0);
    expect(stats.matches).toBe(0);
    expect(stats.byLanguage.size).toBe(0);
  });

  test("matches respect the text filter without changing totals", () => {
    const stats = subtreeStats(makeState({ settings: makeSettings({ filters: { query: "SRC/", language: null } }) }));
    expect(stats.files).toBe(4);
    expect(stats.lines).toBe(260);
    expect(stats.matches).toBe(3);
    expect(Object.fromEntries(stats.byLanguage)).toEqual({ 0: 130, 1: 50, 2: 80 });
  });

  test("matches respect the language filter without changing totals", () => {
    const stats = subtreeStats(makeState({ settings: makeSettings({ filters: { query: "", language: "Markdown" } }) }));
    expect(stats.files).toBe(4);
    expect(stats.lines).toBe(260);
    expect(stats.matches).toBe(1);
    expect(Object.fromEntries(stats.byLanguage)).toEqual({ 0: 130, 1: 50, 2: 80 });
  });

  test("matches require both the text and the language filter", () => {
    const typescriptB = subtreeStats(
      makeState({ settings: makeSettings({ filters: { query: "B", language: "TypeScript" } }) }),
    );
    expect(typescriptB.matches).toBe(1);

    const javascriptA = subtreeStats(
      makeState({ settings: makeSettings({ filters: { query: "a.ts", language: "JavaScript" } }) }),
    );
    expect(javascriptA.matches).toBe(0);
  });

  test("memoizes by state reference", () => {
    const state = makeState();
    const first = subtreeStats(state);
    expect(subtreeStats(state)).toBe(first);

    const second = subtreeStats(makeState());
    expect(second).not.toBe(first);
    expect(second.files).toBe(first.files);
    expect(second.lines).toBe(first.lines);
    expect(second.matches).toBe(first.matches);
    expect(Object.fromEntries(second.byLanguage)).toEqual(Object.fromEntries(first.byLanguage));
  });
});

describe("breadcrumbChain", () => {
  test("is the root alone at the top level", () => {
    const state = makeState();
    const chain = breadcrumbChain(state);
    expect(chain).toHaveLength(1);
    expect(chain[0]).toBe(state.tree!);
    expect(chain[0]!.path).toBe("");
  });

  test("runs from the root down to the current directory", () => {
    const chain = breadcrumbChain(makeState({ currentPath: "src" }));
    expect(chain.map((node) => node.path)).toEqual(["", "src"]);
    expect(chain[0]!.parent).toBeUndefined();
    expect(chain[1]!.parent).toBe(chain[0]);
  });

  test("ends at the parent when the current path is a file", () => {
    const chain = breadcrumbChain(makeState({ currentPath: "docs/guide.md" }));
    expect(chain.map((node) => node.path)).toEqual(["", "docs"]);
  });

  test("is empty without a tree", () => {
    expect(breadcrumbChain(makeState({ tree: null }))).toEqual([]);
  });
});

describe("viewProps", () => {
  test("returns null without a snapshot or a tree", () => {
    withDomStub(() => {
      expect(viewProps(makeState({ snapshot: null }), false)).toBeNull();
      expect(viewProps(makeState({ tree: null }), false)).toBeNull();
    });
  });

  test("passes settings, filters, selection, hover and reduced motion through", () => {
    withDomStub(() => {
      const snapshot = makeSnapshot();
      const tree = buildTree(snapshot.files);
      const highlights = new Map<string, Highlight>([
        ["src/a.ts", { path: "src/a.ts", kind: "editing", at: 1_700_000_500_000 }],
      ]);
      const hovered: Hit = { path: "src/b.ts", kind: "file" };
      const state = makeState({
        snapshot,
        tree,
        currentPath: "src",
        settings: makeSettings({
          colorBy: "churn",
          density: "compact",
          showLabels: false,
          filters: { query: "  SRC/  ", language: "TypeScript" },
        }),
        highlights,
        selectedPath: "src/a.ts",
        hover: hovered,
      });

      const props = viewProps(state, true);
      expect(props).not.toBeNull();
      expect(props!.snapshot).toBe(snapshot);
      expect(props!.tree).toBe(tree);
      expect(props!.current).toBe(findNode(tree, "src"));
      expect(props!.colorBy).toBe("churn");
      expect(props!.density).toBe("compact");
      expect(props!.showLabels).toBe(false);
      expect(props!.filters).toEqual({ text: "src/", language: TYPESCRIPT });
      expect(props!.highlights).toBe(highlights);
      expect(props!.selected).toBe("src/a.ts");
      expect(props!.hovered).toBe(hovered);
      expect(props!.reducedMotion).toBe(true);
    });
  });

  test("reports reduced motion and empty selection and hover when unset", () => {
    withDomStub(() => {
      const props = viewProps(makeState(), false);
      expect(props).not.toBeNull();
      expect(props!.reducedMotion).toBe(false);
      expect(props!.selected).toBeNull();
      expect(props!.hovered).toBeNull();
      expect(props!.filters).toEqual({ text: "", language: -1 });
      expect(props!.colorBy).toBe(DEFAULT_SETTINGS.colorBy);
    });
  });
});

describe("createStore", () => {
  test("set merges patches, returns the latest state and notifies with prev and next", () => {
    const initial = makeState();
    const store = createStore(initial);
    expect(store.get()).toBe(initial);

    const calls: { next: AppState; prev: AppState }[] = [];
    store.subscribe((next, prev) => calls.push({ next, prev }));

    store.set({ currentPath: "src" });
    const first = store.get();
    expect(first).not.toBe(initial);
    expect(first.currentPath).toBe("src");
    expect(first.status).toBe("ready");
    expect(first.snapshot).toBe(initial.snapshot);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.next).toBe(first);
    expect(calls[0]!.prev).toBe(initial);

    store.set({ selectedPath: "src/a.ts" });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.prev).toBe(first);
    expect(store.get().selectedPath).toBe("src/a.ts");
    expect(store.get().currentPath).toBe("src");
  });

  test("unsubscribe stops notifications for that listener only", () => {
    const store = createStore(makeState());
    let first = 0;
    let second = 0;
    const unsubscribeFirst = store.subscribe(() => {
      first++;
    });
    store.subscribe(() => {
      second++;
    });

    store.set({ status: "loading" });
    expect(first).toBe(1);
    expect(second).toBe(1);

    unsubscribeFirst();
    store.set({ status: "ready" });
    expect(first).toBe(1);
    expect(second).toBe(2);
    expect(store.get().status).toBe("ready");
  });

  test("set always replaces the state reference", () => {
    const store = createStore(makeState());
    const before = store.get();
    store.set({});
    expect(store.get()).not.toBe(before);
    expect(store.get().currentPath).toBe(before.currentPath);
    expect(store.get().snapshot).toBe(before.snapshot);
  });
});
