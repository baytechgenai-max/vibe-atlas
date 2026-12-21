/**
 * Preloaded before every test file (bunfig.toml): Crush's global data folder (`projects.json`) and global config folder
 * (`crush.json`, read for `data_directory`) are folders that do not exist, so no test reads the real
 * `~/.local/share/crush`, `%LOCALAPPDATA%\crush` or `~/.config/crush`, even one that passes its own `env` without
 * naming one (`crushGlobalDataDir` / `crushGlobalConfigDir` fall back to this process's `VIBE_ATLAS_CRUSH_DATA` /
 * `VIBE_ATLAS_CRUSH_CONFIG`). A project's own `.crush` is only read in the scratch folders the tests make. The
 * `setup --write crush` tests name their own scratch home, XDG_CONFIG_HOME or CRUSH_GLOBAL_CONFIG.
 */
import os from "node:os";
import path from "node:path";

const missing = path.join(os.tmpdir(), `vibe-atlas-no-crush-${process.pid}`);
process.env.VIBE_ATLAS_CRUSH_DATA ??= path.join(missing, "data", "does-not-exist");
process.env.VIBE_ATLAS_CRUSH_CONFIG ??= path.join(missing, "config", "does-not-exist");
