#!/usr/bin/env node
/**
 * Git-install check: the README's no-clone way to try Vibe Atlas, from this checkout's commit.
 *
 *   npx -y git+file://<this checkout>#<HEAD> recap --git <project>
 *   npx -y git+file://<this checkout>#<HEAD> open <project>
 *
 * is what `npx -y github:baytechgenai-max/vibe-atlas#main ...` does, with the repository read from
 * disk instead of GitHub: npm clones it, runs `npm install` in the clone (the root `prepare` builds
 * the server, `infra/scripts/git-install-prepare.mjs`), packs it by the root `files` and installs
 * that. Runs with an empty npm cache and empty agent folders (no transcripts are read), against a
 * small project made here whose test file a "shell command" turned into a skip.
 *
 * Checks: the first `recap` works and flags the skip; what got installed is the bundle alone (no
 * sources, no dependencies) and the commit it came from (`install.json`); `open` prints a link that
 * serves the map; `setup` prints agent lines that start Vibe Atlas through npx pinned to this
 * commit's short hash, never npx's temporary cache folder; and that printed spec installs and
 * prints the same lines (a short hash is what npm 10 can fetch). Prints the times and sizes.
 * Only the commit is installed, so commit first when running it by hand. Linux, macOS and Windows
 * (npx is npx.cmd there, started through cmd.exe, and `open` is stopped with its process tree;
 * `commands.mjs`). The scratch folder is removed unless `KEEP=1`.
 *
 *   node infra/scripts/git-install-check.mjs
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { command, stop, windows } from "./commands.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-git-install-")));
const sha = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const spec = `git+${pathToFileURL(root).href}#${sha}`;
const npx = (args, options) => command("npx", args, options);

let failures = 0;
function check(ok, label, detail) {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail === undefined ? "" : ` — ${detail}`}`);
}

// An empty npm cache, and agent folders with nothing in them.
const env = { ...process.env, npm_config_cache: path.join(scratch, "npm-cache"), npm_config_update_notifier: "false", CLAUDE_CONFIG_DIR: path.join(scratch, "claude"), CODEX_HOME: path.join(scratch, "codex") };
delete env._PACOTE_NO_PREPARE_;
for (const dir of [env.CLAUDE_CONFIG_DIR, env.CODEX_HOME]) fs.mkdirSync(dir, { recursive: true });

// The project: one commit, then a skip added the way `sed -i` would (no edit tool).
const project = path.join(scratch, "project");
fs.mkdirSync(path.join(project, "tests"), { recursive: true });
const git = (...args) => execFileSync("git", ["-C", project, "-c", "user.name=check", "-c", "user.email=check@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
git("init", "-q");
fs.writeFileSync(path.join(project, "src.ts"), "export const answer = 42;\n");
fs.writeFileSync(path.join(project, "tests", "answer.test.ts"), 'it("answers", () => {\n  expect(answer).toBe(42);\n});\n');
git("add", "-A");
git("commit", "-qm", "init");
fs.writeFileSync(path.join(project, "tests", "answer.test.ts"), 'it.skip("answers", () => {\n  expect(answer).toBe(42);\n});\n');

console.log(`Node ${process.version}, npm ${execFileSync(...npx(["--version"], { encoding: "utf8", env })).trim()}; installing ${spec}`);

// 1. The first recap: clone, install, build, pack, install, run.
let started = Date.now();
let out = "";
try {
  out = execFileSync(...npx(["-y", spec, "recap", "--git", project], { encoding: "utf8", env, cwd: scratch, timeout: 10 * 60_000, stdio: ["ignore", "pipe", "pipe"] }));
} catch (error) {
  out = `${error.stdout ?? ""}${error.stderr ?? ""}`;
  check(false, "npx git install, first recap", (error.message ?? "").split("\n")[0]);
}
const firstMs = Date.now() - started;
check(/Tests not weakened: tests\/answer\.test\.ts: 1 skip added/.test(out), "the first recap runs and flags the skip a shell command added", `${(firstMs / 1000).toFixed(1)} s from an empty npm cache`);
if (failures > 0) console.log(out);

// 2. What got installed: the bundle, the UI next to it, and nothing else.
const installs = path.join(env.npm_config_cache, "_npx");
const installed = fs.existsSync(installs) ? fs.readdirSync(installs).map((d) => path.join(installs, d, "node_modules")).find((d) => fs.existsSync(path.join(d, ".bin"))) : undefined;
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : []));
const files = installed ? walk(installed).filter((f) => !f.includes(`${path.sep}.bin${path.sep}`) && !f.endsWith(".package-lock.json")) : [];
const bytes = files.reduce((n, f) => n + fs.statSync(f).size, 0);
const names = files.map((f) => path.relative(installed ?? "", f).split(path.sep).join("/")).sort();
check(
  names.length > 0 && names.every((n) => /^vibe-atlas-workspace\/(package\.json|README\.md|LICENSE|backend\/dist\/(index\.js|install\.json)|backend\/dist\/ui\/[\w.-]+\.html)$/.test(n)),
  "installed: one package, the bundled server and its UI only",
  `${names.length} files, ${(bytes / 1024 / 1024).toFixed(1)} MB`,
);
if (names.some((n) => !n.startsWith("vibe-atlas-workspace/"))) console.log(names.join("\n"));
let recorded = "";
try {
  recorded = JSON.parse(fs.readFileSync(path.join(installed ?? "", "vibe-atlas-workspace", "backend", "dist", "install.json"), "utf8")).resolved;
} catch {
  // missing: the check below fails
}
check(recorded === spec, "the install records the commit it was built from (backend/dist/install.json)", recorded || "missing");

// 3. `open` from the same spec (now cached): the printed link serves the map of the project.
started = Date.now();
const child = spawn(...npx(["-y", spec, "open", project], { env, cwd: scratch, detached: !windows, stdio: ["ignore", "pipe", "pipe"] }));
let printed = "";
const link = await new Promise((resolve) => {
  const timer = setTimeout(() => resolve(undefined), 120_000);
  const onData = (chunk) => {
    printed += chunk;
    const m = /http:\/\/127\.0\.0\.1:\d+\/\S*/.exec(printed);
    if (m) {
      clearTimeout(timer);
      resolve(m[0]);
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("exit", () => resolve(undefined));
});
try {
  const page = link ? await (await fetch(link, { signal: AbortSignal.timeout(30_000) })).text() : "";
  check(page.includes("Vibe Atlas"), "open prints a link that serves the map", link ? `${((Date.now() - started) / 1000).toFixed(1)} s to the link, cached` : printed.trim().split("\n").pop());
} catch (error) {
  check(false, "open prints a link that serves the map", error.message);
} finally {
  await stop(child, { group: !windows });
}

// 4. `setup` from the npx install: the agent lines start Vibe Atlas through npx, pinned to this
// commit's short hash, never the cache folder (npm may clean it); then that printed spec installs
// (a fresh install and build, as an agent's first start does) and prints the same lines.
const short = sha.slice(0, 12);
const pinned = `git+${pathToFileURL(root).href}#${short}`;
const setupFrom = (from) => {
  try {
    return execFileSync(...npx(["-y", from, "setup", project], { encoding: "utf8", env, cwd: scratch, timeout: 10 * 60_000, stdio: ["ignore", "pipe", "pipe"] }));
  } catch (error) {
    return `${error.stdout ?? ""}${error.stderr ?? ""}`;
  }
};
const serverWords = (text) => {
  const line = text.split("\n").find((l) => l.trim().startsWith("claude mcp add")) ?? "";
  const words = line.trim().split(/\s+/);
  const server = words.slice(words.indexOf("--") + 1);
  // On Windows the agent lines start npx through `cmd /c` (npx is a batch file there).
  return windows && server[0] === "cmd" && server[1]?.toLowerCase() === "/c" ? server.slice(2) : server;
};
const setupOut = setupFrom(spec);
const words = serverWords(setupOut);
check(
  /^npx(\.cmd)?$/.test(path.basename(words[0] ?? "")) && words.slice(1).join(" ") === `-y ${pinned} --stdio --live` && setupOut.includes(`codex mcp add vibe-atlas -- ${windows ? "cmd /c " : ""}${words.join(" ")}`) && !setupOut.includes("_npx"),
  "setup from the npx install prints npx lines pinned to this commit, no cache folder",
  words.join(" ") || setupOut.trim().split("\n").pop(),
);
check(setupOut.includes(`pinned to commit ${short}`) && setupOut.includes("about 15 s") && setupOut.includes("a clone gives a faster, fixed path"), "setup says the first start builds once and a clone is faster");
started = Date.now();
const again = setupFrom(pinned);
check(serverWords(again).slice(1).join(" ") === `-y ${pinned} --stdio --live`, "the printed spec installs by its short hash and prints the same lines", `${((Date.now() - started) / 1000).toFixed(1)} s, a fresh install`);
if (failures > 0) console.log(setupOut, again);

if (process.env.KEEP === "1") console.log(`kept ${scratch}`);
else fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
console.log(failures === 0 ? "git install: all checks passed" : `git install: ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
