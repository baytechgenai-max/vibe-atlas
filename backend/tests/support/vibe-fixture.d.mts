/** Types for `vibe-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const MAIN_ID: string;
export const OLD_ID: string;
export function iso(m: number, s?: number): string;
export function user(content: string, options?: { injected?: boolean }): Record<string, unknown>;
export type VibeMessage = Record<string, unknown>;
export function assistant(calls: [string, Record<string, unknown>][], content?: string): VibeMessage & { tool_calls: { id: string }[] };
export function tool(callId: string, name: string, content: string, output: Record<string, unknown> | undefined, options?: { cancelled?: boolean; duration?: number }): VibeMessage;
export function mainStory(root: string): Record<string, unknown>[];
export function oldStory(root: string): Record<string, unknown>[];
export function folderName(id: string, stamp?: string, prefix?: string): string;
export function writeVibeSession(saveDir: string, root: string, id: string, messages: Record<string, unknown>[], options?: { stamp?: string; prefix?: string; meta?: Record<string, unknown> }): string;
