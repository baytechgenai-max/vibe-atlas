/**
 * Hand-written oh-my-pi (`omp`) sessions for the tests and `infra/scripts/recap-check.mjs`, in the shapes
 * oh-my-pi's source writes (github.com/can1357/oh-my-pi, tag v19.8.8, commit 70577af): a JSONL file under
 * `<agent dir>/sessions/<encoded folder>/<time>_<session id>.jsonl` (also checked against its real fixtures
 * packages/coding-agent/test/fixtures/*.jsonl): since v3 a fixed-width 256-byte `title` slot line first, then
 * the `session` header, then `{ type: "message", id, parentId, timestamp, message }` entries. Assistant
 * `toolCall` blocks carry `arguments`; `toolResult` messages carry `content` blocks, `isError`, `details`
 * (the line-numbered diff or `exitCode` / `timedOut` / `backgroundJobs`). Sub-agents write their own transcript
 * at `<parent stem>/<agent id>.jsonl`. Nothing was installed or run. Plain JavaScript.
 */
import fs from "node:fs";
import path from "node:path";

export const MAIN_ID = "019c625b-b900-7000-8000-000000000001";
export const OLD_ID = "0e1d2c3b-0000-4000-8000-000000000002";
export const SUB_ID = "019c625b-b900-7000-8000-0000000000a1";

/** 2026-12-20 10:mm:ss UTC as ISO and as ms (message timestamps). */
export const ts = (m, s = 0) => Date.UTC(2026, 11, 20, 10, m, s);
export const iso = (m, s = 0) => new Date(ts(m, s)).toISOString();

/** oh-my-pi's sessions folder name for a folder outside home and tmp: `--<absolute>--` turned into dashes. */
export const folderName = (dir) => `--${dir.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;

/** The fixed-width 256-byte title slot line (title-slot.ts `serializeTitleSlot`), with its trailing newline. */
export function titleSlot(title, source, updatedAt = iso(0)) {
  const slot = (pad) => JSON.stringify({ type: "title", v: 1, title, ...(source ? { source } : {}), updatedAt, pad }) + "\n";
  const base = Buffer.byteLength(slot(""), "utf8");
  const pad = 256 - base;
  if (pad < 0) throw new Error("title too long for the slot");
  return slot(" ".repeat(pad));
}

/** The 256-byte title slot as tests see it: exactly 256 bytes, one line. */
export const SLOT_BYTES = 256;

/** A tool result message. */
export const result = (toolCallId, toolName, text, opts = {}) => ({
  role: "toolResult",
  toolCallId,
  toolName,
  content: [{ type: "text", text }],
  ...(opts.details ? { details: opts.details } : {}),
  isError: opts.isError === true,
  timestamp: opts.at ?? ts(0),
});

/** oh-my-pi's line-numbered diff (`details.diff`): changed rows lead with "-"/"+" and a line number. */
export function lineDiff(rows) {
  return rows.map((r) => `${r[0]}  ${r[1]} ${r[2]}`).join("\n");
}

/** One entry on the session's linear chain. */
function chain(startIso) {
  let n = 0;
  let parent = null;
  return {
    message(role, content, atMs) {
      const id = `e${String(++n).padStart(4, "0")}`;
      // A toolResult helper already has the message shape ({ role, toolCallId, toolName, content, isError, details }).
      const message = role === "toolResult" && content && typeof content === "object" && content.role === "toolResult" ? { ...content, timestamp: atMs } : { role, content, timestamp: atMs };
      const entry = { type: "message", id, parentId: parent, timestamp: new Date(atMs).toISOString(), message };
      parent = id;
      return entry;
    },
    raw(entry) {
      parent = entry.id ?? parent;
      return entry;
    },
  };
}

/** The main session: reads, searches, edits (diff, legacy args, write, a failure), shell runs, a sub-agent. */
export function mainStory(root) {
  const j = (...p) => path.join(root, ...p);
  const sum = j("src", "sum.ts");
  const c = chain();
  const at = (m, s = 0) => ts(m, s);
  const callEntry = (name, id, args, m, s = 0) =>
    c.message(
      "assistant",
      [
        { type: "text", text: "Working." },
        { type: "toolCall", id, name, arguments: args },
      ],
      at(m, s),
    );
  const out = [];
  out.push(c.message("user", [{ type: "text", text: "Fix the rounding in sum() and run the tests" }], at(0)));
  out.push(callEntry("read", "call_r1", { path: "src/sum.ts" }, 0, 5));
  out.push(c.message("toolResult", result("call_r1", "read", "     1\texport const sum = (a, b) => a + b;\n", { at: at(0, 6) }), at(0, 6)));
  out.push(callEntry("grep", "call_sr1", { pattern: "sum", path: "src" }, 0, 10));
  out.push(c.message("toolResult", result("call_sr1", "grep", "src/sum.ts:1:export const sum", { at: at(0, 11) }), at(0, 11)));
  out.push(callEntry("glob", "call_g1", { pattern: "**/*.ts" }, 0, 12));
  out.push(c.message("toolResult", result("call_g1", "glob", "src/sum.ts\ntests/sum.test.ts", { at: at(0, 13) }), at(0, 13)));
  // replace mode (v19.8.8): old_string / new_string; counts from the result's line-numbered diff: +2 -1.
  out.push(callEntry("edit", "call_e1", { path: sum, old_string: "export const sum = (a, b) => a + b;", new_string: "export const sum = (a, b) =>\n  Math.round((a + b) * 100) / 100;" }, 1));
  out.push(
    c.message(
      "toolResult",
      result("call_e1", "edit", `Successfully replaced text in ${sum}. Changed 34 characters to 64 characters.`, {
        at: at(1, 2),
        details: { diff: lineDiff([[" ", 1, "// sum"], ["-", 1, "export const sum = (a, b) => a + b;"], ["+", 1, "export const sum = (a, b) =>"], ["+", 2, "  Math.round((a + b) * 100) / 100;"], [" ", 3, "export default sum;"]]), path: sum },
      }),
      at(1, 2),
    ),
  );
  out.push(callEntry("bash", "call_s1", { command: "npm test", timeout: 60 }, 2));
  out.push(
    c.message(
      "toolResult",
      result("call_s1", "bash", "FAIL tests/sum.test.ts\n  x adds floats\n\nTests:  1 failed, 4 passed, 5 total\n\n[exit code 1]", {
        at: at(2, 30),
        isError: true,
        details: { exitCode: 1 },
      }),
      at(2, 30),
    ),
  );
  // write: lines added from the content (a trailing newline makes no extra line).
  out.push(callEntry("write", "call_w1", { path: "docs/sum.md", content: "# sum\n\nRounds to cents.\n" }, 3));
  out.push(c.message("toolResult", result("call_w1", "write", `Successfully wrote 24 bytes to docs/sum.md`, { at: at(3, 1) }), at(3, 1)));
  // A skipped test added: signals from the diff.
  const testFile = j("tests", "sum.test.ts");
  out.push(callEntry("edit", "call_e2", { path: testFile, old_string: 'it("adds floats", () => {', new_string: 'it.skip("adds floats", () => {' }, 4));
  out.push(
    c.message(
      "toolResult",
      result("call_e2", "edit", `Successfully replaced text in ${testFile}.`, {
        at: at(4, 1),
        details: { diff: lineDiff([[" ", 2, "describe(\"sum\", () => {"], ["-", 2, "  it(\"adds floats\", () => {"], ["+", 2, "  it.skip(\"adds floats\", () => {"]]), path: testFile },
      }),
      at(4, 1),
    ),
  );
  // A failed edit: the old text did not match.
  out.push(callEntry("edit", "call_e3", { path: "src/missing.ts", old_string: "a", new_string: "b" }, 4, 30));
  out.push(c.message("toolResult", result("call_e3", "edit", `Could not find the exact text in ${j("src", "missing.ts")}.`, { at: at(4, 31), isError: true }), at(4, 31)));
  // The sub-agent: its own transcript is read with the parent (fixture below), the call itself counts once.
  out.push(callEntry("task", "call_a1", { description: "Look at the other helpers", prompt: "Look at the other helpers", subagent_type: "explore" }, 5, 25));
  out.push(c.message("toolResult", result("call_a1", "task", "The other helpers look fine.", { at: at(5, 42) }), at(5, 42)));
  out.push(callEntry("bash", "call_s2", { command: "npm test", timeout: 60 }, 6));
  out.push(c.message("toolResult", result("call_s2", "bash", "PASS tests/sum.test.ts\n\nTests:  1 skipped, 4 passed, 5 total\n", { at: at(6, 20) }), at(6, 20)));
  // Legacy replace args (oldText / newText, as older sessions and pi store them): lines by text diff: +4 -1.
  out.push(callEntry("edit", "call_e4", { path: j(".github", "workflows", "ci.yml"), oldText: "on: [push]", newText: "on: push\njobs:\n  test:\n    runs-on: ubuntu-latest" }, 7));
  out.push(c.message("toolResult", result("call_e4", "edit", "Successfully replaced text in .github/workflows/ci.yml.", { at: at(7, 1) }), at(7, 1)));
  out.push(callEntry("bash", "call_s3", { command: "git push --force origin fix", timeout: 60 }, 9));
  out.push(c.message("toolResult", result("call_s3", "bash", "", { at: at(9, 4) }), at(9, 4)));
  // A background service: details.backgroundJobs names it.
  out.push(callEntry("bash", "call_s4", { command: "npm run dev", timeout: 60 }, 10));
  out.push(c.message("toolResult", result("call_s4", "bash", "Started dev server.", { at: at(10, 1), details: { backgroundJobs: [{ id: "b1234567" }] } }), at(10, 1)));
  // A timeout: isError with details.timedOut and the notice.
  out.push(callEntry("bash", "call_s6", { command: "sleep 999", timeout: 30 }, 12));
  out.push(c.message("toolResult", result("call_s6", "bash", "[timed out after 30s]\n", { at: at(12, 30), isError: true, details: { timedOut: true } }), at(12, 30)));
  // The session ended while this ran: no result.
  out.push(callEntry("bash", "call_s7", { command: "npm run lint", timeout: 60 }, 15));
  return out;
}

/** The sub-agent's own transcript (two calls). */
export function subStory(root) {
  const c = chain();
  const at = (m, s = 0) => ts(m, s);
  const out = [];
  out.push(c.message("user", [{ type: "text", text: "Look at the other helpers" }], at(5, 30)));
  out.push(c.message("assistant", [{ type: "toolCall", id: "sub_r1", name: "read", arguments: { path: path.join(root, "src", "other.ts") } }], at(5, 31)));
  out.push(c.message("toolResult", result("sub_r1", "read", "     1\texport const other = 1;\n", { at: at(5, 32) }), at(5, 32)));
  out.push(c.message("assistant", [{ type: "toolCall", id: "sub_s1", name: "bash", arguments: { command: "npm test -- other", timeout: 60 } }], at(5, 33)));
  out.push(c.message("toolResult", result("sub_s1", "bash", "Tests:  2 passed, 2 total\n", { at: at(5, 40) }), at(5, 40)));
  return out;
}

/** An older session (no title slot, an edit by its arguments only, one command). */
export function oldStory(root) {
  const c = chain();
  const out = [];
  out.push(c.message("user", [{ type: "text", text: "Tidy the guide" }], ts(0) - 86_400_000));
  out.push(c.message("assistant", [{ type: "toolCall", id: "old_e1", name: "edit", arguments: { path: path.join(root, "docs", "guide.md"), oldText: "old line", newText: "new line one\nnew line two\nnew line three" } }], ts(0) - 86_400_000 + 1000));
  out.push(c.message("toolResult", result("old_e1", "edit", "Successfully replaced text.", { at: ts(0) - 86_400_000 + 2000 }), ts(0) - 86_400_000 + 2000));
  out.push(c.message("assistant", [{ type: "toolCall", id: "old_b1", name: "bash", arguments: { command: "npm run build" } }], ts(0) - 86_400_000 + 3000));
  out.push(c.message("toolResult", result("old_b1", "bash", "", { at: ts(0) - 86_400_000 + 4000 }), ts(0) - 86_400_000 + 4000));
  return out;
}

/**
 * Writes an oh-my-pi session under `<agentDir>/sessions/<bucket>/<time>_<id>.jsonl` and returns the file path.
 * `options.title` / `options.titleSource` add the fixed-width title slot (v3); `options.subagents` maps a
 * sub-agent id to its entries (`<stem>/<agent id>.jsonl`); `options.header` merges extra header fields.
 */
export function writeOmpSession(agentDir, root, id, entries, options = {}) {
  const dir = path.join(agentDir, "sessions", options.bucket ?? folderName(root));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${options.stamp ?? "2026-12-20T10-00-00-000Z"}_${id}.jsonl`);
  const header = { type: "session", version: 3, id, timestamp: iso(0), cwd: root, ...(options.header ?? {}) };
  if (options.title !== undefined) {
    header.title = options.title;
    if (options.titleSource) header.titleSource = options.titleSource;
  }
  const lines = [];
  if (options.titleSlot !== false && options.title !== undefined) lines.push(titleSlot(options.title, options.titleSource).replace(/\n$/, ""));
  lines.push(JSON.stringify(header));
  for (const e of entries) lines.push(JSON.stringify(e));
  fs.writeFileSync(file, lines.join("\n") + "\n");
  const artifacts = file.slice(0, -".jsonl".length);
  for (const [agentId, subEntries] of Object.entries(options.subagents ?? {})) {
    fs.mkdirSync(artifacts, { recursive: true });
    const subHeader = { type: "session", version: 3, id: agentId, timestamp: iso(5, 30), cwd: root, parentSession: file, forkTrigger: "task" };
    fs.writeFileSync(path.join(artifacts, `${agentId}.jsonl`), [JSON.stringify(subHeader), ...subEntries.map((e) => JSON.stringify(e))].join("\n") + "\n");
  }
  return file;
}
