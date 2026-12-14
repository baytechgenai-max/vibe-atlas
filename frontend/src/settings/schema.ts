/**
 * View settings: the typed, versioned, layered configuration every UI component consumes.
 *
 * Pure functions only. Reading URL or storage happens in adapters so this module stays testable
 * and so no component can accidentally assume a browser.
 */

export const SETTINGS_VERSION = 1 as const;

export type ViewPreset = "overview" | "review" | "onboarding";
export type ColorBy = "language" | "churn" | "age";
export type ThemeChoice = "auto" | "light" | "dark";
export type Density = "comfortable" | "compact";

export interface SettingsFilters {
  query: string;
  /** Language name, not its index in the snapshot: indices shift when a rescan finds new languages. */
  language: string | null;
}

export interface ViewSettings {
  settingsVersion: typeof SETTINGS_VERSION;
  view: ViewPreset;
  colorBy: ColorBy;
  theme: ThemeChoice;
  density: Density;
  showLabels: boolean;
  showLegend: boolean;
  animateHighlights: boolean;
  filters: SettingsFilters;
}

export const DEFAULT_SETTINGS: ViewSettings = {
  settingsVersion: SETTINGS_VERSION,
  view: "overview",
  colorBy: "language",
  theme: "auto",
  density: "comfortable",
  showLabels: true,
  showLegend: true,
  animateHighlights: true,
  filters: { query: "", language: null },
};

/** A preset is the starting point for a use case; explicit keys in later layers still win. */
export const PRESETS: Record<ViewPreset, Partial<ViewSettings>> = {
  overview: { colorBy: "language", showLabels: true, showLegend: true, animateHighlights: true, density: "comfortable" },
  review: { colorBy: "churn", showLabels: true, showLegend: true, animateHighlights: true, density: "comfortable" },
  onboarding: { colorBy: "language", showLabels: true, showLegend: true, animateHighlights: false, density: "comfortable" },
};

export const VIEW_PRESETS: readonly ViewPreset[] = ["overview", "review", "onboarding"];
const COLOR_MODES: readonly ColorBy[] = ["language", "churn", "age"];
const THEMES: readonly ThemeChoice[] = ["auto", "light", "dark"];
const DENSITIES: readonly Density[] = ["comfortable", "compact"];
const MAX_QUERY = 200;
const MAX_LANGUAGE = 60;

/**
 * One precedence layer (defaults, URL, storage, embed). Partial by design: a layer only says
 * what it overrides. `filters` merges per key across layers instead of replacing wholesale.
 */
export type SettingsLayer = Omit<Partial<ViewSettings>, "filters"> & { filters?: Partial<SettingsFilters> };

export interface ParsedSettings {
  values: Partial<ViewSettings>;
  warnings: string[];
}

/**
 * Validates an unknown JSON value (for example from storage or a link) into settings keys.
 * Never throws: bad input yields warnings and the keys that did validate.
 *
 * @param raw - parsed JSON of any shape.
 * @returns valid settings keys and human-readable warnings.
 */
export function parseSettings(raw: unknown): ParsedSettings {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { values: {}, warnings: ["settings must be a JSON object"] };
  }
  const source = raw as Record<string, unknown>;
  const values: Partial<ViewSettings> = {};
  const warnings: string[] = [];

  const version = source.settingsVersion;
  if (version !== undefined) {
    if (version === SETTINGS_VERSION) values.settingsVersion = SETTINGS_VERSION;
    else warnings.push(`settingsVersion ${String(version)} is not supported; ignored`);
  }

  const oneOf = <T extends string>(key: string, allowed: readonly T[]): T | undefined => {
    const value = source[key];
    if (value === undefined) return undefined;
    if (typeof value === "string" && (allowed as readonly string[]).includes(value)) return value as T;
    warnings.push(`${key} must be one of ${allowed.join(", ")}; ignored`);
    return undefined;
  };
  const flag = (key: string): boolean | undefined => {
    const value = source[key];
    if (value === undefined) return undefined;
    if (typeof value === "boolean") return value;
    warnings.push(`${key} must be true or false; ignored`);
    return undefined;
  };

  const view = oneOf("view", VIEW_PRESETS);
  if (view !== undefined) values.view = view;
  const colorBy = oneOf("colorBy", COLOR_MODES);
  if (colorBy !== undefined) values.colorBy = colorBy;
  const theme = oneOf("theme", THEMES);
  if (theme !== undefined) values.theme = theme;
  const density = oneOf("density", DENSITIES);
  if (density !== undefined) values.density = density;

  const showLabels = flag("showLabels");
  if (showLabels !== undefined) values.showLabels = showLabels;
  const showLegend = flag("showLegend");
  if (showLegend !== undefined) values.showLegend = showLegend;
  const animateHighlights = flag("animateHighlights");
  if (animateHighlights !== undefined) values.animateHighlights = animateHighlights;

  if (source.filters !== undefined) {
    const filters = source.filters;
    if (typeof filters !== "object" || filters === null || Array.isArray(filters)) {
      warnings.push("filters must be an object; ignored");
    } else {
      const f = filters as Record<string, unknown>;
      const parsed: Partial<SettingsFilters> = {};
      if (f.query !== undefined) {
        if (typeof f.query === "string") parsed.query = f.query.slice(0, MAX_QUERY);
        else warnings.push("filters.query must be a string; ignored");
      }
      if (f.language !== undefined) {
        if (f.language === null) parsed.language = null;
        else if (typeof f.language === "string") parsed.language = f.language.slice(0, MAX_LANGUAGE);
        else warnings.push("filters.language must be a string or null; ignored");
      }
      if (Object.keys(parsed).length > 0) values.filters = { query: parsed.query ?? "", language: parsed.language ?? null };
    }
  }

  const known = new Set([
    "settingsVersion", "view", "colorBy", "theme", "density",
    "showLabels", "showLegend", "animateHighlights", "filters",
  ]);
  for (const key of Object.keys(source)) if (!known.has(key)) warnings.push(`unknown key "${key}" ignored`);

  return { values, warnings };
}

/**
 * Applies version migrations, then parses. A blob from a newer build is ignored (and must not be
 * overwritten by an older tab), so callers can tell that case apart from "nothing valid".
 *
 * @param raw - parsed JSON from storage or an import.
 * @returns settings plus a `future` flag when the blob belongs to a newer version.
 */
export function migrateSettings(raw: unknown): ParsedSettings & { future: boolean } {
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    const version = (raw as Record<string, unknown>).settingsVersion;
    if (typeof version === "number" && Number.isInteger(version)) {
      if (version > SETTINGS_VERSION) return { values: {}, warnings: ["settings are from a newer version; left untouched"], future: true };
      if (version < 1) return { values: {}, warnings: [`settingsVersion ${version} is not recognised`], future: false };
    }
  }
  return { ...parseSettings(raw), future: false };
}

/**
 * Merges layers from lowest to highest authority. Each layer may name a preset; the preset is
 * applied first and the layer's explicit keys override it, so "view: review" followed by
 * "colorBy: language" in the same layer means language with the rest of the review preset.
 *
 * @param layers - URL, storage and embed layers, in increasing authority; nullish layers are skipped.
 * @returns the resolved settings and any warnings from all layers.
 */
export function resolveSettings(layers: (SettingsLayer | null | undefined)[]): ParsedSettings {
  let settings: ViewSettings = { ...DEFAULT_SETTINGS, filters: { ...DEFAULT_SETTINGS.filters } };
  const warnings: string[] = [];
  for (const layer of layers) {
    if (!layer) continue;
    if (layer.view !== undefined && VIEW_PRESETS.includes(layer.view)) {
      settings = { ...settings, ...PRESETS[layer.view], filters: { ...settings.filters } };
    }
    const { filters, ...rest } = layer;
    settings = { ...settings, ...rest, filters: filters ? { ...settings.filters, ...filters } : settings.filters };
  }
  settings.settingsVersion = SETTINGS_VERSION;
  return { values: settings, warnings };
}

/** Serialises settings with the version first so a human can see it at a glance. */
export function exportSettings(settings: ViewSettings): string {
  const { settingsVersion: _version, ...rest } = settings;
  return JSON.stringify({ settingsVersion: SETTINGS_VERSION, ...rest, filters: { ...settings.filters } }, null, 2);
}

/**
 * Parses an exported blob. Unlike storage, a future version is an explicit error here: the user
 * pasted it and should know it will not apply.
 *
 * @param text - JSON produced by {@link exportSettings} or storage.
 * @returns settings values, or warnings when the blob is unusable.
 */
export function importSettings(text: string): ParsedSettings {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { values: {}, warnings: ["that is not valid JSON"] };
  }
  const migrated = migrateSettings(raw);
  if (migrated.future) return { values: {}, warnings: ["these settings come from a newer version of Vibe Atlas"] };
  return { values: migrated.values, warnings: migrated.warnings };
}
