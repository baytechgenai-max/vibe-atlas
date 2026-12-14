#!/usr/bin/env node
/**
 * Live mode cost on a real repository: CPU (server plus every git it runs) and peak RSS, idle and
 * through bursts, with a browser tab emulated (one map read, held highlight polls, the view's
 * throttled map refresh after changes).
 *
 *   node infra/scripts/live-bench.mjs <scratch-git-repo> [--mode events|poll] [--idle 30] [--back 300]
 *
 * The repository is written to (bursts: npm-install-sized writes into node_modules, a checkout
 * of an older commit and back, a formatter touching 2,000 tracked files, an agent's trickle of
 * edits). Use a throwaway clone, never a working copy you care about. It is reset with
 * `git checkout -- . && git clean -fdq` (node_modules/bench-* removed) after each run.
 *
 * Each scenario is one run of the built CLI under /usr/bin/time, so the CPU includes git
 * children; a control run (start, warm up, stop) is subtracted.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "..", "backend", "dist", "index.js");
const args = process.argv.slice(2);
const repo = path.resolve(args[0] ?? "");
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const mode = flag("--mode", "");
const idleSeconds = Number(flag("--idle", "30"));
/** How many commits back the checkout burst goes (fewer on a short synthetic history). */
const back = Number(flag("--back", "300"));
if (!fs.existsSync(path.join(repo, ".git"))) {
  console.error("usage: node infra/scripts/live-bench.mjs <scratch-git-repo> [--mode events|poll] [--idle 30]");
  process.exit(2);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const git = (...a) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...a], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 });

const branch = git("rev-parse", "--abbrev-ref", "HEAD").trim();
function reset() {
  git("checkout", "-q", "-f", branch);
  git("checkout", "-q", "--", ".");
  git("clean", "-fdq", "-e", "node_modules");
  fs.rmSync(path.join(repo, "node_modules", "bench-burst"), { recursive: true, force: true });
}

/** Starts the CLI under /usr/bin/time; returns helpers and a promise of the totals. */
async function startRun(extraArgs, env = {}) {
  const child = spawn("/usr/bin/time", ["-l", process.execPath, entry, "open", repo, "--companion-port", "0", ...extraArgs], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, VIBE_ATLAS_LIVE_STATS: "1", ...(mode ? { VIBE_ATLAS_LIVE_MODE: mode } : {}), ...env },
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (c) => (out += c));
  child.stderr.on("data", (c) => (err += c));
  const started = performance.now();
  for (;;) {
    if (/Press Ctrl\+C/.test(out)) break;
    if (child.exitCode !== null) throw new Error(`exited: ${out}${err}`);
    await sleep(20);
  }
  const ready = performance.now() - started;
  const url = new URL(/http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+/.exec(out)[0]);
  const nodePid = Number(execFileSync("pgrep", ["-P", String(child.pid)], { encoding: "utf8" }).trim().split("\n")[0]);
  let peakRss = 0;
  const sampler = setInterval(() => {
    try {
      const kb = Number(execFileSync("ps", ["-o", "rss=", "-p", String(nodePid)], { encoding: "utf8" }).trim());
      if (kb > peakRss) peakRss = kb;
    } catch {}
  }, 500);
  const api = (p, extra = {}) => {
    const u = new URL(p, url);
    u.searchParams.set("t", url.searchParams.get("t"));
    for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
    return u;
  };

  // A tab: one map read, then held highlight polls; after fresh pulses, a throttled map refresh.
  let tabOn = true;
  let etag = null;
  let lastRefresh = 0;
  let refreshTimer = null;
  let refreshes = 0;
  let latest = [];
  const seen = new Map();
  await fetch(api("/api/atlas"));
  const tab = (async () => {
    while (tabOn) {
      try {
        const r = await fetch(api("/api/highlights", etag ? { wait: "25000" } : {}), { headers: etag ? { "If-None-Match": etag } : {} });
        if (r.status === 200) {
          etag = r.headers.get("ETag");
          latest = (await r.json()).highlights;
          let fresh = false;
          for (const h of latest) if (h.kind === "changed" && seen.get(h.path) !== h.at) (seen.set(h.path, h.at), (fresh = true));
          if (fresh && !refreshTimer) {
            const wait = Math.max(1500, lastRefresh + 10_000 - Date.now());
            refreshTimer = setTimeout(async () => {
              refreshTimer = null;
              lastRefresh = Date.now();
              refreshes++;
              await fetch(api("/api/atlas", { rescan: "1" })).catch(() => {});
            }, wait);
          }
        }
      } catch {
        await sleep(200);
      }
      await sleep(50);
    }
  })();
  const waitFor = async (pred, timeout = 120_000) => {
    const t0 = performance.now();
    while (!pred(latest)) {
      if (performance.now() - t0 > timeout) throw new Error("timed out");
      await sleep(25);
    }
    return performance.now() - t0;
  };

  return {
    ready,
    waitFor,
    changed: () => latest.filter((h) => h.kind === "changed").map((h) => h.path),
    refreshes: () => refreshes,
    async stop() {
      tabOn = false;
      clearTimeout(refreshTimer);
      clearInterval(sampler);
      const exited = new Promise((resolve) => child.once("exit", resolve));
      process.kill(nodePid, "SIGTERM");
      await exited;
      await tab.catch(() => {});
      const real = Number(/([\d.]+) real/.exec(err)?.[1]);
      const user = Number(/([\d.]+) user/.exec(err)?.[1]);
      const sys = Number(/([\d.]+) sys/.exec(err)?.[1]);
      const stats = /live stats: (\{.*\})/.exec(err)?.[1];
      return { real, cpu: user + sys, peakRssMb: Math.round(peakRss / 1024), stats: stats ? JSON.parse(stats) : null, log: err };
    },
  };
}

const sentinel = (name) => {
  fs.writeFileSync(path.join(repo, name), `sentinel ${Date.now()}\n`);
};
async function warm(run) {
  // FSEvents may drop events while a new stream starts: rewrite a sentinel until it pulses.
  for (let i = 0; ; i++) {
    sentinel("zz-live-bench-warm.md");
    try {
      await run.waitFor((list) => list.some((h) => h.path === "zz-live-bench-warm.md"), 1500);
      return;
    } catch {
      if (i > 20) throw new Error("the watcher never reported the warm-up file");
    }
  }
}

const results = [];
function report(name, run, totals, extra = {}) {
  results.push({ name, readyMs: Math.round(run.ready), cpuS: totals.cpu, realS: totals.real, peakRssMb: totals.peakRssMb, ...extra, stats: totals.stats });
  console.log(JSON.stringify(results.at(-1)));
}

const tracked = Number(git("ls-files").split("\n").length - 1);
console.log(`repo ${repo}: ${tracked} tracked files; mode ${mode || "auto"}; load ${execFileSync("uptime", { encoding: "utf8" }).trim()}`);
reset();

// Control and idle: no-live vs live, same idle time with a tab open.
for (const [name, flags] of [["idle, --no-live", ["--no-live"]], ["idle, live", []]]) {
  const run = await startRun(flags);
  await sleep(idleSeconds * 1000);
  const totals = await run.stop();
  report(name, run, totals, { idleS: idleSeconds, cpuPctOfCore: +(100 * totals.cpu / totals.real).toFixed(2) });
}

// Bursts: one run each, after a warm-up; the end is a sentinel write showing up as a pulse.
const scenarios = {
  "npm install (20,000 files into node_modules)": () => {
    for (let i = 0; i < 20_000; i++) {
      const dir = path.join(repo, "node_modules", "bench-burst", `pkg${i % 400}`);
      if (i < 400) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `f${i}.js`), "module.exports = 1;\n");
    }
  },
  "checkout of an older commit and back": () => {
    git("checkout", "-q", `HEAD~${back}`);
    git("checkout", "-q", "-");
  },
  "formatter (2,000 tracked files edited)": () => {
    const files = git("ls-files", "*.ts").split("\n").filter(Boolean).slice(0, 2000);
    for (const f of files) fs.appendFileSync(path.join(repo, f), "\n");
  },
  "agent trickle (20 edits, 300 ms apart)": async () => {
    const files = git("ls-files", "*.ts").split("\n").filter(Boolean).slice(100, 120);
    for (const f of files) {
      fs.appendFileSync(path.join(repo, f), "// edit\n");
      await sleep(300);
    }
  },
};
const touched = Number(git("diff", "--name-only", `HEAD~${back}`).split("\n").length - 1);
let control = 0;
for (const [name, burst] of [["control (start, warm up, stop)", () => {}], ...Object.entries(scenarios)]) {
  reset();
  const run = await startRun([]);
  await warm(run);
  const t0 = performance.now();
  await burst();
  const burstMs = performance.now() - t0;
  sentinel("zz-live-bench-done.md");
  const settleMs = await run.waitFor((list) => list.some((h) => h.path === "zz-live-bench-done.md")).catch(() => -1); // -1: never pulsed
  const pulsing = run.changed().length;
  await sleep(12_000); // let the view's throttled map refresh run, as it would in a tab
  const totals = await run.stop();
  if (name.startsWith("control")) control = totals.cpu;
  report(name, run, totals, { cpuOverControlS: +(totals.cpu - control).toFixed(2), burstMs: Math.round(burstMs), settleAfterBurstMs: Math.round(settleMs), pulsingAtEnd: pulsing, mapRefreshes: run.refreshes(), ...(name.startsWith("checkout") ? { filesTouched: touched } : {}) });
}
reset();
console.log("done");
