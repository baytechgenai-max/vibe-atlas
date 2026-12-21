/**
 * Preloaded before every test file (bunfig.toml): Zed's data folder is a folder that does not exist, so no
 * test reads the real `~/Library/Application Support/Zed`, `~/.local/share/zed` or `%LOCALAPPDATA%\Zed`
 * (where its agent threads are), even one that passes its own `env` without naming one (`zedDataDir` falls
 * back to this process's `VIBE_ATLAS_ZED_DIR`). Zed's settings folder is never read by a test either: the
 * `setup --write zed` tests name their own scratch HOME, XDG_CONFIG_HOME and APPDATA. Tests that read Zed
 * threads name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_ZED_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-zed-${process.pid}`, "does-not-exist");
