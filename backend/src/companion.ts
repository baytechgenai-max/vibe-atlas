import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { removeHookState, writeHookState } from "./live-hook.ts";
import { etagMatches, etagOf, mapRevision } from "./revision.ts";
import { isInside, MAX_READ_PULSES, READ_TOOLS, type AtlasStore } from "./store.ts";
import type { SessionRow } from "./types.ts";

export interface Companion {
  port: number;
  /** The preferred port, when it was taken and an ephemeral one is used instead. */
  portTaken?: number;
  /** Browser URL for the map of `root` (defaults to the workspace root). */
  url(root?: string): string;
  close(): Promise<void>;
}

export interface CompanionDeps {
  store: AtlasStore;
  loadUi: () => Promise<string>;
  /** Preferred port; an ephemeral port is used when it is taken. */
  port?: number;
  /**
   * Live mode is on: leave the address for the optional Claude Code hook (`live-hook.ts`), so it
   * can name the tool call behind a change. Removed again on `close`.
   */
  hookState?: boolean;
  /** Longest hold of a highlight poll, in ms (default {@link MAX_HOLD_MS}; tests use less). */
  holdMs?: number;
  /**
   * Live mode was asked for: how files are watched once the watcher has started (`events`,
   * `poll`, or `off` when it could not start), undefined while it is still starting. Sent as
   * `X-Atlas-Live` on map and highlight reads, so a fresh tab can say it waits for changes.
   */
  liveMode?: () => LiveModeName | undefined;
  /**
   * `sessions --open` and `recap --open`: the folder's agent sessions, and picking one (its recap
   * becomes the map's marks and its timeline the replay). Without it, `/api/sessions` is a 404.
   */
  sessions?: SessionsApi;
}

/** What the view may ask about the folder's sessions (`/api/sessions`, `/api/session?id=`). */
export interface SessionsApi {
  /** The row of the session on the map: rides with the first map read, so the view names it without a request. */
  current(): SessionRow;
  /** The rows of `vibe-atlas sessions` (never prompts), and which one the map shows now. */
  list(): Promise<unknown>;
  /** Shows session `id` on the map: its marks and its replay timeline, which the reply carries. */
  pick(id: string): Promise<unknown>;
}

/** What `X-Atlas-Live` says: the watcher kind, or `off`. Absent when live mode was not asked for. */
export type LiveModeName = "events" | "poll" | "off";

/** The `X-Atlas-Live` header for a reply, or none. A header, not a body field: 304s carry it too. */
function liveHeader(deps: Pick<CompanionDeps, "liveMode">): Record<string, string> {
  const mode = deps.liveMode?.();
  return mode ? { "X-Atlas-Live": mode } : {};
}

/**
 * What `vibe-atlas open` prints under its link: what the token is for, and why the port is not
 * the usual one when a second `open` (or anything else) already holds it.
 */
export function openHints(companion: Pick<Companion, "port" | "portTaken">): string {
  const lines = ["Open the link in your browser. Its t= token is private to this run; a restart prints a new link."];
  if (companion.portTaken !== undefined) {
    lines.push(`Port ${companion.portTaken} was in use (another vibe-atlas open?), so this one uses ${companion.port}.`);
  }
  return lines.map((line) => `${line}\n`).join("");
}

/** Longest a highlight poll is held open waiting for a change, in ms. */
export const MAX_HOLD_MS = 25_000;

const DEFAULT_PORT = 4319;

/** The real path of `file`, or of its folder plus its name when the file is gone. */
function realish(file: string): string {
  try {
    return fs.realpathSync(file);
  } catch {
    try {
      return path.join(fs.realpathSync(path.dirname(file)), path.basename(file));
    } catch {
      return path.resolve(file);
    }
  }
}

function send(res: http.ServerResponse, status: number, type: string, body: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...extra,
  });
  res.end(body);
}

/**
 * A JSON reply with an ETag, or a bodiless 304 when the request's `If-None-Match` already names
 * it. A view polling for highlights then pays a few hundred header bytes while nothing changes.
 */
function sendRevised(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  rev: string,
  body: () => string,
  extra: Record<string, string> = {},
): void {
  const etag = etagOf(rev);
  if (etagMatches(req.headers["if-none-match"], rev)) {
    res.writeHead(304, { ETag: etag, "Cache-Control": "no-store", ...extra });
    res.end();
    return;
  }
  send(res, 200, "application/json", body(), { ETag: etag, ...extra });
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => reject(error);
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", onError);
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : port);
    });
  });
}

/**
 * Starts the local companion page: the same map UI served to a normal browser tab,
 * for hosts that cannot render MCP App views inline.
 *
 * It binds to 127.0.0.1 only. Every request must carry the per-process token and a
 * loopback Host header, so another website open in the user's browser cannot read
 * file contents through it (cross-site requests and DNS rebinding both fail).
 */
export async function startCompanion(deps: CompanionDeps): Promise<Companion> {
  const token = randomBytes(18).toString("base64url");
  const tokenBytes = Buffer.from(token);
  let port = 0;
  const holdMs = Math.max(0, Math.min(deps.holdMs ?? MAX_HOLD_MS, MAX_HOLD_MS));

  const authorized = (req: http.IncomingMessage, url: URL): boolean => {
    const host = req.headers.host ?? "";
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return false;
    const given = Buffer.from(url.searchParams.get("t") ?? "");
    return given.length === tokenBytes.length && timingSafeEqual(given, tokenBytes);
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      // One POST: the Claude Code hook naming the tool behind a change, or the files a read or
      // search tool touched. Token and Host are checked like every GET, so a website in the
      // user's browser cannot post here either.
      const post = req.method === "POST" && url.pathname === "/api/tool";
      if (req.method !== "GET" && !post) return send(res, 405, "text/plain", "Method not allowed");
      if (!authorized(req, url)) return send(res, 403, "text/plain", "Forbidden: open the link printed by vibe-atlas.");

      const dir = url.searchParams.get("path") ?? undefined;
      try {
        if (url.pathname === "/") {
          return send(res, 200, "text/html; charset=utf-8", await deps.loadUi(), {
            "Content-Security-Policy":
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          });
        }
        if (url.pathname === "/api/atlas") {
          const root = await deps.store.resolveDir(dir);
          const read = await deps.store.revisedSnapshot(root, url.searchParams.get("rescan") === "1");
          const rev = mapRevision(read.filesRev, read.highlightsRev);
          // `recap --open`: the replay timeline rides along with the first map read (a rescan
          // only refreshes the map), so the tab never asks for it separately.
          const first = url.searchParams.get("rescan") !== "1";
          const replay = first ? deps.store.replay(root) : null;
          // `sessions`: the session on the map; the view may list the others (`/api/sessions`, read
          // only when the person opens the list). A plain `open` says nothing.
          const sessions = first && deps.sessions && root === deps.store.base ? { current: deps.sessions.current() } : null;
          return sendRevised(req, res, rev, () => JSON.stringify({ snapshot: read.snapshot, ...(replay ? { replay } : {}), ...(sessions ? { sessions } : {}) }), liveHeader(deps));
        }
        if (url.pathname === "/api/highlights") {
          const root = await deps.store.resolveDir(dir);
          // `wait`: a poll that already has the current list is held open until it changes (or
          // MAX_HOLD_MS), so an agent's highlight or a live change reaches the tab at once instead
          // of at the next poll. `X-Atlas-Hold` tells the view the server holds polls.
          const wait = Math.min(Number(url.searchParams.get("wait")) || 0, holdMs);
          const held = { "X-Atlas-Hold": String(holdMs) };
          if (wait > 0) {
            const known = deps.store.revisedHighlights(root).rev;
            if (etagMatches(req.headers["if-none-match"], known)) {
              const gone = new AbortController();
              res.once("close", () => gone.abort());
              await deps.store.waitForHighlights(root, known, wait, gone.signal);
              if (gone.signal.aborted) return;
            }
          }
          const { highlights, rev } = deps.store.revisedHighlights(root);
          return sendRevised(req, res, rev, () => JSON.stringify({ root, highlights }), { ...held, ...liveHeader(deps) });
        }
        if (post) {
          // A write tool names one file; a read or search tool (`READ_TOOLS`) may name several
          // files or folders. Paths outside the workspace root are ignored.
          const files = url.searchParams.getAll("file").slice(0, MAX_READ_PULSES);
          const tool = url.searchParams.get("tool") ?? "";
          if (files.length === 0 || !files.every((f) => path.isAbsolute(f))) {
            return send(res, 400, "application/json", JSON.stringify({ error: "file must be an absolute path" }));
          }
          const inside = files.map(realish).filter((real) => isInside(deps.store.base, real));
          // A search of the whole root names the root: nothing to light, so it takes no read slot.
          if (READ_TOOLS.has(tool)) deps.store.noteRead(inside.filter((real) => real !== deps.store.base), tool);
          else for (const real of inside) deps.store.noteTool(real, tool);
          return send(res, 204, "text/plain", "");
        }
        if (deps.sessions && url.pathname === "/api/sessions") {
          return send(res, 200, "application/json", JSON.stringify(await deps.sessions.list()));
        }
        if (deps.sessions && url.pathname === "/api/session") {
          const id = url.searchParams.get("id") ?? "";
          if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(id)) return send(res, 400, "application/json", JSON.stringify({ error: "id must be a session id or number" }));
          return send(res, 200, "application/json", JSON.stringify(await deps.sessions.pick(id)));
        }
        if (url.pathname === "/api/preview") {
          const root = await deps.store.resolveDir(dir);
          const preview = await deps.store.preview(root, url.searchParams.get("file") ?? "");
          return send(res, 200, "application/json", JSON.stringify(preview));
        }
        return send(res, 404, "text/plain", "Not found");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return send(res, 400, "application/json", JSON.stringify({ error: message }));
      }
    })();
  });

  const preferred = deps.port ?? DEFAULT_PORT;
  let portTaken: number | undefined;
  try {
    port = await listen(server, preferred);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    port = await listen(server, 0); // preferred port is taken: let the OS pick one
    portTaken = preferred;
  }
  server.unref(); // the companion never keeps the MCP process alive on its own
  const stateFile = deps.hookState
    ? writeHookState({ port, token, root: deps.store.base, pid: process.pid })
    : null;

  return {
    port,
    portTaken,
    url(root?: string): string {
      const query = new URLSearchParams({ t: token });
      if (root && root !== deps.store.base) query.set("path", root);
      return `http://127.0.0.1:${port}/?${query.toString()}`;
    },
    close: () =>
      new Promise((resolve) => {
        if (stateFile) removeHookState(stateFile);
        server.close(() => resolve());
        // An open tab polls every few seconds on a keep-alive connection, so that connection is
        // never idle for long: `close()` alone waited for it forever. The process then outlived
        // Ctrl+C or SIGTERM, still answering the old tab while a restarted companion took the port.
        server.closeAllConnections();
      }),
  };
}
