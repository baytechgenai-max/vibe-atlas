/**
 * Preloaded before every test file (bunfig.toml): Deep Code CLI's folder is a folder that does not exist, so no
 * test reads the real `~/.deepcode` (where its sessions and settings.json are), even one that passes its own `env`
 * without naming one (`deepcodeDir` falls back to this process's `VIBE_ATLAS_DEEPCODE_DIR`). The `setup --write
 * deepcode` tests name their own scratch home. Tests that read Deep Code CLI sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_DEEPCODE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-deepcode-${process.pid}`, "does-not-exist");
