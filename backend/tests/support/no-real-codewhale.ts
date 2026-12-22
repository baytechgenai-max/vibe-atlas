/**
 * Preloaded before every test file (bunfig.toml): Codewhale's home (its `sessions/` folder and sub-agent
 * transcripts) is a folder that does not exist, so no test reads the real `~/.codewhale` or `~/.deepseek`, even one
 * that passes its own `env` without naming one (`codewhaleHomeDir` falls back to this process's
 * `VIBE_ATLAS_CODEWHALE_DIR`). The `setup --write codewhale` tests name their own scratch home, `CODEWHALE_HOME` or
 * `CODEWHALE_MCP_CONFIG`; tests that read Codewhale sessions name their own scratch `VIBE_ATLAS_CODEWHALE_DIR`.
 */
import os from "node:os";
import path from "node:path";

process.env.VIBE_ATLAS_CODEWHALE_DIR ??= path.join(os.tmpdir(), `vibe-atlas-no-codewhale-${process.pid}`, "does-not-exist");
