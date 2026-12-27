/**
 * `vibe-atlas setup --write <agent>` / `--remove <agent>`: the exact change, shown first, in the
 * agent's own config file and nowhere else. Every file here lives in a temporary HOME; no real
 * agent config is read or written, and no agent CLI is started (Claude Code's is a fake that
 * records its arguments). The Codex before/after texts are what `codex mcp add` / `codex mcp
 * remove` (codex-cli 0.177.4) wrote for the same input in a scratch HOME on 2026-12-21. Claude
 * Desktop and VS Code are never started: their files are checked against their documented formats.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs, UsageError } from "../src/cli.ts";
import { setupText, type SetupInput } from "../src/setup.ts";
import {
  blankJsonComments,
  blankTrailingCommas,
  clineFiles,
  ConfigError,
  rooFiles,
  configFile,
  continueConfigDir,
  continueEnvProblem,
  crushLiteral,
  entryFor,
  ompAgentDirFor,
  ompProfileFor,
  planJson,
  planToml,
  planVibeToml,
  removeVibeToml,
  planReasonixToml,
  removeReasonixToml,
  QODER_KEEP,
  QODERCN_KEEP,
  DROID_KEEP,
  DEVIN_KEEP,
  devinConfigDirFor,
  reasonixHomeFor,
  qoderHomeFor,
  qodercnHomeFor,
  vibeHomeDirFor,
  planYaml,
  removeJson,
  removeYaml,
  openCodeServersEntry,
  removeToml,
  runSetupWrite,
  scanToml,
  tomlString,
  unifiedDiff,
  type ClaudeCli,
  type SetupWriteRun,
  type WriteAgent,
  NO_MCP_AGENTS,
  WRITE_AGENTS,
} from "../src/setup-write.ts";
import { continueYaml } from "../src/setup.ts";
import { removeTempDir } from "./support/tmp.ts";

const ENTRY = path.join(import.meta.dir, "..", "dist", "index.js");

const posix: SetupInput = {
  script: "/home/ana/code/vibe atlas/backend/dist/index.js",
  node: "node",
  nodeAbsolute: "/home/ana/.nvm/versions/node/v20.19.4/bin/node",
  project: "/home/ana/work/shop",
  platform: "linux",
};
const win: SetupInput = {
  script: "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js",
  node: "node",
  nodeAbsolute: "C:\\Program Files\\nodejs\\node.exe",
  project: "C:\\work\\shop",
  platform: "win32",
};
const SERVER = { command: "node", args: [posix.script, "--stdio", "--live"] };

describe("setup --write: parsing", () => {
  test("--write and --remove take an agent; --yes and --global go with them", () => {
    expect(parseArgs(["setup", "--write", "codex"], {})).toMatchObject({ command: "setup", setupWrite: { action: "write", agent: "codex" } });
    expect(parseArgs(["setup", "--remove", "gemini", "../shop", "--yes"], {})).toMatchObject({ dir: "../shop", yes: true, setupWrite: { action: "remove", agent: "gemini" } });
    expect(parseArgs(["setup", "--write", "claude"], {}).setupWrite!.agent).toBe("claude-code");
    expect(parseArgs(["setup", "--write", "cursor", "--global"], {}).global).toBe(true);
    expect(parseArgs(["setup"], {}).setupWrite).toBeUndefined();
    expect(parseArgs(["setup", "--write", "claude-desktop", "../shop"], {})).toMatchObject({ dir: "../shop", setupWrite: { action: "write", agent: "claude-desktop" } });
    expect(parseArgs(["setup", "--remove", "vscode", "--global"], {})).toMatchObject({ global: true, setupWrite: { action: "remove", agent: "vscode" } });
    expect(parseArgs(["setup", "--write", "opencode", "--global", "--yes"], {})).toMatchObject({ global: true, yes: true, setupWrite: { action: "write", agent: "opencode" } });
    expect(parseArgs(["setup", "--write", "mimocode", "--global", "--yes"], {})).toMatchObject({ global: true, yes: true, setupWrite: { action: "write", agent: "mimocode" } });
    expect(parseArgs(["setup", "--remove", "mimocode"], {})).toMatchObject({ setupWrite: { action: "remove", agent: "mimocode" } });
    expect(parseArgs(["setup", "--write", "copilot", "--yes"], {})).toMatchObject({ yes: true, setupWrite: { action: "write", agent: "copilot" } });
    expect(parseArgs(["setup", "--write", "janus"], {})).toMatchObject({ setupWrite: { action: "write", agent: "janus" } });
    expect(parseArgs(["setup", "--write", "reasonix"], {})).toMatchObject({ setupWrite: { action: "write", agent: "reasonix" } });
    expect(parseArgs(["setup", "--remove", "reasonix"], {})).toMatchObject({ setupWrite: { action: "remove", agent: "reasonix" } });
    // Cline: --editor picks its settings file; only for cline.
    expect(parseArgs(["setup", "--write", "cline", "--yes"], {})).toMatchObject({ yes: true, setupWrite: { action: "write", agent: "cline" } });
    expect(parseArgs(["setup", "--write", "cline"], {}).editor).toBeUndefined();
    for (const editor of ["shared", "code", "insiders", "vscodium", "cursor", "windsurf"]) expect(parseArgs(["setup", "--remove", "cline", "--editor", editor], {}).editor as string).toBe(editor);
    for (const bad of [["setup", "--write", "cline", "--editor"], ["setup", "--write", "cline", "--editor", "zed"], ["setup", "--write", "codex", "--editor", "code"], ["setup", "--editor", "code"], ["scan", "--editor", "code"], ["setup", "--write", "cline", "--global"]]) {
      expect(() => parseArgs(bad, {})).toThrow(UsageError);
    }
    // Roo Code and Kilo Code: --global for their user files; --editor only for Roo's, and only with --global.
    expect(parseArgs(["setup", "--write", "roo", "--yes"], {})).toMatchObject({ yes: true, setupWrite: { action: "write", agent: "roo" } });
    expect(parseArgs(["setup", "--remove", "kilo", "--global"], {})).toMatchObject({ global: true, setupWrite: { action: "remove", agent: "kilo" } });
    expect(parseArgs(["setup", "--write", "roo", "--global", "--editor", "cursor"], {})).toMatchObject({ global: true, editor: "cursor", setupWrite: { agent: "roo" } });
    for (const bad of [["setup", "--write", "roo", "--editor", "code"], ["setup", "--write", "roo", "--global", "--editor", "shared"], ["setup", "--write", "kilo", "--global", "--editor", "code"], ["setup", "--write", "roo", "--global", "--editor", "zed"]]) {
      expect(() => parseArgs(bad, {})).toThrow(UsageError);
    }
    // Zed: --global for its user settings; no --editor.
    expect(parseArgs(["setup", "--write", "zed", "--global", "--yes"], {})).toMatchObject({ global: true, yes: true, setupWrite: { action: "write", agent: "zed" } });
    expect(parseArgs(["setup", "--remove", "zed"], {})).toMatchObject({ setupWrite: { action: "remove", agent: "zed" } });
    expect(() => parseArgs(["setup", "--write", "zed", "--editor", "code"], {})).toThrow(UsageError);
    // --vscode-file: opt-in, for vscode only, not with --global, and the default stays .vscode/mcp.json.
    expect(parseArgs(["setup", "--write", "vscode"], {}).vscodeFile).toBeUndefined();
    expect(parseArgs(["setup", "--write", "vscode", "--vscode-file", "root"], {})).toMatchObject({ vscodeFile: "root", setupWrite: { action: "write", agent: "vscode" } });
    expect(parseArgs(["setup", "--remove", "vscode", "--vscode-file", "vscode"], {}).vscodeFile).toBe("vscode");
    for (const bad of [["setup", "--write", "vscode", "--vscode-file"], ["setup", "--write", "vscode", "--vscode-file", "profile"], ["setup", "--write", "cursor", "--vscode-file", "root"], ["setup", "--vscode-file", "root"], ["setup", "--write", "vscode", "--vscode-file", "root", "--global"], ["scan", "--vscode-file", "root"], ["setup", "--write", "copilot", "--global"]]) {
      expect(() => parseArgs(bad, {})).toThrow(UsageError);
    }
    for (const bad of [["setup", "--write"], ["setup", "--write", "windsurf"], ["setup", "--write", "codex", "--remove", "codex"], ["scan", "--write", "codex"], ["setup", "--yes"], ["setup", "--write", "codex", "--global"], ["setup", "--write", "claude-desktop", "--global"], ["setup", "--write", "code"]]) {
      expect(() => parseArgs(bad, {})).toThrow(UsageError);
    }
    // A missing agent and a misspelt one get different messages, each with the list.
    expect(() => parseArgs(["setup", "--write"], {})).toThrow("--write needs an agent: claude-code, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, zed, continue, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid, devin, claude-desktop, vscode or aider (aider has no MCP client, so it writes nothing).");
    expect(() => parseArgs(["setup", "--write", "--yes"], {})).toThrow("--write needs an agent:");
    expect(() => parseArgs(["setup", "--remove", "windsurf"], {})).toThrow('--remove: unknown agent "windsurf". The agents: claude-code, codex, open-interpreter, cursor, gemini, opencode, mimocode, copilot, cline, roo, kilo, zed, continue, goose, qwen, kimi, crush, openhands, codewhale, omp, forge, pi, janus, reasonix, freehand, deepcode, vibe, amazon-q, codebuff, jcode, qoder, qodercn, droid, devin, claude-desktop, vscode or aider (aider has no MCP client, so it writes nothing).');
    // Aider has no MCP client: --write/--remove name it (so the answer says why) instead of "unknown agent".
    expect(parseArgs(["setup", "--write", "aider"], {})).toMatchObject({ setupWrite: { action: "write", agent: "aider" } });
    expect(parseArgs(["setup", "--remove", "aider", "--yes"], {})).toMatchObject({ yes: true, setupWrite: { action: "remove", agent: "aider" } });
    // --global is still only for the agents with a user file (aider has none).
    expect(() => parseArgs(["setup", "--write", "aider", "--global"], {})).toThrow(UsageError);
  });

  test("every agent Atlas reads is either writable or listed as having no MCP client", async () => {
    const { AGENT_LABELS } = await import("../src/sessions.ts");
    const read = Object.keys(AGENT_LABELS).filter((a) => a !== "auto");
    const handled = new Set<string>([...WRITE_AGENTS, ...NO_MCP_AGENTS]);
    for (const agent of read) expect(handled.has(agent)).toBe(true);
    // ...and every write agent except the two MCP hosts (Claude Desktop, VS Code's own panel) is a session agent.
    for (const agent of WRITE_AGENTS) if (agent !== "claude-desktop" && agent !== "vscode") expect(read).toContain(agent);
  });
});

describe("setup --write: where each agent keeps its servers", () => {
  const options = { home: "/home/ana", env: {} };
  test("the documented files, on Linux and macOS", () => {
    expect(configFile("claude-code", posix, options)).toBe("/home/ana/.claude.json");
    expect(configFile("codex", posix, options)).toBe("/home/ana/.codex/config.toml");
    expect(configFile("cursor", posix, options)).toBe("/home/ana/work/shop/.cursor/mcp.json");
    expect(configFile("cursor", posix, { ...options, global: true })).toBe("/home/ana/.cursor/mcp.json");
    expect(configFile("gemini", posix, options)).toBe("/home/ana/.gemini/settings.json");
    expect(configFile("qwen", posix, options)).toBe("/home/ana/.qwen/settings.json");
    expect(configFile("qwen", { ...posix, platform: "darwin" }, options)).toBe("/home/ana/.qwen/settings.json");
    expect(configFile("kimi", posix, options)).toBe("/home/ana/.kimi/mcp.json");
    expect(configFile("kimi", { ...posix, platform: "darwin" }, options)).toBe("/home/ana/.kimi/mcp.json");
    expect(configFile("crush", posix, options)).toBe("/home/ana/.config/crush/crush.json");
    expect(configFile("crush", { ...posix, platform: "darwin" }, options)).toBe("/home/ana/.config/crush/crush.json");
    expect(configFile("vibe", posix, options)).toBe("/home/ana/.vibe/config.toml");
    expect(configFile("vibe", { ...posix, platform: "darwin" }, options)).toBe("/home/ana/.vibe/config.toml");
    expect(configFile("reasonix", posix, options)).toBe("/home/ana/.reasonix/config.toml");
    expect(configFile("reasonix", { ...posix, platform: "darwin" }, options)).toBe("/home/ana/.reasonix/config.toml");
    expect(configFile("claude-desktop", posix, options)).toBe("/home/ana/.config/Claude/claude_desktop_config.json");
    expect(configFile("claude-desktop", { ...posix, platform: "darwin" }, options)).toBe("/home/ana/Library/Application Support/Claude/claude_desktop_config.json");
    expect(configFile("vscode", posix, options)).toBe("/home/ana/work/shop/.vscode/mcp.json");
    expect(configFile("opencode", posix, options)).toBe("/home/ana/work/shop/opencode.json");
    expect(configFile("copilot", posix, options)).toBe("/home/ana/.copilot/mcp-config.json");
    expect(configFile("copilot", posix, { home: "/home/ana", env: { COPILOT_HOME: "/srv/cp" } })).toBe("/srv/cp/mcp-config.json");
    // An empty COPILOT_HOME is no COPILOT_HOME (Copilot CLI tests it for truthiness).
    expect(configFile("copilot", posix, { home: "/home/ana", env: { COPILOT_HOME: "" } })).toBe("/home/ana/.copilot/mcp-config.json");
    // VS Code: the workspace-root .mcp.json only when asked for.
    expect(configFile("vscode", posix, { ...options, vscodeFile: "root" })).toBe("/home/ana/work/shop/.mcp.json");
    expect(configFile("vscode", posix, { ...options, vscodeFile: "vscode" })).toBe("/home/ana/work/shop/.vscode/mcp.json");
    expect(configFile("opencode", posix, { ...options, global: true })).toBe("/home/ana/.config/opencode/opencode.json");
    expect(configFile("opencode", { ...posix, platform: "darwin" }, { ...options, global: true })).toBe("/home/ana/.config/opencode/opencode.json");
  });

  test("Cline: the shared 4.x file, or an editor's 3.x file; the environment variables Cline's own code reads", () => {
    const shared = "/home/ana/.cline/data/settings/cline_mcp_settings.json";
    expect(configFile("cline", posix, options)).toBe(shared);
    expect(configFile("cline", posix, { ...options, editor: "shared" })).toBe(shared);
    const under = (folder: string) => `${folder}/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json`;
    expect(configFile("cline", posix, { ...options, editor: "code" })).toBe(under("/home/ana/.config/Code"));
    expect(configFile("cline", { ...posix, platform: "darwin" }, { ...options, editor: "code" })).toBe(under("/home/ana/Library/Application Support/Code"));
    expect(configFile("cline", posix, { ...options, editor: "insiders" })).toBe(under("/home/ana/.config/Code - Insiders"));
    expect(configFile("cline", posix, { ...options, editor: "vscodium" })).toBe(under("/home/ana/.config/VSCodium"));
    expect(configFile("cline", posix, { ...options, editor: "cursor" })).toBe(under("/home/ana/.config/Cursor"));
    expect(configFile("cline", posix, { ...options, editor: "windsurf" })).toBe(under("/home/ana/.config/Windsurf"));
    // Linux: an absolute $XDG_CONFIG_HOME moves VS Code's folder, a relative one does not.
    expect(configFile("cline", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg" }, editor: "code" })).toBe(under("/srv/xdg/Code"));
    expect(configFile("cline", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "rel" }, editor: "code" })).toBe(under("/home/ana/.config/Code"));
    // 4.x: CLINE_MCP_SETTINGS_PATH, else CLINE_DATA_DIR/settings, else CLINE_DIR/data/settings (empty counts as unset).
    expect(configFile("cline", posix, { home: "/home/ana", env: { CLINE_DIR: "/srv/cline" } })).toBe("/srv/cline/data/settings/cline_mcp_settings.json");
    expect(configFile("cline", posix, { home: "/home/ana", env: { CLINE_DIR: "/srv/cline", CLINE_DATA_DIR: "/srv/data" } })).toBe("/srv/data/settings/cline_mcp_settings.json");
    expect(configFile("cline", posix, { home: "/home/ana", env: { CLINE_DIR: "/srv/cline", CLINE_DATA_DIR: "/srv/data", CLINE_MCP_SETTINGS_PATH: "/srv/mcp.json" } })).toBe("/srv/mcp.json");
    expect(configFile("cline", posix, { home: "/home/ana", env: { CLINE_DIR: "", CLINE_DATA_DIR: "  ", CLINE_MCP_SETTINGS_PATH: "" } })).toBe(shared);
    // Without --editor: the shared file if it exists, else the first 3.x file that exists, else the shared one.
    const has = (...files: string[]) => ({ home: "/home/ana", env: {}, exists: (file: string) => files.includes(file) });
    const code3 = under("/home/ana/.config/Code");
    const cursor3 = under("/home/ana/.config/Cursor");
    expect(configFile("cline", posix, has())).toBe(shared);
    expect(configFile("cline", posix, has(code3))).toBe(code3);
    expect(configFile("cline", posix, has(cursor3, code3))).toBe(code3);
    expect(configFile("cline", posix, has(cursor3))).toBe(cursor3);
    expect(configFile("cline", posix, has(code3, shared))).toBe(shared);
    // --editor wins over what exists.
    expect(configFile("cline", posix, { ...has(shared), editor: "code" })).toBe(code3);
    expect(clineFiles(path.posix, "linux", "/home/ana", {}).shared).toBe(shared);
  });

  test("Roo Code: the project's .roo/mcp.json, or mcp_settings.json in an editor's globalStorage; the first editor that has one", () => {
    expect(configFile("roo", posix, options)).toBe("/home/ana/work/shop/.roo/mcp.json");
    const under = (folder: string) => `${folder}/User/globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json`;
    const global = { ...options, global: true };
    // No file anywhere: VS Code's.
    expect(configFile("roo", posix, global)).toBe(under("/home/ana/.config/Code"));
    expect(configFile("roo", { ...posix, platform: "darwin" }, global)).toBe(under("/home/ana/Library/Application Support/Code"));
    for (const [editor, folder] of [["code", "Code"], ["insiders", "Code - Insiders"], ["vscodium", "VSCodium"], ["cursor", "Cursor"], ["windsurf", "Windsurf"]] as const) {
      expect(configFile("roo", posix, { ...global, editor })).toBe(under(`/home/ana/.config/${folder}`));
    }
    expect(configFile("roo", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg" }, global: true })).toBe(under("/srv/xdg/Code"));
    expect(configFile("roo", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "rel" }, global: true })).toBe(under("/home/ana/.config/Code"));
    const has = (...files: string[]) => ({ ...global, exists: (file: string) => files.includes(file) });
    const cursor = under("/home/ana/.config/Cursor");
    const insiders = under("/home/ana/.config/Code - Insiders");
    expect(configFile("roo", posix, has(cursor))).toBe(cursor);
    expect(configFile("roo", posix, has(cursor, insiders))).toBe(insiders);
    expect(configFile("roo", posix, { ...has(cursor), editor: "vscodium" })).toBe(under("/home/ana/.config/VSCodium"));
    // The project file does not move with the editor, nor with what exists.
    expect(configFile("roo", posix, { ...options, editor: "cursor", exists: () => true })).toBe("/home/ana/work/shop/.roo/mcp.json");
    expect(rooFiles(path.posix, "linux", "/home/ana", {}).windsurf).toBe(under("/home/ana/.config/Windsurf"));
  });

  test("Kilo Code: the file kilo mcp add would pick (.kilo, .kilocode, the folder; kilo before opencode, jsonc before json); the XDG folder or $KILO_CONFIG_DIR for --global", () => {
    const has = (...files: string[]) => ({ home: "/home/ana", env: {}, exists: (file: string) => files.includes(file) });
    const project = "/home/ana/work/shop";
    expect(configFile("kilo", posix, options)).toBe(`${project}/kilo.json`);
    expect(configFile("kilo", posix, has(`${project}/kilo.jsonc`))).toBe(`${project}/kilo.jsonc`);
    expect(configFile("kilo", posix, has(`${project}/kilo.jsonc`, `${project}/kilo.json`))).toBe(`${project}/kilo.jsonc`);
    expect(configFile("kilo", posix, has(`${project}/opencode.json`, `${project}/kilo.json`))).toBe(`${project}/kilo.json`);
    expect(configFile("kilo", posix, has(`${project}/opencode.jsonc`))).toBe(`${project}/opencode.jsonc`);
    expect(configFile("kilo", posix, has(`${project}/kilo.json`, `${project}/.kilo/kilo.jsonc`))).toBe(`${project}/.kilo/kilo.jsonc`);
    expect(configFile("kilo", posix, has(`${project}/kilo.json`, `${project}/.kilocode/kilo.json`))).toBe(`${project}/.kilocode/kilo.json`);
    expect(configFile("kilo", posix, has(`${project}/.kilocode/kilo.json`, `${project}/.kilo/opencode.json`))).toBe(`${project}/.kilo/opencode.json`);
    // --global: the four names in the user folder only; the project's files do not count.
    expect(configFile("kilo", posix, { ...options, global: true })).toBe("/home/ana/.config/kilo/kilo.json");
    expect(configFile("kilo", posix, { ...has("/home/ana/.config/kilo/kilo.jsonc"), global: true })).toBe("/home/ana/.config/kilo/kilo.jsonc");
    expect(configFile("kilo", posix, { ...has(`${project}/kilo.jsonc`, "/home/ana/.config/kilo/.kilo/kilo.jsonc"), global: true })).toBe("/home/ana/.config/kilo/kilo.json");
    expect(configFile("kilo", { ...posix, platform: "darwin" }, { ...options, global: true })).toBe("/home/ana/.config/kilo/kilo.json");
    expect(configFile("kilo", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg" }, global: true })).toBe("/srv/xdg/kilo/kilo.json");
    expect(configFile("kilo", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg", KILO_CONFIG_DIR: "/srv/kc" }, global: true })).toBe("/srv/kc/kilo.json");
    expect(configFile("kilo", posix, { home: "/home/ana", env: { KILO_CONFIG_DIR: "" }, global: true })).toBe("/home/ana/.config/kilo/kilo.json");
    // Zed (crates/paths config_dir): ~/.config/zed on macOS (no XDG), $XDG_CONFIG_HOME/zed on Linux ($FLATPAK_XDG_CONFIG_HOME first), %APPDATA%\\Zed on Windows; the project's is .zed/settings.json.
    expect(configFile("zed", posix, options)).toBe(`${project}/.zed/settings.json`);
    expect(configFile("zed", posix, { ...options, global: true })).toBe("/home/ana/.config/zed/settings.json");
    expect(configFile("zed", { ...posix, platform: "darwin" }, { home: "/Users/ana", env: { XDG_CONFIG_HOME: "/srv/xdg" }, global: true })).toBe("/Users/ana/.config/zed/settings.json");
    expect(configFile("zed", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg" }, global: true })).toBe("/srv/xdg/zed/settings.json");
    expect(configFile("zed", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "rel", FLATPAK_XDG_CONFIG_HOME: "" }, global: true })).toBe("/home/ana/.config/zed/settings.json");
    expect(configFile("zed", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg", FLATPAK_XDG_CONFIG_HOME: "/flat/config" }, global: true })).toBe("/flat/config/zed/settings.json");
    expect(configFile("zed", win, { home: "C:\\Users\\Ana Li", env: { APPDATA: "D:\\Roaming" }, global: true })).toBe("D:\\Roaming\\Zed\\settings.json");
    expect(configFile("zed", win, { home: "C:\\Users\\Ana Li", env: {}, global: true })).toBe("C:\\Users\\Ana Li\\AppData\\Roaming\\Zed\\settings.json");
    expect(configFile("zed", win, { home: "C:\\Users\\Ana Li", env: {} })).toBe("C:\\work\\shop\\.zed\\settings.json");
    // Continue: .continue/mcpServers/vibe-atlas.yaml in the project; in Continue's global folder (~/.continue, or an absolute $CONTINUE_GLOBAL_DIR) with --global.
    expect(configFile("continue", posix, options)).toBe(`${project}/.continue/mcpServers/vibe-atlas.yaml`);
    expect(configFile("continue", posix, { ...options, global: true })).toBe("/home/ana/.continue/mcpServers/vibe-atlas.yaml");
    expect(configFile("continue", posix, { home: "/home/ana", env: { CONTINUE_GLOBAL_DIR: "/srv/continue" }, global: true })).toBe("/srv/continue/mcpServers/vibe-atlas.yaml");
    expect(configFile("continue", win, { home: "C:\\Users\\Ana Li", env: {}, global: true })).toBe("C:\\Users\\Ana Li\\.continue\\mcpServers\\vibe-atlas.yaml");
    expect(configFile("continue", win, { home: "C:\\Users\\Ana Li", env: {} })).toBe("C:\\work\\shop\\.continue\\mcpServers\\vibe-atlas.yaml");
    expect(continueConfigDir(path.posix, "/home/ana", { CONTINUE_GLOBAL_DIR: "rel" })).toBe("/home/ana/.continue");
    expect(continueEnvProblem(path.posix, { CONTINUE_GLOBAL_DIR: "rel" })).toContain("relative path");
    expect(continueEnvProblem(path.posix, { CONTINUE_GLOBAL_DIR: "/abs" })).toBeNull();
    expect(continueEnvProblem(path.posix, {})).toBeNull();
    expect(configFile("kilo", posix, { home: "/home/ana", env: { KILO_CONFIG_DIR: "/srv/kc" } })).toBe(`${project}/kilo.json`);
  });

  test("OpenCode: the file opencode mcp add would pick, and the folders it lets an environment variable move", () => {
    const has = (...files: string[]) => ({ home: "/home/ana", env: {}, exists: (file: string) => files.includes(file) });
    expect(configFile("opencode", posix, has("/home/ana/work/shop/opencode.jsonc"))).toBe("/home/ana/work/shop/opencode.jsonc");
    expect(configFile("opencode", posix, has("/home/ana/work/shop/opencode.jsonc", "/home/ana/work/shop/opencode.json"))).toBe("/home/ana/work/shop/opencode.json");
    expect(configFile("opencode", posix, has("/home/ana/work/shop/.opencode/opencode.jsonc"))).toBe("/home/ana/work/shop/.opencode/opencode.jsonc");
    expect(configFile("opencode", posix, { ...has("/home/ana/.config/opencode/opencode.jsonc"), global: true })).toBe("/home/ana/.config/opencode/opencode.jsonc");
    expect(configFile("opencode", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg" }, global: true })).toBe("/srv/xdg/opencode/opencode.json");
    expect(configFile("opencode", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg", OPENCODE_CONFIG_DIR: "/srv/oc" }, global: true })).toBe("/srv/oc/opencode.json");
    // The project file does not move with them.
    expect(configFile("opencode", posix, { home: "/home/ana", env: { OPENCODE_CONFIG_DIR: "/srv/oc" } })).toBe("/home/ana/work/shop/opencode.json");
  });

  test("MiMo Code: the file mimo mcp add would pick (the folder before .mimocode, json before jsonc); the XDG folder or $MIMOCODE_HOME/config for --global", () => {
    const has = (...files: string[]) => ({ home: "/home/ana", env: {}, exists: (file: string) => files.includes(file) });
    const project = "/home/ana/work/shop";
    expect(configFile("mimocode", posix, options)).toBe(`${project}/mimocode.json`);
    expect(configFile("mimocode", posix, has(`${project}/mimocode.jsonc`))).toBe(`${project}/mimocode.jsonc`);
    expect(configFile("mimocode", posix, has(`${project}/mimocode.jsonc`, `${project}/mimocode.json`))).toBe(`${project}/mimocode.json`);
    expect(configFile("mimocode", posix, has(`${project}/.mimocode/mimocode.json`))).toBe(`${project}/.mimocode/mimocode.json`);
    expect(configFile("mimocode", posix, has(`${project}/.mimocode/mimocode.jsonc`))).toBe(`${project}/.mimocode/mimocode.jsonc`);
    expect(configFile("mimocode", posix, has(`${project}/.mimocode/mimocode.json`, `${project}/mimocode.jsonc`))).toBe(`${project}/mimocode.jsonc`);
    expect(configFile("mimocode", posix, has(`${project}/mimocode.json`, `${project}/.mimocode/mimocode.json`))).toBe(`${project}/mimocode.json`);
    // --global: the two names in the user folder only; the project's files do not count.
    expect(configFile("mimocode", posix, { ...options, global: true })).toBe("/home/ana/.config/mimocode/mimocode.json");
    expect(configFile("mimocode", posix, { ...has("/home/ana/.config/mimocode/mimocode.jsonc"), global: true })).toBe("/home/ana/.config/mimocode/mimocode.jsonc");
    expect(configFile("mimocode", posix, { ...has(`${project}/mimocode.jsonc`, "/home/ana/.config/mimocode/.mimocode/mimocode.jsonc"), global: true })).toBe("/home/ana/.config/mimocode/mimocode.json");
    expect(configFile("mimocode", { ...posix, platform: "darwin" }, { ...options, global: true })).toBe("/home/ana/.config/mimocode/mimocode.json");
    expect(configFile("mimocode", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg" }, global: true })).toBe("/srv/xdg/mimocode/mimocode.json");
    expect(configFile("mimocode", posix, { home: "/home/ana", env: { MIMOCODE_HOME: "/srv/mimo" }, global: true })).toBe("/srv/mimo/config/mimocode.json");
    expect(configFile("mimocode", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg", MIMOCODE_HOME: "/srv/mimo" }, global: true })).toBe("/srv/mimo/config/mimocode.json");
    expect(configFile("mimocode", posix, { home: "/home/ana", env: { MIMOCODE_HOME: "" }, global: true })).toBe("/home/ana/.config/mimocode/mimocode.json");
    // The project file does not move with them.
    expect(configFile("mimocode", posix, { home: "/home/ana", env: { MIMOCODE_HOME: "/srv/mimo", XDG_CONFIG_HOME: "/srv/xdg" } })).toBe(`${project}/mimocode.json`);
  });

  test("Claude Desktop on Linux follows an absolute $XDG_CONFIG_HOME; on Windows, %APPDATA%", () => {
    expect(configFile("claude-desktop", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg" } })).toBe("/srv/xdg/Claude/claude_desktop_config.json");
    expect(configFile("claude-desktop", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "rel/xdg" } })).toBe("/home/ana/.config/Claude/claude_desktop_config.json");
    // macOS keeps it in Library whatever XDG says.
    expect(configFile("claude-desktop", { ...posix, platform: "darwin" }, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/xdg" } })).toBe("/home/ana/Library/Application Support/Claude/claude_desktop_config.json");
    expect(configFile("claude-desktop", win, { home: "C:\\Users\\Ana Li", env: { APPDATA: "D:\\Roaming" } })).toBe("D:\\Roaming\\Claude\\claude_desktop_config.json");
  });

  test("the folders each tool lets an environment variable move", () => {
    const env = { CLAUDE_CONFIG_DIR: "/srv/claude-work", CODEX_HOME: "/srv/codex", GEMINI_CLI_HOME: "/srv/gem" };
    expect(configFile("claude-code", posix, { home: "/home/ana", env })).toBe("/srv/claude-work/.claude.json");
    expect(configFile("codex", posix, { home: "/home/ana", env })).toBe("/srv/codex/config.toml");
    expect(configFile("gemini", posix, { home: "/home/ana", env })).toBe("/srv/gem/.gemini/settings.json");
    // Qwen Code: $QWEN_HOME replaces ~/.qwen itself; ~ is the home folder, a relative path is from the project.
    expect(configFile("qwen", posix, { home: "/home/ana", env: { QWEN_HOME: "/srv/qwen" } })).toBe("/srv/qwen/settings.json");
    expect(configFile("qwen", posix, { home: "/home/ana", env: { QWEN_HOME: "~/qwen-config" } })).toBe("/home/ana/qwen-config/settings.json");
    expect(configFile("qwen", posix, { home: "/home/ana", env: { QWEN_HOME: "cfg/qwen" } })).toBe("/home/ana/work/shop/cfg/qwen/settings.json");
    // Kimi CLI: $KIMI_SHARE_DIR replaces ~/.kimi, taken as given (Path(...), no ~), a relative path from the current folder.
    expect(configFile("kimi", posix, { home: "/home/ana", env: { KIMI_SHARE_DIR: "/srv/kimi" } })).toBe("/srv/kimi/mcp.json");
    expect(configFile("kimi", posix, { home: "/home/ana", env: { KIMI_SHARE_DIR: "cfg/kimi" } })).toBe("/home/ana/work/shop/cfg/kimi/mcp.json");
    // Crush: $CRUSH_GLOBAL_CONFIG is the folder itself; else crush/ in $XDG_CONFIG_HOME or ~/.config (load.go GlobalConfig).
    expect(configFile("crush", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/x/cfg" } })).toBe("/x/cfg/crush/crush.json");
    expect(configFile("crush", posix, { home: "/home/ana", env: { CRUSH_GLOBAL_CONFIG: "/srv/crush", XDG_CONFIG_HOME: "/x/cfg" } })).toBe("/srv/crush/crush.json");
    // OpenHands CLI: $OPENHANDS_PERSISTENCE_DIR replaces ~/.openhands, taken as given (no ~), a relative path from the current folder.
    expect(configFile("openhands", posix, { home: "/home/ana", env: {} })).toBe("/home/ana/.openhands/mcp.json");
    expect(configFile("openhands", posix, { home: "/home/ana", env: { OPENHANDS_PERSISTENCE_DIR: "/srv/oh" } })).toBe("/srv/oh/mcp.json");
    expect(configFile("openhands", posix, { home: "/home/ana", env: { OPENHANDS_PERSISTENCE_DIR: "cfg/oh" } })).toBe("/home/ana/work/shop/cfg/oh/mcp.json");
    // Deep Code CLI: ~/.deepcode/settings.json on every platform (no override of its own).
    expect(configFile("deepcode", posix, { home: "/home/ana", env: {} })).toBe("/home/ana/.deepcode/settings.json");
    expect(configFile("deepcode", { ...posix, platform: "darwin" }, { home: "/home/ana", env: {} })).toBe("/home/ana/.deepcode/settings.json");
    // jcode: ~/.jcode/mcp.json, $JCODE_HOME/mcp.json when set (used as given).
    expect(configFile("jcode", posix, { home: "/home/ana", env: {} })).toBe("/home/ana/.jcode/mcp.json");
    expect(configFile("jcode", posix, { home: "/home/ana", env: { JCODE_HOME: "/srv/jc" } })).toBe("/srv/jc/mcp.json");
    expect(configFile("jcode", { ...posix, platform: "darwin" }, { home: "/home/ana", env: {} })).toBe("/home/ana/.jcode/mcp.json");
    // Qoder CLI: ~/.qoder/settings.json; QODER_CONFIG_DIR, QODER_CLI_HOME and QODER_CONFIG_DIR_NAME move it.
    expect(configFile("qoder", posix, { home: "/home/ana", env: {} })).toBe("/home/ana/.qoder/settings.json");
    expect(configFile("qoder", posix, { home: "/home/ana", env: { QODER_CONFIG_DIR: "/srv/qoder" } })).toBe("/srv/qoder/settings.json");
    expect(configFile("qoder", posix, { home: "/home/ana", env: { QODER_CLI_HOME: "/opt/qcli" } })).toBe("/opt/qcli/.qoder/settings.json");
    expect(configFile("qoder", posix, { home: "/home/ana", env: { QODER_CONFIG_DIR_NAME: "abc" } })).toBe("/home/ana/abc/settings.json");
    expect(configFile("qoder", posix, { home: "/home/ana", env: { QODER_CONFIG_DIR: "/srv/qoder", QODER_CONFIG_DIR_NAME: "abc" } })).toBe("/srv/qoder/settings.json");
    expect(configFile("qoder", posix, { home: "/home/ana", env: { QODER_CONFIG_DIR_NAME: "a/b" } })).toBe("/home/ana/.qoder/settings.json");
    // Empty QODER_CONFIG_DIR falls through to QODER_CLI_HOME; a decomposed accent is NFC-normalized, as Qoder CLI does.
    expect(configFile("qoder", posix, { home: "/home/ana", env: { QODER_CONFIG_DIR: "", QODER_CLI_HOME: "/opt/qcli" } })).toBe("/opt/qcli/.qoder/settings.json");
    expect(configFile("qoder", posix, { home: "/home/ana", env: { QODER_CONFIG_DIR: "/srv/e\u0301quipe" } })).toBe("/srv/\u00e9quipe/settings.json");
    expect(qoderHomeFor(path.posix, "/home/ana", { QODER_CLI_HOME: "/opt/qcli", QODER_CONFIG_DIR_NAME: "cfg" })).toBe("/opt/qcli/cfg");
    // Qoder CLI CN: ~/.qoder-cn/settings.json; QODERCN_CONFIG_DIR, QODERCN_CLI_HOME and QODERCN_CONFIG_DIR_NAME move it.
    expect(configFile("qodercn", posix, { home: "/home/ana", env: {} })).toBe("/home/ana/.qoder-cn/settings.json");
    expect(configFile("qodercn", posix, { home: "/home/ana", env: { QODERCN_CONFIG_DIR: "/srv/qodercn" } })).toBe("/srv/qodercn/settings.json");
    expect(configFile("qodercn", posix, { home: "/home/ana", env: { QODERCN_CLI_HOME: "/opt/qcn" } })).toBe("/opt/qcn/.qoder-cn/settings.json");
    expect(configFile("qodercn", posix, { home: "/home/ana", env: { QODERCN_CONFIG_DIR_NAME: "abc" } })).toBe("/home/ana/abc/settings.json");
    expect(configFile("qodercn", posix, { home: "/home/ana", env: { QODERCN_CONFIG_DIR: "/srv/qodercn", QODERCN_CONFIG_DIR_NAME: "abc" } })).toBe("/srv/qodercn/settings.json");
    expect(configFile("qodercn", posix, { home: "/home/ana", env: { QODERCN_CONFIG_DIR_NAME: "a/b" } })).toBe("/home/ana/.qoder-cn/settings.json");
    // Empty QODERCN_CONFIG_DIR falls through to QODERCN_CLI_HOME; a decomposed accent is NFC-normalized, as Qoder CLI CN does.
    expect(configFile("qodercn", posix, { home: "/home/ana", env: { QODERCN_CONFIG_DIR: "", QODERCN_CLI_HOME: "/opt/qcn" } })).toBe("/opt/qcn/.qoder-cn/settings.json");
    expect(configFile("qodercn", posix, { home: "/home/ana", env: { QODERCN_CONFIG_DIR: "/srv/e\u0301quipe" } })).toBe("/srv/\u00e9quipe/settings.json");
    expect(qodercnHomeFor(path.posix, "/home/ana", { QODERCN_CLI_HOME: "/opt/qcn", QODERCN_CONFIG_DIR_NAME: "cfg" })).toBe("/opt/qcn/cfg");
    // Factory Droid CLI: ~/.factory/mcp.json; FACTORY_HOME_OVERRIDE moves the home folder.
    expect(configFile("droid", posix, { home: "/home/ana", env: {} })).toBe("/home/ana/.factory/mcp.json");
    expect(configFile("droid", posix, { home: "/home/ana", env: { FACTORY_HOME_OVERRIDE: "/srv/droid" } })).toBe("/srv/droid/.factory/mcp.json");
    expect(configFile("droid", posix, { home: "/home/ana", env: { FACTORY_HOME_OVERRIDE: "" } })).toBe("/home/ana/.factory/mcp.json");
    expect(configFile("droid", posix, { home: "/home/ana", env: { FACTORY_HOME_OVERRIDE: "/srv/e\u0301quipe" } })).toBe("/srv/\u00e9quipe/.factory/mcp.json");
    // Devin CLI: ~/.config/devin/mcp_config.json ($XDG_CONFIG_HOME when set).
    expect(configFile("devin", posix, { home: "/home/ana", env: {} })).toBe("/home/ana/.config/devin/mcp_config.json");
    expect(configFile("devin", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "/srv/cfg" } })).toBe("/srv/cfg/devin/mcp_config.json");
    expect(configFile("devin", posix, { home: "/home/ana", env: { XDG_CONFIG_HOME: "" } })).toBe("/home/ana/.config/devin/mcp_config.json");
    expect(devinConfigDirFor(path.posix, "/home/ana", { XDG_CONFIG_HOME: "/srv/e\u0301quipe" })).toBe("/srv/\u00e9quipe/devin");
    // Codebuff: the user's own ~/.agents/mcp.json (never behind the trust gate); FREEBUFF_CONFIG_DIR does not move it.
    expect(configFile("codebuff", posix, { home: "/home/ana", env: {} })).toBe("/home/ana/.agents/mcp.json");
    expect(configFile("codebuff", posix, { home: "/home/ana", env: { FREEBUFF_CONFIG_DIR: "/srv/manicode" } })).toBe("/home/ana/.agents/mcp.json");
    expect(configFile("codebuff", { ...posix, platform: "darwin" }, options)).toBe("/home/ana/.agents/mcp.json");
    // Codewhale: ~/.codewhale/mcp.json, $CODEWHALE_HOME/mcp.json when set, $CODEWHALE_MCP_CONFIG when absolute (~ expanded).
    expect(configFile("codewhale", posix, { home: "/home/ana", env: {} })).toBe("/home/ana/.codewhale/mcp.json");
    expect(configFile("codewhale", posix, { home: "/home/ana", env: { CODEWHALE_HOME: "/srv/cw" } })).toBe("/srv/cw/mcp.json");
    expect(configFile("codewhale", posix, { home: "/home/ana", env: { CODEWHALE_HOME: "~/cw" } })).toBe("/home/ana/cw/mcp.json");
    expect(configFile("codewhale", posix, { home: "/home/ana", env: { CODEWHALE_MCP_CONFIG: "/srv/m.json" } })).toBe("/srv/m.json");
    expect(configFile("codewhale", posix, { home: "/home/ana", env: { CODEWHALE_MCP_CONFIG: "~/m.json" } })).toBe("/home/ana/m.json");
    // pi: ~/.pi/agent/mcp.json; $PI_CODING_AGENT_DIR replaces the agent directory (~ is the home folder, a relative path is from the project).
    expect(configFile("pi", posix, options)).toBe("/home/ana/.pi/agent/mcp.json");
    expect(configFile("pi", posix, { home: "/home/ana", env: { PI_CODING_AGENT_DIR: "/srv/pi" } })).toBe("/srv/pi/mcp.json");
    expect(configFile("pi", posix, { home: "/home/ana", env: { PI_CODING_AGENT_DIR: "~/cfg/pi" } })).toBe("/home/ana/cfg/pi/mcp.json");
    expect(configFile("pi", posix, { home: "/home/ana", env: { PI_CODING_AGENT_DIR: "cfg/pi" } })).toBe("/home/ana/work/shop/cfg/pi/mcp.json");
    // Janus: ~/.janus/agent/mcp.json; JANUS_HOME moves the home folder, JANUS_CODING_AGENT_DIR the agent directory (which wins).
    expect(configFile("janus", posix, options)).toBe("/home/ana/.janus/agent/mcp.json");
    expect(configFile("janus", posix, { home: "/home/ana", env: { JANUS_HOME: "/srv/jh" } })).toBe("/srv/jh/agent/mcp.json");
    expect(configFile("janus", posix, { home: "/home/ana", env: { JANUS_HOME: "~/jh" } })).toBe("/home/ana/jh/agent/mcp.json");
    expect(configFile("janus", posix, { home: "/home/ana", env: { JANUS_HOME: "rel-jh" } })).toBe("/home/ana/work/shop/rel-jh/agent/mcp.json");
    // The old ANUS_HOME is still read when JANUS_HOME is not set (lib/home.mjs adoptOldEnv).
    expect(configFile("janus", posix, { home: "/home/ana", env: { ANUS_HOME: "/srv/old" } })).toBe("/srv/old/agent/mcp.json");
    expect(configFile("janus", posix, { home: "/home/ana", env: { JANUS_HOME: "/srv/jh", ANUS_HOME: "/srv/old" } })).toBe("/srv/jh/agent/mcp.json");
    expect(configFile("janus", posix, { home: "/home/ana", env: { JANUS_HOME: "/srv/jh", JANUS_CODING_AGENT_DIR: "/srv/janus" } })).toBe("/srv/janus/mcp.json");
    expect(configFile("janus", posix, { home: "/home/ana", env: { JANUS_CODING_AGENT_DIR: "~/cfg/janus" } })).toBe("/home/ana/cfg/janus/mcp.json");
    expect(configFile("janus", posix, { home: "/home/ana", env: { JANUS_CODING_AGENT_DIR: "cfg/janus" } })).toBe("/home/ana/work/shop/cfg/janus/mcp.json");
    // Empty variables are set, not unset: Janus keeps JANUS_CODING_AGENT_DIR="" (the pi engine then falls back to
    // ~/.janus/agent), and JANUS_HOME="" makes the agent dir the relative "agent" from the project.
    expect(configFile("janus", posix, { home: "/home/ana", env: { JANUS_HOME: "/srv/jh", JANUS_CODING_AGENT_DIR: "" } })).toBe("/home/ana/.janus/agent/mcp.json");
    expect(configFile("janus", posix, { home: "/home/ana", env: { JANUS_HOME: "" } })).toBe("/home/ana/work/shop/agent/mcp.json");
    expect(configFile("janus", posix, { home: "/home/ana", env: { ANUS_HOME: "" } })).toBe("/home/ana/work/shop/agent/mcp.json");
    // A relative CODEWHALE_MCP_CONFIG is ignored by Codewhale; the default is used.
    expect(configFile("codewhale", posix, { home: "/home/ana", env: { CODEWHALE_MCP_CONFIG: "rel/m.json" } })).toBe("/home/ana/.codewhale/mcp.json");
    // The legacy ~/.deepseek/mcp.json is read only while ~/.codewhale/mcp.json does not exist.
    expect(configFile("codewhale", posix, { home: "/home/ana", env: {}, exists: (f: string) => f === "/home/ana/.deepseek/mcp.json" })).toBe("/home/ana/.deepseek/mcp.json");
    expect(configFile("codewhale", posix, { home: "/home/ana", env: {}, exists: (f: string) => f.endsWith("mcp.json") })).toBe("/home/ana/.codewhale/mcp.json");
    expect(configFile("codewhale", posix, { home: "/home/ana", env: { CODEWHALE_HOME: "/srv/cw" }, exists: (f: string) => f === "/srv/cw/.deepseek/mcp.json" })).toBe("/srv/cw/mcp.json");
    // FreeHand: $FREEHAND_HOME replaces ~/.freehand, taken as given (no ~), a relative path from the current folder.
    expect(configFile("freehand", posix, { home: "/home/ana", env: {} })).toBe("/home/ana/.freehand/config.json");
    expect(configFile("freehand", posix, { home: "/home/ana", env: { FREEHAND_HOME: "/srv/fh" } })).toBe("/srv/fh/config.json");
    expect(configFile("freehand", posix, { home: "/home/ana", env: { FREEHAND_HOME: "cfg/fh" } })).toBe("/home/ana/work/shop/cfg/fh/config.json");
    // Mistral Vibe: $VIBE_HOME replaces ~/.vibe itself; ~ is the home folder, a relative path is from where Vibe runs.
    expect(configFile("vibe", posix, { home: "/home/ana", env: { VIBE_HOME: "/srv/vibe" } })).toBe("/srv/vibe/config.toml");
    expect(configFile("vibe", posix, { home: "/home/ana", env: { VIBE_HOME: "~/vibe-cfg" } })).toBe("/home/ana/vibe-cfg/config.toml");
    expect(configFile("vibe", posix, { home: "/home/ana", env: { VIBE_HOME: "cfg/vibe" } })).toBe("/home/ana/work/shop/cfg/vibe/config.toml");
    expect(vibeHomeDirFor(path.posix, "/home/ana", {}, "/home/ana/work/shop")).toBe("/home/ana/.vibe");
    // DeepSeek Reasonix: $REASONIX_HOME moves the home folder (tilde and relative as Reasonix's expandDirValue); config is <home>/config.toml.
    expect(configFile("reasonix", posix, { home: "/home/ana", env: { REASONIX_HOME: "/srv/rx" } })).toBe("/srv/rx/config.toml");
    expect(configFile("reasonix", posix, { home: "/home/ana", env: { REASONIX_HOME: "~/rx-cfg" } })).toBe("/home/ana/rx-cfg/config.toml");
    expect(configFile("reasonix", posix, { home: "/home/ana", env: { REASONIX_HOME: "cfg/rx" } })).toBe("/home/ana/work/shop/cfg/rx/config.toml");
    expect(reasonixHomeFor(path.posix, "/home/ana", {}, "/home/ana/work/shop")).toBe("/home/ana/.reasonix");
    expect(configFile("amazon-q", posix, options)).toBe("/home/ana/.aws/amazonq/mcp.json");
    expect(configFile("amazon-q", { ...posix, platform: "darwin" }, options)).toBe("/home/ana/.aws/amazonq/mcp.json");
  });

  test("Windows paths", () => {
    const home = { home: "C:\\Users\\Ana Li", env: {} };
    expect(configFile("claude-code", win, home)).toBe("C:\\Users\\Ana Li\\.claude.json");
    expect(configFile("codex", win, home)).toBe("C:\\Users\\Ana Li\\.codex\\config.toml");
    expect(configFile("cursor", win, home)).toBe("C:\\work\\shop\\.cursor\\mcp.json");
    expect(configFile("cursor", win, { ...home, global: true })).toBe("C:\\Users\\Ana Li\\.cursor\\mcp.json");
    expect(configFile("gemini", win, home)).toBe("C:\\Users\\Ana Li\\.gemini\\settings.json");
    expect(configFile("qwen", win, home)).toBe("C:\\Users\\Ana Li\\.qwen\\settings.json");
    expect(configFile("qwen", win, { home: "C:\\Users\\Ana Li", env: { QWEN_HOME: "D:\\qwen" } })).toBe("D:\\qwen\\settings.json");
    expect(configFile("qwen", win, { home: "C:\\Users\\Ana Li", env: { QWEN_HOME: "~\\qwen-config" } })).toBe("C:\\Users\\Ana Li\\qwen-config\\settings.json");
    expect(configFile("kimi", win, home)).toBe("C:\\Users\\Ana Li\\.kimi\\mcp.json");
    expect(configFile("kimi", win, { home: "C:\\Users\\Ana Li", env: { KIMI_SHARE_DIR: "D:\\kimi" } })).toBe("D:\\kimi\\mcp.json");
    // Crush has no Windows branch: ~/.config there too.
    expect(configFile("crush", win, home)).toBe("C:\\Users\\Ana Li\\.config\\crush\\crush.json");
    expect(configFile("crush", win, { home: "C:\\Users\\Ana Li", env: { CRUSH_GLOBAL_CONFIG: "D:\\crush" } })).toBe("D:\\crush\\crush.json");
    expect(configFile("openhands", win, home)).toBe("C:\\Users\\Ana Li\\.openhands\\mcp.json");
    expect(configFile("openhands", win, { home: "C:\\Users\\Ana Li", env: { OPENHANDS_PERSISTENCE_DIR: "D:\\oh" } })).toBe("D:\\oh\\mcp.json");
    expect(configFile("deepcode", win, home)).toBe("C:\\Users\\Ana Li\\.deepcode\\settings.json");    expect(configFile("codewhale", win, home)).toBe("C:\\Users\\Ana Li\\.codewhale\\mcp.json");
    expect(configFile("codewhale", win, home)).toBe("C:\\Users\\Ana Li\\.codewhale\\mcp.json");
    expect(configFile("codebuff", win, home)).toBe("C:\\Users\\Ana Li\\.agents\\mcp.json");
    expect(configFile("jcode", win, home)).toBe("C:\\Users\\Ana Li\\.jcode\\mcp.json");
    expect(configFile("jcode", win, { home: "C:\\Users\\Ana Li", env: { JCODE_HOME: "D:\\jc" } })).toBe("D:\\jc\\mcp.json");
    // Qoder CLI on Windows: the home folder's .qoder (README: ~/.qoder on every platform), moved by its variables.
    expect(configFile("qoder", win, home)).toBe("C:\\Users\\Ana Li\\.qoder\\settings.json");
    expect(configFile("qoder", win, { home: "C:\\Users\\Ana Li", env: { QODER_CONFIG_DIR: "D:\\qoder" } })).toBe("D:\\qoder\\settings.json");
    expect(configFile("qoder", win, { home: "C:\\Users\\Ana Li", env: { QODER_CLI_HOME: "D:\\qcli", QODER_CONFIG_DIR_NAME: "cfg" } })).toBe("D:\\qcli\\cfg\\settings.json");
    // Qoder CLI CN on Windows: the home folder's .qoder-cn (the CN build uses its user config folder on every platform), moved by its variables.
    expect(configFile("qodercn", win, home)).toBe("C:\\Users\\Ana Li\\.qoder-cn\\settings.json");
    expect(configFile("qodercn", win, { home: "C:\\Users\\Ana Li", env: { QODERCN_CONFIG_DIR: "D:\\qodercn" } })).toBe("D:\\qodercn\\settings.json");
    expect(configFile("qodercn", win, { home: "C:\\Users\\Ana Li", env: { QODERCN_CLI_HOME: "D:\\qcn", QODERCN_CONFIG_DIR_NAME: "cfg" } })).toBe("D:\\qcn\\cfg\\settings.json");
    // Factory Droid CLI on Windows: %USERPROFILE%\.factory\mcp.json, moved by FACTORY_HOME_OVERRIDE.
    expect(configFile("droid", win, home)).toBe("C:\\Users\\Ana Li\\.factory\\mcp.json");
    expect(configFile("droid", win, { home: "C:\\Users\\Ana Li", env: { FACTORY_HOME_OVERRIDE: "D:\\droid" } })).toBe("D:\\droid\\.factory\\mcp.json");
    // Windows reads environment names case-insensitively.
    expect(configFile("droid", win, { home: "C:\\Users\\Ana Li", env: { Factory_Home_Override: "D:\\droid" } })).toBe("D:\\droid\\.factory\\mcp.json");
    // Devin CLI on Windows: %APPDATA%\devin\mcp_config.json (Roaming under the home folder when APPDATA is unset).
    expect(configFile("devin", win, home)).toBe("C:\\Users\\Ana Li\\AppData\\Roaming\\devin\\mcp_config.json");
    expect(configFile("devin", win, { home: "C:\\Users\\Ana Li", env: { APPDATA: "D:\\Roaming" } })).toBe("D:\\Roaming\\devin\\mcp_config.json");
    expect(configFile("codewhale", win, { home: "C:\\Users\\Ana Li", env: { CODEWHALE_HOME: "D:\\cw" } })).toBe("D:\\cw\\mcp.json");
    expect(configFile("codewhale", win, { home: "C:\\Users\\Ana Li", env: { CODEWHALE_MCP_CONFIG: "~\\m.json" } })).toBe("C:\\Users\\Ana Li\\m.json");
    expect(configFile("omp", posix, options)).toBe("/home/ana/.omp/agent/mcp.json");
    expect(configFile("omp", { ...posix, platform: "darwin" }, options)).toBe("/home/ana/.omp/agent/mcp.json");
    // oh-my-pi: PI_CODING_AGENT_DIR is the agent folder; PI_CONFIG_DIR is the folder under home (default .omp).
    expect(configFile("omp", posix, { home: "/home/ana", env: { PI_CODING_AGENT_DIR: "/srv/omp" } })).toBe("/srv/omp/mcp.json");
    expect(configFile("omp", posix, { home: "/home/ana", env: { PI_CONFIG_DIR: ".oh-my-pi" } })).toBe("/home/ana/.oh-my-pi/agent/mcp.json");
    // A named profile (OMP_PROFILE, else PI_PROFILE) has its own agent folder and ignores PI_CODING_AGENT_DIR.
    expect(configFile("omp", posix, { home: "/home/ana", env: { OMP_PROFILE: "work", PI_CODING_AGENT_DIR: "/srv/omp" } })).toBe("/home/ana/.omp/profiles/work/agent/mcp.json");
    expect(configFile("omp", posix, { home: "/home/ana", env: { PI_PROFILE: "work" } })).toBe("/home/ana/.omp/profiles/work/agent/mcp.json");
    expect(configFile("omp", posix, { home: "/home/ana", env: { OMP_PROFILE: "default", PI_PROFILE: "work" } })).toBe("/home/ana/.omp/agent/mcp.json");
    // Forge: $FORGE_CONFIG is the base folder; ~/forge (the older folder) when that path exists; else ~/.forge.
    expect(configFile("forge", posix, { home: "/home/ana", env: { FORGE_CONFIG: "/srv/forge" } })).toBe("/srv/forge/.mcp.json");
    expect(configFile("forge", posix, { home: "/home/ana", env: {}, exists: (f: string) => f === "/home/ana/forge" })).toBe("/home/ana/forge/.mcp.json");
    expect(configFile("forge", posix, { home: "/home/ana", env: {}, exists: () => false })).toBe("/home/ana/.forge/.mcp.json");
    expect(configFile("omp", win, home)).toBe("C:\\Users\\Ana Li\\.omp\\agent\\mcp.json");
    expect(configFile("omp", win, { home: "C:\\Users\\Ana Li", env: { PI_CODING_AGENT_DIR: "D:\\omp" } })).toBe("D:\\omp\\mcp.json");
    expect(configFile("forge", win, home)).toBe("C:\\Users\\Ana Li\\.forge\\.mcp.json");
    expect(configFile("forge", win, { home: "C:\\Users\\Ana Li", env: { FORGE_CONFIG: "D:\\forge" } })).toBe("D:\\forge\\.mcp.json");
    expect(configFile("forge", win, { home: "C:\\Users\\Ana Li", env: {}, exists: (f: string) => f === "C:\\Users\\Ana Li\\forge" })).toBe("C:\\Users\\Ana Li\\forge\\.mcp.json");
    expect(configFile("pi", win, home)).toBe("C:\\Users\\Ana Li\\.pi\\agent\\mcp.json");
    expect(configFile("pi", win, { home: "C:\\Users\\Ana Li", env: { PI_CODING_AGENT_DIR: "D:\\pi" } })).toBe("D:\\pi\\mcp.json");
    expect(configFile("pi", win, { home: "C:\\Users\\Ana Li", env: { PI_CODING_AGENT_DIR: "~\\cfg" } })).toBe("C:\\Users\\Ana Li\\cfg\\mcp.json");
    expect(configFile("janus", win, home)).toBe("C:\\Users\\Ana Li\\.janus\\agent\\mcp.json");
    expect(configFile("janus", win, { home: "C:\\Users\\Ana Li", env: { JANUS_HOME: "D:\\jh" } })).toBe("D:\\jh\\agent\\mcp.json");
    expect(configFile("janus", win, { home: "C:\\Users\\Ana Li", env: { JANUS_CODING_AGENT_DIR: "D:\\janus" } })).toBe("D:\\janus\\mcp.json");
    expect(configFile("janus", win, { home: "C:\\Users\\Ana Li", env: { JANUS_CODING_AGENT_DIR: "~\\cfg" } })).toBe("C:\\Users\\Ana Li\\cfg\\mcp.json");
    expect(configFile("freehand", win, home)).toBe("C:\\Users\\Ana Li\\.freehand\\config.json");
    expect(configFile("freehand", win, { home: "C:\\Users\\Ana Li", env: { FREEHAND_HOME: "D:\\fh" } })).toBe("D:\\fh\\config.json");
    expect(configFile("vibe", win, home)).toBe("C:\\Users\\Ana Li\\.vibe\\config.toml");
    expect(configFile("vibe", win, { home: "C:\\Users\\Ana Li", env: { VIBE_HOME: "D:\\vibe" } })).toBe("D:\\vibe\\config.toml");
    // Reasonix on Windows: %APPDATA%\reasonix, else <home>\AppData\Roaming\reasonix; REASONIX_HOME wins.
    expect(configFile("reasonix", win, home)).toBe("C:\\Users\\Ana Li\\AppData\\Roaming\\reasonix\\config.toml");
    expect(configFile("reasonix", win, { home: "C:\\Users\\Ana Li", env: { APPDATA: "D:\\AppData\\Roaming" } })).toBe("D:\\AppData\\Roaming\\reasonix\\config.toml");
    expect(configFile("reasonix", win, { home: "C:\\Users\\Ana Li", env: { REASONIX_HOME: "D:\\rx" } })).toBe("D:\\rx\\config.toml");
    expect(configFile("amazon-q", win, home)).toBe("C:\\Users\\Ana Li\\.aws\\amazonq\\mcp.json");
    expect(configFile("claude-desktop", win, home)).toBe("C:\\Users\\Ana Li\\AppData\\Roaming\\Claude\\claude_desktop_config.json");
    expect(configFile("vscode", win, home)).toBe("C:\\work\\shop\\.vscode\\mcp.json");
    expect(configFile("opencode", win, home)).toBe("C:\\work\\shop\\opencode.json");
    expect(configFile("copilot", win, home)).toBe("C:\\Users\\Ana Li\\.copilot\\mcp-config.json");
    expect(configFile("copilot", win, { home: "C:\\Users\\Ana Li", env: { COPILOT_HOME: "D:\\cp" } })).toBe("D:\\cp\\mcp-config.json");
    expect(configFile("vscode", win, { ...home, vscodeFile: "root" })).toBe("C:\\work\\shop\\.mcp.json");
    expect(configFile("cline", win, home)).toBe("C:\\Users\\Ana Li\\.cline\\data\\settings\\cline_mcp_settings.json");
    expect(configFile("cline", win, { ...home, editor: "code" })).toBe("C:\\Users\\Ana Li\\AppData\\Roaming\\Code\\User\\globalStorage\\saoudrizwan.claude-dev\\settings\\cline_mcp_settings.json");
    expect(configFile("cline", win, { home: "C:\\Users\\Ana Li", env: { APPDATA: "D:\\Roaming", CLINE_DIR: "D:\\cline" }, editor: "vscodium" })).toBe("D:\\Roaming\\VSCodium\\User\\globalStorage\\saoudrizwan.claude-dev\\settings\\cline_mcp_settings.json");
    expect(configFile("cline", win, { home: "C:\\Users\\Ana Li", env: { CLINE_DIR: "D:\\cline" } })).toBe("D:\\cline\\data\\settings\\cline_mcp_settings.json");
    expect(configFile("roo", win, home)).toBe("C:\\work\\shop\\.roo\\mcp.json");
    expect(configFile("roo", win, { ...home, global: true })).toBe("C:\\Users\\Ana Li\\AppData\\Roaming\\Code\\User\\globalStorage\\rooveterinaryinc.roo-cline\\settings\\mcp_settings.json");
    expect(configFile("roo", win, { home: "C:\\Users\\Ana Li", env: { APPDATA: "D:\\Roaming" }, global: true, editor: "cursor" })).toBe("D:\\Roaming\\Cursor\\User\\globalStorage\\rooveterinaryinc.roo-cline\\settings\\mcp_settings.json");
    expect(configFile("kilo", win, home)).toBe("C:\\work\\shop\\kilo.json");
    expect(configFile("kilo", win, { ...home, global: true })).toBe("C:\\Users\\Ana Li\\.config\\kilo\\kilo.json");
    expect(configFile("kilo", win, { home: "C:\\Users\\Ana Li", env: { KILO_CONFIG_DIR: "D:\\kc" }, global: true })).toBe("D:\\kc\\kilo.json");
    // OpenCode keeps the XDG layout on Windows too.
    expect(configFile("opencode", win, { ...home, global: true })).toBe("C:\\Users\\Ana Li\\.config\\opencode\\opencode.json");
    // MiMo Code too: the XDG layout on Windows (xdg-basedir has no Windows branch), or $MIMOCODE_HOME.
    expect(configFile("mimocode", win, home)).toBe("C:\\work\\shop\\mimocode.json");
    expect(configFile("mimocode", win, { ...home, global: true })).toBe("C:\\Users\\Ana Li\\.config\\mimocode\\mimocode.json");
    expect(configFile("mimocode", win, { home: "C:\\Users\\Ana Li", env: { XDG_CONFIG_HOME: "D:\\xdg" }, global: true })).toBe("D:\\xdg\\mimocode\\mimocode.json");
    expect(configFile("mimocode", win, { home: "C:\\Users\\Ana Li", env: { MIMOCODE_HOME: "D:\\mimo" }, global: true })).toBe("D:\\mimo\\config\\mimocode.json");
    expect(configFile("mimocode", win, { home: "C:\\Users\\Ana Li", env: {}, exists: (file: string) => file === "C:\\work\\shop\\.mimocode\\mimocode.jsonc" })).toBe("C:\\work\\shop\\.mimocode\\mimocode.jsonc");
    expect(configFile("codex", win, { home: "C:\\Users\\Ana Li", env: { CODEX_HOME: "D:\\codex" } })).toBe("D:\\codex\\config.toml");
  });

  test("the entries: the printed server command; Cursor's project entry names the project, its global one does not", () => {
    expect(entryFor("claude-code", posix)).toEqual({ type: "stdio", ...SERVER });
    expect(entryFor("codex", posix)).toEqual(SERVER);
    expect(entryFor("gemini", posix)).toEqual(SERVER);
    // Qwen Code: Gemini CLI's shape, started in the folder it runs in.
    expect(entryFor("qwen", posix)).toEqual(SERVER);
    // Kimi CLI: `kimi mcp add`'s { command, args }, started in its work folder.
    expect(entryFor("kimi", posix)).toEqual(SERVER);
    // Crush: { type: "stdio", command, args }, started in its workspace folder; nothing here to escape.
    expect(entryFor("crush", posix)).toEqual({ type: "stdio", ...SERVER });
    expect(entryFor("crush", win)).toEqual({ type: "stdio", command: "node", args: [win.script, "--stdio", "--live"] });
    // OpenHands CLI: `openhands mcp add`'s { command, args }, started in its work folder (fastmcp reads it as stdio).
    expect(entryFor("openhands", posix)).toEqual(SERVER);
    expect(entryFor("openhands", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // Deep Code CLI: its mcpServers entry { command, args }, started in the folder it runs in.
    expect(entryFor("deepcode", posix)).toEqual(SERVER);
    expect(entryFor("deepcode", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });    // Codewhale: `codewhale mcp add --command ... --arg ...`'s { command, args }, started in the folder it was started in.
    expect(entryFor("codewhale", posix)).toEqual(SERVER);
    expect(entryFor("codewhale", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // oh-my-pi: its file shape writes type "stdio", started in the session's project folder; no --root.
    expect(entryFor("omp", posix)).toEqual({ type: "stdio", ...SERVER });
    expect(entryFor("omp", win)).toEqual({ type: "stdio", command: "node", args: [win.script, "--stdio", "--live"] });
    // Forge: `{ command, args }`, started in the folder Forge runs in.
    expect(entryFor("forge", posix)).toEqual(SERVER);
    expect(entryFor("forge", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // pi: `pi mcp add`'s { command, args } (no type), started in the session's working folder.
    expect(entryFor("pi", posix)).toEqual(SERVER);
    expect(entryFor("pi", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // Janus runs the pi engine: the same { command, args } entry.
    expect(entryFor("janus", posix)).toEqual(SERVER);
    expect(entryFor("janus", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // Reasonix: reasonix mcp add's { command, args } (stdio is the default type), started in the session's working folder.
    expect(entryFor("reasonix", posix)).toEqual(SERVER);
    expect(entryFor("reasonix", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // FreeHand: `freehand mcp add`'s { command, args }, started in the folder freehand runs in.
    expect(entryFor("freehand", posix)).toEqual(SERVER);
    expect(entryFor("freehand", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // Mistral Vibe: `[[mcp_servers]]` gets the same { command, args } as Kimi CLI, started in its session folder.
    expect(entryFor("vibe", posix)).toEqual(SERVER);
    expect(entryFor("vibe", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // Amazon Q CLI: { command, args } in ~/.aws/amazonq/mcp.json, started in the folder q runs in.
    expect(entryFor("amazon-q", posix)).toEqual(SERVER);
    expect(entryFor("amazon-q", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // Codebuff: `{ command, args }` (its stdio schema's default type), started in its project folder: no --root.
    expect(entryFor("codebuff", posix)).toEqual(SERVER);
    expect(entryFor("codebuff", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // jcode: `{ command, args }`, started in the session's working folder: no --root.
    expect(entryFor("jcode", posix)).toEqual(SERVER);
    expect(entryFor("jcode", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // Qoder CLI: `{ command, args }`, started in the folder it runs in: no --root.
    expect(entryFor("qoder", posix)).toEqual(SERVER);
    expect(entryFor("qoder", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // Qoder CLI CN: the same `{ command, args }`, started in the folder it runs in: no --root.
    expect(entryFor("qodercn", posix)).toEqual(SERVER);
    expect(entryFor("qodercn", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // Factory Droid CLI: a stdio entry { command, args } with no type, no --root (it starts the server in the folder droid runs in).
    expect(entryFor("droid", posix)).toEqual(SERVER);
    expect(entryFor("droid", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"] });
    // Devin CLI: what `devin mcp add` writes for a local server: { command, args, transport: "stdio" }; no --root.
    expect(entryFor("devin", posix)).toEqual({ ...SERVER, transport: "stdio" });
    expect(entryFor("devin", win)).toEqual({ command: "node", args: [win.script, "--stdio", "--live"], transport: "stdio" });
    // Copilot CLI: its own `local` type, all tools, no --root (it starts the server in the folder it runs in).
    expect(entryFor("copilot", posix)).toEqual({ type: "local", ...SERVER, tools: ["*"] });
    // Cline: an editor's extension host, so Claude Desktop's entry (absolute Node, --root the project) with Cline's own `type`.
    expect(entryFor("cline", posix)).toEqual({ type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", posix.project] });
    expect(entryFor("cursor", posix)).toEqual({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", posix.project] });
    expect(entryFor("cursor", posix, true)).toEqual({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live"] });
    // OpenCode: Cursor's two entries, as one command array, switched on.
    expect(entryFor("opencode", posix)).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live", "--root", posix.project], enabled: true });
    expect(entryFor("opencode", posix, true)).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live"], enabled: true });
    // MiMo Code: the same two entries (a terminal agent: no PATH needed through npx).
    expect(entryFor("mimocode", posix)).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live", "--root", posix.project], enabled: true });
    expect(entryFor("mimocode", posix, true)).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live"], enabled: true });
    // Roo Code: Cline's entry for the project file; the user file serves every project, so no --root (Roo starts the server in the workspace folder).
    expect(entryFor("roo", posix)).toEqual({ type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", posix.project] });
    expect(entryFor("roo", posix, true)).toEqual({ type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live"] });
    // Kilo Code: OpenCode's entry, the same two forms.
    expect(entryFor("kilo", posix)).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live", "--root", posix.project], enabled: true });
    expect(entryFor("kilo", posix, true)).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live"], enabled: true });
    // Zed: the project file names the project; the user file serves every project (Zed starts the server in the open project's folder).
    expect(entryFor("zed", posix)).toEqual({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", posix.project] });
    expect(entryFor("zed", posix, true)).toEqual({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live"] });
    expect(entryFor("continue", posix)).toEqual({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", posix.project] });
    expect(entryFor("continue", posix, true)).toEqual({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live"] });
    // The GUI hosts: absolute Node (no shell PATH) and the project as --root; VS Code's with its "type".
    const project = { command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", posix.project] };
    expect(entryFor("claude-desktop", posix)).toEqual(project);
    expect(entryFor("vscode", posix)).toEqual({ type: "stdio", ...project });
    const viaNpx: SetupInput = { ...win, npx: { spec: "github:baytechgenai-max/vibe-atlas#0123456789ab", commit: "0123456789ab", npx: "npx", npxAbsolute: "npx" } };
    expect(entryFor("gemini", viaNpx)).toEqual({ command: "cmd", args: ["/c", "npx", "-y", "github:baytechgenai-max/vibe-atlas#0123456789ab", "--stdio", "--live"] });
  });

  test("Claude Desktop through npx gets a PATH: npx is `#!/usr/bin/env node` and the app's PATH has no nvm Node", () => {
    const bin = "/home/ana/.nvm/versions/node/v20.19.4/bin";
    const spec = "github:baytechgenai-max/vibe-atlas#0123456789ab";
    const viaNpx: SetupInput = { ...posix, platform: "darwin", npx: { spec, commit: "0123456789ab", npx: "npx", npxAbsolute: `${bin}/npx` } };
    const args = ["-y", spec, "--stdio", "--live", "--root", posix.project];
    expect(entryFor("claude-desktop", viaNpx)).toEqual({ command: `${bin}/npx`, args, env: { PATH: `${bin}:/usr/local/bin:/usr/bin:/bin` } });
    // Started from a clone (absolute Node), on Windows (`cmd /c npx`) and in VS Code (it reads the shell's environment): no env.
    expect(entryFor("claude-desktop", posix)).not.toHaveProperty("env");
    expect(entryFor("claude-desktop", { ...win, npx: { spec, commit: "0123456789ab", npx: "npx", npxAbsolute: "npx" } })).not.toHaveProperty("env");
    expect(entryFor("vscode", viaNpx)).not.toHaveProperty("env");
    // Roo Code (`env`) and Kilo Code (`environment`) get the same PATH through npx, in both forms of the entry.
    const path3 = { PATH: `${bin}:/usr/local/bin:/usr/bin:/bin` };
    expect(entryFor("roo", viaNpx)).toEqual({ type: "stdio", command: `${bin}/npx`, args, env: path3 });
    expect(entryFor("roo", viaNpx, true)).toEqual({ type: "stdio", command: `${bin}/npx`, args: args.slice(0, 4), env: path3 });
    expect(entryFor("mimocode", viaNpx)).toEqual({ type: "local", command: [`${bin}/npx`, ...args], enabled: true });
    expect(entryFor("kilo", viaNpx)).toEqual({ type: "local", command: [`${bin}/npx`, ...args], enabled: true, environment: path3 });
    expect(entryFor("kilo", viaNpx, true)).toEqual({ type: "local", command: [`${bin}/npx`, ...args.slice(0, 4)], enabled: true, environment: path3 });
    expect(entryFor("roo", { ...viaNpx, platform: "win32" })).not.toHaveProperty("env");
    // Zed: no `type`, the flat { command, args, env } Zed reads; the PATH through npx like the other GUI hosts.
    expect(entryFor("zed", viaNpx)).toEqual({ command: `${bin}/npx`, args, env: path3 });
    expect(entryFor("zed", viaNpx, true)).toEqual({ command: `${bin}/npx`, args: args.slice(0, 4), env: path3 });
    expect(entryFor("zed", { ...viaNpx, platform: "win32" })).not.toHaveProperty("env");
    // An entry written before the PATH was added is updated, not reported as "nothing to change"; written again, it is the same.
    const old = `${JSON.stringify({ mcpServers: { "vibe-atlas": { command: `${bin}/npx`, args } } }, null, 2)}\n`;
    const edit = planJson(old, entryFor("claude-desktop", viaNpx));
    expect(edit.status).toBe("update");
    expect(JSON.parse(edit.text).mcpServers["vibe-atlas"].env).toEqual({ PATH: `${bin}:/usr/local/bin:/usr/bin:/bin` });
    expect(planJson(edit.text, entryFor("claude-desktop", viaNpx)).status).toBe("same");
    // The printed Claude Desktop member is the entry --write writes.
    // The sixteenth such line: Deep Code CLI's, jcode's, Qoder CLI's, Qoder CLI CN's, Factory Droid CLI's, Devin CLI's, oh-my-pi's, Forge's, OpenCode's, MiMo Code's, Copilot CLI's, Cline's, Roo Code's, Kilo Code's and Zed's come first.
    const line = setupText(viaNpx).split("\n").filter((l) => l.startsWith(`  "vibe-atlas":`))[15]!;
    expect(JSON.parse(`{${line.trim()}}`)["vibe-atlas"]).toEqual(entryFor("claude-desktop", viaNpx));
  });
});

/** A value as planJson writes it at this indent (two spaces a level). */
const formatted = (value: unknown, indent: string) => JSON.stringify(value, null, 2).split("\n").join(`\n${indent}`);

describe("setup --write: JSON files", () => {
  const others = `{\n    "theme": "dark",\n    "mcpServers": {\n        "github": {\n            "command": "gh-mcp",\n            "args": []\n        }\n    },\n    "zeta": [1, 2]\n}\n`;

  test("a fresh file", () => {
    const edit = planJson(null, SERVER);
    expect(edit.status).toBe("add");
    expect(JSON.parse(edit.text)).toEqual({ mcpServers: { "vibe-atlas": SERVER } });
    expect(edit.text.endsWith("}\n")).toBe(true);
    expect(planJson("  \n", SERVER).status).toBe("add");
  });

  test("an existing file with other servers: one entry added, in the file's own indent, every other byte kept", () => {
    const edit = planJson(others, SERVER);
    expect(edit.status).toBe("add");
    const parsed = JSON.parse(edit.text);
    expect(parsed.mcpServers).toEqual({ github: { command: "gh-mcp", args: [] }, "vibe-atlas": SERVER });
    expect(parsed.theme).toBe("dark");
    expect(parsed.zeta).toEqual([1, 2]);
    expect(edit.text).toContain(`        },\n        "vibe-atlas": {\n            "command": "node",\n`);
    // Only lines were added: the old text is the new one with the inserted lines taken out.
    const removed = removeJson(edit.text);
    expect(removed.text).toBe(others);
  });

  test("a file without mcpServers gets the key at the end; tabs and CRLF stay", () => {
    const tabs = `{\r\n\t"theme": "dark"\r\n}\r\n`;
    const edit = planJson(tabs, SERVER);
    expect(edit.text).toBe(`{\r\n\t"theme": "dark",\r\n\t"mcpServers": {\r\n\t\t"vibe-atlas": {\r\n\t\t\t"command": "node",\r\n\t\t\t"args": [\r\n\t\t\t\t${JSON.stringify(posix.script)},\r\n\t\t\t\t"--stdio",\r\n\t\t\t\t"--live"\r\n\t\t\t]\r\n\t\t}\r\n\t}\r\n}\r\n`);
    expect(planJson("{}", SERVER).text).toContain(`"vibe-atlas"`);
    expect(JSON.parse(planJson(`{"a":1}`, SERVER).text)).toEqual({ a: 1, mcpServers: { "vibe-atlas": SERVER } });
  });

  test("a re-run changes nothing; a stale entry is replaced, nothing around it moves", () => {
    const once = planJson(others, SERVER).text;
    expect(planJson(once, SERVER)).toEqual({ status: "same", text: once });
    // Claude Code's own `mcp add` writes "type" and an empty "env": the same server.
    expect(planJson(`{"mcpServers":{"vibe-atlas":{"type":"stdio","command":"node","args":${JSON.stringify(SERVER.args)},"env":{}}}}`, SERVER).status).toBe("same");
    const moved = { command: "node", args: ["/home/ana/new place/backend/dist/index.js", "--stdio", "--live"] };
    const updated = planJson(once, moved);
    expect(updated.status).toBe("update");
    expect(JSON.parse(updated.text).mcpServers["vibe-atlas"]).toEqual(moved);
    expect(updated.text.replace(JSON.stringify(moved.args[0]), JSON.stringify(SERVER.args[0]))).toBe(once);
    // Extra fields someone added make it stale too: the entry is ours, replaced whole.
    expect(planJson(planJson(others, { ...SERVER, args: [...SERVER.args, "--x"] }).text, SERVER).status).toBe("update");
  });

  test("remove: first, middle, last and only entry", () => {
    const three = `{\n  "mcpServers": {\n    "a": {"command": "a"},\n    "vibe-atlas": {"command": "node"},\n    "b": {"command": "b"}\n  }\n}\n`;
    expect(removeJson(three).text).toBe(`{\n  "mcpServers": {\n    "a": {"command": "a"},\n    "b": {"command": "b"}\n  }\n}\n`);
    const first = `{"mcpServers": {"vibe-atlas": {"command": "node"}, "b": {}}, "x": 1}`;
    expect(removeJson(first).text).toBe(`{"mcpServers": {"b": {}}, "x": 1}`);
    expect(removeJson(`{"mcpServers": {"vibe-atlas": {}}}`).text).toBe(`{"mcpServers": {}}`);
    expect(removeJson(`{"mcpServers": {"a": {}}}`).status).toBe("absent");
    expect(removeJson(null).status).toBe("absent");
  });

  test("comments: kept where the agent allows them (Gemini CLI, Cursor), refused where it does not (Claude Code)", () => {
    const commented = `{\n  // my servers\n  "mcpServers": {\n    "a": { "command": "a" } /* keep */\n  }\n}\n`;
    const edit = planJson(commented, SERVER, { comments: true });
    expect(edit.text).toContain("// my servers");
    expect(edit.text).toContain("/* keep */");
    expect(JSON.parse(blankJsonComments(edit.text)).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(removeJson(edit.text, { comments: true }).text).toBe(commented);
    expect(() => planJson(commented, SERVER)).toThrow(ConfigError);
    // A // inside a string is not a comment.
    expect(blankJsonComments(`{"u": "https://x"} // c`)).toBe(`{"u": "https://x"}     `);
  });

  test("VS Code's servers key: inputs, sandbox and comments kept; a stale entry replaced; mcpServers left alone", () => {
    const vs = { comments: true, key: "servers" };
    const entry = { type: "stdio" as const, ...SERVER };
    const file = `// VS Code MCP\n{\n\t"inputs": [{ "type": "promptString", "id": "key" }],\n\t"servers": {\n\t\t"github": { "type": "http", "url": "https://api.githubcopilot.com/mcp/" } // remote\n\t},\n\t"sandbox": {}\n}\n`;
    const added = planJson(file, entry, vs);
    expect(added.status).toBe("add");
    expect(added.text).toContain("// VS Code MCP");
    expect(added.text).toContain("// remote");
    const parsed = JSON.parse(blankJsonComments(added.text));
    expect(parsed.servers["vibe-atlas"]).toEqual(entry);
    expect(parsed.inputs).toEqual([{ type: "promptString", id: "key" }]);
    expect(parsed.mcpServers).toBeUndefined();
    expect(planJson(added.text, entry, vs).status).toBe("same");
    const stale = planJson(added.text, { ...entry, args: ["/old/index.js"] }, vs);
    expect(planJson(stale.text, entry, vs)).toEqual({ status: "update", text: added.text });
    expect(removeJson(added.text, vs).text).toBe(file);
    // A fresh file uses the key; an mcpServers entry of the same name is not VS Code's and stays.
    expect(JSON.parse(planJson(null, entry, vs).text)).toEqual({ servers: { "vibe-atlas": entry } });
    const both = `{"mcpServers": {"vibe-atlas": {"command": "x"}}}`;
    expect(JSON.parse(planJson(both, entry, vs).text)).toEqual({ mcpServers: { "vibe-atlas": { command: "x" } }, servers: { "vibe-atlas": entry } });
    expect(removeJson(both, vs).status).toBe("absent");
    expect(() => planJson(`{"servers": []}`, entry, vs)).toThrow(/"servers" is not an object/);
  });

  test("OpenCode's mcp key: JSONC with comments and trailing commas kept; a stale entry replaced; 2.x's own mcp.servers left alone", () => {
    const oc = { comments: true, trailingCommas: true, key: "mcp" };
    const entry = entryFor("opencode", posix);
    const file = `{\n  "$schema": "https://opencode.ai/config.json",\n  // my servers\n  "mcp": {\n    "github": {\n      "type": "remote",\n      "url": "https://api.githubcopilot.com/mcp/",\n    },\n  },\n  "model": "anthropic/claude-sonnet-5-5",\n}\n`;
    const added = planJson(file, entry, oc);
    expect(added.status).toBe("add");
    expect(added.text).toContain("// my servers");
    const parsed = JSON.parse(blankTrailingCommas(blankJsonComments(added.text)));
    expect(parsed.mcp["vibe-atlas"]).toEqual(entry);
    expect(parsed.mcp.github.url).toBe("https://api.githubcopilot.com/mcp/");
    expect(parsed.model).toBe("anthropic/claude-sonnet-5-5");
    expect(planJson(added.text, entry, oc).status).toBe("same");
    // Written without "enabled", or with an empty environment: the same server.
    expect(planJson(`{"mcp": {"vibe-atlas": {"type": "local", "command": ${JSON.stringify(entry.command)}, "environment": {}}}}`, entry, oc).status).toBe("same");
    // Switched off, another command, or a remote entry under the name: stale, replaced whole.
    const value = formatted(entry, "    ");
    expect(added.text).toContain(value);
    for (const stale of [{ ...entry, enabled: false }, { ...entry, command: ["/old/node", "/old/index.js"] }, { type: "remote", url: "https://x" }]) {
      const text = added.text.replace(value, formatted(stale, "    "));
      expect(planJson(text, entry, oc)).toEqual({ status: "update", text: added.text });
    }
    expect(removeJson(added.text, oc).text).toBe(file);
    // A fresh file, and a file whose mcp holds only 2.x's servers.
    expect(JSON.parse(planJson(null, entry, oc).text)).toEqual({ mcp: { "vibe-atlas": entry } });
    const native = `{\n  "mcp": {\n    "servers": {\n      "vibe-atlas": { "type": "local", "command": ["x"] },\n    },\n  },\n}\n`;
    const withLegacy = planJson(native, entry, oc);
    expect(JSON.parse(blankTrailingCommas(withLegacy.text)).mcp).toEqual({ servers: { "vibe-atlas": { type: "local", command: ["x"] } }, "vibe-atlas": entry });
    expect(openCodeServersEntry(native)).toBe(true);
    expect(openCodeServersEntry(withLegacy.text)).toBe(true);
    expect(openCodeServersEntry(added.text)).toBe(false);
    expect(removeJson(withLegacy.text, oc).text).toBe(native);
    // Trailing commas only where OpenCode allows them; a comma inside a string is not one.
    expect(() => planJson(`{"mcp": {"a": {},},}`, SERVER)).toThrow(ConfigError);
    expect(blankTrailingCommas(`{"a": ",}", "b": [1,],}`)).toBe(`{"a": ",}", "b": [1 ] }`);
    expect(() => planJson(`{"mcp": [],}`, entry, oc)).toThrow(/"mcp" is not an object/);
    expect(() => planJson(`{"mcp": {,}}`, entry, oc)).toThrow(/comments and trailing commas allowed/);
    expect(() => planJson(`{"a": [1,,],}`, entry, oc)).toThrow(ConfigError);
    // A block comment after the trailing comma that runs on to the next line: the entry goes before it.
    const block = `{\n  "mcp": {\n    "a": {"type": "remote", "url": "https://a"}, /* one\n    two */\n  },\n}\n`;
    const intoBlock = planJson(block, entry, oc);
    expect(intoBlock.text).toContain(`"url": "https://a"},\n    "vibe-atlas": {`);
    expect(intoBlock.text).toContain(`}, /* one\n    two */\n  },\n}\n`);
    expect(removeJson(intoBlock.text, oc).text).toBe(block);
  });

  test("a malformed file is refused, whatever the edit", () => {
    for (const bad of [`{"mcpServers": {`, `{"a": 1,}`, `[1, 2]`, `{"mcpServers": []}`, `{"mcpServers": {"vibe-atlas": {}, "vibe-atlas": {}}}`]) {
      expect(() => planJson(bad, SERVER)).toThrow(ConfigError);
      expect(() => removeJson(bad)).toThrow(ConfigError);
    }
  });
});

describe("setup --write: Codex's TOML", () => {
  const measuredBefore = `# my config\nmodel = "o3"   # keep\n\n[mcp_servers.other]\ncommand = "x"\nargs = []\n\n[mcp_servers.vibe-atlas]\ncommand = "old"\nargs = ["1"]\n[mcp_servers.vibe-atlas.env]\nA = "1"\n\n[profiles.p]\nmodel = "y"\n`;
  const measuredAdd = `# my config\nmodel = "o3"   # keep\n\n[mcp_servers.other]\ncommand = "x"\nargs = []\n\n[mcp_servers.vibe-atlas]\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n\n[profiles.p]\nmodel = "y"\n`;
  const measuredRemove = `# my config\nmodel = "o3"   # keep\n\n[mcp_servers.other]\ncommand = "x"\nargs = []\n\n[profiles.p]\nmodel = "y"\n`;
  const updated = { command: "node", args: ["/new/index.js", "--stdio"] };

  test("a fresh file: what codex mcp add writes", () => {
    expect(planToml(null, { command: "node", args: ["/a b/index.js", "--stdio", "--live"] })).toEqual({
      status: "add",
      text: `[mcp_servers.vibe-atlas]\ncommand = "node"\nargs = ["/a b/index.js", "--stdio", "--live"]\n`,
    });
  });

  test("a stale entry is replaced whole (its env subtable too), the same bytes codex mcp add left", () => {
    expect(planToml(measuredBefore, updated)).toEqual({ status: "update", text: measuredAdd });
    expect(planToml(measuredAdd, updated)).toEqual({ status: "same", text: measuredAdd });
  });

  test("remove: the same bytes codex mcp remove left", () => {
    expect(removeToml(measuredAdd)).toEqual({ status: "remove", text: measuredRemove });
    expect(removeToml(measuredBefore).text).toBe(measuredRemove);
    expect(removeToml(measuredRemove).status).toBe("absent");
  });

  test("an existing file with other servers: the table goes at the end after one blank line", () => {
    const edit = planToml(measuredRemove, updated);
    expect(edit.text).toBe(`${measuredRemove}\n[mcp_servers.vibe-atlas]\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n`);
    expect(removeToml(edit.text).text).toBe(measuredRemove);
    expect(planToml(`model = "o3"`, updated).text).toBe(`model = "o3"\n\n[mcp_servers.vibe-atlas]\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n`);
  });

  test("Windows paths and quotes are escaped as TOML basic strings, and read back", () => {
    const entry = { command: "cmd", args: ["/c", "C:\\Users\\Ana \"Li\"\\x.js"] };
    const text = planToml(null, entry).text;
    expect(text).toContain(`args = ["/c", "C:\\\\Users\\\\Ana \\"Li\\"\\\\x.js"]`);
    expect(planToml(text, entry).status).toBe("same");
    expect(planToml(text.replace(/\n/g, "\r\n"), entry).status).toBe("same");
    expect(tomlString(`'C:\\raw'`)).toBe("C:\\raw");
    expect(tomlString(`"\\u00e9"`)).toBe("é");
  });

  test("the scan accepts real TOML: multi-line strings and arrays, inline tables, dates, quoted keys", () => {
    const real = [
      `title = """`,
      `two "quoted" lines""""`,
      `paths = [`,
      `  "a", # one`,
      `  'b',`,
      `]`,
      `when = 1979-05-27 07:32:00Z`,
      `ratio = -1_000.5e3`,
      `point = { x = 1, y = "two" }`,
      `"quoted key".bare = true`,
      `[mcp_servers."other server"]`,
      `command = 'literal'`,
      `[[profiles.list]]`,
      `x = 0x1F`,
      `[[profiles.list]]`,
      `x = 2`,
    ].join("\n");
    expect(scanToml(real).filter((s) => s.kind !== "kv").map((s) => s.path)).toEqual([["mcp_servers", "other server"], ["profiles", "list"], ["profiles", "list"]]);
    expect(planToml(real, updated).text.startsWith(real)).toBe(true);
  });

  test("a malformed file is refused, and so is an entry written in a form a table edit cannot handle", () => {
    for (const bad of [
      `model = "o3`,
      `model "o3"`,
      `[mcp_servers.x\ncommand = "a"`,
      `args = ["a", "b"`,
      `x = nope`,
      `[a]\nk = 1\n[a]\nk = 2`,
      `k = 1\nk = 2`,
      `x = 1 y = 2`,
    ]) {
      expect(() => planToml(bad, updated)).toThrow(ConfigError);
      expect(() => removeToml(bad)).toThrow(ConfigError);
    }
    for (const odd of [`mcp_servers = { other = { command = "x" } }`, `[mcp_servers]\nvibe-atlas = { command = "x" }`, `mcp_servers.vibe-atlas.command = "x"`, `[mcp_servers.vibe-atlas.env]\nA = "1"`]) {
      expect(() => planToml(odd, updated)).toThrow(/by hand/);
    }
  });
});


describe("setup --write: Mistral Vibe's TOML", () => {
  const updated = { command: "node", args: ["/new/index.js", "--stdio"] };
  const withAtlas = `# my vibe config\nactive_model = "devstral-small"\n\n# a remote server\n[[mcp_servers]]\nname = "github"\ntransport = "stdio"\ncommand = "gh-mcp"\nargs = []\n\n# Atlas, keep this comment\n[[mcp_servers]]\nname = "vibe-atlas"\ntransport = "stdio"\ncommand = "old"   # was\nargs = ["1"]\ntool_timeout_sec = 120\ndisabled_tools = ["show_atlas"]\n`;
  // Only the values change: the trailing comment on `command` and the user's own keys stay as written.
  const edited = `# my vibe config\nactive_model = "devstral-small"\n\n# a remote server\n[[mcp_servers]]\nname = "github"\ntransport = "stdio"\ncommand = "gh-mcp"\nargs = []\n\n# Atlas, keep this comment\n[[mcp_servers]]\nname = "vibe-atlas"\ntransport = "stdio"\ncommand = "node"   # was\nargs = ["/new/index.js", "--stdio"]\ntool_timeout_sec = 120\ndisabled_tools = ["show_atlas"]\n`;

  test("a fresh file: the block vibe mcp add appends", () => {
    expect(planVibeToml(null, updated)).toEqual({
      status: "add",
      text: `[[mcp_servers]]\nname = "vibe-atlas"\ntransport = "stdio"\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n`,
    });
  });

  test("an update replaces only command and args: comments and the user's keys on the entry stay", () => {
    expect(planVibeToml(withAtlas, updated)).toEqual({ status: "update", text: edited });
    expect(planVibeToml(edited, updated)).toEqual({ status: "same", text: edited });
  });

  test("appended after the other servers, after one blank line; removed cleanly; absent when not there", () => {
    const base = `model = "x"\n\n[[mcp_servers]]\nname = "github"\ntransport = "stdio"\ncommand = "gh-mcp"\nargs = []\n`;
    const added = planVibeToml(base, updated);
    expect(added.status).toBe("add");
    expect(added.text).toBe(`${base}\n[[mcp_servers]]\nname = "vibe-atlas"\ntransport = "stdio"\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n`);
    expect(removeVibeToml(added.text)).toEqual({ status: "remove", text: base });
    // The comment line just above the block is not part of it and stays.
    expect(removeVibeToml(withAtlas).text).toBe(withAtlas.slice(0, withAtlas.indexOf('[[mcp_servers]]\nname = "vibe-atlas"')));
    expect(removeVibeToml(base).status).toBe("absent");
    expect(removeVibeToml(null)).toEqual({ status: "absent", text: "" });
  });

  test("a subtable of a user's server ([mcp_servers.env]) stays with it; Windows paths are escaped; CRLF kept", () => {
    const text = `[[mcp_servers]]\nname = "github"\ntransport = "stdio"\ncommand = "gh-mcp"\nargs = []\n[mcp_servers.env]\nA = "1"\n`;
    const added = planVibeToml(text, updated);
    expect(added.text.startsWith(text)).toBe(true);
    expect(removeVibeToml(added.text).text).toBe(text);
    const entry = { command: "cmd", args: ["/c", "C:\\Users\\Ana \"Li\"\\x.js"] };
    const written = planVibeToml(null, entry).text;
    expect(written).toContain(`args = ["/c", "C:\\\\Users\\\\Ana \\"Li\\"\\\\x.js"]`);
    expect(planVibeToml(written, entry).status).toBe("same");
    expect(planVibeToml(written.replace(/\n/g, "\r\n"), entry).status).toBe("same");
  });

  test("a file written in a form Vibe refuses is refused and left alone", () => {
    expect(() => planVibeToml(`[mcp_servers.vibe-atlas]\ncommand = "node"\n`, updated)).toThrow(/Vibe refuses/);
    expect(() => planVibeToml(`mcp_servers = [{ name = "vibe-atlas" }]\n`, updated)).toThrow(ConfigError);
    expect(() => planVibeToml(`[[mcp_servers]]\nname = "vibe-atlas"\ncommand = "node"\n[[mcp_servers]]\nname = "vibe-atlas"\ncommand = "x"\n`, updated)).toThrow(/entries named vibe-atlas/);
  });
});

describe("setup --write: DeepSeek Reasonix's TOML", () => {
  const updated = { command: "node", args: ["/new/index.js", "--stdio"] };
  const withAtlas = `# my reasonix config\n[ui]\ntheme = "auto"\n\n# a remote server\n[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n\n# Atlas, keep this comment\n[[plugins]]\nname = "vibe-atlas"\ncommand = "old"   # was\nargs = ["1"]\ntype = "stdio"\nauto_start = false\ntimeout_seconds = 120\n`;
  // Only the values change: the trailing comment on `command` and the user's own keys stay as written.
  const edited = `# my reasonix config\n[ui]\ntheme = "auto"\n\n# a remote server\n[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n\n# Atlas, keep this comment\n[[plugins]]\nname = "vibe-atlas"\ncommand = "node"   # was\nargs = ["/new/index.js", "--stdio"]\ntype = "stdio"\nauto_start = false\ntimeout_seconds = 120\n`;

  test("a fresh file: the [[plugins]] block reasonix mcp add writes (no type key: stdio is the default)", () => {
    expect(planReasonixToml(null, updated)).toEqual({
      status: "add",
      text: `[[plugins]]\nname = "vibe-atlas"\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n`,
    });
  });

  test("an update replaces only command and args: comments and the user's keys on the entry stay", () => {
    expect(planReasonixToml(withAtlas, updated)).toEqual({ status: "update", text: edited });
    expect(planReasonixToml(edited, updated)).toEqual({ status: "same", text: edited });
  });

  test("appended after the other servers, after one blank line; removed cleanly; absent when not there", () => {
    const base = `[ui]\ntheme = "auto"\n\n[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n`;
    const added = planReasonixToml(base, updated);
    expect(added.status).toBe("add");
    expect(added.text).toBe(`${base}\n[[plugins]]\nname = "vibe-atlas"\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n`);
    expect(removeReasonixToml(added.text)).toEqual({ status: "remove", text: base });
    expect(removeReasonixToml(withAtlas).text).toBe(withAtlas.slice(0, withAtlas.indexOf('[[plugins]]\nname = "vibe-atlas"')));
    expect(removeReasonixToml(base).status).toBe("absent");
    expect(removeReasonixToml(null)).toEqual({ status: "absent", text: "" });
  });

  test("a subtable of a user's server ([plugins.env]) stays with it; Windows paths are escaped; CRLF kept; a non-stdio entry is rewritten", () => {
    const text = `[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n[plugins.env]\nA = "1"\n`;
    const added = planReasonixToml(text, updated);
    expect(added.text.startsWith(text)).toBe(true);
    expect(removeReasonixToml(added.text).text).toBe(text);
    const entry = { command: "cmd", args: ["/c", "C:\\Users\\Ana \"Li\"\\x.js"] };
    const written = planReasonixToml(null, entry).text;
    expect(written).toContain(`args = ["/c", "C:\\\\Users\\\\Ana \\"Li\\"\\\\x.js"]`);
    expect(planReasonixToml(written, entry).status).toBe("same");
    expect(planReasonixToml(written.replace(/\n/g, "\r\n"), entry).status).toBe("same");
    // An entry that is an HTTP server named vibe-atlas is replaced by the stdio block.
    const http = `[[plugins]]\nname = "vibe-atlas"\ntype = "http"\nurl = "https://example.com/mcp"\n`;
    expect(planReasonixToml(http, updated)).toEqual({ status: "update", text: `[[plugins]]\nname = "vibe-atlas"\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n` });
  });

  test("a file written in a form Reasonix does not read is refused and left alone", () => {
    expect(() => planReasonixToml(`[plugins.vibe-atlas]\ncommand = "node"\n`, updated)).toThrow(/does not read/);
    expect(() => planReasonixToml(`plugins = [{ name = "vibe-atlas" }]\n`, updated)).toThrow(ConfigError);
    expect(() => planReasonixToml(`[[plugins]]\nname = "vibe-atlas"\ncommand = "node"\n[[plugins]]\nname = "vibe-atlas"\ncommand = "x"\n`, updated)).toThrow(/entries named vibe-atlas/);
    expect(() => planReasonixToml(`[storage]\nstate = "x"\n[broken\n`, updated)).toThrow(/not valid TOML/);
  });

  test("edges: an empty file, a config with no plugins, the entry already present, a block missing args or command, other names", () => {
    expect(planReasonixToml("", updated)).toEqual({ status: "add", text: `[[plugins]]\nname = "vibe-atlas"\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n` });
    const noPlugins = `[ui]\ntheme = "auto"\n`;
    const added = planReasonixToml(noPlugins, updated);
    expect(added.status).toBe("add");
    expect(added.text).toBe(`${noPlugins}\n[[plugins]]\nname = "vibe-atlas"\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n`);
    expect(removeReasonixToml(added.text).text).toBe(noPlugins);
    // Already present and the same (the form `reasonix mcp add` writes): nothing to change.
    expect(planReasonixToml(added.text, updated).status).toBe("same");
    // Present but missing args (or command): the whole block is rewritten in place; the comment above stays.
    const noArgs = `# atlas\n[[plugins]]\nname = "vibe-atlas"\ncommand = "old"\n\n[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n`;
    expect(planReasonixToml(noArgs, updated)).toEqual({
      status: "update",
      text: `# atlas\n[[plugins]]\nname = "vibe-atlas"\ncommand = "node"\nargs = ["/new/index.js", "--stdio"]\n\n[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n`,
    });
    // Keys in the user's order, a literal name, multi-line args and trailing comments: only the two values change.
    const odd = `[[plugins]]\nname = 'vibe-atlas' # ours\nargs = [\n  "/old.js",\n  "--stdio",\n]\ncommand = "old" # keep\nauto_start = false\n`;
    expect(planReasonixToml(odd, updated)).toEqual({
      status: "update",
      text: `[[plugins]]\nname = 'vibe-atlas' # ours\nargs = ["/new/index.js", "--stdio"]\ncommand = "node" # keep\nauto_start = false\n`,
    });
    // Another server whose name merely starts the same is not ours.
    const other = `[[plugins]]\nname = "vibe-atlas-extra"\ncommand = "x"\nargs = []\n`;
    expect(planReasonixToml(other, updated).text.startsWith(other)).toBe(true);
    expect(removeReasonixToml(other)).toEqual({ status: "absent", text: other });
  });

  test("removing our block between two other servers leaves both, their comments and one blank line", () => {
    const text = `[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n\n# Atlas\n[[plugins]]\nname = "vibe-atlas"\ncommand = "node"\nargs = ["/x.js", "--stdio"]\n\n# linear\n[[plugins]]\nname = "linear"\nurl = "https://mcp.linear.app/mcp"\n`;
    const removed = removeReasonixToml(text);
    expect(removed.status).toBe("remove");
    expect(removed.text).toBe(`[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n\n# Atlas\n\n# linear\n[[plugins]]\nname = "linear"\nurl = "https://mcp.linear.app/mcp"\n`);
  });
});

describe("setup --write reasonix: edge cases in a temporary HOME", () => {
  let home = "";
  let project = "";
  let output = "";
  beforeEach(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-reasonix-home-")));
    project = path.join(home, "work", "shop");
    fs.mkdirSync(project, { recursive: true });
    output = "";
  });
  afterEach(() => removeTempDir(home));
  const noClaude: ClaudeCli = { find: () => null, run: () => ({ status: 1, stdout: "", stderr: "not expected" }) };
  const input = (): SetupInput => ({ ...posix, platform: process.platform, project });
  const run = (action: "write" | "remove", env: Record<string, string | undefined> = {}) =>
    runSetupWrite({ action, agent: "reasonix", yes: true, global: false, input: input(), home, env, confirm: null, out: (text) => (output += text), claude: noClaude, now: () => new Date(2026, 11, 21, 2, 3, 4) });

  test("a home that does not exist yet is created; --remove with no file says so and changes nothing", async () => {
    const file = path.join(process.platform === "win32" ? path.join(home, "AppData", "Roaming", "reasonix") : path.join(home, ".reasonix"), "config.toml");
    expect(fs.existsSync(path.dirname(file))).toBe(false);
    expect(await run("write")).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe(`[[plugins]]\nname = "vibe-atlas"\ncommand = "node"\nargs = ["${posix.script}", "--stdio", "--live"]\n`);
    expect(await run("remove")).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe("");
    output = "";
    expect(await run("remove")).toBe(0);
    expect(output).toContain("nothing to remove");
  });

  test("malformed TOML is refused for --write and --remove, the file is left exactly as it was", async () => {
    const file = path.join(process.platform === "win32" ? path.join(home, "AppData", "Roaming", "reasonix") : path.join(home, ".reasonix"), "config.toml");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const bad = `[ui]\ntheme = "auto"\n[storage\nstate = "x"\n`;
    fs.writeFileSync(file, bad);
    expect(await run("write")).toBe(1);
    expect(fs.readFileSync(file, "utf8")).toBe(bad);
    expect(output).toContain("not valid TOML");
    expect(output).toContain("Nothing changed.");
    output = "";
    expect(await run("remove")).toBe(1);
    expect(fs.readFileSync(file, "utf8")).toBe(bad);
    expect(output).toContain("not valid TOML");
  });

  test("a relative REASONIX_HOME resolves against the project folder; an absent one under REASONIX_HOME is created", async () => {
    expect(await run("write", { REASONIX_HOME: "rx-rel" })).toBe(0);
    expect(fs.existsSync(path.join(project, "rx-rel", "config.toml"))).toBe(true);
    expect(fs.existsSync(path.join(home, ".reasonix", "config.toml"))).toBe(false);
    const nested = path.join(home, "deep", "nested", "rx");
    expect(await run("write", { REASONIX_HOME: nested })).toBe(0);
    expect(fs.readFileSync(path.join(nested, "config.toml"), "utf8")).toMatch(/^\[\[plugins\]\]\nname = "vibe-atlas"\n/);
    output = "";
    expect(await run("remove", { REASONIX_HOME: path.join(home, "nothing") })).toBe(0);
    expect(output).toContain("does not exist: nothing to remove");
  });
});

describe("setup --write: Continue's block file", () => {
  const entry = { command: "/n/node", args: ["/a/index.js", "--stdio", "--live"], env: { PATH: "/n" } };
  test("the YAML: Continue's block shape, strings double-quoted, the user's connectionTimeout kept", () => {
    expect(continueYaml(entry)).toBe(
      'name: Vibe Atlas\nversion: 0.0.1\nschema: v1\nmcpServers:\n  - name: vibe-atlas\n    type: stdio\n    command: "/n/node"\n    args:\n      - "/a/index.js"\n      - "--stdio"\n      - "--live"\n    env:\n      PATH: "/n"\n',
    );
    expect(continueYaml({ command: "C:\\Program Files\\nodejs\\node.exe", args: [] }, "\r\n", "30")).toContain('    connectionTimeout: 30\r\n    type: stdio\r\n    command: "C:\\\\Program Files\\\\nodejs\\\\node.exe"\r\n');
  });

  test("plan: add, same, update (line endings kept), refused when it is another file's; remove only ours", () => {
    expect(planYaml(null, entry)).toEqual({ status: "add", text: continueYaml(entry) });
    expect(planYaml("  \n", entry).status).toBe("add");
    expect(planYaml(continueYaml(entry), entry).status).toBe("same");
    const crlf = continueYaml({ ...entry, command: "/old/node" }, "\r\n");
    expect(planYaml(crlf, entry)).toEqual({ status: "update", text: continueYaml(entry, "\r\n") });
    expect(() => planYaml("name: Other\nmcpServers:\n  - name: vibe-atlas\n", entry)).toThrow(ConfigError);
    expect(() => planYaml("name: Vibe Atlas\nversion: 1\n", entry)).toThrow(ConfigError);
    expect(removeYaml(continueYaml(entry))).toEqual({ status: "remove", text: "" });
    expect(removeYaml(null).status).toBe("absent");
    expect(removeYaml("name: Other\nmcpServers:\n  - name: vibe-atlas\n").status).toBe("absent");
  });
});

describe("setup --write: the diff", () => {
  test("one hunk with three lines of context; a new file is from /dev/null", () => {
    const before = "a\nb\nc\nd\ne\nf\ng\n";
    const after = "a\nb\nc\nd\nNEW\ne\nf\ng\n";
    expect(unifiedDiff(before, after, "cfg")).toBe("--- cfg\n+++ cfg\n@@ -2,6 +2,7 @@\n b\n c\n d\n+NEW\n e\n f\n g\n");
    expect(unifiedDiff(null, "x\ny\n", "new.json")).toBe("--- /dev/null\n+++ new.json\n@@ -0,0 +1,2 @@\n+x\n+y\n");
    expect(unifiedDiff("a\nb\n", "a\n", "f")).toBe("--- f\n+++ f\n@@ -1,2 +1,1 @@\n a\n-b\n");
  });
});

describe("setup --write: in a temporary HOME", () => {
  let home = "";
  let project = "";
  let output = "";
  beforeEach(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-write-home-")));
    project = path.join(home, "work", "shop");
    fs.mkdirSync(project, { recursive: true });
    output = "";
  });
  afterEach(() => removeTempDir(home));

  const noClaude: ClaudeCli = { find: () => null, run: () => ({ status: 1, stdout: "", stderr: "not expected" }) };
  const input = (): SetupInput => ({ ...posix, platform: process.platform, project });
  // Claude Desktop's folder moves with %APPDATA% (Windows) and $XDG_CONFIG_HOME (Linux): both point
  // inside the temporary HOME too.
  const desktopEnv = () => ({ APPDATA: path.join(home, "appdata-roaming"), XDG_CONFIG_HOME: path.join(home, "xdg-config") });
  const run = (agent: WriteAgent, extra: Partial<SetupWriteRun> = {}) =>
    runSetupWrite({
      action: "write",
      agent,
      yes: true,
      global: false,
      input: input(),
      home,
      env: desktopEnv(),
      confirm: null,
      out: (text) => (output += text),
      claude: noClaude,
      now: () => new Date(2026, 11, 21, 2, 3, 4),
      ...extra,
    });
  const backups = (file: string) => fs.readdirSync(path.dirname(file)).filter((f) => f.startsWith(`${path.basename(file)}.vibe-atlas-`));

  // Goose (YAML edited in place, a file that must exist) has its own tests: setup-write-goose.test.ts.
  const files: Record<Exclude<WriteAgent, "goose">, () => string> = {
    "claude-code": () => path.join(home, ".claude.json"),
    codex: () => path.join(home, ".codex", "config.toml"),
    "open-interpreter": () => path.join(home, ".openinterpreter", "config.toml"),
    cursor: () => path.join(project, ".cursor", "mcp.json"),
    gemini: () => path.join(home, ".gemini", "settings.json"),
    qwen: () => path.join(home, ".qwen", "settings.json"),
    kimi: () => path.join(home, ".kimi", "mcp.json"),
    crush: () => path.join(desktopEnv().XDG_CONFIG_HOME, "crush", "crush.json"),
    openhands: () => path.join(home, ".openhands", "mcp.json"),
    deepcode: () => path.join(home, ".deepcode", "settings.json"),
    codewhale: () => path.join(home, ".codewhale", "mcp.json"),
    omp: () => path.join(home, ".omp", "agent", "mcp.json"),
    forge: () => path.join(home, ".forge", ".mcp.json"),
    pi: () => path.join(home, ".pi", "agent", "mcp.json"),
    janus: () => path.join(home, ".janus", "agent", "mcp.json"),
    freehand: () => path.join(home, ".freehand", "config.json"),
    vibe: () => path.join(home, ".vibe", "config.toml"),
    reasonix: () => path.join(process.platform === "win32" ? path.join(desktopEnv().APPDATA, "reasonix") : path.join(home, ".reasonix"), "config.toml"),
    "amazon-q": () => path.join(home, ".aws", "amazonq", "mcp.json"),
    codebuff: () => path.join(home, ".agents", "mcp.json"),
    jcode: () => path.join(home, ".jcode", "mcp.json"),
    qoder: () => path.join(home, ".qoder", "settings.json"),
    qodercn: () => path.join(home, ".qoder-cn", "settings.json"),
    droid: () => path.join(home, ".factory", "mcp.json"),
    devin: () => path.join(process.platform === "win32" ? desktopEnv().APPDATA : desktopEnv().XDG_CONFIG_HOME, "devin", "mcp_config.json"),
    opencode: () => path.join(project, "opencode.json"),
    mimocode: () => path.join(project, "mimocode.json"),
    copilot: () => path.join(home, ".copilot", "mcp-config.json"),
    cline: () => path.join(home, ".cline", "data", "settings", "cline_mcp_settings.json"),
    roo: () => path.join(project, ".roo", "mcp.json"),
    kilo: () => path.join(project, "kilo.json"),
    zed: () => path.join(project, ".zed", "settings.json"),
    continue: () => path.join(project, ".continue", "mcpServers", "vibe-atlas.yaml"),
    "claude-desktop": () =>
      path.join(
        process.platform === "darwin" ? path.join(home, "Library", "Application Support") : process.platform === "win32" ? desktopEnv().APPDATA : desktopEnv().XDG_CONFIG_HOME,
        "Claude",
        "claude_desktop_config.json",
      ),
    vscode: () => path.join(project, ".vscode", "mcp.json"),
  };
  const existing: Record<Exclude<WriteAgent, "goose">, string> = {
    "claude-code": `{\n  "numStartups": 3,\n  "mcpServers": {\n    "github": {\n      "type": "stdio",\n      "command": "gh-mcp",\n      "args": []\n    }\n  }\n}`,
    codex: `model = "o3"\n\n[mcp_servers.github]\ncommand = "gh-mcp"\nargs = []\n`,
    "open-interpreter": `model = "gpt-5.1-codex"\n\n[mcp_servers.github]\ncommand = "gh-mcp"\nargs = []\n`,
    cursor: `{\n  "mcpServers": {\n    "github": { "command": "gh-mcp", "args": [] }\n  }\n}\n`,
    gemini: `{\n  // user settings\n  "theme": "GitHub",\n  "mcpServers": {\n    "github": { "command": "gh-mcp" }\n  }\n}\n`,
    qwen: `{\n  // Qwen Code user settings\n  "\$version": 3,\n  "general": { "vimMode": false },\n  "mcpServers": {\n    "github": { "command": "gh-mcp", "trust": false }\n  }\n}\n`,
    // As `kimi mcp add` writes it: json.dumps(indent=2), plain JSON.
    kimi: `{\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": {\n        "GITHUB_TOKEN": "x"\n      }\n    },\n    "context7": {\n      "url": "https://mcp.context7.com/mcp",\n      "transport": "http",\n      "headers": {\n        "CONTEXT7_API_KEY": "YOUR-API-KEY"\n      }\n    }\n  }\n}`,
    // As Crush's docs show it (plain JSON), with keys of the user's on an entry.
    crush: `{\n  "$schema": "https://charm.land/crush.json",\n  "options": { "debug": false },\n  "mcp": {\n    "github": {\n      "type": "stdio",\n      "command": "gh-mcp",\n      "args": [],\n      "env": { "GITHUB_TOKEN": "$(cat ~/.gh-token)" },\n      "disabled_tools": ["delete_repo"]\n    },\n    "context7": {\n      "type": "http",\n      "url": "https://mcp.context7.com/mcp"\n    }\n  }\n}\n`,
    // As OpenHands CLI's `openhands mcp add` writes it (fastmcp MCPConfig, json.dumps(indent=2)), with its own `enabled` on an entry.
    openhands: `{\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "transport": "stdio",\n      "enabled": true,\n      "env": {\n        "GITHUB_TOKEN": "x"\n      }\n    },\n    "context7": {\n      "url": "https://mcp.context7.com/mcp",\n      "transport": "http"\n    }\n  }\n}`,
    // Deep Code CLI's settings.json: the env block and other settings beside mcpServers, plain JSON.
    deepcode: `{\n  "env": {\n    "MODEL": "deepseek-v4-pro",\n    "BASE_URL": "https://api.deepseek.com",\n    "API_KEY": "sk-x"\n  },\n  "thinkingEnabled": true,\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": {\n        "GITHUB_TOKEN": "x"\n      }\n    },\n    "context7": {\n      "url": "https://mcp.context7.com/mcp"\n    }\n  }\n}`,
    // As pi's mcp.json is written: plain JSON, other servers (one with a $schema, one HTTP) as they were.
    pi: `{\n  "$schema": "https://pi.dev/schemas/mcp.schema.json",\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": { "GITHUB_TOKEN": "x" },\n      "exposure": "direct"\n    },\n    "docs": {\n      "url": "https://example.com/mcp",\n      "headers": { "Authorization": "Bearer x" }\n    }\n  }\n}\n`,
    janus: `{\n  "$schema": "https://pi.dev/schemas/mcp.schema.json",\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": { "GITHUB_TOKEN": "x" },\n      "exposure": "direct"\n    },\n    "docs": {\n      "url": "https://example.com/mcp",\n      "headers": { "Authorization": "Bearer x" }\n    }\n  }\n}\n`,
    // As `q mcp add` writes it (serde_json::to_string_pretty, plain JSON), env, timeout and disabled on every entry.
    "amazon-q": `{\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": {},\n      "timeout": 120000,\n      "disabled": false\n    },\n    "context7": {\n      "type": "http",\n      "url": "https://mcp.context7.com/mcp"\n    }\n  }\n}`,
    // As another MCP client (Claude Code style) leaves the user's shared ~/.agents/mcp.json: plain JSON, no comments.
    codebuff: `{\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": { "GITHUB_TOKEN": "x" }\n    },\n    "context7": {\n      "type": "http",\n      "url": "https://mcp.context7.com/mcp"\n    }\n  }\n}\n`,
    // jcode: `servers` (serde field name; `mcpServers` is read as an alias), the user's own switches on an entry (mcp/protocol.rs).
    jcode: `{\n  "servers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "shared": false,\n      "env": { "GITHUB_TOKEN": "x" },\n      "timeout_secs": 60\n    },\n    "context7": {\n      "type": "http",\n      "url": "https://mcp.context7.com/mcp"\n    }\n  }\n}\n`,
    // Qoder CLI's user settings.json: JSON with comments and trailing commas (its parser allows both), other keys and
    // the user's own trust/timeout on an entry.
    qoder: `{\n  // Qoder CLI user settings\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "timeout": 60,\n      "trust": true,\n    },\n  },\n  "model": { "name": "qoder-pro" },\n}\n`,
    // Qoder CLI CN's user settings.json: the same JSONC (comments and trailing commas), other keys and the user's trust/timeout.
    qodercn: `{\n  // Qoder CLI CN user settings\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "timeout": 60,\n      "trust": true,\n    },\n  },\n  "model": { "name": "qoder-pro" },\n}\n`,
    // Factory Droid CLI reads mcp.json with jsonc-parser: comments, trailing commas and the user's own keys on an entry stay.
    droid: `{\n  // Factory Droid user MCP servers\n  "mcpServers": {\n    "github": {\n      "type": "stdio",\n      "command": "gh-mcp",\n      "args": [],\n      "disabledTools": ["delete_repo"],\n    },\n    "linear": {\n      "type": "http",\n      "url": "https://mcp.linear.app/mcp",\n      "disabled": false,\n    },\n  },\n  "extra": { "note": "kept" },\n}\n`,
    // Devin CLI's mcp_config.json is plain JSON: other keys and the other servers stay, the user's disabled/disabledTools/env on an entry too.
    devin: `{\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": { "GITHUB_TOKEN": "x" },\n      "disabledTools": ["delete_repo"]\n    },\n    "linear": {\n      "url": "https://mcp.linear.app/mcp",\n      "transport": "http",\n      "disabled": false\n    }\n  },\n  "extra": { "note": "kept" }\n}\n`,
    // Codewhale: `servers` with the user's own switches on an entry (crates/mcp/src/config.rs).
    codewhale: `{\n  "timeouts": { "connect_timeout": 30 },\n  "servers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "disabled": false,\n      "enabled_tools": ["list_issues"],\n      "env": { "GITHUB_TOKEN": "x" }\n    },\n    "context7": {\n      "url": "https://mcp.context7.com/mcp"\n    }\n  }\n}\n`,
    // Forge reads it with serde_json (plain JSON, mcpServers only), stdio entries { command, args, env?, timeout?, disable? }.
    forge: `{\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": { "GITHUB_TOKEN": "x" },\n      "timeout": 60,\n      "disable": false\n    },\n    "remote": { "url": "https://example.com/mcp" }\n  }\n}\n`,
    // oh-my-pi's file, plain JSON, with its own $schema and keys of the user's on entries.
    omp: `{\n  "$schema": "https://raw.githubusercontent.com/can1357/oh-my-pi/main/packages/coding-agent/src/config/mcp-schema.json",\n  "mcpServers": {\n    "github": {\n      "type": "stdio",\n      "command": "gh-mcp",\n      "args": [],\n      "enabled": true,\n      "timeout": 60\n    },\n    "context7": {\n      "type": "http",\n      "url": "https://mcp.context7.com/mcp"\n    }\n  },\n  "disabledServers": ["old"]\n}\n`,
    // As FreeHand's config.json holds it: json.dumps(indent=1) by default, with its own `persistent` on an entry.
    freehand: `{\n "provider": "openai-responses",\n "model": "gpt-6.1-sol",\n "mcp_servers": {\n  "github": {\n   "command": "gh-mcp",\n   "args": [],\n   "env": {\n    "GITHUB_TOKEN": "x"\n   },\n   "persistent": true\n  }\n }\n}\n`,
    // A user config.toml as Vibe's docs and `vibe mcp add` (tomlkit) write it: comments, other sections, one [[mcp_servers]].
    vibe: `# my vibe config\nactive_model = "devstral-small"\n\n[session_logging]\nsave_dir = "~/vibe-logs" # keep\n\n# a remote server\n[[mcp_servers]]\nname = "github"\ntransport = "stdio"\ncommand = "gh-mcp"\nargs = []\n\n[[mcp_servers]]\nname = "linear"\ntransport = "http"\nurl = "https://mcp.linear.app/mcp"\n`,
    // As the user's Reasonix config.toml is: TOML with comments and another [[plugins]] server (no vibe-atlas yet).
    reasonix: `# my reasonix config\n[ui]\ntheme = "auto" # keep\n\n# a remote server\n[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n`,
    opencode: `{\n  "$schema": "https://opencode.ai/config.json",\n  // project settings\n  "mcp": {\n    "github": {\n      "type": "local",\n      "command": ["gh-mcp"],\n      "environment": { "GITHUB_TOKEN": "{env:GITHUB_TOKEN}" },\n    },\n  },\n}\n`,
    // As MiMo Code's configs are written (JSONC, comments and trailing commas): its own schema and keys.
    mimocode: `{\n  "$schema": "https://mimo.xiaomi.com/mimocode/config.json",\n  // project settings\n  "mcp": {\n    "github": {\n      "type": "local",\n      "command": ["gh-mcp"],\n      "environment": { "GITHUB_TOKEN": "{env:GITHUB_TOKEN}" },\n    },\n  },\n  "model": "xiaomi/mimo-v2.5",\n}\n`,
    copilot: `{\n  // personal servers\n  "mcpServers": {\n    "github": {\n      "type": "local",\n      "command": "gh-mcp",\n      "args": ["--all"],\n      "env": {},\n      "tools": ["*"]\n    },\n    "context7": {\n      "type": "http",\n      "url": "https://mcp.context7.com/mcp",\n      "headers": { "CONTEXT7_API_KEY": "YOUR-API-KEY" },\n      "tools": ["*"]\n    }\n  },\n  "trusted_folders": ["/x"]\n}\n`,
    cline: `{\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": { "GITHUB_TOKEN": "x" },\n      "disabled": false,\n      "autoApprove": ["list_issues"],\n      "timeout": 60\n    },\n    "remote": {\n      "url": "https://example.com/mcp",\n      "type": "streamableHttp",\n      "disabled": true,\n      "autoApprove": []\n    }\n  }\n}`,
    roo: `{\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": { "GITHUB_TOKEN": "x" },\n      "alwaysAllow": ["list_issues"],\n      "disabled": false,\n      "timeout": 60\n    },\n    "remote": {\n      "type": "streamable-http",\n      "url": "https://example.com/mcp",\n      "headers": {},\n      "disabled": true\n    }\n  }\n}`,
    kilo: `{\n  "$schema": "https://app.kilo.ai/config.json",\n  // project settings\n  "mcp": {\n    "github": {\n      "type": "local",\n      "command": ["gh-mcp"],\n      "environment": { "GITHUB_TOKEN": "{env:GITHUB_TOKEN}" },\n    },\n  },\n  "model": "kilo/auto",\n}\n`,
    zed: `// Zed settings\n//\n// For information on how to configure Zed, see the Zed\n// documentation: https://zed.dev/docs/configuring-zed\n{\n  "theme": "One Dark",\n  "context_servers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": { "GITHUB_TOKEN": "x" },\n    },\n    "remote": {\n      "url": "https://example.com/mcp",\n      "headers": { "Authorization": "Bearer x" }\n    }\n  },\n  "agent": { "default_model": { "provider": "anthropic", "model": "claude-sonnet-4" } }\n}\n`,
    continue: "name: Vibe Atlas\nversion: 0.0.1\nschema: v1\nmcpServers:\n  - name: vibe-atlas\n    connectionTimeout: 90\n    command: node\n    args:\n      - /old/index.js\n",
    "claude-desktop": `{\n  "globalShortcut": "Alt+Space",\n  "mcpServers": {\n    "github": {\n      "command": "gh-mcp",\n      "args": [],\n      "env": { "GITHUB_TOKEN": "x" }\n    }\n  },\n  "preferences": { "menuBarEnabled": false }\n}\n`,
    vscode: `{\n\t// workspace servers\n\t"inputs": [\n\t\t{ "type": "promptString", "id": "gh-token", "password": true }\n\t],\n\t"servers": {\n\t\t/* the GitHub one */\n\t\t"github": {\n\t\t\t"type": "stdio",\n\t\t\t"command": "gh-mcp",\n\t\t\t"env": { "TOKEN": "\${input:gh-token}" }\n\t\t}\n\t}\n}\n`,
  };

  // Continue writes a block file of its own (YAML): its tests are further down.
  for (const agent of WRITE_AGENTS.filter((a): a is Exclude<WriteAgent, "goose" | "continue"> => a !== "continue" && a !== "goose")) {
    test(`${agent}: fresh file, re-run, update, remove`, async () => {
      const file = files[agent]();
      expect(await run(agent)).toBe(0);
      expect(output).toContain(`--- /dev/null\n+++ ${file}`);
      expect(output).toContain(`+${agent === "codex" || agent === "open-interpreter" ? "[mcp_servers.vibe-atlas]" : agent === "vibe" ? "[[mcp_servers]]" : agent === "reasonix" ? "[[plugins]]" : `    "vibe-atlas": {`}`);
      const written = fs.readFileSync(file, "utf8");
      expect(backups(file)).toEqual([]);
      // Re-run: nothing to change, nothing written, no backup.
      output = "";
      expect(await run(agent)).toBe(0);
      expect(output).toContain("nothing to change");
      expect(fs.readFileSync(file, "utf8")).toBe(written);
      expect(backups(file)).toEqual([]);
      // The clone moved: the entry is updated, the original backed up.
      output = "";
      expect(await run(agent, { input: { ...input(), script: "/home/ana/moved/backend/dist/index.js" } })).toBe(0);
      expect(fs.readFileSync(file, "utf8")).toContain("/home/ana/moved/backend/dist/index.js");
      expect(backups(file)).toEqual([`${path.basename(file)}.vibe-atlas-20261221-020304.bak`]);
      expect(fs.readFileSync(path.join(path.dirname(file), backups(file)[0]!), "utf8")).toBe(written);
      output = "";
      expect(await run(agent, { action: "remove" })).toBe(0);
      expect(output).toContain("Removed Vibe Atlas");
      expect(fs.readFileSync(file, "utf8")).not.toContain("vibe-atlas");
      output = "";
      expect(await run(agent, { action: "remove" })).toBe(0);
      expect(output).toContain("nothing to remove");
    });

    test(`${agent}: an existing file with other servers keeps them byte for byte; remove gives it back`, async () => {
      const file = files[agent]();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, existing[agent], { mode: 0o600 });
      expect(await run(agent)).toBe(0);
      const after = fs.readFileSync(file, "utf8");
      expect(after).toContain("gh-mcp");
      if (agent === "gemini") expect(after).toContain("// user settings");
      if (agent === "qwen") {
        expect(after).toContain("// Qwen Code user settings");
        const parsed = JSON.parse(blankJsonComments(after));
        expect(parsed.general).toEqual({ vimMode: false });
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", trust: false });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "kimi") {
        // Kimi CLI reads it with json.loads: still plain JSON, the other servers as they were.
        const parsed = JSON.parse(after);
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], env: { GITHUB_TOKEN: "x" } });
        expect(parsed.mcpServers.context7).toEqual({ url: "https://mcp.context7.com/mcp", transport: "http", headers: { CONTEXT7_API_KEY: "YOUR-API-KEY" } });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "vibe") {
        // Plain TOML text: the comments and the other keys stay; the other servers untouched; vibe-atlas appended as a block.
        for (const kept of ["# my vibe config", 'active_model = "devstral-small"', 'save_dir = "~/vibe-logs" # keep', "# a remote server"]) expect(after).toContain(kept);
        expect(after).toContain(`[[mcp_servers]]\nname = "vibe-atlas"\ntransport = "stdio"\ncommand = "node"\nargs = [${SERVER.args.map((a) => JSON.stringify(a)).join(", ")}]\n`);
        expect(after).toContain(`name = "github"\ntransport = "stdio"\ncommand = "gh-mcp"\nargs = []`);
        expect(after).toContain(`name = "linear"\ntransport = "http"\nurl = "https://mcp.linear.app/mcp"`);
      }
      if (agent === "reasonix") {
        // Plain TOML text: the comments and the other keys stay; the other server untouched; vibe-atlas appended as a block.
        for (const kept of ["# my reasonix config", '[ui]', 'theme = "auto" # keep', "# a remote server"]) expect(after).toContain(kept);
        expect(after).toContain(`[[plugins]]\nname = "vibe-atlas"\ncommand = "node"\nargs = [${SERVER.args.map((a) => JSON.stringify(a)).join(", ")}]\n`);
        expect(after).toContain(`name = "github"\ncommand = "gh-mcp"\nargs = []`);
      }
      if (agent === "crush") {
        // Crush checks the file with json.Valid: still plain JSON, the other servers and options as they were.
        const parsed = JSON.parse(after);
        expect(parsed.options).toEqual({ debug: false });
        expect(parsed.mcp.github).toEqual({ type: "stdio", command: "gh-mcp", args: [], env: { GITHUB_TOKEN: "$(cat ~/.gh-token)" }, disabled_tools: ["delete_repo"] });
        expect(parsed.mcp.context7).toEqual({ type: "http", url: "https://mcp.context7.com/mcp" });
        expect(parsed.mcp["vibe-atlas"]).toEqual({ type: "stdio", ...SERVER });
      }
      if (agent === "deepcode") {
        // Deep Code CLI reads it with JSON.parse: still plain JSON; its env block, flags and other servers as they were.
        const parsed = JSON.parse(after);
        expect(parsed.env).toEqual({ MODEL: "deepseek-v4-pro", BASE_URL: "https://api.deepseek.com", API_KEY: "sk-x" });
        expect(parsed.thinkingEnabled).toBe(true);
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], env: { GITHUB_TOKEN: "x" } });
        expect(parsed.mcpServers.context7).toEqual({ url: "https://mcp.context7.com/mcp" });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "openhands") {
        // OpenHands CLI reads it with fastmcp's MCPConfig: still plain JSON, the other servers as they were.
        const parsed = JSON.parse(after);
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], transport: "stdio", enabled: true, env: { GITHUB_TOKEN: "x" } });
        expect(parsed.mcpServers.context7).toEqual({ url: "https://mcp.context7.com/mcp", transport: "http" });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "pi") {
        // pi reads it with JSON.parse: still plain JSON, the other servers as they were.
        const parsed = JSON.parse(after);
        expect(parsed.$schema).toBe("https://pi.dev/schemas/mcp.schema.json");
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], env: { GITHUB_TOKEN: "x" }, exposure: "direct" });
        expect(parsed.mcpServers.docs).toEqual({ url: "https://example.com/mcp", headers: { Authorization: "Bearer x" } });
      }
      if (agent === "amazon-q") {
        // Amazon Q reads plain JSON (serde_json): the other servers and their keys stay; the new entry is { command, args }.
        const parsed = JSON.parse(after);
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], env: {}, timeout: 120000, disabled: false });
      }
      if (agent === "codebuff") {
        // Codebuff reads ~/.agents/mcp.json with JSON.parse and its strict schema: plain JSON, the other servers as they were.
        const parsed = JSON.parse(after);
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], env: { GITHUB_TOKEN: "x" } });
        expect(parsed.mcpServers.context7).toEqual({ type: "http", url: "https://mcp.context7.com/mcp" });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "codewhale") {
        // Codewhale reads it with serde_json: still plain JSON, the other servers and timeouts as they were.
        const parsed = JSON.parse(after);
        expect(parsed.timeouts).toEqual({ connect_timeout: 30 });
        expect(parsed.servers.github).toEqual({ command: "gh-mcp", args: [], disabled: false, enabled_tools: ["list_issues"], env: { GITHUB_TOKEN: "x" } });
        expect(parsed.servers.context7).toEqual({ url: "https://mcp.context7.com/mcp" });
        expect(parsed.servers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "jcode") {
        // jcode reads it with serde_json: still plain JSON; its `servers` key and the user's keys on the entry stay.
        const parsed = JSON.parse(after);
        expect(parsed.servers.github).toEqual({ command: "gh-mcp", args: [], shared: false, env: { GITHUB_TOKEN: "x" }, timeout_secs: 60 });
        expect(parsed.servers.context7).toEqual({ type: "http", url: "https://mcp.context7.com/mcp" });
        expect(parsed.servers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "qoder") {
        // Qoder CLI parses settings.json as JSONC: the comments, trailing commas, other keys and the user's trust/timeout stay.
        for (const kept of ["// Qoder CLI user settings", `"trust": true,`, `"timeout": 60,`, `"model": { "name": "qoder-pro" },`]) expect(after).toContain(kept);
        const parsed = JSON.parse(blankTrailingCommas(blankJsonComments(after)));
        expect(parsed.model).toEqual({ name: "qoder-pro" });
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], timeout: 60, trust: true });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "qodercn") {
        // Qoder CLI CN parses settings.json as JSONC: the comments, trailing commas, other keys and the user's trust/timeout stay.
        for (const kept of ["// Qoder CLI CN user settings", `"trust": true,`, `"timeout": 60,`, `"model": { "name": "qoder-pro" },`]) expect(after).toContain(kept);
        const parsed = JSON.parse(blankTrailingCommas(blankJsonComments(after)));
        expect(parsed.model).toEqual({ name: "qoder-pro" });
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], timeout: 60, trust: true });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "devin") {
        // Devin CLI's mcp_config.json is plain JSON: the other keys and servers as they were; the new entry carries transport "stdio".
        const parsed = JSON.parse(after);
        expect(parsed.extra).toEqual({ note: "kept" });
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], env: { GITHUB_TOKEN: "x" }, disabledTools: ["delete_repo"] });
        expect(parsed.mcpServers.linear).toEqual({ url: "https://mcp.linear.app/mcp", transport: "http", disabled: false });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual({ ...SERVER, transport: "stdio" });
      }
      if (agent === "droid") {
        // Factory Droid CLI parses mcp.json as JSONC: the comments, trailing commas, other keys and the user's disabledTools/disabled stay.
        for (const kept of ["// Factory Droid user MCP servers", `"disabledTools": ["delete_repo"],`, `"disabled": false,`, `"extra": { "note": "kept" },`]) expect(after).toContain(kept);
        const parsed = JSON.parse(blankTrailingCommas(blankJsonComments(after)));
        expect(parsed.extra).toEqual({ note: "kept" });
        expect(parsed.mcpServers.github).toEqual({ type: "stdio", command: "gh-mcp", args: [], disabledTools: ["delete_repo"] });
        expect(parsed.mcpServers.linear).toEqual({ type: "http", url: "https://mcp.linear.app/mcp", disabled: false });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "omp") {
        // oh-my-pi reads plain JSON: the other servers, its $schema and disabledServers as they were.
        const parsed = JSON.parse(after);
        expect(parsed.$schema).toBe("https://raw.githubusercontent.com/can1357/oh-my-pi/main/packages/coding-agent/src/config/mcp-schema.json");
        expect(parsed.disabledServers).toEqual(["old"]);
        expect(parsed.mcpServers.github).toEqual({ type: "stdio", command: "gh-mcp", args: [], enabled: true, timeout: 60 });
        expect(parsed.mcpServers.context7).toEqual({ type: "http", url: "https://mcp.context7.com/mcp" });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual({ type: "stdio", ...SERVER });
      }
      if (agent === "forge") {
        // Forge reads it with serde_json: still plain JSON, the other servers as they were.
        const parsed = JSON.parse(after);
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], env: { GITHUB_TOKEN: "x" }, timeout: 60, disable: false });
        expect(parsed.mcpServers.remote).toEqual({ url: "https://example.com/mcp" });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "freehand") {
        // FreeHand reads config.json with json.loads: plain JSON, its own keys and servers as they were.
        const parsed = JSON.parse(after);
        expect(parsed.provider).toBe("openai-responses");
        expect(parsed.mcp_servers.github).toEqual({ command: "gh-mcp", args: [], env: { GITHUB_TOKEN: "x" }, persistent: true });
        expect(parsed.mcp_servers["vibe-atlas"]).toEqual(SERVER);
      }
      if (agent === "opencode") {
        expect(after).toContain("// project settings");
        const parsed = JSON.parse(blankTrailingCommas(blankJsonComments(after)));
        expect(parsed.mcp.github.environment).toEqual({ GITHUB_TOKEN: "{env:GITHUB_TOKEN}" });
        expect(parsed.mcp["vibe-atlas"]).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live", "--root", project], enabled: true });
      }
      if (agent === "mimocode") {
        for (const kept of ["// project settings", `"$schema": "https://mimo.xiaomi.com/mimocode/config.json"`, `"model": "xiaomi/mimo-v2.5",`]) expect(after).toContain(kept);
        const parsed = JSON.parse(blankTrailingCommas(blankJsonComments(after)));
        expect(parsed.mcp.github.environment).toEqual({ GITHUB_TOKEN: "{env:GITHUB_TOKEN}" });
        expect(parsed.mcp["vibe-atlas"]).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live", "--root", project], enabled: true });
      }
      if (agent === "vscode") {
        for (const kept of ["// workspace servers", "/* the GitHub one */", "${input:gh-token}"]) expect(after).toContain(kept);
        expect(JSON.parse(blankJsonComments(after)).servers["vibe-atlas"]).toEqual({ type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] });
      }
      if (agent === "copilot") {
        expect(after).toContain("// personal servers");
        const parsed = JSON.parse(blankJsonComments(after));
        expect(parsed.trusted_folders).toEqual(["/x"]);
        expect(parsed.mcpServers.context7.headers).toEqual({ CONTEXT7_API_KEY: "YOUR-API-KEY" });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual({ type: "local", ...SERVER, tools: ["*"] });
      }
      if (agent === "cline") {
        const parsed = JSON.parse(after);
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], env: { GITHUB_TOKEN: "x" }, disabled: false, autoApprove: ["list_issues"], timeout: 60 });
        expect(parsed.mcpServers.remote).toEqual({ url: "https://example.com/mcp", type: "streamableHttp", disabled: true, autoApprove: [] });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual({ type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] });
      }
      if (agent === "roo") {
        const parsed = JSON.parse(after);
        expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp", args: [], env: { GITHUB_TOKEN: "x" }, alwaysAllow: ["list_issues"], disabled: false, timeout: 60 });
        expect(parsed.mcpServers.remote).toEqual({ type: "streamable-http", url: "https://example.com/mcp", headers: {}, disabled: true });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual({ type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] });
      }
      if (agent === "kilo") {
        for (const kept of ["// project settings", `"$schema": "https://app.kilo.ai/config.json"`, `"model": "kilo/auto",`]) expect(after).toContain(kept);
        const parsed = JSON.parse(blankTrailingCommas(blankJsonComments(after)));
        expect(parsed.mcp.github.environment).toEqual({ GITHUB_TOKEN: "{env:GITHUB_TOKEN}" });
        expect(parsed.mcp["vibe-atlas"]).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live", "--root", project], enabled: true });
      }
      if (agent === "zed") {
        // Zed's settings are JSONC: the header comments, the trailing comma and the rest stay.
        for (const kept of ["// Zed settings", "// documentation: https://zed.dev/docs/configuring-zed", `"env": { "GITHUB_TOKEN": "x" },\n    },`, `"theme": "One Dark"`]) expect(after).toContain(kept);
        const parsed = JSON.parse(blankTrailingCommas(blankJsonComments(after)));
        expect(parsed.context_servers.github.env).toEqual({ GITHUB_TOKEN: "x" });
        expect(parsed.context_servers.remote).toEqual({ url: "https://example.com/mcp", headers: { Authorization: "Bearer x" } });
        expect(parsed.context_servers["vibe-atlas"]).toEqual({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] });
      }
      if (agent === "claude-desktop") {
        const parsed = JSON.parse(after);
        expect(parsed.preferences).toEqual({ menuBarEnabled: false });
        expect(parsed.mcpServers.github.env).toEqual({ GITHUB_TOKEN: "x" });
        expect(parsed.mcpServers["vibe-atlas"]).toEqual({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] });
      }
      const [copy] = backups(file);
      expect(fs.readFileSync(path.join(path.dirname(file), copy!), "utf8")).toBe(existing[agent]);
      if (process.platform !== "win32") {
        expect(fs.statSync(file).mode & 0o777).toBe(0o600);
        expect(fs.statSync(path.join(path.dirname(file), copy!)).mode & 0o777).toBe(0o600);
      }
      expect(await run(agent, { action: "remove", now: () => new Date(2026, 11, 21, 3, 0, 0) })).toBe(0);
      expect(fs.readFileSync(file, "utf8")).toBe(existing[agent]);
    });

    test(`${agent}: a malformed file is refused and left alone`, async () => {
      const file = files[agent]();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const broken = agent === "codex" || agent === "open-interpreter" ? `[mcp_servers.github\ncommand = "gh"` : agent === "vibe" ? `[[mcp_servers]]\nname = "github"\ncommand = "gh` : agent === "reasonix" ? `[[plugins]]\nname = "github"\ncommand = "gh` : `{"${agent === "vscode" ? "servers" : agent === "opencode" || agent === "mimocode" || agent === "kilo" || agent === "crush" ? "mcp" : agent === "zed" ? "context_servers" : "mcpServers"}": {"github": {"command": "gh"}`;
      fs.writeFileSync(file, broken);
      expect(await run(agent)).toBe(1);
      expect(output).toContain(agent === "codex" || agent === "open-interpreter" || agent === "vibe" || agent === "reasonix" ? "not valid TOML" : "not valid JSON");
      expect(output).toContain("Nothing changed");
      expect(fs.readFileSync(file, "utf8")).toBe(broken);
      expect(backups(file)).toEqual([]);
      expect(await run(agent, { action: "remove" })).toBe(1);
      expect(fs.readFileSync(file, "utf8")).toBe(broken);
    });
  }

  test("without --yes: no terminal means nothing is written; the answer decides in a terminal", async () => {
    const file = files.codex();
    expect(await run("codex", { yes: false })).toBe(1);
    expect(output).toContain("+[mcp_servers.vibe-atlas]");
    expect(output).toContain("--yes");
    expect(fs.existsSync(file)).toBe(false);
    const asked: string[] = [];
    expect(await run("codex", { yes: false, confirm: async (q) => (asked.push(q), false) })).toBe(0);
    expect(asked).toEqual([`Write this change to ${file}? [y/N] `]);
    expect(fs.existsSync(file)).toBe(false);
    expect(await run("codex", { yes: false, confirm: async () => true })).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toContain("[mcp_servers.vibe-atlas]");
  });

  for (const agent of ["claude-desktop", "vscode", "copilot", "cline"] as const) {
    test(`${agent}: without --yes and without a terminal nothing is written; a "no" keeps the file; a "yes" writes it`, async () => {
      const file = files[agent]();
      expect(await run(agent, { yes: false })).toBe(1);
      expect(output).toContain(`+++ ${file}`);
      expect(output).toContain("Nothing written");
      expect(fs.existsSync(file)).toBe(false);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, existing[agent]);
      const asked: string[] = [];
      expect(await run(agent, { yes: false, confirm: async (q) => (asked.push(q), false) })).toBe(0);
      expect(asked).toEqual([`Write this change to ${file}? [y/N] `]);
      expect(fs.readFileSync(file, "utf8")).toBe(existing[agent]);
      expect(backups(file)).toEqual([]);
      expect(await run(agent, { yes: false, confirm: async () => true })).toBe(0);
      expect(fs.readFileSync(file, "utf8")).toContain(agent === "copilot" ? `"tools"` : `"--root"`);
      expect(backups(file)).toHaveLength(1);
      // --remove without a terminal: shown, not done.
      output = "";
      expect(await run(agent, { action: "remove", yes: false })).toBe(1);
      expect(output).toContain(`-${agent === "vscode" ? "\t\t" : "    "}"vibe-atlas": {`);
      expect(fs.readFileSync(file, "utf8")).toContain("vibe-atlas");
    });
  }

  test("Claude Desktop: the restart is asked for after writing and removing; comments are refused, as its config is plain JSON", async () => {
    expect(await run("claude-desktop")).toBe(0);
    expect(output).toContain("Quit Claude Desktop completely and open it again");
    expect(output).toContain(`the map of ${project} should appear in the chat`);
    output = "";
    expect(await run("claude-desktop", { action: "remove" })).toBe(0);
    expect(output).toContain("Quit Claude Desktop completely and open it again");
    const file = files["claude-desktop"]();
    const commented = `{\n  // mine\n  "mcpServers": {}\n}\n`;
    fs.writeFileSync(file, commented);
    output = "";
    expect(await run("claude-desktop")).toBe(1);
    expect(output).toContain("not valid JSON");
    expect(fs.readFileSync(file, "utf8")).toBe(commented);
  });

  // A Linux path from a Windows HOME means nothing: the Linux half runs where paths are POSIX.
  test.skipIf(process.platform === "win32")("Claude Desktop: Linux (beta) names $XDG_CONFIG_HOME's folder and says it is a beta; other platforms are refused", async () => {
    const linux = { ...input(), platform: "linux" as const };
    expect(await run("claude-desktop", { input: linux })).toBe(0);
    const file = path.join(desktopEnv().XDG_CONFIG_HOME, "Claude", "claude_desktop_config.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"].args.at(-1)).toBe(project);
    expect(output).toContain("Claude Desktop for Linux is a beta");
    output = "";
    const before = fs.readdirSync(home).sort();
    expect(await run("claude-desktop", { input: { ...input(), platform: "freebsd" } })).toBe(1);
    expect(output).toContain("Claude Desktop runs on macOS, Windows and Linux (beta), not on freebsd. Nothing changed.");
    expect(fs.readdirSync(home).sort()).toEqual(before);
  });

  test("VS Code --global: no documented file, so the code --add-mcp line is printed and nothing is written", async () => {
    expect(await run("vscode", { global: true })).toBe(0);
    const line = output.split("\n").find((l) => l.trim().startsWith("code --add-mcp"))!.trim();
    const json = line.slice("code --add-mcp ".length);
    const unquoted = process.platform === "win32" ? JSON.parse(json) : json.replace(/^'|'$/g, "").replace(/'\\''/g, "'");
    expect(JSON.parse(unquoted)).toEqual({ name: "vibe-atlas", type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live"] });
    expect(output).toContain("Nothing changed");
    expect(fs.existsSync(path.join(project, ".vscode"))).toBe(false);
    expect(fs.readdirSync(home).sort()).toEqual(["work"]);
    output = "";
    expect(await run("vscode", { global: true, action: "remove" })).toBe(0);
    expect(output).toContain("MCP: Open User Configuration");
    expect(fs.readdirSync(home).sort()).toEqual(["work"]);
  });

  test("VS Code: the reply says how the map draws and that .vscode/mcp.json is the older format", async () => {
    expect(await run("vscode")).toBe(0);
    expect(output).toContain("chat.mcp.apps.enabled");
    expect(output).toContain("Restricted Mode");
    expect(output).toContain("February 2027");
  });

  test("Copilot CLI: ~/.copilot/mcp-config.json or $COPILOT_HOME's; a new file is private (0600); the reply says the map does not draw in the terminal and that recap works", async () => {
    expect(await run("copilot")).toBe(0);
    const file = files.copilot();
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ mcpServers: { "vibe-atlas": { type: "local", ...SERVER, tools: ["*"] } } });
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(output).toContain("Start copilot in your project");
    expect(output).toContain("the map view does not draw there");
    expect(output).toContain("the tools still answer in text");
    expect(output).toContain("vibe-atlas recap --agent copilot");
    // The same entry written the other way (type stdio, no tools: Copilot's defaults) is the same entry.
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { "vibe-atlas": { type: "stdio", ...SERVER } } }));
    output = "";
    expect(await run("copilot")).toBe(0);
    expect(output).toContain("nothing to change");
    // Other tools, or another command, mean a stale entry: replaced, with a backup.
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { "vibe-atlas": { type: "local", ...SERVER, tools: ["show_atlas"] } } }));
    output = "";
    expect(await run("copilot")).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"].tools).toEqual(["*"]);
    expect(backups(file)).toHaveLength(1);
    // $COPILOT_HOME moves it.
    const other = path.join(home, "cp-home");
    expect(await run("copilot", { env: { ...desktopEnv(), COPILOT_HOME: other } })).toBe(0);
    expect(fs.existsSync(path.join(other, "mcp-config.json"))).toBe(true);
    // An existing file keeps its permissions.
    if (process.platform !== "win32") {
      fs.chmodSync(file, 0o640);
      expect(await run("copilot", { action: "remove" })).toBe(0);
      expect(fs.statSync(file).mode & 0o777).toBe(0o640);
    }
  });

  test("Cline: the shared 4.x file by default; the reply says the map does not draw, that the entry maps this project, how to reach Cline 3.x's file, and that recap works", async () => {
    expect(await run("cline")).toBe(0);
    const file = files.cline();
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ mcpServers: { "vibe-atlas": { type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] } } });
    expect(output).toContain(`+++ ${file}`);
    expect(output).toContain("the settings file Cline 4.x reads");
    expect(output).toContain("--editor code");
    expect(output).toContain(`The entry maps ${project}`);
    expect(output).toContain("does not draw MCP Apps views");
    expect(output).toContain("the tools answer in text");
    expect(output).toContain("vibe-atlas recap --agent cline");
    expect(output).toContain("4.x's own session store is not read yet");
  });

  test("Cline: without --editor an existing 3.x file is the one written (and the reply says how to reach 4.x's); --editor decides; the shared file wins when both exist", async () => {
    const env = desktopEnv();
    const legacy = (editor: "code" | "cursor") => configFile("cline", input(), { home, env, editor });
    fs.mkdirSync(path.dirname(legacy("code")), { recursive: true });
    fs.writeFileSync(legacy("code"), `{\n  "mcpServers": {}\n}\n`);
    expect(await run("cline")).toBe(0);
    expect(JSON.parse(fs.readFileSync(legacy("code"), "utf8")).mcpServers["vibe-atlas"].type).toBe("stdio");
    expect(fs.existsSync(files.cline())).toBe(false);
    expect(output).toContain("Cline 3.x's file in VS Code's storage");
    expect(output).toContain("--editor shared");
    // --remove finds the entry where it is.
    output = "";
    expect(await run("cline", { action: "remove" })).toBe(0);
    expect(fs.readFileSync(legacy("code"), "utf8")).toBe(`{\n  "mcpServers": {}\n}\n`);
    expect(fs.existsSync(files.cline())).toBe(false);
    // --editor cursor makes Cursor's file, though VS Code's exists.
    output = "";
    expect(await run("cline", { editor: "cursor" })).toBe(0);
    expect(fs.existsSync(legacy("cursor"))).toBe(true);
    expect(output).toContain("Cursor's storage");
    // --editor shared, and the shared file once it exists, win over the 3.x files.
    output = "";
    expect(await run("cline", { editor: "shared" })).toBe(0);
    expect(fs.existsSync(files.cline())).toBe(true);
    fs.writeFileSync(legacy("code"), `{\n  "mcpServers": {}\n}\n`);
    expect(await run("cline", { input: { ...input(), script: "/home/ana/moved/index.js" } })).toBe(0);
    expect(fs.readFileSync(files.cline(), "utf8")).toContain("/home/ana/moved/index.js");
    expect(fs.readFileSync(legacy("code"), "utf8")).toBe(`{\n  "mcpServers": {}\n}\n`);
    // --remove with no --editor takes it out of the first file that has it, and names the others.
    output = "";
    expect(await run("cline", { action: "remove" })).toBe(0);
    expect(output).toContain(`${legacy("cursor")} has a vibe-atlas entry too: run this again with --editor cursor`);
    expect(fs.readFileSync(files.cline(), "utf8")).not.toContain("vibe-atlas");
  });

  test("Cline: disabled, autoApprove, timeout and metadata are the user's: not a difference, and kept when the entry is updated; the CLI's nested form is the same entry", async () => {
    const file = files.cline();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const base = { type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] };
    const mine = { disabled: true, autoApprove: ["show_atlas"], timeout: 120, metadata: { note: "x" } };
    const text = `${JSON.stringify({ mcpServers: { "vibe-atlas": { ...base, ...mine } } }, null, 2)}\n`;
    fs.writeFileSync(file, text);
    expect(await run("cline")).toBe(0);
    expect(output).toContain("nothing to change");
    expect(fs.readFileSync(file, "utf8")).toBe(text);
    // Cline 4's CLI writes { transport: {...}, disabled }: the same server.
    const nested = `${JSON.stringify({ mcpServers: { "vibe-atlas": { transport: { type: "stdio", command: base.command, args: base.args }, disabled: false } } }, null, 2)}\n`;
    fs.writeFileSync(file, nested);
    output = "";
    expect(await run("cline")).toBe(0);
    expect(output).toContain("nothing to change");
    expect(fs.readFileSync(file, "utf8")).toBe(nested);
    // The clone moved: the command changes, the user's keys stay.
    fs.writeFileSync(file, text);
    output = "";
    expect(await run("cline", { input: { ...input(), script: "/home/ana/moved/index.js" } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"]).toEqual({ ...base, args: ["/home/ana/moved/index.js", "--stdio", "--live", "--root", project], ...mine });
    expect(backups(file)).toHaveLength(1);
    // An entry another command started (or one with a key that is not Cline's own) is stale.
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { "vibe-atlas": { ...base, cwd: "/elsewhere" } } }));
    output = "";
    expect(await run("cline")).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"]).toEqual(base);
  });

  test("Roo Code: the project's .roo/mcp.json by default; the reply says the map does not draw, that the entry maps this project, that the file wins over the global one, and that recap works", async () => {
    expect(await run("roo")).toBe(0);
    const file = files.roo();
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ mcpServers: { "vibe-atlas": { type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] } } });
    expect(output).toContain(`--- /dev/null\n+++ ${file}`);
    expect(output).toContain("Edit Project MCP");
    expect(output).toContain("wins over the global file");
    expect(output).toContain("does not draw MCP Apps views");
    expect(output).toContain("alwaysAllow");
    expect(output).toContain("vibe-atlas recap --agent roo");
    // No global file was made.
    expect(fs.existsSync(configFile("roo", input(), { home, env: desktopEnv(), global: true }))).toBe(false);
  });

  test("Roo Code --global: mcp_settings.json in VS Code's storage (no --root: Roo starts the server in the workspace folder); the first editor that has one; --editor decides; other copies are named", async () => {
    const env = desktopEnv();
    const roo = (editor?: "code" | "insiders" | "cursor") => configFile("roo", input(), { home, env, global: true, editor });
    // No file anywhere: VS Code's, said so.
    expect(await run("roo", { global: true })).toBe(0);
    expect(output).toContain("No Roo Code settings file was found");
    expect(output).toContain("global settings file in VS Code's storage");
    expect(roo("code")).toContain(path.join("globalStorage", "rooveterinaryinc.roo-cline", "settings", "mcp_settings.json"));
    expect(JSON.parse(fs.readFileSync(roo("code"), "utf8"))).toEqual({ mcpServers: { "vibe-atlas": { type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live"] } } });
    expect(fs.existsSync(files.roo())).toBe(false);
    // Cursor has a file too; Roo's own existing file is the one written, and the other is named.
    fs.rmSync(roo("code"));
    fs.mkdirSync(path.dirname(roo("cursor")), { recursive: true });
    fs.writeFileSync(roo("cursor"), `{\n  "mcpServers": {}\n}\n`);
    fs.mkdirSync(path.dirname(roo("insiders")), { recursive: true });
    fs.writeFileSync(roo("insiders"), `{\n  "mcpServers": {}\n}\n`);
    output = "";
    expect(await run("roo", { global: true })).toBe(0);
    expect(output).not.toContain("No Roo Code settings file");
    expect(JSON.parse(fs.readFileSync(roo("insiders"), "utf8")).mcpServers["vibe-atlas"].type).toBe("stdio");
    expect(fs.existsSync(roo("code"))).toBe(false);
    expect(output).toContain("VS Code Insiders's storage");
    expect(output).toContain(`${roo("cursor")} exists too: run this again with --editor cursor`);
    expect(output).toContain("roo-cline.customStoragePath");
    // --editor decides, whatever exists.
    output = "";
    expect(await run("roo", { global: true, editor: "cursor" })).toBe(0);
    expect(JSON.parse(fs.readFileSync(roo("cursor"), "utf8")).mcpServers["vibe-atlas"].args).toEqual([posix.script, "--stdio", "--live"]);
    // --remove finds the entry where it is, and names the other copy.
    output = "";
    expect(await run("roo", { global: true, action: "remove" })).toBe(0);
    expect(fs.readFileSync(roo("insiders"), "utf8")).not.toContain("vibe-atlas");
    expect(output).toContain(`${roo("cursor")} has a vibe-atlas entry too: run this again with --editor cursor`);
    expect(await run("roo", { global: true, action: "remove" })).toBe(0);
    expect(fs.readFileSync(roo("cursor"), "utf8")).toBe(`{\n  "mcpServers": {}\n}\n`);
    // --editor shared is Cline's, not Roo's.
    output = "";
    expect(await run("roo", { global: true, editor: "shared" })).toBe(1);
    expect(output).toContain("Cline's own file");
  });

  test("Roo Code: disabled, alwaysAllow, timeout, watchPaths and disabledTools are the user's: not a difference, and kept when the entry is updated; cwd and a url entry are stale", async () => {
    const file = files.roo();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const base = { type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] };
    const mine = { disabled: false, alwaysAllow: ["show_atlas"], timeout: 120, watchPaths: ["/x"], disabledTools: ["mark"] };
    const text = `${JSON.stringify({ mcpServers: { "vibe-atlas": { ...base, ...mine } } }, null, 2)}\n`;
    fs.writeFileSync(file, text);
    expect(await run("roo")).toBe(0);
    expect(output).toContain("nothing to change");
    expect(fs.readFileSync(file, "utf8")).toBe(text);
    // Roo reads a missing type as stdio when there is a command.
    const untyped = `${JSON.stringify({ mcpServers: { "vibe-atlas": { command: base.command, args: base.args, ...mine } } }, null, 2)}\n`;
    fs.writeFileSync(file, untyped);
    output = "";
    expect(await run("roo")).toBe(0);
    expect(output).toContain("nothing to change");
    // The clone moved: the command changes, the user's keys stay.
    fs.writeFileSync(file, text);
    output = "";
    expect(await run("roo", { input: { ...input(), script: "/home/ana/moved/index.js" } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"]).toEqual({ ...base, args: ["/home/ana/moved/index.js", "--stdio", "--live", "--root", project], ...mine });
    expect(backups(file)).toHaveLength(1);
    // A cwd (the global entry relies on Roo's default) or another transport is not ours.
    for (const stale of [{ ...base, cwd: "/elsewhere" }, { type: "streamable-http", url: "https://example.com/mcp" }]) {
      fs.writeFileSync(file, JSON.stringify({ mcpServers: { "vibe-atlas": stale } }));
      output = "";
      expect(await run("roo")).toBe(0);
      expect(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"]).toEqual(base);
    }
  });

  test("Roo Code reads strict JSON: comments are refused and the file is left alone; so is a path Roo would expand (${env:...}, ${workspaceFolder}); --editor needs --global", async () => {
    const file = files.roo();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const commented = `{\n  // mine\n  "mcpServers": {}\n}\n`;
    fs.writeFileSync(file, commented);
    expect(await run("roo")).toBe(1);
    expect(output).toContain("not valid JSON");
    expect(fs.readFileSync(file, "utf8")).toBe(commented);
    fs.rmSync(file);
    for (const script of ["/opt/${env:HOME}/vibe/index.js", "/opt/${workspaceFolder}/vibe/index.js"]) {
      output = "";
      expect(await run("roo", { input: { ...input(), script } })).toBe(1);
      expect(output).toContain("Roo Code reads ${env:NAME} and ${workspaceFolder}");
      expect(output).toContain("Nothing changed");
      expect(fs.existsSync(file)).toBe(false);
    }
    // A plain $ is not Roo's syntax.
    output = "";
    expect(await run("roo", { input: { ...input(), script: "/opt/$HOME/vibe/index.js" } })).toBe(0);
  });

  test("Roo Code: an existing .roo/mcp.json with a server of the same name from another tool is replaced; a file with no mcpServers gets the key", async () => {
    const file = files.roo();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `{\n  "other": 1\n}\n`);
    expect(await run("roo")).toBe(0);
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(parsed.other).toBe(1);
    expect(parsed.mcpServers["vibe-atlas"].type).toBe("stdio");
    expect(await run("roo", { action: "remove" })).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ other: 1, mcpServers: {} });
  });

  test("Kilo Code: the project's kilo.json, or the file it already has; the reply says the map does not draw, how to check, and that recap works", async () => {
    expect(await run("kilo")).toBe(0);
    expect(JSON.parse(fs.readFileSync(files.kilo(), "utf8"))).toEqual({ mcp: { "vibe-atlas": { type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live", "--root", project], enabled: true } } });
    expect(output).toContain("kilo mcp list");
    expect(output).toContain("does not draw MCP Apps views");
    expect(output).toContain("vibe-atlas recap --agent kilo");
    // An existing .kilo/kilo.jsonc is the file kilo mcp add would use: comments and trailing commas stay.
    fs.rmSync(files.kilo());
    const jsonc = path.join(project, ".kilo", "kilo.jsonc");
    fs.mkdirSync(path.dirname(jsonc), { recursive: true });
    const text = `{\n  // mine\n  "mcp": {\n    "github": { "type": "local", "command": ["gh-mcp"], },\n  },\n}\n`;
    fs.writeFileSync(jsonc, text);
    output = "";
    expect(await run("kilo")).toBe(0);
    expect(output).toContain(`+++ ${jsonc}`);
    expect(fs.existsSync(files.kilo())).toBe(false);
    const after = fs.readFileSync(jsonc, "utf8");
    expect(after).toContain("// mine");
    expect(JSON.parse(blankTrailingCommas(blankJsonComments(after))).mcp["vibe-atlas"].enabled).toBe(true);
    // --remove finds the file that has the entry, even when kilo mcp add would pick another one first.
    fs.writeFileSync(path.join(project, "kilo.jsonc"), `{}\n`);
    output = "";
    expect(await run("kilo", { action: "remove" })).toBe(0);
    expect(fs.readFileSync(jsonc, "utf8")).toBe(text);
    expect(fs.readFileSync(path.join(project, "kilo.jsonc"), "utf8")).toBe(`{}\n`);
  });

  test("Kilo Code --global: kilo.json in ~/.config/kilo, $XDG_CONFIG_HOME/kilo or $KILO_CONFIG_DIR, without --root; a user-set timeout is kept, a disabled entry is switched on", async () => {
    const dir = path.join(home, ".config", "kilo");
    expect(await run("kilo", { global: true, env: { ...desktopEnv(), XDG_CONFIG_HOME: undefined } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "kilo.json"), "utf8")).mcp["vibe-atlas"]).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live"], enabled: true });
    expect(fs.existsSync(files.kilo())).toBe(false);
    const other = path.join(home, "kilo-profile");
    output = "";
    expect(await run("kilo", { global: true, env: { ...desktopEnv(), KILO_CONFIG_DIR: other } })).toBe(0);
    expect(fs.existsSync(path.join(other, "kilo.json"))).toBe(true);
    const xdg = path.join(home, "xdg-kilo");
    expect(await run("kilo", { global: true, env: { ...desktopEnv(), XDG_CONFIG_HOME: xdg } })).toBe(0);
    expect(fs.existsSync(path.join(xdg, "kilo", "kilo.json"))).toBe(true);
    // timeout is the user's; enabled: false is not (it is switched on).
    const file = files.kilo();
    const base = { type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live", "--root", project] };
    fs.writeFileSync(file, JSON.stringify({ mcp: { "vibe-atlas": { ...base, enabled: true, timeout: 20000 } } }));
    output = "";
    expect(await run("kilo")).toBe(0);
    expect(output).toContain("nothing to change");
    fs.writeFileSync(file, JSON.stringify({ mcp: { "vibe-atlas": { ...base, enabled: false, timeout: 20000 } } }));
    output = "";
    expect(await run("kilo")).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).mcp["vibe-atlas"]).toEqual({ ...base, enabled: true, timeout: 20000 });
  });

  test("Kilo Code substitutes {env:NAME} and {file:path} in its config: a path with either is refused", async () => {
    for (const script of ["/opt/{env:HOME}/vibe/index.js", "/opt/{file:x}/vibe/index.js"]) {
      output = "";
      expect(await run("kilo", { input: { ...input(), script } })).toBe(1);
      expect(output).toContain("Kilo Code reads {env:NAME} and {file:path}");
      expect(fs.existsSync(files.kilo())).toBe(false);
    }
  });

  test("Zed: the project's .zed/settings.json, the reply says to trust the worktree, that the map does not draw, how to check, and that recap works", async () => {
    expect(await run("zed")).toBe(0);
    const file = files.zed();
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ context_servers: { "vibe-atlas": { command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] } } });
    expect(output).toContain("trusted");
    expect(output).toContain("MCP Servers");
    expect(output).toContain("does not draw MCP Apps views");
    expect(output).toContain("vibe-atlas recap --agent zed");
    // Nothing else was written: no user settings, no other project file.
    expect(fs.readdirSync(path.join(project, ".zed"))).toEqual(["settings.json"]);
    expect(fs.existsSync(path.join(home, ".config", "zed"))).toBe(false);
  });

  test("Zed --global: settings.json in ~/.config/zed (macOS, Linux), $XDG_CONFIG_HOME/zed on Linux or %APPDATA%\\Zed, without --root", async () => {
    const dir = process.platform === "win32" ? path.join(desktopEnv().APPDATA, "Zed") : process.platform === "darwin" ? path.join(home, ".config", "zed") : path.join(desktopEnv().XDG_CONFIG_HOME, "zed");
    expect(await run("zed", { global: true })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8")).context_servers["vibe-atlas"]).toEqual({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live"] });
    expect(fs.existsSync(files.zed())).toBe(false);
    expect(output).toContain("applies to every project");
    output = "";
    expect(await run("zed", { global: true, action: "remove" })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8"))).toEqual({ context_servers: {} });
  });

  test("Zed: an entry in the older shapes is replaced; the user's enabled and timeout stay; a Zed-written entry is the same one", async () => {
    const file = files.zed();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const flat = { command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] };
    // Nested command with `source` (before Zed's own migration), as Zed 0.2xx wrote it.
    fs.writeFileSync(file, `{\n  // mine\n  "context_servers": {\n    "vibe-atlas": { "source": "custom", "command": { "path": "node", "args": ["/old/index.js"] } }\n  }\n}\n`);
    expect(await run("zed")).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toContain("// mine");
    expect(JSON.parse(blankJsonComments(fs.readFileSync(file, "utf8"))).context_servers["vibe-atlas"]).toEqual(flat);
    // Switched off in Zed's MCP Servers screen, with a timeout: kept; and the same entry is "nothing to change".
    fs.writeFileSync(file, JSON.stringify({ context_servers: { "vibe-atlas": { ...flat, enabled: false, timeout: 120 } } }));
    output = "";
    expect(await run("zed")).toBe(0);
    expect(output).toContain("nothing to change");
    fs.writeFileSync(file, JSON.stringify({ context_servers: { "vibe-atlas": { enabled: false, timeout: 120, command: "node", args: ["/old/index.js"] } } }));
    output = "";
    expect(await run("zed")).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).context_servers["vibe-atlas"]).toEqual({ ...flat, enabled: false, timeout: 120 });
  });

  test("Zed: a file with no context_servers gets one, the rest untouched; the keys of other tools are not Zed's", async () => {
    const file = files.zed();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const text = `{\n  // theme\n  "theme": "One Light",\n  "mcpServers": { "not": "zed's" }\n}\n`;
    fs.writeFileSync(file, text);
    expect(await run("zed")).toBe(0);
    const after = fs.readFileSync(file, "utf8");
    expect(after).toContain("// theme");
    expect(JSON.parse(blankJsonComments(after))).toMatchObject({ theme: "One Light", mcpServers: { not: "zed's" }, context_servers: { "vibe-atlas": { command: posix.nodeAbsolute } } });
  });

  // Continue (continue.dev): a block file of Vibe Atlas's own, .continue/mcpServers/vibe-atlas.yaml in the project or in
  // Continue's global folder; the YAML is Continue's block shape (name, version, schema, one mcpServers entry).
  const yamlOf = (text: string): any => ((globalThis as any).Bun?.YAML?.parse as ((s: string) => unknown) | undefined)?.(text);
  const continueEntry = () => ({ command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] });

  test("Continue: the project's block file is written whole; nothing else is; the reply says agent mode, the map, cn and recap", async () => {
    expect(await run("continue")).toBe(0);
    const file = files.continue();
    const text = fs.readFileSync(file, "utf8");
    expect(text).toBe(continueYaml(entryFor("continue", input())));
    expect(yamlOf(text)).toEqual({ name: "Vibe Atlas", version: "0.0.1", schema: "v1", mcpServers: [{ name: "vibe-atlas", type: "stdio", ...entryFor("continue", input()) }] });
    expect(output).toContain(`--- /dev/null\n+++ ${file}`);
    expect(output).toContain("Agent mode");
    expect(output).toContain("should draw in the chat");
    expect(output).toContain("cn command line reads ~/.continue/config.yaml");
    expect(output).toContain("vibe-atlas recap --agent continue");
    expect(fs.readdirSync(path.join(project, ".continue"))).toEqual(["mcpServers"]);
    expect(fs.readdirSync(path.join(project, ".continue", "mcpServers"))).toEqual(["vibe-atlas.yaml"]);
    expect(fs.existsSync(path.join(home, ".continue"))).toBe(false);
  });

  test("Continue: re-run changes nothing, a moved clone is an update with a backup, remove deletes the file (the backup keeps it)", async () => {
    const file = files.continue();
    expect(await run("continue")).toBe(0);
    const written = fs.readFileSync(file, "utf8");
    output = "";
    expect(await run("continue")).toBe(0);
    expect(output).toContain("nothing to change");
    expect(backups(file)).toEqual([]);
    output = "";
    expect(await run("continue", { input: { ...input(), script: "/home/ana/moved/backend/dist/index.js" } })).toBe(0);
    expect(output).toContain("Update the vibe-atlas entry");
    expect(fs.readFileSync(file, "utf8")).toContain("/home/ana/moved/backend/dist/index.js");
    const [copy] = backups(file);
    expect(fs.readFileSync(path.join(path.dirname(file), copy!), "utf8")).toBe(written);
    output = "";
    expect(await run("continue", { action: "remove" })).toBe(0);
    expect(output).toContain("Removed Vibe Atlas");
    expect(fs.existsSync(file)).toBe(false);
    // The update's backup and the removal's.
    expect(backups(file).length).toBe(2);
    output = "";
    expect(await run("continue", { action: "remove" })).toBe(0);
    expect(output).toContain("nothing to remove");
  });

  test("Continue --global: the block file in ~/.continue (or an absolute $CONTINUE_GLOBAL_DIR), without --root; a relative $CONTINUE_GLOBAL_DIR is refused", async () => {
    const userFile = path.join(home, ".continue", "mcpServers", "vibe-atlas.yaml");
    expect(await run("continue", { global: true })).toBe(0);
    expect(yamlOf(fs.readFileSync(userFile, "utf8"))?.mcpServers[0].args).toEqual([posix.script, "--stdio", "--live"]);
    expect(fs.existsSync(files.continue())).toBe(false);
    expect(output).toContain("applies to every project");
    expect(await run("continue", { global: true, action: "remove" })).toBe(0);
    expect(fs.existsSync(userFile)).toBe(false);
    const custom = path.join(home, "elsewhere", "continue-data");
    expect(await run("continue", { global: true, env: { ...desktopEnv(), CONTINUE_GLOBAL_DIR: custom } })).toBe(0);
    expect(fs.existsSync(path.join(custom, "mcpServers", "vibe-atlas.yaml"))).toBe(true);
    output = "";
    expect(await run("continue", { global: true, env: { ...desktopEnv(), CONTINUE_GLOBAL_DIR: "rel/dir" } })).toBe(1);
    expect(output).toContain("relative path");
    expect(output).toContain("Nothing changed");
    // The project's file does not depend on it.
    expect(await run("continue", { env: { ...desktopEnv(), CONTINUE_GLOBAL_DIR: "rel/dir" } })).toBe(0);
  });

  test("Continue: the user's connectionTimeout stays, and the same file is 'nothing to change'; a file of that name that is not ours is refused and left alone; a blank one is filled", async () => {
    const file = files.continue();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, continueYaml(continueEntry(), "\n", "90"));
    expect(await run("continue")).toBe(0);
    expect(output).toContain("nothing to change");
    fs.writeFileSync(file, `name: Vibe Atlas\nversion: 0.0.1\nschema: v1\nmcpServers:\n  - name: vibe-atlas\n    connectionTimeout: 90\n    command: node\n    args:\n      - /old/index.js\n`);
    output = "";
    expect(await run("continue")).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe(continueYaml(continueEntry(), "\n", "90"));
    expect(yamlOf(fs.readFileSync(file, "utf8"))?.mcpServers[0].connectionTimeout).toBe(90);
    // Not ours: Continue's own docs example under our file name.
    const theirs = `name: Playwright mcpServer\nversion: 0.0.1\nschema: v1\nmcpServers:\n  - name: Browser search\n    command: npx\n    args:\n      - "@playwright/mcp@latest"\n`;
    fs.writeFileSync(file, theirs);
    output = "";
    expect(await run("continue")).toBe(1);
    expect(output).toContain("not the file Vibe Atlas writes");
    expect(output).toContain("Nothing changed");
    expect(fs.readFileSync(file, "utf8")).toBe(theirs);
    expect(await run("continue", { action: "remove" })).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe(theirs);
    fs.writeFileSync(file, "\n");
    expect(await run("continue")).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe(continueYaml(continueEntry()));
  });

  test("Continue reads ${{ ... }} in a block file as a template: a path with one is refused and nothing is written", async () => {
    expect(await run("continue", { input: { ...input(), script: "/home/ana/${{ x }}/index.js" } })).toBe(1);
    expect(output).toContain("template");
    expect(output).toContain("Nothing changed");
    expect(fs.existsSync(files.continue())).toBe(false);
  });

  test("Cline reads strict JSON: comments are refused and the file is left alone; so is a path Cline would expand (${env:...}) and a relative CLINE_* path", async () => {
    const file = files.cline();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const commented = `{\n  // mine\n  "mcpServers": {}\n}\n`;
    fs.writeFileSync(file, commented);
    expect(await run("cline")).toBe(1);
    expect(output).toContain("not valid JSON");
    expect(fs.readFileSync(file, "utf8")).toBe(commented);
    fs.rmSync(file);
    output = "";
    expect(await run("cline", { input: { ...input(), script: "/opt/${env:HOME}/vibe/index.js" } })).toBe(1);
    expect(output).toContain("Cline reads ${env:NAME}");
    expect(fs.existsSync(file)).toBe(false);
    // A plain $ is not Cline's syntax.
    output = "";
    expect(await run("cline", { input: { ...input(), script: "/opt/$HOME/vibe/index.js" } })).toBe(0);
    for (const name of ["CLINE_DIR", "CLINE_DATA_DIR", "CLINE_MCP_SETTINGS_PATH"]) {
      output = "";
      expect(await run("cline", { env: { ...desktopEnv(), [name]: "relative/cline" } })).toBe(1);
      expect(output).toContain(`${name} is "relative/cline", a relative path`);
      expect(fs.existsSync(path.join(project, "relative"))).toBe(false);
    }
  });

  test("Cline: the environment variables Cline reads move the file", async () => {
    const dir = path.join(home, "cline-dir");
    expect(await run("cline", { env: { ...desktopEnv(), CLINE_DIR: dir } })).toBe(0);
    expect(fs.existsSync(path.join(dir, "data", "settings", "cline_mcp_settings.json"))).toBe(true);
    const exact = path.join(home, "somewhere", "mcp.json");
    expect(await run("cline", { env: { ...desktopEnv(), CLINE_DIR: dir, CLINE_MCP_SETTINGS_PATH: exact } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(exact, "utf8")).mcpServers["vibe-atlas"].type).toBe("stdio");
    expect(fs.existsSync(files.cline())).toBe(false);
  });

  test("Copilot CLI and the root .mcp.json read $ in a command as a variable: a path with one is refused, nothing written", async () => {
    const odd = { ...input(), script: "/opt/$HOME/vibe/backend/dist/index.js" };
    expect(await run("copilot", { input: odd })).toBe(1);
    expect(output).toContain("Nothing changed");
    expect(fs.existsSync(files.copilot())).toBe(false);
    output = "";
    expect(await run("vscode", { input: odd, vscodeFile: "root" })).toBe(1);
    expect(fs.existsSync(path.join(project, ".mcp.json"))).toBe(false);
    // .vscode/mcp.json, which VS Code reads as it always did, is not held to it: unchanged behaviour.
    expect(await run("vscode", { input: odd })).toBe(0);
  });

  test("VS Code --vscode-file root: the project's .mcp.json, key mcpServers, the same entry; the default file does not change", async () => {
    const root = path.join(project, ".mcp.json");
    const server = { type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live", "--root", project] };
    // Default and an explicit "vscode" write the same bytes to .vscode/mcp.json.
    expect(await run("vscode")).toBe(0);
    const defaultText = fs.readFileSync(files.vscode(), "utf8");
    const defaultOutput = output;
    fs.rmSync(path.join(project, ".vscode"), { recursive: true });
    output = "";
    expect(await run("vscode", { vscodeFile: "vscode" })).toBe(0);
    expect(fs.readFileSync(files.vscode(), "utf8")).toBe(defaultText);
    expect(output).toBe(defaultOutput);
    expect(fs.existsSync(root)).toBe(false);
    expect(JSON.parse(defaultText).servers["vibe-atlas"]).toEqual(server);
    // Root: a fresh file, then the shared-file reply.
    output = "";
    expect(await run("vscode", { vscodeFile: "root" })).toBe(0);
    expect(output).toContain(`+++ ${root}`);
    expect(JSON.parse(fs.readFileSync(root, "utf8"))).toEqual({ mcpServers: { "vibe-atlas": server } });
    expect(output).toContain("Claude Code and Copilot CLI read this .mcp.json too");
    expect(output).not.toContain("February 2027");
    // Re-run: nothing to change. A moved clone: updated, backed up. Remove: gone, the other file untouched.
    output = "";
    expect(await run("vscode", { vscodeFile: "root" })).toBe(0);
    expect(output).toContain("nothing to change");
    expect(backups(root)).toEqual([]);
    expect(await run("vscode", { vscodeFile: "root", input: { ...input(), script: "/home/ana/moved/index.js" } })).toBe(0);
    expect(backups(root)).toHaveLength(1);
    expect(await run("vscode", { vscodeFile: "root", action: "remove" })).toBe(0);
    expect(JSON.parse(fs.readFileSync(root, "utf8"))).toEqual({ mcpServers: {} });
    expect(fs.readFileSync(files.vscode(), "utf8")).toBe(defaultText);
  });

  test("root .mcp.json: other servers and bytes kept, a stale entry replaced, remove gives the file back; comments and a malformed file are refused", async () => {
    const root = path.join(project, ".mcp.json");
    const before = `{\n  "mcpServers": {\n    "github": { "type": "stdio", "command": "gh-mcp", "args": [] }\n  }\n}\n`;
    fs.writeFileSync(root, before, { mode: 0o600 });
    expect(await run("vscode", { vscodeFile: "root" })).toBe(0);
    const after = fs.readFileSync(root, "utf8");
    expect(JSON.parse(after).mcpServers.github).toEqual({ type: "stdio", command: "gh-mcp", args: [] });
    expect(fs.readFileSync(path.join(project, backups(root)[0]!), "utf8")).toBe(before);
    if (process.platform !== "win32") expect(fs.statSync(root).mode & 0o777).toBe(0o600);
    // Remove gives the file back byte for byte.
    expect(await run("vscode", { vscodeFile: "root", action: "remove", now: () => new Date(2026, 11, 21, 3, 0, 0) })).toBe(0);
    expect(fs.readFileSync(root, "utf8")).toBe(before);
    // Comments: Claude Code reads this file as plain JSON, so a file with comments is refused.
    const commented = `{\n  // team servers\n  "mcpServers": {}\n}\n`;
    fs.writeFileSync(root, commented);
    output = "";
    expect(await run("vscode", { vscodeFile: "root" })).toBe(1);
    expect(output).toContain("Nothing changed");
    expect(fs.readFileSync(root, "utf8")).toBe(commented);
    const broken = `{"mcpServers": {"github": {"command": "gh"}`;
    fs.writeFileSync(root, broken);
    expect(await run("vscode", { vscodeFile: "root" })).toBe(1);
    expect(await run("vscode", { vscodeFile: "root", action: "remove" })).toBe(1);
    expect(fs.readFileSync(root, "utf8")).toBe(broken);
    // No terminal and no --yes: shown, not written.
    fs.rmSync(root);
    output = "";
    expect(await run("vscode", { vscodeFile: "root", yes: false })).toBe(1);
    expect(output).toContain(`+++ ${root}`);
    expect(output).toContain("Nothing written");
    expect(fs.existsSync(root)).toBe(false);
  });

  test("Cursor --global writes ~/.cursor/mcp.json, without --root", async () => {
    expect(await run("cursor", { global: true })).toBe(0);
    const config = JSON.parse(fs.readFileSync(path.join(home, ".cursor", "mcp.json"), "utf8"));
    expect(config.mcpServers["vibe-atlas"].args).toEqual([posix.script, "--stdio", "--live"]);
    expect(fs.existsSync(path.join(project, ".cursor"))).toBe(false);
  });

  test("OpenCode: the project's opencode.json, or the opencode.jsonc it has; --global the XDG folder; the reply says the map does not draw there", async () => {
    expect(await run("opencode")).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(project, "opencode.json"), "utf8")).mcp["vibe-atlas"].command.at(-1)).toBe(project);
    expect(output).toContain(`Start opencode in ${project}`);
    expect(output).toContain("does not draw MCP Apps views");
    expect(output).toContain("the tools still answer in text");
    expect(output).toContain("vibe-atlas recap --agent opencode");
    expect(await run("opencode", { action: "remove" })).toBe(0);
    fs.rmSync(path.join(project, "opencode.json"));
    // An opencode.jsonc already there is the file used (opencode mcp add picks it too).
    const jsonc = path.join(project, "opencode.jsonc");
    fs.writeFileSync(jsonc, `{\n  "model": "x", // the default\n}\n`);
    expect(await run("opencode")).toBe(0);
    expect(fs.existsSync(path.join(project, "opencode.json"))).toBe(false);
    expect(fs.readFileSync(jsonc, "utf8")).toContain(`"model": "x", // the default\n  "mcp": {\n    "vibe-atlas": {`);
    expect(fs.readFileSync(jsonc, "utf8").endsWith(`\n  },\n}\n`)).toBe(true);
    expect(await run("opencode", { action: "remove" })).toBe(0);
    expect(fs.readFileSync(jsonc, "utf8")).toBe(`{\n  "model": "x", // the default\n  "mcp": {},\n}\n`);
    // --global: $XDG_CONFIG_HOME/opencode (inside the temporary HOME here), no --root; then $OPENCODE_CONFIG_DIR.
    expect(await run("opencode", { global: true })).toBe(0);
    const global = path.join(desktopEnv().XDG_CONFIG_HOME, "opencode", "opencode.json");
    expect(JSON.parse(fs.readFileSync(global, "utf8")).mcp["vibe-atlas"]).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live"], enabled: true });
    const dir = path.join(home, "oc-dir");
    expect(await run("opencode", { global: true, env: { ...desktopEnv(), OPENCODE_CONFIG_DIR: dir } })).toBe(0);
    expect(fs.existsSync(path.join(dir, "opencode.json"))).toBe(true);
    // 2.x's own form of the same name wins in OpenCode 2: pointed out, not edited.
    fs.writeFileSync(global, `{"mcp": {"servers": {"vibe-atlas": {"type": "local", "command": ["old"]}}}}`);
    output = "";
    expect(await run("opencode", { global: true })).toBe(0);
    expect(output).toContain(`"mcp" > "servers" > "vibe-atlas" (OpenCode 2's own form)`);
    expect(JSON.parse(fs.readFileSync(global, "utf8")).mcp.servers["vibe-atlas"]).toEqual({ type: "local", command: ["old"] });
  });

  test("MiMo Code: the project's mimocode.json, or the .mimocode/mimocode.jsonc it has; --global the XDG folder or $MIMOCODE_HOME/config; the reply says the map does not draw there", async () => {
    expect(await run("mimocode")).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(project, "mimocode.json"), "utf8")).mcp["vibe-atlas"]).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live", "--root", project], enabled: true });
    expect(output).toContain(`Start mimo in ${project}`);
    expect(output).toContain("does not draw MCP Apps views");
    expect(output).toContain("the tools answer in text");
    expect(output).toContain("vibe-atlas recap --agent mimocode");
    expect(await run("mimocode", { action: "remove" })).toBe(0);
    fs.rmSync(path.join(project, "mimocode.json"));
    // A .mimocode/mimocode.jsonc already there is the file used (mimo mcp add picks the folder's files first, then .mimocode's).
    const nested = path.join(project, ".mimocode", "mimocode.jsonc");
    fs.mkdirSync(path.dirname(nested), { recursive: true });
    const text = `{\n  // mine\n  "mcp": {\n    "github": { "type": "local", "command": ["gh-mcp"], },\n  },\n}\n`;
    fs.writeFileSync(nested, text);
    expect(await run("mimocode")).toBe(0);
    expect(fs.existsSync(path.join(project, "mimocode.json"))).toBe(false);
    const after = fs.readFileSync(nested, "utf8");
    expect(after).toContain("// mine");
    expect(JSON.parse(blankTrailingCommas(blankJsonComments(after))).mcp["vibe-atlas"].enabled).toBe(true);
    // --remove finds the file that has the entry, even when mimo mcp add would pick another one first.
    fs.writeFileSync(path.join(project, "mimocode.json"), `{}\n`);
    output = "";
    expect(await run("mimocode", { action: "remove" })).toBe(0);
    expect(fs.readFileSync(nested, "utf8")).toBe(text);
    expect(fs.readFileSync(path.join(project, "mimocode.json"), "utf8")).toBe(`{}\n`);
    // --global: $XDG_CONFIG_HOME/mimocode or $MIMOCODE_HOME/config, no --root.
    expect(await run("mimocode", { global: true, env: { ...desktopEnv(), MIMOCODE_HOME: undefined } })).toBe(0);
    const global = path.join(desktopEnv().XDG_CONFIG_HOME, "mimocode", "mimocode.json");
    expect(JSON.parse(fs.readFileSync(global, "utf8")).mcp["vibe-atlas"]).toEqual({ type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live"], enabled: true });
    const homeDir = path.join(home, "mimo-home");
    expect(await run("mimocode", { global: true, env: { ...desktopEnv(), MIMOCODE_HOME: homeDir } })).toBe(0);
    expect(fs.existsSync(path.join(homeDir, "config", "mimocode.json"))).toBe(true);
    // An existing mimocode.jsonc in the global folder is the one written there.
    const xdg = path.join(home, "xdg-mimo");
    fs.mkdirSync(path.join(xdg, "mimocode"), { recursive: true });
    fs.writeFileSync(path.join(xdg, "mimocode", "mimocode.jsonc"), `{\n  "model": "x", // global\n}\n`);
    expect(await run("mimocode", { global: true, env: { ...desktopEnv(), XDG_CONFIG_HOME: xdg } })).toBe(0);
    expect(fs.existsSync(path.join(xdg, "mimocode", "mimocode.json"))).toBe(false);
    expect(fs.readFileSync(path.join(xdg, "mimocode", "mimocode.jsonc"), "utf8")).toContain("// global");
  });

  test("MiMo Code: the user's timeout, sampling and alwaysDirectTools are kept; a disabled entry is switched on; {env:NAME} and {file:path} in a path are refused", async () => {
    const file = files.mimocode();
    const base = { type: "local", command: [posix.nodeAbsolute, posix.script, "--stdio", "--live", "--root", project] };
    fs.writeFileSync(file, JSON.stringify({ mcp: { "vibe-atlas": { ...base, enabled: true, timeout: 20000, sampling: "allow", alwaysDirectTools: ["show_map"] } } }));
    output = "";
    expect(await run("mimocode")).toBe(0);
    expect(output).toContain("nothing to change");
    fs.writeFileSync(file, JSON.stringify({ mcp: { "vibe-atlas": { ...base, enabled: false, timeout: 20000 } } }));
    output = "";
    expect(await run("mimocode")).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).mcp["vibe-atlas"]).toEqual({ ...base, enabled: true, timeout: 20000 });
    fs.rmSync(file);
    for (const script of ["/opt/{env:HOME}/vibe/index.js", "/opt/{file:x}/vibe/index.js"]) {
      output = "";
      expect(await run("mimocode", { input: { ...input(), script } })).toBe(1);
      expect(output).toContain("MiMo Code reads {env:NAME} and {file:path}");
      expect(fs.existsSync(file)).toBe(false);
    }
  });

  test("CODEX_HOME and GEMINI_CLI_HOME are followed; a CODEX_HOME that does not exist is refused, as Codex refuses it", async () => {
    const codexHome = path.join(home, "codex-home");
    expect(await run("codex", { env: { CODEX_HOME: codexHome } })).toBe(1);
    expect(fs.existsSync(codexHome)).toBe(false);
    fs.mkdirSync(codexHome);
    expect(await run("codex", { env: { CODEX_HOME: codexHome } })).toBe(0);
    expect(fs.existsSync(path.join(codexHome, "config.toml"))).toBe(true);
    expect(await run("gemini", { env: { GEMINI_CLI_HOME: path.join(home, "g") } })).toBe(0);
    expect(fs.existsSync(path.join(home, "g", ".gemini", "settings.json"))).toBe(true);
    expect(await run("qwen", { env: { QWEN_HOME: path.join(home, "q") } })).toBe(0);
    expect(fs.existsSync(path.join(home, "q", "settings.json"))).toBe(true);
    expect(fs.existsSync(path.join(home, ".qwen"))).toBe(false);
    expect(output).toContain("vibe-atlas recap --agent qwen");
    expect(output).toContain("Web Shell");
    output = "";
    expect(await run("kimi", { env: { KIMI_SHARE_DIR: path.join(home, "k") } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "k", "mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(fs.existsSync(path.join(home, ".kimi"))).toBe(false);
    expect(output).toContain("vibe-atlas recap --agent kimi");
    expect(output).toContain("No Kimi CLI front end");
    output = "";
    expect(await run("crush", { env: { CRUSH_GLOBAL_CONFIG: path.join(home, "c") } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "c", "crush.json"), "utf8")).mcp["vibe-atlas"]).toEqual({ type: "stdio", ...SERVER });
    expect(fs.existsSync(path.join(home, ".config", "crush"))).toBe(false);
    expect(output).toContain("vibe-atlas recap --agent crush");
    expect(output).toContain("draws no MCP Apps views");
    output = "";
    expect(await run("openhands", { env: { OPENHANDS_PERSISTENCE_DIR: path.join(home, "oh") } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "oh", "mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(fs.existsSync(path.join(home, ".openhands"))).toBe(false);
    expect(output).toContain("vibe-atlas recap --agent openhands");
    expect(output).toContain("draws MCP Apps views");
    expect(output).toContain("Agent Canvas");
    output = "";
    expect(await run("codewhale", { env: { CODEWHALE_HOME: path.join(home, "cw") } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "cw", "mcp.json"), "utf8")).servers["vibe-atlas"]).toEqual(SERVER);
    expect(fs.existsSync(path.join(home, ".codewhale"))).toBe(false);
    expect(output).toContain("vibe-atlas recap --agent codewhale");
    expect(output).toContain("MCP Apps");
    expect(output).toContain("/mcp approve");
    // A relative CODEWHALE_HOME is refused by Codewhale; setup writes nothing.
    output = "";
    expect(await run("codewhale", { env: { CODEWHALE_HOME: "rel/cw" } })).toBe(1);
    expect(output).toContain("CODEWHALE_HOME");
    expect(output).toContain("Nothing changed");
    output = "";
    expect(await run("forge", { env: { FORGE_CONFIG: path.join(home, "f") } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "f", ".mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(fs.existsSync(path.join(home, ".forge"))).toBe(false);
    expect(output).toContain("vibe-atlas recap --agent forge");
    expect(output).toContain("draws no MCP Apps views");
  });

  test("forge: the older ~/forge folder is used when it exists; FORGE_CONFIG wins; the user's timeout and disable stay on update", async () => {
    const legacyHome = path.join(home, "legacy-home");
    fs.mkdirSync(path.join(legacyHome, "forge"), { recursive: true });
    expect(await run("forge", { home: legacyHome, env: {} })).toBe(0);
    const legacyFile = path.join(legacyHome, "forge", ".mcp.json");
    expect(JSON.parse(fs.readFileSync(legacyFile, "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(fs.existsSync(path.join(legacyHome, ".forge"))).toBe(false);
    const file = path.join(home, "f", ".mcp.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `{\n  "mcpServers": {\n    "vibe-atlas": {\n      "command": "node",\n      "args": ["/old/index.js"],\n      "timeout": 60,\n      "disable": true\n    }\n  }\n}\n`);
    expect(await run("forge", { env: { FORGE_CONFIG: path.dirname(file) } })).toBe(0);
    const entry = JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"];
    expect(entry).toEqual({ ...SERVER, timeout: 60, disable: true });
    output = "";
    expect(await run("forge", { env: { FORGE_CONFIG: path.dirname(file) } })).toBe(0);
    expect(output).toContain("nothing to change");
  });

  test("freehand: the user file is written and removed; the output names FREEHAND_HOME and recap --agent freehand", async () => {
    expect(await run("freehand", { env: { FREEHAND_HOME: path.join(home, "fh") } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "fh", "config.json"), "utf8")).mcp_servers["vibe-atlas"]).toEqual(SERVER);
    expect(fs.existsSync(path.join(home, ".freehand"))).toBe(false);
    expect(output).toContain("vibe-atlas recap --agent freehand");
    expect(output).toContain("freehand mcp commands");
  });

  test("freehand: the user's persistent key on the entry is kept on update; a broken config.json is refused", async () => {
    const file = path.join(home, "fh", "config.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `{\n "mcp_servers": {\n  "vibe-atlas": {\n   "command": "node",\n   "args": ["/old/index.js"],\n   "persistent": true\n  }\n }\n}\n`);
    expect(await run("freehand", { env: { FREEHAND_HOME: path.dirname(file) } })).toBe(0);
    const entry = JSON.parse(fs.readFileSync(file, "utf8")).mcp_servers["vibe-atlas"];
    expect(entry.persistent).toBe(true);
    expect([entry.command, ...entry.args]).toEqual([SERVER.command, ...SERVER.args]);
    // FreeHand stops on invalid JSON and never writes over it: setup refuses and leaves the file as it was.
    fs.writeFileSync(file, `{\n "mcp_servers": {,}\n}\n`);
    output = "";
    expect(await run("freehand", { env: { FREEHAND_HOME: path.dirname(file) } })).toBe(1);
    expect(fs.readFileSync(file, "utf8")).toBe(`{\n "mcp_servers": {,}\n}\n`);
  });

  test("codebuff: the user file is written and removed; the output names the user file and recap --agent codebuff", async () => {
    expect(await run("codebuff")).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, ".agents", "mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(output).toContain("vibe-atlas recap --agent codebuff");
    expect(output).toContain("draws no MCP Apps views");
    expect(output).toContain("trust");
    // Removing takes it out of the user file; the file stays with the other servers.
    output = "";
    expect(await run("codebuff", { action: "remove" })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, ".agents", "mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toBeUndefined();
  });

  test("openhands: the user's own keys on the entry are kept on update; a transport: stdio entry counts as the same server", async () => {
    const file = path.join(home, "oh", "mcp.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `{\n  "mcpServers": {\n    "vibe-atlas": {\n      "command": "node",\n      "args": ["/old/index.js"],\n      "transport": "stdio",\n      "enabled": false\n    }\n  }\n}\n`);
    expect(await run("openhands", { env: { OPENHANDS_PERSISTENCE_DIR: path.dirname(file) } })).toBe(0);
    const entry = JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"];
    expect(entry.enabled).toBe(false);
    expect([entry.command, ...entry.args]).toEqual([SERVER.command, ...SERVER.args]);
    // The same server written by `openhands mcp add` (with transport: "stdio") counts as the same entry.
    fs.writeFileSync(file, `{\n  "mcpServers": {\n    "vibe-atlas": {\n      "command": ${JSON.stringify(SERVER.command)},\n      "args": ${JSON.stringify(SERVER.args)},\n      "transport": "stdio"\n    }\n  }\n}\n`);
    output = "";
    expect(await run("openhands", { env: { OPENHANDS_PERSISTENCE_DIR: path.dirname(file) } })).toBe(0);
    expect(output).toContain("nothing to change");
  });

  test("pi: the user's own keys on the entry are kept on update; a relative PI_CODING_AGENT_DIR is from the project", async () => {
    const file = path.join(home, ".pi", "agent", "mcp.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `{\n  "mcpServers": {\n    "vibe-atlas": {\n      "command": "node",\n      "args": ["/old/index.js"],\n      "exposure": "direct",\n      "enabled": false,\n      "timeout": 90,\n      "toolExposure": { "show_atlas": "direct" }\n    }\n  }\n}\n`);
    expect(await run("pi")).toBe(0);
    const entry = JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"];
    expect(entry).toEqual({ ...SERVER, exposure: "direct", enabled: false, timeout: 90, toolExposure: { show_atlas: "direct" } });
    output = "";
    expect(await run("pi")).toBe(0);
    expect(output).toContain("nothing to change");
    // A relative PI_CODING_AGENT_DIR: pi resolves it from the folder it starts in; setup --write pi resolves it from the project.
    output = "";
    expect(await run("pi", { env: { PI_CODING_AGENT_DIR: "rel-pi" } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(project, "rel-pi", "mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    output = "";
    expect(await run("pi", { env: { PI_CODING_AGENT_DIR: path.join(home, "p") } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "p", "mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(output).toContain("vibe-atlas recap --agent pi");
    expect(output).toContain("codemode");
    expect(output).toContain("draws no MCP Apps views");
  });

  test("janus: ~/.janus/agent/mcp.json, JANUS_HOME and JANUS_CODING_AGENT_DIR; the user's keys stay; the reply names codemode and text", async () => {
    const file = path.join(home, ".janus", "agent", "mcp.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `{\n  "mcpServers": {\n    "vibe-atlas": {\n      "command": "node",\n      "args": ["/old/index.js"],\n      "exposure": "direct",\n      "enabled": false,\n      "timeout": 90,\n      "toolExposure": { "show_atlas": "direct" }\n    }\n  }\n}\n`);
    expect(await run("janus")).toBe(0);
    const entry = JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"];
    expect(entry).toEqual({ ...SERVER, exposure: "direct", enabled: false, timeout: 90, toolExposure: { show_atlas: "direct" } });
    output = "";
    expect(await run("janus")).toBe(0);
    expect(output).toContain("nothing to change");
    // JANUS_HOME moves the home folder (agent dir is <home>/agent).
    output = "";
    expect(await run("janus", { env: { JANUS_HOME: path.join(home, "jh") } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "jh", "agent", "mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(output).toContain("vibe-atlas recap --agent janus");
    expect(output).toContain("codemode");
    expect(output).toContain("draws no MCP Apps views");
    // JANUS_CODING_AGENT_DIR wins over JANUS_HOME; a relative one is from the project.
    output = "";
    expect(await run("janus", { env: { JANUS_HOME: path.join(home, "jh2"), JANUS_CODING_AGENT_DIR: "rel-janus" } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(project, "rel-janus", "mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(fs.existsSync(path.join(home, "jh2"))).toBe(false);
    // --remove takes it out again.
    expect(await run("janus", { env: { JANUS_CODING_AGENT_DIR: path.join(home, "jrm") } })).toBe(0);
    expect(await run("janus", { action: "remove", env: { JANUS_CODING_AGENT_DIR: path.join(home, "jrm") } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "jrm", "mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toBeUndefined();
  });

  test("deepcode: the env block and flags are kept; a fresh ~/.deepcode holds settings.json only; the reply says the map answers in text", async () => {
    output = "";
    expect(await run("deepcode")).toBe(0);
    const file = path.join(home, ".deepcode", "settings.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ mcpServers: { "vibe-atlas": SERVER } });
    expect(output).toContain("--- /dev/null\n+++ " + file);
    expect(output).toContain("Deep Code CLI's settings file");
    expect(output).toContain("recap --agent deepcode");
    expect(output).toContain("draws no MCP Apps views");
    expect(output).toContain("/mcp shows the server");
    output = "";
    expect(await run("deepcode")).toBe(0);
    expect(output).toContain("nothing to change");
  });
  test("qoder: mcpServers in ~/.qoder/settings.json (QODER_CONFIG_DIR, QODER_CLI_HOME, QODER_CONFIG_DIR_NAME move it); user keys kept; ${ refused", async () => {
    output = "";
    expect(await run("qoder")).toBe(0);
    const file = path.join(home, ".qoder", "settings.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ mcpServers: { "vibe-atlas": SERVER } });
    expect(output).toContain("--- /dev/null\n+++ " + file);
    expect(output).toContain("Qoder CLI's user settings");
    expect(output).toContain("qodercli mcp list");
    expect(output).toContain("recap --agent qoder");
    expect(output).toContain("no MCP Apps views");
    output = "";
    expect(await run("qoder")).toBe(0);
    expect(output).toContain("nothing to change");
    // QODER_CONFIG_DIR is the whole config root (the folder name does not touch it).
    const full = path.join(home, "qoder-config");
    expect(await run("qoder", { env: { ...desktopEnv(), QODER_CONFIG_DIR: full, QODER_CONFIG_DIR_NAME: "abc" } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(full, "settings.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    // QODER_CLI_HOME is the base the folder name is joined to; QODER_CONFIG_DIR_NAME renames it (validated).
    const base = path.join(home, "qoder-cli-home");
    expect(await run("qoder", { env: { ...desktopEnv(), QODER_CLI_HOME: base, QODER_CONFIG_DIR_NAME: "abc" } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(base, "abc", "settings.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(await run("qoder", { env: { ...desktopEnv(), QODER_CLI_HOME: path.join(home, "qoder-bad"), QODER_CONFIG_DIR_NAME: "a/b" } })).toBe(0);
    expect(fs.existsSync(path.join(home, "qoder-bad", ".qoder", "settings.json"))).toBe(true);
    // The user's keys on the entry are kept (the bundle's MCPServerConfig schema).
    const custom = path.join(home, "qoder-keep", "settings.json");
    fs.mkdirSync(path.dirname(custom), { recursive: true });
    fs.writeFileSync(custom, `{\n  "mcpServers": {\n    "vibe-atlas": { "command": "node", "args": ["/old/index.js"], "env": { "X": "1" }, "cwd": "/work", "timeout": 30, "trust": true, "description": "mine", "include_tools": ["a"] },\n    "github": { "command": "gh-mcp" }\n  }\n}\n`);
    expect(await run("qoder", { env: { ...desktopEnv(), QODER_CONFIG_DIR: path.dirname(custom) } })).toBe(0);
    const parsed = JSON.parse(fs.readFileSync(custom, "utf8"));
    expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp" });
    expect(parsed.mcpServers["vibe-atlas"]).toEqual({ ...SERVER, env: { X: "1" }, cwd: "/work", timeout: 30, trust: true, description: "mine", include_tools: ["a"] });
    expect(QODER_KEEP).toContain("trust");
    output = "";
    expect(await run("qoder", { env: { ...desktopEnv(), QODER_CONFIG_DIR: path.dirname(custom) } })).toBe(0);
    expect(output).toContain("nothing to change");
    output = "";
    expect(await run("qoder", { env: { ...desktopEnv(), QODER_CONFIG_DIR: path.dirname(custom) }, action: "remove" })).toBe(0);
    expect(JSON.parse(fs.readFileSync(custom, "utf8")).mcpServers["vibe-atlas"]).toBeUndefined();
    // Qoder CLI expands ${VAR} in a server's command: a path with ${ is refused and nothing is written.
    const dollar = { ...input(), script: "/home/ana/${HOME}/vibe-atlas/backend/dist/index.js" };
    output = "";
    expect(await run("qoder", { env: { ...desktopEnv(), QODER_CONFIG_DIR: path.join(home, "qoder-dollar") }, input: dollar })).toBe(1);
    expect(output).toContain("Qoder CLI expands ${VAR}");
    expect(fs.existsSync(path.join(home, "qoder-dollar", "settings.json"))).toBe(false);
  });

  test("qodercn: mcpServers in ~/.qoder-cn/settings.json (QODERCN_CONFIG_DIR, QODERCN_CLI_HOME, QODERCN_CONFIG_DIR_NAME move it); user keys kept; ${ refused", async () => {
    output = "";
    expect(await run("qodercn")).toBe(0);
    const file = path.join(home, ".qoder-cn", "settings.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ mcpServers: { "vibe-atlas": SERVER } });
    expect(output).toContain("--- /dev/null\n+++ " + file);
    expect(output).toContain("Qoder CLI CN's user settings");
    expect(output).toContain("qoderclicn mcp list");
    expect(output).toContain("recap --agent qodercn");
    expect(output).toContain("no MCP Apps views");
    output = "";
    expect(await run("qodercn")).toBe(0);
    expect(output).toContain("nothing to change");
    // QODERCN_CONFIG_DIR is the whole config root (the folder name does not touch it).
    const full = path.join(home, "qodercn-config");
    expect(await run("qodercn", { env: { ...desktopEnv(), QODERCN_CONFIG_DIR: full, QODERCN_CONFIG_DIR_NAME: "abc" } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(full, "settings.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    // QODERCN_CLI_HOME is the base the folder name is joined to; QODERCN_CONFIG_DIR_NAME renames it (validated).
    const base = path.join(home, "qodercn-cli-home");
    expect(await run("qodercn", { env: { ...desktopEnv(), QODERCN_CLI_HOME: base, QODERCN_CONFIG_DIR_NAME: "abc" } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(base, "abc", "settings.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(await run("qodercn", { env: { ...desktopEnv(), QODERCN_CLI_HOME: path.join(home, "qodercn-bad"), QODERCN_CONFIG_DIR_NAME: "a/b" } })).toBe(0);
    expect(fs.existsSync(path.join(home, "qodercn-bad", ".qoder-cn", "settings.json"))).toBe(true);
    // The user's keys on the entry are kept (the same MCPServerConfig schema as Qoder CLI).
    const custom = path.join(home, "qodercn-keep", "settings.json");
    fs.mkdirSync(path.dirname(custom), { recursive: true });
    fs.writeFileSync(custom, `{\n  "mcpServers": {\n    "vibe-atlas": { "command": "node", "args": ["/old/index.js"], "env": { "X": "1" }, "cwd": "/work", "timeout": 30, "trust": true, "description": "mine", "include_tools": ["a"] },\n    "github": { "command": "gh-mcp" }\n  }\n}\n`);
    expect(await run("qodercn", { env: { ...desktopEnv(), QODERCN_CONFIG_DIR: path.dirname(custom) } })).toBe(0);
    const parsed = JSON.parse(fs.readFileSync(custom, "utf8"));
    expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp" });
    expect(parsed.mcpServers["vibe-atlas"]).toEqual({ ...SERVER, env: { X: "1" }, cwd: "/work", timeout: 30, trust: true, description: "mine", include_tools: ["a"] });
    expect(QODERCN_KEEP).toContain("trust");
    output = "";
    expect(await run("qodercn", { env: { ...desktopEnv(), QODERCN_CONFIG_DIR: path.dirname(custom) } })).toBe(0);
    expect(output).toContain("nothing to change");
    output = "";
    expect(await run("qodercn", { env: { ...desktopEnv(), QODERCN_CONFIG_DIR: path.dirname(custom) }, action: "remove" })).toBe(0);
    expect(JSON.parse(fs.readFileSync(custom, "utf8")).mcpServers["vibe-atlas"]).toBeUndefined();
    // Qoder CLI CN expands ${VAR} in a server's command: a path with ${ is refused and nothing is written.
    const dollar = { ...input(), script: "/home/ana/${HOME}/vibe-atlas/backend/dist/index.js" };
    output = "";
    expect(await run("qodercn", { env: { ...desktopEnv(), QODERCN_CONFIG_DIR: path.join(home, "qodercn-dollar") }, input: dollar })).toBe(1);
    expect(output).toContain("Qoder CLI CN expands ${VAR}");
    expect(fs.existsSync(path.join(home, "qodercn-dollar", "settings.json"))).toBe(false);
  });

  test("devin: mcpServers in ~/.config/devin/mcp_config.json (XDG_CONFIG_HOME moves it); user keys kept; ${ in command refused", async () => {
    output = "";
    expect(await run("devin")).toBe(0);
    // On Windows Devin's user config folder is %APPDATA%\devin (docs); elsewhere $XDG_CONFIG_HOME/devin.
    const file = path.join(process.platform === "win32" ? desktopEnv().APPDATA : desktopEnv().XDG_CONFIG_HOME, "devin", "mcp_config.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ mcpServers: { "vibe-atlas": { ...SERVER, transport: "stdio" } } });
    expect(output).toContain("--- /dev/null\n+++ " + file);
    expect(output).toContain("Devin CLI's user MCP file");
    expect(output).toContain("devin mcp list");
    expect(output).toContain("recap --agent devin");
    expect(output).toContain("no MCP Apps views");
    output = "";
    expect(await run("devin")).toBe(0);
    expect(output).toContain("nothing to change");
    // The user's keys on the entry are kept (docs "MCP Configuration": env, disabled, disabledTools, remote fields and OAuth).
    const custom = path.join(home, "devin-keep", "devin", "mcp_config.json");
    fs.mkdirSync(path.dirname(custom), { recursive: true });
    fs.writeFileSync(custom, JSON.stringify({ mcpServers: { "vibe-atlas": { command: "node", args: ["/old/index.js"], transport: "stdio", env: { X: "1" }, disabled: false, disabledTools: ["delete_repo"] }, github: { command: "gh-mcp" } } }) + "\n");
    expect(await run("devin", { env: { ...desktopEnv(), APPDATA: path.join(home, "devin-keep"), XDG_CONFIG_HOME: path.join(home, "devin-keep") } })).toBe(0);
    const parsed = JSON.parse(fs.readFileSync(custom, "utf8"));
    expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp" });
    expect(parsed.mcpServers["vibe-atlas"]).toEqual({ ...SERVER, transport: "stdio", env: { X: "1" }, disabled: false, disabledTools: ["delete_repo"] });
    expect(DEVIN_KEEP).toContain("disabledTools");
    expect(DEVIN_KEEP).toContain("oauthScopes");
    output = "";
    expect(await run("devin", { env: { ...desktopEnv(), APPDATA: path.join(home, "devin-keep"), XDG_CONFIG_HOME: path.join(home, "devin-keep") } })).toBe(0);
    expect(output).toContain("nothing to change");
    output = "";
    expect(await run("devin", { env: { ...desktopEnv(), APPDATA: path.join(home, "devin-keep"), XDG_CONFIG_HOME: path.join(home, "devin-keep") }, action: "remove" })).toBe(0);
    const removed = JSON.parse(fs.readFileSync(custom, "utf8"));
    expect(removed.mcpServers["vibe-atlas"]).toBeUndefined();
    expect(removed.mcpServers.github).toEqual({ command: "gh-mcp" });
    // ${...} is expanded in the config, command and arguments included: a path with ${ is refused, nothing written.
    const dollar = { ...input(), script: "/home/ana/${HOME}/vibe-atlas/backend/dist/index.js" };
    const before = fs.existsSync(path.join(home, "devin-dollar", "mcp_config.json"));
    expect(await run("devin", { env: { ...desktopEnv(), APPDATA: path.join(home, "devin-dollar"), XDG_CONFIG_HOME: path.join(home, "devin-dollar") }, input: dollar })).toBe(1);
    expect(output).toContain("expands ${...}");
    expect(before).toBe(false);
    expect(fs.existsSync(path.join(home, "devin-dollar", "devin", "mcp_config.json"))).toBe(false);
  });

  test("droid: mcpServers in ~/.factory/mcp.json (FACTORY_HOME_OVERRIDE moves it); JSONC kept; user keys kept; ${ in command left alone", async () => {
    output = "";
    expect(await run("droid")).toBe(0);
    const file = path.join(home, ".factory", "mcp.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ mcpServers: { "vibe-atlas": SERVER } });
    expect(output).toContain("--- /dev/null\n+++ " + file);
    expect(output).toContain("Factory Droid CLI's user MCP file");
    expect(output).toContain("droid mcp list");
    expect(output).toContain("recap --agent droid");
    expect(output).toContain("no MCP Apps views");
    output = "";
    expect(await run("droid")).toBe(0);
    expect(output).toContain("nothing to change");
    // FACTORY_HOME_OVERRIDE replaces the user home the .factory folder hangs under (resolved); an empty value
    // falls back to ~/.factory.
    const moved = path.join(home, "droid-home");
    expect(await run("droid", { env: { ...desktopEnv(), FACTORY_HOME_OVERRIDE: moved } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(moved, ".factory", "mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    // The user's keys on the entry are kept (docs "Harness MCP" schema), JSONC comments and trailing commas stay.
    const custom = path.join(home, "droid-keep", ".factory", "mcp.json");
    fs.mkdirSync(path.dirname(custom), { recursive: true });
    fs.writeFileSync(custom, `{\n  // my Factory Droid servers\n  "mcpServers": {\n    "vibe-atlas": { "type": "stdio", "command": "node", "args": ["/old/index.js"], "env": { "X": "1" }, "disabled": false, "enabledTools": ["show_map"], "timeout": 30, "connectTimeout": 5000, },\n    "github": { "command": "gh-mcp" },\n  },\n}\n`);
    expect(await run("droid", { env: { ...desktopEnv(), FACTORY_HOME_OVERRIDE: path.dirname(path.dirname(custom)) } })).toBe(0);
    const after = fs.readFileSync(custom, "utf8");
    expect(after).toContain("// my Factory Droid servers");
    const parsed = JSON.parse(blankTrailingCommas(blankJsonComments(after)));
    expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp" });
    expect(parsed.mcpServers["vibe-atlas"]).toEqual({ type: "stdio", ...SERVER, env: { X: "1" }, disabled: false, enabledTools: ["show_map"], timeout: 30, connectTimeout: 5000 });
    expect(DROID_KEEP).toContain("connectTimeout");
    output = "";
    expect(await run("droid", { env: { ...desktopEnv(), FACTORY_HOME_OVERRIDE: path.dirname(path.dirname(custom)) } })).toBe(0);
    expect(output).toContain("nothing to change");
    output = "";
    expect(await run("droid", { env: { ...desktopEnv(), FACTORY_HOME_OVERRIDE: path.dirname(path.dirname(custom)) }, action: "remove" })).toBe(0);
    const removed = fs.readFileSync(custom, "utf8");
    expect(removed).not.toContain("vibe-atlas");
    expect(removed).toContain("// my Factory Droid servers");
    expect(JSON.parse(blankTrailingCommas(blankJsonComments(removed))).mcpServers.github).toEqual({ command: "gh-mcp" });
    // ${NAME} is expanded in env values, headers and OAuth client fields only, not in command or args: a path with ${ is written as is.
    const dollar = { ...input(), script: "/home/ana/${HOME}/vibe-atlas/backend/dist/index.js" };
    expect(await run("droid", { env: { ...desktopEnv(), FACTORY_HOME_OVERRIDE: path.join(home, "droid-dollar") }, input: dollar })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "droid-dollar", ".factory", "mcp.json"), "utf8")).mcpServers["vibe-atlas"].args).toContain("/home/ana/${HOME}/vibe-atlas/backend/dist/index.js");
  });

  test("jcode: servers in ~/.jcode/mcp.json (JCODE_HOME moves it); user keys kept; an mcpServers file is edited there; ${ refused", async () => {
    output = "";
    expect(await run("jcode")).toBe(0);
    const file = path.join(home, ".jcode", "mcp.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ servers: { "vibe-atlas": SERVER } });
    expect(output).toContain("--- /dev/null\n+++ " + file);
    expect(output).toContain("jcode's user MCP file");
    expect(output).toContain("recap --agent jcode");
    expect(output).toContain("inline applets");
    output = "";
    expect(await run("jcode")).toBe(0);
    expect(output).toContain("nothing to change");
    // JCODE_HOME moves the home folder (used as given).
    const moved = path.join(home, "jcode-home");
    expect(await run("jcode", { env: { JCODE_HOME: moved } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(moved, "mcp.json"), "utf8")).servers["vibe-atlas"]).toEqual(SERVER);
    // The user's keys on the entry are kept; a file spelled with the mcpServers alias is edited there, not given a second key.
    const alias = path.join(home, "jc-alias", "mcp.json");
    fs.mkdirSync(path.dirname(alias), { recursive: true });
    fs.writeFileSync(alias, `{\n  "mcpServers": {\n    "vibe-atlas": { "command": "node", "args": ["/old/index.js"], "shared": false, "env": { "X": "1" }, "timeout_secs": 60 },\n    "github": { "command": "gh-mcp" }\n  }\n}\n`);
    expect(await run("jcode", { env: { JCODE_HOME: path.dirname(alias) } })).toBe(0);
    const parsed = JSON.parse(fs.readFileSync(alias, "utf8"));
    expect(parsed.servers).toBeUndefined();
    expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp" });
    expect(parsed.mcpServers["vibe-atlas"]).toEqual({ ...SERVER, shared: false, env: { X: "1" }, timeout_secs: 60 });
    output = "";
    expect(await run("jcode", { env: { JCODE_HOME: path.dirname(alias) } })).toBe(0);
    expect(output).toContain("nothing to change");
    output = "";
    expect(await run("jcode", { env: { JCODE_HOME: path.dirname(alias) }, action: "remove" })).toBe(0);
    expect(JSON.parse(fs.readFileSync(alias, "utf8")).mcpServers["vibe-atlas"]).toBeUndefined();
    // jcode expands ${VAR} in command and args: a path with ${ is refused and nothing is written.
    const dollar = { ...input(), script: "/home/ana/${HOME}/vibe-atlas/backend/dist/index.js" };
    output = "";
    expect(await run("jcode", { env: { JCODE_HOME: path.join(home, "jc-dollar") }, input: dollar })).toBe(1);
    expect(output).toContain("jcode expands ${VAR}");
    expect(fs.existsSync(path.join(home, "jc-dollar", "mcp.json"))).toBe(false);
  });

  test("codewhale: the user's keys on the entry are kept; an mcpServers file is edited there (the alias Codewhale reads)", async () => {
    const file = path.join(home, "cw2", "mcp.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `{\n  "servers": {\n    "vibe-atlas": {\n      "command": "node",\n      "args": ["/old/index.js"],\n      "disabled": true,\n      "enabled_tools": ["show_atlas"],\n      "env": { "X": "1" }\n    }\n  }\n}\n`);
    expect(await run("codewhale", { env: { CODEWHALE_HOME: path.dirname(file) } })).toBe(0);
    const entry = JSON.parse(fs.readFileSync(file, "utf8")).servers["vibe-atlas"];
    expect(entry.disabled).toBe(true);
    expect(entry.enabled_tools).toEqual(["show_atlas"]);
    expect(entry.env).toEqual({ X: "1" });
    expect([entry.command, ...entry.args]).toEqual([SERVER.command, ...SERVER.args]);
    output = "";
    expect(await run("codewhale", { env: { CODEWHALE_HOME: path.dirname(file) } })).toBe(0);
    expect(output).toContain("nothing to change");
    // A file spelled with the mcpServers alias is updated there, not given a second key.
    const alias = path.join(home, "cw3", "mcp.json");
    fs.mkdirSync(path.dirname(alias), { recursive: true });
    fs.writeFileSync(alias, `{\n  "mcpServers": {\n    "github": { "command": "gh-mcp" }\n  }\n}\n`);
    expect(await run("codewhale", { env: { CODEWHALE_HOME: path.dirname(alias) } })).toBe(0);
    const parsed = JSON.parse(fs.readFileSync(alias, "utf8"));
    expect(parsed.servers).toBeUndefined();
    expect(parsed.mcpServers.github).toEqual({ command: "gh-mcp" });
    expect(parsed.mcpServers["vibe-atlas"]).toEqual(SERVER);
    output = "";
    expect(await run("codewhale", { env: { CODEWHALE_HOME: path.dirname(alias) }, action: "remove" })).toBe(0);
    expect(JSON.parse(fs.readFileSync(alias, "utf8")).mcpServers["vibe-atlas"]).toBeUndefined();
    // CODEWHALE_MCP_CONFIG names the file instead.
    const custom = path.join(home, "cw-custom", "custom-mcp.json");
    expect(await run("codewhale", { env: { CODEWHALE_MCP_CONFIG: custom } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(custom, "utf8")).servers["vibe-atlas"]).toEqual(SERVER);
  });

  test("amazon-q: writes ~/.aws/amazonq/mcp.json; the keys q mcp add itself sets on an entry are kept and count as unchanged", async () => {
    const file = path.join(home, ".aws", "amazonq", "mcp.json");
    expect(await run("amazon-q")).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"]).toEqual(SERVER);
    expect(output).toContain("vibe-atlas recap --agent amazon-q");
    expect(output).toContain("draws no MCP Apps views");
    // An entry q mcp add wrote (env, timeout, disabled) in front of the same command: nothing to change.
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { "vibe-atlas": { ...SERVER, env: {}, timeout: 120000, disabled: false } } }, null, 2) + "\n");
    output = "";
    expect(await run("amazon-q")).toBe(0);
    expect(output).toContain("nothing to change");
    // The user disabled it: kept on update.
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { "vibe-atlas": { command: "node", args: ["/old/index.js"], disabled: true, timeout: 5000 } } }, null, 2) + "\n");
    output = "";
    expect(await run("amazon-q")).toBe(0);
    const entry = JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"];
    expect(entry).toEqual({ ...SERVER, disabled: true, timeout: 5000 });
  });

  test("crush: the user's own keys on the entry are kept on update; a $ in a path is written so Crush's expansion gives it back", async () => {
    const file = path.join(home, "c", "crush.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `{\n  "mcp": {\n    "vibe-atlas": {\n      "type": "stdio",\n      "command": "node",\n      "args": ["/old/index.js"],\n      "timeout": 60,\n      "disabled_tools": ["show_atlas"]\n    }\n  }\n}\n`);
    const script = "/home/ana/$work/`atlas`\\$x/index.js";
    expect(await run("crush", { env: { CRUSH_GLOBAL_CONFIG: path.dirname(file) }, input: { ...input(), script } })).toBe(0);
    const entry = JSON.parse(fs.readFileSync(file, "utf8")).mcp["vibe-atlas"];
    expect(entry.timeout).toBe(60);
    expect(entry.disabled_tools).toEqual(["show_atlas"]);
    expect(entry.args[0]).toBe("/home/ana/\\$work/\\`atlas\\`\\\\\\$x/index.js");
    output = "";
    expect(await run("crush", { env: { CRUSH_GLOBAL_CONFIG: path.dirname(file) }, input: { ...input(), script } })).toBe(0);
    expect(output).toContain("nothing to change");
  });

  test("vibe: $VIBE_HOME is followed; a stale entry keeps its comments and the user's keys; remove gives the file back byte for byte", async () => {
    const vibeHome = path.join(home, "vibe-cfg");
    const file = path.join(vibeHome, "config.toml");
    fs.mkdirSync(vibeHome, { recursive: true });
    const before = `# my vibe config\nactive_model = "devstral-small"\n\n# a remote server\n[[mcp_servers]]\nname = "github"\ntransport = "http"\nurl = "https://mcp.example.com"\n\n# Atlas\n[[mcp_servers]]\nname = "vibe-atlas"\ntransport = "stdio"\ncommand = "node"   # was\nargs = ["/old/index.js"]\ndisabled = true\n`;
    fs.writeFileSync(file, before);
    output = "";
    expect(await run("vibe", { env: { ...desktopEnv(), VIBE_HOME: vibeHome } })).toBe(0);
    const after = fs.readFileSync(file, "utf8");
    expect(after).toBe(`# my vibe config\nactive_model = "devstral-small"\n\n# a remote server\n[[mcp_servers]]\nname = "github"\ntransport = "http"\nurl = "https://mcp.example.com"\n\n# Atlas\n[[mcp_servers]]\nname = "vibe-atlas"\ntransport = "stdio"\ncommand = "node"   # was\nargs = [${SERVER.args.map((a) => JSON.stringify(a)).join(", ")}]\ndisabled = true\n`);
    expect(output).toContain("vibe-atlas recap --agent vibe");
    expect(output).toContain("draws no MCP Apps views");
    expect(fs.existsSync(path.join(home, ".vibe"))).toBe(false);
    output = "";
    expect(await run("vibe", { env: { ...desktopEnv(), VIBE_HOME: vibeHome } })).toBe(0);
    expect(output).toContain("nothing to change");
    expect(await run("vibe", { env: { ...desktopEnv(), VIBE_HOME: vibeHome }, action: "remove" })).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe(`# my vibe config\nactive_model = "devstral-small"\n\n# a remote server\n[[mcp_servers]]\nname = "github"\ntransport = "http"\nurl = "https://mcp.example.com"\n\n# Atlas\n`);
    // No VIBE_HOME: ~/.vibe/config.toml.
    expect(await run("vibe")).toBe(0);
    expect(fs.readFileSync(path.join(home, ".vibe", "config.toml"), "utf8")).toContain("[[mcp_servers]]");
  });

  test("reasonix: $REASONIX_HOME is followed; a stale entry keeps its comments and the user's keys; remove gives the file back byte for byte", async () => {
    const rxHome = path.join(home, "rx-cfg");
    const file = path.join(rxHome, "config.toml");
    fs.mkdirSync(rxHome, { recursive: true });
    const before = `# my reasonix config\n[ui]\ntheme = "auto"\n\n# a remote server\n[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n\n# Atlas\n[[plugins]]\nname = "vibe-atlas"\ncommand = "node"   # was\nargs = ["/old/index.js"]\ntype = "stdio"\nauto_start = false\n`;
    fs.writeFileSync(file, before);
    output = "";
    expect(await run("reasonix", { env: { ...desktopEnv(), REASONIX_HOME: rxHome } })).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe(`# my reasonix config\n[ui]\ntheme = "auto"\n\n# a remote server\n[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n\n# Atlas\n[[plugins]]\nname = "vibe-atlas"\ncommand = "node"   # was\nargs = [${SERVER.args.map((a) => JSON.stringify(a)).join(", ")}]\ntype = "stdio"\nauto_start = false\n`);
    expect(output).toContain("reasonix mcp list");
    expect(output).toContain("vibe-atlas recap --agent reasonix");
    expect(output).toContain("draws no MCP Apps views");
    expect(fs.existsSync(path.join(home, ".reasonix"))).toBe(false);
    expect(fs.existsSync(path.join(desktopEnv().APPDATA, "reasonix"))).toBe(false);
    output = "";
    expect(await run("reasonix", { env: { ...desktopEnv(), REASONIX_HOME: rxHome } })).toBe(0);
    expect(output).toContain("nothing to change");
    expect(await run("reasonix", { env: { ...desktopEnv(), REASONIX_HOME: rxHome }, action: "remove" })).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe(`# my reasonix config\n[ui]\ntheme = "auto"\n\n# a remote server\n[[plugins]]\nname = "github"\ncommand = "gh-mcp"\nargs = []\n\n# Atlas\n`);
    // No REASONIX_HOME: ~/.reasonix/config.toml (a fresh file with only the [[plugins]] block).
    expect(await run("reasonix")).toBe(0);
    const fresh = fs.readFileSync(path.join(process.platform === "win32" ? path.join(desktopEnv().APPDATA, "reasonix") : path.join(home, ".reasonix"), "config.toml"), "utf8");
    expect(fresh).toContain(`[[plugins]]\nname = "vibe-atlas"\ncommand = "node"\nargs = [${SERVER.args.map((a) => JSON.stringify(a)).join(", ")}]\n`);
  });

  /** A stand-in for the claude CLI: does what `claude mcp add-json` / `remove --scope user` do to the file (measured with 2.1.351). */
  function fakeClaude(calls: string[][], file: () => string): ClaudeCli {
    return {
      find: () => "/fake/bin/claude",
      run: (_exe, args) => {
        calls.push(args);
        const config = fs.existsSync(file()) ? JSON.parse(fs.readFileSync(file(), "utf8")) : {};
        const servers = (config.mcpServers ??= {});
        if (args[1] === "add-json") {
          if (servers[args[4]!]) return { status: 1, stdout: "", stderr: `MCP server ${args[4]} already exists in user config` };
          servers[args[4]!] = JSON.parse(args[5]!);
        } else if (args[1] === "remove") {
          if (!servers[args[4]!]) return { status: 1, stdout: "", stderr: "No MCP server" };
          delete servers[args[4]!];
        }
        fs.writeFileSync(file(), JSON.stringify({ firstStartTime: "x", ...config }, null, 2));
        return { status: 0, stdout: "", stderr: "" };
      },
    };
  }

  test("Claude Code with its CLI: claude mcp add-json --scope user, a stale entry removed first, remove through claude mcp remove", async () => {
    const calls: string[][] = [];
    const claude = fakeClaude(calls, files["claude-code"]);
    expect(await run("claude-code", { claude })).toBe(0);
    expect(calls).toEqual([["mcp", "add-json", "--scope", "user", "vibe-atlas", JSON.stringify({ type: "stdio", ...SERVER })]]);
    expect(output).toContain("Claude Code's own command makes the change (claude mcp add-json --scope user vibe-atlas)");
    calls.length = 0;
    expect(await run("claude-code", { claude })).toBe(0);
    expect(calls).toEqual([]);
    const moved = { ...input(), script: "/home/ana/moved/index.js" };
    expect(await run("claude-code", { claude, input: moved })).toBe(0);
    expect(calls.map((c) => c.slice(0, 2).join(" "))).toEqual(["mcp remove", "mcp add-json"]);
    expect(backups(files["claude-code"]())).toHaveLength(1);
    calls.length = 0;
    expect(await run("claude-code", { claude, action: "remove" })).toBe(0);
    expect(calls).toEqual([["mcp", "remove", "--scope", "user", "vibe-atlas"]]);
  });

  test("Claude Code: a failing CLI is reported, the backup named; a malformed ~/.claude.json never reaches the CLI", async () => {
    const file = files["claude-code"]();
    fs.writeFileSync(file, `{"mcpServers": {}}`);
    const failing: ClaudeCli = { find: () => "/fake/bin/claude", run: () => ({ status: 1, stdout: "", stderr: "boom" }) };
    expect(await run("claude-code", { claude: failing })).toBe(1);
    expect(output).toContain("failed (exit 1): boom");
    expect(output).toContain("The original is in");
    const calls: string[][] = [];
    fs.writeFileSync(file, `{"mcpServers": `);
    expect(await run("claude-code", { claude: fakeClaude(calls, () => file) })).toBe(1);
    expect(calls).toEqual([]);
  });

  test("Claude Code: a local-scope entry that wins in one folder is pointed out", async () => {
    fs.writeFileSync(files["claude-code"](), JSON.stringify({ projects: { "/home/ana/clone": { mcpServers: { "vibe-atlas": { command: "old" } } } } }));
    expect(await run("claude-code")).toBe(0);
    expect(output).toContain("/home/ana/clone  (remove it there with: claude mcp remove --scope local vibe-atlas)");
  });

  test("the built CLI: --write without a terminal or --yes writes nothing; with --yes it writes; --remove undoes it", () => {
    // HOME (USERPROFILE on Windows) is the temporary one and PATH has no claude, so nothing real is touched.
    const env = { HOME: home, USERPROFILE: home, ...desktopEnv(), PATH: path.join(home, "empty-bin"), SystemRoot: process.env.SystemRoot };
    const cli = (...args: string[]) => spawnSync(process.execPath, [ENTRY, "setup", ...args, project], { env, encoding: "utf8" });
    const dry = cli("--write", "gemini");
    expect(dry.status).toBe(1);
    expect(dry.stdout).toContain(`+++ ${path.join(home, ".gemini", "settings.json")}`);
    expect(fs.existsSync(path.join(home, ".gemini"))).toBe(false);
    expect(cli("--write", "gemini", "--yes").status).toBe(0);
    const config = JSON.parse(fs.readFileSync(path.join(home, ".gemini", "settings.json"), "utf8"));
    expect(config.mcpServers["vibe-atlas"].args).toEqual([path.resolve(ENTRY), "--stdio", "--live"]);
    expect(cli("--write", "claude-code", "--yes").stdout).toContain("the file was edited directly");
    expect(JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8")).mcpServers["vibe-atlas"].type).toBe("stdio");
    expect(cli("--remove", "gemini", "--yes").status).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, ".gemini", "settings.json"), "utf8"))).toEqual({ mcpServers: {} });
    // Aider has no MCP client: named, writes nothing, says so (exit 0).
    const aider = cli("--write", "aider");
    expect(aider.status).toBe(0);
    expect(aider.stdout).toContain("Aider has no MCP client");
    // Copilot CLI: ~/.copilot/mcp-config.json, written and taken out again; the root .mcp.json only with the flag.
    expect(cli("--write", "copilot").status).toBe(1);
    expect(fs.existsSync(path.join(home, ".copilot"))).toBe(false);
    expect(cli("--write", "copilot", "--yes").stdout).toContain("vibe-atlas recap --agent copilot");
    const cp = JSON.parse(fs.readFileSync(files.copilot(), "utf8")).mcpServers["vibe-atlas"];
    // The PATH here has no node, so the command is this Node.
    expect({ ...cp, command: fs.realpathSync(cp.command) }).toEqual({ type: "local", command: fs.realpathSync(process.execPath), args: [path.resolve(ENTRY), "--stdio", "--live"], tools: ["*"] });
    expect(cli("--remove", "copilot", "--yes").status).toBe(0);
    expect(JSON.parse(fs.readFileSync(files.copilot(), "utf8"))).toEqual({ mcpServers: {} });
    expect(cli("--write", "vscode", "--vscode-file", "root", "--yes").status).toBe(0);
    expect(fs.existsSync(path.join(project, ".vscode"))).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(project, ".mcp.json"), "utf8")).mcpServers["vibe-atlas"].args.at(-1)).toBe(project);
    expect(cli("--remove", "vscode", "--vscode-file", "root", "--yes").status).toBe(0);
    expect(cli("--write", "cursor", "--vscode-file", "root").status).toBe(2);
    // OpenCode: the project's opencode.json, written and taken out again.
    expect(cli("--write", "opencode", "--yes").status).toBe(0);
    const oc = JSON.parse(fs.readFileSync(path.join(project, "opencode.json"), "utf8"));
    expect(oc.mcp["vibe-atlas"].command.slice(1)).toEqual([path.resolve(ENTRY), "--stdio", "--live", "--root", project]);
    expect(cli("--write", "opencode", "--yes").stdout).toContain("nothing to change");
    expect(cli("--remove", "opencode", "--yes").status).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(project, "opencode.json"), "utf8"))).toEqual({ mcp: {} });
  }, 30000);

  test("the built CLI: Cline's file, written with --yes, run again, taken out again", () => {
    const env = { HOME: home, USERPROFILE: home, ...desktopEnv(), PATH: path.join(home, "empty-bin"), SystemRoot: process.env.SystemRoot };
    const cli = (...args: string[]) => spawnSync(process.execPath, [ENTRY, "setup", ...args, project], { env, encoding: "utf8" });
    // Cline: ~/.cline/data/settings/cline_mcp_settings.json; --editor code makes VS Code's own (3.x) file.
    expect(cli("--write", "cline").status).toBe(1);
    expect(fs.existsSync(path.join(home, ".cline"))).toBe(false);
    expect(cli("--write", "cline", "--yes").stdout).toContain("vibe-atlas recap --agent cline");
    const cl = JSON.parse(fs.readFileSync(files.cline(), "utf8")).mcpServers["vibe-atlas"];
    expect({ ...cl, command: fs.realpathSync(cl.command) }).toEqual({ type: "stdio", command: fs.realpathSync(process.execPath), args: [path.resolve(ENTRY), "--stdio", "--live", "--root", project] });
    expect(cli("--write", "cline", "--yes").stdout).toContain("nothing to change");
    expect(cli("--write", "cline", "--editor", "zed").status).toBe(2);
    expect(cli("--write", "cline", "--editor", "code", "--yes").status).toBe(0);
    expect(cli("--remove", "cline", "--yes").status).toBe(0);
    expect(JSON.parse(fs.readFileSync(files.cline(), "utf8"))).toEqual({ mcpServers: {} });
    expect(cli("--remove", "cline", "--editor", "code", "--yes").status).toBe(0);
  }, 20000);

  test("the built CLI: Roo Code's and Kilo Code's files, written with --yes, run again, taken out again; --editor goes with --global", () => {
    const env = { HOME: home, USERPROFILE: home, ...desktopEnv(), PATH: path.join(home, "empty-bin"), SystemRoot: process.env.SystemRoot };
    const cli = (...args: string[]) => spawnSync(process.execPath, [ENTRY, "setup", ...args, project], { env, encoding: "utf8" });
    expect(cli("--write", "roo").status).toBe(1);
    expect(fs.existsSync(path.dirname(files.roo()))).toBe(false);
    expect(cli("--write", "roo", "--yes").stdout).toContain("vibe-atlas recap --agent roo");
    const roo = JSON.parse(fs.readFileSync(files.roo(), "utf8")).mcpServers["vibe-atlas"];
    expect({ ...roo, command: fs.realpathSync(roo.command) }).toEqual({ type: "stdio", command: fs.realpathSync(process.execPath), args: [path.resolve(ENTRY), "--stdio", "--live", "--root", project] });
    expect(cli("--write", "roo", "--yes").stdout).toContain("nothing to change");
    expect(cli("--write", "roo", "--editor", "code", "--yes").status).toBe(2);
    expect(cli("--write", "roo", "--global", "--editor", "shared", "--yes").status).toBe(2);
    expect(cli("--remove", "roo", "--yes").status).toBe(0);
    expect(JSON.parse(fs.readFileSync(files.roo(), "utf8"))).toEqual({ mcpServers: {} });
    expect(cli("--write", "kilo", "--yes").stdout).toContain("vibe-atlas recap --agent kilo");
    const kilo = JSON.parse(fs.readFileSync(files.kilo(), "utf8")).mcp["vibe-atlas"];
    expect(kilo.enabled).toBe(true);
    expect(fs.realpathSync(kilo.command[0])).toBe(fs.realpathSync(process.execPath));
    expect(kilo.command.slice(1)).toEqual([path.resolve(ENTRY), "--stdio", "--live", "--root", project]);
    expect(cli("--write", "kilo", "--yes").stdout).toContain("nothing to change");
    expect(cli("--remove", "kilo", "--yes").status).toBe(0);
    expect(cli("--remove", "kilo", "--yes").stdout).toContain("nothing to remove");
  }, 30000);

  test("the built CLI: Continue's block file, written with --yes, run again, taken out again (the file goes); --global writes the user's", () => {
    const env = { HOME: home, USERPROFILE: home, ...desktopEnv(), PATH: path.join(home, "empty-bin"), SystemRoot: process.env.SystemRoot };
    const cli = (...args: string[]) => spawnSync(process.execPath, [ENTRY, "setup", ...args, project], { env, encoding: "utf8" });
    expect(cli("--write", "continue").status).toBe(1);
    expect(fs.existsSync(path.dirname(files.continue()))).toBe(false);
    expect(cli("--write", "continue", "--yes").stdout).toContain("vibe-atlas recap --agent continue");
    expect(fs.readFileSync(files.continue(), "utf8")).toContain("name: Vibe Atlas");
    expect(cli("--write", "continue", "--yes").stdout).toContain("nothing to change");
    expect(cli("--write", "continue", "--editor", "code", "--yes").status).toBe(2);
    expect(cli("--remove", "continue", "--yes").status).toBe(0);
    expect(fs.existsSync(files.continue())).toBe(false);
    expect(cli("--write", "continue", "--global", "--yes").status).toBe(0);
    expect(fs.existsSync(path.join(home, ".continue", "mcpServers", "vibe-atlas.yaml"))).toBe(true);
    expect(cli("--remove", "continue", "--global", "--yes").status).toBe(0);
  }, 30000);

  test("the built CLI: claude-desktop and vscode, written with --yes, run again, removed", () => {
    const env = { HOME: home, USERPROFILE: home, ...desktopEnv(), PATH: path.join(home, "empty-bin"), SystemRoot: process.env.SystemRoot };
    const cli = (...args: string[]) => spawnSync(process.execPath, [ENTRY, "setup", ...args, project], { env, encoding: "utf8" });
    const server = { command: process.execPath, args: [path.resolve(ENTRY), "--stdio", "--live", "--root", project] };
    for (const [agent, key, extra] of [["claude-desktop", "mcpServers", {}], ["vscode", "servers", { type: "stdio" }]] as const) {
      const file = files[agent]();
      const dry = cli("--write", agent);
      expect(dry.status).toBe(1);
      expect(fs.existsSync(file)).toBe(false);
      const wrote = cli("--write", agent, "--yes");
      expect(wrote.status).toBe(0);
      const entry = JSON.parse(fs.readFileSync(file, "utf8"))[key]["vibe-atlas"];
      // The PATH here has no node, so the absolute Node is this one (or the PATH entry that is it).
      expect({ ...entry, command: fs.realpathSync(entry.command) }).toEqual({ ...extra, ...server, command: fs.realpathSync(server.command) });
      expect(cli("--write", agent, "--yes").stdout).toContain("nothing to change");
      expect(cli("--remove", agent, "--yes").status).toBe(0);
      expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ [key]: {} });
      expect(backups(file)).toHaveLength(1);
    }
    expect(cli("--write", "vscode", "--global").stdout).toContain("code --add-mcp");
  }, 30_000); // nine built-CLI spawns in one test: 5 s is not enough under load
});

describe("setup: the printed Claude Desktop and VS Code entries", () => {
  test("each host's file, the project's entry as one JSON member, and VS Code's own code --add-mcp line", () => {
    const text = setupText(posix);
    expect(text).toContain(`"mcpServers" in ~/.config/Claude/claude_desktop_config.json`);
    expect(setupText({ ...posix, platform: "darwin" })).toContain("~/Library/Application Support/Claude/claude_desktop_config.json");
    expect(setupText(win)).toContain("%APPDATA%\\Claude\\claude_desktop_config.json");
    expect(text).toContain(`"servers" in /home/ana/work/shop/.vscode/mcp.json`);
    // Two spaces in: the Cursor file's own member is deeper.
    const lines = text.split("\n").filter((l) => l.startsWith(`  "vibe-atlas":`));
    expect(lines).toHaveLength(17);
    expect(JSON.parse(`{${lines[0]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("deepcode", posix));
    expect(JSON.parse(`{${lines[1]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("jcode", posix));
    expect(JSON.parse(`{${lines[2]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("qoder", posix));
    expect(JSON.parse(`{${lines[3]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("qodercn", posix));
    expect(JSON.parse(`{${lines[4]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("droid", posix));
    expect(JSON.parse(`{${lines[5]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("devin", posix));
    expect(JSON.parse(`{${lines[6]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("omp", posix));
    expect(JSON.parse(`{${lines[7]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("forge", posix));
    expect(JSON.parse(`{${lines[8]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("opencode", posix));
    expect(JSON.parse(`{${lines[9]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("mimocode", posix));
    expect(JSON.parse(`{${lines[10]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("copilot", posix));
    expect(JSON.parse(`{${lines[11]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("cline", posix));
    expect(JSON.parse(`{${lines[12]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("roo", posix));
    expect(JSON.parse(`{${lines[13]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("kilo", posix));
    expect(JSON.parse(`{${lines[14]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("zed", posix));
    expect(JSON.parse(`{${lines[15]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("claude-desktop", posix));
    expect(JSON.parse(`{${lines[16]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("vscode", posix));
    expect(text).toContain("recap --agent droid");
    expect(text).toContain("recap --agent devin");
    expect(text).toContain(`"mcp" in /home/ana/work/shop/mimocode.json`);
    expect(setupText(win)).toContain(`"mcp" in C:\\work\\shop\\mimocode.json`);
    expect(text).toContain("recap --agent mimocode");
    // Zed: the project's file, the user's, and what it does not draw.
    expect(text).toContain(`"context_servers" in /home/ana/work/shop/.zed/settings.json (every project: ~/.config/zed/settings.json, setup --write zed --global)`);
    expect(setupText(win)).toContain(`"context_servers" in C:\\work\\shop\\.zed\\settings.json (every project: %APPDATA%\\Zed\\settings.json`);
    expect(text).toContain("recap --agent zed");
    // Continue: the block file, project and user, the YAML to paste, and that cn reads config.yaml.
    expect(text).toContain("save this as /home/ana/work/shop/.continue/mcpServers/vibe-atlas.yaml (every project: ~/.continue/mcpServers/vibe-atlas.yaml, setup --write continue --global)");
    expect(setupText(win)).toContain("save this as C:\\work\\shop\\.continue\\mcpServers\\vibe-atlas.yaml (every project: %USERPROFILE%\\.continue\\mcpServers\\vibe-atlas.yaml");
    expect(text).toContain("  name: Vibe Atlas\n  version: 0.0.1\n  schema: v1\n  mcpServers:\n    - name: vibe-atlas\n");
    expect(text).toContain("cn command line reads config.yaml");
    expect(text).toContain("recap --agent continue");
    // Roo Code and Kilo Code: the project's file, the user's, and what they do not draw.
    expect(text).toContain(`"mcpServers" in /home/ana/work/shop/.roo/mcp.json`);
    expect(setupText(win)).toContain(`"mcpServers" in C:\\work\\shop\\.roo\\mcp.json`);
    expect(text).toContain(`"mcp" in /home/ana/work/shop/kilo.json`);
    expect(setupText(win)).toContain(`"mcp" in C:\\work\\shop\\kilo.json`);
    expect(text).toContain("Roo Code's chat does not draw the map");
    expect(text).toContain("Kilo Code does not draw the map");
    expect(text).toContain("recap --agent roo /home/ana/work/shop");
    expect(text).toContain("recap --agent kilo /home/ana/work/shop");
    expect(text).toContain("setup --write roo --global");
    expect(text).toContain("setup --write kilo --global");
    expect(text).toContain(`"mcpServers" in ~/.cline/data/settings/cline_mcp_settings.json`);
    expect(text).toContain("~/.config/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json");
    expect(setupText({ ...posix, platform: "darwin" })).toContain("~/Library/Application Support/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json");
    expect(setupText(win)).toContain("%APPDATA%\\Code\\User\\globalStorage\\saoudrizwan.claude-dev\\settings\\cline_mcp_settings.json");
    expect(text).toContain("Cline's chat does not draw the map");
    expect(text).toContain("recap --agent cline /home/ana/work/shop");
    expect(text).toContain(`"mcpServers" in ~/.copilot/mcp-config.json ($COPILOT_HOME/mcp-config.json when set)`);
    expect(text).toContain("Copilot CLI's terminal does not draw the map");
    expect(text).toContain("recap --agent copilot /home/ana/work/shop");
    expect(text).toContain("setup --write vscode --vscode-file root");
    expect(text).toContain(`"mcp" in /home/ana/work/shop/opencode.json`);
    expect(setupText(win)).toContain(`"mcp" in C:\\work\\shop\\opencode.json`);
    expect(text).toContain("OpenCode's terminal does not draw the map");
    expect(text).toContain("recap --agent opencode /home/ana/work/shop");
    // Deep Code CLI: the mcpServers entry in ~/.deepcode/settings.json; no CLI subcommand exists.
    expect(text).toContain('add this to "mcpServers" in ~/.deepcode/settings.json');
    expect(setupText(win)).toContain('add this to "mcpServers" in ~/.deepcode/settings.json');
    const deepLines = text.split("\n");
    const deepAt = deepLines.findIndex((l) => l.startsWith("Deep Code CLI, for every project:"));
    expect(deepAt).toBeGreaterThan(0);
    expect(JSON.parse(`{${deepLines[deepAt + 1]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("deepcode", posix));
    expect(deepLines[deepAt + 1]!.trim()).toBe(`"vibe-atlas": ${JSON.stringify({ command: "node", args: [posix.script, "--stdio", "--live"] })}`);
    expect(text).toContain("Deep Code CLI users can recap too: ");
    expect(text).toContain("recap --agent deepcode /home/ana/work/shop");
    expect(text).not.toContain("deepcode mcp add");
    // jcode: the servers entry in ~/.jcode/mcp.json; no CLI subcommand exists; MCP-UI applets draw the map.
    expect(text).toContain("jcode, for every project (written to ~/.jcode/mcp.json, $JCODE_HOME/mcp.json when set), setup --write jcode does it:");
    expect(setupText(win)).toContain("jcode, for every project (written to ~/.jcode/mcp.json, $JCODE_HOME/mcp.json when set), setup --write jcode does it:");
    const jcLines = text.split("\n");
    const jcAt = jcLines.findIndex((l) => l.startsWith("jcode, for every project"));
    expect(jcAt).toBeGreaterThan(0);
    expect(JSON.parse(`{${jcLines[jcAt + 1]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("jcode", posix));
    expect(jcLines[jcAt + 1]!.trim()).toBe(`"vibe-atlas": ${JSON.stringify({ command: "node", args: [posix.script, "--stdio", "--live"] })}`);
    expect(text).toContain("jcode users can recap too: ");
    expect(text).toContain("recap --agent jcode /home/ana/work/shop");
    expect(text).toContain("inline applets");
    // Qoder CLI: the mcpServers entry in ~/.qoder/settings.json; no mcp add command; no MCP Apps views.
    expect(text).toContain("Qoder CLI, for every project (written to ~/.qoder/settings.json, $QODER_CONFIG_DIR/settings.json when set, $QODER_CLI_HOME/.qoder/settings.json when QODER_CLI_HOME is set):");
    expect(setupText(win)).toContain("Qoder CLI, for every project (written to ~/.qoder/settings.json, $QODER_CONFIG_DIR/settings.json when set, $QODER_CLI_HOME/.qoder/settings.json when QODER_CLI_HOME is set):");
    const qdLines = text.split("\n");
    const qdAt = qdLines.findIndex((l) => l.startsWith("Qoder CLI, for every project"));
    expect(qdAt).toBeGreaterThan(0);
    expect(JSON.parse(`{${qdLines[qdAt + 2]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("qoder", posix));
    expect(qdLines[qdAt + 2]!.trim()).toBe(`"vibe-atlas": ${JSON.stringify({ command: "node", args: [posix.script, "--stdio", "--live"] })}`);
    expect(text).toContain("Qoder CLI users can recap too: ");
    expect(text).toContain("recap --agent qoder /home/ana/work/shop");
    expect(text).not.toContain("qodercli mcp add");
    expect(text).toContain("qodercli mcp list");
    // Qoder CLI CN: the mcpServers entry in ~/.qoder-cn/settings.json; no mcp add command; no MCP Apps views.
    expect(text).toContain("Qoder CLI CN, for every project (written to ~/.qoder-cn/settings.json, $QODERCN_CONFIG_DIR/settings.json when set, $QODERCN_CLI_HOME/.qoder-cn/settings.json when QODERCN_CLI_HOME is set):");
    expect(setupText(win)).toContain("Qoder CLI CN, for every project (written to ~/.qoder-cn/settings.json, $QODERCN_CONFIG_DIR/settings.json when set, $QODERCN_CLI_HOME/.qoder-cn/settings.json when QODERCN_CLI_HOME is set):");
    const qcnLines = text.split("\n");
    const qcnAt = qcnLines.findIndex((l) => l.startsWith("Qoder CLI CN, for every project"));
    expect(qcnAt).toBeGreaterThan(0);
    expect(JSON.parse(`{${qcnLines[qcnAt + 2]!.trim()}}`)["vibe-atlas"]).toEqual(entryFor("qodercn", posix));
    expect(qcnLines[qcnAt + 2]!.trim()).toBe(`"vibe-atlas": ${JSON.stringify({ command: "node", args: [posix.script, "--stdio", "--live"] })}`);
    expect(text).toContain("Qoder CLI CN users can recap too: ");
    expect(text).toContain("recap --agent qodercn /home/ana/work/shop");
    expect(text).not.toContain("qoderclicn mcp add");
    expect(text).toContain("qoderclicn mcp list");
    const add = text.split("\n").find((l) => l.includes("code --add-mcp"))!;
    expect(add.trim()).toBe(`or for every workspace: code --add-mcp '${JSON.stringify({ name: "vibe-atlas", type: "stdio", command: posix.nodeAbsolute, args: [posix.script, "--stdio", "--live"] })}'`);
    expect(text).toContain("claude-desktop");
  });
});

describe("setup: the printed Gemini CLI line", () => {
  test("gemini mcp add --scope user, the server's flags after --, as its docs show", () => {
    const line = setupText(posix).split("\n").find((l) => l.trim().startsWith("gemini mcp add"))!.trim();
    expect(line).toBe("gemini mcp add --scope user vibe-atlas node -- '/home/ana/code/vibe atlas/backend/dist/index.js' --stdio --live");
    expect(setupText(posix)).toContain("setup --write claude-code /home/ana/work/shop");
    const winLine = setupText(win).split("\n").find((l) => l.trim().startsWith("gemini mcp add"))!.trim();
    expect(winLine).toBe('gemini mcp add --scope user vibe-atlas node -- "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js" --stdio --live');
  });

  test("qwen mcp add takes the same form (its handler appends what follows --)", () => {
    const line = setupText(posix).split("\n").find((l) => l.trim().startsWith("qwen mcp add"))!.trim();
    expect(line).toBe("qwen mcp add --scope user vibe-atlas node -- '/home/ana/code/vibe atlas/backend/dist/index.js' --stdio --live");
    expect(setupText(posix)).toContain("recap --agent qwen /home/ana/work/shop");
  });

  test("kimi mcp add: the name, then the command after -- (src/kimi_cli/cli/mcp.py, tag 1.52.0)", () => {
    const line = setupText(posix).split("\n").find((l) => l.trim().startsWith("kimi mcp add"))!.trim();
    expect(line).toBe("kimi mcp add --transport stdio vibe-atlas -- node '/home/ana/code/vibe atlas/backend/dist/index.js' --stdio --live");
    const winLine = setupText(win).split("\n").find((l) => l.trim().startsWith("kimi mcp add"))!.trim();
    expect(winLine).toBe('kimi mcp add --transport stdio vibe-atlas -- node "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js" --stdio --live');
    expect(setupText(posix)).toContain("recap --agent kimi /home/ana/work/shop");
  });

  test("crush: the crushrc line (Bash on every system), and setup --write crush for the JSON", () => {
    const line = setupText(posix).split("\n").find((l) => l.trim().startsWith("mcp add vibe-atlas"))!.trim();
    expect(line).toBe("mcp add vibe-atlas --command node --args '/home/ana/code/vibe atlas/backend/dist/index.js' --args --stdio --args --live");
    const winLine = setupText(win).split("\n").find((l) => l.trim().startsWith("mcp add vibe-atlas"))!.trim();
    expect(winLine).toBe("mcp add vibe-atlas --command node --args 'C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js' --args --stdio --args --live");
    expect(setupText(posix)).toContain("recap --agent crush /home/ana/work/shop");
  });

  test("openhands mcp add: the name, --transport stdio, the command, then its args after -- (mcp_parser.py, tag 1.16.0)", () => {
    const line = setupText(posix).split("\n").find((l) => l.trim().startsWith("openhands mcp add"))!.trim();
    expect(line).toBe("openhands mcp add vibe-atlas --transport stdio node -- '/home/ana/code/vibe atlas/backend/dist/index.js' --stdio --live");
    const winLine = setupText(win).split("\n").find((l) => l.trim().startsWith("openhands mcp add"))!.trim();
    expect(winLine).toBe("openhands mcp add vibe-atlas --transport stdio node -- 'C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js' --stdio --live");
    expect(setupText(posix)).toContain("recap --agent openhands /home/ana/work/shop");
  });

  test("pi mcp add: the name, then the command after -- (src/extensions/mcp/cli.ts, tag v1.11.0)", () => {
    const line = setupText(posix).split("\n").find((l) => l.trim().startsWith("pi mcp add"))!.trim();
    expect(line).toBe("pi mcp add vibe-atlas -- node '/home/ana/code/vibe atlas/backend/dist/index.js' --stdio --live");
    const winLine = setupText(win).split("\n").find((l) => l.trim().startsWith("pi mcp add"))!.trim();
    expect(winLine).toBe('pi mcp add vibe-atlas -- node "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js" --stdio --live');
    expect(setupText(posix)).toContain("recap --agent pi /home/ana/work/shop");
    expect(setupText(posix)).toContain("pi mcp list");
  });

  test("codewhale mcp add: the name, --command, then one --arg per argument (docs/MCP.md, tag v0.10.5)", () => {
    const line = setupText(posix).split("\n").find((l) => l.trim().startsWith("codewhale mcp add"))!.trim();
    expect(line).toBe("codewhale mcp add vibe-atlas --command node --arg '/home/ana/code/vibe atlas/backend/dist/index.js' --arg --stdio --arg --live");
    const winLine = setupText(win).split("\n").find((l) => l.trim().startsWith("codewhale mcp add"))!.trim();
    expect(winLine).toBe('codewhale mcp add vibe-atlas --command node --arg "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js" --arg --stdio --arg --live');
    expect(setupText(posix)).toContain("recap --agent codewhale /home/ana/work/shop");
    expect(setupText(posix)).toContain("$CODEWHALE_HOME/mcp.json");
    expect(setupText(posix)).toContain("/mcp approve");
    expect(setupText(posix)).toContain("Codewhale Desktop and codewhale web draw the map");
  });

  test("forge: the mcpServers entry, and setup --write forge for the file", () => {
    const text = setupText(posix);
    expect(text).toContain(`  "vibe-atlas": {"command":"node","args":["/home/ana/code/vibe atlas/backend/dist/index.js","--stdio","--live"]}`);
    expect(text).toContain("recap --agent forge /home/ana/work/shop");
    expect(text).toContain("setup --write forge");
    const winText = setupText(win);
    expect(winText).toContain(`  "vibe-atlas": ${JSON.stringify({ command: "node", args: [win.script, "--stdio", "--live"] })}`);
  });

  test("freehand mcp add: the name, then --, the command and its arguments", () => {
    const line = setupText(posix).split("\n").find((l) => l.trim().startsWith("freehand mcp add"))!.trim();
    expect(line).toBe("freehand mcp add vibe-atlas -- node '/home/ana/code/vibe atlas/backend/dist/index.js' --stdio --live");
    const winLine = setupText(win).split("\n").find((l) => l.trim().startsWith("freehand mcp add"))!.trim();
    expect(winLine).toBe('freehand mcp add vibe-atlas -- node "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js" --stdio --live');
    expect(setupText(posix)).toContain("recap --agent freehand /home/ana/work/shop");
    expect(setupText(posix)).toContain("$FREEHAND_HOME");
  });

  test("amazon-q: the q mcp add line and setup --write amazon-q", () => {
    const line = setupText(posix).split("\n").find((l) => l.trim().startsWith("q mcp add"))!.trim();
    expect(line).toBe("q mcp add --name vibe-atlas --command node --args '/home/ana/code/vibe atlas/backend/dist/index.js' --args --stdio --args --live");
    const winLine = setupText(win).split("\n").find((l) => l.trim().startsWith("q mcp add"))!.trim();
    expect(winLine).toBe('q mcp add --name vibe-atlas --command node --args "C:\\Users\\Ana Li\\vibe-atlas\\backend\\dist\\index.js" --args --stdio --args --live');
    expect(setupText(posix)).toContain("recap --agent amazon-q /home/ana/work/shop");
    expect(setupText(posix)).toContain("~/.aws/amazonq/mcp.json");
  });

  test("codebuff: the printed lines name the user file and recap --agent codebuff (Codebuff has no mcp add command)", () => {
    const text = setupText(posix);
    expect(text).toContain("Codebuff (Freebuff), for every project (written to ~/.agents/mcp.json");
    expect(text).toContain("setup --write codebuff add it to ~/.agents/mcp.json");
    expect(text).toContain("recap --agent codebuff /home/ana/work/shop");
    expect(text).toContain("Codebuff draws no MCP Apps views");
  });

  test("crushLiteral: $, backquotes and backslashes before them escaped; anything else as it is", () => {
    expect(crushLiteral("/home/ana/atlas/index.js")).toBe("/home/ana/atlas/index.js");
    expect(crushLiteral("C:\\Users\\Ana Li\\index.js")).toBe("C:\\Users\\Ana Li\\index.js");
    expect(crushLiteral("/a/$HOME")).toBe("/a/\\$HOME");
    expect(crushLiteral("/a/`x`")).toBe("/a/\\`x\\`");
    // A backslash before one of the three changes too: every backslash is escaped then.
    expect(crushLiteral("C:\\a\\\\b")).toBe("C:\\\\a\\\\\\\\b");
  });
});

describe("oh-my-pi (omp): setup --write omp", () => {
  test("ompAgentDirFor / ompProfileFor: PI_CODING_AGENT_DIR, PI_CONFIG_DIR, profiles", () => {
    expect(ompAgentDirFor(path.posix, "/home/ana", {}, "/work/shop")).toBe("/home/ana/.omp/agent");
    expect(ompAgentDirFor(path.posix, "/home/ana", { PI_CODING_AGENT_DIR: "rel" }, "/work/shop")).toBe("/work/shop/rel");
    expect(ompAgentDirFor(path.posix, "/home/ana", { PI_CONFIG_DIR: ".omp2" }, "/work/shop")).toBe("/home/ana/.omp2/agent");
    expect(ompProfileFor({ OMP_PROFILE: "work" })).toBe("work");
    expect(ompProfileFor({ PI_PROFILE: "work" })).toBe("work");
    expect(ompProfileFor({ OMP_PROFILE: "", PI_PROFILE: "work" })).toBeUndefined();
    expect(ompProfileFor({ OMP_PROFILE: "default" })).toBeUndefined();
    expect(ompProfileFor({ OMP_PROFILE: "../x" })).toBeUndefined();
  });

  let home = "";
  let project = "";
  let output = "";
  beforeEach(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-omp-setup-")));
    project = path.join(home, "work", "shop");
    fs.mkdirSync(project, { recursive: true });
    output = "";
  });
  afterEach(() => removeTempDir(home));
  // Like the generic harness: the input is for this host, so the temporary HOME (a host path) fits.
  const input = (): SetupInput => ({ ...posix, platform: process.platform, project });
  const run = async (action: "write" | "remove", opts: { env?: Record<string, string>; input?: SetupInput } = {}) =>
    runSetupWrite({
      action,
      agent: "omp",
      yes: true,
      global: false,
      input: opts.input ?? input(),
      home,
      env: { XDG_DATA_HOME: path.join(home, ".local", "share"), ...(opts.env ?? {}) },
      confirm: null,
      out: (t) => (output += t),
      claude: { find: () => null, run: () => ({ status: 1, stdout: "", stderr: "" }) },
      now: () => new Date(2026, 11, 21, 2, 3, 4),
    });

  test("writes mcpServers.vibe-atlas in the user's ~/.omp/agent/mcp.json ($PI_CODING_AGENT_DIR); re-run, update, remove", async () => {
    expect(await run("write")).toBe(0);
    const file = path.join(home, ".omp", "agent", "mcp.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["vibe-atlas"]).toEqual({ type: "stdio", ...SERVER });
    expect(fs.existsSync(path.join(home, ".omp", "profiles"))).toBe(false);
    expect(output).toContain("vibe-atlas recap --agent omp");
    expect(output).toContain("draws no MCP Apps views");
    output = "";
    expect(await run("write")).toBe(0);
    expect(output).toContain("nothing to change");
    output = "";
    expect(await run("write", { env: { PI_CODING_AGENT_DIR: path.join(home, "custom") } })).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "custom", "mcp.json"), "utf8")).mcpServers["vibe-atlas"]).toEqual({ type: "stdio", ...SERVER });
    expect(fs.existsSync(path.join(home, ".omp"))).toBe(true);
    output = "";
    expect(await run("remove", { env: { PI_CODING_AGENT_DIR: path.join(home, "custom") } })).toBe(0);
    expect(output).toContain("Removed Vibe Atlas");
    expect(JSON.parse(fs.readFileSync(path.join(home, "custom", "mcp.json"), "utf8")).mcpServers).toEqual({});
  });

  test("a path with ${ is refused (oh-my-pi expands ${VAR} in command and args)", async () => {
    const script = "/home/ana/${work}/index.js";
    expect(await run("write", { input: { ...input(), script } })).toBe(1);
    expect(output).toContain("${VAR}");
    expect(fs.existsSync(path.join(home, ".omp"))).toBe(false);
  });

  test("setup prints the mcpServers member and the recap line", () => {
    const text = setupText(posix);
    expect(text).toContain(`"vibe-atlas": {"type":"stdio","command":"node","args":["/home/ana/code/vibe atlas/backend/dist/index.js","--stdio","--live"]}`);
    expect(text).toContain("oh-my-pi (omp), for every project");
    expect(text).toContain("recap --agent omp /home/ana/work/shop");
    expect(text).toContain("setup --write omp");
  });
});

describe("setup --write aider: no MCP client, nothing written", () => {
  let home = "";
  let project = "";
  let output = "";
  beforeEach(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-write-aider-")));
    project = path.join(home, "work", "shop");
    fs.mkdirSync(project, { recursive: true });
    output = "";
  });
  afterEach(() => removeTempDir(home));

  const noClaude: ClaudeCli = { find: () => null, run: () => ({ status: 1, stdout: "", stderr: "not expected" }) };
  const run = (action: "write" | "remove") =>
    runSetupWrite({
      action,
      agent: "aider",
      yes: true,
      global: false,
      input: { ...posix, platform: process.platform, project },
      home,
      env: {},
      confirm: null,
      out: (text) => (output += text),
      claude: noClaude,
    });
  const tree = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(path.join(dir, e.name)) : [path.join(dir, e.name)]));

  for (const action of ["write", "remove"] as const) {
    test(`${action}: says Aider has no MCP client, cites the source, points at recap, writes nothing`, async () => {
      expect(await run(action)).toBe(0);
      expect(output).toContain("Aider has no MCP client");
      expect(output).toContain("Nothing changed.");
      expect(output).toContain("v0.86.2");
      expect(output).toContain("issue #3314");
      expect(output).toContain("recap --agent aider");
      // Nothing was created anywhere in the throwaway HOME, not even a .aider file.
      expect(tree(home).filter((f) => !f.startsWith(project))).toEqual([]);
      expect(tree(project)).toEqual([]);
    });
  }
});
