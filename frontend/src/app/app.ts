/**
 * Composition root for the UI: one store, one controller, one chrome, one mounted view.
 * `main.ts` supplies the source, the settings store and the view registry.
 */
import type { Source } from "../source.ts";
import { ViewRegistry } from "../core/registry.ts";
import { createStore, type AppState } from "./store.ts";
import { viewProps } from "./selectors.ts";
import { createController, type SettingsControl } from "./controller.ts";
import { createChrome } from "./chrome.ts";
import { createStage } from "./stage.ts";
import { createLive } from "./live.ts";
import { createReplay } from "./replay.ts";
import { createSessions } from "./sessions.ts";
import { watchEnvironment } from "./environment.ts";
import { installKeyboard } from "./keyboard.ts";
import { createAnnouncer, el } from "./dom.ts";

export type { SettingsControl } from "./controller.ts";

export interface AppOptions {
  source: Source;
  settings: SettingsControl;
  registry: ViewRegistry;
  initialViewId?: string;
}

export interface App {
  start(): void;
}

/** How long an error result from the host stays over the map once a map is drawn, in ms. */
export const ERROR_NOTE_MS = 8000;

/** Changes that need a full view render; everything else is a cheap `update`. */
function isStructural(next: AppState, prev: AppState): boolean {
  return (
    next.snapshot !== prev.snapshot ||
    next.currentPath !== prev.currentPath ||
    next.viewId !== prev.viewId ||
    next.settings.colorBy !== prev.settings.colorBy ||
    next.settings.density !== prev.settings.density ||
    next.settings.showLabels !== prev.settings.showLabels ||
    next.settings.animateHighlights !== prev.settings.animateHighlights ||
    next.settings.filters.query !== prev.settings.filters.query ||
    next.settings.filters.language !== prev.settings.filters.language
  );
}

export function createApp(options: AppOptions): App {
  const { source, settings, registry } = options;

  const stageRoot = el<HTMLElement>("stage");
  const announce = createAnnouncer(el<HTMLElement>("live"));
  const store = createStore({
    status: "loading",
    message: null,
    snapshot: null,
    tree: null,
    currentPath: "",
    selectedPath: null,
    hover: null,
    viewId: options.initialViewId ?? "treemap",
    highlights: new Map(),
    highlightSignature: "",
    settings: settings.get(),
    preview: null,
    rescanning: false,
    liveHealth: "connecting",
    liveCadenceMs: 0,
  });

  // One frame-coalesced repaint; a full repaint (theme, motion) wins over a resize check.
  let queued: "none" | "resize" | "full" = "none";
  function queueRepaint(kind: "resize" | "full"): void {
    const first = queued === "none";
    if (kind === "full" || first) queued = kind;
    if (!first) return;
    window.requestAnimationFrame(() => {
      const run = queued;
      queued = "none";
      if (run === "full") viewStage.repaint();
      else if (run === "resize") viewStage.resize();
    });
  }
  const repaintView = () => queueRepaint("full");

  const env = watchEnvironment({
    stage: stageRoot,
    source,
    settings,
    onSettingsApplied: (next) => chrome.applySettings(next),
    onMotionChange: () => chrome.sync(store.get()),
    repaint: repaintView,
    resized: () => queueRepaint("resize"),
    onResume: () => live.resumeIfPaused(),
  });
  const reducedMotion = env.reducedMotion;

  const controller = createController({ store, source, settings, announce, reducedMotion });
  const live = createLive({ source, store, announce, onHighlights: controller.applyHighlights });
  // `recap --open`: the session replay bar between the map and the legend, when the map brought a timeline.
  const legendRoot = el<HTMLElement>("legend");
  const replay = createReplay({
    source,
    store,
    host: legendRoot.parentElement ?? document.body,
    before: legendRoot,
    focusPath: controller.focusPath,
    announce,
  });

  // `recap --open`, `sessions --open`: the folder's sessions above the replay bar.
  const sessions = createSessions({ source, replay, host: legendRoot.parentElement ?? document.body, before: legendRoot, announce });

  function toggleFullscreen(): void {
    if (!source.toggleFullscreen) return;
    void source.toggleFullscreen().then((ok) => {
      if (!ok) el<HTMLButtonElement>("fullscreen").hidden = true; // the host has no fullscreen mode
    });
  }

  const chrome = createChrome({
    store,
    settings,
    source,
    actions: {
      zoom: controller.zoom,
      focusPath: controller.focusPath,
      select: controller.select,
      reload: () => {
        controller.reload();
        live.afterRescan();
      },
      retryPolling: live.retry,
      saveImage: () => viewStage.saveImage(),
      toggleFullscreen,
      firstMatch: controller.firstMatch,
    },
    reducedMotion,
    announce,
    pollPlan: live.poller.plan,
  });

  const viewStage = createStage({
    host: el<HTMLElement>("view"),
    registry,
    store,
    source,
    saveButton: el<HTMLButtonElement>("save"),
    reducedMotion,
    emit: (event) => chrome.handleViewEvent(event),
    announce,
  });

  store.subscribe((next, prev) => {
    viewStage.mount();
    // Chrome first: the stats line, breadcrumb, legend and banner change the stage's size, and
    // the view measures the stage when it paints. The other order painted every new map twice
    // (once at the stale size, again from the ResizeObserver) and visibly jumped.
    chrome.render(next, prev);
    const view = viewStage.view();
    const props = viewProps(next, reducedMotion());
    if (props && view) {
      if (isStructural(next, prev)) {
        // This render reads the same theme and size a queued repaint would: drop that one.
        queued = "none";
        view.render(props);
      } else {
        view.update({
          highlights: props.highlights,
          selected: props.selected,
          hovered: props.hovered,
          theme: props.theme,
          reducedMotion: props.reducedMotion,
          animateHighlights: props.animateHighlights,
        });
      }
    }
    if (next.settings !== prev.settings) env.applyTheme(next.settings);
    if (next.snapshot !== prev.snapshot || next.viewId !== prev.viewId) viewStage.syncSave();
  });

  installKeyboard({
    store,
    settings,
    search: el<HTMLInputElement>("search"),
    stage: stageRoot,
    zoomUp: controller.zoomUp,
    select: controller.select,
    popoverOpen: chrome.popoverOpen,
    closePopover: chrome.closePopover,
    focusSettings: chrome.focusSettings,
    announce,
  });

  return {
    start() {
      env.applyTheme(settings.get());
      viewStage.mount();
      chrome.sync(store.get());
      settings.subscribe((next) => {
        // The store subscription applies the theme and repaints when it is structural.
        store.set({ settings: next });
      });

      source
        .start(
          (snapshot, hint) => {
            controller.setSnapshot(snapshot, hint);
            live.afterSnapshot();
            // The list first: the replay bar goes between it and the legend.
            sessions.afterSnapshot();
            replay.afterSnapshot();
          },
          (text) => {
            if (!store.get().snapshot) {
              store.set({ status: "error", message: { text, isError: true } });
              return;
            }
            // A later tool call failed (a host pushed an error result): say so over the map, which
            // stays as it was, instead of leaving the user looking at the last good result.
            console.warn("[vibe-atlas]", text);
            const message = { text, isError: true };
            store.set({ message });
            announce(text);
            window.setTimeout(() => {
              if (store.get().message === message) store.set({ message: null });
            }, ERROR_NOTE_MS);
          },
        )
        .catch((error: unknown) => {
          const text = `Could not connect to the host: ${error instanceof Error ? error.message : String(error)}`;
          store.set({ status: "error", message: { text, isError: true } });
        });

      live.poller.start();
    },
  };
}
