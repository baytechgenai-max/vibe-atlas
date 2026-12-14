/**
 * Where the layers come from: URL query, persisted JSON, host context, and a browser localStorage
 * persistence. Only `bootstrap.ts` imports this module, so no component can assume a URL or a
 * writable storage exist.
 *
 * The DOM is described structurally (`SettingsWindow`, `SettingsDocument`) rather than with the
 * global `Window`/`Document` types so this file also type-checks where the DOM lib is not loaded
 * (the backend test program) while a real `window`/`document` still satisfies these interfaces.
 */

import {
  exportSettings,
  migrateSettings,
  parseSettings,
  type SettingsLayer,
} from "./schema.ts";
import type { Persistence } from "./store.ts";

/** The slice of `Storage` the persistence needs; a real `Storage` matches it. */
export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The slice of `Window` the persistence needs; a real `Window` matches it. */
export interface SettingsWindow {
  readonly localStorage?: SettingsStorage | null;
}

/** The slice of `Element` the document applier needs; a real `Element` matches it. */
export interface SettingsElement {
  setAttribute(name: string, value: string): void;
}

/** The slice of `Document` the document applier needs; a real `Document` matches it. */
export interface SettingsDocument {
  readonly documentElement: SettingsElement;
}

/** URL parameter name → settings key. `focus` is handled separately (it maps to `filters.query`). */
const URL_PARAMS: ReadonlyArray<readonly [param: string, key: "view" | "colorBy" | "theme" | "density"]> = [
  ["view", "view"],
  ["color", "colorBy"],
  ["theme", "theme"],
  ["density", "density"],
];

/**
 * Reads the whitelisted URL parameters into a layer. Values are validated by `parseSettings`, and
 * anything invalid or unknown is dropped silently: a shared link with `?color=bogus` should still
 * open, not show an error.
 *
 * `focus` is deliberately not a setting: the renderer's view hint zooms/selects it, and turning a
 * shared link into a persisted path filter would both hide the rest of the map and rewrite the
 * recipient's stored filters.
 */
export function urlLayer(search: string): SettingsLayer {
  const params = new URLSearchParams(search);
  const raw: Record<string, unknown> = {};
  for (const [param, key] of URL_PARAMS) {
    const value = params.get(param);
    if (value !== null) raw[key] = value;
  }

  const { values } = parseSettings(raw);
  const { filters, ...rest } = values;
  const layer: SettingsLayer = { ...rest };
  if (filters !== undefined) layer.filters = { query: filters.query };
  return layer;
}

export interface StorageLayerResult {
  layer: SettingsLayer | null;
  /** The stored blob is newer than this build: ignored, and callers must not overwrite it. */
  future: boolean;
}

/**
 * Loads and validates persisted settings. Never throws: a throwing `load`, bad JSON, a version
 * from the future or a blob with nothing valid all degrade to `layer: null`.
 */
export function storageLayer(persistence: Persistence | null): StorageLayerResult {
  if (!persistence) return { layer: null, future: false };

  let raw: unknown;
  try {
    raw = persistence.load();
  } catch {
    return { layer: null, future: false };
  }

  const migrated = migrateSettings(raw);
  if (migrated.future) return { layer: null, future: true };

  const { settingsVersion: _version, filters, ...rest } = migrated.values;
  const layer: SettingsLayer = { ...rest };
  if (filters !== undefined) layer.filters = { ...filters };
  return Object.keys(layer).length > 0 ? { layer, future: false } : { layer: null, future: false };
}

/**
 * A `Persistence` over `win.localStorage` (namespaced key, canonical export JSON).
 *
 * Access can throw in an MCP iframe with an opaque origin, or when third-party storage is
 * partitioned/blocked. In that case the value lives in memory for this session: reads and writes
 * keep working within the mount, and a later real write is attempted on every save, so a transient
 * failure does not permanently pin the session to memory.
 */
export function createBrowserPersistence(
  win: SettingsWindow,
  namespace = "vibe-atlas.settings.v1",
): Persistence {
  let memory: string | null = null;

  const storage = (): SettingsStorage | null => {
    try {
      return win.localStorage ?? null;
    } catch {
      return null;
    }
  };

  const parse = (text: string | null): unknown => {
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  return {
    load() {
      const target = storage();
      if (!target) return parse(memory);
      try {
        return parse(target.getItem(namespace));
      } catch {
        return parse(memory);
      }
    },

    save(settings) {
      const text = exportSettings(settings);
      memory = text;
      const target = storage();
      if (!target) return;
      try {
        target.setItem(namespace, text);
      } catch {
        // Quota or a storage that throws on write: keep the in-memory copy only.
      }
    },
  };
}

/**
 * Host context contributes only a concrete theme. `auto` (or a missing value) adds nothing, so the
 * stored/URL choice survives and `auto` keeps following `prefers-color-scheme`.
 */
export function hostLayer(context: { theme?: "light" | "dark" }): SettingsLayer {
  return context.theme === "light" || context.theme === "dark" ? { theme: context.theme } : {};
}
