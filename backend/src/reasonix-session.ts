/**
 * DeepSeek Reasonix sessions for `recap`: what a Reasonix session touched, read from its session file.
 *
 * Reasonix (github.com/esengine/DeepSeek-Reasonix, tag `studio-v2.61.0` = `v2.61.0`, commit
 * cd20bb50be3b1eac5fad0648373a158c35767ae4, 2026-11-12, MIT; archived, no longer maintained) is a Go coding agent
 * (module `reasonix`, `cmd/reasonix`, `cmd/reasonix-studio-host`). Read from source on 2026-12-23: it was not
 * installed or run; the fixtures in the tests are hand-written from those sources.
 *
 * Where (internal/contract/config/storage_roots.go, paths.go, storage_config.go; docs/CONFIG_PATHS.md):
 *
 * - home: `$REASONIX_HOME`, else `~/.reasonix` (Windows: `%APPDATA%\reasonix`, else
 *   `<home>\AppData\Roaming\reasonix`).
 * - state root: `$REASONIX_STATE_HOME`, else `[storage] state = "..."` in `<home>/config.toml`, else the home.
 *   Sessions, archive and projects live under it.
 * - per-workspace folder: `<state>/projects/<slug>/sessions/` (`ProjectSessionDir`, paths.go:463-478). `<slug>` is
 *   the absolute workspace folder with `/`, `\` and `:` turned into `-`, lower-cased on Windows, capped at 255
 *   bytes (a `-<16 hex fnv64a>` suffix when longer; `WorkspaceSlug`, paths.go:486-512). The workspace root is the
 *   explicit folder, else the nearest git root from cwd, else cwd (resolveWorkspaceRoot, assembly/boot/boot.go:213).
 * - global folder: `<state>/sessions/` (`Roots.SessionDir`, paths.go:433-443), for sessions without a workspace.
 * - `<home>/desktop-projects.json` lists the desktop's projects: `{ "projects": [ { "root": "<abs path>" } ] }`.
 * - a transcript is `<UTC YYYYMMDD-HHMMSS.nnnnnnnnn>-<safe model>.jsonl` (`NewSessionPath`, session_path.go:13-21;
 *   `/ \ : < > " | ? *` in the model become `-`). The id is the file stem without `.jsonl`.
 * - sidecars beside it (store/session.go): `<name>.jsonl.meta` (branch metadata, JSON), `<stem>.events.jsonl` (the
 *   native event log), `<stem>.event-index.json`, `<stem>.display-index.json`, `<stem>.wire.jsonl`,
 *   `<stem>.execution.jsonl`, `<stem>.adjudication.jsonl`, `<stem>.conflicts.jsonl`, `<stem>.guardian.jsonl`,
 *   `<stem>.turns.jsonl`, `<stem>.goal-state.json`, `<stem>.recovery.json`, `<stem>.context.json`, `.outputs/`,
 *   `.blobs/`, `.jobs/`, `.inbox/`, `.ckpt`, `.cleanup-pending.json`, `.jsonl.lock`, `.jsonl.lease.*`. Names ending
 *   in the `.jsonl` sidecar suffixes are not transcripts (`IsSessionTranscriptName`, store/session.go:31-54);
 *   `subagent-*.jsonl` are sub-agent transcripts and not listed (`store/session.go:56-63`).
 *
 * The transcript (provider.Message, internal/contract/provider/provider.go:40-190, local_metadata.go:9-29):
 *
 * - the checkpoint `<name>.jsonl` is one `provider.Message` JSON per line, no header (writeSessionMessages,
 *   save.go:458-490; loadSessionMessagesFromJSONL, load_context.go:69-88). `role` is `system`, `user`, `assistant`
 *   or `tool`; `content` is the text, `raw_content` its full original when bounded; `createdAt` (unix ms) is on
 *   user and assistant messages; `local_only` marks host display records that never went to a model;
 *   `host_authored` marks a user message the host composed rather than the person; `edited`/`original` are inline
 *   edits; `modelRef` names the model; `images` data URLs; `interrupted_turn` marks a turn that stopped early.
 * - an assistant message carries `tool_calls`: `[{ id, name, arguments (a JSON string), diff?, added?, removed?,
 *   resolved_name?, capability_id?, resolved_read_only? }]` (flat: no `function` wrapper, unlike every
 *   OpenAI-style agent here).
 * - a tool message answers one call by `tool_call_id` and carries `name`, `content` (bounded first-visible
 *   output), optional `raw_content`, `tool_execution` (`{ kind, shell, shellVersion, platform, supportsAndAnd,
 *   state: running|completed|failed|timed_out|cancelled|background_started|not_run, failurePhase, exitCode?,
 *   outputTail?, mutationRisk?, verification?, durationMs?, jobId? }`; tool/shell_execution.go:16-58) and
 *   `tool_failure` (`{ refusalCode?, blocked? }`, present whenever the call failed or was refused; run_loop.go:536).
 * - the native event log `<stem>.events.jsonl` (session_events.go:22-55, 124-163, 245-370, 419-440;
 *   session_event_probe.go) holds records `{ schema_version, type: "replace" | "append", revision?, base_revision?,
 *   message_index?, messages: [Message...], content_digest?, writer_id?, reason?, created_at, image_blobs? }`.
 *   `replace` resets the messages, `append` requires `message_index == message count` and appends; replay stops at
 *   the first undecodable or mis-chained record (a torn tail keeps its prefix). Native schema versions are 1, 3
 *   (image blobs), 4 and 5 (composition). When the first record is a native replace/append and replay yields a
 *   record, the event log is the transcript; otherwise the checkpoint is (a foreign `.events.jsonl` is ignored).
 * - the 1.x DAG event log (`schema_version: 2`, session_dag_read.go) is read-only for 2.x: entries `message`
 *   (`id`, `parent`, `msgs` = [message], `head`, `at`), `patch`/`system`/`redact` (overlays), `fork`, `rewind`,
 *   `select`, `retire`, plus ignored markers (`log`, `writer`, `rename`, `turn_begin`, `turn_end`, `compaction`,
 *   `checkpoint`). 2.x opens the selected head (last `select` while alive, else the most recently active live head,
 *   larger offset on ties, else `main`): the parent chain from the root, patches then redactions, the head's system
 *   message first. 1.x `sessions-v4/<id>/` (zstd frames, imported to `v4-<id>.jsonl` only when 2.x opens one) and
 *   v0.x typed `.events.jsonl` logs (migrated once) are not read here.
 *
 * The sidecar `<name>.jsonl.meta` (BranchMeta, sessionstore/branch.go:23-106) carries the title: `custom_title`
 * (user rename), else `topic_title`, else `preview` (first prompt); `model`, `turns`, `preview`, `workspace_root`,
 * `created_at`, `updated_at`; `superseded: true` marks a rewind version kept beside its parent (not listed);
 * `recovered`, `recovery_reason`, `recovery_digest` mark a recovery copy. Listing is newest first by
 * `updated_at` when set, else the newer mtime of the `.jsonl` and `.events.jsonl` (session_order.go:19-124).
 *
 * Tools (internal/tools/builtin, registered per name): edits `edit_file { path, old_string, new_string }`,
 * `multi_edit { path, edits: [{ old_string, new_string }] }`, `write_file { path, content }`,
 * `move_file { source_path, destination_path }`, `delete_range { path, start_anchor, end_anchor }`,
 * `delete_symbol { path, name }`, `notebook_edit { path, new_source }`; reads `read_file { path }`, `read_video`;
 * searches `grep { pattern, path? }`, `glob { pattern }`, `ls { path? }`, `code_index`; the shell `bash
 * { command, run_in_background?, timeout_seconds? }` with its exit code in `tool_execution.exitCode` and its end
 * state in `tool_execution.state`; background follow-ups `bash_output`, `wait`, `kill_shell`; the rest
 * (`web_fetch`, `browser_*`, `computer_*`, `todo_write`, `update_goal`, `render_chart`, `present_files`, ...,
 * MCP `mcp__<server>__<tool>`) are counted only.
 *
 * Parsing is pure ({@link ReasonixSession}); the disk is touched only by {@link findReasonixSessions},
 * {@link isReasonixSession}, {@link newestReasonixFolders} and {@link loadReasonixSession}.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { testSignals } from "./session-checks.ts";
import { forEachLine, runResult, stripBom, textDiffCounts, validTime, type ParsedSession, type SessionFile, type Touch, type TranscriptMeta } from "./session-recap.ts";
import { scanToml, tomlString, type TomlStatement } from "./setup-write.ts";

/** Why a command's outcome is unknown when Reasonix cancelled it before it finished. */
export const REASONIX_CANCELLED = "Reasonix cancelled the command before it finished";
/** Why a command's outcome is unknown when the session file has the call but no result. */
export const REASONIX_NO_RESULT = "Reasonix's session file has the call but no result (the session ended while it ran)";
/** Why the touches carry no times (the session file's messages have no `createdAt`). */
export const REASONIX_UNTIMED = "Reasonix's session file has no message times.";

type Env = Record<string, string | undefined>;

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const finite = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
/** A timestamp string; Go's zero `time.Time` (`0001-01-01T00:00:00Z`) is unset (`IsZero`), never an activity time. */
const ms = (value: unknown): number | undefined => {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const t = Date.parse(value);
  return Number.isFinite(t) && t > 0 ? t : undefined;
};
const homeOf = (env: Env, platform: NodeJS.Platform): string => (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || os.homedir();
const platformPath = (platform: NodeJS.Platform): typeof path.posix => (platform === "win32" ? path.win32 : path.posix);

/** `expandDirValue` (config/paths.go:157-178): `${VAR}` / `${VAR:-default}`, `~`, `~/...`, then resolved from `cwd`. */
function expandDirValue(p: typeof path.posix, value: string, env: Env, home: string, cwd: string): string {
  let out = value.trim();
  if (out === "") return "";
  out = out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_m, name: string, def: string | undefined) => {
    const v = env[name];
    if (v !== undefined && v !== "") return v;
    return def ?? "";
  });
  if (out === "~") out = home;
  else if (out.startsWith("~/") || out.startsWith("~\\")) out = p.join(home, out.slice(2));
  return p.isAbsolute(out) ? p.resolve(out) : p.resolve(cwd, out);
}

/** Reasonix's home (`Roots.defaultHomeDir`, storage_roots.go:252-273): `$REASONIX_HOME`, else `~/.reasonix` (Windows `%APPDATA%\reasonix`). */
export function reasonixHomeDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): string {
  const p = platformPath(platform);
  const home = homeOf(env, platform);
  const given = str(env.REASONIX_HOME);
  if (given) return expandDirValue(p, given, env, home, cwd);
  if (platform === "win32") {
    const appdata = str(env.APPDATA);
    return appdata ? p.join(appdata, "reasonix") : p.join(home, "AppData", "Roaming", "reasonix");
  }
  return p.join(home, ".reasonix");
}

/**
 * The `[storage]` table's `state` value from `<home>/config.toml`, when set (storage_config.go:66-110; paths.go:157-178).
 * Reasonix decodes the whole file into `struct{ Storage map[string]string }` with BurntSushi TOML and answers an empty
 * set on any error — malformed TOML, `[[storage]]`, a nested table, a non-string value — so the same scanner the
 * setup writer uses decides it here: what Reasonix cannot decode, this does not honour either.
 */
async function storageStateDir(configFile: string): Promise<string | undefined> {
  let text: string;
  try {
    text = await fs.readFile(configFile, "utf8");
  } catch {
    return undefined;
  }
  let statements: TomlStatement[];
  try {
    statements = scanToml(text);
  } catch {
    return undefined;
  }
  let state: string | undefined;
  for (const st of statements) {
    if (st.path[0] !== "storage") continue;
    if (st.kind === "table" && st.path.length === 1) continue; // the [storage] header itself
    if (st.kind !== "kv" || st.path.length !== 2 || st.value === undefined) return undefined;
    const value = tomlString(st.value.trim());
    if (value === undefined) return undefined;
    if (st.path[1] === "state") state = value;
  }
  return state;
}

/**
 * Reasonix's state root: `$VIBE_ATLAS_REASONIX_DIR` (ours, for tests and unusual installs), else `$REASONIX_STATE_HOME`,
 * else `[storage] state` in `<home>/config.toml`, else the home (`Roots.Dir(RootState)`, storage_roots.go:91-110).
 */
export async function reasonixStateDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, cwd = process.cwd()): Promise<string> {
  const ours = env.VIBE_ATLAS_REASONIX_DIR || process.env.VIBE_ATLAS_REASONIX_DIR;
  if (ours) return ours;
  const p = platformPath(platform);
  const home = homeOf(env, platform);
  const homeDir = reasonixHomeDir(env, platform, cwd);
  const given = str(env.REASONIX_STATE_HOME);
  if (given) return expandDirValue(p, given, env, home, cwd);
  const configured = await storageStateDir(p.join(homeDir, "config.toml"));
  if (configured) return expandDirValue(p, configured, env, home, cwd);
  return homeDir;
}

/** 64-bit FNV-1a of the UTF-8 bytes, 8 bytes, as Reasonix's `boundFilenameComponent` prints it. */
function fnv64a(text: string): Uint8Array {
  let h = 14695981039346656037n;
  const mask = 0xffffffffffffffffn;
  for (const byte of Buffer.from(text, "utf8")) {
    h ^= BigInt(byte);
    h = (h * 1099511628211n) & mask;
  }
  const out = new Uint8Array(8);
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(h & 0xffn);
    h >>= 8n;
  }
  return out;
}

/** `WorkspaceSlug` (paths.go:486-512): separators and `:` to `-`, lower-case on Windows, 255-byte cap with a `-<16 hex fnv64a>` suffix. */
export function reasonixWorkspaceSlug(absPath: string, platform: NodeJS.Platform = process.platform): string {
  const raw = platform === "win32" ? absPath.toLowerCase() : absPath;
  const slug = raw.replace(/[/\\:]/g, "-");
  const bytes = Buffer.from(slug, "utf8");
  if (bytes.length <= 255) return slug;
  // boundFilenameComponent (paths.go:486-512): s[:238], then back off to a rune boundary (a continuation byte at the
  // cut means the rune that owns it started earlier and extends past it), then -<16 hex fnv64a>.
  let cut = 255 - 17;
  while (cut > 0 && (bytes[cut]! & 0xc0) === 0x80) cut--;
  const text = bytes.subarray(0, cut).toString("utf8");
  const hex = Buffer.from(fnv64a(slug)).toString("hex");
  return `${text}-${hex}`;
}

/** `<state>/projects/<slugOf workspace>/sessions` for a workspace folder. */
export function reasonixProjectSessionDir(stateDir: string, workspaceRoot: string, platform: NodeJS.Platform = process.platform): string {
  const p = platformPath(platform);
  return p.join(stateDir, "projects", reasonixWorkspaceSlug(p.resolve(workspaceRoot), platform), "sessions");
}

/** `<state>/sessions` (the global folder). */
export function reasonixGlobalSessionDir(stateDir: string, platform: NodeJS.Platform = process.platform): string {
  return platformPath(platform).join(stateDir, "sessions");
}

const JSONL_SIDECAR_SUFFIXES = [".events.jsonl", ".conflicts.jsonl", ".guardian.jsonl", ".wire.jsonl", ".adjudication.jsonl", ".execution.jsonl", ".turns.jsonl"];

/** `IsSessionTranscriptName` (store/session.go:31-54) and not a flat `subagent-*` transcript. */
export function isReasonixTranscriptName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed.endsWith(".jsonl")) return false;
  if (trimmed.startsWith("subagent-")) return false;
  return !JSONL_SIDECAR_SUFFIXES.some((suffix) => trimmed.endsWith(suffix));
}

const stemOf = (file: string): string => file.replace(/\.jsonl$/, "");
const metaPathOf = (file: string): string => `${file}.meta`;
const eventLogOf = (file: string): string => `${stemOf(file)}.events.jsonl`;
const cleanupPendingOf = (file: string): string => `${stemOf(file)}.cleanup-pending.json`;

/** `IsCleanupPending` (save.go:1514-1522) / `IsVisibleSession`: a session logically removed, hidden until its files go. */
async function isCleanupPending(file: string): Promise<boolean> {
  return (await fs.stat(cleanupPendingOf(file)).catch(() => null)) !== null;
}

async function readMeta(file: string): Promise<Record<string, unknown> | undefined> {
  try {
    const data: unknown = JSON.parse(stripBom(await fs.readFile(metaPathOf(file), "utf8")));
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Last activity: `meta.updated_at` when set, else the newer mtime of the `.jsonl` and its `.events.jsonl` (session_order.go, session_content.go:131). */
export async function reasonixActivity(file: string, meta?: Record<string, unknown>): Promise<number> {
  const updated = ms(meta?.updated_at);
  if (updated !== undefined) return updated;
  let best = (await fs.stat(file).catch(() => null))?.mtimeMs ?? 0;
  const log = await fs.stat(eventLogOf(file)).catch(() => null);
  if (log?.isFile() && log.mtimeMs > best) best = log.mtimeMs;
  return best;
}

/** The Reasonix sessions recorded for `dirs` (the folder as given and its real path), newest first. */
export async function findReasonixSessions(dirs: readonly string[], env: Env = process.env): Promise<SessionFile[]> {
  const stateDir = await reasonixStateDir(env);
  const wanted = [...new Set(dirs.map((d) => path.resolve(d)))];
  const found = new Map<string, SessionFile>();
  const seenDirs = new Set<string>();
  for (const dir of wanted) {
    const folder = reasonixProjectSessionDir(stateDir, dir);
    const key = process.platform === "win32" ? folder.toLowerCase() : folder;
    if (seenDirs.has(key)) continue;
    seenDirs.add(key);
    for (const name of await fs.readdir(folder).catch(() => [] as string[])) {
      if (!isReasonixTranscriptName(name)) continue;
      const file = path.join(folder, name);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) continue;
      const meta = await readMeta(file);
      if (meta?.superseded === true) continue;
      if (await isCleanupPending(file)) continue;
      const modified = await reasonixActivity(file, meta);
      if (!found.has(file)) found.set(file, { id: name.slice(0, -".jsonl".length), file, modified, agent: "reasonix", cwd: dir });
    }
  }
  // Newest first, ties by path ascending (session_order.go:60-65).
  return [...found.values()].sort((a, b) => b.modified - a.modified || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/**
 * Whether a file is a Reasonix transcript: a `provider.Message` line (a `role` of system/user/assistant/tool, no
 * Claude Code `type`) and a Reasonix marker — one of its own keys (`createdAt`, `tool_execution`, `raw_content`,
 * `host_authored`, `local_only`, `interrupted_turn`, flat `tool_calls`), or its `.jsonl.meta` / `.events.jsonl`
 * sidecar, or a path inside Reasonix's sessions folders. Mistral Vibe's `messages.jsonl` (nested
 * `tool_calls[].function`, no `createdAt`, `meta.json` folders) is not matched.
 */
export async function isReasonixSession(file: string, env: Env = process.env): Promise<boolean> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const first = stripBom(buffer.toString("utf8", 0, bytesRead)).split("\n").find((l) => l.trim() !== "");
    if (first !== undefined) {
      let r: Record<string, unknown> | undefined;
      try {
        r = obj(JSON.parse(first));
      } catch {
        // A first line longer than the read prefix (a big system prompt) or not JSON: judge by the sidecars and folder.
      }
      if (r) {
        if (typeof r.role !== "string" || !["system", "user", "assistant", "tool"].includes(r.role)) return false;
        if (typeof r.type === "string") return false;
        const flatCalls = Array.isArray(r.tool_calls) && r.tool_calls.some((tc) => {
          const t = obj(tc);
          return !("function" in t) && typeof t.name === "string" && ("arguments" in t || "id" in t);
        });
        if (flatCalls) return true;
        const ownKeys = ["createdAt", "tool_execution", "raw_content", "provider_content", "host_authored", "local_only", "interrupted_turn", "reasoning_id", "reasoning_signature", "workDurationMs", "thoughtMs", "memoryCitations", "modelRef", "decision_receipt", "agent_composition", "tool_failure", "edited"];
        if (ownKeys.some((k) => k in r)) return true;
      }
    }
    const meta = await readMeta(file);
    if (meta && "created_at" in meta && "updated_at" in meta && "id" in meta) return true;
    const log = await fs.stat(eventLogOf(file)).catch(() => null);
    if (log?.isFile()) return true;
    // Inside Reasonix's own sessions folders: the folder names the agent even for a bare message.
    const stateDir = await reasonixStateDir(env);
    const resolved = path.resolve(file);
    for (const root of [path.join(stateDir, "sessions"), path.join(stateDir, "projects")]) {
      const rel = path.relative(path.resolve(root), resolved);
      if (rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel)) {
        const parts = rel.split(path.sep);
        if (root.endsWith(path.sep + "sessions") && parts.length === 1) return true;
        if (parts.length === 3 && parts[0] !== "" && parts[1] === "sessions") return true;
      }
    }
    return false;
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** The folders of the newest Reasonix sessions on this machine, newest first: desktop-projects.json roots and `workspace_root` in the sidecars. */
export async function newestReasonixFolders(env: Env = process.env, max = 6): Promise<{ dir: string; modified: number }[]> {
  const stateDir = await reasonixStateDir(env);
  const homeDir = reasonixHomeDir(env);
  const newest = new Map<string, { dir: string; modified: number }>();
  const consider = (dir: string, modified: number) => {
    if (!dir.trim()) return;
    const key = process.platform === "win32" ? dir.toLowerCase() : dir;
    const prev = newest.get(key);
    if (!prev || modified > prev.modified) newest.set(key, { dir, modified });
  };
  const scan = async (folder: string, fallback?: string) => {
    let best: { modified: number; root?: string } | undefined;
    for (const name of await fs.readdir(folder).catch(() => [] as string[])) {
      if (!isReasonixTranscriptName(name)) continue;
      const file = path.join(folder, name);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) continue;
      const meta = await readMeta(file);
      if (meta?.superseded === true) continue;
      if (await isCleanupPending(file)) continue;
      const modified = await reasonixActivity(file, meta);
      if (!best || modified > best.modified) best = { modified, root: str(meta?.workspace_root) };
    }
    if (!best) return;
    const root = best.root ?? fallback;
    if (root) consider(root, best.modified);
  };
  // Desktop-registered projects.
  let roots: string[] = [];
  try {
    const doc = obj(JSON.parse(stripBom(await fs.readFile(path.join(homeDir, "desktop-projects.json"), "utf8"))));
    roots = (Array.isArray(doc.projects) ? doc.projects : []).map((p) => str(obj(p).root)).filter((r): r is string => r !== undefined);
  } catch {
    roots = [];
  }
  for (const root of roots) await scan(reasonixProjectSessionDir(stateDir, root), root);
  // Projects the desktop does not list (CLI runs): the sidecar's workspace_root, when a session records one (a moved or
  // adopted session), names the folder; the slug cannot be turned back into a path safely.
  for (const slug of await fs.readdir(path.join(stateDir, "projects")).catch(() => [] as string[])) {
    await scan(path.join(stateDir, "projects", slug, "sessions"));
  }
  await scan(reasonixGlobalSessionDir(stateDir));
  return [...newest.values()].sort((a, b) => b.modified - a.modified).slice(0, Math.max(max, 1));
}

// ---------------------------------------------------------------------------------------------
// Parsing

function linesOf(text: string): string[] {
  if (text === "") return [];
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

function keep(text: string): string {
  return text.length <= 12_000 ? text : `${text.slice(0, 1_000)}\n...\n${text.slice(-11_000)}`;
}

function setSignals(touch: Touch, added: readonly string[], removed: readonly string[]): void {
  const signals = testSignals(added, removed);
  if (signals.skipsAdded || signals.skipsRemoved || signals.onlyAdded || signals.assertsAdded || signals.assertsRemoved) touch.signals = signals;
}

const EDIT = new Set(["edit_file", "multi_edit", "write_file", "move_file", "delete_range", "delete_symbol", "notebook_edit"]);
const READ = new Set(["read_file", "read_video"]);
const SEARCH = new Set(["grep", "glob", "ls", "code_index"]);
const RUN = new Set(["bash"]);

interface ToolResult {
  content: string;
  rawContent?: string;
  execution?: Record<string, unknown>;
  failure?: Record<string, unknown>;
}

interface Call {
  /** Empty until the tool result names it (an old session's unnamed call); such a call is skipped when none does. */
  name: string;
  args: Record<string, unknown>;
  at?: number;
  result?: ToolResult;
}

/** One `provider.Message` line's fields the recap uses. */
interface MessageLine {
  role: string;
  content?: string;
  raw_content?: string;
  tool_calls?: unknown[];
  tool_call_id?: string;
  name?: string;
  tool_execution?: Record<string, unknown>;
  tool_failure?: Record<string, unknown>;
  createdAt?: number;
  local_only?: boolean;
  host_authored?: boolean;
}

// ---------------------------------------------------------------------------------------------
// The person's words (sessionstore/preview.go, user_said_text.go, markers.go, steertext.go)

/**
 * Blocks the host prepends to a user turn as runtime context (`TransientUserBlockTags`, preview.go:19-43). Previews,
 * titles and the rewind picker strip them; `content` holds them while `raw_content` holds the person's text.
 */
const TRANSIENT_USER_BLOCK_TAGS = [
  "response-language",
  "reasoning-language",
  "turn-narration",
  "memory-update",
  "background-jobs",
  "active-goal",
  "autoresearch-runtime",
  "hook-context",
  "available-skills",
  "current-date",
  "session-scratch",
  "project-instructions",
  "project-rules",
  "scoped-rules",
  "capability-route",
  "interrupted-turn-recovery",
  "execution-policy",
  "workspace",
  "scheduled-run",
  "mcp-prompt-failure",
  "refused-calls",
] as const;

/** `ReTransientUserBlock` (preview.go:74-78): one leading transient block, its own closing tag, and the line break after it. */
const TRANSIENT_USER_BLOCK = new RegExp(
  `^\\s*<(?:${TRANSIENT_USER_BLOCK_TAGS.join("|")})(?:\\s+[^>]*)?>[\\s\\S]*?</(?:${TRANSIENT_USER_BLOCK_TAGS.join("|")})>\\s*\\n?`,
);

/** `DeliveryRuntimeMarker` (markers.go:36-42): the retired delivery block that trailed user turns. */
const DELIVERY_RUNTIME_MARKER = `<delivery-runtime>
This session is in delivery-first mode. Before any state-changing tool call,
establish concrete, verifiable acceptance criteria with todo_write. After the
change, inspect the result, run relevant verification, and sign off each step
with complete_step citing the successful verification command. The host enforces
these gates and will reject mutation or finalization when evidence is missing.
</delivery-runtime>`;

/** `SyntheticUserPrefixes` (preview.go:291-315): user-role turns the host injected, never the person. */
const SYNTHETIC_USER_PREFIXES = [
  "<reasoning-language>",
  "Plan approved — plan mode is off",
  "Host final-answer readiness check failed",
  "Host: this turn ended with work still outstanding",
  "This turn ended with work still outstanding",
  "You are already in the executor phase",
  "The previous assistant response was interrupted while a tool call",
  "The previous assistant response was interrupted during streaming",
  "The previous assistant response was interrupted before visible",
  "The previous assistant response finished without any visible answer",
  "<compaction-summary>",
  "Summary of the later conversation (compacted from here on):",
  "Summary of earlier conversation (compacted up to here):",
  "Continue pursuing the active goal",
  "The agent signaled goal completion and all tasks are marked done.",
  "Goal signaled complete but issues remain:",
  "No tool calls in recent turns.",
];

/** `MidTurnSteerPrefix` / `HostNoticePrefix` (steertext.go:9-18): guidance queued mid-turn, not a prompt. */
const MID_TURN_STEER_PREFIX =
  "[Mid-turn steer queued by the user. Do not treat this as a new task; use it only as additional guidance for the current task after completing the current step.]";
const HOST_NOTICE_PREFIX =
  "[Mid-turn notice from the host runtime; the user did not send this. Do not treat this as a new task or as a message to answer; use it only as additional guidance for the current task after completing the current step.]";

const MEMORY_COMPILER_OPEN = "<memory-compiler-execution>";
// A loop, not `replace(/[ \t\r\n]+$/, "")`: that retried from every position of a long blank run.
const trimRightSpace = (s: string): string => {
  let end = s.length;
  while (end > 0) {
    const c = s.charCodeAt(end - 1);
    if (c === 32 || c === 9 || c === 10 || c === 13) end--;
    else break;
  }
  return end === s.length ? s : s.slice(0, end);
};
const trimLeftSpace = (s: string): string => s.replace(/^[ \t\r\n]+/, "");

/** `memoryCompilerSourceEvent` (preview.go:200-215): the original prompt a legacy Memory v5 contract was compiled from. */
function memoryCompilerSourceEvent(body: string): string {
  try {
    const contract = obj(JSON.parse(body.trim()));
    const planner = obj(contract.planner_ir);
    const inner = str(planner.source_event)?.trim();
    if (inner) return inner;
    return str(contract.source_event)?.trim() ?? "";
  } catch {
    return "";
  }
}

/** `unwrapMemoryCompilerExecution` (preview.go:163-195): a contract becomes the prompt it came from; a dangling one is cut. */
function unwrapMemoryCompilerExecution(content: string): string {
  const block = /<memory-compiler-execution>\s*([\s\S]*?)\s*<\/memory-compiler-execution>/g;
  for (let depth = 0; depth < 24; depth++) {
    if (!content.includes(MEMORY_COMPILER_OPEN)) return content;
    const next = content.replace(block, (_m, body: string) => memoryCompilerSourceEvent(body));
    if (next === content) break;
    content = next;
  }
  const open = content.indexOf(MEMORY_COMPILER_OPEN);
  return open >= 0 ? trimRightSpace(content.slice(0, open)) : content;
}

/** `DropLeadingTransientBlocks` (preview.go:137-147). */
function dropLeadingTransientBlocks(s: string): string {
  for (;;) {
    const m = TRANSIENT_USER_BLOCK.exec(s);
    if (!m) return s;
    s = s.slice(m[0].length);
  }
}

/** `stripTrailingExecutionPolicy` (preview.go:154-167). */
function stripTrailingExecutionPolicy(s: string): string {
  const trimmed = trimRightSpace(s);
  if (!trimmed.endsWith("</execution-policy>")) return s;
  const index = trimmed.lastIndexOf("<execution-policy");
  return index >= 0 ? trimRightSpace(trimmed.slice(0, index)) : s;
}

/** `stripTrailingMemoryRecall` (preview.go:169-178). */
function stripTrailingMemoryRecall(s: string): string {
  const trimmed = trimRightSpace(s);
  if (!trimmed.endsWith("</memory-recall>")) return s;
  const index = trimmed.lastIndexOf("<memory-recall>");
  return index >= 0 ? trimRightSpace(trimmed.slice(0, index)) : s;
}

/** `StripTransientUserBlocks` (preview.go:121-128): the host's injected blocks out of a persisted user turn. */
export function stripTransientUserBlocks(content: string): string {
  let s = dropLeadingTransientBlocks(unwrapMemoryCompilerExecution(content));
  const trimmed = trimRightSpace(s);
  if (trimmed.endsWith(DELIVERY_RUNTIME_MARKER)) s = trimRightSpace(trimmed.slice(0, -DELIVERY_RUNTIME_MARKER.length));
  s = stripTrailingExecutionPolicy(s);
  s = stripTrailingMemoryRecall(s);
  return trimLeftSpace(s);
}

/** `HandoffTask` (markers.go:11-29): an executor handoff prompt reads as the task it carried. */
function handoffTask(s: string): string {
  const trimmed = s.trim();
  if (!trimmed.startsWith("# Reasonix executor handoff")) return s;
  const at = trimmed.indexOf("Original task:\n");
  if (at < 0) return s;
  let rest = trimmed.slice(at + "Original task:\n".length);
  const planner = rest.indexOf("\n\nPlanner output:");
  if (planner >= 0) rest = rest.slice(0, planner);
  return rest.trim() !== "" ? rest.trim() : s;
}

/** `userAuthoredText` (user_said_text.go:11-16). */
function userAuthoredText(content: string): string {
  return stripTransientUserBlocks(handoffTask(stripTransientUserBlocks(content))).trim();
}

/** `UserSaidText` (user_said_text.go:22-30): what a persisted user turn says, without the plan-mode marker. */
export function reasonixUserSaidText(content: string): string {
  const trimmed = userAuthoredText(content);
  if (!trimmed.startsWith("[Plan mode")) return trimmed;
  const close = trimmed.indexOf("]");
  return close >= 0 ? trimmed.slice(close + 1).trim() : trimmed;
}

/** `UserMessageText` (preview.go:253-258): `raw_content` (the person's text) when present, else `content`. */
export function reasonixUserMessageText(content: string, rawContent?: string): string {
  return reasonixUserSaidText(typeof rawContent === "string" && rawContent !== "" ? rawContent : content);
}

/** `IsSyntheticUserText` (preview.go:319-327). */
export function isSyntheticReasonixUserText(content: string): boolean {
  const trimmed = stripTransientUserBlocks(content).trim();
  return SYNTHETIC_USER_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/** `SteerText` (steertext.go:28-56): the user's text of a mid-turn steer, or undefined when it is not one. */
export function reasonixSteerText(content: string): string | undefined {
  let s = content;
  for (;;) {
    for (const prefix of [MID_TURN_STEER_PREFIX, HOST_NOTICE_PREFIX]) {
      if (!s.startsWith(prefix)) continue;
      let after = s.slice(prefix.length);
      if (after.startsWith("\n")) after = after.slice(1);
      const trailer = `\n\n${DELIVERY_RUNTIME_MARKER}`;
      if (after.endsWith(trailer)) after = after.slice(0, -trailer.length);
      return after;
    }
    const trimmed = trimLeftSpace(s);
    let next: string | undefined;
    for (const tag of TRANSIENT_USER_BLOCK_TAGS) {
      if (!(trimmed.startsWith(`<${tag}>`) || trimmed.startsWith(`<${tag} `))) continue;
      const close = `</${tag}>`;
      const at = trimmed.indexOf(close);
      if (at < 0) continue;
      next = trimLeftSpace(trimmed.slice(at + close.length));
      break;
    }
    if (next === undefined) return undefined;
    s = next;
  }
}

/** `IsUserAuthoredTurn` (preview.go:351-362): a turn the person wrote — not injected, not synthetic, not a steer. */
export function isReasonixUserAuthoredTurn(content: string): boolean {
  if (stripTransientUserBlocks(content).trim() === "") return false;
  if (isSyntheticReasonixUserText(content)) return false;
  return reasonixSteerText(content) === undefined;
}

/**
 * Reads a Reasonix transcript (a sequence of `provider.Message` records) line by line. Feed every line to
 * {@link line}, then call {@link finish}.
 */
export class ReasonixSession {
  readonly session: ParsedSession;
  private readonly calls: Call[] = [];
  private readonly pending = new Map<string, Call>();

  constructor(
    private readonly cwd: string,
    into?: ParsedSession,
    private readonly meta?: TranscriptMeta,
  ) {
    this.session = into ?? { id: "", agent: "reasonix", toolCalls: 0, subagents: 0, touches: [] };
    this.session.agent = "reasonix";
    this.session.cwd ??= cwd;
  }

  private span(at: number | undefined): void {
    if (at === undefined) return;
    this.session.start = this.session.start === undefined ? at : Math.min(this.session.start, at);
    this.session.end = this.session.end === undefined ? at : Math.max(this.session.end, at);
  }

  /** One message record; false when it is not a Reasonix message. */
  line(text: string): boolean {
    if (!text.trim()) return false;
    let record: unknown;
    try {
      record = JSON.parse(text);
    } catch {
      return false;
    }
    const r = obj(record) as unknown as MessageLine;
    if (typeof r.role !== "string") return false;
    if (r.role === "system") return true;
    // Host display records (interrupted partial streams, decision receipts) never ran and are never a prompt.
    if (r.local_only === true) return true;
    const at = validTime(finite(r.createdAt));
    this.span(at);
    if (r.role === "user") {
      if (r.host_authored === true) return true;
      // What the person typed: `raw_content` when the host kept it, with the transient blocks and legacy wrappers
      // stripped (`UserMessageText`). Synthetic turns, mid-turn steers and turns that were only injected context are
      // not prompts (`IsUserAuthoredTurn`).
      const words = reasonixUserMessageText(typeof r.content === "string" ? r.content : "", r.raw_content);
      if (words === "" || !isReasonixUserAuthoredTurn(words)) return true;
      if (at !== undefined && (this.session.firstPrompt === undefined || at < this.session.firstPrompt)) this.session.firstPrompt = at;
      if (this.meta?.wantPrompt && this.meta.prompt === undefined && !words.startsWith("/")) this.meta.prompt = words;
      return true;
    }
    if (r.role === "assistant") {
      const calls = Array.isArray(r.tool_calls) ? r.tool_calls : [];
      for (const raw of calls) {
        const tc = obj(raw);
        const id = str(tc.id);
        // Old sessions (#4727) can carry a tool call with an empty name; its tool result names it
        // (backfillToolCallNames, provider.go:484-517), so keep the call by id until the result arrives.
        const name = str(tc.name) ?? "";
        if (!name && !id) continue;
        let args: Record<string, unknown> = {};
        if (typeof tc.arguments === "string" && tc.arguments.trim() !== "") {
          try {
            args = obj(JSON.parse(tc.arguments));
          } catch {
            args = {};
          }
        } else if (tc.arguments && typeof tc.arguments === "object") args = obj(tc.arguments);
        const call: Call = { name, args, ...(at !== undefined ? { at } : {}) };
        this.calls.push(call);
        if (id) this.pending.set(id, call);
      }
      return true;
    }
    if (r.role === "tool") {
      const id = str(r.tool_call_id);
      const call = id ? this.pending.get(id) : undefined;
      if (!call || !id) return true;
      this.pending.delete(id);
      if (call.name === "") {
        const named = str(r.name);
        if (named) call.name = named;
      }
      const result: ToolResult = { content: typeof r.content === "string" ? r.content : "" };
      if (typeof r.raw_content === "string" && r.raw_content !== "") result.rawContent = r.raw_content;
      if (r.tool_execution && typeof r.tool_execution === "object" && !Array.isArray(r.tool_execution)) result.execution = r.tool_execution;
      if (r.tool_failure && typeof r.tool_failure === "object" && !Array.isArray(r.tool_failure)) result.failure = r.tool_failure;
      call.result = result;
      return true;
    }
    return false;
  }

  private resolve(given: string): string {
    if (given === "~" || given.startsWith("~/") || given.startsWith("~\\")) return path.join(os.homedir(), given.slice(2));
    return path.resolve(this.cwd, given);
  }

  /** The touch a call's arguments describe (no outcome yet). */
  private touchFrom(name: string, args: Record<string, unknown>): Touch | undefined {
    if (EDIT.has(name)) {
      if (name === "move_file") {
        const to = str(args.destination_path) ?? str(args.path);
        return to ? { tool: name, kind: "edit", paths: [this.resolve(to)] } : undefined;
      }
      const file = str(args.path) ?? str(args.file_path);
      if (!file) return undefined;
      const touch: Touch = { tool: name, kind: "edit", paths: [this.resolve(file)] };
      if (name === "write_file") {
        const added = linesOf(typeof args.content === "string" ? args.content : "");
        touch.added = added.length;
        touch.removed = 0;
        setSignals(touch, added, []);
      } else if (name === "edit_file") {
        const before = typeof args.old_string === "string" ? args.old_string : "";
        const after = typeof args.new_string === "string" ? args.new_string : "";
        Object.assign(touch, textDiffCounts(before, after));
        setSignals(touch, linesOf(after), linesOf(before));
      } else if (name === "multi_edit") {
        const edits = Array.isArray(args.edits) ? args.edits.map(obj) : [];
        let added = 0;
        let removed = 0;
        const addedLines: string[] = [];
        const removedLines: string[] = [];
        for (const e of edits) {
          const before = typeof e.old_string === "string" ? e.old_string : typeof e.oldText === "string" ? e.oldText : "";
          const after = typeof e.new_string === "string" ? e.new_string : typeof e.newText === "string" ? e.newText : "";
          const counts = textDiffCounts(before, after);
          added += counts.added;
          removed += counts.removed;
          addedLines.push(...linesOf(after));
          removedLines.push(...linesOf(before));
        }
        touch.added = added;
        touch.removed = removed;
        setSignals(touch, addedLines, removedLines);
      } else if (name === "notebook_edit" && typeof args.new_source === "string") {
        const added = linesOf(args.new_source);
        touch.added = added.length;
        touch.removed = 0;
        setSignals(touch, added, []);
      } else {
        // delete_range / delete_symbol: the deleted lines are not in the arguments.
        touch.added = 0;
        touch.removed = 0;
      }
      return touch;
    }
    if (READ.has(name)) {
      const file = str(args.path) ?? str(args.file_path);
      return file ? { tool: name, kind: "read", paths: [this.resolve(file)] } : undefined;
    }
    if (SEARCH.has(name)) {
      if (name === "grep") return { tool: name, kind: "search", paths: [this.resolve(str(args.path) ?? ".")] };
      if (name === "ls") return { tool: name, kind: "search", paths: [this.resolve(str(args.path) ?? ".")] };
      return { tool: name, kind: "search", paths: [this.resolve(".")] };
    }
    if (RUN.has(name)) {
      const command = str(args.command);
      if (!command) return undefined;
      const background = args.run_in_background === true;
      return { tool: name, kind: "run", paths: [], command, ...(background ? { background: true } : {}) };
    }
    return undefined;
  }

  /** Puts the calls on the session as touches, with how each ended. */
  finish(): ParsedSession {
    for (const call of this.calls) {
      // A call with no name, and a result that named none either: nothing the recap can map.
      if (call.name === "") continue;
      this.session.toolCalls++;
      if (call.at !== undefined && (this.session.firstCall === undefined || call.at < this.session.firstCall)) this.session.firstCall = call.at;
      const touch = this.touchFrom(call.name, call.args);
      if (!touch) continue;
      if (call.at !== undefined) touch.at = call.at;
      const result = call.result;
      const execution = result?.execution;
      const failure = result?.failure;
      const blocked = failure !== undefined && (failure.blocked === true || str(failure.refusalCode) !== undefined);
      const text = result?.content ?? "";
      const errored = !blocked && (failure !== undefined || /^(?:error|blocked|not run)\b/i.test(text.trimStart()));
      if (touch.kind === "edit" || touch.kind === "read") {
        if (blocked || errored) touch.failed = true;
      } else if (touch.kind === "run") {
        this.runEnd(touch, result, execution, blocked, errored);
      } else if (touch.kind === "search" && (blocked || errored)) {
        touch.failed = true;
      }
      this.session.touches.push(touch);
    }
    this.calls.length = 0;
    this.pending.clear();
    this.session.cwd ??= this.cwd;
    if (this.session.touches.length > 0 && this.session.start === undefined) this.session.untimed = REASONIX_UNTIMED;
    return this.session;
  }

  /** How a `bash` call ended: `tool_execution.exitCode` / `state`, `tool_failure` when refused. */
  private runEnd(touch: Touch, result: ToolResult | undefined, execution: Record<string, unknown> | undefined, blocked: boolean, errored: boolean): void {
    if (execution?.state === "background_started" || execution?.jobId !== undefined || touch.background === true) {
      touch.background = true;
      return;
    }
    if (blocked) {
      touch.notRun = true;
      return;
    }
    if (!result && !execution) {
      touch.resultUnknown = REASONIX_NO_RESULT;
      return;
    }
    const text = keep(result?.rawContent ?? result?.content ?? "");
    // The interrupted-turn placeholder a host writes in place of a result.
    if (/^\[no result: the previous turn was interrupted before this tool call completed\]$/.test(text.trim())) {
      touch.resultUnknown = REASONIX_NO_RESULT;
      return;
    }
    const state = str(execution?.state);
    const exit = finite(execution?.exitCode);
    if (state === "timed_out") {
      touch.failed = true;
      touch.timedOut = true;
      return;
    }
    if (state === "cancelled") {
      touch.resultUnknown = REASONIX_CANCELLED;
      return;
    }
    if (state === "not_run") {
      touch.notRun = true;
      return;
    }
    if (state === "background_started") {
      touch.background = true;
      return;
    }
    // bash's exit code is the outcome (bash.go applyTerminalResult): 0 is completed and a non-zero code is failed,
    // whatever the command printed (a passing run can print a line starting with "error"). The text prefix rule
    // is only for results that carry no exit code.
    if (exit !== undefined) {
      if (exit === 0 && state !== "failed") runResult(touch, text, false);
      else {
        runResult(touch, `Exit code ${exit}\n${text}`, true);
        touch.exit = exit;
      }
      return;
    }
    if (state === "completed") {
      if (errored) runResult(touch, text, true);
      else runResult(touch, text, false);
      return;
    }
    if (state === "failed") {
      if (errored || !execution) runResult(touch, text, true);
      else runResult(touch, text, true);
      return;
    }
    if (state === "running") {
      touch.resultUnknown = REASONIX_NO_RESULT;
      return;
    }
    if (errored) {
      runResult(touch, text, true);
      return;
    }
    runResult(touch, text, false);
  }
}

/** Parses a whole transcript held in memory (tests, small files). */
export function parseReasonixSession(text: string, cwd: string, into?: ParsedSession, meta?: TranscriptMeta): ParsedSession {
  const parser = new ReasonixSession(cwd, into, meta);
  for (const line of stripBom(text).split("\n")) parser.line(line);
  return parser.finish();
}

// ---------------------------------------------------------------------------------------------
// Reading the files

const NATIVE_SCHEMAS = new Set([1, 3, 4, 5]);
const DAG_SCHEMA = 2;

function decodeMessages(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((m) => m && typeof m === "object" && !Array.isArray(m)).map((m) => obj(m));
}

/** A record's `messages`: absent/null is empty; anything but an array of objects is a record that does not decode. */
function recordMessages(raw: unknown): Record<string, unknown>[] | undefined {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.some((m) => !m || typeof m !== "object" || Array.isArray(m))) return undefined;
  return raw.map((m) => obj(m));
}

/** Where the JSON object starting at `start` ends (one past its closing `}`), or 0 when it is not an object or does not close. */
function firstJsonObjectEnd(text: string, start = 0): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return i + 1;
    } else if (depth === 0 && c.trim() !== "") return 0;
  }
  return 0;
}

/**
 * The records of an event log as Go's `sessionRecordReader` reads them (session_replay_reader.go): whitespace-
 * separated JSON objects delimited by their braces (a record may span lines), stopping at the first non-object or
 * unterminated record (a torn tail).
 */
function jsonObjectRecords(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && (text[i] === " " || text[i] === "\t" || text[i] === "\r" || text[i] === "\n")) i++;
    if (i >= text.length || text[i] !== "{") break;
    const end = firstJsonObjectEnd(text, i);
    if (end === 0) break;
    try {
      const rec: unknown = JSON.parse(text.slice(i, end));
      if (!rec || typeof rec !== "object" || Array.isArray(rec)) break;
      out.push(rec as Record<string, unknown>);
    } catch {
      break;
    }
    i = end;
  }
  return out;
}

/** Folds the native event log (`replace` / `append` records); `undefined` when it is not a usable native log. */
function foldNativeEventLog(text: string): Record<string, unknown>[] | undefined {
  let msgs: Record<string, unknown>[] = [];
  let records = 0;
  for (const rec of jsonObjectRecords(text)) {
    const schema = finite(rec.schema_version);
    if (schema === undefined || !NATIVE_SCHEMAS.has(schema)) break;
    const type = rec.type;
    if (type === "replace") {
      const messages = recordMessages(rec.messages);
      if (!messages) break;
      msgs = messages;
    } else if (type === "append") {
      // message_index is omitempty in Go: an append at index 0 carries no field.
      const index = finite(rec.message_index) ?? 0;
      const messages = recordMessages(rec.messages);
      if (index !== msgs.length || !messages) break;
      msgs = [...msgs, ...messages];
    } else break;
    records++;
  }
  return records > 0 ? msgs : undefined;
}

interface DagHead {
  leaf: string;
  system?: Record<string, unknown>;
  lastActivity: number;
  lastOffset: number;
  retired: boolean;
}

/** Folds a 1.x schema 2 DAG event log to the selected head's transcript (session_dag_read.go). */
function foldDagEventLog(text: string): Record<string, unknown>[] | undefined {
  const nodes = new Map<string, { parent: string; payload: Record<string, unknown> }>();
  const heads = new Map<string, DagHead>([["main", { leaf: "", lastActivity: 0, lastOffset: 0, retired: false }]]);
  const headOrder: string[] = ["main"];
  const patches = new Map<string, Record<string, unknown>>();
  const redactions = new Map<string, Record<string, unknown>>();
  let selected = "";
  let records = 0;
  const head = (id: unknown): DagHead => {
    const key = typeof id === "string" && id !== "" ? id : "main";
    let h = heads.get(key);
    if (!h) {
      h = { leaf: "", lastActivity: 0, lastOffset: 0, retired: false };
      heads.set(key, h);
      headOrder.push(key);
    }
    return h;
  };
  const atOf = (e: Record<string, unknown>): number => ms(e.at) ?? 0;
  /** One message from a DAG entry (`decodeOne`, session_dag_read.go:235-251): exactly one message, or the entry is damaged. */
  const one = (raw: unknown): Record<string, unknown> | undefined => {
    if (Array.isArray(raw)) return raw.length === 1 ? decodeMessages(raw)[0] : undefined;
    if (raw && typeof raw === "object") return obj(raw);
    return undefined;
  };
  let offset = 0;
  for (const e of jsonObjectRecords(text)) {
    offset++;
    if (finite(e.schema_version) !== DAG_SCHEMA) break;
    const type = e.type;
    if (type === "message") {
      const id = str(e.id);
      const payload = one(e.msgs);
      if (!id || !payload) break;
      if (!nodes.has(id)) {
        nodes.set(id, { parent: str(e.parent) ?? "", payload });
        const h = head(e.head);
        h.leaf = id;
        h.lastActivity = atOf(e);
        h.lastOffset = offset;
      }
    } else if (type === "patch") {
      const target = str(e.target);
      const payload = one(e.msgs);
      if (target && payload && nodes.has(target)) patches.set(target, payload);
    } else if (type === "system") {
      const payload = one(e.msgs);
      if (payload) head(e.head).system = payload;
    } else if (type === "redact") {
      const targets = obj(e.targets);
      for (const [id, raw] of Object.entries(targets)) {
        const payload = one(raw);
        if (payload) redactions.set(id, payload);
      }
    } else if (type === "fork") {
      const name = str(e.new_head);
      // A fork without a new head is a damaged entry: replay stops there (session_dag_read.go:172-182).
      if (!name) break;
      if (!heads.has(name)) {
        const parent = head(e.head);
        // leaf is e.From verbatim: a fork with no from starts an empty head, as in Go.
        heads.set(name, { leaf: str(e.from) ?? "", system: parent.system, lastActivity: atOf(e), lastOffset: offset, retired: false });
        headOrder.push(name);
      }
    } else if (type === "rewind") {
      const h = head(e.head);
      h.leaf = str(e.to) ?? "";
      h.lastActivity = atOf(e);
      h.lastOffset = offset;
    } else if (type === "select") {
      selected = str(e.head) ?? "";
    } else if (type === "retire") {
      head(e.head).retired = true;
    } else if (["log", "writer", "rename", "turn_begin", "turn_end", "compaction", "checkpoint"].includes(String(type))) {
      // markers with no message state
    } else break;
    records++;
  }
  if (records === 0) return undefined;
  let chosen = heads.get(selected);
  if (!chosen || chosen.retired) {
    chosen = undefined;
    for (const includeRetired of [false, true]) {
      let best: DagHead | undefined;
      for (const id of headOrder) {
        const h = heads.get(id)!;
        if (h.retired && !includeRetired) continue;
        if (!best || h.lastActivity > best.lastActivity || (h.lastActivity === best.lastActivity && h.lastOffset > best.lastOffset)) best = h;
      }
      if (best) {
        chosen = best;
        break;
      }
    }
  }
  if (!chosen) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (let id = chosen.leaf; id !== "" && !seen.has(id); ) {
    const n = nodes.get(id);
    if (!n) break;
    seen.add(id);
    ids.push(id);
    id = n.parent;
  }
  ids.reverse();
  const msgs: Record<string, unknown>[] = ids.map((id) => redactions.get(id) ?? patches.get(id) ?? nodes.get(id)!.payload);
  if (chosen.system) {
    if (msgs.length > 0 && obj(msgs[0]).role === "system") msgs[0] = chosen.system;
    else msgs.unshift(chosen.system);
  }
  return msgs;
}

/**
 * The first record of an event log: its schema and type (`probeSessionEventHeader`, session_event_probe.go:116-152).
 * Only the first object counts (a foreign first record's later records are not this log's head), and the fields are
 * read from the first 4 KiB — a `replace` record holds the whole transcript and is far larger than that prefix.
 */
async function probeEventLog(file: string): Promise<{ schema?: number; type?: string }> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const prefix = stripBom(buffer.toString("utf8", 0, bytesRead));
    const start = prefix.search(/\S/);
    if (start < 0 || prefix[start] !== "{") return {}; // the first record must be an object (Go's header probe)
    const end = firstJsonObjectEnd(prefix, start);
    const head = end > 0 ? prefix.slice(start, end) : prefix.slice(start);
    const schemaMatch = /"schema_version"\s*:\s*(\d+)/.exec(head);
    const typeMatch = /"type"\s*:\s*"([^"]+)"/.exec(head);
    let schema = schemaMatch ? Number(schemaMatch[1]) : undefined;
    let type = typeMatch ? typeMatch[1] : undefined;
    if (schema === undefined || type === undefined) {
      try {
        const r = obj(JSON.parse(head));
        schema ??= finite(r.schema_version);
        type ??= str(r.type);
      } catch {
        // a truncated prefix: the field scan above is what Go does too
      }
    }
    return { ...(schema !== undefined ? { schema } : {}), ...(type !== undefined ? { type } : {}) };
  } catch {
    return {};
  } finally {
    await handle?.close();
  }
}

/** Reads a Reasonix session: its `.jsonl.meta` sidecar, the native event log or 1.x DAG log when one owns the transcript, else the checkpoint `.jsonl`. */
export async function loadReasonixSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  const file = session.file;
  const sidecar = (await readMeta(file)) ?? {};
  const cwd = session.cwd ?? str(sidecar.workspace_root) ?? fallbackCwd;
  const parser = new ReasonixSession(cwd, undefined, meta);
  let readLines = false;
  const log = eventLogOf(file);
  const probe = await probeEventLog(log);
  if (probe.schema === DAG_SCHEMA) {
    const text = await fs.readFile(log, "utf8").catch(() => "");
    const folded = foldDagEventLog(text);
    if (folded) {
      for (const m of folded) parser.line(JSON.stringify(m));
      readLines = true;
    }
  } else if (probe.schema !== undefined && NATIVE_SCHEMAS.has(probe.schema) && (probe.type === "replace" || probe.type === "append")) {
    const text = await fs.readFile(log, "utf8").catch(() => "");
    const folded = foldNativeEventLog(text);
    if (folded) {
      for (const m of folded) parser.line(JSON.stringify(m));
      readLines = true;
    }
  }
  if (!readLines) await forEachLine(file, (line) => void parser.line(line));
  const parsed = parser.finish();
  parsed.id = session.id;
  parsed.cwd = cwd;
  if (parsed.end === undefined && session.modified > 0) parsed.end = session.modified;
  const title = str(sidecar.custom_title) ?? str(sidecar.topic_title);
  if (meta && title) {
    meta.title = title.trim();
    meta.titleKind = str(sidecar.custom_title) ? "custom" : "ai";
  }
  return parsed;
}
