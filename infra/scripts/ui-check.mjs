/**
 * Drives the map in headless Chrome over the DevTools protocol: hovers, clicks, filters, zooms,
 * and walks the detail panel. Run against a live companion page:
 *
 *   node scripts/ui-check.mjs "http://127.0.0.1:4319/?t=..."
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Node 20 ships WebSocket behind --experimental-websocket. Re-exec once under that flag so the
// documented `node infra/scripts/ui-check.mjs ...` invocation works as-is.
if (typeof WebSocket === "undefined") {
  if (process.env.VIBE_UI_WS_REEXEC === "1") {
    console.error("FATAL  this Node has no global WebSocket, even with --experimental-websocket.");
    process.exit(2);
  }
  const result = spawnSync(
    process.execPath,
    ["--experimental-websocket", fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: "inherit", env: { ...process.env, VIBE_UI_WS_REEXEC: "1" } },
  );
  process.exit(result.status ?? 1);
}

const url = process.argv[2];
const cdpPort = process.argv[3] ?? "9333";
if (!url) {
  console.error("usage: node scripts/ui-check.mjs <companion-url> [cdp-port]");
  process.exit(2);
}

// Open the target at the real URL. An about:blank target can inherit a stale URL from the
// previous run's session restore, and its old token is then rejected.
const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json();
const socket = new WebSocket(targets.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();
const problems = [];
const logs = [];

function send(method, params = {}) {
  const id = ++nextId;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
}

socket.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(`${message.error.message}`));
    else resolve(message.result);
    return;
  }
  if (message.method === "Runtime.exceptionThrown") {
    problems.push(`exception: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`);
  }
  if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
    problems.push(`console.error: ${message.params.args.map((a) => a.value ?? a.description).join(" ")}`);
  }
  if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
    problems.push(`log error: ${message.params.entry.text}`);
  }
};

await new Promise((resolve) => (socket.onopen = resolve));
await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

/** Runs an expression in the page and returns its JSON value. */
async function evaluate(expression) {
  const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `expression` is truthy, or fails after `timeout` ms. */
async function until(expression, what, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Mouse events at viewport coordinates. */
async function mouse(type, x, y, extra = {}) {
  await send("Input.dispatchMouseEvent", { type, x, y, button: "none", ...extra });
}

async function click(x, y) {
  await mouse("mousePressed", x, y, { button: "left", clickCount: 1 });
  await mouse("mouseReleased", x, y, { button: "left", clickCount: 1 });
}

async function key(keyName, code, text) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: keyName, code, text });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: keyName, code });
}

const steps = [];
const check = (name, ok, detail = "") => {
  steps.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

try {
  await until("document.getElementById('message').hidden === true && !!document.getElementById('stats').textContent", "the map to load");
  const stats = await evaluate("document.getElementById('stats').textContent");
  const crumbs = await evaluate("document.getElementById('crumbs').textContent");
  check("map loads with stats", /files/.test(stats), `${crumbs} | ${stats}`);
  check("legend rendered", (await evaluate("document.querySelectorAll('#legend .item, #legend .chip').length")) > 0);
  check("save button available", (await evaluate("!document.getElementById('save').hidden")) === true);

  // A live `open` shows a first-run note until something changes. The checks below click at
  // fixed points of the map, so dismiss it (that is also how a user gets rid of it early).
  await until("document.getElementById('live-status').dataset.health === 'live'", "the first poll");
  const hint = await evaluate("document.getElementById('notice').hidden ? '' : document.querySelector('#notice .notice-text').textContent");
  if (hint.includes("will light up here")) {
    await evaluate("document.querySelector('#notice .notice-close').click()");
    await until("document.getElementById('notice').hidden === true", "the note bar to close");
    check("the first-run live note can be dismissed", true, hint);
  }

  // Hover a large tile. Try a few points: a fixed point can land in the 2px gutter between tiles.
  let tip = "";
  for (const [x, y] of [[900, 200], [880, 230], [820, 260], [700, 300], [500, 200]]) {
    await mouse("mouseMoved", x, y);
    const shown = await (async () => {
      for (let i = 0; i < 20; i++) {
        if (await evaluate("document.getElementById('tooltip').hidden === false")) return true;
        await sleep(50);
      }
      return false;
    })();
    if (shown) {
      tip = await evaluate("document.getElementById('tooltip').innerText");
      break;
    }
  }
  check("hover shows a tooltip", tip.length > 0, tip.split("\n").slice(0, 2).join(" | "));

  // Click it: the detail panel opens with facts and a preview.
  await click(900, 200);
  await until("document.getElementById('panel').hidden === false", "the detail panel");
  await until("!document.getElementById('panel-preview').textContent.startsWith('Loading')", "the preview", 10000);
  const name = await evaluate("document.getElementById('panel-name').textContent");
  const facts = await evaluate("[...document.querySelectorAll('#panel-facts dd')].map(d => d.textContent).join(' / ')");
  const preview = await evaluate("document.getElementById('panel-preview').textContent.slice(0, 60)");
  check("click opens the panel", name.length > 0, `${name}: ${facts}`);
  check("preview has content", preview.trim().length > 0, JSON.stringify(preview.slice(0, 40)));

  // Esc closes the panel.
  await key("Escape", "Escape");
  await until("document.getElementById('panel').hidden === true", "the panel to close");
  check("Escape closes the panel", true);

  // The color switcher changes the pressed state.
  await evaluate("document.querySelector('[data-color=churn]').click()");
  const pressed = await evaluate("document.querySelector('[data-color=churn]').getAttribute('aria-pressed')");
  check("churn mode selected", pressed === "true");

  // Filter dims everything but matches. The needle comes from the hovered path, so any repo has hits.
  const needle = (tip.split("\n")[0] ?? "").split("/").pop()?.slice(0, 4).toLowerCase() || "src";
  await evaluate(`const s = document.getElementById('search'); s.value = ${JSON.stringify(needle)}; s.dispatchEvent(new Event('input'))`);
  await until("document.getElementById('stats').textContent.includes('match')", "the filter count");
  const filtered = await evaluate("document.getElementById('stats').textContent");
  check("filter reports matches", /match(?:es)?/.test(filtered) && !filtered.startsWith("0 "), filtered.split(" · ")[0]);
  await key("Escape", "Escape");
  await until("!document.getElementById('stats').textContent.includes('match')", "the filter to clear");
  check("Escape clears the filter", true);

  // Back to language mode, where the legend lists languages, and click one to filter.
  await evaluate("document.querySelector('[data-color=language]').click()");
  await until("document.querySelectorAll('#legend .item.is-action').length > 0", "language chips");
  const before = await evaluate("document.getElementById('stats').textContent");
  await evaluate("document.querySelector('#legend .item.is-action').click()");
  await until("document.getElementById('stats').textContent.includes('match')", "the legend filter");
  const legendStats = await evaluate("document.getElementById('stats').textContent");
  check("legend filters by language", /match(?:es)?/.test(legendStats), legendStats.split(" · ")[0]);
  await evaluate("document.querySelector('#legend .item.is-action').click()");
  await sleep(200);
  check("legend filter toggles off", (await evaluate("document.getElementById('stats').textContent")) === before);

  // Click a directory label to zoom, then use the breadcrumb to go back.
  const header = await evaluate(`(() => {
    const el = document.getElementById('crumbs');
    return el.textContent;
  })()`);
  await mouse("mouseMoved", 300, 62);
  await click(300, 62);
  await sleep(300);
  const crumbsAfter = await evaluate("document.getElementById('crumbs').textContent");
  check("directory label zooms in", crumbsAfter !== header, `${header} -> ${crumbsAfter}`);
  if (crumbsAfter !== header) {
    await evaluate("document.querySelector('#crumbs button').click()");
    await sleep(300);
    const back = await evaluate("document.getElementById('crumbs').textContent");
    check("breadcrumb returns to the root", back === header, back);
  }

  // Keyboard shortcut focuses the filter box.
  await evaluate("document.activeElement.blur()");
  await key("/", "Slash", "/");
  const focused = await evaluate("document.activeElement && document.activeElement.id");
  check("/ focuses the filter", focused === "search", focused);
} catch (error) {
  problems.push(`script: ${error.message}`);
} finally {
  if (problems.length) console.log(`PROBLEMS (${problems.length}):\n  ` + problems.join("\n  "));
  else console.log("No errors in console or logs.");
  const failures = steps.filter((step) => !step.ok).length;
  console.log(`${steps.length - failures}/${steps.length} checks passed.`);
  if (failures || problems.length) process.exitCode = 1;
  socket.close();
  // A tab left open keeps polling the companion (and holds a connection to it) after the run.
  await fetch(`http://127.0.0.1:${cdpPort}/json/close/${targets.id}`).catch(() => {});
}
