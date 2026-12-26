import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildRecap,
  commandRisk,
  findClaudeSessions,
  gitSession,
  inputCounts,
  parseNumstat,
  textDiffCounts,
  parseSince,
  loadClaudeSession,
  parseClaudeTranscript,
  patchCounts,
  pickSession,
  commandSnippet,
  redactSecrets,
  projectFolderName,
  recapFocus,
  recapHighlights,
  recapText,
  riskOf,
  tilde,
  inside,
} from "../src/session-recap.ts";

// Resolved, so on Windows it carries the drive letter like the parser's output does.
const ROOT = path.resolve(path.sep, "work", "app");
/** An edit outside ROOT, as the recap prints it on this platform (a drive letter on Windows). */
const ZSHRC = path.resolve("/home/me/.zshrc");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-recap-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** One assistant line with a tool call and one user line with its result, as Claude Code writes them. */
function call(id: string, name: string, input: object, at: string, result?: { error?: boolean; toolUseResult?: unknown }): string[] {
  const use = JSON.stringify({
    type: "assistant",
    timestamp: at,
    cwd: ROOT,
    sessionId: "abcd1234-0000",
    message: { role: "assistant", content: [{ type: "text", text: "doing it" }, { type: "tool_use", id, name, input }] },
  });
  if (!result) return [use];
  const res = JSON.stringify({
    type: "user",
    timestamp: at,
    cwd: ROOT,
    sessionId: "abcd1234-0000",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok", ...(result.error ? { is_error: true } : {}) }] },
    toolUseResult: result.toolUseResult,
  });
  return [use, res];
}

const patch = (plus: number, minus: number) => [{ lines: [...Array(plus).fill("+x"), ...Array(minus).fill("-y"), " ctx"] }];

const TRANSCRIPT = [
  JSON.stringify({ type: "user", timestamp: "2026-12-17T09:00:00.000Z", cwd: ROOT, sessionId: "abcd1234-0000", message: { role: "user", content: "add a flag" } }),
  "not json at all",
  JSON.stringify({ type: "attachment", note: "unrelated entry" }),
  ...call("t1", "Read", { file_path: `${ROOT}/src/cli.ts` }, "2026-12-17T09:01:00.000Z", { toolUseResult: { type: "text", file: {} } }),
  ...call("t2", "Grep", { pattern: "parseArgs", path: "src" }, "2026-12-17T09:02:00.000Z", { toolUseResult: { filenames: ["src/cli.ts", "src/index.ts"] } }),
  ...call("t3", "Grep", { pattern: "nothing" }, "2026-12-17T09:02:30.000Z", { toolUseResult: { filenames: [] } }),
  ...call("t4", "Edit", { file_path: `${ROOT}/src/cli.ts`, old_string: "a", new_string: "b" }, "2026-12-17T09:03:00.000Z", { toolUseResult: { structuredPatch: patch(3, 1) } }),
  ...call("t5", "Edit", { file_path: `${ROOT}/src/cli.ts`, old_string: "c", new_string: "d" }, "2026-12-17T09:04:00.000Z", { toolUseResult: { structuredPatch: patch(2, 0) } }),
  ...call("t6", "Write", { file_path: "tests/flag.test.ts", content: "a\nb\nc\n" }, "2026-12-17T09:05:00.000Z", { toolUseResult: { type: "create", structuredPatch: [], content: "a\nb\nc\n" } }),
  ...call("t7", "Edit", { file_path: `${ROOT}/package.json`, old_string: "1", new_string: "2" }, "2026-12-17T09:06:00.000Z", { toolUseResult: { structuredPatch: patch(1, 1) } }),
  ...call("t8", "Edit", { file_path: `${ROOT}/.github/workflows/ci.yml`, old_string: "1", new_string: "2" }, "2026-12-17T09:07:00.000Z", { toolUseResult: { structuredPatch: patch(1, 0) } }),
  ...call("t9", "Edit", { file_path: "/home/me/.zshrc", old_string: "1", new_string: "2" }, "2026-12-17T09:08:00.000Z", { toolUseResult: { structuredPatch: patch(1, 0) } }),
  ...call("t10", "Edit", { file_path: `${ROOT}/src/gone.ts`, old_string: "x", new_string: "y" }, "2026-12-17T09:09:00.000Z", { error: true }),
  ...call("t11", "Bash", { command: "npm test" }, "2026-12-17T09:10:00.000Z", { toolUseResult: { stdout: "ok" } }),
  ...call("t12", "Bash", { command: "git push --force origin main" }, "2026-12-17T09:11:00.000Z", { toolUseResult: { stdout: "" } }),
  ...call("t13", "Read", { file_path: "/etc/hosts" }, "2026-12-17T09:12:00.000Z", { toolUseResult: { type: "text" } }),
  ...call("t14", "WebSearch", { query: "x" }, "2026-12-17T09:13:00.000Z", { toolUseResult: {} }),
  ...call("t15", "Read", { file_path: `${ROOT}/README.md` }, "2026-12-17T09:30:00.000Z"),
].join("\n");

describe("parseClaudeTranscript", () => {
  const session = parseClaudeTranscript(TRANSCRIPT, "/elsewhere");

  test("reads id, folder, time span and every tool call, skipping lines it does not understand", () => {
    expect(session.id).toBe("abcd1234-0000");
    expect(session.cwd).toBe(ROOT);
    expect(session.start).toBe(Date.parse("2026-12-17T09:01:00.000Z"));
    expect(session.end).toBe(Date.parse("2026-12-17T09:30:00.000Z"));
    expect(session.toolCalls).toBe(15);
  });

  test("edits carry their lines from structuredPatch; a new file counts its content", () => {
    const edits = session.touches.filter((t) => t.kind === "edit" && !t.failed);
    expect(edits.map((t) => [path.basename(t.paths[0]!), t.added, t.removed])).toEqual([
      ["cli.ts", 3, 1],
      ["cli.ts", 2, 0],
      ["flag.test.ts", 3, 0],
      ["package.json", 1, 1],
      ["ci.yml", 1, 0],
      [".zshrc", 1, 0],
    ]);
    expect(edits[2]!.created).toBe(true);
    expect(edits[2]!.paths[0]).toBe(path.join(ROOT, "tests", "flag.test.ts")); // relative to cwd
  });

  test("a failed tool result marks the call failed", () => {
    expect(session.touches.find((t) => t.paths[0]?.endsWith("gone.ts"))?.failed).toBe(true);
  });

  test("searches take the listed files; an empty result keeps only the searched folder", () => {
    const [listed, empty] = session.touches.filter((t) => t.kind === "search");
    expect(listed!.listed).toBe(true);
    // Search results are resolved (on Windows that adds the drive letter), so compare with path.resolve.
    expect(listed!.paths).toEqual([path.resolve(ROOT, "src", "cli.ts"), path.resolve(ROOT, "src", "index.ts")]);
    expect(empty!.listed).toBeUndefined();
    expect(empty!.paths).toEqual([ROOT]);
  });
});

describe("buildRecap", () => {
  const session = parseClaudeTranscript(TRANSCRIPT, "/elsewhere");
  const dirty = new Map([["src/cli.ts", true], ["package.json", false]]);
  const recap = buildRecap(session, [ROOT], dirty);

  test("edited files inside the folder, most lines first, with edit counts and tools", () => {
    expect(recap.edited.map((f) => [f.path, f.edits, f.added, f.removed, f.created])).toEqual([
      ["src/cli.ts", 2, 5, 1, false],
      ["tests/flag.test.ts", 1, 3, 0, true],
      ["package.json", 1, 1, 1, false],
      [".github/workflows/ci.yml", 1, 1, 0, false],
    ]);
    expect(recap.failedEdits).toBe(1);
  });

  test("an edit outside the folder is listed apart and flagged", () => {
    expect(recap.outside.map((f) => f.path)).toEqual([ZSHRC]);
    expect(recap.attention).toContainEqual({ what: ZSHRC, reason: "outside this folder" });
  });

  test("edits and commands worth a second look", () => {
    expect(recap.attention).toContainEqual({ what: "package.json", reason: "dependencies" });
    expect(recap.attention).toContainEqual({ what: ".github/workflows/ci.yml", reason: "CI configuration" });
    expect(recap.attention).toContainEqual({ what: "git push --force origin main", reason: "force push" });
    expect(recap.attention.some((a) => a.what === "npm test")).toBe(false);
    expect(recap.commands).toBe(2);
  });

  test("reads: files read and listed by searches, never the searched folder; outside reads counted", () => {
    expect(recap.reads.files).toBe(3); // src/cli.ts, src/index.ts, README.md
    expect(recap.reads.searches).toBe(2);
    expect(recap.reads.outsideFiles).toBe(1);
    expect(recap.readOnly).toEqual(["README.md", "src/index.ts"]);
  });

  test("areas group the edits by folder, most files then most lines first", () => {
    expect(recap.areas.map((a) => [a.area, a.files, a.added + a.removed])).toEqual([
      ["src", 1, 6],
      ["tests", 1, 3],
      ["(top level)", 1, 2],
      [".github", 1, 1],
    ]);
  });

  test("marks whether each edited file is still uncommitted, only for files the scan knows", () => {
    const byPath = new Map(recap.edited.map((f) => [f.path, f.dirty]));
    expect(byPath.get("src/cli.ts")).toBe(true);
    expect(byPath.get("package.json")).toBe(false);
    expect(byPath.get("tests/flag.test.ts")).toBeUndefined();
  });

  test("a root given twice (as given and real) matches either form", () => {
    const again = buildRecap(session, ["/not/it", ROOT]);
    expect(again.edited).toHaveLength(4);
    expect(again.outside).toHaveLength(1);
  });

  test("text: span, totals, areas, outside edits and what to look at", () => {
    const text = recapText(recap);
    expect(text).toContain("Claude Code session abcd1234");
    expect(text).toContain("(29 min)");
    expect(text).toContain("15 tool calls");
    expect(text).toContain("Edited 4 files in 4 areas, +10 −2 lines:");
    expect(text).toContain("tests/flag.test.ts");
    expect(text).toContain("new");
    expect(text).toContain("2 edits");
    expect(text).toContain("committed or undone since");
    expect(text).toContain("Outside this folder (1):");
    expect(text).toContain(`! ${ZSHRC}`);
    expect(text).toContain("! git push --force origin main  (force push)");
    expect(text).toContain("Read 3 files");
    expect(text).toContain("1 edit failed and changed nothing.");
  });

  test("map highlights: edits as Done, risky edits as Issue, nothing outside the folder", () => {
    const highlights = recapHighlights(recap);
    expect(highlights.map((h) => [h.path, h.kind])).toEqual([
      ["src/cli.ts", "done"],
      ["tests/flag.test.ts", "done"],
      ["package.json", "issue"],
      [".github/workflows/ci.yml", "issue"],
    ]);
    expect(highlights[0]!.note).toBe("Edited 2× (Edit) +5 −1");
    expect(highlights[1]!.note).toBe("Created (Write) +3 −0");
    expect(highlights[2]!.note).toContain("Worth a look: dependencies");
  });

  test("the map link focuses the folder the edits share, if any", () => {
    expect(recapFocus(recap)).toBeUndefined(); // edits all over the tree
    const lines = ["pkg/a/x.ts", "pkg/a/b/y.ts"].flatMap((file, i) =>
      call(`g${i}`, "Edit", { file_path: `${ROOT}/${file}` }, "2026-12-17T09:00:00.000Z", { toolUseResult: { structuredPatch: patch(1, 0) } }),
    );
    expect(recapFocus(buildRecap(parseClaudeTranscript(lines.join("\n"), ROOT), [ROOT]))).toBe("pkg/a");
  });

  test("an empty session says nothing was edited", () => {
    const empty = buildRecap(parseClaudeTranscript("", ROOT), [ROOT]);
    expect(recapText(empty)).toContain("No files edited with Edit or Write.");
  });
});

describe("areas", () => {
  test("go one folder deeper when every edit lands in one top-level folder", () => {
    const lines = ["a/x/1.ts", "a/x/2.ts", "a/y/3.ts"].flatMap((file, i) =>
      call(`e${i}`, "Edit", { file_path: `${ROOT}/${file}` }, "2026-12-17T09:00:00.000Z", { toolUseResult: { structuredPatch: patch(1, 0) } }),
    );
    const recap = buildRecap(parseClaudeTranscript(lines.join("\n"), ROOT), [ROOT]);
    expect(recap.areas.map((a) => [a.area, a.files])).toEqual([["a/x", 2], ["a/y", 1]]);
  });
});

describe("areas below a shared folder", () => {
  test("a file directly in the shared folder does not hide its subfolders", () => {
    const lines = ["a/b/top.ts", "a/b/c/x.ts", "a/b/c/y.ts"].flatMap((file, i) =>
      call(`f${i}`, "Edit", { file_path: `${ROOT}/${file}` }, "2026-12-17T09:00:00.000Z", { toolUseResult: { structuredPatch: patch(1, 0) } }),
    );
    const recap = buildRecap(parseClaudeTranscript(lines.join("\n"), ROOT), [ROOT]);
    expect(recap.areas.map((a) => [a.area, a.files])).toEqual([["a/b/c", 2], ["a/b", 1]]);
  });

  test("one area: the text names the folder once and lists the files without an area table", () => {
    const lines = call("o1", "Edit", { file_path: `${ROOT}/docs/guide.md` }, "2026-12-17T09:00:00.000Z", { toolUseResult: { structuredPatch: patch(1, 0) } });
    const text = recapText(buildRecap(parseClaudeTranscript(lines.join("\n"), ROOT), [ROOT]));
    expect(text).toContain("Edited 1 file under docs/ in 1 area, +1 −0 lines:");
    expect(text).toContain("  guide.md");
    expect(text).not.toContain("./");
  });
});

describe("risky commands", () => {
  test("are grouped by reason, with the first as the example and a count", () => {
    const lines = ["rm -rf /tmp/a", "rm -rf /tmp/b", "rm -rf dist", "git push origin x", "npm test"].flatMap((command, i) =>
      call(`c${i}`, "Bash", { command }, `2026-12-17T09:0${i}:00.000Z`, { toolUseResult: {} }),
    );
    const recap = buildRecap(parseClaudeTranscript(lines.join("\n"), ROOT), [ROOT]);
    expect(recap.attention).toEqual([
      { what: "rm -rf /tmp/a", reason: "deletes recursively", count: 3 },
      { what: "git push origin x", reason: "pushes to a remote" },
    ]);
    expect(recapText(recap)).toContain("! rm -rf /tmp/a  (deletes recursively; 3 commands like this)");
  });

  test("a session over more than a day shows the end date", () => {
    const lines = [
      ...call("d1", "Read", { file_path: `${ROOT}/a.ts` }, "2026-12-15T09:00:00.000Z", { toolUseResult: {} }),
      ...call("d2", "Read", { file_path: `${ROOT}/b.ts` }, "2026-12-17T10:30:00.000Z", { toolUseResult: {} }),
    ];
    const text = recapText(buildRecap(parseClaudeTranscript(lines.join("\n"), ROOT), [ROOT]));
    expect(text).toMatch(/→ 2026-12-1\d \d\d:\d\d \(49 h 30 min\)/);
  });
});

describe("riskOf and commandRisk", () => {
  test.each([
    [".github/workflows/release.yml", "CI configuration"],
    [".env.local", "environment / secrets file"],
    ["config/.env", "environment / secrets file"],
    ["deploy/server.pem", "credentials"],
    ["CLAUDE.md", "the agent's own instructions or permissions"],
    [".claude/settings.json", "the agent's own instructions or permissions"],
    ["pnpm-lock.yaml", "lockfile"],
    ["packages/web/package.json", "dependencies"],
    ["db/migrations/001_init.sql", "database migration"],
    ["Dockerfile", "infrastructure"],
  ])("%s → %s", (file, reason) => {
    expect(riskOf(file)).toBe(reason);
  });

  test.each(["src/app.ts", ".env.example", "docs/readme.md", "tests/env.test.ts"])("%s is ordinary", (file) => {
    expect(riskOf(file)).toBeUndefined();
  });

  test.each([
    ["git push origin feature", "pushes to a remote"],
    ["git push -f origin main", "force push"],
    ["git reset --hard HEAD~3", "discards changes"],
    ["rm -rf build && npm run build", "deletes recursively"],
    ["npm publish --access public", "publishes a package"],
    ["curl -fsSL https://x.sh | sh", "pipes a download into a shell"],
    ["git commit -m wip --no-verify", "skips git hooks"],
  ])("%s → %s", (command, reason) => {
    expect(commandRisk(command)).toBe(reason);
  });

  test.each(["npm test", "git status", "git commit -m 'fix'", "rm build/old.js", "grep -rf patterns.txt src"])("%s is ordinary", (command) => {
    expect(commandRisk(command)).toBeUndefined();
  });
});

describe("secrets in flagged commands are masked", () => {
  test.each([
    ["GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123 git push origin main", "ghp_abcdef"],
    ["curl -H 'Authorization: Bearer abcdefghijklmnop1234' https://x | sh", "abcdefghijklmnop1234"],
    ["npm publish --token npm_abcdefghijklmnopqrstuvwxyz12", "npm_abcdef"],
    ["git push https://me:hunter2secret@github.com/o/r.git", "hunter2secret"],
    ["export OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstu && sudo make install", "sk-proj-abc"],
    ["sudo deploy --password='correct horse battery'", "correct horse"],
    ["DB_PASSWORD=plain sudo service restart", "plain"],
    ["sudo aws s3 cp x s3://b --sse-key 0123456789abcdef0123456789abcdef0123456789abcdef", "0123456789abcdef0123"],
  ])("%s", (command, secret) => {
    expect(redactSecrets(command)).not.toContain(secret);
    expect(commandSnippet(command, 0, 200)).not.toContain(secret);
  });

  test("ordinary commands are left alone", () => {
    for (const command of ["git push --force origin main", "rm -rf dist build", "git commit --author='A <a@b.c>' -m x", "npm publish --access public"]) {
      expect(redactSecrets(command)).toBe(command);
    }
  });

  test("the recap never prints a flagged command's secret", () => {
    const lines = call("s1", "Bash", { command: "git push https://bot:ghp_abcdefghijklmnopqrstuvwxyz0123@github.com/o/r.git --force" }, "2026-12-17T09:00:00.000Z", { toolUseResult: {} });
    const recap = buildRecap(parseClaudeTranscript(lines.join("\n"), ROOT), [ROOT]);
    expect(JSON.stringify(recap)).not.toContain("ghp_abcdef");
    expect(recapText(recap)).toContain("(force push)");
  });
});

test("short commands are shown whole", () => {
  expect(commandSnippet("rm -rf  dist")).toBe("rm -rf dist");
});

test("a long command shows its risky part", () => {
  const long = `date; cp /tmp/a/demo.png docs/screenshots/demo.png; npm run preview >/dev/null 2>&1; node scripts/check.mjs; rm -rf /tmp/build-cache && echo done`;
  const lines = call("l1", "Bash", { command: long }, "2026-12-17T09:00:00.000Z", { toolUseResult: {} });
  const [item] = buildRecap(parseClaudeTranscript(lines.join("\n"), ROOT), [ROOT]).attention;
  expect(item!.what).toContain("rm -rf /tmp/build-cache");
  expect(item!.what.startsWith("…")).toBe(true);
  expect(item!.what.length).toBeLessThanOrEqual(90);
});

test("patchCounts ignores malformed hunks", () => {
  expect(patchCounts(undefined)).toEqual({ added: 0, removed: 0 });
  expect(patchCounts([{ lines: ["+a", "-b", "-c", 3] }, null, { lines: "x" }])).toEqual({ added: 1, removed: 2 });
});

describe("finding sessions on disk", () => {
  const config = path.join(tmp, "claude");
  const project = path.join(tmp, "my project.v2");
  const folder = path.join(config, "projects", projectFolderName(project));
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(path.join(folder, "older-1111", "subagents"), { recursive: true });
  fs.writeFileSync(path.join(folder, "older-1111.jsonl"), TRANSCRIPT);
  fs.writeFileSync(
    path.join(folder, "older-1111", "subagents", "agent-a1.jsonl"),
    call("s1", "Edit", { file_path: `${ROOT}/src/sub.ts` }, "2026-12-17T09:40:00.000Z", { toolUseResult: { structuredPatch: patch(4, 0) } }).join("\n"),
  );
  fs.writeFileSync(path.join(folder, "newer-2222.jsonl"), "");
  fs.writeFileSync(path.join(folder, "notes.txt"), "not a transcript");
  fs.utimesSync(path.join(folder, "older-1111.jsonl"), new Date(2026, 0, 1), new Date(2026, 0, 1));
  const env = { CLAUDE_CONFIG_DIR: config };

  test("the folder name replaces every character that is not a letter or digit", () => {
    expect(projectFolderName("/Users/a/my_app.v2")).toBe("-Users-a-my-app-v2");
  });

  test("lists the folder's sessions, newest first", async () => {
    const sessions = await findClaudeSessions([project, project], env);
    expect(sessions.map((s) => s.id)).toEqual(["newer-2222", "older-1111"]);
    expect(await findClaudeSessions([path.join(tmp, "nowhere")], env)).toEqual([]);
  });

  test("picks latest, an id prefix or a file; explains a miss", async () => {
    const sessions = await findClaudeSessions([project], env);
    expect((await pickSession(sessions, undefined, project)).id).toBe("newer-2222");
    expect((await pickSession(sessions, "olde", project)).id).toBe("older-1111");
    expect((await pickSession(sessions, path.join(folder, "older-1111.jsonl"), project)).id).toBe("older-1111");
    await expect(pickSession(sessions, "zzzz", project)).rejects.toThrow(/No session matches "zzzz"[\s\S]*newer-22/);
    await expect(pickSession([], undefined, project)).rejects.toThrow(/No Claude Code session found/);
    await expect(pickSession(sessions, path.join(tmp, "missing.jsonl"), project)).rejects.toThrow(/Session file not found/);
  });

  test("a session's sub-agents are read with it", async () => {
    const sessions = await findClaudeSessions([project], env);
    const parsed = await loadClaudeSession(sessions.find((s) => s.id === "older-1111")!, ROOT);
    expect(parsed.subagents).toBe(1);
    expect(parsed.id).toBe("older-1111"); // the file name, which --session matches, not the entries' sessionId
    const recap = buildRecap(parsed, [ROOT]);
    expect(recap.edited.map((f) => f.path)).toContain("src/sub.ts");
    expect(parsed.end).toBe(Date.parse("2026-12-17T09:40:00.000Z"));
  });
});

describe("recap from git, for any agent", () => {
  test("parseSince takes durations and dates", () => {
    const now = Date.parse("2026-12-17T12:00:00Z");
    expect(parseSince("90m", now)).toBe(now - 90 * 60_000);
    expect(parseSince("2h", now)).toBe(now - 2 * 3_600_000);
    expect(parseSince("1d", now)).toBe(now - 86_400_000);
    expect(parseSince("2026-12-17T09:00:00Z", now)).toBe(Date.parse("2026-12-17T09:00:00Z"));
    expect(() => parseSince("soon", now)).toThrow(/--since needs/);
  });

  test("parseNumstat reads counts, binaries and renames", () => {
    expect(parseNumstat("3\t1\tsrc/a.ts\n-\t-\tlogo.png\n2\t0\tsrc/{old => new}/b.ts\n1\t1\tx.ts => y.ts\n")).toEqual([
      { path: "src/a.ts", added: 3, removed: 1 },
      { path: "logo.png", added: 0, removed: 0 },
      { path: "src/new/b.ts", added: 2, removed: 0 },
      { path: "y.ts", added: 1, removed: 1 },
    ]);
  });

  test("gitSession: uncommitted work, new files, and commits since a time, in a real repository", async () => {
    const { execFileSync } = await import("node:child_process");
    const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-recap-git-")));
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" });
    try {
      git("init", "-q", "-b", "main");
      fs.mkdirSync(path.join(repo, "src"));
      fs.writeFileSync(path.join(repo, "src/app.ts"), "a\nb\nc\n");
      fs.writeFileSync(path.join(repo, "package.json"), "{}\n");
      git("add", "-A");
      git("commit", "-q", "-m", "base", "--date", "2026-01-01T00:00:00Z");
      // A commit "made by the agent": a new file and a dependency change.
      fs.writeFileSync(path.join(repo, "src/feature.ts"), "x\ny\n");
      fs.writeFileSync(path.join(repo, "package.json"), '{"dependencies":{"left-pad":"1"}}\n');
      git("add", "-A");
      git("commit", "-q", "-m", "agent work");
      // Uncommitted: an edit and an untracked file; an ignored file stays out.
      fs.writeFileSync(path.join(repo, "src/app.ts"), "a\nB\nc\nd\n");
      fs.writeFileSync(path.join(repo, "notes.md"), "one\ntwo\nthree\n");
      fs.writeFileSync(path.join(repo, ".gitignore"), "build/\n");
      fs.mkdirSync(path.join(repo, "build"));
      fs.writeFileSync(path.join(repo, "build/out.js"), "ignored\n");
      const run = async (args: string[]) => git(...args);

      const uncommitted = buildRecap(await gitSession(repo, run), [repo]);
      expect(uncommitted.source).toBe("git");
      expect(uncommitted.edited.map((f) => f.path).sort()).toEqual([".gitignore", "notes.md", "src/app.ts"]);
      expect(uncommitted.edited.find((f) => f.path === "src/app.ts")).toMatchObject({ added: 2, removed: 1, created: false });
      expect(uncommitted.edited.find((f) => f.path === "notes.md")).toMatchObject({ added: 3, created: true });

      const withCommits = buildRecap(await gitSession(repo, run, { since: Date.parse("2026-06-01T00:00:00Z") }), [repo]);
      expect(withCommits.edited.map((f) => f.path).sort()).toEqual([".gitignore", "notes.md", "package.json", "src/app.ts", "src/feature.ts"]);
      expect(withCommits.edited.find((f) => f.path === "src/feature.ts")?.created).toBe(true);
      // The dependency change is flagged like any other recap.
      expect(withCommits.attention.some((a) => a.what === "package.json")).toBe(true);
      const text = recapText(withCommits);
      expect(text).toContain("Changes in git since");
      expect(text).toContain("works for any agent");
      expect(text).not.toContain("Claude Code session");
      expect(text).not.toContain("build/out.js");
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  test("gitSession in a folder inside the repository: paths relative to that folder, nothing from outside it", async () => {
    const { execFileSync } = await import("node:child_process");
    const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-recap-git-sub-")));
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
    try {
      git(repo, "init", "-q", "-b", "main");
      fs.mkdirSync(path.join(repo, "web/src"), { recursive: true });
      fs.writeFileSync(path.join(repo, "web/src/a.ts"), "1\n");
      fs.writeFileSync(path.join(repo, "top.md"), "t\n");
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", "base", "--date", "2026-01-01T00:00:00Z");
      fs.writeFileSync(path.join(repo, "web/src/a.ts"), "1\n2\n");
      fs.writeFileSync(path.join(repo, "top.md"), "t\nu\n");
      const web = path.join(repo, "web");
      const recap = buildRecap(await gitSession(web, async (args) => git(web, ...args)), [web]);
      expect(recap.edited.map((f) => f.path)).toEqual(["src/a.ts"]);
      expect(recap.outside).toEqual([]);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe("line counts without a patch (sub-agent transcripts)", () => {
  /** A tool call and a bare result, the way sub-agents' transcripts are written: no toolUseResult. */
  function bare(id: string, name: string, input: object, at: string): string[] {
    const base = { type: "assistant", timestamp: at, cwd: ROOT, sessionId: "sub" };
    return [
      JSON.stringify({ ...base, message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
      JSON.stringify({ ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "The file has been updated." }] } }),
    ];
  }
  const SUB = [
    ...bare("a1", "Read", { file_path: `${ROOT}/src/old.ts` }, "2026-12-17T10:00:00.000Z"),
    ...bare("a2", "Edit", { file_path: `${ROOT}/src/cli.ts`, old_string: "ctx\nold one\nold two\nend", new_string: "ctx\nnew one\nend" }, "2026-12-17T10:01:00.000Z"),
    ...bare("a3", "MultiEdit", { file_path: `${ROOT}/src/api.ts`, edits: [{ old_string: "a", new_string: "a\nb\nc" }, { old_string: "x\ny", new_string: "" }] }, "2026-12-17T10:02:00.000Z"),
    ...bare("a4", "Write", { file_path: `${ROOT}/src/new.ts`, content: "one\ntwo\nthree\n" }, "2026-12-17T10:03:00.000Z"),
    ...bare("a5", "Write", { file_path: `${ROOT}/src/old.ts`, content: "replaced\n" }, "2026-12-17T10:04:00.000Z"),
  ].join("\n");

  test("textDiffCounts sets aside the lines both texts start and end with", () => {
    expect(textDiffCounts("a\nb\nc", "a\nB\nc")).toEqual({ added: 1, removed: 1 });
    expect(textDiffCounts("", "x\ny")).toEqual({ added: 2, removed: 0 });
    expect(textDiffCounts("same", "same")).toEqual({ added: 0, removed: 0 });
    expect(inputCounts("Bash", { command: "x" })).toBeNull();
  });

  test("edits count from their input: Edit, MultiEdit, a Write that creates and one that replaces", () => {
    const session = parseClaudeTranscript(SUB, ROOT);
    const edits = session.touches.filter((t) => t.kind === "edit");
    expect(edits.map((t) => [path.basename(t.paths[0]!), t.added, t.removed, t.created ?? false])).toEqual([
      ["cli.ts", 1, 2, false],
      ["api.ts", 2, 2, false],
      ["new.ts", 3, 0, true],
      ["old.ts", 1, 0, false], // read before it was written: it existed
    ]);
    const recap = buildRecap(session, [ROOT]);
    expect(recap.edited.every((f) => f.added + f.removed > 0)).toBe(true);
  });

  test("with no transcript for the folder, the error points at the git recap for any agent", async () => {
    await expect(pickSession([], undefined, ROOT)).rejects.toThrow(/any other agent .*recap --git --since 2h/);
    await expect(pickSession([], undefined, ROOT, "session_recap with from_git: true")).rejects.toThrow(/recap from git instead: session_recap with from_git: true/);
  });
});

describe("tilde: the home folder written ~", () => {
  test("POSIX and Windows paths, either slash, case-insensitive, a whole folder name only", () => {
    expect(tilde("/Users/ana/proj/a.ts", "/Users/ana")).toBe("~/proj/a.ts");
    expect(tilde("/Users/ana", "/Users/ana")).toBe("~");
    expect(tilde("/Users/ana/", "/Users/ana/")).toBe("~/");
    expect(tilde("/Users/anaX/a.ts", "/Users/ana")).toBe("/Users/anaX/a.ts");
    expect(tilde("C:\\Users\\ana\\proj\\a.ts", "C:\\Users\\ana")).toBe("~\\proj\\a.ts");
    expect(tilde("C:\\Users\\ana\\proj", "C:\\Users\\ana\\")).toBe("~\\proj");
    expect(tilde("C:/Users/ana/proj/a.ts", "C:\\Users\\ana")).toBe("~/proj/a.ts");
    expect(tilde("c:\\USERS\\ANA\\proj\\a.ts", "C:\\Users\\ana")).toBe("~\\proj\\a.ts");
    expect(tilde("C:\\Users\\anaX\\a.ts", "C:\\Users\\ana")).toBe("C:\\Users\\anaX\\a.ts");
    expect(tilde("D:\\Users\\ana\\a.ts", "C:\\Users\\ana")).toBe("D:\\Users\\ana\\a.ts");
    expect(tilde("\\\\srv\\share\\home\\a.ts", "\\\\srv\\share\\home")).toBe("~\\a.ts");
  });

  test("buildRecap writes an outside edit in the home folder as ~, even with forward slashes (Windows)", () => {
    const file = `${os.homedir().replace(/\\/g, "/")}/atlas-qa-notes.txt`;
    const recap = buildRecap(
      { id: "h", toolCalls: 1, subagents: 0, touches: [{ tool: "Edit", kind: "edit", paths: [file], added: 1, removed: 0 }] },
      [path.join(os.tmpdir(), "atlas-qa-elsewhere")],
    );
    expect(recap.outside.map((f) => f.path)).toEqual(["~/atlas-qa-notes.txt"]);
  });
});

describe("inside: a file in one of the roots", () => {
  test("a folder whose name starts with .. is inside the folder, not outside (..cache/x is not ../x)", () => {
    expect(inside(ROOT, [ROOT])).toBe(".");
    expect(inside(path.join(ROOT, "src", "x.ts"), [ROOT])).toBe("src/x.ts");
    expect(inside(path.join(ROOT, "..cache", "x.ts"), [ROOT])).toBe("..cache/x.ts");
    expect(inside(path.join(ROOT, "..cache"), [ROOT])).toBe("..cache");
    expect(inside(`${ROOT}2/x.ts`, [ROOT])).toBeUndefined();
    expect(inside(path.dirname(ROOT) + "/x.ts", [ROOT])).toBeUndefined();
  });
});
