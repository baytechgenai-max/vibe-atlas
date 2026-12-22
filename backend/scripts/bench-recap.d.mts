export interface BenchWorkspace {
  dir: string;
  home: string;
  repo: string;
  project: string;
  bigSession: string;
  bigBytes: number;
}
export function buildWorkspace(options?: { dir: string; files?: number; calls?: number; sessions?: number; big?: number }): BenchWorkspace;
export function normalizeOutput(text: string, work: Pick<BenchWorkspace, "dir" | "home" | "repo">): string;
