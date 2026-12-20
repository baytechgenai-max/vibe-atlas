/** Types for `opencode-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export function story(name: string, dir: string): any;
export function writeStorage(dataDir: string, v1: any): void;
export function v1Sql(v1: any): string;
export function v2Sql(v2: any, options?: { parts?: boolean }): string;
export function writeDb(file: string, sql: string): Promise<void>;
export function writeClosedDb(file: string, sql: string): Promise<void>;
export function besideFile(file: string): string[];
export function hasSqlite3(): boolean;
