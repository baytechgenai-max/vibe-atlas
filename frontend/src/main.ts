import "./style.css";
import { createApp } from "./app/app.ts";
import { ViewRegistry } from "./core/registry.ts";
import { createSource } from "./source.ts";
import { bootstrapSettings } from "./settings/bootstrap.ts";
import { createBrowserPersistence } from "./settings/adapters.ts";
import { createTreemapView } from "./views/treemap/view.ts";
import { createListView } from "./views/list/view.ts";

// The source is chosen before any UI exists: framing decides between the MCP host and the
// local companion, and `data-layout` must be set before the first paint.
const source = createSource();
document.documentElement.dataset.layout = source.capabilities.layout;

const registry = new ViewRegistry();
registry.register({ id: "treemap", label: "Map", create: createTreemapView });
registry.register({ id: "list", label: "List", create: createListView });

const { store: settings } = bootstrapSettings({
  search: window.location.search,
  persistence: createBrowserPersistence(window),
});

const requestedView = new URLSearchParams(window.location.search).get("ui") ?? "";
const app = createApp({
  source,
  settings,
  registry,
  initialViewId: registry.get(requestedView) ? requestedView : "treemap",
});

app.start();
