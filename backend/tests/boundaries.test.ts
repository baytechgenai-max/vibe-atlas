import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

const ROOT = join(import.meta.dir, "..", "..", "frontend", "src");

/** `.ts` files under `dir`, relative to `ROOT` and always with `/` separators (Windows too). */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = posix.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(path));
    else if (entry.name.endsWith(".ts")) out.push(path);
  }
  return out;
}

function importsOf(relativePath: string): string[] {
  const text = readFileSync(join(ROOT, relativePath), "utf8");
  const imports: string[] = [];
  const pattern = /from\s+["']([^"']+)["']/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) imports.push(match[1]!);
  return imports;
}

const FORBIDDEN_IN_UI = ["source.ts", "source/", "settings/store.ts", "settings/adapters.ts", "../app/", "@modelcontextprotocol"];

describe("import boundaries", () => {
  test("views and components never reach the source, settings runtime or app layer", () => {
    const offenders: string[] = [];
    for (const relativePath of [...filesUnder("views"), ...filesUnder("components")]) {
      for (const specifier of importsOf(relativePath)) {
        if (FORBIDDEN_IN_UI.some((needle) => specifier.includes(needle))) {
          offenders.push(`${relativePath} imports ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  const SOURCE_MODULES = ["source.ts", ...filesUnder("source")];

  test("the source modules know nothing about the UI", () => {
    const offenders = SOURCE_MODULES.flatMap((path) =>
      importsOf(path)
        .filter((specifier) => specifier.includes("views/") || specifier.includes("components/") || specifier.includes("app/"))
        .map((specifier) => `${path} imports ${specifier}`),
    );
    expect(offenders).toEqual([]);
  });

  test("each transport is isolated: only source/mcp.ts touches the MCP SDK, and transports never import each other", () => {
    expect(SOURCE_MODULES).toContain("source/mcp.ts");
    expect(SOURCE_MODULES).toContain("source/http.ts");
    const sdkUsers = filesUnder(".").filter((path) => importsOf(path).some((specifier) => specifier.startsWith("@modelcontextprotocol")));
    expect(sdkUsers).toEqual(["source/mcp.ts"]);
    expect(importsOf("source/mcp.ts").filter((specifier) => specifier.includes("http"))).toEqual([]);
    expect(importsOf("source/http.ts").filter((specifier) => specifier.includes("mcp"))).toEqual([]);
    // The shared contract stays transport-free so a third source only implements it.
    expect(importsOf("source/types.ts").every((specifier) => specifier.endsWith("types.ts") || specifier.endsWith("capabilities.ts"))).toBe(true);
  });

  test("the source modules stay under the 250-line module rule", () => {
    const long = SOURCE_MODULES.map((path) => [path, readFileSync(join(ROOT, path), "utf8").split("\n").length] as const)
      .filter(([, lines]) => lines > 250);
    expect(long).toEqual([]);
  });

  test("only the bootstrap entry may construct storage adapters", () => {
    // `main.ts` is the bootstrap entry: it hands `createBrowserPersistence` to bootstrapSettings
    // and nothing else may touch URL or storage reading.
    const allowed = new Set(["settings/bootstrap.ts", "main.ts"]);
    const offenders: string[] = [];
    for (const relativePath of filesUnder(".").filter((path) => path !== "settings/adapters.ts")) {
      const imports = importsOf(relativePath);
      if (!allowed.has(relativePath) && imports.some((specifier) => specifier.includes("settings/adapters"))) {
        offenders.push(relativePath);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("no file outside main.ts calls createSource", () => {
    const offenders = filesUnder(".").filter((path) => {
      if (path === "main.ts" || path === "source.ts" || path.startsWith("source/")) return false;
      return importsOf(path).some((specifier) => specifier.endsWith("source.ts"));
    });
    // The controller may import source *types* only; check for the runtime factory specifically.
    const runtime = offenders.filter((path) =>
      readFileSync(join(ROOT, path), "utf8").includes("createSource"),
    );
    expect(runtime).toEqual([]);
  });
});
