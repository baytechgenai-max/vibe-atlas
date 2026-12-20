/**
 * Preloaded before every test file (bunfig.toml): OpenCode's data folder is a folder that does not
 * exist, so no test reads the real `~/.local/share/opencode`, even one that passes its own `env`
 * without naming one (`opencodeDataDir` falls back to this process's `VIBE_ATLAS_OPENCODE_DIR`).
 * Tests that read OpenCode sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_OPENCODE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-opencode-${process.pid}`, "does-not-exist");
