import { describe, expect, test } from "bun:test";
import {
  DEFAULT_SETTINGS,
  exportSettings,
  importSettings,
  migrateSettings,
  parseSettings,
  resolveSettings,
  SETTINGS_VERSION,
  type ViewSettings,
} from "../../frontend/src/settings/schema.ts";

describe("parseSettings", () => {
  test("accepts a complete valid object", () => {
    const { values, warnings } = parseSettings({
      settingsVersion: 1,
      view: "review",
      colorBy: "churn",
      theme: "dark",
      density: "compact",
      showLabels: false,
      showLegend: false,
      animateHighlights: false,
      filters: { query: "src/", language: "TypeScript" },
    });
    expect(warnings).toEqual([]);
    expect(values).toEqual({
      settingsVersion: 1,
      view: "review",
      colorBy: "churn",
      theme: "dark",
      density: "compact",
      showLabels: false,
      showLegend: false,
      animateHighlights: false,
      filters: { query: "src/", language: "TypeScript" },
    });
  });

  test("rejects non-objects", () => {
    for (const raw of [null, [], 42, "x", true]) {
      const parsed = parseSettings(raw);
      expect(parsed.values).toEqual({});
      expect(parsed.warnings.length).toBeGreaterThan(0);
    }
  });

  test("drops invalid enums and types with one warning each", () => {
    const { values, warnings } = parseSettings({ view: "fancy", colorBy: "size", theme: "sepia", density: "wide", showLabels: "yes" });
    expect(values).toEqual({});
    expect(warnings).toEqual([
      "view must be one of overview, review, onboarding; ignored",
      "colorBy must be one of language, churn, age; ignored",
      "theme must be one of auto, light, dark; ignored",
      "density must be one of comfortable, compact; ignored",
      "showLabels must be true or false; ignored",
    ]);
  });

  test("reports unknown keys but keeps the valid ones", () => {
    const { values, warnings } = parseSettings({ theme: "light", accent: "#f00", nested: { a: 1 } });
    expect(values).toEqual({ theme: "light" });
    expect(warnings).toEqual(['unknown key "accent" ignored', 'unknown key "nested" ignored']);
  });

  test("validates filters and clamps long strings", () => {
    const long = "x".repeat(500);
    const { values, warnings } = parseSettings({ filters: { query: long, language: long } });
    expect(values.filters?.query.length).toBe(200);
    expect(values.filters?.language?.length).toBe(60);
    expect(warnings).toEqual([]);

    const bad = parseSettings({ filters: { query: 7, language: 3 } });
    expect(bad.values.filters).toBeUndefined();
    expect(bad.warnings).toContain("filters.query must be a string; ignored");
    expect(bad.warnings).toContain("filters.language must be a string or null; ignored");

    expect(parseSettings({ filters: { language: null } }).values.filters).toEqual({ query: "", language: null });
    expect(parseSettings({ filters: [] }).warnings).toContain("filters must be an object; ignored");
  });

  test("only partially sets filters when only one key is present", () => {
    expect(parseSettings({ filters: { query: "api" } }).values.filters).toEqual({ query: "api", language: null });
    expect(parseSettings({ filters: { language: "Go" } }).values.filters).toEqual({ query: "", language: "Go" });
  });
});

describe("migrateSettings and importSettings", () => {
  test("flags a newer blob instead of guessing", () => {
    const result = migrateSettings({ settingsVersion: 99, theme: "dark" });
    expect(result.future).toBe(true);
    expect(result.values).toEqual({});
    expect(result.warnings[0]).toContain("newer version");
  });

  test("accepts the current version and rejects version zero", () => {
    expect(migrateSettings({ settingsVersion: SETTINGS_VERSION, theme: "light" }).values).toEqual({ settingsVersion: 1, theme: "light" });
    const zero = migrateSettings({ settingsVersion: 0 });
    expect(zero.future).toBe(false);
    expect(zero.values).toEqual({});
  });

  test("import round-trips an export", () => {
    const settings: ViewSettings = {
      ...DEFAULT_SETTINGS,
      view: "onboarding",
      theme: "dark",
      density: "compact",
      filters: { query: "packages/", language: "Markdown" },
    };
    const text = exportSettings(settings);
    expect(text.indexOf("settingsVersion")).toBeLessThan(text.indexOf("view"));
    const { values, warnings } = importSettings(text);
    expect(warnings).toEqual([]);
    expect(values).toEqual(settings);
  });

  test("import reports bad JSON and future versions", () => {
    expect(importSettings("{oops").warnings).toEqual(["that is not valid JSON"]);
    expect(importSettings(JSON.stringify({ settingsVersion: 99 })).warnings[0]).toContain("newer version");
  });
});

describe("resolveSettings", () => {
  test("returns defaults with no layers", () => {
    const { values } = resolveSettings([]);
    expect(values).toEqual(DEFAULT_SETTINGS);
  });

  test("applies a preset and lets explicit keys in the same layer win", () => {
    const review = resolveSettings([{ view: "review", colorBy: "language" }]).values as ViewSettings;
    expect(review.colorBy).toBe("language");
    expect(review.view).toBe("review");
    expect(review).toMatchObject({ showLabels: true, showLegend: true, animateHighlights: true, density: "comfortable" });

    const pure = resolveSettings([{ view: "onboarding" }]).values as ViewSettings;
    expect(pure.animateHighlights).toBe(false);
    expect(pure.colorBy).toBe("language");
  });

  test("later layers win, including their presets over earlier explicit keys", () => {
    const { values } = resolveSettings([
      { colorBy: "language", theme: "light" }, // URL
      { view: "review", density: "compact" }, // storage
    ]);
    expect(values).toMatchObject({ view: "review", colorBy: "churn", theme: "light", density: "compact" });
  });

  test("filters merge per key across layers", () => {
    const { values } = resolveSettings([{ filters: { query: "src" } }, { filters: { language: "Go" } }]);
    expect(values.filters).toEqual({ query: "src", language: "Go" });
  });

  test("skips nullish layers and always stamps the current version", () => {
    const { values } = resolveSettings([null, { theme: "dark" }, undefined]);
    expect(values.theme).toBe("dark");
    expect(values.settingsVersion).toBe(SETTINGS_VERSION);
  });
});
