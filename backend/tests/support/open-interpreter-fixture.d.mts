/** Types for `open-interpreter-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const MAIN_ID: string;
export const OLD_ID: string;
export const SUB_ID: string;
export const T0: number;
export const at: (s: number) => string;
export function mainStory(cwd: string): string[];
export function subStory(cwd: string): string[];
export function oldStory(cwd: string): string[];
export function writeSession(home: string, id: string, lines: string[], mtime?: Date): string;
export function writeIndex(home: string, entries: { id: string; thread_name: string }[]): void;
