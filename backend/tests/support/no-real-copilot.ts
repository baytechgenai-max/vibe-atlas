/**
 * Preloaded before every test file (bunfig.toml): Copilot CLI's state folder is a folder that does
 * not exist, so no test reads the real `~/.copilot` (or `$COPILOT_HOME`), even one that passes its
 * own `env` without naming one (`copilotHomes` falls back to this process's
 * `VIBE_ATLAS_COPILOT_DIR`). Tests that read Copilot CLI sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_COPILOT_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-copilot-${process.pid}`, "does-not-exist");
