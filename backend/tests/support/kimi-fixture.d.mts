/** Types for `kimi-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const MAIN_ID: string;
export const OLD_ID: string;
export const FORK_ID: string;
export const FG_AGENT: string;
export const BG_AGENT: string;
export const METADATA: { type: "metadata"; protocol_version: string };
export function ts(m: number, s?: number): number;
export function folderName(dir: string): string;
export type KimiRecord = Record<string, unknown>;
export function mainStory(root: string): KimiRecord[];
export function foregroundStory(root: string): KimiRecord[];
export function backgroundStory(root: string): KimiRecord[];
export function oldStory(root: string): KimiRecord[];
export function forkStory(root: string): KimiRecord[];
export function writeKimiSession(share: string, root: string, id: string, records: KimiRecord[], options?: { state?: Record<string, unknown>; subagents?: Record<string, KimiRecord[]> }): string;
