import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { codexLikeHome, findCodexSessions, isOpenInterpreterSessionFile, loadCodexSession, openInterpreterHome } from "../src/codex-session.ts";
import { exportHtml } from "../src/recap-export.ts";
import { listSessions, sessionsText } from "../src/session-list.ts";
import { buildRecap, pickSession, recapText, type TranscriptMeta } from "../src/session-recap.ts";
import { agentOfFile, findSessions, loadSession, nearestSessionFolder, newestSessionFolders } from "../src/sessions.ts";
import { configFile, openInterpreterHomeFor, runSetupWrite } from "../src/setup-write.ts";
import { MAIN_ID, OLD_ID, SUB_ID, T0, mainStory, oldStory, subStory, writeIndex, writeSession } from "./support/open-interpreter-fixture.mjs";
import { removeTempDir } from "./support/tmp.ts";

// Open Interpreter (github.com/openinterpreter/openinterpreter, tag rust-v0.0.71, commit cc09c2e) is a Codex fork:
// home $INTERPRETER_HOME or ~/.openinterpreter (CODEX_HOME ignored), rollouts the same
// sessions/YYYY/MM/DD/rollout-*.jsonl as Codex. The fixtures (support/open-interpreter-fixture.mjs) are hand-written.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibe-atlas-open-interpreter-")));
afterAll(() => removeTempDir(tmp));

const project = path.join(tmp, "work", "app");
const home = path.join(tmp, "openinterpreter-home");
const codex = path.join(tmp, "codex-home");
const env = { INTERPRETER_HOME: home, CODEX_HOME: codex, CLAUDE_CONFIG_DIR: path.join(tmp, "no-claude") };

describe("Open Interpreter's home and config paths", () => {
  test("home: $INTERPRETER_HOME as given, else ~/.openinterpreter; CODEX_HOME is ignored", () => {
    expect(openInterpreterHome({ INTERPRETER_HOME: "/scratch/oi" })).toBe("/scratch/oi");
    expect(openInterpreterHome({ CODEX_HOME: "/scratch/codex" })).not.toBe("/scratch/codex");
    expect(openInterpreterHome({ CODEX_HOME: "/scratch/codex" }).endsWith(`${path.sep}.openinterpreter`)).toBe(true);
    expect(codexLikeHome("open-interpreter", { INTERPRETER_HOME: "/scratch/oi", CODEX_HOME: "/c" })).toBe("/scratch/oi");
    expect(codexLikeHome("codex", { INTERPRETER_HOME: "/scratch/oi", CODEX_HOME: "/c" })).toBe("/c");
    expect(isOpenInterpreterSessionFile(path.join("/scratch/oi", "sessions", "2026", "12", "21", "rollout-x.jsonl"), { INTERPRETER_HOME: "/scratch/oi" })).toBe(true);
    expect(isOpenInterpreterSessionFile(path.join("/scratch/codex", "sessions", "2026", "12", "21", "rollout-x.jsonl"), { INTERPRETER_HOME: "/scratch/oi" })).toBe(false);
  });

  test("config.toml in the home for posix and win32; INTERPRETER_HOME moves it; CODEX_HOME does not", () => {
    expect(configFile("open-interpreter", { platform: "linux", project: "/work/app" }, { home: "/home/ana", env: {} })).toBe(path.posix.join("/home/ana", ".openinterpreter", "config.toml"));
    expect(configFile("open-interpreter", { platform: "darwin", project: "/work/app" }, { home: "/Users/ana", env: { CODEX_HOME: "/tmp/c" } })).toBe(path.posix.join("/Users/ana", ".openinterpreter", "config.toml"));
    expect(configFile("open-interpreter", { platform: "win32", project: "C:\\work\\app" }, { home: "C:\\Users\\Ana Li", env: {} })).toBe(path.win32.join("C:\\Users\\Ana Li", ".openinterpreter", "config.toml"));
    expect(configFile("open-interpreter", { platform: "linux", project: "/work/app" }, { home: "/home/ana", env: { INTERPRETER_HOME: "/srv/oi" } })).toBe(path.posix.join("/srv/oi", "config.toml"));
    expect(configFile("open-interpreter", { platform: "win32", project: "C:\\work\\app" }, { home: "C:\\Users\\Ana Li", env: { INTERPRETER_HOME: "D:\\oi" } })).toBe(path.win32.join("D:\\oi", "config.toml"));
    expect(openInterpreterHomeFor(path.posix, "/home/ana", {})).toBe("/home/ana/.openinterpreter");
  });

  test("the test run does not point at a real Open Interpreter home", () => {
    expect(fs.existsSync(openInterpreterHome())).toBe(false);
  });
});

describe("Open Interpreter's sessions", () => {
  beforeAll(() => {
    fs.mkdirSync(path.join(project, "src"), { recursive: true });
    writeSession(home, MAIN_ID, mainStory(project), new Date(T0 + 60_000));
    writeSession(home, SUB_ID, subStory(project), new Date(T0 + 65_000));
    writeSession(home, OLD_ID, oldStory(project), new Date(T0 - 172_800_000));
    writeIndex(home, [{ id: MAIN_ID, thread_name: "Handle empty sum" }]);
    fs.mkdirSync(codex, { recursive: true });
  });

  test("found in the folder: main and older, newest first; the sub-agent is attached, not listed", async () => {
    const found = await findSessions([project], "open-interpreter", env);
    expect(found.map((s) => s.id)).toEqual([MAIN_ID, OLD_ID]);
    expect(found.every((s) => s.agent === "open-interpreter")).toBe(true);
    expect(found[0]!.children?.length).toBe(1);
    // The same thread under Codex's home is not read as Open Interpreter's, and vice versa.
    expect(await findCodexSessions([project], env, false, "open-interpreter")).toHaveLength(2);
    expect(await findSessions([project], "codex", env)).toEqual([]);
    expect((await findSessions([project], "auto", env)).map((s) => s.agent)).toEqual(["open-interpreter", "open-interpreter"]);
  });

  test("a session is read with its sub-agent, prompt, title and times", async () => {
    const [main] = await findSessions([project], "open-interpreter", env);
    const meta: TranscriptMeta = { wantPrompt: true };
    const parsed = await loadCodexSession(main!, project, meta, "open-interpreter");
    expect(parsed.agent).toBe("open-interpreter");
    expect(parsed.id).toBe(MAIN_ID);
    expect(parsed.cwd).toBe(project);
    expect(parsed.toolCalls).toBe(9);
    expect(parsed.subagents).toBe(1);
    expect(meta.prompt).toBe("Make sum handle empty arguments");
    expect(parsed.start).toBe(Date.parse(mainStory(project)[0]!.match(/"timestamp":"([^"]+)"/)![1]!));
    const recap = buildRecap(parsed, [project]);
    expect(recap.source).toBe("open-interpreter");
    expect(recap.edited.map((f) => f.path).sort()).toEqual([".github/workflows/ci.yml", "src/helper.ts", "src/sum.ts", "tests/sum.test.ts"]);
    expect(recap.edited.find((f) => f.path === "src/sum.ts")).toMatchObject({ added: 3, created: true });
    expect(recap.failedEdits).toBe(1);
    expect(recap.checks.map((c) => `${c.kind}:${c.outcome}`)).toEqual(["test:fail", "test:pass"]);
    expect(recap.attention.map((a) => a.reason)).toContain("force push");
  });

  test("the text and export say Open Interpreter, and it logs no reads of its own", async () => {
    const [main] = await findSessions([project], "open-interpreter", env);
    const loaded = await loadSession(main!, project);
    expect(loaded.agent).toBe("open-interpreter");
    const recap = buildRecap(loaded, [project]);
    const text = recapText(recap);
    expect(text).toContain(`Open Interpreter session ${MAIN_ID.slice(0, 8)}`);
    expect(text).toContain("git push --force origin main  (force push)");
    expect(text).toContain("Open Interpreter logs no file reads or searches of its own.");
    expect(text).not.toContain("Codex session");
    const html = exportHtml(recap, null);
    expect(html).toContain(`Open Interpreter session ${MAIN_ID.slice(0, 8)}`);
    expect(html).not.toContain(project);
  });

  test("sessions lists them as Open Interpreter's, titled from its session_index.jsonl", async () => {
    const list = await listSessions([project], { env, agent: "open-interpreter" });
    expect(list.rows.map((r) => r.agent)).toEqual(["open-interpreter", "open-interpreter"]);
    expect(list.rows[0]).toMatchObject({ id: MAIN_ID, subagents: 1, title: "Handle empty sum" });
    // No name in the index: the title is made from the edits.
    expect(list.rows[1]!.title).toBe("1 file edited in docs");
    const text = sessionsText(list);
    expect(text).toContain("Open Interpreter");
    expect(text).toContain("Handle empty sum");
  });

  test("the older session by id prefix; rollout given by path is Open Interpreter's under its home, Codex's elsewhere", async () => {
    const found = await findSessions([project], "open-interpreter", env);
    const older = await pickSession(found, OLD_ID.slice(0, 8), project);
    expect((await loadSession(older, project)).touches.length).toBeGreaterThan(0);
    const mainFile = found[0]!.file;
    expect(await agentOfFile(mainFile, env)).toBe("open-interpreter");
    const byPath = await pickSession(found, mainFile, project);
    expect(byPath.id).toBe(found[0]!.id);
    const copied = path.join(tmp, "elsewhere", "rollout-copy.jsonl");
    fs.mkdirSync(path.dirname(copied), { recursive: true });
    fs.copyFileSync(mainFile, copied);
    expect(await agentOfFile(copied, env)).toBe("codex");
  });

  test("nearest folder and newest folders work for open-interpreter", async () => {
    expect(await nearestSessionFolder(path.join(project, "src"), "open-interpreter", env)).toBe(project);
    expect((await newestSessionFolders("open-interpreter", env)).map((f) => f.dir)).toContain(project);
  });

  test("the command line understands --agent open-interpreter and setup --write open-interpreter", () => {
    expect(parseArgs(["recap", "--agent", "open-interpreter"], {})).toMatchObject({ command: "recap", agent: "open-interpreter" });
    expect(parseArgs(["sessions", "--agent", "open-interpreter"], {})).toMatchObject({ command: "sessions", agent: "open-interpreter" });
    expect(parseArgs(["setup", "--write", "open-interpreter"], {})).toMatchObject({ command: "setup", setupWrite: { action: "write", agent: "open-interpreter" } });
    expect(parseArgs(["setup", "--remove", "open-interpreter"], {})).toMatchObject({ command: "setup", setupWrite: { action: "remove", agent: "open-interpreter" } });
  });
});

describe("setup --write open-interpreter", () => {
  const run = (extra: Partial<Parameters<typeof runSetupWrite>[0]> = {}, out: { text: string } = { text: "" }) =>
    runSetupWrite({
      action: "write",
      agent: "open-interpreter",
      yes: true,
      global: false,
      input: { platform: "linux", project, node: "node", nodeAbsolute: "/usr/bin/node", script: "/srv/atlas/backend/dist/index.js" },
      home: path.join(tmp, "setup-home"),
      env: {},
      confirm: null,
      out: (t) => (out.text += t),
      claude: { find: () => null, run: () => ({ status: 1, stdout: "", stderr: "" }) },
      now: () => new Date(2026, 11, 22, 4, 5, 6),
      ...extra,
    });

  test("writes [mcp_servers.vibe-atlas] to ~/.openinterpreter/config.toml; re-run nothing to change; remove", async () => {
    const scratch = fs.realpathSync(fs.mkdtempSync(path.join(tmp, "oi-setup-")));
    const out = { text: "" };
    expect(await run({ home: scratch }, out)).toBe(0);
    const file = path.join(scratch, ".openinterpreter", "config.toml");
    const text = fs.readFileSync(file, "utf8");
    expect(text).toContain("[mcp_servers.vibe-atlas]");
    expect(text).toContain('command = "node"');
    expect(text).not.toContain("--root");
    expect(out.text).toContain("Open Interpreter");
    expect(out.text).toContain("vibe-atlas recap --agent open-interpreter");
    out.text = "";
    expect(await run({ home: scratch }, out)).toBe(0);
    expect(out.text).toContain("nothing to change");
    out.text = "";
    expect(await run({ home: scratch, action: "remove" }, out)).toBe(0);
    expect(fs.readFileSync(file, "utf8")).not.toContain("vibe-atlas");
  });

  test("INTERPRETER_HOME is followed and must exist; CODEX_HOME is ignored for Open Interpreter", async () => {
    const scratch = fs.realpathSync(fs.mkdtempSync(path.join(tmp, "oi-env-")));
    const interp = path.join(scratch, "oi");
    const codexDir = path.join(scratch, "codex");
    fs.mkdirSync(codexDir);
    const out = { text: "" };
    expect(await run({ home: scratch, env: { INTERPRETER_HOME: interp } }, out)).toBe(1);
    expect(fs.existsSync(interp)).toBe(false);
    expect(out.text).toContain("INTERPRETER_HOME");
    expect(out.text).toContain("Nothing changed");
    fs.mkdirSync(interp);
    expect(await run({ home: scratch, env: { INTERPRETER_HOME: interp, CODEX_HOME: codexDir } }, out)).toBe(0);
    expect(fs.existsSync(path.join(interp, "config.toml"))).toBe(true);
    expect(fs.existsSync(path.join(codexDir, "config.toml"))).toBe(false);
    expect(fs.existsSync(path.join(scratch, ".openinterpreter"))).toBe(false);
  });
});
