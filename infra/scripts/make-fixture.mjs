import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Regenerates the tiny repository used by the docs and manual checks. Its files are committed,
// so this script only matters when the fixture needs to change.
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..", "data", "fixtures", "mini-repo");

const files = {
  "README.md": "# Mini repo\n\nA tiny project for trying Vibe Atlas.\n",
  "src/app.ts": "import { start } from './server.ts'\n\nstart()\n",
  "src/server.ts": ["export function start(): void {", "  setTimeout(() => console.log('up'), 0)", "}"].join("\n") + "\n",
  "src/server.test.ts": "import { test } from 'node:test'\n\ntest('starts', () => {})\n",
  "web/index.html": "<!doctype html>\n<title>Mini</title>\n<div id=\"app\"></div>\n",
  "web/style.css": "body { margin: 0; }\n",
};

for (const [file, content] of Object.entries(files)) {
  const full = path.join(root, file);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, content);
  console.log(`wrote ${path.relative(process.cwd(), full)}`);
}
