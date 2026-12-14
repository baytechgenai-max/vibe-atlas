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
 * - a fresh tab says in the note bar that edits will light up, until the first pulse;
 * - a write on disk lights the file up in the legend; the time from the write to the chip is
 *   reported (median of 5);
 * - the overlay draws the pulse, then fades it to nothing (the frame loop stops);
 * - gitignored files, node_modules and .git stay quiet;
 * - a new file gets its own tile (list view row with a "Changed" badge) without a rescan click;
 * - the optional Claude Code hook names the tool behind a change; its Read and Grep light their
 *   files in the reading color, which fade out and leave the legend on their own;
 * - axe finds no serious or critical violations with a "Changed" badge, light and dark;
 * - with --no-live, a write lights nothing up;
 * - a pulsed micro tile (about 2 px) is unmistakable in every color mode, light and dark: the
 *   canvas is sampled around it for the beacon's white core, its dark halo and enough changed
 *   pixels, and the folder around it is outlined (reduced motion, so the mark holds still).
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
const start = (...flags) => startAt(repo, ...flags);
function startAt(dir, ...flags) {
  const child = spawn(process.execPath, [entry, "open", dir, "--companion-port", String(flags.shift()), ...flags], {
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
async function openTab(targetUrl, { reducedMotion = false } = {}) {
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
  if (reducedMotion) await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Page.navigate", { url: targetUrl });
  const close = async () => {
    socket.close();
    await fetch(`${CDP}/json/close/${target.id}`).catch(() => undefined);
  };
  return { send, evaluate, until, problems, close };
}

const legend = "document.getElementById('legend').textContent";
/** The note bar (scan notes, a pause reason, the first-run hint) and its text. */
const noticeShown = "document.getElementById('notice').hidden === false";
const noticeText = "document.querySelector('#notice .notice-text').textContent";
const FIRST_RUN_HINT = "Live: edits in this folder will light up here.";
const chipFor = (name) => `[...document.querySelectorAll('#legend .chip')].find((c) => c.textContent === ${JSON.stringify(`Changed: ${name}`)})`;
const readChipFor = (name) => `[...document.querySelectorAll('#legend .chip')].find((c) => c.textContent === ${JSON.stringify(`Reading: ${name}`)})`;
/** Overlay pixels in the reading blue (#5b8cff), told apart from the write cyan (#22d3ee) by green. */
const readingInk = `(() => {
  const c = document.getElementById('overlay');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 40 && d[i + 2] > 200 && d[i + 1] > 100 && d[i + 1] < 175 && d[i] < 140) n++;
  return n;
})()`;
/** Non-transparent pixels on the overlay canvas (pulses, rings). */
const overlayInk = `(() => {
  const c = document.getElementById('overlay');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 8) n++;
  return n;
})()`;

/**
 * Samples the canvas around a pulsed micro tile (the only pulse on the map): finds the beacon by
 * its white core on the overlay, then counts, within 16 CSS px of it, overlay pixels in the dark
 * halo and composite pixels that differ clearly from the map under them (RGB distance > 90).
 * `folder` says the overlay also draws well away from the beacon (the outlined folder). Null
 * until the beacon is drawn.
 */
const microSample = `(() => {
  const o = document.getElementById('overlay'), m = document.getElementById('map');
  const W = o.width, H = o.height, dpr = W / o.clientWidth;
  const od = o.getContext('2d').getImageData(0, 0, W, H).data;
  const md = m.getContext('2d').getImageData(0, 0, W, H).data;
  let sx = 0, sy = 0, core = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (od[i + 3] > 230 && od[i] > 235 && od[i + 1] > 235 && od[i + 2] > 235) { sx += x; sy += y; core++; }
  }
  if (core === 0) return null;
  const cx = Math.round(sx / core), cy = Math.round(sy / core), r = Math.round(16 * dpr);
  let halo = 0, changed = 0, far = 0;
  for (let y = Math.max(0, cy - r); y < Math.min(H, cy + r); y++) for (let x = Math.max(0, cx - r); x < Math.min(W, cx + r); x++) {
    const i = (y * W + x) * 4, a = od[i + 3] / 255;
    if (od[i + 3] > 150 && od[i] + od[i + 1] + od[i + 2] < 120) halo++;
    const dr = (od[i] - md[i]) * a, dg = (od[i + 1] - md[i + 1]) * a, db = (od[i + 2] - md[i + 2]) * a;
    if (Math.hypot(dr, dg, db) > 90) changed++;
  }
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    if (od[(y * W + x) * 4 + 3] > 100 && Math.hypot(x - cx, y - cy) > 40 * dpr) far++;
  }
  return { core, halo: Math.round(halo / dpr / dpr), changed: Math.round(changed / dpr / dpr), folder: far > 100, at: [cx / dpr, cy / dpr] };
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
  // First run: until something changes, the note bar says the still map is waiting for edits.
  const hint = await tab.until(`${noticeShown} && ${noticeText}`, "the first-run hint");
  check("first run: the note bar says edits will light up here", hint === FIRST_RUN_HINT, hint);

  // Warm-up: FSEvents can drop the first events of a new watcher; rewrite until one shows.
  let n = 0;
  await tab.until(chipFor("a.ts"), "the first pulse", 20_000, () => write("src/a.ts", `export const a = ${++n};\n`));
  check("a write on disk lights the file up, with no agent call", true, `after ${n} write(s)`);
  await tab.until(`!${noticeShown}`, "the first-run hint to go after the first pulse", 5_000);
  check("the first-run hint goes after the first pulse", true);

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

  // The hook's reads: what Claude reads and searches lights up in the reading color, then fades.
  await tab.until(`${overlayInk} === 0`, "earlier pulses to fade", 12_000);
  const readHook = (tool, toolInput, toolResponse) =>
    spawnSync(process.execPath, [hookScript], {
      input: JSON.stringify({ hook_event_name: "PostToolUse", tool_name: tool, cwd: repo, tool_input: toolInput, ...(toolResponse ? { tool_response: toolResponse } : {}) }),
      env: { ...process.env, VIBE_ATLAS_STATE_DIR: stateDir },
    }).status;
  const readAt = Date.now();
  const statuses = [
    readHook("Read", { file_path: "src/b.ts" }),
    readHook("Grep", { pattern: "export" }, { mode: "files_with_matches", filenames: ["src/c.ts", "src/d.ts"], numFiles: 2 }),
  ];
  await tab.until(`${readChipFor("d.ts")}?.title.includes("Grep")`, "the hook's reads in the legend", 10_000);
  const readMs = Date.now() - readAt;
  const readTitles = await tab.evaluate(`[${["b.ts", "c.ts", "d.ts"].map((f) => `${readChipFor(f)}?.title`).join(",")}]`);
  check(
    "the hook's Read and Grep light their files as Reading, named after the tool",
    statuses.every((s) => s === 0) && readTitles[0]?.endsWith("— Read") && readTitles[2]?.endsWith("— Grep"),
    `${readTitles.join(" | ")}; ${readMs} ms from the first hook run`,
  );
  const blue = await tab.evaluate(readingInk);
  check("the overlay draws them in the reading color (not the write cyan)", blue > 0, `${blue} px`);
  await tab.until(`${overlayInk} === 0`, "the reads to fade out", 12_000);
  check("reads fade to nothing on their own", true, `${Date.now() - readAt} ms after the reads`);
  await tab.until(`!${readChipFor("b.ts")}`, "the reads to leave the legend", 20_000);
  check("the server drops the reads (they leave the legend)", true);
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
  check("--no-live: no first-run hint", !(await off.evaluate(`${noticeShown} && ${noticeText}`)), await off.evaluate(noticeText));
  await quiet.stop();

  // --- a pulsed micro tile is unmistakable, in every color mode and both themes --------------
  // A repository where one file is a ~2 px tile next to huge ones; it is the only pulse, so the
  // beacon's white core finds it. Reduced motion: the strong static mark, no flash or ripple.
  const microRepo = path.join(scratch, "micro");
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(microRepo, rel)), { recursive: true });
    fs.writeFileSync(path.join(microRepo, rel), text);
  };
  const microGit = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: microRepo, stdio: "ignore" });
  fs.mkdirSync(microRepo);
  for (let i = 0; i < 4; i++) put(`big/b${i}.ts`, `export const b${i} = 1;\n`.repeat(60_000));
  for (let i = 0; i < 3; i++) put(`pkg/other/o${i}.ts`, `export const o${i} = 1;\n`.repeat(3_000));
  put("pkg/tiny/t.ts", "export const t = 1;\n");
  microGit("init", "-q", "-b", "main");
  microGit("add", "-A");
  microGit("commit", "-q", "-m", "init");
  // 1 line of 249,001: about 3.5 px² of a 1280 px wide map, so a tile under 2 px on a side.
  const micro = startAt(microRepo, Number(companionPort) + 2);
  const microUrl = await micro.url();
  let m = 0;
  for (const theme of ["dark", "light"]) {
    for (const color of ["language", "churn", "age"]) {
      const view = await openTab(`${microUrl}&theme=${theme}&color=${color}`, { reducedMotion: true });
      tabs.push(view);
      await view.until("document.getElementById('message').hidden === true && !!document.getElementById('map')", "the micro map");
      await view.until(
        `[...document.querySelectorAll('#legend .chip')].some((c) => c.textContent === "Changed: t.ts")`,
        `the micro pulse (${theme}, ${color})`,
        20_000,
        () => put("pkg/tiny/t.ts", `export const t = ${++m};\n`),
      );
      const sample = await view.until(microSample, `the micro beacon on the canvas (${theme}, ${color})`, 5_000);
      check(
        `(${theme}, ${color}) a pulsed ~2 px tile is unmistakable: white core, dark halo, a beacon far bigger than the tile, its folder outlined`,
        sample.core >= 4 && sample.halo >= 30 && sample.changed >= 250 && sample.folder,
        { ...sample, tileArea: "≈3.5 px²" },
      );
      check(`(${theme}, ${color}) micro tab: no console errors`, view.problems.length === 0, view.problems);
      await view.close();
      tabs.splice(tabs.indexOf(view), 1);
    }
  }
  await micro.stop();
} catch (error) {
  check("script", false, error.message);
} finally {
  for (const t of tabs) await t.close().catch(() => {});
  cleanup();
}

console.log(`\n${checks - failures}/${checks} checks passed.`);
process.exit(failures === 0 ? 0 : 1);
