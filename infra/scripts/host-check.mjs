/**
 * Drives the minimal MCP Apps host (infra/host-check) in headless Chrome and asserts the
 * inline-in-chat path end to end. Complements the companion-page suites: this one goes through
 * a real AppBridge handshake, including hosts that strip `_meta` (`&strip_meta=1`).
 *
 *   node infra/scripts/host-check.mjs "http://127.0.0.1:4320/?server=...&strip_meta=1" 9333
 *   node infra/scripts/host-check.mjs "http://127.0.0.1:4320/?server=...&mode=parallel" 9333
 *
 * `mode=parallel` mounts two views, gives each its own tool-call id in
 * `McpUiHostContext.toolInfo.id`, runs two show_atlas calls with different presets at once and
 * delivers the results in reverse order. Each view's DOM is then read through its own CDP
 * CDP session to prove its hint (and only its hint) was applied. Chrome isolates sandboxed
 * iframes into their own processes, so the views are reached through `Target.setAutoAttach`.
 *
 * `mode=cadence` (server started with `--live`) leaves one view alone and times its highlight polls at the host's bridge: the
 * base 4 s gap, the eased 8 s gap after four quiet polls, a snap back to 4 s on pointer input
 * inside the iframe and on a pushed agent result, the chip staying Live while eased, and idle
 * polls answered "not modified" (with `since` sent back). It takes about 70 s.
 *
 * `mode=bridge` exercises every App method the view uses (the bundle declares the MCP client
 * side-effect free, so this is what proves no bridge call was dropped): it clicks Fullscreen and
 * Save, opens a file from the list and clicks an Ask action inside the iframe, and checks what
 * reached the host's bridge; then the host changes the theme, cancels a call and tears the view
 * down, and the view must react to each.
 *
 * The iframe is sandboxed without `allow-same-origin`, so it cannot be inspected directly;
 * evidence comes from `window.__atlas` (set by the host when the tool result is delivered) and the
 * host's console log, which records handshake steps and the view's size report.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Node 20 ships WebSocket behind --experimental-websocket. Re-exec once under that flag.
if (typeof WebSocket === "undefined") {
  if (process.env.VIBE_HOST_WS_REEXEC === "1") {
    console.error("FATAL  this Node has no global WebSocket, even with --experimental-websocket.");
    process.exit(2);
  }
  const result = spawnSync(
    process.execPath,
    ["--experimental-websocket", fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: "inherit", env: { ...process.env, VIBE_HOST_WS_REEXEC: "1" } },
  );
  process.exit(result.status ?? 1);
}

const url = process.argv[2];
const cdpPort = process.argv[3] ?? "9333";
if (!url) {
  console.error("usage: node infra/scripts/host-check.mjs <host-check-url> [cdp-port]");
  process.exit(2);
}

const target = await (
  await fetch(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })
).json();
const socket = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();
const consoleLines = [];
/** CDP sessions of the out-of-process view iframes by target (= frame) id, via Target.setAutoAttach. */
const frameSessions = new Map();
const problems = [];

function send(method, params = {}, sessionId) {
  const id = ++nextId;
  socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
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
  if (message.method === "Target.attachedToTarget" && message.params.targetInfo.type === "iframe") {
    frameSessions.set(message.params.targetInfo.targetId, message.params.sessionId);
  }
  if (message.method === "Runtime.consoleAPICalled") {
    const text = message.params.args.map((a) => a.value ?? a.description).join(" ");
    consoleLines.push(text);
    if (message.params.type === "error") problems.push(`console.error: ${text}`);
  }
  if (message.method === "Runtime.exceptionThrown") {
    problems.push(
      `exception: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`,
    );
  }
  if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
    const entry = message.params.entry;
    // The bare harness page has no favicon; that 404 says nothing about the view.
    if (entry.url?.endsWith("/favicon.ico") && entry.text.includes("404")) return;
    problems.push(`log error: ${entry.text}${entry.url ? ` (${entry.url})` : ""}`);
  }
};

await new Promise((resolve) => (socket.onopen = resolve));
await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function evaluate(expression, sessionId) {
  const { result, exceptionDetails } = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }, sessionId);
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

let checks = 0;
let failures = 0;
function check(ok, label, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

// The host logs each handshake step; give a cold server and a full bridge handshake time.
const deadline = Date.now() + 25_000;
let atlas = null;
while (Date.now() < deadline) {
  atlas = await evaluate("window.__atlas ?? null");
  if (atlas) break;
  await sleep(250);
}

const status = await evaluate("document.getElementById('status')?.textContent ?? ''");
const joined = consoleLines.join("\n");
check(Boolean(atlas), "host delivered a tool result", status || "(no status)");
check(atlas?.isError !== true, "the result is not an error", atlas ?? null);

if (atlas?.mode === "parallel") {
  await checkParallel(atlas);
} else if (atlas?.mode === "bridge") {
  check(joined.includes("view initialized"), "the view completed ui/initialize");
  await checkBridge();
} else if (atlas?.mode === "cadence") {
  check(joined.includes("view initialized"), "the view completed ui/initialize");
  await checkCadence(atlas);
} else {
  check(joined.includes("view initialized"), "the view completed ui/initialize");
  check(/size change \d+x\d+/.test(joined), "the view reported its size through the bridge");
  check(joined.includes("tool result delivered (ok)"), "the tool result reached the view");
}
check(problems.length === 0, "no console errors or exceptions", problems.slice(0, 3));

/** What each preset hint must produce in its own view (frontend/src/settings/schema.ts). */
function expectedFor(args) {
  if (args.view === "review") return { color: "churn", animate: true };
  if (args.view === "onboarding") return { color: "language", animate: false };
  return null;
}

/** The CDP session of the iframe matching `selector`: its frame id is its OOPIF target id. */
async function sessionForFrame(selector) {
  const { result } = await send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` });
  if (!result.objectId) return undefined;
  const { node } = await send("DOM.describeNode", { objectId: result.objectId });
  return node.frameId ? frameSessions.get(node.frameId) : undefined;
}

async function checkParallel(info) {
  const sessionFor = (name) => sessionForFrame(`iframe[name="${name}"]`);
  for (const view of info.views) {
    check(joined.includes(`view ${view.name.slice(-1).toUpperCase()} initialized`), `view ${view.name} completed ui/initialize`);
    const sessionId = await sessionFor(view.name);
    check(sessionId !== undefined, `view ${view.name} has an inspectable frame`, sessionId ? undefined : `${frameSessions.size} iframe sessions`);
    if (sessionId === undefined) continue;
    // Wait for the map to render (stats filled), then read the applied settings.
    let state = null;
    const until = Date.now() + 10_000;
    while (Date.now() < until) {
      state = await evaluate(
        `(() => ({
          stats: document.getElementById('stats')?.textContent?.trim() ?? '',
          color: document.querySelector('[data-color][aria-pressed="true"]')?.dataset.color ?? null,
          animate: document.getElementById('set-animate')?.checked ?? null,
        }))()`,
        sessionId,
      );
      if (state.stats) break;
      await sleep(200);
    }
    const expected = expectedFor(view.args);
    check(Boolean(state?.stats), `view ${view.name} rendered a map`, state?.stats || "(empty)");
    check(
      state?.color === expected?.color && state?.animate === expected?.animate,
      `view ${view.name} applied its own hint (${JSON.stringify(view.args)})`,
      { got: { color: state?.color, animate: state?.animate }, want: expected },
    );
  }
}

/**
 * Times the view's highlight polls as the host sees them (`window.__polls`, recorded at the
 * bridge). Gaps are between request starts, so they include no server time.
 */
async function checkCadence(info) {
  const polls = () => evaluate("(window.__polls ?? []).filter((p) => p.name === 'atlas_data' && p.args.highlights_only)");
  const gaps = (list) => list.slice(1).map((p, i) => p.at - list[i].at);
  /** Waits until `predicate(list)` holds for the highlight polls, or `ms` pass. */
  async function waitFor(predicate, ms) {
    const until = Date.now() + ms;
    let list = await polls();
    while (!predicate(list) && Date.now() < until) {
      await sleep(250);
      list = await polls();
    }
    return list;
  }
  const round = (ms) => Math.round(ms);
  const frame = await sessionForFrame("#view");
  check(frame !== undefined, "the view has an inspectable frame", frame ? undefined : `${frameSessions.size} iframe sessions`);
  const chip = async () =>
    frame ? evaluate("(() => { const c = document.getElementById('live-status'); return { health: c?.dataset.health ?? null, title: c?.title ?? '' }; })()", frame) : null;

  // 1. Left alone: 4 s gaps, then 8 s after four quiet polls.
  let list = await waitFor((l) => gaps(l).some((g) => g > 7000), 45_000);
  let g = gaps(list);
  const base = g.slice(0, 3);
  check(base.length === 3 && base.every((x) => x > 3400 && x < 5000), "(cadence) a fresh view polls every 4 s through the bridge", base.map(round));
  const eased = g.find((x) => x > 7000);
  check(eased !== undefined && eased < 9500 && g.indexOf(eased) >= 4, "(cadence) after four quiet polls the gap eases to 8 s", g.map(round));
  const state = await chip();
  check(state?.health === "live" && /every 8 s/.test(state?.title ?? ""), "(cadence) the chip inside the iframe stays Live and names the eased gap", state);

  // 2. Idle polls carry the last revision back and are answered "not modified".
  const later = list.slice(1);
  const idle = later.filter((p) => p.notModified);
  check(later.length > 0 && later.every((p) => typeof p.args.since === "string"), "(bytes) every poll after the first sends since", later.map((p) => p.args.since ?? null).slice(0, 3));
  check(idle.length === later.length && idle.every((p) => p.bytes < 600), "(bytes) idle polls are answered not modified, small", { first: list[0]?.bytes, idle: idle.map((p) => p.bytes) });

  // 3. Pointer input inside the iframe, one second after an eased poll: next poll 4 s after it, not 8.
  const lastEased = list.at(-1);
  await sleep(Math.max(0, 1000 - (await evaluate("performance.now()") - lastEased.at)));
  const rect = await evaluate("(() => { const r = document.getElementById('view').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
  for (const dx of [0, 12, 24]) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x + dx, y: rect.y, button: "none" });
    await sleep(50);
  }
  list = await waitFor((l) => l.length > list.length, 12_000);
  const snapGap = list.at(-1).at - lastEased.at;
  check(snapGap > 3400 && snapGap < 5200, "(cadence) pointer input inside the iframe snaps the next poll back to 4 s", `${round(snapGap)} ms after the eased poll`);
  const back = await chip();
  check(/every 4 s/.test(back?.title ?? "") && !/Quiet/.test(back?.title ?? ""), "(cadence) the chip is back to the base cadence", back?.title);

  // 4. Ease again, then the agent highlights a file and the host pushes the result.
  const before = list.length;
  list = await waitFor((l) => l.length > before && gaps(l.slice(before - 1)).some((x) => x > 7000), 40_000);
  const pushedAfter = list.at(-1);
  const file = info.files?.[0];
  check(Boolean(file) && gaps(list.slice(before - 1)).some((x) => x > 7000), "(cadence) the poll eases again after the snap", { file, gaps: gaps(list.slice(before - 1)).map(round) });
  await sleep(1000);
  const pushed = file ? await evaluate(`window.__agent(${JSON.stringify(file)})`) : false;
  list = await waitFor((l) => l.length > list.length, 12_000);
  const next = list.at(-1);
  const pushGap = next.at - pushedAfter.at;
  check(pushed === true && pushGap > 3400 && pushGap < 5200, "(cadence) a pushed agent result snaps the poll back to 4 s", `${round(pushGap)} ms after the eased poll`);
  // The pushed map (or, stripped, the map read after it) carries the new highlight revision, so
  // even the first poll after the change is "not modified": it sends a newer `since` than before.
  check(
    next.notModified === true && next.bytes < 600 && next.args.since !== pushedAfter.args.since,
    "(bytes) the poll after a pushed change is already not modified, with the new revision",
    { bytes: next.bytes, since: [pushedAfter.args.since, next.args.since] },
  );
  const legend = frame ? await evaluate("[...document.querySelectorAll('#legend .chip')].map((c) => c.title)", frame) : [];
  check(Array.isArray(legend) && legend.some((title) => title.split(" — ")[0] === file), "(bytes) and the view inside the iframe shows the pushed highlight", legend);
  const reads = await evaluate("(window.__polls ?? []).filter((p) => p.name === 'atlas_data' && !p.args.highlights_only)");
  if (reads.length > 0) {
    // `strip_meta`: the view reads the map after each pushed result, and sends `since` there too.
    const last = reads.at(-1);
    check(typeof last.args.since === "string" && last.notModified && last.bytes < 2000, "(bytes) a stripped host's map read after the push is not modified plus highlights", { reads: reads.map((r) => r.bytes) });
  }
}

/** Every App method the view uses, end to end through the host's bridge. */
async function checkBridge() {
  const frame = await sessionForFrame("#view");
  check(frame !== undefined, "the view has an inspectable frame", frame ? undefined : `${frameSessions.size} iframe sessions`);
  if (frame === undefined) return;
  const inFrame = (expression) => evaluate(expression, frame);
  await send("Runtime.enable", {}, frame); // the view's own console, for the cancellation below
  const until = async (expression, ms = 10_000) => {
    const end = Date.now() + ms;
    let value = await inFrame(expression);
    while (!value && Date.now() < end) {
      await sleep(150);
      value = await inFrame(expression);
    }
    return value;
  };
  /** Waits for the host to record a request with `method`; resolves to its params or null. */
  const received = async (method, ms = 10_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const found = await evaluate(`(window.__bridge ?? []).filter((c) => c.method === ${JSON.stringify(method)}).at(-1)?.params ?? null`);
      if (found || Date.now() > end) return found;
      await sleep(150);
    }
  };
  check(Boolean(await until("document.getElementById('stats')?.textContent?.trim()")), "(bridge) the view rendered a map from the delivered result");

  // requestDisplayMode: the Fullscreen button shows because the host offers that mode.
  await inFrame("document.getElementById('fullscreen').hidden ? false : (document.getElementById('fullscreen').click(), true)");
  const display = await received("ui/request-display-mode");
  const displayed = await until("document.documentElement.dataset.display === 'fullscreen'", 3000);
  check(display?.mode === "fullscreen" && displayed === true, "(bridge) Fullscreen: requestDisplayMode reached the host and the view applied the mode", { request: display, applied: displayed });

  // downloadFile: Save sends the map as a PNG.
  await inFrame("document.getElementById('save').click()");
  const download = await received("ui/download-file");
  check(download?.mimeType === "image/png" && download.blobLength > 1000, "(bridge) Save: downloadFile reached the host with a PNG", download);

  // updateModelContext: opening a file tells the host what the user is looking at.
  await inFrame("document.querySelector('[data-view=list]').click()");
  await until("document.querySelectorAll('#list .list-row:not(.is-dir)').length > 0");
  const picked = await inFrame("(() => { const row = document.querySelector('#list .list-row:not(.is-dir)'); row?.click(); return row?.dataset.path ?? null; })()");
  const context = await received("ui/update-model-context");
  const contextText = context?.content?.[0]?.text ?? "";
  check(Boolean(picked) && contextText.includes(picked), "(bridge) selecting a file: updateModelContext reached the host naming it", { picked, contextText });

  // sendMessage: an Ask action in the details panel.
  const asked = await until("(() => { const b = document.querySelector('#panel-actions button'); if (!b) return null; b.click(); return b.textContent; })()");
  const message = await received("ui/message");
  const sent = await until("document.querySelector('#panel-actions button')?.textContent === 'Sent'", 3000);
  check(message?.role === "user" && Boolean(message?.content?.[0]?.text) && sent === true, "(bridge) Ask: sendMessage reached the host and the view reports it sent", { asked, role: message?.role, sent });

  // onhostcontextchanged: the host switches to the light theme.
  await evaluate("window.__host.context({ theme: 'light' })");
  const theme = await until("document.documentElement.getAttribute('data-theme') === 'light'", 3000);
  check(theme === true, "(bridge) a host context change reaches the view (theme light)", await inFrame("document.documentElement.getAttribute('data-theme')"));

  // ontoolcancelled: with a map on screen the view keeps it and logs the cancellation
  // (`app/app.ts`); before the first map it would show it as the error state.
  await evaluate("window.__host.cancel()");
  const end = Date.now() + 3000;
  while (!consoleLines.some((line) => line.includes("The request was cancelled.")) && Date.now() < end) await sleep(100);
  const logged = consoleLines.some((line) => line.includes("The request was cancelled."));
  const kept = await inFrame("Boolean(document.getElementById('stats')?.textContent?.trim()) && document.querySelector('#list .list-row') !== null");
  check(logged && kept === true, "(bridge) a cancelled tool call reaches the view, which keeps its map", { logged, kept });

  // onteardown: the view answers the host's teardown request.
  const teardown = await evaluate("window.__host.teardown().then((r) => ({ ok: true, r }), (e) => ({ ok: false, e: String(e) }))");
  check(teardown?.ok === true, "(bridge) the view answers a teardown request", teardown);
}

await socket.close();
// Close the tab: each harness tab keeps a Streamable HTTP stream open, and Chrome allows only six
// connections per host, so leftover tabs would stall the next run at "connecting".
await fetch(`http://127.0.0.1:${cdpPort}/json/close/${target.id}`).catch(() => undefined);
console.log(`\n${checks - failures}/${checks} checks passed.`);
process.exit(failures === 0 ? 0 : 1);
