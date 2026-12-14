/**
 * The chrome's diffing rules (`planChrome`): which regions redraw for which state change.
 */
import { describe, expect, test } from "bun:test";
import type { AtlasSnapshot, FileTuple, Highlight } from "../../backend/src/types.ts";
import type { AppState } from "../../frontend/src/app/store.ts";
import { planChrome } from "../../frontend/src/app/chrome-plan.ts";
import { DEFAULT_SETTINGS } from "../../frontend/src/settings/schema.ts";
import { buildTree } from "../../frontend/src/treemap.ts";

const FILES: FileTuple[] = [
  ["src/a.ts", 100, 2000, 0, 5, 1_700_000_000, 0],
  ["docs/guide.md", 80, 1200, 1, 0, 1_700_000_300, 0],
];

function snapshot(): AtlasSnapshot {
  return {
    version: 1,
    name: "fixture",
    root: "/tmp/fixture",
    scannedAt: 1,
    git: { isRepo: true, branch: "main", churnDays: 30, commitsScanned: 1 },
    totals: { files: 2, lines: 180, bytes: 3200, truncated: 0, dirty: 0 },
    languages: [
      { name: "TypeScript", color: "#3178c6" },
      { name: "Markdown", color: "#083fa1" },
    ],
    files: FILES,
    highlights: [],
  } as unknown as AtlasSnapshot;
}

function state(overrides: Partial<AppState> = {}): AppState {
  const snap = overrides.snapshot === undefined ? snapshot() : overrides.snapshot;
  return {
    status: "ready",
    message: null,
    snapshot: snap,
    tree: snap ? buildTree(snap.files) : null,
    currentPath: "",
    selectedPath: null,
    hover: null,
    viewId: "treemap",
    highlights: new Map<string, Highlight>(),
    highlightSignature: "",
    settings: DEFAULT_SETTINGS,
    preview: null,
    rescanning: false,
    liveHealth: "live",
    liveCadenceMs: 0,
    ...overrides,
  };
}

const NOTHING = {
  message: "hide",
  resetHover: false,
  liveStatus: false,
  notice: false,
  sync: false,
  stats: false,
  breadcrumb: false,
  legend: false,
  refreshHover: false,
  panel: false,
};

describe("planChrome", () => {
  test("a pause reason redraws the note bar, also without a snapshot; clearing it does too", () => {
    const base = state();
    const paused = { ...base, liveHealth: "paused" as const, liveIssue: "Live updates paused. This link has expired." };
    expect(planChrome(paused, base).notice).toBe(true);
    expect(planChrome(base, paused).notice).toBe(true);
    const bare = state({ snapshot: null });
    expect(planChrome({ ...bare, liveIssue: "x" }, bare).notice).toBe(true);
    // A zoom re-renders the scan notes with the stats.
    expect(planChrome({ ...base, currentPath: "src" }, base).notice).toBe(true);
  });

  test("an identical state redraws nothing (the message stays hidden)", () => {
    const base = state();
    expect(planChrome(base, base)).toEqual(NOTHING as ReturnType<typeof planChrome>);
  });

  test("a hover change alone redraws nothing; clearing it resets the card", () => {
    const base = state();
    const hovered = { ...base, hover: { path: "src/a.ts", kind: "file" as const } };
    expect(planChrome(hovered, base)).toEqual(NOTHING as ReturnType<typeof planChrome>);
    expect(planChrome(base, hovered).resetHover).toBe(true);
  });

  test("zooming redraws stats, breadcrumb and legend and drops the card", () => {
    const base = state();
    const plan = planChrome({ ...base, currentPath: "src" }, base);
    expect(plan).toMatchObject({ stats: true, breadcrumb: true, legend: true, resetHover: true, panel: false });
  });

  test("a new snapshot redraws everything snapshot-bound and refreshes an open card", () => {
    const base = state();
    const next = state();
    const plan = planChrome(next, base);
    expect(plan).toMatchObject({ stats: true, breadcrumb: true, legend: true, refreshHover: true, panel: true });
  });

  test("a filter change redraws stats and the legend, not the breadcrumb", () => {
    const base = state();
    const settings = { ...base.settings, filters: { query: "src", language: null } };
    const plan = planChrome({ ...base, settings }, base);
    expect(plan).toMatchObject({ stats: true, breadcrumb: false, sync: true });
  });

  test("highlights redraw the legend and the panel only", () => {
    const base = state();
    const highlights = new Map([["src/a.ts", { path: "src/a.ts", kind: "editing" } as Highlight]]);
    const plan = planChrome({ ...base, highlights }, base);
    expect(plan).toMatchObject({ legend: true, panel: true, stats: false, breadcrumb: false });
  });

  test("health changes update the chip, with or without a snapshot", () => {
    const base = state();
    expect(planChrome({ ...base, liveHealth: "paused" }, base).liveStatus).toBe(true);
    const loading = state({ snapshot: null, liveHealth: "connecting" });
    const plan = planChrome({ ...loading, liveHealth: "live" }, loading);
    expect(plan.liveStatus).toBe(true);
    expect(plan.stats).toBe(false);
  });

  test("an eased or snapped-back cadence refreshes the chip's tooltip and nothing else", () => {
    const base = state();
    const plan = planChrome({ ...base, liveCadenceMs: 8000 }, base);
    expect(plan).toMatchObject({ liveStatus: true, stats: false, legend: false, panel: false, sync: false });
    expect(planChrome(base, base).liveStatus).toBe(false);
  });

  test("messages show once, and a snapshot hides the loading banner", () => {
    const loading = state({ snapshot: null, message: { text: "Mapping…", isError: false } });
    const errored = { ...loading, message: { text: "boom", isError: true } };
    expect(planChrome(errored, loading).message).toBe("show");
    expect(planChrome(errored, errored).message).toBe("keep");
    expect(planChrome(state(), errored).message).toBe("hide");
  });

  test("busy and view switches sync the toolbar, even before a snapshot", () => {
    const loading = state({ snapshot: null });
    expect(planChrome({ ...loading, rescanning: true }, loading).sync).toBe(true);
    expect(planChrome({ ...loading, viewId: "list" }, loading)).toMatchObject({ sync: true, resetHover: true });
  });
});
