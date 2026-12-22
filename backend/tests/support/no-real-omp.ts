/**
 * Preloaded before every test file (bunfig.toml): oh-my-pi's agent folder is a folder that does not exist, so no
 * test reads the real `~/.omp` (where its sessions and mcp.json are), even one that passes its own `env` without
 * naming one (`ompAgentDir` falls back to this process's `VIBE_ATLAS_OMP_DIR`). The `setup --write omp` tests name
 * their own scratch home or PI_CODING_AGENT_DIR. Tests that read oh-my-pi sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_OMP_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-omp-${process.pid}`, "does-not-exist");
