/** Types for `cline-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export interface ClineStory {
  id: string;
  manifest: Record<string, any>;
  messages: any[];
  child: any[];
  childName: string;
}
export const BASE: number;
export const SESSIONS_TABLE: string;
export function at(m: number, s?: number): number;
export function sdkStory(root: string): ClineStory;
export function migratedStory(root: string, id: string): ClineStory;
export function writeSession(data: string, story: ClineStory): string;
export function writeSdkStore(data: string, stories: ClineStory[], extra?: Record<string, { cwd?: string; workspaceRoot?: string }>): Promise<void>;
