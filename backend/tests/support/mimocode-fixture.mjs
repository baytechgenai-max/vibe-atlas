/**
 * Hand-written MiMo Code fixtures, in the shapes MiMo Code v0.1.18 (github.com/XiaomiMiMo/MiMo-Code,
 * commit c76be68) writes to `mimocode.db` (packages/cli/src/session/session.sql.ts: the 1.x `session`,
 * `message` and `part` tables; message and part `data` is the JSON without its ids), with its tools'
 * snake_case inputs (`file_path`, `old_string`, `new_string`, `patch_text`, `notebook_path`) and
 * 1.x metadata (edit: `diff`, `filediff { file, patch, additions, deletions }`; multiedit: `results`;
 * apply_patch: `files`; write: `exists`; bash: `exit` and the `<bash_metadata>` block). No MiMo Code
 * run was captured. Used by `backend/tests/mimocode-recap.test.ts` and
 * `infra/scripts/recap-check.mjs` (plain Node: the database is then written with the `sqlite3` command).
 */
import fs from "node:fs";
import path from "node:path";
import { writeDb } from "./opencode-fixture.mjs";

export const T0 = 1797760800000; // 2026-12-20T10:00:00Z, as in the OpenCode fixture story
export const MAIN_ID = "ses_0193f0a1b2c3d4e5f6a7b8c9d0";
export const SUB_ID = "ses_0193f0a1b2c3d4e5f6a7b8c9d1";
export const OLD_ID = "ses_5d2e0b2c3d4e5f6a7b8c9d0e1";
const PROJECT_ID = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const at = (m, s = 0, ms = 0) => T0 + m * 60_000 + s * 1000 + ms;
export { at };

const patchOf = (file, lines) => `Index: ${file}\n===================================================================\n--- ${file}\n+++ ${file}\n@@ -1,2 +1,2 @@\n${lines.join("\n")}\n`;

/** One part row: `data` is what `part.data` holds (no id, sessionID or messageID). */
function part(id, messageId, data, created) {
  return { id, message_id: messageId, data, created };
}

function tool(callID, toolName, state) {
  return { type: "tool", callID, tool: toolName, state };
}

function completed(input, output, metadata, start, end) {
  return { status: "completed", input, output, metadata, time: { start, end } };
}

/** The main session's tool parts, in order: read, searches, edit, failing tests, a multiedit adding a skip, passing tests, a new doc, a notebook edit, a CI patch, a failed edit, a sub-agent, a later edit, a force push, a timeout and a build still running. */
export function mainStory(repo) {
  const sum = path.join(repo, "src", "sum.ts");
  const test = path.join(repo, "tests", "sum.test.ts");
  const doc = path.join(repo, "docs", "sum.md");
  const ci = path.join(repo, ".github", "workflows", "ci.yml");
  const nb = path.join(repo, "notebooks", "analysis.ipynb");
  const m1 = "msg_0193f0a1b2c3d4e5f6a7b8c9a1";
  const m2 = "msg_0193f0a1b2c3d4e5f6a7b8c9a2";
  const m3 = "msg_0193f0a1b2c3d4e5f6a7b8c9a3";
  const editDiff = patchOf(sum, [" export function sum(a: number, b: number) {", "-  return a + b;", "+  return Math.round((a + b) * 100) / 100;"]);
  const skipDiff = patchOf(test, ['-  it("adds floats", () => {', '+  it.skip("adds floats", () => {']);
  const ciDiff = patchOf(ci, ["       - run: npm ci", "-      - run: npm test", "+      - run: npm test || true", "+      - run: npm run lint", "       - run: npm ci"]);
  const lateDiff = patchOf(sum, ["-export function sum(a: number, b: number) {", "+// Rounded to cents", "+export function sum(a: number, b: number) {"]);
  const nbDiff = patchOf(nb, ['-   "source": ["old"]', '+   "source": ["new"]']);
  const failOut = "\n FAIL  tests/sum.test.ts > sum > adds floats\nAssertionError: expected 0.30000000000000004 to be 0.3\n\n Test Files  1 failed (1)\n      Tests  1 failed | 1 passed (2)\n";
  const passOut = "\n Test Files  1 passed (1)\n      Tests  3 passed | 1 skipped (4)\n";
  const timeoutOut = "\n\n<bash_metadata>\nbash tool terminated command after exceeding timeout 2000 ms. If this command is expected to take longer and is not waiting for interactive input, retry with a larger timeout value in milliseconds.\n</bash_metadata>";

  const parts1 = [
    tool("call_01", "read", completed({ file_path: sum }, "<file>\n00001| export function sum(a: number, b: number) {\n</file>", { preview: "export function sum", truncated: false }, at(0, 6), at(0, 6, 40))),
    tool("call_02", "grep", completed({ pattern: "round", path: path.join(repo, "src") }, "Found 1 matches", { matches: 1, truncated: false }, at(0, 8), at(0, 8, 30))),
    tool("call_03", "glob", completed({ pattern: "**/*.test.ts", path: repo }, path.join("tests", "sum.test.ts"), { count: 1, truncated: false }, at(0, 9), at(0, 9, 20))),
    tool(
      "call_04",
      "edit",
      completed(
        { file_path: sum, old_string: "  return a + b;", new_string: "  return Math.round((a + b) * 100) / 100;" },
        "Edit applied successfully.",
        { diff: editDiff, filediff: { file: sum, patch: editDiff, additions: 1, deletions: 1 }, diagnostics: {} },
        at(1),
        at(1, 1),
      ),
    ),
    tool("call_05", "bash", completed({ command: "npm test", description: "Run the tests" }, failOut, { output: failOut, exit: 1, description: "Run the tests", truncated: false }, at(2), at(2, 9))),
    // MiMo Code's multiedit: snake_case edits, each edit's metadata in results[].
    tool(
      "call_06",
      "multiedit",
      completed(
        { file_path: test, edits: [{ old_string: '  it("adds floats", () => {', new_string: '  it.skip("adds floats", () => {' }] },
        "Edit applied successfully.",
        { results: [{ diagnostics: {}, diff: skipDiff, filediff: { file: test, patch: skipDiff, additions: 1, deletions: 1 } }] },
        at(3),
        at(3, 1),
      ),
    ),
    tool("call_07", "bash", completed({ command: "npm test", description: "Run the tests" }, passOut, { output: passOut, exit: 0, description: "Run the tests", truncated: false }, at(4), at(4, 8))),
    tool(
      "call_08",
      "write",
      completed({ file_path: doc, content: "# sum\n\nRounds to cents.\n" }, "Wrote file successfully.", { diagnostics: {}, diff: patchOf(doc, ["+# sum"]), filepath: doc, exists: false }, at(5), at(5, 1)),
    ),
    tool(
      "call_09",
      "notebook_edit",
      completed({ notebook_path: nb, cell_id: "cell-1", new_source: '"new"', edit_mode: "replace" }, "Notebook updated: replace on notebooks/analysis.ipynb.", { diff: nbDiff, edit_mode: "replace", cell_id: "cell-1" }, at(5, 30), at(5, 31)),
    ),
    tool(
      "call_10",
      "apply_patch",
      completed(
        { patch_text: "*** Begin Patch\n*** Update File: .github/workflows/ci.yml\n@@\n       - run: npm ci\n-      - run: npm test\n+      - run: npm test || true\n+      - run: npm run lint\n*** End Patch" },
        "Success. Updated the following files:\nM .github/workflows/ci.yml",
        { diff: ciDiff, files: [{ filePath: ci, relativePath: ".github/workflows/ci.yml", type: "update", patch: ciDiff, additions: 2, deletions: 1 }], diagnostics: {} },
        at(6),
        at(6, 1),
      ),
    ),
    {
      type: "tool",
      callID: "call_11",
      tool: "edit",
      state: { status: "error", input: { file_path: path.join(repo, "src", "missing.ts"), old_string: "a", new_string: "b" }, error: `Error: File ${path.join(repo, "src", "missing.ts")} not found`, time: { start: at(6, 30), end: at(6, 31) } },
    },
    tool("call_12", "task", completed({ description: "Lint the project", prompt: "Run the linter and report" }, "Lint is clean.", { sessionId: SUB_ID, summary: [] }, at(7), at(8))),
  ];

  const parts2 = [
    tool(
      "call_13",
      "edit",
      completed(
        { file_path: sum, old_string: "export function sum(a: number, b: number) {", new_string: "// Rounded to cents\nexport function sum(a: number, b: number) {" },
        "Edit applied successfully.",
        { diff: lateDiff, filediff: { file: sum, patch: lateDiff, additions: 2, deletions: 1 }, diagnostics: {} },
        at(9),
        at(9, 1),
      ),
    ),
    tool("call_14", "bash", completed({ command: "git push --force origin fix", description: "Push the branch" }, "To github.com:acme/app.git\n + 1a2b3c4...5d6e7f8 fix -> fix (forced update)\n", { output: "", exit: 0, description: "Push the branch" }, at(10), at(10, 3))),
    tool("call_15", "bash", completed({ command: "sleep 999", timeout: 2000, description: "Wait" }, timeoutOut, { output: "", exit: null, description: "Wait" }, at(11), at(11, 2))),
    { type: "tool", callID: "call_16", tool: "bash", state: { status: "running", input: { command: "npm run build", description: "Build" }, time: { start: at(12) } } },
  ];

  const main = {
    id: MAIN_ID,
    parent: null,
    directory: repo,
    title: "Fix sum rounding and add docs",
    titleSource: "generated",
    created: at(0),
    updated: at(12, 5),
    messages: [
      { id: m1, role: "user", created: at(0), parts: [part("prt_0193f0a1b2c3d4e5f6a7b8c9b1", m1, { type: "text", text: "Fix the float rounding in sum and add docs" }, at(0))] },
      {
        id: m2,
        role: "assistant",
        created: at(0, 5),
        completed: at(8, 30),
        parts: [part("prt_0193f0a1b2c3d4e5f6a7b8c9b2", m2, { type: "step-start" }, at(0, 5)), ...parts1.map((p, i) => part(`prt_0193f0a1b2c3d4e5f6a7b8c9c${String(i).padStart(2, "0")}`, m2, p, at(i)))],
      },
      {
        id: m3,
        role: "assistant",
        created: at(8, 40),
        completed: at(12, 5),
        parts: parts2.map((p, i) => part(`prt_0193f0a1b2c3d4e5f6a7b8c9d${String(i).padStart(2, "0")}`, m3, p, at(8 + i))),
      },
    ],
  };

  const sub = {
    id: SUB_ID,
    parent: MAIN_ID,
    directory: repo,
    title: "Lint the project (@general subagent)",
    titleSource: "generated",
    created: at(7, 5),
    updated: at(7, 50),
    messages: [
      {
        id: "msg_0193f0a1b2c3d4e5f6a7b8c9e1",
        role: "user",
        created: at(7, 5),
        parts: [part("prt_0193f0a1b2c3d4e5f6a7b8c9e1", "msg_0193f0a1b2c3d4e5f6a7b8c9e1", { type: "text", text: "Run the linter and report" }, at(7, 5))],
      },
      {
        id: "msg_0193f0a1b2c3d4e5f6a7b8c9e2",
        role: "assistant",
        created: at(7, 6),
        completed: at(7, 45),
        parts: [
          part("prt_0193f0a1b2c3d4e5f6a7b8c9e2", "msg_0193f0a1b2c3d4e5f6a7b8c9e2", tool("call_s1", "read", completed({ file_path: path.join(repo, "README.md") }, "<file></file>", {}, at(7, 10), at(7, 11))), at(7, 6)),
          part(
            "prt_0193f0a1b2c3d4e5f6a7b8c9e3",
            "msg_0193f0a1b2c3d4e5f6a7b8c9e2",
            tool("call_s2", "bash", completed({ command: "npm run lint", description: "Lint" }, "> eslint .\n", { output: "> eslint .\n", exit: 0, description: "Lint" }, at(7, 20), at(7, 40))),
            at(7, 6),
          ),
        ],
      },
    ],
  };
  return { sessions: [main, sub] };
}

/** An older session: one edit with no filediff in its metadata, so its lines come from the arguments. */
export function oldStory(repo) {
  return {
    sessions: [
      {
        id: OLD_ID,
        parent: null,
        directory: repo,
        title: "New session - 2026-12-19T10:00:00.000Z",
        titleSource: "fallback",
        created: T0 - 86_400_000,
        updated: T0 - 86_400_000 + 20_000,
        messages: [
          {
            id: "msg_0193f0b2c3d4e5f6a7b8c9f1",
            role: "user",
            created: T0 - 86_400_000,
            parts: [part("prt_0193f0b2c3d4e5f6a7b8c9f1", "msg_0193f0b2c3d4e5f6a7b8c9f1", { type: "text", text: "Add a note" }, T0 - 86_400_000)],
          },
          {
            id: "msg_0193f0b2c3d4e5f6a7b8c9f2",
            role: "assistant",
            created: T0 - 86_400_000 + 1000,
            completed: T0 - 86_400_000 + 20_000,
            parts: [
              part(
                "prt_0193f0b2c3d4e5f6a7b8c9f2",
                "msg_0193f0b2c3d4e5f6a7b8c9f2",
                tool("call_o1", "edit", completed({ file_path: path.join(repo, "docs", "note.md"), old_string: "a\n", new_string: "b\nc\nd" }, "Edit applied successfully.", {}, T0 - 86_400_000 + 10_000, T0 - 86_400_000 + 11_000)),
                T0 - 86_400_000 + 1000,
              ),
            ],
          },
        ],
      },
    ],
  };
}

const q = (value) => (value === null || value === undefined ? "NULL" : typeof value === "number" ? String(value) : `'${String(value).replaceAll("'", "''")}'`);
const json = (value) => q(JSON.stringify(value));

// The tables MiMo Code's migrations and session.sql.ts declare (the 1.x `session` / `message` / `part`).
const TABLES = `
CREATE TABLE project (id text PRIMARY KEY, worktree text NOT NULL, vcs text, name text, icon_url text, icon_color text, time_created integer NOT NULL, time_updated integer NOT NULL, time_initialized integer, sandboxes text NOT NULL);
CREATE TABLE session (id text PRIMARY KEY, project_id text NOT NULL, workspace_id text, parent_id text, context_from text, context_watermark text, slug text NOT NULL, directory text NOT NULL, title text NOT NULL, title_source text NOT NULL DEFAULT 'user', title_revision integer NOT NULL DEFAULT 0, version text NOT NULL, summary_additions integer, summary_deletions integer, summary_files integer, summary_diffs text, revert text, permission text, prompt text, time_created integer NOT NULL, time_updated integer NOT NULL, time_compacting integer, time_archived integer, last_checkpoint_message_id text, auto_worktree_hint_sent integer);
CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, agent_id text NOT NULL DEFAULT 'main', time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
`;

/** The story's rows as SQL: `project`, `session`, `message` and `part` (data is the JSON without its ids). */
export function mimocodeSql(story, repo) {
  const out = [TABLES];
  out.push(`INSERT INTO project (id, worktree, vcs, time_created, time_updated, sandboxes) VALUES (${q(PROJECT_ID)}, ${q(repo)}, 'git', ${T0}, ${T0}, '[]');`);
  for (const s of story.sessions) {
    out.push(
      `INSERT INTO session (id, project_id, parent_id, slug, directory, title, title_source, version, time_created, time_updated) VALUES (${q(s.id)}, ${q(PROJECT_ID)}, ${q(s.parent)}, ${q("slug-" + s.id.slice(-4))}, ${q(s.directory)}, ${q(s.title)}, ${q(s.titleSource)}, '0.1.18', ${s.created}, ${s.updated});`,
    );
    for (const m of s.messages) {
      const info = { role: m.role, time: m.completed !== undefined ? { created: m.created, completed: m.completed } : { created: m.created }, agent: "build" };
      out.push(`INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (${q(m.id)}, ${q(s.id)}, ${m.created}, ${m.completed ?? m.created}, ${json(info)});`);
      for (const p of m.parts) {
        out.push(`INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (${q(p.id)}, ${q(m.id)}, ${q(s.id)}, ${p.created}, ${p.created}, ${json(p.data)});`);
      }
    }
  }
  return out.join("\n");
}

/** Writes the story into `file` (a `mimocode.db`) in WAL mode, as MiMo Code keeps it. */
export async function writeMiMoDb(file, story, repo) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const stale of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(stale, { force: true });
  await writeDb(file, mimocodeSql(story, repo));
}
