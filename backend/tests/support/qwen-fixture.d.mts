/** Types for `qwen-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const MAIN_ID: string;
export const OLD_ID: string;
export const LEGACY_ID: string;
export function iso(m: number, s?: number): string;
export function projectName(dir: string): string;
export function envelope(display: unknown): { $qwenDisplayEnvelope: 1; enc: "deflate"; data: string };
export type QwenRecord = Record<string, unknown>;
export function mainStory(root: string): QwenRecord[];
export function subagentStory(root: string): QwenRecord[];
export function oldStory(root: string): QwenRecord[];
export function legacyStory(root: string): Record<string, unknown> & { sessionId: string };
export function writeQwenSession(qwenDir: string, root: string, id: string, records: QwenRecord[], subagents?: QwenRecord[][]): string;
export function writeQwenLegacy(qwenDir: string, root: string, story: Record<string, unknown> & { sessionId: string }): string;
