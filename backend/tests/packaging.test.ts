/**
 * What gets published: the two npm packages' manifests agree with the code and with each other.
 * `infra/scripts/pack-check.mjs` checks the packed tarballs end to end (offline install, MCP over
 * stdio, the plugin's registered command); these are the fast, static invariants behind it.
 */
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { VERSION } from "../src/server.ts";

const ROOT = path.join(import.meta.dir, "..", "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

interface Manifest {
  name: string;
  version: string;
  main?: string;
  bin?: Record<string, string>;
  files?: string[];
  keywords?: string[];
  dependencies?: Record<string, string>;
  exports?: Record<string, string>;
  icon?: string;
  engines?: { dsh?: string; node?: string };
  dsh?: { bundle?: { patch?: string } };
  repository?: { type?: string; url?: string; directory?: string };
  homepage?: string;
  bugs?: { url?: string };
  mcpName?: string;
}

const server = JSON.parse(read("backend/package.json")) as Manifest;
const plugin = JSON.parse(read("code/dsh-plugin/package.json")) as Manifest;

describe("vibe-atlas (the server package)", () => {
  test("is a bundled CLI: no runtime dependencies, a bin in dist, no main pointing at nothing", () => {
    // `bun build` inlines every import into dist/index.js (the Docker image runs it with no
    // node_modules). Declaring them again would make `npx vibe-atlas` download them for nothing and
    // make an offline install fail.
    expect(server.dependencies ?? {}).toEqual({});
    expect(server.bin).toEqual({ "vibe-atlas": "dist/index.js" });
    expect(server.main).toBeUndefined();
    expect(server.files).toEqual(["dist"]);
    expect(read("backend/package.json")).not.toContain("dist/server.js");
  });

  test("ships LICENSE and README, and its version is the one the server reports", () => {
    expect(fs.existsSync(path.join(ROOT, "backend/LICENSE"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "backend/README.md"))).toBe(true);
    expect(server.version).toBe(VERSION);
    expect(server.engines?.node).toBe(">=20");
  });

  test("is not tagged as a dsh plugin (it has no dsh manifest; dsh-vibe-atlas is the plugin)", () => {
    expect(server.keywords).not.toContain("dsh-plugin");
    expect(plugin.keywords).toContain("dsh-plugin");
  });

  test("the build copies the UI bundle next to the bin, where the server looks for it", () => {
    expect(read("backend/package.json")).toContain("scripts/copy-ui.mjs");
    expect(read("backend/scripts/copy-ui.mjs")).toContain('"dist", "ui", "atlas.html"');
    // dist/index.js resolves `ui/atlas.html` beside itself.
    expect(read("backend/src/index.ts")).toContain('path.join(here, "ui", "atlas.html")');
  });
});

describe("dsh-vibe-atlas (the plugin package)", () => {
  const dir = path.join(ROOT, "code", "dsh-plugin");

  test("every file it names exists and is packed", () => {
    expect(plugin.name).toBe("dsh-vibe-atlas");
    expect(plugin.engines?.dsh).toBeString();
    const named = [plugin.main, plugin.icon, plugin.dsh?.bundle?.patch, ...Object.values(plugin.exports ?? {})].filter(Boolean) as string[];
    for (const file of named) expect(fs.existsSync(path.join(dir, file))).toBe(true);
    for (const file of plugin.files ?? []) expect(fs.existsSync(path.join(dir, file))).toBe(true);
    expect(plugin.files).toEqual(expect.arrayContaining(["index.js", "cordis.patch.yml", "icon.svg", "locale"]));
    expect(fs.existsSync(path.join(dir, "LICENSE"))).toBe(true);
  });

  test("the profile row loads this package under the plugin's own name", () => {
    const patch = read(`code/dsh-plugin/${plugin.dsh?.bundle?.patch}`).replace(/^\s*#.*$/gm, "");
    const entry = read("code/dsh-plugin/index.js");
    expect(patch).toContain(`name: ${plugin.name}`);
    const rowId = /- id:\s*(\S+)/.exec(patch)?.[1];
    expect(entry).toContain(`export const name = '${rowId}'`);
    expect(entry).toContain("export const inject = ['mcpManager']");
    expect(entry).toContain("export function apply(");
    expect(entry).toContain("export const Config = Schema.object(");
  });

  test("its default command asks for a server range that includes this release", () => {
    const range = /'vibe-atlas@\^(\d+)\.(\d+)\.(\d+)'/.exec(read("code/dsh-plugin/index.js"));
    expect(range).not.toBeNull();
    const [major, minor, patch] = server.version.split(".").map(Number) as [number, number, number];
    const [, wantMajor, wantMinor, wantPatch] = range!.map(Number) as [number, number, number, number];
    expect(major).toBe(wantMajor);
    if (wantMajor === 0) expect(minor).toBe(wantMinor);
    else expect(minor).toBeGreaterThanOrEqual(wantMinor);
    if (minor === wantMinor) expect(patch).toBeGreaterThanOrEqual(wantPatch);
    expect(read("code/dsh-plugin/index.js")).toContain("'--stdio'");
  });

  test("its Discover-page text is present", () => {
    const locale = JSON.parse(read("code/dsh-plugin/locale/en.json")) as { meta?: { title?: string; description?: string } };
    expect(locale.meta?.title).toBe("Vibe Atlas");
    expect(locale.meta?.description?.length).toBeGreaterThan(20);
  });
});

describe("both packages", () => {
  test("point at one repository, each at its own directory (the org is a marked placeholder until named)", () => {
    // `GITHUB-ORG-TBD` stands for the GitHub organization the owner has not named yet;
    // infra/scripts/release.sh and the release workflow refuse to publish while it is present.
    const repo = /^git\+https:\/\/github\.com\/([^/]+\/[^/]+)\.git$/.exec(server.repository?.url ?? "")?.[1];
    expect(repo).toBeString();
    for (const [manifest, directory] of [[server, "backend"], [plugin, "code/dsh-plugin"]] as const) {
      expect(manifest.repository).toEqual({ type: "git", url: `git+https://github.com/${repo}.git`, directory });
      expect(manifest.homepage).toBe(`https://github.com/${repo}#readme`);
      expect(manifest.bugs).toEqual({ url: `https://github.com/${repo}/issues` });
      expect(fs.existsSync(path.join(ROOT, directory))).toBe(true);
    }
  });

  test("the MCP Registry entry names the same server, package and version", () => {
    // The official registry checks `mcpName` in the published package.json against `name` in
    // server.json, and a GitHub-authenticated namespace must be io.github.<owner>/.
    const repo = /^git\+https:\/\/github\.com\/([^/]+)\/([^/]+)\.git$/.exec(server.repository?.url ?? "");
    const entry = JSON.parse(read("infra/registry/server.json")) as {
      name: string;
      description: string;
      version: string;
      repository: { url: string };
      packages: { registryType: string; identifier: string; version: string; transport: { type: string }; packageArguments?: { value?: string }[] }[];
    };
    expect(server.mcpName).toBe(`io.github.${repo?.[1]}/vibe-atlas`);
    expect(entry.name).toBe(server.mcpName!);
    expect(entry.description.length).toBeLessThanOrEqual(100);
    expect(entry.version).toBe(server.version);
    expect(entry.repository.url).toBe(`https://github.com/${repo?.[1]}/${repo?.[2]}`);
    expect(entry.packages).toHaveLength(1);
    expect(entry.packages[0]).toMatchObject({ registryType: "npm", identifier: server.name, version: server.version, transport: { type: "stdio" } });
    expect(entry.packages[0]!.packageArguments?.map((a) => a.value)).toEqual(["--stdio"]);
  });

  test("ship the root MIT license, held by Vibe Atlas contributors", () => {
    const license = read("LICENSE");
    expect(license).toContain("Copyright (c) 2026 Vibe Atlas contributors");
    expect(read("backend/LICENSE")).toBe(license);
    expect(read("code/dsh-plugin/LICENSE")).toBe(license);
    expect(server).toMatchObject({ license: "MIT" });
    expect(plugin).toMatchObject({ license: "MIT" });
  });
});
