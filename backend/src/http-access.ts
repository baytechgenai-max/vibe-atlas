/**
 * Who may call the `--http` MCP endpoint.
 *
 * The server binds to 127.0.0.1 and the SDK's Express app already checks the Host header (DNS
 * rebinding). What it would still allow is a page served from any port on localhost calling
 * `/mcp` from the user's browser and reading file previews. So:
 *
 * - A request with an `Origin` header (only browsers send one) must come from an origin on the
 *   allowlist (`--allow-origin`, exact scheme, host and port). The default list is empty: no web
 *   page can call the server. Clients that are not browsers send no `Origin` and are not affected.
 * - CORS headers are sent only for allowed origins, never `*`.
 * - With a token (`--token`, or generated when any origin is allowed), every non-preflight request
 *   to `/mcp` must carry `Authorization: Bearer <token>`, compared in constant time.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Express, NextFunction, Request, Response } from "express";

export interface HttpAccessOptions {
  /** Exact origins (`scheme://host[:port]`) allowed to call the server from a browser. */
  allowOrigins: string[];
  /** Bearer token required on `/mcp`; undefined = no token. */
  token?: string;
}

export interface HttpAccess {
  /** The token in force (given, generated, or none). */
  token?: string;
  /** True when the token was generated here, so the caller prints it. */
  generated: boolean;
}

/** Decides the token: a given one, a generated one when any origin is allowed, otherwise none. */
export function resolveToken(options: HttpAccessOptions): HttpAccess {
  if (options.token) return { token: options.token, generated: false };
  if (options.allowOrigins.length > 0) return { token: randomBytes(24).toString("base64url"), generated: true };
  return { generated: false };
}

function rpcError(res: Response, status: number, message: string): void {
  res.status(status).json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null });
}

/**
 * Adds the origin check, CORS for allowed origins and the token check to the app, before any
 * route. `cors` is passed in because the entry point loads it lazily (stdio never needs it).
 */
export function installHttpAccess(
  app: Express,
  options: { allowOrigins: string[]; token?: string },
  cors: (options: object) => (req: Request, res: Response, next: NextFunction) => void,
): void {
  const allowed = new Set(options.allowOrigins);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin !== undefined && !allowed.has(origin)) {
      rpcError(res, 403, `Origin ${origin} is not allowed. Start vibe-atlas with --allow-origin ${origin} to allow it.`);
      return;
    }
    next();
  });
  if (allowed.size > 0) {
    app.use(
      cors({
        origin: [...allowed],
        methods: ["GET", "POST", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Accept", "Authorization", "Mcp-Session-Id", "Mcp-Protocol-Version", "Last-Event-ID"],
        exposedHeaders: ["Mcp-Session-Id", "Mcp-Protocol-Version", "WWW-Authenticate"],
        maxAge: 600,
      }),
    );
  }
  if (options.token) {
    const expected = Buffer.from(`Bearer ${options.token}`);
    app.use((req, res, next) => {
      // A preflight never carries credentials; with an allowed origin `cors` has answered it.
      if (req.method === "OPTIONS") return next();
      const given = Buffer.from(req.headers.authorization ?? "");
      if (given.length === expected.length && timingSafeEqual(given, expected)) return next();
      res.setHeader("WWW-Authenticate", 'Bearer realm="vibe-atlas"');
      rpcError(res, 401, "Missing or wrong token: send Authorization: Bearer <token> (printed when vibe-atlas started).");
    });
  }
}
