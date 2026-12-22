/**
 * Preloaded before every test file (bunfig.toml): Codebuff's config folder is a folder that does not exist, so no
 * test reads the real `~/.config/manicode` (or `$FREEBUFF_CONFIG_DIR`), even one that passes its own `env` without
 * naming one (`codebuffConfigDir` falls back to this process's `VIBE_ATLAS_CODEBUFF_DIR`). The
 * `setup --write codebuff` tests name their own scratch home. Tests that read Codebuff chats name their own scratch
 * folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_CODEBUFF_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-codebuff-${process.pid}`, "does-not-exist");
