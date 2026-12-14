/**
 * Browser performance probe for the map: time to first painted map and the cost of a hover.
 * Measures, it does not judge: it prints medians and exits 0 unless the page errors or never
 * paints. Run it before and after a change on the same fixture and compare.
 *
 *   node infra/scripts/ui-check-fixture.mjs /tmp/vibe-atlas-ui-fixture-4k 4000
 *   node backend/dist/index.js open /tmp/vibe-atlas-ui-fixture-4k --companion-port 4431
 *   node infra/scripts/ui-check-perf.mjs "<printed URL>" 9431 [runs]
 *
 * What it reports:
 *   - first map: navigation start to the first animation frame after the map and its stats line
 *     are painted; also when the /api/atlas response ended, so the client share is visible, how
 *     many full map paints a load costs (1 is right) and when the last one landed. Median of N
 *     fresh loads, at CPU 1x and 4x throttling.
 *   - hover: synthetic pointer moves over a grid, one per animation frame. "dwell" is the normal
 *     path (moves faster than the 140 ms dwell never open a card); "card open" runs under
 *     emulated reduced motion, where every new target opens the card and repaints the overlay.
 *     Cost per move = the synchronous pointermove dispatch + the animation-frame callbacks it
 *     caused. The page is instrumented from the outside (a wrapped requestAnimationFrame
 *     installed before the bundle runs); nothing ships in the bundle.
 *   - pulses (only with a 5th argument, the mapped repository): 24 files written at once, then
 *     every animation frame's callback time for 2 s while the live pulses flash, ripple and fade,
 *     at CPU 1x and 4x. The files are appended to: run it on a scratch fixture committed to git
 *     (live mode asks git what changed).
 *
 *   node infra/scripts/ui-check-perf.mjs "<printed URL>" 9431 5 /tmp/vibe-atlas-ui-fixture-4k
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (typeof WebSocket === "undefined") {
  if (process.env.VIBE_PERF_WS_REEXEC === "1") {
    console.error("FATAL  this Node has no global WebSocket, even with --experimental-websocket.");
    process.exit(2);
  }
  const result = spawnSync(process.execPath, ["--experimental-websocket", fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, VIBE_PERF_WS_REEXEC: "1" },
  });
  process.exit(result.status ?? 1);
}

const url = process.argv[2];
const cdpPort = process.argv[3] ?? "9333";
const runs = Number(process.argv[4] ?? 5);
const pulseRepo = process.argv[5];
if (!url) {
  console.error("usage: node infra/scripts/ui-check-perf.mjs <companion-url> [cdp-port] [runs]");
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? NaN;
};
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? NaN;
};
const ms = (value) => `${value.toFixed(1)} ms`;

const INSTRUMENT = `(() => {
  const perf = (window.__perf = { rafMs: 0, rafCount: 0, ready: 0, paints: 0, lastPaint: 0 });
  // Every full map paint resets the canvas transform once; count those to catch double paints.
  const setTransform = CanvasRenderingContext2D.prototype.setTransform;
  CanvasRenderingContext2D.prototype.setTransform = function (...args) {
    if (this.canvas.id === 'map') { perf.paints += 1; perf.lastPaint = performance.now(); }
    return setTransform.apply(this, args);
  };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => raf((time) => {
    const start = performance.now();
    try { callback(time); } finally {
      const spent = performance.now() - start;
      perf.rafMs += spent; perf.rafCount += 1;
      if (perf.frames) perf.frames.push(spent);
    }
  });
  const watch = () => {
    // The stats line and the map paint in the same store update; a bare canvas is 300 px wide
    // before any snapshot, so its width alone proves nothing.
    const map = document.getElementById('map');
    const stats = document.getElementById('stats');
    if (map && stats && /\\d file/.test(stats.textContent)) { perf.ready = performance.now(); return; }
    raf(watch);
  };
  raf(watch);
})();`;

async function openSession() {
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
      if (message.error) reject(new Error(`${method}: ${message.error.message}`));
      else resolve(message.result);
      return;
    }
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      problems.push(`exception: ${details.exception?.description ?? details.text}`);
    } else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      problems.push(`console.error: ${message.params.args.map((a) => a.value ?? a.description).join(" ")}`);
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
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: INSTRUMENT });
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  return { socket, send, evaluate, problems, targetId: target.id };
}

async function load(session) {
  await session.send("Page.navigate", { url });
  const started = Date.now();
  while (Date.now() - started < 20000) {
    const ready = await session.evaluate("window.__perf?.ready ?? 0").catch(() => 0);
    if (ready) {
      const atlas = await session.evaluate(
        "(performance.getEntriesByType('resource').find((e) => e.name.includes('/api/atlas')) ?? {}).responseEnd ?? 0",
      );
      // Let late repaints (resize observers, theme writes) land before reading the paint count.
      await sleep(400);
      const { paints, lastPaint } = await session.evaluate("({ paints: window.__perf.paints, lastPaint: window.__perf.lastPaint })");
      return { ready, atlas, paints, settled: lastPaint };
    }
    await sleep(50);
  }
  throw new Error("the map never painted");
}

const HOVER = (step) => `(async () => {
  const map = document.getElementById('map');
  const box = map.getBoundingClientRect();
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const costs = [];
  await frame();
  for (let y = box.top + 4; y < box.bottom; y += ${step}) {
    for (let x = box.left + 4; x < box.right; x += ${step} * 3) {
      const rafBefore = window.__perf.rafMs;
      const start = performance.now();
      map.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse', bubbles: true }));
      const sync = performance.now() - start;
      await frame();
      // The frame() wrapper's own callback is in rafMs too, but it does nothing measurable.
      costs.push(sync + (window.__perf.rafMs - rafBefore));
    }
  }
  map.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
  return costs;
})()`;

/** Each action is timed as its synchronous handler plus the animation frames it queued. */
const ACTIONS = `(async () => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const timed = async (action) => {
    await frame();
    const rafBefore = window.__perf.rafMs;
    const start = performance.now();
    action();
    const sync = performance.now() - start;
    await frame();
    await frame();
    return sync + (window.__perf.rafMs - rafBefore);
  };
  const search = document.getElementById('search');
  const keys = [];
  for (const text of ['f', 'f0', 'f00', 'f001', 'f00', 'f0', 'f', '']) {
    keys.push(await timed(() => { search.value = text; search.dispatchEvent(new Event('input', { bubbles: true })); }));
  }
  const colors = [];
  for (const mode of ['churn', 'age', 'language', 'churn', 'language']) {
    colors.push(await timed(() => document.querySelector('[data-color=' + mode + ']').click()));
  }
  const zooms = [];
  const crumbs = document.getElementById('crumbs');
  const map = document.getElementById('map');
  const box = map.getBoundingClientRect();
  for (let i = 0; i < 3; i++) {
    // The first header band sits at the top-left corner of the map.
    zooms.push(await timed(() => map.dispatchEvent(new MouseEvent('click', { clientX: box.left + 20, clientY: box.top + 6, bubbles: true }))));
    zooms.push(await timed(() => crumbs.querySelector('button')?.click()));
  }
  return { keys, colors, zooms };
})()`;

const session = await openSession();
let failed = false;
try {
  for (const rate of [1, 4]) {
    await session.send("Emulation.setCPUThrottlingRate", { rate });
    const ready = [];
    const client = [];
    const paints = [];
    const settled = [];
    // One warm-up load so disk and HTTP caches do not skew the first sample.
    await load(session);
    for (let i = 0; i < runs; i++) {
      const sample = await load(session);
      ready.push(sample.ready);
      client.push(sample.ready - sample.atlas);
      paints.push(sample.paints);
      settled.push(sample.settled);
    }
    console.log(
      `first map @${rate}x CPU: median ${ms(median(ready))} (min ${ms(Math.min(...ready))}, max ${ms(Math.max(...ready))}); after /api/atlas: median ${ms(median(client))}; full map paints per load: ${[...new Set(paints)].join("/")}, last paint median ${ms(median(settled))}`,
    );
  }
  await session.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await load(session);
  await sleep(500);
  const files = await session.evaluate("document.getElementById('stats').textContent.trim()");
  console.log(`map: ${files}`);

  const dwell = await session.evaluate(HOVER(10));
  console.log(`hover (dwell): ${dwell.length} moves, median ${ms(median(dwell))}, p95 ${ms(percentile(dwell, 0.95))}, max ${ms(Math.max(...dwell))}`);
  await session.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await sleep(300);
  const open = await session.evaluate(HOVER(10));
  console.log(`hover (card open): ${open.length} moves, median ${ms(median(open))}, p95 ${ms(percentile(open, 0.95))}, max ${ms(Math.max(...open))}`);
  await session.send("Emulation.setEmulatedMedia", { features: [] });

  // Typing in the filter and switching the color mode both repaint the whole map.
  for (const rate of [1, 4]) {
    await session.send("Emulation.setCPUThrottlingRate", { rate });
    const typing = await session.evaluate(ACTIONS);
    console.log(
      `@${rate}x CPU: filter keystroke median ${ms(median(typing.keys))} (max ${ms(Math.max(...typing.keys))}); color switch median ${ms(median(typing.colors))}; zoom in/out median ${ms(median(typing.zooms))}`,
    );
  }
  await session.send("Emulation.setCPUThrottlingRate", { rate: 1 });

  if (pulseRepo) {
    const { execFileSync } = await import("node:child_process");
    const { appendFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    // Live mode asks git what changed: the fixture must be a git repository with a commit.
    const tracked = execFileSync("git", ["ls-files"], { cwd: pulseRepo, encoding: "utf8" }).split("\n").filter(Boolean);
    for (const rate of [1, 4]) {
      await session.send("Emulation.setCPUThrottlingRate", { rate });
      const step = Math.max(1, Math.floor(tracked.length / 24));
      for (let i = 0; i < 24; i++) appendFileSync(join(pulseRepo, tracked[(i * step + rate) % tracked.length]), "\n");
      const started = Date.now();
      while (Date.now() - started < 15000 && !(await session.evaluate("document.querySelectorAll('#legend .chip').length > 0"))) await sleep(50);
      await session.evaluate("window.__perf.frames = []");
      await sleep(2000);
      const frames = await session.evaluate("(() => { const f = window.__perf.frames; window.__perf.frames = null; return f; })()");
      console.log(
        `pulses @${rate}x CPU (24 written): ${frames.length} frames in 2 s, per frame median ${ms(median(frames))}, p95 ${ms(percentile(frames, 0.95))}, max ${ms(Math.max(...frames))}`,
      );
      await sleep(5000); // let them fade before the next rate
    }
    await session.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  }
} catch (error) {
  failed = true;
  console.log(`FAIL  ${error.message}`);
} finally {
  if (session.problems.length) console.log(`PROBLEMS (${session.problems.length}):\n  ${session.problems.join("\n  ")}`);
  session.socket.close();
  await fetch(`http://127.0.0.1:${cdpPort}/json/close/${session.targetId}`).catch(() => {});
  if (failed || session.problems.length) process.exitCode = 1;
}
