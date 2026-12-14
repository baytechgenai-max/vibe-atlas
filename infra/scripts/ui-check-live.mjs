#!/usr/bin/env node
/**
 * Live mode in a real browser: the map lights up from file changes on disk, with no agent calls.
 *
 *   node infra/scripts/ui-check-live.mjs [cdp-port] [companion-port]
 *
 * Builds a scratch git repository, starts the built `vibe-atlas open` on it (live by default),
 * and drives headless Chrome over CDP:
 *
 * - the chip says changes show as they happen (the companion holds polls);
 * - a write on disk lights the file up in the legend; the time from the write to the chip is
 *   reported (median of 5);
 * - the overlay draws the pulse, then fades it to nothing (the frame loop stops);
 * - gitignored files, node_modules and .git stay quiet;
 * - a new file gets its own tile (list view row with a "Changed" badge) without a rescan click;
 * - the optional Claude Code hook names the tool behind a change;
 * - axe finds no serious or critical violations with a "Changed" badge, light and dark;
 * - with --no-live, a write lights nothing up.
 *
 * Any console error or exception fails the run.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (typeof WebSocket === "undefined") {
  if (process.env.VIBE_LIVE_WS_REEXEC === "1") {
    console.error("FATAL  this Node has no global WebSocket, even with --experimental-websocket.");
    process.exit(2);
  }
  const result = spawnSync(process.execPath, ["--experimental-websocket", fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, VIBE_LIVE_WS_REEXEC: "1" },
  });
  process.exit(result.status ?? 1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "..", "backend", "dist", "index.js");
const hookScript = path.join(here, "..", "..", "code", "claude-hook", "vibe-atlas-hook.mjs");
const [cdpPort = "9333", companionPort = "4471"] = process.argv.slice(2);
const CDP = `http://127.0.0.1:${cdpPort}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let checks = 0;
let failures = 0;
function check(label, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

// --- scratch repository ------------------------------------------------------------------------
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-live-ui-")));
const repo = path.join(scratch, "project");
const stateDir = path.join(scratch, "state");
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
};
const git = (...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo, stdio: "ignore" });
fs.mkdirSync(repo);
git("init", "-q", "-b", "main");
write(".gitignore", "*.log\n");
for (const name of ["a", "b", "c", "d", "e", "f", "g", "h"]) write(`src/${name}.ts`, `export const ${name} = 1;\n`.repeat(20));
write("README.md", "# project\n");
git("add", "-A");
git("commit", "-q", "-m", "init");

// --- servers -----------------------------------------------------------------------------------
const servers = [];
function start(...flags) {
  const child = spawn(process.execPath, [entry, "open", repo, "--companion-port", String(flags.shift()), ...flags], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, VIBE_ATLAS_STATE_DIR: stateDir },
  });
  servers.push(child);
  let printed = "";
  child.stdout.on("data", (chunk) => (printed += chunk));
  child.stderr.on("data", (chunk) => (printed += chunk));
  return {
    child,
    printed: () => printed,
    async url() {
      for (let i = 0; i < 150; i++) {
        const match = /http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+/.exec(printed);
        if (match && printed.includes("Press Ctrl+C")) return match[0];
        await sleep(100);
      }
      throw new Error(`the companion did not print its URL: ${printed}`);
    },
    stop() {
      child.kill();
      return new Promise((resolve) => (child.exitCode !== null ? resolve() : child.once("exit", resolve)));
    },
  };
}

function cleanup() {
  for (const child of servers) if (child.exitCode === null) child.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}

// --- CDP ---------------------------------------------------------------------------------------
async function openTab(targetUrl) {
  const response = await fetch(`${CDP}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" });
  const target = await response.json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const problems = [];
  let nextId = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      message.error ? reject(new Error(message.error.message)) : resolve(message.result);
    } else if (message.method === "Runtime.exceptionThrown") {
      problems.push(`exception: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`);
    } else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      problems.push(`console.error: ${message.params.args.map((a) => a.value ?? a.description).join(" ")}`);
    } else if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      problems.push(`log: ${message.params.entry.text} ${message.params.entry.url ?? ""}`);
    }
  };
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`cannot open the CDP socket for ${targetUrl}`));
  });
  const send = (method, params = {}) => {
    const id = ++nextId;
    socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  };
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  /** Polls `expression` until truthy; `tick` runs before each try (a rewrite while a watcher warms up). */
  const until = async (expression, what, timeout = 15_000, tick) => {
    const started = Date.now();
    let last;
    while (Date.now() - started < timeout) {
      tick?.();
      try {
        last = await evaluate(expression);
        if (last) return last;
      } catch (error) {
        last = error.message;
      }
      await sleep(tick ? 400 : 25);
    }
    throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
  };
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: targetUrl });
  const close = async () => {
    socket.close();
    await fetch(`${CDP}/json/close/${target.id}`).catch(() => undefined);
  };
  return { send, evaluate, until, problems, close };
}

const legend = "document.getElementById('legend').textContent";
const chipFor = (name) => `[...document.querySelectorAll('#legend .chip')].find((c) => c.textContent === ${JSON.stringify(`Changed: ${name}`)})`;
/** Non-transparent pixels on the overlay canvas (pulses, rings). */
const overlayInk = `(() => {
  const c = document.getElementById('overlay');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 8) n++;
  return n;
})()`;

let axeSource = null;
async function axe(tab) {
  axeSource ??= fs.readFileSync(path.join(here, "..", "..", "node_modules", "axe-core", "axe.min.js"), "utf8");
  await tab.send("Runtime.evaluate", { expression: axeSource });
  return tab.evaluate(`axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } })
    .then((r) => r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id + " (" + v.nodes.length + ")"))`);
}

const tabs = [];
try {
  await fetch(`${CDP}/json/version`).catch(() => {
    throw new Error(`no Chrome with remote debugging on ${CDP}`);
  });
  const live = start(Number(companionPort));
  const base = await live.url();
  check("open prints that live mode is on", /Live mode: files pulse as they change/.test(live.printed()), live.printed().split("\n").find((l) => l.startsWith("Live")));

  // --- treemap tab -----------------------------------------------------------------------------
  const tab = await openTab(base);
  tabs.push(tab);
  await tab.until("document.getElementById('message').hidden === true && !!document.getElementById('map')", "the map");
  await tab.until("document.getElementById('live-status').dataset.health === 'live'", "the Live chip");
  check("the chip says changes show as they happen", (await tab.evaluate("document.getElementById('live-status').title")) === "Changes show as they happen.");

  // Warm-up: FSEvents can drop the first events of a new watcher; rewrite until one shows.
  let n = 0;
  await tab.until(chipFor("a.ts"), "the first pulse", 20_000, () => write("src/a.ts", `export const a = ${++n};\n`));
  check("a write on disk lights the file up, with no agent call", true, `after ${n} write(s)`);

  // Latency: write, then watch the legend. Median of 5 distinct files.
  const latencies = [];
  for (const name of ["b", "c", "d", "e", "f"]) {
    const at = Date.now();
    write(`src/${name}.ts`, `export const ${name} = 2;\n`);
    await tab.until(chipFor(`${name}.ts`), `the pulse for ${name}.ts`, 10_000);
    latencies.push(Date.now() - at);
  }
  const sorted = [...latencies].sort((x, y) => x - y);
  check("write → pulse on screen is quick (median under 1.5 s)", sorted[2] < 1500, `median ${sorted[2]} ms, all ${latencies.join(", ")} ms`);

  // The overlay draws the pulse, then fades it out completely.
  const inkNow = await tab.evaluate(overlayInk);
  check("the overlay draws the pulses", inkNow > 0, `${inkNow} px`);
  await tab.until(`${overlayInk} === 0`, "the pulses to fade out", 12_000);
  check("pulses fade to nothing (no lingering marks, the frame loop can stop)", true);

  // Quiet paths: gitignored, dependencies, .git; then a sentinel.
  write("debug.log", "noise\n");
  write("node_modules/pkg/index.js", "noise\n");
  git("branch", "side");
  write("src/g.ts", "export const g = 3;\n");
  await tab.until(chipFor("g.ts"), "the sentinel pulse");
  const token = new URL(base).searchParams.get("t");
  const listed = await (await fetch(`${new URL(base).origin}/api/highlights?t=${token}`)).json();
  const changed = listed.highlights.filter((h) => h.kind === "changed").map((h) => h.path);
  check("gitignored files, node_modules and .git stay quiet", !changed.some((p) => /debug\.log|node_modules|\.git\//.test(p)), changed);

  // The Claude Code hook names the tool.
  const hookInput = JSON.stringify({ tool_name: "Edit", cwd: repo, tool_input: { file_path: "src/h.ts" } });
  await tab.until(
    `${chipFor("h.ts")}?.title.includes("Edit")`,
    "the hook's tool name on the pulse",
    15_000,
    () => {
      write("src/h.ts", `export const h = ${++n};\n`);
      spawnSync(process.execPath, [hookScript], { input: hookInput, env: { ...process.env, VIBE_ATLAS_STATE_DIR: stateDir } });
    },
  );
  check("the Claude Code hook names the tool behind the change", true, await tab.evaluate(`${chipFor("h.ts")}.title`));
  check("treemap tab: no console errors", tab.problems.length === 0, tab.problems);

  // --- list view, new file ---------------------------------------------------------------------
  for (const theme of ["dark", "light"]) {
    const list = await openTab(`${base}&ui=list&theme=${theme}&focus=src`); // the list shows one folder
    tabs.push(list);
    await list.until("!!document.getElementById('list')", "the list view");
    const file = `src/new-${theme}.ts`;
    write(file, "export const fresh = true;\n");
    await list.until(
      `[...document.querySelectorAll('.list-row')].some((r) => r.textContent.includes('new-${theme}.ts'))`,
      `a row for the new file (${theme})`,
      20_000,
    );
    check(`(${theme}) a new file gets its own tile without a rescan`, true);
    const badge = await list.until(
      `document.querySelector('.list-badge[data-kind="changed"]')?.textContent`,
      `a Changed badge (${theme})`,
    );
    check(`(${theme}) the list view marks it Changed`, badge === "Changed", badge);
    const violations = await axe(list);
    check(`(${theme}) axe: no serious or critical violations with a Changed badge`, violations.length === 0, violations);
    check(`(${theme}) list tab: no console errors`, list.problems.length === 0, list.problems);
  }
  for (const t of tabs.splice(0)) await t.close();
  await live.stop();
  check("the hook's state file is removed on exit", fs.readdirSync(stateDir).length === 0, fs.readdirSync(stateDir));

  // --- --no-live -------------------------------------------------------------------------------
  const quiet = start(Number(companionPort) + 1, "--no-live");
  const quietUrl = await quiet.url();
  check("--no-live prints no live line", !/Live mode/.test(quiet.printed()));
  const off = await openTab(quietUrl);
  tabs.push(off);
  await off.until("document.getElementById('live-status').dataset.health === 'live'", "the Live chip (no live mode)");
  for (let i = 0; i < 5; i++) {
    write("src/a.ts", `export const a = ${100 + i};\n`);
    await sleep(300);
  }
  check("--no-live: writes light nothing up", !(await off.evaluate(legend)).includes("Changed"), await off.evaluate(legend));
  await quiet.stop();
} catch (error) {
  check("script", false, error.message);
} finally {
  for (const t of tabs) await t.close().catch(() => {});
  cleanup();
}

console.log(`\n${checks - failures}/${checks} checks passed.`);
process.exit(failures === 0 ? 0 : 1);
