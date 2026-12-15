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
await import("./copy-ui.mjs");
