/**
 * The local companion page: a normal browser tab served by `vibe-atlas open` on 127.0.0.1. Every
 * call is a token-guarded GET against the companion's JSON endpoints.
 */
import type { AtlasSnapshot, Highlight, SessionListReply, SessionRow, SessionTimeline } from "../../../backend/src/types.ts";
import { splitMapRevision } from "../../../backend/src/revision-format.ts";
import { describeCapabilities } from "../core/capabilities.ts";
import type { ErrorListener, FilePreview, SessionPick, SnapshotListener, Source, ViewHint } from "./types.ts";

export class HttpSource implements Source {
  readonly kind = "http" as const;
  readonly capabilities = describeCapabilities(this, { pollCost: "request", layout: "standalone" });
  private readonly token: string;
  private readonly dir: string | null;
  /** Initial view from the link: `&color=churn&focus=src/api` opens that view directly. */
  private readonly view: ViewHint;
  /**
   * The last body per endpoint with its ETag. Polls send `If-None-Match`, and a 304 (nothing
   * changed) reuses the body, so an idle highlight poll costs headers only.
   */
  private readonly revised = new Map<string, { etag: string; body: unknown }>();
  /** The companion said it holds highlight polls (`X-Atlas-Hold`); older ones answer at once. */
  private hold = 0;
  /**
   * How the companion watches files for live mode (`X-Atlas-Live`: `events`, `poll` or `off`);
   * null until a reply names it, and always from a server without live mode or older than it.
   */
  private live: string | null = null;
  /** Aborts the held highlight poll in flight, if any. */
  private held: AbortController | null = null;
  /** `recap --open`: the replay timeline the first map read carried. */
  private timeline: SessionTimeline | null = null;
  /** The session on the map, when the companion can list the folder's sessions (first map read, then picks). */
  private shown: SessionRow | null = null;

  constructor(search: string) {
    const params = new URLSearchParams(search);
    this.token = params.get("t") ?? "";
    this.dir = params.get("path");
    this.view = {
      colorBy: params.get("color") ?? undefined,
      focus: params.get("focus") ?? undefined,
      view: params.get("view") ?? undefined,
    };
    // `&theme=dark` or `&theme=light` overrides the system setting.
    const theme = params.get("theme");
    if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
  }

  private async get<T>(endpoint: string, extra: Record<string, string> = {}): Promise<T> {
    const query = new URLSearchParams({ t: this.token, ...extra });
    if (this.dir && !("path" in extra)) query.set("path", this.dir);
    // Previews carry no ETag; the map and highlights do, whatever the rescan flag says.
    const last = this.revised.get(endpoint);
    let response: Response;
    const abort = "wait" in extra ? new AbortController() : null;
    if (abort) this.held = abort;
    try {
      response = await fetch(`${endpoint}?${query.toString()}`, {
        cache: "no-store",
        headers: last ? { "If-None-Match": last.etag } : {},
        signal: abort?.signal,
      });
    } catch {
      if (abort?.signal.aborted) throw new Error("Poll given up.");
      throw new Error("Vibe Atlas is no longer running. Start it again and reopen the link it prints.");
    } finally {
      if (abort && this.held === abort) this.held = null;
    }
    if (endpoint === "/api/highlights") this.hold = Number(response.headers.get("X-Atlas-Hold")) || 0;
    if (endpoint !== "/api/preview") this.live = response.headers.get("X-Atlas-Live");
    if (response.status === 304 && last) return last.body as T;
    if (response.status === 403) throw new Error("This link has expired. Reopen the link printed by vibe-atlas.");
    const body = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status}).`);
    const etag = response.headers.get("ETag");
    if (etag) {
      this.revised.set(endpoint, { etag, body });
      if (endpoint === "/api/atlas") this.rememberHighlights(etag, body as { snapshot?: AtlasSnapshot });
    }
    return body;
  }

  /**
   * The map's ETag is `"<files>.<highlights>"`, and the highlights half is the highlight
   * endpoint's own ETag, so after a map read the next highlight poll can already be a 304.
   */
  private rememberHighlights(etag: string, body: { snapshot?: AtlasSnapshot }): void {
    const { highlights } = splitMapRevision(etag.replace(/^W\//, "").replace(/"/g, ""));
    if (!highlights || !body.snapshot) return;
    this.revised.set("/api/highlights", { etag: `"${highlights}"`, body: { root: body.snapshot.root, highlights: body.snapshot.highlights } });
  }

  async start(onSnapshot: SnapshotListener, onError: ErrorListener): Promise<void> {
    try {
      const { snapshot, replay, sessions } = await this.get<{ snapshot: AtlasSnapshot; replay?: SessionTimeline; sessions?: { current?: SessionRow } }>("/api/atlas");
      this.timeline = replay?.version === 1 && Array.isArray(replay.events) ? replay : null;
      this.shown = sessions?.current && typeof sessions.current.id === "string" ? sessions.current : null;
      onSnapshot(snapshot, this.view);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  }

  async reload(): Promise<AtlasSnapshot> {
    return (await this.get<{ snapshot: AtlasSnapshot }>("/api/atlas", { rescan: "1" })).snapshot;
  }

  async highlights(_root?: string, options: { hold?: boolean } = {}): Promise<Highlight[]> {
    // Held polls: the server answers when the highlights change, or after `hold` ms with a 304.
    // Never the first poll after a (re)start: that one must answer now, to show the map is live.
    const extra: Record<string, string> = this.hold > 0 && options.hold ? { wait: String(this.hold) } : {};
    return (await this.get<{ highlights: Highlight[] }>("/api/highlights", extra)).highlights;
  }

  replay(): SessionTimeline | null {
    return this.timeline;
  }

  hasSessions(): boolean {
    return this.shown !== null;
  }

  currentSession(): SessionRow | null {
    return this.shown;
  }

  async sessions(): Promise<SessionListReply> {
    return this.get<SessionListReply>("/api/sessions");
  }

  async pickSession(id: string): Promise<SessionPick> {
    const reply = await this.get<SessionPick>("/api/session", { id });
    const replay = reply.replay?.version === 1 && Array.isArray(reply.replay.events) ? reply.replay : null;
    this.timeline = replay;
    this.shown = reply.row;
    return { ...reply, replay };
  }

  liveWatcher(): string | null {
    return this.live;
  }

  holdsPolls(): boolean {
    return this.hold > 0;
  }

  release(): void {
    this.held?.abort();
  }

  async preview(_root: string, file: string): Promise<FilePreview> {
    return this.get<FilePreview>("/api/preview", { file });
  }

  async saveImage(name: string, base64: string): Promise<boolean> {
    // Blob URLs download reliably; Chrome refuses top-frame navigation to data: URLs.
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.rel = "noopener";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return true;
  }
}
