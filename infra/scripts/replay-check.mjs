#!/usr/bin/env node
/**
 * Session replay in a real browser: `vibe-atlas recap --open` on a scratch repository and a
 * synthetic Claude Code transcript, driven in headless Chrome (playwright-core, channel "chrome",
 * a fresh temporary profile).
 *
 * - the replay bar appears under the map with its marks, three speeds and the cap note;
 * - stepping the scrubber to a touch lights that touch's file (and only it), checked by reading
 *   the overlay canvas for the mark's color and hovering where it is drawn;
 * - playing at 1× lights each edit as it arrives, as a live pulse (Changed cyan) on the right tile;
 * - 16× plays the whole session through and ends with every edited file settled (Done, Issue);
 * - a click on a timeline mark goes to that touch and opens its file;
 * - "Live map" leaves the replay; reduced motion holds the marks still;
 * - no request beyond the map, highlight polls and file previews; no console error; axe finds no
 *   serious or critical violation with the bar shown, light and dark;
 * - desktop (1280×800) and phone (390×844) screenshots, light and dark, for a person to look at.
 *
 *   node infra/scripts/replay-check.mjs [screenshot-dir]
 *
 * Run `bun run build` (or `npm run build:node`) first.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "..", "backend", "dist", "index.js");
const shots = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), "vibe-atlas-replay-shots"));
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** playwright-core from this checkout, or from the home folder (a /tmp copy has no node_modules of its own). */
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

let checks = 0;
let failures = 0;
function check(label, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

// --- scratch repository and transcript ---------------------------------------------------------
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-replay-")));
const repo = path.join(scratch, "shop");
const config = path.join(scratch, "claude");
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
};
const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo, stdio: "ignore" });
fs.mkdirSync(repo);
git("init", "-q", "-b", "main");
write("src/api/orders.ts", "export const order = 1;\n".repeat(300));
write("src/api/users.ts", "export const user = 1;\n".repeat(120));
write("web/cart.ts", "export const cart = 1;\n".repeat(240));
write("docs/guide.md", "# guide\n".repeat(200));
write("package.json", '{ "name": "shop" }\n'.repeat(40));
git("add", "-A");
git("commit", "-q", "-m", "init");
fs.appendFileSync(path.join(repo, "src/api/orders.ts"), "export const more = 1;\n");

const folder = path.join(config, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
fs.mkdirSync(folder, { recursive: true });
let n = 0;
const T = (minute) => new Date(Date.parse("2026-12-17T08:00:00.000Z") + minute * 60_000).toISOString();
function call(name, input, minute, toolUseResult) {
  const id = `toolu_${++n}`;
  const base = { cwd: repo, sessionId: "2222cccc-replay", timestamp: T(minute) };
  return [
    JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "PRIVATE-RESULT" }] }, toolUseResult }),
  ];
}
const patch = (plus, minus) => ({ structuredPatch: [{ lines: [...Array(plus).fill("+PRIVATE-LINE"), ...Array(minus).fill("-b")] }] });
// Minute 0 read; 2 search; 3 edit; 5 edit; 6 edit (dependencies: Issue); 8 read; 10 edit.
const transcript = [
  JSON.stringify({ type: "user", cwd: repo, sessionId: "2222cccc-replay", timestamp: T(0), message: { role: "user", content: "PRIVATE-PROMPT" } }),
  ...call("Read", { file_path: path.join(repo, "docs/guide.md") }, 0, { type: "text" }),
  ...call("Grep", { pattern: "PRIVATE-PATTERN", path: "web" }, 2, { filenames: ["web/cart.ts"] }),
  ...call("Edit", { file_path: path.join(repo, "src/api/orders.ts"), old_string: "PRIVATE-OLD", new_string: "PRIVATE-NEW" }, 3, patch(1, 0)),
  ...call("Edit", { file_path: path.join(repo, "web/cart.ts") }, 5, patch(4, 2)),
  ...call("Edit", { file_path: path.join(repo, "package.json") }, 6, patch(1, 1)),
  ...call("Bash", { command: "npm publish --token PRIVATE-TOKEN" }, 7, { stdout: "" }),
  ...call("Read", { file_path: path.join(repo, "src/api/users.ts") }, 8, { type: "text" }),
  ...call("Edit", { file_path: path.join(repo, "src/api/users.ts") }, 10, patch(2, 0)),
];
fs.writeFileSync(path.join(folder, "2222cccc-replay.jsonl"), transcript.join("\n") + "\n");

const env = { ...process.env, CLAUDE_CONFIG_DIR: config, VIBE_ATLAS_STATE_DIR: path.join(scratch, "state") };
/**
 * In the page: the overlay's pixels in a kind's hue, as a count and a centroid in page
 * coordinates. Marks are drawn over a dark halo and fade, so a pixel's color is the kind color
 * scaled down: compare hues (each channel over the brightest), not raw values. Faint fills
 * (alpha under 150) and dark pixels do not count.
 */
const SAMPLER = `window.__sampleKind = (rgb) => {
  const c = document.querySelector("#overlay");
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  const box = c.getBoundingClientRect();
  const scale = box.width / c.width;
  const tm = Math.max(...rgb);
  const t = rgb.map((v) => v / tm);
  let count = 0, x = 0, y = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 150) continue;
    const m = Math.max(d[i], d[i + 1], d[i + 2]);
    if (m < 90) continue;
    if (Math.abs(d[i] / m - t[0]) + Math.abs(d[i + 1] / m - t[1]) + Math.abs(d[i + 2] / m - t[2]) > 0.16) continue;
    const p = i / 4;
    count++;
    x += p % c.width;
    y += Math.floor(p / c.width);
  }
  return count ? { count, x: box.left + (x / count) * scale, y: box.top + (y / count) * scale } : { count: 0 };
};`;
const COLORS = { reading: [0x5b, 0x8c, 0xff], editing: [0xff, 0xb0, 0x20], done: [0x2d, 0xd4, 0xa7], issue: [0xff, 0x5d, 0x5d], changed: [0x22, 0xd3, 0xee] };

let child = null;
let browser = null;
try {
  child = spawn(process.execPath, [entry, "recap", repo, "--open", "--companion-port", "0"], { stdio: ["ignore", "pipe", "pipe"], env });
  let printed = "";
  child.stdout.on("data", (chunk) => (printed += chunk));
  child.stderr.on("data", (chunk) => (printed += chunk));
  let link = null;
  for (let i = 0; i < 600 && !link; i++) {
    link = /http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+[^\s]*/.exec(printed)?.[0] ?? null;
    if (!link) await sleep(100);
  }
  check("recap --open prints a link and the replay line", !!link && /Replay: 7 touches on the timeline/.test(printed), printed.split("\n").filter((l) => /Replay|http/.test(l)));
  if (!link) throw new Error("no link");

  // The timeline that travels to the tab: paths, times and counts only.
  const url = new URL(link);
  const body = await (await fetch(`${url.origin}/api/atlas?t=${url.searchParams.get("t")}`)).text();
  check("/api/atlas carries the timeline", body.includes('"replay"') && body.includes('"events"'));
  check("the timeline holds no prompt, command, pattern, result or line of a file", !/PRIVATE-/.test(body), body.match(/PRIVATE-\w+/g));

  browser = await chromium.launch({ channel: "chrome", headless: true });

  /** Opens the link in a fresh page; collects console errors and every request path. */
  async function open(options = {}, query = "") {
    const context = await browser.newContext({ viewport: options.viewport ?? { width: 1280, height: 800 }, deviceScaleFactor: options.dpr ?? 1, isMobile: !!options.mobile, hasTouch: !!options.mobile, reducedMotion: options.reducedMotion ?? "no-preference" });
    const page = await context.newPage();
    const problems = [];
    const requests = [];
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(String(e)));
    page.on("request", (r) => requests.push(new URL(r.url()).pathname));
    await page.addInitScript(SAMPLER);
    await page.goto(link + query);
    await page.waitForSelector("[data-testid=replay]", { timeout: 30_000 });
    await page.waitForFunction(() => document.querySelector("#map")?.width > 0);
    await sleep(400);
    return { page, context, problems, requests };
  }

  const sampleKind = (page, rgb) => page.evaluate((rgb) => window.__sampleKind(rgb), rgb);

  /** The file under a point, from the hover card. */
  async function fileAt(page, point) {
    await page.mouse.move(point.x - 30, point.y - 30);
    await page.mouse.move(point.x, point.y, { steps: 4 });
    try {
      await page.waitForFunction(() => !document.querySelector("#tooltip").hidden && document.querySelector("#tooltip .path")?.textContent, null, { timeout: 4000 });
    } catch {
      return null;
    }
    const text = await page.$eval("#tooltip .path", (e) => e.textContent);
    await page.mouse.move(2, 2);
    return text;
  }

  /** Pauses when playing (a click on play when stopped would start it again). */
  async function pause(page) {
    if ((await page.$eval("[data-testid=replay]", (e) => e.dataset.playing)) === "true") await page.click(".replay-play");
  }

  const valueText = (page) => page.$eval(".replay-scrub", (e) => e.getAttribute("aria-valuetext") ?? "");

  // --- desktop, dark -------------------------------------------------------------------------------
  {
    const { page, context, problems, requests } = await open({}, "&theme=dark");
    const bar = await page.$eval("[data-testid=replay]", (e) => ({
      speeds: [...e.querySelectorAll(".replay-speed button")].map((b) => `${b.textContent}:${b.getAttribute("aria-pressed")}`),
      current: e.querySelector(".replay-current").textContent,
      exitHidden: e.querySelector(".replay-exit").hidden,
      note: e.querySelector(".replay-note").hidden ? "" : e.querySelector(".replay-note").textContent,
    }));
    check("bar: three speeds, 1× pressed", bar.speeds.join(" ") === "1×:true 4×:false 16×:false", bar.speeds);
    check("bar: at rest it names the last touch and offers no Live map button", bar.current === "Edited src/api/users.ts +2 −0" && bar.exitHidden, bar);
    check("bar: the 'outside / capped' note is hidden when nothing was left out", bar.note === "", bar.note);
    const lanes = await page.evaluate(() => {
      const c = document.querySelector(".replay-track canvas");
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let cyan = 0;
      let blue = 0;
      let red = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 200) continue;
        if (d[i] < 80 && d[i + 1] > 180 && d[i + 2] > 200) cyan++;
        else if (d[i] < 120 && d[i + 1] < 170 && d[i + 2] > 230) blue++;
        else if (d[i] > 230 && d[i + 1] < 120) red++;
      }
      return { cyan, blue, red };
    });
    check("track: edit marks (cyan), the flagged edit (red) and reads/searches (blue) are drawn", lanes.cyan > 0 && lanes.red > 0 && lanes.blue > 0, lanes);
    const restIssue = await sampleKind(page, COLORS.issue);
    check("at rest the map shows the recap's marks (package.json as Issue)", restIssue.count > 0, restIssue.count);
    await page.screenshot({ path: path.join(shots, "desktop-dark-rest.png") });

    // Step through touches with the keyboard.
    await page.focus(".replay-scrub");
    await page.keyboard.press("End");
    await page.keyboard.press("Home");
    check("Home: the session's first touch (at its start)", (await valueText(page)).includes("touch 1 of 7: Read docs/guide.md"), await valueText(page));
    await sleep(150);
    const read = await sampleKind(page, COLORS.reading);
    check("the first read lights a mark in the reading color", read.count > 0, read.count);
    check("...on docs/guide.md", read.count > 0 && (await fileAt(page, read)) === "docs/guide.md");
    check("...and nothing is settled yet (no Done or Issue)", (await sampleKind(page, COLORS.done)).count === 0 && (await sampleKind(page, COLORS.issue)).count === 0);
    await page.focus(".replay-scrub");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    check("two more steps: the first edit", (await valueText(page)).includes("touch 3 of 7: Edited src/api/orders.ts +1 −0"), await valueText(page));
    await sleep(150);
    const editing = await sampleKind(page, COLORS.editing);
    check("paused on an edit: an Editing mark on src/api/orders.ts", editing.count > 0 && (await fileAt(page, editing)) === "src/api/orders.ts", editing.count);
    check("the Live map button is offered once the replay is shown", !(await page.$eval(".replay-exit", (e) => e.hidden)));
    await page.screenshot({ path: path.join(shots, "desktop-dark-paused.png") });

    // Play at 1× from a minute later (the orders edit has left the trail): catch the cart edit as
    // it arrives, as a live pulse, alone in its color.
    await page.focus(".replay-scrub");
    await page.keyboard.press("PageUp");
    await page.click(".replay-play");
    const arrival = await page
      .waitForFunction(
        (rgb) => {
          if (!(document.querySelector(".replay-scrub").getAttribute("aria-valuetext") ?? "").includes("Edited web/cart.ts")) return false;
          const hit = window.__sampleKind(rgb);
          return hit.count > 0 ? hit : false;
        },
        COLORS.changed,
        { timeout: 20_000, polling: "raf" },
      )
      .then((h) => h.jsonValue())
      .catch(() => null);
    check("playing: the cart edit arrives as a Changed pulse", !!arrival, arrival);
    await page.screenshot({ path: path.join(shots, "desktop-dark-playing.png") });
    await pause(page);
    if (arrival) {
      // The arrival was the only cyan on the map; the layout does not move, so hover where it was.
      check("...on web/cart.ts", (await fileAt(page, arrival)) === "web/cart.ts");
    }

    // 16×: the whole session plays through.
    await page.click(".replay-speed button[data-speed='16']");
    await page.focus(".replay-scrub");
    await page.keyboard.press("Home");
    await pause(page);
    const t0 = Date.now();
    await page.click(".replay-play");
    const finished = await page.waitForFunction(() => document.querySelector("[data-testid=replay]").dataset.playing === "false", null, { timeout: 30_000 }).then(() => true, () => false);
    const took = Date.now() - t0;
    check("16× plays the 10-minute session through in a few seconds", finished && took < 15_000, `${took} ms`);
    const announced = await page.waitForFunction(() => /Replay finished/.test(document.querySelector("#live").textContent), null, { timeout: 3000 }).then(() => true, () => false);
    check("the end is announced to screen readers", announced, await page.$eval("#live", (e) => e.textContent));
    await sleep(200);
    const done = await sampleKind(page, COLORS.done);
    const issue = await sampleKind(page, COLORS.issue);
    check("at the end every edited file is settled: Done marks and package.json as Issue", done.count > 0 && issue.count > 0 && (await fileAt(page, issue)) === "package.json", { done: done.count, issue: issue.count });

    // A click on a timeline mark: the package.json edit (minute 6 of 0..10).
    const track = await page.$eval(".replay-track", (e) => {
      const r = e.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    await page.mouse.click(track.left + 7 + 0.6 * (track.width - 14), track.top + 6);
    const panel = await page.waitForFunction(() => !document.querySelector("#panel").hidden && document.querySelector("#panel-path")?.textContent, null, { timeout: 5000 }).then((h) => h.jsonValue(), () => null);
    check("clicking a mark opens its file", panel === "package.json", panel);
    check("...and moves the playhead to that touch", (await valueText(page)).includes("touch 5 of 7: Edited package.json +1 −1"), await valueText(page));
    await page.keyboard.press("Escape");

    // axe with the bar shown.
    const axeSource = fs.readFileSync(path.join(here, "..", "..", "node_modules", "axe-core", "axe.min.js"), "utf8");
    await page.addScriptTag({ content: axeSource });
    const violations = await page.evaluate(async () => {
      const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
      return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    });
    check("(dark) axe: no serious or critical violations with the replay bar", violations.length === 0, violations);

    // Leave the replay.
    await page.click(".replay-exit");
    await sleep(150);
    check("Live map leaves the replay: the recap's marks again, button hidden", (await sampleKind(page, COLORS.issue)).count > 0 && (await page.$eval(".replay-exit", (e) => e.hidden)));
    const extra = [...new Set(requests)].filter((p) => !["/", "/api/atlas", "/api/highlights", "/api/preview"].includes(p));
    check("no request beyond the map, highlight polls and previews", extra.length === 0, extra);
    check("(dark) no console error or exception", problems.length === 0, problems);
    await context.close();
  }

  // --- desktop, light; reduced motion --------------------------------------------------------------
  {
    const { page, context, problems } = await open({ reducedMotion: "reduce" }, "&theme=light");
    await page.focus(".replay-scrub");
    await page.keyboard.press("Home");
    for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowRight");
    await sleep(200);
    const still = async () => page.$eval("#overlay", (c) => c.toDataURL());
    const a = await still();
    await sleep(500);
    check("(light, reduced motion) a paused Editing mark holds still", a === (await still()));
    await page.screenshot({ path: path.join(shots, "desktop-light-paused.png") });
    await page.click(".replay-speed button[data-speed='4']");
    await page.click(".replay-play");
    await page.waitForFunction(() => (document.querySelector(".replay-scrub").getAttribute("aria-valuetext") ?? "").includes("Edited web/cart.ts"), null, { timeout: 20_000 });
    await sleep(100);
    check("(light, reduced motion) playing still lights the edit", (await sampleKind(page, COLORS.changed)).count > 0);
    await page.screenshot({ path: path.join(shots, "desktop-light-playing.png") });
    await pause(page);
    const axeSource = fs.readFileSync(path.join(here, "..", "..", "node_modules", "axe-core", "axe.min.js"), "utf8");
    await page.addScriptTag({ content: axeSource });
    const violations = await page.evaluate(async () => {
      const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
      return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    });
    check("(light) axe: no serious or critical violations with the replay bar", violations.length === 0, violations);
    check("(light) no console error or exception", problems.length === 0, problems);
    await context.close();
  }

  // --- phone, 390 px, light and dark ---------------------------------------------------------------
  for (const theme of ["light", "dark"]) {
    const { page, context, problems } = await open({ viewport: { width: 390, height: 844 }, dpr: 3, mobile: true }, `&theme=${theme}`);
    const fit = await page.evaluate(() => {
      const bar = document.querySelector("[data-testid=replay]");
      const track = bar.querySelector(".replay-track").getBoundingClientRect();
      const buttons = [...bar.querySelectorAll("button:not([hidden])")].map((b) => b.getBoundingClientRect());
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        barOverflow: bar.scrollWidth - bar.clientWidth,
        trackWidth: Math.round(track.width),
        smallest: Math.min(...buttons.map((r) => Math.min(r.width, r.height))),
        mapHeight: document.querySelector("#map").getBoundingClientRect().height,
      };
    });
    check(`(390 px, ${theme}) the bar fits: no sideways scroll, the track gets a row of its own (with the Live map button)`, fit.overflow <= 0 && fit.barOverflow <= 0 && fit.trackWidth >= 260, fit);
    check(`(390 px, ${theme}) buttons are at least 32 px; the map keeps most of the screen`, fit.smallest >= 32 && fit.mapHeight > 400, fit);
    // A tap on a mark: the cart edit (minute 5).
    const track = await page.$eval(".replay-track", (e) => {
      const r = e.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width };
    });
    await page.touchscreen.tap(track.left + 7 + 0.5 * (track.width - 14), track.top + 6);
    const panel = await page.waitForFunction(() => !document.querySelector("#panel").hidden && document.querySelector("#panel-path")?.textContent, null, { timeout: 5000 }).then((h) => h.jsonValue(), () => null);
    check(`(390 px, ${theme}) tapping a mark opens its file`, panel === "web/cart.ts", panel);
    await page.screenshot({ path: path.join(shots, `phone-${theme}-mark.png`) });
    await page.keyboard.press("Escape");
    await sleep(200);
    await page.screenshot({ path: path.join(shots, `phone-${theme}.png`) });
    check(`(390 px, ${theme}) no console error or exception`, problems.length === 0, problems);
    await context.close();
  }
  // A light desktop at rest, for the README.
  {
    const { page, context } = await open({}, "&theme=light");
    await page.screenshot({ path: path.join(shots, "desktop-light-rest.png") });
    await context.close();
  }
  console.log(`screenshots: ${shots}`);
} catch (error) {
  check("no exception in the check itself", false, String(error?.stack ?? error));
} finally {
  await browser?.close().catch(() => {});
  if (child && child.exitCode === null) child.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures === 0 ? 0 : 1);
