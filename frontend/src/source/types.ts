/**
 * The data-source contract the app talks to. Transport-free: each implementation lives in its
 * own module (`mcp.ts` for an MCP Apps host, `http.ts` for the local companion page), and
 * features read `capabilities` instead of asking which one they got.
 */
import type { AtlasSnapshot, Highlight, SessionListReply, SessionRow, SessionTimeline } from "../../../backend/src/types.ts";
import type { SourceCapabilities } from "../core/capabilities.ts";

export interface FilePreview {
  file: string;
  lines: string[];
  truncated: boolean;
  binary: boolean;
  bytes: number;
}

export interface ViewHint {
  colorBy?: string;
  focus?: string;
  /** Preset name from `show_atlas` (`overview`, `review`, `onboarding`) or `?view=`. */
  view?: string;
}

export type SnapshotListener = (snapshot: AtlasSnapshot, view: ViewHint) => void;
export type ErrorListener = (message: string) => void;

/** Where the map gets its data: the MCP host it is embedded in, or the local companion page. */
export interface Source {
  /** Transport name, for logs and diagnostics only; features read `capabilities`. */
  readonly kind: "mcp" | "http";
  /** What this source can do; derived from the methods it implements. */
  readonly capabilities: SourceCapabilities;
  /** Starts the source; `onSnapshot` fires for the first map and for every later one the host pushes. */
  start(onSnapshot: SnapshotListener, onError: ErrorListener): Promise<void>;
  reload(root: string): Promise<AtlasSnapshot>;
  /**
   * The current highlights. `hold`: the caller already shows a recent list, so a source whose
   * server can hold the poll until something changes may do so (see `holdsPolls`).
   */
  highlights(root: string, options?: { hold?: boolean }): Promise<Highlight[]>;
  /**
   * True once the server holds highlight polls open until something changes (the companion does,
   * with `wait`). The poller then asks again right after each answer instead of waiting a gap.
   */
  holdsPolls?(): boolean;
  /**
   * How the server watches files for live mode, as its last reply said (`events`, `poll`, `off`),
   * or null when it does not say (an older server; a server without live mode in a host).
   */
  liveWatcher?(): string | null;
  /**
   * In a host: true once one of this view's own tool calls took so long to settle that a person
   * most likely approved it (some hosts ask before every call a view makes). The poller then does
   * not poll on its own.
   */
  gated?(): boolean;
  /** Gives up a held poll in flight (it rejects). The poller calls it when it restarts. */
  release?(): void;
  preview(root: string, file: string): Promise<FilePreview>;
  /**
   * The session replay timeline that came with the first map (`recap --open`), or null. Data
   * that arrived with the map: calling it makes no request.
   */
  replay?(): SessionTimeline | null;
  /**
   * `recap --open`, `sessions --open`: the first map said the folder's agent sessions can be
   * listed. Then {@link sessions} lists them and {@link pickSession} puts one on the map.
   */
  hasSessions?(): boolean;
  /** The row of the session the map shows, as the first map read (or the last pick) said. */
  currentSession?(): SessionRow | null;
  /** Reads the list: only when the person opens it. */
  sessions?(): Promise<SessionListReply>;
  /** Shows session `id` on the map (its marks); resolves with its row and replay timeline. */
  pickSession?(id: string): Promise<SessionPick>;
  /** Sends a message into the conversation on the user's behalf. Only hosts can do this. */
  ask?(text: string): Promise<boolean>;
  /** Offers an image to the user as a download. Returns false when the host or browser declines. */
  saveImage?(name: string, base64: string): Promise<boolean>;
  /** Tells the model what the user is looking at, without sending a message. */
  noteSelection?(text: string): void;
  /** The theme the host currently asks for, when it has an opinion. `auto` follows it. */
  hostTheme?(): "light" | "dark" | null;
  toggleFullscreen?(): Promise<boolean>;
}

export interface SessionPick {
  session: string;
  row: SessionRow;
  replay: SessionTimeline | null;
  reason: string | null;
}

/** True for anything shaped like a snapshot; tool results and pushes are checked with it. */
export function isSnapshot(value: unknown): value is AtlasSnapshot {
  return typeof value === "object" && value !== null && Array.isArray((value as AtlasSnapshot).files);
}
