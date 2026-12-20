#!/usr/bin/env node
/**
 * Vibe Atlas in real coding agents: the lines `vibe-atlas setup` prints, run in Claude Code, Codex
 * and the Cursor CLI, with a real model session in each. Not in CI: it needs the agents installed
 * and signed in, and each run spends a few cents of the account's model quota.
 *
 * For each agent it makes a scratch git project with a small bug and a failing test, then:
 *   1. runs `vibe-atlas setup <project>` and takes that agent's lines from its output;
 *   2. configures the agent with them, in a scratch config home where it can (Claude Code:
 *      `CLAUDE_CONFIG_DIR`; Codex: `CODEX_HOME`, with a link to the signed-in `auth.json`; Cursor
 *      keeps its sign-in under the real home, so only the project's `.cursor/mcp.json` is written).
 *      The Claude Code and Codex commands run from the clone's root, not the project: they must
 *      reach every project;
 *   3. starts the agent in the project with one prompt: open the map, mark the file it will edit,
 *      fix the bug, run the tests, mark the file done, end with the map's link;
 *   4. while it runs, opens the link the moment the agent's transcript shows it: the map page
 *      answers 200, and `/api/atlas` maps the project (its file count), not the clone;
 *   5. after it, checks the tool calls the agent made (show_atlas, highlight_files), that the test
 *      now passes, and, for Claude Code and Codex, that `vibe-atlas recap` of that real session
 *      lists the edit, leads with the checklist, and does not count the project's own commit
 *      (made seconds before the agent started) as the agent's.
 *
 *   node infra/scripts/agent-check.mjs [claude] [codex] [cursor]   (default: all three)
 *
 * Build first (`npm run build:node` or `bun run build`). Writes only under the OS temp folder,
 * except Cursor's own per-project approval file and each agent's own session history.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const bin = path.join(root, "backend", "dist", "index.js");
const AGENT_TIMEOUT_MS = 6 * 60_000;
const PROMPT = [
  "total() in src/cart.js must round to cents; its test fails.",
  "Use the vibe-atlas MCP tools while you work:",
  "first call show_atlas and tell me the map link it returns;",
  "then call highlight_files to mark src/cart.js as editing;",
  "fix the bug, run `npm test`, then call highlight_files to mark src/cart.js as done.",
  "End your reply with the map link.",
].join(" ");

const results = [];
/** ok: true, false, or null for a step the agent's own service blocked (reported, not failed). */
function check(agent, name, ok, detail = "") {
  results.push({ agent, name, ok });
  console.log(`${ok === null ? "SKIP" : ok ? "ok  " : "FAIL"} ${agent}: ${name}${detail ? ` (${detail})` : ""}`);
}

function scratchProject(agent) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `atlas-${agent}-`));
  const project = path.join(fs.realpathSync(dir), "shop");
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
    fs.writeFileSync(path.join(project, file), text);
  };
  write("package.json", `${JSON.stringify({ name: "shop", private: true, type: "module", scripts: { test: "node --test" } }, null, 2)}\n`);
  write("README.md", "# Shop\n\nA tiny cart.\n");
  write("src/cart.js", "// The cart's total, in dollars.\nexport function total(items) {\n  return items.reduce((sum, item) => sum + item.price * item.qty, 0);\n}\n");
  write("src/format.js", "export const money = (n) => `$${n.toFixed(2)}`;\n");
  write("test/cart.test.js", 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { total } from "../src/cart.js";\n\ntest("total rounds to cents", () => {\n  assert.equal(total([{ price: 0.1, qty: 3 }]), 0.3);\n});\n');
  // Committed seconds before the agent starts, as people do: the recap must not count it as the
  // agent's (it did before 2026-12-20, from this check: the window reached back past the prompt).
  const git = (...args) => execFileSync("git", args, { cwd: project, stdio: "ignore" });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=check", "-c", "user.email=check@example.com", "commit", "-qm", "shop");
  return { dir, project };
}

/** The setup output for the project: the Claude Code line, the Codex line, the Cursor JSON. */
function setupLines(project) {
  const text = execFileSync(process.execPath, [bin, "setup", project], { encoding: "utf8" });
  const line = (prefix) => text.split("\n").map((l) => l.trim()).find((l) => l.startsWith(prefix));
  const json = text.match(/\n {2}(\{\n[\s\S]*?\n {2}\})\n/)?.[1].replace(/^ {2}/gm, "");
  return { claude: line("claude mcp add "), codex: line("codex mcp add "), cursor: json && JSON.parse(json) };
}

function sh(command, cwd, env) {
  const out = spawnSync(command, { shell: true, cwd, env, encoding: "utf8" });
  return { code: out.status, text: `${out.stdout}${out.stderr}` };
}

/** Runs an agent; the first map link in its output is opened at once, while its server still runs. */
function runAgent(command, args, cwd, env, project) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let page = null;
    const take = (chunk) => {
      out += chunk;
      const link = out.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+/)?.[0];
      if (link && !page) page = openMap(link, project);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    const timer = setTimeout(() => child.kill("SIGTERM"), AGENT_TIMEOUT_MS);
    child.on("exit", async (code) => {
      clearTimeout(timer);
      resolve({ code, out, page: page ? await page : null });
    });
  });
}

async function openMap(link, project) {
  try {
    const res = await fetch(link, { signal: AbortSignal.timeout(10_000) });
    const html = await res.text();
    const url = new URL(link);
    const data = await fetch(`${url.origin}/api/atlas?t=${url.searchParams.get("t")}`, { signal: AbortSignal.timeout(20_000) });
    const atlas = data.ok ? await data.json() : null;
    return { link, status: res.status, title: html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "", root: atlas?.root ?? atlas?.snapshot?.root, files: atlas?.files?.length ?? atlas?.snapshot?.files?.length };
  } catch (error) {
    return { link, error: error.message };
  }
}

function afterRun(agent, run, project, recapEnv, recapAgent) {
  const calls = (name) => (run.out.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length;
  // The model service refused the agent before its first turn (Codex from a region it does not
  // serve answers 403): nothing about Vibe Atlas can be checked, so say so instead of failing it.
  const refused = run.out.match(/"type":"turn\.failed","error":\{"message":"([^"]*)"/)?.[1];
  if (refused && calls("show_atlas") === 0) {
    check(agent, "model session", null, `the agent's own service failed the turn: ${refused}; ${/403 Forbidden/.test(run.out) ? "its backend answered 403" : "see the output above"}`);
    return;
  }
  check(agent, "the agent exited 0", run.code === 0, `exit ${run.code}`);
  if (run.code !== 0 || process.env.AGENT_CHECK_VERBOSE) console.log(run.out.slice(-3000));
  check(agent, "it called show_atlas", calls("show_atlas") > 0);
  check(agent, "it called highlight_files", calls("highlight_files") > 0);
  const page = run.page;
  check(agent, "the map link from show_atlas served the map while it worked", page?.status === 200 && /Vibe Atlas/.test(page.title), page ? JSON.stringify(page) : "no link in the transcript");
  if (page?.root !== undefined) check(agent, "the map is of the project, not the folder the server was added from", page.root === project && page.files >= 5, `${page.root}, ${page.files} files`);
  const test = spawnSync("npm", ["test"], { cwd: project, encoding: "utf8", shell: process.platform === "win32" });
  check(agent, "npm test passes after its fix", test.status === 0);
  if (!recapAgent) return;
  const recap = spawnSync(process.execPath, [bin, "recap", project, "--agent", recapAgent], { env: recapEnv, encoding: "utf8" });
  const text = recap.stdout ?? "";
  check(agent, "vibe-atlas recap reads the real session: checklist first, src/cart.js edited", recap.status === 0 && /Before you trust it/.test(text) && /cart\.js/.test(text), recap.status === 0 ? text.split("\n").slice(0, 4).join(" | ") : recap.stderr);
  check(agent, "the recap does not count the project's own commit, made just before the prompt", recap.status === 0 && !/package\.json|Changed by commands/.test(text));
  console.log(text.split("\n").slice(0, 12).map((l) => `    ${l}`).join("\n"));
}

async function claude() {
  const { dir, project } = scratchProject("claude");
  const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(dir, "claude-home") };
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR);
  const { claude: line } = setupLines(project);
  const added = sh(line, root, env);
  check("claude", "the printed `claude mcp add --scope user` line runs from the clone", added.code === 0, added.text.trim().split("\n")[0]);
  const listed = sh("claude mcp list", project, env);
  console.log(listed.text.trim().split("\n").map((l) => `    ${l}`).join("\n"));
  const run = await runAgent("claude", ["-p", PROMPT, "--output-format", "stream-json", "--verbose",
    "--allowedTools", "mcp__vibe-atlas__show_atlas mcp__vibe-atlas__highlight_files mcp__vibe-atlas__get_hotspots Read Edit Bash(npm test)"], project, env, project);
  afterRun("claude", run, project, env, "claude");
}

async function codex() {
  const { dir, project } = scratchProject("codex");
  const home = path.join(dir, "codex-home");
  fs.mkdirSync(home);
  const auth = path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"), "auth.json");
  if (fs.existsSync(auth)) fs.symlinkSync(auth, path.join(home, "auth.json"));
  const env = { ...process.env, CODEX_HOME: home };
  const { codex: line } = setupLines(project);
  const added = sh(line, root, env);
  check("codex", "the printed `codex mcp add` line runs from the clone", added.code === 0, added.text.trim().split("\n")[0]);
  const run = await runAgent("codex", ["exec", "--json", "--skip-git-repo-check", "--sandbox", "workspace-write", "-c", 'approval_policy="never"', PROMPT], project, env, project);
  fs.rmSync(path.join(home, "auth.json"), { force: true });
  afterRun("codex", run, project, env, "codex");
}

async function cursor() {
  const { project } = scratchProject("cursor");
  const { cursor: config } = setupLines(project);
  fs.mkdirSync(path.join(project, ".cursor"));
  fs.writeFileSync(path.join(project, ".cursor", "mcp.json"), `${JSON.stringify(config, null, 2)}\n`);
  check("cursor", "the printed .cursor/mcp.json parses", Boolean(config?.mcpServers?.["vibe-atlas"]));
  const tools = sh("cursor-agent mcp list", project, process.env);
  console.log(tools.text.trim().split("\n").map((l) => `    ${l}`).join("\n"));
  const run = await runAgent("cursor-agent", ["-p", PROMPT, "--output-format", "stream-json", "--approve-mcps", "--trust", "--force"], project, process.env, project);
  afterRun("cursor", run, project, process.env, null);
}

const wanted = process.argv.slice(2);
const agents = { claude, codex, cursor };
for (const name of wanted.length ? wanted : Object.keys(agents)) {
  if (!agents[name]) throw new Error(`unknown agent ${name}: claude, codex or cursor`);
  console.log(`\n== ${name}`);
  const started = Date.now();
  await agents[name]().catch((error) => check(name, "ran", false, error.message));
  console.log(`   ${name}: ${((Date.now() - started) / 1000).toFixed(0)} s`);
}
const failed = results.filter((r) => r.ok === false);
const skipped = results.filter((r) => r.ok === null).length;
console.log(`\nagent-check: ${results.length - failed.length - skipped}/${results.length - skipped} passed${skipped ? `, ${skipped} skipped (agent service unavailable)` : ""}`);
process.exit(failed.length ? 1 : 0);
