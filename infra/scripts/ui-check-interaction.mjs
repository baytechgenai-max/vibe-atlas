/**
 * Interaction-model checks in headless Chrome: live health chip, hover dwell timing, the
 * micro-tile rule, canvas arrow-key navigation, and a phone viewport with touch.
 *
 *   node infra/scripts/ui-check-fixture.mjs /tmp/vibe-atlas-ui-fixture 600
 *   node backend/dist/index.js open /tmp/vibe-atlas-ui-fixture --companion-port 4411
 *   node infra/scripts/ui-check-interaction.mjs "<printed URL>" 9411
 *
 * Phases:
 *   k) health: the chip reads Live after the first poll; failing polls show Reconnecting, then
 *      the Retry chip replaces it; Retry brings it back to Live;
 *   l) hover dwell: no card at once, a card after ~140 ms, immediate switch between tiles, and a
 *      short grace before hiding;
 *   m) micro tiles: hovering one shows its folder summary; clicking opens that folder;
 *   n) keyboard: Tab reaches the map, arrows move focus with a card and an announcement, Enter
 *      opens a folder or selects a file;
 *   p) small files by keyboard: a snake walk with the arrows lands on a "small files" cluster
 *      (a folder too small for a header), it is announced, Enter opens that folder, and its
 *      files are then ordinary arrow targets;
 *   q) adaptive cadence: with no input the highlight poll eases from 2 s to 4 s and the chip's
 *      tooltip says so (still Live); one pointer move snaps the next poll in and the tooltip
 *      back to 2 s;
 *   o) phone: 390x844 with touch, no horizontal overflow, controls inside the viewport and at
 *      least 24 px, DPR-capped canvas, tap selects, long-press peeks without selecting, the list
 *      view works by tap.
 *
 * Needs a fixture with nested folders, tiny files and tiny packages (the generator above). Exits
 * 1 on any failed check, console error or exception. Phase (q) waits out about 20 s of idle
 * polling on purpose.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (typeof WebSocket === "undefined") {
  if (process.env.VIBE_INTERACTION_WS_REEXEC === "1") {
    console.error("FATAL  this Node has no global WebSocket, even with --experimental-websocket.");
    process.exit(2);
  }
  const result = spawnSync(
    process.execPath,
    ["--experimental-websocket", fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: "inherit", env: { ...process.env, VIBE_INTERACTION_WS_REEXEC: "1" } },
  );
  process.exit(result.status ?? 1);
}

const url = process.argv[2];
const cdpPort = process.argv[3] ?? "9333";
if (!url) {
  console.error("usage: node infra/scripts/ui-check-interaction.mjs <companion-url> [cdp-port]");
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Resolves once `target` accepts a connection and answers 2xx. Refused or failing connections
 * are retried for up to `timeout` ms; an HTTP error (a stale token's 403) fails at once, since
 * waiting cannot fix it.
 */
async function waitForHttp(target, what, timeout = 20_000) {
  const started = Date.now();
  let last = "";
  while (Date.now() - started < timeout) {
    let response;
    try {
      response = await fetch(target, { signal: AbortSignal.timeout(3000) });
      await response.arrayBuffer();
    } catch (error) {
      last = error.cause?.code ?? error.message;
      await sleep(200);
      continue;
    }
    if (response.ok) return;
    throw new Error(`${what} answered HTTP ${response.status} (${target.replace(/t=[^&]+/, "t=…")})`);
  }
  throw new Error(`${what} did not answer within ${timeout} ms (${last})`);
}
const steps = [];
const check = (name, ok, detail = "") => {
  steps.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

async function openSession(label) {
  const response = await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: "PUT" });
  const target = await response.json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const problems = [];
  let nextId = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject, method } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`${label}: ${method}: ${message.error.message}`));
      else resolve(message.result);
      return;
    }
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      problems.push(`${label} exception: ${details.exception?.description ?? details.text}`);
    } else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      problems.push(`${label} console.error: ${message.params.args.map((a) => a.value ?? a.description).join(" ")}`);
    } else if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      // Phase (k) fails polls on purpose; those network errors are expected.
      if (!/api\/highlights/.test(message.params.entry.url ?? message.params.entry.text)) {
        problems.push(`${label} log error: ${message.params.entry.text}`);
      }
    }
  };
  await new Promise((resolve) => (socket.onopen = resolve));
  const send = (method, params = {}) => {
    const id = ++nextId;
    socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
  };
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(`${label}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    return result.value;
  };
  const until = async (expression, what, timeout = 8000) => {
    const started = Date.now();
    let lastError;
    while (Date.now() - started < timeout) {
      // Right after `Page.navigate` the old document (about:blank) or a half-parsed new one can
      // answer, where `getElementById` is still null: keep polling instead of failing the run.
      try {
        if (await evaluate(expression)) return true;
        lastError = undefined;
      } catch (error) {
        lastError = error;
      }
      await sleep(100);
    }
    throw new Error(`${label}: timed out waiting for ${what}${lastError ? ` (${lastError.message})` : ""}`);
  };
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  return { socket, send, evaluate, until, problems, targetId: target.id };
}

/**
 * Maps the canvas in-page: under emulated reduced motion the hover card opens synchronously, so
 * dispatching synthetic pointer moves over a grid and reading the card yields every target's
 * position without a test hook. Returns viewport points with the card's path and kind.
 *
 * A gutter does not hide the card at once (the dwell keeps it for a short grace), so in one pass
 * a gutter sample reads as the target before it. The grid is therefore swept twice, forwards
 * and backwards, and a sample counts only when both passes agree: a gutter between two targets
 * is attributed to a different one each way and drops out.
 */
async function sweep(session, step = 9) {
  await session.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await session.until("matchMedia('(prefers-reduced-motion: reduce)').matches", "reduced motion");
  // `matches` flips before the page's change listener runs; give the listener a frame or two.
  await sleep(250);
  const points = await session.evaluate(`(async () => {
    const map = document.getElementById('map');
    const tip = document.getElementById('tooltip');
    const box = map.getBoundingClientRect();
    const grid = [];
    for (let y = box.top + ${step} / 2; y < box.bottom; y += ${step}) {
      for (let x = box.left + ${step} / 2; x < box.right; x += ${step}) grid.push({ x, y });
    }
    const read = () => {
      if (tip.hidden) return null;
      const path = tip.querySelector('.path')?.textContent ?? '';
      const meta = tip.querySelector('.meta')?.textContent ?? '';
      return { path, dir: path.endsWith('/'), micro: meta.startsWith('Small files') };
    };
    const pass = async (order) => {
      const out = new Array(grid.length).fill(null);
      for (const i of order) {
        map.dispatchEvent(new PointerEvent('pointermove', { clientX: grid[i].x, clientY: grid[i].y, pointerType: 'mouse', bubbles: true }));
        out[i] = read();
      }
      map.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      await new Promise((resolve) => setTimeout(resolve, 150)); // let the grace expire
      return out;
    };
    const indices = grid.map((_, i) => i);
    const forward = await pass(indices);
    const backward = await pass([...indices].reverse());
    return grid.map((point, i) => {
      const a = forward[i];
      const b = backward[i];
      return a && b && a.path === b.path && a.micro === b.micro ? { ...point, ...a } : { ...point, path: null };
    });
  })()`);
  await session.send("Emulation.setEmulatedMedia", { features: [] });
  await sleep(150);
  return points;
}

/** The most central sample of each distinct target, so a click lands well inside it. */
function centers(points, filter) {
  const groups = new Map();
  for (const point of points) {
    if (!point.path || !filter(point)) continue;
    const key = `${point.micro ? "m" : ""}${point.path}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(point);
  }
  return [...groups.values()].map((group) => {
    const cx = group.reduce((sum, p) => sum + p.x, 0) / group.length;
    const cy = group.reduce((sum, p) => sum + p.y, 0) / group.length;
    return group.reduce((best, p) => (Math.hypot(p.x - cx, p.y - cy) < Math.hypot(best.x - cx, best.y - cy) ? p : best));
  }).map((point) => ({ ...point, count: groups.get(`${point.micro ? "m" : ""}${point.path}`).length }));
}

const tipVisible = "document.getElementById('tooltip').hidden === false";
const tipPath = "document.getElementById('tooltip').querySelector('.path')?.textContent ?? ''";
const crumbs = "document.getElementById('crumbs').textContent";

let desktop;
let phone;
try {
  // A companion or Chrome started a moment ago may not accept connections yet; without this a
  // run right after a restart aborted with "fetch failed" before any check (0/1).
  await waitForHttp(url, "the page");
  await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`, "Chrome's debugging port");
  desktop = await openSession("desktop");
  const { send, evaluate, until } = desktop;
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url });
  await until("document.getElementById('message').hidden === true && !!document.getElementById('map')", "the map");

  // (k) Health chip.
  await until("document.getElementById('live-status').dataset.health === 'live'", "the Live chip", 6000);
  check("(k) health chip reads Live after the first poll", await evaluate(
    "document.getElementById('live-status').textContent.trim() === 'Live' && !document.getElementById('live-status').hidden && document.getElementById('live-retry').hidden",
  ));
  await evaluate(`(() => {
    window.__realFetch = window.fetch;
    window.fetch = (input, init) => String(input).includes('/api/highlights')
      ? Promise.reject(new TypeError('offline (test)'))
      : window.__realFetch(input, init);
  })()`);
  await until("document.getElementById('live-status').dataset.health === 'retrying'", "Reconnecting", 6000);
  check("(k) a failed poll shows Reconnecting", await evaluate("document.getElementById('live-status').textContent.includes('Reconnecting')"));
  await until("!document.getElementById('live-retry').hidden", "the Retry chip", 20000);
  check("(k) repeated failures swap the chip for Retry", await evaluate("document.getElementById('live-status').hidden === true"));
  await evaluate("window.fetch = window.__realFetch; document.getElementById('live-retry').click()");
  await until("document.getElementById('live-status').dataset.health === 'live'", "Live after Retry", 6000);
  check("(k) Retry returns to Live", await evaluate("document.getElementById('live-retry').hidden === true"));

  // Map the canvas once; every later desktop phase aims at these samples.
  const points = await sweep(desktop);
  const files = centers(points, (p) => !p.dir).sort((a, b) => b.count - a.count);
  const micro = centers(points, (p) => p.micro).sort((a, b) => b.count - a.count);
  check("(l) sweep found pointable files", files.length >= 2, `${files.length} files, ${micro.length} micro clusters`);

  // (l) Hover dwell.
  const [first, second] = files;
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: first.x, y: first.y });
  const early = await evaluate(tipVisible);
  await sleep(260);
  const later = await evaluate(tipVisible);
  check("(l) no card at once, a card after the dwell", !early && later, `${first.path} at ${Math.round(first.x)},${Math.round(first.y)}: immediately ${early}, after 260 ms ${later}`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: second.x, y: second.y });
  const switched = await evaluate(tipPath);
  check("(l) an open card switches tiles without waiting", switched === second.path, switched);
  const gutter = points.find((p) => !p.path);
  if (gutter) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: gutter.x, y: gutter.y });
    const graced = await evaluate(tipVisible);
    await sleep(200);
    check("(l) a gutter keeps the card briefly, then hides it", graced && !(await evaluate(tipVisible)));
  }

  // (m) Micro tiles.
  check("(m) the fixture has micro tiles at 1280x800", micro.length > 0);
  if (micro.length) {
    const target = micro[0];
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: target.x, y: target.y });
    await sleep(260);
    const meta = await evaluate("document.getElementById('tooltip').querySelector('.meta')?.textContent ?? ''");
    check("(m) hovering a micro tile shows its folder summary", meta.startsWith("Small files") && (await evaluate(tipPath)) === target.path, `${target.path} ${meta}`);
    const before = await evaluate(crumbs);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: target.x, y: target.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: target.x, y: target.y, button: "left", clickCount: 1 });
    await until(`${crumbs} !== ${JSON.stringify(before)}`, "the micro click to open the folder");
    const opened = await evaluate(crumbs);
    check("(m) clicking a micro tile opens its folder, not a file", opened.endsWith(target.path.replace(/\/$/, "").split("/").pop()) && (await evaluate("document.getElementById('panel').hidden")), opened);
    await evaluate("document.querySelector('#crumbs button').click()");
    await until(`${crumbs} === ${JSON.stringify(before)}`, "back to the root");
  }

  // (n) Keyboard on the canvas.
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await evaluate("document.getElementById('search').focus()");
  let onMap = false;
  for (let i = 0; i < 10 && !onMap; i++) {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    onMap = await evaluate("document.activeElement?.id === 'map'");
  }
  check("(n) Tab reaches the map canvas", onMap && (await evaluate("document.getElementById('map').matches(':focus-visible')")));
  await until(`${tipVisible} && document.getElementById('live').textContent.length > 0`, "a focus card and announcement");
  const firstFocus = await evaluate(tipPath);
  const arrow = async (key, code, vk) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
  };
  await arrow("ArrowRight", "ArrowRight", 39);
  await arrow("ArrowDown", "ArrowDown", 40);
  await sleep(250);
  const moved = await evaluate(tipPath);
  const spoken = await evaluate("document.getElementById('live').textContent");
  const movedName = moved.replace(/\/$/, "");
  check("(n) arrows move focus and announce the target", moved !== firstFocus && spoken.includes(movedName || "folder"), `${firstFocus} -> ${moved} | "${spoken}"`);
  check("(n) arrows do not scroll the page", (await evaluate("scrollY === 0 && document.scrollingElement.scrollLeft === 0")));
  await arrow("Home", "Home", 36);
  const home = await evaluate(tipPath);
  const beforeEnter = await evaluate(crumbs);
  await arrow("Enter", "Enter", 13);
  if (home.endsWith("/")) {
    await until(`${crumbs} !== ${JSON.stringify(beforeEnter)}`, "Enter to open the folder");
    check("(n) Enter on a header opens the folder and keeps focus on the map", await evaluate("document.activeElement?.id === 'map'"), await evaluate(crumbs));
  } else {
    await until("document.getElementById('panel').hidden === false", "Enter to select the file");
    check("(n) Enter on a file opens its details", true, home);
  }

  // (p) Small files by keyboard: a fresh page, Tab to the map, then a snake walk.
  await send("Page.navigate", { url });
  await until("document.getElementById('message').hidden === true && !!document.getElementById('map')", "the map again");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await evaluate("document.getElementById('search').focus()");
  for (let i = 0; i < 10 && !(await evaluate("document.activeElement?.id === 'map'")); i++) {
    await arrow("Tab", "Tab", 9);
  }
  const card = () => evaluate(`(() => {
    const tip = document.getElementById('tooltip');
    return { path: tip.querySelector('.path')?.textContent ?? '', meta: tip.querySelector('.meta')?.textContent ?? '' };
  })()`);
  const keys = { right: ["ArrowRight", "ArrowRight", 39], down: ["ArrowDown", "ArrowDown", 40], left: ["ArrowLeft", "ArrowLeft", 37], up: ["ArrowUp", "ArrowUp", 38] };
  // A depth-first search of the arrow graph, not a fixed walk. A snake walk (right to the row's
  // end, down, back) cycles on some layouts: on the 840-file fixture, and on the 720-file one at
  // other window heights, it circled through 47-131 targets for 800 presses without reaching a
  // cluster, although every target is reachable (`interaction.test.ts`; 8-13 arrows away here).
  // Arrows are not reversible, so returning to a target means Home and replaying its path.
  // A cluster and a header never share a path (clusters are for headerless folders), but the
  // card's meta tells them apart anyway.
  const keyOf = (c) => `${c.meta.startsWith("Small files") ? "~" : ""}${c.path}`;
  await arrow("Home", "Home", 36);
  const start = await card();
  const pathTo = new Map([[keyOf(start), []]]);
  const stack = [keyOf(start)];
  const tried = new Set();
  let current = keyOf(start);
  let cluster = null;
  let presses = 1;
  search: while (stack.length > 0 && presses < 1500) {
    const from = stack.at(-1);
    const direction = Object.keys(keys).find((d) => !tried.has(`${from}\0${d}`));
    if (!direction) {
      stack.pop();
      continue;
    }
    if (current !== from) {
      await arrow("Home", "Home", 36);
      for (const step of pathTo.get(from)) await arrow(...keys[step]);
      presses += 1 + pathTo.get(from).length;
      current = from;
    }
    tried.add(`${from}\0${direction}`);
    await arrow(...keys[direction]);
    presses++;
    const now = await card();
    const key = keyOf(now);
    if (key === from) continue; // the edge of the map
    current = key;
    if (!pathTo.has(key)) {
      pathTo.set(key, [...pathTo.get(from), direction]);
      if (now.meta.startsWith("Small files")) {
        cluster = now;
        break search;
      }
      stack.push(key);
    }
  }
  check("(p) arrows reach a small-files cluster", cluster !== null, cluster ? `${cluster.path} after ${presses} presses (${pathTo.get(keyOf(cluster)).length} arrows from Home)` : `searched ${pathTo.size} targets in ${presses} presses`);
  if (cluster) {
    const folder = cluster.path.replace(/\/$/, "");
    // The announcer empties the live region and fills it on the next animation frame, which a
    // loaded machine can delay past a fixed 250 ms (seen at load average 60-80: an empty read).
    await until(`document.getElementById('live').textContent.includes(${JSON.stringify(`${folder}/`)})`, "the cluster's announcement", 3000).catch(() => {});
    const spoken = await evaluate("document.getElementById('live').textContent");
    check("(p) the cluster is announced as small files with the way in", spoken.includes(`${folder}/, small files`) && spoken.includes("Enter opens"), spoken);
    await arrow("Enter", "Enter", 13);
    await until(`${crumbs}.endsWith(${JSON.stringify(folder.split("/").pop())})`, "Enter to open the cluster's folder");
    await arrow("Home", "Home", 36);
    const inside = await card();
    check("(p) inside the folder its small files are ordinary arrow targets", inside.path.startsWith(`${folder}/`) && !inside.path.endsWith("/"), inside.path);
  }

  // (q) Adaptive cadence. Log highlight polls in-page; send no input while waiting.
  await evaluate(`(() => {
    window.__polls = [];
    window.__pollReplies = [];
    const real = window.fetch;
    window.fetch = (input, init) => {
      if (!String(input).includes('/api/highlights')) return real(input, init);
      window.__polls.push(performance.now());
      const sent = new Headers(init?.headers ?? {}).get('If-None-Match');
      return real(input, init).then((response) => {
        response.clone().text().then((body) => window.__pollReplies.push({ status: response.status, sent, bytes: body.length }));
        return response;
      });
    };
  })()`);
  const title = "document.getElementById('live-status').title";
  await until(`${title}.includes('Quiet')`, "the cadence to ease", 30000);
  // The tooltip changes when the longer gap is scheduled; measure it once that poll has run.
  const easedFrom = await evaluate("window.__polls.length");
  await until(`window.__polls.length > ${easedFrom}`, "the first eased poll", 10000);
  const eased = await evaluate("(() => { const p = window.__polls; return p.length > 1 ? p[p.length - 1] - p[p.length - 2] : 0; })()");
  check("(q) a quiet map eases the poll, and the chip stays Live", eased >= 3500 && (await evaluate("document.getElementById('live-status').dataset.health")) === "live", `last gap ${Math.round(eased)} ms, "${await evaluate(title)}"`);
  // Wait until the next eased poll is at least 3 s away, so a snap is distinguishable from it.
  await until("performance.now() - window.__polls[window.__polls.length - 1] < 600", "a fresh eased poll", 10000);
  const before = await evaluate("window.__polls.length");
  const nudgedAt = await evaluate("performance.now()");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 300, y: 300 });
  await until(`window.__polls.length > ${before}`, "the snapped-back poll", 6000);
  const snapped = (await evaluate("window.__polls[window.__polls.length - 1]")) - nudgedAt;
  check("(q) activity snaps the next poll in to the base interval", snapped <= 2300, `next poll ${Math.round(snapped)} ms after the pointer moved`);
  // Idle polls revalidate: the page sends the last ETag and the companion answers 304, no body.
  const replies = await evaluate("window.__pollReplies");
  const revalidated = replies.slice(1).filter((r) => r.sent && r.status === 304 && r.bytes === 0).length;
  check("(q) idle polls send If-None-Match and get a bodiless 304", replies.length > 2 && revalidated === replies.length - 1, JSON.stringify(replies.slice(0, 3)));
  check("(q) the chip's tooltip is back to the base cadence", (await evaluate(title)).includes("every 2 s") && !(await evaluate(title)).includes("Quiet"), await evaluate(title));

  // (o) Phone viewport with touch.
  phone = await openSession("phone");
  const p = phone;
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  await p.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await p.send("Page.navigate", { url });
  await p.until("document.getElementById('message').hidden === true && !!document.getElementById('map')", "the phone map");
  const layout = await p.evaluate(`(() => {
    const doc = document.documentElement;
    const visible = [...document.querySelectorAll('.bar button, .bar input, .live-status')]
      .filter((node) => !node.hidden && node.getClientRects().length);
    const outside = visible.filter((node) => { const r = node.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 0.5; })
      .map((node) => node.id || node.textContent.trim());
    const small = [...document.querySelectorAll('.bar button')].filter((node) => !node.hidden && node.getClientRects().length)
      .filter((node) => { const r = node.getBoundingClientRect(); return r.width < 24 || r.height < 24; })
      .map((node) => node.id || node.textContent.trim());
    const map = document.getElementById('map');
    return {
      overflow: doc.scrollWidth - innerWidth,
      outside, small,
      stage: document.getElementById('stage').clientHeight,
      backing: map.width / map.clientWidth,
      touchAction: getComputedStyle(map).touchAction,
    };
  })()`);
  check("(o) phone: no horizontal overflow", layout.overflow <= 0, `${layout.overflow}px`);
  check("(o) phone: every toolbar control inside the viewport", layout.outside.length === 0, layout.outside.join(", "));
  check("(o) phone: toolbar buttons at least 24 px", layout.small.length === 0, layout.small.join(", "));
  check("(o) phone: the map keeps a usable height", layout.stage >= 300, `${layout.stage}px`);
  check("(o) phone: canvas backing store capped at 2x on a 3x screen", Math.abs(layout.backing - 2) < 0.02, `${layout.backing.toFixed(2)}x`);
  check("(o) phone: map uses touch-action manipulation", layout.touchAction === "manipulation", layout.touchAction);

  const phonePoints = await sweep(p, 12);
  const phoneFiles = centers(phonePoints, (pt) => !pt.dir).sort((a, b) => b.count - a.count);
  const tile = phoneFiles[0];
  check("(o) phone: sweep found a file tile", Boolean(tile), tile?.path ?? "");
  if (tile) {
    const touch = async (type, x, y) =>
      p.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });

    // Long-press peeks above the finger without selecting.
    await touch("touchStart", tile.x, tile.y);
    await sleep(700);
    const peek = await p.evaluate(`(() => {
      const tip = document.getElementById('tooltip');
      return { visible: !tip.hidden, path: tip.querySelector('.path')?.textContent ?? '', bottom: tip.getBoundingClientRect().bottom };
    })()`);
    await touch("touchEnd");
    await sleep(300);
    const afterPeek = await p.evaluate("({ panel: document.getElementById('panel').hidden, tip: document.getElementById('tooltip').hidden })");
    check("(o) phone: long-press peeks the card above the finger", peek.visible && peek.path === tile.path && peek.bottom <= tile.y, `${peek.path}, card bottom ${Math.round(peek.bottom)} vs finger ${Math.round(tile.y)}`);
    check("(o) phone: lifting after a peek selects nothing and hides the card", afterPeek.panel && afterPeek.tip);

    // A tap selects.
    await touch("touchStart", tile.x, tile.y);
    await touch("touchEnd");
    await p.until("document.getElementById('panel').hidden === false", "a tap to open the panel");
    const panel = await p.evaluate("(() => { const r = document.getElementById('panel').getBoundingClientRect(); return { left: r.left, right: r.right, name: document.getElementById('panel-name').textContent }; })()");
    check("(o) phone: a tap opens the details panel inside the viewport", panel.left >= 0 && panel.right <= 390.5, `${panel.name} [${Math.round(panel.left)}, ${Math.round(panel.right)}]`);
    await p.evaluate("document.getElementById('panel-close').click()");
    await p.until("document.getElementById('panel').hidden === true", "the panel to close");

    // The list view by tap.
    const listButton = await p.evaluate("(() => { const r = document.querySelector('[data-view=list]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
    await touch("touchStart", listButton.x, listButton.y);
    await touch("touchEnd");
    await p.until("document.querySelectorAll('#list .list-row').length > 0", "the list view");
    const row = await p.evaluate(`(() => {
      const rows = [...document.querySelectorAll('#list .list-row')];
      const file = rows.find((r) => !r.classList.contains('is-dir')) ?? rows[0];
      file.scrollIntoView({ block: 'center' });
      const r = file.getBoundingClientRect();
      return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2, dir: file.classList.contains('is-dir') };
    })()`);
    const listCrumbs = await p.evaluate(crumbs);
    await touch("touchStart", row.x, row.y);
    await touch("touchEnd");
    if (row.dir) await p.until(`${crumbs} !== ${JSON.stringify(listCrumbs)}`, "a tapped folder row to open");
    else await p.until("document.getElementById('panel').hidden === false", "a tapped file row to open the panel");
    check("(o) phone: the list view works by tap", true, row.dir ? "folder row opened" : "file row opened the panel");
    check("(o) phone: no horizontal overflow in the list view", (await p.evaluate("document.documentElement.scrollWidth - innerWidth")) <= 0);
  }
} catch (error) {
  steps.push({ name: "script", ok: false });
  console.log(`FAIL  script — ${error.message}`);
} finally {
  const problems = [...(desktop?.problems ?? []), ...(phone?.problems ?? [])];
  if (problems.length) console.log(`PROBLEMS (${problems.length}):\n  ${problems.join("\n  ")}`);
  else console.log("No errors in console or logs.");
  for (const session of [desktop, phone]) {
    if (!session) continue;
    try {
      await session.send("Emulation.setEmulatedMedia", { features: [] });
    } catch {}
    session.socket.close();
    await fetch(`http://127.0.0.1:${cdpPort}/json/close/${session.targetId}`).catch(() => {});
  }
  const failures = steps.filter((step) => !step.ok).length;
  console.log(`${steps.length - failures}/${steps.length} checks passed.`);
  if (failures || problems.length) process.exitCode = 1;
}
