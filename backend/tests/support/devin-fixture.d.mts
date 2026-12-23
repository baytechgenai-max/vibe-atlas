/** Types for `devin-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const T0: number;
export const MAIN_ID: string;
export const OLDER_ID: string;
export const HIDDEN_ID: string;
export const SUBAGENT_HEAD: number;
export interface DevinNode {
  node_id: number;
  parent_id: number | null;
  message: Record<string, unknown>;
  at: number;
  metadata: Record<string, unknown> | null;
}
export interface DevinStory {
  id: string;
  title: string;
  cwd: string;
  nodes: DevinNode[];
  subagentHeads: { agent_id: string; chain_node_id: number }[];
}
export function mainStory(root: string): DevinStory;
export function olderStory(root: string): DevinStory;
export function hiddenStory(root: string): DevinStory;
export function logText(story: DevinStory, opts?: { torn?: boolean; noise?: boolean }): string;
export function metaJson(story: DevinStory, extra?: Record<string, unknown>): string;
export function writeFileStore(dataDir: string, story: DevinStory, opts?: { meta?: Record<string, unknown>; torn?: boolean; noise?: boolean }): string;
export function dbSql(stories: DevinStory[], opts?: { hidden?: DevinStory[] }): string;
export function writeDevinDb(dataDir: string, stories: DevinStory[], hidden?: DevinStory[]): Promise<string>;
