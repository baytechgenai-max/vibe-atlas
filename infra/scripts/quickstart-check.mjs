#!/usr/bin/env node
/**
 * Quick-start check: follow the README's quick start as a new user would, then prove the result
 * works the way the README says. CI runs it on a fresh runner from a fresh checkout (the `quickstart`
 * job), so the README cannot silently stop working.
 *
 * The commands come from the README itself. Every fenced code block right after a
 * `<!-- quickstart -->` line is run line by line, in order, from the repository root:
 *   - blank lines and `#` comment lines are skipped, and so is a `git clone` line (this checkout is
 *     the clone);
 *   - a command listed in SERVERS keeps running, as it would in its own terminal: it starts in the
 *     background, the check waits for its `ready` line, and it is stopped at the end;
 *   - every other command must exit 0 within COMMAND_TIMEOUT_MS.
 * Then CHECKS talk to what was started.
 *
 * Meant for a clean machine: it installs dependencies and builds in this checkout.
 *
 *   node infra/scripts/quickstart-check.mjs          run it
 *   node infra/scripts/quickstart-check.mjs --list   print the commands it would run
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const readme = readFileSync(path.join(root, "README.md"), "utf8");
const COMMAND_TIMEOUT_MS = 10 * 60_000;
const SERVER_READY_MS = 120_000;

// --- What this repository's README promises -------------------------------------------------

// Long-running commands, and the output line that says each is ready (its match is kept for CHECKS).
const SERVERS = {
  "node backend/dist/index.js open .": /http:\/\/127\.0\.0\.1:\d+\/\S*/,
};

const CHECKS = {
  async "the printed link serves the map page"(results) {
    const link = results["node backend/dist/index.js open ."][0];
    await expectPage(link, "Vibe Atlas");
    // "The page binds to loopback and requires the per-process token from the link."
    const bare = new URL(link);
    bare.search = "";
    const res = await fetch(bare, { signal: AbortSignal.timeout(10_000) });
    if (res.ok) throw new Error(`${bare} answered ${res.status} without the token`);
  },
  async "the MCP server answers over stdio, as `claude mcp add` would start it"() {
    // The README's Claude Code line, with `npx -y vibe-atlas` replaced by the from-clone command, as
    // the pre-release note says.
    const line = readme.match(/^claude mcp add vibe-atlas -- (npx -y vibe-atlas .*)$/m)?.[1];
    if (!line) throw new Error("README has no `claude mcp add vibe-atlas -- npx -y vibe-atlas ...` line");
    if (!readme.replace(/\s+/g, " ").includes("replace `npx -y vibe-atlas` with `node <clone>/backend/dist/index.js`")) {
      throw new Error("README no longer says how to run `npx -y vibe-atlas` from a clone");
    }
    const [command, ...args] = line.replace("npx -y vibe-atlas", "node backend/dist/index.js").split(/\s+/);
    await withStdioClient(command, args, async (client) => {
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      for (const name of ["show_atlas", "highlight_files", "get_hotspots"]) {
        if (!names.includes(name)) throw new Error(`tools/list has no ${name}: ${names.join(", ")}`);
      }
      const hotspots = await client.callTool({ name: "get_hotspots", arguments: {} });
      if (hotspots.isError || !hotspots.content?.[0]?.text) throw new Error(`get_hotspots failed: ${JSON.stringify(hotspots)}`);
      console.log(`  tools: ${names.join(", ")}`);
    });
  },
};

// The repository's own MCP SDK, resolved from the package that depends on it.
const sdk = createRequire(path.join(root, "backend", "package.json"));

// --- The runner (the same in every repository that has this check) ---------------------------

/** The commands in README code blocks marked `<!-- quickstart -->`, in order. */
function quickstartCommands(markdown) {
  const lines = markdown.split("\n");
  const commands = [];
  lines.forEach((line, i) => {
    if (line.trim() !== "<!-- quickstart -->") return;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === "") j++;
    if (!lines[j]?.startsWith("```")) throw new Error(`README line ${i + 1}: <!-- quickstart --> must be followed by a code block`);
    for (j++; j < lines.length && !lines[j].startsWith("```"); j++) {
      const command = lines[j].replace(/\s+#\s.*$/, "").trim();
      if (command && !command.startsWith("#") && !command.startsWith("git clone ")) commands.push(command);
    }
  });
  if (commands.length === 0) throw new Error("README has no code block marked <!-- quickstart -->");
  return commands;
}

const children = [];

function start(command) {
  // stdin stays open, like a terminal; detached, so the whole process group can be stopped.
  const child = spawn("bash", ["-c", command], { cwd: root, detached: true, stdio: ["pipe", "pipe", "pipe"] });
  children.push(child);
  let output = "";
  let stdout = "";
  const listeners = new Set();
  const take = (chunk) => {
    output += chunk;
    process.stdout.write(chunk);
    for (const listener of listeners) listener();
  };
  child.stdout.on("data", (chunk) => { stdout += chunk; take(chunk); });
  child.stderr.on("data", take);
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve(code ?? signal)));
  return { child, exited, output: () => output, stdout: () => stdout, onOutput: (listener) => listeners.add(listener) };
}

async function run(command) {
  const proc = start(command);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`\`${command}\` did not finish in ${COMMAND_TIMEOUT_MS / 1000} s`)), COMMAND_TIMEOUT_MS);
  });
  const code = await Promise.race([proc.exited, timeout]).finally(() => clearTimeout(timer));
  if (code !== 0) throw new Error(`\`${command}\` exited with ${code}`);
  return proc.stdout();
}

async function serve(command, ready) {
  const proc = start(command);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`\`${command}\` printed no ready line in ${SERVER_READY_MS / 1000} s`)), SERVER_READY_MS);
    const check = () => {
      const match = proc.output().match(ready);
      if (match) { clearTimeout(timer); resolve(match); }
    };
    proc.onOutput(check);
    check();
    proc.exited.then((code) => { clearTimeout(timer); reject(new Error(`\`${command}\` exited with ${code} before it was ready`)); });
  });
}

/** SIGTERM to each server's process group, SIGKILL after 5 s. */
async function stopAll() {
  await Promise.all(children.map(async (child) => {
    const signal = (name) => { try { process.kill(-child.pid, name); } catch {} };
    if (child.exitCode !== null || child.signalCode !== null) return;
    signal("SIGTERM");
    const exited = new Promise((resolve) => child.once("exit", resolve));
    const late = new Promise((resolve) => setTimeout(resolve, 5000).unref());
    if ((await Promise.race([exited.then(() => "exited"), late])) !== "exited") signal("SIGKILL");
  }));
}

async function expectPage(url, title) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  const html = await res.text();
  const found = html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "";
  if (res.status !== 200 || !found.includes(title)) {
    throw new Error(`${url}: expected 200 with a title containing "${title}", got ${res.status} "${found}"`);
  }
  console.log(`  ${url.split("?")[0].split("#")[0]} -> ${res.status} "${found}"`);
}

async function withStdioClient(command, args, use) {
  const { Client } = sdk("@modelcontextprotocol/client");
  const { StdioClientTransport } = sdk("@modelcontextprotocol/client/stdio");
  const client = new Client({ name: "quickstart-check", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command, args, cwd: root, env: process.env, stderr: "inherit" }));
  try {
    console.log(`  initialize: ${client.getServerVersion()?.name} ${client.getServerVersion()?.version}`);
    await use(client);
  } finally {
    await client.close();
  }
}

async function withHttpClient(url, use) {
  const { Client, StreamableHTTPClientTransport } = sdk("@modelcontextprotocol/client");
  const client = new Client({ name: "quickstart-check", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  try {
    console.log(`  initialize: ${client.getServerVersion()?.name} ${client.getServerVersion()?.version} at ${url}`);
    await use(client);
  } finally {
    await client.close();
  }
}

/** tools/list must include every name in `expected`. */
async function expectTools(client, expected) {
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  const missing = expected.filter((name) => !names.includes(name));
  if (missing.length) throw new Error(`tools/list has no ${missing.join(", ")} (it has ${names.join(", ")})`);
  console.log(`  tools/list: ${names.join(", ")}`);
}

async function main() {
  const commands = quickstartCommands(readme);
  for (const command of Object.keys(SERVERS)) {
    if (!commands.includes(command)) throw new Error(`README quick start no longer has \`${command}\``);
  }
  if (process.argv.includes("--list")) {
    for (const command of commands) console.log(`${SERVERS[command] ? "[server] " : ""}${command}`);
    return;
  }
  // What each command left for CHECKS: a server's ready match, another command's stdout.
  const results = {};
  // For a local run on a machine that is already set up: QUICKSTART_SKIP="^npm install$" skips matches.
  const skip = process.env.QUICKSTART_SKIP ? new RegExp(process.env.QUICKSTART_SKIP) : null;
  for (const command of commands) {
    console.log(`\n$ ${command}`);
    if (skip?.test(command)) { console.log("(skipped: QUICKSTART_SKIP)"); continue; }
    results[command] = SERVERS[command] ? await serve(command, SERVERS[command]) : await run(command);
  }
  for (const [name, check] of Object.entries(CHECKS)) {
    console.log(`\ncheck: ${name}`);
    await check(results);
  }
  console.log(`\nquickstart: ${commands.length} README commands and ${Object.keys(CHECKS).length} checks passed`);
}

let failed = false;
try {
  await main();
} catch (error) {
  failed = true;
  console.error(`\nquickstart FAILED: ${error.message}`);
}
await stopAll();
process.exit(failed ? 1 : 0);
