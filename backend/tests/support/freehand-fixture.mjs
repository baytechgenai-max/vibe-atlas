/**
 * Hand-written FreeHand session fixtures (plain JavaScript, shared with `infra/scripts/recap-check.mjs`).
 *
 * Written from microsoft/FreeHand at commit e8dfbed (2026-12-21): session.py `create` (`session.json`: id, cwd,
 * project, created, interactive; `config.json`), runtime/agent.py `journal` / `tool_bash` / `save_transcript`
 * (`log/journal.jsonl` records, `log/outputs/tNNN_cK.txt` starting with "$ command" and ending with the result's
 * tail), runtime/providers.py (Responses items, Anthropic content blocks, Chat Completions messages).
 */
import fs from "node:fs";
import path from "node:path";

export const MAIN_ID = "20261221-100000-a1b2c3";
export const OLD_ID = "20261219-090000-d4e5f6";
export const CHAT_ID = "20261220-120000-0a1b2c";

/** 2026-12-21T10:00:00Z, Unix ms: the start of the main story. */
export const T0 = Date.UTC(2026, 11, 21, 10, 0, 0);

/** Unix seconds (what journal records keep in `ts`) for T0 + m minutes + s seconds. */
export function ts(m, s = 0) {
  return (T0 + m * 60_000 + s * 1000) / 1000;
}

/** `time.strftime("%Y-%m-%dT%H:%M:%S%z")` as session.py writes `created`: T0 + m minutes, at UTC. */
export function created(m = 0, s = 0) {
  const d = new Date(T0 + (m * 60 + s) * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+0000`;
}

const CONTEXT = (root) => `<context>\n<environment>\ncwd: ${root}\nos: Linux x86_64\nshell: bash (commands run in bash -lc)\ndate: 2026-12-21\n</environment>\n</context>\n\n`;

/** The result text FreeHand hands the model: the output (its trailing newlines trimmed), then the exit tail. */
export function tailText(output, exit, killed = false) {
  const head = output && output.trim() !== "" ? `${output.replace(/\n+$/, "")}\n` : "";
  return `${head}${killed ? "[killed after 120s timeout]" : `[exit ${exit}, 0.5s]`}`;
}

/**
 * The main story: bash calls with every kind of ending. Each step: { kind: "user"|"assistant"|"call", at: [m, s], ... }.
 * A call's `result`: { exit, output, killed } | { error } | absent (no result).
 */
export function mainStory(root) {
  return [
    { kind: "user", at: [0, 0], text: `${CONTEXT(root)}Fix the rounding in sum() and run the tests` },
    { kind: "assistant", at: [0, 1], text: "Let me look at the tests." },
    { kind: "call", at: [0, 2], tool: "bash", args: { command: "npm test" }, result: { exit: 1, output: "5 pass\n2 fail\n" } },
    { kind: "call", at: [0, 3], tool: "bash", args: { command: "cat src/sum.ts" }, result: { exit: 0, output: "export const sum = (a, b) => a + b;\n" } },
    { kind: "call", at: [0, 4], tool: "bash", args: { command: "npm test" }, result: { exit: 0, output: "7 pass\n0 fail\n" } },
    { kind: "call", at: [0, 5], tool: "bash", args: { command: "git push --force origin fix" }, result: { exit: 0, output: "" } },
    { kind: "call", at: [0, 6], tool: "bash", args: { command: "rm -rf build" }, result: { exit: 0, output: "" } },
    // bash with missing `command`: invalid arguments, nothing ran (no result record).
    { kind: "call", at: [0, 7], tool: "bash", args: { timeout_s: 5 } },
    { kind: "call", at: [0, 8], tool: "bash", args: { command: "sleep 999" }, result: { killed: true, exit: -9, output: "" } },
    { kind: "call", at: [0, 9], tool: "bash", args: { command: "npm run lint" }, result: { error: "bash: the tool call failed (OSError: [Errno 7] Argument list too long)" } },
    // A call that never got a result (the session ended while it ran).
    { kind: "call", at: [0, 10], tool: "bash", args: { command: "make" } },
  ];
}

/** An older session: no journal, Anthropic-format transcript only. */
export function oldStory(root) {
  return [
    { kind: "user", at: [0, 0], text: `${CONTEXT(root)}Add a changelog` },
    { kind: "assistant", at: [0, 1], text: "Sure." },
    { kind: "call", at: [0, 2], tool: "bash", args: { command: "npm test" }, result: { exit: 1, output: "3 pass\n1 fail\n" } },
    { kind: "call", at: [0, 3], tool: "bash", args: { command: "cat CHANGELOG.md" }, result: { exit: 0, output: "" } },
    { kind: "assistant", at: [0, 4], text: "Done." },
  ];
}

/** Transcript items in OpenAI Responses format (the default provider). */
export function responsesItems(story) {
  const items = [];
  let n = 0;
  for (const step of story) {
    if (step.kind === "user") {
      items.push({ type: "message", role: "user", content: [{ type: "input_text", text: step.text }] });
    } else if (step.kind === "assistant") {
      items.push({ type: "message", role: "assistant", content: [{ type: "output_text", text: step.text }] });
    } else if (step.kind === "call") {
      n++;
      const id = `call_${n}`;
      items.push({ type: "function_call", call_id: id, name: step.tool, arguments: JSON.stringify(step.args) });
      if (step.result) {
        const text = step.result.error !== undefined ? step.result.error : step.tool === "bash" && typeof step.args.command === "string" ? tailText(step.result.output ?? "", step.result.exit ?? 0, step.result.killed === true) : "unknown tool";
        items.push({ type: "function_call_output", call_id: id, output: text });
      }
    }
  }
  return items;
}

/** Transcript items in Anthropic Messages format. */
export function anthropicItems(story) {
  const items = [];
  let n = 0;
  for (const step of story) {
    if (step.kind === "user") {
      items.push({ role: "user", content: [{ type: "text", text: step.text }] });
    } else if (step.kind === "assistant") {
      items.push({ role: "assistant", content: [{ type: "text", text: step.text }] });
    } else if (step.kind === "call") {
      n++;
      const id = `toolu_${String(n).padStart(2, "0")}`;
      items.push({ role: "assistant", content: [{ type: "tool_use", id, name: step.tool, input: step.args }] });
      if (step.result) {
        const text = step.result.error !== undefined ? step.result.error : typeof step.args.command === "string" ? tailText(step.result.output ?? "", step.result.exit ?? 0, step.result.killed === true) : "unknown tool";
        items.push({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text }] });
      }
    }
  }
  return items;
}

/** Transcript items in Chat Completions format. */
export function chatItems(story) {
  const items = [];
  let n = 0;
  for (const step of story) {
    if (step.kind === "user") {
      items.push({ role: "user", content: step.text });
    } else if (step.kind === "assistant") {
      items.push({ role: "assistant", content: step.text });
    } else if (step.kind === "call") {
      n++;
      const id = `call_${n}`;
      items.push({ role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: step.tool, arguments: JSON.stringify(step.args) } }] });
      if (step.result) {
        const text = step.result.error !== undefined ? step.result.error : typeof step.args.command === "string" ? tailText(step.result.output ?? "", step.result.exit ?? 0, step.result.killed === true) : "unknown tool";
        items.push({ role: "tool", tool_call_id: id, content: text });
      }
    }
  }
  return items;
}

/** Journal records for a story (what agent.py `journal` appends), and the output files it wrote. */
export function journalRecords(story, outputDir) {
  const records = [];
  let turn = 1;
  let callNo = 0;
  for (const step of story) {
    const [m, s] = step.at;
    if (step.kind === "user") {
      records.push({ ts: ts(m, s), turn, kind: "user", text: step.text, images: 0 });
    } else if (step.kind === "assistant") {
      records.push({ ts: ts(m, s), turn, kind: "assistant", text: step.text });
    } else if (step.kind === "call") {
      const args = typeof step.args === "string" ? step.args : JSON.stringify(step.args);
      records.push({ ts: ts(m, s), turn, kind: "tool_call", tool: step.tool, args });
      if (!step.result) continue;
      if (step.result.error !== undefined) {
        records.push({ ts: ts(m, s) + 0.5, turn, kind: "tool_error", tool: step.tool, error: step.result.error });
        continue;
      }
      callNo++;
      const output = step.result.output ?? "";
      const file = path.join(outputDir, `t${String(turn).padStart(3, "0")}_c${callNo}.txt`);
      fs.mkdirSync(outputDir, { recursive: true });
      fs.writeFileSync(file, `$ ${step.args.command ?? ""}\n${output}`, "utf8");
      records.push({
        ts: ts(m, s) + 0.5,
        turn,
        kind: "tool_result",
        tool: step.tool,
        exit_code: step.result.killed === true ? (step.result.exit ?? -9) : (step.result.exit ?? 0),
        killed: step.result.killed === true,
        duration_s: 0.5,
        chars: output.length,
        output: file,
      });
    }
  }
  return records;
}

/**
 * Writes a FreeHand session folder under `<home>/sessions/<id>/`.
 * options: { cwd, created?, title?, interactive?, story?, transcriptItems?, format?: "responses"|"anthropic"|"chat",
 *            transcriptOnly?, journal?, modified? (Unix ms for .state/meta.json), turn? }
 */
export function writeFreeHandSession(home, id, options = {}) {
  const dir = path.join(home, "sessions", id);
  fs.mkdirSync(dir, { recursive: true });
  const story = options.story ?? [];
  const info = {
    id,
    cwd: options.cwd,
    project: options.cwd,
    created: options.created ?? created(0),
    interactive: options.interactive ?? true,
    ...(options.title ? { title: options.title } : {}),
  };
  fs.writeFileSync(path.join(dir, "session.json"), JSON.stringify(info, null, 1) + "\n", "utf8");
  fs.writeFileSync(
    path.join(dir, "config.json"),
    JSON.stringify({ provider: options.format === "anthropic" ? "anthropic" : options.format === "chat" ? "openai-chat" : "openai-responses", model: "gpt-6.1-sol", reasoning_effort: "high", workdir: options.cwd, auth: "auto" }, null, 1) + "\n",
    "utf8",
  );
  const items = options.transcriptItems ?? (options.format === "anthropic" ? anthropicItems(story) : options.format === "chat" ? chatItems(story) : responsesItems(story));
  fs.writeFileSync(path.join(dir, "transcript.json"), JSON.stringify({ items }, null, 1) + "\n", "utf8");
  if (options.journal !== false && !options.transcriptOnly) {
    const logDir = path.join(dir, "log");
    const records = journalRecords(story, path.join(logDir, "outputs"));
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(path.join(logDir, "journal.jsonl"), records.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
  }
  const modified = options.modified ?? T0 + 11 * 60_000;
  if (options.meta !== false) {
    const stateDir = path.join(dir, ".state");
    fs.mkdirSync(stateDir, { recursive: true });
    const metaFile = path.join(stateDir, "meta.json");
    fs.writeFileSync(metaFile, JSON.stringify({ turn: options.turn ?? 1, model_calls: 2, tool_calls: story.filter((s) => s.kind === "call").length, bash_calls: story.filter((s) => s.kind === "call").length, status: "idle" }, null, 1) + "\n", "utf8");
    fs.utimesSync(metaFile, new Date(modified), new Date(modified));
  } else {
    fs.utimesSync(path.join(dir, "session.json"), new Date(modified), new Date(modified));
  }
  return dir;
}
