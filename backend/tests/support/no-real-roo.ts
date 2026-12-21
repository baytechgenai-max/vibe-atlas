/**
 * Preloaded before every test file (bunfig.toml): the storage folders of Roo Code and Kilo Code are
 * folders that do not exist, so no test reads the real VS Code `globalStorage/rooveterinaryinc.roo-cline`,
 * `~/.vscode-mock/global-storage` (Roo's CLI), `globalStorage/kilocode.kilo-code` or Kilo 7's
 * `~/.local/share/kilo/kilo.db`, even one that passes its own `env` without naming one (`rooStores`,
 * `kiloStores` and `opencodeDataDir` fall back to this process's `VIBE_ATLAS_ROO_DIR` and
 * `VIBE_ATLAS_KILO_DIR`). Tests that read their sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_ROO_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-roo-${process.pid}`, "does-not-exist");
process.env.VIBE_ATLAS_KILO_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-kilo-${process.pid}`, "does-not-exist");
