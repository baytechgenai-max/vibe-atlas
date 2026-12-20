#!/usr/bin/env node
/**
 * Vibe Atlas in a real DeepSeek Harness (`dsh web`), with no model and no API key.
 *
 * A scripted stand-in plays the model: a local HTTP server that speaks the OpenAI Chat Completions
 * protocol, registered as a custom `dsh` provider (`mock`, model `mock-1`, a dummy key). It is not a
 * model and calls no AI service: it answers the first request by calling `show_atlas`, the second by
 * calling `highlight_files` on README.md, then ends with a fixed sentence. dsh runs the real agent
 * loop around it: it lists the tools, executes the calls through the MCP host, renders the tool cards
 * in its web UI, and sends the results back to the "model", which records every request it gets.
 * Headless Chrome (playwright-core, channel "chrome", a fresh temporary profile) types the prompt
 * and reads what the chat shows.
 *
 * Setup, in a throwaway HOME (dsh keeps its profiles under $HOME/.dsh):
 *
 *   npm i -g --prefix "$T/dsh" @deepseek-ai/dsh@0.2.3-alpha.4        # or 0.3.0-rc.4, see below
 *   HOME="$T/home" "$T/dsh/bin/dsh" plugin --profile web add dsh-mcp-apps@0.3.1
 *   HOME="$T/home-plugin" "$T/dsh/bin/dsh" plugin --profile web add ./code/dsh-plugin
 *   bun run build
 *
 *   node infra/scripts/dsh-check.mjs --dsh "$T/dsh/bin/dsh" --home "$T/home"                  # dsh-mcp-apps
 *   node infra/scripts/dsh-check.mjs --dsh "$T/dsh/bin/dsh" --home "$T/home-plugin" --plugin  # dsh-vibe-atlas
 *
 * dsh 0.3.x refuses dsh-mcp-apps 0.3.1 (its peers want dsh ^0.2.1-rc.5) until you run
 * `dsh plugin --profile web allow-version dsh-mcp-apps@0.3.1 --dsh-version <exact> --accept-risk`.
 *
 * With dsh-mcp-apps, four scenarios, each a fresh `dsh web` with its own profile patch:
 *   allow      allowAppToolCalls: allow: the map draws inline (the view reads it with atlas_data).
 *   deny       the default (deny): the view's atlas_data call is refused; no map.
 *   deny-snap  deny, server started with --snapshot-in-result: the map draws from structuredContent,
 *              with no app tool call.
 *   approve    allowAppToolCalls: approve, the stand-in model slowed to 8 s a reply: each view's
 *              first read asks "Allow once"; approved while the turn runs, the map draws.
 * With --plugin (this repository's dsh-vibe-atlas plugin, through core dsh's MCP manager): the tools
 * reach the model without the view's own two, and the chat shows no inline view.
 * Every scenario also checks what the model was sent: tool results as text only (the summary and the
 * highlight note), never the file list, with or without --snapshot-in-result.
 *
 * The browser half of dsh's folder picker is forced to its in-app dialog (SSH_CONNECTION is set for
 * dsh), so no system window opens. The profile patch is restored afterwards. Options:
 * --only allow,deny  run some scenarios; --keep  keep the scratch folder.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "..", "backend", "dist", "index.js");
const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const dsh = opt("--dsh");
const home = opt("--home");
const pluginMode = argv.includes("--plugin");
const only = opt("--only")?.split(",");
if (!dsh || !home) {
  console.error("usage: node infra/scripts/dsh-check.mjs --dsh <dsh bin> --home <throwaway HOME> [--plugin] [--only allow,deny,deny-snap,approve] [--keep]");
  process.exit(2);
}
if (!fs.existsSync(entry)) {
  console.error(`FATAL  ${entry} is missing: run \`bun run build\` first.`);
  process.exit(2);
}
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let checks = 0;
let failures = 0;
function check(label, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

// --- a scratch project ---------------------------------------------------------------------------
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-dsh-")));
const project = path.join(scratch, "project");
fs.mkdirSync(path.join(project, "src"), { recursive: true });
fs.writeFileSync(path.join(project, "README.md"), "# Demo\n\nA small project for the dsh check.\n");
for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(project, "src", `part${i}.ts`), `export const part${i} = ${i};\n`.repeat(5 + i * 3));
const git = (...a) => execFileSync("git", a, { cwd: project, stdio: "ignore" });
git("init", "-q");
git("add", ".");
git("-c", "user.name=check", "-c", "user.email=check@example.invalid", "commit", "-qm", "init");

const profilePatch = path.join(home, ".dsh", "profiles", "web", "cordis.patch.yml");
if (!fs.existsSync(path.dirname(profilePatch))) {
  console.error(`FATAL  no web profile under ${home}: run \`HOME=${home} ${dsh} plugin --profile web add …\` first (see the header).`);
  process.exit(2);
}
const savedPatch = fs.existsSync(profilePatch) ? fs.readFileSync(profilePatch, "utf8") : undefined;
const q = (s) => JSON.stringify(s);

/** The profile patch for one scenario. */
function patchFor(scenario) {
  const args = [entry, "--stdio", "--no-companion", "--root", project, ...(scenario.snapshot ? ["--snapshot-in-result"] : [])];
  if (pluginMode) {
    return `- id: vibe-atlas\n  config:\n    root: ${q(project)}\n    command: node\n    args: [${[entry, "--stdio", "--no-companion"].map(q).join(", ")}]\n`;
  }
  const policy = scenario.policy ? `        allowAppToolCalls: ${scenario.policy}\n` : "";
  return `- id: mcp-apps\n  config:\n    servers:\n      vibe-atlas:\n        transport: stdio\n        command: node\n        args: [${args.map(q).join(", ")}]\n${policy}`;
}

/** The stand-in "model": calls the two tools in turn, then answers; records every request body. */
function startModel(delayMs) {
  const requests = [];
  const steps = [
    { name: "mcp__vibe-atlas__show_atlas", arguments: {} },
    { name: "mcp__vibe-atlas__highlight_files", arguments: { files: [{ path: "README.md", kind: "reading", note: "dsh check" }] } },
  ];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () =>
      setTimeout(() => {
        let parsed = {};
        try {
          parsed = JSON.parse(body);
        } catch {
          // not JSON
        }
        requests.push(parsed);
        const done = (parsed.messages ?? []).filter((m) => m.role === "tool").length;
        // The harness also asks for a session title (no tools in that request): answer it plainly.
        const step = parsed.tools?.length ? steps[done] : undefined;
        const base = { id: "mock", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "mock-1" };
        const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
        const delta = step
          ? { role: "assistant", content: null, tool_calls: [{ index: 0, id: `call_${done}`, type: "function", function: { name: step.name, arguments: JSON.stringify(step.arguments) } }] }
          : { role: "assistant", content: "Stand-in reply: done." };
        const chunks = [
          { ...base, choices: [{ index: 0, delta, finish_reason: null }] },
          { ...base, choices: [{ index: 0, delta: {}, finish_reason: step ? "tool_calls" : "stop" }], usage },
        ];
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
        res.end("data: [DONE]\n\n");
      }, delayMs),
    );
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, requests, port: server.address().port })));
}

/** One `dsh web` session driven in headless Chrome. */
async function run(scenario) {
  fs.writeFileSync(profilePatch, patchFor(scenario));
  const model = await startModel(scenario.delayMs ?? 0);
  const providerPatch = path.join(scratch, `provider-${scenario.name}.yml`);
  fs.writeFileSync(
    providerPatch,
    `- id: llm-pi-ai\n  config:\n    providers:\n      mock:\n        apiKeyEnv: VIBE_ATLAS_DSH_CHECK_KEY\n        api: openai-completions\n        baseURL: http://127.0.0.1:${model.port}/v1\n        models:\n          - id: mock-1\n- id: agent-default-model\n  config:\n    provider: mock\n    model: mock-1\n`,
  );
  const child = spawn(dsh, ["--profile", "web", "--patch", providerPatch, "--no-open", "--port", "0"], {
    cwd: project,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    // SSH_CONNECTION: dsh's folder picker then uses its in-app dialog, never a system window.
    env: { ...process.env, HOME: home, VIBE_ATLAS_DSH_CHECK_KEY: "not-a-key", SSH_CONNECTION: "127.0.0.1 1 127.0.0.1 2" },
  });
  let log = "";
  child.stdout.on("data", (c) => (log += c));
  child.stderr.on("data", (c) => (log += c));
  const profileDir = fs.mkdtempSync(path.join(scratch, "chrome-"));
  let browser;
  try {
    const started = Date.now();
    while (!/token=/.test(log) && Date.now() - started < 90_000) await sleep(500);
    const url = /(http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)/.exec(log)?.[1];
    if (!url) throw new Error(`dsh web did not print its link: ${log.slice(-400)}`);
    browser = await chromium.launchPersistentContext(profileDir, { channel: "chrome", headless: true, viewport: { width: 1400, height: 1000 } });
    const page = browser.pages()[0] ?? (await browser.newPage());
    const calls = [];
    page.on("requestfinished", async (req) => {
      if (!req.url().endsWith("/api/mcp-apps/tools/call")) return;
      try {
        calls.push(JSON.parse(await (await req.response()).text()).result);
      } catch {
        calls.push({ ok: false, error: { message: "unreadable" } });
      }
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await sleep(4000);
    const click = async (locator, ms = 3000) => {
      if ((await locator.count()) === 0) return false;
      await locator.first().click({ timeout: ms }).catch(() => {});
      return true;
    };
    await click(page.getByRole("button", { name: "Continue" }));
    // A fresh profile asks for a workspace folder first.
    if (await click(page.getByRole("button", { name: "Choose workspace" }))) {
      await sleep(1000);
      await click(page.locator("button[aria-label='Edit path']"));
      await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
      await page.keyboard.type(project);
      await page.keyboard.press("Enter");
      await sleep(1500);
      await click(page.getByText("Open", { exact: true }));
      await sleep(2000);
    }
    await page.locator("div[role=textbox]").first().click({ timeout: 30_000 });
    await page.keyboard.type("Show the codebase map and mark README.md");
    await page.keyboard.press("Enter");
    let prompts = 0;
    let views = [];
    const until = Date.now() + (scenario.delayMs ? 75_000 : 40_000);
    while (Date.now() < until) {
      await sleep(2000);
      if (scenario.policy === "approve") {
        const allow = page.getByRole("button", { name: "Allow once" });
        if ((await allow.count()) > 0 && (await click(allow))) prompts += 1;
      }
      views = [];
      for (const frame of page.frames()) {
        if (frame === page.mainFrame()) continue;
        try {
          views.push(await frame.evaluate(() => ({ canvases: document.querySelectorAll("canvas").length, text: (document.body?.innerText ?? "").replace(/\s+/g, " ") })));
        } catch {
          // a frame that went away
        }
      }
      views = views.filter((v) => /Vibe Atlas/.test(v.text));
      const finished = model.requests.filter((r) => r.tools?.length).length >= 3;
      const settled = views.length >= 2 && views.every((v) => /\d+ files/.test(v.text) || /not permitted|idle|denied|rejected/i.test(v.text));
      if (finished && (pluginMode || settled)) break;
    }
    const mainText = await page.evaluate(() => document.body.innerText);
    return { requests: model.requests.filter((r) => r.tools?.length), views, calls, prompts, interactive: /Interactive App/.test(mainText) };
  } finally {
    await browser?.close().catch(() => {});
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // already gone
    }
    await sleep(1500);
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // already gone
    }
    model.server.close();
  }
}

/** What the model was sent: the tools it was offered and the tool results it read. */
function modelSide(result) {
  const first = result.requests[0];
  const offered = (first?.tools ?? []).map((t) => t.function?.name).filter((n) => n?.startsWith("mcp__vibe-atlas__"));
  const last = result.requests.at(-1);
  const toolMessages = (last?.messages ?? []).filter((m) => m.role === "tool").map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
  return { offered, toolMessages, bytes: toolMessages.map((t) => t.length) };
}

const scenarios = pluginMode
  ? [{ name: "plugin" }]
  : [
      { name: "allow", policy: "allow" },
      { name: "deny" },
      { name: "deny-snap", snapshot: true },
      { name: "approve", policy: "approve", delayMs: 8000 },
    ].filter((s) => !only || only.includes(s.name));

const version = execFileSync(dsh, ["--version"], { env: { ...process.env, HOME: home } }).toString().trim();
console.log(`dsh ${version}, ${pluginMode ? "dsh-vibe-atlas (this repository)" : "dsh-mcp-apps"}; scratch ${scratch}\n`);
const measured = {};
try {
  for (const scenario of scenarios) {
    console.log(`--- ${scenario.name}`);
    let result;
    try {
      result = await run(scenario);
    } catch (error) {
      check(`${scenario.name}: the session ran`, false, String(error.message ?? error).slice(0, 300));
      continue;
    }
    const side = modelSide(result);
    measured[scenario.name] = side.bytes;
    const drawn = result.views.filter((v) => v.canvases > 0 && /\d+ files/.test(v.text));
    const calls = { ok: result.calls.filter((c) => c?.ok).length, refused: result.calls.filter((c) => c && !c.ok).map((c) => c.error?.message) };
    check(`${scenario.name}: the model was offered show_atlas and highlight_files and both ran`, side.offered.includes("mcp__vibe-atlas__show_atlas") && side.toolMessages.length === 2, { offered: side.offered, results: side.toolMessages.length });
    check(
      `${scenario.name}: the model read the tool results as text only (summary, highlight note), never the file list`,
      /^Vibe Atlas for /.test(side.toolMessages[0] ?? "") && /^Highlighted 1 file/.test(side.toolMessages[1] ?? "") && !side.toolMessages.some((t) => t.includes('"files"') || t.includes("snapshot")),
      { bytes: side.bytes },
    );
    if (scenario.name === "plugin") {
      check("plugin: the view's own tools are not offered to the model (--no-app-tools)", !side.offered.some((n) => /atlas_data|file_preview/.test(n)), side.offered);
      check("plugin: core dsh shows no inline view (no Interactive App card, no view frame)", !result.interactive && result.views.length === 0, { interactive: result.interactive, views: result.views.length });
    } else if (scenario.name === "allow") {
      check("allow: both tool cards draw the map inline", drawn.length >= 2, { views: result.views.map((v) => v.text.slice(0, 80)) });
      check("allow: the view read the map with its own atlas_data call", calls.ok >= 1 && calls.refused.length === 0, calls);
      check("allow: the map shows the highlight", result.views.some((v) => v.text.includes("README.md")));
    } else if (scenario.name === "deny") {
      check("deny: no map is drawn, the view says its atlas_data call was refused", drawn.length === 0 && result.views.some((v) => /not permitted/.test(v.text)), { views: result.views.map((v) => v.text.slice(0, 120)), calls });
    } else if (scenario.name === "deny-snap") {
      check("deny-snap: both tool cards draw the map from structuredContent", drawn.length >= 2, { views: result.views.map((v) => v.text.slice(0, 80)) });
      check("deny-snap: with no app tool call", result.calls.length === 0, calls);
    } else if (scenario.name === "approve") {
      check("approve: the user is asked before the view's read (once per view)", result.prompts >= 1, { prompts: result.prompts });
      check("approve: approved while the turn runs, the map draws", drawn.length >= 1 && calls.ok >= 1, { calls, views: result.views.map((v) => v.text.slice(0, 80)) });
    }
  }
  if (measured.deny && measured["deny-snap"]) {
    check("--snapshot-in-result adds nothing to what the model reads", JSON.stringify(measured.deny) === JSON.stringify(measured["deny-snap"]), measured);
  }
} finally {
  if (savedPatch === undefined) fs.rmSync(profilePatch, { force: true });
  else fs.writeFileSync(profilePatch, savedPatch);
  if (argv.includes("--keep")) console.log(`scratch kept at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
console.log(`\n${checks - failures}/${checks} checks passed.`);
process.exit(failures === 0 ? 0 : 1);
