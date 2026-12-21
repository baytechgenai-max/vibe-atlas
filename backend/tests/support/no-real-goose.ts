/**
 * Preloaded before every test file (bunfig.toml): Goose's data folder is a folder that does not exist, so no test
 * reads the real `~/.local/share/goose` or `%APPDATA%\Block\goose\data` (where its sessions are), even one that
 * passes its own `env` without naming one (`gooseDataDir` falls back to this process's `VIBE_ATLAS_GOOSE_DIR`).
 * Goose's config folder is never read by a test either: the `setup --write goose` tests name their own scratch HOME,
 * XDG_CONFIG_HOME, APPDATA and GOOSE_PATH_ROOT. Tests that read Goose sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_GOOSE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-goose-${process.pid}`, "does-not-exist");
