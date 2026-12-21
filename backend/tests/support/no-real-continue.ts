/**
 * Preloaded before every test file (bunfig.toml): Continue's global folder (where its sessions are) is a folder
 * that does not exist, so no test reads the real `~/.continue` or the folder `CONTINUE_GLOBAL_DIR` names, even
 * one that passes its own `env` without naming one (`continueDir` falls back to this process's
 * `VIBE_ATLAS_CONTINUE_DIR`). The `setup --write continue` tests name their own scratch HOME and
 * CONTINUE_GLOBAL_DIR; tests that read Continue sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

delete process.env.CONTINUE_GLOBAL_DIR;
process.env.VIBE_ATLAS_CONTINUE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-continue-${process.pid}`, "does-not-exist");
