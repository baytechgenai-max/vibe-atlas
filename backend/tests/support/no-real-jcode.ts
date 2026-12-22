/**
 * Preloaded before every test file (bunfig.toml): jcode's home is a folder that does not exist, so no test reads
 * the real `~/.jcode` (its sessions, journal and mcp.json), even one that passes its own `env` without naming one
 * (`jcodeDir` falls back to this process's `VIBE_ATLAS_JCODE_DIR`). The `setup --write jcode` tests name their own
 * scratch home or JCODE_HOME. Tests that read jcode sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_JCODE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-jcode-${process.pid}`, "does-not-exist");
