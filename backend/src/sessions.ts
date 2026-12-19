/**
 * Which agent's sessions a recap reads: Claude Code's transcripts, Codex's rollouts, or both
 * (the newest session of either wins).
 */
import { findCodexSessions, loadCodexSession, readCodexHead } from "./codex-session.ts";
import { findClaudeSessions, loadClaudeSession, type Agent, type ParsedSession, type SessionFile } from "./session-recap.ts";

/** `auto`: both agents' sessions for the folder, newest first. */
export type AgentChoice = Agent | "auto";

export const AGENT_LABELS: Record<AgentChoice, string> = { auto: "Claude Code or Codex", "claude-code": "Claude Code", codex: "Codex" };

/** The sessions recorded for `dirs` by the chosen agent(s), newest first. */
export async function findSessions(dirs: readonly string[], agent: AgentChoice = "auto", env: Record<string, string | undefined> = process.env): Promise<SessionFile[]> {
  const [claude, codex] = await Promise.all([
    agent === "codex" ? [] : findClaudeSessions(dirs, env),
    agent === "claude-code" ? [] : findCodexSessions(dirs, env),
  ]);
  return [...claude, ...codex].sort((a, b) => b.modified - a.modified);
}

/** Reads a session with the parser for its agent; a file given by path is recognized by its first line. */
export async function loadSession(session: SessionFile, fallbackCwd: string): Promise<ParsedSession> {
  const agent = session.agent ?? ((await readCodexHead(session.file)) ? "codex" : "claude-code");
  return agent === "codex" ? loadCodexSession(session, fallbackCwd) : loadClaudeSession(session, fallbackCwd);
}
