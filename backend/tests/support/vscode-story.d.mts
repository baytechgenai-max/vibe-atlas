/** Types for `vscode-story.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export const START: number;
export const END: number;
export function t(seconds: number): number;
export function fileUri(p: string): string;
export function uriJson(p: string): { $mid: number; path: string; scheme: string };
export function vscodeStory(root: string): any;
export function oldStory(root: string): any;
export function toLog(chat: unknown, options?: { torn?: boolean }): string;
export function writeChatFile(userData: string, hash: string, name: string, text: string, workspace?: unknown): string;
export function writeEmptyWindowFile(userData: string, name: string, text: string): string;
