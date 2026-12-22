/** Types for `forge-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const T0: number;
export const MAIN_ID: string;
export const OLD_ID: string;
export const AGENT_ID: string;
export function ts(ms: number): string;
export function mainStory(root: string): unknown[];
export function subagentStory(root: string): unknown[];
export function oldStory(root: string, shift?: number): unknown[];
export interface ForgeRow {
  id: string;
  title?: string;
  context?: unknown;
  messages?: unknown[];
  created?: number;
  updated?: number;
  initiator?: string;
}
export function forgeSql(rows: ForgeRow[], options?: { layout?: "current" | "old" }): string;
export function writeForgeDb(baseDir: string, rows: ForgeRow[], options?: { layout?: "current" | "old" }): Promise<string>;
export function ensureDir(dir: string): string;
