/**
 * Preloaded before every test file (bunfig.toml): Reasonix's state folder is a folder that does not exist, so no test
 * reads the real `~/.reasonix` (its sessions and config.toml), even one that passes its own `env` without naming one
 * (`reasonixStateDir` falls back to this process's `VIBE_ATLAS_REASONIX_DIR`). The `setup --write reasonix` tests name
 * their own scratch home or REASONIX_HOME. Tests that read Reasonix sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_REASONIX_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-reasonix-${process.pid}`, "does-not-exist");
