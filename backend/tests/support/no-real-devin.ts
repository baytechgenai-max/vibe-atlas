/**
 * Preloaded before every test file (bunfig.toml): Devin CLI's data folder is a folder that does not exist, so no
 * test reads the real `~/.local/share/devin` (its sessions.db, sessions), even one that passes its own `env`
 * without naming one (`devinDataDir` falls back to this process's `VIBE_ATLAS_DEVIN_DIR`). The `setup --write devin`
 * tests name their own scratch config folder. Tests that read Devin CLI sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_DEVIN_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-devin-${process.pid}`, "does-not-exist");
