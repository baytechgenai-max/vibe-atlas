/**
 * Preloaded before every test file (bunfig.toml): pi's agent directory is a folder that does not exist, so no test
 * reads the real `~/.pi/agent` (its sessions and mcp.json), even one that passes its own `env` without naming one
 * (`piAgentDir` / `piSessionDirs` fall back to this process's `VIBE_ATLAS_PI_DIR`). The `setup --write pi` tests name
 * their own scratch home or PI_CODING_AGENT_DIR. Tests that read pi sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_PI_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-pi-${process.pid}`, "does-not-exist");
