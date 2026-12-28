/**
 * Vibe Atlas entry point.
 *
 *   vibe-atlas                 MCP server over stdio (what MCP clients launch)
 *   vibe-atlas --http          MCP server over Streamable HTTP on 127.0.0.1:--port (default 3001);
 *                              no browser origin may call it unless --allow-origin names it
 *   vibe-atlas scan [dir]      print a text summary and exit (add --json for the full snapshot)
 *   vibe-atlas open [dir]      serve the map to a browser tab and print its URL
 *   vibe-atlas recap [dir] [n] what a Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session there touched (--open: on the map;
 *                              --export: one HTML file to share)
 *   vibe-atlas sessions [dir]  the folder's agent sessions, newest first (--open: browse them on the map;
 *                              --csv: the table as CSV for a spreadsheet)
 *   vibe-atlas search <query>  find a word across the sessions on this machine (--folder: one folder's;
 *                              --html, --md: the ranked hits as a file to share)
 *   vibe-atlas export [session-id|latest] [--folder <dir>]  a session's recap or the folder's
 *                              activity overview as Markdown, one HTML file (--html) or JSON (--json)
 *   vibe-atlas files [dir]     the files agents edited most in the folder (--days, --agent, --limit, --json)
 *   vibe-atlas file-history <path> [--folder <dir>]  who touched a file, and when: every session that
 *                              edited it, read it or changed it by a command, oldest first
 *                              (--agent, --json)
 *   vibe-atlas commands [dir]  the shell commands agents ran most in the folder, grouped by program
 *                              (--days, --agent, --limit, --json)
 *   vibe-atlas digest [dir]    what happened across agents in a period as text, JSON or a file (--html, --md)
 *   vibe-atlas report [dir]    one folder report: stats, timeline, top files and sessions (--html, --md, --json)
 *   vibe-atlas weekly [dir]    this week at a glance: sessions per day, agents seen, files touched,
 *                              top commands and highlights (--days, --agent, --html, --md, --json)
 *   vibe-atlas overlaps [dir]  files two or more agents worked on in the same period (--days, --min-agents, --json)
 *   vibe-atlas heatmap [dir]   when your agents work: sessions by weekday and hour over a period (--days, --agent, --json)
 *   vibe-atlas compare <A> <B> compare two sessions of a folder side by side (--folder, --json)
 *   vibe-atlas compare-sessions <A> <B>  compare two sessions side by side by id, anywhere on this
 *                              machine, and where they overlap (--folder, --json, --md, --html)
 *   vibe-atlas import <file.json>  read a saved JSON export back (a session comparison or an
 *                              export document) and write it again as Markdown or one HTML file
 *   vibe-atlas compare-folders <A> <B>  compare two folders' agent activity side by side (--days, --json)
 *   vibe-atlas compare-agents <A> <B> [folder]  compare two agents' activity side by side in a folder (--days, --json)
 *   vibe-atlas agent-report <agent> [folder]  one agent's habits: sessions, active days, prompts, top
 *                              files, top commands, risky commands, first/last activity (--days, --limit, --json)
 *   vibe-atlas agents [--json] which agents Vibe Atlas reads are on this machine: sessions found
 *                              (all folders), newest session time, and whether setup --write has a
 *                              config entry for each (counts, times and labels only)
 *   vibe-atlas projects [--days N] [--agent A] [--limit N] [--json]
 *                              which folders your agents worked in, ranked: every folder with
 *                              sessions on this machine (--days, --agent, --limit, --json)
 *   vibe-atlas doctor [dir]    is my setup healthy? Each agent's config file: exists, parses, has
 *                              a vibe-atlas entry that points at something that exists; the data
 *                              folder exists. Read-only (--json: { ok, issues, agents })
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import readline from "node:readline/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextFunction, Request, Response } from "express";
import { HELP, parseArgs, UsageError } from "./cli.ts";
import { openHints, startCompanion, type Companion, type LiveModeName, type SessionsApi } from "./companion.ts";
import { rankHotspots, summarize, summaryText } from "./insights.ts";
import { liveOff, startLiveWatch, type LiveWatch } from "./live-watch.ts";
import { installHttpAccess, resolveToken } from "./http-access.ts";
import { VERSION } from "./version.ts";
import { stopGit } from "./scanner.ts";
import { parseSince, isSessionIndex, pickSession, recapFocus, recapHighlights, recapText, type SessionFile } from "./session-recap.ts";
import { ago, AGENT_LABELS, findSessions, nearestSessionFolder, newestSessionFolders, type AgentChoice } from "./sessions.ts";
import { replayLine } from "./session-timeline.ts";
import { codexTitles, listSessions, sessionRow, sessionsText, type SessionList, type SessionRow } from "./session-list.ts";
import { sessionsCsv } from "./session-csv.ts";
import { buildTimeline, timelineHtml, timelineMarkdown, timelineText } from "./activity-timeline.ts";
import { searchHtml, searchMarkdown, searchSessions, searchText } from "./session-search.ts";
import { buildStats, statsText } from "./activity-stats.ts";
import { buildHeatmap, DEFAULT_HEATMAP_DAYS, heatmapText } from "./activity-heatmap.ts";
import { buildFiles, filesText } from "./activity-files.ts";
import { buildFileHistory, fileHistoryText, PROMPT_SNIPPET_MAX } from "./activity-file-history.ts";
import { buildCommands, commandsText, DEFAULT_COMMANDS_DAYS } from "./activity-commands.ts";
import { buildOverviewExport, buildSessionExport, exportHtmlDoc, exportMarkdownDoc, type ExportDoc } from "./export-doc.ts";
import { buildDigest, DEFAULT_DIGEST_DAYS, digestHtml, digestMarkdown, digestText } from "./activity-digest.ts";
import { buildReport, DEFAULT_REPORT_DAYS, reportHtml, reportMarkdown } from "./activity-report.ts";
import { buildWeekly, DEFAULT_WEEKLY_DAYS, weeklyHtml, weeklyMarkdown, weeklyText } from "./activity-weekly.ts";
import { buildOverlaps, DEFAULT_OVERLAPS_DAYS, DEFAULT_MIN_AGENTS, overlapsText } from "./activity-overlaps.ts";
import { buildCompareFolders, compareFoldersText, DEFAULT_COMPARE_FOLDERS_DAYS, expandFolderInput } from "./activity-compare-folders.ts";
import { buildCompareAgents, compareAgentsText, DEFAULT_COMPARE_AGENTS_DAYS, resolveAgentName, resolveReportAgent } from "./activity-compare-agents.ts";
import { buildAgentReport, agentReportText } from "./activity-agent-report.ts";
import { buildSessionsComparison, compareHtml, compareMarkdown, compareSessionsText, compareSides, compareText, isSessionPath, loadCandidateSide, loadCompareSide, pickSessionById, type CompareResult, type CompareSide, type SessionCandidate } from "./session-compare.ts";
import { importHtml, importMarkdown, importWhat, parseAtlasExport, readAtlasExportFile } from "./export-import.ts";
import { agentsText, buildAgentsReport } from "./agent-list.ts";
import { DEFAULT_PROJECTS_DAYS, DEFAULT_PROJECTS_LIMIT, machineSessions, projectsForMachine, projectsText } from "./activity-projects.ts";
import { buildDoctorReport, doctorText, showHome } from "./doctor.ts";
import { exportHtml, scrub } from "./recap-export.ts";
import { exportMarkdown } from "./recap-markdown.ts";
import { gitRunner, runRecap, type RecapRun } from "./recap-run.ts";
import { AtlasStore } from "./store.ts";
import { setupInput, setupText } from "./setup.ts";
import { findOnPath, runSetupWrite } from "./setup-write.ts";

/** Finds the bundled UI: next to the built server, or in the frontend build when run from source. */
function uiLoader(): () => Promise<string> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, "ui", "atlas.html"),
    path.join(here, "..", "dist", "ui", "atlas.html"),
    path.join(here, "..", "..", "frontend", "dist", "index.html"),
  ];
  let cached: string | undefined;
  return async () => {
    if (cached !== undefined && process.env.NODE_ENV !== "development") return cached;
    for (const candidate of candidates) {
      try {
        cached = await fs.readFile(candidate, "utf8");
        return cached;
      } catch {
        // not at this location: try the next candidate
      }
    }
    throw new Error("The Vibe Atlas UI bundle is missing. Run `bun run build` in the project root.");
  };
}

/**
 * Live mode: files pulse on the map as they change on disk (`live-watch.ts`). The store keeps the
 * pulses; the view reads them with the agent's highlights. `VIBE_ATLAS_LIVE_MODE=poll` forces
 * the polling watcher (for tests and file systems where events are unreliable).
 */
async function startLive(store: AtlasStore): Promise<LiveWatch> {
  const forced = process.env.VIBE_ATLAS_LIVE_MODE;
  return startLiveWatch({
    root: store.base,
    mode: forced === "poll" || forced === "events" ? forced : "auto",
    onChanges: (paths) => store.addLiveChanges(paths),
    onStale: () => store.invalidate(),
    log: (text) => process.stderr.write(`vibe-atlas: ${text}\n`),
  }).catch((error: unknown) => liveOff((error as Error).message));
}

function liveLine(live: LiveWatch | null): string {
  if (!live) return "";
  if (live.mode === "off") return `Live mode is off: ${live.reason ?? "no watcher available"}.\n`;
  return `Live mode: files pulse as they change (${live.mode === "events" ? "file events" : "polling git status"}; --no-live turns it off).\n`;
}

/** The lines that name the folders with the newest sessions, for a folder that has none ("" when there are none). */
async function elsewhereHint(agent: AgentChoice): Promise<string> {
  const folders = await newestSessionFolders(agent).catch(() => []);
  if (folders.length === 0) return "";
  const lines = folders.map((f) => `  ${f.dir}  (${AGENT_LABELS[f.agent]}, ${ago(f.modified)})`);
  return `\nThe newest sessions on this machine ran in:\n${lines.join("\n")}\nRecap one with: vibe-atlas recap <folder>\n`;
}

/**
 * Writes a document a command asked for (`--html`, `--md`, `--export`): a target that cannot be
 * written is a plain sentence naming the file, never Node's `EISDIR: illegal operation on a
 * directory, open '/...'` with a raw local path. The document is written whole to a temporary file
 * beside the target and renamed into place, so a failed write (a full disk, a permission change,
 * a crash part-way) never leaves a half-written target and never replaces a good copy with part
 * of a new one.
 */
async function writeDocument(target: string, body: string): Promise<void> {
  const home = os.homedir();
  const shown = showHome(target, home);
  const temp = `${target}.vibe-atlas-${process.pid}-${Date.now().toString(36)}.tmp`;
  const write = async (): Promise<void> => {
    const existing = await fs.stat(target).catch(() => null);
    if (existing?.isDirectory()) throw new Error(`Cannot write ${shown}: that is a folder. Name a file, such as report.html.`);
    // Keep the permissions of the file being replaced (`writeFile` only applies `mode` on creation).
    const mode = existing?.isFile() ? existing.mode & 0o777 : undefined;
    await fs.writeFile(temp, body, mode === undefined ? undefined : { mode });
    if (mode !== undefined) await fs.chmod(temp, mode).catch(() => {});
    await fs.rename(temp, target);
  };
  try {
    await write();
  } catch (error) {
    // A failed write may have left the temporary file behind: remove it (never the target).
    await fs.unlink(temp).catch(() => {});
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT") throw new Error(`Cannot write ${shown}: there is no folder with that name. Create it first, or name a file in a folder that exists.`);
    if (code === "EACCES" || code === "EPERM") throw new Error(`Cannot write ${shown}: permission denied. Choose a file you can write.`);
    if (code === "EISDIR") throw new Error(`Cannot write ${shown}: that is a folder. Name a file, such as report.html.`);
    if (code === "ENOTDIR") throw new Error(`Cannot write ${shown}: part of that path is a file, not a folder.`);
    if (code === "ENOSPC") throw new Error(`Cannot write ${shown}: the disk is full.`);
    // A sentence the writer threw (the folder check above) is already plain: keep it.
    if ((error as Error | null)?.message?.startsWith("Cannot write ")) throw error;
    throw new Error(`Cannot write ${shown}${code ? ` (${code})` : ""}.`);
  }
}

async function main(): Promise<void> {
  let args;
  try {
    args = parseArgs(process.argv.slice(2), process.env);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`vibe-atlas: ${error.message}\nRun vibe-atlas --help for usage.\n`);
    process.exitCode = 2;
    return;
  }
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }
  if (args.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (args.command === "setup") {
    // Print only: no scan, no server. The project must exist, or every printed line would fail.
    const project = path.resolve(args.dir ?? args.root);
    if (!(await fs.stat(project).catch(() => null))?.isDirectory()) {
      throw new Error(`Directory not found: ${project}. Give your project's folder: vibe-atlas setup <dir>.`);
    }
    const input = setupInput(fileURLToPath(import.meta.url), project);
    if (!args.setupWrite) {
      process.stdout.write(setupText(input));
      return;
    }
    const interactive = process.stdin.isTTY && process.stdout.isTTY;
    process.exitCode = await runSetupWrite({
      ...args.setupWrite,
      yes: args.yes === true,
      global: args.global === true,
      vscodeFile: args.vscodeFile,
      editor: args.editor,
      input,
      home: os.homedir(),
      env: process.env,
      out: (text) => process.stdout.write(text),
      confirm: interactive
        ? async (question) => {
            const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
            try {
              return /^y(es)?$/i.test((await rl.question(question)).trim());
            } finally {
              rl.close();
            }
          }
        : null,
      claude: {
        find: (env, platform) => findOnPath("claude", env, platform),
        run: (exe, cliArgs, env) => {
          const result = spawnSync(exe, cliArgs, { env, encoding: "utf8", timeout: 120_000 });
          return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? (result.error ? String(result.error) : "") };
        },
      },
    });
    return;
  }
  const scan = { maxFiles: args.maxFiles, churnDays: args.churnDays };
  for (const key of Object.keys(scan) as (keyof typeof scan)[]) if (scan[key] === undefined) delete scan[key];

  // `search` reads transcripts only: no scan, no git, no map, so it returns before the store exists.
  if (args.command === "search") {
    const result = await searchSessions({
      query: args.query ?? "",
      agent: args.agent ?? "auto",
      ...(args.folder !== undefined ? { folder: path.resolve(args.folder) } : {}),
      ...(args.limit !== undefined ? { limit: args.limit } : {}),
    });
    if (args.htmlFile !== undefined || args.mdFile !== undefined) {
      // The same ranked hits as a file to share: a self-contained HTML page, or Markdown.
      const target = path.resolve((args.htmlFile ?? args.mdFile)!);
      const html = args.htmlFile !== undefined;
      const body = html ? searchHtml(result, { version: VERSION }) : searchMarkdown(result, { version: VERSION });
      await writeDocument(target, body);
      const kind = html ? "one self-contained HTML file (inline CSS, no scripts, loads nothing)" : "Markdown";
      process.stdout.write(
        `Wrote ${target} (${Math.max(1, Math.round(body.length / 1024))} KB): the search results as ${kind}. Ranked hits with agent, session, time, title and the masked matching snippet; secrets masked; the home folder written ~.\n`,
      );
      return;
    }
    process.stdout.write(args.json ? `${JSON.stringify(result)}\n` : `${searchText(result)}\n`);
    return;
  }

  // `import <file.json>` reads one saved JSON export only: no scan, no git, no transcripts, no map.
  // The object read back is the one the export wrote; the page is rendered from it, not re-planned.
  if (args.command === "import") {
    const home = os.homedir();
    const source = path.resolve(expandFolderInput(args.importFile!, home));
    const stat = await fs.stat(source).catch(() => null);
    if (!stat) throw new Error(`Import file not found: ${showHome(source, home)}. Check the path in vibe-atlas import <file.json>.`);
    if (!stat.isFile()) throw new Error(`Not a file: ${showHome(source, home)}. Give a Vibe Atlas JSON export: the output of vibe-atlas compare-sessions <A> <B> --json or vibe-atlas export --json.`);
    let imported;
    try {
      imported = parseAtlasExport(await readAtlasExportFile(source));
    } catch (error) {
      throw new Error(`${showHome(source, home)}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (args.json) {
      process.stdout.write(`${JSON.stringify(imported.doc)}\n`);
      return;
    }
    const what = importWhat(imported);
    const file = args.htmlFile ?? args.mdFile;
    if (file === undefined) {
      process.stdout.write(importMarkdown(imported, { version: VERSION, home }));
      return;
    }
    const target = path.resolve(file);
    const html = args.htmlFile !== undefined;
    const body = html ? importHtml(imported, { version: VERSION, home }) : importMarkdown(imported, { version: VERSION, home });
    await writeDocument(target, body);
    const kind = html ? "one self-contained HTML file (inline CSS, no scripts, loads nothing)" : "Markdown";
    const privacy = imported.kind === "comparison" ? "Paths, counts and masked commands only; secrets masked." : "Paths, counts, flags and times only; secrets masked.";
    process.stdout.write(`Wrote ${target} (${Math.max(1, Math.round(body.length / 1024))} KB): ${what} from ${showHome(source, home)} as ${kind}. ${privacy}\n`);
    return;
  }

  // `agents` reads session folders and setup's config files only: no scan, no git, no map.
  if (args.command === "agents") {
    const report = await buildAgentsReport();
    process.stdout.write(args.json ? `${JSON.stringify(report)}\n` : `${agentsText(report)}\n`);
    return;
  }

  // `projects` walks every folder's sessions on this machine: no scan, no git, no map.
  if (args.command === "projects") {
    const report = await projectsForMachine({ days: args.days ?? DEFAULT_PROJECTS_DAYS, agent: args.agent ?? "auto", limit: args.limit ?? DEFAULT_PROJECTS_LIMIT });
    process.stdout.write(args.json ? `${JSON.stringify(report)}\n` : `${projectsText(report)}\n`);
    return;
  }

  // `compare-folders <A> <B>` reads two folders' sessions only: no scan, no git, no map. A missing
  // folder is an error; a folder with no sessions in the period is reported as zeros.
  if (args.command === "compare-folders") {
    const home = os.homedir();
    const base = args.folder !== undefined ? path.resolve(expandFolderInput(args.folder, home)) : process.cwd();
    const resolveFolder = async (input: string, label: "A" | "B"): Promise<string> => {
      const resolved = path.resolve(base, expandFolderInput(input, home));
      const stat = await fs.stat(resolved).catch(() => null);
      if (!stat) throw new Error(`Folder ${label} not found: ${showHome(resolved, home)}. Check the path in vibe-atlas compare-folders <A> <B>.`);
      if (!stat.isDirectory()) throw new Error(`Not a folder: ${showHome(resolved, home)} (folder ${label}).`);
      return resolved;
    };
    const [rootA, rootB] = await Promise.all([resolveFolder(args.compareFolders![0], "A"), resolveFolder(args.compareFolders![1], "B")]);
    const days = args.days ?? DEFAULT_COMPARE_FOLDERS_DAYS;
    const now = Date.now();
    const cutoff = now - days * 86_400_000;
    const read = async (root: string) => {
      const real = await fs.realpath(root).catch(() => root);
      const roots = [...new Set([root, real])];
      const found = await findSessions(roots, "auto");
      // Sessions whose last write is before the window cannot have been running inside it.
      const sessions = found.filter((s) => s.modified >= cutoff);
      const list = await listSessions(roots, { agent: "auto", limit: Infinity, sessions, promptCounts: true, fileEdits: true });
      return { root, rows: list.rows };
    };
    const [a, b] = await Promise.all([read(rootA), read(rootB)]);
    const result = buildCompareFolders(a, b, { days, now, home });
    process.stdout.write(args.json ? `${JSON.stringify(result)}\n` : `${compareFoldersText(result)}\n`);
    return;
  }

  // `compare-sessions <A> <B> [--folder <dir>]` looks two sessions up by id: in `--folder`
  // (the same walk and picks as compare), or across every folder on this machine. Reads the
  // transcripts (and each session's folder's git for command changes) only: no scan, no map.
  if (args.command === "compare-sessions") {
    const home = os.homedir();
    const [refA, refB] = args.compareSessions!;
    // The session's folder goes through `scrub` when shown: the home folder is written `~`.
    const finish = async (compared: CompareResult, folderName?: string): Promise<void> => {
      const shown = (side: CompareSide): CompareSide => ({ ...side, folder: side.folder ? scrub(side.folder, home) : side.folder });
      const result = buildSessionsComparison({ ...compared, a: shown(compared.a), b: shown(compared.b) });
      const file = args.htmlFile ?? args.mdFile;
      if (file !== undefined) {
        // The document is rendered from the same object --json prints (already scrubbed), so an
        // `import` of the JSON gives back the same page.
        const target = path.resolve(file);
        const html = args.htmlFile !== undefined;
        const body = html ? compareHtml(result, { version: VERSION, home }) : compareMarkdown(result, { version: VERSION, home });
        await writeDocument(target, body);
        const kind = html ? "one self-contained HTML file (inline CSS, no scripts, loads nothing)" : "Markdown";
        process.stdout.write(`Wrote ${target} (${Math.max(1, Math.round(body.length / 1024))} KB): the session comparison as ${kind}. Paths, counts and masked commands only; secrets masked; the home folder written ~.\n`);
        return;
      }
      process.stdout.write(args.json ? `${JSON.stringify(result)}\n` : `${compareSessionsText(result, folderName)}\n`);
    };
    const load = loadCandidateSide;
    if (args.folder !== undefined) {
      // In one folder, as `compare`: numbers, ids, id prefixes and transcript paths; a subfolder
      // of where the agent ran uses the nearest folder above with sessions, as recap does.
      let base = path.resolve(expandFolderInput(args.folder, home));
      const stat = await fs.stat(base).catch(() => null);
      if (!stat) throw new Error(`Folder not found: ${showHome(base, home)}. Check the path in vibe-atlas compare-sessions <A> <B> --folder <dir>.`);
      if (!stat.isDirectory()) throw new Error(`Not a folder: ${showHome(base, home)}.`);
      let real = await fs.realpath(base).catch(() => base);
      let roots = [...new Set([base, real])];
      let found = await findSessions(roots, "auto");
      // Only two transcript paths can do without a folder's session list; an id (or a number, or
      // latest) beside a path still needs the nearest folder above with sessions.
      if (found.length === 0 && !(isSessionPath(refA) && isSessionPath(refB))) {
        const above = await nearestSessionFolder(base, "auto");
        if (above) {
          process.stderr.write(`No session was started in ${path.basename(base)}; using the nearest folder above with sessions: ${above}\n`);
          base = above;
          real = await fs.realpath(base).catch(() => base);
          roots = [...new Set([base, real])];
          found = await findSessions(roots, "auto");
        }
      }
      const pickedA = await pickSession(found, refA, base, undefined, AGENT_LABELS.auto);
      const pickedB = await pickSession(found, refB, base, undefined, AGENT_LABELS.auto);
      const a = await load({ session: pickedA, root: base });
      const b = await load({ session: pickedB, root: base });
      await finish(compareSides(a, b), path.basename(base));
      return;
    }
    // Every folder on this machine: ids, or id prefixes of 4+ characters (no numbers or paths).
    const candidates = await machineSessions("auto");
    const pick = (ref: string, side: "A" | "B"): SessionCandidate => {
      const wanted = ref.trim();
      if (isSessionIndex(wanted)) throw new Error(`Session number "${wanted}" needs a folder: vibe-atlas compare-sessions <A> <B> --folder <dir>.`);
      if (isSessionPath(wanted)) throw new Error(`A transcript path needs --folder <dir>: vibe-atlas compare-sessions <A> <B> --folder <dir>.`);
      return pickSessionById(candidates, wanted, side);
    };
    const pickedA = pick(refA, "A");
    const pickedB = pick(refB, "B");
    const a = await load(pickedA);
    const b = await load(pickedB);
    await finish(compareSides(a, b));
    return;
  }

  // `compare-agents <A> <B> [folder]` reads one folder's sessions only: no scan, no git, no map.
  // An unknown agent or a missing folder is an error; no sessions in the period is zeros.
  if (args.command === "compare-agents") {
    const home = os.homedir();
    const agentA = resolveAgentName(args.compareAgents![0], "A");
    const agentB = resolveAgentName(args.compareAgents![1], "B");
    const shown = args.dir ?? args.root;
    const folder = path.resolve(expandFolderInput(shown, home));
    const stat = await fs.stat(folder).catch(() => null);
    if (!stat) throw new Error(`Folder not found: ${showHome(folder, home)}. Check the path in vibe-atlas compare-agents <A> <B> [folder].`);
    if (!stat.isDirectory()) throw new Error(`Not a folder: ${showHome(folder, home)}.`);
    const days = args.days ?? DEFAULT_COMPARE_AGENTS_DAYS;
    const now = Date.now();
    const cutoff = now - days * 86_400_000;
    const real = await fs.realpath(folder).catch(() => folder);
    const roots = [...new Set([folder, real])];
    const found = await findSessions(roots, "auto");
    // Sessions whose last write is before the window cannot have been running inside it.
    const sessions = found.filter((s) => s.modified >= cutoff);
    const list = await listSessions(roots, { agent: "auto", limit: Infinity, sessions, promptCounts: true, fileEdits: true });
    const result = buildCompareAgents(folder, list.rows, agentA, agentB, { days, now, home });
    process.stdout.write(args.json ? `${JSON.stringify(result)}\n` : `${compareAgentsText(result, scrub(folder, home))}\n`);
    return;
  }

  // `agent-report <agent> [folder]` reads one folder's sessions only: no scan, no git, no map.
  // An unknown agent or a missing folder is an error; no sessions in the period is zeros.
  if (args.command === "agent-report") {
    const home = os.homedir();
    const agent = resolveReportAgent(args.agentReport!);
    const shown = args.dir ?? args.root;
    const folder = path.resolve(expandFolderInput(shown, home));
    const stat = await fs.stat(folder).catch(() => null);
    if (!stat) throw new Error(`Folder not found: ${showHome(folder, home)}. Check the path in vibe-atlas agent-report <agent> [folder].`);
    if (!stat.isDirectory()) throw new Error(`Not a folder: ${showHome(folder, home)}.`);
    const days = args.days ?? null;
    const now = Date.now();
    const cutoff = days !== null ? now - days * 86_400_000 : undefined;
    const real = await fs.realpath(folder).catch(() => folder);
    const roots = [...new Set([folder, real])];
    const found = await findSessions(roots, agent);
    // Sessions whose last write is before the window cannot have been running inside it.
    const sessions = cutoff === undefined ? found : found.filter((s) => s.modified >= cutoff);
    const list = await listSessions(roots, {
      agent,
      limit: Infinity,
      sessions,
      promptCounts: true,
      fileEdits: true,
      commandLines: true,
      riskyCommands: true,
    });
    const result = buildAgentReport(folder, list.rows, agent, { days, now, ...(args.limit !== undefined ? { limit: args.limit } : {}), home });
    process.stdout.write(args.json ? `${JSON.stringify(result)}\n` : `${agentReportText(result, scrub(folder, home))}\n`);
    return;
  }

  // `doctor` reads setup's config files and stats the data folder only: no scan, no git, no map,
  // and nothing is written.
  if (args.command === "doctor") {
    const home = os.homedir();
    const folder = path.resolve(args.dir ?? args.root);
    const report = buildDoctorReport({ home, env: process.env, project: folder });
    const exists = (await fs.stat(folder).catch(() => null))?.isDirectory() === true;
    process.stdout.write(args.json ? `${JSON.stringify(report)}\n` : `${doctorText(report, { path: showHome(folder, home), exists })}\n`);
    return;
  }

  // `recap <id prefix>`: a session id, when no folder of that name is here.
  if (args.command === "recap" && args.dir && args.session === undefined && /^[0-9a-f][0-9a-f-]{3,63}$/i.test(args.dir)) {
    if (!(await fs.stat(args.dir).catch(() => null))) {
      args.session = args.dir;
      args.dir = undefined;
    }
  }
  // `scan`, `open`, `recap`, `sessions` and `compare` take the directory itself as the workspace root.
  // `compare` and `file-history` name it with `--folder` (default: the current folder).
  const dirArg = args.command === "compare" || args.command === "file-history" ? args.folder : args.dir;
  let base = args.command === "serve" ? args.root : path.resolve(dirArg ?? args.root);
  // `recap`, `sessions` or `compare` in a subfolder of where the agent was started: no session is
  // filed under the subfolder itself, so use the nearest folder above that has one, and say so.
  const sessionPath =
    args.command === "compare"
      ? args.compare!.some((ref) => ref.endsWith(".jsonl") || ref.includes(path.sep))
      : args.session !== undefined && (args.session.endsWith(".jsonl") || args.session.includes(path.sep));
  if ((args.command === "recap" || args.command === "sessions" || args.command === "compare") && !args.git && !sessionPath) {
    const real = await fs.realpath(base).catch(() => base);
    if ((await findSessions([...new Set([base, real])], args.agent ?? "auto")).length === 0) {
      const above = await nearestSessionFolder(base, args.agent ?? "auto");
      if (above) {
        process.stderr.write(`No session was started in ${path.basename(base)}; using the nearest folder above with sessions: ${above}\n`);
        base = above;
      }
    }
  }
  const store = await AtlasStore.create(base, { allowAnyPath: args.allowAnyPath, scan });
  // A scan's git processes must not outlive the server (nothing would read them, and the 30 s
  // timeout dies with it): every exit path stops them, and so does each mode's shutdown below.
  process.once("exit", () => void stopGit());
  const loadUi = uiLoader();

  if (args.command === "scan") {
    const snapshot = await store.snapshot(store.base, true);
    process.stdout.write(args.json ? `${JSON.stringify(snapshot)}\n` : `${summaryText(summarize(snapshot, 10))}\n`);
    return;
  }

  if (args.command === "timeline") {
    // Activity across agents: every session for the folder, grouped by the day it started.
    const roots = [...new Set([base, store.base])];
    const agent = args.agent ?? "auto";
    const now = Date.now();
    const cutoff = args.days !== undefined ? now - args.days * 86_400_000 : undefined;
    const found = await findSessions(roots, agent);
    // Sessions whose last write is before the window cannot have been running inside it.
    const sessions = cutoff === undefined ? found : found.filter((s) => s.modified >= cutoff);
    const runGit = gitRunner(store.base);
    const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
    const asFile = args.htmlFile !== undefined || args.mdFile !== undefined;
    const list = await listSessions(roots, {
      agent,
      limit: Infinity,
      sessions,
      promptCounts: true,
      ...(asFile ? { paths: true } : {}),
      ...(isRepo ? { git: runGit } : { noGitReason: "this folder is not a git repository, and only git can show them." }),
    });
    const timeline = buildTimeline(store.base, list.rows, { agent, ...(args.days !== undefined ? { days: args.days } : {}), now, ...(asFile ? { files: true } : {}) });
    const folder = path.basename(store.base) || store.base;
    if (asFile) {
      // The same timeline as one file the owner can open: a self-contained HTML page, or Markdown.
      const target = path.resolve((args.htmlFile ?? args.mdFile)!);
      const html = args.htmlFile !== undefined;
      const body = html ? timelineHtml(timeline, folder, { version: VERSION }) : timelineMarkdown(timeline, folder, { version: VERSION });
      await writeDocument(target, body);
      const kind = html ? "one self-contained HTML file (inline CSS, no scripts, loads nothing)" : "Markdown";
      process.stdout.write(
        `Wrote ${target} (${Math.max(1, Math.round(body.length / 1024))} KB): the activity timeline as ${kind}. Paths, counts, times and titles only; no prompts, file contents or command lines; tokens and keys masked.\n`,
      );
      return;
    }
    process.stdout.write(args.json ? `${JSON.stringify(timeline)}\n` : `${timelineText(timeline, path.basename(store.base))}\n`);
    return;
  }

  if (args.command === "stats") {
    // Per-agent totals: the same sessions as `timeline`, summed per agent.
    const roots = [...new Set([base, store.base])];
    const agent = args.agent ?? "auto";
    const now = Date.now();
    const cutoff = args.days !== undefined ? now - args.days * 86_400_000 : undefined;
    const found = await findSessions(roots, agent);
    // Sessions whose last write is before the window cannot have been running inside it.
    const sessions = cutoff === undefined ? found : found.filter((s) => s.modified >= cutoff);
    const runGit = gitRunner(store.base);
    const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
    const list = await listSessions(roots, {
      agent,
      limit: Infinity,
      sessions,
      promptCounts: true,
      ...(isRepo ? { git: runGit } : { noGitReason: "this folder is not a git repository, and only git can show them." }),
    });
    const stats = buildStats(store.base, list.rows, { agent, ...(args.days !== undefined ? { days: args.days } : {}), now });
    process.stdout.write(args.json ? `${JSON.stringify(stats)}\n` : `${statsText(stats, path.basename(store.base))}\n`);
    return;
  }

  if (args.command === "heatmap") {
    // When the agents work: the folder's sessions read once, then counted by local start weekday
    // and hour. No git and no new queries: the session scan is the one `stats` reads.
    const roots = [...new Set([base, store.base])];
    const agent = args.agent ?? "auto";
    const days = args.days ?? DEFAULT_HEATMAP_DAYS;
    const now = Date.now();
    const cutoff = now - days * 86_400_000;
    const found = await findSessions(roots, agent);
    // Sessions whose last write is before the window cannot have been running inside it.
    const sessions = found.filter((s) => s.modified >= cutoff);
    const list = await listSessions(roots, { agent, limit: Infinity, sessions });
    const heatmap = buildHeatmap(list.rows, { agent, days, now });
    process.stdout.write(args.json ? `${JSON.stringify(heatmap)}\n` : `${heatmapText(heatmap, path.basename(store.base))}\n`);
    return;
  }

  if (args.command === "files") {
    // The files agents edited most: edited files summed across the folder's sessions.
    const roots = [...new Set([base, store.base])];
    const agent = args.agent ?? "auto";
    const now = Date.now();
    const cutoff = args.days !== undefined ? now - args.days * 86_400_000 : undefined;
    const found = await findSessions(roots, agent);
    // Sessions whose last write is before the window cannot have been running inside it.
    const sessions = cutoff === undefined ? found : found.filter((s) => s.modified >= cutoff);
    const list = await listSessions(roots, {
      agent,
      limit: Infinity,
      sessions,
      fileEdits: true,
    });
    const ranking = buildFiles(store.base, list.rows, {
      agent,
      ...(args.days !== undefined ? { days: args.days } : {}),
      ...(args.limit !== undefined ? { limit: args.limit } : {}),
      now,
    });
    process.stdout.write(args.json ? `${JSON.stringify(ranking.files)}\n` : `${filesText(ranking, path.basename(store.base))}\n`);
    return;
  }

  if (args.command === "commands") {
    // The shell commands agents ran most: each session's recorded commands, grouped by program.
    const roots = [...new Set([base, store.base])];
    const agent = args.agent ?? "auto";
    const days = args.days ?? DEFAULT_COMMANDS_DAYS;
    const now = Date.now();
    const cutoff = now - days * 86_400_000;
    const found = await findSessions(roots, agent);
    // Sessions whose last write is before the window cannot have been running inside it.
    const sessions = found.filter((s) => s.modified >= cutoff);
    const list = await listSessions(roots, { agent, limit: Infinity, sessions, commandLines: true, home: os.homedir() });
    const result = buildCommands(list.rows, {
      agent,
      days,
      now,
      ...(args.limit !== undefined ? { limit: args.limit } : {}),
      home: os.homedir(),
    });
    process.stdout.write(args.json ? `${JSON.stringify(result)}\n` : `${commandsText(result, path.basename(store.base))}\n`);
    return;
  }

  if (args.command === "file-history") {
    // Who touched a file, and when: the folder's sessions read once (edited, read-only, command
    // changes, first prompt), then matched by path suffix, basename or directory prefix.
    const roots = [...new Set([base, store.base])];
    const agent = args.agent ?? "auto";
    const found = await findSessions(roots, agent);
    const runGit = gitRunner(store.base);
    const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
    const list = await listSessions(roots, {
      agent,
      limit: Infinity,
      sessions: found,
      fileEdits: true,
      paths: true,
      fileReads: true,
      prompts: true,
      promptMax: PROMPT_SNIPPET_MAX,
      ...(isRepo ? { git: runGit } : {}),
    });
    const history = buildFileHistory(store.base, list.rows, { path: args.filePath ?? "", agent, home: os.homedir() });
    process.stdout.write(args.json ? `${JSON.stringify(history)}\n` : `${fileHistoryText(history, path.basename(store.base))}\n`);
    return;
  }

  if (args.command === "export") {
    // One file the owner can open: a session's recap (the same content session_recap returns), or
    // with no session the folder's activity overview (stats, sessions, files, hotspots).
    const roots = [...new Set([base, store.base])];
    const agent = args.agent ?? "auto";
    const home = os.homedir();
    const now = Date.now();
    let doc: ExportDoc;
    let what: string;
    if (args.session !== undefined) {
      if (args.session === "." || args.session === ".." || args.session.includes(path.sep)) {
        if ((await fs.stat(path.resolve(args.session)).catch(() => null))?.isDirectory()) {
          throw new Error(`${args.session} is a folder: export takes a session (latest, a number or an id prefix); give the folder with --folder <dir>.`);
        }
      }
      const found = await findSessions(roots, agent);
      let picked: SessionFile;
      try {
        picked = await pickSession(found, args.session, base, "vibe-atlas recap --git --since 2h", AGENT_LABELS[agent]);
      } catch (error) {
        // No session here or above: point at the folders that have the newest ones.
        if (found.length === 0 && error instanceof Error) error.message += await elsewhereHint(agent);
        throw error;
      }
      const run = await runRecap(store, roots, { session: picked }, false);
      doc = buildSessionExport(run.recap, { home, now });
      what = "the session's recap";
    } else {
      const runGit = gitRunner(store.base);
      const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
      const found = await findSessions(roots, agent);
      const list = await listSessions(roots, {
        agent,
        limit: Infinity,
        sessions: found,
        promptCounts: true,
        files: true,
        ...(isRepo ? { git: runGit } : { noGitReason: "this folder is not a git repository, and only git can show them." }),
      });
      const stats = buildStats(store.base, list.rows, { agent, now });
      const snapshot = await store.snapshot(store.base, true);
      doc = buildOverviewExport({
        root: store.base,
        rows: list.rows,
        stats,
        files: list.files ?? [],
        hotspots: rankHotspots(snapshot, 10),
        snapshot,
        agent,
        home,
        now,
      });
      what = "the folder's activity overview";
    }
    const file = args.htmlFile ?? args.mdFile;
    if (file !== undefined) {
      const target = path.resolve(file);
      const html = args.htmlFile !== undefined;
      const body = html ? exportHtmlDoc(doc, { version: VERSION }) : exportMarkdownDoc(doc, { version: VERSION });
      await writeDocument(target, body);
      const kind = html ? "one self-contained HTML file (inline CSS, no scripts, loads nothing)" : "Markdown";
      // With --json, stdout stays one document: the note goes to stderr.
      (args.json ? process.stderr : process.stdout).write(
        `Wrote ${target} (${Math.max(1, Math.round(body.length / 1024))} KB): ${what} as ${kind}. Paths, counts, flags and times only; no prompts, titles, file contents or command lines; secrets masked.\n`,
      );
    }
    if (args.json) process.stdout.write(`${JSON.stringify(doc)}\n`);
    else if (file === undefined) process.stdout.write(`${exportMarkdownDoc(doc, { version: VERSION })}\n`);
    return;
  }

  if (args.command === "digest") {
    // What happened across agents in a period: the timeline/stats sessions plus the files touched.
    const roots = [...new Set([base, store.base])];
    const agent = args.agent ?? "auto";
    const days = args.days ?? DEFAULT_DIGEST_DAYS;
    const now = Date.now();
    const cutoff = now - days * 86_400_000;
    const found = await findSessions(roots, agent);
    // Sessions whose last write is before the window cannot have been running inside it.
    const sessions = found.filter((s) => s.modified >= cutoff);
    const runGit = gitRunner(store.base);
    const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
    const list = await listSessions(roots, {
      agent,
      limit: Infinity,
      sessions,
      promptCounts: true,
      paths: true,
      ...(isRepo ? { git: runGit } : { noGitReason: "this folder is not a git repository, and only git can show them." }),
    });
    const digest = buildDigest(store.base, list.rows, { agent, days, now });
    const folder = path.basename(store.base) || store.base;
    if (args.htmlFile !== undefined || args.mdFile !== undefined) {
      // The same digest as one file the owner can open: a self-contained HTML page, or Markdown.
      const target = path.resolve((args.htmlFile ?? args.mdFile)!);
      const html = args.htmlFile !== undefined;
      const body = html ? digestHtml(digest, folder, { version: VERSION }) : digestMarkdown(digest, folder, { version: VERSION });
      await writeDocument(target, body);
      const kind = html ? "one self-contained HTML file (inline CSS, no scripts, loads nothing)" : "Markdown";
      process.stdout.write(
        `Wrote ${target} (${Math.max(1, Math.round(body.length / 1024))} KB): the activity digest as ${kind}. Paths, counts, times and titles only; no prompts, file contents or command lines; tokens and keys masked.\n`,
      );
      return;
    }
    process.stdout.write(args.json ? `${JSON.stringify(digest)}\n` : `${digestText(digest, path.basename(store.base))}\n`);
    return;
  }

  if (args.command === "weekly") {
    // This week at a glance: sessions per day, agents seen, files touched, top commands and
    // highlights. The folder's sessions are read once with their paths and command lines.
    const roots = [...new Set([base, store.base])];
    const agent = args.agent ?? "auto";
    const days = args.days ?? DEFAULT_WEEKLY_DAYS;
    const now = Date.now();
    const cutoff = now - days * 86_400_000;
    const found = await findSessions(roots, agent);
    // Sessions whose last write is before the window cannot have been running inside it.
    const sessions = found.filter((s) => s.modified >= cutoff);
    const runGit = gitRunner(store.base);
    const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
    const list = await listSessions(roots, {
      agent,
      limit: Infinity,
      sessions,
      promptCounts: true,
      paths: true,
      commandLines: true,
      ...(isRepo ? { git: runGit } : { noGitReason: "this folder is not a git repository, and only git can show them." }),
    });
    const weekly = buildWeekly(store.base, list.rows, { agent, days, now, home: os.homedir() });
    const folder = path.basename(store.base) || store.base;
    if (args.htmlFile !== undefined || args.mdFile !== undefined) {
      // The same summary as one file the owner can open: a self-contained HTML page, or Markdown.
      const target = path.resolve((args.htmlFile ?? args.mdFile)!);
      const html = args.htmlFile !== undefined;
      const body = html ? weeklyHtml(weekly, folder, { version: VERSION }) : weeklyMarkdown(weekly, folder, { version: VERSION });
      await writeDocument(target, body);
      const kind = html ? "one self-contained HTML file (inline CSS, no scripts, loads nothing)" : "Markdown";
      process.stdout.write(
        `Wrote ${target} (${Math.max(1, Math.round(body.length / 1024))} KB): the weekly activity summary as ${kind}. Counts, times, file paths, program names and masked examples only; no prompts, titles, file contents or other command lines; tokens and keys masked.\n`,
      );
      return;
    }
    process.stdout.write(args.json ? `${JSON.stringify(weekly)}\n` : `${weeklyText(weekly, folder)}\n`);
    return;
  }

  if (args.command === "report") {
    // One folder report: the folder's sessions read once, then summed per agent, laid out by
    // day, ranked by file and listed session by session (Markdown by default, --md, --html, --json).
    const roots = [...new Set([base, store.base])];
    const agent = args.agent ?? "auto";
    const days = args.days ?? DEFAULT_REPORT_DAYS;
    const now = Date.now();
    const cutoff = now - days * 86_400_000;
    const found = await findSessions(roots, agent);
    // Sessions whose last write is before the window cannot have been running inside it.
    const sessions = found.filter((s) => s.modified >= cutoff);
    const runGit = gitRunner(store.base);
    const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
    const list = await listSessions(roots, {
      agent,
      limit: Infinity,
      sessions,
      promptCounts: true,
      paths: true,
      ...(isRepo ? { git: runGit } : { noGitReason: "this folder is not a git repository, and only git can show them." }),
    });
    const report = buildReport(store.base, list.rows, { agent, days, now });
    const folder = path.basename(store.base) || store.base;
    if (args.htmlFile !== undefined || args.mdFile !== undefined) {
      const target = path.resolve((args.htmlFile ?? args.mdFile)!);
      const html = args.htmlFile !== undefined;
      const body = html ? reportHtml(report, folder, { version: VERSION }) : reportMarkdown(report, folder, { version: VERSION });
      await writeDocument(target, body);
      const kind = html ? "one self-contained HTML file (inline CSS, no scripts, loads nothing)" : "Markdown";
      process.stdout.write(
        `Wrote ${target} (${Math.max(1, Math.round(body.length / 1024))} KB): the activity report as ${kind}. Paths, counts, times and titles only; no prompts, file contents or command lines; tokens and keys masked.\n`,
      );
      return;
    }
    process.stdout.write(args.json ? `${JSON.stringify(report)}\n` : reportMarkdown(report, folder, { version: VERSION }));
    return;
  }

  if (args.command === "overlaps") {
    // Files two or more agents touched in the period: the folder's sessions read once with their
    // touched paths (edited plus command-changed, from git), then grouped per file and agent.
    const roots = [...new Set([base, store.base])];
    const days = args.days ?? DEFAULT_OVERLAPS_DAYS;
    const minAgents = args.minAgents ?? DEFAULT_MIN_AGENTS;
    const now = Date.now();
    const cutoff = now - days * 86_400_000;
    const found = await findSessions(roots, "auto");
    // Sessions whose last write is before the window cannot have been running inside it.
    const sessions = found.filter((s) => s.modified >= cutoff);
    const runGit = gitRunner(store.base);
    const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
    const list = await listSessions(roots, {
      agent: "auto",
      limit: Infinity,
      sessions,
      paths: true,
      ...(isRepo ? { git: runGit } : { noGitReason: "this folder is not a git repository, and only git can show them." }),
    });
    const result = buildOverlaps(store.base, list.rows, { days, minAgents, now });
    process.stdout.write(args.json ? `${JSON.stringify(result)}\n` : `${overlapsText(result, path.basename(store.base))}\n`);
    return;
  }

  if (args.command === "compare") {
    // Two sessions of one folder, read the way `recap` (and `session_recap`) reads them.
    const roots = [...new Set([base, store.base])];
    const found = await findSessions(roots, "auto");
    const [refA, refB] = args.compare!;
    const pickedA = await pickSession(found, refA, base, undefined, AGENT_LABELS.auto);
    const pickedB = await pickSession(found, refB, base, undefined, AGENT_LABELS.auto);
    const runGit = gitRunner(store.base);
    const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
    const options = { root: store.base, roots, ...(isRepo ? { git: runGit } : {}) };
    const a = await loadCompareSide(pickedA, options);
    const b = await loadCompareSide(pickedB, options);
    const compared = compareSides(a, b);
    process.stdout.write(args.json ? `${JSON.stringify(compared)}\n` : `${compareText(compared, path.basename(store.base))}\n`);
    return;
  }

  /** `recap --open`: the link zooms to the folder the session's edits share. */
  let linkFocus: string | undefined;
  /** `recap --open`, `sessions --open`: the view lists the folder's sessions and can show any of them. */
  let sessionsApi: SessionsApi | undefined;
  if (args.command === "recap" || args.command === "sessions") {
    // The transcript folder is named after the path Claude Code ran in: try the folder as given
    // and its real path (they differ under symlinks, such as macOS's /tmp).
    const roots = [...new Set([base, store.base])];
    const agent = args.agent ?? "auto";
    const runGit = gitRunner(store.base);
    const isRepo = (await runGit(["rev-parse", "--is-inside-work-tree"]).catch(() => "")).trim() === "true";
    const found = args.git ? [] : await findSessions(roots, agent);

    if (args.command === "sessions") {
      const list = await listSessions(roots, {
        agent,
        limit: args.limit,
        prompts: args.prompts,
        // CSV has a prompts count column; the table and --json keep their rows unchanged.
        ...(args.csv ? { promptCounts: true } : {}),
        sessions: found,
        ...(isRepo ? { git: runGit } : { noGitReason: "this folder is not a git repository, and only git can show them." }),
      });
      process.stdout.write(
        args.csv ? sessionsCsv(list, { home: os.homedir() }) : args.json ? `${JSON.stringify(list)}\n` : `${sessionsText(list, path.basename(store.base))}\n`,
      );
      if (found.length === 0 && !args.json && !args.csv) process.stdout.write(await elsewhereHint(agent));
      if (!args.openMap) return;
      if (found.length === 0) throw new Error(`No ${AGENT_LABELS[agent]} session found for ${base}; nothing to open.`);
    }

    // `recap 3`, `recap --session 3`: a number from `vibe-atlas sessions`. `recap <id prefix>`
    // in a folder with no such subfolder: the session, not the folder.
    const wanted = args.session;
    const show = async (picked: SessionFile | null, print: boolean) => {
      const since = args.since !== undefined ? parseSince(args.since) : undefined;
      const run = await runRecap(store, roots, picked ? { session: picked } : { git: args.base !== undefined ? { base: args.base, ...(args.head !== undefined ? { head: args.head } : {}) } : since !== undefined ? { since } : {} }, args.openMap || args.exportFile !== undefined);
      if (print) process.stdout.write(args.json ? `${JSON.stringify(run.recap)}\n` : args.markdown ? exportMarkdown(run.recap, { version: VERSION }) : `${recapText(run.recap)}\n`);
      return run;
    };
    let picked: SessionFile | null = null;
    if (!args.git) {
      try {
        picked = await pickSession(found, wanted, base, undefined, AGENT_LABELS[agent]);
      } catch (error) {
        // No session here or above: point at the folders that have the newest ones.
        if (found.length === 0 && error instanceof Error) error.message += await elsewhereHint(agent);
        throw error;
      }
    }
    const first = await show(picked, args.command === "recap");
    if (args.exportFile) {
      const file = path.resolve(args.exportFile);
      const markdown = /\.(md|markdown)$/i.test(file);
      const body = markdown ? exportMarkdown(first.recap, { version: VERSION }) : exportHtml(first.recap, first.timeline, { version: VERSION });
      await writeDocument(file, body);
      // With --json or --markdown, stdout stays one document: the note goes to stderr.
      const what = markdown ? "the checklist and files as Markdown for a pull request" : "the recap and its replay in one file to share";
      (args.json || args.markdown ? process.stderr : process.stdout).write(`${args.json || args.markdown ? "" : "\n"}Wrote ${file} (${Math.max(1, Math.round(body.length / 1024))} KB): ${what}. Paths, counts, flags and times only; no prompts, file contents or command lines; secrets masked.\n`);
    }
    if (!args.openMap) {
      if (!args.json && !args.markdown && args.command === "recap" && first.recap.edited.length + (first.recap.byCommands?.files.length ?? 0) > 0) process.stdout.write("Add --open to see these edits on the map.\n");
      return;
    }
    store.setHighlights(store.base, recapHighlights(first.recap), true, first.known);
    linkFocus = args.command === "recap" ? recapFocus(first.recap) : undefined;
    // The replay timeline under the map: the session's touches in time order.
    store.setReplay(first.timeline);
    if (!args.json && !args.markdown && args.command === "recap") process.stdout.write(`\n${replayLine(first.timeline, first.reason)}\n`);
    if (!args.git && picked) {
      /** The row of a session that was just recapped: its number in the list, its title, the recap's counts. */
      const rowOf = async (session: SessionFile, run: RecapRun, sessions: readonly SessionFile[]): Promise<SessionRow> => {
        const title = run.session.agent === "codex" || run.session.agent === "open-interpreter" ? (await codexTitles(process.env, run.session.agent)).get(session.id) : run.meta.title;
        return sessionRow(sessions.findIndex((s) => s.file === session.file && s.id === session.id) + 1, session, run.session, run.recap, title, undefined, true);
      };
      let current = await rowOf(picked, first, found);
      let cached: { at: number; list: SessionList } | undefined;
      sessionsApi = {
        current: () => current,
        async list() {
          // The view's list: never prompts; at most 100 rows, kept for a minute.
          if (!cached || Date.now() - cached.at > 60_000) {
            const sessions = await findSessions(roots, agent);
            cached = { at: Date.now(), list: await listSessions(roots, { agent, limit: 100, sessions, ...(isRepo ? { git: runGit } : {}) }) };
          }
          return { total: cached.list.total, rows: cached.list.rows, current: current.id, ...(cached.list.byCommandsNote ? { byCommandsNote: cached.list.byCommandsNote } : {}) };
        },
        async pick(id) {
          const sessions = await findSessions(roots, agent);
          const session = await pickSession(sessions, id, base, undefined, AGENT_LABELS[agent]);
          const run = await show(session, false);
          store.setHighlights(store.base, recapHighlights(run.recap), true, run.known);
          store.setReplay(run.timeline);
          current = await rowOf(session, run, sessions);
          return { session: session.id, row: current, replay: run.timeline, reason: run.reason ?? null };
        },
      };
      if (!args.json) process.stdout.write("The page lists this folder's sessions: pick one to see its recap and replay.\n");
    }
  }

  // Started beside the server, not before it: the watcher's first `git status` must not delay
  // an MCP host's handshake. Its timers and watcher never keep the process alive on their own.
  const liveReady = args.live ? startLive(store) : null;
  const stopLive = () => void liveReady?.then((watch) => watch.stop());
  // The companion tells the tab how files are watched (`X-Atlas-Live`) once the watcher is up.
  let liveMode: LiveModeName | undefined;
  void liveReady?.then((watch) => { liveMode = watch.mode; });
  const companionLive = args.live ? { hookState: true, liveMode: () => liveMode } : {};

  if (args.command === "open" || args.command === "recap" || args.command === "sessions") {
    await loadUi();
    const companion = await startCompanion({ store, loadUi, port: args.companionPort, ...companionLive, ...(sessionsApi ? { sessions: sessionsApi } : {}) });
    // The link first: the tab's first map read runs while the watcher's first `git status` does
    // (0.7 s on a 63k-file repository).
    // Stop on Ctrl+C or SIGTERM from here on, also while the watcher is still starting: a signal
    // before these handlers ends the process at once and leaves a scan's git running.
    const stopped = new Promise<void>((resolve) => {
      const keepAlive = setInterval(() => {}, 1 << 30);
      const stop = () => { clearInterval(keepAlive); resolve(); };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });
    const link = companion.url() + (linkFocus ? `&focus=${encodeURIComponent(linkFocus)}` : "");
    process.stdout.write(`Vibe Atlas for ${store.base}\n  ${link}\n${openHints(companion)}`);
    const live = await Promise.race([liveReady, stopped.then(() => null)]);
    if (live) process.stdout.write(`${liveLine(live)}Press Ctrl+C to stop.\n`);
    else if (!args.live) process.stdout.write("Press Ctrl+C to stop.\n");
    await stopped;
    process.stdout.write("Stopped.\n");
    // `VIBE_ATLAS_LIVE_STATS=1`: the watcher's counters on exit (benchmarks, bug reports).
    if (live && process.env.VIBE_ATLAS_LIVE_STATS === "1") process.stderr.write(`live stats: ${JSON.stringify(live.stats())}\n`);
    // A scan in progress would otherwise hold the exit until its git calls finished.
    stopLive();
    stopGit();
    await companion.close();
    return;
  }

  let companion: Companion | undefined;
  if (args.companion) {
    try {
      companion = await startCompanion({ store, loadUi, port: args.companionPort, ...companionLive });
    } catch (error) {
      process.stderr.write(`vibe-atlas: local browser view unavailable (${(error as Error).message}); continuing without it.\n`);
    }
  }
  const deps = {
    store,
    loadUi,
    browserUrl: companion ? (root: string) => companion!.url(root) : undefined,
    snapshotInResult: args.snapshotInResult,
    noAppTools: args.noAppTools,
    // In a host the view polls on its own only while files are watched; say so from the start,
    // since a host's first `show_atlas` usually comes before the watcher's first `git status`.
    liveMode: args.live ? () => liveMode ?? "starting" : undefined,
  };

  if (!args.http) {
    const { StdioServerTransport } = await import("@modelcontextprotocol/server/stdio");
    // The MCP server (and the SDK's schemas) load only when a server actually starts: `recap`,
    // `sessions` and `scan` print and exit without paying for them.
    const { createServer } = await import("./server.ts");
    // The SDK's stdio transport adds one temporary `error` and one `drain` listener to stdout per
    // response it is still writing (removed when the write settles). A burst of 11 or more
    // concurrent tool calls on a slow pipe would trip Node's default 10-listener warning on
    // stderr, which hosts show as a server error; the listeners are bounded by the calls in flight.
    process.stdout.setMaxListeners(0);
    await createServer(deps).connect(new StdioServerTransport());
    // The host closing stdin ends the session. The companion's listener is unref'd, but an open
    // browser tab's connections are not: a polling tab kept the process alive (and its port
    // taken) after the host had quit. Closing the companion drops them, so the process exits.
    // A scan still running would hold it too, until its git calls finished.
    process.stdin.once("end", () => {
      stopLive();
      stopGit();
      void companion?.close();
    });
    // A host that stops the server with a signal: stop git first, then end as the signal would.
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        stopLive();
        stopGit();
        process.kill(process.pid, signal);
      });
    }
    process.stderr.write(`vibe-atlas ${VERSION} ready on stdio (root: ${store.base})\n`);
    void liveReady?.then((watch) => process.stderr.write(liveLine(watch)));
    return;
  }

  const { createServer } = await import("./server.ts");
  const { createMcpExpressApp } = await import("@modelcontextprotocol/express");
  const { NodeStreamableHTTPServerTransport } = await import("@modelcontextprotocol/node");
  const { default: cors } = await import("cors");
  // The SDK's app checks the Host header (DNS rebinding) and, given `allowedOrigins`, rejects any
  // Origin whose host is not listed: an empty list rejects every browser page. `installHttpAccess`
  // then matches the exact origin (scheme and port too), sends CORS only for those, and checks the
  // token. Browser-based hosts must be named with --allow-origin; that also turns the token on.
  const access = resolveToken(args);
  // The largest call the tool schemas accept: highlight_files with 100 files, each a 4,096-char
  // path and a 2,000-char note (MAX_PATH, MAX_NOTE), even if every character is JSON-escaped.
  // Express's own default (100 KB) refused calls well inside the documented caps.
  const JSON_BODY_LIMIT = "4mb";
  const app = createMcpExpressApp({
    host: "127.0.0.1",
    allowedOrigins: args.allowOrigins.map((origin) => new URL(origin).hostname),
    jsonLimit: JSON_BODY_LIMIT,
  });
  installHttpAccess(app, { allowOrigins: args.allowOrigins, token: access.token }, cors as never);
  app.all("/mcp", async (req, res) => {
    // A stateless server has no session to push server-initiated messages to, so it offers no
    // standalone SSE stream: a GET would hold the connection (and a server instance) open
    // forever. The Streamable HTTP spec's answer for that is 405.
    if (req.method === "GET") {
      res
        .status(405)
        .set("Allow", "POST")
        .json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed: this server is stateless and opens no SSE stream; send POST." }, id: null });
      return;
    }
    const server = createServer(deps);
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      process.stderr.write(`vibe-atlas: MCP request failed: ${(error as Error).message}\n`);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });
  // Anything else is a JSON-RPC error, not Express's HTML "Cannot GET" page.
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ jsonrpc: "2.0", error: { code: -32000, message: "Not found: this server answers MCP at /mcp." }, id: null });
  });
  // Body-parser failures (malformed JSON, a body over the limit) and anything else that throws:
  // a JSON-RPC error in JSON. Express's default error page is HTML with a stack trace naming
  // local file paths, which must never reach a client.
  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const detail = error as { status?: unknown; statusCode?: unknown; type?: unknown; message?: unknown };
    const status = typeof detail?.status === "number" ? detail.status : typeof detail?.statusCode === "number" ? detail.statusCode : 500;
    if (status === 413 || detail?.type === "entity.too.large") {
      res.status(413).json({ jsonrpc: "2.0", error: { code: -32600, message: `Invalid Request: the request body is too large (limit ${JSON_BODY_LIMIT}).` }, id: null });
    } else if (status === 400 || detail?.type === "entity.parse.failed") {
      res.status(400).json({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error: the request body is not valid JSON." }, id: null });
    } else if (status >= 400 && status < 500) {
      res.status(status).json({ jsonrpc: "2.0", error: { code: -32600, message: `Invalid Request: ${typeof detail?.message === "string" ? detail.message : "bad request"}` }, id: null });
    } else {
      process.stderr.write(`vibe-atlas: request failed: ${error instanceof Error ? error.message : String(error)}\n`);
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
    }
  });
  let boundPort = args.port;
  const httpServer = app.listen(args.port, "127.0.0.1", () => {
    const address = httpServer.address();
    if (typeof address === "object" && address) boundPort = address.port; // --port 0: report the real port
    process.stderr.write(
      `vibe-atlas ${VERSION} listening on http://127.0.0.1:${boundPort}/mcp (root: ${store.base})\n` +
        // A generated token is printed so the person can paste it into their host; one they chose
        // is not echoed (hosts often keep a server's stderr in their logs).
        (access.generated
          ? `  token: ${access.token}  (send "Authorization: Bearer <token>")\n`
          : access.token
            ? `  token: required (the one from --token or $VIBE_ATLAS_TOKEN)\n`
            : "") +
        `  browser origins: ${args.allowOrigins.length ? args.allowOrigins.join(", ") : "none (--allow-origin to allow one)"}\n` +
        (companion ? `  browser view: ${companion.url()}\n` : ""),
    );
  });
  httpServer.on("error", (error: NodeJS.ErrnoException) => {
    process.stderr.write(
      error.code === "EADDRINUSE"
        ? `vibe-atlas: port ${args.port} is already in use. Pass --port with a free port.\n`
        : `vibe-atlas: could not start the HTTP server: ${error.message}\n`,
    );
    process.exit(1);
  });
  void liveReady?.then((watch) => process.stderr.write(liveLine(watch)));
  const shutdown = () => {
    stopLive();
    stopGit();
    httpServer.close(() => process.exit(0));
    // A host's keep-alive connection or open stream would otherwise hold `close()` (and the
    // process) open after Ctrl+C or SIGTERM.
    httpServer.closeAllConnections();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
  process.stderr.write(`vibe-atlas: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
