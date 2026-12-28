/**
 * Checks the static web demo in headless Chrome: the real view renders the snapshot, the
 * scripted session reaches the map (legend chips for the files it touches change over time), a
 * file opens in the details panel, the recap of the session (with its "Before you trust it"
 * checklist) opens once the first loop has played, the comparison with an earlier scripted
 * attempt (the `compare_sessions` report) opens from its button and swaps with the recap, and
 * nothing logs an error or a CSP violation. Saves a screenshot of the map, one with the recap
 * open (`-recap.png`) and one with the comparison open (`-compare.png`).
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

  // The moments stepper in the replay box: its label, the live region, the buttons and where focus is.
  const stepState = () => evaluate(`(() => {
    const label = document.getElementById("demo-step-label")?.textContent ?? "";
    const m = /^Moment (\\d+) of (\\d+) · ([\\d:.]+) · (.*)$/.exec(label);
    return {
      label, moment: m ? Number(m[1]) : 0, total: m ? Number(m[2]) : 0, clock: m ? m[3] : "", what: m ? m[4] : "",
      paused: window.__atlasDemo?.paused, demoMoment: window.__atlasDemo?.moment,
      caption: document.getElementById("demo-caption")?.textContent ?? "",
      live: document.getElementById("demo-live")?.textContent ?? "",
      play: document.getElementById("demo-step-play")?.textContent ?? "",
      playLabel: document.getElementById("demo-step-play")?.getAttribute("aria-label") ?? "",
      prevOff: document.getElementById("demo-step-prev")?.getAttribute("aria-disabled") ?? "",
      nextOff: document.getElementById("demo-step-next")?.getAttribute("aria-disabled") ?? "",
      focus: document.activeElement?.id ?? "",
    };
  })()`);
  // A key press as the focused element in the stepper would get it (Enter on a button activates it).
  const stepKey = (key) => evaluate(`(() => {
    const el = document.activeElement && document.activeElement.closest && document.activeElement.closest("#demo-steps") ? document.activeElement : document.getElementById("demo-step-next");
    el.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }));
  })()`);
  // A key through Chrome's own input pipeline: buttons activate on Enter (keydown) and Space (keyup),
  // and Tab moves focus the way a person's Tab key does (so aria-disabled, unlike disabled, is reached).
  const pressKey = async (key, code, vk, text) => {
    const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text ? { text } : {}) };
    await send("Input.dispatchKeyEvent", { type: "keyDown", ...base });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  };

  // The recap of the replayed session opens by itself once the first loop has played: on screen,
  // with the "Before you trust it" checklist, the areas and the commands; it closes and reopens.
  if (!args.has("--query")) {
    const recapAt = await evaluate(`window.__atlasDemo?.recapAt ?? 0`);
    const opened = await waitFor(`window.__atlasDemo?.recap === "auto" && document.getElementById("demo-recap")?.hidden === false`, 30000);
    check("recap opens after the replay", opened, `${Math.round((Date.now() - started) / 100) / 10} s after navigation${recapAt ? `, planned ${Math.round((recapAt - started) / 100) / 10} s` : ""}`);
    const recapOnScreen = await evaluate(`(() => {
      const panel = document.getElementById("demo-recap");
      const title = document.getElementById("demo-recap-title");
      if (!panel || panel.hidden || !title) return "";
      const r = panel.getBoundingClientRect();
      if (r.width < 260 || r.height < 200 || r.left < 0 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight + 1) return "";
      const t = title.getBoundingClientRect();
      const hit = document.elementFromPoint(t.left + 10, t.top + t.height / 2);
      if (!hit || !title.contains(hit)) return "";
      return Math.round(r.width) + "x" + Math.round(r.height) + " at x=" + Math.round(r.left);
    })()`);
    check("recap panel is on screen, not covered", recapOnScreen !== "", recapOnScreen);
    const review = await evaluate(`(() => {
      const h = document.querySelector("#demo-recap #h-review");
      const items = [...document.querySelectorAll("#demo-recap ul.review li")].map((li) => li.textContent.replace(/\\s+/g, " ").trim());
      return { heading: h ? h.textContent : "", items };
    })()`);
    check("recap has the Before you trust it checklist", /^Before you trust it \(.+\)$/.test(review.heading) && review.items.length >= 3 && review.items.every((t) => /^(Look|OK|Unknown|Note) /.test(t)),
      `${review.heading}: ${review.items.map((t) => t.split(":")[0]).join(" | ")}`);
    const areas = await evaluate(`[...document.querySelectorAll("#demo-recap .rc-areas > li")].map((li) => li.querySelector("b").textContent + " " + li.querySelectorAll("li").length).join(", ")`);
    check("recap says what changed, by area", areas.length > 0, areas);
    const commands = await evaluate(`[...document.querySelectorAll("#demo-recap .rc-checks li")].map((li) => li.querySelector("b").textContent).join(", ")`);
    check("recap lists the commands worth a second look", commands.length > 0, commands);
    const recapShot = shot.replace(/(\.png)?$/, "-recap.png");
    const recapData = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(recapShot, Buffer.from(recapData.data, "base64"));
    check("recap screenshot saved", fs.statSync(recapShot).size > 20000, recapShot);
    await evaluate(`document.getElementById("demo-recap-close").click()`);
    const closed = await waitFor(`document.getElementById("demo-recap").hidden === true && document.activeElement?.id === "demo-recap-open"`, 3000);
    await evaluate(`document.getElementById("demo-recap-open").click()`);
    const reopened = await waitFor(`document.getElementById("demo-recap").hidden === false && document.activeElement?.id === "demo-recap-title" && window.__atlasDemo.recap === "button"`, 3000);
    check("recap closes and reopens from its button", closed && reopened);
    // Escape inside the recap closes it and nothing else: the map stays on the same folder.
    const crumbsBefore = await evaluate(`document.getElementById("crumbs").textContent`);
    await evaluate(`document.getElementById("demo-recap-title").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`);
    const escClosed = await waitFor(`document.getElementById("demo-recap").hidden === true`, 3000);
    await sleep(300);
    const crumbsAfter = await evaluate(`document.getElementById("crumbs").textContent`);
    check("Escape closes the recap and leaves the map alone", escClosed && crumbsAfter === crumbsBefore, `${crumbsBefore} -> ${crumbsAfter}`);
    await evaluate(`document.getElementById("demo-recap").hidden || document.getElementById("demo-recap-close").click()`);

    // The comparison panel: what compare_sessions prints for the replayed session (B) and an
    // earlier scripted attempt (A). It opens from its button (never by itself), swaps with the
    // recap, and Escape closes it, returning focus to the button that opened it.
    await evaluate(`document.getElementById("demo-compare-open").click()`);
    const compareOpen = await waitFor(`document.getElementById("demo-compare")?.hidden === false && document.activeElement?.id === "demo-compare-title" && window.__atlasDemo.compare === "button"`, 3000);
    const compareText = await evaluate(`document.getElementById("demo-compare-text")?.textContent ?? ""`);
    check("comparison opens from its button, focus on its title, with the compare_sessions report", compareOpen && compareText.startsWith("Comparing A and B in opencode.") && compareText.includes("Differences") && compareText.includes("Overlaps") && compareText.includes("prompt text and tool outputs are never shown"), `${compareOpen ? "open" : "not open"}, ${compareText.length} characters`);
    const compareOnScreen = await evaluate(`(() => {
      const panel = document.getElementById("demo-compare");
      const title = document.getElementById("demo-compare-title");
      if (!panel || panel.hidden || !title) return "";
      const r = panel.getBoundingClientRect();
      if (r.width < 260 || r.height < 200 || r.left < 0 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight + 1) return "";
      const t = title.getBoundingClientRect();
      const hit = document.elementFromPoint(t.left + 10, t.top + t.height / 2);
      if (!hit || !title.contains(hit)) return "";
      return Math.round(r.width) + "x" + Math.round(r.height) + " at x=" + Math.round(r.left);
    })()`);
    check("comparison panel is on screen, not covered", compareOnScreen !== "", compareOnScreen);
    const compareShot = shot.replace(/(\.png)?$/, "-compare.png");
    const compareShotData = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(compareShot, Buffer.from(compareShotData.data, "base64"));
    check("comparison screenshot saved", fs.statSync(compareShot).size > 20000, compareShot);
    // Pressing the same button again closes it: hidden, aria-expanded back to false, and focus returned
    // to the button that opened it (focus was on the panel's title, so closing hands it back).
    await evaluate(`document.getElementById("demo-compare-open").click()`);
    const compareToggled = await waitFor(`document.getElementById("demo-compare")?.hidden === true && document.getElementById("demo-compare-open").getAttribute("aria-expanded") === "false" && document.activeElement?.id === "demo-compare-open" && window.__atlasDemo.compare === "closed"`, 3000);
    check("comparison: its own button toggles it closed and returns focus to the button", compareToggled);
    // One panel at a time: the recap button swaps the comparison out and the comparison button swaps the recap out.
    await evaluate(`document.getElementById("demo-recap-open").click()`);
    const swappedToRecap = await waitFor(`document.getElementById("demo-recap")?.hidden === false && document.getElementById("demo-compare")?.hidden === true && window.__atlasDemo.compare === "closed" && window.__atlasDemo.recap === "button" && document.activeElement?.id === "demo-recap-title"`, 3000);
    check("opening the recap closes the comparison", swappedToRecap);
    await evaluate(`document.getElementById("demo-compare-open").click()`);
    const swappedToCompare = await waitFor(`document.getElementById("demo-compare")?.hidden === false && document.getElementById("demo-recap")?.hidden === true && window.__atlasDemo.recap === "closed" && window.__atlasDemo.compare === "button" && document.activeElement?.id === "demo-compare-title"`, 3000);
    check("opening the comparison closes the recap", swappedToCompare);
    // Escape inside the comparison closes it, returns focus to its button and leaves the map alone.
    const crumbsBeforeCompare = await evaluate(`document.getElementById("crumbs").textContent`);
    await evaluate(`document.getElementById("demo-compare-title").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`);
    const compareClosed = await waitFor(`document.getElementById("demo-compare")?.hidden === true && document.activeElement?.id === "demo-compare-open" && window.__atlasDemo.compare === "closed"`, 3000);
    await sleep(300);
    const crumbsAfterCompare = await evaluate(`document.getElementById("crumbs").textContent`);
    check("Escape closes the comparison, returns focus to its button and leaves the map alone", compareClosed && crumbsAfterCompare === crumbsBeforeCompare, `${crumbsBeforeCompare} -> ${crumbsAfterCompare}`);

    // Step through the session: Next pauses the replay at the next moment, the map and the caption
    // follow, the label and the live region say which moment; the keyboard arrows step while focus
    // is in the group, the ends stop, and Play resumes. ?moment=N opens paused at moment N.
    await evaluate(`document.getElementById("demo-step-next").click()`);
    const stepped = await waitFor(`window.__atlasDemo?.paused === true && /^Moment \\d+ of 12 · /.test(document.getElementById("demo-step-label")?.textContent ?? "")`, 3000);
    const afterNext = await stepState();
    check(
      "stepper: Next pauses the replay at the next moment, the label and the live region say which",
      stepped && afterNext.paused === true && afterNext.total === 12 && afterNext.moment === afterNext.demoMoment && afterNext.live === `Paused at moment ${afterNext.moment} of 12, ${afterNext.clock}: ${afterNext.what.replace(/\.$/, "")}.` && afterNext.play === "Play" && afterNext.playLabel === "Play the replay",
      `${afterNext.label} | ${afterNext.live} | stepped=${stepped} paused=${afterNext.paused} moment=${afterNext.moment}/${afterNext.demoMoment} of ${afterNext.total} play=${afterNext.play}/${afterNext.playLabel}`,
    );
    check("stepper: the caption follows the moment", afterNext.caption.length > 0 && afterNext.what.length > 0 && afterNext.caption.replace(/\s+/g, " ").trim().replace(/\.$/, "") === afterNext.what.replace(/\.$/, ""), `${afterNext.caption} / ${afterNext.what}`);
    const stepperShot = shot.replace(/(\.png)?$/, "-stepper.png");
    const stepperShotData = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(stepperShot, Buffer.from(stepperShotData.data, "base64"));
    check("stepper screenshot saved", fs.statSync(stepperShot).size > 20000, stepperShot);
  }

  // The moments stepper from a deep link: ?moment=9 is the failing-test moment, paused; the map
  // shows that moment's files, the keyboard arrows (Home/End too) step while focus is in the
  // group, the ends stop without dropping focus, and Play resumes the replay.
  {
    const at9 = `${url}${url.includes("?") ? "&" : "?"}moment=9&recap=off`;
    await send("Page.navigate", { url: at9 });
    const loaded = await waitFor(`window.__atlasDemo?.paused === true && window.__atlasDemo?.moment === 9 && /^Moment 9 of 12 · 0:12\\.3 · Bash bun test test\\/session → 1 failing$/.test(document.getElementById("demo-step-label")?.textContent ?? "")`, 20000);
    const m9 = await stepState();
    check(
      "?moment=9 opens paused at the failing-test moment and announces it",
      loaded && m9.moment === 9 && m9.total === 12 && m9.paused === true && m9.prevOff === "false" && m9.nextOff === "false" && m9.play === "Play" && m9.live === "Paused at moment 9 of 12, 0:12.3: Bash bun test test/session → 1 failing.",
      `${m9.label} | ${m9.live}`,
    );
    check("?moment=9 keeps the recap closed (the visitor is stepping, not waiting)", await evaluate(`document.getElementById("demo-recap").hidden === true && window.__atlasDemo.recap === "closed"`));
    const mapAt9 = await waitFor(`[...document.querySelectorAll("#legend [title]")].some((el) => el.title.includes("bun test: 1 failing")) && ![...document.querySelectorAll("#legend [title]")].some((el) => el.title.includes("bun test: all passing"))`, 12000);
    check("stepper: the map shows the files lit at the paused moment", mapAt9, await chips());
    await evaluate(`document.getElementById("demo-step-next").focus()`);
    await stepKey("ArrowRight");
    const at10 = await stepState();
    check(
      "stepper: ArrowRight steps to the next moment, focus stays on the button, the live region announces it",
      at10.moment === 10 && at10.label === "Moment 10 of 12 · 0:13.8 · Edit src/session/compaction.ts" && at10.focus === "demo-step-next" && at10.live === "Paused at moment 10 of 12, 0:13.8: Edit src/session/compaction.ts.",
      `${at10.label} | focus=${at10.focus}`,
    );
    const mapAt10 = await waitFor(`[...document.querySelectorAll("#legend [title]")].some((el) => el.title.includes("off-by-one in the threshold"))`, 12000);
    check("stepper: the map follows to the next moment", mapAt10, await chips());
    await stepKey("ArrowLeft");
    await stepKey("ArrowLeft");
    const at8 = await stepState();
    check("stepper: ArrowLeft steps back", at8.moment === 8 && at8.label === "Moment 8 of 12 · 0:10.8 · Edit src/config/config.ts", at8.label);
    await stepKey("End");
    const at12 = await stepState();
    check("stepper: End goes to the last moment and Next says disabled there", at12.moment === 12 && at12.nextOff === "true" && at12.prevOff === "false" && at12.label.startsWith("Moment 12 of 12 · 0:16.8 · Done: 3 files edited, tests pass."), at12.label);
    const liveAt12 = at12.live;
    await stepKey("ArrowRight");
    await evaluate(`document.getElementById("demo-step-next").click()`);
    const still12 = await stepState();
    check("stepper: the last moment stops (ArrowRight and a click on Next change nothing)", still12.moment === 12 && still12.live === liveAt12 && still12.focus === "demo-step-next", still12.label);
    const mapAt12 = await waitFor(`[...document.querySelectorAll("#legend [title]")].some((el) => el.title.includes("bun test: all passing")) && ![...document.querySelectorAll("#legend [title]")].some((el) => el.title.includes("bun test: 1 failing"))`, 12000);
    check("stepper: the map follows to the last moment", mapAt12, await chips());
    await stepKey("Home");
    const at1 = await stepState();
    check("stepper: Home goes to the first moment and Prev says disabled there", at1.moment === 1 && at1.prevOff === "true" && at1.nextOff === "false" && at1.label === "Moment 1 of 12 · 0:00.3 · Read src/session/prompt.ts", at1.label);
    const liveAt1 = at1.live;
    await stepKey("ArrowLeft");
    await evaluate(`document.getElementById("demo-step-prev").click()`);
    const still1 = await stepState();
    check("stepper: the first moment stops (ArrowLeft and a click on Prev change nothing)", still1.moment === 1 && still1.live === liveAt1 && still1.focus === "demo-step-next", still1.label);
    // A real Space key on the focused Next button steps a moment (the button's own activation).
    await pressKey(" ", "Space", 32, " ");
    const at2 = await waitFor(`window.__atlasDemo?.moment === 2 && document.getElementById("demo-step-label")?.textContent === "Moment 2 of 12 · 0:01.8 · Read src/session/compaction.ts"`, 3000);
    const afterSpace = await stepState();
    check("stepper: Space on the focused Next button steps forward and announces the moment", at2 && afterSpace.focus === "demo-step-next" && afterSpace.live === "Paused at moment 2 of 12, 0:01.8: Read src/session/compaction.ts.", `${afterSpace.label} | focus=${afterSpace.focus}`);
    await evaluate(`document.getElementById("demo-step-play").click()`);
    const resumed = await waitFor(`window.__atlasDemo?.paused === false && document.getElementById("demo-step-play")?.textContent === "Pause" && document.getElementById("demo-live")?.textContent === "Replay resumed."`, 3000);
    const afterPlay = await stepState();
    check(
      "stepper: Play resumes the replay from the paused moment (button says Pause, live region says resumed)",
      resumed && afterPlay.paused === false && afterPlay.play === "Pause" && afterPlay.playLabel === "Pause the replay" && afterPlay.prevOff === "false" && afterPlay.nextOff === "false",
      `${afterPlay.label} | ${afterPlay.live}`,
    );
    // ?replay=off hides the stepper: nothing to step when the replay is off.
    await send("Page.navigate", { url: `${url}${url.includes("?") ? "&" : "?"}replay=off&recap=off` });
    const offHidden = await waitFor(`window.__atlasDemo && document.getElementById("demo-steps")?.hidden === true && document.getElementById("demo-step-prev").getClientRects().length === 0`, 20000);
    check("?replay=off hides the stepper", offHidden);
    // ?moment=12 is the last moment: paused, Next says disabled and is still reached by Tab (aria-disabled,
    // not disabled); Space on it changes nothing.
    await send("Page.navigate", { url: `${url}${url.includes("?") ? "&" : "?"}moment=12&recap=off` });
    const at12Link = await waitFor(`window.__atlasDemo?.paused === true && window.__atlasDemo?.moment === 12 && document.getElementById("demo-step-next")?.getAttribute("aria-disabled") === "true" && /^Moment 12 of 12 · 0:16\\.8 · /.test(document.getElementById("demo-step-label")?.textContent ?? "")`, 20000);
    await evaluate(`document.getElementById("demo-step-play").focus()`);
    await pressKey("Tab", "Tab", 9);
    const tabbedToEnd = await evaluate(`(() => { const a = document.activeElement; return { id: a?.id ?? "", off: a?.getAttribute("aria-disabled") ?? "", disabled: a?.disabled ?? null }; })()`);
    const liveAtLink12 = await evaluate(`document.getElementById("demo-live")?.textContent ?? ""`);
    await pressKey(" ", "Space", 32, " ");
    const stillAt12 = await stepState();
    check(
      "?moment=12 opens paused at the last moment; Tab still reaches Next while aria-disabled and Space on it changes nothing",
      at12Link && tabbedToEnd.id === "demo-step-next" && tabbedToEnd.off === "true" && tabbedToEnd.disabled === false && stillAt12.moment === 12 && stillAt12.focus === "demo-step-next" && stillAt12.live === liveAtLink12,
      { tabbedToEnd, label: stillAt12.label, live: stillAt12.live },
    );
    // An out-of-range or malformed ?moment is ignored: the replay plays and the stepper stays.
    for (const bad of ["0", "99", "abc"]) {
      await send("Page.navigate", { url: `${url}?moment=${bad}&recap=off` });
      const liveOk = await waitFor(`window.__atlasDemo && window.__atlasDemo.paused === false && document.getElementById("demo-steps")?.hidden === false && /^Moment \\d+ of 12 · /.test(document.getElementById("demo-step-label")?.textContent ?? "")`, 20000);
      const badState = await stepState();
      check(`?moment=${bad} is ignored: the replay plays and the stepper stays`, liveOk && !/^Paused at/.test(badState.live) && badState.prevOff === "false" && badState.nextOff === "false", badState.label);
    }
  }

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

  // Phones, light theme, recap open: every control is a 44 px touch target (a button or link inside
  // a sentence is exempt, WCAG 2.5.8) and the recap's colored text keeps 4.5:1 against its panel.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await send("Page.navigate", { url: `${url}${url.includes("?") ? "&" : "?"}recap=open` });
  await waitFor(`document.getElementById("message")?.hidden === true && !!document.querySelector("#view canvas") && document.getElementById("demo-recap")?.hidden === false`, 20000);
  await waitFor(`[...document.querySelectorAll("#legend [title]")].some((el) => el.title.startsWith("packages/"))`, 12000);
  const small = await evaluate(`(() => {
    const out = [];
    for (const el of document.querySelectorAll("a[href], button, input, select, textarea, summary, [role=button], [tabindex]:not([tabindex='-1'])")) {
      if (el.closest("[hidden]")) continue;
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || st.visibility === "hidden") continue;
      if (st.display === "inline" && el.parentElement && /^(P|LI|SPAN)$/.test(el.parentElement.tagName)) continue;
      if (r.width < 44 || r.height < 44) out.push((el.id ? "#" + el.id : el.tagName.toLowerCase()) + " '" + (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24) + "' " + Math.round(r.width) + "x" + Math.round(r.height));
    }
    return out;
  })()`);
  check("phone: controls are at least 44 px", small.length === 0, small.length ? small.slice(0, 8).join("; ") : "390 px wide, recap open");
  const contrast = await evaluate(`(() => {
    const lum = (c) => { const v = c.match(/[\\d.]+/g).slice(0, 3).map((x) => { x = x / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const bg = getComputedStyle(document.getElementById("demo-recap")).backgroundColor;
    let worst = 99, what = "";
    for (const el of document.querySelectorAll("#demo-recap .rc-add, #demo-recap .st, #demo-recap .rc-pass b")) {
      const [a, b] = [lum(getComputedStyle(el).color), lum(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < worst) { worst = ratio; what = el.className || el.tagName; }
    }
    return { worst: Math.round(worst * 100) / 100, what };
  })()`);
  check("phone, light: recap colors keep 4.5:1", contrast.worst >= 4.5, `lowest ${contrast.worst}:1 (${contrast.what})`);
  // Phone, no panel: the stepper stays on the replay box (44 px buttons, its label on its own
  // line under them), nothing overflows the 390 px viewport, and tapping Next steps a moment.
  await send("Page.navigate", { url: `${url}${url.includes("?") ? "&" : "?"}moment=6&recap=off` });
  await waitFor(`window.__atlasDemo?.paused === true && window.__atlasDemo?.moment === 6 && document.getElementById("demo-steps")?.hidden === false && document.getElementById("message")?.hidden === true && !!document.querySelector("#view canvas")`, 20000);
  const phoneStep = await evaluate(`(() => {
    const pill = document.getElementById("demo-pill").getBoundingClientRect();
    const label = document.getElementById("demo-step-label");
    const lr = label.getBoundingClientRect();
    const btns = [...document.querySelectorAll("#demo-steps button")].map((b) => { const r = b.getBoundingClientRect(); return { id: b.id, w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
    return {
      doc: document.documentElement.scrollWidth - innerWidth, pillRight: Math.round(pill.right), pillLeft: Math.round(pill.left), width: innerWidth,
      pillTop: Math.round(pill.top), pillBottom: Math.round(pill.bottom),
      label: label.textContent, labelRight: Math.round(lr.right), labelBottom: Math.round(lr.bottom), labelWraps: btns.every((b) => b.bottom <= Math.round(lr.top) + 2),
      btns, pillHidden: document.getElementById("demo-pill").hidden,
    };
  })()`);
  check(
    "phone: the stepper stays in the replay box, 44 px buttons, label under them, no horizontal overflow",
    phoneStep.doc <= 0 && phoneStep.pillHidden === false && phoneStep.pillLeft >= 0 && phoneStep.pillRight <= phoneStep.width && phoneStep.btns.length === 3 && phoneStep.btns.every((b) => b.w >= 44 && b.h >= 44) && phoneStep.labelWraps && phoneStep.labelRight <= phoneStep.pillRight && phoneStep.labelBottom <= phoneStep.pillBottom + 1 && phoneStep.label === "Moment 6 of 12 · 0:07.8 · Edit src/session/message-v2.ts",
    phoneStep,
  );
  await evaluate(`document.getElementById("demo-step-next").click()`);
  const phoneStepped = await waitFor(`window.__atlasDemo?.moment === 7 && document.getElementById("demo-step-label")?.textContent === "Moment 7 of 12 · 0:09.3 · Plan add a \\"compaction.threshold\\" setting"`, 3000);
  check("phone: tapping Next steps to the next moment", phoneStepped, await evaluate(`document.getElementById("demo-step-label")?.textContent`));
  // Phone, dark theme: the stepper keeps its 44 px buttons, its label on its own line, no horizontal
  // overflow, and the label, buttons and disabled button keep 4.5:1 against the replay box.
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await send("Page.navigate", { url: `${url}${url.includes("?") ? "&" : "?"}theme=dark&moment=11&recap=off` });
  await waitFor(`document.documentElement.dataset.theme === "dark" && window.__atlasDemo?.paused === true && window.__atlasDemo?.moment === 11 && document.getElementById("demo-steps")?.hidden === false && document.getElementById("message")?.hidden === true && !!document.querySelector("#view canvas")`, 20000);
  const phoneDarkStep = await evaluate(`(() => {
    const pill = document.getElementById("demo-pill").getBoundingClientRect();
    const label = document.getElementById("demo-step-label");
    const lr = label.getBoundingClientRect();
    const btns = [...document.querySelectorAll("#demo-steps button")].map((b) => { const r = b.getBoundingClientRect(); return { id: b.id, w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
    return {
      doc: document.documentElement.scrollWidth - innerWidth, pillRight: Math.round(pill.right), pillLeft: Math.round(pill.left), width: innerWidth,
      label: label.textContent, labelRight: Math.round(lr.right), labelBottom: Math.round(lr.bottom), labelWraps: btns.every((b) => b.bottom <= Math.round(lr.top) + 2),
      btns, pillHidden: document.getElementById("demo-pill").hidden,
    };
  })()`);
  check(
    "phone, dark: the stepper stays in the replay box, 44 px buttons, label under them, no horizontal overflow",
    phoneDarkStep.doc <= 0 && phoneDarkStep.pillHidden === false && phoneDarkStep.pillLeft >= 0 && phoneDarkStep.pillRight <= phoneDarkStep.width && phoneDarkStep.btns.length === 3 && phoneDarkStep.btns.every((b) => b.w >= 44 && b.h >= 44) && phoneDarkStep.labelWraps && phoneDarkStep.labelRight <= phoneDarkStep.pillRight && phoneDarkStep.label === "Moment 11 of 12 · 0:15.3 · Bash bun test test/session → all passing",
    phoneDarkStep,
  );
  const phoneDarkContrast = await evaluate(`(() => {
    const lum = (c) => { const v = c.match(/[\\d.]+/g).slice(0, 3).map((x) => { x = x / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const bg = getComputedStyle(document.getElementById("demo-pill")).backgroundColor;
    let worst = 99, what = "";
    for (const id of ["demo-step-label", "demo-step-prev", "demo-step-play", "demo-step-next"]) {
      const el = document.getElementById(id);
      const [a, b] = [lum(getComputedStyle(el).color), lum(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < worst) { worst = ratio; what = id; }
    }
    return { worst: Math.round(worst * 100) / 100, what };
  })()`);
  check("phone, dark: the stepper label, buttons and disabled button keep 4.5:1 on the replay box", phoneDarkContrast.worst >= 4.5, `lowest ${phoneDarkContrast.worst}:1 (${phoneDarkContrast.what})`);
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
