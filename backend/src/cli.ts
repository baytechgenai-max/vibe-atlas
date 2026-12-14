/**
 * Command-line parsing, kept separate from the process so every branch is testable.
 */

export interface CliOptions {
  command: "serve" | "scan" | "open";
  dir?: string;
  http: boolean;
  json: boolean;
  port: number;
  root: string;
  allowAnyPath: boolean;
  companion: boolean;
  companionPort?: number;
  snapshotInResult: boolean;
  /**
   * Live mode: pulse files as they change on disk. Resolved per command: on for `open`, off for
   * the MCP server unless asked for (`--live`, `$VIBE_ATLAS_LIVE=1`); `--no-live` turns it off
   * everywhere. The last flag given wins.
   */
  live: boolean;
  maxFiles?: number;
  churnDays?: number;
  help: boolean;
  version: boolean;
}

export const HELP = `Vibe Atlas — watch your AI agent work on a live map of your codebase.

Usage:
  vibe-atlas [--stdio]            run as an MCP server over stdio (default)
  vibe-atlas --http [--port N]    run as an MCP server over Streamable HTTP
  vibe-atlas scan [dir] [--json]  print a summary of a directory and exit
  vibe-atlas open [dir]           serve the interactive map to your browser

Options:
  --root <dir>           workspace root; file access is limited to it (default: current directory,
                         or $VIBE_ATLAS_ROOT)
  --allow-any-path       allow mapping directories outside the workspace root
  --no-companion         do not start the local browser view alongside the MCP server
  --companion-port <n>   preferred port for the local browser view (default 4319)
  --snapshot-in-result   also send the full map in structuredContent, for hosts that strip _meta
                         (off by default: hosts that show structuredContent to the model pay for
                         the whole file list; or $VIBE_ATLAS_SNAPSHOT_IN_RESULT=1)
  --live                 live mode for the MCP server too: files pulse on the map as they change
                         on disk, whichever agent changes them (on by default for open;
                         or $VIBE_ATLAS_LIVE=1)
  --no-live              turn live mode off, for open too (or $VIBE_ATLAS_LIVE=0)
  --max-files <n>        largest number of files drawn (default 4000)
  --churn-days <n>       days of git history counted as churn (default 90)
  -h, --help             show this help
  -v, --version          show the version
`;

/** Thrown for invalid usage; the entry point prints it and exits with status 2. */
export class UsageError extends Error {}

const COUNT_FLAGS = new Set(["--port", "--companion-port", "--max-files", "--churn-days"]);

/**
 * Parses argv (without the node and script entries).
 * @param argv - command-line arguments.
 * @param env - environment for defaults; `VIBE_ATLAS_ROOT`, `PORT`, and the boolean toggles are read.
 * @returns validated options. `help` and `version` short-circuit the caller, which exits 0.
 */
export function parseArgs(argv: string[], env: Record<string, string | undefined> = {}): CliOptions {
  const options: CliOptions = {
    command: "serve",
    http: false,
    json: false,
    port: Number(env.PORT) > 0 ? Number(env.PORT) : 3001,
    root: env.VIBE_ATLAS_ROOT || process.cwd(),
    allowAnyPath: env.VIBE_ATLAS_ALLOW_ANY_PATH === "1",
    companion: env.VIBE_ATLAS_NO_COMPANION !== "1",
    snapshotInResult: env.VIBE_ATLAS_SNAPSHOT_IN_RESULT === "1",
    live: false,
    help: false,
    version: false,
  };
  const count = (flag: string, value: string | undefined): number => {
    const parsed = Number(value);
    if (value === undefined || value === "" || !Number.isInteger(parsed) || parsed < 0 || parsed > 4_294_967_295) {
      throw new UsageError(`${flag} needs a non-negative whole number.`);
    }
    return parsed;
  };
  const positional: string[] = [];
  let live: boolean | undefined = env.VIBE_ATLAS_LIVE === "1" ? true : env.VIBE_ATLAS_LIVE === "0" ? false : undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "-h" || arg === "--help") {
      options.help = true;
      return options;
    }
    if (arg === "-v" || arg === "--version") {
      options.version = true;
      return options;
    }
    if (COUNT_FLAGS.has(arg)) {
      const value = count(arg, argv[++i]);
      if (arg === "--port") options.port = value;
      else if (arg === "--companion-port") options.companionPort = value;
      else if (arg === "--max-files") options.maxFiles = value;
      else options.churnDays = value;
      continue;
    }
    switch (arg) {
      case "--stdio": options.http = false; break;
      case "--http": options.http = true; break;
      case "--json": options.json = true; break;
      case "--allow-any-path": options.allowAnyPath = true; break;
      case "--no-companion": options.companion = false; break;
      case "--snapshot-in-result": options.snapshotInResult = true; break;
      case "--live": live = true; break;
      case "--no-live": live = false; break;
      case "--root": {
        const value = argv[++i];
        if (!value) throw new UsageError("--root needs a directory.");
        options.root = value;
        break;
      }
      default:
        if (arg.startsWith("-")) throw new UsageError(`unknown option ${arg}.`);
        positional.push(arg);
    }
  }

  const command = positional[0];
  if (command === "scan" || command === "open") {
    options.command = command;
    options.dir = positional[1];
    if (positional.length > 2) throw new UsageError(`unexpected argument ${positional[2]}.`);
  } else if (command !== undefined) {
    throw new UsageError(`unknown command ${command}.`);
  }
  // `open` is the browser view a person starts to watch an agent work: live by default.
  // `scan` exits at once, so there is nothing to watch.
  options.live = options.command === "scan" ? false : (live ?? options.command === "open");
  return options;
}
