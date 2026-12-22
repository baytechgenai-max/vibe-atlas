/**
 * Preloaded before every test file (bunfig.toml): Janus's agent directory is a folder that does not exist, so no test
 * reads the real `~/.janus/agent` (its sessions and mcp.json), even one that passes its own `env` without naming one
 * (`janusAgentDir` / `janusSessionDirs` fall back to this process's `VIBE_ATLAS_JANUS_DIR`). The `setup --write janus`
 * tests name their own scratch home, JANUS_HOME or JANUS_CODING_AGENT_DIR. Tests that read Janus sessions name their
 * own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_JANUS_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-janus-${process.pid}`, "does-not-exist");
