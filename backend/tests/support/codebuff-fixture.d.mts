/** Types for `codebuff-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const MAIN_ID: string;
export const OLD_ID: string;
export const OTHER_ID: string;
export function ts(m: number, s?: number): number;
export type CodebuffStory = {
  root: string;
  messages: Record<string, unknown>[];
  history: Record<string, unknown>[];
  runState(extra?: Record<string, unknown>): Record<string, unknown>;
};
export function mainStory(root: string): CodebuffStory;
export function oldStory(root: string): CodebuffStory;
export function otherStory(root: string): CodebuffStory;
export function writeCodebuffChat(configDir: string, base: string, id: string, story: CodebuffStory, options?: { runState?: Record<string, unknown> | null; title?: string }): string;
