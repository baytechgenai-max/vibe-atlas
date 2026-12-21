/** Types for `crush-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const T0: number;
export const MAIN_ID: string;
export const OLD_ID: string;
export const AGENT_CALL: string;
export interface CrushFixtureMessage {
  role: string;
  created: number;
  parts: unknown[] | string;
  summary?: boolean;
}
export function mainStory(root: string): CrushFixtureMessage[];
export function subagentStory(): CrushFixtureMessage[];
export function oldStory(root: string, shift?: number): CrushFixtureMessage[];
export interface CrushRow {
  id: string;
  title?: string;
  parent?: string | null;
  created?: number;
  updated?: number;
  messages: CrushFixtureMessage[];
}
export function crushSql(rows: CrushRow[], options?: { layout?: "current" | "old" }): string;
export function writeCrushDb(dataDir: string, rows: CrushRow[], options?: { layout?: "current" | "old" }): Promise<string>;
export function writeProjects(globalData: string, projects: { path: string; data_dir: string; last_accessed?: string }[]): string;
