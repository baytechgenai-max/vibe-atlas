#!/usr/bin/env node
/**
 * `vibe-atlas open` on a real repository, end to end, the way a person meets it (round 7):
 *   - link: process start to the printed link;
 *   - first map: process start to the first painted map in headless Chrome, which opens the link
 *     once the live line is printed (so the watcher's start is in it); the /api/atlas response
 *     time inside that and the client's share after it;
 *   - the map payload, raw and gzip, files drawn and left out; server RSS;
 *   - browser: JS heap and DOM nodes after the paint; a reload at 4x CPU throttling;
 *   - last run only: the server's CPU over --idle seconds with the tab open (held polls), and
 *     write -> pulse on screen for 6 tracked files spread over the tree (until the legend shows
 *     "Changed: <name>").
 *
 *   npm run build:node   (or bun run build)
 *   node infra/scripts/scale-bench.mjs <repo> [--runs 3] [--idle 60] [--no-pulse] [--args "--max-files 100000"]
 *
 * WRITES TO THE REPOSITORY: appends a newline to 6 tracked files, then `git checkout --` them. Use a
 * throwaway clone (`git clone --depth 1`). Needs playwright-core (any copy: PLAYWRIGHT_CORE=<dir>,
 * NODE_PATH, or installed nearby) and Google Chrome; the browser is headless with its own profile.
 * Prints one JSON line per run on stderr and the summary on stdout. Measures, never judges.
 */
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const [repoArg, ...rest] = process.argv.slice(2);
if (!repoArg || !fs.existsSync(path.join(repoArg, ".git"))) {
  console.error('usage: node infra/scripts/scale-bench.mjs <git-repo> [--runs 3] [--idle 60] [--no-pulse] [--args "..."]');
  process.exit(2);
}
const flag = (n, d) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : d; };
const runs = Number(flag("--runs", "3"));
const idleS = Number(flag("--idle", "60"));
const pulse = !rest.includes("--no-pulse");
const extra = (flag("--args", "") || "").split(" ").filter(Boolean);
const repo = path.resolve(repoArg);
const entry = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "backend", "dist", "index.js");

function loadPlaywright() {
  if (process.env.PLAYWRIGHT_CORE) return createRequire(path.join(process.env.PLAYWRIGHT_CORE, "x.js"))(process.env.PLAYWRIGHT_CORE);
  for (const base of [import.meta.url, path.join(process.cwd(), "x.js"), path.join(os.homedir(), "x.js")]) {
    try {
      return createRequire(base)("playwright-core");
    } catch {
      // next
    }
  }
  console.error("FATAL  playwright-core not found (set PLAYWRIGHT_CORE=<its folder>, or NODE_PATH).");
  process.exit(2);
}
const { chromium } = loadPlaywright();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const cpuSec = (pid) => {
  const t = execFileSync("ps", ["-o", "time=", "-p", String(pid)], { encoding: "utf8" }).trim();
  const p = t.split(":").map(Number); // [h:]m:s.ss
  return p.reduce((acc, v) => acc * 60 + v, 0);
};
const rssMb = (pid) => Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).trim()) / 1024;

async function start() {
  const t0 = performance.now();
  const child = spawn(process.execPath, [entry, "open", repo, "--companion-port", "0", ...extra], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (c) => (out += c));
  child.stderr.on("data", (c) => (out += c));
  let link = 0;
  for (;;) {
    if (!link && /http:\/\/127\.0\.0\.1:\d+\/\?t=/.test(out)) link = performance.now() - t0;
    if (/Press Ctrl\+C/.test(out)) break;
    if (child.exitCode !== null) throw new Error(out);
    await sleep(5);
  }
  const url = new URL(/http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+/.exec(out)[0]);
  return { child, url, link, printed: () => out, t0 };
}

const INSTR = `(() => {
  const perf = (window.__perf = { ready: 0 });
  const raf = window.requestAnimationFrame.bind(window);
  const watch = () => {
    const map = document.getElementById('map');
    const stats = document.getElementById('stats');
    if (map && stats && /\\d file/.test(stats.textContent)) { perf.ready = performance.now(); return; }
    raf(watch);
  };
  raf(watch);
})();`;

const results = { repo: path.basename(repo), runs: [] };
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (let i = 0; i < runs; i++) {
    const s = await start();
    // The person's path: the link is printed, the browser opens it, the map paints.
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.addInitScript(INSTR);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const navAt = performance.now() - s.t0;
    await page.goto(s.url.href);
    await page.waitForFunction(() => window.__perf && window.__perf.ready > 0, null, { timeout: 120000 });
    const ready = await page.evaluate(() => window.__perf.ready);
    const atlasEnd = await page.evaluate(() => (performance.getEntriesByType("resource").find((e) => e.name.includes("/api/atlas")) ?? {}).responseEnd ?? 0);
    const api = new URL("/api/atlas", s.url);
    api.searchParams.set("t", s.url.searchParams.get("t"));
    const body = await (await fetch(api)).text();
    const snap = JSON.parse(body).snapshot;
    const run = {
      link: Math.round(s.link), firstMapFromStart: Math.round(navAt + ready), atlasResponseInPage: Math.round(atlasEnd), clientAfterAtlas: Math.round(ready - atlasEnd),
      bytes: Buffer.byteLength(body), gzip: zlib.gzipSync(body).length, files: snap.totals.files, truncated: snap.totals.truncated,
      serverRssMb: Math.round(rssMb(s.child.pid)),
    };
    await sleep(500);
    const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
    run.jsHeapMb = +(m.JSHeapUsedSize / 1048576).toFixed(1);
    run.nodes = m.Nodes;
    // 4x CPU throttle, reload.
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.reload();
    await page.waitForFunction(() => window.__perf && window.__perf.ready > 0, null, { timeout: 120000 });
    run.browserReady4x = Math.round(await page.evaluate(() => window.__perf.ready));
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    if (i === runs - 1) {
      await page.reload();
      await page.waitForFunction(() => window.__perf && window.__perf.ready > 0, null, { timeout: 60000 });
      // Idle: tab open with held polls, nothing changes.
      await sleep(3000);
      const c0 = cpuSec(s.child.pid);
      await sleep(idleS * 1000);
      run.idleCpuS = +(cpuSec(s.child.pid) - c0).toFixed(2);
      run.idleSeconds = idleS;
      run.idleRssMb = Math.round(rssMb(s.child.pid));
      if (pulse) {
        const tracked = execFileSync("git", ["ls-files"], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 }).split("\n").filter((f) => /\.(c|go|ts|js|h)$/.test(f));
        const picks = [];
        for (let k = 0; picks.length < 6; k += Math.floor(tracked.length / 7)) {
          const name = path.basename(tracked[k]);
          if (!picks.some((p) => path.basename(p) === name)) picks.push(tracked[k]);
        }
        const lat = [];
        for (const rel of picks) {
          const name = path.basename(rel);
          const at = Date.now();
          fs.appendFileSync(path.join(repo, rel), "\n");
          try {
            await page.waitForFunction((label) => [...document.querySelectorAll('#legend .chip')].some((c) => c.textContent === label), `Changed: ${name}`, { timeout: 15000, polling: "raf" });
            lat.push(Date.now() - at);
          } catch { lat.push(-1); }
        }
        run.pulseMs = lat;
        execFileSync("git", ["checkout", "-q", "--", ...picks], { cwd: repo });
      }
    }
    await page.close();
    s.child.kill("SIGINT");
    await new Promise((r) => s.child.once("exit", r));
    results.runs.push(run);
    console.error(JSON.stringify(run));
  }
} finally {
  await browser.close();
}
const r = results.runs;
results.median = {
  link: med(r.map((x) => x.link)), firstMapFromStart: med(r.map((x) => x.firstMapFromStart)), atlasResponseInPage: med(r.map((x) => x.atlasResponseInPage)),
  clientAfterAtlas: med(r.map((x) => x.clientAfterAtlas)), browserReady4x: med(r.map((x) => x.browserReady4x)),
};
console.log(JSON.stringify(results));
