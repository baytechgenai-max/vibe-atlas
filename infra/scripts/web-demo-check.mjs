/**
 * Checks the static web demo in headless Chrome: the real view renders the snapshot, the
 * scripted session reaches the map (legend chips for the files it touches change over time), a
 * file opens in the details panel, and nothing logs an error or a CSP violation. Saves a
 * screenshot.
 *
 *   node infra/scripts/web-demo-check.mjs --serve infra/web-demo/dist [--shot /tmp/demo.png]
 *   node infra/scripts/web-demo-check.mjs --url https://<project>.pages.dev/ [--shot /tmp/demo.png]
 *
 * `--record <dir> [--seconds 23] [--size 1100x700]` also saves JPEG frames of one replay loop for a GIF.
 * `--query a=b&c=d` appends view parameters (for screenshots of other views).
 * `--serve` starts a loopback static server for the folder that applies its `_headers` file (the
 * CSP Cloudflare Pages sends). The script starts its own headless Chrome (`CHROME` overrides the
 * path) on a scratch profile and removes both on exit. Exits non-zero on any failed check.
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

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const serveDir = args.get("--serve");
let url = args.get("--url");
const shot = args.get("--shot") ?? path.join(os.tmpdir(), "vibe-atlas-web-demo.png");
const cdpPort = Number(args.get("--cdp") ?? 9347);
const record = args.get("--record");
const recordSeconds = Number(args.get("--seconds") ?? 23);
const viewport = (args.get("--size") ?? "1280x800").split("x").map(Number);
if (!serveDir === !url) {
  console.error("usage: node infra/scripts/web-demo-check.mjs (--serve <dir> | --url <url>) [--shot file.png] [--cdp port]");
  process.exit(2);
}

const cleanups = [];
const results = [];
const problems = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function cleanup() {
  for (const fn of cleanups.reverse()) {
    try {
      await fn();
    } catch {}
  }
}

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

try {
  if (serveDir) {
    const server = await serve(path.resolve(serveDir));
    cleanups.push(() => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
    url = `http://127.0.0.1:${server.address().port}/`;
  }
  if (args.get("--query")) url = `${url}${url.includes("?") ? "&" : "?"}${args.get("--query")}`;
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome found; set CHROME");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-demo-cdp-"));
  cleanups.push(() => fs.rmSync(profile, { recursive: true, force: true }));
  const proc = spawn(chrome, [
    "--headless=new",
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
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

  const target = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      return message.error ? reject(new Error(message.error.message)) : resolve(message.result);
    }
    if (message.method === "Runtime.exceptionThrown") {
      problems.push(`exception: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`);
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      problems.push(`console.error: ${message.params.args.map((a) => a.value ?? a.description).join(" ")}`);
    }
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      problems.push(`log: ${message.params.entry.text}`);
    }
  };
  cleanups.push(() => ws.close());
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) =>
    (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;
  const waitFor = async (expression, ms) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if (await evaluate(expression)) return true;
      await sleep(150);
    }
    return false;
  };

  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: viewport[0], height: viewport[1], deviceScaleFactor: 1, mobile: false });
  const started = Date.now();
  await send("Page.navigate", { url });

  check("page title", await waitFor(`document.title.startsWith("Vibe Atlas")`, 20000), await evaluate("document.title"));
  const drawn = await waitFor(`document.getElementById("message")?.hidden === true && !!document.querySelector("#view canvas")`, 20000);
  check("map drawn from the embedded snapshot", drawn, `${Date.now() - started} ms after navigation`);
  if (record && drawn) {
    // Frames for a GIF of one replay loop; assemble with the ffmpeg command printed below.
    fs.mkdirSync(record, { recursive: true });
    const until = Date.now() + recordSeconds * 1000;
    let frame = 0;
    const t0 = Date.now();
    while (Date.now() < until) {
      const next = Date.now() + 160;
      const image = await send("Page.captureScreenshot", { format: "jpeg", quality: 85 });
      fs.writeFileSync(path.join(record, `frame-${String(++frame).padStart(4, "0")}.jpg`), Buffer.from(image.data, "base64"));
      await sleep(Math.max(0, next - Date.now()));
    }
    const fps = (frame / ((Date.now() - t0) / 1000)).toFixed(2);
    check("recorded frames", frame > 20, `${frame} frames at ${fps} fps in ${record}`);
    console.log(`ffmpeg -y -framerate ${fps} -i ${record}/frame-%04d.jpg -vf "scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer" docs/assets/web-demo.gif`);
  }
  // A first-time visitor must be told what the page is: the hook is on screen, inside the viewport,
  // not covered by anything (the element at its centre is the hook itself).
  const HOOK = "Watch your AI agent work on a live map of your codebase.";
  const hookOnScreen = await evaluate(`(() => {
    const el = document.getElementById("demo-intro-hook");
    if (!el || el.closest("[hidden]") || el.textContent.trim() !== ${JSON.stringify(HOOK)}) return "";
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (r.width < 50 || r.height < 10 || r.top < 0 || r.left < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight) return "";
    if (style.visibility !== "visible" || Number(style.opacity) < 0.9) return "";
    const range = document.createRange();
    range.selectNodeContents(el);
    const line = range.getClientRects()[0];
    const hit = document.elementFromPoint(line.left + Math.min(20, line.width / 2), line.top + line.height / 2);
    if (hit !== el) return "";
    return Math.round(r.top) + "px from the top, " + Math.round(r.width) + "x" + Math.round(r.height);
  })()`);
  check("hook text is visible on screen", hookOnScreen !== "", hookOnScreen || HOOK);
  check("intro says how to get it", /Get it:/.test(await evaluate(`document.getElementById("demo-intro")?.textContent ?? ""`)),
    (await evaluate(`document.querySelector(".demo-intro-get")?.textContent ?? ""`)).replace(/\s+/g, " ").trim());
  check("stats count the files", await waitFor(`/^[\\d,]+ files/.test(document.getElementById("stats")?.textContent ?? "")`, 5000),
    await evaluate(`document.getElementById("stats")?.textContent`));
  // With no parameters the demo opens on the folder the session works in (session.json "view").
  const crumbs = await evaluate(`document.getElementById("crumbs")?.textContent ?? ""`);
  check("opens on the session's folder", args.has("--query") || /src$/.test(crumbs.trim()), crumbs);
  check("no files-left-out note", await evaluate(`document.getElementById("notice").hidden === true`));
  check("live chip says Live", await waitFor(`/Live/.test(document.getElementById("live-status")?.textContent ?? "")`, 8000),
    await evaluate(`document.getElementById("live-status")?.textContent`));

  // The legend lists the newest highlights; it must name session files and change as the replay runs.
  const chips = () => evaluate(`[...document.querySelectorAll("#legend [title]")].map((el) => el.title).filter((t) => t.startsWith("packages/")).join(" | ")`);
  check("replay reaches the map", await waitFor(`[...document.querySelectorAll("#legend [title]")].some((el) => el.title.startsWith("packages/"))`, 12000), await chips());
  const first = await chips();
  await sleep(6500);
  const second = await chips();
  check("replay moves on", first !== second && second.length > 0, second);
  check("caption follows the replay", (await evaluate(`document.getElementById("demo-caption")?.textContent ?? ""`)).length > 0,
    await evaluate(`document.getElementById("demo-caption")?.textContent`));

  const shotData = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(shot, Buffer.from(shotData.data, "base64"));
  check("screenshot saved", fs.statSync(shot).size > 20000, shot);

  // Closing the intro hands its room to the map.
  const before = await evaluate(`document.getElementById("app").getBoundingClientRect().height`);
  await evaluate(`document.getElementById("demo-intro-close").click()`);
  const grew = await waitFor(`document.getElementById("demo-intro").hidden === true && document.getElementById("app").getBoundingClientRect().height > ${before}`, 3000);
  check("closing the intro gives the map its room", grew, `${Math.round(before)} -> ${Math.round(await evaluate(`document.getElementById("app").getBoundingClientRect().height`))} px`);

  // Open the details panel for a file the session touches, from the list view: its preview is embedded.
  const file = "packages/opencode/src/session/compaction.ts";
  const focusUrl = `${url}${url.includes("?") ? "&" : "?"}focus=${encodeURIComponent(path.posix.dirname(file))}&ui=list`;
  await send("Page.navigate", { url: focusUrl });
  const row = await waitFor(`!!document.querySelector('.list-row[data-path="${file}"]')`, 20000);
  check("list view opens at ?focus=", row);
  if (row) {
    await evaluate(`document.querySelector('.list-row[data-path="${file}"]').click()`);
    const panel = await waitFor(`document.getElementById("panel").hidden === false`, 5000);
    const expected = await evaluate(`JSON.parse(document.getElementById("atlas-demo-data").textContent).previews["${file}"].lines.find((l) => l.trim().length > 8).trim()`);
    const text = await waitFor(`document.getElementById("panel").textContent.includes(JSON.parse(document.getElementById("atlas-demo-data").textContent).previews["${file}"].lines.find((l) => l.trim().length > 8).trim())`, 8000);
    check("details panel shows the embedded preview", panel && text, expected);
  }

  const served = await evaluate(`window.__atlasDemo?.served ?? 0`);
  check("shim answered the view", served >= 3, `${served} replies`);
  check("no console errors or CSP violations", problems.length === 0, problems.slice(0, 5).join("; "));
} catch (error) {
  check("run", false, error instanceof Error ? error.message : String(error));
} finally {
  await cleanup();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
