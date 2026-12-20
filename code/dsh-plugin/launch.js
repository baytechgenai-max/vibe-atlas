/**
 * Decides how the plugin starts the Vibe Atlas MCP server. No dependencies, so tests can load it.
 *
 * With the default `command` / `args` (`npx -y vibe-atlas@^x.y.z --stdio`):
 * - From a clone of the repository (the plugin folder sits in `code/dsh-plugin` next to `backend/`),
 *   it runs the server built in that clone with `node backend/dist/index.js --stdio`, and refuses
 *   with a clear message if the server is not built yet.
 * - From an installed package, it uses npx only once `vibeAtlas.serverOnNpm` is true in the
 *   plugin's package.json. The release workflow sets it after publishing the server. Until then
 *   `vibe-atlas` on npm is a name nobody here owns, so the plugin refuses instead of letting npx
 *   download whatever is published under it.
 * A `command` or `args` the user set is always used as given.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

function sameArgs(a, b) {
  return Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i])
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * Looks at the files around the plugin. `dir` is the plugin folder (defaults to this file's).
 * @returns {{ serverOnNpm: boolean, checkout: string | null, localServer: string | null }}
 */
export function inspect(dir = here) {
  const own = readJson(path.join(dir, 'package.json'))
  const root = path.resolve(dir, '..', '..')
  const backend = readJson(path.join(root, 'backend', 'package.json'))
  const checkout = backend?.name === 'vibe-atlas' ? root : null
  const built = checkout ? path.join(checkout, 'backend', 'dist', 'index.js') : null
  return {
    serverOnNpm: own?.vibeAtlas?.serverOnNpm === true,
    checkout,
    localServer: built && fs.existsSync(built) ? built : null,
  }
}

/**
 * @param {{ command: string, args: string[] }} config - the validated plugin config
 * @param {{ command: string, args: string[] }} defaults - the Config defaults (the npx form)
 * @param {{ serverOnNpm: boolean, checkout: string | null, localServer: string | null }} found - from inspect()
 * @returns {{ command: string, args: string[] }}
 */
export function resolveLaunch(config, defaults, found) {
  if (config.command !== defaults.command || !sameArgs(config.args, defaults.args)) {
    return { command: config.command, args: config.args }
  }
  if (found.checkout) {
    if (found.localServer) return { command: 'node', args: [found.localServer, '--stdio'] }
    throw new Error(
      `Vibe Atlas: the server in ${found.checkout} is not built yet. Run \`bun install && bun run build\` there, ` +
        'or set `command` and `args` for the vibe-atlas row in cordis.patch.yml (see the plugin README).',
    )
  }
  if (found.serverOnNpm) return { command: defaults.command, args: defaults.args }
  throw new Error(
    'Vibe Atlas: the vibe-atlas server is not published on npm yet, so the plugin will not run ' +
      `\`${defaults.command} ${defaults.args.join(' ')}\` (it would download whatever is published under that name). ` +
      'Set `command` and `args` for the vibe-atlas row in cordis.patch.yml to a server you built from a clone ' +
      '(for example `node /path/to/vibe-atlas/backend/dist/index.js --stdio`); see the plugin README.',
  )
}

/**
 * The arguments the server gets: the launch args, then `--no-app-tools` unless `appTools` is set,
 * then `--root <dir>` when a root is configured (last, so it wins over a root in `args`).
 *
 * Core DeepSeek Harness renders no MCP App views and offers every listed tool to the model,
 * including the view's own `atlas_data` and `file_preview` (it ignores `visibility: ["app"]`);
 * `--no-app-tools` keeps those two out of the model's tool list.
 * @param {string[]} args - from resolveLaunch
 * @param {{ root?: string, appTools?: boolean }} config - the validated plugin config
 * @returns {string[]}
 */
export function serverArgs(args, config) {
  const out = [...args]
  if (!config.appTools && !out.includes('--no-app-tools')) out.push('--no-app-tools')
  if (config.root) out.push('--root', config.root)
  return out
}
