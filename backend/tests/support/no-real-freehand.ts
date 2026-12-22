/**
 * Preloaded before every test file (bunfig.toml): FreeHand's home is a folder that does not exist, so no test reads
 * the real `~/.freehand/sessions` or `$FREEHAND_HOME`, even one that passes its own `env` without naming a home
 * (`freehandHome` falls back to this process's `VIBE_ATLAS_FREEHAND_DIR`). The `setup --write freehand` tests name
 * their own scratch home or `FREEHAND_HOME`. Tests that read FreeHand sessions name their own scratch folder.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_FREEHAND_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-freehand-${process.pid}`, "does-not-exist");
