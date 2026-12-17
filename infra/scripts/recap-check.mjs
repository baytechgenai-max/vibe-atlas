#!/usr/bin/env node
/**
 * End-to-end check of `vibe-atlas recap` against the built CLI.
 *
 * Builds a scratch git repository and a Claude Code transcript for it in a scratch
 * `CLAUDE_CONFIG_DIR` (a main session and one sub-agent: reads, a search, edits, a new file, an edit
 * to package.json and to CLAUDE.md, an edit outside the folder, a failed edit, a force push), then:
 *   1. `recap <repo>` prints the blast radius;
 *   2. `recap --json` matches it;
 *   3. `recap --session <prefix>` picks the older session; an unknown one fails with exit 1;
 *   4. `recap --open` serves the map with the edits marked (read over the companion's HTTP API),
 *      and the printed link focuses the folder the edits share;
 *   5. with a CDP port, loads that link in headless Chrome: no console error, and saves a screenshot.
 *
 *   node infra/scripts/recap-check.mjs [cdpPort] [screenshot.png]
 *
 * Run `bun run build` (or `npm run build:node`) first.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (typeof WebSocket === "undefined" && !process.execArgv.includes("--experimental-websocket")) {
  const result = spawnSync(process.execPath, ["--experimental-websocket", fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(result.status ?? 1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "..", "backend", "dist", "index.js");
const [cdpPort, shot = path.join(os.tmpdir(), "vibe-atlas-recap.png")] = process.argv.slice(2);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let checks = 0;
let failures = 0;
function check(label, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

// --- scratch repository and transcript ---------------------------------------------------------
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-recap-")));
const repo = path.join(scratch, "my project");
const config = path.join(scratch, "claude");
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
};
const git = (...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo, stdio: "ignore" });
fs.mkdirSync(repo);
git("init", "-q", "-b", "main");
for (const name of ["a", "b", "c", "d"]) write(`src/api/${name}.ts`, `export const ${name} = 1;\n`.repeat(30));
for (const name of ["x", "y"]) write(`src/ui/${name}.ts`, `export const ${name} = 2;\n`.repeat(30));
write("docs/guide.md", "# guide\n".repeat(40));
write("package.json", '{ "name": "p" }\n');
write("CLAUDE.md", "Be careful.\n");
git("add", "-A");
git("commit", "-q", "-m", "init");
// What the "agent" left on disk: two uncommitted edits and a new file.
fs.appendFileSync(path.join(repo, "src/api/a.ts"), "export const more = 1;\n");
fs.appendFileSync(path.join(repo, "package.json"), "\n");
write("src/api/new.ts", "export const n = 1;\nexport const m = 2;\n");

const folder = path.join(config, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
fs.mkdirSync(path.join(folder, "1111aaaa-main", "subagents"), { recursive: true });
let n = 0;
function call(name, input, at, result, sessionId = "1111aaaa-main") {
  const id = `toolu_${++n}`;
  const base = { cwd: repo, sessionId, timestamp: at };
  const lines = [JSON.stringify({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } })];
  if (result) {
    lines.push(
      JSON.stringify({
        ...base,
        type: "user",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok", ...(result.error ? { is_error: true } : {}) }] },
        toolUseResult: result.toolUseResult,
      }),
    );
  }
  return lines;
}
const patch = (plus, minus) => ({ structuredPatch: [{ lines: [...Array(plus).fill("+a"), ...Array(minus).fill("-b")] }] });
const main = [
  JSON.stringify({ type: "user", cwd: repo, sessionId: "1111aaaa-main", timestamp: "2026-12-17T08:00:00.000Z", message: { role: "user", content: "add a thing" } }),
  ...call("Read", { file_path: path.join(repo, "docs/guide.md") }, "2026-12-17T08:01:00.000Z", { toolUseResult: { type: "text" } }),
  ...call("Grep", { pattern: "export", path: "src/ui" }, "2026-12-17T08:02:00.000Z", { toolUseResult: { filenames: ["src/ui/x.ts", "src/ui/y.ts"] } }),
  ...call("Edit", { file_path: path.join(repo, "src/api/a.ts") }, "2026-12-17T08:03:00.000Z", { toolUseResult: patch(1, 0) }),
  ...call("Write", { file_path: path.join(repo, "src/api/new.ts"), content: "x" }, "2026-12-17T08:04:00.000Z", { toolUseResult: { type: "create", ...patch(2, 0) } }),
  ...call("Edit", { file_path: path.join(repo, "package.json") }, "2026-12-17T08:05:00.000Z", { toolUseResult: patch(1, 0) }),
  ...call("Edit", { file_path: path.join(repo, "CLAUDE.md") }, "2026-12-17T08:06:00.000Z", { toolUseResult: patch(1, 1) }),
  ...call("Edit", { file_path: path.join(scratch, "elsewhere", "notes.txt") }, "2026-12-17T08:07:00.000Z", { toolUseResult: patch(3, 0) }),
  ...call("Edit", { file_path: path.join(repo, "src/api/b.ts") }, "2026-12-17T08:08:00.000Z", { error: true }),
  ...call("Bash", { command: "git push --force origin main" }, "2026-12-17T08:09:00.000Z", { toolUseResult: { stdout: "" } }),
];
fs.writeFileSync(path.join(folder, "1111aaaa-main.jsonl"), main.join("\n") + "\n");
fs.writeFileSync(
  path.join(folder, "1111aaaa-main", "subagents", "agent-1.jsonl"),
  call("Edit", { file_path: path.join(repo, "src/api/c.ts") }, "2026-12-17T08:10:00.000Z", { toolUseResult: patch(2, 2) }).join("\n") + "\n",
);
// An older session, picked only by --session.
fs.writeFileSync(path.join(folder, "0000bbbb-old.jsonl"), call("Edit", { file_path: path.join(repo, "docs/guide.md") }, "2026-12-16T08:00:00.000Z", { toolUseResult: patch(1, 0) }, "0000bbbb-old").join("\n") + "\n");
fs.utimesSync(path.join(folder, "0000bbbb-old.jsonl"), new Date(2026, 0, 1), new Date(2026, 0, 1));

const env = { ...process.env, CLAUDE_CONFIG_DIR: config, VIBE_ATLAS_STATE_DIR: path.join(scratch, "state") };
const run = (...args) => spawnSync(process.execPath, [entry, ...args], { encoding: "utf8", env });
const children = [];
function cleanup() {
  for (const child of children) if (child.exitCode === null) child.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}

try {
  // --- 1. text -----------------------------------------------------------------------------------
  const t0 = performance.now();
  const text = run("recap", repo);
  const ms = Math.round(performance.now() - t0);
  check("recap exits 0", text.status === 0, text.stderr.trim() || `${ms} ms`);
  const out = text.stdout;
  for (const want of [
    "Claude Code session 1111aaaa",
    "incl. 1 sub-agent",
    "Edited 5 files in 2 areas, +7 −3 lines:",
    "src/api/new.ts",
    "new",
    "committed or undone since", // src/api/c.ts: edited per the transcript, clean on disk
    "Outside this folder (1):",
    "notes.txt",
    "CLAUDE.md  (the agent's own instructions or permissions)",
    "package.json  (dependencies)",
    "git push --force origin main  (force push)",
    "Read 3 files",
    "1 search",
    "1 edit failed and changed nothing.",
    "Add --open to see these edits on the map.",
  ]) {
    check(`text says ${JSON.stringify(want)}`, out.includes(want));
  }
  check("text never lists the older session's edit", !out.includes("docs/guide.md  +"));

  // --- 2. JSON -----------------------------------------------------------------------------------
  const json = run("recap", repo, "--json");
  let data = null;
  try {
    data = JSON.parse(json.stdout);
  } catch {
    // reported below
  }
  check("--json is one JSON object", json.status === 0 && data !== null);
  check("--json: edited files, dirty marks", data?.edited?.map((f) => `${f.path}:${f.dirty}`).sort().join(",") ===
    "CLAUDE.md:false,package.json:true,src/api/a.ts:true,src/api/c.ts:false,src/api/new.ts:true", data?.edited?.map((f) => `${f.path}:${f.dirty}`));

  // --- 3. picking sessions -------------------------------------------------------------------------
  const old = run("recap", repo, "--session", "0000");
  check("--session <prefix> picks an older session", old.status === 0 && old.stdout.includes("Claude Code session 0000bbbb") && old.stdout.includes("under docs/") && old.stdout.includes("  guide.md") && !old.stdout.includes("  ./"), old.status === 0 ? old.stdout.split("\n").slice(0, 4).join(" | ") : old.stderr.trim());
  const none = run("recap", repo, "--session", "zzzz");
  check("an unknown session exits 1 and lists the newest", none.status === 1 && /No session matches "zzzz"[\s\S]*1111aaaa/.test(none.stderr), none.stderr.trim());
  const empty = spawnSync(process.execPath, [entry, "recap", scratch], { encoding: "utf8", env });
  check("a folder with no sessions says so", empty.status === 1 && empty.stderr.includes("No Claude Code session found"), empty.stderr.trim());

  // --- 4. --open -----------------------------------------------------------------------------------
  const child = spawn(process.execPath, [entry, "recap", repo, "--open", "--companion-port", "0"], { stdio: ["ignore", "pipe", "pipe"], env });
  children.push(child);
  let printed = "";
  child.stdout.on("data", (chunk) => (printed += chunk));
  child.stderr.on("data", (chunk) => (printed += chunk));
  let link = null;
  for (let i = 0; i < 300 && !link; i++) {
    link = /http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+[^\s]*/.exec(printed)?.[0] ?? null;
    if (!link) await sleep(100);
  }
  check("recap --open prints the recap and a link", !!link && printed.includes("Edited 5 files"), link ?? printed);
  if (link) {
    const url = new URL(link);
    check("the link focuses the folder the edits share (none here: edits at the top and in src)", !url.searchParams.has("focus"), link);
    const token = url.searchParams.get("t");
    const res = await fetch(`${url.origin}/api/highlights?t=${token}`, { headers: { Host: url.host } });
    const body = await res.json();
    const byPath = Object.fromEntries((body.highlights ?? []).map((h) => [h.path, h]));
    check("highlights: plain edits are Done", byPath["src/api/a.ts"]?.kind === "done" && byPath["src/api/new.ts"]?.kind === "done", body.highlights);
    check("highlights: package.json and CLAUDE.md are Issue", byPath["package.json"]?.kind === "issue" && byPath["CLAUDE.md"]?.kind === "issue");
    check("highlights: notes say what happened", byPath["src/api/new.ts"]?.note === "Created (Write) +2 −0" && /Worth a look: dependencies/.test(byPath["package.json"]?.note ?? ""));
    check("highlights: nothing outside the folder, no failed edit", !Object.keys(byPath).some((p) => p.includes("notes.txt") || p === "src/api/b.ts"));
    const live = printed.includes("Live mode: files pulse");
    check("live mode is on, as in open", live);

    // --- 5. headless Chrome ------------------------------------------------------------------------
    if (cdpPort) {
      const target = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" })).json();
      const socket = new WebSocket(target.webSocketDebuggerUrl);
      const pending = new Map();
      const problems = [];
      let next = 0;
      socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.id && pending.has(message.id)) {
          const { resolve, reject } = pending.get(message.id);
          pending.delete(message.id);
          message.error ? reject(new Error(message.error.message)) : resolve(message.result);
        } else if (message.method === "Runtime.exceptionThrown") problems.push(message.params.exceptionDetails.text);
        else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") problems.push(JSON.stringify(message.params.args));
      };
      await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
      });
      const send = (method, params = {}) =>
        new Promise((resolve, reject) => {
          const id = ++next;
          pending.set(id, { resolve, reject });
          socket.send(JSON.stringify({ id, method, params }));
        });
      await send("Runtime.enable");
      await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      await send("Page.navigate", { url: link });
      let legend = "";
      for (let i = 0; i < 100; i++) {
        await sleep(200);
        const r = await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true });
        legend = r.result.value ?? "";
        if (/Issue/.test(legend) && /Done/.test(legend)) break;
      }
      check("the page shows Done and Issue in its legend", /Done/.test(legend) && /Issue/.test(legend), legend.slice(0, 300));
      await sleep(800);
      const png = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(shot, Buffer.from(png.data, "base64"));
      check("no console error or exception in the page", problems.length === 0, problems);
      console.log(`screenshot: ${shot}`);
      await fetch(`http://127.0.0.1:${cdpPort}/json/close/${target.id}`).catch(() => {});
      socket.close();
    }
  }
} catch (error) {
  check("no exception in the check itself", false, String(error?.stack ?? error));
} finally {
  cleanup();
}
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures === 0 ? 0 : 1);
