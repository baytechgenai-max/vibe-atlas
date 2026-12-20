/**
 * Two lockfiles, one set of versions. bun.lock is what the test suite, CI and releases install;
 * package-lock.json is what someone without bun gets from `npm ci` in the README's quick start.
 * Every direct dependency must resolve to the same version in both, so the from-source path runs
 * the code the suite tested (before package-lock.json, `npm install` took the newest in range:
 * the MCP SDK 2.6.0 where the suite ran 2.4.0). `npm ci` itself refuses a package-lock.json that
 * no longer matches package.json (the quickstart CI job runs it).
 *
 * After changing a dependency with bun, regenerate package-lock.json (see CONTRIBUTING.md).
 */
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dir, "..", "..");
const bunLock = fs.readFileSync(path.join(root, "bun.lock"), "utf8");
const npmLock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8")) as {
  lockfileVersion: number;
  packages: Record<string, { version?: string; resolved?: string; link?: boolean }>;
};

function bunVersion(name: string): string | undefined {
  const escaped = name.replace(/[/.]/g, "\\$&");
  return bunLock.match(new RegExp(`\\n {4}"${escaped}": \\["${escaped}@([^"]+)"`))?.[1];
}

describe("lockfiles", () => {
  const workspaces = ["", "backend", "frontend"];
  const direct = workspaces.flatMap((dir) => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, dir, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
    return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).map((name) => ({ dir: dir || "(root)", name }));
  });

  test("every direct dependency has one version in bun.lock and package-lock.json", () => {
    expect(direct.length).toBeGreaterThan(10);
    const mismatched = direct
      .map(({ dir, name }) => ({ dir, name, bun: bunVersion(name), npm: npmLock.packages[`node_modules/${name}`]?.version }))
      .filter((row) => !row.bun || row.bun !== row.npm);
    expect(mismatched).toEqual([]);
  });

  test("package-lock.json resolves from the public registry only", () => {
    expect(npmLock.lockfileVersion).toBe(3);
    const elsewhere = Object.entries(npmLock.packages).filter(([, p]) => !p.link && p.resolved && !p.resolved.startsWith("https://registry.npmjs.org/"));
    // The two workspaces are links to their own folders.
    expect(Object.entries(npmLock.packages).filter(([, p]) => p.link).map(([name, p]) => [name, p.resolved])).toEqual([
      ["node_modules/vibe-atlas", "backend"],
      ["node_modules/vibe-atlas-ui", "frontend"],
    ]);
    expect(elsewhere).toEqual([]);
  });
});
