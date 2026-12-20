/**
 * `vibe-atlas setup [dir]`: the exact lines that add this Vibe Atlas to Claude Code, Codex and
 * Cursor, with this machine's paths filled in, so nobody has to work out where the clone lives or
 * which config scope reaches their project. It prints; it changes nothing.
 *
 * Measured with the clients' own commands (logs/2026-12-20-r6-first-run.md): Claude Code, Codex and
 * the Cursor CLI start a stdio server in the folder the agent runs in, so the Claude Code and Codex
 * lines carry no `--root` and serve every project. `claude mcp add` without `--scope user` is
 * filed under the folder it is typed in (the clone, for someone who just built it), so the line
 * says `--scope user`. The Cursor CLI does not expand `${workspaceFolder}`, so the Cursor file names
 * the project's absolute path.
 */
import fs from "node:fs";
import path from "node:path";

export interface SetupInput {
  /** The built server, absolute (`<clone>/backend/dist/index.js`). */
  script: string;
  /** How a terminal agent should start Node: `node` when the PATH's node is this one, else an absolute path. */
  node: string;
  /** An absolute path to this Node for GUI apps (Cursor), which do not see a shell's PATH. */
  nodeAbsolute: string;
  /** The project to map, absolute. */
  project: string;
  platform: NodeJS.Platform;
}

/** Quotes one argument for the user's shell: POSIX single quotes, or cmd/PowerShell double quotes. */
export function shellQuote(arg: string, platform: NodeJS.Platform): string {
  if (/^[\w@%+=:,./\\-]+$/.test(arg)) return arg;
  if (platform === "win32") return `"${arg.replace(/"/g, '\\"')}"`;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** The server command, as a terminal agent starts it: `<node> <script> --stdio --live`. */
export function serverArgs(input: SetupInput): string[] {
  return [input.script, "--stdio", "--live"];
}

/** `.cursor/mcp.json` for the project: absolute Node (Cursor may not see nvm's PATH) and `--root`. */
export function cursorConfig(input: SetupInput): { mcpServers: Record<string, { command: string; args: string[] }> } {
  return { mcpServers: { "vibe-atlas": { command: input.nodeAbsolute, args: [...serverArgs(input), "--root", input.project] } } };
}

/** The Cursor file as people write it: one line for the server, so the paths read at a glance. */
export function cursorJson(input: SetupInput): string {
  const server = cursorConfig(input).mcpServers["vibe-atlas"]!;
  const args = server.args.map((arg) => JSON.stringify(arg)).join(", ");
  return `{\n  "mcpServers": {\n    "vibe-atlas": { "command": ${JSON.stringify(server.command)}, "args": [${args}] }\n  }\n}`;
}

export function setupText(input: SetupInput): string {
  const q = (arg: string) => shellQuote(arg, input.platform);
  const server = [input.node, ...serverArgs(input)].map(q).join(" ");
  // Join with the separator of the platform the lines are for, not the one this runs on.
  const cursorFile = (input.platform === "win32" ? path.win32 : path.posix).join(input.project, ".cursor", "mcp.json");
  const cursor = cursorJson(input).split("\n").map((line) => `  ${line}`).join("\n");
  return [
    `Add Vibe Atlas to your agent. Each command is complete: paste it as is, in any folder.`,
    ``,
    `Claude Code, for every project (the map shows the folder you start claude in):`,
    `  claude mcp add --scope user vibe-atlas -- ${server}`,
    ``,
    `Codex, for every project (written to ~/.codex/config.toml):`,
    `  codex mcp add vibe-atlas -- ${server}`,
    ``,
    `Cursor, for this project: put this in ${cursorFile} (merge it if the file exists)`,
    cursor,
    ``,
    `Then start the agent in your project and ask it to "show me the atlas": the reply has the link`,
    `to the map. Files it edits light up as they change; it can also mark what it reads and plans.`,
    `Check it in the project: codex mcp list, cursor-agent mcp list, or claude mcp list once claude`,
    `has been started there (before that it says "not trusted").`,
    `"Already exists"? Remove the old entry first: claude mcp remove --scope user vibe-atlas.`,
    ``,
    `Without an agent, the map in your browser:`,
    `  ${[input.node, input.script, "open", input.project].map(q).join(" ")}`,
    ``,
  ].join("\n");
}

/**
 * The `node` a shell finds on PATH, when it is the Node running now (same real file): then agents
 * can say `node`, and GUI apps get that PATH entry (`/opt/homebrew/bin/node`, which survives an
 * upgrade, rather than the versioned file it points to). Else null.
 */
export function nodeOnPath(env: Record<string, string | undefined>, execPath: string, platform: NodeJS.Platform): string | null {
  const real = (file: string) => { try { return fs.realpathSync(file); } catch { return null; } };
  const self = real(execPath);
  const names = platform === "win32" ? ["node.exe"] : ["node"];
  for (const dir of (env.PATH ?? env.Path ?? "").split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      const found = real(candidate);
      if (!found) continue;
      // The first node on PATH is the one a shell runs: it is ours or it is not.
      return found === self ? candidate : null;
    }
  }
  return null;
}

/** The input for this process: the running bundle, this Node, and the project folder. */
export function setupInput(script: string, project: string, env: Record<string, string | undefined> = process.env): SetupInput {
  const onPath = nodeOnPath(env, process.execPath, process.platform);
  return {
    script: path.resolve(script),
    node: onPath ? "node" : process.execPath,
    nodeAbsolute: onPath ?? process.execPath,
    project: path.resolve(project),
    platform: process.platform,
  };
}
