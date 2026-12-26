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

/** What one mark on the replay timeline is: an edit, a file read, or a search. */
export type TimelineKind = "edit" | "read" | "search";

/**
 * One touch on the replay timeline (`session-timeline.ts`). Paths, times and counts only: never
 * a command, a prompt, a search pattern or a line of a file.
 */
export interface TimelineEvent {
  /** Milliseconds after the timeline's `start`. */
  t: number;
  k: TimelineKind;
  /**
   * Indices into {@link SessionTimeline.paths}: the file edited or read, the files a search
   * returned (or the folder it searched), or the files of one commit. Empty for a search of the
   * whole folder.
   */
  p: number[];
  /** Edits: lines added and removed. */
  add?: number;
  del?: number;
  /** Edits: the file was created. */
  new?: true;
  /** More paths than `p` holds (a commit of hundreds of files). */
  more?: number;
  /** Git timelines: the uncommitted work, placed at the end. */
  uncommitted?: true;
}

/**
 * A session's touches in time order, for the replay timeline under the map (`recap --open`).
 * Travels once with the first map read; capped at a fixed number of events.
 */
export interface SessionTimeline {
  version: 1;
  source: "claude-code" | "git";
  /** Unix ms of the timeline's start and end. */
  start: number;
  end: number;
  /** Paths relative to the mapped folder, each once; events point into it. */
  paths: string[];
  /** Indices into `paths` of edited files that deserve a second look (CI, dependencies, secrets...). */
  risky: number[];
  /** In time order (ties keep the transcript's order). */
  events: TimelineEvent[];
  /** Per kind: how many events the timeline holds, and how many the session had in this folder. */
  counts: Record<TimelineKind, { shown: number; total: number }>;
  /** Touches outside the folder: not on the map, so not on the timeline. */
  outside: number;
  /** Set when the events were capped: the most the timeline holds. */
  cap?: number;
}

/**
 * One agent session in a folder (`vibe-atlas sessions`, the `--open` view's session list). Counts,
 * times and a title only: the title is the agent's own or made from the edits, never a prompt;
 * `prompt` is set only when the person asked for it (`--prompts`), and never in the view.
 */
export interface SessionRow {
  /** 1-based position in the folder's sessions, newest first: what `recap <n>` takes. */
  index: number;
  id: string;
  agent: "claude-code" | "codex" | "open-interpreter" | "cursor" | "gemini" | "opencode" | "mimocode" | "copilot" | "cline" | "roo" | "kilo" | "aider" | "zed" | "continue" | "vscode" | "goose" | "qwen" | "kimi" | "crush" | "openhands" | "codewhale" | "omp" | "forge" | "pi" | "janus" | "reasonix" | "freehand" | "deepcode" | "vibe" | "amazon-q" | "codebuff" | "jcode" | "qoder" | "qodercn" | "droid" | "devin";
  /** Unix ms of the first and last entry with a time. */
  start?: number;
  end?: number;
  /** Unix ms of the transcript's last write. */
  modified: number;
  toolCalls: number;
  /** Prompts typed by the person, where the agent's reader counts them (Claude Code, Codex, Open Interpreter). */
  prompts?: number;
  subagents: number;
  /** Files edited inside the folder (created ones included), and how many of them are new. */
  edited: number;
  created: number;
  /** Files edited outside the folder. */
  outside: number;
  added: number;
  removed: number;
  /** Files git saw change during the session that no edit tool touched; absent outside git. */
  byCommands?: number;
  /** Things worth a second look: risky files and commands (outside edits included). */
  flags: number;
  commands: number;
  /** The folders most edits landed in (at most 3). */
  areas: string[];
  title: string;
  /** Where the title came from: the agent's own (`agent`) or the edits (`edits`). */
  titleFrom: "agent" | "edits";
  /** The first prompt, shortened and masked: only with `--prompts`. */
  prompt?: string;
  /**
   * Files touched, relative to the folder: files edited in it plus files its shell commands
   * changed (from git), sorted. Only with `paths: true` (the digest), so the list is unchanged.
   */
  files?: string[];
  /**
   * Files edited in the folder, with edit counts, line counts and the last edit time. Only with
   * `fileEdits: true` (the files ranking), so the list is unchanged.
   */
  fileEdits?: SessionFileEdit[];
  /**
   * Files read in the folder but never edited there, relative to the folder, sorted. Only with
   * `fileReads: true` (file history), so the list is unchanged.
   */
  readOnly?: string[];
  /**
   * The shell command lines the session's run tool calls recorded, in the order run (each
   * collapsed to one line, secrets masked, the home folder written ~). Only with
   * `commandLines: true` (the commands ranking), so the list is unchanged.
   */
  commandLines?: string[];
  /**
   * The risky shell commands the session ran (those a recap flags), in the order run: the
   * command line with secrets masked and the reason; commands that never ran are skipped. Only
   * with `riskyCommands: true` (the agent report), so the list is unchanged.
   */
  riskyCommands?: { command: string; reason: string }[];
  /**
   * The review checklist of the session on the map (`recap --open`, a pick in the view): only on
   * the row of a session that was recapped in full, never in the list. No command lines.
   */
  review?: SessionReview;
}

/** One file a session edited in the folder (`fileEdits: true` rows): counts and the last edit time only. */
export interface SessionFileEdit {
  /** Relative to the folder. */
  path: string;
  /** Edit tool calls that touched it. */
  edits: number;
  added: number;
  removed: number;
  created: boolean;
  deleted: boolean;
  test: boolean;
  /** Unix ms of the last edit, when the transcript records it. */
  at?: number;
}

/** "Before you trust it" for the view: each question's status and answer (see `session-review.ts`). */
export interface SessionReview {
  look: number;
  ok: number;
  unknown: number;
  items: { status: "look" | "ok" | "unknown" | "note"; label: string; detail: string; files: string[] }[];
}

/** `/api/sessions`: the rows, how many sessions there are in all, and which one the map shows. */
export interface SessionListReply {
  total: number;
  rows: SessionRow[];
  current?: string;
  byCommandsNote?: string;
}
