/**
 * Preloaded before every test file (bunfig.toml): Mistral Vibe's session folder is a folder that does not exist, so
 * no test reads the real `~/.vibe` (where its session logs and config.toml are), even one that passes its own `env`
 * without naming one (`vibeSaveDir` falls back to this process's `VIBE_ATLAS_VIBE_DIR`). The `setup --write vibe`
 * tests name their own scratch home or VIBE_HOME. Tests that read Mistral Vibe sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_VIBE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-vibe-${process.pid}`, "does-not-exist");
