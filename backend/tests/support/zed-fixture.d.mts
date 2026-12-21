/** Types for `zed-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export function zedStory(name: string, dir: string): any;
export function hasZstd(): boolean;
export function zstdOf(json: unknown): Buffer;
export interface ZedRow {
  id: string;
  title: string;
  updated: string;
  created?: string;
  folders?: string[];
  parent?: string | null;
  json: unknown;
  type?: "zstd" | "json";
}
export function threadsSql(rows: ZedRow[], options?: { layout?: "current" | "old" }): string;
export function writeThreads(dataDir: string, rows: ZedRow[], options?: { layout?: "current" | "old" }): Promise<string>;
