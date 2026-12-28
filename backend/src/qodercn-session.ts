/**
 * Qoder CLI CN sessions for `recap`: what a Qoder CLI CN session touched, read from its JSONL transcript.
 *
 * Qoder CLI CN is the CN build of Alibaba's terminal coding agent: npm package `@qodercn-ai/qoderclicn`, version
 * 1.2.3 (published 2026-12-22), bins `qoderclicn` and `qodercn`. It is the same program as Qoder CLI
 * (`@qoder-ai/qodercli` 1.2.3, {@link qoder-session.ts}) with a different brand table (`Cir.cn` in its bundle
 * `bundle/qoderclicn.js`): `BRAND_NAME: "QoderCN"`, `BRAND_CLI_NAME: "Qoder CLI CN"`, `BRAND_CLI_BIN:
 * "qoderclicn"`, `BRAND_MCP_CLIENT_NAME: "qoderclicn"`, `BRAND_ENV_PREFIX: "QODERCN_"`,
 * `BRAND_CLI_IDENTIFICATION_ENV_VAR: "QODERCN_CLI"` (set to `"1"` in every shell and MCP server it starts),
 * `BRAND_USER_CONFIG_DIR_NAME: ".qoder-cn"`, `BRAND_PROJECT_CONFIG_DIR_NAME: ".qoder"` and `BRAND_IGNORE_FILE:
 * ".qoder-cnignore"`. Nothing was installed or run here; the test fixtures are hand-written from that bundle. The
 * transcript store, record shapes, tool names and title records are Claude Code's (the reader is
 * {@link ClaudeTranscript}).
 *
 * Where:
 *
 *     <config>/projects/<slug>/<session-id>.jsonl                       (one JSON record per line)
 *     <config>/projects/<slug>/<session-id>/subagents/agent-<id>.jsonl  (sub-agents)
 *     <config>/projects/<slug>/<session-id>/state.json                  (compression state, not read)
 *
 * `<config>` is the user configuration root (`si()` in the bundle):
 *  1. `$QODERCN_CONFIG_DIR` when non-empty, resolved from the current folder;
 *  2. else `$QODERCN_CLI_HOME` (when non-empty) joined with the folder name;
 *  3. else the home folder joined with the folder name.
 * The folder name is `$QODERCN_CONFIG_DIR_NAME` when set and valid (NFC, 1 to 64 characters of letters, digits,
 * marks, `.`, `_`, `-` and inner spaces; no leading or trailing space, no trailing `.`, no `.` or `..`, no
 * Windows reserved name, not one of `.git .svn .hg .vscode .idea .husky .github node_modules bower_components`),
 * else `.qoder-cn` (so `~/.qoder-cn` by default, on every platform). A name the CLI would refuse falls back to
 * `.qoder-cn` here (the CLI itself would not start). `--config-dir` is a command-line flag and moves no file on
 * disk by itself. The CN build's project settings folder is still `.qoder` (`BRAND_PROJECT_CONFIG_DIR_NAME`), the
 * same as Qoder CLI; only its user config root differs.
 *
 * `<slug>` is the folder the session ran in with every character that is not an ASCII letter or digit turned
 * into `-` (`Dg()`), with no lower-casing. Over 200 characters, it is the first 200 of that, `-`, and
 * `Math.abs(h).toString(36)` where `h = 33 * h ^ code` starts at 5381 (int32 arithmetic, as JavaScript does it).
 * The CLI's working folder is `realpathSync(...).normalize("NFC")`, so the slug is taken from the NFC form: a
 * decomposed accent is one character (one `-`) there and would be two on a raw string. A session's id is its file
 * name: `[A-Za-z0-9][A-Za-z0-9._-]*` without `..` (the CLI's listing skips any other `.jsonl` in the project
 * folder).
 *
 * A transcript is Claude Code's JSONL: `type` user/assistant/system/attachment/summary/custom-title/ai-title/…,
 * `uuid`, `parentUuid`, `sessionId`, `cwd`, `timestamp`, `version`, `userType`, `isSidechain`, and `message`
 * (`content` blocks `text`, `tool_use` with `id`, `name`, `input`, `tool_result` with `tool_use_id`, `is_error`).
 * Results of edits carry `toolUseResult` as Claude Code writes it (`type` create/update, `structuredPatch`,
 * `content` for a new file). Title records are `custom-title` (`customTitle`), `ai-title` (`aiTitle`) and
 * `summary` (`summary`), as in Claude Code; the other metadata records (`last-prompt`, `tag`,
 * `workspace-directories`, `runtime-config`, `mode`, `content-replacement`, `file-history-snapshot`,
 * `token-stats`, `active-leaf`, `relocated`, `worktree-state`) carry `sessionId` and no `uuid`, and a resumed,
 * forked or relocated transcript can open with them. One record may be up to 8 MB, and a torn line (a crash
 * mid-write) or a record kind the CLI's reader does not know is skipped there, not fatal to the session.
 * Sub-agents' files hold the same records with `isSidechain: true` and an `agentId`, under the session's own
 * folder.
 *
 * Tools (the bundle's tool-name constants, the same list as Qoder CLI 1.2.3): `Read`, `Write`, `Edit`,
 * `NotebookEdit`, `Glob`, `Grep`, `Bash`, `PowerShell` (the shell tool on Windows, `{ command }` like Bash; its
 * result text ends in `Exit code N` when it failed), `WebFetch`, `WebSearch`, `ImageSearch`, `ImageGen`,
 * `ImageUnderstand`, `VideoGen`, `TodoWrite`, `Skill`, `AskUserQuestion`, `ExitPlanMode`, `EnterPlanMode`, `Agent` /
 * `Task`, `SendMessage`, `Monitor`, `TaskStop`, `BashInput` / `BashOutput` / `BashResize`, `Sleep`, `Workflow`,
 * `TaskCreate` / `TaskGet` / `TaskUpdate` / `TaskList`, `CronCreate` / `CronDelete` / `CronList`,
 * `ScheduleWakeup`, and MCP tools `mcp__<server>__<tool>`. `MultiEdit` is not in this version's tool list; a
 * transcript holding it is still read the Claude Code way.
 *
 * MCP: user servers live in `<config>/settings.json` under `mcpServers` (`Tt.getGlobalSettingsPath()`; entry
 * `{ command, args, env?, cwd?, url?, http_url?, headers?, tcp?, timeout?, trust?, description?, include_tools?,
 * exclude_tools? }`; a `type` is only for `sse`/`http`), a project's `.qoder/settings.json` and `.mcp.json` add
 * more (approved before use: `mcp.enabledProjectMcpServers` or `mcp.enableAllProjectMcpServers`),
 * `.qoder/settings.local.json` holds local servers, `--mcp-config` / `$QODERCN_MCP_CONFIG` takes a file, and
 * plugins carry `.mcp.json`. `${VAR}` / `${VAR:-default}` is expanded in a server's command, env and remote
 * URL/headers (`expandMcpEnvVars`). The CLI reads no MCP Apps (`ui://`) views in 1.2.3, so the tools answer in
 * text.
 *
 * Only structure is read: paths, line counts, command lines for the risk rules, a command's output for its test
 * summary. Parsing is pure ({@link ClaudeTranscript}); the disk is touched only by {@link findQodercnSessions},
 * {@link isQodercnSession}, {@link newestQodercnFolders} and {@link loadQodercnSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadClaudeSession, stripBom, type ParsedSession, type SessionFile, type TranscriptMeta } from "./session-recap.ts";

type Env = Record<string, string | undefined>;

const platformPath = (platform: NodeJS.Platform): typeof path.posix => (platform === "win32" ? path.win32 : path.posix);
const homeOf = (env: Env, platform: NodeJS.Platform): string => (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();

/** Folder names Qoder CLI CN refuses for its config folder (`Sle`/`lma` in the bundle). */
const PROTECTED_DIR_NAMES = new Set([".git", ".svn", ".hg", ".vscode", ".idea", ".husky", ".github", "node_modules", "bower_components"]);
const ALLOWED_DIR_NAME = /^[\p{L}\p{N}\p{M}._ -]+$/u;
const RESERVED_DIR_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

/** Whether `$QODERCN_CONFIG_DIR_NAME` is a name Qoder CLI CN accepts (`dma()`): 1 to 64 code points, see the file header. */
function validConfigDirName(name: string): boolean {
  const length = Array.from(name).length;
  if (length < 1 || length > 64) return false;
  if (name.startsWith(" ") || name.endsWith(" ") || name.endsWith(".") || name === "." || name === "..") return false;
  if (!ALLOWED_DIR_NAME.test(name) || RESERVED_DIR_NAME.test(name)) return false;
  return !PROTECTED_DIR_NAMES.has(name.toLowerCase());
}

/** The folder name under the home (or `$QODERCN_CLI_HOME`): `$QODERCN_CONFIG_DIR_NAME` when valid, else `.qoder-cn`. */
export function qodercnConfigDirName(env: Env = process.env): string {
  const raw = env.QODERCN_CONFIG_DIR_NAME;
  if (raw === undefined || raw === "") return ".qoder-cn";
  const name = raw.normalize("NFC");
  return validConfigDirName(name) ? name : ".qoder-cn";
}

/**
 * Qoder CLI CN's configuration root: `$VIBE_ATLAS_QODERCN_DIR` (ours, for tests and unusual installs; also taken
 * from this process's environment when `env` does not name it), else `$QODERCN_CONFIG_DIR` when non-empty
 * (resolved), else `$QODERCN_CLI_HOME` (when non-empty) or the home folder, joined with
 * {@link qodercnConfigDirName}.
 */
export function qodercnHomeDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, home = homeOf(env, platform)): string {
  const ours = env.VIBE_ATLAS_QODERCN_DIR || process.env.VIBE_ATLAS_QODERCN_DIR;
  if (ours) return path.resolve(ours).normalize("NFC");
  const p = platformPath(platform);
  const full = env.QODERCN_CONFIG_DIR;
  if (full) return p.resolve(full).normalize("NFC");
  const base = env.QODERCN_CLI_HOME || home;
  return p.join(base, qodercnConfigDirName(env)).normalize("NFC");
}

const SLUG_MAX = 200;

/**
 * Qoder CLI CN's project folder name (`Dg()`): the folder's path with every character that is not an ASCII
 * letter or digit turned into `-`; over 200 characters, the first 200, `-`, and the base-36 of the absolute
 * int32 `h = 33 * h ^ code` from 5381.
 */
export function qodercnProjectSlug(dir: string): string {
  const nfc = dir.normalize("NFC");
  const flat = nfc.replace(/[^A-Za-z0-9]/g, "-");
  if (flat.length <= SLUG_MAX) return flat;
  let h = 5381;
  for (let i = 0; i < nfc.length; i++) h = (33 * h) ^ nfc.charCodeAt(i);
  return `${flat.slice(0, SLUG_MAX)}-${Math.abs(h).toString(36)}`;
}

/** The folder Qoder CLI CN keeps a project's sessions in: `<home>/projects/<slug>`. */
export function qodercnProjectDir(home: string, dir: string): string {
  return path.join(home, "projects", qodercnProjectSlug(dir));
}

/**
 * Qoder CLI CN's record kinds (`vJc` in the bundle, the same as Qoder CLI 1.2.3): message records (`user`,
 * `assistant`, `system`, `attachment`) carry a `uuid`; metadata records (`summary`, `custom-title`, `ai-title`,
 * `last-prompt`, `tag`, `workspace-directories`, `runtime-config`, `mode`, `content-replacement`,
 * `file-history-snapshot`, `token-stats`, `active-leaf`, `relocated`, `worktree-state`) carry no `uuid` and are
 * keyed by `sessionId` (`summary` by `leafUuid`, `file-history-snapshot` by `messageId`).
 */
const MESSAGE_RECORD_TYPES = new Set(["user", "assistant", "system", "attachment"]);
const METADATA_RECORD_TYPES = new Set(["summary", "custom-title", "ai-title", "last-prompt", "tag", "workspace-directories", "runtime-config", "mode", "content-replacement", "file-history-snapshot", "token-stats", "active-leaf", "relocated", "worktree-state"]);

/** What a parsed line is: a message record, a metadata record, or neither (`null`). */
function recordKind(r: Record<string, unknown>): "message" | "meta" | null {
  const type = typeof r.type === "string" ? r.type : undefined;
  if (type === undefined) return null;
  if (MESSAGE_RECORD_TYPES.has(type)) return typeof r.uuid === "string" && (typeof r.sessionId === "string" || "parentUuid" in r || typeof r.timestamp === "string") ? "message" : null;
  if (!METADATA_RECORD_TYPES.has(type)) return null;
  if (type === "summary") return typeof r.leafUuid === "string" && typeof r.summary === "string" ? "meta" : null;
  if (type === "file-history-snapshot") return typeof r.messageId === "string" || typeof r.sessionId === "string" ? "meta" : null;
  return typeof r.sessionId === "string" ? "meta" : null;
}

/** Bytes read while looking for a session's first message record: Qoder CLI CN's largest line is 8 MB. */
const HEAD_BYTES = 16 * 1024 * 1024;
const HEAD_LINES = 2000;

/**
 * Whether a file is a Qoder CLI CN transcript: its first lines hold a message record (a `user`, `assistant`,
 * `system` or `attachment` record with a `uuid`), possibly after cached metadata records (Qoder CLI CN writes
 * `last-prompt`, `custom-title`, `ai-title`, `tag`, `workspace-directories`, `runtime-config` and `active-leaf` at
 * the front of a resumed, forked or relocated transcript) and torn lines (a crash mid-write; its reader skips
 * them). A file with no message record (an empty file, metadata only, or other JSON) is no session.
 */
async function looksLikeTranscript(file: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const chunk = Buffer.alloc(1024 * 1024);
    let carry: Buffer = Buffer.alloc(0);
    let total = 0;
    let lines = 0;
    const check = (raw: string): "message" | "skip" | "foreign" => {
      if (raw.trim() === "") return "skip";
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return "skip";
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "skip";
      const r = parsed as Record<string, unknown>;
      const type = typeof r.type === "string" ? r.type : undefined;
      // A record with no `type` key at all is not Qoder CLI CN's (another tool's JSONL); a record kind the CLI's
      // reader does not know is skipped there too, so a transcript from a newer CLI still reads.
      if (!("type" in r)) return "foreign";
      if (type === undefined || (!MESSAGE_RECORD_TYPES.has(type) && !METADATA_RECORD_TYPES.has(type))) return "skip";
      return recordKind(r) === "message" ? "message" : "skip";
    };
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) {
        if (carry.length > 0) return check(stripBom(carry.toString("utf8"))) === "message";
        return false;
      }
      total += bytesRead;
      let data: Buffer = carry.length > 0 ? Buffer.concat([carry, chunk.subarray(0, bytesRead)]) : chunk.subarray(0, bytesRead);
      for (let nl = data.indexOf(10); nl !== -1; nl = data.indexOf(10)) {
        const line = (lines === 0 ? stripBom(data.subarray(0, nl).toString("utf8")) : data.subarray(0, nl).toString("utf8"));
        data = data.subarray(nl + 1);
        if (++lines > HEAD_LINES) return false;
        const kind = check(line);
        if (kind === "message") return true;
        if (kind === "foreign") return false;
      }
      carry = Buffer.from(data);
      if (total > HEAD_BYTES) return false;
    }
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** Whether a session file's name (without `.jsonl`) is one Qoder CLI CN's listing takes (`CEe()` in the bundle). */
function validSessionId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && !id.includes("..");
}

/** A project's session files in its folder, newest first (the CLI's own listing order: mtime); empty, foreign or oddly named files are skipped. */
async function listProject(folder: string): Promise<{ id: string; file: string; modified: number }[]> {
  const out: { id: string; file: string; modified: number }[] = [];
  for (const entry of await fs.readdir(folder).catch(() => [] as string[])) {
    if (!entry.endsWith(".jsonl")) continue;
    const id = entry.slice(0, -".jsonl".length);
    if (!validSessionId(id)) continue;
    const file = path.join(folder, entry);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile() || stat.size === 0) continue;
    if (!(await looksLikeTranscript(file))) continue;
    out.push({ id, file, modified: stat.mtimeMs });
  }
  return out.sort((a, b) => b.modified - a.modified || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/** The Qoder CLI CN sessions recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findQodercnSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const home = qodercnHomeDir(env);
  const found = new Map<string, SessionFile>();
  // The CLI's working folder is NFC: a decomposed spelling of the same folder is the same project.
  for (const dir of new Set(dirs.map((d) => path.resolve(d).normalize("NFC")))) {
    const folder = qodercnProjectDir(home, dir);
    for (const s of await listProject(folder)) {
      if (!found.has(s.file)) found.set(s.file, { id: s.id, file: s.file, modified: s.modified, agent: "qodercn", cwd: dir });
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/**
 * Whether a file is a Qoder CLI CN transcript: a transcript with a message record (see {@link looksLikeTranscript}),
 * named like a session, in `<home>/projects/<slug>/` (one level below `projects`). Qoder CLI CN's records are
 * Claude Code's, so the folder is the only tell; a Qoder CLI CN transcript copied elsewhere reads as Claude
 * Code's (the same parser). A file under the folder that is not such a transcript (an empty file, metadata only,
 * other JSON) is not one. Paths are compared NFC-normalized, as the CLI compares them.
 */
export async function isQodercnSession(file: string, env: Env = process.env): Promise<boolean> {
  const home = qodercnHomeDir(env);
  const given = path.resolve(file);
  const resolved = given.normalize("NFC");
  const projects = path.resolve(home, "projects").normalize("NFC");
  const rel = path.relative(projects, resolved);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return false;
  const parts = rel.split(path.sep);
  if (parts.length !== 2 || parts[0] === "" || !parts[1]!.endsWith(".jsonl") || !validSessionId(parts[1]!.slice(0, -".jsonl".length))) return false;
  return looksLikeTranscript(given);
}

/** The folder a transcript ran in: the first `"cwd"` in its first 256 KB. */
async function transcriptCwd(file: string): Promise<string | undefined> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(256 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(stripBom(buffer.toString("utf8", 0, bytesRead)));
    return m ? (JSON.parse(`"${m[1]}"`) as string) : undefined;
  } catch {
    return undefined;
  } finally {
    await handle?.close();
  }
}

/** How many of a project folder's newest transcripts are read to learn the folder it ran in. */
const CWD_CANDIDATES = 8;

/** The folders of the newest Qoder CLI CN sessions on this machine (each transcript's own `cwd`), newest first. */
export async function newestQodercnFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const projects = path.join(qodercnHomeDir(env), "projects");
  const newest: { dir: string; modified: number }[] = [];
  for (const slug of await fs.readdir(projects).catch(() => [] as string[])) {
    // The newest transcript names the folder it ran in; when it has no readable `cwd` the next
    // newest is tried, so one bad file cannot hide the folder from the machine-wide tools.
    for (const candidate of (await listProject(path.join(projects, slug))).slice(0, CWD_CANDIDATES)) {
      const dir = await transcriptCwd(candidate.file);
      if (dir) {
        newest.push({ dir, modified: candidate.modified });
        break;
      }
    }
  }
  return newest.sort((a, b) => b.modified - a.modified).slice(0, Math.max(max, 1));
}

/**
 * Reads a Qoder CLI CN session: its JSONL transcript and its sub-agents' (`<session-id>/subagents/*.jsonl`), with
 * Claude Code's parser (`ClaudeTranscript`). `PowerShell` is counted as a shell command by the shared parser
 * (`RUN_TOOLS` in session-recap.ts). `--session` takes the transcript `.jsonl`.
 */
export async function loadQodercnSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, light = false): Promise<ParsedSession> {
  const parsed = await loadClaudeSession(session, fallbackCwd, { ...(light ? { light: true } : {}), ...(meta ? { meta } : {}) });
  parsed.agent = "qodercn";
  return parsed;
}
