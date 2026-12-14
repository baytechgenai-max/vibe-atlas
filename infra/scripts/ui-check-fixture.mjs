/**
 * Writes a deterministic synthetic repository for the interaction browser checks: enough files
 * in nested folders, with a long tail of tiny ones, that the treemap has micro tiles at desktop
 * sizes, plus 40 tiny packages (`packages/pN/`, three short files each) whose folders are too
 * small for a header band, so the keyboard's "small files" clusters appear. Nothing here is
 * committed; the default target is under /tmp.
 *
 *   node infra/scripts/ui-check-fixture.mjs [target-dir] [file-count]
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const target = path.resolve(process.argv[2] ?? "/tmp/vibe-atlas-ui-fixture");
const count = Number(process.argv[3] ?? 600);
if (!target.startsWith("/tmp/")) {
  console.error(`refusing to write outside /tmp: ${target}`);
  process.exit(2);
}

// A tiny linear congruential generator keeps the tree identical across runs.
let seed = 42;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

const folders = ["src/api", "src/core", "src/ui/widgets", "src/ui/pages", "lib/vendor", "docs", "tests/unit", "scripts"];
const extensions = [".ts", ".ts", ".ts", ".js", ".md", ".css", ".json", ".py"];

await rm(target, { recursive: true, force: true });
for (let i = 0; i < count; i++) {
  const folder = folders[i % folders.length];
  const extension = extensions[Math.floor(random() * extensions.length)];
  // Power-law sizes: a few large files and many one-to-three-line ones.
  const lines = Math.max(1, Math.floor(2000 * random() ** 6));
  const file = path.join(target, folder, `f${String(i).padStart(4, "0")}${extension}`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `// ${i}\n`.repeat(lines));
}
// The tiny packages: each folder holds three 4-to-30-line files and has no room for a header.
const packages = 40;
for (let i = 0; i < packages; i++) {
  for (let j = 0; j < 3; j++) {
    const file = path.join(target, "packages", `p${String(i).padStart(2, "0")}`, `m${j}.ts`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `// ${i}.${j}\n`.repeat(4 + ((i * 7 + j * 13) % 27)));
  }
}
console.log(`wrote ${count + packages * 3} files under ${target}`);
