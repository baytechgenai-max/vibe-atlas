/** Types for `codewhale-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const T0: number;
export const MAIN_ID: string;
export const OLD_ID: string;
export const OTHER_ID: string;
export const AGENT_ID: string;
export const AGENT_CALL: string;
export function session(metadata: Record<string, unknown>, messages: unknown[], options?: { journal?: boolean }): Record<string, unknown>;
export function mainStory(root: string): Record<string, unknown>;
export function subagentTranscript(agentId?: string, root?: string): string;
export function subagentTranscriptPath(root: string, agentId?: string): string;
export function oldStory(root: string, id?: string): Record<string, unknown>;
export function oldReceipts(): Record<string, unknown>[];
export function hiddenSessions(root: string): Record<string, unknown>[];
export function writeCodewhaleSession(sessionsDir: string, saved: Record<string, unknown>, options?: { receipts?: unknown[]; subagents?: string }): string;
