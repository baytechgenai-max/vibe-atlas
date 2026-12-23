/**
 * Preloaded before every test file (bunfig.toml): Qoder CLI CN's home is a folder that does not exist, so no
 * test reads the real `~/.qoder-cn` (its sessions, settings.json), even one that passes its own `env` without
 * naming one (`qodercnHomeDir` falls back to this process's `VIBE_ATLAS_QODERCN_DIR`). The `setup --write qodercn`
 * tests name their own scratch home or QODERCN_CONFIG_DIR. Tests that read Qoder CLI CN sessions name their own
 * scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_QODERCN_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-qodercn-${process.pid}`, "does-not-exist");
