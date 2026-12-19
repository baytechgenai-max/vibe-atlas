import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  findCodexSessions,
  findPatchEnvelopes,
  isApplyPatchInput,
  loadCodexSession,
  parseCodexTranscript,
  parsePatch,
  patchOpsIn,
  unescapeOnce,
} from "../src/codex-session.ts";
import { buildRecap, pickSession, recapHighlights, recapText } from "../src/session-recap.ts";
import { findSessions, loadSession } from "../src/sessions.ts";

// Synthetic rollouts in the shapes Codex writes (see codex-session.ts); no real session content.
const ROOT = path.join(path.sep, "work", "app");
const at = (s: number) => new Date(Date.UTC(2026, 11, 19, 9, 0, s)).toISOString();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-codex-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const envelope = (...body: string[]) => ["*** Begin Patch", ...body, "*** End Patch"].join("\n");

const meta = (id: string, cwd: string, extra: object = {}) =>
  JSON.stringify({
    timestamp: at(0),
    type: "session_meta",
    // The instructions Codex logs describe the patch format: an example envelope that is not an edit.
    payload: { id, session_id: id, cwd, timestamp: at(0), base_instructions: { text: `Use apply_patch:\n${envelope("*** Add File: example.txt", "+hello")}` }, ...extra },
  });
const item = (s: number, payload: object) => JSON.stringify({ timestamp: at(s), type: "response_item", payload });
/** Codex Desktop's `exec` tool: a script holding the patch in a string literal (newlines escaped). */
const execScript = (s: number, id: string, patch: string) =>
  item(s, { type: "custom_tool_call", status: "completed", call_id: id, name: "exec", input: `const patch = ${JSON.stringify(patch)};\ntext(await tools.apply_patch(patch));\n` });
const scriptOut = (s: number, id: string, text: string) => item(s, { type: "custom_tool_call_output", call_id: id, output: [{ type: "input_text", text }] });

describe("patch envelopes", () => {
  test("parsePatch counts each file's lines; Move to renames; End Patch stops", () => {
    expect(
      parsePatch(
        envelope(
          "*** Update File: src/a.ts",
          "@@ function a()",
          "-old",
          "+new",
          "+more",
          " context",
          "*** End of File",
          "*** Add File: src/b.ts",
          "+one",
          "+two",
          "*** Delete File: src/c.ts",
          "*** Update File: src/d.ts",
          "*** Move to: src/e.ts",
          "-x",
          "+y",
        ) + "\n+not counted",
      ),
    ).toEqual([
      { op: "update", path: "src/a.ts", added: 2, removed: 1 },
      { op: "add", path: "src/b.ts", added: 2, removed: 0 },
      { op: "delete", path: "src/c.ts", added: 0, removed: 0 },
      { op: "update", path: "src/d.ts", moveTo: "src/e.ts", added: 1, removed: 1 },
    ]);
  });

  test("found raw, escaped once (a string literal) and twice (JSON inside a string)", () => {
    const patch = envelope("*** Update File: x.ts", "-a", '+b "quoted" \\ back');
    const once = `const p = ${JSON.stringify(patch)}; tools.apply_patch(p)`;
    const twice = `tools.apply_patch(JSON.parse(${JSON.stringify(JSON.stringify(patch))}))`;
    expect(findPatchEnvelopes(`apply_patch <<'EOF'\n${patch}\nEOF`)).toEqual([patch]);
    expect(findPatchEnvelopes(once)).toEqual([patch]);
    expect(findPatchEnvelopes(twice)).toEqual([patch]);
    expect(unescapeOnce("a\\nb\\t\\\"c\\u0041")).toBe('a\nb\t"cA');
  });

  test("a patch that adds a file holding a patch (a test fixture) counts one file", () => {
    const inner = envelope("*** Update File: inner.ts", "+x");
    const outer = envelope("*** Add File: fixtures/sample.patch", ...inner.split("\n").map((l) => `+${l}`));
    expect(patchOpsIn(outer)).toEqual([{ op: "add", path: "fixtures/sample.patch", added: 4, removed: 0 }]);
    expect(patchOpsIn(JSON.stringify({ input: outer }))).toEqual([{ op: "add", path: "fixtures/sample.patch", added: 4, removed: 0 }]);
  });

  test("text without a patch, or a marker mid-line, gives nothing", () => {
    expect(patchOpsIn("echo hello")).toEqual([]);
    expect(patchOpsIn("grep '*** Begin Patch' notes.txt")).toEqual([]);
    expect(patchOpsIn("say *** Begin Patch\n*** Add File: x\n+y\n*** End Patch")).toEqual([]);
  });
});

/** One rollout with every shape: exec scripts, the apply_patch custom tool, function calls, local shell. */
const ROLLOUT = [
  meta("019b0000-aaaa-bbbb-cccc-000000000001", ROOT),
  JSON.stringify({ timestamp: at(1), type: "turn_context", payload: { cwd: ROOT, model: "x" } }),
  "not json",
  JSON.stringify({ timestamp: at(1), type: "event_msg", payload: { type: "token_count" } }),
  // 1. Desktop exec script, completed: an update with absolute path.
  execScript(2, "c1", envelope(`*** Update File: ${ROOT}/src/app.ts`, "@@", "-a", "+b", "+c")),
  scriptOut(3, "c1", "Script completed\nWall time 0.1 seconds\nOutput:\n"),
  // 2. Desktop exec script, refused at verification: nothing changed.
  execScript(4, "c2", envelope(`*** Update File: ${ROOT}/src/missing.ts`, "-zzz", "+y")),
  scriptOut(5, "c2", "Script failed\nWall time 0.1 seconds\nOutput:\nScript error: apply_patch verification failed: Failed to find expected lines"),
  // 3. The freeform apply_patch tool: the input is the envelope.
  item(6, { type: "custom_tool_call", call_id: "c3", name: "apply_patch", input: envelope("*** Add File: docs/guide.md", "+# Guide", "+text") }),
  item(7, { type: "custom_tool_call_output", call_id: "c3", output: "Success. Updated the following files:\nA docs/guide.md\n" }),
  // 4. The apply_patch function: JSON arguments with { input }.
  item(8, { type: "function_call", call_id: "c4", name: "apply_patch", arguments: JSON.stringify({ input: envelope("*** Delete File: src/old.ts") }) }),
  item(9, { type: "function_call_output", call_id: "c4", output: JSON.stringify({ output: "Done", metadata: { exit_code: 0 } }) }),
  // 5. The shell function with an argument list, relative paths, a rename.
  item(10, { type: "function_call", call_id: "c5", name: "shell", arguments: JSON.stringify({ command: ["apply_patch", envelope("*** Update File: src/util.ts", "*** Move to: src/lib/util.ts", "-x", "+y")], workdir: ROOT }) }),
  item(11, { type: "function_call_output", call_id: "c5", output: JSON.stringify({ output: "", metadata: { exit_code: 0 } }) }),
  // 6. exec_command with a heredoc: an edit, not a shell command. And a failed one (exit code 1).
  item(12, { type: "function_call", call_id: "c6", name: "exec_command", arguments: JSON.stringify({ cmd: `apply_patch <<'EOF'\n${envelope("*** Add File: .github/workflows/ci.yml", "+on: push")}\nEOF` }) }),
  item(13, { type: "function_call_output", call_id: "c6", output: "Process exited with code 0\nOutput:\n" }),
  item(14, { type: "function_call", call_id: "c7", name: "exec_command", arguments: JSON.stringify({ cmd: `cd ${ROOT} && apply_patch <<'EOF'\n${envelope("*** Update File: src/nope.ts", "-q", "+r")}\nEOF` }) }),
  item(15, { type: "function_call_output", call_id: "c7", output: "Process exited with code 1\nOutput:\nerror: patch rejected\n" }),
  // Commands: a local shell call (risky, with a token), exec_command, and a script calling exec_command.
  item(16, { type: "local_shell_call", call_id: "c8", status: "completed", action: { type: "exec", command: ["bash", "-lc", "git push --force origin main"] } }),
  item(17, { type: "function_call", call_id: "c9", name: "exec_command", arguments: JSON.stringify({ cmd: "npm install left-pad --token=npm_abcdefghijklmnopqrstuvwxyz0123" }) }),
  item(18, { type: "custom_tool_call", call_id: "c10", name: "exec", input: 'const r = await tools.exec_command({cmd:"rm -rf build && ls"});\ntext(r);' }),
  // A FileChange event duplicating an edit: ignored, as the envelopes were found.
  JSON.stringify({ timestamp: at(19), type: "event_msg", payload: { type: "item_completed", item: { type: "FileChange", status: "completed", id: "x", changes: { [`${ROOT}/src/app.ts`]: { type: "update", unified_diff: "@@\n-a\n+b\n+c\n" } } } } }),
].join("\n");

describe("parseCodexTranscript", () => {
  const session = parseCodexTranscript(ROLLOUT, "/elsewhere");

  test("reads id, folder, span and tool calls; the example in the instructions is not an edit", () => {
    expect(session.agent).toBe("codex");
    expect(session.id).toBe("019b0000-aaaa-bbbb-cccc-000000000001");
    expect(session.cwd).toBe(ROOT);
    expect(session.start).toBe(Date.parse(at(0)));
    expect(session.end).toBe(Date.parse(at(19)));
    expect(session.toolCalls).toBe(10);
    expect(session.touches.some((t) => t.paths.some((p) => p.endsWith("example.txt")))).toBe(false);
  });

  test("every envelope shape becomes an edit with its lines; refused patches are failed", () => {
    const recap = buildRecap(session, [ROOT]);
    expect(recap.source).toBe("codex");
    const byPath = Object.fromEntries(recap.edited.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual([".github/workflows/ci.yml", "docs/guide.md", "src/app.ts", "src/lib/util.ts", "src/old.ts", "src/util.ts"]);
    expect(byPath["src/app.ts"]).toMatchObject({ added: 2, removed: 1, created: false, tools: ["apply_patch"] });
    expect(byPath["docs/guide.md"]).toMatchObject({ added: 2, created: true });
    expect(byPath["src/old.ts"]).toMatchObject({ deleted: true });
    expect(byPath["src/util.ts"]).toMatchObject({ deleted: true });
    expect(byPath["src/lib/util.ts"]).toMatchObject({ added: 1, removed: 1, created: true });
    expect(byPath[".github/workflows/ci.yml"]?.risk).toBe("CI configuration");
    expect(recap.failedEdits).toBe(2); // verification failed; exit code 1
  });

  test("shell commands are counted and flagged, secrets masked; patch-only commands are edits", () => {
    const recap = buildRecap(session, [ROOT]);
    expect(recap.commands).toBe(3);
    const reasons = recap.attention.map((a) => a.reason);
    expect(reasons).toContain("force push");
    expect(reasons).toContain("deletes recursively");
    const text = recapText(recap);
    expect(text).toContain("Codex session 019b0000");
    expect(text).toContain("deleted");
    expect(text).toContain("Codex logs no file reads");
    expect(text).not.toContain("npm_abcdefghijklmnopqrstuvwxyz0123");
    expect(text).not.toContain("Claude Code session");
    // Deleted files cannot be drawn on the map.
    expect(recapHighlights(recap).map((h) => h.path)).not.toContain("src/old.ts");
  });

  test("with no envelopes, the FileChange events stand in", () => {
    const only = [
      meta("019b0000-aaaa-bbbb-cccc-000000000002", ROOT),
      JSON.stringify({
        timestamp: at(5),
        type: "event_msg",
        payload: {
          type: "item_completed",
          item: {
            type: "FileChange",
            status: "completed",
            changes: {
              [`${ROOT}/a.ts`]: { type: "update", unified_diff: "--- a\n+++ b\n@@\n-1\n+2\n+3\n", move_path: null },
              [`${ROOT}/new.md`]: { type: "add", content: "x\ny\n" },
            },
          },
        },
      }),
    ].join("\n");
    const recap = buildRecap(parseCodexTranscript(only, ROOT), [ROOT]);
    expect(recap.edited.map((f) => [f.path, f.added, f.removed, f.created])).toEqual([
      ["a.ts", 2, 1, false],
      ["new.md", 2, 0, true],
    ]);
  });
});

describe("Codex sessions on disk", () => {
  const home = path.join(tmp, "codex");
  const day = path.join(home, "sessions", "2026", "12", "19");
  const project = path.join(tmp, "proj");
  fs.mkdirSync(day, { recursive: true });
  fs.mkdirSync(path.join(project, "sub"), { recursive: true });
  const mainId = "019b0000-0000-0000-0000-00000000a001";
  const file = (name: string, lines: string[], mtime: Date) => {
    const full = path.join(day, `rollout-2026-12-19T09-00-00-${name}.jsonl`);
    fs.writeFileSync(full, lines.join("\n") + "\n");
    fs.utimesSync(full, mtime, mtime);
    return full;
  };
  file(mainId, [meta(mainId, project), execScript(2, "c1", envelope(`*** Update File: ${project}/main.ts`, "+a"))], new Date(2026, 11, 19, 9, 0));
  // A sub-agent of that session, filed apart and pointing at its parent.
  file("019b0000-0000-0000-0000-00000000a002", [meta("019b0000-0000-0000-0000-00000000a002", project, { parent_thread_id: mainId }), item(3, { type: "custom_tool_call", call_id: "s1", name: "apply_patch", input: envelope("*** Add File: sub/helper.ts", "+1", "+2") })], new Date(2026, 11, 19, 9, 5));
  // A session started in a subfolder belongs to the folder too; another project's does not.
  file("019b0000-0000-0000-0000-00000000a003", [meta("019b0000-0000-0000-0000-00000000a003", path.join(project, "sub"))], new Date(2026, 11, 19, 8, 0));
  file("019b0000-0000-0000-0000-00000000a004", [meta("019b0000-0000-0000-0000-00000000a004", path.join(tmp, "other"))], new Date(2026, 11, 19, 10, 0));
  fs.writeFileSync(path.join(day, "notes.txt"), "not a rollout");
  const env = { CODEX_HOME: home, CLAUDE_CONFIG_DIR: path.join(tmp, "no-claude") };

  test("lists the folder's sessions newest first, sub-agents attached, not listed", async () => {
    const sessions = await findCodexSessions([project], env);
    expect(sessions.map((s) => s.id)).toEqual([mainId, "019b0000-0000-0000-0000-00000000a003"]);
    expect(sessions[0]!.agent).toBe("codex");
    expect(sessions[0]!.children?.length).toBe(1);
    expect(await findCodexSessions([path.join(tmp, "nowhere")], env)).toEqual([]);
  });

  test("loads a session with its sub-agent, streaming the files", async () => {
    const [latest] = await findCodexSessions([project], env);
    const parsed = await loadCodexSession(latest!, project);
    expect(parsed.id).toBe(mainId);
    expect(parsed.subagents).toBe(1);
    expect(buildRecap(parsed, [project]).edited.map((f) => f.path).sort()).toEqual(["main.ts", "sub/helper.ts"]);
  });

  test("auto finds Codex sessions beside Claude Code's; a rollout given by path is recognized", async () => {
    const sessions = await findSessions([project], "auto", env);
    expect(sessions[0]!.id).toBe(mainId);
    expect(await findSessions([project], "claude-code", env)).toEqual([]);
    const picked = await pickSession(sessions, path.join(day, `rollout-2026-12-19T09-00-00-${mainId}.jsonl`), project);
    expect(picked.agent).toBeUndefined();
    expect((await loadSession(picked, project)).agent).toBe("codex");
    expect((await pickSession(sessions, "019b0000-0000-0000-0000-00000000a00", project).catch((e: Error) => e.message))).toMatch(/More than one/);
    await expect(pickSession([], undefined, project, undefined, "Claude Code or Codex")).rejects.toThrow(/No Claude Code or Codex session found[\s\S]*\.codex/);
  });
});

// QA2 (2026-12-19) bug C: a patch written into a document is not an edit of the files it names.
describe("an envelope counts only as apply_patch's input", () => {
  const example = envelope("*** Update File: NOT-A-REAL-EDIT.ts", "-a", "+b");
  const real = envelope("*** Add File: real.ts", "+x");
  const rollout = [
    meta("019b0000-cccc-0000-0000-000000000001", ROOT),
    // A heredoc writing a how-to that shows an example patch: a shell command, not an edit.
    item(1, { type: "function_call", call_id: "d1", name: "exec_command", arguments: JSON.stringify({ cmd: `cat > docs/howto.md <<'EOF'\n${example}\nEOF` }) }),
    item(2, { type: "local_shell_call", call_id: "d2", status: "completed", action: { type: "exec", command: ["bash", "-lc", `printf '%s' "${example}" > notes.patch`] } }),
    item(3, { type: "function_call", call_id: "d3", name: "shell", arguments: JSON.stringify({ command: ["tee", "docs/x.md"], workdir: ROOT, stdin: example }) }),
    // An exec script whose command writes the document, and that never calls apply_patch.
    item(4, { type: "custom_tool_call", call_id: "d4", name: "exec", input: `await tools.exec_command({cmd: ${JSON.stringify(`cat > docs/y.md <<'EOF'\n${example}\nEOF`)}});` }),
    // A script that writes a document and applies a real patch: only the real one counts.
    item(5, { type: "custom_tool_call", call_id: "d5", name: "exec", input: `await tools.exec_command({cmd: ${JSON.stringify(`cat > docs/z.md <<'EOF'\n${example}\nEOF`)}});\nconst p = ${JSON.stringify(real)};\nawait tools.apply_patch(p);` }),
    // Still edits: apply_patch's heredoc after a cd, and a quoted argument.
    item(6, { type: "function_call", call_id: "d6", name: "exec_command", arguments: JSON.stringify({ cmd: `cd ${ROOT} && apply_patch <<"PATCH"\n${envelope("*** Add File: heredoc.ts", "+1")}\nPATCH` }) }),
    item(7, { type: "local_shell_call", call_id: "d7", status: "completed", action: { type: "exec", command: ["bash", "-lc", `apply_patch '${envelope("*** Add File: quoted.ts", "+1")}'`] } }),
  ].join("\n");

  test("a heredoc or printf into a file, or a script's command, is a command; apply_patch's input is an edit", () => {
    const session = parseCodexTranscript(rollout, ROOT);
    const recap = buildRecap(session, [ROOT]);
    expect(recap.edited.map((f) => f.path).sort()).toEqual(["heredoc.ts", "quoted.ts", "real.ts"]);
    expect(session.touches.some((t) => t.paths.some((p) => p.includes("NOT-A-REAL-EDIT")))).toBe(false);
    // The document writes stay commands (printed with the patch folded away).
    const commands = session.touches.filter((t) => t.kind === "run").map((t) => t.command);
    expect(commands).toContain("cat > docs/howto.md <<'EOF'\n<patch>\nEOF");
    expect(commands.filter((c) => c?.startsWith("cat > docs/"))).toHaveLength(3);
  });

  test("isApplyPatchInput: heredoc (escaped or not) or quote right after apply_patch", () => {
    const at = (text: string) => isApplyPatchInput(text, text.indexOf("*** Begin Patch"));
    expect(at("apply_patch <<'EOF'\n*** Begin Patch")).toBe(true);
    expect(at("apply_patch <<EOF\r\n*** Begin Patch")).toBe(true);
    expect(at("apply_patch <<'EOF'\\n*** Begin Patch")).toBe(true);
    expect(at('apply_patch "*** Begin Patch')).toBe(true);
    expect(at("cat > a.md <<'EOF'\n*** Begin Patch")).toBe(false);
    expect(at("echo apply_patch done\n*** Begin Patch")).toBe(false);
    expect(at("*** Begin Patch")).toBe(false);
  });
});
