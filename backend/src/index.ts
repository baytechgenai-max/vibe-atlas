/**
 * Vibe Atlas entry point.
 *
 *   vibe-atlas                 MCP server over stdio (what MCP clients launch)
 *   vibe-atlas --http          MCP server over Streamable HTTP on 127.0.0.1:--port (default 3001);
 *                              no browser origin may call it unless --allow-origin names it
 *   vibe-atlas scan [dir]      print a text summary and exit (add --json for the full snapshot)
 *   vibe-atlas open [dir]      serve the map to a browser tab and print its URL
 *   vibe-atlas recap [dir]     what the last Claude Code session there touched (--open: on the map)
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HELP, parseArgs, UsageError } from "./cli.ts";
import { openHints, startCompanion, type Companion, type LiveModeName } from "./companion.ts";
import { summarize, summaryText } from "./insights.ts";
import { liveOff, startLiveWatch, type LiveWatch } from "./live-watch.ts";
import { installHttpAccess, resolveToken } from "./http-access.ts";
import { createServer, VERSION } from "./server.ts";
import { stopGit } from "./scanner.ts";
import { attachCommandChanges, noGitCommandChanges } from "./command-changes.ts";
import { buildRecap, gitSession, parseSince, pickSession, recapFocus, recapHighlights, recapText } from "./session-recap.ts";
import { AGENT_LABELS, findSessions, loadSession } from "./sessions.ts";
import { caseMapper, gitTimeline, replayLine, sessionTimeline } from "./session-timeline.ts";
import { FLAG_DIRTY } from "./types.ts";
import { AtlasStore } from "./store.ts";

/** Finds the bundled UI: next to the built server, or in the frontend build when run from source. */
function uiLoader(): () => Promise<string> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, "ui", "atlas.html"),
    path.join(here, "..", "dist", "ui", "atlas.html"),
    path.join(here, "..", "..", "frontend", "dist", "index.html"),
  ];
  let cached: string | undefined;
  return async () => {
    if (cached !== undefined && process.env.NODE_ENV !== "development") return cached;
    for (const candidate of candidates) {
      try {
        cached = await fs.readFile(candidate, "utf8");
        return cached;
      } catch {
        // not at this location: try the next candidate
      }
    }
    throw new Error("The Vibe Atlas UI bundle is missing. Run `bun run build` in the project root.");
  };
}

/**
 * Live mode: files pulse on the map as they change on disk (`live-watch.ts`). The store keeps the
 * pulses; the view reads them with the agent's highlights. `VIBE_ATLAS_LIVE_MODE=poll` forces
 * the polling watcher (for tests and file systems where events are unreliable).
 */
async function startLive(store: AtlasStore): Promise<LiveWatch> {
  const forced = process.env.VIBE_ATLAS_LIVE_MODE;
  return startLiveWatch({
    root: store.base,
    mode: forced === "poll" || forced === "events" ? forced : "auto",
    onChanges: (paths) => store.addLiveChanges(paths),
    onStale: () => store.invalidate(),
    log: (text) => process.stderr.write(`vibe-atlas: ${text}\n`),
  }).catch((error: unknown) => liveOff((error as Error).message));
}

function liveLine(live: LiveWatch | null): string {
  if (!live) return "";
  if (live.mode === "off") return `Live mode is off: ${live.reason ?? "no watcher available"}.\n`;
  return `Live mode: files pulse as they change (${live.mode === "events" ? "file events" : "polling git status"}; --no-live turns it off).\n`;
}

async function main(): Promise<void> {
  let args;
  try {
    args = parseArgs(process.argv.slice(2), process.env);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`vibe-atlas: ${error.message}\nRun vibe-atlas --help for usage.\n`);
    process.exitCode = 2;
    return;
  }
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }
  if (args.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  const scan = { maxFiles: args.maxFiles, churnDays: args.churnDays };
  for (const key of Object.keys(scan) as (keyof typeof scan)[]) if (scan[key] === undefined) delete scan[key];

  // `scan`, `open` and `recap` take the directory itself as the workspace root.
  const base = args.command === "serve" ? args.root : path.resolve(args.dir ?? args.root);
  const store = await AtlasStore.create(base, { allowAnyPath: args.allowAnyPath, scan });
  // A scan's git processes must not outlive the server (nothing would read them, and the 30 s
  // timeout dies with it): every exit path stops them, and so does each mode's shutdown below.
  process.once("exit", () => void stopGit());
  const loadUi = uiLoader();

  if (args.command === "scan") {
    const snapshot = await store.snapshot(store.base, true);
    process.stdout.write(args.json ? `${JSON.stringify(snapshot)}\n` : `${summaryText(summarize(snapshot, 10))}\n`);
    return;
  }

  /** `recap --open`: the link zooms to the folder the session's edits share. */
  let linkFocus: string | undefined;
  if (args.command === "recap") {
    // The transcript folder is named after the path Claude Code ran in: try the folder as given
    // and its real path (they differ under symlinks, such as macOS's /tmp).
    const roots = [...new Set([base, store.base])];
    const runGit = (gitArgs: string[]) =>
      new Promise<string>((resolve, reject) =>
        execFile("git", ["-C", store.base, ...gitArgs], { maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }, (err, out) => (err ? reject(err) : resolve(out))),
      );
    const since = args.since !== undefined ? parseSince(args.since) : undefined;
    const snapshot = await store.snapshot(store.base, true);
    if (args.git && !snapshot.git.isRepo) throw new Error(`${store.base} is not a git repository; recap --git needs git.`);
    const session = args.git
      ? await gitSession(store.base, runGit, since !== undefined ? { since } : {})
      : await loadSession(
          await pickSession(await findSessions(roots, args.agent ?? "auto"), args.session, base, undefined, AGENT_LABELS[args.agent ?? "auto"]),
          store.base,
        );
    const dirty = snapshot.git.isRepo ? new Map(snapshot.files.map((f) => [f[0], (f[6] & FLAG_DIRTY) !== 0])) : undefined;
    const recap = buildRecap(session, roots, dirty);
    // Files the session's shell commands changed: git's changes in the session's window, less the edits.
    if (!args.git) {
      if (snapshot.git.isRepo) await attachCommandChanges(recap, session, store.base, runGit);
      else noGitCommandChanges(recap);
    }
    process.stdout.write(args.json ? `${JSON.stringify(recap)}\n` : `${recapText(recap)}\n`);
    if (!args.openMap) {
      if (!args.json && recap.edited.length + (recap.byCommands?.files.length ?? 0) > 0) process.stdout.write("Add --open to see these edits on the map.\n");
      return;
    }
    const known = snapshot.files.map((f) => f[0]);
    store.setHighlights(store.base, recapHighlights(recap), true, known);
    linkFocus = recapFocus(recap);
    // The replay timeline under the map: the session's touches in time order.
    const canonical = caseMapper(known);
    const replay = args.git
      ? await gitTimeline(runGit, { since, canonical })
      : { timeline: sessionTimeline(session, roots, { canonical }), reason: "nothing in this folder has a time in the transcript." };
    store.setReplay(replay.timeline);
    if (!args.json) process.stdout.write(`\n${replayLine(replay.timeline, replay.reason)}\n`);
  }

  // Started beside the server, not before it: the watcher's first `git status` must not delay
  // an MCP host's handshake. Its timers and watcher never keep the process alive on their own.
  const liveReady = args.live ? startLive(store) : null;
  const stopLive = () => void liveReady?.then((watch) => watch.stop());
  // The companion tells the tab how files are watched (`X-Atlas-Live`) once the watcher is up.
  let liveMode: LiveModeName | undefined;
  void liveReady?.then((watch) => { liveMode = watch.mode; });
  const companionLive = args.live ? { hookState: true, liveMode: () => liveMode } : {};

  if (args.command === "open" || args.command === "recap") {
    await loadUi();
    const companion = await startCompanion({ store, loadUi, port: args.companionPort, ...companionLive });
    // The link first: the tab's first map read runs while the watcher's first `git status` does
    // (0.7 s on a 63k-file repository).
    // Stop on Ctrl+C or SIGTERM from here on, also while the watcher is still starting: a signal
    // before these handlers ends the process at once and leaves a scan's git running.
    const stopped = new Promise<void>((resolve) => {
      const keepAlive = setInterval(() => {}, 1 << 30);
      const stop = () => { clearInterval(keepAlive); resolve(); };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });
    const link = companion.url() + (linkFocus ? `&focus=${encodeURIComponent(linkFocus)}` : "");
    process.stdout.write(`Vibe Atlas for ${store.base}\n  ${link}\n${openHints(companion)}`);
    const live = await Promise.race([liveReady, stopped.then(() => null)]);
    if (live) process.stdout.write(`${liveLine(live)}Press Ctrl+C to stop.\n`);
    else if (!args.live) process.stdout.write("Press Ctrl+C to stop.\n");
    await stopped;
    process.stdout.write("Stopped.\n");
    // `VIBE_ATLAS_LIVE_STATS=1`: the watcher's counters on exit (benchmarks, bug reports).
    if (live && process.env.VIBE_ATLAS_LIVE_STATS === "1") process.stderr.write(`live stats: ${JSON.stringify(live.stats())}\n`);
    // A scan in progress would otherwise hold the exit until its git calls finished.
    stopLive();
    stopGit();
    await companion.close();
    return;
  }

  let companion: Companion | undefined;
  if (args.companion) {
    try {
      companion = await startCompanion({ store, loadUi, port: args.companionPort, ...companionLive });
    } catch (error) {
      process.stderr.write(`vibe-atlas: local browser view unavailable (${(error as Error).message}); continuing without it.\n`);
    }
  }
  const deps = {
    store,
    loadUi,
    browserUrl: companion ? (root: string) => companion!.url(root) : undefined,
    snapshotInResult: args.snapshotInResult,
  };

  if (!args.http) {
    const { StdioServerTransport } = await import("@modelcontextprotocol/server/stdio");
    await createServer(deps).connect(new StdioServerTransport());
    // The host closing stdin ends the session. The companion's listener is unref'd, but an open
    // browser tab's connections are not: a polling tab kept the process alive (and its port
    // taken) after the host had quit. Closing the companion drops them, so the process exits.
    // A scan still running would hold it too, until its git calls finished.
    process.stdin.once("end", () => {
      stopLive();
      stopGit();
      void companion?.close();
    });
    // A host that stops the server with a signal: stop git first, then end as the signal would.
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        stopLive();
        stopGit();
        process.kill(process.pid, signal);
      });
    }
    process.stderr.write(`vibe-atlas ${VERSION} ready on stdio (root: ${store.base})\n`);
    void liveReady?.then((watch) => process.stderr.write(liveLine(watch)));
    return;
  }

  const { createMcpExpressApp } = await import("@modelcontextprotocol/express");
  const { NodeStreamableHTTPServerTransport } = await import("@modelcontextprotocol/node");
  const { default: cors } = await import("cors");
  // The SDK's app checks the Host header (DNS rebinding) and, given `allowedOrigins`, rejects any
  // Origin whose host is not listed: an empty list rejects every browser page. `installHttpAccess`
  // then matches the exact origin (scheme and port too), sends CORS only for those, and checks the
  // token. Browser-based hosts must be named with --allow-origin; that also turns the token on.
  const access = resolveToken(args);
  const app = createMcpExpressApp({
    host: "127.0.0.1",
    allowedOrigins: args.allowOrigins.map((origin) => new URL(origin).hostname),
  });
  installHttpAccess(app, { allowOrigins: args.allowOrigins, token: access.token }, cors as never);
  app.all("/mcp", async (req, res) => {
    const server = createServer(deps);
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      process.stderr.write(`vibe-atlas: MCP request failed: ${(error as Error).message}\n`);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });
  let boundPort = args.port;
  const httpServer = app.listen(args.port, "127.0.0.1", () => {
    const address = httpServer.address();
    if (typeof address === "object" && address) boundPort = address.port; // --port 0: report the real port
    process.stderr.write(
      `vibe-atlas ${VERSION} listening on http://127.0.0.1:${boundPort}/mcp (root: ${store.base})\n` +
        // A generated token is printed so the person can paste it into their host; one they chose
        // is not echoed (hosts often keep a server's stderr in their logs).
        (access.generated
          ? `  token: ${access.token}  (send "Authorization: Bearer <token>")\n`
          : access.token
            ? `  token: required (the one from --token or $VIBE_ATLAS_TOKEN)\n`
            : "") +
        `  browser origins: ${args.allowOrigins.length ? args.allowOrigins.join(", ") : "none (--allow-origin to allow one)"}\n` +
        (companion ? `  browser view: ${companion.url()}\n` : ""),
    );
  });
  httpServer.on("error", (error: NodeJS.ErrnoException) => {
    process.stderr.write(
      error.code === "EADDRINUSE"
        ? `vibe-atlas: port ${args.port} is already in use. Pass --port with a free port.\n`
        : `vibe-atlas: could not start the HTTP server: ${error.message}\n`,
    );
    process.exit(1);
  });
  void liveReady?.then((watch) => process.stderr.write(liveLine(watch)));
  const shutdown = () => {
    stopLive();
    stopGit();
    httpServer.close(() => process.exit(0));
    // A host's keep-alive connection or open stream would otherwise hold `close()` (and the
    // process) open after Ctrl+C or SIGTERM.
    httpServer.closeAllConnections();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
  process.stderr.write(`vibe-atlas: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
