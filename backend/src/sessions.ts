/**
 * Which agent's sessions a recap reads: Claude Code's transcripts, Codex's rollouts, Open Interpreter's rollouts (a Codex fork, same format), Cursor's
 * agent transcripts, Gemini CLI's session files, OpenCode's and MiMo Code's sessions, Copilot CLI's session logs, Cline's, Roo Code's and Kilo Code's task files, Aider's chat history files, Zed's thread database, VS Code's chat session files, Goose's session database, Continue's session files, Qwen Code's session files, Kimi CLI's wire logs, Crush's session databases, OpenHands's conversation events, Deep Code CLI's JSONL messages, Codewhale's saved sessions, oh-my-pi's JSONL sessions, Forge's session database, pi's session files, Janus's session files, FreeHand's session folders, Mistral Vibe's session logs, Amazon Q CLI's conversation database, jcode's session snapshots and journals, Qoder CLI's JSONL transcripts, Qoder CLI CN's JSONL transcripts, Factory Droid CLI's JSONL transcripts, or all of them (the newest
 * session of any wins).
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isDenied } from "./scanner.ts";
import { findCodexSessions, isOpenInterpreterSessionFile, loadCodexSession, readCodexHead } from "./codex-session.ts";
import { findAllCursorSessions, findCursorSessions, isCursorTranscript, loadCursorSession } from "./cursor-session.ts";
import { findGeminiSessions, isGeminiSession, loadGeminiSession, newestGeminiFolders } from "./gemini-session.ts";
import { findMiMoCodeSessions, findOpenCodeSessions, loadMiMoCodeSession, loadOpenCodeSession, newestMiMoCodeFolders, newestOpenCodeFolders } from "./opencode-session.ts";
import { findClineSessions, isClineTaskFile, loadClineSession, newestClineFolders } from "./cline-session.ts";
import { findKiloSessions, findRooSessions, isRooTaskFile, loadKiloSession, loadRooSession, newestKiloFolders, newestRooFolders } from "./roo-session.ts";
import { aiderGitDetails, findAiderSessions, isAiderHistory, loadAiderSession } from "./aider-session.ts";
import { findZedSessions, isZedThreadsDb, loadZedSession, newestZedFolders } from "./zed-session.ts";
import { findVsCodeSessions, isVsCodeChatFile, loadVsCodeSession, newestVsCodeFolders } from "./vscode-chat-session.ts";
import { findContinueSessions, isContinueSession, loadContinueSession, newestContinueFolders } from "./continue-session.ts";
import { findGooseSessions, isGooseSessionFile, loadGooseSession, newestGooseFolders } from "./goose-session.ts";
import { findCopilotSessions, isCopilotSession, loadCopilotSession, newestCopilotFolders } from "./copilot-session.ts";
import { findQwenSessions, isQwenSession, loadQwenSession, newestQwenFolders } from "./qwen-session.ts";
import { findKimiSessions, isKimiSession, loadKimiSession, newestKimiFolders } from "./kimi-session.ts";
import { findCrushSessions, isCrushDatabase, loadCrushSession, newestCrushFolders } from "./crush-session.ts";
import { findVibeSessions, isVibeSession, loadVibeSession, newestVibeFolders } from "./vibe-session.ts";
import { findOpenHandsSessions, isOpenHandsSession, loadOpenHandsSession, newestOpenHandsFolders } from "./openhands-session.ts";
import { findDeepCodeSessions, isDeepCodeSession, loadDeepCodeSession, newestDeepCodeFolders } from "./deepcode-session.ts";
import { findCodewhaleSessions, isCodewhaleSession, loadCodewhaleSession, newestCodewhaleFolders } from "./codewhale-session.ts";
import { findOmpSessions, isOmpSession, loadOmpSession, newestOmpFolders } from "./omp-session.ts";
import { findForgeSessions, isForgeDatabase, loadForgeSession, newestForgeFolders } from "./forge-session.ts";
import { findPiSessions, isPiSession, loadPiSession, newestPiFolders } from "./pi-session.ts";
import { findJanusSessions, isJanusSession, loadJanusSession, newestJanusFolders } from "./janus-session.ts";
import { findReasonixSessions, isReasonixSession, loadReasonixSession, newestReasonixFolders } from "./reasonix-session.ts";
import { findFreeHandSessions, isFreeHandSession, loadFreeHandSession, newestFreeHandFolders } from "./freehand-session.ts";
import { findAmazonQSessions, isAmazonQDatabase, loadAmazonQSession, newestAmazonQFolders } from "./amazon-q-session.ts";
import { findCodebuffSessions, isCodebuffSession, loadCodebuffSession, newestCodebuffFolders } from "./codebuff-session.ts";
import { findJcodeSessions, isJcodeSession, loadJcodeSession, newestJcodeFolders } from "./jcode-session.ts";
import { findQoderSessions, isQoderSession, loadQoderSession, newestQoderFolders } from "./qoder-session.ts";
import { findQodercnSessions, isQodercnSession, loadQodercnSession, newestQodercnFolders } from "./qodercn-session.ts";
import { findDroidSessions, isDroidSession, loadDroidSession, newestDroidFolders } from "./droid-session.ts";
import { findDevinSessions, isDevinSession, loadDevinSession, newestDevinFolders } from "./devin-session.ts";
import { claudeConfigDir, findClaudeSessions, loadClaudeSession, sanitizeTimes, type Agent, type GitRunner, type ParsedSession, type SessionFile, type TranscriptMeta } from "./session-recap.ts";

/** `auto`: every agent's sessions for the folder, newest first. */
export type AgentChoice = Agent | "auto";

export const AGENT_LABELS: Record<AgentChoice, string> = { auto: "Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI", "claude-code": "Claude Code", codex: "Codex", "open-interpreter": "Open Interpreter", cursor: "Cursor", gemini: "Gemini CLI", opencode: "OpenCode", mimocode: "MiMo Code", copilot: "Copilot CLI", cline: "Cline", roo: "Roo Code", kilo: "Kilo Code", aider: "Aider", zed: "Zed", continue: "Continue", vscode: "VS Code Copilot Chat", goose: "Goose", qwen: "Qwen Code", kimi: "Kimi CLI", crush: "Crush", openhands: "OpenHands", codewhale: "Codewhale", omp: "oh-my-pi", forge: "Forge", pi: "pi", janus: "Janus", reasonix: "Reasonix", freehand: "FreeHand", deepcode: "Deep Code CLI", vibe: "Mistral Vibe", "amazon-q": "Amazon Q CLI", codebuff: "Codebuff", jcode: "jcode", qoder: "Qoder CLI", qodercn: "Qoder CLI CN", droid: "Factory Droid CLI", devin: "Devin CLI" };

/** Whose transcript a file is, when it was given by path: Codex's, Cursor's, Gemini CLI's and Copilot CLI's are told by their first line, Cline's, Roo Code's and Kilo Code's by their file names and folders, Aider's by the header it writes at each start. */
export async function agentOfFile(file: string, env: Record<string, string | undefined> = process.env): Promise<Agent> {
  // The rollout format is Codex's; Open Interpreter writes the same files under its own home.
  if (await readCodexHead(file)) return isOpenInterpreterSessionFile(file, env) ? "open-interpreter" : "codex";
  // Roo Code and Kilo Code name their files like Cline: told apart by the folder, or by what the first message holds.
  const rooFamily = await isRooTaskFile(file);
  if (rooFamily) return rooFamily;
  if (await isClineTaskFile(file)) return "cline";
  if (await isCopilotSession(file)) return "copilot";
  if (await isAiderHistory(file)) return "aider";
  if (await isZedThreadsDb(file)) return "zed";
  if (await isContinueSession(file)) return "continue";
  if (await isVsCodeChatFile(file)) return "vscode";
  // Devin CLI: its sessions.db (SQLite: sessions + message_nodes; checked before Goose, which claims any sessions.db) or a file-store session's log.jsonl / meta.json.
  if (await isDevinSession(file, env)) return "devin";
  if (await isGooseSessionFile(file)) return "goose";
  // Crush's per-project database, `crush.db` (SQLite).
  if (await isCrushDatabase(file)) return "crush";
  if (await isCursorTranscript(file)) return "cursor";
  // Kimi CLI's wire log: a metadata header, or `{ timestamp, message: { type, payload } }` records.
  if (await isKimiSession(file)) return "kimi";
  // OpenHands: a conversation folder (events/event-*.json) or one of its events ({ kind, timestamp, source, id }).
  if (await isOpenHandsSession(file)) return "openhands";
  // Deep Code CLI: one JSON message per line ({ id, sessionId, role, createTime, messageParams, ... }).
  if (await isDeepCodeSession(file)) return "deepcode";
  // Codewhale's saved session: one JSON object starting with schema_version and metadata.
  if (await isCodewhaleSession(file)) return "codewhale";
  // oh-my-pi's JSONL sessions: a fixed-width title slot line, or an oh-my-pi header under .omp/agent/sessions.
  if (await isOmpSession(file)) return "omp";
  // Forge's database, `.forge.db` (SQLite).
  if (await isForgeDatabase(file)) return "forge";
  // Janus runs the pi engine: the same header, under Janus's own sessions folder (~/.janus/agent/sessions or $JANUS_HOME).
  if (await isJanusSession(file, env)) return "janus";
  // pi's session files: a `{ type: "session", id, timestamp, cwd }` header line.
  if (await isPiSession(file)) return "pi";
  // FreeHand: a session folder (session.json, transcript.json, log/journal.jsonl) or one of its files.
  if (await isFreeHandSession(file)) return "freehand";
  // Reasonix: provider.Message records (role, content, flat tool_calls, createdAt) in a sessions folder or beside a .jsonl.meta.
  if (await isReasonixSession(file, env)) return "reasonix";
  // Mistral Vibe's `messages.jsonl`: LLMMessage records (a top-level role, no Claude Code type).
  if (await isVibeSession(file)) return "vibe";
  // Amazon Q CLI's database, `data.sqlite3` (SQLite).
  if (await isAmazonQDatabase(file)) return "amazon-q";
  // Codebuff: a chat folder holding chat-messages.json, or that file (an array of ChatMessage records).
  if (await isCodebuffSession(file)) return "codebuff";
  // jcode: a snapshot JSON ({ id, created_at, updated_at, messages: [{ id, role, content }] }) or its .journal.jsonl.
  if (await isJcodeSession(file)) return "jcode";
  // Qoder CLI: a Claude Code-shaped transcript under its own projects folder (~/.qoder/projects/<project>/<id>.jsonl).
  if (await isQoderSession(file, env)) return "qoder";
  // Qoder CLI CN: the same Claude Code-shaped transcript under its own projects folder (~/.qoder-cn/projects/<project>/<id>.jsonl).
  if (await isQodercnSession(file, env)) return "qodercn";
  // Factory Droid CLI: a JSONL transcript under ~/.factory/sessions whose first line is its session_start summary.
  if (await isDroidSession(file, env)) return "droid";
  // Before Gemini CLI: Qwen Code's older files are Gemini's format with `qwen` messages, and its newer logs share Claude Code's `uuid`.
  if (await isQwenSession(file)) return "qwen";
  if (await isGeminiSession(file)) return "gemini";
  return "claude-code";
}

/** The sessions recorded for `dirs` by the chosen agent(s), newest first. */
export async function findSessions(dirs: readonly string[], agent: AgentChoice = "auto", env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const want = (a: Agent) => agent === "auto" || agent === a;
  const [claude, codex, interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continueSessions, vscode, goose, qwen, kimi, crush, openhands, deepcode, codewhale, omp, forge, pi, janus, reasonix, freehand, vibe, amazonq, codebuff, jcode, qoder, qodercn, droid, devin] = await Promise.all([
    want("claude-code") ? findClaudeSessions(dirs, env) : [],
    want("codex") ? findCodexSessions(dirs, env) : [],
    want("open-interpreter") ? findCodexSessions(dirs, env, false, "open-interpreter") : [],
    want("cursor") ? findCursorSessions(dirs, env) : [],
    want("gemini") ? findGeminiSessions(dirs, env) : [],
    want("opencode") ? findOpenCodeSessions(dirs, env) : [],
    want("mimocode") ? findMiMoCodeSessions(dirs, env) : [],
    want("copilot") ? findCopilotSessions(dirs, env) : [],
    want("cline") ? findClineSessions(dirs, env) : [],
    want("roo") ? findRooSessions(dirs, env) : [],
    want("kilo") ? findKiloSessions(dirs, env) : [],
    want("aider") ? findAiderSessions(dirs, env) : [],
    want("zed") ? findZedSessions(dirs, env) : [],
    want("continue") ? findContinueSessions(dirs, env) : [],
    want("vscode") ? findVsCodeSessions(dirs, env) : [],
    want("goose") ? findGooseSessions(dirs, env) : [],
    want("qwen") ? findQwenSessions(dirs, env) : [],
    want("kimi") ? findKimiSessions(dirs, env) : [],
    want("crush") ? findCrushSessions(dirs, env) : [],
    want("openhands") ? findOpenHandsSessions(dirs, env) : [],
    want("deepcode") ? findDeepCodeSessions(dirs, env) : [],
    want("codewhale") ? findCodewhaleSessions(dirs, env) : [],
    want("omp") ? findOmpSessions(dirs, env) : [],
    want("forge") ? findForgeSessions(dirs, env) : [],
    want("pi") ? findPiSessions(dirs, env) : [],
    want("janus") ? findJanusSessions(dirs, env) : [],
    want("reasonix") ? findReasonixSessions(dirs, env) : [],
    want("freehand") ? findFreeHandSessions(dirs, env) : [],
    want("vibe") ? findVibeSessions(dirs, env) : [],
    want("amazon-q") ? findAmazonQSessions(dirs, env) : [],
    want("codebuff") ? findCodebuffSessions(dirs, env) : [],
    want("jcode") ? findJcodeSessions(dirs, env) : [],
    want("qoder") ? findQoderSessions(dirs, env) : [],
    want("qodercn") ? findQodercnSessions(dirs, env) : [],
    want("droid") ? findDroidSessions(dirs, env) : [],
    want("devin") ? findDevinSessions(dirs, env) : [],
  ]);
  return [...claude, ...codex, ...interpreter, ...cursor, ...gemini, ...opencode, ...mimocode, ...copilot, ...cline, ...roo, ...kilo, ...aider, ...zed, ...continueSessions, ...vscode, ...goose, ...qwen, ...kimi, ...crush, ...openhands, ...codewhale, ...omp, ...forge, ...pi, ...janus, ...reasonix, ...freehand, ...deepcode, ...vibe, ...amazonq, ...codebuff, ...jcode, ...qoder, ...qodercn, ...droid, ...devin].sort((a, b) => b.modified - a.modified);
}

/** How many folders a machine-wide walk asks each reader for: all of them, in practice. */
const ALL_FOLDERS = 1_000_000;

/**
 * Every folder `agent` recorded a session in anywhere on this machine, newest first: the
 * machine-wide walk (`newestSessionFolders`, with no cap) that `findAllSessions` and `projects`
 * both start from.
 */
export async function findAllSessionFolders(agent: Agent, env: Record<string, string | undefined> = process.env): Promise<{ dir: string; agent: Agent; modified: number }[]> {
  return newestSessionFolders(agent, env, ALL_FOLDERS);
}

/**
 * Every session `agent` recorded anywhere on this machine (all folders), newest first: the
 * machine-wide walk `search` uses (`newestSessionFolders`, with no cap) then `findSessions`.
 * Cursor's project folders cannot be named back from their file names, so its own reader lists
 * every transcript instead. Aider's history lives in each repository and nothing lists those
 * repositories, so it finds none without a folder.
 */
export async function findAllSessions(agent: Agent, env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  if (agent === "cursor") return findAllCursorSessions(env);
  const dirs = (await findAllSessionFolders(agent, env)).map((f) => f.dir);
  if (dirs.length === 0) return [];
  return findSessions([...new Set(dirs)], agent, env);
}

/**
 * Reads a session with the parser for `agent`. An unreadable transcript (permission denied) is
 * reported as such, naming the session and file, instead of the raw `EACCES` from `fs`.
 */
async function loadAgentSession(agent: Agent, session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta): Promise<ParsedSession> {
  try {
    return agent === "codex" || agent === "open-interpreter"
      ? await loadCodexSession(session, fallbackCwd, meta, agent)
      : agent === "cursor"
        ? await loadCursorSession(session, fallbackCwd, meta)
        : agent === "gemini"
          ? await loadGeminiSession(session, fallbackCwd, meta)
          : agent === "opencode"
            ? await loadOpenCodeSession(session, fallbackCwd, meta)
            : agent === "copilot"
              ? await loadCopilotSession(session, fallbackCwd, meta)
              : agent === "cline"
                ? await loadClineSession(session, fallbackCwd, meta)
                : agent === "roo"
                  ? await loadRooSession(session, fallbackCwd, meta)
                  : agent === "kilo"
                    ? await loadKiloSession(session, fallbackCwd, meta)
                    : agent === "aider"
                      ? await loadAiderSession(session, fallbackCwd, meta)
                      : agent === "zed"
                        ? await loadZedSession(session, fallbackCwd, meta)
                        : agent === "continue"
                          ? await loadContinueSession(session, fallbackCwd, meta)
                          : agent === "vscode"
                            ? await loadVsCodeSession(session, fallbackCwd, meta)
                            : agent === "goose"
                              ? await loadGooseSession(session, fallbackCwd, meta)
                              : agent === "qwen"
                                ? await loadQwenSession(session, fallbackCwd, meta)
                                : agent === "kimi"
                                  ? await loadKimiSession(session, fallbackCwd, meta)
                                  : agent === "crush"
                                    ? await loadCrushSession(session, fallbackCwd, meta)
                                    : agent === "openhands"
                                      ? await loadOpenHandsSession(session, fallbackCwd, meta)
                                      : agent === "deepcode"
                                        ? await loadDeepCodeSession(session, fallbackCwd, meta)
                                        : agent === "codewhale"
                                        ? await loadCodewhaleSession(session, fallbackCwd, meta)
                                        : agent === "omp"
                                          ? await loadOmpSession(session, fallbackCwd, meta)
                                          : agent === "forge"
                                            ? await loadForgeSession(session, fallbackCwd, meta)
                                            : agent === "pi"
                                              ? await loadPiSession(session, fallbackCwd, meta)
                                              : agent === "janus"
                                                ? await loadJanusSession(session, fallbackCwd, meta)
                                              : agent === "reasonix"
                                                ? await loadReasonixSession(session, fallbackCwd, meta)
                                              : agent === "freehand"
                                                ? await loadFreeHandSession(session, fallbackCwd, meta)
                                                : agent === "vibe"
                                                  ? await loadVibeSession(session, fallbackCwd, meta)
                                                  : agent === "amazon-q"
                                                    ? await loadAmazonQSession(session, fallbackCwd, meta)
                                                    : agent === "codebuff"
                                                      ? await loadCodebuffSession(session, fallbackCwd, meta)
                                                    : agent === "mimocode"
                                                      ? await loadMiMoCodeSession(session, fallbackCwd, meta)
                                                      : agent === "jcode"
                                                        ? await loadJcodeSession(session, fallbackCwd, meta)
                                                        : agent === "qoder"
                                                          ? await loadQoderSession(session, fallbackCwd, meta)
                                                          : agent === "qodercn"
                                                            ? await loadQodercnSession(session, fallbackCwd, meta)
                                                            : agent === "droid"
                                                            ? await loadDroidSession(session, fallbackCwd, meta)
                                                            : agent === "devin"
                                                              ? await loadDevinSession(session, fallbackCwd, meta)
                                                              : await loadClaudeSession(session, fallbackCwd, meta ? { meta } : {});
  } catch (error) {
    if (isDenied(error)) throw new Error(`Permission denied: cannot read session ${session.id} (${session.file}). Check the file's permissions.`);
    // A transcript or database removed between listing the sessions and reading one (the agent
    // may be pruning old sessions, or the file moved): a plain sentence, not Node's raw ENOENT.
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT") throw new Error(`Session file not found: ${session.file}. It was removed or moved before it could be read; run the command again.`);
    // An OpenCode-style SQLite database that is damaged, empty, half-written or cannot be opened.
    if ((typeof code === "string" && code.startsWith("SQLITE_")) || (error instanceof Error && error.name === "SQLiteError")) throw new Error(`Session database could not be read (${session.file}): it is damaged or could not be opened. Run the command again, or pick another session.`);
    throw error;
  }
}

/**
 * Reads a session with the parser for its agent; a file given by path is recognized by its first
 * line. `meta` collects the agent's title (Claude Code) and, when it asks, the first prompt.
 */
export async function loadSession(session: SessionFile, fallbackCwd: string, meta?: TranscriptMeta, git?: GitRunner): Promise<ParsedSession> {
  const agent = session.agent ?? (await agentOfFile(session.file));
  const parsed = await loadAgentSession(agent, session, fallbackCwd, meta);
  parsed.agent = agent;
  // Aider names its commits: git, when the repository has them, gives exact line counts and times.
  if (agent === "aider" && git) await aiderGitDetails(parsed, parsed.cwd ?? fallbackCwd, git).catch(() => false);
  return sanitizeTimes(parsed);
}

/**
 * The nearest folder above `dir` with a recorded session, for a recap run in a subfolder of the
 * folder the agent was started in (`cd src && vibe-atlas recap`): Claude Code files transcripts
 * under the exact folder it ran in. Stops below the home folder (a session started in the home
 * folder would map all of it) and at the file system's root. Undefined when there is none.
 */
export async function nearestSessionFolder(
  dir: string,
  agent: AgentChoice = "auto",
  env: Record<string, string | undefined> = process.env,
  home = os.homedir(),
): Promise<string | undefined> {
  const ancestors: string[] = [];
  const stop = path.resolve(home);
  for (let at = path.resolve(dir), up = path.dirname(at); up !== at && up !== stop && ancestors.length < 16; at = up, up = path.dirname(up)) {
    ancestors.push(up);
  }
  if (ancestors.length === 0) return undefined;
  const real = await Promise.all(ancestors.map((a) => fs.realpath(a).catch(() => a)));
  const want = (a: Agent) => agent === "auto" || agent === a;
  const [claude, codex, interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, aider, zed, continueSessions, vscode, goose, qwen, kimi, crush, openhands, deepcode, codewhale, omp, forge, pi, janus, reasonix, freehand, vibe, amazonq, codebuff, jcode, qoder, qodercn, droid, devin] = await Promise.all([
    want("claude-code") ? Promise.all(ancestors.map((a, i) => findClaudeSessions([a, real[i]!], env))) : Promise.resolve([]),
    want("codex") ? findCodexSessions([...ancestors, ...real], env, true) : Promise.resolve([]),
    want("open-interpreter") ? findCodexSessions([...ancestors, ...real], env, true, "open-interpreter") : Promise.resolve([]),
    want("cursor") ? Promise.all(ancestors.map((a, i) => findCursorSessions([a, real[i]!], env))) : Promise.resolve([]),
    want("gemini") ? Promise.all(ancestors.map((a, i) => findGeminiSessions([a, real[i]!], env))) : Promise.resolve([]),
    // One query for every ancestor: OpenCode and MiMo Code keep each session's folder.
    want("opencode") ? findOpenCodeSessions([...ancestors, ...real], env) : Promise.resolve([]),
    want("mimocode") ? findMiMoCodeSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Copilot CLI keeps each session's folder too.
    want("copilot") ? findCopilotSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // So does Cline (the folder its first message names).
    want("cline") ? findClineSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Roo Code's tasks and Kilo Code's sessions name their folder as well.
    want("roo") ? findRooSessions([...ancestors, ...real], env) : Promise.resolve([]),
    want("kilo") ? findKiloSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Aider keeps its history at the top of the repository: found in an ancestor.
    want("aider") ? findAiderSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Zed names the folders of its project: found in an ancestor.
    want("zed") ? findZedSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Continue names the folder of each session (its workspace): found in an ancestor.
    want("continue") ? findContinueSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // VS Code's chat sessions name the folder of their window.
    want("vscode") ? findVsCodeSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Goose names the working folder of each session: found in an ancestor.
    want("goose") ? findGooseSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Qwen Code files sessions under the exact folder it ran in, as Claude Code does.
    want("qwen") ? Promise.all(ancestors.map((a, i) => findQwenSessions([a, real[i]!], env))) : Promise.resolve([]),
    // Kimi CLI files sessions under the MD5 of the exact folder it ran in.
    want("kimi") ? Promise.all(ancestors.map((a, i) => findKimiSessions([a, real[i]!], env))) : Promise.resolve([]),
    // Crush keeps a database in each project: the folder it ran in is the one whose data folder holds it.
    want("crush") ? findCrushSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // OpenHands names the folder of each conversation (its workspace).
    want("openhands") ? findOpenHandsSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Deep Code CLI names a project folder after the exact path it ran in.
    want("deepcode") ? findDeepCodeSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Codewhale stores the workspace folder on each saved session.
    want("codewhale") ? findCodewhaleSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // oh-my-pi keeps the folder in each session header, so one query over the ancestors is enough.
    want("omp") ? findOmpSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Forge keeps one database for every project: the folder it ran in is the one its system prompt names.
    want("forge") ? findForgeSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // pi files sessions under the encoded path of the exact folder it ran in (or a custom folder, matched by cwd).
    want("pi") ? Promise.all(ancestors.map((a, i) => findPiSessions([a, real[i]!], env))) : Promise.resolve([]),
    // Janus runs the pi engine: the same files under the encoded path of the exact folder it ran in.
    want("janus") ? Promise.all(ancestors.map((a, i) => findJanusSessions([a, real[i]!], env))) : Promise.resolve([]),
    // Reasonix keys a project's sessions folder to the workspace root's slug (exact folder it ran in).
    want("reasonix") ? Promise.all(ancestors.map((a, i) => findReasonixSessions([a, real[i]!], env))) : Promise.resolve([]),
    want("freehand") ? findFreeHandSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Mistral Vibe names its working folder in each session's meta.json: found in an ancestor.
    want("vibe") ? findVibeSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Amazon Q keys each conversation by the folder it ran in: found in an ancestor.
    want("amazon-q") ? findAmazonQSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Codebuff names the folder it was started in in run-state.json (its project folder is only the basename).
    want("codebuff") ? findCodebuffSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // jcode stores the working folder on each session snapshot.
    want("jcode") ? findJcodeSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Qoder CLI files sessions under the exact folder it ran in, as Claude Code does.
    want("qoder") ? Promise.all(ancestors.map((a, i) => findQoderSessions([a, real[i]!], env))) : Promise.resolve([]),
    // Qoder CLI CN files sessions under the exact folder it ran in, as Claude Code does.
    want("qodercn") ? Promise.all(ancestors.map((a, i) => findQodercnSessions([a, real[i]!], env))) : Promise.resolve([]),
    // Factory Droid CLI's sessions name their working folder in the transcript's first line.
    want("droid") ? findDroidSessions([...ancestors, ...real], env) : Promise.resolve([]),
    // Devin CLI stores each session's working folder in its database (or its meta.json).
    want("devin") ? findDevinSessions([...ancestors, ...real], env) : Promise.resolve([]),
  ]);
  const ranIn = new Set([...codex, ...interpreter, ...opencode, ...mimocode, ...copilot, ...cline, ...roo, ...kilo, ...aider, ...zed, ...continueSessions, ...vscode, ...goose, ...crush, ...openhands, ...codewhale, ...omp, ...forge, ...pi.flat(), ...janus.flat(), ...reasonix.flat(), ...freehand, ...deepcode, ...vibe, ...amazonq, ...codebuff, ...jcode, ...droid, ...devin].map((s) => (s.cwd ? path.resolve(s.cwd) : "")));
  for (let i = 0; i < ancestors.length; i++) {
    if ((claude[i]?.length ?? 0) > 0 || (cursor[i]?.length ?? 0) > 0 || (gemini[i]?.length ?? 0) > 0 || (qwen[i]?.length ?? 0) > 0 || (kimi[i]?.length ?? 0) > 0 || (pi[i]?.length ?? 0) > 0 || (janus[i]?.length ?? 0) > 0 || (reasonix[i]?.length ?? 0) > 0 || (qoder[i]?.length ?? 0) > 0 || (qodercn[i]?.length ?? 0) > 0 || ranIn.has(ancestors[i]!) || ranIn.has(real[i]!)) return ancestors[i];
  }
  return undefined;
}

/** The folder a Claude Code transcript ran in: the first `"cwd"` in its first 256 KB. */
async function transcriptCwd(file: string): Promise<string | undefined> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(256 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(buffer.toString("utf8", 0, bytesRead));
    return m ? (JSON.parse(`"${m[1]}"`) as string) : undefined;
  } catch {
    return undefined;
  } finally {
    await handle?.close();
  }
}

/** How many of a Claude Code project folder's newest transcripts are read to learn the folder it ran in. */
const CWD_CANDIDATES = 8;

/**
 * The folders with the newest sessions anywhere on this machine, newest first (at most `max`),
 * for the message when a folder has none: `recap` there can only point at them. Claude Code's
 * project folders are named after a path with every other character turned into `-`, so the
 * folder is read from the transcript itself.
 */
export async function newestSessionFolders(
  agent: AgentChoice = "auto",
  env: Record<string, string | undefined> = process.env,
  max = 3,
): Promise<{ dir: string; agent: Agent; modified: number }[]> {
  const found: { dir: string; agent: Agent; modified: number }[] = [];
  if (agent === "auto" || agent === "claude-code") {
    const projects = path.join(claudeConfigDir(env), "projects");
    const folders = await fs.readdir(projects).catch(() => [] as string[]);
    const newest = await Promise.all(
      folders.map(async (name) => {
        const folder = path.join(projects, name);
        const files = (await fs.readdir(folder).catch(() => [] as string[])).filter((f) => f.endsWith(".jsonl"));
        const dated: { file: string; modified: number }[] = [];
        for (const f of files) {
          const stat = await fs.stat(path.join(folder, f)).catch(() => null);
          if (stat?.isFile()) dated.push({ file: path.join(folder, f), modified: stat.mtimeMs });
        }
        return dated.sort((a, b) => b.modified - a.modified);
      }),
    );
    const ranked = newest.filter((files) => files.length > 0).sort((a, b) => b[0]!.modified - a[0]!.modified).slice(0, max * 2);
    for (const files of ranked) {
      // The newest transcript names the folder it ran in. When that file yields no `cwd` (empty,
      // binary, unreadable, still being written, or a link to something else) the next newest is
      // tried, so one bad file cannot hide the folder's sessions from `projects`,
      // `search_sessions` and `compare_sessions`.
      for (const candidate of files.slice(0, CWD_CANDIDATES)) {
        const dir = await transcriptCwd(candidate.file);
        if (dir) {
          found.push({ dir, agent: "claude-code", modified: candidate.modified });
          break;
        }
      }
    }
  }
  // Cursor's project folders are named after a path with runs of other characters turned into one
  // `-`, and its transcripts do not name the folder: they cannot be pointed at from here.
  // Codex-like sessions can live on any drive: on Windows the current folder, the home folder and the
  // temp folder need not share one, so look on the drive of each (on macOS and Linux all are "/").
  const codexRoots = [...new Set([process.cwd(), os.homedir(), os.tmpdir()].map((p) => path.parse(p).root))];
  if (agent === "auto" || agent === "codex") {
    for (const s of await findCodexSessions(codexRoots, env)) if (s.cwd) found.push({ dir: s.cwd, agent: "codex", modified: s.modified });
  }
  // Open Interpreter is a Codex fork: the same rollouts under its own home.
  if (agent === "auto" || agent === "open-interpreter") {
    for (const s of await findCodexSessions(codexRoots, env, false, "open-interpreter")) if (s.cwd) found.push({ dir: s.cwd, agent: "open-interpreter", modified: s.modified });
  }
  // Gemini CLI writes the folder's path in `.project_root` beside its sessions.
  if (agent === "auto" || agent === "gemini") {
    for (const g of (await newestGeminiFolders(env)).slice(0, max * 2)) found.push({ dir: g.dir, agent: "gemini", modified: g.modified });
  }
  // OpenCode keeps each session's folder.
  if (agent === "auto" || agent === "opencode") {
    for (const o of (await newestOpenCodeFolders(env, max * 2)).slice(0, max * 2)) found.push({ dir: o.dir, agent: "opencode", modified: o.modified });
  }
  // MiMo Code keeps its sessions the same way, in its own database.
  if (agent === "auto" || agent === "mimocode") {
    for (const o of (await newestMiMoCodeFolders(env, max * 2)).slice(0, max * 2)) found.push({ dir: o.dir, agent: "mimocode", modified: o.modified });
  }
  // Copilot CLI writes each session's folder in its workspace.yaml and first event.
  if (agent === "auto" || agent === "copilot") {
    for (const c of await newestCopilotFolders(env, max * 2)) found.push({ dir: c.dir, agent: "copilot", modified: c.modified });
  }
  // Cline's tasks name their folder in the first message (or state/taskHistory.json).
  if (agent === "auto" || agent === "cline") {
    for (const c of await newestClineFolders(env, max * 2)) found.push({ dir: c.dir, agent: "cline", modified: c.modified });
  }
  // Roo Code's tasks and Kilo Code's sessions the same way.
  if (agent === "auto" || agent === "roo") {
    for (const c of await newestRooFolders(env, max * 2)) found.push({ dir: c.dir, agent: "roo", modified: c.modified });
  }
  if (agent === "auto" || agent === "kilo") {
    for (const c of await newestKiloFolders(env, max * 2)) found.push({ dir: c.dir, agent: "kilo", modified: c.modified });
  }
  // Zed's threads name the folders of their project.
  if (agent === "auto" || agent === "zed") {
    for (const c of await newestZedFolders(env, max * 2)) found.push({ dir: c.dir, agent: "zed", modified: c.modified });
  }
  // Continue's sessions name the folder they ran in.
  if (agent === "auto" || agent === "continue") {
    for (const c of await newestContinueFolders(env, max * 2)) found.push({ dir: c.dir, agent: "continue", modified: c.modified });
  }
  // VS Code's chat sessions name the folders of their window.
  if (agent === "auto" || agent === "vscode") {
    for (const c of await newestVsCodeFolders(env, max * 2)) found.push({ dir: c.dir, agent: "vscode", modified: c.modified });
  }
  // Goose's sessions name their working folder.
  if (agent === "auto" || agent === "goose") {
    for (const c of await newestGooseFolders(env, max * 2)) found.push({ dir: c.dir, agent: "goose", modified: c.modified });
  }
  // Qwen Code's records name the folder they ran in.
  if (agent === "auto" || agent === "qwen") {
    for (const c of await newestQwenFolders(env, max * 2)) found.push({ dir: c.dir, agent: "qwen", modified: c.modified });
  }
  // Kimi CLI's kimi.json names the folder of each sessions folder.
  if (agent === "auto" || agent === "kimi") {
    for (const c of await newestKimiFolders(env, max * 2)) found.push({ dir: c.dir, agent: "kimi", modified: c.modified });
  }
  // Crush's projects.json names the folders it ran in.
  if (agent === "auto" || agent === "crush") {
    for (const c of await newestCrushFolders(env, max * 2)) found.push({ dir: c.dir, agent: "crush", modified: c.modified });
  }
  // OpenHands names the folder of each conversation (its workspace).
  if (agent === "auto" || agent === "openhands") {
    for (const c of await newestOpenHandsFolders(env, max * 2)) found.push({ dir: c.dir, agent: "openhands", modified: c.modified });
  }
  // Deep Code CLI names the folder of each project in its sessions-index.json (originalPath).
  if (agent === "auto" || agent === "deepcode") {
    for (const c of await newestDeepCodeFolders(env, max * 2)) found.push({ dir: c.dir, agent: "deepcode", modified: c.modified });
  }
  // Codewhale stores the workspace folder on each saved session.
  if (agent === "auto" || agent === "codewhale") {
    for (const c of await newestCodewhaleFolders(env, max * 2)) found.push({ dir: c.dir, agent: "codewhale", modified: c.modified });
  }
  // oh-my-pi's session headers name the folder each session ran in.
  if (agent === "auto" || agent === "omp") {
    for (const c of await newestOmpFolders(env, max * 2)) found.push({ dir: c.dir, agent: "omp", modified: c.modified });
  }
  // Forge's one database names the folders its sessions ran in.
  if (agent === "auto" || agent === "forge") {
    for (const c of await newestForgeFolders(env, max * 2)) found.push({ dir: c.dir, agent: "forge", modified: c.modified });
  }
  // pi's session headers name their folder.
  if (agent === "auto" || agent === "pi") {
    for (const c of await newestPiFolders(env, max * 2)) found.push({ dir: c.dir, agent: "pi", modified: c.modified });
  }
  // Janus's session headers (the same pi format) name their folder.
  if (agent === "auto" || agent === "janus") {
    for (const c of await newestJanusFolders(env, max * 2)) found.push({ dir: c.dir, agent: "janus", modified: c.modified });
  }
  // Reasonix names the workspace folder on each project's folder (desktop-projects.json) or sidecar (workspace_root).
  if (agent === "auto" || agent === "reasonix") {
    for (const c of await newestReasonixFolders(env, max * 2)) found.push({ dir: c.dir, agent: "reasonix", modified: c.modified });
  }
  // FreeHand names the folder of each session in its session.json.
  if (agent === "auto" || agent === "freehand") {
    for (const c of await newestFreeHandFolders(env, max * 2)) found.push({ dir: c.dir, agent: "freehand", modified: c.modified });
  }
  // Mistral Vibe's meta.json names the working folder of each session.
  if (agent === "auto" || agent === "vibe") {
    for (const c of await newestVibeFolders(env, max * 2)) found.push({ dir: c.dir, agent: "vibe", modified: c.modified });
  }
  // Amazon Q keys each conversation by the folder it ran in.
  if (agent === "auto" || agent === "amazon-q") {
    for (const c of await newestAmazonQFolders(env, max * 2)) found.push({ dir: c.dir, agent: "amazon-q", modified: c.modified });
  }
  if (agent === "auto" || agent === "codebuff") {
    for (const c of await newestCodebuffFolders(env, max * 2)) found.push({ dir: c.dir, agent: "codebuff", modified: c.modified });
  }
  // jcode names the folder of each session in its snapshot (or its recent-session index).
  if (agent === "auto" || agent === "jcode") {
    for (const c of await newestJcodeFolders(env, max * 2)) found.push({ dir: c.dir, agent: "jcode", modified: c.modified });
  }
  // Qoder CLI's transcripts carry the folder they ran in (the project folder name is lossy).
  if (agent === "auto" || agent === "qoder") {
    for (const c of await newestQoderFolders(env, max * 2)) found.push({ dir: c.dir, agent: "qoder", modified: c.modified });
  }
  // Qoder CLI CN's transcripts carry the folder they ran in (the project folder name is lossy).
  if (agent === "auto" || agent === "qodercn") {
    for (const c of await newestQodercnFolders(env, max * 2)) found.push({ dir: c.dir, agent: "qodercn", modified: c.modified });
  }
  // Factory Droid CLI's transcripts carry the folder they ran in in their summary line.
  if (agent === "auto" || agent === "droid") {
    for (const c of await newestDroidFolders(env, max * 2)) found.push({ dir: c.dir, agent: "droid", modified: c.modified });
  }
  // Devin CLI's sessions (the database and the file store) name the folder they ran in.
  if (agent === "auto" || agent === "devin") {
    for (const c of await newestDevinFolders(env, max * 2)) found.push({ dir: c.dir, agent: "devin", modified: c.modified });
  }
  // Aider keeps its history in the repository, with no list of repositories: no folder can be named from here.
  const seen = new Set<string>();
  return found
    .sort((a, b) => b.modified - a.modified)
    .filter((f) => !seen.has(f.dir) && seen.add(f.dir))
    .slice(0, max);
}

/** "just now", "5 min ago", "2 h ago", "3 days ago". */
export function ago(ms: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - ms) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}
