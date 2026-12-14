/**
 * Proves the pluggable view layer and the settings popover in a real browser.
 *
 *   node infra/scripts/ui-check-views.mjs "http://127.0.0.1:4321/?t=..." [cdp-port]
 *
 * Checks, in order:
 *   a) two [data-view] buttons exist and Map (treemap) is pressed on load;
 *   b) [data-view=list] replaces the canvases with a #list of .list-row elements, and clicking a
 *      file row opens #panel;
 *   c) [data-view=treemap] restores #map;
 *   d) #settings opens #settings-popover; density=compact sets data-density; theme=light sets
 *      data-theme and theme=auto removes it;
 *   e) toggling #set-labels off and back on raises no console errors;
 *   f) opening the companion URL with &ui=list&theme=dark&density=compact starts in the list view
 *      with data-theme=dark and data-density=compact;
 *   g) keyboard: focusing the first .list-row and pressing ArrowDown twice keeps focus on a
 *      .list-row with tabIndex 0; Enter then opens #panel on a file row (or changes the breadcrumb
 *      on a directory row), and focus stays inside #list or #panel instead of falling to <body>;
 *   h) settings persistence: density=compact and theme=light survive a Page.reload, then clearing
 *      this origin's localStorage and reloading restores the defaults (comfortable, theme auto);
 *   i) reduced motion and accessibility: under an emulated prefers-reduced-motion the page matches,
 *      the treemap still paints, #set-animate is disabled and the console stays clean; the emulation
 *      is then cleared. Toolbar button names, #settings aria-haspopup/aria-expanded, #stage
 *      tabindex=-1, the list's roving tabindex with role=treeitem, visible row names and #live's
 *      aria-live are checked with plain DOM queries;
 *   j) axe-core: the list view is scanned with the WCAG A/AA rules and must have no serious or
 *      critical violations.
 *
 * Dependency-free driver (fetch + WebSocket + the Chrome DevTools Protocol) except phase (j), which
 * injects axe-core from node_modules. Exits 1 on any failed check, console error or exception.
 * Phases (a)–(e) and (g)–(j) share the first target; phase (f) opens a second target for the URL
 * layer and (h) clears this origin's localStorage afterwards, so a later run starts from clean
 * defaults; (i) also clears its media emulation before it finishes.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Node 20 ships WebSocket behind --experimental-websocket. Re-exec once under that flag so the
// documented `node infra/scripts/ui-check-views.mjs ...` invocation works as-is.
if (typeof WebSocket === "undefined") {
  if (process.env.VIBE_VIEWS_WS_REEXEC === "1") {
    console.error("FATAL  this Node has no global WebSocket, even with --experimental-websocket.");
    process.exit(2);
  }
  const result = spawnSync(
    process.execPath,
    ["--experimental-websocket", fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: "inherit", env: { ...process.env, VIBE_VIEWS_WS_REEXEC: "1" } },
  );
  process.exit(result.status ?? 1);
}

const url = process.argv[2];
const cdpPort = process.argv[3] ?? "9333";
if (!url) {
  console.error("usage: node infra/scripts/ui-check-views.mjs <companion-url> [cdp-port]");
  process.exit(2);
}

const CDP = `http://127.0.0.1:${cdpPort}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Opens a new tab at `targetUrl` and attaches a CDP session to it. `label` prefixes every failure
 * so errors from the second (URL-parameter) tab are not mistaken for the first.
 */
async function openSession(targetUrl, label) {
  let response;
  try {
    response = await fetch(`${CDP}/json/new?${encodeURIComponent(targetUrl)}`, { method: "PUT" });
  } catch (error) {
    throw new Error(
      `${label}: cannot reach Chrome's DevTools endpoint at ${CDP} (${error.message}). ` +
        `Start headless Chrome with --remote-debugging-port=${cdpPort} first.`,
    );
  }
  if (!response.ok) {
    throw new Error(`${label}: could not create a Chrome target: HTTP ${response.status} ${await response.text()}`);
  }
  let target;
  try {
    target = await response.json();
  } catch (error) {
    throw new Error(`${label}: Chrome returned a response that is not JSON (${error.message})`);
  }
  if (!target.webSocketDebuggerUrl) {
    throw new Error(`${label}: Chrome returned a target without a debugger URL: ${JSON.stringify(target)}`);
  }

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  /** Console errors and uncaught exceptions: these fail the run. */
  const problems = [];
  /** Browser log entries at error level (for example a 404 for a missing resource). */
  const logErrors = [];
  let nextId = 0;

  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject, method } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`${label}: ${method} failed: ${message.error.message}`));
      else resolve(message.result);
      return;
    }
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      const text = details.exception?.description ?? details.text ?? "unknown exception";
      problems.push(`exception: ${text}`);
    } else if (
      message.method === "Runtime.consoleAPICalled" &&
      (message.params.type === "error" || message.params.type === "assert")
    ) {
      const text = message.params.args
        .map((arg) => arg.value ?? arg.description ?? arg.type)
        .join(" ");
      problems.push(`console.${message.params.type}: ${text}`);
    } else if (message.method === "Log.entryAdded") {
      const entry = message.params.entry;
      if (entry.level === "error") {
        logErrors.push({ source: entry.source, text: entry.text, url: entry.url ?? "" });
      }
    }
  };

  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`${label}: could not open the CDP WebSocket at ${target.webSocketDebuggerUrl}`));
  });

  function send(method, params = {}) {
    const id = ++nextId;
    socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
  }

  /** Runs an expression in the page and returns its JSON value. */
  async function evaluate(expression) {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(`${label}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    }
    return result.value;
  }

  /** Waits until `expression` is truthy, or throws with `what` in the message. */
  async function until(expression, what, timeout = 10000) {
    const started = Date.now();
    let last;
    while (Date.now() - started < timeout) {
      try {
        last = await evaluate(expression);
        if (last) return last;
      } catch (error) {
        // The page may still be navigating; keep polling until the timeout.
        last = error.message;
      }
      await sleep(100);
    }
    throw new Error(`${label}: timed out waiting for ${what}${last === undefined ? "" : ` (last: ${JSON.stringify(last)})`}`);
  }

  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });

  return { socket, send, evaluate, until, problems, logErrors, targetId: target.id };
}

/** Clicks a selector by running the element's own click handler. */
async function click(session, selector) {
  await session.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error("missing element " + ${JSON.stringify(selector)});
    element.click();
    return true;
  })()`);
}

/** Sets a <select> value and fires the change event the app listens for. */
async function choose(session, selector, value) {
  return session.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error("missing element " + ${JSON.stringify(selector)});
    element.value = ${JSON.stringify(value)};
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return element.value;
  })()`);
}

/** Sets a checkbox and fires the change event the app listens for. */
async function toggle(session, selector, checked) {
  return session.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error("missing element " + ${JSON.stringify(selector)});
    element.checked = ${checked ? "true" : "false"};
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return element.checked;
  })()`);
}

/** Presses a key through Chrome's input pipeline, so it reaches the focused element like a real one. */
async function pressKey(session, key, code, windowsVirtualKeyCode) {
  const base = { key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode };
  await session.send("Input.dispatchKeyEvent", { type: "keyDown", ...base });
  await session.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

/** Reloads the page under test and waits for a fresh document with the treemap back. */
async function reloadCompanion(session) {
  const before = await session.evaluate(`performance.timeOrigin`);
  await session.send("Page.reload", { ignoreCache: false });
  await session.until(
    `performance.timeOrigin !== ${before} && document.readyState === 'complete' &&
     document.getElementById('message')?.hidden === true && document.getElementById('map') !== null`,
    "the reloaded companion",
  );
}

const results = [];
let failures = 0;
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

let main = null;
let params = null;

try {
  main = await openSession(url, "main");
  await main.until(
    `document.getElementById('message') !== null &&
     document.getElementById('message').hidden === true &&
     Boolean(document.getElementById('stats').textContent) &&
     document.getElementById('map') !== null`,
    "the treemap to load",
  );

  // (a) The view switch is registry-driven: exactly two entries, treemap selected on load.
  const views = await main.evaluate(
    `[...document.querySelectorAll('[data-view]')].map((button) => ({
       id: button.dataset.view,
       label: button.textContent.trim(),
       pressed: button.getAttribute('aria-pressed'),
     }))`,
  );
  check("(a) two [data-view] buttons exist", views.length === 2, views.map((view) => `${view.id}=${view.label}`).join(", "));
  const mapButton = views.find((view) => view.id === "treemap");
  const listButton = views.find((view) => view.id === "list");
  check("(a) Map is pressed on load", mapButton?.pressed === "true", `Map aria-pressed=${mapButton?.pressed ?? "missing"}`);
  check("(a) List is not pressed on load", listButton?.pressed === "false", `List aria-pressed=${listButton?.pressed ?? "missing"}`);

  // (b) The list must replace the canvas stage, render rows, and open the shared panel.
  await click(main, "[data-view=list]");
  await main.until(
    `document.getElementById('list') !== null && document.querySelectorAll('#list .list-row').length >= 1`,
    "the list view rows",
  );
  const listState = await main.evaluate(
    `({
       canvases: document.querySelectorAll('#view canvas').length,
       list: document.getElementById('list') !== null,
       rows: document.querySelectorAll('#list .list-row').length,
       map: document.getElementById('map') !== null,
       overlay: document.getElementById('overlay') !== null,
       listPressed: document.querySelector('[data-view=list]').getAttribute('aria-pressed'),
       panelHidden: document.getElementById('panel').hidden,
     })`,
  );
  check(
    "(b) list replaces the canvases",
    listState.list && listState.canvases === 0 && !listState.map && !listState.overlay,
    `${listState.canvases} canvas left, map=${listState.map}, overlay=${listState.overlay}`,
  );
  check("(b) #list renders at least one .list-row", listState.rows >= 1, `${listState.rows} rows`);
  check("(b) the List button becomes pressed", listState.listPressed === "true", `aria-pressed=${listState.listPressed}`);
  check("(b) the panel is closed before the row click", listState.panelHidden === true, `hidden=${listState.panelHidden}`);

  const fileRowPath = await main.evaluate(`(() => {
    const row = document.querySelector('#list .list-row:not(.is-dir)');
    if (!row) return null;
    const path = row.dataset.path ?? "";
    row.click();
    return path;
  })()`);
  check("(b) the list has a clickable file row", typeof fileRowPath === "string" && fileRowPath.length > 0, fileRowPath ?? "none");
  if (fileRowPath) {
    await main.until(`document.getElementById('panel').hidden === false`, "the detail panel from a list row");
    const panelName = await main.evaluate(`document.getElementById('panel-name')?.textContent ?? ""`);
    check("(b) clicking a file row opens #panel", panelName.length > 0, panelName);
  }

  // (c) Switching back must recreate the canvas treemap and drop the list.
  await click(main, "[data-view=treemap]");
  await main.until(`document.getElementById('map') !== null && document.getElementById('list') === null`, "the treemap to return");
  const backState = await main.evaluate(
    `({
       map: document.getElementById('map') !== null,
       overlay: document.getElementById('overlay') !== null,
       list: document.getElementById('list') !== null,
       mapPressed: document.querySelector('[data-view=treemap]').getAttribute('aria-pressed'),
     })`,
  );
  check("(c) treemap restores #map", backState.map && backState.overlay && !backState.list, JSON.stringify(backState));
  check("(c) the Map button becomes pressed again", backState.mapPressed === "true", `aria-pressed=${backState.mapPressed}`);

  // (d) The popover writes theme and density to the documentElement.
  await click(main, "#settings");
  await main.until(`document.getElementById('settings-popover').hidden === false`, "the settings popover");
  check(
    "(d) #settings opens #settings-popover",
    (await main.evaluate(`document.getElementById('settings').getAttribute('aria-expanded')`)) === "true",
  );

  // Start from comfortable so the next step is a real change even if a previous run persisted
  // compact; otherwise choosing compact would be a no-op and prove nothing.
  await choose(main, "#set-density", "comfortable");
  const comfortable = await main.evaluate(`document.documentElement.dataset.density ?? null`);
  check("(d) density comfortable applies before the compact flip", comfortable === "comfortable", `data-density=${comfortable}`);

  await choose(main, "#set-density", "compact");
  const density = await main.evaluate(`document.documentElement.dataset.density ?? null`);
  check("(d) density compact sets data-density", density === "compact", `data-density=${density}`);

  await choose(main, "#set-theme", "light");
  const lightTheme = await main.evaluate(`document.documentElement.dataset.theme ?? null`);
  check("(d) theme light sets data-theme", lightTheme === "light", `data-theme=${lightTheme}`);

  await choose(main, "#set-theme", "auto");
  const autoTheme = await main.evaluate(`document.documentElement.dataset.theme ?? null`);
  check(
    "(d) theme auto resolves to a concrete light/dark",
    autoTheme === "light" || autoTheme === "dark",
    `data-theme=${autoTheme}`,
  );

  // (e) Flipping labels repaints both views; nothing may land in the console.
  const problemsBeforeLabels = main.problems.length;
  await toggle(main, "#set-labels", false);
  await toggle(main, "#set-labels", true);
  await sleep(250);
  const labelProblems = main.problems.slice(problemsBeforeLabels);
  check(
    "(e) labels off/on raises no console errors",
    labelProblems.length === 0,
    labelProblems.join(" | "),
  );
  check(
    "(e) labels toggle round-trips",
    (await main.evaluate(`document.getElementById('set-labels').checked`)) === true,
    "checkbox is checked again",
  );

  // (f) URL parameters: clear persisted settings first so the URL layer is what is being tested.
  await main.evaluate(`localStorage.clear()`);
  const parameterUrl = `${url}${url.includes("?") ? "&" : "?"}ui=list&theme=dark&density=compact`;
  params = await openSession(parameterUrl, "params-tab");
  await params.until(
    `document.getElementById('list') !== null && document.querySelectorAll('#list .list-row').length >= 1`,
    "the list view requested by ui=list",
  );
  const startup = await params.evaluate(
    `({
       list: document.getElementById('list') !== null,
       map: document.getElementById('map') !== null,
       listPressed: document.querySelector('[data-view=list]')?.getAttribute('aria-pressed') ?? null,
       theme: document.documentElement.dataset.theme ?? null,
       density: document.documentElement.dataset.density ?? null,
     })`,
  );
  check(
    "(f) ui=list starts in the list view",
    startup.list && !startup.map && startup.listPressed === "true",
    JSON.stringify({ list: startup.list, map: startup.map, listPressed: startup.listPressed }),
  );
  check("(f) theme=dark sets data-theme", startup.theme === "dark", `data-theme=${startup.theme}`);
  check("(f) density=compact sets data-density", startup.density === "compact", `data-density=${startup.density}`);

  // (g) The list owns its keyboard: arrow keys move focus between rows and Enter acts on the row.
  await click(main, "[data-view=list]");
  await main.until(
    `document.getElementById('list') !== null && document.querySelectorAll('#list .list-row').length >= 1`,
    "the list view for the keyboard checks",
  );
  // The file row clicked in (b) left the panel open; close it so Enter has to open it again.
  if ((await main.evaluate(`document.getElementById('panel').hidden`)) === false) {
    await click(main, "#panel-close");
    await main.until(`document.getElementById('panel').hidden === true`, "the detail panel to close");
  }
  const focusedRow = await main.evaluate(`(() => {
    const row = document.querySelector('#list .list-row');
    if (!row) return null;
    row.focus();
    return { path: row.dataset.path ?? null, tabIndex: row.tabIndex, active: document.activeElement === row };
  })()`);
  check(
    "(g) the first .list-row takes focus",
    focusedRow?.active === true && focusedRow.tabIndex === 0,
    JSON.stringify(focusedRow),
  );

  await pressKey(main, "ArrowDown", "ArrowDown", 40);
  await pressKey(main, "ArrowDown", "ArrowDown", 40);
  const afterArrows = await main.evaluate(`(() => {
    const active = document.activeElement;
    return {
      row: active instanceof HTMLElement && active.classList.contains('list-row'),
      tabIndex: active instanceof HTMLElement ? active.tabIndex : null,
      path: active instanceof HTMLElement ? (active.dataset.path ?? null) : null,
      isDir: active instanceof HTMLElement ? active.classList.contains('is-dir') : null,
      crumbs: document.getElementById('crumbs').textContent,
    };
  })()`);
  check(
    "(g) ArrowDown twice keeps focus on a .list-row with tabIndex 0",
    afterArrows.row === true && afterArrows.tabIndex === 0,
    `path=${afterArrows.path} tabIndex=${afterArrows.tabIndex}`,
  );

  await pressKey(main, "Enter", "Enter", 13);
  if (afterArrows.isDir) {
    await main.until(
      `document.getElementById('crumbs').textContent !== ${JSON.stringify(afterArrows.crumbs)}`,
      "the breadcrumb to change after Enter on a directory row",
    );
    check("(g) Enter on a directory row opens it", true, afterArrows.path);
  } else {
    await main.until(
      `document.getElementById('panel').hidden === false`,
      "the detail panel from Enter on a file row",
    );
    const openedPath = await main.evaluate(`document.getElementById('panel-path')?.textContent ?? ""`);
    check("(g) Enter on a file row opens #panel", openedPath === afterArrows.path, `panel=${openedPath} row=${afterArrows.path}`);
  }
  const focusAfterEnter = await main.evaluate(`(() => {
    const active = document.activeElement;
    return {
      inList: active instanceof Element && active.closest('#list') !== null,
      inPanel: active instanceof Element && active.closest('#panel') !== null,
      onBody: active === document.body || active === null,
      tag: active instanceof Element ? active.tagName : null,
    };
  })()`);
  check(
    "(g) Enter leaves focus in #list or #panel",
    (focusAfterEnter.inList || focusAfterEnter.inPanel) && !focusAfterEnter.onBody,
    JSON.stringify(focusAfterEnter),
  );

  // (h) Settings persist across a reload, and clearing this origin's storage restores the defaults.
  if ((await main.evaluate(`document.getElementById('settings-popover').hidden`)) === true) {
    await click(main, "#settings");
  }
  await main.until(`document.getElementById('settings-popover').hidden === false`, "the settings popover");
  // Comfortable first, then compact: a no-op choice would persist nothing and prove nothing.
  await choose(main, "#set-density", "comfortable");
  await choose(main, "#set-density", "compact");
  await choose(main, "#set-theme", "light");
  await sleep(250);
  const persisted = await main.evaluate(`localStorage.getItem('vibe-atlas.settings.v1')`);
  let persistedValues = null;
  try {
    persistedValues = persisted === null ? null : JSON.parse(persisted);
  } catch {
    persistedValues = null;
  }
  check(
    "(h) density=compact and theme=light are written to localStorage",
    persistedValues?.density === "compact" && persistedValues?.theme === "light",
    JSON.stringify(persistedValues),
  );

  const firstLoad = await main.evaluate(`performance.timeOrigin`);
  await main.send("Page.reload", { ignoreCache: false });
  await main.until(
    `performance.timeOrigin !== ${firstLoad} && document.readyState === 'complete' &&
     document.getElementById('message')?.hidden === true && document.getElementById('set-density') !== null`,
    "the reloaded companion",
  );
  const reloaded = await main.evaluate(`({
    density: document.documentElement.dataset.density ?? null,
    theme: document.documentElement.dataset.theme ?? null,
    densityChoice: document.getElementById('set-density').value,
    themeChoice: document.getElementById('set-theme').value,
  })`);
  check(
    "(h) density=compact survives a reload",
    reloaded.density === "compact" && reloaded.densityChoice === "compact",
    JSON.stringify(reloaded),
  );
  check(
    "(h) theme=light survives a reload",
    reloaded.theme === "light" && reloaded.themeChoice === "light",
    JSON.stringify(reloaded),
  );

  await main.evaluate(`localStorage.clear()`);
  const secondLoad = await main.evaluate(`performance.timeOrigin`);
  await main.send("Page.reload", { ignoreCache: false });
  await main.until(
    `performance.timeOrigin !== ${secondLoad} && document.readyState === 'complete' &&
     document.getElementById('message')?.hidden === true && document.getElementById('set-density') !== null`,
    "the companion after clearing storage",
  );
  const defaults = await main.evaluate(`({
    density: document.documentElement.dataset.density ?? null,
    theme: document.documentElement.dataset.theme ?? null,
    densityChoice: document.getElementById('set-density').value,
    themeChoice: document.getElementById('set-theme').value,
    prefersLight: window.matchMedia('(prefers-color-scheme: light)').matches,
    stored: localStorage.getItem('vibe-atlas.settings.v1'),
  })`);
  check(
    "(h) clearing storage restores the density default",
    defaults.density === "comfortable" && defaults.densityChoice === "comfortable",
    JSON.stringify(defaults),
  );
  check(
    "(h) clearing storage restores the theme default (auto)",
    defaults.themeChoice === "auto" && defaults.theme === (defaults.prefersLight ? "light" : "dark"),
    JSON.stringify(defaults),
  );
  check("(h) this origin starts clean for later runs", defaults.stored === null, `stored=${defaults.stored}`);

  // (i) Reduced motion: the OS rule reaches the page, the treemap still paints, the animate
  // control mirrors the rule, and nothing lands in the console.
  const problemsBeforeReducedMotion = main.problems.length;
  await main.send("Emulation.setEmulatedMedia", {
    media: "",
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await reloadCompanion(main);
  const reducedMotion = await main.evaluate(`(() => {
    const map = document.getElementById('map');
    return {
      matches: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      map: map !== null,
      mapWidth: map instanceof HTMLCanvasElement ? map.width : 0,
      overlay: document.getElementById('overlay') !== null,
      canvases: document.querySelectorAll('#view canvas').length,
      animate: (() => {
        const element = document.getElementById('set-animate');
        return element === null ? null : { disabled: element.disabled };
      })(),
    };
  })()`);
  check(
    "(i) the emulated prefers-reduced-motion rule reaches the page",
    reducedMotion.matches === true,
    `matchMedia=${reducedMotion.matches}`,
  );
  check(
    "(i) the treemap still renders with reduced motion",
    reducedMotion.map && reducedMotion.overlay && reducedMotion.canvases >= 1 && reducedMotion.mapWidth > 0,
    `map=${reducedMotion.map} width=${reducedMotion.mapWidth} overlay=${reducedMotion.overlay} canvases=${reducedMotion.canvases}`,
  );
  check(
    "(i) #set-animate is disabled under reduced motion",
    reducedMotion.animate !== null && reducedMotion.animate.disabled === true,
    reducedMotion.animate === null ? "#set-animate missing" : `disabled=${reducedMotion.animate.disabled}`,
  );
  const reducedMotionProblems = main.problems.slice(problemsBeforeReducedMotion);
  check(
    "(i) reduced motion raises no console errors",
    reducedMotionProblems.length === 0,
    reducedMotionProblems.join(" | "),
  );

  // Clear the override and reload, so a later run (or phase) sees the browser's real preference.
  await main.send("Emulation.setEmulatedMedia", { media: "", features: [] });
  await reloadCompanion(main);
  const motionRestored = await main.evaluate(`({
    matches: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    map: document.getElementById('map') !== null,
    animateDisabled: document.getElementById('set-animate')?.disabled ?? null,
  })`);
  check(
    "(i) clearing the emulation restores motion and the map",
    motionRestored.matches === false && motionRestored.map === true && motionRestored.animateDisabled === false,
    JSON.stringify(motionRestored),
  );

  // Accessibility invariants, checked with plain DOM queries rather than an injected library.
  const toolbarButtons = await main.evaluate(`(() => {
    const buttons = [...document.querySelectorAll('header .controls button')];
    const name = (button) => (button.getAttribute('aria-label') ?? '').trim() || (button.textContent ?? '').trim();
    return {
      count: buttons.length,
      unnamed: buttons
        .filter((button) => name(button).length === 0)
        .map((button) => button.id || button.dataset.view || button.dataset.color || button.outerHTML.slice(0, 40)),
    };
  })()`);
  check(
    "(i) every toolbar button has an accessible name",
    toolbarButtons.count > 0 && toolbarButtons.unnamed.length === 0,
    toolbarButtons.unnamed.length === 0
      ? `${toolbarButtons.count} buttons`
      : `unnamed: ${toolbarButtons.unnamed.join(", ")}`,
  );

  const settingsToggle = await main.evaluate(`(() => {
    const button = document.getElementById('settings');
    return button === null ? null : {
      haspopup: button.getAttribute('aria-haspopup'),
      expanded: button.getAttribute('aria-expanded'),
      popoverHidden: document.getElementById('settings-popover')?.hidden ?? null,
    };
  })()`);
  check(
    "(i) #settings declares aria-haspopup=dialog",
    settingsToggle?.haspopup === "dialog",
    `aria-haspopup=${settingsToggle?.haspopup ?? "missing"}`,
  );
  if (settingsToggle) {
    // Phase (h) reloaded twice, so the popover should be closed; close it defensively if not.
    if (settingsToggle.popoverHidden === false) {
      await click(main, "#settings");
      await main.until(`document.getElementById('settings-popover').hidden === true`, "the settings popover to close");
    }
    const expandedBefore = await main.evaluate(`document.getElementById('settings').getAttribute('aria-expanded')`);
    await click(main, "#settings");
    await main.until(`document.getElementById('settings-popover').hidden === false`, "the settings popover");
    const expandedOpen = await main.evaluate(`document.getElementById('settings').getAttribute('aria-expanded')`);
    check(
      "(i) aria-expanded flips false→true when the popover opens",
      expandedBefore === "false" && expandedOpen === "true",
      `${expandedBefore ?? "missing"}→${expandedOpen ?? "missing"}`,
    );
    await click(main, "#settings");
    await main.until(`document.getElementById('settings-popover').hidden === true`, "the settings popover to close");
  } else {
    check("(i) aria-expanded flips false→true when the popover opens", false, "#settings missing");
  }

  const stageTabIndex = await main.evaluate(`document.getElementById('stage')?.getAttribute('tabindex') ?? null`);
  check("(i) #stage has tabindex=-1", stageTabIndex === "-1", `tabindex=${stageTabIndex ?? "missing"}`);

  await click(main, "[data-view=list]");
  await main.until(
    `document.getElementById('list') !== null && document.querySelectorAll('#list .list-row').length >= 1`,
    "the list view for the accessibility checks",
  );
  const listA11y = await main.evaluate(`(() => {
    const list = document.getElementById('list');
    const rows = [...document.querySelectorAll('#list .list-row')];
    const name = (row) => (row.getAttribute('aria-label') ?? '').trim() || (row.textContent ?? '').trim();
    return {
      listRole: list?.getAttribute('role') ?? null,
      rows: rows.length,
      wrongRole: rows.filter((row) => row.getAttribute('role') !== 'treeitem').length,
      rootTabStops: rows.filter((row) => row.tabIndex === 0).length,
      removedTabStops: rows.filter((row) => row.tabIndex === -1).length,
      unnamedVisible: rows
        .filter((row) => row.getClientRects().length > 0 && name(row).length === 0)
        .map((row) => row.dataset.path ?? '?'),
    };
  })()`);
  check(
    "(i) list rows use role=treeitem with one roving tab stop",
    listA11y.listRole === "tree" &&
      listA11y.rows >= 1 &&
      listA11y.wrongRole === 0 &&
      listA11y.rootTabStops === 1 &&
      listA11y.removedTabStops === listA11y.rows - 1,
    JSON.stringify(listA11y),
  );
  check(
    "(i) every visible .list-row has an accessible name",
    listA11y.unnamedVisible.length === 0,
    listA11y.unnamedVisible.length === 0 ? `${listA11y.rows} rows` : `unnamed: ${listA11y.unnamedVisible.join(", ")}`,
  );

  const liveRegion = await main.evaluate(`document.getElementById('live')?.getAttribute('aria-live') ?? null`);
  check("(i) #live is a polite live region", liveRegion === "polite", `aria-live=${liveRegion ?? "missing"}`);

  // (j) axe-core over the currently mounted list view. The driver injects the library directly;
  // Runtime.evaluate is not subject to the page's CSP, so this works under our strict headers.
  const axeSource = readFileSync(
    fileURLToPath(new URL("../../node_modules/axe-core/axe.min.js", import.meta.url)),
    "utf8",
  );
  await main.send("Runtime.evaluate", { expression: axeSource, returnByValue: false });
  const runAxe = () =>
    main.evaluate(`(async () => {
      const results = await axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
        resultTypes: ['violations'],
      });
      return results.violations.map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        help: violation.help,
        nodes: violation.nodes.length,
        target: violation.nodes[0]?.target?.join(' ') ?? '',
      }));
    })()`);
  const serious = (violations) =>
    violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");

  const axeViolations = await runAxe();
  check(
    "(j) axe finds no serious or critical WCAG A/AA violations in the list view",
    serious(axeViolations).length === 0,
    axeViolations.length === 0 ? "0 violations" : JSON.stringify(axeViolations),
  );

  await click(main, "[data-view=treemap]");
  await main.until(
    `document.getElementById('map') !== null && document.getElementById('list') === null`,
    "the treemap for the axe scan",
  );
  const axeMapViolations = await runAxe();
  check(
    "(j) axe finds no serious or critical violations in the treemap view",
    serious(axeMapViolations).length === 0,
    axeMapViolations.length === 0 ? "0 violations" : JSON.stringify(axeMapViolations),
  );
} catch (error) {
  failures++;
  console.error(`FATAL  ${error instanceof Error ? error.message : String(error)}`);
} finally {
  // Any console error or uncaught exception fails the run, wherever it happened.
  let consoleFailure = false;
  for (const [session, label] of [
    [main, "main"],
    [params, "params-tab"],
  ]) {
    if (!session) continue;
    if (session.problems.length > 0) {
      consoleFailure = true;
      console.error(`CONSOLE PROBLEMS (${label}):`);
      for (const problem of session.problems) console.error(`  ${problem}`);
    }
    if (session.logErrors.length > 0) {
      console.error(`Browser log errors (${label}):`);
      for (const entry of session.logErrors) {
        console.error(`  [${entry.source}] ${entry.text}${entry.url ? ` (${entry.url})` : ""}`);
      }
    }
    session.socket.close();
    // A tab left open keeps polling the companion (and holds a connection to it) after the run.
    await fetch(`${CDP}/json/close/${session.targetId}`).catch(() => {});
  }

  const passed = results.filter((result) => result.ok).length;
  console.log(`\n${passed}/${results.length} checks passed.`);
  if (consoleFailure) console.error("Console errors or uncaught exceptions were found.");
  process.exit(failures === 0 && !consoleFailure ? 0 : 1);
}
