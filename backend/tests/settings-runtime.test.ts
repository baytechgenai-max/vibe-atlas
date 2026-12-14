import { describe, expect, test } from "bun:test";
import {
  DEFAULT_SETTINGS,
  SETTINGS_VERSION,
  resolveSettings,
  type SettingsLayer,
  type ViewSettings,
} from "../../frontend/src/settings/schema.ts";
import { createSettingsStore, type Persistence } from "../../frontend/src/settings/store.ts";
import {
  createBrowserPersistence,
  hostLayer,
  storageLayer,
  urlLayer,
  type SettingsStorage,
  type SettingsWindow,
} from "../../frontend/src/settings/adapters.ts";
import { applyDocumentSettings, bootstrapSettings } from "../../frontend/src/settings/bootstrap.ts";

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

function memoryStorage(): { win: SettingsWindow; cells: Map<string, string> } {
  const cells = new Map<string, string>();
  const storage: SettingsStorage = {
    getItem: (key) => cells.get(key) ?? null,
    setItem: (key, value) => {
      cells.set(key, value);
    },
  };
  return { win: { localStorage: storage }, cells };
}

const dark: ViewSettings = { ...DEFAULT_SETTINGS, theme: "dark", filters: { ...DEFAULT_SETTINGS.filters } };

describe("settings store", () => {
  test("applies a preset carried by a patch", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    store.patch({ view: "review" }, "embed");
    expect(store.get()).toMatchObject({
      settingsVersion: SETTINGS_VERSION,
      view: "review",
      colorBy: "churn",
      density: "comfortable",
      animateHighlights: true,
    });

    store.patch({ view: "onboarding" }, "embed");
    expect(store.get()).toMatchObject({ view: "onboarding", colorBy: "language", animateHighlights: false });
  });

  test("explicit keys in a layer beat that layer's preset", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    store.patch({ view: "onboarding", animateHighlights: true }, "embed");
    expect(store.get().view).toBe("onboarding");
    expect(store.get().animateHighlights).toBe(true);
  });

  test("merges filters per key and keeps the rest of the settings", () => {
    const store = createSettingsStore({
      ...DEFAULT_SETTINGS,
      filters: { query: "src", language: "Go" },
    });
    store.patch({ filters: { query: "api" } }, "user");
    expect(store.get().filters).toEqual({ query: "api", language: "Go" });
  });

  test("notifies subscribers with next and prev, and unsubscribe stops it", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    const events: Array<{ next: ViewSettings; prev: ViewSettings }> = [];
    const off = store.subscribe((next, prev) => events.push({ next, prev }));

    store.patch({ theme: "dark" }, "user");
    store.patch({ density: "compact" }, "user");

    expect(events).toHaveLength(2);
    expect(events[0]!.prev.theme).toBe("auto");
    expect(events[0]!.next.theme).toBe("dark");
    expect(events[1]!.prev.theme).toBe("dark");
    expect(events[1]!.next.density).toBe("compact");

    off();
    store.patch({ theme: "light" }, "user");
    expect(events).toHaveLength(2);
  });

  test("does not notify when a patch changes nothing", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.patch({ theme: "auto" }, "user");
    store.patch({}, "user");
    store.patch({ theme: undefined }, "user");
    expect(calls).toBe(0);
  });

  test("get returns a copy that cannot mutate the store", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    const snapshot = store.get();
    snapshot.theme = "dark";
    snapshot.filters.query = "hacked";
    expect(store.get().theme).toBe("auto");
    expect(store.get().filters.query).toBe("");
  });

  test("reset restores defaults and clears the latch", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    store.patch({ view: "review", theme: "dark", density: "compact" }, "user");
    store.reset();
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
  });
});

describe("latch (user choices beat later embed patches)", () => {
  test("blocks an embed patch of a key the user touched", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    store.patch({ density: "compact" }, "user");
    store.patch({ density: "comfortable" }, "embed");
    expect(store.get().density).toBe("compact");
  });

  test("still applies embed patches for keys the user has not touched", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    store.patch({ density: "compact" }, "user");
    store.patch({ density: "comfortable", showLegend: false, view: "review" }, "embed");
    expect(store.get()).toMatchObject({
      density: "compact",
      showLegend: false,
      view: "review",
      colorBy: "churn",
    });
  });

  test("a preset cannot change a latched key as a side effect", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    store.patch({ colorBy: "language" }, "user");
    store.patch({ view: "review" }, "embed");
    expect(store.get().view).toBe("review");
    expect(store.get().colorBy).toBe("language");
  });

  test("filters latch as a whole key", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    store.patch({ filters: { query: "src" } }, "user");
    store.patch({ filters: { language: "Go", query: "api" } }, "embed");
    expect(store.get().filters).toEqual({ query: "src", language: null });
  });

  test("the user can still change a latched key themselves", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    store.patch({ density: "compact" }, "user");
    store.patch({ density: "comfortable" }, "embed");
    store.patch({ density: "comfortable" }, "user");
    expect(store.get().density).toBe("comfortable");
  });

  test("reset clears the latch so embed works again", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS);
    store.patch({ density: "compact" }, "user");
    store.reset();
    store.patch({ density: "compact" }, "embed");
    expect(store.get().density).toBe("compact");
  });
});

describe("persistence", () => {
  test("saves the resolved settings on every change", () => {
    const { persistence, saves } = fakePersistence();
    const store = createSettingsStore(DEFAULT_SETTINGS, { persistence });
    store.patch({ theme: "dark", filters: { query: "src" } }, "user");
    expect(saves).toHaveLength(1);
    expect(saves[0]).toEqual(store.get());
    expect(saves[0]!.theme).toBe("dark");
    expect(saves[0]!.filters).toEqual({ query: "src", language: null });
    expect("settingsVersion" in saves[0]!).toBe(true);

    store.reset();
    expect(saves).toHaveLength(2);
    expect(saves[1]).toEqual(DEFAULT_SETTINGS);
  });

  test("a throwing save does not escape patch", () => {
    const persistence: Persistence = {
      load: () => null,
      save: () => {
        throw new Error("QuotaExceededError");
      },
    };
    const store = createSettingsStore(DEFAULT_SETTINGS, { persistence });
    expect(() => store.patch({ theme: "dark" }, "user")).not.toThrow();
    expect(() => store.reset()).not.toThrow();
    expect(store.get().theme).toBe("auto");
  });

  test("works with no persistence at all", () => {
    const store = createSettingsStore(DEFAULT_SETTINGS, { persistence: null });
    expect(() => store.patch({ theme: "dark" }, "user")).not.toThrow();
    expect(store.get().theme).toBe("dark");
  });

  test("createBrowserPersistence round-trips through localStorage", () => {
    const { win, cells } = memoryStorage();
    const persistence = createBrowserPersistence(win);
    expect(cells.size).toBe(0);

    persistence.save(dark);
    expect(cells.has("vibe-atlas.settings.v1")).toBe(true);
    expect(JSON.parse(cells.get("vibe-atlas.settings.v1")!).theme).toBe("dark");
    expect(persistence.load()).toMatchObject({ settingsVersion: 1, theme: "dark" });

    const named = createBrowserPersistence(win, "custom.ns");
    named.save(dark);
    expect(cells.has("custom.ns")).toBe(true);
  });

  test("createBrowserPersistence degrades to memory when access throws", () => {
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

  test("createBrowserPersistence ignores corrupt stored JSON", () => {
    const { win, cells } = memoryStorage();
    cells.set("vibe-atlas.settings.v1", "{oops");
    const persistence = createBrowserPersistence(win);
    expect(persistence.load()).toBeNull();
  });
});

describe("adapters", () => {
  test("urlLayer reads only the whitelisted parameters", () => {
    expect(urlLayer("?view=review&color=age&theme=dark&density=compact")).toEqual({
      view: "review",
      colorBy: "age",
      theme: "dark",
      density: "compact",
    });
    expect(urlLayer("?colorBy=churn&showLabels=false&foo=1")).toEqual({});
    expect(urlLayer("")).toEqual({});
  });

  test("urlLayer ignores focus: it is a view hint, not a persisted filter", () => {
    expect(urlLayer("?focus=src%2Flib")).toEqual({});
    expect(urlLayer("?focus=src&focus=api")).toEqual({});
    expect(urlLayer(`?focus=${"x".repeat(500)}`)).toEqual({});
  });

  test("urlLayer ignores bad values silently", () => {
    expect(urlLayer("?view=fancy&color=size&theme=sepia&density=wide")).toEqual({});
    expect(urlLayer("?theme=light&view=bogus")).toEqual({ theme: "light" });
  });

  test("storageLayer returns null without a persistence", () => {
    expect(storageLayer(null)).toEqual({ layer: null, future: false });
  });

  test("storageLayer parses a valid blob and strips the version", () => {
    const result = storageLayer({
      load: () => ({ settingsVersion: 1, theme: "dark", density: "compact", filters: { query: "api", language: "Go" } }),
      save: () => {},
    });
    expect(result.future).toBe(false);
    expect(result.layer).toEqual({ theme: "dark", density: "compact", filters: { query: "api", language: "Go" } });
    expect(result.layer !== null && "settingsVersion" in result.layer).toBe(false);
  });

  test("storageLayer flags a blob from the future and returns no layer", () => {
    expect(storageLayer({ load: () => ({ settingsVersion: 2, theme: "dark" }), save: () => {} })).toEqual({
      layer: null,
      future: true,
    });
  });

  test("storageLayer never throws", () => {
    const throwing: Persistence = {
      load: () => {
        throw new Error("SecurityError");
      },
      save: () => {},
    };
    expect(storageLayer(throwing)).toEqual({ layer: null, future: false });
    expect(storageLayer({ load: () => "not json", save: () => {} })).toEqual({ layer: null, future: false });
    expect(storageLayer({ load: () => ({ accent: "#f00" }), save: () => {} })).toEqual({ layer: null, future: false });
    expect(storageLayer({ load: () => null, save: () => {} })).toEqual({ layer: null, future: false });
  });

  test("hostLayer only supplies a concrete theme", () => {
    expect(hostLayer({})).toEqual({});
    expect(hostLayer({ theme: "dark" })).toEqual({ theme: "dark" });
    expect(hostLayer({ theme: "light" })).toEqual({ theme: "light" });
    expect(hostLayer({ theme: undefined })).toEqual({});
  });
});

describe("bootstrap", () => {
  test("resolves url < storage < embed", () => {
    const { persistence } = fakePersistence({
      settingsVersion: 1,
      theme: "light",
      density: "compact",
      showLabels: false,
    });
    const search = "?view=review&color=age&theme=dark&density=comfortable";
    const { store, warnings } = bootstrapSettings({
      search,
      persistence,
      embed: { density: "compact" },
    });

    expect(warnings).toEqual([]);
    expect(store.get()).toEqual({
      settingsVersion: SETTINGS_VERSION,
      view: "review",
      colorBy: "age",
      theme: "light", // storage beats the URL
      density: "compact", // storage/embed beat the URL
      showLabels: false,
      showLegend: true,
      animateHighlights: true,
      filters: { query: "", language: null },
    });
  });

  test("the store equals resolveSettings over the same layers", () => {
    const search = "?view=review&color=age";
    const storedLayer: SettingsLayer = { theme: "light", showLegend: false };
    const embedLayer: SettingsLayer = { filters: { language: "Go" }, density: "compact" };
    const { store } = bootstrapSettings({
      search,
      persistence: { load: () => ({ settingsVersion: 1, ...storedLayer }), save: () => {} },
      embed: embedLayer,
    });
    const expected = resolveSettings([urlLayer(search), storedLayer, embedLayer]).values;
    expect(store.get()).toEqual(expected as ViewSettings);
  });

  test("ignores future-version storage with a warning", () => {
    const { store, warnings } = bootstrapSettings({
      search: "",
      persistence: { load: () => ({ settingsVersion: 99, theme: "dark" }), save: () => {} },
    });
    expect(store.get().theme).toBe("auto");
    expect(warnings.some((warning) => warning.includes("newer version"))).toBe(true);
  });

  test("host theme fills auto but never overrides an explicit choice", () => {
    const hostOnly = bootstrapSettings({ search: "", persistence: null, hostTheme: "dark" });
    expect(hostOnly.store.get().theme).toBe("dark");

    const noHost = bootstrapSettings({ search: "", persistence: null });
    expect(noHost.store.get().theme).toBe("auto");

    const explicitUrl = bootstrapSettings({ search: "?theme=light", persistence: null, hostTheme: "dark" });
    expect(explicitUrl.store.get().theme).toBe("light");

    const explicitStorage = bootstrapSettings({
      search: "",
      persistence: { load: () => ({ settingsVersion: 1, theme: "light" }), save: () => {} },
      hostTheme: "dark",
    });
    expect(explicitStorage.store.get().theme).toBe("light");

    const explicitEmbed = bootstrapSettings({
      search: "",
      persistence: null,
      hostTheme: "dark",
      embed: { theme: "light" },
    });
    expect(explicitEmbed.store.get().theme).toBe("light");
  });

  test("patching the bootstrapped store persists through the injected persistence", () => {
    const { persistence, saves } = fakePersistence();
    const { store } = bootstrapSettings({ search: "?theme=light", persistence });
    store.patch({ theme: "dark" }, "user");
    expect(saves).toHaveLength(1);
    expect(saves[0]!.theme).toBe("dark");
  });

  test("a bad URL does not prevent bootstrap", () => {
    const { store } = bootstrapSettings({ search: "?theme=sepia&density=wide", persistence: null });
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
  });
});

describe("applyDocumentSettings", () => {
  function fakeDocument(): { attrs: Map<string, string>; doc: { documentElement: { setAttribute(name: string, value: string): void } } } {
    const attrs = new Map<string, string>();
    return {
      attrs,
      doc: {
        documentElement: {
          setAttribute: (name: string, value: string) => {
            attrs.set(name, value);
          },
        },
      },
    };
  }

  test("writes data-theme and data-density", () => {
    const { attrs, doc } = fakeDocument();
    applyDocumentSettings(doc, { ...DEFAULT_SETTINGS, theme: "dark", density: "compact" }, "light");
    expect(attrs.get("data-theme")).toBe("dark");
    expect(attrs.get("data-density")).toBe("compact");
  });

  test("resolves auto to the supplied theme and defaults to light", () => {
    const { attrs, doc } = fakeDocument();
    applyDocumentSettings(doc, DEFAULT_SETTINGS, "dark");
    expect(attrs.get("data-theme")).toBe("dark");
    expect(attrs.get("data-density")).toBe("comfortable");

    applyDocumentSettings(doc, DEFAULT_SETTINGS);
    expect(attrs.get("data-theme")).toBe("light");
  });
});

describe("origin-aware persistence", () => {
  test("embed patches shape this render but are not written to storage", () => {
    const { persistence, saves } = fakePersistence();
    const store = createSettingsStore(DEFAULT_SETTINGS, { persistence });
    store.patch({ colorBy: "churn" }, "embed");
    expect(store.get().colorBy).toBe("churn");
    expect(saves).toHaveLength(0);
    store.patch({ density: "compact" }, "user");
    expect(saves).toHaveLength(1);
  });

  test("a blob from a newer build is never overwritten", () => {
    const { persistence, saves } = fakePersistence({ settingsVersion: 99, theme: "dark" });
    const { store, warnings } = bootstrapSettings({ search: "", persistence });
    expect(warnings.some((warning) => warning.includes("newer version"))).toBe(true);
    store.patch({ theme: "light" }, "user");
    expect(store.get().theme).toBe("light");
    expect(saves).toHaveLength(0);
  });
});
