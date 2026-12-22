/** Types for `mimocode-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const T0: number;
export const MAIN_ID: string;
export const SUB_ID: string;
export const OLD_ID: string;
export function at(m: number, s?: number, ms?: number): number;
export function mainStory(repo: string): any;
export function oldStory(repo: string): any;
export function mimocodeSql(story: any, repo: string): string;
export function writeMiMoDb(file: string, story: any, repo: string): Promise<void>;
