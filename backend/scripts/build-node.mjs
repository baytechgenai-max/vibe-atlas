// Builds the server bundle with Node and esbuild, no bun needed: the same single-file
// `dist/index.js` that `bun run build` makes (every dependency bundled, ESM, Node target, shebang),
// then copies the built UI next to it. Run from the repository root with `npm run build:node`,
// which builds the UI first. Releases and the test suite still use the bun build.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const backend = path.join(here, "..");

await build({
  entryPoints: [path.join(backend, "src", "index.ts")],
  outfile: path.join(backend, "dist", "index.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  logLevel: "warning",
  // Bundled CommonJS dependencies (express and friends) call `require` for Node built-ins; an ESM
  // bundle has none, so give it one, as bun's bundler does.
  banner: {
    js: '#!/usr/bin/env node\nimport { createRequire as __atlasCreateRequire } from "node:module";\nconst require = __atlasCreateRequire(import.meta.url);',
  },
});
console.log(`Server bundled to ${path.relative(process.cwd(), path.join(backend, "dist", "index.js"))}`);
// The GitHub Action (action.yml) runs only `recap`, which needs no UI: it builds the server alone.
if (process.env.VIBE_ATLAS_SERVER_ONLY === "1") process.exit(0);
await import("./copy-ui.mjs");

// What a person who just built from a clone does next, with this clone's path filled in.
const bin = path.join(backend, "dist", "index.js");
const quote = (arg) => (/^[\w@%+=:,./\\-]+$/.test(arg) ? arg : process.platform === "win32" ? `"${arg}"` : `'${arg.replace(/'/g, `'\\''`)}'`);
console.log(`
Built. Next, from any folder:
  node ${quote(bin)} open <your project>     the map in your browser
  node ${quote(bin)} setup <your project>    the line that adds it to Claude Code, Codex or Cursor`);
