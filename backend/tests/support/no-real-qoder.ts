/**
 * Preloaded before every test file (bunfig.toml): Qoder CLI's config folder is a folder that does not exist, so no
 * test reads the real `~/.qoder` (its settings.json and projects), even one that passes its own `env` without naming
 * one (`qoderHomeDir` falls back to this process's `VIBE_ATLAS_QODER_DIR`). The `setup --write qoder` tests name
 * their own scratch home or QODER_CONFIG_DIR. Tests that read Qoder sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_QODER_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-qoder-${process.pid}`, "does-not-exist");
