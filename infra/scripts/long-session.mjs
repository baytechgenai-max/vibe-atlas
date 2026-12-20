#!/usr/bin/env node
/**
 * A long synthetic Claude Code transcript for timing `recap` (round 7): `calls` tool calls over
 * `hours`, ending `endAgo` hours ago (plus a minute). Half Reads (3.7 KB results, like a real
 * Read), a fifth Edits, Greps, and shell commands (a test run every 20 calls, one in 4 failing),
 * on a working set of ~800 of the repository's files plus some spread over the tree.
 *
 *   node infra/scripts/long-session.mjs <repo> <out.jsonl> [calls=20000] [hours=6] [endAgo=0]
 *   node backend/dist/index.js recap <repo> --session <out.jsonl>
 *
 * Only writes `out.jsonl`. With endAgo 0 on a fresh shallow clone, the clone is often inside the
 * window: before round 7b its one commit was then listed as the session's (every file of the tree,
 * "changed by commands"); now HEAD's reflog says it arrived by `clone` and it is only counted.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [repoArg, out, callsArg, hoursArg] = process.argv.slice(2, 6);
const repo = path.resolve(repoArg);
const calls = Number(callsArg ?? 20000);
const hours = Number(hoursArg ?? 6);
const files = execFileSync("git", ["ls-files"], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 }).split("\n").filter(Boolean);
const end = Date.now() - Number(process.argv[6] ?? 0) * 3600_000 - 60_000;
const start = end - hours * 3600_000;
const id = "0f0f0f0f-1111-4222-8333-444455556666";
const ws = fs.createWriteStream(out);
const at = (i) => new Date(start + Math.round((i / calls) * (end - start))).toISOString();
const entry = (type, i, message, extra = {}) =>
  ws.write(JSON.stringify({ type, timestamp: at(i), sessionId: id, cwd: repo, message, ...extra }) + "\n");
const body = "x".repeat(60) + "\n";
const content = body.repeat(60); // ~3.7 KB per read result, like a real Read
entry("user", 0, { role: "user", content: "Refactor the logging across the tree and keep the tests green." });
let edits = 0;
for (let i = 1; i <= calls; i++) {
  const useId = `toolu_${i}`;
  // A working set of ~800 files, edited and read over and over, plus some spread.
  const f = path.join(repo, files[(i * 7919) % (i % 5 === 0 ? files.length : 800)]);
  const kind = i % 10;
  if (kind < 5) {
    entry("assistant", i, { role: "assistant", content: [{ type: "tool_use", id: useId, name: "Read", input: { file_path: f } }] });
    entry("user", i, { role: "user", content: [{ type: "tool_result", tool_use_id: useId, content }] }, { toolUseResult: { type: "text", file: { filePath: f, content } } });
  } else if (kind < 7) {
    edits++;
    const lines = ["-  old();", "+  log.debug('x');", "+  next();"];
    entry("assistant", i, { role: "assistant", content: [{ type: "tool_use", id: useId, name: "Edit", input: { file_path: f, old_string: "old();", new_string: "log.debug('x');\n  next();" } }] });
    entry("user", i, { role: "user", content: [{ type: "tool_result", tool_use_id: useId, content: `The file ${f} has been updated.` }] },
      { toolUseResult: { type: "update", filePath: f, structuredPatch: [{ oldStart: 10, oldLines: 1, newStart: 10, newLines: 2, lines }] } });
  } else if (kind < 8) {
    entry("assistant", i, { role: "assistant", content: [{ type: "tool_use", id: useId, name: "Grep", input: { pattern: "printk", path: path.dirname(f) } }] });
    entry("user", i, { role: "user", content: [{ type: "tool_result", tool_use_id: useId, content: `Found 3 files\n${f}` }] }, { toolUseResult: { mode: "files_with_matches", filenames: [f], numFiles: 1 } });
  } else {
    const failed = i % 40 === 8;
    const command = i % 20 === 8 ? "npm test" : `grep -rn log ${path.relative(repo, path.dirname(f))} | head`;
    const output = command === "npm test" ? (failed ? "Tests: 2 failed, 120 passed" : "Tests: 122 passed") : content.slice(0, 800);
    entry("assistant", i, { role: "assistant", content: [{ type: "tool_use", id: useId, name: "Bash", input: { command } }] });
    entry("user", i, { role: "user", content: [{ type: "tool_result", tool_use_id: useId, content: failed ? `Exit code 1\n${output}` : output, is_error: failed }] });
  }
  if (i % 50 === 0) entry("assistant", i, { role: "assistant", content: [{ type: "text", text: "Continuing with the next folder. ".repeat(20) }] });
}
ws.end(() => console.log(JSON.stringify({ out, calls, edits, bytes: fs.statSync(out).size })));
