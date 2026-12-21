/** Types for `continue-fixture.mjs` (plain JavaScript, shared with `infra/scripts/recap-check.mjs`). */
export function ideStory(dir: string): any;
export function cliStory(dir: string): any;
export interface ContinueRow {
  id: string;
  data: any;
  created: number;
  modified?: number;
  indexed?: boolean;
}
export function writeContinue(globalDir: string, rows: ContinueRow[]): string;
