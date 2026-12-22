/**
 * Preloaded before every test file (bunfig.toml): OpenHands's conversations folder is a folder that does not exist,
 * so no test reads the real `~/.openhands/conversations`, `~/.openhands/agent-canvas` or `$OPENHANDS_*` folders, even
 * one that passes its own `env` without naming one (`openhandsConversationDirs` falls back to this process's
 * `VIBE_ATLAS_OPENHANDS_DIR`). The `setup --write openhands` tests name their own scratch home or
 * `OPENHANDS_PERSISTENCE_DIR`. Tests that read OpenHands conversations name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_OPENHANDS_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-openhands-${process.pid}`, "does-not-exist");
