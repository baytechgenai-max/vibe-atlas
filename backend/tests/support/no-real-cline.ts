/**
 * Preloaded before every test file (bunfig.toml): Cline's storage folder is a folder that does not
 * exist, so no test reads the real VS Code `globalStorage/saoudrizwan.claude-dev` or `~/.cline`,
 * even one that passes its own `env` without naming one (`clineStores` falls back to this
 * process's `VIBE_ATLAS_CLINE_DIR`). Tests that read Cline tasks name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_CLINE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-cline-${process.pid}`, "does-not-exist");
