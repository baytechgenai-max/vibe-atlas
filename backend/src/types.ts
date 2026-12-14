/**
 * Shared data types for Vibe Atlas.
 *
 * The snapshot is the single payload that travels from the scanner to the UI.
 * Files are encoded as tuples to keep large repositories small on the wire.
 */

/** [path, lines, bytes, languageIndex, churn, lastCommitUnixSeconds, flags] */
export type FileTuple = [string, number, number, number, number, number, number];

/** Bit flags stored in the last slot of a {@link FileTuple}. */
export const FLAG_DIRTY = 1; // uncommitted changes in the working tree
export const FLAG_BINARY = 2; // binary or unreadable; `lines` is 0
export const FLAG_ESTIMATED = 4; // file too large to read; `lines` is estimated

export interface LanguageInfo {
  name: string;
  color: string;
}

export interface Highlight {
  path: string;
  note?: string;
  /**
   * What the agent is doing with the file. `changed` is never set by the agent: live mode adds it
   * when the file changes on disk (`live-watch.ts`), and only the view sees it.
   */
  kind: "reading" | "editing" | "planned" | "done" | "issue" | "changed";
  /** Unix milliseconds. */
  at: number;
  /**
   * Set on a read the optional Claude Code hook reported (`Read`, `Grep`, `Glob`, `LS`; the tool
   * is the note). Like `changed`, it is view-only and short-lived: the view fades it out, the
   * server drops it, and the model never sees it.
   */
  live?: true;
}

export interface Hotspot {
  path: string;
  lines: number;
  churn: number;
  /** 0..1, higher means changed often and large. */
  score: number;
  language: string;
}

export interface AtlasTotals {
  files: number;
  lines: number;
  bytes: number;
  /**
   * Files that exist but were left out of `files`: the smallest ones past `maxFiles`, plus any
   * listed paths past the scan's candidate ceiling.
   */
  truncated: number;
  dirty: number;
  /**
   * Files and folders the scan was not allowed to read (permission denied). Unreadable folders
   * and the files under them are left out; an unreadable file is drawn with no line count.
   * Absent when everything was readable.
   */
  unreadable?: number;
}

export interface AtlasSnapshot {
  version: 1;
  /** Display name of the scanned directory. */
  name: string;
  /** Absolute path of the scanned directory. */
  root: string;
  /** Unix milliseconds. */
  scannedAt: number;
  git: {
    isRepo: boolean;
    /** True when history is truncated (a shallow clone); churn covers only the fetched commits. */
    shallow?: boolean;
    branch?: string;
    /** Number of days of history the churn numbers cover. */
    churnDays: number;
    commitsScanned: number;
  };
  totals: AtlasTotals;
  languages: LanguageInfo[];
  files: FileTuple[];
  highlights: Highlight[];
}

/** The compact, model-facing summary of a snapshot. */
export interface AtlasSummary {
  name: string;
  root: string;
  branch?: string;
  totals: AtlasTotals;
  git: { isRepo: boolean; shallow: boolean; churnDays: number; commitsScanned: number };
  topLanguages: { language: string; lines: number; files: number; share: number }[];
  /** Share of lines per top-level directory, largest first. */
  directories: { name: string; lines: number; share: number }[];
  hotspots: Hotspot[];
  /** The newest few highlights (notes shortened), newest first; the map shows all of them. */
  highlights: Highlight[];
  /** How many highlights the map holds in total. */
  highlightCount?: number;
  /** Where a browser can open the same map when the host cannot render app UIs. */
  browserUrl?: string;
}
