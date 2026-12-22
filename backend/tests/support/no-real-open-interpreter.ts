/**
 * Preloaded before every test file (bunfig.toml): Open Interpreter's home folder (`$INTERPRETER_HOME`, else
 * `~/.openinterpreter`) is a folder that does not exist, so no test reads the real `~/.openinterpreter` (where its
 * sessions and config.toml are), even one that passes its own `env` without naming INTERPRETER_HOME. The
 * `setup --write open-interpreter` tests name their own scratch home or INTERPRETER_HOME; tests that read Open
 * Interpreter sessions name their own scratch folder. `CODEX_HOME` is deliberately not used by Open Interpreter.
 */
import os from "node:os";
import path from "node:path";

process.env.INTERPRETER_HOME ??= path.join(os.tmpdir(), `vibe-atlas-no-open-interpreter-${process.pid}`, "does-not-exist");
