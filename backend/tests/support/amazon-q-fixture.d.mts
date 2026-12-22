/** Types for `amazon-q-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const T0: number;
export const MAIN_ID: string;
export const OLD_ID: string;
export const OLD_SHIFT: number;
export function mainStory(root: string): unknown[];
export function oldStory(root: string, shift?: number): unknown[];
export function conversationState(id: string, history: unknown[]): Record<string, unknown>;
export interface AmazonQRow {
  key: string;
  state: Record<string, unknown> | string;
}
export function amazonQSql(rows: AmazonQRow[], options?: { conversations?: boolean }): string;
export function writeAmazonQDb(dataDir: string, rows: AmazonQRow[], options?: { conversations?: boolean }): Promise<string>;
