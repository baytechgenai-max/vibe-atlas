/**
 * Vibe Atlas plugin for DeepSeek Harness.
 *
 * Registers the Vibe Atlas MCP server with the harness's MCP manager for this plugin's
 * lifetime: enabling the plugin starts the server and exposes its tools to the agent,
 * and disabling or uninstalling it stops the server and withdraws them.
 */
import Schema from '@deepseek-ai/schemastery'
import { inspect, resolveLaunch, serverArgs } from './launch.js'

export const name = 'vibe-atlas'
export const inject = ['mcpManager']

const DEFAULT_LAUNCH = { command: 'npx', args: ['-y', 'vibe-atlas@^0.1.0', '--stdio'] }

/**
 * Plugin options, set under `config` on the `vibe-atlas` row of a profile's cordis.patch.yml.
 * With the default command and args, the plugin runs the server built in a clone when it is loaded
 * from one, and refuses to use npx until the server is on npm (see launch.js).
 */
export const Config = Schema.object({
  serverName: Schema.string().default('vibe-atlas').description('MCP server name; it prefixes the tool names the agent sees.'),
  command: Schema.string().default(DEFAULT_LAUNCH.command).description('Executable that starts the Vibe Atlas MCP server.'),
  args: Schema.array(Schema.string())
    .default([...DEFAULT_LAUNCH.args])
    .description('Arguments for the command.'),
  root: Schema.string().description('Project directory to map. Defaults to the directory the harness was started in.'),
  appTools: Schema.boolean()
    .default(false)
    .description('Also offer the map view\'s own tools (atlas_data, file_preview) to the agent. Core DeepSeek Harness renders no MCP App views, so they are left out.'),
  startupTimeoutMs: Schema.number()
    .default(60000)
    .description('How long the server may take to start. The first npx run downloads the package.'),
})

/**
 * @param ctx - plugin context; `ctx.mcpManager` is ready because of `inject`.
 * @param config - validated options with defaults filled in.
 */
export function apply(ctx, config) {
  // Throws with a clear message instead of running npx for a package that is not published yet.
  const launch = resolveLaunch(config, DEFAULT_LAUNCH, inspect())
  const args = serverArgs(launch.args, config)
  // The registration lasts for this plugin's lifetime; the manager removes it on unload.
  ctx.mcpManager.register(config.serverName, {
    transport: 'stdio',
    command: launch.command,
    args,
    startupTimeoutMs: config.startupTimeoutMs,
  })
}
