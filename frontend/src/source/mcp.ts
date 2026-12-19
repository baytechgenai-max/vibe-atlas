/**
 * The MCP Apps host: the view is embedded in a chat (Claude, ChatGPT, VS Code, DeepSeek
 * Harness) and talks to the server through the host's App Bridge. Data reads are tool calls;
 * the host also pushes tool inputs and results, which carry the first map and later ones.
 */
import { App, applyDocumentTheme, applyHostFonts, applyHostStyleVariables, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import type { AtlasSnapshot, Highlight } from "../../../backend/src/types.ts";
import { splitMapRevision } from "../../../backend/src/revision-format.ts";
import { createHintQueue, toolCallId } from "../core/hints.ts";
import { describeCapabilities, GATE_MS } from "../core/capabilities.ts";
import { isSnapshot, type ErrorListener, type FilePreview, type SnapshotListener, type Source, type ViewHint } from "./types.ts";

interface ToolResult {
  isError?: boolean;
  content?: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

function errorText(result: ToolResult): string {
  return result.content?.find((c) => c.type === "text")?.text ?? "The request failed.";
}

export class McpSource implements Source {
  readonly kind = "mcp" as const;
  readonly capabilities = describeCapabilities(this, { pollCost: "tool-call", layout: "embedded" });
  private readonly app = new App({ name: "Vibe Atlas", version: "0.1.0" });
  /** Hints are one-shot and keyed by tool call, so parallel calls cannot swap views. */
  private readonly pendingView = createHintQueue<ViewHint>();
  private fullscreen = false;
  /**
   * The last reply per directory, with its revision. A poll sends the revision back as `since`;
   * the server answers `notModified` while nothing changed. An older server ignores `since` and
   * always sends the full reply, which is read as before.
   */
  private readonly lastHighlights = new Map<string, { rev: string; list: Highlight[] }>();
  private readonly lastSnapshot = new Map<string, { rev: string; snapshot: AtlasSnapshot }>();
  /**
   * How the server names each mapped folder in the view's own calls (`ref`: relative to its
   * workspace root, or an opaque handle), by the folder's absolute path. Hosts may show a view's
   * call arguments to the user (Open WebUI's consent dialog), so no absolute path goes there.
   * An older server sends no `ref`; its calls take the absolute path as before.
   */
  private readonly refs = new Map<string, string>();
  /** How the server watches files, as its last reply said; null when it did not say. */
  private live: string | null = null;
  /** One of this view's calls took so long that a person most likely approved it. */
  private slow = false;
  /** Injectable clock for the gate timing. */
  now: () => number = () => performance.now();

  async start(onSnapshot: SnapshotListener, onError: ErrorListener): Promise<void> {
    const app = this.app;

    app.ontoolinput = (params) => {
      const args = (params.arguments ?? {}) as { color_by?: string; focus?: string; view?: string };
      const hint: ViewHint = { colorBy: args.color_by, focus: args.focus, view: args.view };
      // Inputs for other tools (preview, data reads) carry no view fields and must not
      // displace a real hint waiting in the fallback slot.
      if (hint.colorBy !== undefined || hint.focus !== undefined || hint.view !== undefined) {
        this.pendingView.set(toolCallId(params), hint);
      }
    };

    app.ontoolresult = (result) => {
      void this.onToolResult(result as ToolResult, onSnapshot, onError);
    };

    app.ontoolcancelled = () => onError("The request was cancelled.");
    app.onhostcontextchanged = (context) => this.applyContext(context);
    app.onteardown = async () => ({});
    app.onerror = (error) => console.error("[vibe-atlas]", error);

    await app.connect();
    const context = app.getHostContext();
    if (context) this.applyContext(context);
  }

  private async onToolResult(r: ToolResult, onSnapshot: SnapshotListener, onError: ErrorListener): Promise<void> {
    // Consume this call's hint up front, whatever the result is, so completed calls
    // (including previews and poll results) cannot leave entries behind.
    const hint = this.pendingView.take(toolCallId(r));
    if (r.isError) return onError(errorText(r));
    const structured = r.structuredContent ?? {};
    // A host that echoes the view's own data reads here must not turn "not modified" into a map.
    if (structured.notModified === true) return;
    // Preview and poll results also arrive here in some hosts. Only map results carry a
    // root (or an embedded snapshot); everything else must not become a new snapshot.
    if (!r._meta?.atlas && !isSnapshot(structured.snapshot) && typeof structured.root !== "string") return;
    const view = { ...(hint ?? {}), ...((structured.view as ViewHint | undefined) ?? {}) };
    this.learn(structured.root, structured.ref, r._meta?.atlasLive);
    // Fast path: the full map rides along in `_meta`. Some hosts strip it, so fall back to asking.
    let snapshot = r._meta?.atlas ?? structured.snapshot;
    // A server run with `--snapshot-in-result` also sends the map and its revision here.
    const pushedRev = r._meta?.atlasRev ?? structured.atlasRev;
    if (isSnapshot(snapshot) && typeof pushedRev === "string") this.remember(snapshot.root, pushedRev, snapshot);
    if (!isSnapshot(snapshot)) {
      try {
        // Read the cached scan; a tool result must not trigger a full rescan. Only the
        // explicit Rescan button calls `reload`.
        snapshot = await this.snapshot(typeof structured.root === "string" ? structured.root : "");
      } catch (error) {
        return onError(error instanceof Error ? error.message : String(error));
      }
    }
    onSnapshot(snapshot as AtlasSnapshot, view);
  }

  private applyContext(context: McpUiHostContext): void {
    if (context.theme) applyDocumentTheme(context.theme);
    if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
    if (context.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
    if (context.displayMode) {
      this.fullscreen = context.displayMode === "fullscreen";
      document.documentElement.dataset.display = context.displayMode;
    }
  }

  /** Records what a reply said about a folder: its `ref` and how files are watched. */
  private learn(root: unknown, ref: unknown, live: unknown): void {
    if (typeof root === "string" && typeof ref === "string" && root) this.refs.set(root, ref);
    if (typeof live === "string") this.live = live;
  }

  /** The `path` argument for `root`: its ref, or (older server, nothing learned) the path itself. */
  private pathArg(root: string): string | undefined {
    return this.refs.get(root) ?? (root || undefined);
  }

  /**
   * One view tool call. `timed`: its time to settle counts toward `gated` (a forced rescan may
   * legitimately take seconds, so it does not).
   */
  private async call(name: string, args: Record<string, unknown>, timed = true): Promise<Record<string, unknown>> {
    const started = this.now();
    try {
      const result = (await this.app.callServerTool({ name, arguments: args })) as ToolResult;
      if (result.isError) throw new Error(errorText(result));
      return result.structuredContent ?? {};
    } finally {
      if (timed && this.now() - started > GATE_MS) this.slow = true;
    }
  }

  private async fetchSnapshot(root: string, rescan: boolean): Promise<AtlasSnapshot> {
    const last = this.lastSnapshot.get(root);
    const data = await this.call("atlas_data", { path: this.pathArg(root), rescan, since: last?.rev }, !rescan);
    const rev = typeof data.rev === "string" ? data.rev : null;
    let snapshot: AtlasSnapshot;
    if (data.notModified === true && last) {
      // Same files as last time; only the highlights (when they moved) and the scan time travel.
      const highlights = Array.isArray(data.highlights) ? (data.highlights as Highlight[]) : last.snapshot.highlights;
      const scannedAt = typeof data.scannedAt === "number" ? data.scannedAt : last.snapshot.scannedAt;
      snapshot = { ...last.snapshot, highlights, scannedAt };
    } else if (isSnapshot(data.snapshot)) {
      snapshot = data.snapshot;
    } else {
      throw new Error("The server returned no map data.");
    }
    this.learn(snapshot.root, data.ref, data.live);
    if (rev) {
      this.lastSnapshot.set(root, { rev, snapshot });
      this.remember(snapshot.root, rev, snapshot);
    }
    return snapshot;
  }

  /**
   * A map read (or a pushed map) also tells us the highlight revision: it is the second half of
   * the map revision. Recording it means the next highlight poll is "not modified" instead of
   * one more full list after every pushed result, in stripped and full hosts alike. An older
   * revision recorded out of order only costs one full reply; it can never hide a change.
   */
  private remember(root: string, mapRev: string, snapshot: AtlasSnapshot): void {
    this.lastSnapshot.set(root, { rev: mapRev, snapshot });
    const { highlights } = splitMapRevision(mapRev);
    if (highlights) this.lastHighlights.set(root, { rev: highlights, list: snapshot.highlights });
  }

  async reload(root: string): Promise<AtlasSnapshot> {
    return this.fetchSnapshot(root, true);
  }

  /** Reads the cached snapshot without walking the tree; used when a host strips `_meta`. */
  async snapshot(root: string): Promise<AtlasSnapshot> {
    return this.fetchSnapshot(root, false);
  }

  liveWatcher(): string | null {
    return this.live;
  }

  gated(): boolean {
    return this.slow;
  }

  async highlights(root: string): Promise<Highlight[]> {
    const last = this.lastHighlights.get(root);
    const data = await this.call("atlas_data", { path: this.pathArg(root), highlights_only: true, since: last?.rev });
    this.learn(root, data.ref, data.live);
    // The same array as last time, so the poller and controller see "nothing new" at a glance.
    if (data.notModified === true && last) return last.list;
    const list = (data.highlights as Highlight[] | undefined) ?? [];
    if (typeof data.rev === "string") this.lastHighlights.set(root, { rev: data.rev, list });
    return list;
  }

  async preview(root: string, file: string): Promise<FilePreview> {
    return (await this.call("file_preview", { path: this.pathArg(root), file })) as unknown as FilePreview;
  }

  async ask(text: string): Promise<boolean> {
    try {
      const { isError } = await this.app.sendMessage({ role: "user", content: [{ type: "text", text }] });
      return !isError;
    } catch {
      return false; // the host does not accept messages from views
    }
  }

  noteSelection(text: string): void {
    // Optional capability: hosts without it reject the request, which is fine to ignore.
    this.app.updateModelContext({ content: [{ type: "text", text }] }).catch(() => {});
  }

  hostTheme(): "light" | "dark" | null {
    const theme = this.app.getHostContext()?.theme;
    return theme === "light" || theme === "dark" ? theme : null;
  }

  async saveImage(name: string, base64: string): Promise<boolean> {
    try {
      const { isError } = await this.app.downloadFile({
        contents: [{ type: "resource", resource: { uri: `file:///${name}`, mimeType: "image/png", blob: base64 } }],
      });
      return !isError;
    } catch {
      return false; // hosts may refuse downloads; the browser view is the fallback
    }
  }

  async toggleFullscreen(): Promise<boolean> {
    const available = this.app.getHostContext()?.availableDisplayModes ?? [];
    const target = this.fullscreen ? "inline" : "fullscreen";
    if (!available.includes(target)) return false;
    try {
      const result = await this.app.requestDisplayMode({ mode: target });
      this.fullscreen = result.mode === "fullscreen";
      document.documentElement.dataset.display = result.mode;
      return true;
    } catch {
      return false;
    }
  }
}
