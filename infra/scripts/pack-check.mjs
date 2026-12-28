#!/usr/bin/env node
/**
 * Release rehearsal, local and offline. Publishes nothing.
 *
 *   bun run build && node infra/scripts/pack-check.mjs [dir to map]
 *
 * 1. `npm pack` both packages into a scratch directory and check what each tarball holds: no
 *    sources, tests or fixtures; LICENSE, README and the bundled `ui://` resource present.
 * 2. Install the server tarball into an empty project with `npm install --offline`. The bundle is
 *    self-contained, so this must succeed with nothing in the npm cache and add no other package.
 * 3. Talk MCP to the installed `vibe-atlas` bin over stdio: initialize, tools/list, the `ui://`
 *    resource, `show_atlas`, `highlight_files` and the view's `atlas_data` polls.
 * 4. Load the dsh plugin from its tarball against a stand-in MCP manager (and a minimal stand-in
 *    for its `@deepseek-ai/schemastery` peer, which is not installed here), check the profile row,
 *    check that as packed (`vibeAtlas.serverOnNpm: false`) it refuses the npx default, then mark
 *    the server as on npm the way the release workflow does and start the server exactly as the
 *    plugin registers it (`npx -y vibe-atlas@^x.y.z --stdio`)
 *    from the scratch project, offline, and list its tools.
 *
 * Exits non-zero when any check fails. The scratch directory is removed unless `KEEP=1`. Runs on
 * Linux, macOS and Windows (CI runs it on all three): npm, npx and the installed bin are batch
 * files on Windows, started through cmd.exe (`commands.mjs`).
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { binPath, command, stop, tar } from "./commands.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.join(here, "..", "..");
const dir = path.resolve(process.argv[2] ?? path.join(project, "data", "fixtures", "mini-repo"));
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-pack-")));

let checks = 0;
let failures = 0;
function check(ok, label, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

const run = (cmd, args, cwd, env = {}) =>
  execFileSync(...command(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } }));

/** `npm pack --json` into the scratch directory; returns the tarball path and its file list. */
function pack(packageDir) {
  const [info] = JSON.parse(run("npm", ["pack", "--json", "--pack-destination", scratch], packageDir));
  return { file: path.join(scratch, info.filename), files: info.files.map((f) => f.path), size: info.size, name: info.name, version: info.version };
}

/** A tiny newline-delimited JSON-RPC client over a child's stdio. */
function rpc(child) {
  let buffer = "";
  let nextId = 1;
  const pending = new Map();
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    for (let nl = buffer.indexOf("\n"); nl >= 0; nl = buffer.indexOf("\n")) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      const waiter = pending.get(message.id);
      if (waiter) {
        pending.delete(message.id);
        message.error ? waiter.reject(new Error(message.error.message)) : waiter.resolve(message.result);
      }
    }
  });
  return {
    request(method, params = {}) {
      const id = nextId++;
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        setTimeout(() => pending.has(id) && reject(new Error(`${method} timed out`)), 60_000);
      });
    },
    notify(method, params = {}) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
    },
  };
}

async function initialize(client) {
  const init = await client.request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } },
    clientInfo: { name: "pack-check", version: "0.0.0" },
  });
  client.notify("notifications/initialized");
  return init;
}

const offline = { npm_config_offline: "true", npm_config_audit: "false", npm_config_fund: "false", npm_config_update_notifier: "false" };

try {
  // 1. Tarballs.
  const server = pack(path.join(project, "backend"));
  const plugin = pack(path.join(project, "code", "dsh-plugin"));
  const forbidden = (files) => files.filter((f) => /(^|\/)(src|tests?|fixtures|node_modules|scripts)\//.test(f) || /\.(test|spec)\.|\.tsbuildinfo$|^\.env/.test(f));
  check(forbidden(server.files).length === 0 && forbidden(plugin.files).length === 0, "tarballs hold no sources, tests, fixtures or scripts", [...forbidden(server.files), ...forbidden(plugin.files)]);
  check(["LICENSE", "README.md", "package.json", "dist/index.js", "dist/ui/atlas.html"].every((f) => server.files.includes(f)), `${server.name}: LICENSE, README, bin and the ui:// bundle are packed`, server.files);
  check(["LICENSE", "README.md", "package.json", "index.js", "launch.js", "cordis.patch.yml", "icon.svg", "locale/en.json"].every((f) => plugin.files.includes(f)), `${plugin.name}: LICENSE, README, entry, launcher, profile layer, icon and locale are packed`, plugin.files);
  console.log(`      ${server.name}@${server.version} ${(server.size / 1024).toFixed(0)} KB packed, ${server.files.length} files; ${plugin.name}@${plugin.version} ${(plugin.size / 1024).toFixed(1)} KB, ${plugin.files.length} files`);

  // 2. Offline install into an empty project.
  const app = path.join(scratch, "app");
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "pack-check-app", private: true }));
  let installed = true;
  try {
    run("npm", ["install", "--no-package-lock", server.file], app, offline);
  } catch (error) {
    installed = false;
    console.log(String(error.stderr ?? error).split("\n").slice(0, 3).join("\n"));
  }
  const modules = installed ? fs.readdirSync(path.join(app, "node_modules")).filter((n) => !n.startsWith(".")) : [];
  check(installed && modules.length === 1 && modules[0] === "vibe-atlas", "the server installs offline and adds no other package", modules);
  const bin = binPath(app, "vibe-atlas");
  const version = installed ? run(bin, ["--version"], app).trim() : "";
  check(version === server.version, "the installed bin runs and reports the package version", version);

  // 3. MCP over stdio against the installed bin.
  if (installed) {
    const child = spawn(...command(bin, ["--stdio", "--root", dir], { cwd: app, stdio: ["pipe", "pipe", "pipe"] }));
    let stderr = "";
    child.stderr.on("data", (c) => (stderr += c));
    const client = rpc(child);
    try {
      const init = await initialize(client);
      check(init.serverInfo?.name === "vibe-atlas" && init.serverInfo?.version === server.version, "initialize: server name and version", init.serverInfo);
      const { tools } = await client.request("tools/list");
      const names = tools.map((t) => t.name).sort();
      check(JSON.stringify(names) === JSON.stringify(["activity_heatmap", "agent_overlaps", "atlas_data", "compare_agents", "compare_folders", "compare_sessions", "file_history", "file_preview", "get_hotspots", "highlight_files", "projects", "search_sessions", "session_digest", "session_recap", "session_stats", "session_timeline", "show_atlas", "top_commands"]), "tools/list: eighteen tools", names);
      const appOnly = tools.filter((t) => t._meta?.ui?.visibility?.includes("app") && !t._meta.ui.visibility.includes("model")).map((t) => t.name).sort();
      check(JSON.stringify(appOnly) === JSON.stringify(["atlas_data", "file_preview"]), "tools/list: the view-only tools are hidden from the model", appOnly);
      const uri = tools.find((t) => t.name === "show_atlas")?._meta?.ui?.resourceUri;
      const resource = await client.request("resources/read", { uri });
      const html = resource.contents?.[0]?.text ?? "";
      check(/^ui:\/\//.test(uri) && /<html/i.test(html) && !/<script[^>]+src=/i.test(html) && html.length > 100_000, "resources/read: the ui:// resource is the bundled single-file view", { uri, mimeType: resource.contents?.[0]?.mimeType, kb: Math.round(html.length / 1024) });

      const shown = await client.request("tools/call", { name: "show_atlas", arguments: {} });
      const snapshot = shown._meta?.atlas;
      check(!shown.isError && /Vibe Atlas for/.test(shown.content?.[0]?.text ?? "") && snapshot?.files?.length > 0, "show_atlas: a text summary for the model, the map in _meta", { files: snapshot?.files?.length, text: shown.content?.[0]?.text?.split("\n")[0] });
      check(typeof shown._meta?.atlasRev === "string", "show_atlas: the map revision rides along for the view", shown._meta?.atlasRev);
      const first = snapshot.files[0][0];
      const marked = await client.request("tools/call", { name: "highlight_files", arguments: { files: [{ path: first, kind: "reading" }] } });
      check(!marked.isError && marked._meta?.atlas?.highlights?.some((h) => h.path === first), "highlight_files: the pushed map carries the highlight", first);
      const highlightRev = marked._meta.atlasRev.split(".")[1];
      const poll = await client.request("tools/call", { name: "atlas_data", arguments: { highlights_only: true, since: highlightRev } });
      check(poll.structuredContent?.notModified === true, "atlas_data: a poll with the pushed revision is not modified", poll.structuredContent);
      const scan = run(bin, ["scan", dir, "--root", dir], app);
      check(/files, [\d,]+ lines/.test(scan), "vibe-atlas scan prints a summary", scan.split("\n")[0]);
    } catch (error) {
      check(false, "MCP session over stdio", `${error.message}; stderr: ${stderr.trim().split("\n").slice(-2).join(" | ")}`);
    } finally {
      await stop(child);
    }
  }

  // 4. The dsh plugin from its tarball.
  const pluginDir = path.join(scratch, "plugin");
  fs.mkdirSync(pluginDir);
  execFileSync(tar, ["xzf", plugin.file, "-C", pluginDir], { cwd: scratch, stdio: ["ignore", "pipe", "pipe"] });
  const pkgDir = path.join(pluginDir, "package");
  const manifest = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
  const missing = [...Object.values(manifest.exports ?? {}), manifest.main, manifest.icon, manifest.dsh?.bundle?.patch].filter((p) => p && !fs.existsSync(path.join(pkgDir, p)));
  check(missing.length === 0, "plugin: main, icon, exports and the bundle patch exist in the tarball", missing);
  const patch = fs.readFileSync(path.join(pkgDir, manifest.dsh.bundle.patch), "utf8");
  const rowId = /- id:\s*(\S+)/.exec(patch.replace(/^#.*$/gm, ""))?.[1];
  const rowName = /name:\s*(\S+)/.exec(patch.replace(/^#.*$/gm, ""))?.[1];
  check(rowName === manifest.name, "plugin: the profile row loads this package", { rowId, rowName, package: manifest.name });

  // A minimal stand-in for the Schemastery peer: chainable builders and object defaults.
  const stub = path.join(pluginDir, "node_modules", "@deepseek-ai", "schemastery");
  fs.mkdirSync(stub, { recursive: true });
  fs.writeFileSync(path.join(stub, "package.json"), JSON.stringify({ name: "@deepseek-ai/schemastery", type: "module", main: "index.js" }));
  fs.writeFileSync(
    path.join(stub, "index.js"),
    `const leaf = () => { const s = (v) => (v === undefined ? s.fallback : v); s.default = (v) => ((s.fallback = v), s); s.description = () => s; return s; };
const Schema = { string: leaf, number: leaf, boolean: leaf, array: () => leaf(),
  object(shape) { const s = (input = {}) => Object.fromEntries(Object.entries(shape).map(([k, f]) => [k, f(input[k])])); s.description = () => s; return s; } };
export default Schema;\n`,
  );
  const mod = await import(pathToFileURL(path.join(pkgDir, manifest.main)).href);
  check(mod.name === rowId && mod.inject?.includes("mcpManager"), "plugin: its name matches the profile row id and it waits for mcpManager", { name: mod.name, inject: mod.inject });
  const registered = [];
  const ctx = { mcpManager: { register: (name, spec) => registered.push({ name, spec }) } };
  // As packed, the plugin is marked "server not on npm yet" and must refuse the npx default.
  let refusal = "";
  try {
    mod.apply(ctx, mod.Config({ root: dir }));
  } catch (error) {
    refusal = String(error.message);
  }
  check(registered.length === 0 && /not published on npm yet/.test(refusal), "plugin: as packed (server not on npm yet) it refuses to run npx", refusal || registered);
  // The release workflow sets vibeAtlas.serverOnNpm after publishing the server; check that form.
  const pluginManifest = path.join(pkgDir, "package.json");
  fs.writeFileSync(pluginManifest, JSON.stringify({ ...manifest, vibeAtlas: { ...manifest.vibeAtlas, serverOnNpm: true } }, null, 2));
  mod.apply(ctx, mod.Config({ root: dir }));
  const spec = registered[0]?.spec;
  const pinned = spec?.args?.find((a) => a.startsWith("vibe-atlas@"))?.slice("vibe-atlas@".length) ?? "";
  const caret = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(pinned);
  const [maj, min, pat] = server.version.split(".").map(Number);
  const satisfied =
    caret && (Number(caret[1]) > 0 ? maj === Number(caret[1]) && (min > Number(caret[2]) || (min === Number(caret[2]) && pat >= Number(caret[3])))
      : maj === 0 && min === Number(caret[2]) && pat >= Number(caret[3]));
  check(registered.length === 1 && spec.transport === "stdio" && spec.args.includes("--stdio") && spec.args.at(-1) === dir, "plugin: apply registers one stdio server with the configured root", registered);
  check(Boolean(satisfied), `plugin: its default range ${pinned} accepts the server being released (${server.version})`);

  // The exact command the plugin registers, run from the scratch project, offline.
  if (installed && spec) {
    // As an MCP host starts it: through a shell on Windows, where npx is npx.cmd.
    const child = spawn(...command(spec.command, spec.args, { cwd: app, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...offline } }));
    let stderr = "";
    child.stderr.on("data", (c) => (stderr += c));
    try {
      const client = rpc(child);
      const init = await initialize(client);
      const { tools } = await client.request("tools/list");
      // The plugin passes --no-app-tools: core dsh offers every listed tool to the model, so the view's two are left out.
      const names = tools.map((t) => t.name);
      check(init.serverInfo?.version === server.version && tools.length === 16 && !names.includes("atlas_data"), `plugin: "${spec.command} ${spec.args.join(" ")}" starts the packed server offline, without the view's own tools`, { version: init.serverInfo?.version, tools: names });
    } catch (error) {
      check(false, "plugin: the registered command starts the server", `${error.message}; ${stderr.trim().split("\n").slice(-2).join(" | ")}`);
    } finally {
      await stop(child);
    }
  }
} finally {
  if (process.env.KEEP === "1") console.log(`scratch kept at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}

console.log(`\n${checks - failures}/${checks} checks passed.`);
process.exit(failures === 0 ? 0 : 1);
