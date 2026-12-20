#!/usr/bin/env node
/**
 * Regenerates package-lock.json so that `npm ci` (the README's quick start, no bun) installs the
 * same direct-dependency versions as bun.lock (what the test suite and releases use).
 * backend/tests/lockfiles.test.ts fails when the two disagree.
 *
 * Works in a scratch copy of the three package.json files and bun.lock: pins each direct
 * dependency to its bun.lock version, lets npm resolve the tree (`--package-lock-only`, nothing is
 * installed), puts the original ranges back and lets npm re-check the lock against them, then
 * copies package-lock.json here. Needs the npm registry.
 *
 *   node infra/scripts/npm-lock.mjs
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifests = ["package.json", "backend/package.json", "frontend/package.json"];
const lock = fs.readFileSync(path.join(root, "bun.lock"), "utf8");

function bunVersion(name) {
  const escaped = name.replace(/[/.]/g, "\\$&");
  const version = lock.match(new RegExp(`\\n {4}"${escaped}": \\["${escaped}@([^"]+)"`))?.[1];
  if (!version) throw new Error(`${name} is not in bun.lock: run bun install first`);
  return version;
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-npm-lock-"));
try {
  for (const file of manifests) {
    const original = fs.readFileSync(path.join(root, file), "utf8");
    const pkg = JSON.parse(original);
    for (const field of ["dependencies", "devDependencies"]) {
      for (const name of Object.keys(pkg[field] ?? {})) pkg[field][name] = bunVersion(name);
    }
    fs.mkdirSync(path.dirname(path.join(scratch, file)), { recursive: true });
    fs.writeFileSync(path.join(scratch, file), `${JSON.stringify(pkg, null, 2)}\n`);
    fs.writeFileSync(path.join(scratch, `${file}.orig`), original);
  }
  const npm = (...args) => execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", args, { cwd: scratch, stdio: "inherit" });
  npm("install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund");
  for (const file of manifests) fs.renameSync(path.join(scratch, `${file}.orig`), path.join(scratch, file));
  npm("install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund");
  fs.copyFileSync(path.join(scratch, "package-lock.json"), path.join(root, "package-lock.json"));
  console.log("package-lock.json written; run `bun test tests/lockfiles.test.ts` in backend/ to compare.");
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
