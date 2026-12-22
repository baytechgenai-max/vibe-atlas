/**
 * Preloaded before every test file (bunfig.toml): MiMo Code's data folder is a folder that does not
 * exist, and its own `$MIMOCODE_HOME` / `$MIMOCODE_DB` are unset, so no test reads the real
 * `~/.local/share/mimocode` (or `~/Library/Application Support/mimocode`), even one that passes its
 * own `env` without naming one (`opencodeDataDir` falls back to this process's
 * `VIBE_ATLAS_MIMOCODE_DIR`). Tests that read MiMo Code sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_MIMOCODE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-mimocode-${process.pid}`, "does-not-exist");
delete process.env.MIMOCODE_HOME;
delete process.env.MIMOCODE_DB;
