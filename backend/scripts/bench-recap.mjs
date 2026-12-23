#!/usr/bin/env node
/**
 * Synthetic benchmark for `vibe-atlas recap` and `vibe-atlas sessions` on a large input: a
 * throwaway git repository (3,000 files by default) and Claude Code transcripts in a throwaway
 * home folder (one session of 400 tool calls with large shell outputs, 23 older sessions).
 * Deterministic: fixed timestamps, seeded content, fixed TZ; only the clock and memory move.
 *
 *   bun run --cwd backend build
 *   node backend/scripts/bench-recap.mjs [--runs 3] [--out <dir>] [--baseline <json>]
 *        [--files 3000] [--calls 400] [--sessions 24] [--big 300] [--keep] [--profile <name>]
 *
 * Measures wall time and peak RSS of each command (`/usr/bin/time -l` on macOS, `-v` on Linux)
 * and prints one JSON summary: per command the median of `--runs`, its sha256 over the normalized
 * output (temp paths replaced by `<WORK>`, `sessions --json`'s `ms` zeroed) and, with
 * `--baseline`, the change against an earlier summary. `--out <dir>` keeps the raw outputs.
 * Exports {@link buildWorkspace} and {@link normalizeOutput} for tests.
 */
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.resolve(here, "..", "dist", "index.js");

/** A seeded PRNG (mulberry32): every run writes the same bytes. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fixed session start (2026-12-20 10:00:00 UTC) so every run prints the same clock times. */
const T0 = Date.parse("2026-12-20T10:00:00.000Z");

/** File content: `lines` lines of plain source-like text. */
function fileText(seed, lines) {
  const r = rng(seed);
  const out = [];
  for (let i = 0; i < lines; i++) out.push(`export const value${i} = ${Math.floor(r() * 1e6)}; // ${["parse", "scan", "group", "count", "sort"][i % 5]} line ${i}`);
  return `${out.join("\n")}\n`;
}

/** Shell output of about `bytes` bytes: test/build-like lines, deterministic. */
function shellOutput(kind, bytes, seed) {
  const r = rng(seed);
  const lines = [];
  let n = 0;
  if (kind === "test") {
    lines.push("bun test v1.3.14");
    while (n < bytes) {
      const l = `(pass) scanner > area ${Math.floor(r() * 12)} > counts lines [${(r() * 9).toFixed(2)}ms]`;
      lines.push(l);
      n += l.length + 1;
    }
    lines.push("", " 118 pass", " 2 skip", " 0 fail", "Ran 120 tests across 14 files. [1.42s]");
  } else {
    lines.push("$ bun run build");
    while (n < bytes) {
      const l = `src/area-${Math.floor(r() * 12)}/mod${Math.floor(r() * 40)}/file${Math.floor(r() * 3000)}.ts:${Math.floor(r() * 400)}:${Math.floor(r() * 90)} - info: bundled ${Math.floor(r() * 900)} modules (${Math.floor(r() * 90)}.${Math.floor(r() * 9)}ms)`;
      lines.push(l);
      n += l.length + 1;
    }
    lines.push("  dist/index.js  3.3mb", "Done in 2.14s");
  }
  return lines.join("\n");
}

/**
 * Writes the synthetic repo and transcripts under `dir` (created if needed).
 * @returns `{ dir, home, repo, bigSession }`.
 */
export function buildWorkspace(options = {}) {
  const { dir, files = 3000, calls = 400, sessions = 24, big = 300 } = options;
  const home = path.join(dir, "home");
  const repo = path.join(dir, "repo");
  const project = path.join(home, ".claude", "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  const rand = rng(42);

  // --- the repository: `files` source files over src/area-N/modM/, plus tests, docs and config ---
  const rels = [];
  const AREAS = 12;
  for (let i = 0; i < files; i++) {
    const area = `area-${i % AREAS}`;
    const mod = `mod${Math.floor(i / AREAS) % 40}`;
    const rel = i % 9 === 0 ? `tests/${area}/${mod}/file${i}.test.ts` : i % 23 === 0 ? `docs/${area}/note${i}.md` : `src/${area}/${mod}/file${i}.ts`;
    rels.push(rel);
    const file = path.join(repo, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const lines = rel.endsWith(".md") ? 12 : 20 + Math.floor(rand() * 120);
    fs.writeFileSync(file, fileText(i + 1, lines));
  }
  const configs = {
    "package.json": '{\n  "name": "bench-repo",\n  "private": true,\n  "scripts": { "build": "bun build src/index.ts", "test": "bun test" }\n}\n',
    ".github/workflows/ci.yml": "name: ci\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: bun test\n",
    ".env.example": "API_KEY=\nDATABASE_URL=\n",
  };
  for (const [rel, text] of Object.entries(configs)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
    rels.push(rel);
  }
  const git = (args, env = {}) =>
    execFileSync("git", ["-C", repo, "-c", "user.name=Bench", "-c", "user.email=bench@example.test", "-c", "commit.gpgsign=false", ...args], {
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", ...env },
      stdio: "ignore",
    });
  git(["init", "-q", "-b", "main"]);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "initial import of the bench repository"], { GIT_AUTHOR_DATE: "2026-12-19T09:00:00Z", GIT_COMMITTER_DATE: "2026-12-19T09:00:00Z" });
  // Committed during the session (the agent's own commit): two files, inside the window.
  fs.writeFileSync(path.join(repo, rels[1]), fileText(9001, 40));
  fs.writeFileSync(path.join(repo, rels[2]), fileText(9002, 60));
  git(["add", rels[1], rels[2]]);
  git(["commit", "-q", "-m", "tidy scanner grouping"], { GIT_AUTHOR_DATE: "2026-12-20T10:12:00Z", GIT_COMMITTER_DATE: "2026-12-20T10:12:00Z" });

  const iso = (ms) => new Date(ms).toISOString();

  /** One Claude Code transcript of `count` tool calls; returns the JSONL text. */
  function transcript(id, count, seed, bigBytes, t0) {
    const r = rng(seed);
    const lines = [];
    const base = { cwd: repo, sessionId: id, version: "2.1.351", gitBranch: "main" };
    let at = t0;
    let seq = 0;
    const nextId = () => `toolu_${seed}_${String(++seq).padStart(5, "0")}`;
    const tick = () => (at += 1500 + Math.floor(r() * 9000));
    lines.push(JSON.stringify({ type: "user", ...base, timestamp: iso(at), message: { role: "user", content: "Refactor the scanner grouping and add tests for the new area logic." } }));
    lines.push(JSON.stringify({ type: "ai-title", aiTitle: "Refactor scanner grouping and add tests", sessionId: id }));
    lines.push(JSON.stringify({ type: "custom-title", customTitle: "Atlas scanner refactor", sessionId: id }));
    const touched = new Set();
    for (let i = 0; i < count; i++) {
      tick();
      const id1 = nextId();
      const roll = r();
      const rel = rels[Math.floor(r() * Math.min(rels.length, 400))];
      if (roll < 0.35) {
        // Read: a file's content comes back as the result (large, never parsed by a session list).
        const text = fileText(Math.floor(r() * 1e6), 60 + Math.floor(r() * 120));
        lines.push(JSON.stringify({ type: "assistant", ...base, timestamp: iso(at), message: { role: "assistant", content: [{ type: "tool_use", id: id1, name: "Read", input: { file_path: path.join(repo, rel) } }] } }));
        tick();
        lines.push(JSON.stringify({ type: "user", ...base, timestamp: iso(at), toolUseResult: { type: "text", file: { filePath: path.join(repo, rel), content: text } }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id1, content: text }] } }));
      } else if (roll < 0.45) {
        const found = Array.from({ length: 8 }, (_, k) => rels[(i * 7 + k * 13) % rels.length]);
        lines.push(JSON.stringify({ type: "assistant", ...base, timestamp: iso(at), message: { role: "assistant", content: [{ type: "tool_use", id: id1, name: "Grep", input: { pattern: "value[0-9]+", path: repo, output_mode: "files_with_matches" } }] } }));
        tick();
        lines.push(JSON.stringify({ type: "user", ...base, timestamp: iso(at), toolUseResult: { mode: "files_with_matches", filenames: found.map((f) => path.join(repo, f)) }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id1, content: found.map((f) => path.join(repo, f)).join("\n") }] } }));
      } else if (roll < 0.75) {
        // Edit: a structuredPatch on the result (lines added and removed).
        const target = rels[Math.floor(r() * Math.min(rels.length, 300))];
        touched.add(target);
        const added = 1 + Math.floor(r() * 30);
        const removed = Math.floor(r() * 8);
        const patch = [{ oldStart: 10, oldLines: removed, newStart: 10, newLines: added, lines: [...Array.from({ length: removed }, (_, k) => `-const old${k} = ${k};`), ...Array.from({ length: added }, (_, k) => `+const value${k} = ${k}; // edited`)] }];
        lines.push(JSON.stringify({ type: "assistant", ...base, timestamp: iso(at), message: { role: "assistant", content: [{ type: "tool_use", id: id1, name: "Edit", input: { file_path: path.join(repo, target), old_string: "const old = 0;", new_string: "const value = 1;" } }] } }));
        tick();
        lines.push(JSON.stringify({ type: "user", ...base, timestamp: iso(at), toolUseResult: { filePath: path.join(repo, target), structuredPatch: patch }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id1, content: "The file has been updated." }] } }));
      } else if (roll < 0.82) {
        // Write: a new file (type create with its content).
        const target = `src/area-${Math.floor(r() * AREAS)}/new${i}.ts`;
        touched.add(target);
        const content = fileText(Math.floor(r() * 1e6), 40 + Math.floor(r() * 80));
        lines.push(JSON.stringify({ type: "assistant", ...base, timestamp: iso(at), message: { role: "assistant", content: [{ type: "tool_use", id: id1, name: "Write", input: { file_path: path.join(repo, target), content } }] } }));
        tick();
        lines.push(JSON.stringify({ type: "user", ...base, timestamp: iso(at), toolUseResult: { type: "create", filePath: path.join(repo, target), content }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id1, content: "File created successfully." }] } }));
      } else {
        // Bash: mostly test and build output, some large; a few failures, refusals and risky commands.
        const kind = r();
        let command, output, isError = false;
        if (kind < 0.45) {
          command = i % 3 === 0 ? "bun test" : "bun test tests/area-0";
          output = shellOutput("test", 20_000 + Math.floor(r() * 80_000), seed * 1000 + i);
        } else if (kind < 0.65) {
          command = i % 2 === 0 ? "bun run build" : "npx tsc --noEmit";
          output = shellOutput("build", bigBytes * 1024 + Math.floor(r() * bigBytes * 512), seed * 1000 + i);
        } else if (kind < 0.75) {
          command = "git status --short && git diff --stat";
          output = ` M ${rels[10]}\n M ${rels[11]}\n?? notes.md\n 2 files changed, 12 insertions(+), 3 deletions(-)`;
        } else if (kind < 0.85) {
          const risky = ["git push origin main", "rm -rf dist", "npm publish --dry-run", "git push --force-with-lease", "rm -r tmp/cache"];
          command = risky[Math.floor(r() * risky.length)];
          output = "done";
        } else if (kind < 0.95) {
          command = `ls ${path.join(repo, "src/area-0")}`;
          output = "mod0\nmod1\nmod2";
        } else {
          command = "bun test tests/area-1";
          output = `Exit code 1\n${shellOutput("test", 12_000, seed * 1000 + i).replace(" 0 fail", " 1 fail")}`;
          isError = true;
        }
        if (isError) {
          lines.push(JSON.stringify({ type: "assistant", ...base, timestamp: iso(at), message: { role: "assistant", content: [{ type: "tool_use", id: id1, name: "Bash", input: { command } }] } }));
          tick();
          lines.push(JSON.stringify({ type: "user", ...base, timestamp: iso(at), toolUseResult: `Error: ${output}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id1, content: output, is_error: true }] } }));
        } else {
          lines.push(JSON.stringify({ type: "assistant", ...base, timestamp: iso(at), message: { role: "assistant", content: [{ type: "tool_use", id: id1, name: "Bash", input: { command } }] } }));
          tick();
          lines.push(JSON.stringify({ type: "user", ...base, timestamp: iso(at), toolUseResult: { stdout: output, stderr: "", interrupted: false }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id1, content: output }] } }));
        }
      }
    }
    tick();
    lines.push(JSON.stringify({ type: "assistant", ...base, timestamp: iso(at), message: { role: "assistant", content: [{ type: "text", text: "Done: the scanner grouping is refactored and the new tests pass." }] } }));
    return lines.join("\n") + "\n";
  }

  // --- uncommitted work changed during the session (so `by cmds` has something to find) ---
  const inWindow = (min) => new Date(T0 + min * 60_000);
  const cmdChanged = [rels[20], rels[21], rels[22], "package.json"];
  for (const rel of cmdChanged) {
    const file = path.join(repo, rel);
    fs.appendFileSync(file, `// changed by a command during the session\n`);
    fs.utimesSync(file, inWindow(8), inWindow(8));
  }
  fs.mkdirSync(path.join(repo, "src/generated"), { recursive: true });
  fs.writeFileSync(path.join(repo, "src/generated/notes.ts"), fileText(777, 30));
  fs.utimesSync(path.join(repo, "src/generated/notes.ts"), inWindow(14), inWindow(14));

  // --- transcripts: the newest is the big session; `sessions - 1` older, smaller ones ---
  const bigId = "bench0000-0000-4000-8000-00000000big1";
  const bigText = transcript(bigId, calls, 7, big, T0);
  const bigFile = path.join(project, `${bigId}.jsonl`);
  fs.writeFileSync(bigFile, bigText);
  fs.utimesSync(bigFile, inWindow(30), inWindow(30));
  for (let s = 1; s < sessions; s++) {
    const id = `bench0000-0000-4000-8000-${String(s).padStart(12, "0")}`;
    const file = path.join(project, `${id}.jsonl`);
    const t0 = T0 - s * 3 * 3_600_000;
    fs.writeFileSync(file, transcript(id, 60, 100 + s, 24, t0));
    fs.utimesSync(file, new Date(t0 + 20 * 60_000), new Date(t0 + 20 * 60_000));
  }
  return { dir, home, repo, project, bigSession: bigId, bigBytes: bigText.length };
}

/** Replaces the temp paths and `sessions --json`'s timing so the output hashes the same every run. */
export function normalizeOutput(text, work) {
  // Paths appear plain (text output) and JSON-escaped (JSON output: backslashes doubled on Windows).
  let out = text;
  for (const [p, tag] of [[work.repo, "<WORK>"], [work.dir, "<TMP>"], [work.home, "<HOME>"]]) {
    const escaped = JSON.stringify(p).slice(1, -1);
    out = out.split(p).join(tag);
    if (escaped !== p) out = out.split(escaped).join(tag);
  }
  out = out.replace(/"ms":\d+/g, '"ms":0');
  // The export footer carries the day it was made; pin it so the golden does not age.
  out = out.replace(/(recap --export<\/code> on )\d{4}-\d{2}-\d{2}/g, "$1<DATE>");
  return out;
}

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

/** Wall ms and peak RSS (bytes) of one child run, via `/usr/bin/time`. */
function measure(argv, env, cwd, tmp) {
  const timeFile = path.join(tmp, "time.txt");
  const mac = process.platform === "darwin";
  const wrapper = fs.existsSync("/usr/bin/time") ? "/usr/bin/time" : undefined;
  const started = performance.now();
  const res = wrapper
    ? spawnSync(wrapper, [mac ? "-l" : "-v", "-o", timeFile, process.execPath, cli, ...argv], { env, cwd, encoding: "utf8", maxBuffer: 256 << 20 })
    : spawnSync(process.execPath, [cli, ...argv], { env, cwd, encoding: "utf8", maxBuffer: 256 << 20 });
  const wall = performance.now() - started;
  const text = fs.existsSync(timeFile) ? fs.readFileSync(timeFile, "utf8") : "";
  let rss = 0;
  const rssMatch = mac ? /(\d+)\s+maximum resident set size/.exec(text) : /Maximum resident set size \(kbytes\):\s*(\d+)/.exec(text);
  if (rssMatch) rss = Number(rssMatch[1]) * (mac ? 1 : 1024);
  return { wall, rss, status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

const COMMANDS = [
  { name: "recap", argv: (w) => ["recap", w.repo], file: (w) => null },
  { name: "recap-json", argv: (w) => ["recap", w.repo, "--json"], file: () => null },
  { name: "recap-markdown", argv: (w) => ["recap", w.repo, "--markdown"], file: () => null },
  { name: "recap-export", argv: (w) => ["recap", w.repo, "--export", path.join(w.dir, "out.html")], file: (w) => path.join(w.dir, "out.html") },
  { name: "sessions", argv: (w) => ["sessions", w.repo], file: () => null },
  { name: "sessions-json", argv: (w) => ["sessions", w.repo, "--json", "--all"], file: () => null },
];

function main() {
  const argv = process.argv.slice(2);
  const flag = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
  const has = (n) => argv.includes(n);
  const runs = Number(flag("--runs", "3"));
  const opts = { files: Number(flag("--files", "3000")), calls: Number(flag("--calls", "400")), sessions: Number(flag("--sessions", "24")), big: Number(flag("--big", "300")) };
  if (!fs.existsSync(cli)) {
    console.error(`missing ${cli}: run "bun run --cwd backend build" first`);
    process.exit(2);
  }
  const dir = flag("--dir", fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-bench-")));
  const keep = has("--keep");
  const work = buildWorkspace({ dir, ...opts });
  const env = { ...process.env, HOME: work.home, CLAUDE_CONFIG_DIR: path.join(work.home, ".claude"), TZ: "UTC", NO_COLOR: "1", VIBE_ATLAS_NO_COMPANION: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  const outDir = flag("--out", undefined);
  if (outDir) fs.mkdirSync(outDir, { recursive: true });
  const profile = flag("--profile", undefined);
  const only = flag("--only", undefined);
  const results = {};
  let ok = true;
  for (const cmd of COMMANDS) {
    if (only && cmd.name !== only) continue;
    if (profile === cmd.name) {
      // One run under V8's CPU profiler, kept for inspection.
      const profDir = path.resolve(flag("--prof-dir", path.join(dir, "prof")));
      fs.mkdirSync(profDir, { recursive: true });
      spawnSync(process.execPath, ["--cpu-prof", "--cpu-prof-dir", profDir, cli, ...cmd.argv(work)], { env, cwd: work.repo, stdio: "ignore" });
      results[cmd.name] = { profileDir: profDir };
      continue;
    }
    const walls = [];
    const rsss = [];
    let hash, bytes;
    for (let i = 0; i <= runs; i++) {
      // First run warms the page cache and is not counted.
      const m = measure(cmd.argv(work), env, work.repo, dir);
      if (m.status !== 0) { ok = false; console.error(`${cmd.name} exited ${m.status}: ${m.stderr.slice(0, 500)}`); break; }
      const file = cmd.file(work);
      const text = normalizeOutput(file && fs.existsSync(file) ? fs.readFileSync(file, "utf8") : m.stdout, work);
      if (i === 0) {
        hash = sha(text);
        bytes = Buffer.byteLength(text);
        if (outDir) fs.writeFileSync(path.join(outDir, `${cmd.name}.out`), text);
      } else {
        if (sha(text) !== hash) { ok = false; console.error(`${cmd.name}: output differs between runs`); }
        walls.push(m.wall);
        rsss.push(m.rss);
      }
    }
    if (walls.length === 0) continue;
    results[cmd.name] = { ms: Math.round(median(walls)), rssMB: +(median(rsss) / 1048576).toFixed(1), sha256: hash, outputBytes: bytes };
  }
  const summary = { generatedAt: new Date().toISOString(), input: { ...opts, repoFiles: opts.files + 4, transcriptBytes: work.bigBytes }, runs, results };
  const baseline = flag("--baseline", undefined);
  if (baseline && fs.existsSync(baseline)) {
    const before = JSON.parse(fs.readFileSync(baseline, "utf8"));
    summary.delta = {};
    for (const [name, now] of Object.entries(results)) {
      const old = before.results?.[name];
      if (!old || !now.ms) continue;
      summary.delta[name] = {
        ms: `${old.ms} -> ${now.ms} (${(((now.ms - old.ms) / old.ms) * 100).toFixed(1)}%)`,
        rssMB: `${old.rssMB} -> ${now.rssMB} (${(((now.rssMB - old.rssMB) / old.rssMB) * 100).toFixed(1)}%)`,
        sameOutput: old.sha256 === now.sha256,
      };
    }
  }
  if (!keep && !has("--dir")) fs.rmSync(dir, { recursive: true, force: true });
  console.log(JSON.stringify(summary, null, 2));
  if (!ok) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
