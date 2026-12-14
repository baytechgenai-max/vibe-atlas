import { describe, expect, test } from "bun:test";
import {
  DEFAULT_SETTINGS,
  SETTINGS_VERSION,
  resolveSettings,
  type SettingsLayer,
  type ViewSettings,
} from "../../frontend/src/settings/schema.ts";
import {
  createBrowserPersistence,
  storageLayer,
  urlLayer,
  type SettingsStorage,
  type SettingsWindow,
} from "../../frontend/src/settings/adapters.ts";
import { createSettingsStore, type Persistence } from "../../frontend/src/settings/store.ts";
import { bootstrapSettings } from "../../frontend/src/settings/bootstrap.ts";

const dark: ViewSettings = { ...DEFAULT_SETTINGS, theme: "dark", filters: { ...DEFAULT_SETTINGS.filters } };

function fakePersistence(initial: unknown = null): { persistence: Persistence; saves: ViewSettings[] } {
  let stored: unknown = initial;
  const saves: ViewSettings[] = [];
  return {
    saves,
    persistence: {
      load: () => stored,
      save: (settings) => {
        saves.push(settings);
        stored = settings;
      },
    },
  };
}

function windowWith(storage: SettingsStorage): SettingsWindow {
  return { localStorage: storage };
}

describe("urlLayer edge cases", () => {
  test("accepts view, color, theme and density, and maps color to colorBy", () => {
    expect(urlLayer("?view=review&color=churn&theme=dark&density=compact&focus=src%2Flib")).toEqual({
      view: "review",
      colorBy: "churn",
      theme: "dark",
      density: "compact",
    });
  });

  test("ignores every other parameter, including non-whitelisted settings keys", () => {
    expect(
      urlLayer("?showLabels=false&showLegend=false&animateHighlights=false&colorBy=churn&language=Go&query=x&settingsVersion=2&foo=1"),
    ).toEqual({});
    // `language` is a stored filter only: a shared link must not override it.
    expect(urlLayer("?language=Go")).toEqual({});
  });

  test("percent-decodes values before validating them", () => {
    expect(urlLayer("?theme=da%72k")).toEqual({ theme: "dark" });
    // `focus` is a view hint, not a setting; it must not become a path filter.
    expect(urlLayer("?focus=src%2Flib%20x%26y")).toEqual({});
    expect(urlLayer("?focus=a+b")).toEqual({});
  });

  test("returns no keys for an empty search", () => {
    expect(urlLayer("")).toEqual({});
    expect(urlLayer("?")).toEqual({});
    expect(urlLayer("?focus=")).toEqual({});
  });

  test("drops invalid values silently and keeps valid siblings", () => {
    expect(urlLayer("?view=fancy&color=size&theme=sepia&density=wide")).toEqual({});
    expect(urlLayer("?theme=light&view=bogus&focus=api")).toEqual({ theme: "light" });
  });

  test("takes the first of a repeated parameter", () => {
    expect(urlLayer("?theme=dark&theme=light")).toEqual({ theme: "dark" });
  });
});

describe("storageLayer edge cases", () => {
  test("a future-version blob yields no layer and future: true", () => {
    for (const version of [2, 99]) {
      expect(storageLayer({ load: () => ({ settingsVersion: version, theme: "dark" }), save: () => {} })).toEqual({
        layer: null,
        future: true,
      });
    }
  });

  test("corrupt or non-object blobs yield no layer", () => {
    const corrupt = [
      "{oops",
      "",
      42,
      true,
      [],
      { settingsVersion: 1, theme: "sepia" },
      undefined,
      null,
    ];
    for (const raw of corrupt) {
      const result = storageLayer({ load: () => raw, save: () => {} });
      expect(result).toEqual({ layer: null, future: false });
    }
  });

  test("a non-integer version is dropped but the valid keys survive", () => {
    const result = storageLayer({ load: () => ({ settingsVersion: "1", theme: "dark" }), save: () => {} });
    expect(result).toEqual({ layer: { theme: "dark" }, future: false });
  });

  test("a valid blob becomes a layer with the version stripped and filters kept", () => {
    const result = storageLayer({
      load: () => ({
        settingsVersion: 1,
        theme: "dark",
        density: "compact",
        filters: { query: "api", language: "Go" },
      }),
      save: () => {},
    });
    expect(result.future).toBe(false);
    expect(result.layer).toEqual({ theme: "dark", density: "compact", filters: { query: "api", language: "Go" } });
    expect(result.layer !== null && "settingsVersion" in result.layer).toBe(false);
  });

  test("a throwing load never escapes", () => {
    const throwing: Persistence = {
      load: () => {
        throw new Error("SecurityError");
      },
      save: () => {},
    };
    expect(() => storageLayer(throwing)).not.toThrow();
    expect(storageLayer(throwing)).toEqual({ layer: null, future: false });
  });
});

describe("createBrowserPersistence edge cases", () => {
  test("a sandboxed storage that throws on getItem and setItem falls back to memory for the session", () => {
    const sandboxed = windowWith({
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    });
    const persistence = createBrowserPersistence(sandboxed);

    expect(persistence.load()).toBeNull();
    expect(() => persistence.save(dark)).not.toThrow();
    expect(persistence.load()).toMatchObject({ settingsVersion: SETTINGS_VERSION, theme: "dark" });

    // The second save replaces the in-memory copy and still does not throw.
    const light: ViewSettings = { ...dark, theme: "light", filters: { query: "src", language: "Go" } };
    expect(() => persistence.save(light)).not.toThrow();
    expect(persistence.load()).toMatchObject({ theme: "light", filters: { query: "src", language: "Go" } });
  });

  test("a missing localStorage behaves like the sandbox", () => {
    const persistence = createBrowserPersistence({});
    expect(persistence.load()).toBeNull();
    expect(() => persistence.save(dark)).not.toThrow();
    expect(persistence.load()).toMatchObject({ theme: "dark" });
  });

  test("a quota error on save does not propagate and is retried on the next save", () => {
    const writes: string[] = [];
    const quota = windowWith({
      getItem: () => null,
      setItem: (key) => {
        writes.push(key);
        throw new Error("QuotaExceededError");
      },
    });
    const persistence = createBrowserPersistence(quota);

    expect(() => persistence.save(dark)).not.toThrow();
    expect(() => persistence.save({ ...dark, density: "compact" })).not.toThrow();
    expect(writes).toEqual(["vibe-atlas.settings.v1", "vibe-atlas.settings.v1"]);
  });

  test("a throwing localStorage getter never escapes load or save", () => {
    const hostile = Object.defineProperty({}, "localStorage", {
      get() {
        throw new Error("SecurityError");
      },
    }) as SettingsWindow;
    const persistence = createBrowserPersistence(hostile);
    expect(persistence.load()).toBeNull();
    expect(() => persistence.save(dark)).not.toThrow();
    expect(persistence.load()).toMatchObject({ theme: "dark" });
  });
});

describe("bootstrapSettings edge cases", () => {
  test("applies url < storage < embed per key", () => {
    const { persistence } = fakePersistence({
      settingsVersion: 1,
      theme: "light",
      colorBy: "churn",
      density: "comfortable",
    });
    const { store, warnings } = bootstrapSettings({
      search: "?view=onboarding&color=age&theme=dark&density=compact&focus=api",
      persistence,
      embed: { density: "compact" },
    });

    expect(warnings).toEqual([]);
    expect(store.get()).toEqual({
      settingsVersion: SETTINGS_VERSION,
      view: "onboarding", // URL only
      colorBy: "churn", // storage beats URL
      theme: "light", // storage beats URL
      density: "compact", // embed beats storage and URL
      showLabels: true,
      showLegend: true,
      animateHighlights: false, // onboarding preset
      filters: { query: "", language: null }, // URL focus is a view hint, not a filter
    });
  });

  test("an embed override applies at bootstrap, then a user patch latches that key", () => {
    const { store } = bootstrapSettings({ search: "", persistence: null, embed: { density: "compact" } });
    expect(store.get().density).toBe("compact");

    store.patch({ density: "comfortable" }, "user");
    store.patch({ density: "compact" }, "embed");
    expect(store.get().density).toBe("comfortable");

    // Keys the user has not touched still accept embed patches.
    store.patch({ theme: "dark", filters: { query: "src" } }, "embed");
    expect(store.get().theme).toBe("dark");
    expect(store.get().filters.query).toBe("src");
  });

  test("a future-version blob is ignored with its warning text and does not block the URL", () => {
    const { persistence, saves } = fakePersistence({ settingsVersion: 2, theme: "light" });
    const { store, warnings } = bootstrapSettings({ search: "?theme=dark", persistence });

    expect(warnings).toContain("settings are from a newer version; left untouched");
    expect(store.get().theme).toBe("dark");
    // Bootstrap itself must not overwrite the newer blob.
    expect(saves).toHaveLength(0);
  });

  test("store.get() equals resolveSettings over the same layers", () => {
    const search = "?view=review&theme=dark&focus=src%2Flib";
    const storedBlob = { settingsVersion: 1, density: "compact" };
    const embed: SettingsLayer = { filters: { language: "Rust" }, showLegend: false };
    const { store } = bootstrapSettings({
      search,
      persistence: { load: () => storedBlob, save: () => {} },
      embed,
    });

    const stored = storageLayer({ load: () => storedBlob, save: () => {} });
    const expected = resolveSettings([urlLayer(search), stored.layer, embed]).values;
    expect(store.get()).toEqual(expected as ViewSettings);
  });

  test("store.get() equals resolveSettings when host theme fills an auto theme", () => {
    const { store } = bootstrapSettings({ search: "?density=compact", persistence: null, hostTheme: "dark" });
    const expected = resolveSettings([urlLayer("?density=compact"), { theme: "dark" }]).values;
    expect(store.get()).toEqual(expected as ViewSettings);
  });
});

describe("store.patch filters and latch edges", () => {
  test("merges filters per key in both directions", () => {
    const store = createSettingsStore({ ...DEFAULT_SETTINGS, filters: { query: "src", language: "Go" } });

    store.patch({ filters: { query: "api" } }, "user");
    expect(store.get().filters).toEqual({ query: "api", language: "Go" });

    store.patch({ filters: { language: "Rust" } }, "user");
    expect(store.get().filters).toEqual({ query: "api", language: "Rust" });

    store.patch({ filters: { language: null } }, "user");
    expect(store.get().filters).toEqual({ query: "api", language: null });
  });

  test("undefined filter keys do not blank the other filter keys", () => {
    const store = createSettingsStore({ ...DEFAULT_SETTINGS, filters: { query: "src", language: "Go" } });
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });

    store.patch({ filters: { query: undefined, language: undefined } }, "user");
    expect(store.get().filters).toEqual({ query: "src", language: "Go" });
    expect(calls).toBe(0);
  });

  test("reset clears the latch so a later embed patch applies", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    store.patch({ density: "compact" }, "user");
    store.patch({ density: "comfortable" }, "embed");
    expect(store.get().density).toBe("compact");

    store.reset();
    expect(store.get().density).toBe("comfortable");

    store.patch({ density: "compact" }, "embed");
    expect(store.get().density).toBe("compact");
  });

  test("reset also unlatches filters as a whole key", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    store.patch({ filters: { query: "src" } }, "user");
    store.reset();
    store.patch({ filters: { query: "api", language: "Go" } }, "embed");
    expect(store.get().filters).toEqual({ query: "api", language: "Go" });
  });
});
