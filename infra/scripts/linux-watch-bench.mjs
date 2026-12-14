#!/usr/bin/env node
/**
 * Linux live-mode watcher benchmark (CI, report only). Builds a tree that looks like a real
 * repository (tracked sources, a big `node_modules`, gitignored build output) and compares:
 *
 * - `folders`: Vibe Atlas's per-folder watcher (`backend/src/live-folders.ts`, bundled first; pass
 *   its path in ATLAS_FOLDERS_MODULE), which skips `.git`, `node_modules` and ignored folders;
 * - `recursive`: the runtime's own `fs.watch(root, { recursive: true })` (Node or bun);
 * - `atlas events` / `atlas poll`: the whole live-mode pipeline (`startLiveWatch`, bundled first;
 *   ATLAS_LIVE_MODULE) with its default coalescing and git's verdict, write to pulse: the
 *   per-folder watcher against the `git status` polling it replaces.
 *
 * For each: setup time, inotify watches held (from /proc/self/fdinfo), whether `node_modules`
 * events arrive, write-to-event latency (median and max of 20 writes in deep folders), CPU while
 * idle for 3 s, and RSS added. Each case runs in its own process with a time limit. Prints a
 * table; never fails the build on a number (only on a crash of the script itself).
 *
 *   node infra/scripts/linux-watch-bench.mjs      # or: bun infra/scripts/linux-watch-bench.mjs
 *   BENCH_DIRS=800 BENCH_NM_DIRS=2000              # tree size (source folders, node_modules folders)
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const runtime = typeof Bun !== "undefined" ? `bun ${Bun.version}` : `node ${process.versions.node}`;
/** A full collection when the runtime allows one (bun always; Node with --expose-gc). */
function collect() {
  if (typeof Bun !== "undefined") Bun.gc(true);
  else if (typeof globalThis.gc === "function") globalThis.gc();
}

function tick(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const caseArg = process.argv.find((a) => a.startsWith("--case="))?.slice(7);

if (caseArg) {
  await runCase(caseArg, process.argv.find((a) => a.startsWith("--root="))?.slice(7));
} else {
  await main();
}

async function main() {
  if (process.platform !== "linux" && process.env.BENCH_FORCE !== "1") {
    console.log(`linux-watch-bench: ${process.platform}, nothing to measure (Linux only).`);
    return;
  }
  const dirs = Number(process.env.BENCH_DIRS ?? 800);
  const nmDirs = Number(process.env.BENCH_NM_DIRS ?? 2000);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-watch-bench-")));
  try {
    const t0 = performance.now();
    const counts = makeTree(root, dirs, nmDirs);
    let limit = "n/a";
    try {
      limit = fs.readFileSync("/proc/sys/fs/inotify/max_user_watches", "utf8").trim();
    } catch {}
    console.log(`linux-watch-bench (${runtime}, kernel ${os.release()}, max_user_watches ${limit})`);
    console.log(
      `tree: ${counts.files} files in ${counts.dirs} folders (${counts.nmDirs} in node_modules, ${counts.ignoredDirs} gitignored, ${counts.gitDirs} in .git); built in ${((performance.now() - t0) / 1000).toFixed(1)} s`,
    );
    const rows = [];
    const cases = ["folders", "recursive"];
    if (process.env.ATLAS_LIVE_MODULE) cases.push("atlas-events", "atlas-poll");
    for (const name of cases) rows.push(await child(name, root));
    console.log("");
    console.log("| watcher | setup | inotify watches | node_modules events | write to event (to pulse for atlas) median / max | idle CPU 6 s (git included) | RSS added |");
    console.log("|---|---|---|---|---|---|---|");
    for (const r of rows) {
      if (r.error) {
        console.log(`| ${r.name} | ${r.error} | | | | | |`);
        continue;
      }
      console.log(
        `| ${r.name} | ${r.setupMs.toFixed(0)} ms | ${r.watches} | ${r.nmEvents ? "yes" : "no"} | ${r.median.toFixed(1)} / ${r.max.toFixed(1)} ms (${r.heard}/${r.samples}) | ${r.idleCpuMs.toFixed(0)} ms | ${r.rssMb.toFixed(1)} MB |`,
      );
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** Runs one case in its own process (fresh inotify state, its own CPU and RSS), at most 240 s. */
function child(name, root) {
  return new Promise((resolve) => {
    const args = [...process.execArgv, process.argv[1], `--case=${name}`, `--root=${root}`];
    const proc = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "inherit"], env: process.env });
    let out = "";
    proc.stdout.on("data", (d) => (out += d));
    const timer = setTimeout(() => proc.kill("SIGKILL"), 240_000);
    proc.on("close", (code) => {
      clearTimeout(timer);
      const line = out.trim().split("\n").pop() ?? "";
      try {
        resolve({ name, ...JSON.parse(line) });
      } catch {
        resolve({ name, error: code === null ? "timed out (240 s)" : `exit ${code}` });
      }
    });
  });
}

function makeTree(root, dirs, nmDirs) {
  const counts = { files: 0, dirs: 0, nmDirs: 0, ignoredDirs: 0, gitDirs: 0 };
  execFileSync("git", ["init", "-q"], { cwd: root });
  fs.writeFileSync(path.join(root, ".gitignore"), "dist/\nnode_modules/\n*.log\n");
  const mk = (rel, files, kind) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(abs, { recursive: true });
    counts.dirs++;
    if (kind) counts[kind]++;
    for (let i = 0; i < files; i++) fs.writeFileSync(path.join(abs, `f${i}.ts`), `export const v${i} = ${i};\n`);
    counts.files += files;
  };
  // Sources: packages/pN/src/mM/..., three levels deep.
  for (let i = 0; i < dirs; i++) mk(`packages/p${i % 40}/src/m${Math.floor(i / 40) % 10}/d${i}`, 10);
  for (let i = 0; i < nmDirs; i++) mk(`node_modules/dep${i % 200}/lib/d${i}`, 5, "nmDirs");
  for (let i = 0; i < Math.max(1, Math.floor(dirs / 4)); i++) mk(`dist/chunks/c${i}`, 3, "ignoredDirs");
  for (let i = 0; i < 256; i++) mk(`.git/objects/${i.toString(16).padStart(2, "0")}`, 0, "gitDirs");
  // Commit the sources, so git's view is a real repository's (tracked files, a clean tree).
  // No auto gc: packing 30k fresh objects in the background slowed every case after it.
  const opts = { cwd: root, stdio: "ignore" };
  execFileSync("git", ["add", "-A"], opts);
  execFileSync("git", ["-c", "user.name=bench", "-c", "user.email=bench@example.com", "-c", "commit.gpgsign=false", "-c", "gc.auto=0", "commit", "-q", "-m", "tree"], opts);
  return counts;
}

/** CPU used by this process and the children it waited for (git), in ms; null without /proc. */
function cpuWithChildren() {
  try {
    const fields = fs.readFileSync("/proc/self/stat", "utf8").split(") ")[1].split(" ");
    // utime, stime, cutime, cstime are fields 14-17; here offset by the two before ") ".
    const ticks = [11, 12, 13, 14].reduce((sum, i) => sum + Number(fields[i]), 0);
    return ticks * 10; // USER_HZ is 100 on Linux
  } catch {
    return null;
  }
}

/** inotify watches this process holds, summed over its inotify file descriptors. */
function inotifyWatches() {
  if (!fs.existsSync("/proc/self/fdinfo")) return "n/a";
  let n = 0;
  for (const fd of fs.readdirSync("/proc/self/fd")) {
    let target = "";
    try {
      target = fs.readlinkSync(`/proc/self/fd/${fd}`);
    } catch {
      continue;
    }
    if (!target.includes("inotify")) continue;
    try {
      n += fs.readFileSync(`/proc/self/fdinfo/${fd}`, "utf8").split("\n").filter((l) => l.startsWith("inotify wd:")).length;
    } catch {}
  }
  return n;
}

async function runCase(name, root) {
  const heard = new Map(); // rel -> time first heard
  let nmEvents = 0;
  const onRel = (rel) => {
    if (!rel) return;
    rel = rel.split(path.sep).join("/");
    if (rel.startsWith("node_modules/")) nmEvents++;
    if (!heard.has(rel)) heard.set(rel, performance.now());
  };
  collect();
  const rss0 = process.memoryUsage().rss;
  const t0 = performance.now();
  let close;
  let samples = 20;
  let deadlineMs = 2000;
  if (name.startsWith("atlas-")) {
    const { startLiveWatch } = await import(path.resolve(process.env.ATLAS_LIVE_MODULE));
    const live = await startLiveWatch({
      root,
      mode: name === "atlas-poll" ? "poll" : "events",
      onChanges: (paths) => paths.forEach((p) => onRel(path.relative(root, p))),
      log: (text) => console.error(`  ${name}: ${text}`),
    });
    close = () => live.stop();
    if (name === "atlas-poll") {
      samples = 3;
      deadlineMs = 60_000;
    } else {
      samples = 10;
      deadlineMs = 10_000;
    }
  } else if (name === "folders") {
    const modulePath = process.env.ATLAS_FOLDERS_MODULE;
    if (!modulePath) throw new Error("set ATLAS_FOLDERS_MODULE to the bundled live-folders module");
    const { watchFolders, gitCheckIgnore } = await import(path.resolve(modulePath));
    const w = await watchFolders(root, onRel, (e) => console.error(`watcher error: ${e.message}`), {
      ignoredNames: new Set([".git", "node_modules"]),
      gitIgnored: (rels) => gitCheckIgnore(root, rels),
    });
    close = () => w.close();
  } else {
    const w = fs.watch(root, { recursive: true, persistent: false }, (_type, file) => onRel(file ? String(file) : null));
    close = () => w.close();
  }
  const setupMs = performance.now() - t0;
  // Let a background walk (if the runtime has one) finish before counting watches.
  await tick(500);
  const watches = inotifyWatches();

  // Idle CPU over 6 s (with git's, where /proc has it).
  const proc0 = cpuWithChildren();
  const cpu0 = process.cpuUsage();
  await tick(6000);
  const proc1 = cpuWithChildren();
  const cpu1 = process.cpuUsage(cpu0);
  const idleCpuMs = proc0 !== null && proc1 !== null ? proc1 - proc0 : (cpu1.user + cpu1.system) / 1000;

  // Latency: writes in deep source folders, one at a time, each waiting for its event (or pulse).
  const lat = [];
  for (let i = 0; i < samples; i++) {
    const rel = `packages/p${i % 40}/src/m0/d${i}/bench-${name}-${i}.ts`;
    const written = performance.now();
    fs.writeFileSync(path.join(root, rel), "x\n");
    const deadline = written + deadlineMs;
    while (!heard.has(rel) && performance.now() < deadline) await tick(1);
    if (heard.has(rel)) lat.push(heard.get(rel) - written);
  }
  // node_modules: does an install-like write reach the listener at all?
  for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(root, `node_modules/dep${i}/lib/d${i}/installed.js`), "x\n");
  await tick(300);
  collect(); // RSS after a collection: the watches, not the walk's garbage
  const rssMb = (process.memoryUsage().rss - rss0) / 1048576;
  close();
  lat.sort((a, b) => a - b);
  const median = lat.length ? lat[Math.floor(lat.length / 2)] : NaN;
  const max = lat.length ? lat[lat.length - 1] : NaN;
  console.log(JSON.stringify({ setupMs, watches, nmEvents: nmEvents > 0, median, max, heard: lat.length, samples, idleCpuMs, rssMb }));
}
