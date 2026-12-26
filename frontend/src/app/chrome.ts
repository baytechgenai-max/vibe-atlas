/**
 * Everything drawn around the stage: breadcrumb, stats, legend, detail panel, tooltip, message
 * and the settings popover. Chrome reads `AppState` and calls the controller; it owns no data.
 */
import type { ViewSettings } from "../settings/schema.ts";
import type { ViewEvent } from "../core/view.ts";
import type { Source } from "../source.ts";
import type { AppState, Store } from "./store.ts";
import type { SettingsControl } from "./controller.ts";
import { breadcrumbChain, languageIndexOf, shownHighlights, subtreeStats } from "./selectors.ts";
import { noticeLines, planChrome } from "./chrome-plan.ts";
import { describeHit } from "./describe.ts";
import { num } from "../core/format.ts";
import type { PollPlan } from "./poll-policy.ts";
import { healthText, liveAction } from "../core/live-health.ts";
import { scanNotes } from "../../../backend/src/scan-notes.ts";
import { createLiveStatus } from "../components/live-status.ts";
import { createBreadcrumb } from "../components/breadcrumb.ts";
import { createLegend } from "../components/legend.ts";
import { createMessage } from "../components/message.ts";
import { createNotice } from "../components/notice.ts";
import { createPopover } from "../components/popover.ts";
import { createStats } from "../components/stats.ts";
import { createTooltip } from "../components/tooltip.ts";
import { createViewSwitch } from "../components/view-switch.ts";
import { el, withPreservedFocus } from "./dom.ts";
import { createHover } from "./hover.ts";
import { createPanelHost } from "./panel-host.ts";
import { wireToolbar } from "./toolbar.ts";

export interface ChromeActions {
  zoom(path: string): void;
  focusPath(path: string): void;
  select(path: string | null): void;
  reload(): void;
  retryPolling(): void;
  saveImage(): void;
  toggleFullscreen(): void;
  firstMatch(): string | null;
}

export interface ChromeDeps {
  store: Store;
  settings: SettingsControl;
  source: Source;
  actions: ChromeActions;
  reducedMotion(): boolean;
  announce(text: string): void;
  /** Cadence the health chip describes ("refresh every 2 s"). */
  pollPlan: PollPlan;
}

export interface Chrome {
  render(next: AppState, prev: AppState): void;
  sync(next: AppState): void;
  applySettings(next: ViewSettings): void;
  handleViewEvent(event: ViewEvent): void;
  popoverOpen(): boolean;
  closePopover(): void;
  focusSettings(): void;
}

export function createChrome(deps: ChromeDeps): Chrome {
  const { store, settings, source, actions } = deps;

  const stage = el<HTMLElement>("stage");
  const messageRoot = el<HTMLElement>("message");
  const tooltipRoot = el<HTMLElement>("tooltip");
  const crumbsRoot = el<HTMLElement>("crumbs");
  const statsRoot = el<HTMLElement>("stats");
  const legendRoot = el<HTMLElement>("legend");
  const search = el<HTMLInputElement>("search");
  const rescanButton = el<HTMLButtonElement>("rescan");
  const liveRetryButton = el<HTMLButtonElement>("live-retry");
  const saveButton = el<HTMLButtonElement>("save");
  const fullscreenButton = el<HTMLButtonElement>("fullscreen");
  const settingsButton = el<HTMLButtonElement>("settings");
  const colorButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-color]")];

  const message = createMessage(messageRoot);
  const stats = createStats(statsRoot);
  const notice = createNotice(el<HTMLElement>("notice"), () => stage.focus());
  const tooltip = createTooltip(tooltipRoot);
  const breadcrumb = createBreadcrumb(crumbsRoot, actions.zoom);
  const legend = createLegend(legendRoot, {
    onLanguage(name) {
      settings.patch({ filters: { query: settings.get().filters.query, language: name } }, "user");
      // Settings apply synchronously; the rebuilt chips carry aria-pressed, and the live region
      // says what the filter left on screen ("1 file matches").
      if (!name) {
        deps.announce("Showing all files.");
        return;
      }
      const matches = subtreeStats(store.get()).matches;
      const count = matches === 0 ? "no files match" : `${num(matches)} ${matches === 1 ? "file matches" : "files match"}`;
      deps.announce(`Showing only ${name}: ${count}.`);
    },
    onFocus: actions.focusPath,
  });
  const panelHost = createPanelHost({
    root: el<HTMLElement>("panel"),
    stage,
    source,
    select: actions.select,
    zoom: actions.zoom,
  });
  const popover = createPopover(
    {
      root: el<HTMLElement>("settings-popover"),
      button: settingsButton,
      theme: el<HTMLSelectElement>("set-theme"),
      density: el<HTMLSelectElement>("set-density"),
      labels: el<HTMLInputElement>("set-labels"),
      legend: el<HTMLInputElement>("set-legend"),
      animate: el<HTMLInputElement>("set-animate"),
      reset: el<HTMLButtonElement>("set-reset"),
    },
    {
      patch: (patch) => settings.patch(patch, "user"),
      resetAll: () => settings.reset(),
      reducedMotion: deps.reducedMotion,
    },
  );
  const viewSwitch = createViewSwitch(
    [...document.querySelectorAll<HTMLButtonElement>("[data-view]")],
    (id) => store.set({ viewId: id }),
  );
  const hover = createHover({ stage, store, tooltip, reducedMotion: deps.reducedMotion });
  const liveStatus = createLiveStatus(el<HTMLElement>("live-status"), liveRetryButton);
  let focusAnnounce = 0;

  function renderLive(next: AppState): void {
    const plan = deps.pollPlan;
    liveStatus.render(next.liveHealth, healthText(next.liveHealth, plan.intervalMs, next.liveCadenceMs), liveAction(next.liveHealth, plan.userResumes));
  }

  function sync(next: AppState): void {
    for (const button of colorButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.color === next.settings.colorBy));
    }
    viewSwitch.sync(next.viewId);
    if (document.activeElement !== search) search.value = next.settings.filters.query;
    popover.hydrate(next.settings);
    rescanButton.classList.toggle("busy", next.rescanning);
    rescanButton.disabled = next.rescanning;
    renderLive(next);
  }

  function render(next: AppState, prev: AppState): void {
    const plan = planChrome(next, prev);
    if (plan.message === "show") message.show(next.message!.text, next.message!.isError);
    else if (plan.message === "hide") message.hide();
    if (plan.resetHover) hover.reset();
    if (plan.liveStatus) renderLive(next);
    if (plan.stats) {
      renderStats(next);
    }
    if (plan.notice) {
      // An empty map already says why in the stage message; a drawn one gets the slim note.
      const drawn = !!next.snapshot && next.snapshot.files.length > 0;
      notice.render(noticeLines(drawn ? scanNotes(next.snapshot!.totals) : [], next, drawn));
    }
    if (plan.breadcrumb) {
      withPreservedFocus(crumbsRoot, stage, () =>
        breadcrumb.render(breadcrumbChain(next), next.snapshot!.name, next.snapshot!.root),
      );
    }
    if (plan.legend) {
      withPreservedFocus(legendRoot, stage, () =>
        legend.render({
          colorBy: next.settings.colorBy,
          snapshot: next.snapshot!,
          byLanguage: subtreeStats(next).byLanguage,
          languageFilter: languageIndexOf(next),
          highlights: shownHighlights(next),
        }),
      );
    }
    if (plan.refreshHover) hover.refresh(next);
    if (plan.panel) panelHost.render(next);
    if (plan.sync) sync(next);
  }

  function renderStats(next: AppState): void {
    const value = subtreeStats(next);
    stats.render({
      files: value.files,
      lines: value.lines,
      matches: value.matches,
      filtering: languageIndexOf(next) >= 0 || Boolean(next.settings.filters.query.trim()),
      branch: next.snapshot!.git.branch ?? "",
      dirty: next.snapshot!.totals.dirty,
      truncated: next.snapshot!.totals.truncated,
      unreadable: next.snapshot!.totals.unreadable ?? 0,
      notGit: !next.snapshot!.git.isRepo,
    });
  }

  function applySettings(next: ViewSettings): void {
    legendRoot.hidden = !next.showLegend;
    popover.hydrate(next);
  }

  function handleViewEvent(event: ViewEvent): void {
    if (event.type === "hover") {
      hover.handle(event);
      return;
    }
    if (event.type === "focus") {
      hover.focus(event.hit, event.x, event.y);
      // Arrow keys repeat fast; announce where focus settles, not every tile on the way.
      window.clearTimeout(focusAnnounce);
      focusAnnounce = window.setTimeout(() => deps.announce(describeHit(store.get(), event.hit)), 150);
      return;
    }
    if (event.type === "activate") {
      if (event.hit.kind === "dir") actions.zoom(event.hit.path);
      else actions.select(event.hit.path);
      return;
    }
    if (event.type === "open") {
      actions.zoom(event.hit.path);
      return;
    }
    // Gutter clicks are no-ops; two-pixel gaps should not deselect.
  }

  wireToolbar({
    settings,
    source,
    search,
    rescan: rescanButton,
    liveRetry: liveRetryButton,
    save: saveButton,
    fullscreen: fullscreenButton,
    colorButtons,
    stage,
    actions: {
      reload: actions.reload,
      retryPolling: actions.retryPolling,
      saveImage: actions.saveImage,
      toggleFullscreen: actions.toggleFullscreen,
      firstMatch: actions.firstMatch,
      select: actions.select,
    },
    announce: deps.announce,
  });

  return {
    render,
    sync,
    applySettings,
    handleViewEvent,
    popoverOpen: popover.isOpen,
    closePopover: popover.close,
    focusSettings: () => settingsButton.focus(),
  };
}
