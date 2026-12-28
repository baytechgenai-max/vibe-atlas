import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import os from "node:os";
import path from "node:path";
import { basename } from "node:path";
import { z } from "zod";
import { highlightReply, highlightReplyText, rankHotspots, summarize, summaryText } from "./insights.ts";
import { VERSION } from "./version.ts";
import { mapRevision, splitMapRevision } from "./revision.ts";
import { attachCommandChanges, noGitCommandChanges } from "./command-changes.ts";
import { buildRecap, gitSession, isSessionIndex, parseSince, pickSession, recapText } from "./session-recap.ts";
import { AGENT_LABELS, findSessions, loadSession } from "./sessions.ts";
import { listSessions, sessionsText } from "./session-list.ts";
import { buildTimeline, timelineText } from "./activity-timeline.ts";
import { DEFAULT_SEARCH_LIMIT, searchSessions, searchText } from "./session-search.ts";
import { buildFileHistory, fileHistoryText, PROMPT_SNIPPET_MAX } from "./activity-file-history.ts";
import { buildStats, statsText } from "./activity-stats.ts";
import { buildHeatmap, DEFAULT_HEATMAP_DAYS, heatmapText } from "./activity-heatmap.ts";
import { buildDigest, DEFAULT_DIGEST_DAYS, digestText } from "./activity-digest.ts";
import { buildOverlaps, DEFAULT_MIN_AGENTS, DEFAULT_OVERLAPS_DAYS, overlapsText } from "./activity-overlaps.ts";
import { buildCompareFolders, compareFoldersText, DEFAULT_COMPARE_FOLDERS_DAYS, expandFolderInput } from "./activity-compare-folders.ts";
import { buildCommands, commandsText, DEFAULT_COMMANDS_DAYS, DEFAULT_COMMANDS_LIMIT } from "./activity-commands.ts";
import { buildCompareAgents, compareAgentsText, DEFAULT_COMPARE_AGENTS_DAYS, resolveAgentName } from "./activity-compare-agents.ts";
import { DEFAULT_PROJECTS_DAYS, DEFAULT_PROJECTS_LIMIT, machineSessions, MAX_PROJECTS_LIMIT, MIN_PROJECTS_LIMIT, projectsForMachine, projectsText } from "./activity-projects.ts";
import { buildSessionsComparison, compareSessionsText, compareSides, loadCandidateSide, pickSessionById, type CompareResult, type CompareSide } from "./session-compare.ts";
import { scrub } from "./recap-export.ts";
import { gitRunner } from "./recap-run.ts";
import { reviewOf } from "./session-review.ts";
import { FLAG_DIRTY } from "./types.ts";
import type { AtlasStore } from "./store.ts";
import type { AtlasSnapshot } from "./types.ts";

export { VERSION };
export const RESOURCE_URI = "ui://vibe-atlas/atlas.html";

export interface ServerDeps {
  store: AtlasStore;
  /** Returns the bundled single-file UI. */
  loadUi: () => Promise<string>;
  /** Returns a local browser URL for `root`, when the companion page is running. */
  browserUrl?: (root: string) => string | undefined;
  /**
   * Opt-in, off by default: also put the full map (and its revision) in `structuredContent` of
   * `show_atlas` and `highlight_files`. Only for hosts that strip `_meta` and deny the view's own
   * tool calls. A host that shows `structuredContent` to the model pays for the whole file list.
   */
  snapshotInResult?: boolean;
  /**
   * Opt-in, off by default: leave out the view's own tools, `atlas_data` and `file_preview`. For
   * hosts that do not render MCP App views and offer every listed tool to the model, ignoring
   * `visibility: ["app"]` (core DeepSeek Harness: its MCP client lists all six), so the model is
   * not offered two tools it has no use for. The `ui://` resource and the browser view stay.
   */
  noAppTools?: boolean;
  /**
   * How the server watches files for live mode (`events`, `poll`, `off`, or `starting` until the
   * watcher is up), or undefined without `--live`. The view polls on its own only while the server
   * watches: otherwise the map changes only with the agent's own calls, whose results bring it.
   */
  liveMode?: () => string | undefined;
}

const COLOR_BY = z.enum(["language", "churn", "age"]);
const VIEW_PRESET = z.enum(["overview", "review", "onboarding"]);
const KIND = z.enum(["reading", "editing", "planned", "done", "issue"]);
/** Longest path a tool takes (Linux's PATH_MAX); longer input is refused at validation. */
export const MAX_PATH = 4096;
/** Longest highlight note a tool takes; the map keeps the first 280 characters. */
export const MAX_NOTE = 2000;

const PATH_DESCRIPTION =
  "Directory to map, relative to the workspace root or absolute. Defaults to the workspace root.";

/**
 * The folders to look for transcripts under: the folder as given (a relative path resolves against
 * the workspace root, as the tool descriptions say — never against the server process's working
 * directory, which an MCP host may have started elsewhere) and its real path (transcripts may be
 * filed under either when one is a symlink; the first is what the rows' paths are relative to).
 */
export function sessionRoots(base: string, input: string | undefined, root: string): string[] {
  const given = input && input !== "." ? path.resolve(base, input) : base;
  return [...new Set([given, root].filter((r): r is string => !!r))];
}

function failure(error: unknown): CallToolResult {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: "text", text: `Vibe Atlas: ${message}` }] };
}

/** How many items `compare_sessions` lists under each heading before it says how many it left out. */
export const COMPARE_SESSIONS_MAX_ITEMS = 25;

/** The CLI's advice in a lookup error, in this tool's words (the model has `path`, not `--folder`). */
function toolWords(message: string): string {
  return message
    .replaceAll("Pass --folder <dir> to pick the folder", "Pass `path` (the folder) to pick the folder")
    .replaceAll("or pass --folder <dir>", "or pass `path` (a folder)")
    .replaceAll("pass --folder <dir> to look in one folder", "pass `path` (a folder) to look in one folder")
    .replaceAll("Check an id from vibe-atlas sessions or search", "Check an id from session_recap with session: list or search_sessions")
    .replaceAll("Run vibe-atlas sessions to list them.", "Run session_recap with session: list to list them.");
}

/** The reply to a poll whose `since` still holds: the revision, and nothing the caller has. */
function notModified(fields: { root: string; rev: string } & Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: "not modified" }], structuredContent: { ...fields, notModified: true } };
}

/**
 * Creates the Vibe Atlas MCP server.
 *
 * Model-facing tools: `show_atlas`, `highlight_files`, `get_hotspots`, `session_recap`,
 * `session_timeline`, `search_sessions`, `file_history`, `session_stats`, `session_digest`,
 * `agent_overlaps`, `compare_folders`, `activity_heatmap`, `projects`, `top_commands`, `compare_agents`,
 * `compare_sessions`.
 * App-only tools (called by the UI, hidden from the model): `atlas_data`, `file_preview`; left out
 * with `noAppTools` (`--no-app-tools`).
 */
export function createServer(deps: ServerDeps): McpServer {
  const { store } = deps;
  const server = new McpServer({ name: "vibe-atlas", title: "Vibe Atlas", version: VERSION });

  /**
   * Builds the result shared by the tools that render the map: `reply` makes the model-facing
   * text and fields (the summary for `show_atlas`, a short note for `highlight_files`).
   */
  async function atlasResult(
    root: string,
    view: { colorBy?: string; focus?: string; preset?: string },
    reply: (snapshot: AtlasSnapshot, browserUrl: string | undefined) => { text: string; fields: object },
    force = false,
  ): Promise<CallToolResult> {
    const { snapshot, filesRev, highlightsRev } = await store.revisedSnapshot(root, force);
    const { text, fields } = reply(snapshot, deps.browserUrl?.(root));
    const atlasRev = mapRevision(filesRev, highlightsRev);
    // The view needs `view`, and `ref` (`root` for older views) to read the map when a host strips
    // `_meta`: `ref` names the folder in the view's own calls without an absolute path.
    const structured: Record<string, unknown> = { ...fields, root: snapshot.root, ref: store.refOf(root), view };
    // `--snapshot-in-result`: the view renders from structuredContent when a host drops `_meta`.
    if (deps.snapshotInResult) Object.assign(structured, { snapshot, atlasRev });
    const live = deps.liveMode?.();
    return {
      content: [{ type: "text", text }],
      // The model reads the compact reply; the full file list rides in `_meta` for the UI,
      // with its revision so the view's next poll can be "not modified" (old views ignore it),
      // and whether files are watched (the view polls on its own only then).
      structuredContent: structured,
      _meta: { atlas: snapshot, atlasRev, ...(live ? { atlasLive: live } : {}) },
    };
  }

  const summaryReply = (snapshot: AtlasSnapshot, browserUrl: string | undefined) => {
    const summary = summarize(snapshot, 8, browserUrl);
    return { text: summaryText(summary), fields: summary };
  };

  registerAppTool(
    server,
    "show_atlas",
    {
      title: "Show codebase atlas",
      description:
        "Render an interactive map of a codebase: every file drawn as a tile sized by lines of code, " +
        "colored by language, git churn, or age, with uncommitted changes and agent highlights marked. " +
        "Use it to orient in an unfamiliar repo, to show the user where work is happening, or before a " +
        "refactor. Returns a text summary (size, languages, hotspots) alongside the interactive view.",
      inputSchema: z.object({
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
        color_by: COLOR_BY.optional().describe(
          "Initial coloring: language (default), churn (recent commit count), or age (time since last commit).",
        ),
        view: VIEW_PRESET.optional().describe(
          "Initial preset: overview (orient), review (churn heat while the agent works), or onboarding (no highlight animation).",
        ),
        focus: z.string().max(MAX_PATH).optional().describe("A file or directory path to zoom into when the map opens."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: RESOURCE_URI } },
    },
    async ({ path, color_by, view, focus }): Promise<CallToolResult> => {
      try {
        return await atlasResult(await store.resolveDir(path), { colorBy: color_by, focus, preset: view }, summaryReply, true);
      } catch (error) {
        return failure(error);
      }
    },
  );

  registerAppTool(
    server,
    "highlight_files",
    {
      title: "Highlight files on the atlas",
      description:
        "Mark files on the codebase map so the user can see what you are reading, editing, planning to " +
        "change, have finished, or found a problem in. Call it as you work to keep the map current. " +
        "Highlights persist until replaced or cleared.",
      inputSchema: z.object({
        files: z
          .array(
            z.object({
              path: z.string().max(MAX_PATH).describe("File path relative to the mapped directory."),
              kind: KIND.optional().describe("reading, editing (default), planned, done, or issue."),
              note: z.string().max(MAX_NOTE).optional().describe("One short line shown next to the file (the map keeps the first 280 characters)."),
            }),
          )
          .max(100)
          .describe("Files to highlight. Pass an empty list with replace=true to clear all highlights."),
        replace: z.boolean().optional().describe("Replace existing highlights instead of adding to them."),
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: RESOURCE_URI } },
    },
    async ({ files, replace, path }): Promise<CallToolResult> => {
      try {
        const root = await store.resolveDir(path);
        // The (usually cached) scan lets `SRC/App.ts` land on `src/App.ts` on case-insensitive disks.
        const known = (await store.snapshot(root)).files.map((file) => file[0]);
        const all = store.setHighlights(root, files, replace ?? false, known);
        // This call's highlights are the newest ones: one per distinct path it named.
        const added = files.length === 0 ? [] : all.slice(-new Set(files.map((f) => f.path)).size);
        // No view hint: a highlight must never zoom the user away from where they are or reset
        // their color mode. Only `show_atlas` chooses the initial view. The reply says what was
        // marked, not the whole summary again (see `highlightReply`).
        return await atlasResult(root, {}, (snapshot, browserUrl) => {
          const reply = highlightReply({ snapshot, added, total: all.length, replaced: replace ?? false, browserUrl });
          return { text: highlightReplyText(reply), fields: reply };
        });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "get_hotspots",
    {
      title: "Get codebase hotspots",
      description:
        "List the files most likely to need care: large files that changed often in recent git history. " +
        "Text-only; use show_atlas for the interactive map.",
      inputSchema: z.object({
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
        limit: z.number().int().min(1).max(50).optional().describe("How many files to return (default 10)."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ path, limit }): Promise<CallToolResult> => {
      try {
        const root = await store.resolveDir(path);
        const snapshot = await store.snapshot(root);
        const hotspots = rankHotspots(snapshot, limit ?? 10);
        const text =
          hotspots.length === 0
            ? `No hotspots found in ${snapshot.name}.`
            : [
                `Hotspots in ${snapshot.name}` +
                  (snapshot.git.isRepo ? ` (last ${snapshot.git.churnDays} days of git history):` : " (no git history; ranked by size):"),
                ...hotspots.map(
                  (h, i) => `${i + 1}. ${h.path} — ${h.lines.toLocaleString("en-US")} lines, ${h.churn} commits, ${h.language}`,
                ),
              ].join("\n");
        return { content: [{ type: "text", text }], structuredContent: { root, hotspots } };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "session_recap",
    {
      title: "Recap a Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session",
      description:
        "What a finished (or running) Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session in this folder touched, read from the agent's own " +
        "transcripts, with a review checklist (did the last test run pass after the last code edit, did tests change with the " +
        "code or get weakened, sensitive files, risky commands): files edited and created with line counts, files its shell commands changed (from git), edits " +
        "outside the folder, edits worth a second look (CI, dependencies, secrets, the agent's own settings) and risky " +
        "shell commands, secrets masked. " +
        "Text-only; prints paths and counts, never file contents or messages. Use it to review an agent's work.",
      inputSchema: z.object({
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
        session: z
          .string()
          .max(64)
          .regex(/^(latest|list|[1-9]\d{0,2}|[A-Za-z0-9][A-Za-z0-9-]{3,63})$/, "latest, list, a number from the list, a session id, or an id prefix of 4+ characters")
          .optional()
          .describe("Which session: latest (default), a number from the list, a session id or an id prefix of 4+ characters; list = the folder's sessions, numbered, newest first."),
        agent: z
          .enum(["claude-code", "codex", "open-interpreter", "cursor", "gemini", "opencode", "mimocode", "copilot", "cline", "roo", "kilo", "aider", "zed", "continue", "vscode", "goose", "qwen", "kimi", "crush", "openhands", "codewhale", "omp", "forge", "pi", "janus", "reasonix", "freehand", "deepcode", "vibe", "amazon-q", "codebuff", "jcode", "qoder", "qodercn", "droid", "devin"])
          .optional()
          .describe("Whose transcripts to read. Default: the newest session of any. Cursor's record no command results, so its test outcomes are unknown; Aider records no exit code, so only its /test and auto-lint failures show."),
        from_git: z
          .boolean()
          .optional()
          .describe("Recap from git instead of the agents' transcripts: works for any agent. Uncommitted work, plus commits since `since`."),
        since: z
          .string()
          .max(40)
          .optional()
          .describe("With from_git: also include commits since then, e.g. 90m, 2h, 1d, or a date."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ path, session, agent, from_git, since }): Promise<CallToolResult> => {
      try {
        const root = await store.resolveDir(path);
        if (from_git || since !== undefined) {
          if (session !== undefined || agent !== undefined) throw new Error("session and agent read a transcript; from_git reads git. Give one or the other.");
          const snapshot = await store.snapshot(root);
          if (!snapshot.git.isRepo) throw new Error(`${root} is not a git repository; from_git needs git.`);
          const run = gitRunner(root);
          const parsed = await gitSession(root, run, since !== undefined ? { since: parseSince(since) } : {});
          const dirty = new Map(snapshot.files.map((f) => [f[0], (f[6] & FLAG_DIRTY) !== 0]));
          return { content: [{ type: "text", text: recapText(buildRecap(parsed, [root], dirty)) }] };
        }
        // Transcripts are filed under the folder Claude Code ran in; try the folder as given and its real path.
        const roots = sessionRoots(store.base, path, root);
        if (session === "list") {
          // Titles are the agents' own or made from the edits; prompts are never listed here.
          const snapshot = await store.snapshot(root);
          const list = await listSessions(roots, { agent: agent ?? "auto", limit: 10, ...(snapshot.git.isRepo ? { git: gitRunner(root) } : {}) });
          return { content: [{ type: "text", text: sessionsText(list).replace(/\nPick one: .*$/, "\nPick one: session_recap with session: <#>.") }] };
        }
        // Only ids here, never file paths: a model may not point this tool at arbitrary files.
        const picked = await pickSession(await findSessions(roots, agent ?? "auto"), session, root, 'session_recap with from_git: true (and since: "2h")', AGENT_LABELS[agent ?? "auto"]);
        const [parsed, snapshot] = await Promise.all([loadSession(picked, root, undefined, gitRunner(root)), store.snapshot(root)]);
        const dirty = snapshot.git.isRepo ? new Map(snapshot.files.map((f) => [f[0], (f[6] & FLAG_DIRTY) !== 0])) : undefined;
        const recap = buildRecap(parsed, roots, dirty);
        if (snapshot.git.isRepo) {
          const run = gitRunner(root);
          await attachCommandChanges(recap, parsed, root, run);
        } else noGitCommandChanges(recap);
        recap.review = reviewOf(recap);
        return { content: [{ type: "text", text: recapText(recap) }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "session_timeline",
    {
      title: "Activity timeline across agents",
      description:
        "Chronological, day-by-day activity timeline of the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions recorded for this folder, oldest first: " +
        "each session's time range, agent, title (the agent's own or made from the edits), prompt count, files changed, commands, and a marker when it overlapped another agent's session. " +
        "Text-only; counts, times and folders only, never prompts, command lines or file contents. Use it to see when agents worked and whether two worked at the same time.",
      inputSchema: z.object({
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
        days: z.number().int().min(1).max(36500).optional().describe("Only sessions that were running in the last N days."),
        agent: z
          .enum(["claude-code", "codex", "open-interpreter", "cursor", "gemini", "opencode", "mimocode", "copilot", "cline", "roo", "kilo", "aider", "zed", "continue", "vscode", "goose", "qwen", "kimi", "crush", "openhands", "codewhale", "omp", "forge", "pi", "janus", "reasonix", "freehand", "deepcode", "vibe", "amazon-q", "codebuff", "jcode", "qoder", "qodercn", "droid", "devin"])
          .optional()
          .describe("Only this agent's sessions. Default: every agent's."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ path, days, agent }): Promise<CallToolResult> => {
      try {
        const root = await store.resolveDir(path);
        const roots = sessionRoots(store.base, path, root);
        const chosen = agent ?? "auto";
        const now = Date.now();
        const cutoff = days !== undefined ? now - days * 86_400_000 : undefined;
        const found = await findSessions(roots, chosen);
        const sessions = cutoff === undefined ? found : found.filter((s) => s.modified >= cutoff);
        const runGit = gitRunner(root);
        const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
        const list = await listSessions(roots, { agent: chosen, limit: Infinity, sessions, promptCounts: true, ...(isRepo ? { git: runGit } : {}) });
        const timeline = buildTimeline(root, list.rows, { agent: chosen, ...(days !== undefined ? { days } : {}), now });
        return { content: [{ type: "text", text: timelineText(timeline) }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "search_sessions",
    {
      title: "Search agent sessions",
      description:
        "Find a word across the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions on this machine: " +
        "what the person asked (each session's recorded prompt), the file paths its edits changed, and the commands it ran. " +
        "Case-insensitive; every word must appear. Ranked by matches, then newest. Secrets are masked. " +
        "Searches only what a recap keeps: never the model's reasoning, tool outputs or file bodies. " +
        "Text-only; use session_recap to read one hit in full.",
      inputSchema: z.object({
        query: z
          .string()
          .min(1)
          .max(200)
          .refine((q) => q.trim() !== "", "the query needs a word")
          .describe("The word or words to look for (case-insensitive; all words must appear)."),
        path: z
          .string()
          .max(MAX_PATH)
          .optional()
          .describe("Folder whose sessions to search, all of them (default: the newest sessions of every agent on this machine)."),
        agent: z
          .enum(["claude-code", "codex", "open-interpreter", "cursor", "gemini", "opencode", "mimocode", "copilot", "cline", "roo", "kilo", "aider", "zed", "continue", "vscode", "goose", "qwen", "kimi", "crush", "openhands", "codewhale", "omp", "forge", "pi", "janus", "reasonix", "freehand", "deepcode", "vibe", "amazon-q", "codebuff", "jcode", "qoder", "qodercn", "droid", "devin"])
          .optional()
          .describe("Whose sessions to search. Default: every agent."),
        limit: z.number().int().min(1).max(100).optional().describe(`How many hits to return (default ${DEFAULT_SEARCH_LIMIT}).`),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, path, agent, limit }): Promise<CallToolResult> => {
      try {
        const folder = path !== undefined ? await store.resolveDir(path) : undefined;
        const result = await searchSessions({ query, agent: agent ?? "auto", ...(folder !== undefined ? { folder } : {}), limit: limit ?? DEFAULT_SEARCH_LIMIT });
        return { content: [{ type: "text", text: searchText(result) }], structuredContent: { ...result } };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "file_history",
    {
      title: "File history across agents",
      description:
        "Who touched a file, and when: every Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI session recorded for this folder that edited the file, read it (read only) or changed it by a shell command (from git), oldest first: " +
        "the session's time, agent, title and id, whether it was edited or only read, and the session's recorded prompt when it names the file (secrets masked). " +
        "file matches a full path suffix, a basename (case-sensitive) or a directory prefix (files under it). " +
        "Text-only; counts, times, titles and file paths only; the home folder is written ~. Use it to see who worked on a file.",
      inputSchema: z.object({
        file: z
          .string()
          .min(1)
          .max(MAX_PATH)
          .refine((f) => f.trim() !== "", "the file needs a path")
          .describe("File path to look up: a full path suffix, a basename (case-sensitive), or a directory prefix to match the files under it."),
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
        agent: z
          .enum(["claude-code", "codex", "open-interpreter", "cursor", "gemini", "opencode", "mimocode", "copilot", "cline", "roo", "kilo", "aider", "zed", "continue", "vscode", "goose", "qwen", "kimi", "crush", "openhands", "codewhale", "omp", "forge", "pi", "janus", "reasonix", "freehand", "deepcode", "vibe", "amazon-q", "codebuff", "jcode", "qoder", "qodercn", "droid", "devin"])
          .optional()
          .describe("Only this agent's sessions. Default: every agent's."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ file, path, agent }): Promise<CallToolResult> => {
      try {
        const root = await store.resolveDir(path);
        const roots = sessionRoots(store.base, path, root);
        const chosen = agent ?? "auto";
        const found = await findSessions(roots, chosen);
        const runGit = gitRunner(root);
        const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
        const list = await listSessions(roots, {
          agent: chosen,
          limit: Infinity,
          sessions: found,
          fileEdits: true,
          paths: true,
          fileReads: true,
          prompts: true,
          promptMax: PROMPT_SNIPPET_MAX,
          ...(isRepo ? { git: runGit } : {}),
        });
        const history = buildFileHistory(root, list.rows, { path: file, agent: chosen });
        return { content: [{ type: "text", text: fileHistoryText(history) }], structuredContent: { ...history } };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "session_stats",
    {
      title: "Per-agent activity totals",
      description:
        "Per-agent activity totals for the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions recorded for this folder: " +
        "sessions, prompts, files changed, commands, active days, first and last activity and average session length for each agent, with a totals row and the busiest agent. " +
        "Text-only; counts and times only, never prompts, command lines, file paths or titles. Use it to see which agent did the most work and when.",
      inputSchema: z.object({
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
        days: z.number().int().min(1).max(36500).optional().describe("Only sessions that were running in the last N days."),
        agent: z
          .enum(["claude-code", "codex", "open-interpreter", "cursor", "gemini", "opencode", "mimocode", "copilot", "cline", "roo", "kilo", "aider", "zed", "continue", "vscode", "goose", "qwen", "kimi", "crush", "openhands", "codewhale", "omp", "forge", "pi", "janus", "reasonix", "freehand", "deepcode", "vibe", "amazon-q", "codebuff", "jcode", "qoder", "qodercn", "droid", "devin"])
          .optional()
          .describe("Only this agent's sessions. Default: every agent's."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ path, days, agent }): Promise<CallToolResult> => {
      try {
        const root = await store.resolveDir(path);
        const roots = sessionRoots(store.base, path, root);
        const chosen = agent ?? "auto";
        const now = Date.now();
        const cutoff = days !== undefined ? now - days * 86_400_000 : undefined;
        const found = await findSessions(roots, chosen);
        const sessions = cutoff === undefined ? found : found.filter((s) => s.modified >= cutoff);
        const runGit = gitRunner(root);
        const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
        const list = await listSessions(roots, { agent: chosen, limit: Infinity, sessions, promptCounts: true, ...(isRepo ? { git: runGit } : {}) });
        const stats = buildStats(root, list.rows, { agent: chosen, ...(days !== undefined ? { days } : {}), now });
        return { content: [{ type: "text", text: statsText(stats) }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "session_digest",
    {
      title: "Activity digest across agents",
      description:
        "What happened across the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions recorded for this folder over a period (default the last 7 days), oldest first: " +
        "each day's sessions (time range, agent, title, prompt count, files changed, commands) and the files touched that day, totals per agent for the period and the top files. " +
        "Text-only; counts, times, titles and file paths only, never prompt text or command lines. Use it for a compact period report of what agents did.",
      inputSchema: z.object({
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
        days: z.number().int().min(1).max(36500).optional().describe("How many days back the period covers (default 7)."),
        agent: z
          .enum(["claude-code", "codex", "open-interpreter", "cursor", "gemini", "opencode", "mimocode", "copilot", "cline", "roo", "kilo", "aider", "zed", "continue", "vscode", "goose", "qwen", "kimi", "crush", "openhands", "codewhale", "omp", "forge", "pi", "janus", "reasonix", "freehand", "deepcode", "vibe", "amazon-q", "codebuff", "jcode", "qoder", "qodercn", "droid", "devin"])
          .optional()
          .describe("Only this agent's sessions. Default: every agent's."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ path, days, agent }): Promise<CallToolResult> => {
      try {
        const root = await store.resolveDir(path);
        const roots = sessionRoots(store.base, path, root);
        const chosen = agent ?? "auto";
        const windowDays = days ?? DEFAULT_DIGEST_DAYS;
        const now = Date.now();
        const cutoff = now - windowDays * 86_400_000;
        const found = await findSessions(roots, chosen);
        const sessions = found.filter((s) => s.modified >= cutoff);
        const runGit = gitRunner(root);
        const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
        const list = await listSessions(roots, { agent: chosen, limit: Infinity, sessions, promptCounts: true, paths: true, ...(isRepo ? { git: runGit } : {}) });
        const digest = buildDigest(root, list.rows, { agent: chosen, days: windowDays, now });
        return { content: [{ type: "text", text: digestText(digest) }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "agent_overlaps",
    {
      title: "Files shared by two or more agents",
      description:
        "Files two or more agents worked on in the same period (default the last 30 days) across the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions recorded for this folder: " +
        "every file touched by at least `min_agents` different agents (default 2), ranked by number of agents then total sessions that touched it. For each file: the agents, each agent's session count and first/last touch time, the file's first and last touch, and `overlapping` — true when two agents' sessions that touched the file ran at the same time or touched within the same hour, a hint the two agents may have collided. " +
        "Text-only; file paths, agent names, counts and times only, never prompts, titles, command lines or file contents. Use it to spot files where parallel agents may have stepped on each other.",
      inputSchema: z.object({
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
        days: z.number().int().min(1).max(36500).optional().describe(`How many days back the period covers (default ${DEFAULT_OVERLAPS_DAYS}).`),
        min_agents: z
          .number()
          .int()
          .min(2)
          .max(10)
          .optional()
          .describe(`Only files touched by at least this many different agents (2-10, default ${DEFAULT_MIN_AGENTS}).`),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ path, days, min_agents }): Promise<CallToolResult> => {
      try {
        const root = await store.resolveDir(path);
        const roots = sessionRoots(store.base, path, root);
        const windowDays = days ?? DEFAULT_OVERLAPS_DAYS;
        const minAgents = min_agents ?? DEFAULT_MIN_AGENTS;
        const now = Date.now();
        const cutoff = now - windowDays * 86_400_000;
        const found = await findSessions(roots, "auto");
        const sessions = found.filter((s) => s.modified >= cutoff);
        const runGit = gitRunner(root);
        const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
        const list = await listSessions(roots, { agent: "auto", limit: Infinity, sessions, paths: true, ...(isRepo ? { git: runGit } : {}) });
        const overlaps = buildOverlaps(root, list.rows, { days: windowDays, minAgents, now });
        return { content: [{ type: "text", text: overlapsText(overlaps) }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "compare_folders",
    {
      title: "Compare two folders' agent activity",
      description:
        "Compare two folders' agent activity side by side over a period (default the last 30 days), across the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions recorded for each folder: " +
        "per folder its sessions, prompts, files edited, commands, active days and agents seen (with session counts); then the differences (A - B and which folder is larger for each metric) and the files edited in both folders (the shared files, with sessions in each). " +
        "Folders can be relative to the workspace root, absolute, or ~/...; a folder that does not exist is an error, and a folder with no sessions in the period is shown as zeros. " +
        "Text-only; counts, agent names and file paths only, never prompts, titles, command lines or file contents; the home folder is written ~. Use it to see which of two projects (or two packages) got more work, and from which agents.",
      inputSchema: z.object({
        a: z
          .string()
          .min(1)
          .max(MAX_PATH)
          .refine((f) => f.trim() !== "", "the folder needs a path")
          .describe("First folder (A) to compare: relative to the workspace root, absolute, or ~/... ."),
        b: z
          .string()
          .min(1)
          .max(MAX_PATH)
          .refine((f) => f.trim() !== "", "the folder needs a path")
          .describe("Second folder (B) to compare: relative to the workspace root, absolute, or ~/... ."),
        days: z.number().int().min(1).max(36500).optional().describe(`How many days back the period covers (default ${DEFAULT_COMPARE_FOLDERS_DAYS}).`),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ a, b, days }): Promise<CallToolResult> => {
      try {
        const home = os.homedir();
        const givenA = path.resolve(store.base, expandFolderInput(a, home));
        const givenB = path.resolve(store.base, expandFolderInput(b, home));
        const rootA = await store.resolveDir(givenA);
        const rootB = await store.resolveDir(givenB);
        const windowDays = days ?? DEFAULT_COMPARE_FOLDERS_DAYS;
        const now = Date.now();
        const cutoff = now - windowDays * 86_400_000;
        const read = async (given: string, root: string) => {
          const roots = sessionRoots(store.base, given, root);
          const found = await findSessions(roots, "auto");
          // Sessions whose last write is before the window cannot have been running inside it.
          const sessions = found.filter((s) => s.modified >= cutoff);
          const list = await listSessions(roots, { agent: "auto", limit: Infinity, sessions, promptCounts: true, fileEdits: true });
          return { root: given, rows: list.rows };
        };
        const [left, right] = await Promise.all([read(givenA, rootA), read(givenB, rootB)]);
        const comparison = buildCompareFolders(left, right, { days: windowDays, now, home });
        return { content: [{ type: "text", text: compareFoldersText(comparison) }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "top_commands",
    {
      title: "Most-run shell commands across agents",
      description:
        "The shell commands the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions recorded for this folder ran most over a period (default the last 30 days), grouped by the command's first word (the program name, after leading NAME=value environment assignments): " +
        "for each program how many times it ran, how many sessions ran it, and one example command line (secrets masked; the home folder written ~). Ranked by count, then program name; `limit` (1-100, default 20) caps the list. " +
        "Text-only; counts and one masked example per program only, never prompts, titles, file contents or other commands' arguments. Use it to see which tools your agents reach for.",
      inputSchema: z.object({
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
        days: z.number().int().min(1).max(36500).optional().describe(`How many days back the period covers (default ${DEFAULT_COMMANDS_DAYS}).`),
        agent: z
          .enum(["claude-code", "codex", "open-interpreter", "cursor", "gemini", "opencode", "mimocode", "copilot", "cline", "roo", "kilo", "aider", "zed", "continue", "vscode", "goose", "qwen", "kimi", "crush", "openhands", "codewhale", "omp", "forge", "pi", "janus", "reasonix", "freehand", "deepcode", "vibe", "amazon-q", "codebuff", "jcode", "qoder", "qodercn", "droid", "devin"])
          .optional()
          .describe("Only this agent's sessions. Default: every agent's."),
        limit: z.number().int().min(1).max(100).optional().describe(`How many programs to list (1-100, default ${DEFAULT_COMMANDS_LIMIT}).`),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ path: dir, days, agent, limit }): Promise<CallToolResult> => {
      try {
        const root = await store.resolveDir(dir);
        const roots = sessionRoots(store.base, dir, root);
        const chosen = agent ?? "auto";
        const windowDays = days ?? DEFAULT_COMMANDS_DAYS;
        const now = Date.now();
        const cutoff = now - windowDays * 86_400_000;
        const found = await findSessions(roots, chosen);
        // Sessions whose last write is before the window cannot have been running inside it.
        const sessions = found.filter((s) => s.modified >= cutoff);
        const list = await listSessions(roots, { agent: chosen, limit: Infinity, sessions, commandLines: true, home: os.homedir() });
        const result = buildCommands(list.rows, { agent: chosen, days: windowDays, now, limit: limit ?? DEFAULT_COMMANDS_LIMIT, home: os.homedir() });
        return { content: [{ type: "text", text: commandsText(result, path.basename(root)) }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "compare_agents",
    {
      title: "Compare two agents' activity",
      description:
        "Compare two agents' activity side by side in a folder over a period (default the last 30 days), across the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions recorded for this folder: " +
        "for each agent its sessions, prompts, files edited, commands, active days, tool calls, average session length and top files (up to 5, by sessions then edits); then the differences (A - B and which agent is larger for each metric) and the files edited by both agents (the shared files, with sessions in each). " +
        "Takes `a` and `b` as agent ids (claude-code, codex, gemini, ...) or names (Claude Code, Codex, ...); an unknown agent is an error listing the valid ones. An agent with no sessions in the period is shown as zeros. " +
        "Text-only; counts, agent names and file paths only, never prompts, titles, command lines or file contents; the home folder is written ~. Use it to see which of two agents did more work in a project, what each edited most and where they both worked.",
      inputSchema: z.object({
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
        a: z
          .string()
          .min(1)
          .max(64)
          .refine((v) => v.trim() !== "", "the agent cannot be blank")
          .describe("First agent (A): an agent id like claude-code, codex, gemini, or its name like Claude Code."),
        b: z
          .string()
          .min(1)
          .max(64)
          .refine((v) => v.trim() !== "", "the agent cannot be blank")
          .describe("Second agent (B): an agent id like claude-code, codex, gemini, or its name like Claude Code."),
        days: z.number().int().min(1).max(36500).optional().describe(`How many days back the period covers (default ${DEFAULT_COMPARE_AGENTS_DAYS}).`),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ path, a, b, days }): Promise<CallToolResult> => {
      try {
        const agentA = resolveAgentName(a, "A");
        const agentB = resolveAgentName(b, "B");
        const root = await store.resolveDir(path);
        const roots = sessionRoots(store.base, path, root);
        const home = os.homedir();
        const windowDays = days ?? DEFAULT_COMPARE_AGENTS_DAYS;
        const now = Date.now();
        const cutoff = now - windowDays * 86_400_000;
        const found = await findSessions(roots, "auto");
        // Sessions whose last write is before the window cannot have been running inside it.
        const sessions = found.filter((s) => s.modified >= cutoff);
        const list = await listSessions(roots, { agent: "auto", limit: Infinity, sessions, promptCounts: true, fileEdits: true });
        const comparison = buildCompareAgents(root, list.rows, agentA, agentB, { days: windowDays, now, home });
        return { content: [{ type: "text", text: compareAgentsText(comparison, scrub(root, home)) }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "activity_heatmap",
    {
      title: "When your agents work: activity by weekday and hour",
      description:
        "When your agents work: over a period (default the last 30 days), the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions recorded for this folder, counted once at each session's local start time by weekday (Mon-Sun) and hour of day (00-23, local time): " +
        "a 7x24 grid with a scale legend (· for 0, then four shades by quartile of the busiest cell), totals per weekday and hour, and the busiest hour and weekday. " +
        "Text-only; counts and times only, never prompts, titles, file paths or command lines. Use it to see when agents are most active.",
      inputSchema: z.object({
        path: z.string().max(MAX_PATH).optional().describe(PATH_DESCRIPTION),
        days: z.number().int().min(1).max(36500).optional().describe(`How many days back the period covers (default ${DEFAULT_HEATMAP_DAYS}).`),
        agent: z
          .enum(["claude-code", "codex", "open-interpreter", "cursor", "gemini", "opencode", "mimocode", "copilot", "cline", "roo", "kilo", "aider", "zed", "continue", "vscode", "goose", "qwen", "kimi", "crush", "openhands", "codewhale", "omp", "forge", "pi", "janus", "reasonix", "freehand", "deepcode", "vibe", "amazon-q", "codebuff", "jcode", "qoder", "qodercn", "droid", "devin"])
          .optional()
          .describe("Only this agent's sessions. Default: every agent's."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ path, days, agent }): Promise<CallToolResult> => {
      try {
        const root = await store.resolveDir(path);
        const roots = sessionRoots(store.base, path, root);
        const chosen = agent ?? "auto";
        const windowDays = days ?? DEFAULT_HEATMAP_DAYS;
        const now = Date.now();
        const cutoff = now - windowDays * 86_400_000;
        const found = await findSessions(roots, chosen);
        const sessions = found.filter((s) => s.modified >= cutoff);
        const list = await listSessions(roots, { agent: chosen, limit: Infinity, sessions });
        const heatmap = buildHeatmap(list.rows, { agent: chosen, days: windowDays, now });
        return { content: [{ type: "text", text: heatmapText(heatmap, basename(root)) }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "projects",
    {
      title: "Folders your agents worked in, ranked",
      description:
        "Which folders your agents worked in on this machine, ranked, over a period (default the last 30 days): every folder with sessions from the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions recorded anywhere on this machine, with its sessions, prompts, files edited, commands, last activity (relative) and agents seen (with session counts). " +
        "Ranked by sessions, then last activity; `limit` (1-100, default 20) caps the list and `agent` keeps one agent's sessions. Cursor's transcripts do not name their folder and Aider's history has no list of repositories, so neither is counted here. " +
        "Text-only; counts, agent names and folder paths only, never prompts, titles, command lines or file contents; the home folder is written ~. Use it to see which projects got the most agent work on this machine.",
      inputSchema: z.object({
        days: z.number().int().min(1).max(36500).optional().describe(`How many days back the period covers (default ${DEFAULT_PROJECTS_DAYS}).`),
        agent: z
          .enum(["claude-code", "codex", "open-interpreter", "cursor", "gemini", "opencode", "mimocode", "copilot", "cline", "roo", "kilo", "aider", "zed", "continue", "vscode", "goose", "qwen", "kimi", "crush", "openhands", "codewhale", "omp", "forge", "pi", "janus", "reasonix", "freehand", "deepcode", "vibe", "amazon-q", "codebuff", "jcode", "qoder", "qodercn", "droid", "devin"])
          .optional()
          .describe("Only this agent's sessions. Default: every agent's."),
        limit: z.number().int().min(MIN_PROJECTS_LIMIT).max(MAX_PROJECTS_LIMIT).optional().describe(`How many folders to list (1-100, default ${DEFAULT_PROJECTS_LIMIT}).`),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ days, agent, limit }): Promise<CallToolResult> => {
      try {
        const report = await projectsForMachine({ days: days ?? DEFAULT_PROJECTS_DAYS, agent: agent ?? "auto", limit: limit ?? DEFAULT_PROJECTS_LIMIT });
        return { content: [{ type: "text", text: projectsText(report) }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "compare_sessions",
    {
      title: "Compare two sessions",
      description:
        "Compare two agent sessions side by side, across the Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI: " +
        "for each its agent, title, folder, time range, prompt count, files edited, files its shell commands changed (from git), commands run and risky commands (masked); then what differs (files, files changed by commands and commands only one has, the prompt count difference, and whether one continues the other: same agent and same folder); " +
        "then the overlaps: files edited by both, files changed by commands by both, masked commands both ran, and how long both were running at once. " +
        "Takes `a` and `b`: session ids or id prefixes of 4+ characters, looked up across every folder on this machine (so a Codex session in one project can be compared with a Claude Code session in another), " +
        "or, with `path`, in that folder: also `latest` and the numbers `session_recap` lists. An unknown id is an error listing the newest sessions; a prefix that matches several sessions is an error listing them with their folders; the same id twice shows no differences. " +
        `Text-only; every list is cut at ${COMPARE_SESSIONS_MAX_ITEMS} items with the full count shown. Paths, counts, masked command lines and the agents' own titles only, never prompt text, tool outputs or file contents; the home folder is written ~. Use it to see whether two agents did the same work, which one touched more, and where they collided.`,
      inputSchema: z.object({
        a: z
          .string()
          .max(64)
          .regex(/^(latest|[1-9]\d{0,2}|[A-Za-z0-9][A-Za-z0-9-]{3,63})$/, "latest, a number from the list, a session id, or an id prefix of 4+ characters")
          .describe("First session (A): a session id or an id prefix of 4+ characters. With `path`, also `latest` or a number from the folder's session list."),
        b: z
          .string()
          .max(64)
          .regex(/^(latest|[1-9]\d{0,2}|[A-Za-z0-9][A-Za-z0-9-]{3,63})$/, "latest, a number from the list, a session id, or an id prefix of 4+ characters")
          .describe("Second session (B): a session id or an id prefix of 4+ characters. With `path`, also `latest` or a number from the folder's session list."),
        path: z
          .string()
          .max(MAX_PATH)
          .optional()
          .describe("Look the sessions up in this folder only (relative to the workspace root or absolute). Default: every folder on this machine, by id only."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ a, b, path }): Promise<CallToolResult> => {
      try {
        const home = os.homedir();
        let compared: CompareResult;
        let folderName: string | undefined;
        if (path !== undefined) {
          const root = await store.resolveDir(path);
          const roots = sessionRoots(store.base, path, root);
          const found = await findSessions(roots, "auto");
          const hint = "session_recap with session: list";
          const pickedA = await pickSession(found, a, root, hint, AGENT_LABELS.auto);
          const pickedB = await pickSession(found, b, root, hint, AGENT_LABELS.auto);
          const sideA = await loadCandidateSide({ session: pickedA, root });
          const sideB = await loadCandidateSide({ session: pickedB, root });
          compared = compareSides(sideA, sideB);
          folderName = basename(root);
        } else {
          for (const ref of [a, b]) {
            if (ref === "latest" || isSessionIndex(ref)) {
              throw new Error(`"${ref}" needs a folder: give \`path\` to use latest or a number from session_recap with session: list, or name the session by its id.`);
            }
          }
          const candidates = await machineSessions("auto");
          const pickedA = pickSessionById(candidates, a, "A");
          const pickedB = pickSessionById(candidates, b, "B");
          const sideA = await loadCandidateSide(pickedA);
          const sideB = await loadCandidateSide(pickedB);
          compared = compareSides(sideA, sideB);
        }
        const shown = (side: CompareSide): CompareSide => ({ ...side, folder: side.folder ? scrub(side.folder, home) : side.folder });
        const result = buildSessionsComparison({ ...compared, a: shown(compared.a), b: shown(compared.b) });
        return { content: [{ type: "text", text: compareSessionsText(result, folderName, { maxItems: COMPARE_SESSIONS_MAX_ITEMS }) }] };
      } catch (error) {
        return failure(error instanceof Error ? new Error(toolWords(error.message)) : error);
      }
    },
  );

  // App-only tools: the view calls them; a host that hides them from the model never offers them.
  if (!deps.noAppTools) {
    registerAppTool(
      server,
      "atlas_data",
      {
        title: "Atlas data",
        description: "Internal: returns map data for the Vibe Atlas view.",
        inputSchema: z.object({
          // The `ref` of an earlier reply (relative to the workspace root, or an opaque handle);
          // a path relative to the root or absolute works too.
          path: z.string().max(MAX_PATH).optional(),
          highlights_only: z.boolean().optional(),
          rescan: z.boolean().optional(),
          // The `rev` of the caller's last reply. While nothing changed, the reply is
          // `{ notModified: true, rev }` instead of the same data again (see revision.ts).
          since: z.string().max(200).optional(),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
        _meta: { ui: { resourceUri: RESOURCE_URI, visibility: ["app"] } },
      },
      async ({ path, highlights_only, rescan, since }): Promise<CallToolResult> => {
        try {
          const root = await store.resolveDir(path);
          // How the view names this folder in its next calls, and whether files are watched.
          const live = deps.liveMode?.();
          const about: Record<string, unknown> = { ref: store.refOf(root), ...(live ? { live } : {}) };
          if (highlights_only) {
            const { highlights, rev } = store.revisedHighlights(root);
            // The view has the ref from the full reply: an idle poll stays as small as it was.
            if (since === rev) return notModified({ root, rev, ...(live ? { live } : {}) });
            return { content: [{ type: "text", text: `${highlights.length} highlights` }], structuredContent: { root, highlights, rev, ...about } };
          }
          const started = performance.now();
          const { snapshot, filesRev, highlightsRev } = await store.revisedSnapshot(root, rescan ?? false);
          const rev = mapRevision(filesRev, highlightsRev);
          // The server's own time (a scan): the view does not take it for a person approving the call.
          about.ms = Math.round(performance.now() - started);
          const known = splitMapRevision(since);
          if (known.files === filesRev) {
            // Same files: send only what moved. Highlights ride along when they changed, so a
            // host that strips `_meta` (and reads the map after every result) stays small too.
            const moved = known.highlights === highlightsRev ? {} : { highlights: snapshot.highlights };
            return notModified({ root, rev, scannedAt: snapshot.scannedAt, ...moved, ...about });
          }
          return {
            content: [{ type: "text", text: `${snapshot.totals.files} files` }],
            structuredContent: { snapshot, rev, ...about } as Record<string, unknown>,
          };
        } catch (error) {
          return failure(error);
        }
      },
    );

    registerAppTool(
      server,
      "file_preview",
      {
        title: "File preview",
        description: "Internal: returns the first lines of a file for the Vibe Atlas detail panel.",
        inputSchema: z.object({ path: z.string().max(MAX_PATH).optional(), file: z.string().max(MAX_PATH) }),
        annotations: { readOnlyHint: true, openWorldHint: false },
        _meta: { ui: { resourceUri: RESOURCE_URI, visibility: ["app"] } },
      },
      async ({ path, file }): Promise<CallToolResult> => {
        try {
          const root = await store.resolveDir(path);
          const preview = await store.preview(root, file);
          return {
            content: [{ type: "text", text: preview.binary ? "(binary file)" : preview.lines.join("\n") }],
            structuredContent: { ...preview },
          };
        } catch (error) {
          return failure(error);
        }
      },
    );
  }

  registerAppResource(
    server,
    "Vibe Atlas",
    RESOURCE_URI,
    { mimeType: RESOURCE_MIME_TYPE, description: "Interactive codebase map" },
    async () => ({
      contents: [{ uri: RESOURCE_URI, mimeType: RESOURCE_MIME_TYPE, text: await deps.loadUi() }],
    }),
  );

  return server;
}
