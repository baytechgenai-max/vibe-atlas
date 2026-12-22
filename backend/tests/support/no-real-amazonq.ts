/**
 * Preloaded before every test file (bunfig.toml): Amazon Q CLI's data folder (`data.sqlite3`) is a folder that does
 * not exist, so no test reads the real `~/Library/Application Support/amazon-q`, `~/.local/share/amazon-q` or
 * `%LOCALAPPDATA%\amazon-q`, even one that passes its own `env` without naming one (`amazonQDataDir` falls back to
 * this process's `VIBE_ATLAS_AMAZONQ_DIR`). The `setup --write amazon-q` tests name their own scratch home.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_AMAZONQ_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-amazonq-${process.pid}`, "does-not-exist");
