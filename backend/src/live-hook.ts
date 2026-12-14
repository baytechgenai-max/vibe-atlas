/**
 * Where a running companion leaves its address for the optional Claude Code hook
 * (`code/claude-hook/vibe-atlas-hook.mjs`), so the hook can name the tool call behind a change.
 *
 * One small JSON file per watched root, `{ port, token, root, pid }`, in a folder only this user
 * can read (`<tmp>/vibe-atlas-<uid>`, mode 0700; the file is 0600). The token is the companion's
 * own: anyone who can read the file could already read this user's files. The file is removed
 * when the companion stops; a stale one (a crash) only makes the hook's request fail quietly.
 *
 * The hook script repeats `stateFileFor` (it has no dependencies); a test pins that both agree.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface HookState {
  port: number;
  token: string;
  root: string;
  pid: number;
}

/** `$VIBE_ATLAS_STATE_DIR`, or `<tmp>/vibe-atlas-<uid>`. */
export function stateDir(env: Record<string, string | undefined> = process.env): string {
  return env.VIBE_ATLAS_STATE_DIR || path.join(os.tmpdir(), `vibe-atlas-${process.getuid?.() ?? 0}`);
}

/** The state file of the companion watching `root` (a real path). */
export function stateFileFor(root: string, dir = stateDir()): string {
  return path.join(dir, `live-${createHash("sha1").update(root).digest("hex").slice(0, 16)}.json`);
}

/** Writes the state file; returns its path, or null when the folder is not safely ours. */
export function writeHookState(state: HookState, dir = stateDir()): string | null {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const stat = fs.lstatSync(dir);
    // Someone else's folder (or a link to one) on a shared /tmp: do not leave a token there.
    if (!stat.isDirectory() || (process.getuid && stat.uid !== process.getuid()) || (process.platform !== "win32" && (stat.mode & 0o077) !== 0)) {
      return null;
    }
    const file = stateFileFor(state.root, dir);
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(temp, file);
    return file;
  } catch {
    return null;
  }
}

/** Removes the state file if it is still this process's own. */
export function removeHookState(file: string, pid = process.pid): void {
  try {
    const state = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<HookState>;
    if (state.pid === pid) fs.unlinkSync(file);
  } catch {
    // already gone, or not ours to remove
  }
}
