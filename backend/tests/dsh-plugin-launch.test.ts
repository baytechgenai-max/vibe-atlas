/**
 * The dsh plugin's default command must not fetch an unpublished npm name.
 *
 * Before this check, `dsh plugin add ./code/dsh-plugin` from a clone, without the documented
 * command/args patch, registered `npx -y vibe-atlas@^0.1.0 --stdio`: npx would download whatever
 * someone publishes under `vibe-atlas`. launch.js now runs the clone's own built server, or
 * refuses, until the plugin's package.json says the server is on npm.
 */
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// @ts-expect-error -- plain JS module without types
import { inspect, resolveLaunch, serverArgs } from "../../code/dsh-plugin/launch.js";

const ROOT = path.resolve(import.meta.dir, "..", "..");
const PLUGIN = path.join(ROOT, "code", "dsh-plugin");
const DEFAULTS = { command: "npx", args: ["-y", "vibe-atlas@^0.1.0", "--stdio"] };

type Found = { serverOnNpm: boolean; checkout: string | null; localServer: string | null };
const launch = (config: { command: string; args: string[] }, found: Found) => resolveLaunch(config, DEFAULTS, found);

/** A throwaway layout: <tmp>/code/dsh-plugin (and optionally <tmp>/backend). */
function layout(opts: { serverOnNpm?: boolean; backend?: boolean; built?: boolean }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-plugin-"));
  const dir = path.join(tmp, "code", "dsh-plugin");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "dsh-vibe-atlas", vibeAtlas: { serverOnNpm: opts.serverOnNpm ?? false } }));
  if (opts.backend) {
    fs.mkdirSync(path.join(tmp, "backend", "dist"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "backend", "package.json"), JSON.stringify({ name: "vibe-atlas" }));
    if (opts.built) fs.writeFileSync(path.join(tmp, "backend", "dist", "index.js"), "");
  }
  return { tmp, dir, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

describe("dsh plugin launch (no npx for an unpublished name)", () => {
  test("installed package, server not on npm: the default npx command is refused with a clear message", () => {
    expect(() => launch(DEFAULTS, { serverOnNpm: false, checkout: null, localServer: null })).toThrow(/not published on npm yet/);
  });

  test("installed package, server on npm: the default npx command is used", () => {
    expect(launch(DEFAULTS, { serverOnNpm: true, checkout: null, localServer: null })).toEqual(DEFAULTS);
  });

  test("clone with a built server: runs it with node, never npx", () => {
    const got = launch(DEFAULTS, { serverOnNpm: false, checkout: "/c", localServer: "/c/backend/dist/index.js" });
    expect(got).toEqual({ command: "node", args: ["/c/backend/dist/index.js", "--stdio"] });
  });

  test("clone without a build: refuses and says to build", () => {
    expect(() => launch(DEFAULTS, { serverOnNpm: false, checkout: "/c", localServer: null })).toThrow(/not built yet/);
  });

  test("a command or args the user set are used as given", () => {
    const own = { command: "node", args: ["/x/backend/dist/index.js", "--stdio", "--no-companion"] };
    expect(launch(own, { serverOnNpm: false, checkout: null, localServer: null })).toEqual(own);
    const pinned = { command: "npx", args: ["-y", "vibe-atlas@0.1.0", "--stdio"] };
    expect(launch(pinned, { serverOnNpm: false, checkout: null, localServer: null })).toEqual(pinned);
  });

  test("server args: the view's own tools are left out unless appTools is set, and root comes last", () => {
    // Core dsh offers every listed tool to the model and renders no views (checked 2026-12-20).
    expect(serverArgs(["/c/backend/dist/index.js", "--stdio"], {})).toEqual(["/c/backend/dist/index.js", "--stdio", "--no-app-tools"]);
    expect(serverArgs(["x", "--stdio"], { root: "/p" })).toEqual(["x", "--stdio", "--no-app-tools", "--root", "/p"]);
    expect(serverArgs(["x", "--stdio"], { appTools: true, root: "/p" })).toEqual(["x", "--stdio", "--root", "/p"]);
    expect(serverArgs(["x", "--no-app-tools"], {})).toEqual(["x", "--no-app-tools"]);
  });

  test("inspect: a clone is recognised by backend/package.json named vibe-atlas beside the plugin", () => {
    const built = layout({ backend: true, built: true });
    const bare = layout({ backend: true });
    const pkg = layout({ serverOnNpm: true });
    try {
      expect(inspect(built.dir)).toEqual({ serverOnNpm: false, checkout: built.tmp, localServer: path.join(built.tmp, "backend", "dist", "index.js") });
      expect(inspect(bare.dir)).toEqual({ serverOnNpm: false, checkout: bare.tmp, localServer: null });
      expect(inspect(pkg.dir)).toEqual({ serverOnNpm: true, checkout: null, localServer: null });
    } finally {
      built.cleanup();
      bare.cleanup();
      pkg.cleanup();
    }
  });

  test("this repository: the plugin is marked not on npm, and it sits in a clone", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN, "package.json"), "utf8"));
    expect(manifest.vibeAtlas?.serverOnNpm).toBe(false);
    expect(manifest.files).toContain("launch.js");
    expect(inspect(PLUGIN).checkout).toBe(ROOT);
    // index.js goes through resolveLaunch with the same defaults this test uses.
    const entry = fs.readFileSync(path.join(PLUGIN, "index.js"), "utf8");
    expect(entry).toContain("resolveLaunch(config, DEFAULT_LAUNCH, inspect())");
    expect(entry).toContain("serverArgs(launch.args, config)");
    expect(entry).toContain(`const DEFAULT_LAUNCH = { command: 'npx', args: ['-y', 'vibe-atlas@^0.1.0', '--stdio'] }`);
  });
});
