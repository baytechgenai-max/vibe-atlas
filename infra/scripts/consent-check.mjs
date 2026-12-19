#!/usr/bin/env node
/**
 * The map in a host that asks the user before every tool call a view makes (Open WebUI 0.14.3
 * shows "Tool call: … Cancel / Confirm" with the arguments; Claude and ChatGPT may gate or
 * rate-limit view calls too). Our own MCP Apps host (`infra/host-check`, `mode=consent`) plays that
 * host: each `atlas_data` / `file_preview` call from the view is a prompt, answered by a stand-in
 * user after a delay (approve or decline), or not asked at all (`ask=0`). Headless Chrome via
 * playwright-core (channel "chrome", a fresh temporary profile).
 *
 * Per scenario, the prompts the user saw before opting in, and in every prompt's arguments no
 * absolute path:
 *   A. server with --live, the user declines: one prompt, then "Live updates paused … Resume";
 *      Resume (the user opts in) polls again and is Live.
 *   B. server with --live, the user approves after 3 s (reading the dialog): one prompt, then paused
 *      with "This host asks you to approve each update"; nothing more in 30 s.
 *   C. same, and the host strips `_meta`: the map read is the one prompt; no poll after it.
 *   D. server with --live, a host that asks nobody: polls keep going, and a file written on disk
 *      lights up on the map (the first-run moment in Claude and the basic host).
 *   E. server without --live: no call at all, the chip offers "Live off — Turn on"; a pushed agent
 *      result still lights the map; Turn on starts polling.
 *
 *   bun run build && (cd infra/host-check && bun run build)
 *   node infra/scripts/consent-check.mjs [--quick]
 *
 * `--quick` waits 12 s instead of 30 s per "nothing more is asked" window.
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "..", "backend", "dist", "index.js");
const harness = path.join(here, "..", "host-check", "dist");
const quick = process.argv.includes("--quick");
const QUIET_MS = quick ? 12_000 : 30_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadPlaywright() {
  for (const base of [import.meta.url, path.join(process.cwd(), "x.js"), path.join(os.homedir(), "x.js")]) {
    try {
      return createRequire(base)("playwright-core");
    } catch {
      // next
    }
  }
  console.error("FATAL  playwright-core not found (npm i -D playwright-core, or set NODE_PATH).");
  process.exit(2);
}
const { chromium } = loadPlaywright();
for (const need of [entry, path.join(harness, "index.html")]) {
  if (!fs.existsSync(need)) {
    console.error(`FATAL  ${need} is missing: run \`bun run build\` and \`(cd infra/host-check && bun run build)\` first.`);
    process.exit(2);
  }
}

let checks = 0;
let failures = 0;
function check(label, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

// --- scratch repository ------------------------------------------------------------------------
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-consent-")));
const repo = path.join(scratch, "shop");
fs.mkdirSync(path.join(repo, "src"), { recursive: true });
for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(repo, "src", `part${i}.ts`), `export const v${i} = ${i};\n`.repeat(5 + i * 3));
fs.writeFileSync(path.join(repo, "README.md"), "# Shop\n");
const git = (...args) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
git("init", "-q", "-b", "main");
git("add", "-A");
git("-c", "user.name=check", "-c", "user.email=check@example.invalid", "commit", "-q", "-m", "init");

// --- servers -----------------------------------------------------------------------------------
const children = [];
const token = `consent-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;

/** Serves the built harness on a free loopback port. */
async function serveHarness() {
  const server = http.createServer((req, res) => {
    const file = path.join(harness, decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "") || "index.html");
    if (!file.startsWith(harness) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      const index = path.join(harness, "index.html");
      res.writeHead(200, { "content-type": "text/html" }).end(fs.readFileSync(index));
      return;
    }
    res.writeHead(200, { "content-type": file.endsWith(".js") ? "text/javascript" : "text/html" }).end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

async function freePort() {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function startServer(origin, extra) {
  const port = await freePort();
  const child = spawn(process.execPath, [entry, "--http", "--port", String(port), "--root", repo, "--no-companion", "--allow-origin", origin, "--token", token, ...extra], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 200; i++) {
    const up = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "GET" }).then(() => true, () => false);
    if (up) return { url: `http://127.0.0.1:${port}/mcp`, log: () => log };
    await sleep(100);
  }
  throw new Error(`server on ${port} did not start: ${log}`);
}

const site = await serveHarness();
const origin = `http://127.0.0.1:${site.address().port}`;
const live = await startServer(origin, ["--live"]);
const plain = await startServer(origin, []);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-consent-chrome-"));
const context = await chromium.launchPersistentContext(profile, { channel: "chrome", headless: true, viewport: { width: 1280, height: 900 } });

function cleanup() {
  for (const child of children) child.kill("SIGTERM");
  site.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}

/** Every string anywhere in `value`. */
function strings(value) {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}
const absolute = (prompts) =>
  prompts.flatMap((p) => strings(p.args)).filter((text) => path.isAbsolute(text) || text.includes(scratch) || /^[A-Za-z]:[\\/]/.test(text));

/** Opens the harness in `mode=consent` with `query`, and returns helpers for the page and the view. */
async function open(server, query) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const url = `${origin}/?server=${encodeURIComponent(server.url)}&token=${token}&mode=consent&${query}`;
  await page.goto(url);
  await page.waitForFunction(() => window.__atlas !== undefined, null, { timeout: 60_000 });
  let frame;
  for (let i = 0; i < 100 && !frame; i++) {
    frame = page.frames().find((f) => f !== page.mainFrame());
    if (!frame) await sleep(100);
  }
  const inView = (fn, arg) => frame.evaluate(fn, arg);
  const view = () =>
    inView(() => {
      const chip = document.getElementById("live-status");
      const button = document.getElementById("live-retry");
      return {
        health: chip?.dataset.health ?? null,
        chipShown: chip ? !chip.hidden : false,
        button: button && !button.hidden ? button.textContent.trim() : null,
        buttonLabel: button?.getAttribute("aria-label") ?? null,
        notice: document.getElementById("notice")?.hidden === false ? document.getElementById("notice").textContent.trim() : "",
        stats: document.getElementById("stats")?.textContent.trim() ?? "",
        legend: [...document.querySelectorAll("#legend .chip")].map((c) => c.title || c.textContent.trim()),
      };
    });
  const prompts = () => page.evaluate(() => window.__prompts.map((p) => ({ ...p })));
  const drawn = async () => {
    for (let i = 0; i < 150; i++) {
      const state = await view().catch(() => null);
      if (state && /\d+ files?/.test(state.stats)) return state;
      await sleep(100);
    }
    return view();
  };
  /** Waits until `ok(state)` holds inside the view, up to `ms`. */
  const until = async (ok, ms = 15_000) => {
    const deadline = Date.now() + ms;
    let state = await view();
    while (!ok(state) && Date.now() < deadline) {
      await sleep(150);
      state = await view();
    }
    return state;
  };
  return { page, frame, view, prompts, drawn, until, errors };
}

const summary = {};
try {
  // A. --live, the user declines the first call.
  {
    const s = await open(live, "answer=decline&delay=400");
    await s.drawn();
    const paused = await s.until((v) => v.button !== null);
    await sleep(QUIET_MS);
    const before = await s.prompts();
    const state = await s.view();
    summary.A = before.length;
    check("A. --live, user declines: one prompt before opting in", before.length === 1, before.map((p) => p.name));
    check("A. the view says it paused and offers Resume (not Retry)", state.button === "Live updates paused — Resume" && state.buttonLabel === "Resume live updates" && !state.chipShown, state);
    check("A. the note names the host's refusal", /Live updates paused\..*cancelled/i.test(paused.notice), paused.notice);
    await s.page.evaluate(() => window.__gate({ answer: "approve", delayMs: 300 }));
    await s.frame.click("#live-retry");
    const resumed = await s.until((v) => v.health === "live");
    await sleep(quick ? 9_000 : 20_000);
    const after = await s.prompts();
    check("A. Resume (the user opts in) polls again and is Live", resumed.health === "live" && after.length >= before.length + 2, { health: resumed.health, prompts: after.length });
    check("A. no absolute path in any prompt's arguments", absolute(after).length === 0, absolute(after));
    check("A. every view call names the folder '.'", after.every((p) => p.args.path === "."), [...new Set(after.map((p) => p.args.path))]);
    check("A. no page error", s.errors.length === 0, s.errors);
    await s.page.close();
  }

  // B. --live, the user approves after reading the dialog for 3 s.
  {
    const s = await open(live, "answer=approve&delay=3000");
    await s.drawn();
    const paused = await s.until((v) => v.button !== null, 20_000);
    await sleep(QUIET_MS);
    const prompts = await s.prompts();
    summary.B = prompts.length;
    check("B. --live, user approves after 3 s: one prompt before opting in", prompts.length === 1, prompts.map((p) => `${p.name} ${Math.round(p.settledMs)} ms`));
    check("B. then paused, saying the host asks before each update", paused.button === "Live updates paused — Resume" && /approve each update/.test(paused.notice), paused);
    check("B. no absolute path in the prompt's arguments", absolute(prompts).length === 0, absolute(prompts));
    await s.page.close();
  }

  // C. --live, approves after 3 s, and the host strips _meta: the map read is the one prompt.
  {
    const s = await open(live, "answer=approve&delay=3000&strip_meta=1");
    const drawn = await s.drawn();
    const paused = await s.until((v) => v.button !== null, 20_000);
    await sleep(QUIET_MS);
    const prompts = await s.prompts();
    summary.C = prompts.length;
    check("C. stripped _meta: the map is drawn from one approved read", /\d+ files?/.test(drawn.stats), drawn.stats);
    check("C. one prompt in all (the map read), no poll after it", prompts.length === 1 && prompts[0].args.highlights_only === undefined, prompts.map((p) => p.args));
    check("C. paused with the host-asks note", paused.button === "Live updates paused — Resume" && /approve each update/.test(paused.notice), paused);
    check("C. no absolute path in the prompt's arguments", absolute(prompts).length === 0, absolute(prompts));
    await s.page.close();
  }

  // D. --live, a host that asks nobody: the poll keeps going and a write on disk lights up.
  {
    const s = await open(live, "ask=0");
    await s.drawn();
    const first = await s.until((v) => v.health === "live", 20_000);
    check("D. host that asks nobody: Live", first.health === "live", first);
    fs.writeFileSync(path.join(repo, "src", "part3.ts"), "export const v3 = 'edited by the agent';\n".repeat(20));
    const lit = await s.until((v) => v.legend.some((t) => /part3\.ts/.test(t)) || /Changed/.test(v.legend.join(" ")), 30_000);
    await sleep(9_000); // two more polls at the 4 s cadence
    const calls = await s.prompts();
    summary.D = calls.length;
    check("D. a file written on disk lights up on the map with no agent call", lit.legend.some((t) => /part3\.ts/.test(t)) || /Changed/.test(lit.legend.join(" ")), lit.legend.slice(0, 6));
    check("D. polls kept going (at least 3 view calls)", calls.length >= 3, calls.length);
    check("D. no absolute path in any call's arguments", absolute(calls).length === 0, absolute(calls));
    git("checkout", "--", "src/part3.ts");
    await s.page.close();
  }

  // E. no --live: nothing to poll for; the agent's pushed result still lights the map; Turn on polls.
  {
    const s = await open(plain, "answer=decline&delay=400");
    await s.drawn();
    const standby = await s.until((v) => v.button !== null);
    await sleep(QUIET_MS);
    const before = await s.prompts();
    summary.E = before.length;
    check("E. no --live: no prompt at all before opting in", before.length === 0, before.map((p) => p.name));
    check("E. the chip offers Turn on", standby.button === "Live off — Turn on" && standby.buttonLabel === "Turn on live updates", standby);
    await s.page.evaluate(() => window.__agent("src/part5.ts"));
    const pushed = await s.until((v) => v.legend.some((t) => /part5\.ts/.test(t)));
    const afterPush = await s.prompts();
    check("E. a pushed agent result lights the file with no view call", pushed.legend.some((t) => /part5\.ts/.test(t)) && afterPush.length === 0, { legend: pushed.legend.slice(0, 4), prompts: afterPush.length });
    await s.page.evaluate(() => window.__gate({ answer: "approve", delayMs: 200 }));
    await s.frame.click("#live-retry");
    const on = await s.until((v) => v.health === "live");
    await sleep(quick ? 9_000 : 12_000);
    const after = await s.prompts();
    check("E. Turn on starts polling and is Live", on.health === "live" && after.length >= 2, { health: on.health, prompts: after.length });
    check("E. no absolute path in any prompt's arguments", absolute(after).length === 0, absolute(after));
    await s.page.close();
  }
} catch (error) {
  check("no unexpected error", false, String(error?.stack ?? error));
} finally {
  await context.close();
  fs.rmSync(profile, { recursive: true, force: true });
  cleanup();
}

console.log(`prompts before opting in: ${JSON.stringify(summary)}`);
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
