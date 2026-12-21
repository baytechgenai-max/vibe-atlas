/**
 * Preloaded before every test file (bunfig.toml): Aider's one environment variable that names a
 * history file is cleared, so no test reads a history a developer's shell points `aider` at
 * (`AIDER_CHAT_HISTORY_FILE`), even through a test that passes no `env` of its own. Aider's
 * histories are found only in the folder a test gives (its repository), never in a home or app folder.
 */
delete process.env.AIDER_CHAT_HISTORY_FILE;
