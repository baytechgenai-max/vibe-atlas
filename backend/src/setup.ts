/**
 * `vibe-atlas setup [dir]`: the exact lines that add this Vibe Atlas to Claude Code, Codex, Cursor,
 * Gemini CLI, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Open Interpreter, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI, OpenCode, MiMo Code, GitHub Copilot CLI, Cline, Claude Desktop and VS Code, with this machine's paths filled in, so nobody has to work out where the clone
 * lives or which config scope reaches their project. It prints; it changes nothing. (`setup --write
 * <agent>` makes the change itself, after showing it and asking: `setup-write.ts`.)
 *
 * Measured with the clients' own commands (logs/2026-12-20-r6-first-run.md): Claude Code, Codex and
 * the Cursor CLI start a stdio server in the folder the agent runs in, so the Claude Code and Codex
 * lines carry no `--root` and serve every project. `claude mcp add` without `--scope user` is
 * filed under the folder it is typed in (the clone, for someone who just built it), so the line
 * says `--scope user`. The Cursor CLI does not expand `${workspaceFolder}`, so the Cursor file names
 * the project's absolute path.
 *
 * Run through `npx -y github:...`, the bundle sits in npx's cache (`<npm cache>/_npx/<hash>/...`),
 * which npm may clean at any time, so the lines start it through npx instead, pinned to the commit
 * that is running (`install.json`, written when the git install builds) or else to `#main`.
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
  /**
   * Set when the server runs from npx's install cache (`npx -y github:...`): that folder is
   * temporary (npm may clean it at any time), so the agent lines start Vibe Atlas through npx.
   */
  npx?: NpxLaunch;
}

export interface NpxLaunch {
  /** What npx installs: `github:<owner>/<repo>#<short commit>`, or `...#main` when the commit is unknown. */
  spec: string;
  /** The short commit the spec is pinned to, or null when it follows `main`. */
  commit: string | null;
  /** How a terminal agent starts npx: `npx` when the PATH's node is this one, else the npx beside this Node. */
  npx: string;
  /** npx for GUI apps (Cursor): the one beside the absolute Node. */
  npxAbsolute: string;
}

/** Where Vibe Atlas comes from when the install does not say: the public repository. */
export const DEFAULT_SOURCE = "github:baytechgenai-max/vibe-atlas";
/**
 * Commit characters in a printed spec: npm 10 (Node 20's) cannot install `github:o/r#<full
 * 40-character hash>` (measured 2026-12-20); a short hash it resolves by cloning.
 */
export const SHORT_COMMIT = 12;

/** Quotes one argument for the user's shell: POSIX single quotes, or cmd/PowerShell double quotes. */
export function shellQuote(arg: string, platform: NodeJS.Platform): string {
  // `#` is plain inside a word (`github:o/r#abc`); only a leading one starts a comment.
  if (/^[\w@%+=:,./\\-][\w@%+=:,./\\#-]*$/.test(arg)) return arg;
  if (platform === "win32") return `"${arg.replace(/"/g, '\\"')}"`;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * True when `script` runs from npx's install cache, `<npm cache>/_npx/<hash>/node_modules/...`
 * (`~/.npm/_npx` on macOS and Linux, `%LocalAppData%\npm-cache\_npx` on Windows, wherever
 * `npm_config_cache` points). npm names that folder `_npx` on every platform and version since 7.
 */
export function inNpxCache(script: string): boolean {
  return script.split(/[\\/]+/).some((segment) => segment.toLowerCase() === "_npx");
}

/**
 * npm's `resolved` for a git install (`git+ssh://git@github.com/o/r.git#<40 hex>`) as the source
 * to give npx (`github:o/r`) and the full commit. Credentials in a URL are dropped. Null when it
 * names no full commit.
 */
export function parseResolved(resolved: string): { source: string; commit: string } | null {
  const match = /^(.+)#([0-9a-f]{40})$/i.exec(resolved.trim());
  if (!match) return null;
  const url = match[1]!.replace(/^([a-z+]+:\/\/)[^@/]*@/i, (all, scheme: string) => (/^git\+ssh:|^ssh:/i.test(scheme) ? all : scheme));
  const hosted = /^(?:git\+)?(?:ssh:\/\/[^@/]+@|https?:\/\/|git:\/\/)(github\.com|gitlab\.com|bitbucket\.org)[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url);
  const source = hosted ? `${hosted[1]!.split(".")[0]!.toLowerCase()}:${hosted[2]}/${hosted[3]}` : url;
  return { source, commit: match[2]!.toLowerCase() };
}

/**
 * The npx spec for the running install: from `install.json` beside the bundle (written by the git
 * install's `prepare`, infra/scripts/git-install-prepare.mjs), else from npm's own record of the
 * install (`<npx folder>/node_modules/.package-lock.json`), else `#main`.
 */
export function npxSpec(script: string, read: (file: string) => string = (file) => fs.readFileSync(file, "utf8")): { spec: string; commit: string | null } {
  const attempt = (find: () => unknown): string | null => {
    try {
      const value = find();
      return typeof value === "string" ? value : null;
    } catch {
      return null;
    }
  };
  const embedded = () => attempt(() => (JSON.parse(read(path.join(path.dirname(script), "install.json"))) as { resolved?: unknown }).resolved);
  const recorded = () =>
    attempt(() => {
      // `<npx folder>/node_modules/<package>/backend/dist/index.js`: npm keys the package by its path there.
      const segments = path.resolve(path.dirname(script), "..", "..").split(/[\\/]+/);
      const at = segments.lastIndexOf("node_modules");
      if (at < 1) return null;
      const lock = JSON.parse(read([...segments.slice(0, at + 1), ".package-lock.json"].join(path.sep))) as { packages?: Record<string, { resolved?: unknown }> };
      return lock.packages?.[segments.slice(at).join("/")]?.resolved;
    });
  for (const resolved of [embedded(), recorded()]) {
    const parsed = resolved ? parseResolved(resolved) : null;
    if (parsed) {
      const commit = parsed.commit.slice(0, SHORT_COMMIT);
      return { spec: `${parsed.source}#${commit}`, commit };
    }
  }
  return { spec: `${DEFAULT_SOURCE}#main`, commit: null };
}

/**
 * The words that start the server, before its own flags: `<node> <script>` from a clone, `npx -y
 * <spec>` from npx's cache. On Windows npx is a `.cmd` script, which clients cannot start without
 * a shell, so it goes through `cmd /c` (Claude Code's documented form). `gui`: for apps that do
 * not see a shell's PATH (Cursor), absolute paths.
 */
export function launchWords(input: SetupInput, gui = false): string[] {
  if (!input.npx) return [gui ? input.nodeAbsolute : input.node, input.script];
  if (input.platform === "win32") return ["cmd", "/c", "npx", "-y", input.npx.spec];
  return [gui ? input.npx.npxAbsolute : input.npx.npx, "-y", input.npx.spec];
}

/** The server command, as a terminal agent starts it: `<launch words> --stdio --live`. */
export function serverArgs(input: SetupInput): string[] {
  return [...launchWords(input), "--stdio", "--live"];
}

/**
 * The server as a GUI app starts it for one project: absolute Node or npx (an app started from the
 * Dock or Start menu does not see a shell's PATH, nvm's included) and `--root` the project, since
 * the folder such an app starts it in is not the project. Cursor, Claude Desktop and VS Code.
 */
export function projectServer(input: SetupInput): { command: string; args: string[] } {
  const [command, ...args] = launchWords(input, true);
  return { command: command!, args: [...args, "--stdio", "--live", "--root", input.project] };
}

/**
 * Claude Desktop's entry: the project entry, plus a PATH when it starts through npx. npx is a
 * `#!/usr/bin/env node` script, and Claude Desktop starts servers with a minimal PATH where `env`
 * finds no Node from nvm, fnm or Volta (and npx needs git): this Node's folder goes first. Measured
 * 2026-12-21 under `env -i`: without it, "env: node: No such file or directory".
 */
export function claudeDesktopServer(input: SetupInput): { command: string; args: string[]; env?: Record<string, string> } {
  return withNpxPath(input, projectServer(input));
}

/** The server with the PATH npx needs (see `claudeDesktopServer`) when it starts through npx on macOS or Linux. */
function withNpxPath(input: SetupInput, server: { command: string; args: string[] }): { command: string; args: string[]; env?: Record<string, string> } {
  if (!input.npx || input.platform === "win32") return server;
  const dirs = [path.posix.dirname(input.nodeAbsolute), "/usr/local/bin", "/usr/bin", "/bin"];
  return { ...server, env: { PATH: [...new Set(dirs)].join(":") } };
}

/**
 * The same entry without `--root`, for a config file that serves every project (Roo Code's and Kilo
 * Code's user files): both start a server in the workspace folder, so Atlas maps the open project.
 */
export function guiGlobalServer(input: SetupInput): { command: string; args: string[]; env?: Record<string, string> } {
  const [command, ...args] = launchWords(input, true);
  return withNpxPath(input, { command: command!, args: [...args, "--stdio", "--live"] });
}

/** Cline's entry (Roo Code's project entry too: it reads `type: stdio` the same way): Claude Desktop's (absolute Node or npx, `--root`, a PATH through npx: an editor's extension host has no project folder) with Cline's `type`. */
export function clineServer(input: SetupInput): { type: "stdio"; command: string; args: string[]; env?: Record<string, string> } {
  return { type: "stdio", ...claudeDesktopServer(input) };
}

/** Where Cline 3.x keeps its MCP settings (VS Code's storage), as printed. */
export function clineShownFile(platform: NodeJS.Platform): string {
  const tail = "saoudrizwan.claude-dev/settings/cline_mcp_settings.json";
  if (platform === "win32") return `%APPDATA%\\Code\\User\\globalStorage\\${tail.replace(/\//g, "\\")}`;
  if (platform === "darwin") return `~/Library/Application Support/Code/User/globalStorage/${tail}`;
  return `~/.config/Code/User/globalStorage/${tail}`;
}

/** Where Zed keeps its user settings (and so its `context_servers`), as printed. */
export function zedShownFile(platform: NodeJS.Platform): string {
  return platform === "win32" ? "%APPDATA%\\Zed\\settings.json" : "~/.config/zed/settings.json";
}

/** Where Continue keeps the block files of its global folder, as printed (the project's are `.continue/mcpServers/` too). */
export function continueShownFile(platform: NodeJS.Platform): string {
  return platform === "win32" ? "%USERPROFILE%\\.continue\\mcpServers\\vibe-atlas.yaml" : "~/.continue/mcpServers/vibe-atlas.yaml";
}

/** A YAML double-quoted string (JSON's escapes are YAML's). */
const yamlString = (value: string) => JSON.stringify(value);

/**
 * Vibe Atlas's own Continue block file: `name`, `version` and `schema` as Continue's docs say a block file needs
 * (docs/customize/deep-dives/mcp.mdx, "Quick Start"), and one `mcpServers` entry (a block holds exactly one,
 * `blockSchema` in packages/config-yaml). `connectionTimeout` (seconds) is the user's, kept when given.
 */
export function continueYaml(entry: { command: string; args: string[]; env?: Record<string, string> }, nl = "\n", connectionTimeout?: string): string {
  const lines = [
    "name: Vibe Atlas",
    "version: 0.0.1",
    "schema: v1",
    "mcpServers:",
    "  - name: vibe-atlas",
    ...(connectionTimeout !== undefined ? [`    connectionTimeout: ${connectionTimeout}`] : []),
    "    type: stdio",
    `    command: ${yamlString(entry.command)}`,
    "    args:",
    ...entry.args.map((arg) => `      - ${yamlString(arg)}`),
    ...(entry.env && Object.keys(entry.env).length > 0 ? ["    env:", ...Object.entries(entry.env).map(([key, value]) => `      ${key}: ${yamlString(value)}`)] : []),
  ];
  return lines.join(nl) + nl;
}

/** Where Goose keeps its config (and so its `extensions:`), as printed: `~/.config/goose/config.yaml`, on Windows `%APPDATA%\\Block\\goose\\config\\config.yaml`. */
export function gooseShownFile(platform: NodeJS.Platform): string {
  return platform === "win32" ? "%APPDATA%\\Block\\goose\\config\\config.yaml" : "~/.config/goose/config.yaml";
}

/**
 * Goose's `extensions:` entry for Vibe Atlas, as YAML lines (no indent): the stdio form of its docs
 * (documentation/docs/guides/config-files.md), every string and list in JSON's quoting, which YAML reads
 * as it is. `timeout` is Goose's own default (300); `enabled` must be there, Goose has no default for it.
 */
export function gooseEntryLines(server: { command: string; args: string[]; env?: Record<string, string> }, name = "vibe-atlas"): string[] {
  const q = (value: string) => JSON.stringify(value);
  return [
    `${name}:`,
    `  name: ${name}`,
    `  type: stdio`,
    `  enabled: true`,
    `  description: ${q("Live map of this project's files and what the agent touched")}`,
    `  cmd: ${q(server.command)}`,
    `  args: [${server.args.map(q).join(", ")}]`,
    ...(server.env ? [`  envs: {${Object.entries(server.env).map(([k, v]) => `${q(k)}: ${q(v)}`).join(", ")}}`] : []),
    `  timeout: 300`,
  ];
}

/** `.cursor/mcp.json` for the project: absolute Node or npx (Cursor may not see nvm's PATH) and `--root`. */
export function cursorConfig(input: SetupInput): { mcpServers: Record<string, { command: string; args: string[] }> } {
  return { mcpServers: { "vibe-atlas": projectServer(input) } };
}

/** One `"vibe-atlas": {...}` member on one line, as it goes into an existing file. */
export function memberLine(entry: object): string {
  return `"vibe-atlas": ${JSON.stringify(entry)}`;
}

/** Where Claude Desktop keeps its servers, as its docs write it for each platform (for printing). */
export function claudeDesktopShownFile(platform: NodeJS.Platform): string {
  if (platform === "win32") return "%APPDATA%\\Claude\\claude_desktop_config.json";
  if (platform === "darwin") return "~/Library/Application Support/Claude/claude_desktop_config.json";
  return "~/.config/Claude/claude_desktop_config.json";
}

/**
 * The JSON for `code --add-mcp` (VS Code's user profile): no `--root`, since VS Code starts a stdio
 * server in the workspace folder ("cwd ... Defaults to the workspace folder when run in a
 * workspace", https://code.visualstudio.com/docs/agents/reference/mcp-configuration).
 */
export function vscodeAddMcp(input: SetupInput): string {
  const [command, ...args] = launchWords(input, true);
  return JSON.stringify({ name: "vibe-atlas", type: "stdio", command, args: [...args, "--stdio", "--live"] });
}

/** The Cursor file as people write it: one line for the server, so the paths read at a glance. */
export function cursorJson(input: SetupInput): string {
  const server = cursorConfig(input).mcpServers["vibe-atlas"]!;
  const args = server.args.map((arg) => JSON.stringify(arg)).join(", ");
  return `{\n  "mcpServers": {\n    "vibe-atlas": { "command": ${JSON.stringify(server.command)}, "args": [${args}] }\n  }\n}`;
}

/** The one line that says what an npx launch costs, and the faster way. */
export function npxNote(launch: NpxLaunch): string {
  const from = launch.commit ? `pinned to commit ${launch.commit}, the one running now` : "following the latest commit on main";
  return `These start Vibe Atlas through npx (${from}): the first start builds it once (about 15 s); a clone gives a faster, fixed path (README: Run it on your repo).`;
}

export function setupText(input: SetupInput): string {
  const q = (arg: string) => shellQuote(arg, input.platform);
  const server = serverArgs(input).map(q).join(" ");
  // Join with the separator of the platform the lines are for, not the one this runs on.
  const cursorFile = (input.platform === "win32" ? path.win32 : path.posix).join(input.project, ".cursor", "mcp.json");
  const vscodeFile = (input.platform === "win32" ? path.win32 : path.posix).join(input.project, ".vscode", "mcp.json");
  const openCodeFile = (input.platform === "win32" ? path.win32 : path.posix).join(input.project, "opencode.json");
  const mimocodeFile = (input.platform === "win32" ? path.win32 : path.posix).join(input.project, "mimocode.json");
  const rooFile = (input.platform === "win32" ? path.win32 : path.posix).join(input.project, ".roo", "mcp.json");
  const kiloFile = (input.platform === "win32" ? path.win32 : path.posix).join(input.project, "kilo.json");
  const kiloServer = claudeDesktopServer(input);
  const zedFile = (input.platform === "win32" ? path.win32 : path.posix).join(input.project, ".zed", "settings.json");
  const continueFile = (input.platform === "win32" ? path.win32 : path.posix).join(input.project, ".continue", "mcpServers", "vibe-atlas.yaml");
  const cursorServer = projectServer(input);
  const cursor = cursorJson(input).split("\n").map((line) => `  ${line}`).join("\n");
  // In the user's own terminal npx needs no `cmd /c`.
  const open = input.npx ? [input.platform === "win32" ? "npx" : input.npx.npx, "-y", input.npx.spec] : [input.node, input.script];
  // `gemini mcp add <name> <command> [args...]`: server flags go after `--` (its documented form). `qwen mcp add` takes the
  // same form: its handler appends what follows `--` to the args (packages/cli/src/commands/mcp/add.ts, v0.30.9).
  const [geminiCommand, ...geminiArgs] = serverArgs(input);
  const gemini = [geminiCommand!, "--", ...geminiArgs].map(q).join(" ");
  // `kimi mcp add --transport stdio <name> -- <command> [args...]` (src/kimi_cli/cli/mcp.py, tag 1.52.0): the name first, the command after `--`.
  const kimi = ["vibe-atlas", "--", geminiCommand!, ...geminiArgs].map(q).join(" ");
  // A crushrc is Bash on every system (Crush's own interpreter): single quotes keep a Windows path's backslashes.
  const bash = (arg: string) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`);
  const crush = ["mcp", "add", "vibe-atlas", "--command", geminiCommand!, ...geminiArgs.flatMap((a) => ["--args", a])].map(bash).join(" ");
  // `openhands mcp add <name> --transport stdio <command> [args...]` (openhands_cli/argparsers/mcp_parser.py, tag 1.16.0): the command is the target, its arguments follow `--`.
  const openhands = ["mcp", "add", "vibe-atlas", "--transport", "stdio", geminiCommand!, ...(geminiArgs.length > 0 ? ["--", ...geminiArgs] : [])].map(bash).join(" ");
  // `codewhale mcp add <name> --command <cmd> --arg <arg> ...` (docs/MCP.md, tag v0.10.5): one --arg per argument.
  const codewhale = ["mcp", "add", "vibe-atlas", "--command", geminiCommand!, ...geminiArgs.flatMap((a) => ["--arg", a])].map(q).join(" ");
  // `pi mcp add <server> -- <command> [args...]` (src/extensions/mcp/cli.ts, tag v1.11.0): the name first, options, the command after `--`.
  const pi = ["vibe-atlas", "--", geminiCommand!, ...geminiArgs].map(q).join(" ");
  // `q mcp add --name vibe-atlas --command <command> --args <arg> ...` (cli/mcp.rs AddArgs, tag v1.19.7; no --scope is the global mcp.json).
  const amazonQ = ["--name", "vibe-atlas", "--command", geminiCommand!, ...geminiArgs.flatMap((a) => ["--args", a])].map(q).join(" ");
  return [
    `Add Vibe Atlas to your agent. Each command is complete: paste it as is, in any folder.`,
    ...(input.npx
      ? [npxNote(input.npx), `An app may not wait that long when it first starts it: run this once first, so the build is done.`, `  ${[...open, "--version"].map(q).join(" ")}`]
      : []),
    ``,
    `Claude Code, for every project (the map shows the folder you start claude in):`,
    `  claude mcp add --scope user vibe-atlas -- ${server}`,
    ``,
    `Codex, for every project (written to ~/.codex/config.toml):`,
    `  codex mcp add vibe-atlas -- ${server}`,
    ``,
    `Open Interpreter (a Codex fork), for every project (written to ~/.openinterpreter/config.toml, $INTERPRETER_HOME/config.toml when set):`,
    `  interpreter mcp add vibe-atlas -- ${server}`,
    `  Its app-server keeps MCP Apps handling, but whether its terminal draws the map in the chat was not checked: else the tools answer in text, with the link to the map.`,
    `  Open Interpreter users can recap too: ${[...open, "recap", "--agent", "open-interpreter", input.project].map(q).join(" ")}`,
    ``,
    `Cursor, for this project: put this in ${cursorFile} (merge it if the file exists)`,
    cursor,
    ``,
    `Gemini CLI, for every project (written to ~/.gemini/settings.json):`,
    `  gemini mcp add --scope user vibe-atlas ${gemini}`,
    ``,
    `Qwen Code, for every project (written to ~/.qwen/settings.json, $QWEN_HOME/settings.json when set):`,
    `  qwen mcp add --scope user vibe-atlas ${gemini}`,
    `  Its Web Shell (qwen serve, the desktop app) draws the map in the chat (MCP Apps); the qwen terminal answers in text, with the link to the map.`,
    `  Qwen Code users can recap too: ${[...open, "recap", "--agent", "qwen", input.project].map(q).join(" ")}`,
    ``,
    `Kimi CLI, for every project (written to ~/.kimi/mcp.json, $KIMI_SHARE_DIR/mcp.json when set):`,
    `  kimi mcp add --transport stdio ${kimi}`,
    `  No Kimi CLI front end draws MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Kimi CLI users can recap too: ${[...open, "recap", "--agent", "kimi", input.project].map(q).join(" ")}`,
    ``,
    `Crush, for every project: add this line to your crushrc (~/.config/crush/crushrc, $CRUSH_GLOBAL_CONFIG/crushrc when set),`,
    `or let setup --write crush add it to Crush's crush.json beside it`,
    `  ${crush}`,
    `  Crush is a terminal and draws no MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Crush users can recap too: ${[...open, "recap", "--agent", "crush", input.project].map(q).join(" ")}`,
    ``,
    `OpenHands CLI, for every project (written to ~/.openhands/mcp.json, $OPENHANDS_PERSISTENCE_DIR/mcp.json when set):`,
    `  openhands ${openhands}`,
    `  Neither the OpenHands CLI terminal nor Agent Canvas (the GUI) draws MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Agent Canvas keeps its MCP servers in ~/.openhands/settings.json under agent_settings.mcp_config (not edited here).`,
    `  OpenHands users can recap too: ${[...open, "recap", "--agent", "openhands", input.project].map(q).join(" ")}`,
    ``,
    `Deep Code CLI, for every project: add this to "mcpServers" in ~/.deepcode/settings.json (shared with the Deep Code VSCode extension; setup --write deepcode does it)`,
    `  ${memberLine({ command: geminiCommand, args: geminiArgs })}`,
    `  Deep Code is a terminal and draws no MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Deep Code CLI users can recap too: ${[...open, "recap", "--agent", "deepcode", input.project].map(q).join(" ")}`,
    `Codebuff (Freebuff), for every project (written to ~/.agents/mcp.json, Codebuff's own user MCP file, never behind the project trust gate):`,
    `  let setup --write codebuff add it to ~/.agents/mcp.json (Codebuff has no mcp add command)`,
    `  Codebuff starts the server in the project folder; a repository's .agents/mcp.json overrides this file there (it needs trust: CODEBUFF_TRUST_AGENT_DIRS=1 or --trust-agents).`,
    `  Codebuff draws no MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Codebuff users can recap too: ${[...open, "recap", "--agent", "codebuff", input.project].map(q).join(" ")}`,
    ``,
    `jcode, for every project (written to ~/.jcode/mcp.json, $JCODE_HOME/mcp.json when set), setup --write jcode does it:`,
    `  ${memberLine({ command: geminiCommand!, args: geminiArgs })}`,
    `  That goes under "servers" (jcode's own key; "mcpServers" is also read, and is edited there when the file already uses it).`,
    `  jcode mounts MCP-UI ui:// HTML resources as inline applets (crates/jcode-base/src/applets.rs), so the map can draw there.`,
    `  jcode users can recap too: ${[...open, "recap", "--agent", "jcode", input.project].map(q).join(" ")}`,
    ``,
    `Qoder CLI, for every project (written to ~/.qoder/settings.json, $QODER_CONFIG_DIR/settings.json when set, $QODER_CLI_HOME/.qoder/settings.json when QODER_CLI_HOME is set):`,
    `  let setup --write qoder add this to "mcpServers" in ~/.qoder/settings.json (Qoder CLI has no mcp add command)`,
    `  ${memberLine({ command: geminiCommand!, args: geminiArgs })}`,
    `  Qoder CLI starts the server in the folder it runs in; a project's .mcp.json entry of the same name wins there and is asked for approval first.`,
    `  Qoder CLI draws no MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Qoder CLI users can recap too: ${[...open, "recap", "--agent", "qoder", input.project].map(q).join(" ")}`,
    ``,
    `Qoder CLI CN, for every project (written to ~/.qoder-cn/settings.json, $QODERCN_CONFIG_DIR/settings.json when set, $QODERCN_CLI_HOME/.qoder-cn/settings.json when QODERCN_CLI_HOME is set):`,
    `  let setup --write qodercn add this to "mcpServers" in ~/.qoder-cn/settings.json (Qoder CLI CN has no mcp add command)`,
    `  ${memberLine({ command: geminiCommand!, args: geminiArgs })}`,
    `  Qoder CLI CN starts the server in the folder it runs in; a project's .mcp.json entry of the same name wins there and is asked for approval first.`,
    `  Qoder CLI CN draws no MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Qoder CLI CN users can recap too: ${[...open, "recap", "--agent", "qodercn", input.project].map(q).join(" ")}`,
    ``,
    `Factory Droid CLI, for every project (written to ~/.factory/mcp.json, $FACTORY_HOME_OVERRIDE/mcp.json when set):`,
    `  let setup --write droid add this to "mcpServers" in ~/.factory/mcp.json`,
    `  ${memberLine({ command: geminiCommand!, args: geminiArgs })}`,
    `  Factory Droid starts the server in the folder droid runs in; a project's (or an ancestor's) .factory/mcp.json entry of the same name wins there.`,
    `  Factory Droid draws no MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Factory Droid users can recap too: ${[...open, "recap", "--agent", "droid", input.project].map(q).join(" ")}`,
    ``,
    `Devin CLI, for every project (written to ~/.config/devin/mcp_config.json, $XDG_CONFIG_HOME/devin/mcp_config.json when set, %APPDATA%\\devin\\mcp_config.json on Windows):`,
    `  let setup --write devin add this to "mcpServers" in ~/.config/devin/mcp_config.json`,
    `  ${memberLine({ command: geminiCommand!, args: geminiArgs, transport: "stdio" })}`,
    `  Devin CLI starts the server in the folder devin runs in; a project's .devin/mcp_config.json or .devin/mcp_config.local.json entry of the same name wins there.`,
    `  Devin CLI draws no MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Devin CLI users can recap too: ${[...open, "recap", "--agent", "devin", input.project].map(q).join(" ")}`,
    ``,
    `Codewhale, for every project (written to ~/.codewhale/mcp.json, $CODEWHALE_HOME/mcp.json when set):`,
    `  codewhale ${codewhale}`,
    `  Codewhale Desktop and codewhale web draw the map in the chat (MCP Apps); the terminal TUI answers in text, with the link to the map.`,
    `  Its project .codewhale/mcp.json is read only after the workspace is trusted and /mcp approve <digest> approves that exact file (setup --write codewhale writes the global one).`,
    `  Codewhale users can recap too: ${[...open, "recap", "--agent", "codewhale", input.project].map(q).join(" ")}`,
    ``,
    `oh-my-pi (omp), for every project: add this to "mcpServers" in ~/.omp/agent/mcp.json ($PI_CODING_AGENT_DIR/mcp.json when set, ~/<PI_CONFIG_DIR>/agent/mcp.json;`,
    `or let setup --write omp add it)`,
    `  ${memberLine({ type: "stdio", command: serverArgs(input)[0], args: serverArgs(input).slice(1) })}`,
    `  oh-my-pi draws no MCP Apps views: the tools answer in text, with the link to the map.`,
    `  oh-my-pi users can recap too: ${[...open, "recap", "--agent", "omp", input.project].map(q).join(" ")}`,
    ``,
    `Forge, for every project: add this to "mcpServers" in ~/.forge/.mcp.json (~/forge/.mcp.json when that folder exists,`,
    `$FORGE_CONFIG/.mcp.json when set), setup --write forge does it (a project's own .mcp.json wins over it)`,
    `  ${memberLine({ command: geminiCommand!, args: geminiArgs })}`,
    `  Forge is a terminal and draws no MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Forge users can recap too: ${[...open, "recap", "--agent", "forge", input.project].map(q).join(" ")}  (it reads Forge's .forge.db)`,
    `pi, for every project (written to ~/.pi/agent/mcp.json, $PI_CODING_AGENT_DIR/mcp.json when set):`,
    `  pi mcp add ${pi}`,
    `  pi reaches MCP servers through its codemode tool by default; add --exposure direct (or "exposure": "direct" on the entry) to declare the four tools to the model directly.`,
    `  pi draws no MCP Apps views (ui:// resources are left out): the tools answer in text, with the link to the map.`,
    `  pi users can recap too: ${[...open, "recap", "--agent", "pi", input.project].map(q).join(" ")}`,
    `Janus, for every project (written to ~/.janus/agent/mcp.json, $JANUS_CODING_AGENT_DIR/mcp.json when set, $JANUS_HOME/agent/mcp.json when JANUS_HOME is set), setup --write janus does it:`,
    `  janus mcp add ${pi}`,
    `  Janus runs the pi engine: it reaches MCP servers through codemode by default; add --exposure direct (or "exposure": "direct" on the entry) to declare the four tools to the model directly.`,
    `  Janus draws no MCP Apps views (ui:// resources are left out): the tools answer in text, with the link to the map.`,
    `  Janus users can recap too: ${[...open, "recap", "--agent", "janus", input.project].map(q).join(" ")}`,
    `DeepSeek Reasonix, for every project (written to ~/.reasonix/config.toml, $REASONIX_HOME/config.toml when set; %APPDATA%\\reasonix\\config.toml on Windows), setup --write reasonix does it:`,
    `  [[plugins]]`,
    `  name = "vibe-atlas"`,
    `  command = ${q(serverArgs(input)[0]!)}, args = [${serverArgs(input).slice(1).map(q).join(", ")}]`,
    `  reasonix mcp add vibe-atlas -- ${server}`,
    `  Reasonix (archived 2026-11-12) reads [[plugins]] from config.toml, a project's reasonix.toml and .mcp.json; it draws no MCP Apps views, so the tools answer in text with the link to the map.`,
    `  Reasonix users can recap too: ${[...open, "recap", "--agent", "reasonix", input.project].map(q).join(" ")}`,
    `FreeHand, for every project (written to ~/.freehand/config.json, $FREEHAND_HOME/config.json when set):`,
    `  freehand mcp add vibe-atlas -- ${server}`,
    `  FreeHand gives the model one bash tool and reaches MCP servers through freehand mcp commands; it draws no MCP Apps views, so the tools answer in text with the link to the map.`,
    `  FreeHand users can recap too: ${[...open, "recap", "--agent", "freehand", input.project].map(q).join(" ")}`,
    `Mistral Vibe, for every project (written to ~/.vibe/config.toml, $VIBE_HOME/config.toml when set), setup --write vibe does it:`,
    `  [[mcp_servers]]`,
    `  name = "vibe-atlas"`,
    `  transport = "stdio"`,
    `  command = ${JSON.stringify(geminiCommand!)}`,
    `  args = [${geminiArgs.map((a) => JSON.stringify(a)).join(", ")}]`,
    `  The Vibe CLI is a terminal and draws no MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Mistral Vibe users can recap too: ${[...open, "recap", "--agent", "vibe", input.project].map(q).join(" ")}`,
    `Amazon Q CLI, for every project (written to ~/.aws/amazonq/mcp.json):`,
    `  q mcp add ${amazonQ}`,
    `  Amazon Q is a terminal and draws no MCP Apps views: the tools answer in text, with the link to the map.`,
    `  Amazon Q users can recap too: ${[...open, "recap", "--agent", "amazon-q", input.project].map(q).join(" ")}`,
    ``,
    `OpenCode, for this project: add this to "mcp" in ${openCodeFile} (or opencode.jsonc)`,
    `  ${memberLine({ type: "local", command: [cursorServer.command, ...cursorServer.args], enabled: true })}`,
    `  OpenCode's terminal does not draw the map: the tools answer in text, with the link to the map.`,
    `  OpenCode users can recap too: ${[...open, "recap", "--agent", "opencode", input.project].map(q).join(" ")}`,
    ``,
    `MiMo Code, for this project: add this to "mcp" in ${mimocodeFile} (or mimocode.jsonc, .mimocode/mimocode.json; every project: ~/.config/mimocode/mimocode.json, setup --write mimocode --global)`,
    `  ${memberLine({ type: "local", command: [cursorServer.command, ...cursorServer.args], enabled: true })}`,
    `  MiMo Code does not draw the map: the tools answer in text, with the link to the map.`,
    `  MiMo Code users can recap too: ${[...open, "recap", "--agent", "mimocode", input.project].map(q).join(" ")}`,
    ``,
    `GitHub Copilot CLI, for every project: add this to "mcpServers" in ~/.copilot/mcp-config.json ($COPILOT_HOME/mcp-config.json when set)`,
    `  ${memberLine({ type: "local", command: serverArgs(input)[0], args: serverArgs(input).slice(1), tools: ["*"] })}`,
    `  Copilot CLI's terminal does not draw the map: the tools answer in text, with the link to the map.`,
    `  Copilot CLI users can recap too: ${[...open, "recap", "--agent", "copilot", input.project].map(q).join(" ")}`,
    ``,
    `Cline, mapping this project: add this to "mcpServers" in ~/.cline/data/settings/cline_mcp_settings.json (the file Cline 4.x reads; Cline 3.x reads`,
    `  ${clineShownFile(input.platform)}; setup --write cline --editor code picks that one)`,
    `  ${memberLine(clineServer(input))}`,
    `  Cline's chat does not draw the map: the tools answer in text, with the link to the map.`,
    `  Cline users can recap too: ${[...open, "recap", "--agent", "cline", input.project].map(q).join(" ")}`,
    ``,
    `Roo Code, mapping this project: add this to "mcpServers" in ${rooFile} (every project: mcp_settings.json in Roo's storage folder, setup --write roo --global)`,
    `  ${memberLine(clineServer(input))}`,
    `  Roo Code's chat does not draw the map: the tools answer in text, with the link to the map.`,
    `  Roo Code users can recap too: ${[...open, "recap", "--agent", "roo", input.project].map(q).join(" ")}`,
    ``,
    `Kilo Code, mapping this project: add this to "mcp" in ${kiloFile} (or .kilo/kilo.jsonc; every project: ~/.config/kilo/kilo.json, setup --write kilo --global)`,
    `  ${memberLine({ type: "local", command: [kiloServer.command, ...kiloServer.args], enabled: true, ...(kiloServer.env ? { environment: kiloServer.env } : {}) })}`,
    `  Kilo Code does not draw the map: the tools answer in text, with the link to the map.`,
    `  Kilo Code users can recap too: ${[...open, "recap", "--agent", "kilo", input.project].map(q).join(" ")}`,
    ``,
    `Zed, mapping this project: add this to "context_servers" in ${zedFile} (every project: ${zedShownFile(input.platform)}, setup --write zed --global)`,
    `  ${memberLine(claudeDesktopServer(input))}`,
    `  Zed starts a project's server only in a trusted worktree. Zed does not draw the map: the tools answer in text, with the link to the map.`,
    `  Zed users can recap too: ${[...open, "recap", "--agent", "zed", input.project].map(q).join(" ")}  (it reads Zed's threads.db)`,
    ``,
    `Continue, mapping this project: save this as ${continueFile} (every project: ${continueShownFile(input.platform)}, setup --write continue --global)`,
    ...continueYaml(claudeDesktopServer(input)).trimEnd().split("\n").map((line) => `  ${line}`),
    `  Continue's extension (VS Code, JetBrains) reads that folder in agent mode and draws the map in its chat; its cn command line reads config.yaml instead (put the same mcpServers entry there).`,
    `  Continue users can recap too: ${[...open, "recap", "--agent", "continue", input.project].map(q).join(" ")}  (it reads ~/.continue/sessions)`,
    ``,
    `Goose, every project (Goose starts the server in the folder of the session): add this under "extensions:" in ${gooseShownFile(input.platform)}, setup --write goose does it`,
    ...gooseEntryLines(guiGlobalServer(input)).map((line) => `  ${line}`),
    `  Goose Desktop draws the map inside the chat (it renders MCP Apps views); the Goose CLI is a terminal: its tools answer in text, with the link to the map.`,
    `  Goose users can recap too: ${[...open, "recap", "--agent", "goose", input.project].map(q).join(" ")}  (it reads Goose's sessions.db)`,
    ``,
    `Aider has no MCP client, so it cannot call Vibe Atlas. Read what an Aider session in this project did afterwards:`,
    `  ${[...open, "recap", "--agent", "aider", input.project].map(q).join(" ")}  (it reads the repository's .aider.chat.history.md)`,
    ``,
    `The map draws inside the chat in MCP Apps hosts such as Claude Desktop, VS Code and Codewhale (Desktop and codewhale web).`,
    `Claude Desktop, mapping this project: add this to "mcpServers" in ${claudeDesktopShownFile(input.platform)},`,
    `then quit Claude Desktop and open it again (it reads the file only when it starts)`,
    `  ${memberLine(claudeDesktopServer(input))}`,
    ``,
    `VS Code, for this project: add this to "servers" in ${vscodeFile}`,
    `  ${memberLine({ type: "stdio", ...projectServer(input) })}`,
    `  or for every workspace: code --add-mcp ${q(vscodeAddMcp(input))}`,
    `  VS Code's docs mark .vscode/mcp.json deprecated (removed February 2027): setup --write vscode --vscode-file root writes the project's .mcp.json instead.`,
    ``,
    `Or let Vibe Atlas make the change for one agent (claude-code, codex, open-interpreter, cursor, gemini, opencode, mimocode,`,
    `copilot, cline, roo, kilo, zed, continue, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid, devin, claude-desktop, vscode or aider (no MCP client: writes nothing, says so)): it shows the change to the config file, asks first and keeps a backup;`,
    `--remove instead of --write undoes it.`,
    `  ${[...open, "setup", "--write", "claude-code", input.project].map(q).join(" ")}`,
    ``,
    `Then start the agent in your project and ask it to "show me the atlas": the reply has the link`,
    `to the map. Files it edits light up as they change; it can also mark what it reads and plans.`,
    `Check it in the project: codex mcp list, interpreter mcp list, cursor-agent mcp list, gemini mcp list, qwen mcp list, kimi mcp list, the MCPs list in Crush's sidebar, /mcp in omp, openhands mcp list, codewhale mcp list, forge mcp list, pi mcp list, janus mcp list, reasonix mcp list, qodercli mcp list, qoderclicn mcp list, droid mcp list, devin mcp list, freehand mcp, vibe mcp list, q mcp list, opencode mcp list, mimo mcp, /mcp in copilot, the MCP Servers panel in cline or roo, kilo mcp list, the agent panel's MCP Servers settings in zed, Goose's Extensions screen (desktop) or goose info -v (CLI), or claude mcp list once claude`,
    `has been started there (before that it says "not trusted").`,
    `"Already exists"? Remove the old entry first: claude mcp remove --scope user vibe-atlas.`,
    ``,
    `Without an agent, the map in your browser:`,
    `  ${[...open, "open", input.project].map(q).join(" ")}`,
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

/** The npx a shell would run beside `node` (npm installs them side by side), or plain `npx`. */
function npxBeside(node: string, platform: NodeJS.Platform): string {
  if (!path.isAbsolute(node)) return "npx";
  const candidate = path.join(path.dirname(node), platform === "win32" ? "npx.cmd" : "npx");
  return fs.existsSync(candidate) ? candidate : "npx";
}

/** The input for this process: the running bundle, this Node, and the project folder. */
export function setupInput(script: string, project: string, env: Record<string, string | undefined> = process.env): SetupInput {
  const onPath = nodeOnPath(env, process.execPath, process.platform);
  const input: SetupInput = {
    script: path.resolve(script),
    node: onPath ? "node" : process.execPath,
    nodeAbsolute: onPath ?? process.execPath,
    project: path.resolve(project),
    platform: process.platform,
  };
  if (inNpxCache(input.script)) {
    input.npx = { ...npxSpec(input.script), npx: onPath ? "npx" : npxBeside(process.execPath, process.platform), npxAbsolute: npxBeside(input.nodeAbsolute, process.platform) };
  }
  return input;
}
