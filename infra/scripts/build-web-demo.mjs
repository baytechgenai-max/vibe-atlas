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
 * name with `-y` runs whatever a stranger publishes under that name first. Until then, with a
 * GitHub `--repo-url`, the page leads with the no-clone line that installs from the repository
 * itself (`npx -y github:<owner>/<repo>#main recap .`, as in the README), and the clone second.
 *
 * The page also shows the recap of the session it replays ("what changed, and what to check before
 * you trust it"): the steps' tool calls are written as a Claude Code transcript
 * (`infra/web-demo/transcript.mjs`) and the real recap code (`backend/src/session-recap.ts`,
 * `session-review.ts`, `recap-export.ts`) runs on it here, at build time. The checklist is the
 * very section `recap --export` writes, its heading nested as an h3 under the recap's h2. Under
 * bun the TypeScript is imported as is; under Node it is bundled first with the backend's esbuild.
 *
 * The comparison panel shows what the `compare_sessions` tool prints for the replayed session (B)
 * and a second scripted session, an earlier attempt at the same task (`infra/web-demo/compare.json`,
 * A): the real compare code (`backend/src/session-compare.ts`) runs on both transcripts at build time.
 *
 * Output: `index.html` (everything inline) and `_headers` (CSP for Cloudflare Pages). The build
 * fails if the output holds an absolute local path, loads anything from the network, or the
 * session does not fit the snapshot. Deploy the folder as is.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findLocalPaths } from "../web-demo/leaks.mjs";
import { momentsOf, validateCompareSteps, validateSession } from "../web-demo/replay.mjs";
import { transcriptFromSession, validateCalls } from "../web-demo/transcript.mjs";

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
  compare: path.resolve(args.get("--compare") ?? path.join(ROOT, "infra", "web-demo", "compare.json")),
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
const compareSession = JSON.parse(fs.readFileSync(files.compare, "utf8"));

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
const callProblems = validateCalls(session);
if (callProblems.length) fail(`session calls:\n  ${callProblems.join("\n  ")}`);
const compareProblems = [
  ...validateCompareSteps(compareSession, snapshot.files.map((file) => file[0])),
  ...validateCalls(compareSession).map((problem) => `compare ${problem}`),
];
if (compareProblems.length) fail(`compare session does not fit the snapshot:\n  ${compareProblems.join("\n  ")}`);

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
/**
 * Not on npm yet: the line that runs it from the GitHub repository with no clone (npm installs a
 * `github:` spec from the repository itself, so no stranger's package can stand in for it).
 */
const githubRepo = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(repoUrl ?? "");
const noClone = githubRepo ? `npx -y github:${githubRepo[1]}/${githubRepo[2]}#main recap .` : undefined;
/** What the Copy buttons copy. */
const copyCommand = npmPublished ? command : noClone ?? "";
const description = npmPublished
  ? `Live demo: a scripted agent session replayed on a map of the ${source.repo} repository. Map your own project with one command: ${command}`
  : `Live demo: a scripted agent session replayed on a map of the ${source.repo} repository, with a stepper to pause and step through its moments, then its recap: what changed and what to check before you trust it, and a comparison with an earlier scripted attempt.${noClone ? ` Recap your own agent's session with no clone: ${noClone}` : " Vibe Atlas 0.1.0 is not on npm yet."}`;
const ownRepo = npmPublished ? `Map and preview your own project:  ${command}` : noClone
  ? `Your own project, no clone (Node 20+):  ${noClone}   or clone ${repoUrl}`
  : repoUrl
    ? `Vibe Atlas is not on npm yet; install it from source: ${repoUrl}`
    : "Vibe Atlas is not on npm yet; install it from source when it launches.";
const icon = `data:image/svg+xml,${encodeURIComponent(fs.readFileSync(files.icon, "utf8").trim())}`;

// ---------------------------------------------------------------------------------------------
// The recap of the replayed session, from the real recap code (see the module comment).

/** The recap and compare modules: imported as TypeScript under bun, bundled with the backend's esbuild under Node. */
async function loadRecapCode() {
  const src = path.join(ROOT, "backend", "src");
  const names = ["session-recap.ts", "session-review.ts", "recap-export.ts", "session-compare.ts", "command-changes.ts"];
  if (process.versions.bun) {
    const mods = await Promise.all(names.map((name) => import(pathToFileURL(path.join(src, name)).href)));
    return Object.assign({}, ...mods);
  }
  const require = createRequire(path.join(ROOT, "backend", "package.json"));
  let esbuild;
  try {
    esbuild = await import(pathToFileURL(require.resolve("esbuild")).href);
  } catch {
    fail("the recap needs the backend's esbuild under Node: run `bun install` (or `npm ci`) first, or build with bun");
  }
  const result = await (esbuild.build ?? esbuild.default.build)({
    stdin: { contents: names.map((name) => `export * from "./${name}";`).join("\n"), resolveDir: src, loader: "ts", sourcefile: "web-demo-recap.ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    write: false,
    logLevel: "warning",
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-demo-recap-"));
  try {
    const file = path.join(dir, "recap.mjs");
    fs.writeFileSync(file, result.outputFiles[0].text);
    return { ...(await import(pathToFileURL(file).href)) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const recapCode = await loadRecapCode();
// The recap opens by itself 1.5 s after the last step of the first loop.
const recapAt = Math.min(session.loopMs - 500, session.steps[session.steps.length - 1].at + 1500);
// The folder the scripted agent works in, as its transcript records it: a bare `/<repo>`.
const recapCwd = `/${snapshot.root}`;
// The scripted sessions ran on the day the snapshot was committed, at 09:00 local time (B, the one
// the map replays) and 15 minutes earlier (A, the earlier attempt the compare panel sets beside
// it). Local-time anchored so the comparison's clock times read the same wherever the page is built.
const committedDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(source.committed ?? "");
const recapStart = committedDay
  ? new Date(Number(committedDay[1]), Number(committedDay[2]) - 1, Number(committedDay[3]), 9, 0, 0, 0).getTime()
  : 0;
const recapId = "0c0de000-demo-4000-8000-000000000000";
const transcript = transcriptFromSession(session, { cwd: recapCwd, start: recapStart, id: recapId });
const parsed = recapCode.parseClaudeTranscript(transcript, recapCwd);
const recap = recapCode.buildRecap(parsed, [path.resolve(recapCwd)]);
recap.review = recapCode.reviewOf(recap);
// Paths as a shared recap writes them; the home folder given here is never on this page.
const recapHome = "/nonexistent-home";
const exported = recapCode.exportHtml(recap, null, { home: recapHome, now: recapStart });
/** One section of the `recap --export` page, verbatim except its heading level (see below). */
const exportSection = (id) => {
  const section = new RegExp(`<section aria-labelledby="${id}">[\\s\\S]*?</section>`).exec(exported)?.[0] ?? "";
  // The export page's sections are h2s under its h1; in the demo they sit under the recap's own
  // h2 (#demo-recap-title), so they are h3s: h2, then h3s only, never back up to an h2.
  return section.replace(/<(\/?)h2\b/g, "<$1h3");
};
const checklistHtml = exportSection("h-review");
if (!checklistHtml || recap.review.items.length === 0) fail("the recap of the demo session has no \"Before you trust it\" checklist");
const flagsHtml = exportSection("h-flags");
if (recap.edited.length === 0) fail("the recap of the demo session lists no edited file");

// The comparison panel: the `compare_sessions` report (`compareSessionsText`, the text the tool
// returns, every list cut at 25 items as the tool cuts it) for A (`compare.json`, an earlier
// scripted attempt: its transcript id, folder and start as the tool would read them) and B (the
// replayed session). The demo's folder is no git repository: as on any folder without git, files
// changed by shell commands are "not counted".
const compareSide = (sessionFile, id, start) => {
  const text = transcriptFromSession(sessionFile, { cwd: recapCwd, start, id });
  const sideParsed = recapCode.parseClaudeTranscript(text, recapCwd);
  const sideRecap = recapCode.buildRecap(sideParsed, [path.resolve(recapCwd)]);
  recapCode.noGitCommandChanges(sideRecap);
  return recapCode.buildCompareSide(sideParsed, sideRecap, undefined, recapCwd);
};
const compare = recapCode.buildSessionsComparison(
  recapCode.compareSides(
    compareSide(compareSession, compareSession.id, recapStart - 15 * 60_000),
    compareSide(session, recapId, recapStart),
  ),
);
// `COMPARE_SESSIONS_MAX_ITEMS` in backend/src/server.ts.
const compareText = recapCode.compareSessionsText(compare, snapshot.root, { maxItems: 25 });
if (!compareText.startsWith(`Comparing A and B in ${snapshot.root}.`)) fail("the comparison of the demo sessions is empty");

// The replay's moments: its distinct step times (replay.mjs momentsOf). The stepper in the replay
// box pauses the replay at one moment, so the map shows the files lit at that moment.
const moments = momentsOf(session);
if (moments.length < 2) fail("the session has fewer than two moments to step through");
const flatText = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const stepClock = (ms) => {
  const tenths = Math.round(ms / 100);
  const whole = Math.floor(tenths / 10);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}.${tenths % 10}`;
};
const firstMomentLabel = `Moment 1 of ${moments.length} · ${stepClock(moments[0].at)} · ${flatText(moments[0].caption)}`;

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const linesOf = (f) => `<span class="rc-add">+${f.added}</span> <span class="rc-del">\u2212${f.removed}</span>`;
const clockOf = (ms) => {
  const s = Math.max(0, Math.round((ms - recapStart) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const totals = recap.edited.reduce((t, f) => ({ added: t.added + f.added, removed: t.removed + f.removed }), { added: 0, removed: 0 });
// Every edit is under one folder: name it once, then each area and file below it (as `recap` does).
const commonOf = (paths) => {
  let common = paths[0].split("/").slice(0, -1);
  for (const p of paths) {
    const parts = p.split("/").slice(0, -1);
    let i = 0;
    while (i < common.length && i < parts.length && common[i] === parts[i]) i++;
    common = common.slice(0, i);
  }
  return common.join("/");
};
const common = commonOf(recap.edited.map((f) => f.path));
const short = (p) => (common && p.startsWith(`${common}/`) ? p.slice(common.length + 1) : p);
const areasHtml = recap.areas
  .map((area) => {
    // The same grouping as the recap's areas: below the shared folder, the next folder down.
    const areaOf = (f) => {
      const rest = short(f.path).split("/");
      return rest.length === 1 ? common || "(top level)" : [common, rest[0]].filter(Boolean).join("/");
    };
    const files = recap.edited.filter((f) => areaOf(f) === area.area);
    const rows = files
      .map((f) => {
        const tags = [f.created ? "new" : "", f.edits > 1 ? `${f.edits} edits` : "", f.test ? "test" : "", f.risk ?? ""].filter(Boolean).join(", ");
        return `<li><code>${escapeHtml(short(f.path))}</code> ${linesOf(f)}${tags ? ` <span class="rc-tag">${escapeHtml(tags)}</span>` : ""}</li>`;
      })
      .join("");
    return `<li class="rc-area"><b>${escapeHtml(area.area === common ? "./" : `${short(area.area)}/`)}</b> <span class="rc-muted">${plural(area.files, "file")}</span> ${linesOf(area)}<ul>${rows}</ul></li>`;
  })
  .join("");
const KIND_WORDS = { test: "Tests", build: "Build", typecheck: "Type check", lint: "Lint" };
const OUTCOME_WORDS = { pass: "passed", fail: "failed", unknown: "unknown" };
const checksHtml = recap.checks
  .map((c) => `<li class="rc-check rc-${c.outcome}"><span class="rc-time">${c.at !== undefined ? clockOf(c.at) : ""}</span> <b>${escapeHtml(KIND_WORDS[c.kind] ?? c.kind)} ${OUTCOME_WORDS[c.outcome]}</b> <code>${escapeHtml(c.command)}</code> <span class="rc-muted">(${escapeHtml(c.why)})</span></li>`)
  .join("");
const recapSummary = [
  `${plural(recap.edited.length, "file")} edited, ${linesOf(totals)} lines`,
  `${plural(recap.reads.files, "file")} read`,
  `${plural(recap.commands, "shell command")}`,
  `${plural(recap.toolCalls, "tool call")}`,
].join(" · ");
const recapPanel = `
  <aside class="demo-recap" id="demo-recap" role="region" aria-labelledby="demo-recap-title" hidden>
    <div class="rc-head">
      <span class="demo-tag">RECAP</span>
      <h2 id="demo-recap-title" tabindex="-1">What the agent changed, and what to check before you trust it</h2>
      <button type="button" class="rc-close" id="demo-recap-close" aria-label="Hide the recap">\u00d7</button>
    </div>
    <div class="rc-body">
      <p class="rc-lede">What <code>vibe-atlas recap</code> says about the session this page replays: the real recap code,
        run when the page was built, on the replay's tool calls written as a Claude Code transcript.</p>
      <p class="rc-summary" id="demo-recap-summary">${recapSummary}.</p>
      <section aria-labelledby="rc-areas"><h3 id="rc-areas">What changed, by area</h3>
        <p class="rc-muted">Under <code>${escapeHtml(common || ".")}/</code></p>
        <ul class="rc-areas">${areasHtml}</ul></section>
      <div class="rc-review" id="demo-recap-review">${checklistHtml}</div>
      <section aria-labelledby="rc-look"><h3 id="rc-look">Edits and commands worth a second look</h3>
        <ul class="rc-checks">${checksHtml}</ul>
        ${flagsHtml ? `<div class="rc-flags">${flagsHtml}</div>` : `<p class="rc-muted" id="demo-recap-noflags">No file or command flagged: nothing outside the folder, no CI, dependency, secret or agent-instruction file, no push, reset --hard, rm -rf, publish or sudo.</p>`}
      </section>
      <p class="rc-foot">On your own machine, after a session: <code>vibe-atlas recap</code> in the terminal,
        <code>recap --export recap.html</code> for this checklist as a page to share, <code>recap --markdown</code> for a pull request.
        ${repoUrl ? `<a href="${escapeHtml(repoUrl)}#what-a-recap-tells-you" rel="noopener">How the recap works</a>.` : ""}</p>
    </div>
  </aside>
`;
const comparePanel = `
  <aside class="demo-recap demo-compare" id="demo-compare" role="region" aria-labelledby="demo-compare-title" hidden>
    <div class="rc-head">
      <span class="demo-tag">COMPARE</span>
      <h2 id="demo-compare-title" tabindex="-1">Two sessions side by side, and where they overlap</h2>
      <button type="button" class="rc-close" id="demo-compare-close" aria-label="Hide the comparison">\u00d7</button>
    </div>
    <div class="rc-body">
      <p class="rc-lede">What the <code>compare_sessions</code> tool prints for two scripted sessions in
        <code>${escapeHtml(snapshot.root)}</code>: <b>A</b>, an earlier attempt at the same task, and <b>B</b>, the session this page replays.
        The real compare code, run when the page was built. The demo has no git folder, so files changed by shell commands are not counted.</p>
      <pre class="rc-compare-text" id="demo-compare-text">${escapeHtml(compareText)}</pre>
      <p class="rc-foot">On your own machine, with two real sessions: <code>vibe-atlas compare-sessions &lt;A&gt; &lt;B&gt;</code>,
        or ask your agent with the <code>compare_sessions</code> tool.
        ${repoUrl ? `<a href="${escapeHtml(repoUrl)}#compare-two-sessions-by-id-compare-sessions" rel="noopener">How comparing sessions works</a>.` : ""}</p>
    </div>
  </aside>
`;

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
      background: rgba(255, 255, 255, 0.08); border-radius: 6px; padding: 2px 8px; overflow-wrap: anywhere; }
    .demo-pill button, .demo-pill a { font: inherit; color: #9db8ff; background: none; border: 0; padding: 0;
      cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
    /* Standalone controls in the box are at least 24 px square on a desktop (WCAG 2.5.8). */
    .demo-pill button { min-height: 24px; }
    .demo-pill .demo-close { flex: none; margin-left: auto; text-decoration: none; color: #aab3c2; font-size: 16px; line-height: 1;
      min-width: 24px; display: inline-flex; align-items: center; justify-content: center; }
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
      color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: 1px 6px;
      overflow-wrap: anywhere; }
    .demo-intro-close { flex: none; width: 32px; height: 32px; margin: -4px -4px 0 0; border: 0; border-radius: 8px;
      background: none; color: var(--muted); font: 20px/1 ui-sans-serif, system-ui, sans-serif; cursor: pointer; }
    .demo-intro-close:hover, .demo-intro-close:focus-visible { color: var(--text); background: var(--bg); }
    @media (max-width: 520px) { .demo-intro { padding: 8px 6px 8px 12px; gap: 6px; font-size: 12.5px; }
      .demo-intro-hook { font-size: 14px; } .demo-intro-get { font-size: 12px; } .demo-intro-tip { display: none; } }
    /* Phones: one row, above the legend (which wraps to two rows there). */
    @media (max-width: 520px) { .demo-pill { bottom: 76px; padding: 8px 10px; } .demo-row + .demo-row { display: none; } }
    .demo-pill .demo-recap-btn { flex: none; font-weight: 600; color: #ffb020; }
    /* Step through the session: Prev, Pause/Play, Next, then which moment and what the agent was doing. */
    .demo-pill .demo-step-btn { flex: none; color: #9db8ff; font-variant-numeric: tabular-nums; }
    /* The arrows are drawn by CSS so the button's text ("Previous" / "Next") is part of its name ("Previous moment" / "Next moment"). */
    .demo-pill #demo-step-prev::before { content: "\\25C0\\00a0"; }
    .demo-pill #demo-step-next::after { content: "\\00a0\\25B6"; }
    .demo-pill .demo-step-btn[aria-disabled="true"] { color: #aab3c2; text-decoration: none; cursor: default; }
    .demo-row.demo-steps[hidden] { display: none; }
    .demo-step-label { flex: 1 1 120px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      color: #e8ecf3; font-size: 12px; font-variant-numeric: tabular-nums; }
    /* The recap of the replayed session: a panel on the right (a sheet at the bottom on phones). */
    .demo-recap { position: fixed; z-index: 60; top: 12px; right: 12px; bottom: 12px; width: min(460px, calc(100vw - 24px));
      box-sizing: border-box; display: flex; flex-direction: column; background: var(--surface); color: var(--text);
      border: 1px solid var(--border); border-left: 4px solid #ffb020; border-radius: 12px; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
      font: 13px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    .demo-recap[hidden] { display: none; }
    .demo-recap .rc-head { flex: none; display: flex; align-items: flex-start; gap: 10px; padding: 12px 10px 10px 14px; border-bottom: 1px solid var(--border); }
    .demo-recap .rc-head .demo-tag { margin-top: 2px; }
    .demo-recap h2 { flex: 1; margin: 0; font-size: 14.5px; line-height: 1.35; font-weight: 700; outline: none; }
    /* Every section of the recap is an h3 under the recap's h2, including the export's sections. */
    .demo-recap h3 { font-size: 13px; font-weight: 700; margin: 14px 0 6px; }
    .demo-recap .rc-close { flex: none; width: 30px; height: 30px; margin: -4px -2px 0 0; border: 0; border-radius: 8px; background: none;
      color: var(--muted); font: 20px/1 ui-sans-serif, system-ui, sans-serif; cursor: pointer; }
    .demo-recap .rc-close:hover, .demo-recap .rc-close:focus-visible { color: var(--text); background: var(--bg); }
    .demo-recap .rc-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 4px 14px 14px; }
    .demo-recap p { margin: 8px 0 0; }
    .demo-recap .rc-lede, .demo-recap .rc-muted, .demo-recap .rc-foot { color: var(--muted); }
    .demo-recap .rc-summary { font-weight: 600; }
    .demo-recap code, .demo-recap .path { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
    .demo-recap code { background: var(--bg); border: 1px solid var(--border); border-radius: 5px; padding: 0 4px; word-break: break-all; }
    .demo-recap ul { list-style: none; margin: 0; padding: 0; }
    .demo-recap .rc-areas > li + li { margin-top: 6px; }
    .demo-recap .rc-areas ul { margin: 3px 0 0 14px; }
    .demo-recap .rc-areas ul li { margin-top: 2px; }
    /* Green and amber on the recap's light surface fall under 4.5:1; light themes get darker shades. */
    .demo-recap { --rc-ok: #2fa84f; --rc-look: #ffb020; }
    :root[data-theme="light"] .demo-recap { --rc-ok: #1d7a35; --rc-look: #8a5a00; }
    @media (prefers-color-scheme: light) { :root:not([data-theme]) .demo-recap { --rc-ok: #1d7a35; --rc-look: #8a5a00; } }
    .demo-recap .rc-add { color: var(--rc-ok); font-variant-numeric: tabular-nums; }
    .demo-recap .rc-del { color: var(--danger); font-variant-numeric: tabular-nums; }
    .demo-recap .rc-tag { color: var(--muted); font-size: 12px; }
    .demo-recap ul.review { background: var(--bg); border: 1px solid var(--border); border-radius: 8px; }
    .demo-recap ul.review li { padding: 7px 10px; border-top: 1px solid var(--border); }
    .demo-recap ul.review li:first-child { border-top: 0; }
    .demo-recap .st { display: inline-block; min-width: 4.6em; font-weight: 700; font-size: 12px; }
    .demo-recap .st-look { color: var(--rc-look); } .demo-recap .st-ok { color: var(--rc-ok); } .demo-recap .st-unknown, .demo-recap .st-note { color: var(--muted); }
    .demo-recap ul.review .files { display: block; margin: 2px 0 0 4.9em; }
    .demo-recap ul.flags { list-style: disc; padding-left: 18px; }
    .demo-recap .rc-checks li + li { margin-top: 4px; }
    .demo-recap .rc-time { color: var(--muted); font-variant-numeric: tabular-nums; }
    .demo-recap .rc-fail b { color: var(--danger); } .demo-recap .rc-pass b { color: var(--rc-ok); }
    .demo-recap .rc-foot { margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--border); font-size: 12px; }
    .demo-recap .rc-foot a { color: inherit; text-underline-offset: 2px; }
    /* The comparison panel prints the compare_sessions text as it comes (long path lines wrap). */
    .demo-recap .rc-compare-text { margin: 10px 0 0; padding: 8px 10px; background: var(--bg); border: 1px solid var(--border);
      border-radius: 8px; color: var(--text); font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      white-space: pre-wrap; overflow-wrap: anywhere; }
    @media (min-width: 900px) { body.recap-open .demo-pill, body.compare-open .demo-pill { left: calc((100vw - 484px) / 2); width: min(680px, calc(100vw - 508px)); } }
    @media (max-width: 899px) { body.recap-open .demo-pill, body.compare-open .demo-pill { display: none; } }
    /* On wide screens the report gets a wider panel, so a path under its label stays on one line. */
    @media (min-width: 1100px) {
      #demo-compare { width: min(560px, calc(100vw - 24px)); }
      body.compare-open .demo-pill { left: calc((100vw - 584px) / 2); width: min(680px, calc(100vw - 608px)); }
    }
    /* Phones: every control in the demo chrome is at least 44 px square (touch targets). The
       stepper row stays on phones (only the command row is hidden there) and its label wraps
       onto its own line under the buttons. */
    @media (max-width: 520px) {
      .demo-intro-close { width: 44px; height: 44px; margin: -8px -4px -8px 0; }
      .demo-recap .rc-close { width: 44px; height: 44px; margin: -10px -6px -6px 0; }
      .demo-pill { padding-top: 0; padding-bottom: 0; }
      .demo-pill .demo-recap-btn, .demo-pill .demo-close, .demo-pill .demo-step-btn { min-height: 44px; min-width: 44px; }
      .demo-pill .demo-close { margin-right: -10px; }
      .demo-row.demo-steps { display: flex; }
      .demo-step-label { flex-basis: 100%; padding-bottom: 6px; }
    }
    @media (max-width: 520px) { .demo-recap { top: auto; left: 8px; right: 8px; bottom: 8px; width: auto; max-height: 75vh; max-height: 75dvh; } }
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
  window.__atlasDemo = { served: 0, highlights: 0, caption: "", paused: false, moment: 0 };
  // When the recap opens by itself: just after the first loop's last step.
  var RECAP_AT = ${JSON.stringify(recapAt)};
  // The replay's moments (replay.mjs momentsOf): stepping pauses the replay at one moment, so the
  // map shows the files lit at that moment and the caption says what the agent was doing.
  var moments = momentsOf(data.session);
  var paused = false;
  var frozenAt = -1; // while paused: the moment shown (-1 = the start, before the first step)
  var seekMs = 0; // while paused: ms into the loop shown

  function state() {
    if (off) return { highlights: [], caption: "Replay off. Hover, click and zoom the map." };
    if (paused) return highlightsAt(data.session, seekMs, startedAt);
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
      if (navigator.clipboard) navigator.clipboard.writeText(${JSON.stringify(copyCommand)}).then(done, function () {});
    });
    var introCopy = document.getElementById("demo-intro-copy");
    if (introCopy) introCopy.addEventListener("click", function () {
      var done = function () { introCopy.textContent = "Copied"; setTimeout(function () { introCopy.textContent = "Copy"; }, 1500); };
      if (navigator.clipboard) navigator.clipboard.writeText(${JSON.stringify(copyCommand)}).then(done, function () {});
    });
    // The intro stays hidden once a visitor closes it (best effort: storage may be off).
    var intro = document.getElementById("demo-intro");
    try { if (intro && localStorage.getItem("atlas-demo-intro") === "hidden") intro.hidden = true; } catch (e) {}
    // Focus never drops to the page body when the control that had it disappears: hand it to the map.
    function focusMap() {
      var back = document.getElementById("map") || document.getElementById("stage");
      if (back) back.focus();
    }
    var introClose = document.getElementById("demo-intro-close");
    if (introClose) introClose.addEventListener("click", function () {
      intro.hidden = true;
      try { localStorage.setItem("atlas-demo-intro", "hidden"); } catch (e) {}
      focusMap();
    });
    var close = document.getElementById("demo-close");
    if (close) close.addEventListener("click", function () {
      document.getElementById("demo-pill").hidden = true;
      focusMap();
    });
    // The demo's two panels: the recap of the replayed session (opens by itself once the first loop
    // has played, unless the visitor closed it before or ?recap=off; at once with ?recap=open) and
    // the comparison with an earlier scripted attempt (?compare=open, or either of its buttons).
    // One is open at a time. A button that opens a panel hands focus to its title; closing hands
    // focus back to the button that opened it (or the box's first button when a link opened it)
    // only when focus was in the panel or lost; closing with Escape from elsewhere leaves focus
    // where the person is, and says it closed.
    var panels = [
      { key: "recap", el: document.getElementById("demo-recap"), title: "demo-recap-title", close: "demo-recap-close",
        buttons: [document.getElementById("demo-recap-open"), document.getElementById("demo-intro-recap")].filter(Boolean),
        opened: "The recap is open: what the agent changed and what to check before you trust it. Press Escape to close it.",
        closed: "Recap closed.", opener: null },
      { key: "compare", el: document.getElementById("demo-compare"), title: "demo-compare-title", close: "demo-compare-close",
        buttons: [document.getElementById("demo-compare-open"), document.getElementById("demo-intro-compare")].filter(Boolean),
        opened: "The comparison is open: two scripted sessions side by side. Press Escape to close it.",
        closed: "Comparison closed.", opener: null },
    ];
    var recap = panels[0].el;
    var demoLive = document.getElementById("demo-live");
    function say(text) { if (demoLive) demoLive.textContent = text; }
    function setPanel(p, open, how, opener) {
      if (!p.el) return;
      if (open) {
        panels.forEach(function (other) { if (other !== p && other.el && !other.el.hidden) setPanel(other, false, "swap"); });
        p.opener = opener || null;
      } else {
        p.opener = null;
      }
      p.el.hidden = !open;
      document.body.classList.toggle(p.key + "-open", open);
      p.buttons.forEach(function (b) { b.setAttribute("aria-expanded", open ? "true" : "false"); });
      window.__atlasDemo[p.key] = open ? how : "closed";
    }
    function closePanel(p, how) {
      if (!p.el || p.el.hidden) return;
      var active = document.activeElement;
      var lost = !active || active === document.body || p.el.contains(active);
      var opener = p.opener;
      setPanel(p, false, how);
      if (!lost) { say(p.closed); return; }
      var target = opener && opener.isConnected && opener.getClientRects().length > 0 ? opener : p.buttons[0];
      if (target) target.focus();
    }
    panels.forEach(function (p) {
      p.buttons.forEach(function (b) {
        b.addEventListener("click", function () {
          if (p.el.hidden) {
            setPanel(p, true, "button", b);
            document.getElementById(p.title).focus();
          } else {
            closePanel(p, "button");
          }
        });
      });
      var closeButton = document.getElementById(p.close);
      if (closeButton) closeButton.addEventListener("click", function () {
        closePanel(p, "button");
        try { localStorage.setItem("atlas-demo-" + p.key, "closed"); } catch (e) {}
      });
      window.__atlasDemo[p.key] = "closed";
    });
    // Escape closes the open panel wherever focus is, and stops there: the map's own Escape (clear
    // filters, deselect, zoom out) must not run too. An open dialog of the view (the settings
    // popover or the file panel) sits on top of the panel, so Escape closes that first.
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      var open = panels.filter(function (p) { return p.el && !p.el.hidden; })[0];
      if (!open || document.querySelector("#settings-popover:not([hidden]), #panel:not([hidden])")) return;
      e.preventDefault();
      e.stopPropagation();
      closePanel(open, "escape");
    }, true);
    // Step through the session: Prev, Pause/Play, Next and the label of the moment shown, in the
    // replay box. Stepping pauses the replay at a moment (two steps at the same time are one
    // moment); the map then shows the files lit at that moment, the caption what the agent was
    // doing, and #demo-live says which moment. ArrowLeft/ArrowRight (Home/End) step while focus
    // is in the group; the buttons stay focusable at the ends (aria-disabled) so focus never
    // drops to the body. ?moment=N opens paused at moment N.
    var stepper = document.getElementById("demo-steps");
    var stepPrev = document.getElementById("demo-step-prev");
    var stepPlay = document.getElementById("demo-step-play");
    var stepNext = document.getElementById("demo-step-next");
    var stepLabel = document.getElementById("demo-step-label");
    function flatText(text) { return String(text || "").replace(/\\s+/g, " ").trim(); }
    function stepClock(ms) {
      var tenths = Math.round(ms / 100);
      var whole = Math.floor(tenths / 10);
      return Math.floor(whole / 60) + ":" + (whole % 60 < 10 ? "0" : "") + (whole % 60) + "." + (tenths % 10);
    }
    function momentWords(i) {
      if (i < 0) return "the start of the replay";
      return "moment " + (i + 1) + " of " + moments.length + ", " + stepClock(moments[i].at) + ": " + flatText(moments[i].caption).replace(/\\.+$/, "");
    }
    function momentLabel(i) {
      if (i < 0) return "Start · 0:00 · " + flatText(data.session.idleCaption || "before the first step");
      return "Moment " + (i + 1) + " of " + moments.length + " · " + stepClock(moments[i].at) + " · " + flatText(moments[i].caption);
    }
    function syncSteps() {
      if (!stepper) return;
      var i = paused ? frozenAt : momentAt(moments, performance.now() - t0);
      window.__atlasDemo.paused = paused;
      window.__atlasDemo.moment = i + 1;
      if (stepLabel) {
        var text = momentLabel(i);
        if (stepLabel.textContent !== text) { stepLabel.textContent = text; stepLabel.title = text; }
      }
      if (stepPlay) {
        var word = paused ? "Play" : "Pause";
        if (stepPlay.textContent !== word) stepPlay.textContent = word;
        var name = paused ? "Play the replay" : "Pause the replay";
        if (stepPlay.getAttribute("aria-label") !== name) stepPlay.setAttribute("aria-label", name);
      }
      if (stepPrev) stepPrev.setAttribute("aria-disabled", paused && i <= 0 ? "true" : "false");
      if (stepNext) stepNext.setAttribute("aria-disabled", paused && i >= moments.length - 1 ? "true" : "false");
    }
    function nudgeView() {
      // The view polls every 2 s while highlights move and eases to 8 s when they hold still; any
      // pointer or key activity snaps it back. A real click or key press in the box does that
      // already; this covers scripted clicks and a step from the URL too.
      try { document.dispatchEvent(new Event("pointermove")); } catch (e) {}
    }
    function freeze(i) {
      i = Math.max(-1, Math.min(moments.length - 1, i));
      paused = true;
      frozenAt = i;
      seekMs = i < 0 ? 0 : moments[i].at;
      var now = highlightsAt(data.session, seekMs, startedAt);
      window.__atlasDemo.highlights = now.highlights.length;
      show(now.caption);
      syncSteps();
      nudgeView();
    }
    function resumeReplay() {
      if (!paused) return;
      t0 = performance.now() - seekMs;
      paused = false;
      syncSteps();
      nudgeView();
      say("Replay resumed.");
    }
    function stepBy(delta) {
      var from = paused ? frozenAt : momentAt(moments, performance.now() - t0);
      var to = Math.max(0, Math.min(moments.length - 1, from + delta));
      if (paused && to === frozenAt) return;
      freeze(to);
      say("Paused at " + momentWords(frozenAt) + ".");
    }
    function stepToMoment(i) {
      if (paused && frozenAt === i) return;
      freeze(i);
      say("Paused at " + momentWords(frozenAt) + ".");
    }
    if (stepper && !off) {
      if (stepPrev) stepPrev.addEventListener("click", function () {
        if (stepPrev.getAttribute("aria-disabled") !== "true") stepBy(-1);
      });
      if (stepNext) stepNext.addEventListener("click", function () {
        if (stepNext.getAttribute("aria-disabled") !== "true") stepBy(1);
      });
      if (stepPlay) stepPlay.addEventListener("click", function () {
        if (paused) resumeReplay();
        else stepToMoment(momentAt(moments, performance.now() - t0));
      });
      stepper.addEventListener("keydown", function (e) {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === "ArrowLeft") { e.preventDefault(); stepBy(-1); }
        else if (e.key === "ArrowRight") { e.preventDefault(); stepBy(1); }
        else if (e.key === "Home") { e.preventDefault(); stepToMoment(0); }
        else if (e.key === "End") { e.preventDefault(); stepToMoment(moments.length - 1); }
      });
      window.setInterval(syncSteps, 250);
      syncSteps();
    } else if (stepper) {
      stepper.hidden = true;
    }
    var recapParam = params.get("recap");
    var compareParam = params.get("compare");
    var recapClosed = false;
    try { recapClosed = localStorage.getItem("atlas-demo-recap") === "closed"; } catch (e) {}
    window.__atlasDemo.recapAt = 0;
    if (recapParam === "open" || recapParam === "1") { setPanel(panels[0], true, "link"); say(panels[0].opened); }
    else if (!off && recapParam !== "off" && !recapClosed && !(compareParam === "open" || compareParam === "1")) {
      var wait = Math.max(0, RECAP_AT - (performance.now() - t0));
      window.__atlasDemo.recapAt = Date.now() + wait;
      setTimeout(function () {
        // A visitor who paused or stepped through the moments is reading the replay, not waiting
        // for the loop to end: the recap does not open over it by itself.
        if (!paused && recap && recap.hidden && panels[1].el.hidden && window.__atlasDemo.recap === "closed") { setPanel(panels[0], true, "auto"); say(panels[0].opened); }
      }, wait);
    }
    if (compareParam === "open" || compareParam === "1") { setPanel(panels[1], true, "link"); say(panels[1].opened); }
    var momentParam = params.get("moment");
    if (!off && stepper && momentParam !== null && /^\\d+$/.test(momentParam)) {
      var wanted = Number(momentParam);
      if (wanted >= 1 && wanted <= moments.length) stepToMoment(wanted - 1);
    }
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
  : noClone
    ? `<strong>Get it:</strong> no clone, Node 20+: in your project, after an agent session, run
        <code>${escapeHtml(noClone)}</code> <button type="button" class="demo-link" id="demo-intro-copy">Copy</button>.
        Or clone and build it: <a href="${escapeHtml(repoUrl)}" rel="noopener">Vibe Atlas on GitHub</a>.`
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
        reads and edits them, and you can pause or step through its moments in the box below. Then <button type="button" class="demo-link" id="demo-intro-recap" aria-controls="demo-recap" aria-expanded="false">its recap</button>
        says what changed and what to check before you trust it, and <button type="button" class="demo-link" id="demo-intro-compare" aria-controls="demo-compare" aria-expanded="false">a comparison</button>
        sets it beside an earlier scripted attempt.<span class="demo-intro-tip"> Hover, click and zoom the map.</span></p>
      <p class="demo-intro-get">${getIt}</p>
    </div>
    <button type="button" class="demo-intro-close" id="demo-intro-close" aria-label="Hide this introduction">×</button>
  </section>
`;

const pill = `
  <p class="sr-only" id="demo-live" role="status" aria-live="polite"></p>
  <div class="demo-pill" id="demo-pill" role="region" aria-label="About this demo">
    <div class="demo-row">
      <span class="demo-tag">REPLAY</span>
      <span class="demo-caption" id="demo-caption" aria-live="off"></span>
      <button type="button" class="demo-recap-btn" id="demo-recap-open" aria-controls="demo-recap" aria-expanded="false">Recap</button>
      <button type="button" class="demo-recap-btn" id="demo-compare-open" aria-controls="demo-compare" aria-expanded="false">Compare</button>
      <button type="button" class="demo-close" id="demo-close" aria-label="Hide this box">×</button>
    </div>
    <div class="demo-row demo-steps" id="demo-steps" role="group" aria-label="Step through the session">
      <button type="button" class="demo-step-btn" id="demo-step-prev" aria-label="Previous moment" aria-disabled="true">Previous</button>
      <button type="button" class="demo-step-btn" id="demo-step-play" aria-label="Pause the replay">Pause</button>
      <button type="button" class="demo-step-btn" id="demo-step-next" aria-label="Next moment" aria-disabled="false">Next</button>
      <span class="demo-step-label" id="demo-step-label" aria-live="off" title="${escapeHtml(firstMomentLabel)}">${escapeHtml(firstMomentLabel)}</span>
    </div>
    <div class="demo-row demo-own">
      ${npmPublished
        ? `<span>Your own repo:</span><code class="demo-cmd">${escapeHtml(command)}</code>
      <button type="button" id="demo-copy">Copy</button>`
        : noClone
        ? `<span>Your own repo, no clone:</span><code class="demo-cmd">${escapeHtml(noClone)}</code>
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
html = html.replace(/<\/body>(?![\s\S]*<\/body>)/, () => `${recapPanel}${comparePanel}${pill}</body>`);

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
    `(${source.repo}@${shortCommit}, ${snapshot.files.length} files, ${session.steps.length} steps over ${session.loopMs / 1000} s; ` +
    `recap: ${recap.edited.length} files edited, ${recap.review.items.length} checklist items, ${recapCode.reviewCounts(recap.review)}; ` +
    `compare: A edited ${compare.a.edited.length} files, B edited ${compare.b.edited.length}, ${compare.overlaps.filesEdited.length} in both)`,
);
