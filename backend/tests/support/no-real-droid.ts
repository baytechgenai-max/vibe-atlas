/**
 * Preloaded before every test file (bunfig.toml): Factory Droid CLI's home is a folder that does not exist, so no
 * test reads the real `~/.factory` (its sessions, mcp.json), even one that passes its own `env` without naming one
 * (`droidHomeDir` falls back to this process's `VIBE_ATLAS_DROID_DIR`). The `setup --write droid` tests name their
 * own scratch home or FACTORY_HOME_OVERRIDE. Tests that read Factory Droid sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_DROID_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-droid-${process.pid}`, "does-not-exist");
