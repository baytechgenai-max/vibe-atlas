/**
 * Janus sessions for `recap`: what a Janus session touched, read from its JSONL session file.
 *
 * Janus (github.com/janus-sh/Janus, "a free coding agent in your terminal") was read at tag v0.3.2 (commit
 * acf27636b02ff22164ba1fefbecb4fae4b374fe7, 2026-11-26): lib/main.mjs, lib/engine.mjs, lib/home.mjs, lib/setup.mjs,
 * lib/doctor.mjs, extension/janus.mjs, README.md and package.json, plus the engine it depends on,
 * `@earendil-works/pi-coding-agent` 1.6.1 (docs/session-format.md, docs/sessions.md, docs/mcp.md, dist/config.js,
 * dist/core/session-manager.js, dist/core/tools/*.js, dist/extensions/mcp/*.js). Janus was not installed or run;
 * the fixtures are hand-written from those sources.
 *
 * Janus is a wrapper around the pi engine: same session files, same tools, same settings and MCP config. Janus only
 * renames the app (a "front" package.json with `piConfig: { name: "janus", configDir: ".janus" }`, lib/engine.mjs)
 * and adds the free-model router. So the parsing is pi's ({@link PiSession}); only the paths and variable names
 * differ:
 *
 * - home: `$JANUS_HOME` (and the old `$ANUS_HOME`, adopted by `adoptOldEnv`, lib/home.mjs), else `~/.janus`.
 *   An old `~/.anus` folder is copied to `~/.janus` once on first start when neither JANUS_HOME nor
 *   JANUS_CODING_AGENT_DIR is set (`migrateHome`, lib/main.mjs:37-41); the old folder stays.
 * - agent dir: `$JANUS_CODING_AGENT_DIR` (a leading `~` is the home folder; a relative path is from the folder Janus
 *   starts in: `normalizePath`, dist/utils/paths.js; pi's `getAgentDir` reads the name from the front package.json),
 *   else `<home>/agent` (`lib/main.mjs:44`; Janus exports it as JANUS_CODING_AGENT_DIR for the engine).
 * - sessions: `<agent dir>/sessions/--<encoded cwd>--/<timestamp>_<session id>.jsonl`; `<encoded cwd>` is the working
 *   folder with its leading `/` or `\` removed and `/`, `\` and `:` turned into `-` (`getDefaultSessionDirPath`,
 *   session-manager.js). A custom folder holds the files directly and only files whose header `cwd` is the folder
 *   are listed: `$JANUS_CODING_AGENT_SESSION_DIR` (tilde expanded; relative from the start folder; `ENV_SESSION_DIR`
 *   = `${APP_NAME}_CODING_AGENT_SESSION_DIR`), else the `sessionDir` setting (the project's `.janus/settings.json`
 *   over the agent directory's `settings.json`, dist/core/settings-manager.js).
 *
 * The file format is pi's, versions 1 to 3: header `{ type: "session", version, id, timestamp, cwd, parentSession? }`,
 * then tree entries `{ type, id, parentId, timestamp }`: `message` (system, user, assistant with toolCall blocks,
 * toolResult, bashExecution), `session_info { name }`, and the state entries (`model_change`, `thinking_level_change`,
 * `usage`, `compaction`, `context_edit`, `branch_summary`, `custom`, `custom_message`, `label`). Tools in pi 1.6.1
 * are `read`, `bash`, `edit` (`details` = `{ diff, patch, firstChangedLine }`, the patch a unified diff), `write`
 * ("Successfully wrote to <path>", no created/overwritten signal), `grep`, `find`, `ls`, `powershell` and `codemode`.
 * `/fork` copies the source entries verbatim (same ids) into a file whose header names `parentSession`, so
 * {@link loadJanusSession} skips the parent's ids; `/tree` branches stay in the file and count in file order.
 * `extension/janus.mjs` adds no tools and writes no custom entries.
 *
 * Parsing is pure ({@link JanusSession} reuses pi's); the disk is touched only by {@link findJanusSessions},
 * {@link isJanusSession}, {@link newestJanusFolders} and {@link loadJanusSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JANUS_ABORTED, JANUS_NO_EXIT, JANUS_NO_RESULT, PiSession, entryIds, parsePiSession, readHeader } from "./pi-session.ts";
export { JANUS_ABORTED, JANUS_NO_EXIT, JANUS_NO_RESULT, parsePiSession };
import { forEachLine, stripBom, type ParsedSession, type SessionFile, type TranscriptMeta } from "./session-recap.ts";

type Env = Record<string, string | undefined>;

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

const homeOf = (env: Env, platform: NodeJS.Platform): string => (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();

function expandTilde(p: path.PlatformPath, value: string, home: string): string {
  if (value === "~") return home;
  if (value.startsWith("~/") || value.startsWith("~\\")) return p.join(home, value.slice(2));
  return value;
}

function resolveFrom(p: path.PlatformPath, value: string, home: string, cwd: string): string {
  const expanded = expandTilde(p, value, home);
  return p.isAbsolute(expanded) ? expanded : p.resolve(cwd, expanded);
}

/**
 * Janus's agent directory: `$VIBE_ATLAS_JANUS_DIR` (ours, for tests and unusual installs; also taken from this
 * process's environment when `env` does not name it, so a test run that sets it once never reads the real
 * `~/.janus`), else `$JANUS_CODING_AGENT_DIR` (tilde expanded; relative from `cwd`), else `<home>/agent` where
 * `<home>` is `$JANUS_HOME` (or the old `$ANUS_HOME`) else `~/.janus` (lib/main.mjs).
 */
export function janusAgentDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): string {
  const ours = env.VIBE_ATLAS_JANUS_DIR || process.env.VIBE_ATLAS_JANUS_DIR;
  if (ours) return ours;
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = homeOf(env, platform);
  // lib/main.mjs reads JANUS_CODING_AGENT_DIR with `??`, so an empty value is kept; the pi engine's `getAgentDir`
  // (`if (envDir)`) then treats "" as unset and falls back to the OS home's ~/.janus/agent (not JANUS_HOME, not cwd).
  if (env.JANUS_CODING_AGENT_DIR !== undefined) {
    const given = env.JANUS_CODING_AGENT_DIR;
    return given === "" ? p.join(home, ".janus", "agent") : resolveFrom(p, given, home, cwd);
  }
  // JANUS_HOME (else the old ANUS_HOME, adopted by `adoptOldEnv`) is taken with `??` too: "" is a home, so the
  // agent directory is the relative "agent" from the folder Janus starts in.
  const homeEnv = env.JANUS_HOME !== undefined ? env.JANUS_HOME : env.ANUS_HOME;
  const root = homeEnv !== undefined ? resolveFrom(p, homeEnv, home, cwd) : p.join(home, ".janus");
  return p.join(root, "agent");
}

/** The folder name Janus (the pi engine) gives a working folder's sessions: `--<cwd with /, \ and : as ->--`. */
export function janusSessionDirName(cwd: string): string {
  return `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}

/** The default folder Janus keeps a working folder's sessions in. */
export function janusDefaultSessionDir(cwd: string, env: Env = process.env, platform: NodeJS.Platform = process.platform): string {
  const p = platform === "win32" ? path.win32 : path.posix;
  return p.join(janusAgentDir(env, platform, cwd), "sessions", janusSessionDirName(cwd));
}

async function readJson(file: string): Promise<Record<string, unknown> | undefined> {
  try {
    return obj(JSON.parse(stripBom(await fs.readFile(file, "utf8"))));
  } catch {
    return undefined;
  }
}

/**
 * The folders to look in for `dir`'s sessions: the custom one (`$JANUS_CODING_AGENT_SESSION_DIR`, else `sessionDir`
 * in the folder's `.janus/settings.json` or the agent directory's `settings.json`; a relative path from `dir`), else
 * the default `--encoded--` folder. `custom` marks a folder that holds other folders' files too (the header `cwd`
 * is checked).
 */
export async function janusSessionDirs(dir: string, env: Env = process.env, platform: NodeJS.Platform = process.platform): Promise<{ dir: string; custom: boolean }[]> {
  const p = platform === "win32" ? path.win32 : path.posix;
  const here = p.resolve(dir);
  const home = homeOf(env, platform);
  const agentDir = janusAgentDir(env, platform, here);
  const envDir = str(env.JANUS_CODING_AGENT_SESSION_DIR);
  if (envDir) return [{ dir: resolveFrom(p, envDir, home, here), custom: true }];
  const project = str((await readJson(p.join(here, ".janus", "settings.json")))?.sessionDir);
  const global = str((await readJson(p.join(agentDir, "settings.json")))?.sessionDir);
  const setting = project ?? global;
  if (setting) return [{ dir: resolveFrom(p, setting, home, here), custom: true }];
  return [{ dir: p.join(agentDir, "sessions", janusSessionDirName(here)), custom: false }];
}

const samePath = (a: string, b: string, platform: NodeJS.Platform): boolean => {
  const p = platform === "win32" ? path.win32 : path.posix;
  return platform === "win32" ? p.resolve(a).toLowerCase() === p.resolve(b).toLowerCase() : p.resolve(a) === p.resolve(b);
};

/** The session id in a file name (`<timestamp>_<session id>.jsonl`), when the header cannot be read. */
function idFromName(name: string): string {
  const base = name.replace(/\.jsonl$/, "");
  const cut = base.indexOf("_");
  return cut >= 0 ? base.slice(cut + 1) : base;
}

/** Whether a file is a Janus session: a pi-format header line, inside Janus's sessions folder. */
export async function isJanusSession(file: string, env: Env = process.env): Promise<boolean> {
  const header = await readHeader(file);
  if (!header) return false;
  const agentDir = janusAgentDir(env);
  const home = homeOf(env, process.platform);
  const p = process.platform === "win32" ? path.win32 : path.posix;
  const roots = [p.join(agentDir, "sessions")];
  // `$JANUS_CODING_AGENT_SESSION_DIR` and the agent directory's `sessionDir` are relative from the folder Janus
  // started in, which the header names (`cwd`; the process's folder when the header has none).
  const started = header.cwd ? p.resolve(header.cwd) : process.cwd();
  const custom = str(env.JANUS_CODING_AGENT_SESSION_DIR) ?? str((await readJson(p.join(agentDir, "settings.json")))?.sessionDir);
  if (custom) roots.push(resolveFrom(p, custom, home, started));
  // A project's own `.janus/settings.json` `sessionDir` (relative from the project, or absolute): the header's `cwd`
  // names the project, and its folders above the file's folder stand in when the header has none.
  const resolved = path.resolve(file);
  const fileDir = path.dirname(resolved);
  const projects = header.cwd ? [p.resolve(header.cwd)] : [];
  for (let at = fileDir, up = path.dirname(at), n = 0; n < 16 && at !== up; at = up, up = path.dirname(at), n++) projects.push(at);
  for (const project of projects) {
    const setting = str((await readJson(p.join(project, ".janus", "settings.json")))?.sessionDir);
    if (!setting) continue;
    if (!samePath(resolveFrom(p, setting, home, project), fileDir, process.platform)) continue;
    if (header.cwd && !samePath(header.cwd, project, process.platform)) continue;
    roots.push(fileDir);
  }
  return roots.some((root) => {
    const rel = path.relative(path.resolve(root), resolved);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  });
}

/** The Janus sessions recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findJanusSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const found = new Map<string, SessionFile>();
  for (const dir of new Set(dirs.map((d) => path.resolve(d)))) {
    for (const { dir: sessionDir, custom } of await janusSessionDirs(dir, env)) {
      for (const name of await fs.readdir(sessionDir).catch(() => [] as string[])) {
        if (!name.endsWith(".jsonl")) continue;
        const file = path.join(sessionDir, name);
        const stat = await fs.stat(file).catch(() => null);
        if (!stat?.isFile()) continue;
        const header = await readHeader(file);
        if (!header) continue;
        // A custom folder holds every folder's sessions: only this folder's, as the engine lists them (`sessionCwdMatches`).
        if (custom && !samePath(header.cwd, dir, process.platform)) continue;
        if (!found.has(file)) found.set(file, { id: header.id || idFromName(name), file, modified: stat.mtimeMs, agent: "janus", cwd: dir });
      }
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** The newest session file in a folder and its header, when it has one. */
async function newestIn(dir: string): Promise<{ modified: number; header: { id: string; cwd: string } } | undefined> {
  let best: { modified: number; header: { id: string; cwd: string } } | undefined;
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    if (!name.endsWith(".jsonl")) continue;
    const file = path.join(dir, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    if (best && stat.mtimeMs <= best.modified) continue;
    const header = await readHeader(file);
    if (header) best = { modified: stat.mtimeMs, header };
  }
  return best;
}

/**
 * The folders of the newest Janus sessions on this machine, newest first: from the agent directory's
 * `sessions/--...--/` folders (each file's header names its folder), and from a custom session folder set in
 * `$JANUS_CODING_AGENT_SESSION_DIR` or the agent directory's `settings.json` (an absolute path, or `~`; sessions
 * grouped by their header `cwd`). A project's own `.janus/settings.json` is not known here.
 */
export async function newestJanusFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const platform = process.platform;
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = homeOf(env, platform);
  const agentDir = janusAgentDir(env, platform);
  const byDir = new Map<string, { dir: string; modified: number }>();
  const consider = (dir: string, modified: number) => {
    const key = platform === "win32" ? dir.toLowerCase() : dir;
    const seen = byDir.get(key);
    if (!seen || modified > seen.modified) byDir.set(key, { dir, modified });
  };
  const sessions = p.join(agentDir, "sessions");
  for (const name of await fs.readdir(sessions).catch(() => [] as string[])) {
    if (!/^--.*--$/.test(name)) continue;
    const newest = await newestIn(p.join(sessions, name));
    if (newest && newest.header.cwd !== "") consider(newest.header.cwd, newest.modified);
  }
  const custom = str(env.JANUS_CODING_AGENT_SESSION_DIR) ?? str((await readJson(p.join(agentDir, "settings.json")))?.sessionDir);
  if (custom) {
    const expanded = expandTilde(p, custom, home);
    // A relative setting is from the folder Janus starts in, which is not known here.
    if (p.isAbsolute(expanded)) {
      for (const name of await fs.readdir(expanded).catch(() => [] as string[])) {
        if (!name.endsWith(".jsonl")) continue;
        const file = p.join(expanded, name);
        const stat = await fs.stat(file).catch(() => null);
        if (!stat?.isFile()) continue;
        const header = await readHeader(file);
        if (header && header.cwd !== "") consider(header.cwd, stat.mtimeMs);
      }
    }
  }
  return [...byDir.values()].sort((a, b) => b.modified - a.modified).slice(0, Math.max(max, 1));
}

/** Reads one Janus session: its JSONL file (pi's format), without the entries copied from the session it was forked from. */
export async function loadJanusSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const head = await readHeader(session.file);
  const cwd = session.cwd ?? fallbackCwd;
  // `/fork` copies the source session's entries verbatim (same ids, same times): they ran there, not here.
  const skipIds = head?.parentSession ? await entryIds(head.parentSession) : undefined;
  const parser = new PiSession(cwd, undefined, meta, { agent: "janus", ...(skipIds && skipIds.size > 0 ? { skipIds } : {}) });
  await forEachLine(session.file, (line) => void parser.line(line));
  const out = parser.finish();
  out.id = head?.id || session.id;
  if (head?.cwd) out.cwd = head.cwd;
  return out;
}
