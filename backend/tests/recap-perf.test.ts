/**
 * Output-unchanged guard for the recap/sessions performance work (round 21): the CLI's recap and
 * sessions output on a synthetic repository and transcripts must match the golden files byte for
 * byte, and the CLI must not load the MCP server (server.ts, with zod and the SDK schemas) for
 * commands that never start one.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildWorkspace, normalizeOutput } from "../scripts/bench-recap.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const backend = path.resolve(here, "..");
const cli = path.join(backend, "src", "index.ts");
const goldens = path.join(here, "fixtures", "recap-perf");
const update = process.env.UPDATE_GOLDEN === "1";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-perf-test-"));
const work = buildWorkspace({ dir, files: 160, calls: 60, sessions: 3, big: 48 });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const env = {
  ...process.env,
  HOME: work.home,
  CLAUDE_CONFIG_DIR: path.join(work.home, ".claude"),
  TZ: "UTC",
  NO_COLOR: "1",
  VIBE_ATLAS_NO_COMPANION: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
};

function run(args: string[]): string {
  const res = spawnSync(process.execPath, [cli, ...args], { env, cwd: work.repo, encoding: "utf8", maxBuffer: 64 << 20 });
  if (res.status !== 0) throw new Error(`vibe-atlas ${args.join(" ")} exited ${res.status}: ${res.stderr.slice(0, 500)}`);
  return res.stdout;
}

function golden(name: string, actual: string): void {
  const file = path.join(goldens, `${name}.txt`);
  if (update) {
    fs.mkdirSync(goldens, { recursive: true });
    fs.writeFileSync(file, actual);
    return;
  }
  expect(actual).toBe(fs.readFileSync(file, "utf8"));
}

describe("recap and sessions output on a synthetic workspace", () => {
  test("recap text", () => golden("recap", normalizeOutput(run(["recap", work.repo]), work)));
  test("recap --json", () => golden("recap-json", normalizeOutput(run(["recap", work.repo, "--json"]), work)));
  test("recap --markdown", () => golden("recap-markdown", normalizeOutput(run(["recap", work.repo, "--markdown"]), work)));
  test("recap --export", () => {
    const out = path.join(dir, "recap.html");
    run(["recap", work.repo, "--export", out]);
    golden("recap-export", normalizeOutput(fs.readFileSync(out, "utf8"), work));
  });
  test("sessions", () => golden("sessions", normalizeOutput(run(["sessions", work.repo]), work)));
  test("sessions --json --all", () => golden("sessions-json", normalizeOutput(run(["sessions", work.repo, "--json", "--all"]), work)));
});

describe("CLI startup: the MCP server loads only when one starts", () => {
  test("index.ts imports server.ts dynamically, not at load", () => {
    const source = fs.readFileSync(path.join(backend, "src", "index.ts"), "utf8");
    expect(source).not.toMatch(/^import\s[^;]*from\s+"\.\/server\.ts"/m);
    expect(source).toContain('await import("./server.ts")');
    // VERSION lives in its own module, so `--version` needs neither server.ts nor the SDK.
    expect(fs.readFileSync(path.join(backend, "src", "version.ts"), "utf8")).toContain('export const VERSION = "0.1.0"');
  });
});
