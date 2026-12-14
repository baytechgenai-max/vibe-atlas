#!/usr/bin/env node
/**
 * Optional Claude Code hook for Vibe Atlas live mode (off until you add it to your settings).
 *
 * Live mode already pulses every file that changes on disk. With this PostToolUse hook:
 * - a write pulse also names the tool call that wrote it ("Edit", "Write", "MultiEdit",
 *   "NotebookEdit");
 * - what Claude reads and searches lights up too, in the reading color: the file a `Read` opened,
 *   the files a `Grep` or `Glob` returned (at most {@link MAX_FILES}), or the folder it searched
 *   when the result lists no files, and the folder an `LS` listed.
 *
 * It reads the hook's JSON from stdin, finds the running `vibe-atlas open` (or `--live`)
 * companion whose root holds the paths, and sends one loopback POST with the paths and the tool
 * name. Paths no companion watches are dropped. It never blocks Claude Code: no dependencies, an
 * 800 ms limit, and it always exits 0 with no output.
 *
 * Setup: see README.md next to this file.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
/** Must match `READ_TOOLS` in backend/src/store.ts. */
const READ_TOOLS = new Set(["Read", "NotebookRead", "Grep", "Glob", "LS"]);
/** Files of one search result sent at most (the companion keeps 24 reads at once). */
export const MAX_FILES = 16;
/** Lines of a plain-text search result looked at, at most (each costs a `stat`). */
const MAX_CANDIDATES = MAX_FILES * 4;
/** Longest query string sent; paths past it are dropped. */
const MAX_QUERY = 8000;
const LIMIT_MS = 800;

/** Must match `stateDir` in backend/src/live-hook.ts. */
export function stateDir(env = process.env) {
  return env.VIBE_ATLAS_STATE_DIR || path.join(os.tmpdir(), `vibe-atlas-${process.getuid?.() ?? 0}`);
}

/** Must match `stateFileFor` in backend/src/live-hook.ts. */
export function stateFileFor(root, dir = stateDir()) {
  return path.join(dir, `live-${createHash("sha1").update(root).digest("hex").slice(0, 16)}.json`);
}

/** The real path of `file`, or of its folder plus its name when the file is gone. */
function realish(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    try {
      return path.join(fs.realpathSync(path.dirname(file)), path.basename(file));
    } catch {
      return path.resolve(file);
    }
  }
}

/**
 * The companion watching `target` (a file or a folder): the nearest folder at or above it with a
 * state file. Returns the parsed state and the state file's path, or null.
 */
export function findState(target, dir = stateDir()) {
  let folder = target;
  for (;;) {
    const candidate = stateFileFor(folder, dir);
    if (fs.existsSync(candidate)) {
      try {
        const state = JSON.parse(fs.readFileSync(candidate, "utf8"));
        if (state && typeof state.port === "number" && typeof state.token === "string") return { ...state, file: candidate };
      } catch {
        // half-written or foreign: keep looking upward
      }
    }
    const parent = path.dirname(folder);
    if (parent === folder) return null;
    folder = parent;
  }
}

const text = (value) => (typeof value === "string" && value.trim() !== "" ? value : null);

/**
 * The paths a search result lists: `tool_response.filenames` (Claude Code's Glob and Grep), or
 * the lines of a plain-text result. Only paths that exist count, so a header line such as
 * "Found 3 files" or a `path:line:text` match line is skipped. Relative paths are tried against
 * the session's folder, then the searched one. Null when the result lists nothing usable.
 */
export function listedPaths(response, cwd, searched) {
  let lines = null;
  if (typeof response === "string") lines = response.split("\n");
  else if (response && typeof response === "object" && Array.isArray(response.filenames)) lines = response.filenames;
  if (!lines) return null;
  const out = [];
  for (const line of lines.slice(0, MAX_CANDIDATES)) {
    const given = text(line)?.trim();
    if (!given) continue;
    const tries = path.isAbsolute(given) ? [given] : [path.resolve(cwd, given), ...(searched ? [path.resolve(searched, given)] : [])];
    const found = tries.find((candidate) => fs.existsSync(candidate));
    if (found && !out.includes(found)) out.push(found);
    if (out.length >= MAX_FILES) break;
  }
  return out.length > 0 ? out : null;
}

/**
 * What a hook payload is about: the tool and the absolute paths to light, or null when there is
 * nothing to send. Reads Claude Code's documented PostToolUse fields (`tool_name`, `tool_input`,
 * `tool_response`, `cwd`); any of them may be missing or malformed.
 */
export function targets(input) {
  if (!input || typeof input !== "object") return null;
  const tool = input.tool_name;
  const given = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
  const cwd = text(input.cwd) ?? process.cwd();
  const at = (p) => path.resolve(cwd, p);
  if (WRITE_TOOLS.has(tool)) {
    const file = text(given.file_path) ?? text(given.notebook_path);
    return file ? { tool, paths: [at(file)] } : null;
  }
  if (!READ_TOOLS.has(tool)) return null;
  if (tool === "Read" || tool === "NotebookRead") {
    const file = text(given.file_path) ?? text(given.notebook_path);
    return file ? { tool, paths: [at(file)] } : null;
  }
  // Grep, Glob and LS search a folder (Grep may search one file); it defaults to the session's.
  const searched = at(text(given.path) ?? cwd);
  if (tool === "LS") return { tool, paths: [searched] };
  return { tool, paths: listedPaths(input.tool_response, cwd, searched) ?? [searched] };
}

/** Sends the note; resolves either way. */
export function notify(state, files, tool) {
  return new Promise((resolve) => {
    const query = new URLSearchParams({ t: state.token, tool });
    for (const file of files) {
      if (query.toString().length + file.length * 3 > MAX_QUERY) break;
      query.append("file", file);
    }
    const request = http.request(
      { host: "127.0.0.1", port: state.port, method: "POST", path: `/api/tool?${query}`, headers: { Host: `127.0.0.1:${state.port}` }, timeout: LIMIT_MS },
      (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
      },
    );
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(0));
    request.end();
  });
}

/** Sends `input`'s paths to the companions watching them: one request per companion. */
export async function handle(input, dir = stateDir()) {
  const found = targets(input);
  if (!found) return [];
  const byCompanion = new Map();
  for (const target of found.paths) {
    const file = realish(target);
    const state = findState(file, dir);
    if (!state) continue; // no map open for this path
    const entry = byCompanion.get(state.file) ?? { state, files: [] };
    entry.files.push(file);
    byCompanion.set(state.file, entry);
  }
  return Promise.all([...byCompanion.values()].map(({ state, files }) => notify(state, files, found.tool)));
}

async function readStdin() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) break; // a huge Write or Read: the JSON is cut and ignored
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  await handle(JSON.parse(await readStdin()));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const guard = setTimeout(() => process.exit(0), LIMIT_MS + 200);
  guard.unref();
  main()
    .catch(() => {})
    .finally(() => process.exit(0));
}
