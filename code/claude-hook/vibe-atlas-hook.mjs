#!/usr/bin/env node
/**
 * Optional Claude Code hook for Vibe Atlas live mode (off until you add it to your settings).
 *
 * Live mode already pulses every file that changes on disk. With this PostToolUse hook, the pulse
 * also names the tool call that wrote it ("Edit", "Write", "MultiEdit", "NotebookEdit"). It reads
 * the hook's JSON from stdin, finds the running `vibe-atlas open` (or `--live`) companion that
 * watches the file, and tells it which tool touched the file. It never blocks Claude Code: no
 * dependencies, an 800 ms limit, and it always exits 0 with no output.
 *
 * Setup: see README.md next to this file.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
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

/** The companion watching `file`: the nearest folder above it with a state file. */
export function findState(file, dir = stateDir()) {
  let folder = path.dirname(file);
  for (;;) {
    const candidate = stateFileFor(folder, dir);
    if (fs.existsSync(candidate)) {
      try {
        const state = JSON.parse(fs.readFileSync(candidate, "utf8"));
        if (state && typeof state.port === "number" && typeof state.token === "string") return state;
      } catch {
        // half-written or foreign: keep looking upward
      }
    }
    const parent = path.dirname(folder);
    if (parent === folder) return null;
    folder = parent;
  }
}

/** Sends the note; resolves either way. */
export function notify(state, file, tool) {
  return new Promise((resolve) => {
    const query = new URLSearchParams({ t: state.token, file, tool });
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

async function readStdin() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) break; // a huge Write: the path is near the top anyway
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const input = JSON.parse(await readStdin());
  const tool = input?.tool_name;
  const given = input?.tool_input?.file_path ?? input?.tool_input?.notebook_path;
  if (!TOOLS.has(tool) || typeof given !== "string" || !given) return;
  const file = realish(path.resolve(typeof input.cwd === "string" ? input.cwd : process.cwd(), given));
  const state = findState(file);
  if (state) await notify(state, file, tool);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const guard = setTimeout(() => process.exit(0), LIMIT_MS + 200);
  guard.unref();
  main()
    .catch(() => {})
    .finally(() => process.exit(0));
}
