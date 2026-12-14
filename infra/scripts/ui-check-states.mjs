#!/usr/bin/env node
/**
 * First-run states in a real browser: what the user sees when there is nothing (or not
 * everything) to draw, in both views.
 *
 *   node infra/scripts/ui-check-states.mjs [cdp-port] [companion-port]
 *
 * Builds a scratch workspace, starts the built `vibe-atlas open` on it with `--max-files 5`, and
 * opens one tab per state (`&path=<state>`, then again with `&ui=list`):
 *
 * - empty:     only node_modules → the stage message says why and what to map instead; no note bar;
 * - big:       8 files, cap 5 → the map draws, stats say "3 not drawn", the note bar names
 *              --max-files; dismissing it hides it and puts focus on the stage;
 * - partial:   an unreadable folder and file → stats "2 unreadable" and a permission note
 *              (skipped when permission bits do not apply, e.g. running as root);
 * - denied:    an unreadable root → an error message that says "Permission denied" and what to check;
 * - nogit:     Churn → the legend says there is no git history and what to do;
 * - nocommits: a git repo with no commits → Churn legend names --churn-days;
 * - missing:   a folder that does not exist → "Directory not found", where it looked, what to check.
 *
 * axe-core (WCAG A/AA) runs on the "big" state in both views with the note bar showing, and on the
 * "missing" error, and must
 * find no serious or critical violations. Any console error or exception fails the run; the
 * browser's own "Failed to load resource" log line for the deliberate 400s is expected and allowed.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (typeof WebSocket === "undefined") {
  if (process.env.VIBE_STATES_WS_REEXEC === "1") {
    console.error("FATAL  this Node has no global WebSocket, even with --experimental-websocket.");
    process.exit(2);
  }
  const result = spawnSync(process.execPath, ["--experimental-websocket", fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, VIBE_STATES_WS_REEXEC: "1" },
  });
  process.exit(result.status ?? 1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "..", "backend", "dist", "index.js");
const [cdpPort = "9333", companionPort = "4463"] = process.argv.slice(2);
const CDP = `http://127.0.0.1:${cdpPort}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let checks = 0;
let failures = 0;
function check(label, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

// --- scratch workspace -------------------------------------------------------------------------
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-states-")));
const locked = [];
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(scratch, rel)), { recursive: true });
  fs.writeFileSync(path.join(scratch, rel), text);
};
const lock = (rel) => {
  fs.chmodSync(path.join(scratch, rel), 0o000);
  locked.push(path.join(scratch, rel));
};
write("empty/node_modules/pkg/index.js", "module.exports = 1;\n");
for (let i = 0; i < 8; i++) write(`big/src/file${i}.ts`, "export const x = 1;\n".repeat(i + 2));
write("partial/ok.ts", "export const ok = 1;\n");
write("partial/locked/hidden.ts", "export const hidden = 1;\n");
write("partial/secret.ts", "export const secret = 1;\n");
write("denied/a.ts", "export const a = 1;\n");
write("nogit/main.py", "print('hi')\n");
write("nocommits/app.js", "console.log(1);\n");
execFileSync("git", ["init", "-q", "-b", "main"], { cwd: path.join(scratch, "nocommits") });
lock("denied");
lock("partial/locked");
lock("partial/secret.ts");
let permissions = true;
try {
  fs.readdirSync(path.join(scratch, "denied"));
  permissions = false; // root, or a filesystem without permission bits
} catch {}

// --- server ------------------------------------------------------------------------------------
const server = spawn(process.execPath, [entry, "open", scratch, "--max-files", "5", "--companion-port", companionPort], {
  stdio: ["ignore", "pipe", "pipe"],
});
let printed = "";
server.stdout.on("data", (chunk) => (printed += chunk));
server.stderr.on("data", (chunk) => (printed += chunk));

function cleanup() {
  server.kill();
  for (const target of locked) fs.chmodSync(target, 0o755);
  fs.rmSync(scratch, { recursive: true, force: true });
}

async function companionUrl() {
  for (let i = 0; i < 100; i++) {
    const match = /http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+/.exec(printed);
    if (match) return match[0];
    await sleep(100);
  }
  throw new Error(`the companion did not print its URL: ${printed}`);
}

// --- CDP ---------------------------------------------------------------------------------------
async function openTab(targetUrl, width = 1280) {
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
      const { text, url } = message.params.entry;
      // The deliberate 400s (denied, missing) log a resource error; anything else is a problem.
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
  const until = async (expression, what, timeout = 10_000) => {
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
  await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: targetUrl });
  const close = async () => {
    socket.close();
    await fetch(`${CDP}/json/close/${target.id}`).catch(() => undefined);
  };
  return { send, evaluate, until, problems, close };
}

/** Everything a state is judged by, read in one go. */
const READ_STATE = `(() => {
  const message = document.getElementById("message");
  const notice = document.getElementById("notice");
  return {
    message: message.hidden ? null : message.textContent,
    messageError: message.classList.contains("error"),
    notice: notice.hidden ? null : notice.querySelector(".notice-text")?.textContent ?? "",
    stats: document.getElementById("stats").textContent,
    legend: document.getElementById("legend").textContent,
    list: Boolean(document.getElementById("list")),
  };
})()`;
const settled = `(() => { const m = document.getElementById("message"); return (m.hidden || !/Mapping/.test(m.textContent)) && ${READ_STATE}; })()`;

let axeSource = null;
async function axe(tab) {
  axeSource ??= fs.readFileSync(path.join(here, "..", "..", "node_modules", "axe-core", "axe.min.js"), "utf8");
  await tab.send("Runtime.evaluate", { expression: axeSource });
  return tab.evaluate(`axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } })
    .then((r) => r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id + " (" + v.nodes.length + ")"))`);
}

try {
  const base = await companionUrl();
  const allProblems = [];

  for (const ui of ["treemap", "list"]) {
    const tag = `[${ui}]`;
    const at = (state) => `${base}&path=${state}${ui === "list" ? "&ui=list" : ""}`;
    const visit = async (state, fn) => {
      const tab = await openTab(at(state));
      try {
        const read = await tab.until(settled, `${state} to settle`);
        await fn(tab, read);
      } finally {
        allProblems.push(...tab.problems.map((p) => `${tag} ${state}: ${p}`));
        await tab.close();
      }
    };

    await visit("empty", async (_tab, s) => {
      check(`${tag} empty: the stage says why there is nothing and what to map instead`, /Nothing to map here/.test(s.message ?? "") && /node_modules/.test(s.message) && /Map the folder/.test(s.message) && !s.messageError, s.message);
      check(`${tag} empty: no note bar on top of the message`, s.notice === null, s.notice);
    });

    await visit("big", async (tab, s) => {
      check(`${tag} big: the map draws and the stats say how many are not drawn`, s.message === null && /5 files/.test(s.stats) && /3 not drawn/.test(s.stats) && (ui === "list") === s.list, s.stats);
      check(`${tag} big: the note bar names the cap and the flag that lifts it`, /draws the 5 largest files and leaves out 3 more/.test(s.notice ?? "") && /--max-files/.test(s.notice), s.notice);
      const violations = await axe(tab);
      check(`${tag} big: axe finds no serious or critical violations with the note showing`, violations.length === 0, violations);
      const after = await tab.evaluate(`(() => { document.querySelector("#notice .notice-close").click(); return { hidden: document.getElementById("notice").hidden, focus: document.activeElement?.id ?? document.activeElement?.tagName }; })()`);
      check(`${tag} big: dismissing hides the note and moves focus to the stage`, after.hidden && after.focus === "stage", after);
      // A rescan of the same tree keeps it dismissed.
      await tab.evaluate(`document.getElementById("rescan").click()`);
      await sleep(800);
      const again = await tab.evaluate(READ_STATE);
      check(`${tag} big: a rescan with the same notes keeps it dismissed`, again.notice === null, again.notice);
    });

    if (permissions) {
      await visit("partial", async (_tab, s) => {
        check(`${tag} partial: the readable files map and the stats count the unreadable ones`, s.message === null && /2 unreadable/.test(s.stats), s.stats);
        check(`${tag} partial: the note says permission denied and what to check`, /2 files or folders could not be read \(permission denied\)/.test(s.notice ?? "") && /Check their permissions/.test(s.notice), s.notice);
      });
      await visit("denied", async (_tab, s) => {
        check(`${tag} denied: an error says permission denied and what to check, not "no files"`, s.messageError && /Permission denied: cannot read .*denied/.test(s.message ?? "") && /permissions/.test(s.message), s.message);
      });
    } else {
      console.log(`SKIP  ${tag} partial/denied: permission bits do not apply here`);
    }

    await visit("missing", async (tab, s) => {
      check(`${tag} missing: an error names the folder that was not found`, s.messageError && /Directory not found: missing \(looked for .*missing\)\. Check the path/.test(s.message ?? ""), s.message);
      // The error color once failed contrast on the light theme (2.6:1).
      const violations = await axe(tab);
      check(`${tag} missing: axe finds no serious or critical violations on the error`, violations.length === 0, violations);
    });

    await visit("nogit", async (tab) => {
      await tab.evaluate(`document.querySelector('[data-color="churn"]').click()`);
      const legend = await tab.until(`document.getElementById("legend").textContent`, "the churn legend");
      check(`${tag} nogit: the churn legend says there is no git history and what to do`, /Not a git repository/.test(legend) && /Color by language/.test(legend), legend);
    });

    await visit("nocommits", async (tab) => {
      await tab.evaluate(`document.querySelector('[data-color="churn"]').click()`);
      const legend = await tab.until(`document.getElementById("legend").textContent`, "the churn legend");
      check(`${tag} nocommits: the churn legend names the empty window and --churn-days`, /No commits in the last 90 days/.test(legend) && /--churn-days/.test(legend), legend);
    });
  }

  // The note bar on a phone: readable, with a 32 px dismiss target.
  const phone = await openTab(`${base}&path=big`, 390);
  try {
    await phone.until(settled, "big on a phone");
    const box = await phone.evaluate(`(() => { const n = document.getElementById("notice"); const b = n.querySelector(".notice-close").getBoundingClientRect(); return { visible: !n.hidden, width: n.getBoundingClientRect().width, close: [Math.round(b.width), Math.round(b.height)], overflow: document.documentElement.scrollWidth > innerWidth }; })()`);
    check("[phone] the note bar fits a 390 px screen with a 32 px dismiss button", box.visible && box.width <= 390 && box.close[0] >= 32 && box.close[1] >= 32 && !box.overflow, box);
  } finally {
    allProblems.push(...phone.problems.map((p) => `[phone] ${p}`));
    await phone.close();
  }

  check("no console errors or exceptions in any tab", allProblems.length === 0, allProblems);
} catch (error) {
  check("the run completed", false, error.message);
} finally {
  cleanup();
}

console.log(`\n${checks - failures}/${checks} checks passed.`);
process.exit(failures === 0 ? 0 : 1);
