/**
 * The web demo's scripted session as an agent transcript, so the demo can show the real recap.
 *
 * Steps of `session.json` that carry a `call` are the agent's tool calls (Read, Grep, Edit, Bash);
 * the others only change a highlight (a read file turning "done", a plan). {@link transcriptFromSession}
 * writes the calls as Claude Code writes its transcript (JSON lines: the person's message, then
 * one `tool_use` per call and its `tool_result`), and `build-web-demo.mjs` feeds that text to the
 * recap code `vibe-atlas recap` runs (`backend/src/session-recap.ts`, `session-review.ts`,
 * `recap-export.ts`). Nothing in the recap is written by hand: it is what the tool says about
 * these steps.
 *
 * What a call holds: Read and Grep name their file or folder; an Edit says how many lines it adds
 * and removes (the transcript carries a patch of that many lines; the recap counts them and never
 * shows a line); a Bash call has its command, exit code and the closing lines of its output (the
 * test runner's summary, which the recap reads for pass or fail).
 *
 * No imports, no DOM: plain functions, also loaded by the tests.
 */

/** Tools a step's `call` may name. */
export const CALL_TOOLS = ["Read", "Grep", "Edit", "Bash"];

/** The person's message that starts the session (the recap never shows a prompt). */
const PROMPT = "Make the compaction threshold configurable.";

/** Problems with the steps' calls (empty when they are fine); the build refuses a demo with any. */
export function validateCalls(session) {
  const problems = [];
  for (const [i, step] of (session.steps ?? []).entries()) {
    const call = step.call;
    if (call === undefined) continue;
    if (!call || typeof call !== "object" || !CALL_TOOLS.includes(call.tool)) {
      problems.push(`step ${i}: call.tool must be one of ${CALL_TOOLS.join(", ")}`);
      continue;
    }
    if (call.tool === "Edit" && !(Number.isInteger(call.added) && call.added >= 0 && Number.isInteger(call.removed) && call.removed >= 0 && call.added + call.removed > 0)) {
      problems.push(`step ${i}: an Edit call needs whole-number added and removed lines`);
    }
    if (call.tool === "Bash" && !(typeof call.command === "string" && call.command.trim() && Number.isInteger(call.exit))) {
      problems.push(`step ${i}: a Bash call needs a command and an exit code`);
    }
    if (call.tool === "Grep" && !(typeof call.pattern === "string" && call.pattern)) problems.push(`step ${i}: a Grep call needs a pattern`);
  }
  if (!session.steps?.some((step) => step.call)) problems.push("no step carries a tool call, so there is nothing to recap");
  return problems;
}

/**
 * The calls as a Claude Code transcript (JSONL).
 * @param session - `session.json`.
 * @param options.cwd - the folder the agent works in, as the transcript records it (a bare
 *   `/<repo>`, never a local path).
 * @param options.start - Unix ms of the session's start (the step times are added to it).
 * @param options.id - the session id.
 */
export function transcriptFromSession(session, options) {
  const { cwd, start, id } = options;
  const at = (ms) => new Date(start + ms).toISOString();
  const lines = [];
  const entry = (type, ms, message, extra = {}) =>
    lines.push(JSON.stringify({ type, timestamp: at(ms), sessionId: id, cwd, message, ...extra }));
  entry("user", 0, { role: "user", content: PROMPT });
  let n = 0;
  for (const step of session.steps) {
    const call = step.call;
    if (!call) continue;
    const useId = `toolu_demo_${String(++n).padStart(2, "0")}`;
    const file = `${cwd}/${step.path}`;
    const done = step.at + 400;
    if (call.tool === "Read") {
      entry("assistant", step.at, { role: "assistant", content: [{ type: "tool_use", id: useId, name: "Read", input: { file_path: file } }] });
      entry("user", done, { role: "user", content: [{ type: "tool_result", tool_use_id: useId, content: "(file contents)" }] }, { toolUseResult: { type: "text", file: { filePath: file } } });
    } else if (call.tool === "Grep") {
      const folder = call.in ? `${cwd}/${call.in}` : cwd;
      entry("assistant", step.at, { role: "assistant", content: [{ type: "tool_use", id: useId, name: "Grep", input: { pattern: call.pattern, path: folder } }] });
      entry("user", done, { role: "user", content: [{ type: "tool_result", tool_use_id: useId, content: `Found 1 file\n${file}` }] }, { toolUseResult: { mode: "files_with_matches", filenames: [file], numFiles: 1 } });
    } else if (call.tool === "Edit") {
      // The patch has as many added and removed lines as the step says; the recap counts them.
      const patch = [
        ...Array.from({ length: call.removed }, (_, i) => `-  // removed line ${i + 1}`),
        ...Array.from({ length: call.added }, (_, i) => `+  // added line ${i + 1}`),
      ];
      entry("assistant", step.at, { role: "assistant", content: [{ type: "tool_use", id: useId, name: "Edit", input: { file_path: file, old_string: "(old)", new_string: "(new)" } }] });
      entry(
        "user",
        done,
        { role: "user", content: [{ type: "tool_result", tool_use_id: useId, content: `The file ${file} has been updated.` }] },
        { toolUseResult: { type: "update", filePath: file, structuredPatch: [{ oldStart: 1, oldLines: call.removed, newStart: 1, newLines: call.added, lines: patch }] } },
      );
    } else if (call.tool === "Bash") {
      const output = call.output ?? "";
      const failed = call.exit !== 0;
      entry("assistant", step.at, { role: "assistant", content: [{ type: "tool_use", id: useId, name: "Bash", input: { command: call.command } }] });
      entry("user", done, {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: useId, content: failed ? `Exit code ${call.exit}\n${output}` : output, is_error: failed }],
      });
    }
  }
  return `${lines.join("\n")}\n`;
}
