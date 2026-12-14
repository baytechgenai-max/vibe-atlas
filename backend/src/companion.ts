import { randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import { etagMatches, etagOf, mapRevision } from "./revision.ts";
import type { AtlasStore } from "./store.ts";

export interface Companion {
  port: number;
  /** Browser URL for the map of `root` (defaults to the workspace root). */
  url(root?: string): string;
  close(): Promise<void>;
}

export interface CompanionDeps {
  store: AtlasStore;
  loadUi: () => Promise<string>;
  /** Preferred port; an ephemeral port is used when it is taken. */
  port?: number;
}

const DEFAULT_PORT = 4319;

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
function sendRevised(req: http.IncomingMessage, res: http.ServerResponse, rev: string, body: () => string): void {
  const etag = etagOf(rev);
  if (etagMatches(req.headers["if-none-match"], rev)) {
    res.writeHead(304, { ETag: etag, "Cache-Control": "no-store" });
    res.end();
    return;
  }
  send(res, 200, "application/json", body(), { ETag: etag });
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

  const authorized = (req: http.IncomingMessage, url: URL): boolean => {
    const host = req.headers.host ?? "";
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return false;
    const given = Buffer.from(url.searchParams.get("t") ?? "");
    return given.length === tokenBytes.length && timingSafeEqual(given, tokenBytes);
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method !== "GET") return send(res, 405, "text/plain", "Method not allowed");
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
          return sendRevised(req, res, rev, () => JSON.stringify({ snapshot: read.snapshot }));
        }
        if (url.pathname === "/api/highlights") {
          const root = await deps.store.resolveDir(dir);
          const { highlights, rev } = deps.store.revisedHighlights(root);
          return sendRevised(req, res, rev, () => JSON.stringify({ root, highlights }));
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

  try {
    port = await listen(server, deps.port ?? DEFAULT_PORT);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    port = await listen(server, 0); // preferred port is taken: let the OS pick one
  }
  server.unref(); // the companion never keeps the MCP process alive on its own

  return {
    port,
    url(root?: string): string {
      const query = new URLSearchParams({ t: token });
      if (root && root !== deps.store.base) query.set("path", root);
      return `http://127.0.0.1:${port}/?${query.toString()}`;
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        // An open tab polls every few seconds on a keep-alive connection, so that connection is
        // never idle for long: `close()` alone waited for it forever. The process then outlived
        // Ctrl+C or SIGTERM, still answering the old tab while a restarted companion took the port.
        server.closeAllConnections();
      }),
  };
}
