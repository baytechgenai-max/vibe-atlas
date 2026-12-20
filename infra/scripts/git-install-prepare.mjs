#!/usr/bin/env node
/**
 * The root `prepare` script: builds the server when npm installs this repository as a git
 * dependency, so that
 *
 *   npx -y github:baytechgenai-max/vibe-atlas#main recap .
 *
 * works with only Node 20+ and git, nothing on npm. npm clones the repository, runs `npm install`
 * in the clone (devDependencies and workspaces included, which runs this script), then packs the
 * clone by the root `files` (just `backend/dist`) and installs that. The root `bin` points at the
 * bundled server, which has no runtime dependencies.
 *
 * Anywhere else it does nothing: a clone's `npm ci` and `bun install` must not start a build (the
 * quick start and CI build explicitly). npm marks its git-dependency preparation with the
 * `_PACOTE_NO_PREPARE_` variable (pacote, npm 7 to 11); `VIBE_ATLAS_PREPARE=1` forces a build.
 * npm runs `prepare` again when it packs the prepared clone: the bundle is there by then, so that
 * second run builds nothing. CI installs this way from the checked-out commit
 * (`infra/scripts/git-install-check.mjs`), so a change in npm shows up there.
 *
 * It also records which commit was installed, in `backend/dist/install.json` (`{ "resolved": ... }`),
 * so that `setup` can print agent lines pinned to that commit (`npx -y github:o/r#<short hash>`)
 * instead of npx's temporary cache folder. pacote puts the URL it is preparing, with the full
 * commit, last in `_PACOTE_NO_PREPARE_` (`git+ssh://git@github.com/o/r.git#<40 hex>`); a GitHub
 * install arrives as a tarball without `.git`, so this is the only place the commit is known.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const bundle = path.join(root, "backend", "dist", "index.js");
const asGitDependency = process.env._PACOTE_NO_PREPARE_ !== undefined || process.env.VIBE_ATLAS_PREPARE === "1";

if (asGitDependency && !fs.existsSync(bundle)) {
  const started = Date.now();
  console.error("vibe-atlas: building the server for this install (once; about half a minute)...");
  // The npm that runs this script, so a git install needs nothing but Node and git.
  const npm = process.env.npm_execpath;
  const [cmd, args] = npm && /\.[cm]?js$/.test(npm) ? [process.execPath, [npm]] : [process.platform === "win32" ? "npm.cmd" : "npm", []];
  execFileSync(cmd, [...args, "run", "build:node"], { cwd: root, stdio: ["ignore", "inherit", "inherit"], shell: cmd.endsWith(".cmd") });
  console.error(`vibe-atlas: built in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
  // Only the last entry is this install; the ones before it are the installs that led here.
  const resolved = (process.env._PACOTE_NO_PREPARE_ ?? "").split("\n").pop()?.trim();
  if (resolved && /#[0-9a-f]{40}$/i.test(resolved)) {
    // Never keep a password or token from an https URL (`git@` of an ssh URL is a user name).
    const clean = resolved.replace(/^(https?:\/\/|git\+https?:\/\/)[^@/]*@/i, "$1");
    fs.writeFileSync(path.join(root, "backend", "dist", "install.json"), `${JSON.stringify({ resolved: clean })}\n`);
  }
}
