/**
 * Preloaded before every test file (bunfig.toml): the VS Code user data folders are a folder that does not
 * exist, so no test reads the real `~/Library/Application Support/Code` (and `Code - Insiders`, `VSCodium`),
 * `%APPDATA%\Code` or `~/.config/Code`, where Copilot Chat keeps its sessions, even one that passes its own
 * `env` without naming one (`vscodeUserDirs` falls back to this process's `VIBE_ATLAS_VSCODE_DIR`). Tests
 * that read VS Code chat sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_VSCODE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-vscode-${process.pid}`, "does-not-exist");
