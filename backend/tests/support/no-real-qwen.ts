/**
 * Preloaded before every test file (bunfig.toml): Qwen Code's folder is a folder that does not exist, so no test reads
 * the real `~/.qwen` (where its sessions and settings are), even one that passes its own `env` without naming one
 * (`qwenHome` falls back to this process's `VIBE_ATLAS_QWEN_DIR`). The `setup --write qwen` tests name their own
 * scratch home or QWEN_HOME. Tests that read Qwen Code sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_QWEN_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-qwen-${process.pid}`, "does-not-exist");
