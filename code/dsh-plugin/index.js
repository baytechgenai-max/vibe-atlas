/**
 * Vibe Atlas plugin for DeepSeek Harness.
 *
 * Registers the Vibe Atlas MCP server with the harness's MCP manager for this plugin's
 * lifetime: enabling the plugin starts the server and exposes its tools to the agent,
 * and disabling or uninstalling it stops the server and withdraws them.
 */
import Schema from '@deepseek-ai/schemastery'

export const name = 'vibe-atlas'
export const inject = ['mcpManager']

/**
 * Plugin options, set under `config` on the `vibe-atlas` row of a profile's cordis.patch.yml.
 */
export const Config = Schema.object({
  serverName: Schema.string().default('vibe-atlas').description('MCP server name; it prefixes the tool names the agent sees.'),
  command: Schema.string().default('npx').description('Executable that starts the Vibe Atlas MCP server.'),
  args: Schema.array(Schema.string())
    .default(['-y', 'vibe-atlas@^0.1.0', '--stdio'])
    .description('Arguments for the command.'),
  root: Schema.string().description('Project directory to map. Defaults to the directory the harness was started in.'),
  startupTimeoutMs: Schema.number()
    .default(60000)
    .description('How long the server may take to start. The first npx run downloads the package.'),
})

/**
 * @param ctx - plugin context; `ctx.mcpManager` is ready because of `inject`.
 * @param config - validated options with defaults filled in.
 */
export function apply(ctx, config) {
  const args = config.root ? [...config.args, '--root', config.root] : config.args
  // The registration lasts for this plugin's lifetime; the manager removes it on unload.
  ctx.mcpManager.register(config.serverName, {
    transport: 'stdio',
    command: config.command,
    args,
    startupTimeoutMs: config.startupTimeoutMs,
  })
}
