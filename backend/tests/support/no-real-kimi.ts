/**
 * Preloaded before every test file (bunfig.toml): Kimi CLI's share folder is a folder that does not exist, so no test
 * reads the real `~/.kimi` (where its sessions and mcp.json are), even one that passes its own `env` without naming one
 * (`kimiShareDir` falls back to this process's `VIBE_ATLAS_KIMI_DIR`). The `setup --write kimi` tests name their own
 * scratch home or KIMI_SHARE_DIR. Tests that read Kimi CLI sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_KIMI_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-kimi-${process.pid}`, "does-not-exist");
