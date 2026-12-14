/**
 * The only module allowed to import the adapters. It resolves the layers once, stamps the current
 * settings version, creates the store and (optionally) writes the CSS hooks to the document.
 *
 * Layer authority, lowest first: URL, storage, embed/config (host theme, then explicit overrides).
 */

import { resolveSettings, type SettingsLayer, type ViewSettings } from "./schema.ts";
import { hostLayer, storageLayer, urlLayer, type SettingsDocument } from "./adapters.ts";
import { createSettingsStore, type Persistence, type SettingsStore } from "./store.ts";

export interface BootstrapInput {
  /** `location.search` in a browser; `""` inside a host that offers no URL. */
  search: string;
  /** null when storage is unavailable or must not be touched (MCP iframe). */
  persistence: Persistence | null;
  /** Concrete theme from the host context; fills `theme: "auto"` only, never overrides a choice. */
  hostTheme?: "light" | "dark";
  /** Explicit per-render overrides from tool arguments / plugin config. */
  embed?: SettingsLayer | null;
}

export interface BootstrapResult {
  store: SettingsStore;
  /** Non-fatal problems worth surfacing once (bad storage blob, newer version, …). */
  warnings: string[];
}

export function bootstrapSettings(input: BootstrapInput): BootstrapResult {
  const warnings: string[] = [];

  const url = urlLayer(input.search);
  const stored = storageLayer(input.persistence);
  if (stored.future) warnings.push("settings are from a newer version; left untouched");

  // Host context only fills `theme: "auto"`: an explicit URL/storage choice must survive it.
  // Inside the embed tier, host context is weaker than explicit embed overrides.
  const beforeEmbed = resolveSettings([url, stored.layer]).values as ViewSettings;
  const embed: SettingsLayer = {
    ...(beforeEmbed.theme === "auto" ? hostLayer({ theme: input.hostTheme }) : {}),
    ...(input.embed ?? {}),
  };

  const resolved = resolveSettings([url, stored.layer, embed]);
  warnings.push(...resolved.warnings);

  return {
    // A blob from a newer build is left on disk untouched: this build must not overwrite it.
    store: createSettingsStore(resolved.values as ViewSettings, {
      persistence: stored.future ? null : input.persistence,
    }),
    warnings,
  };
}

/**
 * Publishes the theme and density CSS hooks. `theme: "auto"` is resolved by the caller (host
 * context or `prefers-color-scheme`); this function never reads the environment itself.
 */
export function applyDocumentSettings(
  doc: SettingsDocument,
  settings: ViewSettings,
  resolvedTheme: "light" | "dark" = "light",
): void {
  const theme = settings.theme === "auto" ? resolvedTheme : settings.theme;
  doc.documentElement.setAttribute("data-theme", theme);
  doc.documentElement.setAttribute("data-density", settings.density);
}
