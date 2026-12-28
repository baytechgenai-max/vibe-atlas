/**
 * Round-trip check for the round-48 documents, in headless Chrome: `compare-sessions --json`,
 * `export --json` and a folder's `export --json` overview are rendered again with
 * `vibe-atlas import <file.json> --html/--md` (the same bytes the direct `--html` / `--md` write)
 * and each imported HTML page is opened from disk with `file://`.
 *
 * For every page: no <script>, no inline event handler or javascript: link, the strict
 * Content-Security-Policy meta (`default-src 'none'`, no script), exactly one request (the file
 * itself: no network, no subresource), no console error or warning, the expected report on
 * screen, and at 390x844 the page fits the width without sideways scrolling. Saves a screenshot
 * of each page at 390 px when `--shot <dir>` is given.
 *
 *   node infra/scripts/import-doc-check.mjs [--cli backend/dist/index.js] [--shot <dir>]
 *
 * Needs the built CLI (`bun run build`). Starts its own headless Chrome on a scratch profile and
 * keeps every file it writes (HOME, config, transcripts, exports) in a temporary folder removed
 * on exit. Exits non-zero on any failed check.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const cli = path.resolve(args.get("--cli") ?? path.join(root, "backend", "dist", "index.js"));
const shotDir = args.get("--shot");
const cdpPort = Number(args.get("--cdp") ?? 9351);
if (!fs.existsSync(cli)) {
  console.error(`FATAL  built CLI not found: ${cli} (run: bun run build)`);
  process.exit(2);
}

const cleanups = [];
const results = [];
const problems = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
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

/** A copy of the environment with every agent override removed and HOME/XDG/APPDATA on `home`. */
function isolatedEnv(home) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(VIBE_ATLAS_|CLAUDE_CONFIG_DIR$|CODEX_HOME$|INTERPRETER_HOME$|GEMINI_CLI_HOME$|QWEN_HOME$|KIMI_SHARE_DIR$|CRUSH_|OPENHANDS_|PI_|JANUS_|OMP_PROFILE$|REASONIX_|FREEHAND_HOME$|CODEWHALE_HOME$|JCODE_|AMAZONQ_|AIDER_|ZED_|CONTINUE_|VSCODE_|GOOSE_|COPILOT_|CLINE_|ROO_|KILO_|OPENCODE_|MIMOCODE_|QODER_|DROID_|DEVIN_)/.test(key)) delete env[key];
  }
  const rootDir = path.parse(home).root;
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    HOMEDRIVE: rootDir.replace(/[\\/]+$/, ""),
    HOMEPATH: home.slice(rootDir.length),
    APPDATA: path.join(home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(home, "AppData", "Local"),
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
    TZ: "UTC",
  };
}

function findChrome() {
  const candidates = [process.env.CHROME, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate));
}

/** A loopback server that only says 404: any request that is not the file itself is caught by the page's CSP and counted. */
function deadServer() {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits++;
    res.writeHead(404);
    res.end("not found");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, hits: () => hits })));
}

try {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-import-doc-")));
  cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const home = path.join(tmp, "home");
  const config = path.join(tmp, "claude");
  const repo = path.join(tmp, "proj");
  const empty = path.join(tmp, "empty");
  const docs = path.join(tmp, "docs");
  for (const dir of [home, path.join(home, ".config"), path.join(home, ".local", "share"), config, path.join(repo, "src"), empty, docs]) fs.mkdirSync(dir, { recursive: true });
  const env = { ...isolatedEnv(home), CLAUDE_CONFIG_DIR: config };
  fs.writeFileSync(path.join(repo, "src", "app.ts"), "export const answer = 41;\n");

  // Two real Claude Code transcripts for the folder: A (an earlier attempt) and B (the latest).
  const folder = path.join(config, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  const at = (m) => new Date(Date.UTC(2026, 11, 20, 10, m, 0)).toISOString();
  const prompt = (session, text, m) => JSON.stringify({ type: "user", cwd: repo, sessionId: session, timestamp: at(m), message: { role: "user", content: text } });
  const call = (session, id, name, input, m) => [
    JSON.stringify({ type: "assistant", cwd: repo, sessionId: session, timestamp: at(m), message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ type: "user", cwd: repo, sessionId: session, timestamp: at(m + 1), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }),
  ];
  fs.writeFileSync(
    path.join(folder, "aaaa1111.jsonl"),
    [prompt("aaaa1111", "fix the off-by-one in src/app.ts", 0), ...call("aaaa1111", "t1", "Edit", { file_path: path.join(repo, "src", "app.ts"), old_string: "41", new_string: "42" }, 2)].join("\n") + "\n",
  );
  fs.writeFileSync(
    path.join(folder, "bbbb2222.jsonl"),
    [
      prompt("bbbb2222", "fix the off-by-one in src/app.ts and run the tests", 5),
      ...call("bbbb2222", "t2", "Edit", { file_path: path.join(repo, "src", "app.ts"), old_string: "41", new_string: "42" }, 7),
      ...call("bbbb2222", "t3", "Bash", { command: "npm test" }, 9),
    ].join("\n") + "\n",
  );

  const run = (cliArgs) => {
    const res = spawnSync(process.execPath, [cli, ...cliArgs], { env, encoding: "utf8", cwd: repo, timeout: 90_000 });
    return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
  };
  const mustRun = (cliArgs, what) => {
    const r = run(cliArgs);
    check(`cli: ${what}`, r.status === 0, r.status === 0 ? "" : (r.stderr || r.stdout).trim().slice(0, 200));
    return r;
  };

  // 1. The three JSON exports, the direct renders, and the same pages rendered again by `import`.
  const cmpJson = path.join(docs, "compare.json");
  const sessJson = path.join(docs, "session.json");
  const overJson = path.join(docs, "overview.json");
  fs.writeFileSync(cmpJson, mustRun(["compare-sessions", "aaaa1111", "bbbb2222", "--folder", repo, "--json"], "compare-sessions --json writes the comparison").stdout);
  fs.writeFileSync(sessJson, mustRun(["export", "latest", "--folder", repo, "--json"], "export latest --json writes the session document").stdout);
  fs.writeFileSync(overJson, mustRun(["export", "--folder", empty, "--json"], "export --json on an empty folder writes the overview document").stdout);
  for (const [name, text] of [["compare.json", cmpJson], ["session.json", sessJson], ["overview.json", overJson]]) {
    let parsed = null;
    try {
      parsed = JSON.parse(fs.readFileSync(text, "utf8"));
    } catch {}
    check(`json: ${name} is a JSON object`, !!parsed && typeof parsed === "object" && !Array.isArray(parsed), parsed ? `keys: ${Object.keys(parsed).slice(0, 6).join(", ")}` : "not JSON");
  }

  const pages = [];
  const render = (name, jsonFile, directArgs, importExt, expected) => {
    const direct = path.join(docs, `${name}-direct.${importExt}`);
    const viaImport = path.join(docs, `${name}-import.${importExt}`);
    mustRun([...directArgs.slice(0, -1), direct], `${name}: ${directArgs[0]} writes the direct .${importExt}`);
    mustRun(["import", jsonFile, importExt === "html" ? "--html" : "--md", viaImport], `${name}: import writes the .${importExt}`);
    const a = fs.readFileSync(direct, "utf8");
    const b = fs.readFileSync(viaImport, "utf8");
    check(`${name}: import .${importExt} is byte-identical to the direct write`, a === b, `${a.length} bytes`);
    if (importExt === "md") {
      check(`${name}: the Markdown has no HTML document, script or local path`, !/<html|<script|<style/i.test(b) && !/\/Users\/|\/home\/[a-z]/i.test(b), `${b.split("\n").length} lines`);
    } else {
      pages.push({ name, file: viaImport, expected });
    }
  };
  render("compare", cmpJson, ["compare-sessions", "aaaa1111", "bbbb2222", "--folder", repo, "--html", "X"], "html", ["Comparing A and B", "Differences", "Overlaps"]);
  render("compare", cmpJson, ["compare-sessions", "aaaa1111", "bbbb2222", "--folder", repo, "--md", "X"], "md");
  render("session", sessJson, ["export", "latest", "--folder", repo, "--html", "X"], "html", ["Before you trust it", "src/app.ts"]);
  render("session", sessJson, ["export", "latest", "--folder", repo, "--md", "X"], "md");
  render("overview", overJson, ["export", "--folder", empty, "--html", "X"], "html", ["Activity overview in empty"]);
  render("overview", overJson, ["export", "--folder", empty, "--md", "X"], "md");

  // 2. Each imported HTML page, opened from disk in headless Chrome.
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome found; set CHROME");
  const dead = await deadServer();
  cleanups.push(() => new Promise((resolve) => { dead.server.closeAllConnections(); dead.server.close(() => resolve()); }));
  const deadOrigin = `http://127.0.0.1:${dead.server.address().port}`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-import-doc-cdp-"));
  cleanups.push(() => fs.rmSync(profile, { recursive: true, force: true }));
  const proc = spawn(chrome, [
    "--headless=new",
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profile}`,
    "--use-mock-keychain",
    "--password-store=basic",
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
  cleanups.push(() => ws.close());
  let nextId = 0;
  const pending = new Map();
  const requests = [];
  const consoleProblems = [];
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      return message.error ? reject(new Error(message.error.message)) : resolve(message.result);
    }
    if (message.method === "Network.requestWillBeSent") requests.push(message.params.request.url);
    if (message.method === "Runtime.exceptionThrown") consoleProblems.push(`exception: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`);
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") consoleProblems.push(`console.error: ${message.params.args.map((a) => a.value ?? a.description).join(" ")}`);
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") consoleProblems.push(`log: ${message.params.entry.text}`);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;
  const waitFor = async (expression, ms) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if (await evaluate(expression)) return true;
      await sleep(100);
    }
    return false;
  };
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Network.enable");

  // A page must not ask for anything: the only request allowed is the file itself, and any
  // attempt at http(s) would fail the "no request" check below.
  const report = {};
  for (const page of pages) {
    requests.length = 0;
    consoleProblems.length = 0;
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: "about:blank" });
    await sleep(100);
    requests.length = 0;
    const fileUrl = pathToFileURL(page.file).href;
    await send("Page.navigate", { url: fileUrl });
    const loaded = await waitFor(`document.readyState === "complete" && !!document.querySelector("meta[http-equiv=\\"Content-Security-Policy\\"]")`, 20000);
    const doc = await evaluate(`(() => {
      const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? "";
      const text = document.body?.innerText ?? "";
      const handlers = [...document.querySelectorAll("*")].filter((el) => [...el.attributes].some((a) => /^on/i.test(a.name) || /^\\s*javascript:/i.test(a.value ?? ""))).length;
      return {
        scripts: document.scripts.length,
        csp,
        handlers,
        iframes: document.querySelectorAll("iframe, object, embed, img, link[rel=stylesheet], video, audio, source").length,
        title: document.title,
        text,
        h1: document.querySelector("h1")?.textContent ?? "",
        lang: document.documentElement.lang,
        docWidth: document.documentElement.scrollWidth,
        width: innerWidth,
      };
    })()`);
    const external = requests.filter((u) => u !== fileUrl);
    check(`${page.name}: loaded from disk`, loaded && doc.scripts === 0, `${doc.title} · ${doc.text.length} chars`);
    check(`${page.name}: no <script>, no inline event handler or javascript: link, no embedded content`, doc.scripts === 0 && doc.handlers === 0 && doc.iframes === 0, `scripts=${doc.scripts} handlers=${doc.handlers} media=${doc.iframes}`);
    check(`${page.name}: strict CSP meta (default-src 'none'; inline style by hash only)`, /^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/=]+'; base-uri 'none'; form-action 'none'$/.test(doc.csp), doc.csp.slice(0, 90));
    // The CSP is proven by the page: no request other than its own file, to the file or to the network.
    check(`${page.name}: no network or subresource request (only the file itself)`, requests.length === 1 && requests[0] === fileUrl && external.length === 0, requests.map((u) => u.replace(pathToFileURL(tmp).href, "…")).join(", "));
    check(`${page.name}: no console error or warning`, consoleProblems.length === 0, consoleProblems.slice(0, 3).join("; "));
    const wanted = page.expected.every((needle) => doc.text.includes(needle));
    check(`${page.name}: the report is on screen (${page.expected.join(", ")})`, wanted && doc.h1.length > 0 && doc.lang === "en", `h1: ${doc.h1}`);
    // 390x844: the page fits the phone's width, no sideways scrolling.
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(250);
    const fit = await evaluate(`({ doc: document.documentElement.scrollWidth, win: window.innerWidth, body: document.body.scrollWidth, tall: document.documentElement.scrollHeight })`);
    check(`${page.name}: at 390x844 the page fits the width (no horizontal overflow)`, fit.doc <= fit.win + 1 && fit.body <= fit.win + 1, `${fit.doc}/${fit.win} px wide, ${fit.tall} px tall`);
    if (shotDir) {
      fs.mkdirSync(shotDir, { recursive: true });
      const shot = path.join(shotDir, `${page.name}-phone.png`);
      const data = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(shot, Buffer.from(data.data, "base64"));
      report[page.name] = shot;
    }
    // Back to desktop for the next page.
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  }
  if (shotDir) check("screenshots saved at 390 px", Object.values(report).every((f) => fs.statSync(f).size > 4000), Object.values(report).map((f) => path.basename(f)).join(", "));
  // Nothing reached the dead loopback server: the pages never asked the network.
  check("no request reached a server", dead.hits() === 0, `${deadOrigin} received ${dead.hits()}`);
  check("no console errors in any page", problems.length === 0, problems.slice(0, 3).join("; "));
} catch (error) {
  check("run", false, error instanceof Error ? error.message : String(error));
} finally {
  await cleanup();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
