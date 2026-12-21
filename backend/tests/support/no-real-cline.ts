/**
 * Preloaded before every test file (bunfig.toml): Cline's storage folder is a folder that does not
 * exist, so no test reads the real VS Code `globalStorage/saoudrizwan.claude-dev` or `~/.cline`
 * (3.x's `tasks/`, 4.x's `db/sessions.db` and `sessions/`), even one that passes its own `env`
 * without naming one (`clineStores` and `clineSdkDirs` fall back to this process's
 * `VIBE_ATLAS_CLINE_DIR`, and when it is set no `CLINE_*` variable is looked at). The two folders 4.x
 * reads by their own variables are pointed there too, in case a test clears ours. Tests that read
 * Cline sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_CLINE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-cline-${process.pid}`, "does-not-exist");
process.env.CLINE_DB_DATA_DIR ??= path.join(process.env.VIBE_ATLAS_CLINE_DIR, "db");
process.env.CLINE_SESSION_DATA_DIR ??= path.join(process.env.VIBE_ATLAS_CLINE_DIR, "sessions");
