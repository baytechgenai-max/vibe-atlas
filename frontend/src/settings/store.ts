/**
 * The single owner of resolved `ViewSettings` after bootstrap.
 *
 * No DOM, no location, no storage access: adapters supply the initial value and a `Persistence`
 * port, so the store is testable in Node and safe inside a sandboxed MCP iframe where touching
 * `window.localStorage` throws.
 */

import {
  DEFAULT_SETTINGS,
  resolveSettings,
  type SettingsLayer,
  type ViewSettings,
} from "./schema.ts";

/**
 * The save/load port for settings. Either method may throw (quota, opaque origin, corrupt data);
 * the store and the adapters catch, so a broken storage backend can never break the UI.
 */
export interface Persistence {
  load(): unknown;
  save(settings: ViewSettings): void;
}

export interface SettingsStore {
  /** Current resolved settings. Returns a copy, so callers cannot mutate the store by accident. */
  get(): ViewSettings;
  patch(patch: SettingsLayer, origin: "user" | "embed"): void;
  reset(): void;
  subscribe(fn: (next: ViewSettings, prev: ViewSettings) => void): () => void;
}

export interface SettingsStoreOptions {
  /** null in the MCP sandbox: read once at bootstrap elsewhere, never write. */
  persistence?: Persistence | null;
}

function cloneSettings(settings: ViewSettings): ViewSettings {
  return { ...settings, filters: { ...settings.filters } };
}

function sameSettings(a: ViewSettings, b: ViewSettings): boolean {
  return (
    a.settingsVersion === b.settingsVersion &&
    a.view === b.view &&
    a.colorBy === b.colorBy &&
    a.theme === b.theme &&
    a.density === b.density &&
    a.showLabels === b.showLabels &&
    a.showLegend === b.showLegend &&
    a.animateHighlights === b.animateHighlights &&
    a.filters.query === b.filters.query &&
    a.filters.language === b.filters.language
  );
}

/** Drops `undefined` entries, including inside `filters`, so a partial layer cannot blank a key. */
function cleanLayer(layer: SettingsLayer): SettingsLayer {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(layer)) {
    if (value === undefined) continue;
    if (key === "filters") {
      if (typeof value !== "object" || value === null) continue;
      const filters: Record<string, unknown> = {};
      for (const [name, filterValue] of Object.entries(value as Record<string, unknown>)) {
        if (filterValue !== undefined) filters[name] = filterValue;
      }
      if (Object.keys(filters).length > 0) out.filters = filters;
    } else {
      out[key] = value;
    }
  }
  return out as SettingsLayer;
}

function withoutLatched(layer: SettingsLayer, latched: ReadonlySet<string>): SettingsLayer {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(layer)) {
    if (latched.has(key)) continue;
    out[key] = value;
  }
  return out as SettingsLayer;
}

/**
 * Re-pins latched keys after a layer is applied: a layer's preset (`view`) may imply a latched key
 * (`review` implies `colorBy: "churn"`), and "cannot change them" has to cover that too.
 */
function pinLatched(next: ViewSettings, prev: ViewSettings, latched: ReadonlySet<string>): ViewSettings {
  if (latched.size === 0) return next;
  const out = { ...next } as unknown as Record<string, unknown>;
  const before = prev as unknown as Record<string, unknown>;
  for (const key of latched) {
    if (key === "filters") out.filters = { ...prev.filters };
    else if (key in before) out[key] = before[key];
  }
  return out as unknown as ViewSettings;
}

export function createSettingsStore(
  initial: ViewSettings,
  options: SettingsStoreOptions = {},
): SettingsStore {
  const persistence = options.persistence ?? null;
  let settings = cloneSettings(initial);
  /** Top-level keys the user touched this session; embed patches may never change them again. */
  const latched = new Set<string>();
  const listeners = new Set<(next: ViewSettings, prev: ViewSettings) => void>();

  const persist = (): void => {
    if (!persistence) return;
    try {
      persistence.save(cloneSettings(settings));
    } catch {
      // Storage is best-effort: quota errors and opaque origins must not break the view.
    }
  };

  const emit = (next: ViewSettings, prev: ViewSettings): void => {
    for (const fn of [...listeners]) fn(cloneSettings(next), cloneSettings(prev));
  };

  return {
    get() {
      return cloneSettings(settings);
    },

    patch(patch, origin) {
      let layer = cleanLayer(patch);
      if (Object.keys(layer).length === 0) return;
      if (origin === "embed") {
        layer = withoutLatched(layer, latched);
        if (Object.keys(layer).length === 0) return;
      }
      const prev = settings;
      let next = resolveSettings([prev, layer]).values as ViewSettings;
      if (origin === "embed") next = pinLatched(next, prev, latched);
      else for (const key of Object.keys(layer)) latched.add(key);
      if (sameSettings(next, prev)) return;
      settings = cloneSettings(next);
      // Embed overrides shape this render only; persisting them would rewrite the user's own
      // choice for every later session.
      if (origin === "user") persist();
      emit(settings, prev);
    },

    reset() {
      const prev = settings;
      latched.clear();
      settings = cloneSettings(DEFAULT_SETTINGS);
      persist();
      if (!sameSettings(settings, prev)) emit(settings, prev);
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
