#!/usr/bin/env node
/**
 * The steps of the Vibe Atlas GitHub Action (`action.yml` at the repository root), in Node so they
 * run the same on Linux, macOS and Windows runners:
 *
 *   node tools/recap-action/action.mjs key      the cache key of the server build (hash of its sources)
 *   node tools/recap-action/action.mjs report   recap the pull request, write the job summary,
 *                                               annotate "look" items, optionally post one comment
 *
 * `report` runs `vibe-atlas recap <path> --git --base <base> --head <head> --json --export x.md`
 * once: the JSON gives the annotations and outputs, the Markdown (the same as `recap --markdown`)
 * goes to `$GITHUB_STEP_SUMMARY` and, with `comment: true`, into one pull request comment that
 * later runs edit instead of adding another. Inputs arrive as environment variables (`ATLAS_*`),
 * never through `${{ }}` inside a script.
 *
 * The recap reads git only: it runs no code from the pull request, needs no secret, and works on a
 * pull request from a fork (whose token is read-only: the comment is then skipped with a warning).
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Marks the one comment this action owns on a pull request. */
export const MARKER = "<!-- vibe-atlas-recap -->";
/** GitHub's limit for a comment body is 65,536 characters. */
export const COMMENT_MAX = 65_000;
/** GitHub shows at most 10 warning annotations per step; more are dropped silently. */
export const ANNOTATIONS_MAX = 10;

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Workflow command escaping: the message, and (stricter) a property value. */
export const escapeData = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
export const escapeProperty = (s) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

/**
 * `::warning` lines for the checklist's "look" items: one per named file (path from the workspace
 * root, so GitHub can place it on the pull request's files), else one for the item; at most `max`.
 * @param recap - the recap JSON (`recap --json`).
 * @param folder - the recapped folder, relative to the workspace ("." for the root).
 */
export function annotations(recap, folder = ".", max = ANNOTATIONS_MAX) {
  const items = (recap.review?.items ?? []).filter((i) => i.status === "look");
  const out = [];
  let dropped = 0;
  for (const item of items) {
    const title = escapeProperty(`Before you trust it: ${item.label}`);
    const files = (item.files ?? []).filter((f) => !path.isAbsolute(f) && !f.startsWith("~"));
    const targets = files.length > 0 ? files : [undefined];
    for (const file of targets) {
      if (out.length >= max) {
        dropped++;
        continue;
      }
      const at = file === undefined ? "" : `file=${escapeProperty(path.posix.normalize(path.posix.join(folder.split(path.sep).join("/"), file)))},`;
      out.push(`::warning ${at}title=${title}::${escapeData(item.detail)}`);
    }
  }
  if (dropped > 0) out.push(`::notice title=${escapeProperty("Vibe Atlas recap")}::${escapeData(`${dropped} more look item(s) not annotated (GitHub shows ${max} per step); the job summary lists them all.`)}`);
  return out;
}

/** The comment body: the marker, then the Markdown, cut to fit GitHub's limit. */
export function commentBody(markdown) {
  const cut = markdown.length > COMMENT_MAX - MARKER.length - 200;
  const text = cut ? `${markdown.slice(0, COMMENT_MAX - MARKER.length - 200)}\n\n…cut to fit a comment; the job summary has the rest.\n` : markdown;
  return `${MARKER}\n${text}`;
}

/**
 * Posts the comment, or edits the one an earlier run posted (found by {@link MARKER}).
 * @returns what happened: "created", "updated", or "skipped: <why>" (a read-only token on a fork's
 *   pull request answers 403; the step still succeeds).
 */
export async function upsertComment({ fetch: f = globalThis.fetch, api = "https://api.github.com", repository, number, token, body }) {
  if (!token) return "skipped: no token (pass github-token, or give the job `pull-requests: write`)";
  if (!repository || !number) return "skipped: not a pull request event (no pull request number)";
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "content-type": "application/json", "user-agent": "vibe-atlas-recap-action" };
  const base = `${api.replace(/\/$/, "")}/repos/${repository}`;
  const refused = (status) =>
    status === 403 || status === 404
      ? `the token cannot write to this pull request (${status}); a pull request from a fork gets a read-only token, and the job needs \`permissions: pull-requests: write\``
      : `GitHub answered ${status}`;
  let existing;
  for (let page = 1; page <= 20 && !existing; page++) {
    const res = await f(`${base}/issues/${number}/comments?per_page=100&page=${page}`, { headers });
    if (!res.ok) return `skipped: ${refused(res.status)}`;
    const list = await res.json();
    existing = list.find((c) => typeof c.body === "string" && c.body.startsWith(MARKER));
    if (list.length < 100) break;
  }
  const res = existing
    ? await f(`${base}/issues/comments/${existing.id}`, { method: "PATCH", headers, body: JSON.stringify({ body }) })
    : await f(`${base}/issues/${number}/comments`, { method: "POST", headers, body: JSON.stringify({ body }) });
  return res.ok ? (existing ? "updated" : "created") : `skipped: ${refused(res.status)}`;
}

/** Cache key of the server build: a hash of what the build reads, so a new commit of the action rebuilds. */
export function buildKey(root = repo) {
  const hash = createHash("sha256");
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  for (const dir of ["backend/src", "backend/scripts"]) walk(path.join(root, dir));
  files.push(path.join(root, "package-lock.json"), path.join(root, "backend", "package.json"));
  for (const file of files) {
    hash.update(path.relative(root, file).split(path.sep).join("/"));
    hash.update("\0");
    hash.update(fs.readFileSync(file));
  }
  return `vibe-atlas-recap-${process.platform}-node${process.versions.node.split(".")[0]}-${hash.digest("hex").slice(0, 24)}`;
}

function run(cmd, args, options) {
  return new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 256 * 1024 * 1024, encoding: "utf8", ...options }, (error, stdout, stderr) => resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }));
  });
}

const output = (name, value) => {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
};

/** The pull request number from the event payload, when there is one. */
function prNumber() {
  try {
    const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH ?? "", "utf8"));
    return event.pull_request?.number ?? (event.issue?.pull_request ? event.issue.number : undefined);
  } catch {
    return undefined;
  }
}

async function report(env = process.env) {
  // ATLAS_BIN: another build of the server (the tests); default the one this action built.
  const bin = env.ATLAS_BIN || path.join(repo, "backend", "dist", "index.js");
  const base = env.ATLAS_BASE ?? "";
  const head = env.ATLAS_HEAD || "HEAD";
  const folder = env.ATLAS_PATH || ".";
  if (!base) {
    console.log("::error title=Vibe Atlas recap::No base commit. On pull_request events it is the pull request's base; elsewhere set the base input (a commit or branch).");
    return 2;
  }
  const tmp = fs.mkdtempSync(path.join(env.RUNNER_TEMP || os.tmpdir(), "vibe-atlas-recap-"));
  const md = path.join(tmp, "recap.md");
  const started = Date.now();
  const res = await run(process.execPath, [bin, "recap", folder, "--git", "--base", base, "--head", head, "--json", "--export", md], { cwd: env.GITHUB_WORKSPACE || process.cwd() });
  if (res.code !== 0) {
    console.log(`::error title=Vibe Atlas recap::${escapeData((res.stderr || res.stdout).trim() || `exit ${res.code}`)}`);
    return 1;
  }
  const recap = JSON.parse(res.stdout);
  const markdown = fs.readFileSync(md, "utf8");
  const review = recap.review ?? { look: 0, ok: 0, unknown: 0 };
  console.log(`Recapped ${recap.edited.length} changed file(s) in ${recap.range?.commits ?? "?"} commit(s) in ${((Date.now() - started) / 1000).toFixed(1)} s: ${review.look} to look at, ${review.ok} fine, ${review.unknown} unknown.`);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  else process.stdout.write(markdown);
  if (env.ATLAS_ANNOTATIONS !== "false") for (const line of annotations(recap, folder)) console.log(line);
  output("look", review.look);
  output("ok", review.ok);
  output("unknown", review.unknown);
  output("files", recap.edited.length);
  output("commits", recap.range?.commits ?? 0);
  output("markdown-file", md);
  if (env.ATLAS_COMMENT === "true") {
    const outcome = await upsertComment({
      api: env.GITHUB_API_URL,
      repository: env.GITHUB_REPOSITORY,
      number: env.ATLAS_PR_NUMBER || prNumber(),
      token: env.ATLAS_TOKEN,
      body: commentBody(markdown),
    }).catch((error) => `skipped: ${error.message}`);
    console.log(outcome.startsWith("skipped") ? `::warning title=Vibe Atlas recap::${escapeData(`Pull request comment ${outcome}`)}` : `Pull request comment ${outcome}.`);
  }
  if (env.ATLAS_FAIL_ON_LOOK === "true" && review.look > 0) {
    console.log(`::error title=Vibe Atlas recap::${review.look} item(s) to look at before trusting this pull request (fail-on-look is on).`);
    return 1;
  }
  return 0;
}

/** Run as a script (not imported by the tests): compared by real path, as Node loads the main module by its real path. */
const real = (file) => {
  try {
    return fs.realpathSync(file);
  } catch {
    return path.resolve(file);
  }
};
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const command = process.argv[2];
  if (command === "key") process.stdout.write(`${buildKey()}\n`);
  else if (command === "report") process.exitCode = await report();
  else {
    console.error("usage: action.mjs key | report");
    process.exitCode = 2;
  }
}
