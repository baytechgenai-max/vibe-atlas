import { describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// The README's copy-paste workflow for the GitHub Action ("Review agent pull requests in CI"):
// pinned to a full commit SHA, and using only inputs `action.yml` declares.

const ROOT = path.join(import.meta.dir, "..", "..");
const ACTION_YML = fs.readFileSync(path.join(ROOT, "action.yml"), "utf8");
const README = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");

/** The inputs an action.yml declares (two-space keys under `inputs:`). */
function inputsOf(yml: string): string[] {
  const block = /^inputs:\n([\s\S]*?)^\S/m.exec(yml)![1]!;
  return [...block.matchAll(/^ {2}([a-z][a-z0-9-]*):\s*$/gm)].map((m) => m[1]!);
}
const declaredInputs = () => inputsOf(ACTION_YML);

/** The README's workflow for this action: the yaml block of its section. */
function readmeWorkflow(): string {
  const section = README.split(/^## /m).find((s) => s.startsWith("Review agent pull requests in CI"));
  expect(section).toBeDefined();
  return /```yaml\n([\s\S]*?)```/.exec(section!)![1]!;
}

describe("the README's copy-paste workflow", () => {
  test("pins the action to a full commit SHA and uses only inputs action.yml declares (commented ones too)", () => {
    const yaml = readmeWorkflow();
    const uses = [...yaml.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]!);
    const ours = uses.filter((u) => u.startsWith("baytechgenai-max/vibe-atlas@"));
    expect(ours.length).toBe(1);
    expect(ours[0]).toMatch(/^baytechgenai-max\/vibe-atlas@[0-9a-f]{40}$/);
    // Every other action pinned to a full SHA as well.
    for (const u of uses) expect(u).toMatch(/@[0-9a-f]{40}$/);
    const step = yaml.slice(yaml.indexOf(ours[0]!));
    const withBlock = /\n(\s+)with:\n((?:\1\s+#?\s*[a-z][a-z0-9-]*:.*\n)+)/.exec(step);
    expect(withBlock).not.toBeNull();
    const keys = [...withBlock![2]!.matchAll(/^\s+#?\s*([a-z][a-z0-9-]*):/gm)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThan(2);
    const inputs = declaredInputs();
    for (const key of keys) expect(inputs).toContain(key);
    // The history it needs, and the comment permission it documents.
    expect(yaml).toContain("fetch-depth: 0");
    expect(yaml).toContain("pull_request:");
  });

  test("the pinned commit has this action.yml's inputs, when the history is here to check", () => {
    const sha = /baytechgenai-max\/vibe-atlas@([0-9a-f]{40})/.exec(readmeWorkflow())![1]!;
    let pinned: string;
    try {
      pinned = execFileSync("git", ["-C", ROOT, "show", `${sha}:action.yml`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      // A shallow checkout (CI's default depth 1) or a copy without git cannot have the commit.
      let shallow = "true";
      try {
        shallow = execFileSync("git", ["-C", ROOT, "rev-parse", "--is-shallow-repository"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      } catch {
        // not a git checkout
      }
      if (shallow === "true") return;
      throw new Error(`README pins ${sha}, which is not in this repository's history or has no action.yml.`);
    }
    const pinnedInputs = inputsOf(pinned);
    const keys = [...readmeWorkflow().matchAll(/^\s+#?\s*([a-z][a-z0-9-]*):/gm)].map((m) => m[1]!).filter((k) => declaredInputs().includes(k));
    for (const key of keys) expect(pinnedInputs).toContain(key);
  });
});

// What the line-based checks above read must be LF in a checkout on every platform: Git for
// Windows (and GitHub's windows runners) check text out as CRLF unless .gitattributes says
// otherwise. Run on any machine with git, so a lost .gitattributes fails on macOS too.
const LF_FILES = ["action.yml", "README.md", "tools/recap-action/action.mjs"];
const attrs = spawnSync("git", ["-C", ROOT, "check-attr", "text", "eol", "--", ...LF_FILES], { encoding: "utf8" });
describe("line endings", () => {
  test.skipIf(attrs.status !== 0)("action.yml and the README check out with LF everywhere (.gitattributes), when this is a git checkout", () => {
    for (const file of LF_FILES) {
      expect(attrs.stdout).toContain(`${file}: text: auto`);
      expect(attrs.stdout).toContain(`${file}: eol: lf`);
    }
    // And they are LF here, as the checks above assume.
    expect(ACTION_YML).not.toContain("\r");
    expect(README).not.toContain("\r");
  });
});
