#!/usr/bin/env node
/**
 * Accessibility and keyboard QA of the static web demo (`infra/scripts/build-web-demo.mjs` →
 * `infra/web-demo/dist/index.html`), in headless Chrome over the DevTools protocol.
 *
 *   node infra/scripts/web-demo-a11y.mjs --serve infra/web-demo/dist [--cdp 9348]
 *
 * Serves the folder with its `_headers` CSP, starts its own headless Chrome (`CHROME` overrides
 * the binary) on a scratch profile, and checks, in the dark and light themes and on a 390x844
 * phone:
 *
 * - axe-core (WCAG 2.0/2.1/2.2 A+AA and best practices): no serious or critical violations on
 *   the map view, the language filter, the settings dialog, the list view, the details panel, and
 *   the recap and the comparison panel open in light and dark, and the comparison on a phone;
 * - headings in order: the view's h1, then the recap's h2 and h3 sections only (the export's
 *   "Before you trust it" section is nested as an h3), or the comparison's h2, never skipping a
 *   level or climbing back;
 * - tab order: intro → toolbar (breadcrumb, views, colour, search, rescan, save, settings) → map
 *   → legend filters → recap → replay box (Recap, Compare); every stop is on screen and has a
 *   visible focus ring (`:focus-visible`, 2 px outline or a box-shadow), links included;
 * - Escape and closing dialogs: the settings dialog, the details panel (before an active
 *   filter, focus back on its row), then the filter; the recap and the comparison close from
 *   anywhere but only after a view dialog on top of them; one panel at a time; closing hands
 *   focus back to the opener, never to <body>; closing the intro or the replay box hands focus
 *   to the map;
 * - roles and labels: the legend/filter bar, language chips (aria-label + aria-pressed), search
 *   box, view and colour button groups, map canvas, list tree, details dialog, recap and
 *   comparison regions, the buttons that control them (aria-controls / aria-expanded);
 * - live regions: #live (role=status) announces the map and the language filter's result,
 *   #demo-live announces a panel opening by itself or from a link and closing from elsewhere, the
 *   replay caption stays aria-live="off";
 * - contrast: the placeholder and the theme's text colours in light and dark, the recap's status
 *   colours and the comparison's report text (plus axe's own colour-contrast checks on
 *   everything on screen).
 *
 * Any console error or uncaught exception fails the run. Exit code is non-zero on failure.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (typeof WebSocket === "undefined") {
  if (process.env.VIBE_UI_WS_REEXEC === "1") {
    console.error("FATAL  this Node has no global WebSocket, even with --experimental-websocket.");
    process.exit(2);
  }
  const result = spawnSync(process.execPath, ["--experimental-websocket", fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, VIBE_UI_WS_REEXEC: "1" },
  });
  process.exit(result.status ?? 1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const serveDir = args.get("--serve");
const cdpPort = Number(args.get("--cdp") ?? 9348);
const axeFile = path.join(here, "..", "..", "node_modules", "axe-core", "axe.min.js");
if (!serveDir) {
  console.error("usage: node infra/scripts/web-demo-a11y.mjs --serve infra/web-demo/dist [--cdp port]");
  process.exit(2);
}
if (!fs.existsSync(axeFile)) {
  console.error(`missing axe-core at ${axeFile}: run bun install (or npm ci) first`);
  process.exit(2);
}

const results = [];
const problems = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanups = [];
const cleanup = async () => {
  for (const fn of cleanups.reverse()) {
    try {
      await fn();
    } catch {}
  }
};

function serve(dir) {
  const headerText = fs.existsSync(path.join(dir, "_headers")) ? fs.readFileSync(path.join(dir, "_headers"), "utf8") : "";
  const headers = {};
  for (const line of headerText.split("\n")) {
    const match = /^\s+([\w-]+):\s*(.+)$/.exec(line);
    if (match) headers[match[1]] = match[2];
  }
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const file = pathname === "/" ? "index.html" : pathname.slice(1);
    const full = path.join(dir, file);
    if (file.includes("..") || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404, headers);
      return res.end("not found");
    }
    res.writeHead(200, { ...headers, "Content-Type": file.endsWith(".html") ? "text/html; charset=utf-8" : "text/plain" });
    res.end(fs.readFileSync(full));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function findChrome() {
  const candidates = [
    process.env.CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate));
}

// --- colour maths (WCAG 2.x relative luminance) ---------------------------------------------------
function parseColor(value) {
  const numbers = (value.match(/[\d.]+/g) ?? []).map(Number);
  return numbers.length >= 3 ? numbers.slice(0, 3) : null;
}
function luminance([r, g, b]) {
  const lin = [r, g, b].map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function contrast(fg, bg) {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Contrast of the replay box's stepper text (label, Prev, Pause/Play, Next) against the box. */
async function stepperContrast(tab) {
  const colors = await tab.evaluate(`(() => {
    const cs = (id) => getComputedStyle(document.getElementById(id)).color;
    return { bg: getComputedStyle(document.getElementById("demo-pill")).backgroundColor, label: cs("demo-step-label"), prev: cs("demo-step-prev"), play: cs("demo-step-play"), next: cs("demo-step-next") };
  })()`);
  const ratios = Object.fromEntries(["label", "prev", "play", "next"].map((k) => [k, Math.round(contrast(parseColor(colors[k]), parseColor(colors.bg)) * 100) / 100]));
  return { ratios, worst: Math.min(...Object.values(ratios)) };
}

const READY = `(() => {
  const m = document.getElementById("message");
  return Boolean(m && m.hidden && document.querySelector("#map, #list") && document.getElementById("live-status")?.dataset.health);
})()`;

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/** Opens a fresh tab at `url` on the shared Chrome and returns CDP helpers. */
async function openTab(url, { width = 1280, height = 800, mobile = false } = {}) {
  const target = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("cannot open the CDP socket"));
  });
  let nextId = 0;
  const pending = new Map();
  const tabProblems = [];
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      return message.error ? reject(new Error(message.error.message)) : resolve(message.result);
    }
    if (message.method === "Runtime.exceptionThrown") {
      tabProblems.push(`exception: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`);
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      tabProblems.push(`console.error: ${message.params.args.map((a) => a.value ?? a.description).join(" ")}`);
    }
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      tabProblems.push(`log: ${message.params.entry.text}`);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const until = async (expression, what, timeout = 20_000) => {
    const started = Date.now();
    let last;
    while (Date.now() - started < timeout) {
      try {
        last = await evaluate(expression);
        if (last) return last;
      } catch (error) {
        last = error.message;
      }
      await sleep(120);
    }
    throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
  };
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  await send("Page.navigate", { url });
  // Headless Chrome marks the tab hidden after a real Escape key (a browser-level effect, not
  // the page's); frames (rAF: announce, repaint) stop until it is brought back to the front.
  const activate = async () => {
    await fetch(`http://127.0.0.1:${cdpPort}/json/activate/${target.id}`).catch(() => undefined);
  };
  const close = async () => {
    ws.close();
    await fetch(`http://127.0.0.1:${cdpPort}/json/close/${target.id}`).catch(() => undefined);
  };
  return { send, evaluate, until, problems: tabProblems, activate, close };
}

/** A key through Chrome's input pipeline, so it reaches the focused element like a real one. */
async function press(tab, key, code, vk, modifiers = 0) {
  const text = key === "Enter" ? "\r" : key === " " ? " " : undefined;
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) };
  await tab.send("Input.dispatchKeyEvent", { type: "keyDown", ...base });
  await tab.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  if (key === "Escape") {
    await sleep(30);
    await tab.activate();
    await sleep(30);
  }
}
/** Each tab starts clean: a setting saved by one tab outranks the next tab's ?theme= link. */
async function clearStorage(tab) {
  await tab.evaluate(`localStorage.clear()`).catch(() => undefined);
}
const TAB = { key: "Tab", code: "Tab", vk: 9 };
const ESC = { key: "Escape", code: "Escape", vk: 27 };

let axeSource = null;
async function axe(tab, label) {
  axeSource ??= fs.readFileSync(axeFile, "utf8");
  await tab.send("Runtime.evaluate", { expression: axeSource });
  const violations = await tab.evaluate(`axe.run(document, { runOnly: { type: "tag", values: ${JSON.stringify(AXE_TAGS)} } })
    .then((r) => r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, target: v.nodes[0]?.target?.join(" ") ?? "", help: v.help })))`);
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  check(`axe (${label}): no serious or critical violations`, serious.length === 0, serious.length ? serious : `${violations.length} total`);
  return violations;
}

/** Every tab stop from the top of the page: press Tab like a person and read where focus lands. */
async function tabWalk(tab, maxStops = 45) {
  const read = `(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return { body: true };
    const cs = getComputedStyle(a);
    const r = a.getBoundingClientRect();
    const cls = typeof a.className === "string" ? a.className : "";
    return {
      id: a.id || null, tag: a.tagName, cls: cls.slice(0, 60),
      name: (a.getAttribute("aria-label") || a.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 44),
      inIntro: !!a.closest(".demo-intro"), inBar: !!a.closest(".bar"), inLegend: !!a.closest("#legend"),
      inPill: !!a.closest("#demo-pill"), inRecap: !!a.closest("#demo-recap"), inCompare: !!a.closest("#demo-compare"), isMap: a.id === "map",
      fv: a.matches(":focus-visible"),
      outline: cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 1,
      shadow: cs.boxShadow !== "none" && cs.boxShadow !== "",
      hidden: a.getClientRects().length === 0 || a.closest("[hidden]") !== null,
      w: Math.round(r.width), h: Math.round(r.height),
    };
  })()`;
  const stops = [];
  for (let i = 0; i < maxStops; i++) {
    await press(tab, TAB.key, TAB.code, TAB.vk);
    await sleep(35);
    const stop = await tab.evaluate(read);
    if (stop.body) {
      stops.push(stop);
      continue;
    }
    const key = `${stop.id ?? ""}|${stop.tag}|${stop.cls}|${stop.name}`;
    if (i > 0 && stops[0] && stops[0].key === key) break;
    stop.key = key;
    stops.push(stop);
  }
  return stops;
}

const HEADINGS = `[...document.querySelectorAll("h1,h2,h3,h4,h5,h6")]
  .filter((h) => !h.closest("[hidden]") && h.getClientRects().length > 0)
  .map((h) => ({ level: Number(h.tagName[1]), text: h.textContent.replace(/\\s+/g, " ").trim().slice(0, 46), inRecap: !!h.closest("#demo-recap"), inCompare: !!h.closest("#demo-compare") }))`;

function headingsInOrder(levels) {
  return levels.every((level, i) => i === 0 || level <= levels[i - 1] + 1);
}

/** Computed colours of the theme's text tokens (custom properties resolved by a probe element). */
const TOKEN_COLORS = `(() => {
  const probe = (prop, background) => {
    const el = document.createElement("span");
    el.style.display = "none";
    el.style[background ? "backgroundColor" : "color"] = "var(" + prop + ")";
    document.body.appendChild(el);
    const value = getComputedStyle(el)[background ? "backgroundColor" : "color"];
    el.remove();
    return value;
  };
  const search = document.getElementById("search");
  return {
    theme: document.documentElement.dataset.theme,
    tokens: { bg: probe("--bg", true), surface: probe("--surface", true), text: probe("--text"), muted: probe("--muted"), danger: probe("--danger") },
    placeholder: getComputedStyle(search, "::placeholder").color,
    searchBg: getComputedStyle(search).backgroundColor,
  };
})()`;

let url = "";
try {
  const server = await serve(path.resolve(serveDir));
  cleanups.push(() => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  url = `http://127.0.0.1:${server.address().port}/`;
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome found; set CHROME");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-demo-a11y-"));
  cleanups.push(() => fs.rmSync(profile, { recursive: true, force: true }));
  const proc = spawn(chrome, [
    "--headless=new",
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--use-mock-keychain",
    "--password-store=basic",
    "about:blank",
  ], { stdio: "ignore" });
  cleanups.push(async () => {
    proc.kill("SIGTERM");
    await new Promise((resolve) => (proc.exitCode !== null ? resolve() : proc.once("exit", resolve)));
  });
  let version = null;
  for (let i = 0; i < 150 && !version; i++) {
    try {
      version = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json();
    } catch {
      await sleep(100);
    }
  }
  if (!version) throw new Error("Chrome did not open its DevTools port");

  // ==== A. Light, language colouring (filter chips, nothing else moving) =========================
  const light = await openTab(`${url}?theme=light&color=language&recap=off&replay=off`);
  try {
    await light.until(`${READY} && document.querySelectorAll("#legend button.item.is-action").length > 1`, "the light map and language chips");
    await light.until(`/Live/.test(document.getElementById("live-status")?.textContent ?? "")`, "the live chip");

    // --- Tab order from the top of the page: intro → toolbar → map → legend → replay box -------
    const stops = await tabWalk(light, 55);
    const labelled = stops.filter((s) => !s.body);
    const idx = (predicate) => labelled.findIndex(predicate);
    check("tab order: starts in the intro strip", labelled[0]?.inIntro === true && labelled[0]?.hidden === false, labelled.slice(0, 5).map((s) => `${s.id || s.cls}:${s.name}`));
    const iIntroClose = idx((s) => s.id === "demo-intro-close");
    const iFirstCrumb = idx((s) => s.inBar && s.tag === "BUTTON");
    const iSettings = idx((s) => s.id === "settings");
    const iMap = idx((s) => s.isMap);
    const iLegend = idx((s) => s.inLegend && s.tag === "BUTTON");
    const iRecapOpen = idx((s) => s.id === "demo-recap-open");
    const iCompareOpen = idx((s) => s.id === "demo-compare-open");
    check(
      "tab order: intro → toolbar → map → legend/filters → replay box (Recap, Compare)",
      iIntroClose >= 0 && iFirstCrumb === iIntroClose + 1 && iSettings > iFirstCrumb && iMap === iSettings + 1 && iLegend > iMap && iRecapOpen > iLegend && iCompareOpen === iRecapOpen + 1,
      { iIntroClose, iFirstCrumb, iSettings, iMap, iLegend, iRecapOpen, iCompareOpen },
    );
    // The toolbar stops in reading order (breadcrumb ends at the current folder, then the controls).
    const barNames = labelled.filter((s) => s.inBar).map((s) => s.name);
    const expectedBar = ["opencode", "packages", "opencode", "src", "Map", "List", "Language", "Churn", "Age", "Filter files by path", "Rescan the directory", "Save the map as an image", "View settings"];
    check("tab order: toolbar controls in reading order", JSON.stringify(barNames) === JSON.stringify(expectedBar), barNames);
    const introNames = labelled.filter((s) => s.inIntro).map((s) => s.id || s.name);
    check(
      "tab order: intro controls in reading order",
      introNames.length === 6 && introNames[1] === "demo-intro-recap" && introNames[2] === "demo-intro-compare" && introNames[3] === "demo-intro-copy" && introNames[5] === "demo-intro-close",
      introNames,
    );
    const legendNames = labelled.filter((s) => s.inLegend).map((s) => s.name);
    check("tab order: the language filter chips are reached after the map", legendNames.length >= 2 && legendNames.every((n) => /^Show (only|all files instead of) /.test(n)), legendNames);
    const noRing = labelled.filter((s) => !s.hidden && !(s.fv && (s.outline || s.shadow)));
    check("focus visibility: every tab stop has a visible focus ring (:focus-visible + outline/box-shadow)", noRing.length === 0, noRing.map((s) => `${s.id || s.cls}:${s.name} fv=${s.fv} outline=${s.outline} shadow=${s.shadow}`));
    const hiddenStops = labelled.filter((s) => s.hidden);
    check("tab order: no hidden element takes focus", hiddenStops.length === 0, hiddenStops.map((s) => s.id || s.cls));
    // Links get the same 2 px accent ring as buttons (style.css).
    const linkStops = await light.evaluate(`(() => {
      const link = document.querySelector("#demo-pill a[href]");
      link.focus();
      const cs = getComputedStyle(link);
      return { outlineWidth: cs.outlineWidth, outlineStyle: cs.outlineStyle, fv: link.matches(":focus-visible"), id: document.activeElement === link };
    })()`);
    await light.send("Runtime.evaluate", { expression: `document.activeElement?.blur?.()` });
    check("focus visibility: links use the 2 px accent ring", linkStops.id && linkStops.fv && linkStops.outlineStyle === "solid" && linkStops.outlineWidth === "2px", linkStops);

    // --- Roles and labels ------------------------------------------------------------------------
    const aria = await light.evaluate(`(() => {
      const legend = document.getElementById("legend");
      const search = document.getElementById("search");
      const map = document.getElementById("map");
      const live = document.getElementById("live");
      const message = document.getElementById("message");
      const caption = document.getElementById("demo-caption");
      const chips = [...document.querySelectorAll("#legend button.item.is-action")];
      return {
        htmlLang: document.documentElement.lang,
        legend: { tag: legend.tagName, label: legend.getAttribute("aria-label"), labelledby: legend.getAttribute("aria-labelledby") },
        search: { label: search.getAttribute("aria-label"), type: search.type },
        groups: [...document.querySelectorAll(".segmented")].map((g) => g.getAttribute("role") + ":" + g.getAttribute("aria-label")),
        map: { role: map.getAttribute("role"), desc: map.getAttribute("aria-roledescription"), label: map.getAttribute("aria-label"), tabindex: map.tabIndex },
        chips: chips.map((b) => ({ label: b.getAttribute("aria-label"), pressed: b.getAttribute("aria-pressed"), type: b.type })),
        live: { id: live.id, role: live.getAttribute("role"), ariaLive: live.getAttribute("aria-live"), srOnly: live.classList.contains("sr-only") },
        message: { role: message.getAttribute("role") },
        caption: { ariaLive: caption.getAttribute("aria-live") },
        intro: document.querySelector(".demo-intro")?.getAttribute("aria-label"),
        pill: { role: document.querySelector(".demo-pill")?.getAttribute("role"), label: document.querySelector(".demo-pill")?.getAttribute("aria-label") },
      };
    })()`);
    check("aria: legend/filter bar has a name", aria.legend.label === "Legend and filters", aria.legend);
    check("aria: language chips are labelled pressed buttons", aria.chips.length >= 2 && aria.chips.every((c) => c.type === "button" && c.pressed === "false" && /^Show only /.test(c.label ?? "")), aria.chips);
    check("aria: search box, view groups and the map canvas are labelled", aria.search.label === "Filter files by path" && aria.groups.includes("group:View") && aria.groups.includes("group:Color files by") && aria.map.role === "application" && /^Codebase map/.test(aria.map.label ?? "") && aria.map.tabindex === 0, aria);
    check("aria: the live region is a polite status, the banner is a status, the replay caption stays quiet", aria.live.role === "status" && aria.live.ariaLive === "polite" && aria.live.srOnly && aria.message.role === "status" && aria.caption.ariaLive === "off", { live: aria.live, message: aria.message, caption: aria.caption });
    check("aria: intro and replay box are named regions", aria.intro === "About Vibe Atlas" && aria.pill.role === "region" && aria.pill.label === "About this demo", { intro: aria.intro, pill: aria.pill });

    // --- The language filter: aria-pressed, focus kept, announced in #live ------------------------
    const firstChip = `[...document.querySelectorAll("#legend button.item.is-action")][0]`;
    const chipName = await light.evaluate(`${firstChip}.getAttribute("aria-label")`);
    await light.evaluate(`${firstChip}.focus()`);
    await press(light, "Enter", "Enter", 13);
    const filtered = await light.until(
      `(() => {
        const live = document.getElementById("live").textContent;
        const b = ${firstChip};
        if (!/^Showing only .+: [\\d,]+ files? match(es)?\\.$/.test(live)) return null;
        return { live, label: b.getAttribute("aria-label"), pressed: b.getAttribute("aria-pressed"), focused: document.activeElement === b, stats: document.getElementById("stats").textContent };
      })()`,
      "the language filter announcement",
    );
    check("filter: toggling a language chip keeps focus and says pressed", filtered.focused && filtered.pressed === "true" && /^Show all files instead of /.test(filtered.label), { label: filtered.label, pressed: filtered.pressed, focused: filtered.focused });
    check("filter: the live region says what the language filter left on screen", /^Showing only .+: [\d,]+ files? match(es)?\.$/.test(filtered.live) && /^[\d,]+ matches? ·/.test(filtered.stats), { live: filtered.live, stats: filtered.stats });
    await axe(light, "light map view with a language filter");
    await press(light, "Enter", "Enter", 13);
    const cleared = await light.until(
      `(() => { const live = document.getElementById("live").textContent; return live === "Showing all files." ? { live, stats: document.getElementById("stats").textContent, focused: document.activeElement?.getAttribute("aria-label") } : null; })()`,
      "the filter-cleared announcement",
    );
    check("filter: clearing the chip announces it and keeps focus on the chip", cleared.live === "Showing all files." && !/matches? ·/.test(cleared.stats) && /^Show only /.test(cleared.focused ?? ""), cleared);

    // --- Contrast: tokens and the search placeholder (light) ----------------------------------------
    const lightPairs = await light.evaluate(TOKEN_COLORS);
    const lightRatios = {};
    for (const fg of ["text", "muted", "danger"]) {
      for (const bg of ["bg", "surface"]) lightRatios[`${fg}/${bg}`] = contrast(parseColor(lightPairs.tokens[fg]), parseColor(lightPairs.tokens[bg]));
    }
    lightRatios["placeholder"] = contrast(parseColor(lightPairs.placeholder), parseColor(lightPairs.searchBg));
    check("contrast (light): text, muted, danger and the placeholder are at least 4.5:1", lightPairs.theme === "light" && Object.values(lightRatios).every((r) => r >= 4.5), Object.fromEntries(Object.entries(lightRatios).map(([k, v]) => [k, Math.round(v * 100) / 100])));

    const lightHeadings = await light.evaluate(HEADINGS);
    check("headings (light map): h1 only, in order", lightHeadings[0]?.level === 1 && lightHeadings.every((h) => h.level === 1), lightHeadings);

    // --- axe on the plain light map view -----------------------------------------------------------
    await light.evaluate(`document.activeElement?.blur?.()`);
    await axe(light, "light map view");
  } finally {
    problems.push(...light.problems.map((p) => `[light] ${p}`));
    await clearStorage(light);
    await light.close();
  }

  // ==== B. Dark, list view: settings dialog, details panel + filter Escape ladder, contrast =========
  const dark = await openTab(`${url}?theme=dark&ui=list&recap=off&replay=off`);
  try {
    await dark.until(`${READY} && document.getElementById("list")?.getAttribute("role") === "tree" && document.querySelectorAll("#list .list-row").length > 2`, "the dark list view");
    const listAria = await dark.evaluate(`(() => {
      const list = document.getElementById("list");
      return { role: list.getAttribute("role"), label: list.getAttribute("aria-label"), rows: document.querySelectorAll("#list .list-row").length, treeitems: [...document.querySelectorAll("#list .list-row")].every((r) => r.getAttribute("role") === "treeitem") };
    })()`);
    check("aria: the list is a named tree of treeitems", listAria.role === "tree" && /^Codebase files/.test(listAria.label ?? "") && listAria.treeitems, listAria);

    // --- Settings dialog: focus in on open, axe, Escape closes it and returns focus ----------------
    await dark.evaluate(`document.getElementById("settings").click()`);
    await dark.until(`document.getElementById("settings-popover").hidden === false`, "the settings dialog");
    const settingsOpen = await dark.evaluate(`({ focus: document.activeElement?.id, expanded: document.getElementById("settings").getAttribute("aria-expanded"), role: document.getElementById("settings-popover").getAttribute("role"), label: document.getElementById("settings-popover").getAttribute("aria-label") })`);
    check("settings dialog: opens with focus inside and says so", settingsOpen.focus === "set-theme" && settingsOpen.expanded === "true" && settingsOpen.role === "dialog" && settingsOpen.label === "View settings", settingsOpen);
    await axe(dark, "dark settings dialog open");
    await press(dark, ESC.key, ESC.code, ESC.vk);
    const settingsClosed = await dark.evaluate(`({ hidden: document.getElementById("settings-popover").hidden, expanded: document.getElementById("settings").getAttribute("aria-expanded"), focus: document.activeElement?.id })`);
    check("settings dialog: Escape closes it and puts focus back on the settings button", settingsClosed.hidden && settingsClosed.expanded === "false" && settingsClosed.focus === "settings", settingsClosed);

    // --- Details panel is a dialog; with a filter active, Escape closes the panel first -------------
    await dark.evaluate(`(() => { const input = document.getElementById("search"); input.focus(); input.value = "compaction"; input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await dark.until(`document.querySelectorAll("#list .list-row").length === 2 && /^2 matches/.test(document.getElementById("stats").textContent)`, "the filtered list");
    await dark.evaluate(`document.querySelector("#list .list-row").focus()`);
    await press(dark, "Enter", "Enter", 13);
    await dark.until(`document.getElementById("panel").hidden === false`, "the details panel");
    const panelOpen = await dark.evaluate(`(() => {
      const panel = document.getElementById("panel");
      const labelledby = panel.getAttribute("aria-labelledby");
      return { role: panel.getAttribute("role"), labelledby, name: labelledby ? document.getElementById(labelledby)?.textContent : null, focus: document.activeElement?.id, rowPath: document.querySelector("#list .list-row")?.dataset.path };
    })()`);
    check("details dialog: role=dialog named by the file, focus on Close", panelOpen.role === "dialog" && panelOpen.labelledby === "panel-name" && (panelOpen.name ?? "").length > 0 && panelOpen.focus === "panel-close", panelOpen);
    await axe(dark, "dark list view with the details dialog open");
    await press(dark, ESC.key, ESC.code, ESC.vk);
    const escPanel = await dark.until(
      `(() => {
        const panel = document.getElementById("panel");
        const input = document.getElementById("search");
        const a = document.activeElement;
        if (!panel.hidden) return null;
        return { panelHidden: panel.hidden, search: input.value, focusPath: a?.dataset?.path ?? null, inList: !!a?.closest?.("#list"), stats: document.getElementById("stats").textContent };
      })()`,
      "Escape to close the panel first",
    );
    check(
      "Escape: with a filter active, an open details dialog closes first and focus returns to its row",
      escPanel.panelHidden && escPanel.search === "compaction" && escPanel.inList && escPanel.focusPath === panelOpen.rowPath && /^2 matches/.test(escPanel.stats),
      escPanel,
    );
    await press(dark, ESC.key, ESC.code, ESC.vk);
    const escFilter = await dark.until(
      `(() => { const live = document.getElementById("live").textContent; if (live !== "Filters cleared.") return null; return { search: document.getElementById("search").value, focus: document.activeElement?.id, live, stats: document.getElementById("stats").textContent }; })()`,
      "Escape to clear the filter second",
    );
    check("Escape: the next Escape clears the filter, focuses the stage and announces it", escFilter.search === "" && escFilter.focus === "stage" && escFilter.live === "Filters cleared." && !/matches? ·/.test(escFilter.stats), escFilter);

    // --- Contrast in dark: tokens + placeholder -----------------------------------------------------
    const darkPairs = await dark.evaluate(TOKEN_COLORS);
    const darkRatios = {};
    for (const fg of ["text", "muted", "danger"]) {
      for (const bg of ["bg", "surface"]) darkRatios[`${fg}/${bg}`] = contrast(parseColor(darkPairs.tokens[fg]), parseColor(darkPairs.tokens[bg]));
    }
    darkRatios["placeholder"] = contrast(parseColor(darkPairs.placeholder), parseColor(darkPairs.searchBg));
    check("contrast (dark): text, muted, danger and the placeholder are at least 4.5:1", darkPairs.theme === "dark" && Object.values(darkRatios).every((r) => r >= 4.5), Object.fromEntries(Object.entries(darkRatios).map(([k, v]) => [k, Math.round(v * 100) / 100])));
    await axe(dark, "dark list view");
  } finally {
    problems.push(...dark.problems.map((p) => `[dark] ${p}`));
    await clearStorage(dark);
    await dark.close();
  }

  // ==== C. Light + recap opened from the link: headings, Escape from anywhere, focus hand-offs ====
  const recapTab = await openTab(`${url}?theme=light&recap=open&replay=off`);
  try {
    await recapTab.until(`${READY} && document.getElementById("demo-recap").hidden === false`, "the recap opened from the link");
    const RECAP_LIVE = "The recap is open: what the agent changed and what to check before you trust it. Press Escape to close it.";
    const opened = await recapTab.evaluate(`(() => {
      const recap = document.getElementById("demo-recap");
      const title = document.getElementById("demo-recap-title");
      const buttons = [document.getElementById("demo-recap-open"), document.getElementById("demo-intro-recap")];
      return {
        role: recap.getAttribute("role"), labelledby: recap.getAttribute("aria-labelledby"), titleId: title?.id,
        expanded: buttons.map((b) => b.getAttribute("aria-controls") + ":" + b.getAttribute("aria-expanded")),
        live: { id: "demo-live", role: document.getElementById("demo-live")?.getAttribute("role"), ariaLive: document.getElementById("demo-live")?.getAttribute("aria-live") },
        liveText: document.getElementById("demo-live")?.textContent,
        focus: document.activeElement?.id || document.activeElement?.tagName,
      };
    })()`);
    check(
      "recap: a region named by its title; both buttons control it and say expanded",
      opened.role === "region" && opened.labelledby === "demo-recap-title" && opened.titleId === "demo-recap-title" && opened.expanded.every((e) => e === "demo-recap:true"),
      opened,
    );
    check("recap: opening from the link is announced in a polite status, and focus stays where the reader is", opened.live.role === "status" && opened.live.ariaLive === "polite" && opened.liveText === RECAP_LIVE && opened.focus === "BODY", { live: opened.live, liveText: opened.liveText, focus: opened.focus });

    // --- Headings in order -------------------------------------------------------------------------
    const headings = await recapTab.evaluate(HEADINGS);
    const levels = headings.map((h) => h.level);
    const recapLevels = headings.filter((h) => h.inRecap).map((h) => h.level);
    check("headings: h1, then the recap's h2, then h3 sections only (no skipped level, no climb back)", levels[0] === 1 && headingsInOrder(levels) && recapLevels[0] === 2 && recapLevels.slice(1).every((l) => l === 3), headings);
    check("headings: the export's Before you trust it section is an h3 inside the recap", headings.some((h) => h.inRecap && h.level === 3 && /^Before you trust it/.test(h.text)), headings);

    await axe(recapTab, "light map view with the recap open");

    // --- Recap colours on its surface keep 4.5:1 in light ------------------------------------------
    const recapContrast = async (tab) => tab.evaluate(`(() => {
      const panel = document.getElementById("demo-recap");
      const bg = getComputedStyle(panel).backgroundColor;
      const seen = new Set();
      const out = [];
      for (const el of panel.querySelectorAll(".rc-add, .st, .rc-pass b, .rc-del")) {
        const cls = el.className || el.tagName;
        if (seen.has(cls)) continue;
        seen.add(cls);
        if (!el.getClientRects().length) continue;
        out.push({ what: cls, color: getComputedStyle(el).color, bg });
      }
      return out;
    })()`);
    const lightRecapColors = await recapContrast(recapTab);
    check(
      "contrast (light, recap): status and diff colours keep 4.5:1",
      lightRecapColors.length >= 2 && lightRecapColors.every((c) => contrast(parseColor(c.color), parseColor(c.bg)) >= 4.5),
      lightRecapColors.map((c) => `${c.what} ${Math.round(contrast(parseColor(c.color), parseColor(c.bg)) * 100) / 100}:1`),
    );

    // --- Escape closes the recap from anywhere (focus outside the recap) ---------------------------
    await recapTab.evaluate(`document.getElementById("search").focus()`);
    await press(recapTab, ESC.key, ESC.code, ESC.vk);
    const escOutside = await recapTab.until(
      `(() => { const recap = document.getElementById("demo-recap"); if (!recap.hidden) return null; return { hidden: recap.hidden, focus: document.activeElement?.id, live: document.getElementById("demo-live").textContent, expanded: [document.getElementById("demo-recap-open").getAttribute("aria-expanded"), document.getElementById("demo-intro-recap").getAttribute("aria-expanded")] }; })()`,
      "Escape to close the recap from the search box",
    );
    check(
      "Escape: closes the recap with focus outside it, leaves focus in the search box and says it closed",
      escOutside.hidden && escOutside.focus === "search" && escOutside.live === "Recap closed." && escOutside.expanded.every((e) => e === "false"),
      escOutside,
    );

    // --- Opened from the intro button: focus on the title; Escape returns focus to that opener -----
    await recapTab.evaluate(`document.getElementById("demo-intro-recap").focus()`);
    await press(recapTab, "Enter", "Enter", 13);
    await recapTab.until(`document.getElementById("demo-recap").hidden === false && document.activeElement?.id === "demo-recap-title"`, "the recap opened from the intro button");
    await press(recapTab, ESC.key, ESC.code, ESC.vk);
    const escInside = await recapTab.evaluate(`({ hidden: document.getElementById("demo-recap").hidden, focus: document.activeElement?.id, expanded: document.getElementById("demo-intro-recap").getAttribute("aria-expanded") })`);
    check("Escape: inside the recap it closes and returns focus to the intro button that opened it", escInside.hidden && escInside.focus === "demo-intro-recap" && escInside.expanded === "false", escInside);

    // --- Opened from the replay box: the close button returns focus to its opener ------------------
    await recapTab.evaluate(`document.getElementById("demo-recap-open").focus(); document.getElementById("demo-recap-open").click()`);
    await recapTab.until(`document.getElementById("demo-recap").hidden === false && document.activeElement?.id === "demo-recap-title"`, "the recap opened from the box");
    await recapTab.evaluate(`document.getElementById("demo-recap-close").click()`);
    const closedByButton = await recapTab.evaluate(`({ hidden: document.getElementById("demo-recap").hidden, focus: document.activeElement?.id })`);
    check("recap: its close button returns focus to the button that opened it", closedByButton.hidden && closedByButton.focus === "demo-recap-open", closedByButton);

    // --- Tab order with the recap open: its close button and link follow the map, with a ring -------
    await recapTab.evaluate(`document.getElementById("demo-recap-open").click()`);
    await recapTab.until(`document.getElementById("demo-recap").hidden === false`, "the recap reopened");
    await recapTab.evaluate(`document.getElementById("map").focus()`);
    await press(recapTab, TAB.key, TAB.code, TAB.vk);
    const stop1 = await recapTab.evaluate(`(() => { const a = document.activeElement; const cs = getComputedStyle(a); return { id: a.id, inRecap: !!a.closest("#demo-recap"), fv: a.matches(":focus-visible"), outline: cs.outlineStyle + " " + cs.outlineWidth }; })()`);
    await press(recapTab, TAB.key, TAB.code, TAB.vk);
    const stop2 = await recapTab.evaluate(`(() => { const a = document.activeElement; const cs = getComputedStyle(a); return { tag: a.tagName, text: (a.textContent || "").trim().slice(0, 30), inRecap: !!a.closest("#demo-recap"), fv: a.matches(":focus-visible"), outline: cs.outlineStyle + " " + cs.outlineWidth }; })()`);
    await press(recapTab, TAB.key, TAB.code, TAB.vk);
    const stop3 = await recapTab.evaluate(`({ id: document.activeElement?.id, inPill: !!document.activeElement?.closest("#demo-pill") })`);
    check(
      "tab order with the recap open: map → recap close → recap link → replay box, each with a focus ring",
      stop1.id === "demo-recap-close" && stop1.inRecap && stop1.fv && /solid 2px/.test(stop1.outline) && stop2.tag === "A" && stop2.inRecap && stop2.fv && /solid 2px/.test(stop2.outline) && stop3.id === "demo-recap-open" && stop3.inPill,
      { stop1, stop2, stop3 },
    );

    // --- A view dialog on top of the recap closes first --------------------------------------------
    await recapTab.evaluate(`document.getElementById("settings").click()`);
    await recapTab.until(`document.getElementById("settings-popover").hidden === false`, "the settings dialog over the recap");
    await press(recapTab, ESC.key, ESC.code, ESC.vk);
    const overDialog1 = await recapTab.evaluate(`({ popoverHidden: document.getElementById("settings-popover").hidden, recapHidden: document.getElementById("demo-recap").hidden, focus: document.activeElement?.id })`);
    await press(recapTab, ESC.key, ESC.code, ESC.vk);
    const overDialog2 = await recapTab.evaluate(`({ popoverHidden: document.getElementById("settings-popover").hidden, recapHidden: document.getElementById("demo-recap").hidden, focus: document.activeElement?.id, live: document.getElementById("demo-live").textContent })`);
    check(
      "Escape: the settings dialog closes before the recap; the next Escape closes the recap",
      overDialog1.popoverHidden && !overDialog1.recapHidden && overDialog1.focus === "settings" && overDialog2.recapHidden && overDialog2.focus === "settings" && overDialog2.live === "Recap closed.",
      { overDialog1, overDialog2 },
    );

    // --- A details dialog on top of the recap closes first, then the recap (focus in the list) -----
    await recapTab.evaluate(`document.getElementById("demo-recap-open").click()`);
    await recapTab.until(`document.getElementById("demo-recap").hidden === false`, "the recap reopened again");
    await recapTab.evaluate(`document.querySelector("[data-view=list]").click()`);
    await recapTab.until(`document.querySelectorAll("#list .list-row").length > 1 && document.getElementById("list").getAttribute("role") === "tree"`, "the list view");
    await recapTab.evaluate(`document.querySelector("#list .list-row:not(.is-dir)").focus()`);
    await press(recapTab, "Enter", "Enter", 13);
    await recapTab.until(`document.getElementById("panel").hidden === false`, "the details dialog");
    await press(recapTab, ESC.key, ESC.code, ESC.vk);
    const overPanel1 = await recapTab.evaluate(`({ panelHidden: document.getElementById("panel").hidden, recapHidden: document.getElementById("demo-recap").hidden, focusInList: !!document.activeElement?.closest?.("#list"), focus: document.activeElement?.dataset?.path ?? document.activeElement?.id ?? null })`);
    await press(recapTab, ESC.key, ESC.code, ESC.vk);
    const overPanel2 = await recapTab.evaluate(`({ panelHidden: document.getElementById("panel").hidden, recapHidden: document.getElementById("demo-recap").hidden, focusInList: !!document.activeElement?.closest?.("#list"), live: document.getElementById("demo-live").textContent })`);
    check(
      "Escape: the details dialog closes before the recap; the next Escape closes the recap and keeps focus in the list",
      overPanel1.panelHidden && !overPanel1.recapHidden && overPanel1.focusInList && overPanel2.panelHidden && overPanel2.recapHidden && overPanel2.focusInList && overPanel2.live === "Recap closed.",
      { overPanel1, overPanel2 },
    );

    // --- Closing the intro and the replay box hands focus to the map, never to the body -------------
    await recapTab.evaluate(`document.getElementById("demo-intro-close").focus(); document.getElementById("demo-intro-close").click()`);
    const afterIntro = await recapTab.evaluate(`({ hidden: document.getElementById("demo-intro").hidden, focus: document.activeElement?.id || document.activeElement?.tagName })`);
    check("intro: closing it hands focus to the map (or the stage in list view), not the body", afterIntro.hidden && (afterIntro.focus === "map" || afterIntro.focus === "stage"), afterIntro);
    await recapTab.evaluate(`document.getElementById("demo-close").focus(); document.getElementById("demo-close").click()`);
    const afterPill = await recapTab.evaluate(`({ hidden: document.getElementById("demo-pill").hidden, focus: document.activeElement?.id || document.activeElement?.tagName })`);
    check("replay box: closing it hands focus to the map (or the stage in list view), not the body", afterPill.hidden && (afterPill.focus === "map" || afterPill.focus === "stage"), afterPill);
  } finally {
    problems.push(...recapTab.problems.map((p) => `[recap-light] ${p}`));
    await clearStorage(recapTab);
    await recapTab.close();
  }

  // ==== D. Dark + recap open: axe and recap contrast in dark ========================================
  const darkRecap = await openTab(`${url}?theme=dark&recap=open&replay=off`);
  try {
    await darkRecap.until(`${READY} && document.getElementById("demo-recap").hidden === false`, "the dark recap");
    await axe(darkRecap, "dark map view with the recap open");
    const darkRecapColors = await darkRecap.evaluate(`(() => {
      const panel = document.getElementById("demo-recap");
      const bg = getComputedStyle(panel).backgroundColor;
      const seen = new Set();
      const out = [];
      for (const el of panel.querySelectorAll(".rc-add, .st, .rc-pass b, .rc-del")) {
        const cls = el.className || el.tagName;
        if (seen.has(cls) || !el.getClientRects().length) continue;
        seen.add(cls);
        out.push({ what: cls, color: getComputedStyle(el).color, bg });
      }
      return { theme: document.documentElement.dataset.theme, items: out };
    })()`);
    check(
      "contrast (dark, recap): status and diff colours keep 4.5:1",
      darkRecapColors.theme === "dark" && darkRecapColors.items.length >= 2 && darkRecapColors.items.every((c) => contrast(parseColor(c.color), parseColor(c.bg)) >= 4.5),
      darkRecapColors.items.map((c) => `${c.what} ${Math.round(contrast(parseColor(c.color), parseColor(c.bg)) * 100) / 100}:1`),
    );
    const darkHeadings = await darkRecap.evaluate(HEADINGS);
    const darkRecapLevels = darkHeadings.filter((h) => h.inRecap).map((h) => h.level);
    check("headings (dark, recap): h1 → h2 → h3s only", darkHeadings[0]?.level === 1 && headingsInOrder(darkHeadings.map((h) => h.level)) && darkRecapLevels[0] === 2 && darkRecapLevels.slice(1).every((l) => l === 3), darkHeadings);
  } finally {
    problems.push(...darkRecap.problems.map((p) => `[recap-dark] ${p}`));
    await clearStorage(darkRecap);
    await darkRecap.close();
  }

  // ==== E. Phone 390x844, light, recap open ========================================================
  const phone = await openTab(`${url}?theme=light&recap=open&replay=off`, { width: 390, height: 844, mobile: true });
  try {
    await phone.until(`${READY} && document.getElementById("demo-recap").hidden === false`, "the phone recap");
    const fit = await phone.evaluate(`(() => {
      const close = document.getElementById("demo-recap-close").getBoundingClientRect();
      const heading = document.getElementById("demo-recap-title").getBoundingClientRect();
      return { doc: document.documentElement.scrollWidth - innerWidth, close: Math.round(close.width) + "x" + Math.round(close.height), headingRight: Math.round(heading.right), width: innerWidth, live: document.querySelectorAll("[aria-live]").length };
    })()`);
    check("phone: no horizontal overflow, the recap's close button is 44 px, live regions present", fit.doc <= 0 && fit.close === "44x44" && fit.headingRight <= fit.width && fit.live >= 3, fit);
    await axe(phone, "phone light with the recap open");
    const phoneHeadings = await phone.evaluate(HEADINGS);
    const phoneRecap = phoneHeadings.filter((h) => h.inRecap).map((h) => h.level);
    check("headings (phone): h1 → h2 → h3s only", phoneHeadings[0]?.level === 1 && headingsInOrder(phoneHeadings.map((h) => h.level)) && phoneRecap[0] === 2 && phoneRecap.slice(1).every((l) => l === 3), phoneHeadings);
  } finally {
    problems.push(...phone.problems.map((p) => `[phone] ${p}`));
    await clearStorage(phone);
    await phone.close();
  }

  // ==== F. The comparison panel (the compare_sessions report): link, buttons, Escape, swap, contrast ====
  const CMP_LIVE = "The comparison is open: two scripted sessions side by side. Press Escape to close it.";
  const compareTab = await openTab(`${url}?theme=light&compare=open&replay=off`);
  try {
    await compareTab.until(`${READY} && document.getElementById("demo-compare").hidden === false`, "the comparison opened from the link");
    const cmpOpened = await compareTab.evaluate(`(() => {
      const panel = document.getElementById("demo-compare");
      const title = document.getElementById("demo-compare-title");
      const buttons = [document.getElementById("demo-compare-open"), document.getElementById("demo-intro-compare")];
      const text = document.getElementById("demo-compare-text");
      return {
        role: panel.getAttribute("role"), labelledby: panel.getAttribute("aria-labelledby"), titleId: title?.id,
        expanded: buttons.map((b) => b.getAttribute("aria-controls") + ":" + b.getAttribute("aria-expanded")),
        liveText: document.getElementById("demo-live")?.textContent,
        focus: document.activeElement?.id || document.activeElement?.tagName,
        recapHidden: document.getElementById("demo-recap").hidden,
        text: text?.textContent ?? "",
      };
    })()`);
    check(
      "compare: a region named by its title; both buttons control it; opened from the link, announced, focus stays put; the recap stays closed",
      cmpOpened.role === "region" && cmpOpened.labelledby === "demo-compare-title" && cmpOpened.titleId === "demo-compare-title" && cmpOpened.expanded.every((e) => e === "demo-compare:true") && cmpOpened.recapHidden && cmpOpened.focus === "BODY" && cmpOpened.liveText === CMP_LIVE,
      { expanded: cmpOpened.expanded, focus: cmpOpened.focus, liveText: cmpOpened.liveText, recapHidden: cmpOpened.recapHidden },
    );
    check(
      "compare: the compare_sessions report is on the page (A, B, Differences, Overlaps)",
      cmpOpened.text.startsWith("Comparing A and B in opencode.") && cmpOpened.text.includes("Differences") && cmpOpened.text.includes("Overlaps"),
      `${cmpOpened.text.length} characters`,
    );
    const cmpHeadings = await compareTab.evaluate(HEADINGS);
    const cmpLevels = cmpHeadings.filter((h) => h.inCompare).map((h) => h.level);
    check("headings (compare): h1, then the comparison's h2 only (no skipped level)", cmpHeadings[0]?.level === 1 && headingsInOrder(cmpHeadings.map((h) => h.level)) && JSON.stringify(cmpLevels) === JSON.stringify([2]), cmpHeadings);
    await axe(compareTab, "light map view with the comparison open");
    const lighterCompare = await compareTab.evaluate(`(() => { const cs = getComputedStyle(document.getElementById("demo-compare-text")); return { color: cs.color, bg: cs.backgroundColor }; })()`);
    check(
      "contrast (light, compare): the report text keeps 4.5:1",
      contrast(parseColor(lighterCompare.color), parseColor(lighterCompare.bg)) >= 4.5,
      `${Math.round(contrast(parseColor(lighterCompare.color), parseColor(lighterCompare.bg)) * 100) / 100}:1`,
    );
    // Escape from outside closes it, leaves focus where it is and says it closed.
    await compareTab.evaluate(`document.getElementById("search").focus()`);
    await press(compareTab, ESC.key, ESC.code, ESC.vk);
    const cmpEscOutside = await compareTab.until(
      `(() => { const panel = document.getElementById("demo-compare"); if (!panel.hidden) return null; return { hidden: panel.hidden, focus: document.activeElement?.id, live: document.getElementById("demo-live").textContent, expanded: [document.getElementById("demo-compare-open").getAttribute("aria-expanded"), document.getElementById("demo-intro-compare").getAttribute("aria-expanded")] }; })()`,
      "Escape to close the comparison from the search box",
    );
    check(
      "Escape: closes the comparison with focus outside it, leaves focus in the search box and says it closed",
      cmpEscOutside.hidden && cmpEscOutside.focus === "search" && cmpEscOutside.live === "Comparison closed." && cmpEscOutside.expanded.every((e) => e === "false"),
      cmpEscOutside,
    );
    // Opened from the intro button: focus on its title; Escape returns focus to that button.
    await compareTab.evaluate(`document.getElementById("demo-intro-compare").focus()`);
    await press(compareTab, "Enter", "Enter", 13);
    await compareTab.until(`document.getElementById("demo-compare").hidden === false && document.activeElement?.id === "demo-compare-title"`, "the comparison opened from the intro button");
    await press(compareTab, ESC.key, ESC.code, ESC.vk);
    const cmpEscInside = await compareTab.evaluate(`({ hidden: document.getElementById("demo-compare").hidden, focus: document.activeElement?.id, expanded: document.getElementById("demo-intro-compare").getAttribute("aria-expanded") })`);
    check("Escape: inside the comparison it closes and returns focus to the intro button that opened it", cmpEscInside.hidden && cmpEscInside.focus === "demo-intro-compare" && cmpEscInside.expanded === "false", cmpEscInside);
    // Opened from the replay box: tab order close button → link, each with a ring; the close button returns focus to its button.
    await compareTab.evaluate(`document.getElementById("demo-compare-open").focus(); document.getElementById("demo-compare-open").click()`);
    await compareTab.until(`document.getElementById("demo-compare").hidden === false && document.activeElement?.id === "demo-compare-title"`, "the comparison opened from the box");
    await press(compareTab, TAB.key, TAB.code, TAB.vk);
    const cmpStop1 = await compareTab.evaluate(`(() => { const a = document.activeElement; const cs = getComputedStyle(a); return { id: a.id, inCompare: !!a.closest("#demo-compare"), fv: a.matches(":focus-visible"), outline: cs.outlineStyle + " " + cs.outlineWidth }; })()`);
    await press(compareTab, TAB.key, TAB.code, TAB.vk);
    const cmpStop2 = await compareTab.evaluate(`(() => { const a = document.activeElement; const cs = getComputedStyle(a); return { tag: a.tagName, text: (a.textContent || "").trim().slice(0, 30), inCompare: !!a.closest("#demo-compare"), fv: a.matches(":focus-visible"), outline: cs.outlineStyle + " " + cs.outlineWidth }; })()`);
    check(
      "tab order with the comparison open: its close button then its link, each with a 2 px focus ring",
      cmpStop1.id === "demo-compare-close" && cmpStop1.inCompare && cmpStop1.fv && /solid 2px/.test(cmpStop1.outline) && cmpStop2.tag === "A" && cmpStop2.inCompare && cmpStop2.fv && /solid 2px/.test(cmpStop2.outline),
      { cmpStop1, cmpStop2 },
    );
    await compareTab.evaluate(`document.getElementById("demo-compare-close").click()`);
    const cmpClosedByButton = await compareTab.evaluate(`({ hidden: document.getElementById("demo-compare").hidden, focus: document.activeElement?.id })`);
    check("compare: its close button returns focus to the button that opened it", cmpClosedByButton.hidden && cmpClosedByButton.focus === "demo-compare-open", cmpClosedByButton);
    // One panel at a time: the recap button swaps the comparison out.
    await compareTab.evaluate(`document.getElementById("demo-compare-open").click()`);
    await compareTab.until(`document.getElementById("demo-compare").hidden === false`, "the comparison reopened");
    await compareTab.evaluate(`document.getElementById("demo-recap-open").click()`);
    const swapped = await compareTab.until(
      `(() => { const r = document.getElementById("demo-recap"), c = document.getElementById("demo-compare"); return !r.hidden && c.hidden ? { recap: !r.hidden, compareHidden: c.hidden, focus: document.activeElement?.id, recapExpanded: document.getElementById("demo-recap-open").getAttribute("aria-expanded"), compareExpanded: document.getElementById("demo-compare-open").getAttribute("aria-expanded"), compareControls: document.getElementById("demo-intro-compare").getAttribute("aria-expanded") } : null; })()`,
      "the recap button to swap the comparison out",
    );
    check(
      "panels: the recap button swaps the comparison out (one at a time; every aria-expanded follows)",
      swapped.recap && swapped.compareHidden && swapped.focus === "demo-recap-title" && swapped.recapExpanded === "true" && swapped.compareExpanded === "false" && swapped.compareControls === "false",
      swapped,
    );
    // A view dialog on top of the comparison closes first, then the comparison.
    await compareTab.evaluate(`document.getElementById("demo-compare-open").click()`);
    await compareTab.until(`document.getElementById("demo-compare").hidden === false`, "the comparison opened over the recap");
    await compareTab.evaluate(`document.getElementById("settings").click()`);
    await compareTab.until(`document.getElementById("settings-popover").hidden === false`, "the settings dialog over the comparison");
    await press(compareTab, ESC.key, ESC.code, ESC.vk);
    const cmpOver1 = await compareTab.evaluate(`({ popoverHidden: document.getElementById("settings-popover").hidden, compareHidden: document.getElementById("demo-compare").hidden, focus: document.activeElement?.id })`);
    await press(compareTab, ESC.key, ESC.code, ESC.vk);
    const cmpOver2 = await compareTab.evaluate(`({ popoverHidden: document.getElementById("settings-popover").hidden, compareHidden: document.getElementById("demo-compare").hidden, focus: document.activeElement?.id, live: document.getElementById("demo-live").textContent })`);
    check(
      "Escape: the settings dialog closes before the comparison; the next Escape closes the comparison",
      cmpOver1.popoverHidden && !cmpOver1.compareHidden && cmpOver1.focus === "settings" && cmpOver2.popoverHidden && cmpOver2.compareHidden && cmpOver2.focus === "settings" && cmpOver2.live === "Comparison closed.",
      { cmpOver1, cmpOver2 },
    );
  } finally {
    problems.push(...compareTab.problems.map((p) => `[compare-light] ${p}`));
    await clearStorage(compareTab);
    await compareTab.close();
  }

  // Compare in dark: axe and the report's contrast.
  const darkCompare = await openTab(`${url}?theme=dark&compare=open&replay=off`);
  try {
    await darkCompare.until(`${READY} && document.getElementById("demo-compare").hidden === false`, "the dark comparison");
    await axe(darkCompare, "dark map view with the comparison open");
    const darkCmp = await darkCompare.evaluate(`(() => { const cs = getComputedStyle(document.getElementById("demo-compare-text")); return { theme: document.documentElement.dataset.theme, color: cs.color, bg: cs.backgroundColor }; })()`);
    check(
      "contrast (dark, compare): the report text keeps 4.5:1",
      darkCmp.theme === "dark" && contrast(parseColor(darkCmp.color), parseColor(darkCmp.bg)) >= 4.5,
      `${Math.round(contrast(parseColor(darkCmp.color), parseColor(darkCmp.bg)) * 100) / 100}:1`,
    );
  } finally {
    problems.push(...darkCompare.problems.map((p) => `[compare-dark] ${p}`));
    await clearStorage(darkCompare);
    await darkCompare.close();
  }

  // Compare on a phone: no horizontal overflow, the close button is 44 px, axe clean.
  const phoneCompare = await openTab(`${url}?theme=light&compare=open&replay=off`, { width: 390, height: 844, mobile: true });
  try {
    await phoneCompare.until(`${READY} && document.getElementById("demo-compare").hidden === false`, "the phone comparison");
    const cmpFit = await phoneCompare.evaluate(`(() => {
      const close = document.getElementById("demo-compare-close").getBoundingClientRect();
      const heading = document.getElementById("demo-compare-title").getBoundingClientRect();
      const pre = document.getElementById("demo-compare-text");
      return { doc: document.documentElement.scrollWidth - innerWidth, close: Math.round(close.width) + "x" + Math.round(close.height), headingRight: Math.round(heading.right), width: innerWidth, preRight: Math.round(pre.getBoundingClientRect().right), preOverflow: pre.scrollWidth - pre.clientWidth };
    })()`);
    check(
      "phone (compare): no horizontal overflow (page or report text), the close button is 44 px",
      cmpFit.doc <= 0 && cmpFit.close === "44x44" && cmpFit.headingRight <= cmpFit.width && cmpFit.preRight <= cmpFit.width && cmpFit.preOverflow <= 0,
      cmpFit,
    );
    await axe(phoneCompare, "phone light with the comparison open");
  } finally {
    problems.push(...phoneCompare.problems.map((p) => `[compare-phone] ${p}`));
    await clearStorage(phoneCompare);
    await phoneCompare.close();
  }

  // ==== G. The moments stepper: ?moment=, keyboard, announcements, ends, Play/Pause, rings, contrast ====
  const STEP_LIVE_9 = "Paused at moment 9 of 12, 0:12.3: Bash bun test test/session → 1 failing.";
  const stepTab = await openTab(`${url}?theme=light&moment=9&recap=off`);
  try {
    await stepTab.until(`${READY} && window.__atlasDemo?.paused === true && window.__atlasDemo?.moment === 9`, "the stepper opened paused at moment 9");
    const stepInfo = await stepTab.evaluate(`(() => {
      const group = document.getElementById("demo-steps");
      const label = document.getElementById("demo-step-label");
      const live = document.getElementById("demo-live");
      return {
        role: group.getAttribute("role"), name: group.getAttribute("aria-label"), inPill: !!group.closest("#demo-pill"),
        labelLive: label.getAttribute("aria-live"), label: label.textContent,
        liveText: live.textContent, liveRole: live.getAttribute("role"), liveAria: live.getAttribute("aria-live"),
        btns: [...group.querySelectorAll("button")].map((b) => ({ id: b.id, type: b.type, label: b.getAttribute("aria-label"), text: b.textContent, disabled: b.getAttribute("aria-disabled") })),
        recapHidden: document.getElementById("demo-recap").hidden,
        focus: document.activeElement?.id || document.activeElement?.tagName,
      };
    })()`);
    check(
      "stepper: a named group in the replay box, three labelled buttons; the label is quiet and the live region says where it is paused",
      stepInfo.role === "group" && stepInfo.name === "Step through the session" && stepInfo.inPill && stepInfo.labelLive === "off" &&
        stepInfo.label === "Moment 9 of 12 · 0:12.3 · Bash bun test test/session → 1 failing" &&
        stepInfo.btns.length === 3 && stepInfo.btns.every((b) => b.type === "button" && b.label) &&
        stepInfo.btns[0].id === "demo-step-prev" && stepInfo.btns[1].id === "demo-step-play" && stepInfo.btns[2].id === "demo-step-next" &&
        stepInfo.btns[1].label === "Play the replay" && stepInfo.btns[1].text === "Play" && stepInfo.btns[0].disabled === "false" && stepInfo.btns[2].disabled === "false" &&
        stepInfo.liveRole === "status" && stepInfo.liveAria === "polite" && stepInfo.liveText === STEP_LIVE_9 && stepInfo.recapHidden,
      { role: stepInfo.role, name: stepInfo.name, btns: stepInfo.btns.map((b) => `${b.id}:${b.label}`), liveText: stepInfo.liveText },
    );
    await axe(stepTab, "light map view with the stepper paused at a moment");
    // Real arrow keys from the focused Next button: ArrowRight steps forward, ArrowLeft back; focus stays.
    await stepTab.evaluate(`document.getElementById("demo-step-next").focus()`);
    await press(stepTab, "ArrowRight", "ArrowRight", 39);
    const step10 = await stepTab.until(`(() => { if (window.__atlasDemo.moment !== 10) return null; return { label: document.getElementById("demo-step-label").textContent, live: document.getElementById("demo-live").textContent, focus: document.activeElement?.id }; })()`, "ArrowRight to step to moment 10");
    check(
      "stepper: ArrowRight steps to the next moment, focus stays on the button and the live region announces it",
      step10.label === "Moment 10 of 12 · 0:13.8 · Edit src/session/compaction.ts" && step10.live === "Paused at moment 10 of 12, 0:13.8: Edit src/session/compaction.ts." && step10.focus === "demo-step-next",
      step10,
    );
    await press(stepTab, "ArrowLeft", "ArrowLeft", 37);
    const step9 = await stepTab.until(`(() => { if (window.__atlasDemo.moment !== 9) return null; return { label: document.getElementById("demo-step-label").textContent, focus: document.activeElement?.id }; })()`, "ArrowLeft to step back to moment 9");
    check("stepper: ArrowLeft steps back, focus stays on the button", step9.label === "Moment 9 of 12 · 0:12.3 · Bash bun test test/session → 1 failing" && step9.focus === "demo-step-next", step9);
    // Space on the focused Next button steps forward too (the button's own activation, as Enter).
    await press(stepTab, " ", "Space", 32);
    const spaceStep = await stepTab.until(`(() => { if (window.__atlasDemo.moment !== 10) return null; return { label: document.getElementById("demo-step-label").textContent, live: document.getElementById("demo-live").textContent, focus: document.activeElement?.id }; })()`, "Space on Next to step to moment 10");
    check(
      "stepper: Space on the focused Next button steps forward, focus stays and the live region announces it",
      spaceStep.label === "Moment 10 of 12 · 0:13.8 · Edit src/session/compaction.ts" && spaceStep.live === "Paused at moment 10 of 12, 0:13.8: Edit src/session/compaction.ts." && spaceStep.focus === "demo-step-next",
      spaceStep,
    );
    // The ends: End goes to the last moment, where Next says disabled (still focusable) and does nothing;
    // Home goes to the first, where Prev says disabled and does nothing.
    await press(stepTab, "End", "End", 35);
    const atEnd = await stepTab.until(`(() => { if (window.__atlasDemo.moment !== 12) return null; return { label: document.getElementById("demo-step-label").textContent, next: document.getElementById("demo-step-next").getAttribute("aria-disabled"), prev: document.getElementById("demo-step-prev").getAttribute("aria-disabled"), live: document.getElementById("demo-live").textContent }; })()`, "End to reach the last moment");
    await press(stepTab, "ArrowRight", "ArrowRight", 39);
    // Next stays reachable by Tab at the last moment: aria-disabled (not disabled), focusable; Space does nothing.
    await stepTab.evaluate(`document.getElementById("demo-step-play").focus()`);
    await press(stepTab, TAB.key, TAB.code, TAB.vk);
    const tabEnd = await stepTab.evaluate(`(() => { const a = document.activeElement; return { id: a?.id, ariaDisabled: a?.getAttribute("aria-disabled"), disabled: a?.disabled }; })()`);
    check("stepper: at the last moment Tab still lands on Next (aria-disabled, not disabled)", tabEnd.id === "demo-step-next" && tabEnd.ariaDisabled === "true" && tabEnd.disabled === false, tabEnd);
    await press(stepTab, " ", "Space", 32);
    const spaceEnd = await stepTab.evaluate(`({ moment: window.__atlasDemo.moment, live: document.getElementById("demo-live").textContent, focus: document.activeElement?.id })`);
    check("stepper: Space on the disabled Next at the last moment changes nothing", spaceEnd.moment === 12 && spaceEnd.live === atEnd.live && spaceEnd.focus === "demo-step-next", spaceEnd);
    await stepTab.evaluate(`document.getElementById("demo-step-next").focus()`);
    await press(stepTab, "Enter", "Enter", 13);
    const stillEnd = await stepTab.evaluate(`({ moment: window.__atlasDemo.moment, live: document.getElementById("demo-live").textContent, focus: document.activeElement?.id })`);
    check(
      "stepper: the last moment stops — Next says disabled (still focusable), ArrowRight and Enter on it change nothing",
      atEnd.next === "true" && atEnd.prev === "false" && atEnd.label.startsWith("Moment 12 of 12 · 0:16.8 · Done: 3 files edited, tests pass.") && stillEnd.moment === 12 && stillEnd.live === atEnd.live && stillEnd.focus === "demo-step-next",
      { atEnd, stillEnd },
    );
    await press(stepTab, "Home", "Home", 36);
    const atHome = await stepTab.until(`(() => { if (window.__atlasDemo.moment !== 1) return null; return { label: document.getElementById("demo-step-label").textContent, prev: document.getElementById("demo-step-prev").getAttribute("aria-disabled"), next: document.getElementById("demo-step-next").getAttribute("aria-disabled") }; })()`, "Home to reach the first moment");
    await stepTab.evaluate(`document.getElementById("demo-step-prev").focus()`);
    await press(stepTab, "Enter", "Enter", 13);
    const stillHome = await stepTab.evaluate(`({ moment: window.__atlasDemo.moment, live: document.getElementById("demo-live").textContent, focus: document.activeElement?.id })`);
    check(
      "stepper: Home goes to the first moment; Prev says disabled there and Enter on it changes nothing",
      atHome.prev === "true" && atHome.next === "false" && atHome.label === "Moment 1 of 12 · 0:00.3 · Read src/session/prompt.ts" && stillHome.moment === 1 && stillHome.focus === "demo-step-prev" && stillHome.live === "Paused at moment 1 of 12, 0:00.3: Read src/session/prompt.ts.",
      { atHome, stillHome },
    );
    // Play resumes the replay from the paused moment (button says Pause, the live region says resumed); Pause pauses again.
    await stepTab.evaluate(`document.getElementById("demo-step-play").focus()`);
    await press(stepTab, "Enter", "Enter", 13);
    const played = await stepTab.until(`(() => { if (window.__atlasDemo.paused !== false) return null; return { live: document.getElementById("demo-live").textContent, play: document.getElementById("demo-step-play").textContent, label: document.getElementById("demo-step-play").getAttribute("aria-label"), focus: document.activeElement?.id }; })()`, "Enter on Play to resume the replay");
    check("stepper: Enter on Play resumes the replay from the paused moment and says so", played.live === "Replay resumed." && played.play === "Pause" && played.label === "Pause the replay" && played.focus === "demo-step-play", played);
    await press(stepTab, "Enter", "Enter", 13);
    const pausedAgain = await stepTab.until(`(() => { if (window.__atlasDemo.paused !== true) return null; return { play: document.getElementById("demo-step-play").textContent, label: document.getElementById("demo-step-play").getAttribute("aria-label"), live: document.getElementById("demo-live").textContent, moment: window.__atlasDemo.moment, focus: document.activeElement?.id }; })()`, "Enter on Pause to pause the replay again");
    check(
      "stepper: Enter on Pause pauses at the moment showing and announces it",
      pausedAgain.play === "Play" && pausedAgain.label === "Play the replay" && pausedAgain.focus === "demo-step-play" && /^Paused at moment \d+ of 12, /.test(pausedAgain.live) && pausedAgain.moment >= 1,
      pausedAgain,
    );
    // Tab order: from Compare, the box's close button, then the three stepper buttons, each with the 2 px focus ring.
    await stepTab.evaluate(`document.getElementById("demo-compare-open").focus()`);
    const rings = [];
    for (let i = 0; i < 4; i++) {
      await press(stepTab, TAB.key, TAB.code, TAB.vk);
      rings.push(await stepTab.evaluate(`(() => { const a = document.activeElement; const cs = getComputedStyle(a); return { id: a.id, fv: a.matches(":focus-visible"), outline: cs.outlineStyle + " " + cs.outlineWidth }; })()`));
    }
    check(
      "tab order: Compare → close → Prev → Pause/Play → Next, each with a 2 px focus ring",
      rings.map((r) => r.id).join(",") === "demo-close,demo-step-prev,demo-step-play,demo-step-next" && rings.every((r) => r.fv && /solid 2px/.test(r.outline)),
      rings,
    );
    // The stepper's text on the replay box keeps 4.5:1 (label, a step button, the disabled button).
    const stepColors = await stepTab.evaluate(`(() => {
      const cs = (id) => getComputedStyle(document.getElementById(id)).color;
      return { bg: getComputedStyle(document.getElementById("demo-pill")).backgroundColor, label: cs("demo-step-label"), btn: cs("demo-step-next"), off: cs("demo-step-prev") };
    })()`);
    const stepRatios = Object.fromEntries(["label", "btn", "off"].map((k) => [k, Math.round(contrast(parseColor(stepColors[k]), parseColor(stepColors.bg)) * 100) / 100]));
    check("contrast (light, stepper): label and buttons keep 4.5:1 on the replay box", Object.values(stepRatios).every((r) => r >= 4.5), stepRatios);
    const lightStepContrast = await stepperContrast(stepTab);
    check("contrast (light, stepper): the label and all three buttons (the disabled end included) keep 4.5:1", lightStepContrast.worst >= 4.5, lightStepContrast.ratios);
  } finally {
    problems.push(...stepTab.problems.map((p) => `[stepper-light] ${p}`));
    await clearStorage(stepTab);
    await stepTab.close();
  }

  // Stepper in dark: axe clean with it paused at a moment.
  const darkStep = await openTab(`${url}?theme=dark&moment=10&recap=off`);
  try {
    await darkStep.until(`${READY} && window.__atlasDemo?.paused === true && window.__atlasDemo?.moment === 10`, "the dark stepper");
    await axe(darkStep, "dark map view with the stepper paused at a moment");
    const darkStepInfo = await darkStep.evaluate(`({ theme: document.documentElement.dataset.theme, label: document.getElementById("demo-step-label").textContent, live: document.getElementById("demo-live").textContent })`);
    check(
      "dark: the stepper is paused at moment 10 and the live region says so",
      darkStepInfo.theme === "dark" && darkStepInfo.label === "Moment 10 of 12 · 0:13.8 · Edit src/session/compaction.ts" && darkStepInfo.live === "Paused at moment 10 of 12, 0:13.8: Edit src/session/compaction.ts.",
      darkStepInfo,
    );
    const darkStepContrast = await stepperContrast(darkStep);
    check("contrast (dark, stepper): the label and all three buttons (the disabled end included) keep 4.5:1", darkStepContrast.worst >= 4.5, darkStepContrast.ratios);
  } finally {
    problems.push(...darkStep.problems.map((p) => `[stepper-dark] ${p}`));
    await clearStorage(darkStep);
    await darkStep.close();
  }

  // Stepper on a phone: stays in the replay box, 44 px buttons, its label wraps under them, no overflow, axe clean.
  const phoneStepTab = await openTab(`${url}?theme=light&moment=6&recap=off`, { width: 390, height: 844, mobile: true });
  try {
    await phoneStepTab.until(`${READY} && window.__atlasDemo?.paused === true && window.__atlasDemo?.moment === 6 && document.getElementById("demo-steps")?.hidden === false`, "the phone stepper");
    const phoneStepFit = await phoneStepTab.evaluate(`(() => {
      const pill = document.getElementById("demo-pill").getBoundingClientRect();
      const label = document.getElementById("demo-step-label");
      const lr = label.getBoundingClientRect();
      const btns = [...document.querySelectorAll("#demo-steps button")].map((b) => { const r = b.getBoundingClientRect(); return { id: b.id, w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom) }; });
      return {
        doc: document.documentElement.scrollWidth - innerWidth, width: innerWidth, pillLeft: Math.round(pill.left), pillRight: Math.round(pill.right), pillBottom: Math.round(pill.bottom),
        labelRight: Math.round(lr.right), labelBottom: Math.round(lr.bottom), labelTop: Math.round(lr.top), label: label.textContent,
        btns, wraps: btns.every((b) => b.bottom <= Math.round(lr.top) + 2), pillHidden: document.getElementById("demo-pill").hidden,
      };
    })()`);
    check(
      "phone (stepper): in the replay box, three 44 px buttons, the label on its own line, no horizontal overflow",
      phoneStepFit.doc <= 0 && phoneStepFit.pillHidden === false && phoneStepFit.pillLeft >= 0 && phoneStepFit.pillRight <= phoneStepFit.width && phoneStepFit.btns.length === 3 && phoneStepFit.btns.every((b) => b.w >= 44 && b.h >= 44) && phoneStepFit.wraps && phoneStepFit.labelRight <= phoneStepFit.pillRight && phoneStepFit.labelBottom <= phoneStepFit.pillBottom + 1 && phoneStepFit.label === "Moment 6 of 12 · 0:07.8 · Edit src/session/message-v2.ts",
      phoneStepFit,
    );
    const phoneStepContrast = await stepperContrast(phoneStepTab);
    check("contrast (phone, light, stepper): the label and buttons keep 4.5:1 on the replay box", phoneStepContrast.worst >= 4.5, phoneStepContrast.ratios);
    await axe(phoneStepTab, "phone light with the stepper paused at a moment");
  } finally {
    problems.push(...phoneStepTab.problems.map((p) => `[stepper-phone] ${p}`));
    await clearStorage(phoneStepTab);
    await phoneStepTab.close();
  }

  // Stepper on a phone in dark: the same layout and 4.5:1 contrast in the dark theme, axe clean.
  const darkPhoneStep = await openTab(`${url}?theme=dark&moment=11&recap=off`, { width: 390, height: 844, mobile: true });
  try {
    await darkPhoneStep.until(`${READY} && document.documentElement.dataset.theme === "dark" && window.__atlasDemo?.paused === true && window.__atlasDemo?.moment === 11 && document.getElementById("demo-steps")?.hidden === false`, "the dark phone stepper");
    const darkPhoneFit = await darkPhoneStep.evaluate(`(() => {
      const pill = document.getElementById("demo-pill").getBoundingClientRect();
      const label = document.getElementById("demo-step-label");
      const lr = label.getBoundingClientRect();
      const btns = [...document.querySelectorAll("#demo-steps button")].map((b) => { const r = b.getBoundingClientRect(); return { id: b.id, w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom) }; });
      return {
        doc: document.documentElement.scrollWidth - innerWidth, width: innerWidth, pillLeft: Math.round(pill.left), pillRight: Math.round(pill.right), pillBottom: Math.round(pill.bottom),
        labelRight: Math.round(lr.right), labelBottom: Math.round(lr.bottom), labelTop: Math.round(lr.top), label: label.textContent,
        btns, wraps: btns.every((b) => b.bottom <= Math.round(lr.top) + 2), pillHidden: document.getElementById("demo-pill").hidden,
      };
    })()`);
    check(
      "phone (stepper, dark): in the replay box, three 44 px buttons, the label on its own line, no horizontal overflow",
      darkPhoneFit.doc <= 0 && darkPhoneFit.pillHidden === false && darkPhoneFit.pillLeft >= 0 && darkPhoneFit.pillRight <= darkPhoneFit.width && darkPhoneFit.btns.length === 3 && darkPhoneFit.btns.every((b) => b.w >= 44 && b.h >= 44) && darkPhoneFit.wraps && darkPhoneFit.labelRight <= darkPhoneFit.pillRight && darkPhoneFit.labelBottom <= darkPhoneFit.pillBottom + 1 && darkPhoneFit.label === "Moment 11 of 12 · 0:15.3 · Bash bun test test/session → all passing",
      darkPhoneFit,
    );
    const darkPhoneContrast = await stepperContrast(darkPhoneStep);
    check("contrast (phone, dark, stepper): the label and buttons keep 4.5:1 on the replay box", darkPhoneContrast.worst >= 4.5, darkPhoneContrast.ratios);
    await axe(darkPhoneStep, "phone dark with the stepper paused at a moment");
  } finally {
    problems.push(...darkPhoneStep.problems.map((p) => `[stepper-dark-phone] ${p}`));
    await clearStorage(darkPhoneStep);
    await darkPhoneStep.close();
  }

  // The ?moment= deep link: the last moment opens paused with Next disabled (still focusable); an
  // out-of-range or malformed value is ignored, the replay plays and the stepper stays.
  const linkStepTab = await openTab(`${url}?theme=light&moment=12&recap=off`);
  try {
    await linkStepTab.until(`${READY} && window.__atlasDemo?.paused === true && window.__atlasDemo?.moment === 12 && document.getElementById("demo-step-next")?.getAttribute("aria-disabled") === "true"`, "the link to the last moment");
    const link12 = await linkStepTab.evaluate(`({ label: document.getElementById("demo-step-label").textContent, live: document.getElementById("demo-live").textContent, prev: document.getElementById("demo-step-prev").getAttribute("aria-disabled") })`);
    await linkStepTab.evaluate(`document.getElementById("demo-step-play").focus()`);
    await press(linkStepTab, TAB.key, TAB.code, TAB.vk);
    const link12Tab = await linkStepTab.evaluate(`({ id: document.activeElement?.id, off: document.activeElement?.getAttribute("aria-disabled") })`);
    check(
      "?moment=12 opens paused at the last moment, announced, with Next disabled and still reached by Tab",
      link12.label.startsWith("Moment 12 of 12 · 0:16.8 · Done: 3 files edited, tests pass.") &&
        link12.live === "Paused at moment 12 of 12, 0:16.8: Done: 3 files edited, tests pass. The replay restarts in a moment." &&
        link12.prev === "false" && link12Tab.id === "demo-step-next" && link12Tab.off === "true",
      { link12, link12Tab },
    );
  } finally {
    problems.push(...linkStepTab.problems.map((p) => `[stepper-link-12] ${p}`));
    await clearStorage(linkStepTab);
    await linkStepTab.close();
  }
  for (const bad of ["99", "0", "abc"]) {
    const badTab = await openTab(`${url}?theme=light&moment=${bad}&recap=off`);
    try {
      await badTab.until(`${READY} && window.__atlasDemo && window.__atlasDemo.paused === false && document.getElementById("demo-steps")?.hidden === false && /^Moment \\d+ of 12 · /.test(document.getElementById("demo-step-label")?.textContent ?? "")`, `?moment=${bad} to be ignored`);
      const badState = await badTab.evaluate(`({ label: document.getElementById("demo-step-label").textContent, live: document.getElementById("demo-live").textContent, prev: document.getElementById("demo-step-prev").getAttribute("aria-disabled"), next: document.getElementById("demo-step-next").getAttribute("aria-disabled") })`);
      check(`?moment=${bad} is ignored: the replay plays, the stepper stays and nothing says paused`, !/^Paused at/.test(badState.live) && badState.prev === "false" && badState.next === "false" && /^Moment \d+ of 12 · /.test(badState.label), badState);
    } finally {
      problems.push(...badTab.problems.map((p) => `[stepper-link-${bad}] ${p}`));
      await clearStorage(badTab);
      await badTab.close();
    }
  }

  check("no console errors or exceptions in any tab", problems.length === 0, problems.slice(0, 5));
} catch (error) {
  check("the run completed", false, error instanceof Error ? error.message : String(error));
} finally {
  await cleanup();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
