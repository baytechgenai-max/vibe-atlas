/**
 * Builds the static web demo: the real, unmodified map bundle (`backend/dist/ui/atlas.html`)
 * playing a scripted agent session on a precomputed snapshot of a public repository. No server:
 * a small inline shim answers the view's companion requests (`/api/atlas`, `/api/highlights`,
 * `/api/preview`) from data embedded in the page, and the page's CSP forbids every network
 * request (`connect-src 'none'`), so nothing leaves the browser.
 *
 *   bun run build
 *   node infra/scripts/build-web-demo.mjs [--out infra/web-demo/dist] [--name opencode] \
 *     [--repo-url https://github.com/<org>/vibe-atlas] [--npm-published]
 *
 * `--npm-published` shows the `npx -y vibe-atlas open .` line with a Copy button. Leave it off until
 * the package is on npm under our account: a page telling visitors to run an unregistered package
 * name with `-y` runs whatever a stranger publishes under that name first.
 *
 * Output: `index.html` (everything inline) and `_headers` (CSP for Cloudflare Pages). The build
 * fails if the output holds an absolute local path, loads anything from the network, or the
 * session does not fit the snapshot. Deploy the folder as is.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findLocalPaths } from "../web-demo/leaks.mjs";
import { validateSession } from "../web-demo/replay.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const name = args.get("--name") ?? "opencode";
const out = path.resolve(args.get("--out") ?? path.join(ROOT, "infra", "web-demo", "dist"));
const files = {
  ui: path.resolve(args.get("--ui") ?? path.join(ROOT, "backend", "dist", "ui", "atlas.html")),
  snapshot: path.resolve(args.get("--snapshot") ?? path.join(ROOT, "data", "samples", `${name}.snapshot.json`)),
  demo: path.resolve(args.get("--demo") ?? path.join(ROOT, "data", "samples", `${name}.demo.json`)),
  session: path.resolve(args.get("--session") ?? path.join(ROOT, "infra", "web-demo", "session.json")),
  replay: path.join(ROOT, "infra", "web-demo", "replay.mjs"),
  icon: path.join(ROOT, "docs", "assets", "icon.svg"),
};
// The repository is public (2026-12-20), so the demo links to it unless told otherwise.
const repoUrl = args.get("--repo-url") ?? "https://github.com/baytechgenai-max/vibe-atlas";
// A flag with no value: the argument loop above pairs it with the next word, so check argv itself
// (and pass it last).
const npmPublished = process.argv.includes("--npm-published");

function fail(message) {
  console.error(`build-web-demo: ${message}`);
  process.exit(1);
}
for (const [key, file] of Object.entries(files)) {
  if (!fs.existsSync(file)) fail(`missing ${key}: ${path.relative(ROOT, file)}${key === "ui" ? " (run `bun run build` first)" : ""}`);
}
if (repoUrl && !/^https:\/\/[\w.-]+\/[\w./-]+$/.test(repoUrl)) fail(`--repo-url must be a plain https URL, got ${repoUrl}`);

const ui = fs.readFileSync(files.ui, "utf8");
const snapshot = JSON.parse(fs.readFileSync(files.snapshot, "utf8"));
const demo = JSON.parse(fs.readFileSync(files.demo, "utf8"));
const session = JSON.parse(fs.readFileSync(files.session, "utf8"));

// The snapshot must already be scrubbed (see make-demo-snapshot.mjs): a bare root, no local state.
if (snapshot.root.includes("/") || snapshot.root.includes("\\")) fail(`snapshot root must be a bare name, got ${snapshot.root}`);
if (snapshot.totals.dirty !== 0 || snapshot.files.some((file) => file[6] & 1)) fail("snapshot carries uncommitted-change flags from a local checkout");
if (snapshot.files.some((file) => file[0].startsWith("/") || /^[A-Za-z]:/.test(file[0]))) fail("snapshot holds an absolute file path");
const problems = validateSession(session, snapshot.files.map((file) => file[0]));
if (problems.length) fail(`session does not fit the snapshot:\n  ${problems.join("\n  ")}`);
for (const [key, value] of Object.entries(session.view ?? {})) {
  if (!["focus", "color", "ui", "theme", "density"].includes(key) || typeof value !== "string") fail(`session.view.${key} is not a view parameter`);
}
if (session.view?.focus && !snapshot.files.some((file) => file[0].startsWith(`${session.view.focus}/`))) fail(`session.view.focus ${session.view.focus} is not a folder in the snapshot`);
for (const step of session.steps) if (!demo.previews?.[step.path]) fail(`no preview for ${step.path}; rerun make-demo-snapshot.mjs`);

// The view must load nothing from the network: one inline module script, no external src/href.
if (/<(?:script|link|img|iframe)\b[^>]*\b(?:src|href)=["']?(?:https?:)?\/\//i.test(ui)) fail("the UI bundle references an external resource");
const scripts = ui.match(/<script\b/gi) ?? [];
if (scripts.length !== 1 || !/<script type="module"/.test(ui)) fail("expected the UI bundle to be one inline module script");

const replaySource = fs
  .readFileSync(files.replay, "utf8")
  .replace(/^export /gm, "");
if (/^\s*import\b/m.test(replaySource)) fail("replay.mjs must not import anything");

const escapeHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** JSON that is safe inside a <script> element: no `</script>`, no `<!--`. */
const scriptJson = (value) =>
  JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

const source = demo.source;
const shortCommit = source.commit.slice(0, 7);
const title = "Vibe Atlas — watch your AI agent work on a live map of your codebase";
const command = "npx -y vibe-atlas open .";
const description = npmPublished
  ? `Live demo: a scripted agent session replayed on a map of the sst/opencode repository. Map your own project with one command: ${command}`
  : "Live demo: a scripted agent session replayed on a map of the sst/opencode repository. Vibe Atlas 0.1.0 is not on npm yet.";
const ownRepo = npmPublished ? `Map and preview your own project:  ${command}` : repoUrl
  ? `Vibe Atlas is not on npm yet; install it from source: ${repoUrl}`
  : "Vibe Atlas is not on npm yet; install it from source when it launches.";
const icon = `data:image/svg+xml,${encodeURIComponent(fs.readFileSync(files.icon, "utf8").trim())}`;

const data = {
  snapshot,
  previews: demo.previews,
  session: { loopMs: session.loopMs, idleCaption: session.idleCaption, steps: session.steps },
  view: session.view ?? {},
};

const head = `
  <meta name="description" content="${escapeHtml(description)}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:type" content="website">
  <meta name="twitter:card" content="summary">
  <link rel="icon" href="${icon}">
  <style>
    .demo-pill { position: fixed; z-index: 50; left: 50%; bottom: 44px; transform: translateX(-50%);
      width: min(680px, calc(100vw - 24px)); box-sizing: border-box; padding: 10px 14px 10px 14px;
      border-radius: 12px; background: rgba(14, 17, 22, 0.92); color: #e8ecf3;
      font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
      box-shadow: 0 8px 30px rgba(0, 0, 0, 0.35); pointer-events: auto; }
    .demo-pill[hidden] { display: none; }
    .demo-row { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .demo-row + .demo-row { margin-top: 6px; color: #aab3c2; font-size: 12px; flex-wrap: wrap; }
    .demo-tag { flex: none; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; color: #0e1116;
      background: #ffb020; border-radius: 999px; padding: 1px 8px; }
    .demo-caption { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
    .demo-cmd { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #e8ecf3;
      background: rgba(255, 255, 255, 0.08); border-radius: 6px; padding: 2px 8px; }
    .demo-pill button, .demo-pill a { font: inherit; color: #9db8ff; background: none; border: 0; padding: 0;
      cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
    .demo-pill .demo-close { flex: none; margin-left: auto; text-decoration: none; color: #aab3c2; font-size: 16px; line-height: 1; }
    /* The intro strip sits above the map and takes its height from the view: the page becomes a
       column (strip, then the view filling the rest), so hiding the strip gives the map the room. */
    html > body { display: flex; flex-direction: column; height: 100vh; height: 100dvh; overflow: hidden; }
    body > #app { flex: 1 1 auto; height: auto; min-height: 0; }
    .demo-intro { flex: none; display: flex; align-items: flex-start; gap: 12px; padding: 10px 12px 10px 16px;
      background: var(--surface); color: var(--text); border-bottom: 1px solid var(--border);
      border-left: 4px solid #ffb020; font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    .demo-intro[hidden] { display: none; }
    .demo-intro-text { flex: 1; min-width: 0; }
    .demo-intro p { margin: 0; }
    .demo-intro p + p { margin-top: 2px; }
    .demo-intro-hook { font-size: 15px; font-weight: 700; letter-spacing: -0.01em; }
    .demo-intro-what { color: var(--text); }
    .demo-intro-get { color: var(--muted); font-size: 12.5px; }
    .demo-intro-get strong { color: var(--text); font-weight: 600; }
    .demo-intro a, .demo-intro button.demo-link { font: inherit; color: inherit; background: none; border: 0; padding: 0;
      cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
    .demo-intro code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px;
      color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: 1px 6px; }
    .demo-intro-close { flex: none; width: 32px; height: 32px; margin: -4px -4px 0 0; border: 0; border-radius: 8px;
      background: none; color: var(--muted); font: 20px/1 ui-sans-serif, system-ui, sans-serif; cursor: pointer; }
    .demo-intro-close:hover, .demo-intro-close:focus-visible { color: var(--text); background: var(--bg); }
    @media (max-width: 520px) { .demo-intro { padding: 8px 6px 8px 12px; gap: 6px; font-size: 12.5px; }
      .demo-intro-hook { font-size: 14px; } .demo-intro-get { font-size: 12px; } .demo-intro-tip { display: none; } }
    /* Phones: one row, above the legend (which wraps to two rows there). */
    @media (max-width: 520px) { .demo-pill { bottom: 76px; padding: 8px 10px; } .demo-row + .demo-row { display: none; } }
  </style>
  <script type="application/json" id="atlas-demo-data">${scriptJson(data)}</script>
  <script>
(function () {
  "use strict";
${replaySource}
  var data = JSON.parse(document.getElementById("atlas-demo-data").textContent);
  var snapshot = data.snapshot;
  var startedAt = Date.now();
  var t0 = performance.now();
  var params = new URLSearchParams(location.search);
  var off = params.get("replay") === "off";
  // Open on the folder the session works in, unless the link says otherwise. The view reads its
  // parameters from the address (source/http.ts), so set them before its module runs.
  var changed = false;
  Object.keys(data.view).forEach(function (key) {
    if (!params.has(key)) { params.set(key, data.view[key]); changed = true; }
  });
  if (changed) history.replaceState(null, "", location.pathname + "?" + params.toString() + location.hash);
  var sizes = new Map(snapshot.files.map(function (f) { return [f[0], f[2]]; }));
  window.__atlasDemo = { served: 0, highlights: 0, caption: "" };

  function state() {
    if (off) return { highlights: [], caption: "Replay off. Hover, click and zoom the map." };
    return highlightsAt(data.session, performance.now() - t0, startedAt);
  }
  function show(caption) {
    window.__atlasDemo.caption = caption;
    var el = document.getElementById("demo-caption");
    if (el && el.textContent !== caption) el.textContent = caption;
  }
  function reply(body, status) {
    window.__atlasDemo.served++;
    return Promise.resolve(new Response(JSON.stringify(body), {
      status: status || 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    }));
  }
  var realFetch = window.fetch;
  // The view's companion transport (source/http.ts) asks for /api/*; answer it from the page.
  window.fetch = function (input, init) {
    var url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin !== location.origin || url.pathname.indexOf("/api/") !== 0) return realFetch.call(window, input, init);
    var now = state();
    window.__atlasDemo.highlights = now.highlights.length;
    show(now.caption);
    if (url.pathname === "/api/atlas") {
      return reply({ snapshot: Object.assign({}, snapshot, { highlights: now.highlights }) });
    }
    if (url.pathname === "/api/highlights") return reply({ root: snapshot.root, highlights: now.highlights });
    if (url.pathname === "/api/preview") {
      var file = url.searchParams.get("file") || "";
      var preview = data.previews[file];
      if (preview) return reply(preview);
      return reply({
        file: file,
        lines: [
          "// The web demo carries the map of " + ${JSON.stringify(source.repo)} + ", not its source.",
          "// Previews are included only for the files the replay touches.",
          "// " + ${JSON.stringify(ownRepo)},
        ],
        truncated: false,
        binary: false,
        bytes: sizes.get(file) || 0,
      });
    }
    return reply({ error: "Not part of the web demo." }, 404);
  };

  document.addEventListener("DOMContentLoaded", function () {
    var copy = document.getElementById("demo-copy");
    if (copy) copy.addEventListener("click", function () {
      var done = function () { copy.textContent = "Copied"; setTimeout(function () { copy.textContent = "Copy"; }, 1500); };
      if (navigator.clipboard) navigator.clipboard.writeText(${JSON.stringify(npmPublished ? command : "")}).then(done, function () {});
    });
    var introCopy = document.getElementById("demo-intro-copy");
    if (introCopy) introCopy.addEventListener("click", function () {
      var done = function () { introCopy.textContent = "Copied"; setTimeout(function () { introCopy.textContent = "Copy"; }, 1500); };
      if (navigator.clipboard) navigator.clipboard.writeText(${JSON.stringify(npmPublished ? command : "")}).then(done, function () {});
    });
    // The intro stays hidden once a visitor closes it (best effort: storage may be off).
    var intro = document.getElementById("demo-intro");
    try { if (intro && localStorage.getItem("atlas-demo-intro") === "hidden") intro.hidden = true; } catch (e) {}
    var introClose = document.getElementById("demo-intro-close");
    if (introClose) introClose.addEventListener("click", function () {
      intro.hidden = true;
      try { localStorage.setItem("atlas-demo-intro", "hidden"); } catch (e) {}
    });
    var close = document.getElementById("demo-close");
    if (close) close.addEventListener("click", function () { document.getElementById("demo-pill").hidden = true; });
    show(state().caption);
  });
})();
  </script>
`;

// First thing a visitor reads: what the product is, what the page is showing, how to get it.
const hook = "Watch your AI agent work on a live map of your codebase.";
const getIt = npmPublished
  ? `<strong>Get it:</strong> in your project, run <code>${escapeHtml(command)}</code>
        <button type="button" class="demo-link" id="demo-intro-copy">Copy</button>, then start your agent as usual.`
  : repoUrl
    ? `<strong>Get it:</strong> not on npm yet. Run it from source (Node 20+):
        <a href="${escapeHtml(repoUrl)}" rel="noopener">Vibe Atlas on GitHub</a>.`
    : `<strong>Get it:</strong> not on npm yet. It runs from source today; the public repository is coming soon.`;
const intro = `
  <section class="demo-intro" id="demo-intro" aria-label="About Vibe Atlas">
    <div class="demo-intro-text">
      <p class="demo-intro-hook" id="demo-intro-hook">${escapeHtml(hook)}</p>
      <p class="demo-intro-what">This is a scripted agent session on
        <a href="${escapeHtml(source.url)}" rel="noopener">${escapeHtml(source.repo)}</a>: files light up as the agent
        reads and edits them.<span class="demo-intro-tip"> Hover, click and zoom the map.</span></p>
      <p class="demo-intro-get">${getIt}</p>
    </div>
    <button type="button" class="demo-intro-close" id="demo-intro-close" aria-label="Hide this introduction">×</button>
  </section>
`;

const pill = `
  <div class="demo-pill" id="demo-pill" role="region" aria-label="About this demo">
    <div class="demo-row">
      <span class="demo-tag">REPLAY</span>
      <span class="demo-caption" id="demo-caption" aria-live="off"></span>
      <button type="button" class="demo-close" id="demo-close" aria-label="Hide this box">×</button>
    </div>
    <div class="demo-row">
      ${npmPublished
        ? `<span>Your own repo:</span><code class="demo-cmd">${escapeHtml(command)}</code>
      <button type="button" id="demo-copy">Copy</button>`
        : `<span>Your own repo: not on npm yet; it runs from source.</span>`}
      <span class="demo-src">· Scripted session on <a href="${escapeHtml(source.url)}" rel="noopener">${escapeHtml(source.repo)}</a>
        @${escapeHtml(shortCommit)} (${escapeHtml(source.license)}${source.copyright ? `, ${escapeHtml(source.copyright)}` : ""})${repoUrl ? ` · <a href="${escapeHtml(repoUrl)}" rel="noopener">Vibe Atlas on GitHub</a>` : ""}</span>
    </div>
  </div>
`;

let html = ui;
if (!/<title>Vibe Atlas<\/title>/.test(html)) fail("the UI bundle has no <title>Vibe Atlas</title> to replace");
html = html.replace(/<title>Vibe Atlas<\/title>/, () => `<title>${escapeHtml(title)}</title>${head}`);
if ((html.match(/<body>/g) ?? []).length !== 1) fail("expected the UI bundle to have one <body>");
html = html.replace("<body>", () => `<body>${intro}`);
if (!html.includes("</body>")) fail("the UI bundle has no </body>");
html = html.replace(/<\/body>(?![\s\S]*<\/body>)/, () => `${pill}</body>`);

const csp = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");
const headers = `/*\n  Content-Security-Policy: ${csp}\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n`;

const outputs = { "index.html": html, _headers: headers };
for (const [file, text] of Object.entries(outputs)) {
  const leaks = findLocalPaths(text);
  if (leaks.length) fail(`${file} would publish a local path: ${leaks.slice(0, 3).join(", ")}`);
  if (text.includes("/Users/")) fail(`${file} contains "/Users/"`);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const [file, text] of Object.entries(outputs)) fs.writeFileSync(path.join(out, file), text);
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
console.log(
  `web demo: ${path.relative(ROOT, out) || out}/index.html ${kb(Buffer.byteLength(html))} ` +
    `(${source.repo}@${shortCommit}, ${snapshot.files.length} files, ${session.steps.length} steps over ${session.loopMs / 1000} s)`,
);
