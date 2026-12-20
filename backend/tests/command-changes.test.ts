import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { attachCommandChanges, commandChanges, deletionNamedBy, noGitCommandChanges } from "../src/command-changes.ts";
import { parseCodexTranscript } from "../src/codex-session.ts";
import { gitRunner } from "../src/recap-run.ts";
import { countFor, readGitChanges } from "../src/session-list.ts";
import { buildRecap, gitSession, parseClaudeTranscript, parseNumstat, recapHighlights, recapText, unquoteGitPath, type ParsedSession } from "../src/session-recap.ts";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-cmd-changes-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const OLD = new Date("2026-01-01T00:00:00Z");

/**
 * A real repository after a session that ran from 10 minutes ago until now: one file edited with
 * an edit tool, the rest changed the way commands change them (a package manager, a generator, rm,
 * a commit), plus a file already uncommitted before the session and one touched after it.
 */
function setup(name: string) {
  const repo = path.join(tmp, name);
  fs.mkdirSync(repo);
  const env = { ...process.env, GIT_COMMITTER_DATE: OLD.toISOString(), GIT_AUTHOR_DATE: OLD.toISOString() };
  const git = (args: string[], opts: { old?: boolean } = {}) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      cwd: repo,
      encoding: "utf8",
      env: opts.old ? env : process.env,
    });
  const write = (rel: string, text: string, time?: Date) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
    if (time) fs.utimesSync(path.join(repo, rel), time, time);
  };
  git(["init", "-q", "-b", "main"]);
  write("src/app.ts", "a\nb\n");
  write("package.json", "{}\n");
  write("package-lock.json", "{}\n");
  write("old.txt", "bye\n");
  write("notes.md", "n\n");
  write("scripts/build.sh", "echo 1\n");
  write(".gitignore", "node_modules/\n");
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "base"], { old: true });
  // Already uncommitted before the session: an old file time.
  write("notes.md", "n\nmore\n", OLD);
  const now = Date.now();
  const start = now - 10 * 60_000;
  // The agent's tool edit.
  write("src/app.ts", "a\nB\nc\n");
  // What its commands did: npm install, a generator, rm, an edit committed in the session.
  write("package.json", '{"dependencies":{"left-pad":"1"}}\n');
  write("package-lock.json", '{\n"lockfileVersion": 3,\n"packages": {}\n}\n');
  write("node_modules/left-pad/index.js", "ignored\n");
  write("gen/types.ts", "export type A = 1;\nexport type B = 2;\n");
  fs.rmSync(path.join(repo, "old.txt"));
  write("scripts/build.sh", "echo 2\nexit 0\n");
  git(["commit", "-q", "-m", "agent commit", "--", "scripts/build.sh"]);
  // Changed long after the session ended (a person, later).
  write("later.md", "later\n", new Date(now + 3_600_000));
  return { repo, start, end: now, run: async (args: string[]) => git(args) };
}

/** A Claude Code transcript: an Edit of src/app.ts and the commands. */
function claudeSession(repo: string, start: number, end: number): ParsedSession {
  const iso = (ms: number) => new Date(ms).toISOString();
  const line = (id: string, name: string, input: object, ms: number) => [
    JSON.stringify({ type: "assistant", timestamp: iso(ms), cwd: repo, sessionId: "s1", message: { content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ type: "user", timestamp: iso(ms), cwd: repo, sessionId: "s1", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult: name === "Edit" ? { structuredPatch: [{ lines: ["-b", "+B", "+c"] }] } : {} }),
  ];
  const text = [
    ...line("a", "Edit", { file_path: path.join(repo, "src/app.ts"), old_string: "b", new_string: "B\nc" }, start),
    ...line("b", "Bash", { command: "npm install left-pad --registry https://user:hunter2secret@registry.example/" }, start + 60_000),
    ...line("c", "Bash", { command: "node scripts/gen.js > gen/types.ts" }, start + 120_000),
    ...line("d", "Bash", { command: "rm old.txt" }, start + 180_000),
    ...line("e", "Bash", { command: "git commit -am 'agent commit'" }, end),
  ].join("\n");
  return parseClaudeTranscript(text, repo);
}

describe("files changed by commands, from git", () => {
  test("lists what git saw change in the session that no edit tool touched, with the command that names it", async () => {
    const { repo, start, end, run } = setup("claude");
    const session = claudeSession(repo, start, end);
    const recap = await attachCommandChanges(buildRecap(session, [repo]), session, repo, run);
    const by = recap.byCommands!;
    expect(by.reason).toBeUndefined();
    const files = Object.fromEntries(by.files.map((f) => [f.path, f]));
    expect(Object.keys(files).sort()).toEqual(["gen/types.ts", "old.txt", "package-lock.json", "package.json", "scripts/build.sh"]);
    // The tool edit stays in the edit list only; ignored, earlier and later files stay out.
    expect(recap.edited.map((f) => f.path)).toEqual(["src/app.ts"]);
    expect(by.before).toBe(1); // notes.md
    expect(by.after).toBe(1); // later.md
    expect(files["gen/types.ts"]).toMatchObject({ created: true, added: 2, by: "node scripts/gen.js > gen/types.ts" });
    expect(files["old.txt"]).toMatchObject({ deleted: true, by: "rm old.txt" });
    expect(files["scripts/build.sh"]).toMatchObject({ committed: true, added: 2, removed: 1 });
    // A manifest a package manager rewrote: flagged, attributed to that command, its secret masked.
    expect(files["package.json"]?.risk).toBe("dependencies");
    expect(files["package-lock.json"]?.risk).toBe("lockfile");
    expect(files["package.json"]?.by).toContain("npm install left-pad");
    expect(files["package.json"]?.byRule).toBe("package-manager");
    expect(files["gen/types.ts"]?.byRule).toBe("named");
    expect(files["package.json"]?.by).not.toContain("hunter2secret");
    expect(recap.attention).toContainEqual({ what: "package.json", reason: "dependencies; changed by a command" });
    // Flagged files first.
    expect(by.files.slice(0, 2).map((f) => f.path).sort()).toEqual(["package-lock.json", "package.json"]);

    const text = recapText(recap);
    expect(text).toContain("Changed by commands, not by edit tools (5), from git:");
    expect(text).toMatch(/gen\/types\.ts\s+\+2 −0\s+new; named in: node scripts\/gen\.js > gen\/types\.ts/);
    expect(text).toContain("committed");
    expect(text).toMatch(/package\.json\s+\+1 −1\s+likely from: npm install left-pad/);
    expect(text).toContain("you or another program could have too");
    expect(text).toContain("1 file already uncommitted before the session and 1 file changed after it ended");
    expect(text).toContain("! package.json  (dependencies; changed by a command)");
    expect(text).not.toContain("hunter2secret");
    expect(text).not.toContain("the map's corner flags show every uncommitted file");
    // On the map: drawn files only (old.txt is gone), flagged ones as Issue.
    const marks = recapHighlights(recap);
    expect(marks.map((m) => m.path)).not.toContain("old.txt");
    expect(marks.find((m) => m.path === "package.json")).toMatchObject({ kind: "issue" });
    expect(marks.find((m) => m.path === "gen/types.ts")?.note).toContain("Changed by a command");
  });

  test("a Codex session: apply_patch edits are the tool edits, exec_command lines the commands", async () => {
    const { repo, start, end, run } = setup("codex");
    const iso = (ms: number) => new Date(ms).toISOString();
    const rollout = [
      JSON.stringify({ timestamp: iso(start), type: "session_meta", payload: { id: "019b-codex", cwd: repo, timestamp: iso(start) } }),
      JSON.stringify({ timestamp: iso(start), type: "response_item", payload: { type: "custom_tool_call", call_id: "p", name: "apply_patch", input: `*** Begin Patch\n*** Update File: ${repo}/src/app.ts\n-b\n+B\n+c\n*** End Patch` } }),
      JSON.stringify({ timestamp: iso(start + 1000), type: "response_item", payload: { type: "function_call", call_id: "x", name: "exec_command", arguments: JSON.stringify({ cmd: "pnpm add left-pad" }) } }),
      JSON.stringify({ timestamp: iso(end), type: "response_item", payload: { type: "function_call", call_id: "y", name: "exec_command", arguments: JSON.stringify({ cmd: "rm old.txt && git commit -am x" }) } }),
    ].join("\n");
    const session = parseCodexTranscript(rollout, repo);
    const recap = await attachCommandChanges(buildRecap(session, [repo]), session, repo, run);
    expect(recap.edited.map((f) => f.path)).toEqual(["src/app.ts"]);
    const files = Object.fromEntries(recap.byCommands!.files.map((f) => [f.path, f]));
    expect(files["package.json"]?.by).toBe("pnpm add left-pad");
    expect(files["old.txt"]?.by).toBe("rm old.txt && git commit -am x");
    expect(recapText(recap)).toContain("Changed by commands, not by edit tools (5)");
  });

  test("paths are relative to a folder inside the repository", async () => {
    const { repo, start, end, run } = setup("nested");
    const sub = path.join(repo, "scripts");
    const runSub = async (args: string[]) => execFileSync("git", args, { cwd: sub, encoding: "utf8" });
    const session = claudeSession(repo, start, end);
    const changes = await commandChanges(buildRecap(session, [sub]), session, sub, runSub);
    expect(changes.files.map((f) => f.path)).toEqual(["build.sh"]);
    void run;
  });

  test("with nothing else changed, the text says the edit tools account for everything", async () => {
    const { repo, start, end, run } = setup("quiet");
    const session = claudeSession(repo, start, end);
    const empty = await commandChanges(buildRecap(session, [repo]), session, repo, run, { mtime: async () => 0 });
    expect(empty.files.map((f) => f.path)).toEqual(["scripts/build.sh"]); // the commit is still in the window
    const recap = buildRecap(session, [repo]);
    recap.byCommands = { files: [], before: 0, after: 0 };
    expect(recapText(recap)).toContain("Git shows no other file changed during the session: the edit tools account for every change.");
  });

  test("says why when it cannot tell: no times, no git, git failing", async () => {
    const noTimes: ParsedSession = { id: "x", toolCalls: 0, subagents: 0, touches: [] };
    const recap = buildRecap(noTimes, ["/r"]);
    await attachCommandChanges(recap, noTimes, "/r", async () => "");
    expect(recapText(recap)).toContain("not listed: the transcript has no times");
    const failing: ParsedSession = { id: "x", start: 1, end: 2, toolCalls: 0, subagents: 0, touches: [] };
    const broken = await attachCommandChanges(buildRecap(failing, ["/r"]), failing, "/r", async () => {
      throw new Error("fatal: not a git repository\nmore");
    });
    expect(broken.byCommands?.reason).toBe("git could not be read (fatal: not a git repository).");
    expect(recapText(noGitCommandChanges(buildRecap(failing, ["/r"])))).toContain("this folder is not a git repository");
  });
});

// QA2 (2026-12-19) bugs A and B: non-ASCII file names, and deletions made before the session.
describe("files changed by commands: names git quotes, and deletions", () => {
  // Each of these runs git a dozen times; a loaded machine takes longer than bun's 5 s default.
  const GIT_TIMEOUT = 30_000;
  /**
   * A repository whose base commit (long ago) holds non-ASCII names and files that get deleted.
   * Two hours before the session a person edits `docs/ü.md` and deletes `src/gone.ts`. The
   * session (5 minutes, ending now) uses `run` for its git calls: the real runner, as `recap` does.
   */
  function repoWithNames(name: string) {
    const repo = path.join(tmp, name);
    fs.mkdirSync(repo);
    const env = { ...process.env, GIT_COMMITTER_DATE: OLD.toISOString(), GIT_AUTHOR_DATE: OLD.toISOString() };
    const git = (args: string[]) =>
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8", env });
    const write = (rel: string, text: string, time?: Date) => {
      fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
      fs.writeFileSync(path.join(repo, rel), text);
      if (time) fs.utimesSync(path.join(repo, rel), time, time);
    };
    git(["init", "-q", "-b", "main"]);
    for (const rel of ["docs/ü.md", "docs/café.md", "src/文件.ts", "src/gone.ts", "src/keep.ts", "build/a.js", "build/b.js", "dist/x.map", "dist/x.js"]) write(rel, "one\n");
    git(["add", "-A"]);
    git(["commit", "-q", "-m", "base"]);
    const end = Date.now();
    const start = end - 5 * 60_000;
    const twoHoursAgo = new Date(end - 2 * 3_600_000);
    // A person, two hours before the session: an edit, and a deletion whose folder then sat still.
    write("docs/ü.md", "one\ntwo\n", twoHoursAgo);
    fs.rmSync(path.join(repo, "src/gone.ts"));
    fs.utimesSync(path.join(repo, "src"), twoHoursAgo, twoHoursAgo);
    fs.utimesSync(path.join(repo, "docs"), twoHoursAgo, twoHoursAgo);
    return { repo, start, end, write };
  }

  /** A Claude Code session in `repo`: Write src/new.ts, Edit src/文件.ts, then `commands`. */
  function session(repo: string, start: number, end: number, commands: string[] = []): ParsedSession {
    const iso = (ms: number) => new Date(ms).toISOString();
    const line = (id: string, name: string, input: object, ms: number, result: object = {}) => [
      JSON.stringify({ type: "assistant", timestamp: iso(ms), cwd: repo, sessionId: "q", message: { content: [{ type: "tool_use", id, name, input }] } }),
      JSON.stringify({ type: "user", timestamp: iso(ms), cwd: repo, sessionId: "q", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult: result }),
    ];
    return parseClaudeTranscript(
      [
        ...line("w", "Write", { file_path: path.join(repo, "src/new.ts"), content: "n\n" }, start, { type: "create" }),
        ...line("e", "Edit", { file_path: path.join(repo, "src/文件.ts"), old_string: "one", new_string: "uno" }, start + 60_000, { structuredPatch: [{ lines: ["-one", "+uno"] }] }),
        ...commands.flatMap((command, i) => line(`c${i}`, "Bash", { command }, start + 120_000 + i * 1000)),
        ...line("z", "Read", { file_path: path.join(repo, "src/keep.ts") }, end),
      ].join("\n"),
      repo,
    );
  }

  /** What the session's tools wrote: src/new.ts (a new file in src/) and src/文件.ts. */
  function agentWrites(write: (rel: string, text: string) => void) {
    write("src/new.ts", "n\n");
    write("src/文件.ts", "uno\n");
  }

  test("A: a non-ASCII name edited by a tool is not listed again; one a person edited earlier is left out", async () => {
    const { repo, start, end, write } = repoWithNames("names");
    agentWrites(write);
    const s = session(repo, start, end);
    const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, gitRunner(repo));
    expect(recap.edited.map((f) => f.path).sort()).toEqual(["src/new.ts", "src/文件.ts"]);
    expect(recap.byCommands!.files.map((f) => f.path)).toEqual([]);
    expect(recap.byCommands!.before).toBe(1); // docs/ü.md
    const text = recapText(recap);
    expect(text).not.toMatch(/\\\d{3}/);
    expect(text).toContain("1 file already uncommitted before the session");
    // The same in the list's one-pass count, and with `recap --git`.
    const changes = await readGitChanges(repo, gitRunner(repo), start - 3_600_000);
    expect(countFor(changes, s, recap.edited.map((f) => f.path))).toEqual({ files: 0, risky: 0 });
    const fromGit = await gitSession(repo, gitRunner(repo));
    expect(fromGit.touches.map((t) => path.relative(repo, t.paths[0]!).split(path.sep).join("/")).sort()).toEqual(["docs/ü.md", "src/gone.ts", "src/new.ts", "src/文件.ts"]);
  }, GIT_TIMEOUT);

  test("A: a non-ASCII name a command changed is listed by its real name, with the command", async () => {
    const { repo, start, end, write } = repoWithNames("names-cmd");
    agentWrites(write);
    write("docs/café.md", "one\nsed\n");
    const s = session(repo, start, end, ["sed -i '' 's/x/y/' docs/café.md"]);
    const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, gitRunner(repo));
    expect(recap.byCommands!.files.map((f) => [f.path, f.added, f.by])).toEqual([["docs/café.md", 1, "sed -i '' 's/x/y/' docs/café.md"]]);
  }, GIT_TIMEOUT);

  test("A: paths git quotes even with quotepath off (tab, quote, backslash) are unquoted", () => {
    expect(parseNumstat('1\t2\t"a\\tb\\"c\\\\d.ts"\n3\t0\t"src/\\346\\226\\207\\344\\273\\266.ts"\n')).toEqual([
      { path: 'a\tb"c\\d.ts', added: 1, removed: 2 },
      { path: "src/文件.ts", added: 3, removed: 0 },
    ]);
    expect(unquoteGitPath('"docs/\\303\\274.md"')).toBe("docs/ü.md");
    expect(unquoteGitPath("plain.ts")).toBe("plain.ts");
  });

  test("B: a deletion made before the session is not listed when a new file lands in its folder", async () => {
    const { repo, start, end, write } = repoWithNames("deleted-before");
    agentWrites(write); // src/ changes now: its time no longer tells when src/gone.ts went
    const s = session(repo, start, end);
    const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, gitRunner(repo));
    expect(recap.byCommands!.files.map((f) => f.path)).toEqual([]);
    expect(recap.byCommands!.unsure).toEqual(["src/gone.ts"]);
    expect(recapText(recap)).toContain("Not listed, uncertain: 1 deleted file no command of the session names (src/gone.ts)");
    const changes = await readGitChanges(repo, gitRunner(repo), start - 3_600_000);
    expect(countFor(changes, s, recap.edited.map((f) => f.path))).toEqual({ files: 0, risky: 0 });
  }, GIT_TIMEOUT);

  test("B: a deletion is listed when a command of the session names it, its folder (rm -r) or a glob", async () => {
    const { repo, start, end, write } = repoWithNames("deleted-by");
    agentWrites(write);
    fs.rmSync(path.join(repo, "build"), { recursive: true });
    fs.rmSync(path.join(repo, "dist/x.map"));
    const commands = ["rm src/gone.ts", "rm -rf build/ && ls", "rm ./dist/*.map"];
    const s = session(repo, start, end, commands);
    const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, gitRunner(repo));
    const by = Object.fromEntries(recap.byCommands!.files.map((f) => [f.path, f.by]));
    expect(by).toEqual({ "src/gone.ts": "rm src/gone.ts", "build/a.js": "rm -rf build/ && ls", "build/b.js": "rm -rf build/ && ls", "dist/x.map": "rm ./dist/*.map" });
    expect(recap.byCommands!.files.every((f) => f.deleted)).toBe(true);
    expect(recap.byCommands!.unsure).toEqual([]);
    const changes = await readGitChanges(repo, gitRunner(repo), start - 3_600_000);
    expect(countFor(changes, s, recap.edited.map((f) => f.path))).toEqual({ files: 4, risky: 0 });
    // Without those commands, none of the four is listed.
    const quiet = session(repo, start, end, ["ls build", "cat dist/x.js"]);
    const unsure = await commandChanges(buildRecap(quiet, [repo]), quiet, repo, gitRunner(repo));
    expect(unsure.files).toEqual([]);
    expect(unsure.unsure).toEqual(["build/a.js", "build/b.js", "dist/x.map", "src/gone.ts"]);
  }, GIT_TIMEOUT);

  test("deletion rules: names, recursive folders, globs; not a plain rm of the folder or another command", () => {
    expect(deletionNamedBy("build/a.js", ["rm -r build"])?.by).toBe("rm -r build");
    expect(deletionNamedBy("build/a.js", ["cd x && sudo rm -Rf ./build/"])?.by).toBe("cd x && sudo rm -Rf ./build/");
    expect(deletionNamedBy("build/a.js", ["git rm -r -q build"])).toBeDefined();
    expect(deletionNamedBy("build/a.js", ["rm build"])).toBeUndefined();
    expect(deletionNamedBy("build/a.js", ["ls -r build"])).toBeUndefined();
    expect(deletionNamedBy("dist/x.map", ["rm dist/*.map"])).toBeDefined();
    expect(deletionNamedBy("dist/x.map", ["rm dist/*.js"])).toBeUndefined();
    expect(deletionNamedBy("dist/x.map", ["rm -f /work/app/dist/x.*"])).toBeDefined();
    expect(deletionNamedBy("a/b/c.ts", ["rm -rf a/**"])).toBeDefined();
    expect(deletionNamedBy("src/gone.ts", ["git status"])).toBeUndefined();
  });

  test("the text says line counts include changes made before the session", async () => {
    const { repo, start, end, run } = setup("dirty-before");
    const s = claudeSession(repo, start, end);
    const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, run);
    expect(recapText(recap)).toContain("Their line counts are git's, against the last commit: they include any change a file already had, uncommitted, before the session.");
  }, GIT_TIMEOUT);
});

/**
 * A real Claude Code session (2026-12-20, infra/scripts/agent-check.mjs): the project was
 * committed 30 s before the prompt, the agent edited one file and ran the tests, and the recap
 * listed the commit's files as changed by commands ("dependencies: package.json", "2 code files
 * and 1 test file changed"). The minute of slack before the first tool call must stop at the
 * person's first message.
 */
describe("the window starts no earlier than the person's first message", () => {
  const GIT_TIMEOUT = 30_000;
  const iso = (ms: number) => new Date(ms).toISOString();

  /** A repository whose only commit (package.json, a test) was made `committedAgo` ms before `prompt`. */
  function committedJustBefore(name: string, prompt: number, committedAgo: number) {
    const repo = path.join(tmp, name);
    fs.mkdirSync(repo);
    const at = new Date(prompt - committedAgo).toISOString();
    const git = (args: string[]) =>
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
        cwd: repo, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at },
      });
    fs.mkdirSync(path.join(repo, "src"));
    fs.mkdirSync(path.join(repo, "test"));
    fs.writeFileSync(path.join(repo, "package.json"), '{"scripts":{"test":"node --test"}}\n');
    fs.writeFileSync(path.join(repo, "src", "cart.js"), "export const total = () => 0;\n");
    fs.writeFileSync(path.join(repo, "test", "cart.test.js"), "// test\n");
    for (const rel of ["package.json", "src/cart.js", "test/cart.test.js"]) fs.utimesSync(path.join(repo, rel), new Date(prompt - committedAgo), new Date(prompt - committedAgo));
    git(["init", "-q", "-b", "main"]);
    git(["add", "-A"]);
    git(["commit", "-q", "-m", "start"]);
    return { repo, run: async (args: string[]) => git(args) };
  }

  /** Claude Code: the prompt, then (5 s later) an Edit of src/cart.js and `npm test`. */
  function claudeTranscript(repo: string, prompt: number, withPrompt = true): ParsedSession {
    const call = (id: string, name: string, input: object, ms: number, result: object = {}) => [
      JSON.stringify({ type: "assistant", timestamp: iso(ms), cwd: repo, sessionId: "p1", message: { content: [{ type: "tool_use", id, name, input }] } }),
      JSON.stringify({ type: "user", timestamp: iso(ms + 500), cwd: repo, sessionId: "p1", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult: result }),
    ];
    return parseClaudeTranscript([
      ...(withPrompt ? [JSON.stringify({ type: "user", timestamp: iso(prompt), cwd: repo, sessionId: "p1", message: { role: "user", content: "fix the rounding in total()" } })] : []),
      ...call("e", "Edit", { file_path: path.join(repo, "src/cart.js"), old_string: "0", new_string: "1" }, prompt + 5_000, { structuredPatch: [{ lines: ["-0", "+1"] }] }),
      ...call("t", "Bash", { command: "npm test" }, prompt + 8_000),
    ].join("\n"), repo);
  }

  test("Claude Code: a commit 30 s before the prompt is not the session's", async () => {
    const prompt = Date.now() - 60_000;
    const { repo, run } = committedJustBefore("prompt-claude", prompt, 30_000);
    fs.writeFileSync(path.join(repo, "src", "cart.js"), "export const total = () => 1;\n");
    const s = claudeTranscript(repo, prompt);
    expect(s.firstPrompt).toBe(Date.parse(iso(prompt)));
    const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, run);
    expect(recap.edited.map((f) => f.path)).toEqual(["src/cart.js"]);
    expect(recap.byCommands!.files.map((f) => f.path)).toEqual([]);
    expect(recapText(recap)).not.toContain("package.json");
    // The sessions list counts the same way.
    const changes = await readGitChanges(repo, gitRunner(repo), prompt - 3_600_000);
    expect(countFor(changes, s, recap.edited.map((f) => f.path))).toEqual({ files: 0, risky: 0 });
  }, GIT_TIMEOUT);

  test("without a message to bound it (a transcript that starts with a tool call), the minute of slack stays", async () => {
    const prompt = Date.now() - 60_000;
    const { repo, run } = committedJustBefore("prompt-none", prompt, 30_000);
    const s = claudeTranscript(repo, prompt, false);
    expect(s.firstPrompt).toBeUndefined();
    const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, run);
    expect(recap.byCommands!.files.map((f) => f.path).sort()).toEqual(["package.json", "test/cart.test.js"]);
  }, GIT_TIMEOUT);

  test("a commit after the prompt and before the first tool call still counts", async () => {
    const prompt = Date.now() - 60_000;
    const { repo, run } = committedJustBefore("prompt-after", prompt, -2_000);
    const s = claudeTranscript(repo, prompt);
    const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, run);
    expect(recap.byCommands!.files.map((f) => f.path).sort()).toEqual(["package.json", "test/cart.test.js"]);
  }, GIT_TIMEOUT);

  test("Codex: the session header comes before the prompt; a commit between them is not the session's", async () => {
    const prompt = Date.now() - 60_000;
    const { repo, run } = committedJustBefore("prompt-codex", prompt, 20_000);
    const rollout = [
      JSON.stringify({ timestamp: iso(prompt - 40_000), type: "session_meta", payload: { id: "019c-codex", cwd: repo, timestamp: iso(prompt - 40_000) } }),
      JSON.stringify({ timestamp: iso(prompt), type: "event_msg", payload: { type: "user_message", message: "fix the rounding" } }),
      JSON.stringify({ timestamp: iso(prompt + 5_000), type: "response_item", payload: { type: "function_call", call_id: "x", name: "exec_command", arguments: JSON.stringify({ cmd: "npm test" }) } }),
    ].join("\n");
    const s = parseCodexTranscript(rollout, repo);
    expect(s.firstPrompt).toBe(Date.parse(iso(prompt)));
    expect(s.firstCall).toBe(Date.parse(iso(prompt + 5_000)));
    const recap = await attachCommandChanges(buildRecap(s, [repo]), s, repo, run);
    expect(recap.byCommands!.files.map((f) => f.path)).toEqual([]);
  }, GIT_TIMEOUT);
});
