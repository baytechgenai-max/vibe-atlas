/** Types for `omp-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const MAIN_ID: string;
export const OLD_ID: string;
export const SUB_ID: string;
export const SLOT_BYTES: number;
export function ts(m: number, s?: number): number;
export function iso(m: number, s?: number): string;
export function folderName(dir: string): string;
export function titleSlot(title: string, source?: string, updatedAt?: string): string;
export function lineDiff(rows: [string, number, string][]): string;
export type OmpRecord = Record<string, unknown>;
export function mainStory(root: string): OmpRecord[];
export function subStory(root: string): OmpRecord[];
export function oldStory(root: string): OmpRecord[];
export function writeOmpSession(
  agentDir: string,
  root: string,
  id: string,
  entries: OmpRecord[],
  options?: { title?: string; titleSource?: string; titleSlot?: boolean; stamp?: string; bucket?: string; header?: Record<string, unknown>; subagents?: Record<string, OmpRecord[]> },
): string;
