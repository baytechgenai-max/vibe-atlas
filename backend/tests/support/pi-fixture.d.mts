/** Types for `pi-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const MAIN_ID: string;
export const OLD_ID: string;
export const FORK_ID: string;
export const T0: number;
export function ts(m: number, s?: number): number;
export function folderName(dir: string): string;
export type PiEntry = Record<string, unknown>;
export function mainStory(root: string): PiEntry[];
export function oldStory(root: string): PiEntry[];
export function forkTail(root: string): PiEntry[];
export function writePiSession(agentDir: string, root: string, sessionId: string, entries: PiEntry[], options?: { cwd?: string; version?: number; parentSession?: string; created?: number; mtime?: number }): string;
