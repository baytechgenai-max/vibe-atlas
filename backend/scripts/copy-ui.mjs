// Copies the built single-file UI next to the server bundle so the published package is self-contained.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.join(here, "..", "..", "frontend", "dist", "index.html");
const target = path.join(here, "..", "dist", "ui", "atlas.html");

if (!fs.existsSync(source)) {
  console.error(`UI bundle not found at ${source}. Build the frontend first: npm run build --workspace frontend (or bun run build:frontend)`);
  process.exit(1);
}
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.copyFileSync(source, target);
console.log(`UI copied to ${path.relative(process.cwd(), target)} (${(fs.statSync(target).size / 1024).toFixed(1)} KB)`);
