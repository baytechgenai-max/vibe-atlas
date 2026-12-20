/**
 * Makes the web demo's snapshot from a public repository, reproducibly and without local state.
 *
 *   node infra/scripts/make-demo-snapshot.mjs --repo <path to a clone of anomalyco/opencode> \
 *     [--source anomalyco/opencode] [--name opencode] [--commit <sha>] [--churn-days 365] [--max-files 10000] [--license MIT] [--copyright "Copyright (c) 2025 opencode"] [--out data/samples]
 *
 * It clones the repository into a scratch directory (so uncommitted or untracked files in the
 * given checkout never reach the demo), checks out the commit (default: the checkout's HEAD,
 * which must be on a remote branch, so it is public), scans it with the built server
 * (`backend/dist/index.js scan --json`), and writes two files:
 *
 *   <out>/<name>.snapshot.json  the map, with `root` set to the bare name and no dirty flags
 *   <out>/<name>.demo.json      where it came from (repo, commit, date) and the first lines of
 *                               each file the scripted session touches, for the detail panel
 *
 * It refuses to write either file if it still holds an absolute local path. Run `bun run build`
 * first. The scratch clone is removed on exit.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findLocalPaths } from "../web-demo/leaks.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const repo = args.get("--repo");
if (!repo) {
  console.error("usage: node infra/scripts/make-demo-snapshot.mjs --repo <clone> [--source owner/name] [--name n] [--commit sha] [--churn-days n] [--out dir]");
  process.exit(2);
}
const source = args.get("--source") ?? "anomalyco/opencode";
const name = args.get("--name") ?? source.split("/").pop();
const churnDays = args.get("--churn-days") ?? "365";
// Draw every file: the demo should not open on the "files left out" note.
const maxFiles = args.get("--max-files") ?? "10000";
const out = path.resolve(args.get("--out") ?? path.join(ROOT, "data", "samples"));
const sessionFile = path.resolve(args.get("--session") ?? path.join(ROOT, "infra", "web-demo", "session.json"));
const bin = path.join(ROOT, "backend", "dist", "index.js");
if (!fs.existsSync(bin)) {
  console.error("backend/dist/index.js is missing: run `bun run build` first.");
  process.exit(1);
}

const git = (cwd, ...rest) => execFileSync("git", ["-C", cwd, ...rest], { encoding: "utf8" }).trim();
const commit = git(repo, "rev-parse", args.get("--commit") ?? "HEAD");
const remotes = git(repo, "branch", "-r", "--contains", commit);
if (!remotes) {
  console.error(`${commit} is on no remote branch, so it may not be public. Pass --commit with a pushed commit.`);
  process.exit(1);
}
const branch = remotes.split("\n").map((b) => b.trim()).find((b) => !b.includes("->"))?.replace(/^[^/]+\//, "") ?? "main";
const committed = git(repo, "log", "-1", "--format=%cs", commit);

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-demo-"));
const clone = path.join(scratch, name);
try {
  execFileSync("git", ["clone", "--quiet", "--no-checkout", "--no-hardlinks", repo, clone], { stdio: "inherit" });
  git(clone, "checkout", "--quiet", "-B", branch, commit);
  const raw = execFileSync(process.execPath, [bin, "scan", clone, "--json", "--churn-days", churnDays, "--max-files", maxFiles], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  const snapshot = JSON.parse(raw);

  // A fresh clone has no uncommitted work, but strip the bit anyway: it describes one machine.
  snapshot.root = name;
  snapshot.highlights = [];
  snapshot.totals.dirty = 0;
  for (const file of snapshot.files) file[6] &= ~1;

  const session = JSON.parse(fs.readFileSync(sessionFile, "utf8"));
  const previews = {};
  for (const step of session.steps) {
    if (previews[step.path]) continue;
    const full = path.join(clone, step.path);
    if (!fs.existsSync(full)) throw new Error(`session file ${step.path} is not in ${source}@${commit}`);
    const text = fs.readFileSync(full, "utf8");
    const lines = text.split("\n");
    previews[step.path] = {
      file: step.path,
      lines: lines.slice(0, 40).map((line) => line.slice(0, 160)),
      truncated: lines.length > 40,
      binary: false,
      bytes: Buffer.byteLength(text),
    };
  }
  const demo = {
    source: { repo: source, url: `https://github.com/${source}`, commit, branch, committed, license: args.get("--license") ?? "MIT", ...(args.get("--copyright") ? { copyright: args.get("--copyright") } : {}) },
    scannedAt: snapshot.scannedAt,
    churnDays: Number(churnDays),
    previews,
  };

  const texts = { [`${name}.snapshot.json`]: JSON.stringify(snapshot), [`${name}.demo.json`]: `${JSON.stringify(demo, null, 2)}\n` };
  for (const [file, text] of Object.entries(texts)) {
    const leaks = findLocalPaths(text, [scratch, fs.realpathSync(scratch)]);
    if (leaks.length) throw new Error(`${file} contains a local path (${leaks[0]}); not writing it`);
  }
  fs.mkdirSync(out, { recursive: true });
  for (const [file, text] of Object.entries(texts)) fs.writeFileSync(path.join(out, file), text);
  console.log(
    `${source}@${commit.slice(0, 10)} (${committed}): ${snapshot.files.length} files drawn of ${snapshot.files.length + snapshot.totals.truncated}, ` +
      `${snapshot.git.commitsScanned} commits; wrote ${Object.keys(texts).join(", ")} to ${path.relative(ROOT, out) || "."}`,
  );
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
