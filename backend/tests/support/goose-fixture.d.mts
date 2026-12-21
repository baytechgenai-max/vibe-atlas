/** Types for `goose-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const T0: number;
export interface GooseMessage {
  role: string;
  created: number;
  content: unknown[];
  metadata?: unknown;
}
export function currentStory(root: string): GooseMessage[];
export function subagentStory(): GooseMessage[];
export function oldStory(root: string): GooseMessage[];
export interface GooseRow {
  id: string;
  name?: string;
  cwd: string;
  created?: number;
  updated?: number;
  type?: string;
  parent?: string | null;
  userSet?: boolean;
  millis?: boolean;
  messages: GooseMessage[];
}
export function sessionsSql(rows: GooseRow[], options?: { layout?: "current" | "old" }): string;
export function writeSessions(dataDir: string, rows: GooseRow[], options?: { layout?: "current" | "old" }): Promise<string>;
export function writeLegacy(dataDir: string, id: string, cwd: string, messages: GooseMessage[], options?: { description?: string; extra?: Record<string, unknown> }): string;
