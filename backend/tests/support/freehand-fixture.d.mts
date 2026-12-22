/** Types for `freehand-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const MAIN_ID: string;
export const OLD_ID: string;
export const CHAT_ID: string;
export const T0: number;
export function ts(m: number, s?: number): number;
export function created(m?: number, s?: number): string;
export function tailText(output: string, exit: number, killed?: boolean): string;
export interface FreeHandStep {
  kind: "user" | "assistant" | "call";
  at: [number, number];
  text?: string;
  tool?: string;
  args?: Record<string, unknown> | string;
  result?: { exit?: number; output?: string; killed?: boolean; error?: string };
}
export function mainStory(root: string): FreeHandStep[];
export function oldStory(root: string): FreeHandStep[];
export function responsesItems(story: FreeHandStep[]): Record<string, unknown>[];
export function anthropicItems(story: FreeHandStep[]): Record<string, unknown>[];
export function chatItems(story: FreeHandStep[]): Record<string, unknown>[];
export function journalRecords(story: FreeHandStep[], outputDir: string): Record<string, unknown>[];
export function writeFreeHandSession(
  home: string,
  id: string,
  options?: {
    cwd: string;
    created?: string;
    title?: string;
    interactive?: boolean;
    story?: FreeHandStep[];
    transcriptItems?: unknown[];
    format?: "responses" | "anthropic" | "chat";
    transcriptOnly?: boolean;
    journal?: boolean;
    modified?: number;
    meta?: boolean;
    turn?: number;
  },
): string;
