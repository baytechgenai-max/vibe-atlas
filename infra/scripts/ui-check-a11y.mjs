#!/usr/bin/env node
/**
 * QA hardening for the view's newer chrome and its edge cases, in a real browser (CDP only, like
 * ui-check-states: no playwright-core needed).
 *
 *   node infra/scripts/ui-check-a11y.mjs [cdp-port] [companion-port]
 *
 * Builds a scratch repository with two Claude Code sessions (one with a very long unbroken title
 * and a changed test file whose name is one long word), starts `vibe-atlas recap --open` on it,
 * and checks:
 *
 * - session bar: heading and title, "All sessions" disclosure (aria-expanded/controls), the list
 *   with aria-current on the session on the map; picking another session by keyboard keeps focus
 *   on the picked row (not <body>) and swaps the session on the map; Escape closes the list and
 *   puts focus back on the toggle;
 * - "Before you trust it": a disclosure with each status in words; Escape closes it and returns
 *   focus to its toggle; the long unbroken test-file name in a detail wraps instead of scrolling
 *   the page (1280 px and a 390 px phone);
 * - themes: axe-core (WCAG A/AA) finds no serious or critical violations with the session list and
 *   the review open in dark and light; the list view's uncommitted dot uses the light-theme shade
 *   in light mode, and an uncommitted row says "(uncommitted)" to assistive tech;
 * - list view keyboard: ArrowRight enters a folder, ArrowLeft goes back up; Alt+ArrowLeft in the
 *   search box does not zoom; "/" while the settings Theme select has focus does not jump to search;
 *   a mouse click on a file row opens the panel and closing it returns focus to that row;
 * - long text: the panel of a file with a 100-character unbroken name fits the panel and the page;
 * - empty states: a search with no hits says "No files match the filter." (role=status, axe clean);
 *   a language chip that matches no file in the current folder says "No <Language> files in this
 *   folder." and names the language; both with a fresh page and with the saved language filter;
 * - replay bar (round 40): a labelled region, a speed group with one pressed button and a range
 *   slider whose spoken value names the clock time and the touch; arrows seek and engage the
 *   replay, Enter on play toggles and announces, Exit announces and hands focus to Play;
 * - Escape ladder (round 40): with a filter active, an open details dialog closes first and focus
 *   returns to its row; the next Escape clears the filter and announces it; toggling a language
 *   chip announces what it left on screen.
 *
 * Any console error or uncaught exception fails the run. Chrome must already be listening on the
 * CDP port (start it under lockf /tmp/headless-browser.lock with the Playwright chromium binary).
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "..", "backend", "dist", "index.js");
const [cdpPort = "9333", companionPort = "4467"] = process.argv.slice(2);
const CDP = `http://127.0.0.1:${cdpPort}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let checks = 0;
let failures = 0;
function check(label, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

// --- scratch repository, sessions and transcript ------------------------------------------------
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-a11y-")));
const repo = path.join(scratch, "shop");
const config = path.join(scratch, "claude");
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
};
const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo, stdio: "ignore" });
fs.mkdirSync(repo);
git("init", "-q", "-b", "main");
const LONG_TEST = `${"a".repeat(96)}.test.ts`;
// Row titles are cut to 60 characters (session-list.ts TITLE_MAX): one unbroken word fills that cap.
const LONG_TITLE = `${"T".repeat(59)} end`;
write("src/short.ts", "export const short = 1;\n".repeat(40));
write(`src/${LONG_TEST}`, 'it("works", () => {\n  expect(1).toBe(1);\n});\n');
write("src/api/orders.ts", "export const order = 1;\n".repeat(80));
write("py/tool.py", "print('hi')\n".repeat(12));
write("README.md", "# shop\n");
git("add", "-A");
git("commit", "-q", "-m", "init");
fs.appendFileSync(path.join(repo, "src/short.ts"), "export const more = 1;\n"); // uncommitted (inside src/)
fs.appendFileSync(path.join(repo, "README.md"), "\nA line added after the commit.\n"); // uncommitted (at the root)

const folder = path.join(config, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
fs.mkdirSync(folder, { recursive: true });
let n = 0;
const T = (minute) => new Date(Date.parse("2026-12-17T08:00:00.000Z") + minute * 60_000).toISOString();
function call(name, input, minute, toolUseResult) {
  const id = `toolu_${++n}`;
  const base = { cwd: repo, sessionId: "2222bbbb-a11y", timestamp: T(minute) };
  return [
    JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "PRIVATE-RESULT" }] }, toolUseResult }),
  ];
}
const patch = (lines) => ({ structuredPatch: [{ lines }] });
const older = [
  JSON.stringify({ type: "custom-title", sessionId: "1111aaaa-old", customTitle: "Older session: tidy the readme" }),
  JSON.stringify({ type: "user", cwd: repo, sessionId: "1111aaaa-old", timestamp: T(0), message: { role: "user", content: "PRIVATE-PROMPT old" } }),
  ...call("Read", { file_path: path.join(repo, "README.md") }, 1, { type: "text" }),
];
fs.writeFileSync(path.join(folder, "1111aaaa-old.jsonl"), older.join("\n") + "\n");
const newest = [
  JSON.stringify({ type: "custom-title", sessionId: "2222bbbb-a11y", customTitle: LONG_TITLE }),
  JSON.stringify({ type: "user", cwd: repo, sessionId: "2222bbbb-a11y", timestamp: T(0), message: { role: "user", content: "PRIVATE-PROMPT new" } }),
  ...call("Read", { file_path: path.join(repo, "src/short.ts") }, 1, { type: "text" }),
  ...call("Edit", { file_path: path.join(repo, "src/short.ts"), old_string: "PRIVATE-OLD", new_string: "PRIVATE-NEW" }, 2, patch(["+export const more = 1;", "-const old = 1;"])),
  ...call("Edit", { file_path: path.join(repo, `src/${LONG_TEST}`), old_string: "PRIVATE-OLD", new_string: "PRIVATE-NEW" }, 3, patch(['+it.skip("later", () => {})', '-it("works", () => {})'])),
  ...call("Bash", { command: "npm test" }, 4, { stdout: "" }),
];
fs.writeFileSync(path.join(folder, "2222bbbb-a11y.jsonl"), newest.join("\n") + "\n");
const past = new Date(Date.now() - 3_600_000);
fs.utimesSync(path.join(folder, "1111aaaa-old.jsonl"), past, past);

const env = { ...process.env, CLAUDE_CONFIG_DIR: config, VIBE_ATLAS_STATE_DIR: path.join(scratch, "state") };

// --- server ------------------------------------------------------------------------------------
const server = spawn(process.execPath, [entry, "recap", repo, "--open", "--companion-port", companionPort], {
  stdio: ["ignore", "pipe", "pipe"],
  env,
});
let printed = "";
server.stdout.on("data", (chunk) => (printed += chunk));
server.stderr.on("data", (chunk) => (printed += chunk));
function cleanup() {
  server.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}

async function companionUrl() {
  for (let i = 0; i < 600; i++) {
    const match = /http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+/.exec(printed);
    if (match) return match[0];
    await sleep(100);
  }
  throw new Error(`the companion did not print its URL: ${printed}`);
}

// --- CDP ---------------------------------------------------------------------------------------
async function openTab(targetUrl, width = 1280, height = 800) {
  const response = await fetch(`${CDP}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" });
  if (!response.ok) throw new Error(`cannot reach Chrome's DevTools endpoint at ${CDP}: HTTP ${response.status}`);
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
      const { text, url } = message.params.entry;
      if (!(/status of 400/.test(text) && /\/api\/atlas/.test(url ?? ""))) problems.push(`log: ${text} ${url ?? ""}`);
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
  const until = async (expression, what, timeout = 15_000) => {
    const started = Date.now();
    let last;
    while (Date.now() - started < timeout) {
      try {
        last = await evaluate(expression);
        if (last) return last;
      } catch (error) {
        last = error.message;
      }
      await sleep(100);
    }
    throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
  };
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: targetUrl });
  // Headless Chrome marks the tab hidden after a real Escape key (a browser-level effect, not the
  // page's): animation frames stop until the tab is brought back to the front, and live-region
  // announcements are written on a frame.
  const activate = async () => {
    await fetch(`${CDP}/json/activate/${target.id}`).catch(() => undefined);
  };
  const close = async () => {
    socket.close();
    await fetch(`${CDP}/json/close/${target.id}`).catch(() => undefined);
  };
  return { send, evaluate, until, problems, activate, close };
}

/** A key through Chrome's input pipeline, so it reaches the focused element like a real one. */
async function press(tab, key, code, vk, modifiers = 0) {
  // Enter needs its character: a button's default click fires only for a key event that carries one.
  const text = key === "Enter" ? "\r" : undefined;
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) };
  await tab.send("Input.dispatchKeyEvent", { type: "keyDown", ...base });
  await tab.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  if (key === "Escape") {
    await sleep(30);
    await tab.activate();
    await sleep(30);
  }
}

/** A real left click at the center of the first element matching `selector`. */
async function mouseClick(tab, selector) {
  const box = await tab.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return null;
    const r = element.getBoundingClientRect();
    return { x: r.left + Math.min(r.width / 2, 60), y: r.top + r.height / 2, w: r.width, h: r.height };
  })()`);
  if (!box || box.w < 1 || box.h < 1) throw new Error(`no clickable element for ${selector}: ${JSON.stringify(box)}`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await tab.send("Input.dispatchMouseEvent", { type, x: Math.round(box.x), y: Math.round(box.y), button: "left", clickCount: 1 });
  }
  return box;
}

let axeSource = null;
async function axe(tab) {
  axeSource ??= fs.readFileSync(path.join(here, "..", "..", "node_modules", "axe-core", "axe.min.js"), "utf8");
  await tab.send("Runtime.evaluate", { expression: axeSource });
  return tab.evaluate(`axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } })
    .then((r) => r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id + " (" + v.nodes.length + "): " + (v.nodes[0]?.target?.join(" ") ?? "")))`);
}

const READY = `(() => {
  const m = document.getElementById("message");
  return Boolean(m && (m.hidden || !/Mapping/.test(m.textContent))) && document.getElementById("map")?.width > 0 &&
    document.querySelector("[data-testid=sessions]") !== null;
})()`;

/** Opens the session bar's list (if closed) and its review checklist (if closed). */
const OPEN_BOTH = `(() => {
  const toggle = document.querySelector(".sessions-toggle");
  if (toggle.getAttribute("aria-expanded") !== "true") toggle.click();
  const review = document.querySelector(".sessions-review-toggle");
  if (!review.hidden && review.getAttribute("aria-expanded") !== "true") review.click();
  return true;
})()`;

const allProblems = [];

try {
  const base = await companionUrl();
  const expectTitle = LONG_TITLE.slice(0, 20);

  // --- 1. Session bar, review checklist and axe, dark theme, desktop -----------------------------
  const dark = await openTab(`${base}&theme=dark`);
  try {
    await dark.until(READY, "the map and session bar");
    const initial = await dark.evaluate(`(() => {
      const toggle = document.querySelector(".sessions-toggle");
      const list = document.querySelector(".sessions-list");
      return {
        toggleText: toggle.textContent,
        expanded: toggle.getAttribute("aria-expanded"),
        controls: toggle.getAttribute("aria-controls"),
        controlsResolves: Boolean(toggle.getAttribute("aria-controls") && document.getElementById(toggle.getAttribute("aria-controls")) === list),
        listHidden: list.hidden,
        current: document.querySelector(".sessions-current").textContent,
        reviewToggle: document.querySelector(".sessions-review-toggle").textContent,
        reviewExpanded: document.querySelector(".sessions-review-toggle").getAttribute("aria-expanded"),
        reviewHidden: document.querySelector(".sessions-review").hidden,
      };
    })()`);
    check("session bar: the toggle is a collapsed disclosure that controls the list", initial.expanded === "false" && initial.controlsResolves && initial.listHidden, initial);
    check("session bar: the current session is named (number, agent, title)", /^#1 · Claude Code/.test(initial.current) && initial.current.includes(expectTitle), initial.current);
    check("session bar: the review toggle is a collapsed disclosure", /^Before you trust it: /.test(initial.reviewToggle) && initial.reviewExpanded === "false" && initial.reviewHidden, initial.reviewToggle);

    const darkInitial = await axe(dark);
    check("(dark) axe: no serious or critical violations with the session bar", darkInitial.length === 0, darkInitial);

    // Replay bar (the session timeline): a named region; the slider speaks the clock time and the
    // touch under the playhead; speed buttons are a labelled group with one pressed; arrows seek.
    await dark.until(`document.querySelector("[data-testid=replay]") !== null`, "the replay bar");
    const replayAria = await dark.evaluate(`(() => {
      const root = document.querySelector("[data-testid=replay]");
      const scrub = root.querySelector(".replay-scrub");
      const group = root.querySelector(".replay-speed");
      const speeds = [...root.querySelectorAll(".replay-speed button")];
      return {
        tag: root.tagName, label: root.getAttribute("aria-label"),
        play: root.querySelector(".replay-play").getAttribute("aria-label"),
        speedGroup: group.getAttribute("role") + ":" + group.getAttribute("aria-label"),
        speeds: speeds.map((b) => b.getAttribute("aria-label") + "=" + b.getAttribute("aria-pressed")),
        scrub: { type: scrub.type, label: scrub.getAttribute("aria-label"), valuetext: scrub.getAttribute("aria-valuetext"), value: scrub.value, max: scrub.max },
        exitHidden: root.querySelector(".replay-exit").hidden,
      };
    })()`);
    check(
      "replay bar: a labelled region with a play button, a speed group and a named slider",
      replayAria.tag === "SECTION" && replayAria.label === "Session replay" && replayAria.play === "Play the session replay" &&
        replayAria.speedGroup === "group:Replay speed" && replayAria.speeds.length === 3 && replayAria.speeds.filter((s) => s.endsWith("=true")).length === 1 &&
        replayAria.scrub.type === "range" && replayAria.scrub.label === "Replay position" && replayAria.exitHidden,
      replayAria,
    );
    check("replay bar: the slider's spoken value names the clock time and the touch", /^\d{2}:\d{2}:\d{2}, touch \d+ of 3: .+/.test(replayAria.scrub.valuetext ?? ""), replayAria.scrub.valuetext);
    await dark.evaluate(`document.querySelector(".replay-scrub").focus()`);
    await press(dark, "ArrowLeft", "ArrowLeft", 37);
    await dark.until(`document.querySelector("[data-testid=replay]").dataset.engaged === "true"`, "ArrowLeft to engage the replay");
    const seeked = await dark.evaluate(`(() => { const scrub = document.querySelector(".replay-scrub"); return { value: scrub.value, valuetext: scrub.getAttribute("aria-valuetext"), exitHidden: document.querySelector(".replay-exit").hidden }; })()`);
    check("replay bar keyboard: ArrowLeft steps to the previous touch, engages the replay and shows its exit", seeked.value !== replayAria.scrub.max && seeked.value !== replayAria.scrub.value && seeked.valuetext !== replayAria.scrub.valuetext && !seeked.exitHidden, seeked);
    await press(dark, "End", "End", 35);
    const atEnd = await dark.until(`(() => { const scrub = document.querySelector(".replay-scrub"); return scrub.value === scrub.max ? { value: scrub.value, valuetext: scrub.getAttribute("aria-valuetext") } : null; })()`, "End to return to the last touch");
    check("replay bar keyboard: End goes back to the end of the timeline", atEnd.valuetext === replayAria.scrub.valuetext, atEnd);
    await dark.evaluate(`document.querySelector(".replay-play").focus()`);
    await press(dark, "Enter", "Enter", 13);
    const playing = await dark.until(
      `(() => { const root = document.querySelector("[data-testid=replay]"); const label = root.querySelector(".replay-play").getAttribute("aria-label"); const live = document.getElementById("live").textContent; return root.dataset.playing === "true" && label === "Pause the session replay" && live === "Replaying the session at 1×." ? { label, live } : null; })()`,
      "Enter on play to start the replay and announce it",
    );
    check("replay bar keyboard: Enter on play starts it, flips the label to Pause and announces it", playing.label === "Pause the session replay" && playing.live === "Replaying the session at 1×.", playing);
    await press(dark, "Enter", "Enter", 13);
    const paused = await dark.until(
      `(() => { const root = document.querySelector("[data-testid=replay]"); const label = root.querySelector(".replay-play").getAttribute("aria-label"); const live = document.getElementById("live").textContent; return root.dataset.playing === "false" && label === "Play the session replay" && live === "Replay paused." ? { label, live } : null; })()`,
      "Enter on play to pause the replay and announce it",
    );
    check("replay bar keyboard: Enter again pauses it and announces it", paused.label === "Play the session replay" && paused.live === "Replay paused.", paused);
    await dark.evaluate(`document.querySelector(".replay-exit").focus()`);
    await press(dark, "Enter", "Enter", 13);
    const exited = await dark.until(`(() => { const live = document.getElementById("live").textContent; return live.startsWith("Replay closed") ? { engaged: document.querySelector("[data-testid=replay]").dataset.engaged, exitHidden: document.querySelector(".replay-exit").hidden, focus: document.activeElement?.className ?? null, live } : null; })()`, "Enter on Exit to leave the replay");
    check("replay bar keyboard: Enter on Exit leaves the replay, announces it and hands focus to Play", exited.engaged === "false" && exited.exitHidden && exited.focus === "replay-play" && exited.live === "Replay closed; the map shows the recap and live changes again.", exited);

    // Open the list: two sessions, the current one marked aria-current, each a named button.
    await dark.evaluate(`document.querySelector(".sessions-toggle").click()`);
    await dark.until(`document.querySelectorAll(".sessions-list button").length === 2`, "the session list rows");
    const list = await dark.evaluate(`(() => {
      const toggle = document.querySelector(".sessions-toggle");
      const buttons = [...document.querySelectorAll(".sessions-list button")];
      return {
        expanded: toggle.getAttribute("aria-expanded"),
        toggleText: toggle.textContent,
        hidden: document.querySelector(".sessions-list").hidden,
        rows: buttons.map((b) => ({ id: b.dataset.id, current: b.getAttribute("aria-current"), name: (b.textContent ?? "").trim(), disabled: b.disabled })),
        named: buttons.every((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().length > 0),
      };
    })()`);
    check("session list: opens as a disclosure with two rows, one aria-current", list.expanded === "true" && !list.hidden && list.rows.length === 2 && list.rows.filter((r) => r.current === "true").length === 1 && list.named, list.rows);
    check("session list: the current row is the newest session and names the long title", list.rows[0]?.current === "true" && list.rows[0]?.name.includes(expectTitle), list.rows.map((r) => r.name.slice(0, 70)));
    check("session list: the toggle says how many sessions there are", /Hide sessions \(2\)/.test(list.toggleText), list.toggleText);

    const darkList = await axe(dark);
    check("(dark) axe: no serious or critical violations with the session list open", darkList.length === 0, darkList);

    // Pick the other session by keyboard: focus stays on the picked row when the pick settles.
    const otherId = list.rows.find((r) => r.current !== "true")?.id;
    await dark.evaluate(`document.querySelector('.sessions-list button[data-id="${otherId}"]').focus()`);
    const beforePick = await dark.evaluate(`document.activeElement?.dataset?.id ?? null`);
    await press(dark, "Enter", "Enter", 13);
    const picked = await dark.until(
      `(() => {
        const buttons = [...document.querySelectorAll(".sessions-list button")];
        const active = document.activeElement;
        const current = document.querySelector(".sessions-current").textContent;
        if (!buttons.length || buttons.some((b) => b.disabled)) return null;
        if (!current.includes("Older session")) return null;
        return {
          focused: active instanceof HTMLButtonElement && active.closest(".sessions-list") !== null ? active.dataset.id : active === document.body ? "body" : (active?.tagName ?? null),
          currentId: buttons.find((b) => b.getAttribute("aria-current") === "true")?.dataset.id ?? null,
          currentText: current,
          reviewText: document.querySelector(".sessions-review-toggle").textContent,
        };
      })()`,
      "the picked session to load",
      20_000,
    );
    check("keyboard pick: Enter on a session row shows that session", picked.currentId === otherId && picked.currentText.includes("Older session"), picked);
    check("keyboard pick: focus returns to the picked row, not <body>", beforePick === otherId && picked.focused === otherId, picked.focused);
    check("keyboard pick: the review toggle follows the new session", /^Before you trust it: /.test(picked.reviewText), picked.reviewText);

    // Pick the newest (long-title) session back, then close with Escape: focus returns to the toggle.
    const backId = list.rows.find((r) => r.current === "true")?.id;
    await dark.evaluate(`document.querySelector('.sessions-list button[data-id="${backId}"]').focus()`);
    await press(dark, "Enter", "Enter", 13);
    await dark.until(
      `document.querySelectorAll(".sessions-list button").length === 2 && ![...document.querySelectorAll(".sessions-list button")].some((b) => b.disabled) && document.querySelector(".sessions-current").textContent.includes(${JSON.stringify(expectTitle)})`,
      "the newest session to come back",
      20_000,
    );
    await press(dark, "Escape", "Escape", 27);
    const afterEscape = await dark.evaluate(`({
      expanded: document.querySelector(".sessions-toggle").getAttribute("aria-expanded"),
      hidden: document.querySelector(".sessions-list").hidden,
      focus: document.activeElement?.className ?? document.activeElement?.tagName,
      crumbs: document.getElementById("crumbs").textContent,
    })`);
    check("Escape closes the session list and puts focus on the toggle (no zoom)", afterEscape.expanded === "false" && afterEscape.hidden && afterEscape.focus === "sessions-toggle", afterEscape);

    // Review checklist: opens as a list of status-in-words items; the long unbroken test-file name is in a detail.
    await dark.evaluate(`document.querySelector(".sessions-review-toggle").click()`);
    await dark.until(`document.querySelector(".sessions-review").hidden === false && document.querySelectorAll(".sessions-review li").length > 0`, "the review checklist");
    const review = await dark.evaluate(`(() => {
      const items = [...document.querySelectorAll(".sessions-review li")];
      const toggle = document.querySelector(".sessions-review-toggle");
      return {
        expanded: toggle.getAttribute("aria-expanded"),
        controlsResolves: Boolean(toggle.getAttribute("aria-controls") && document.getElementById(toggle.getAttribute("aria-controls")) === document.querySelector(".sessions-review")),
        focusable: document.querySelector(".sessions-review").tabIndex === 0,
        statuses: items.map((li) => li.querySelector(".review-status")?.textContent ?? ""),
        checks: items.every((li) => (li.querySelector("b")?.textContent ?? "").length > 0 && (li.querySelector(".review-detail")?.textContent ?? "").length > 0),
        longNameInDetail: items.some((li) => (li.querySelector(".review-detail")?.textContent ?? "").includes("a".repeat(60))),
        pageOverflow: document.documentElement.scrollWidth > innerWidth,
      };
    })()`);
    check("review: opens as a disclosure whose list has a status in words and an answer per item", review.expanded === "true" && review.controlsResolves && review.focusable && review.checks && review.statuses.length >= 3 && review.statuses.every((s) => ["Look", "OK", "Unknown", "Note"].includes(s)), { statuses: review.statuses, checks: review.checks, focusable: review.focusable });
    check("review: the weakened-test item quotes the long unbroken test file name", review.longNameInDetail);
    check("review: the long detail wraps at 1280 px (no page overflow)", !review.pageOverflow);

    const darkReview = await axe(dark);
    check("(dark) axe: no serious or critical violations with the review checklist open", darkReview.length === 0, darkReview);

    await press(dark, "Escape", "Escape", 27);
    const afterReviewEscape = await dark.evaluate(`({
      reviewExpanded: document.querySelector(".sessions-review-toggle").getAttribute("aria-expanded"),
      reviewHidden: document.querySelector(".sessions-review").hidden,
      listHidden: document.querySelector(".sessions-list").hidden,
      focusOnToggle: document.activeElement?.classList.contains("sessions-review-toggle") === true,
      focus: document.activeElement?.className ?? document.activeElement?.tagName,
    })`);
    check("Escape closes only the review checklist and focuses its toggle", afterReviewEscape.reviewExpanded === "false" && afterReviewEscape.reviewHidden && afterReviewEscape.focusOnToggle, afterReviewEscape);

    // --- List view: keyboard, dirty row, click-to-panel focus, empty filter states, long panel ---
    await dark.evaluate(`document.querySelector("[data-view=list]").click()`);
    await dark.until(`document.getElementById("list")?.getAttribute("role") === "tree" && document.querySelectorAll("#list .list-row").length >= 1`, "the list view");
    const dirtyRow = await dark.evaluate(`(() => {
      const row = [...document.querySelectorAll("#list .list-row")].find((r) => r.classList.contains("is-dirty"));
      return row ? { path: row.dataset.path, text: row.textContent, name: row.textContent.trim() } : null;
    })()`);
    check("list (dark): an uncommitted row says (uncommitted) in its accessible text", Boolean(dirtyRow && dirtyRow.text.includes("(uncommitted)")), dirtyRow?.name ?? "no dirty row");

    // Keyboard: ArrowRight enters a folder.
    const rootCrumbs = await dark.evaluate(`document.getElementById("crumbs").textContent`);
    await dark.evaluate(`(() => { const row = [...document.querySelectorAll("#list .list-row")].find((r) => r.classList.contains("is-dir") && r.dataset.path === "src"); row.focus(); return true; })()`);
    await press(dark, "ArrowRight", "ArrowRight", 39);
    await dark.until(`document.getElementById("crumbs").textContent !== ${JSON.stringify(rootCrumbs)}`, "ArrowRight to enter src/");
    const inSrc = await dark.evaluate(`document.getElementById("crumbs").textContent`);
    check("list keyboard: ArrowRight on a folder row enters it", /src/.test(inSrc), inSrc);

    // Alt+ArrowLeft inside the search box is a word jump, not a zoom (we are inside src/ to see one).
    await dark.evaluate(`(() => { const input = document.getElementById("search"); input.focus(); input.value = "short"; input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await sleep(200);
    await press(dark, "ArrowLeft", "ArrowLeft", 37, 1 /* Alt */);
    await sleep(250);
    const afterAltLeft = await dark.evaluate(`({ crumbs: document.getElementById("crumbs").textContent, focus: document.activeElement?.id ?? null, inSrc: document.getElementById("crumbs").textContent.includes("src") })`);
    check("keyboard: Alt+ArrowLeft in the search box does not zoom the map", afterAltLeft.crumbs === inSrc && afterAltLeft.inSrc && afterAltLeft.focus === "search", afterAltLeft);

    // ArrowLeft on a focused row goes back up to the parent folder; focus stays in the list.
    await dark.evaluate(`(() => { const input = document.getElementById("search"); input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await dark.until(`document.querySelectorAll("#list .list-row").length >= 2`, "the src rows back");
    await dark.evaluate(`document.querySelector("#list .list-row").focus()`);
    await press(dark, "ArrowLeft", "ArrowLeft", 37);
    await dark.until(`document.getElementById("crumbs").textContent === ${JSON.stringify(rootCrumbs)}`, "ArrowLeft to go back up");
    const upFocus = await dark.evaluate(`({ focusInList: document.activeElement instanceof Element && document.activeElement.closest("#list") !== null, path: document.activeElement?.dataset?.path ?? null })`);
    check("list keyboard: ArrowLeft goes back up to the parent folder, focus stays in the list", upFocus.focusInList, upFocus);

    // A search with no hits: filter message, role=status (not an empty tree), axe clean.
    await dark.evaluate(`(() => { const input = document.getElementById("search"); input.focus(); input.value = "zzz-no-such-file"; input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await dark.until(`document.querySelector("#list .list-empty") !== null`, "the empty filter message");
    const emptySearch = await dark.evaluate(`({
      rows: document.querySelectorAll("#list .list-row").length,
      text: document.querySelector("#list .list-empty").textContent,
      role: document.getElementById("list").getAttribute("role"),
      stats: document.getElementById("stats").textContent,
    })`);
    check("list empty state: a search with no hits says no files match the filter", emptySearch.rows === 0 && emptySearch.text === "No files match the filter.", emptySearch);
    check("list empty state: the empty list is a status region, not an empty tree", emptySearch.role === "status", emptySearch.role);
    const emptyAxe = await axe(dark);
    check("axe: no serious or critical violations on the empty list state", emptyAxe.length === 0, emptyAxe);

    // Clear the search. Click a file row with a real mouse, close the panel: focus returns to the row.
    await dark.evaluate(`(() => { const input = document.getElementById("search"); input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await dark.until(`document.querySelectorAll("#list .list-row").length >= 3`, "the rows back");
    const clickedPath = await dark.evaluate(`document.querySelector('#list .list-row[data-path="README.md"]')?.dataset.path ?? null`);
    await mouseClick(dark, '#list .list-row[data-path="README.md"]');
    await dark.until(`document.getElementById("panel").hidden === false`, "the panel from a mouse click");
    const panelFocus = await dark.evaluate(`document.activeElement?.id ?? null`);
    await dark.evaluate(`document.getElementById("panel-close").click()`);
    await dark.until(`document.getElementById("panel").hidden === true`, "the panel to close");
    const afterClose = await dark.evaluate(`({ path: document.activeElement?.dataset?.path ?? null, inList: document.activeElement instanceof Element && document.activeElement.closest("#list") !== null })`);
    check("panel: a mouse click on a file row opens the panel with focus inside it", clickedPath === "README.md" && panelFocus === "panel-close", panelFocus);
    check("panel: closing returns focus to the clicked list row", afterClose.inList && afterClose.path === "README.md", afterClose);

    // Escape with a filter active and the panel open: the dialog closes first and focus returns to
    // its row (the filter stays); the next Escape clears the filter and announces it.
    await dark.evaluate(`(() => { const input = document.getElementById("search"); input.focus(); input.value = "short"; input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await dark.until(`document.querySelectorAll("#list .list-row").length === 1 && /^1 match/.test(document.getElementById("stats").textContent)`, "the short search");
    await mouseClick(dark, "#list .list-row");
    await dark.until(`document.getElementById("panel").hidden === false`, "the panel with a filter active");
    const filteredPath = await dark.evaluate(`document.querySelector("#list .list-row").dataset.path`);
    await press(dark, "Escape", "Escape", 27);
    const escDialog = await dark.until(
      `(() => {
        if (document.getElementById("panel").hidden !== true) return null;
        return { panelHidden: true, search: document.getElementById("search").value, focusPath: document.activeElement?.dataset?.path ?? null, inList: document.activeElement instanceof Element && document.activeElement.closest("#list") !== null, stats: document.getElementById("stats").textContent };
      })()`,
      "Escape to close the panel before the filter",
    );
    check("Escape with a filter active: the details dialog closes first and focus returns to its row", escDialog.panelHidden && escDialog.search === "short" && escDialog.inList && escDialog.focusPath === filteredPath && /^1 match/.test(escDialog.stats), escDialog);
    await press(dark, "Escape", "Escape", 27);
    const escClear = await dark.until(
      `(() => { const live = document.getElementById("live").textContent; if (live !== "Filters cleared.") return null; return { search: document.getElementById("search").value, focus: document.activeElement?.id ?? null, live, stats: document.getElementById("stats").textContent }; })()`,
      "the next Escape to clear the filter",
    );
    check("Escape again: the filter clears, the live region says so and focus goes to the stage", escClear.search === "" && escClear.focus === "stage" && escClear.live === "Filters cleared." && !/matches? ·/.test(escClear.stats), escClear);

    // Long text: open the file with the 100-character unbroken name; the panel and page must not scroll sideways.
    await dark.evaluate(`(() => { const input = document.getElementById("search"); input.value = "aaaa"; input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await dark.until(`document.querySelectorAll("#list .list-row").length === 1`, "the long-named file row");
    const longPath = await dark.evaluate(`document.querySelector("#list .list-row").dataset.path`);
    await mouseClick(dark, "#list .list-row");
    await dark.until(`document.getElementById("panel").hidden === false && document.getElementById("panel-preview")?.textContent !== "Loading…"`, "the long-named file's panel", 15_000);
    const longPanel = await dark.evaluate(`(() => {
      const panel = document.getElementById("panel");
      return {
        path: document.getElementById("panel-path").textContent,
        nameLength: document.getElementById("panel-name").textContent.length,
        panelOverflow: panel.scrollWidth - panel.clientWidth,
        pageOverflow: document.documentElement.scrollWidth > innerWidth,
        panelRight: Math.round(panel.getBoundingClientRect().right),
        width: innerWidth,
      };
    })()`);
    check("long text: the panel shows the full long path and fits the panel and the page", longPanel.path === longPath && longPanel.path.includes("a".repeat(60)) && longPanel.panelOverflow <= 1 && !longPanel.pageOverflow && longPanel.panelRight <= longPanel.width, longPanel);
    await dark.evaluate(`document.getElementById("panel-close").click()`);

    // Settings popover: opening moves focus to its first control; "/" there stays in the select,
    // not the search box; Escape closes it and hands focus back to the settings button.
    await dark.evaluate(`(() => { const input = document.getElementById("search"); input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await dark.evaluate(`document.getElementById("settings").click()`);
    await dark.until(`document.getElementById("settings-popover").hidden === false`, "the settings popover");
    const popoverFocus = await dark.evaluate(`document.activeElement?.id ?? null`);
    check("settings popover: opening moves focus to its first control (Theme)", popoverFocus === "set-theme", popoverFocus);
    await press(dark, "/", "Slash", 191);
    await sleep(150);
    const afterSlash = await dark.evaluate(`({ focus: document.activeElement?.id ?? null, search: document.getElementById("search").value })`);
    check('keyboard: "/" while the Theme select has focus does not jump to search', afterSlash.focus === "set-theme" && afterSlash.search === "", afterSlash);
    await press(dark, "Escape", "Escape", 27);
    const afterPopoverEscape = await dark.evaluate(`({ hidden: document.getElementById("settings-popover").hidden, expanded: document.getElementById("settings").getAttribute("aria-expanded"), focus: document.activeElement?.id ?? null, crumbs: document.getElementById("crumbs").textContent })`);
    check("settings popover: Escape closes it and puts focus back on the settings button", afterPopoverEscape.hidden && afterPopoverEscape.expanded === "false" && afterPopoverEscape.focus === "settings" && afterPopoverEscape.crumbs === rootCrumbs, afterPopoverEscape);
    // Typing in the search box persists the settings (theme dark, from the URL layer), and stored
    // settings outrank the URL: clear them so the light tab starts from its own link.
    await dark.evaluate(`localStorage.clear()`);
  } finally {
    allProblems.push(...dark.problems.map((p) => `[dark] ${p}`));
    await dark.close();
  }

  // --- 2. Light theme: session list + review + list view dirty dot, axe; language filter empty state ---
  const light = await openTab(`${base}&theme=light&ui=list`);
  try {
    await light.until(`document.getElementById("list")?.getAttribute("role") === "tree" && document.querySelector("[data-testid=sessions]") !== null`, "the light list view");
    const dot = await light.evaluate(`(() => {
      const row = [...document.querySelectorAll("#list .list-row")].find((r) => r.classList.contains("is-dirty"));
      if (!row) return null;
      return { color: getComputedStyle(row.querySelector(".list-name"), "::after").color, theme: document.documentElement.dataset.theme };
    })()`);
    check("list (light): the uncommitted dot uses the light-theme shade (4.9:1-class)", dot?.theme === "light" && dot?.color === "rgb(138, 90, 0)", dot);
    const lightListAxe = await axe(light);
    check("(light) axe: no serious or critical violations in the list view with an uncommitted row", lightListAxe.length === 0, lightListAxe);

    // Language chip with files at the root: select Python → the list shows only py/tool.py.
    const chip = await light.evaluate(`(() => {
      const button = [...document.querySelectorAll("#legend button.item.is-action")].find((b) => /Python/.test(b.getAttribute("aria-label") ?? ""));
      if (!button) return null;
      button.click();
      return button.getAttribute("aria-label");
    })()`);
    check("legend: a Python chip exists at the root", Boolean(chip), chip);
    await light.until(`document.querySelectorAll("#list .list-row").length === 1 && document.querySelector("#list .list-row").dataset.path === "py/tool.py"`, "the Python-only list");
    const pythonLive = await light.until(`(() => { const live = document.getElementById("live").textContent; return /^Showing only Python: /.test(live) ? live : null; })()`, "the Python filter announcement");
    check("filter: the live region announces what the language chip left on screen", pythonLive === "Showing only Python: 1 file matches.", pythonLive);

    // Save that filter, open the same origin at src/ (which has no Python): the saved language filter
    // meets a folder without that language: the message must name the language, not call it empty.
    const saved = await light.until(`localStorage.getItem("vibe-atlas.settings.v1")`, "the settings to be written");
    check("settings: the language filter is persisted", Boolean(saved && JSON.parse(saved).filters?.language === "Python"), saved);

    const srcTab = await openTab(`${base}&theme=light&ui=list&focus=src`);
    try {
      await srcTab.until(`document.querySelector("#list .list-empty") !== null`, "the language-filter empty message in src/");
      const langEmpty = await srcTab.evaluate(`({
        rows: document.querySelectorAll("#list .list-row").length,
        text: document.querySelector("#list .list-empty").textContent,
        role: document.getElementById("list").getAttribute("role"),
        crumbs: document.getElementById("crumbs").textContent,
        stats: document.getElementById("stats").textContent,
      })`);
      check("list empty state (light): a saved language filter with no matches names the language", langEmpty.rows === 0 && langEmpty.text === "No Python files in this folder." && langEmpty.role === "status" && /src/.test(langEmpty.crumbs), langEmpty);
      check("list empty state: the stats agree (0 matches)", /^0 matches/.test(langEmpty.stats), langEmpty.stats);
      const langAxe = await axe(srcTab);
      check("axe: no serious or critical violations on the language-filter empty list", langAxe.length === 0, langAxe);
    } finally {
      allProblems.push(...srcTab.problems.map((p) => `[src-empty] ${p}`));
      await srcTab.close();
    }
    await light.evaluate(`localStorage.clear()`);
  } finally {
    allProblems.push(...light.problems.map((p) => `[light] ${p}`));
    await light.close();
  }

  // --- 3. Phone 390x844, light: session bar with list and review open, long text wraps, axe ----------
  const phone = await openTab(`${base}&theme=light`, 390, 844);
  try {
    await phone.until(READY, "the map and session bar on a phone");
    await phone.evaluate(OPEN_BOTH);
    await phone.until(`document.querySelector(".sessions-review").hidden === false && document.querySelectorAll(".sessions-review li").length > 0 && document.querySelectorAll(".sessions-list button").length === 2`, "the phone session list and review");
    const fit = await phone.evaluate(`(() => {
      const doc = document.documentElement;
      const over = (el) => (el ? Math.round(el.scrollWidth - el.clientWidth) : null);
      const items = [...document.querySelectorAll(".sessions-review li")];
      const buttons = [...document.querySelectorAll(".sessions-list button")];
      return {
        page: doc.scrollWidth - innerWidth,
        review: over(document.querySelector(".sessions-review")),
        items: items.map(over),
        buttons: buttons.map(over),
        titles: [...document.querySelectorAll(".sessions-title")].map(over),
        list: over(document.querySelector(".sessions-list")),
        sessionsRight: Math.round(document.querySelector("[data-testid=sessions]").getBoundingClientRect().right),
        width: innerWidth,
        longTitleShown: document.querySelector(".sessions-title").textContent.length,
      };
    })()`);
    check("phone: the very long session title is shown", fit.longTitleShown >= 55, fit.longTitleShown);
    check("phone: session list and review wrap long text (no horizontal overflow)", fit.page <= 0 && fit.sessionsRight <= fit.width && fit.review <= 1 && fit.list <= 1 && fit.items.every((n) => n <= 1) && fit.buttons.every((n) => n <= 1) && fit.titles.every((n) => n <= 1), fit);
    const phoneAxe = await axe(phone);
    check("(phone, light) axe: no serious or critical violations with list and review open", phoneAxe.length === 0, phoneAxe);
  } finally {
    allProblems.push(...phone.problems.map((p) => `[phone] ${p}`));
    await phone.close();
  }

  check("no console errors or exceptions in any tab", allProblems.length === 0, allProblems);
} catch (error) {
  check("the run completed", false, error instanceof Error ? error.message : String(error));
} finally {
  cleanup();
}

console.log(`\n${checks - failures}/${checks} checks passed.`);
process.exit(failures === 0 ? 0 : 1);
