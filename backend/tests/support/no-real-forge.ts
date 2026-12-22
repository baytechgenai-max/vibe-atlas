/**
 * Preloaded before every test file (bunfig.toml): Forge's base folder (`~/.forge`, `~/forge` or `$FORGE_CONFIG`, and the
 * `.forge.db` in it) is a folder that does not exist, so no test reads a real Forge database or writes its `.mcp.json`,
 * even one that passes its own `env` without naming our override (`forgeBaseDir` falls back to this process's
 * `VIBE_ATLAS_FORGE_DIR`). The `setup --write forge` tests name their own scratch home, FORGE_CONFIG or exists check.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_FORGE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-forge-${process.pid}`, "does-not-exist");
